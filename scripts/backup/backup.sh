#!/usr/bin/env bash
# =============================================================================
# LIMS IDIC · Copia de seguridad · Ejército de Chile · Aiuken
# =============================================================================
# Respalda, en una sola ejecución consistente:
#   1. La base PostgreSQL (pg_dump formato custom, comprimido)
#   2. Los objetos de MinIO (informes, certificados firmados, adjuntos)
#   3. La configuración (.env, certificados, compose, Caddyfile)
#
# Todo se guarda CIFRADO con RESPALDO_CLAVE (AES-256, PBKDF2; ver cifrado.sh,
# pentest INF-77/78): *.dump.enc y *.tar.gz.enc. El volcado no toca el disco en
# claro: pg_dump sale del contenedor por una tubería que lo cifra al vuelo.
#
# Rotación GFS (abuelo-padre-hijo):  7 diarios · 4 semanales · 12 mensuales
# Los tres niveles comparten fichero mediante ENLACES DUROS: una copia
# promocionada a semanal/mensual NO ocupa espacio adicional en disco.
#
# Uso:
#   ./backup.sh                    # --tipo auto (lo que usa el timer systemd)
#   ./backup.sh --tipo diario      # fuerza un diario
#   ./backup.sh --tipo mensual     # fuerza un mensual
#   ./backup.sh --solo-verificar   # verifica la última copia, no crea ninguna
#
# Código de salida 0 = copia correcta y VERIFICADA. El chequeo de salud se basa
# en ello: una copia que no se ha podido verificar es una copia que no existe.
# =============================================================================
set -euo pipefail
# Los respaldos contienen todos los datos del laboratorio: solo los lee root.
umask 077

APP_DIR="${APP_DIR:-/opt/lims-idic}"
[ -f "$APP_DIR/.env" ] || { echo "ERROR: no se encuentra $APP_DIR/.env"; exit 1; }
set -a; . "$APP_DIR/.env"; set +a
# La contraseña de PostgreSQL viaja a los contenedores como `-e PGPASSWORD` SIN
# valor (docker la toma de este entorno): con `-e PGPASSWORD=<valor>` quedaba en
# la línea de órdenes de docker, visible en `ps` y en `systemctl status`.
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
# shellcheck source=cifrado.sh
. "$(dirname "${BASH_SOURCE[0]}")/cifrado.sh"

COMPOSE="docker compose -f $APP_DIR/docker-compose.onpremise.yml --env-file $APP_DIR/.env"
BACKUP_DIR="${LIMS_BACKUP_DIR:-/srv/lims-backup}"
DATA_DIR="${LIMS_DATA_DIR:-/srv/lims-idic}"
RET_D="${RETENCION_DIARIOS:-7}"
RET_S="${RETENCION_SEMANALES:-4}"
RET_M="${RETENCION_MENSUALES:-12}"
# Lo consume la monitorización (chequeo-salud.sh) para saber si hay copia fresca.
ESTADO="$BACKUP_DIR/.ultimo-estado"

TIPO="auto"
SOLO_VERIFICAR="no"
while [ $# -gt 0 ]; do
  case "$1" in
    --tipo) TIPO="${2:-auto}"; shift 2 ;;
    --solo-verificar) SOLO_VERIFICAR="si"; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Argumento desconocido: $1"; exit 1 ;;
  esac
done

# Salida al journal cuando lo lanza systemd, y a la consola cuando es manual.
log()   { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
fatal() {
  log "ERROR: $*"
  printf 'estado=ERROR\nfecha=%s\nmensaje=%s\n' "$(date -Is)" "$*" > "$ESTADO" 2>/dev/null || true
  registro_fin ERROR "$*"
  exit 1
}

# --- Registro en la base (pantalla Administración › Respaldos, §4.8.4) --------
# Cada copia queda en `respaldo_registro` y el latido en `respaldo_servicio`
# (align_brechas_6.sql). Nunca hace fallar la copia: si la tabla no existe o la
# base no responde, el respaldo sigue y solo se pierde la fila.
REG_ID=""
T0="$(date +%s)"
bd_sql() {
  $COMPOSE exec -T -e PGPASSWORD postgres \
    psql -X -q -A -t -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 "$@" -f - 2>/dev/null
}
registro_inicio() {
  REG_ID="$(bd_sql -v srv="$(hostname)" <<'SQL' | head -1 | tr -d '[:space:]'
INSERT INTO respaldo_registro (tipo, resultado, inicio, servidor) VALUES ('programado', 'EN_CURSO', now(), :'srv') RETURNING id;
SQL
)" || REG_ID=""
  bd_sql -v rd="$RET_D" -v rs="$RET_S" -v rm="$RET_M" -v dir="$BACKUP_DIR" -v srv="$(hostname)" <<'SQL' >/dev/null || true
INSERT INTO respaldo_servicio (id, modo, latido_at, detalle)
VALUES (1, 'systemd', now(), jsonb_build_object('hora', '02:15', 'zona', 'America/Santiago',
  'retencion_diarios', :'rd'::int, 'retencion_semanales', :'rs'::int, 'retencion_mensuales', :'rm'::int,
  'directorio', :'dir', 'servidor', :'srv', 'manual', false))
ON CONFLICT (id) DO UPDATE SET modo = EXCLUDED.modo, latido_at = EXCLUDED.latido_at, detalle = EXCLUDED.detalle;
SQL
}
registro_fin() { # resultado mensaje [tamano archivo nivel]
  [ -n "$REG_ID" ] || return 0
  bd_sql -v id="$REG_ID" -v res="$1" -v msg="$2" -v tam="${3:-}" -v arch="${4:-}" -v niv="${5:-}" -v dur="$(( $(date +%s) - T0 ))" <<'SQL' >/dev/null || true
UPDATE respaldo_registro SET resultado = :'res', fin = now(), mensaje = :'msg', duracion_s = :'dur'::int,
       tamano_bytes = NULLIF(:'tam', '')::bigint, archivo = NULLIF(:'arch', ''), nivel = NULLIF(:'niv', '')
 WHERE id = :'id'::bigint;
SQL
}

FECHA="$(date '+%Y%m%d-%H%M%S')"
DIA_MES="$(date '+%d')"
DIA_SEM="$(date '+%u')"     # 1=lunes .. 7=domingo

# --- Verificación de una copia (se usa al crearla y con --solo-verificar) -----
# $1 = volcado cifrado (.dump.enc) en el host.
verificar_dump() {
  local dump_host="$1"
  [ -s "$dump_host" ] || { log "  el dump está vacío"; return 1; }
  # Se descifra en memoria y pg_restore --list recorre la tabla de contenidos
  # leyendo de la tubería: si el dump está truncado, corrupto o la clave no es
  # la buena, falla aquí. Comprobar solo el tamaño no detecta un pg_dump
  # interrumpido a medias.
  local objetos
  # pg_restore --list deja de leer al acabar el índice: openssl avisa entonces
  # de la tubería cerrada («error writing output file»), sin importancia.
  objetos="$(descifrar "$dump_host" 2>/dev/null | $COMPOSE exec -T postgres pg_restore --list 2>/dev/null | grep -cv '^;' || true)"
  [ "${objetos:-0}" -gt 100 ] || { log "  el dump solo declara ${objetos:-0} objetos (se esperan >100)"; return 1; }
  log "  dump legible y coherente: $objetos objetos"
  return 0
}

if [ "$SOLO_VERIFICAR" = "si" ]; then
  ULTIMO="$(find "$BACKUP_DIR/diarios" -maxdepth 1 -type d -name '20*' | sort | tail -1)"
  [ -n "$ULTIMO" ] || fatal "No hay ninguna copia que verificar."
  log "Verificando la última copia: $ULTIMO"
  ( cd "$ULTIMO" && sha256sum -c SHA256SUMS ) || fatal "Checksums incorrectos en $ULTIMO"
  cifrado_preparar || fatal "Sin RESPALDO_CLAVE no se puede comprobar el contenido de la copia."
  DUMP_ULT="$(find "$ULTIMO" -maxdepth 1 -name 'lims_idic-*.dump.enc' | head -1)"
  [ -n "$DUMP_ULT" ] || fatal "La copia $ULTIMO no tiene volcado cifrado (lims_idic-*.dump.enc)."
  verificar_dump "$DUMP_ULT" || fatal "El volcado de $ULTIMO no se puede descifrar o no es legible."
  log "Copia íntegra."
  exit 0
fi

# --- Decisión de nivel GFS ----------------------------------------------------
# El timer llama con --tipo auto todos los días: la copia siempre se crea como
# diaria y se PROMOCIONA (enlace duro) a semanal los domingos y a mensual el
# día 1. Así solo se hace un pg_dump al día, sin importar cuántos niveles toque.
PROMOVER_SEMANAL="no"; PROMOVER_MENSUAL="no"
case "$TIPO" in
  auto)
    [ "$DIA_SEM" = "7" ]  && PROMOVER_SEMANAL="si"
    [ "$DIA_MES" = "01" ] && PROMOVER_MENSUAL="si" ;;
  diario)  ;;
  semanal) PROMOVER_SEMANAL="si" ;;
  mensual) PROMOVER_MENSUAL="si" ;;
  *) fatal "Tipo no válido: $TIPO (use auto|diario|semanal|mensual)" ;;
esac

# Todas las copias van cifradas (pentest INF-77/78): sin clave no se respalda.
cifrado_preparar || fatal "Falta RESPALDO_CLAVE en el .env: no se hace ninguna copia sin cifrar."

DESTINO="$BACKUP_DIR/diarios/$FECHA"
mkdir -p "$DESTINO"
# 700: el directorio contiene datos reales del Ejército y el .env (cifrados).
chmod 700 "$BACKUP_DIR" "$DESTINO"

log "═══ LIMS IDIC · copia de seguridad ($TIPO) → $DESTINO"

# Espacio libre: un pg_dump que llena el disco puede tumbar PostgreSQL.
LIBRE_MB="$(df -Pm "$BACKUP_DIR" | awk 'NR==2{print $4}')"
[ "$LIBRE_MB" -gt 2048 ] || fatal "Solo quedan ${LIBRE_MB} MB libres en $BACKUP_DIR. Se aborta antes de empezar."
log "Espacio libre en destino: ${LIBRE_MB} MB"

$COMPOSE ps postgres --status running 2>/dev/null | grep -q lims-postgres \
  || fatal "El contenedor de PostgreSQL no está en ejecución."
registro_inicio

# --- 1. PostgreSQL ------------------------------------------------------------
# pg_dump escribe en su salida estándar y el host lo cifra en la misma tubería:
# el volcado en claro no llega a tocar el disco.
DUMP_NOMBRE="lims_idic-$FECHA.dump.enc"
DUMP_HOST="$DESTINO/$DUMP_NOMBRE"

log "1/4 · Volcando PostgreSQL (pg_dump -Fc, cifrado al vuelo)..."
# -Fc (custom): comprimido, permite restauración selectiva y verificación con
# pg_restore --list. -Z6: buen equilibrio tamaño/CPU.
# --no-owner/--no-privileges: la restauración no depende de que existan los
# mismos roles, algo que importa al restaurar en un servidor de contingencia.
# La contraseña va por variable de entorno del proceso, nunca en la línea de
# órdenes (sería visible en el `ps` de cualquier usuario del contenedor).
$COMPOSE exec -T -e PGPASSWORD postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z6 \
          --no-owner --no-privileges </dev/null | cifrar_a "$DUMP_HOST" \
  || { rm -f "$DUMP_HOST"; fatal "pg_dump o el cifrado del volcado fallaron."; }

[ -s "$DUMP_HOST" ] || fatal "pg_dump no generó el fichero esperado en $DUMP_HOST"
log "  $(du -h "$DUMP_HOST" | cut -f1) volcados (cifrados)"

# Base de Metabase (paneles, consultas guardadas y usuarios del BI). Vive en una
# base aparte; si no existe todavía, se omite sin error.
MB_DB="${METABASE_DB:-lims_metabase}"
if [ "$($COMPOSE exec -T -e PGPASSWORD postgres psql -U "$POSTGRES_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$MB_DB'" </dev/null 2>/dev/null | tr -d '[:space:]')" = "1" ]; then
  if $COMPOSE exec -T -e PGPASSWORD postgres pg_dump -U "$POSTGRES_USER" -d "$MB_DB" -Fc -Z6 --no-owner --no-privileges </dev/null \
       | cifrar_a "$DESTINO/metabase-$FECHA.dump.enc"; then
    log "  $(du -h "$DESTINO/metabase-$FECHA.dump.enc" | cut -f1) de Metabase (base $MB_DB, cifrados)"
  else
    rm -f "$DESTINO/metabase-$FECHA.dump.enc"
    log "  AVISO: no se pudo volcar la base de Metabase ($MB_DB). El respaldo del LIMS sigue siendo válido."
  fi
fi

# --- 2. Verificación de integridad (antes de dar la copia por buena) ---------
log "2/4 · Verificando la integridad del volcado (se descifra en memoria)..."
verificar_dump "$DUMP_HOST" \
  || { rm -rf "$DESTINO"; fatal "El volcado NO supera la verificación. Copia descartada."; }

# --- 3. MinIO -----------------------------------------------------------------
log "3/4 · Volcando los objetos de MinIO..."
if [ -d "$DATA_DIR/minio" ]; then
  # MinIO escribe cada objeto de forma atómica, así que un tar del árbol es
  # consistente a nivel de objeto. Un objeto subido DURANTE el tar podría
  # quedar fuera: por eso el respaldo corre de madrugada (02:15).
  tar -czf - -C "$DATA_DIR" minio 2>/dev/null | cifrar_a "$DESTINO/minio-$FECHA.tar.gz.enc" \
    || fatal "Falló el volcado de MinIO."
  log "  $(du -h "$DESTINO/minio-$FECHA.tar.gz.enc" | cut -f1) en objetos (cifrados)"
else
  log "  AVISO: no existe $DATA_DIR/minio; se omite."
fi

# --- 4. Configuración ---------------------------------------------------------
# Sin .env ni certificados, un dump no sirve para reconstruir el servicio:
# JWT_SECRET distinto invalida las sesiones y las claves de MinIO no coincidirían.
# Va cifrada como el resto: lleva el .env y la clave privada del certificado.
log "4/4 · Volcando la configuración (.env, certificados, compose)..."
tar -czf - \
    -C "$APP_DIR" .env docker-compose.onpremise.yml Caddyfile.onpremise \
    -C "$DATA_DIR" certs 2>/dev/null | cifrar_a "$DESTINO/config-$FECHA.tar.gz.enc" \
  || log "  AVISO: algún elemento de configuración no se pudo incluir."
chmod 600 "$DESTINO"/* 2>/dev/null || true

# --- Sellado ------------------------------------------------------------------
( cd "$DESTINO" && sha256sum ./* > SHA256SUMS 2>/dev/null )
{
  echo "LIMS IDIC · copia de seguridad"
  echo "fecha_utc   : $(date -u -Is)"
  echo "tipo        : $TIPO"
  echo "version     : ${LIMS_VERSION:-desconocida}"
  echo "servidor    : $(hostname)"
  echo "base_datos  : $POSTGRES_DB"
  echo "promocionada_semanal: $PROMOVER_SEMANAL"
  echo "promocionada_mensual: $PROMOVER_MENSUAL"
  echo "verificada  : si (descifrado + pg_restore --list)"
  echo "cifrado     : AES-256-CBC, PBKDF2-SHA256 $CIFRADO_ITER iteraciones (openssl enc), clave RESPALDO_CLAVE"
} > "$DESTINO/MANIFIESTO.txt"

# --- Promoción GFS por enlace duro -------------------------------------------
promover() {
  local nivel="$1"
  local destino="$BACKUP_DIR/$nivel/$FECHA"
  mkdir -p "$destino"; chmod 700 "$destino"
  # cp -l: enlace duro. Ocupa 0 bytes extra; el fichero solo se libera del
  # disco cuando se borra el último nivel que lo referencia.
  cp -l "$DESTINO"/* "$destino"/ 2>/dev/null || cp "$DESTINO"/* "$destino"/
  log "Promocionada a $nivel"
}
[ "$PROMOVER_SEMANAL" = "si" ] && promover semanales
[ "$PROMOVER_MENSUAL" = "si" ] && promover mensuales

# --- Rotación -----------------------------------------------------------------
rotar() {
  local nivel="$1" conservar="$2" borradas=0
  local dir="$BACKUP_DIR/$nivel"
  [ -d "$dir" ] || return 0
  # Orden lexicográfico == cronológico (nombres YYYYmmdd-HHMMSS).
  local sobran
  sobran="$(find "$dir" -maxdepth 1 -type d -name '20*' | sort | head -n "-$conservar")"
  for d in $sobran; do rm -rf "$d"; borradas=$((borradas+1)); done
  log "Rotación $nivel: se conservan $conservar, se han borrado $borradas"
}
rotar diarios   "$RET_D"
rotar semanales "$RET_S"
rotar mensuales "$RET_M"

# --- Estado para la monitorización -------------------------------------------
printf 'estado=OK\nfecha=%s\nruta=%s\ntipo=%s\ntamano_bytes=%s\n' \
  "$(date -Is)" "$DESTINO" "$TIPO" "$(du -sb "$DESTINO" | cut -f1)" > "$ESTADO"

NIVEL="diario"; [ "$PROMOVER_SEMANAL" = "si" ] && NIVEL="$NIVEL+semanal"; [ "$PROMOVER_MENSUAL" = "si" ] && NIVEL="$NIVEL+mensual"
registro_fin OK "Copia correcta y verificada (pg_restore --list)." "$(du -sb "$DESTINO" | cut -f1)" "$DUMP_NOMBRE" "$NIVEL"
log "═══ COPIA CORRECTA Y VERIFICADA · $(du -sh "$DESTINO" | cut -f1) · $DESTINO"
log "Total en $BACKUP_DIR: $(du -sh "$BACKUP_DIR" | cut -f1) ($(find "$BACKUP_DIR" -maxdepth 2 -type d -name '20*' | wc -l) copias)"
