#!/usr/bin/env bash
# =============================================================================
# LIMS IDIC · Actualización por disco en el servidor del IDIC · Aiuken
# =============================================================================
# Instala en producción un paquete preparado y probado en preproducción con
# crear-paquete-actualizacion.sh. No usa la red: todo sale del disco.
#
#   sudo ./actualizar-lims.sh --solo-verificar            # estado del servidor (y del paquete, si lo hay); no cambia nada
#   sudo ./actualizar-lims.sh                             # desde el paquete ya extraído (este directorio)
#   sudo ./actualizar-lims.sh --paquete /media/disco/paquete-lims-idic-1.0.1.tar
#   sudo ./actualizar-lims.sh --si                        # sin preguntas (restaura la base si hace falta)
#   sudo /opt/lims-idic/deploy/actualizar-lims.sh --vuelta-atras /srv/lims-backup/pre-1.0.1-20261215-0930
#
# Pasos de una actualización:
#   1. Integridad: sha256 del paquete (.tar.sha256) y de cada fichero (MANIFIESTO.txt).
#   2. Versión: el servidor debe tener al menos VERSION_ORIGEN_MINIMA y no se
#      instala una versión anterior a la actual (salvo --forzar).
#   3. Se detienen api y web (el LIMS queda en mantenimiento unos minutos).
#   4. Respaldo completo en /srv/lims-backup/pre-<versión>-<fecha> (700/600):
#      pg_dump -Fc de lims_idic y de la base de Metabase, comprobados con
#      pg_restore -l dentro del contenedor; copia del .env y de /opt/lims-idic.
#   5. Las imágenes actuales se etiquetan lims-rollback-api|web:<versión actual>.
#   6. docker load de las imágenes nuevas; copia de SQL, guiones y configuración.
#   7. SQL nuevos o cambiados en el orden de ORDEN_SQL.txt, con el registro
#      _lims_instalacion (sha256), ON_ERROR_STOP y una transacción por fichero.
#      Después, las plantillas traspasadas desde preproducción, si las trae.
#   8. LIMS_VERSION en el .env, up -d api web y espera a que respondan
#      /api/health y la web (también a través de Caddy).
#   Si algo falla desde el paso 3, vuelve atrás solo: versión, configuración e
#   imágenes anteriores; y, si llegó a aplicar algún SQL, restaura la base desde
#   el respaldo del paso 4 (pregunta antes, salvo con --si).
#
# Registro: /var/log/lims-actualizacion-<fecha>.log (solo root). Ninguna
# contraseña se muestra ni se escribe en él.
# =============================================================================
set -Eeuo pipefail
umask 077

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-/opt/lims-idic}"
ENV_FILE="$APP_DIR/.env"
FECHA="$(date '+%Y%m%d-%H%M%S')"
LOG_FILE="/var/log/lims-actualizacion-$FECHA.log"

PAQUETE_TAR=""; PKG=""; SOLO_VERIFICAR="no"; SI="no"; FORZAR="no"; VUELTA_ATRAS=""
ESPERA_S=420
EN_CURSO="no"

# --- Presentación -------------------------------------------------------------
_t() { if [ -w "$LOG_FILE" ]; then tee -a "$LOG_FILE"; else cat; fi; }
log()   { printf '\033[1;34m>>\033[0m %s\n' "$*" | _t; }
ok()    { printf '\033[1;32m ✓\033[0m %s\n' "$*" | _t; }
warn()  { printf '\033[1;33m ⚠\033[0m %s\n' "$*" | _t >&2; }
paso()  { printf '\n\033[1;37m─── %s\033[0m\n' "$*" | _t; }
fatal() {
  printf '\033[1;31m ✗ ERROR:\033[0m %s\n' "$*" | _t >&2
  if [ "$EN_CURSO" = "si" ]; then EN_CURSO="no"; revertir_automatico; fi
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --paquete)        PAQUETE_TAR="${2:-}"; shift 2 ;;
    --dir)            PKG="${2:-}"; shift 2 ;;
    --solo-verificar) SOLO_VERIFICAR="si"; shift ;;
    --si)             SI="si"; shift ;;
    --forzar)         FORZAR="si"; shift ;;
    --vuelta-atras)   VUELTA_ATRAS="${2:-}"; shift 2 ;;
    --espera)         ESPERA_S="${2:-420}"; shift 2 ;;
    -h|--help) sed -n '2,36p' "$0"; exit 0 ;;
    *) echo "Argumento desconocido: $1 (use --help)" >&2; exit 2 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "Ejecútelo como root (sudo)." >&2; exit 1; }
: > "$LOG_FILE" && chmod 600 "$LOG_FILE" && chown root:root "$LOG_FILE" \
  || { echo "No se puede escribir $LOG_FILE" >&2; exit 1; }

# Funciones comunes: las del paquete o, si se ejecuta desde el servidor, las instaladas.
if [ -r "$AQUI/lib/comun-lims.sh" ]; then
  # shellcheck source=lib/comun-lims.sh
  . "$AQUI/lib/comun-lims.sh"
elif [ -r "$APP_DIR/deploy/lib/comun-lims.sh" ]; then
  # shellcheck source=lib/comun-lims.sh
  . "$APP_DIR/deploy/lib/comun-lims.sh"
else
  echo "Falta lib/comun-lims.sh junto a este guion." >&2; exit 1
fi

# Una sola actualización a la vez.
exec 9>/run/lims-actualizacion.lock
flock -n 9 || { echo "Ya hay otra actualización o vuelta atrás en marcha." >&2; exit 1; }

log "LIMS IDIC · actualización por disco · $(date '+%Y-%m-%d %H:%M:%S') · servidor $(hostname)"
log "Registro: $LOG_FILE"

# --- Instalación actual -------------------------------------------------------
[ -f "$ENV_FILE" ] || fatal "No existe $ENV_FILE: este servidor no tiene el LIMS instalado (use instalar-onpremise.sh)."
[ -f "$APP_DIR/docker-compose.onpremise.yml" ] || fatal "No existe $APP_DIR/docker-compose.onpremise.yml."
command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 || fatal "Docker no responde (systemctl status docker)."

ACTUAL="$(lims_leer_env "$ENV_FILE" LIMS_VERSION)"
DOMAIN="$(lims_leer_env "$ENV_FILE" DOMAIN)"
PGU="$(lims_leer_env "$ENV_FILE" POSTGRES_USER)"; PGU="${PGU:-lims}"
PGDB="$(lims_leer_env "$ENV_FILE" POSTGRES_DB)"; PGDB="${PGDB:-lims_idic}"
MBDB="$(lims_leer_env "$ENV_FILE" METABASE_DB)"; MBDB="${MBDB:-lims_metabase}"
REG="$(lims_leer_env "$ENV_FILE" LIMS_REGISTRY)"; REG="${REG:-lims-idic}"
BACKUP_DIR="$(lims_leer_env "$ENV_FILE" LIMS_BACKUP_DIR)"; BACKUP_DIR="${BACKUP_DIR:-/srv/lims-backup}"
[ -n "$ACTUAL" ] || fatal "LIMS_VERSION está vacío en $ENV_FILE."
for v in "$PGU" "$PGDB" "$MBDB"; do
  case "$v" in *[!a-zA-Z0-9_]*) fatal "Nombre de usuario o base no válido en el .env: $v" ;; esac
done

COMPOSE="docker compose -f $APP_DIR/docker-compose.onpremise.yml --env-file $ENV_FILE"
psql_run() { $COMPOSE exec -T postgres psql -X -v ON_ERROR_STOP=1 -U "$PGU" -d "$PGDB" "$@"; }
psql_adm() { $COMPOSE exec -T postgres psql -X -v ON_ERROR_STOP=1 -U "$PGU" -d postgres "$@"; }

# --- Salud ----------------------------------------------------------------------
# Comprueba api, web y el acceso por Caddy como lo haría un usuario. 0 = sano.
salud_ahora() { lims_salud_ahora "$DOMAIN"; }
esperar_salud() {
  local limite=$(( $(date +%s) + ESPERA_S )) motivo=""
  while [ "$(date +%s)" -lt "$limite" ]; do
    if motivo="$(salud_ahora)"; then return 0; fi
    sleep 5
  done
  warn "Sin respuesta correcta tras ${ESPERA_S}s: $motivo"
  return 1
}

# Pregunta sí/no. Con --si responde sí; sin terminal, no.
preguntar() {
  local resp
  [ "$SI" = "si" ] && return 0
  [ -t 0 ] || { warn "Sin terminal para preguntar: se toma «no». Use --si para responder que sí."; return 1; }
  printf '\n  %s\n  Escriba «si» para continuar: ' "$1"
  read -r resp
  printf '%s\n' "  respuesta: $resp" >> "$LOG_FILE"
  [ "$resp" = "si" ]
}

# --- Restauración de la base desde un respaldo pre-actualización -------------------
# Restaura en una base nueva, la comprueba y la cambia por la actual con un
# renombrado: la base que falló queda como <base>_fallida_<fecha> para analizarla.
restaurar_bd() {
  local resp="$1" rel dump_cont objetos tablas temp="${PGDB}_restaurando" vieja="${PGDB}_fallida_$FECHA"
  [ -f "$resp/lims_idic.dump" ] || { warn "No hay $resp/lims_idic.dump."; return 1; }
  case "$resp/" in
    "$BACKUP_DIR"/*) rel="${resp#"$BACKUP_DIR"/}"; dump_cont="/backup/$rel/lims_idic.dump" ;;
    *) $COMPOSE cp "$resp/lims_idic.dump" postgres:/tmp/lims_idic_restaurar.dump >/dev/null || return 1
       dump_cont="/tmp/lims_idic_restaurar.dump" ;;
  esac
  objetos="$($COMPOSE exec -T postgres pg_restore -l "$dump_cont" 2>/dev/null | grep -cv '^;' || true)"
  [ "${objetos:-0}" -gt 100 ] || { warn "El respaldo no es legible ($objetos objetos)."; return 1; }
  log "Restaurando la base desde $resp/lims_idic.dump ($objetos objetos)..."
  $COMPOSE stop api web >>"$LOG_FILE" 2>&1 || true
  psql_adm -q -c "DROP DATABASE IF EXISTS \"$temp\";" >>"$LOG_FILE" 2>&1 || return 1
  psql_adm -q -c "CREATE DATABASE \"$temp\" OWNER \"$PGU\";" >>"$LOG_FILE" 2>&1 || return 1
  # Sin --exit-on-error: avisos benignos (comentarios de extensiones). Se valida después.
  $COMPOSE exec -T postgres pg_restore -U "$PGU" -d "$temp" -j 4 "$dump_cont" >>"$LOG_FILE" 2>&1 || true
  tablas="$($COMPOSE exec -T postgres psql -X -tAq -U "$PGU" -d "$temp" -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'" 2>/dev/null | tr -d '[:space:]')"
  [ "${tablas:-0}" -gt 20 ] || { warn "La restauración en $temp dejó ${tablas:-0} tablas: no se cambia la base."; return 1; }
  psql_adm -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$PGDB','$temp') AND pid<>pg_backend_pid();" >>"$LOG_FILE" 2>&1 || true
  psql_adm -q -c "ALTER DATABASE \"$PGDB\" RENAME TO \"$vieja\";" >>"$LOG_FILE" 2>&1 || return 1
  if ! psql_adm -q -c "ALTER DATABASE \"$temp\" RENAME TO \"$PGDB\";" >>"$LOG_FILE" 2>&1; then
    psql_adm -q -c "ALTER DATABASE \"$vieja\" RENAME TO \"$PGDB\";" >>"$LOG_FILE" 2>&1 || true
    return 1
  fi
  ok "Base $PGDB restaurada ($tablas tablas). La que falló queda como $vieja"
  if [ -x "$APP_DIR/scripts/backup/post-restauracion.sh" ] || [ -f "$APP_DIR/scripts/backup/post-restauracion.sh" ]; then
    export APP_DIR COMPOSE
    bash "$APP_DIR/scripts/backup/post-restauracion.sh" "$PGDB" >>"$LOG_FILE" 2>&1 \
      && ok "Ajustes post-restauración aplicados (zona horaria y permisos de lims_app / lims_lectura)" \
      || warn "post-restauracion.sh no terminó bien: repítalo con  $APP_DIR/scripts/backup/post-restauracion.sh $PGDB"
  fi
  [ "$dump_cont" = "/tmp/lims_idic_restaurar.dump" ] && $COMPOSE exec -T postgres rm -f "$dump_cont" >/dev/null 2>&1 || true
  return 0
}

# --- Vuelta atrás -----------------------------------------------------------------
# $1 = directorio del respaldo pre-actualización; $2 = auto | manual
revertir() {
  local resp="$1" modo="$2" va sqls restaurar="no" motivo
  va="$(sed -n '/^VERSION_ANTERIOR=/{s/^VERSION_ANTERIOR=//p;q}' "$resp/ESTADO.txt")"
  sqls="$(grep -c '^SQL_APLICADO=' "$resp/ESTADO.txt" || true)"
  [ -n "$va" ] || { warn "ESTADO.txt de $resp no indica la versión anterior."; return 1; }
  paso "Vuelta atrás a la versión $va ($modo)"

  # 1. Configuración y .env tal como estaban (incluye LIMS_VERSION=$va).
  if [ -f "$resp/config.tar.gz" ]; then
    # GNU tar, por defecto, borra cada fichero antes de extraerlo (inodo nuevo):
    # no trunca un guion que bash esté leyendo y no toca los directorios. Sin -U,
    # que intentaría borrar también los directorios y fallaría.
    tar -C / -xzf "$resp/config.tar.gz" >>"$LOG_FILE" 2>&1 \
      && ok "Configuración restaurada ($APP_DIR, .env y unidades systemd del LIMS)" \
      || warn "No se pudo restaurar la configuración desde $resp/config.tar.gz"
    chmod 600 "$ENV_FILE" 2>/dev/null || true
    [ -d /run/systemd/system ] && systemctl daemon-reload >/dev/null 2>&1 || true
  elif [ -f "$resp/env.bak" ]; then
    install -m 600 -o root -g root "$resp/env.bak" "$ENV_FILE" && ok ".env restaurado"
  fi
  # 2. Imágenes de la versión anterior (por si la carga pisó la etiqueta).
  for comp in api web; do
    if docker image inspect "lims-rollback-$comp:$va" >/dev/null 2>&1; then
      docker tag "lims-rollback-$comp:$va" "$REG/$comp:$va"
    elif ! docker image inspect "$REG/$comp:$va" >/dev/null 2>&1; then
      warn "No está la imagen $REG/$comp:$va ni lims-rollback-$comp:$va: no se puede volver a la versión $va."
      return 1
    fi
  done
  ok "Imágenes $REG/api:$va y $REG/web:$va listas"
  # 3. Base de datos.
  if [ "$modo" = "auto" ]; then
    if [ "${sqls:-0}" -gt 0 ]; then
      motivo="La actualización llegó a aplicar $sqls fichero(s) SQL. Para dejar la base como estaba hay que restaurar el respaldo $resp (api y web estaban detenidas: no se pierde nada registrado por los usuarios)."
      preguntar "$motivo ¿Restaurar la base?" && restaurar="si"
    fi
  else
    preguntar "¿Restaurar también la BASE DE DATOS desde $resp? Se perderá todo lo registrado en el LIMS después de ese respaldo." && restaurar="si"
  fi
  if [ "$restaurar" = "si" ]; then
    restaurar_bd "$resp" || warn "La base NO se restauró. Hágalo a mano: $APP_DIR/scripts/backup/restore.sh --desde $resp/lims_idic.dump --a-bd-temporal verificacion  (y después --sobre-produccion)"
  elif [ "${sqls:-0}" -gt 0 ] || [ "$modo" = "manual" ]; then
    warn "La base no se ha restaurado. Si la versión $va no funciona con la base actual, repita con:
     $APP_DIR/deploy/actualizar-lims.sh --vuelta-atras $resp"
  fi
  # 4. Contenedores con la versión anterior.
  $COMPOSE up -d api web >>"$LOG_FILE" 2>&1 || warn "Falló «up -d api web»"
  $COMPOSE restart caddy >>"$LOG_FILE" 2>&1 || true
  if esperar_salud; then
    ok "LIMS en marcha con la versión $va"
    printf 'VUELTA_ATRAS=%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$modo" >> "$resp/ESTADO.txt"
    return 0
  fi
  warn "La versión $va no responde tras la vuelta atrás. Revise: $COMPOSE ps  ·  $COMPOSE logs --tail 80 api"
  return 1
}

RESP=""
revertir_automatico() {
  trap - ERR
  set +e
  if [ -n "$RESP" ] && [ -f "$RESP/ESTADO.txt" ]; then
    warn "La actualización ha fallado: se vuelve atrás automáticamente."
    if revertir "$RESP" auto; then
      warn "ACTUALIZACIÓN NO APLICADA: el LIMS sigue en la versión $ACTUAL. Detalle en $LOG_FILE"
    else
      warn "La vuelta atrás automática no terminó bien. Siga GUIA_ONPREMISE.md §11 con el respaldo $RESP"
    fi
  else
    warn "Se arrancan de nuevo api y web (no se había cambiado nada)."
    $COMPOSE up -d api web >>"$LOG_FILE" 2>&1 || true
  fi
}
trap 'fatal "Error inesperado en la línea $LINENO (detalle en $LOG_FILE)"' ERR

# =============================================================================
# Modo --vuelta-atras
# =============================================================================
if [ -n "$VUELTA_ATRAS" ]; then
  RESP_VA="$(cd "$VUELTA_ATRAS" 2>/dev/null && pwd)" || fatal "No existe $VUELTA_ATRAS"
  for f in ESTADO.txt lims_idic.dump; do [ -f "$RESP_VA/$f" ] || fatal "$RESP_VA no es un respaldo de actualizar-lims.sh (falta $f)."; done
  if [ -f "$RESP_VA/SHA256SUMS" ]; then
    ( cd "$RESP_VA" && sha256sum -c --quiet SHA256SUMS ) >>"$LOG_FILE" 2>&1 || fatal "El respaldo $RESP_VA está dañado (SHA256SUMS no cuadra)."
    ok "Respaldo íntegro (SHA256SUMS)"
  fi
  sed -n -E 's/^(VERSION_ANTERIOR|VERSION_NUEVA|FECHA|PAQUETE)=/   \1: /p' "$RESP_VA/ESTADO.txt" | _t
  log "Versión instalada ahora: $ACTUAL"
  preguntar "Se volverá a la versión $(sed -n '/^VERSION_ANTERIOR=/{s/^VERSION_ANTERIOR=//p;q}' "$RESP_VA/ESTADO.txt") con la configuración guardada en $RESP_VA." \
    || { log "Cancelado: no se ha cambiado nada."; exit 0; }
  revertir "$RESP_VA" manual || exit 1
  exit 0
fi

# =============================================================================
paso "1 · Paquete"
# =============================================================================
if [ -n "$PAQUETE_TAR" ]; then
  [ -f "$PAQUETE_TAR" ] || fatal "No existe $PAQUETE_TAR"
  [ -f "$PAQUETE_TAR.sha256" ] || fatal "Falta $PAQUETE_TAR.sha256 junto al paquete: no se puede comprobar su integridad."
  log "Comprobando el SHA-256 del paquete (puede tardar)..."
  ( cd "$(dirname "$PAQUETE_TAR")" && sha256sum -c "$(basename "$PAQUETE_TAR").sha256" ) >>"$LOG_FILE" 2>&1 \
    || fatal "SHA-256 INCORRECTO: el paquete está dañado o alterado. No continúe; vuelva a copiarlo desde preproducción."
  ok "Paquete íntegro: $(cut -d' ' -f1 < "$PAQUETE_TAR.sha256")"
  NOMBRE_PKG="$(tar -tf "$PAQUETE_TAR" | awk -F/ 'NR==1{print $1}')"
  printf '%s' "$NOMBRE_PKG" | grep -qE '^paquete-lims-idic-[0-9A-Za-z._-]+$' || fatal "El paquete no tiene la estructura esperada ($NOMBRE_PKG)."
  mkdir -p /var/tmp/lims-actualizacion && chmod 700 /var/tmp/lims-actualizacion
  rm -rf "/var/tmp/lims-actualizacion/$NOMBRE_PKG"
  tar -xf "$PAQUETE_TAR" -C /var/tmp/lims-actualizacion
  PKG="/var/tmp/lims-actualizacion/$NOMBRE_PKG"
  TAR_VERIFICADO="si"
elif [ -z "$PKG" ] && [ -f "$AQUI/MANIFIESTO.txt" ]; then
  PKG="$AQUI"
fi

if [ -z "$PKG" ]; then
  [ "$SOLO_VERIFICAR" = "si" ] || fatal "No hay paquete: ejecute este guion desde el paquete extraído o indique --paquete <fichero.tar>."
  log "Sin paquete: solo se comprueba el estado del servidor."
else
  PKG="$(cd "$PKG" && pwd)"
  [ -f "$PKG/MANIFIESTO.txt" ] || fatal "$PKG no contiene MANIFIESTO.txt"
  if [ "${TAR_VERIFICADO:-no}" != "si" ]; then
    NOMBRE_PKG="$(basename "$PKG")"
    for cand in "$PKG/../$NOMBRE_PKG.tar.sha256" "$(dirname "$PKG")/$NOMBRE_PKG.tar.sha256"; do
      if [ -f "$cand" ] && [ -f "${cand%.sha256}" ]; then
        log "Comprobando el SHA-256 de $(basename "${cand%.sha256}")..."
        ( cd "$(dirname "$cand")" && sha256sum -c "$(basename "$cand")" ) >>"$LOG_FILE" 2>&1 || fatal "SHA-256 INCORRECTO del paquete $(basename "${cand%.sha256}")."
        ok "Paquete íntegro: $(cut -d' ' -f1 < "$cand")"; TAR_VERIFICADO="si"; break
      fi
    done
    [ "${TAR_VERIFICADO:-no}" = "si" ] || warn "No se encuentra el .tar ni su .sha256 junto al directorio: confirme que ejecutó «sha256sum -c» antes de extraerlo (el valor está en el acta del disco)."
  fi
  mf() { sed -n "/^$1=/{s/^$1=//p;q}" "$PKG/MANIFIESTO.txt"; }
  # Cada fichero del paquete, con su sha256, y ninguno de más.
  LISTA_MF="$(mktemp)"; LISTA_REAL="$(mktemp)"
  sed -n '/^# FICHEROS/,$p' "$PKG/MANIFIESTO.txt" | tail -n +2 > "$LISTA_MF"
  [ -s "$LISTA_MF" ] || fatal "MANIFIESTO.txt sin lista de ficheros."
  ( cd "$PKG" && sha256sum -c --quiet "$LISTA_MF" ) >>"$LOG_FILE" 2>&1 \
    || fatal "Algún fichero del paquete no coincide con MANIFIESTO.txt (detalle en $LOG_FILE). No continúe."
  ( cd "$PKG" && find . -type f ! -name MANIFIESTO.txt | LC_ALL=C sort ) > "$LISTA_REAL"
  SOBRAN="$(sed -E 's/^[0-9a-f]{64}  //' "$LISTA_MF" | LC_ALL=C sort | LC_ALL=C comm -13 - "$LISTA_REAL" | tr '\n' ' ')"
  rm -f "$LISTA_MF" "$LISTA_REAL"
  [ -z "$SOBRAN" ] || fatal "El paquete contiene ficheros que no están en MANIFIESTO.txt: $SOBRAN"
  ok "Los $(sed -n '/^# FICHEROS/,$p' "$PKG/MANIFIESTO.txt" | grep -c '  \./') ficheros coinciden con MANIFIESTO.txt"

  NUEVA="$(mf VERSION)"; MINIMA="$(mf VERSION_ORIGEN_MINIMA)"; CON_IMAGENES="$(mf IMAGENES)"
  PLANTILLAS_SQL="$(mf PLANTILLAS)"
  printf '%s' "$NUEVA" | grep -qE '^[0-9][0-9A-Za-z._-]{0,40}$' || fatal "VERSION no válida en el manifiesto: '$NUEVA'"
  log "Paquete $(mf PAQUETE) · versión $NUEVA · commit $(mf COMMIT) · creado $(mf FECHA) en $(mf CREADO_EN)"
  [ -n "$(mf PLANTILLAS_REPID)" ] && log "Trae plantillas de preproducción: $(mf PLANTILLAS_REPID)"
fi

# =============================================================================
paso "2 · Servidor y versión"
# =============================================================================
PROBLEMAS=0
INSTALADA_INFO=""
[ -f "$APP_DIR/VERSION_INSTALADA" ] && INSTALADA_INFO=" ($(tr '\n' ' ' < "$APP_DIR/VERSION_INSTALADA"))"
log "Versión instalada: $ACTUAL$INSTALADA_INFO · dominio $DOMAIN"
if motivo="$(salud_ahora)"; then ok "LIMS en marcha y respondiendo (api, web y Caddy)"
else warn "El LIMS no está sano ahora mismo: $motivo"; PROBLEMAS=$((PROBLEMAS+1)); fi
if command -v timedatectl >/dev/null 2>&1; then
  [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null || echo no)" = "yes" ] \
    && ok "Reloj sincronizado ($(date '+%Y-%m-%d %H:%M %Z'))" \
    || warn "El reloj NO está sincronizado por NTP ($(date '+%Y-%m-%d %H:%M %Z')): revise la hora antes de seguir."
fi
DB_BYTES="$(psql_run -tAq -c "SELECT pg_database_size(current_database())" 2>/dev/null | tr -d '[:space:]' || echo 0)"
LIBRE_RESP="$(df -B1 --output=avail "$BACKUP_DIR" 2>/dev/null | tail -1 | tr -d ' ' || echo 0)"
if [ "${LIBRE_RESP:-0}" -gt $(( ${DB_BYTES:-0} + 2147483648 )) ]; then
  ok "Espacio para el respaldo en $BACKUP_DIR: $(( LIBRE_RESP / 1073741824 )) GB libres (base: $(( ${DB_BYTES:-0} / 1048576 )) MB)"
else
  warn "Poco espacio en $BACKUP_DIR para el respaldo previo ($(( ${LIBRE_RESP:-0} / 1073741824 )) GB libres)."; PROBLEMAS=$((PROBLEMAS+1))
fi
ULT="$(find "$BACKUP_DIR/diarios" -mindepth 1 -maxdepth 1 -type d -name '20*' 2>/dev/null | sort | tail -1 || true)"
[ -n "$ULT" ] && ok "Último respaldo diario: $(basename "$ULT")" || warn "No se encuentra ningún respaldo diario en $BACKUP_DIR/diarios"

PENDIENTES=()
if [ -n "$PKG" ]; then
  c="$(lims_version_cmp "$ACTUAL" "$MINIMA")"
  [ "$c" -ge 0 ] || fatal "Este paquete necesita que el servidor tenga al menos la versión $MINIMA y tiene $ACTUAL.
   Instale antes los paquetes intermedios."
  c="$(lims_version_cmp "$NUEVA" "$ACTUAL")"
  if [ "$c" -lt 0 ] && [ "$FORZAR" != "si" ]; then
    fatal "El paquete trae la versión $NUEVA, ANTERIOR a la instalada ($ACTUAL). Para volver atrás use --vuelta-atras <respaldo>."
  fi
  if [ "$c" -eq 0 ] && [ "$CON_IMAGENES" = "si" ] && [ "$FORZAR" != "si" ]; then
    fatal "El servidor ya tiene la versión $NUEVA. Para reinstalarla use --forzar."
  fi
  ok "Versión: $ACTUAL -> $NUEVA (mínima de origen $MINIMA)"

  if [ "$CON_IMAGENES" = "si" ]; then
    for f in "$PKG"/imagenes/*.tar.gz; do [ -e "$f" ] || fatal "El manifiesto dice que trae imágenes y no hay ninguna en imagenes/."; done
    TAM_IMG="$(du -sb "$PKG/imagenes" | cut -f1)"
    RAIZ_DOCKER="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)"
    LIBRE_DOCKER="$(df -B1 --output=avail "$RAIZ_DOCKER" | tail -1 | tr -d ' ')"
    [ "$LIBRE_DOCKER" -gt $(( TAM_IMG * 4 )) ] && ok "Espacio para las imágenes en $RAIZ_DOCKER: $(( LIBRE_DOCKER / 1073741824 )) GB libres" \
      || { warn "Poco espacio en $RAIZ_DOCKER para cargar las imágenes."; PROBLEMAS=$((PROBLEMAS+1)); }
  else
    for comp in api web; do
      docker image inspect "$REG/$comp:$NUEVA" >/dev/null 2>&1 || fatal "El paquete no trae imágenes y el servidor no tiene $REG/$comp:$NUEVA."
    done
    ok "Paquete sin imágenes: $REG/api|web:$NUEVA ya están en el servidor"
  fi
  for comp in api web; do
    docker image inspect "$REG/$comp:$ACTUAL" >/dev/null 2>&1 || fatal "No está la imagen actual $REG/$comp:$ACTUAL: sin ella no habría vuelta atrás."
  done

  # El compose nuevo tiene que funcionar con el .env actual (variables obligatorias).
  if docker compose -f "$PKG/codigo/docker-compose.onpremise.yml" --env-file "$ENV_FILE" config -q >>"$LOG_FILE" 2>&1; then
    ok "El docker-compose del paquete es válido con el .env actual"
  else
    fatal "El docker-compose del paquete no es válido con el .env actual (detalle en $LOG_FILE): falta alguna variable."
  fi
  FALTAN_VARS="$(grep -oE '^[A-Z][A-Z0-9_]*=' "$PKG/conf/env.onpremise.example" | tr -d '=' | sort -u \
                 | while read -r v; do grep -qE "^${v}=" "$ENV_FILE" || printf '%s ' "$v"; done)"
  [ -z "$FALTAN_VARS" ] || warn "Variables de la plantilla nueva que no están en el .env (toman su valor por defecto): $FALTAN_VARS"

  # SQL nuevos o cambiados respecto del registro _lims_instalacion.
  ORDEN_SH="$PKG/codigo/scripts/orden-sql.sh"
  while IFS= read -r f <&3; do
    [ -f "$f" ] || fatal "Falta en el paquete: $(basename "$f") (figura en ORDEN_SQL.txt)."
    case "$(rsql_estado "$f")" in
      nuevo|cambiado|schema-ya-creado) PENDIENTES+=("$f") ;;
    esac
  done 3< <(rsql_lista_orden "$PKG/codigo/packages/db" "$ORDEN_SH" sin-demo)
  if [ -n "$PLANTILLAS_SQL" ]; then
    [ -f "$PKG/$PLANTILLAS_SQL" ] || fatal "Falta $PLANTILLAS_SQL en el paquete."
    case "$(rsql_estado "$PKG/$PLANTILLAS_SQL")" in nuevo|cambiado) PENDIENTES+=("$PKG/$PLANTILLAS_SQL") ;; esac
  fi
  if [ "${#PENDIENTES[@]}" -gt 0 ]; then
    log "SQL que se aplicarán, en este orden:"
    for f in "${PENDIENTES[@]}"; do printf '      · %-44s %s\n' "$(basename "$f")" "$(rsql_estado "$f")" | _t; done
  else
    ok "Ningún SQL pendiente: la base ya está al día con este paquete"
  fi
fi

if [ "$SOLO_VERIFICAR" = "si" ]; then
  paso "Modo --solo-verificar: no se ha cambiado nada."
  [ "$PROBLEMAS" -eq 0 ] && ok "Sin problemas que impidan actualizar." || warn "$PROBLEMAS problema(s): revíselos antes de actualizar."
  exit 0
fi
[ "$PROBLEMAS" -eq 0 ] || [ "$FORZAR" = "si" ] || fatal "$PROBLEMAS problema(s) previos (ver arriba). Corríjalos o use --forzar."

preguntar "Se actualizará el LIMS de $ACTUAL a $NUEVA. Durante unos minutos no estará disponible para los usuarios." \
  || { log "Cancelado: no se ha cambiado nada."; exit 0; }

# =============================================================================
paso "3 · Parada de api y web y respaldo previo"
# =============================================================================
EN_CURSO="si"
SERVICIOS_ACTIVOS="$($COMPOSE ps --services --status running 2>/dev/null | tr '\n' ' ' || true)"
log "Deteniendo api y web (el LIMS queda en mantenimiento)..."
$COMPOSE stop api web >>"$LOG_FILE" 2>&1 || fatal "No se pudieron detener api y web."

RESP_NOMBRE="pre-$NUEVA-$FECHA"
RESP="$BACKUP_DIR/$RESP_NOMBRE"
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
mkdir -m 700 "$RESP"
{
  echo "# Respaldo previo a la actualización (actualizar-lims.sh)"
  echo "VERSION_ANTERIOR=$ACTUAL"
  echo "VERSION_NUEVA=$NUEVA"
  echo "PAQUETE=$(mf PAQUETE)"
  echo "COMMIT_NUEVO=$(mf COMMIT)"
  echo "FECHA=$(date '+%Y-%m-%dT%H:%M:%S%z')"
  echo "SERVICIOS_ACTIVOS=$SERVICIOS_ACTIVOS"
} > "$RESP/ESTADO.txt"

log "Volcando $PGDB (pg_dump -Fc)..."
$COMPOSE exec -T postgres pg_dump -U "$PGU" -d "$PGDB" -Fc -Z6 -f "/backup/$RESP_NOMBRE/lims_idic.dump" >>"$LOG_FILE" 2>&1 \
  || fatal "Falló pg_dump de $PGDB."
N="$($COMPOSE exec -T postgres pg_restore -l "/backup/$RESP_NOMBRE/lims_idic.dump" 2>>"$LOG_FILE" | grep -cv '^;' || true)"
[ "${N:-0}" -gt 100 ] || fatal "El volcado de $PGDB no se puede leer con pg_restore -l ($N objetos)."
ok "lims_idic.dump · $(du -h "$RESP/lims_idic.dump" | cut -f1) · $N objetos (pg_restore -l)"
if [ "$(psql_adm -tAq -c "SELECT 1 FROM pg_database WHERE datname='$MBDB'" 2>/dev/null | tr -d '[:space:]')" = "1" ]; then
  $COMPOSE exec -T postgres pg_dump -U "$PGU" -d "$MBDB" -Fc -Z6 -f "/backup/$RESP_NOMBRE/lims_metabase.dump" >>"$LOG_FILE" 2>&1 \
    || fatal "Falló pg_dump de $MBDB."
  N="$($COMPOSE exec -T postgres pg_restore -l "/backup/$RESP_NOMBRE/lims_metabase.dump" 2>>"$LOG_FILE" | grep -cv '^;' || true)"
  [ "${N:-0}" -gt 10 ] || fatal "El volcado de $MBDB no se puede leer con pg_restore -l."
  ok "lims_metabase.dump · $(du -h "$RESP/lims_metabase.dump" | cut -f1) · $N objetos (pg_restore -l)"
fi
install -m 600 -o root -g root "$ENV_FILE" "$RESP/env.bak"
UNIDADES_LIMS=()
for u in /etc/systemd/system/lims-*.service /etc/systemd/system/lims-*.timer; do [ -e "$u" ] && UNIDADES_LIMS+=("${u#/}"); done
( cd / && tar -czf "$RESP/config.tar.gz" --exclude="${APP_DIR#/}/ibis" --exclude="${APP_DIR#/}/instrumentos" "${APP_DIR#/}" \
     "${UNIDADES_LIMS[@]}" ) >>"$LOG_FILE" 2>&1 \
  || fatal "No se pudo copiar la configuración de $APP_DIR."
ok "Copia del .env y de $APP_DIR (config.tar.gz)"
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E "^($REG/|lims-rollback-)" > "$RESP/imagenes.txt" || true
chmod 600 "$RESP"/*
( cd "$RESP" && sha256sum lims_idic.dump env.bak config.tar.gz > SHA256SUMS \
    && { [ ! -f lims_metabase.dump ] || sha256sum lims_metabase.dump >> SHA256SUMS; } && chmod 600 SHA256SUMS )
ok "Respaldo completo en $RESP"

# =============================================================================
paso "4 · Imágenes"
# =============================================================================
docker tag "$REG/api:$ACTUAL" "lims-rollback-api:$ACTUAL"
docker tag "$REG/web:$ACTUAL" "lims-rollback-web:$ACTUAL"
ok "Versión actual etiquetada para volver atrás: lims-rollback-api:$ACTUAL · lims-rollback-web:$ACTUAL"
if [ "$CON_IMAGENES" = "si" ]; then
  for f in "$PKG"/imagenes/*.tar.gz; do
    printf '    cargando %s\n' "$(basename "$f")" | _t
    docker load -i "$f" >>"$LOG_FILE" 2>&1 || fatal "Falló docker load de $(basename "$f")."
  done
fi
for comp in api web; do
  docker image inspect "$REG/$comp:$NUEVA" >/dev/null 2>&1 || fatal "Tras la carga no existe $REG/$comp:$NUEVA."
done
ok "Imágenes $REG/api:$NUEVA y $REG/web:$NUEVA presentes"

# =============================================================================
paso "5 · SQL, guiones y configuración"
# =============================================================================
CAMBIO_COMPOSE="no"; CAMBIO_CADDY="no"
cmp -s "$PKG/codigo/docker-compose.onpremise.yml" "$APP_DIR/docker-compose.onpremise.yml" || CAMBIO_COMPOSE="si"
cmp -s "$PKG/conf/Caddyfile.onpremise" "$APP_DIR/Caddyfile.onpremise" || CAMBIO_CADDY="si"
install -m 644 "$PKG/codigo/docker-compose.onpremise.yml" "$APP_DIR/docker-compose.onpremise.yml"
install -m 644 "$PKG/conf/Caddyfile.onpremise" "$APP_DIR/Caddyfile.onpremise"
mkdir -p "$APP_DIR/packages/db" "$APP_DIR/scripts" "$APP_DIR/deploy/lib"
cp "$PKG"/codigo/packages/db/*.sql "$PKG/codigo/packages/db/ORDEN_SQL.txt" "$APP_DIR/packages/db/"
cp "$PKG/codigo/scripts/orden-sql.sh" "$APP_DIR/scripts/"
cp -r "$PKG/codigo/scripts/backup" "$PKG/codigo/scripts/metabase" "$APP_DIR/scripts/"
[ -d "$PKG/conf/monitorizacion" ] && cp -r "$PKG/conf/monitorizacion" "$APP_DIR/"
cp "$PKG/lib/comun-lims.sh" "$APP_DIR/deploy/lib/"
for g in actualizar-lims.sh cambiar-red.sh endurecer-servidor.sh instalar-onpremise.sh; do
  [ -f "$PKG/$g" ] && install -m 750 "$PKG/$g" "$APP_DIR/deploy/$g"
done
for d in GUIA_ONPREMISE.md PITR.md; do [ -f "$PKG/$d" ] && install -m 644 "$PKG/$d" "$APP_DIR/$d"; done
chmod 755 "$APP_DIR"/scripts/*.sh "$APP_DIR"/scripts/backup/*.sh "$APP_DIR"/scripts/metabase/*.sh "$APP_DIR"/monitorizacion/*.sh 2>/dev/null || true
# Unidades systemd del LIMS: se actualizan las que ya existen (no se activan nuevas).
if [ -d "$PKG/conf/systemd" ] && [ -d /run/systemd/system ]; then
  UNIDADES=0
  for u in "$PKG"/conf/systemd/*.service "$PKG"/conf/systemd/*.timer; do
    [ -e "$u" ] || continue
    dest="/etc/systemd/system/$(basename "$u")"
    if [ -f "$dest" ] && ! cmp -s "$u" "$dest"; then install -m 644 "$u" "$dest"; UNIDADES=$((UNIDADES+1)); fi
  done
  [ "$UNIDADES" -gt 0 ] && systemctl daemon-reload && ok "$UNIDADES unidad(es) systemd actualizadas"
fi
ok "Guiones y configuración copiados a $APP_DIR (compose cambiado: $CAMBIO_COMPOSE · Caddyfile cambiado: $CAMBIO_CADDY)"

rsql_preparar_tabla
if [ "${#PENDIENTES[@]}" -gt 0 ]; then
  log "Aplicando ${#PENDIENTES[@]} SQL (ON_ERROR_STOP, una transacción por fichero)..."
  for f in "${PENDIENTES[@]}"; do
    nombre="$(basename "$f")"; suma="$(rsql_sha "$f")"
    if [ "$(rsql_estado "$f")" = "schema-ya-creado" ]; then
      rsql_registrar "$nombre" "$suma" "$NUEVA"
      printf '    · %-44s (base ya creada: solo se registra)\n' "$nombre" | _t
      continue
    fi
    OPCIONES=(-X -q -v ON_ERROR_STOP=1 -U "$PGU" -d "$PGDB")
    if rsql_gestiona_transaccion "$f"; then
      TX="su propia transacción"
    else
      OPCIONES+=(--single-transaction); TX="una transacción"
    fi
    printf '    · %-44s aplicando (%s)...\n' "$nombre" "$TX" | _t
    # Se anota ANTES de aplicarlo: si falla a medias, la vuelta atrás sabe que la base cambió.
    printf 'SQL_APLICADO=%s\n' "$nombre" >> "$RESP/ESTADO.txt"
    if ! $COMPOSE exec -T postgres psql "${OPCIONES[@]}" < "$f" >>"$LOG_FILE" 2>&1; then
      grep -E 'ERROR:' "$LOG_FILE" | tail -3 | sed 's/^/        /' | _t >&2 || true
      fatal "Falló $nombre."
    fi
    rsql_registrar "$nombre" "$suma" "$NUEVA"
  done
  ok "SQL aplicados y registrados en _lims_instalacion"
fi

# =============================================================================
paso "6 · Arranque de la versión $NUEVA"
# =============================================================================
lims_fijar_env "$ENV_FILE" LIMS_VERSION "$NUEVA"
chmod 600 "$ENV_FILE"
if [ "$CAMBIO_COMPOSE" = "si" ]; then
  # Mismos servicios que estaban en marcha (si el BI estaba apagado, sigue apagado).
  # shellcheck disable=SC2086
  $COMPOSE up -d $SERVICIOS_ACTIVOS api web >>"$LOG_FILE" 2>&1 || fatal "Falló docker compose up."
else
  $COMPOSE up -d api web >>"$LOG_FILE" 2>&1 || fatal "Falló docker compose up -d api web."
fi
if [ "$CAMBIO_CADDY" = "si" ]; then
  $COMPOSE restart caddy >>"$LOG_FILE" 2>&1 || fatal "No se pudo reiniciar Caddy con el Caddyfile nuevo."
fi
log "Esperando a que api y web respondan (hasta ${ESPERA_S}s)..."
esperar_salud || fatal "La versión $NUEVA no responde correctamente."
ok "Versión $NUEVA en marcha: /api/health y la pantalla de ingreso responden a través de Caddy"

EN_CURSO="no"
trap - ERR
printf 'VERSION=%s\nCOMMIT=%s\nINSTALADA=%s\nPAQUETE=%s\n' "$NUEVA" "$(mf COMMIT)" "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$(mf PAQUETE)" > "$APP_DIR/VERSION_INSTALADA"
chmod 644 "$APP_DIR/VERSION_INSTALADA"
printf 'RESULTADO=correcta %s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" >> "$RESP/ESTADO.txt"

cat <<TXT | _t

╔══════════════════════════════════════════════════════════════════════╗
║  LIMS IDIC · actualización completada                         AIUKEN ║
╚══════════════════════════════════════════════════════════════════════╝
  Versión       : $ACTUAL  ->  $NUEVA
  SQL aplicados : ${#PENDIENTES[@]}
  Respaldo      : $RESP
  Registro      : $LOG_FILE

  Compruebe ahora desde un PC del IDIC: https://$DOMAIN (ingreso y una OT).
  Si algo no va bien, vuelva a la versión $ACTUAL con:
    sudo $APP_DIR/deploy/actualizar-lims.sh --vuelta-atras $RESP
  No borre las imágenes $REG/*:$ACTUAL ni lims-rollback-*:$ACTUAL hasta que
  la versión nueva lleve unos días estable.
TXT
