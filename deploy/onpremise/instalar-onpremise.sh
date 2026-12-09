#!/usr/bin/env bash
# =============================================================================
# LIMS IDIC · Instalador ON-PREMISE · Ejército de Chile · Aiuken
# =============================================================================
# Para un servidor Linux LIMPIO y AISLADO (sin salida a Internet).
# Se ejecuta desde el kit extraído del USB. No descarga NADA de la red.
#
#   sudo ./instalar-onpremise.sh                 # instalación de producción
#   sudo ./instalar-onpremise.sh --autofirmado   # genera cert. autofirmado
#   sudo ./instalar-onpremise.sh --con-datos-demo    # incluye seeds de ejemplo
#   sudo ./instalar-onpremise.sh --solo-verificar    # diagnóstico, no cambia nada
#   sudo ./instalar-onpremise.sh --estricto          # se detiene al primer error SQL
#
# IDEMPOTENTE: se puede reejecutar tantas veces como haga falta. Registra en la
# tabla `_lims_instalacion` qué SQL se aplicó y con qué checksum, y omite los ya
# aplicados sin cambios. Si un script cambia (actualización), lo reaplica.
# =============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/lims-idic}"
KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE="docker compose -f $APP_DIR/docker-compose.onpremise.yml --env-file $APP_DIR/.env"
LOG_FILE="/var/log/lims-instalacion-$(date +%Y%m%d-%H%M%S).log"

AUTOFIRMADO="no"
CON_DEMO="no"
SOLO_VERIFICAR="no"
ESTRICTO="no"

# --- Presentación -------------------------------------------------------------
log()   { printf '\033[1;34m>>\033[0m %s\n' "$*" | tee -a "$LOG_FILE"; }
ok()    { printf '\033[1;32m ✓\033[0m %s\n' "$*" | tee -a "$LOG_FILE"; }
warn()  { printf '\033[1;33m ⚠\033[0m %s\n' "$*" | tee -a "$LOG_FILE" >&2; }
fatal() { printf '\033[1;31m ✗ ERROR:\033[0m %s\n' "$*" | tee -a "$LOG_FILE" >&2; exit 1; }
paso()  { printf '\n\033[1;37m─── %s\033[0m\n' "$*" | tee -a "$LOG_FILE"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --autofirmado)    AUTOFIRMADO="si"; shift ;;
    --con-datos-demo) CON_DEMO="si"; shift ;;
    --solo-verificar) SOLO_VERIFICAR="si"; shift ;;
    --estricto)       ESTRICTO="si"; shift ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) fatal "Argumento desconocido: $1" ;;
  esac
done

touch "$LOG_FILE" 2>/dev/null || { echo "Ejecute como root."; exit 1; }
# El registro detalla la instalación (rutas, versiones, salida de los SQL): solo
# lo lee root. Las contraseñas NO se escriben aquí en ningún caso.
chmod 600 "$LOG_FILE" 2>/dev/null || true
log "LIMS IDIC · instalación on-premise · $(date '+%Y-%m-%d %H:%M:%S')"
log "Registro completo en: $LOG_FILE"

# =============================================================================
paso "1/9 · Prerequisitos del servidor"
# =============================================================================
[ "$(id -u)" -eq 0 ] || fatal "Debe ejecutarse como root (use sudo)."

# SO
if [ -r /etc/os-release ]; then
  . /etc/os-release
  ok "Sistema: ${PRETTY_NAME:-desconocido}"
  case "${ID:-}" in
    ubuntu|debian|rocky|almalinux|rhel|centos) : ;;
    *) warn "Distribución no validada por Aiuken. Se continúa, pero pruebe antes en un entorno igual." ;;
  esac
else
  warn "No se pudo identificar la distribución."
fi

# Arquitectura: las imágenes del kit son linux/amd64.
ARCH="$(uname -m)"
[ "$ARCH" = "x86_64" ] || fatal "Arquitectura $ARCH no soportada: el kit contiene imágenes linux/amd64."
ok "Arquitectura: $ARCH"

# Docker (debe venir preinstalado: aquí no hay Internet para get.docker.com)
command -v docker >/dev/null 2>&1 || fatal \
  "Docker no está instalado y este servidor no tiene Internet.
   Instálelo desde los paquetes .deb/.rpm del repositorio interno del Ejército
   o desde el USB del kit. Ver GUIA_ONPREMISE.md §3.1."
docker info >/dev/null 2>&1 || fatal "El demonio Docker no responde (¿systemctl start docker?)."
docker compose version >/dev/null 2>&1 || fatal \
  "Falta el plugin 'docker compose' v2. Ver GUIA_ONPREMISE.md §3.1."
ok "Docker $(docker --version | awk '{print $3}' | tr -d ,) · Compose $(docker compose version --short)"

# Recursos. Mínimos de Aiuken para el IDIC: 8 CPU, 16 GB RAM, 200 GB libres.
CPUS="$(nproc)"
RAM_MB="$(free -m | awk '/^Mem:/{print $2}')"
[ "$CPUS" -ge 4 ]      || warn "Solo $CPUS CPU. Recomendado: 8 (mínimo 4)."
[ "$RAM_MB" -ge 15000 ] || warn "Solo ${RAM_MB} MB de RAM. Recomendado: 16 GB. Postgres está configurado para 16 GB (shared_buffers=2GB): con menos, ajuste docker-compose.onpremise.yml."
ok "Recursos: ${CPUS} CPU · ${RAM_MB} MB RAM"

# Reloj: un desfase invalida la verificación del certificado y los sellos de
# tiempo de la cadena de custodia. En un sitio aislado no hay NTP público.
if command -v timedatectl >/dev/null 2>&1; then
  SINCRO="$(timedatectl show -p NTPSynchronized --value 2>/dev/null || echo no)"
  [ "$SINCRO" = "yes" ] || warn "El reloj NO está sincronizado por NTP. Configure el servidor NTP interno del cuartel: la trazabilidad del laboratorio y la validez del certificado dependen de la hora. Ver GUIA_ONPREMISE.md §3.3."
  ok "Hora del sistema: $(date '+%Y-%m-%d %H:%M:%S %Z')"
fi

if [ "$SOLO_VERIFICAR" = "si" ]; then
  paso "Modo --solo-verificar: no se ha modificado nada."
  exit 0
fi

# =============================================================================
paso "2/9 · Verificación de integridad del kit"
# =============================================================================
[ -d "$KIT_DIR/imagenes" ] || fatal "No se encuentra $KIT_DIR/imagenes. ¿Kit incompleto?"
if [ -f "$KIT_DIR/imagenes/SHA256SUMS" ]; then
  log "Comprobando SHA-256 de los artefactos (puede tardar unos minutos)..."
  ( cd "$KIT_DIR/imagenes" && sha256sum -c SHA256SUMS ) >>"$LOG_FILE" 2>&1 \
    || fatal "CHECKSUM INCORRECTO. El medio físico está corrupto o alterado.
   NO continúe: reescriba el USB desde el paquete original y repita."
  ok "Todos los artefactos íntegros ($(wc -l < "$KIT_DIR/imagenes/SHA256SUMS") ficheros)"
else
  warn "No hay SHA256SUMS en el kit: no se puede verificar la integridad."
fi

# =============================================================================
paso "3/9 · Carga de imágenes Docker desde el kit (sin red)"
# =============================================================================
CARGADAS=0
for tar in "$KIT_DIR"/imagenes/*.tar.gz; do
  [ -e "$tar" ] || fatal "No hay imágenes .tar.gz en el kit."
  printf '    cargando %s\n' "$(basename "$tar")" | tee -a "$LOG_FILE"
  # docker load es idempotente: si la imagen ya está, no hace nada.
  docker load -i "$tar" >>"$LOG_FILE" 2>&1 || fatal "Falló docker load de $(basename "$tar")"
  CARGADAS=$((CARGADAS+1))
done
ok "$CARGADAS imágenes cargadas en el demonio local"

# =============================================================================
paso "4/9 · Despliegue del código y la configuración en $APP_DIR"
# =============================================================================
mkdir -p "$APP_DIR"
cp -r "$KIT_DIR/codigo/." "$APP_DIR/"
cp "$KIT_DIR/conf/Caddyfile.onpremise" "$APP_DIR/"
cp -r "$KIT_DIR/conf/monitorizacion" "$APP_DIR/"
# La guía acompaña al sistema: las unidades systemd la referencian en
# Documentation= y el operador la necesita en el sitio, no en el USB.
cp "$KIT_DIR/GUIA_ONPREMISE.md" "$APP_DIR/" 2>/dev/null || true
# PITR.md: las unidades lims-basebackup la referencian en Documentation= y el
# operador la necesita en el sitio para las restauraciones a un instante.
cp "$KIT_DIR/PITR.md" "$APP_DIR/" 2>/dev/null || true
chmod +x "$APP_DIR"/scripts/backup/*.sh "$APP_DIR"/scripts/metabase/*.sh "$APP_DIR"/monitorizacion/*.sh 2>/dev/null || true
[ -f "$APP_DIR/scripts/metabase/crear-usuario-lectura.sh" ] \
  || warn "El kit no trae scripts/metabase/crear-usuario-lectura.sh (kit anterior): el BI no podrá habilitar lims_lectura. Regenere el kit."
ok "Código, SQL y configuración desplegados"

# =============================================================================
paso "5/9 · Fichero .env y secretos"
# =============================================================================
generar_secreto() {
  # 32 bytes de /dev/urandom en base64url: ~43 caracteres, sin caracteres que
  # rompan el parseo del .env ni las cadenas de conexión (nada de ':' '@' '/').
  openssl rand -base64 32 | tr -d '\n=+/' | cut -c1-40
}
command -v openssl >/dev/null || fatal "Falta openssl (necesario para generar secretos)."

if [ ! -f "$APP_DIR/.env" ]; then
  log "No existe .env: se genera desde la plantilla con secretos aleatorios..."
  cp "$KIT_DIR/conf/env.onpremise.example" "$APP_DIR/.env"
  for var in POSTGRES_PASSWORD LIMS_APP_PASSWORD METABASE_DB_PASSWORD JWT_SECRET CLAVE_CIFRADO_SECRETOS REDIS_PASSWORD MINIO_ROOT_PASSWORD RESPALDO_CLAVE METABASE_LECTURA_PASSWORD; do
    sec="$(generar_secreto)"
    # Delimitador '|' para no chocar con '/' del base64.
    sed -i "s|^${var}=<<GENERAR>>|${var}=${sec}|" "$APP_DIR/.env"
  done
  chmod 600 "$APP_DIR/.env"; chown root:root "$APP_DIR/.env"
  ok "Generado $APP_DIR/.env con secretos fuertes (chmod 600)"
  warn "REVISE $APP_DIR/.env ANTES DE CONTINUAR: ajuste DOMAIN al nombre DNS real
   del servidor (debe coincidir con el certificado) y los datos del relay SMTP.
   Después vuelva a ejecutar este instalador."
  exit 0
else
  ok "Se reutiliza el .env existente"
  chmod 600 "$APP_DIR/.env"
fi

# Fija VAR=valor en el .env (reemplaza la línea, activa o comentada, o la añade).
# No imprime el valor: se usa también con secretos.
fijar_env() {
  local var="$1" valor="$2"
  if grep -qE "^${var}=" "$APP_DIR/.env"; then
    sed -i "s|^${var}=.*|${var}=${valor}|" "$APP_DIR/.env"
  elif grep -qE "^# ?${var}=" "$APP_DIR/.env"; then
    sed -i "0,/^# \?${var}=.*/s||${var}=${valor}|" "$APP_DIR/.env"
  else
    printf '%s=%s\n' "$var" "$valor" >> "$APP_DIR/.env"
  fi
}

# Contraseña del usuario de solo lectura del BI (lims_lectura). Un .env de una
# versión anterior puede no traerla: se genera aquí, sin mostrarla.
if ! grep -qE '^METABASE_LECTURA_PASSWORD=.{16,}' "$APP_DIR/.env" \
   || grep -qE '^METABASE_LECTURA_PASSWORD=<<GENERAR>>' "$APP_DIR/.env"; then
  fijar_env METABASE_LECTURA_PASSWORD "$(generar_secreto)"
  ok "Generada la contraseña del usuario de solo lectura del BI (METABASE_LECTURA_PASSWORD, en el .env)"
fi
# Administrador de Metabase (lo crea el instalador en el paso 9). Un .env de
# una versión anterior no trae estas líneas.
if ! grep -qE '^METABASE_ADMIN_PASSWORD=.{16,}' "$APP_DIR/.env"    || grep -qE '^METABASE_ADMIN_PASSWORD=<<GENERAR>>' "$APP_DIR/.env"; then
  # Metabase exige al menos una cifra: se asegura con el sufijo.
  fijar_env METABASE_ADMIN_PASSWORD "$(generar_secreto)7"
  ok "Generada la contraseña del administrador de Metabase (METABASE_ADMIN_PASSWORD, en el .env)"
fi
grep -qE '^METABASE_ADMIN_EMAIL=.+@' "$APP_DIR/.env" || fijar_env METABASE_ADMIN_EMAIL "bi-admin@idic.local"
# Contraseña de Redis (pentest SAST-28). Un .env anterior no la trae.
if ! grep -qE '^REDIS_PASSWORD=.{20,}' "$APP_DIR/.env"    || grep -qE '^REDIS_PASSWORD=<<GENERAR>>' "$APP_DIR/.env"; then
  fijar_env REDIS_PASSWORD "$(generar_secreto)"
  ok "Generada la contraseña de Redis (REDIS_PASSWORD, en el .env)"
fi
# Clave de cifrado de secretos (pentest SAST-37/36). Un .env anterior no la trae:
# se genera UNA vez y no se vuelve a tocar (cambiarla deja ilegibles los secretos).
if ! grep -qE '^CLAVE_CIFRADO_SECRETOS=.{32,}' "$APP_DIR/.env"    || grep -qE '^CLAVE_CIFRADO_SECRETOS=<<GENERAR>>' "$APP_DIR/.env"; then
  if grep -qE '^CLAVE_CIFRADO_SECRETOS=.+' "$APP_DIR/.env" && ! grep -qE '^CLAVE_CIFRADO_SECRETOS=<<GENERAR>>' "$APP_DIR/.env"; then
    warn "CLAVE_CIFRADO_SECRETOS tiene menos de 32 caracteres: se deja como está; corríjala a mano."
  else
    fijar_env CLAVE_CIFRADO_SECRETOS "$(generar_secreto)$(generar_secreto | cut -c1-8)"
    ok "Generada la clave de cifrado de secretos (CLAVE_CIFRADO_SECRETOS, en el .env): guárdela con los respaldos"
  fi
fi

# Roles de base de datos sin superusuario (pentest INF-81/85): la API entra con
# lims_app y Metabase guarda su configuración con lims_metabase. Un .env de una
# versión anterior no trae sus contraseñas: se generan aquí, sin mostrarlas.
for var in LIMS_APP_PASSWORD METABASE_DB_PASSWORD; do
  if ! grep -qE "^${var}=.{20,}" "$APP_DIR/.env" || grep -qE "^${var}=<<GENERAR>>" "$APP_DIR/.env"; then
    fijar_env "$var" "$(generar_secreto)"
    ok "Generada la contraseña $var (en el .env)"
  fi
done

# Accesos de prueba por perfil (pentest INF-05/06/89): en una instalación de
# producción (sin --con-datos-demo) no se definen. Un .env heredado de una
# instalación de pruebas los traía activos y con la clave visible en la
# pantalla de ingreso: se retiran las líneas.
if [ "$CON_DEMO" != "si" ] && grep -qE '^[[:space:]]*ACCESOS_DEMO(_CLAVE|_MOSTRAR_CLAVE)?=' "$APP_DIR/.env"; then
  sed -i -E '/^[[:space:]]*ACCESOS_DEMO(_CLAVE|_MOSTRAR_CLAVE)?=/d' "$APP_DIR/.env"
  warn "Se retiraron ACCESOS_DEMO, ACCESOS_DEMO_CLAVE y ACCESOS_DEMO_MOSTRAR_CLAVE del .env:
   en producción no hay accesos de prueba. Desactive además las cuentas demo.* si existen."
fi

set -a; . "$APP_DIR/.env"; set +a
# Instalación de producción: aunque el entorno del operador las tuviera, no pasan al compose.
[ "$CON_DEMO" = "si" ] || unset ACCESOS_DEMO ACCESOS_DEMO_CLAVE ACCESOS_DEMO_MOSTRAR_CLAVE

# --- Validación estricta: se falla, no se inventan valores por defecto --------
FALLOS=0
exigir() {
  local nombre="$1" valor="${2:-}" minimo="${3:-1}"
  if [ -z "$valor" ]; then
    warn "$nombre está vacío en .env"; FALLOS=$((FALLOS+1)); return
  fi
  if [ "$valor" = "<<GENERAR>>" ]; then
    warn "$nombre sigue con el marcador <<GENERAR>>"; FALLOS=$((FALLOS+1)); return
  fi
  if printf '%s' "$valor" | grep -qiE 'CAMBIAR|changeme|password|123456|admin$'; then
    warn "$nombre contiene un valor de ejemplo o trivial"; FALLOS=$((FALLOS+1)); return
  fi
  if [ "${#valor}" -lt "$minimo" ]; then
    warn "$nombre es demasiado corto (${#valor} < $minimo caracteres)"; FALLOS=$((FALLOS+1)); return
  fi
}
exigir DOMAIN              "${DOMAIN:-}"              4
exigir LIMS_VERSION        "${LIMS_VERSION:-}"        1
exigir LIMS_DATA_DIR       "${LIMS_DATA_DIR:-}"       1
exigir POSTGRES_USER       "${POSTGRES_USER:-}"       3
exigir POSTGRES_DB         "${POSTGRES_DB:-}"         3
exigir POSTGRES_PASSWORD   "${POSTGRES_PASSWORD:-}"   20
exigir LIMS_APP_PASSWORD   "${LIMS_APP_PASSWORD:-}"   20
exigir METABASE_DB_PASSWORD "${METABASE_DB_PASSWORD:-}" 20
# La API aborta el arranque si JWT_SECRET < 32; se exige aquí para fallar antes
# y con un mensaje comprensible, no con un contenedor en bucle de reinicio.
exigir JWT_SECRET          "${JWT_SECRET:-}"          32
exigir CLAVE_CIFRADO_SECRETOS "${CLAVE_CIFRADO_SECRETOS:-}" 32
exigir REDIS_PASSWORD      "${REDIS_PASSWORD:-}"      20
exigir RESPALDO_CLAVE      "${RESPALDO_CLAVE:-}"      20
exigir MINIO_ROOT_USER     "${MINIO_ROOT_USER:-}"     3
exigir MINIO_ROOT_PASSWORD "${MINIO_ROOT_PASSWORD:-}" 20
# BI_ACTIVO se decide en el paso 6; se valida aquí para no descubrir un valor
# erróneo después de cargar las imágenes (varios minutos).
case "${BI_ACTIVO:-auto}" in
  si|no|auto) : ;;
  *) warn "BI_ACTIVO='${BI_ACTIVO}' no es válido: use si, no o auto"; FALLOS=$((FALLOS+1)) ;;
esac
case "${POSTGRES_USER:-}" in
  lims_app|lims_metabase|lims_lectura)
    warn "POSTGRES_USER no puede ser $POSTGRES_USER: es un rol reservado sin privilegios."; FALLOS=$((FALLOS+1)) ;;
esac
[ "$FALLOS" -eq 0 ] || fatal "$FALLOS problema(s) en $APP_DIR/.env. Corríjalos y reejecute."
ok "Secretos y variables validados"

# Las imágenes del .env deben existir tras el docker load.
for img in "${LIMS_REGISTRY:-lims-idic}/api:${LIMS_VERSION}" \
           "${LIMS_REGISTRY:-lims-idic}/web:${LIMS_VERSION}" \
           "${CADDY_IMAGE:-caddy:2.11.9-alpine}" "${POSTGRES_IMAGE:-postgres:16.16-alpine}" \
           "${REDIS_IMAGE:-redis:7.4.12-alpine3.22}" "${MINIO_IMAGE:-minio/minio:lims-idic}" \
           "${METABASE_IMAGE:-metabase/metabase:v0.62.19.6}"; do
  docker image inspect "$img" >/dev/null 2>&1 \
    || fatal "La imagen '$img' no está cargada. ¿LIMS_VERSION del .env coincide con el kit?
   Imágenes disponibles: $(docker images --format '{{.Repository}}:{{.Tag}}' | tr '\n' ' ')"
done
ok "Las 7 imágenes requeridas están presentes"

# =============================================================================
paso "6/9 · Directorios de datos y certificado TLS"
# =============================================================================
mkdir -p "$LIMS_DATA_DIR"/{postgres,redis,minio,metabase,certs,caddy/data,caddy/config}
mkdir -p "${LIMS_BACKUP_DIR:-/srv/lims-backup}"/{diarios,semanales,mensuales,wal,basebackups,portables}
chmod 700 "$LIMS_DATA_DIR/certs" "${LIMS_BACKUP_DIR:-/srv/lims-backup}"
# Carpetas de intercambio con IBIS. Si no existen, Docker las crea como root al
# montar el volumen y el ETL de la API no puede mover los XML ya procesados.
IBIS_HOST_DIR="${IBIS_DIR:-$APP_DIR/ibis}"
case "$IBIS_HOST_DIR" in /*) : ;; *) IBIS_HOST_DIR="$APP_DIR/${IBIS_HOST_DIR#./}" ;; esac
mkdir -p "$IBIS_HOST_DIR"/{entrada,procesados,errores}
# Carpeta de los instrumentos (lectura automática, §4.4.6): misma razón.
INSTR_HOST_DIR="${INSTRUMENTOS_HOST_DIR:-$APP_DIR/instrumentos}"
case "$INSTR_HOST_DIR" in /*) : ;; *) INSTR_HOST_DIR="$APP_DIR/${INSTR_HOST_DIR#./}" ;; esac
mkdir -p "$INSTR_HOST_DIR"
# WAL archiving (PITR): el directorio wal/ se monta como /walarchive y lo escribe
# el archivador de PostgreSQL, que corre como el usuario `postgres` (uid 70 en
# alpine), NO como root. Se le cede la propiedad DESPUÉS de levantar el stack
# (paso 7), desde dentro del contenedor, para acertar con el uid sea cual sea la
# imagen. Aquí solo se fijan permisos 700 (datos sensibles). Ver PITR.md.
chmod 700 "${LIMS_BACKUP_DIR:-/srv/lims-backup}"/wal "${LIMS_BACKUP_DIR:-/srv/lims-backup}"/basebackups
# MinIO, Metabase y la API no corren como root dentro del contenedor. La API
# (usuario node, uid 1000) mueve los XML de IBIS y los archivos de los
# instrumentos ya leídos: sus carpetas deben ser suyas.
chown -R 1000:1000 "$LIMS_DATA_DIR/minio" 2>/dev/null || true
# Redis corre como su usuario (uid 999, gid 1000), no como root (INF-58/61).
chown -R 999:1000 "$LIMS_DATA_DIR/redis" 2>/dev/null || true
chmod 700 "$LIMS_DATA_DIR/redis" "$LIMS_DATA_DIR/minio" 2>/dev/null || true
chown -R 1000:1000 "$IBIS_HOST_DIR" "$INSTR_HOST_DIR" 2>/dev/null || true
chown -R 2000:2000 "$LIMS_DATA_DIR/metabase" 2>/dev/null || true
ok "Árbol de datos en $LIMS_DATA_DIR"

CERT="$LIMS_DATA_DIR/certs/lims.crt"
KEY="$LIMS_DATA_DIR/certs/lims.key"
if [ ! -f "$CERT" ] || [ ! -f "$KEY" ]; then
  if [ "$AUTOFIRMADO" = "si" ]; then
    warn "Generando certificado AUTOFIRMADO para $DOMAIN."
    warn "Es válido para pruebas de aceptación, pero los navegadores mostrarán
   aviso de seguridad. Para producción, solicite el certificado a la CA
   interna del Ejército y sustituya estos ficheros (GUIA_ONPREMISE.md §4)."
    openssl req -x509 -newkey rsa:4096 -sha256 -days 825 -nodes \
      -keyout "$KEY" -out "$CERT" \
      -subj "/C=CL/O=Ejercito de Chile/OU=IDIC/CN=$DOMAIN" \
      -addext "subjectAltName=DNS:$DOMAIN,DNS:bi.$DOMAIN" >>"$LOG_FILE" 2>&1
    ok "Certificado autofirmado generado (825 días)"
  else
    fatal "Falta el certificado TLS:
     $CERT
     $KEY
   Coloque el certificado emitido por la CA del Ejército (crt con la cadena
   intermedia concatenada + clave sin contraseña) y reejecute.
   Para una prueba de aceptación puede usar: sudo $0 --autofirmado
   Detalles en GUIA_ONPREMISE.md §4."
  fi
fi
chmod 600 "$KEY"; chmod 644 "$CERT"; chown root:root "$KEY" "$CERT"

# Coherencia certificado <-> DOMAIN: un fallo aquí deja la web inaccesible y es
# dificilísimo de diagnosticar después.
if ! openssl x509 -in "$CERT" -noout -text | grep -qF "$DOMAIN"; then
  warn "El certificado no menciona '$DOMAIN' ni en CN ni en SAN. Los navegadores
   rechazarán la conexión. Verifique DOMAIN en .env y el certificado."
fi
CERT_FIN="$(openssl x509 -in "$CERT" -noout -enddate | cut -d= -f2)"
# La clave debe corresponder al certificado (modulus idéntico).
if [ "$(openssl x509 -noout -modulus -in "$CERT" | openssl md5)" \
   != "$(openssl rsa  -noout -modulus -in "$KEY"  | openssl md5)" ]; then
  fatal "El certificado y la clave privada NO se corresponden. Caddy no arrancará."
fi
ok "Certificado válido para $DOMAIN · caduca: $CERT_FIN"

# --- BI (Metabase) en https://bi.<DOMAIN> ------------------------------------
# BI_ACTIVO=si | no | auto (por defecto auto: se activa si el certificado cubre
# bi.<DOMAIN>). Activo => URL_BI apunta a https://bi.<DOMAIN> (salvo que el .env
# ya traiga otra) y, tras los SQL, se habilita el usuario de solo lectura
# lims_lectura. No activo => URL_BI vacía: el menú del LIMS dice que el BI no
# está configurado y el resumen no lo anuncia.
CERT_CUBRE_BI="no"
DOM_RE="$(printf '%s' "$DOMAIN" | sed 's/[.]/[.]/g')"
if openssl x509 -in "$CERT" -noout -text | grep -qE "DNS:(bi[.]${DOM_RE}|[*][.]${DOM_RE})([,[:space:]]|\$)"; then
  CERT_CUBRE_BI="si"
fi
case "${BI_ACTIVO:-auto}" in
  si)   BI_ON="si"
        [ "$CERT_CUBRE_BI" = "si" ] || warn "BI_ACTIVO=si pero el certificado no cubre bi.$DOMAIN: los navegadores
   rechazarán https://bi.$DOMAIN. Pida a la CA un certificado con ese SAN (GUIA_ONPREMISE.md §4.2)." ;;
  no)   BI_ON="no" ;;
  auto) BI_ON="$CERT_CUBRE_BI" ;;
esac
if [ "$BI_ON" = "si" ]; then
  if [ -z "${URL_BI:-}" ]; then
    URL_BI="https://bi.$DOMAIN"
    fijar_env URL_BI "$URL_BI"
  fi
  export URL_BI
  ok "BI (Metabase) activado: $URL_BI"
else
  if [ -n "${URL_BI:-}" ]; then
    warn "El BI no se activa (BI_ACTIVO=${BI_ACTIVO:-auto}, certificado para bi.$DOMAIN: $CERT_CUBRE_BI): se vacía URL_BI del .env."
  fi
  URL_BI=""
  fijar_env URL_BI ""
  export URL_BI
  log "BI (Metabase) no activado: el certificado no cubre bi.$DOMAIN o BI_ACTIVO=no. Para activarlo, ver GUIA_ONPREMISE.md §5.7."
fi

# =============================================================================
paso "7/9 · Arranque del stack"
# =============================================================================
# Primero solo PostgreSQL: los roles con que entran la API (lims_app) y Metabase
# (lims_metabase) tienen que existir antes de que esos servicios arranquen.
log "Levantando PostgreSQL (sin build, sin pull: todo es local)..."
$COMPOSE up -d postgres 2>&1 | tee -a "$LOG_FILE"

log "Esperando a que PostgreSQL acepte conexiones..."
INTENTOS=0
until $COMPOSE exec -T postgres pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; do
  INTENTOS=$((INTENTOS+1))
  [ "$INTENTOS" -lt 60 ] || fatal "PostgreSQL no arrancó en 3 minutos. Revise: $COMPOSE logs postgres"
  sleep 3
done
ok "PostgreSQL operativo"

# --- Roles sin superusuario (pentest INF-81/85) -------------------------------
#   lims_app       la API: solo DML; los permisos sobre tablas los da
#                  align_rol_app_0912.sql (paso 8), aquí solo LOGIN y contraseña.
#   lims_metabase  dueño de la base interna de Metabase (y solo de esa).
# Las contraseñas viajan por variable de entorno hasta psql (\getenv): no
# aparecen en `ps` ni en el registro. log_statement=none en esta sesión para que
# PostgreSQL tampoco las escriba en su log (log_statement=ddl las registraría).
# Base PROPIA de Metabase: no puede compartir la del LIMS (su migración crea una
# tabla `audit_log` que choca con la del LIMS).
MB_DB="${METABASE_DB:-lims_metabase}"
export LIMS_APP_PWD="$LIMS_APP_PASSWORD" MB_DB_PWD="$METABASE_DB_PASSWORD"
if $COMPOSE exec -T -e LIMS_APP_PWD -e MB_DB_PWD postgres \
     psql -X -q -v ON_ERROR_STOP=1 -v mbdb="$MB_DB" -U "$POSTGRES_USER" -d postgres -f - >>"$LOG_FILE" 2>&1 <<'SQL'
SET log_statement = 'none';
\getenv app_pwd LIMS_APP_PWD
\getenv mb_pwd MB_DB_PWD
SELECT 'CREATE ROLE lims_app' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lims_app') \gexec
ALTER ROLE lims_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_pwd';
SELECT 'CREATE ROLE lims_metabase' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lims_metabase') \gexec
ALTER ROLE lims_metabase WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'mb_pwd';
SELECT format('CREATE DATABASE %I OWNER lims_metabase', :'mbdb')
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'mbdb') \gexec
SELECT format('ALTER DATABASE %I OWNER TO lims_metabase', :'mbdb') \gexec
-- Metabase no necesita entrar en la base del LIMS con este rol (usa lims_lectura).
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', :'mbdb') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO lims_metabase', :'mbdb') \gexec
-- Instalación anterior: las tablas de Metabase eran del superusuario. Pasan a
-- lims_metabase para que sus migraciones sigan funcionando con el rol nuevo.
\c :"mbdb"
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS obj, c.relkind
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S','f')
       AND pg_get_userbyid(c.relowner) <> 'lims_metabase'
       -- Las secuencias de columnas serial/identity cambian con su tabla.
       AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend d
                 WHERE d.objid = c.oid AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a','i')))
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO lims_metabase',
      CASE r.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW'
                     WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END, r.obj);
  END LOOP;
END $$;
SQL
then
  ok "Roles sin superusuario listos: lims_app (API) y lims_metabase (base interna de Metabase, $MB_DB)"
else
  fatal "No se pudieron preparar los roles lims_app / lims_metabase. Detalle en $LOG_FILE"
fi
unset LIMS_APP_PWD MB_DB_PWD

log "Levantando el resto de contenedores..."
$COMPOSE up -d --remove-orphans 2>&1 | tee -a "$LOG_FILE"
# BI no activado: Metabase no debe quedar en marcha. Un Metabase sin
# configurar ofrece su asistente inicial a quien llegue primero.
if [ "$BI_ON" != "si" ]; then
  $COMPOSE rm -sf metabase >>"$LOG_FILE" 2>&1     && ok "BI no activado: Metabase detenido y retirado"     || warn "No se pudo detener Metabase: $COMPOSE rm -sf metabase"
fi

# Certificado sustituido (p. ej. el autofirmado por el de la CA del Ejército):
# `up -d` no recrea Caddy porque su configuración no cambia, y Caddy seguiría
# sirviendo el certificado anterior hasta reiniciarse. Si el certificado o la
# clave son más recientes que el arranque de Caddy, se reinicia.
CADDY_INICIO="$(docker inspect -f '{{.State.StartedAt}}' lims-caddy 2>/dev/null || true)"
if [ -n "$CADDY_INICIO" ]; then
  CADDY_INICIO_S="$(date -d "$CADDY_INICIO" +%s 2>/dev/null || echo 0)"
  # También cuenta el Caddyfile: una versión nueva del kit puede traer reglas
  # nuevas (p. ej. rutas cerradas) y Caddy no las lee hasta reiniciarse
  # (la API de administración está apagada, no admite recarga en caliente).
  CERT_MOD_S="$(stat -c %Y "$CERT" "$KEY" "$APP_DIR/Caddyfile.onpremise" | sort -n | tail -1)"
  if [ "$CERT_MOD_S" -gt "$CADDY_INICIO_S" ]; then
    $COMPOSE restart caddy >>"$LOG_FILE" 2>&1       && ok "Certificado o configuración del proxy nuevos: Caddy reiniciado"       || warn "No se pudo reiniciar Caddy tras cambiar el certificado o el Caddyfile: $COMPOSE restart caddy"
  fi
fi

# WAL archiving: ceder /walarchive al usuario postgres del contenedor. Hasta este
# punto archive_command puede haber fallado unas veces (Permission denied) y el
# WAL estará esperando en pg_wal; en cuanto el directorio es suyo, PostgreSQL
# reintenta y archiva el atraso. Se hace desde dentro para acertar con el uid
# real de la imagen (70 alpine / 999 debian). Ver PITR.md §qué vigilar.
if $COMPOSE exec -u 0 -T postgres sh -c 'chown postgres:postgres /walarchive && chmod 700 /walarchive' 2>/dev/null; then
  ok "Directorio de archivo de WAL (/walarchive) cedido a postgres: archivado activo"
else
  warn "No se pudo ceder /walarchive a postgres. El archivado de WAL podría fallar;
   revíselo con: $COMPOSE exec postgres psql -U $POSTGRES_USER -c 'SELECT * FROM pg_stat_archiver' (ver PITR.md)."
fi

# =============================================================================
paso "8/9 · Esquema, catálogos y alineaciones"
# =============================================================================
psql_run() { $COMPOSE exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"; }

# Registro de scripts aplicados: hace la instalación idempotente y deja
# constancia auditable de qué se aplicó, cuándo y con qué checksum.
psql_run -q -c "
  CREATE TABLE IF NOT EXISTS _lims_instalacion (
    fichero     TEXT PRIMARY KEY,
    sha256      TEXT NOT NULL,
    aplicado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    version     TEXT
  );" >/dev/null

# ORDEN CRÍTICO: se lee de packages/db/ORDEN_SQL.txt, la MISMA fuente que usa
# provision.sh en preproducción. Así los dos despliegues no pueden divergir (la
# lista que antes vivía copiada aquí llegó a quedarse en 20 de 42 ficheros).
#
#   Los ficheros marcados `demo` (seed_preprod_demo.sql, seed_operacion_demo.sql)
#   SOLO se aplican con --con-datos-demo: contienen clientes, OT y resultados
#   INVENTADOS. En el IDIC la base lleva datos reales del Ejército y no puede
#   contener ficción. La DDL que seed_operacion_demo.sql lleva embebida (columnas
#   de `resultado`) sí es imprescindible: la aporta align_resultado_operacion.sql,
#   marcado `sin-demo`, en esa misma posición del orden.
SQL_DIR="$APP_DIR/packages/db"
ORDEN_SQL="$SQL_DIR/ORDEN_SQL.txt"
[ -r "$ORDEN_SQL" ] || fatal "Falta $ORDEN_SQL. ¿Kit incompleto o anterior a la versión actual?"
MODO_SQL="sin-demo"; [ "$CON_DEMO" = "si" ] && MODO_SQL="demo"
LISTA=()
while IFS= read -r nombre; do
  [ -n "$nombre" ] && LISTA+=("$SQL_DIR/$nombre")
done < <(ORDEN_SQL="$ORDEN_SQL" bash "$APP_DIR/scripts/orden-sql.sh" "$MODO_SQL")
[ "${#LISTA[@]}" -gt 0 ] || fatal "ORDEN_SQL.txt no produjo ningún fichero para el modo $MODO_SQL."

# El kit tiene que traer TODOS los ficheros del manifiesto. Antes, uno ausente
# se omitía con un aviso y la base quedaba incompleta sin que nadie lo notara.
FALTAN=0
for f in "${LISTA[@]}"; do
  [ -f "$f" ] || { warn "Falta en el kit: $(basename "$f")"; FALTAN=$((FALTAN+1)); }
done
[ "$FALTAN" -eq 0 ] || fatal "$FALTAN fichero(s) SQL del manifiesto no están en $SQL_DIR. Regenere el kit."
ok "Manifiesto SQL: ${#LISTA[@]} ficheros en modo $MODO_SQL"

[ "$CON_DEMO" = "si" ] && warn "MODO DEMO: se sembrarán datos SINTÉTICOS. No usar con datos reales del IDIC."

APLICADOS=0; OMITIDOS=0; ERRORES_SQL=0; FICHEROS_CON_ERROR=()
for f in "${LISTA[@]}"; do
  nombre="$(basename "$f")"
  suma="$(sha256sum "$f" | cut -d' ' -f1)"
  previo="$(psql_run -tAq -c "SELECT sha256 FROM _lims_instalacion WHERE fichero='$nombre'" 2>/dev/null | tr -d '[:space:]' || true)"
  if [ "$previo" = "$suma" ]; then
    printf '    · %-32s (ya aplicado, sin cambios)\n' "$nombre" | tee -a "$LOG_FILE"
    OMITIDOS=$((OMITIDOS+1)); continue
  fi
  # schema.sql crea la base DESDE CERO (CREATE TABLE sin IF NOT EXISTS y con
  # ON_ERROR_STOP): sobre una base ya instalada aborta en la primera tabla. En
  # una actualización NO se reaplica; los cambios de esquema posteriores llegan
  # siempre por los align_*.sql, que son aditivos e idempotentes.
  if [ "$nombre" = "schema.sql" ] && [ -n "$previo" ]; then
    printf '    · %-32s (base ya creada: los cambios llegan por align_*)\n' "$nombre" | tee -a "$LOG_FILE"
    psql_run -q -c "UPDATE _lims_instalacion SET sha256='$suma', version='${LIMS_VERSION}' WHERE fichero='$nombre';" >/dev/null
    OMITIDOS=$((OMITIDOS+1)); continue
  fi
  [ -n "$previo" ] && log "    $nombre ha cambiado desde la última instalación: se reaplica"
  printf '    · %-32s aplicando...\n' "$nombre" | tee -a "$LOG_FILE"
  # Sin ON_ERROR_STOP: varios scripts contienen DDL condicional que emite avisos
  # benignos al reaplicarse (igual criterio que provision.sh en preproducción).
  # Pero los ERROR no se ignoran: se cuentan por fichero y se listan al final,
  # y con --estricto cualquiera de ellos detiene la instalación.
  SALIDA_SQL="$(mktemp)"
  if $COMPOSE exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" < "$f" >"$SALIDA_SQL" 2>&1; then
    cat "$SALIDA_SQL" >>"$LOG_FILE"
    N_ERR="$(grep -c -E '^(psql:.*: )?ERROR:' "$SALIDA_SQL" || true)"
    if [ "${N_ERR:-0}" -gt 0 ]; then
      ERRORES_SQL=$((ERRORES_SQL+N_ERR))
      FICHEROS_CON_ERROR+=("$nombre ($N_ERR)")
      warn "$nombre terminó con $N_ERR error(es) SQL:"
      grep -E '^(psql:.*: )?ERROR:' "$SALIDA_SQL" | head -5 | sed 's/^/        /' | tee -a "$LOG_FILE" >&2
      if [ "$ESTRICTO" = "si" ]; then
        rm -f "$SALIDA_SQL"
        fatal "Modo --estricto: se detiene en $nombre. Detalle completo en $LOG_FILE"
      fi
    fi
    rm -f "$SALIDA_SQL"
    psql_run -q -c "INSERT INTO _lims_instalacion (fichero, sha256, version)
                    VALUES ('$nombre','$suma','${LIMS_VERSION}')
                    ON CONFLICT (fichero) DO UPDATE
                      SET sha256=EXCLUDED.sha256, aplicado_en=now(), version=EXCLUDED.version;" >/dev/null
    APLICADOS=$((APLICADOS+1))
  else
    cat "$SALIDA_SQL" >>"$LOG_FILE"; rm -f "$SALIDA_SQL"
    fatal "Falló $nombre. Revise el detalle en $LOG_FILE y corrija antes de seguir."
  fi
done
ok "SQL: $APLICADOS aplicados, $OMITIDOS omitidos por estar al día"
if [ "$ERRORES_SQL" -gt 0 ]; then
  warn "$ERRORES_SQL error(es) SQL en ${#FICHEROS_CON_ERROR[@]} fichero(s): ${FICHEROS_CON_ERROR[*]}
   La instalación continúa, pero NO dé el sistema por recibido sin que Aiuken
   revise cada uno en $LOG_FILE (busque 'ERROR:')."
else
  ok "Ningún error SQL en la aplicación del esquema"
fi

# Comprobación de que la base quedó poblada de verdad.
TABLAS="$(psql_run -tAq -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'" | tr -d '[:space:]')"
ROLES="$(psql_run -tAq -c "SELECT count(*) FROM rol" 2>/dev/null | tr -d '[:space:]' || echo 0)"
METODOS="$(psql_run -tAq -c "SELECT count(*) FROM metodo" 2>/dev/null | tr -d '[:space:]' || echo 0)"
ok "Base de datos: $TABLAS tablas · $ROLES roles · $METODOS métodos de ensayo"
# La API entra con lims_app: debe poder leer y no debe ser superusuario.
APP_ROL="$(psql_run -tAq -c "SELECT rolsuper::text || rolcreaterole::text || rolcreatedb::text || has_table_privilege('lims_app','usuario','SELECT,INSERT,UPDATE,DELETE')::text FROM pg_roles WHERE rolname='lims_app'" 2>/dev/null | tr -d '[:space:]')"
[ "$APP_ROL" = "falsefalsefalsetrue" ] \
  || fatal "El rol lims_app no quedó como se espera (sin superusuario y con DML sobre las tablas): '$APP_ROL'. Revise align_rol_app_0912.sql en $LOG_FILE"
ok "Rol de la API lims_app: sin superusuario, solo DML"
[ "${ROLES:-0}" -gt 0 ] || fatal "No hay roles: seed_rbac.sql no se aplicó correctamente."

# Usuario de solo lectura del BI: align_brechas_6.sql (ya aplicado) crea el rol
# lims_lectura sin poder ingresar; aquí se le da la contraseña del .env.
BI_LECTURA_OK="no"
if [ "$BI_ON" = "si" ]; then
  if ( export APP_DIR COMPOSE_FILE="$APP_DIR/docker-compose.onpremise.yml"
       bash "$APP_DIR/scripts/metabase/crear-usuario-lectura.sh" ) >>"$LOG_FILE" 2>&1; then
    BI_LECTURA_OK="si"
    ok "Usuario de solo lectura del BI (lims_lectura) habilitado"
  else
    warn "No se pudo habilitar lims_lectura (detalle en $LOG_FILE). El LIMS funciona, pero
   Metabase no podrá leer la base. Repita con:
     COMPOSE_FILE=docker-compose.onpremise.yml bash $APP_DIR/scripts/metabase/crear-usuario-lectura.sh"
  fi
fi

# BI no activado: el usuario de solo lectura no debe poder ingresar. Una base
# nueva ya lo crea sin LOGIN (align_brechas_6.sql); esto cubre el caso de un BI
# que estuvo activo y se desactiva después (BI_ACTIVO=no o certificado nuevo).
if [ "$BI_ON" != "si" ]; then
  if [ "$(psql_run -tAq -c "SELECT rolcanlogin FROM pg_roles WHERE rolname='lims_lectura'" 2>/dev/null | tr -d '[:space:]')" = "t" ]; then
    psql_run -q -c "ALTER ROLE lims_lectura NOLOGIN;" >>"$LOG_FILE" 2>&1       && ok "BI no activado: usuario de solo lectura lims_lectura deshabilitado (NOLOGIN)"       || warn "No se pudo deshabilitar lims_lectura (BI no activado). Revise $LOG_FILE"
  fi
fi

# =============================================================================
paso "9/9 · Usuario administrador y monitorización"
# =============================================================================
log "Esperando a que la API responda..."
INTENTOS=0
# Imagen node:22-bookworm-slim sin wget (SAST-27): se consulta con el fetch de Node.
until $COMPOSE exec -T api node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>r.text()).then(t=>process.stdout.write(t)).catch(()=>process.exit(1))" 2>/dev/null | grep -q '"status":"ok"'; do
  INTENTOS=$((INTENTOS+1))
  [ "$INTENTOS" -lt 40 ] || { warn "La API no respondió en 2 minutos. Revise: $COMPOSE logs api"; break; }
  sleep 3
done

# crear-admin.js crea el usuario `admin` SOLO si no existe, con una contraseña
# temporal y el cambio obligatorio en el primer ingreso. Si ya existe (segunda
# pasada, actualización de versión) no lo toca. La temporal se muestra UNA vez
# por pantalla al final y NUNCA se escribe en el registro.
log "Usuario administrador (se crea solo si no existe)..."
CLAVE_ADMIN=""; ADMIN_ESTADO="error"
if SALIDA_ADMIN="$($COMPOSE exec -T api node dist/cli/crear-admin.js \
      --usuario admin --rol SUPERADMIN --nombre "Administrador IDIC" 2>&1)"; then
  CLAVE_ADMIN="$(printf '%s\n' "$SALIDA_ADMIN" | sed -n 's/^  password (temporal): //p' | head -1)"
  if [ -n "$CLAVE_ADMIN" ]; then ADMIN_ESTADO="creado"; else ADMIN_ESTADO="existente"; fi
  printf '%s\n' "$SALIDA_ADMIN" | { grep -v 'password (temporal)' || true; } | tee -a "$LOG_FILE"
else
  printf '%s\n' "$SALIDA_ADMIN" | { grep -v 'password (temporal)' || true; } | tee -a "$LOG_FILE"
  warn "No se pudo crear el usuario administrador. Cuando la API esté en marcha, ejecute:
     $COMPOSE exec api node dist/cli/crear-admin.js --usuario admin --rol SUPERADMIN --nombre \"Administrador IDIC\""
fi
# Pase lo que pase después (también si la verificación final falla), la
# contraseña temporal se muestra antes de terminar: solo por pantalla.
CLAVE_MOSTRADA="no"
mostrar_clave_admin() {
  [ -n "$CLAVE_ADMIN" ] && [ "$CLAVE_MOSTRADA" = "no" ] || return 0
  CLAVE_MOSTRADA="si"
  cat <<TXT

  ┌──────────────────────────────────────────────────────────────────┐
  │  USUARIO ADMINISTRADOR CREADO                                    │
  │    usuario               : admin                                 │
  │    contraseña temporal   : $CLAVE_ADMIN
  │                                                                  │
  │  Anótela ahora y entréguela por canal seguro: NO se guarda en    │
  │  ningún archivo ni en el registro, y no se vuelve a mostrar.     │
  │  El sistema obliga a cambiarla en el primer ingreso.             │
  │  Si se pierde:  crear-admin.js --usuario admin --restablecer     │
  └──────────────────────────────────────────────────────────────────┘

TXT
}
trap mostrar_clave_admin EXIT

# Monitorización de nivel 1 (siempre): timers systemd de chequeo y respaldo.
if [ -d "$KIT_DIR/conf/systemd" ] && ! { [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; }; then
  warn "Este sistema no arranca con systemd: no se instalan los temporizadores. Use la alternativa con cron
   (conf/systemd/lims-backup.cron, GUIA_ONPREMISE.md §7)."
elif [ -d "$KIT_DIR/conf/systemd" ]; then
  log "Instalando temporizadores systemd (respaldo y chequeo de salud)..."
  cp "$KIT_DIR"/conf/systemd/*.service "$KIT_DIR"/conf/systemd/*.timer /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now lims-backup.timer lims-basebackup.timer lims-exportacion.timer lims-chequeo.timer >>"$LOG_FILE" 2>&1 \
    && ok "Temporizadores activos: respaldo diario 02:15 · basebackup semanal dom 03:00 · exportación SQL+CSV cifrada dom 04:00 · chequeo cada 5 min" \
    || warn "No se pudieron activar los temporizadores. Actívelos a mano (GUIA_ONPREMISE.md §7)."
fi

# --- Verificación final: no se declara «completada» sin comprobarlo ----------
# Antes el instalador terminaba con el mensaje de éxito aunque la web estuviera
# en bucle de reinicio. Ahora espera a que cada servicio esté en marcha y sano,
# y pide la pantalla de ingreso a través del proxy, como hará un usuario.
log "Comprobando que todos los servicios quedaron operativos (hasta 6 min: Metabase tarda en su primer arranque)..."
estado_de() {
  docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}sin-sonda{{end}}' "$1" 2>/dev/null || echo ausente
}
NUCLEO="lims-postgres lims-redis lims-minio lims-api lims-web lims-caddy"
PEND_NUCLEO=""; PEND_BI=""
for _ in $(seq 1 72); do
  PEND_NUCLEO=""
  for c in $NUCLEO; do
    e="$(estado_de "$c")"
    case "$e" in running/healthy|running/sin-sonda) : ;; *) PEND_NUCLEO="$PEND_NUCLEO $c($e)" ;; esac
  done
  PEND_BI=""
  if [ "$BI_ON" = "si" ]; then
    e="$(estado_de lims-metabase)"
    case "$e" in running/healthy) : ;; *) PEND_BI="lims-metabase($e)" ;; esac
  fi
  [ -z "$PEND_NUCLEO" ] && [ -z "$PEND_BI" ] && break
  sleep 5
done
WEB_OK="no"
if docker exec lims-caddy wget -q --no-check-certificate -O /dev/null "https://$DOMAIN/login" 2>/dev/null; then WEB_OK="si"; fi

echo | tee -a "$LOG_FILE"
$COMPOSE ps | tee -a "$LOG_FILE"

if [ -n "$PEND_NUCLEO" ] || [ "$WEB_OK" != "si" ]; then
  [ -n "$PEND_NUCLEO" ] && warn "Servicios que NO están operativos:$PEND_NUCLEO"
  [ "$WEB_OK" = "si" ] || warn "La pantalla de ingreso (https://$DOMAIN/login) NO responde a través del proxy."
  fatal "INSTALACIÓN INCOMPLETA: el LIMS no está en condiciones de uso.
   Revise los registros:  $COMPOSE logs --tail 80 <servicio>
   y el detalle en $LOG_FILE. Corrija y vuelva a ejecutar este instalador."
fi
ok "Servicios del LIMS operativos y pantalla de ingreso accesible por HTTPS"
if [ "$BI_ON" != "si" ]; then
  : # BI no activado: no se espera a Metabase ni se anuncia.
elif [ -n "$PEND_BI" ]; then
  warn "Metabase (BI) todavía no está sano: $PEND_BI. El LIMS funciona; revise en unos
   minutos con: $COMPOSE ps metabase   ·   $COMPOSE logs --tail 80 metabase"
else
  ok "Metabase (BI) operativo"
fi

# --- Administrador de Metabase y alta de la base del LIMS --------------------
# Se hace aquí, por la red interna de Docker (IP del contenedor), y no por
# https://bi.<DOMAIN>: Caddy cierra hacia fuera la ruta del asistente inicial.
# Si no se puede completar, Metabase se detiene: nunca queda en marcha sin
# administrador. configurar-metabase.py es idempotente.
MB_CONFIGURADO="no"
if [ "$BI_ON" = "si" ] && [ -z "$PEND_BI" ]; then
  # Dirección en la red «frontend»: las redes backend y bi son internas.
  MB_IP="$(docker inspect -f '{{with index .NetworkSettings.Networks "lims-idic-frontend"}}{{.IPAddress}}{{end}}' lims-metabase 2>/dev/null)"
  if ! command -v python3 >/dev/null 2>&1; then
    warn "No hay python3 en el servidor: no se puede configurar Metabase automáticamente."
  elif [ -z "$MB_IP" ]; then
    warn "No se pudo obtener la dirección interna de Metabase."
  elif [ "$BI_LECTURA_OK" != "si" ]; then
    warn "El usuario de solo lectura lims_lectura no está habilitado: Metabase no se configura."
  elif ( set -a; . "$APP_DIR/.env"; set +a
         MB_ADMIN_EMAIL="$METABASE_ADMIN_EMAIL" MB_ADMIN_PASSWORD="$METABASE_ADMIN_PASSWORD"          python3 "$APP_DIR/scripts/metabase/configurar-metabase.py" --env "$APP_DIR/.env" --url "http://$MB_IP:3000" ) >>"$LOG_FILE" 2>&1; then
    MB_CONFIGURADO="si"
    ok "Metabase configurado: administrador ${METABASE_ADMIN_EMAIL:-bi-admin@idic.local} (contraseña en el .env), base del LIMS y tableros"
  else
    warn "No se pudo configurar Metabase (detalle en $LOG_FILE)."
  fi
fi
if [ "$BI_ON" = "si" ] && [ "$MB_CONFIGURADO" != "si" ]; then
  $COMPOSE stop metabase >>"$LOG_FILE" 2>&1 || true
  warn "Metabase queda DETENIDO hasta configurarlo (no se deja sin administrador).
   Corrija la causa y vuelva a ejecutar este instalador."
  LINEA_BI_EXTRA="  (detenido: falta configurarlo, ver avisos)"
fi

if [ "$BI_ON" = "si" ]; then
  LINEA_BI="$URL_BI${LINEA_BI_EXTRA:-}"
  [ "$BI_LECTURA_OK" = "si" ] || LINEA_BI="$URL_BI  (falta habilitar lims_lectura: ver avisos)"
  PASO_BI="    5. BI: ingrese a $URL_BI con ${METABASE_ADMIN_EMAIL:-bi-admin@idic.local} (contraseña en METABASE_ADMIN_PASSWORD del .env)"
else
  LINEA_BI="no activado (GUIA_ONPREMISE.md §5.7)"
  PASO_BI=""
fi
case "$ADMIN_ESTADO" in
  creado)    NOTA_ADMIN="  Usuario admin CREADO: su contraseña temporal se muestra abajo, solo en
  pantalla. El sistema obliga a cambiarla en el primer ingreso." ;;
  existente) NOTA_ADMIN="  El usuario admin ya existía: no se ha modificado (conserva su contraseña)." ;;
  *)         NOTA_ADMIN="  ATENCIÓN: el usuario admin NO se pudo crear (ver avisos más arriba)." ;;
esac

# =============================================================================
cat <<TXT | tee -a "$LOG_FILE"

╔══════════════════════════════════════════════════════════════════════╗
║  LIMS IDIC · instalación completada                          AIUKEN  ║
╚══════════════════════════════════════════════════════════════════════╝

  Acceso web    : https://$DOMAIN
  BI (Metabase) : $LINEA_BI
  Certificado   : caduca el $CERT_FIN
  Datos         : $LIMS_DATA_DIR
  Respaldos     : ${LIMS_BACKUP_DIR:-/srv/lims-backup}
  Registro      : $LOG_FILE

$NOTA_ADMIN

  VERIFICACIÓN RECOMENDADA (GUIA_ONPREMISE.md §6):
    1. curl -k https://$DOMAIN/api/health          -> {"status":"ok"}
    2. Inicie sesión en la web con el usuario admin
    3. Fuerce un respaldo:  $APP_DIR/scripts/backup/backup.sh --tipo diario
    4. Chequeo de salud:    $APP_DIR/monitorizacion/chequeo-salud.sh
$PASO_BI
TXT
mostrar_clave_admin
