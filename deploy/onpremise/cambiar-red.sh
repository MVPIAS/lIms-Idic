#!/usr/bin/env bash
# =============================================================================
# LIMS IDIC · Paso del servidor a la red interna del IDIC · Aiuken
# =============================================================================
# Se ejecuta UNA vez, en la consola del servidor, cuando el equipo ya está en el
# rack del IDIC y conectado a su red. Deja el servidor con su IP fija, su nombre
# interno, la hora del NTP del IDIC, el certificado nuevo y el LIMS respondiendo
# con ese nombre; opcionalmente quita ZeroTier.
#
# Qué hace, en este orden (cada paso solo si hace falta; idempotente):
#   1. Nombre del equipo (hostname) y /etc/hosts.
#   2. Hora: systemd-timesyncd al NTP interno, sin servidores públicos de reserva.
#   3. Certificado TLS: autofirmado con una CA propia exportable (para instalar
#      en los PC) o el certificado que entregue el IDIC (.crt/.key).
#   4. Cortafuegos (nftables, mediante endurecer-servidor.sh): 80/443 solo desde
#      las redes de usuarios y SSH solo desde las de administración.
#   5. Red: IP fija, máscara, puerta de enlace y DNS (ifupdown o netplan). Se
#      aplica con vuelta atrás automática si no se confirma en N segundos.
#   6. LIMS: DOMAIN y URL del .env, Caddyfile, URL de Metabase; recrea caddy,
#      api y web y comprueba que responden con el nombre nuevo.
#   7. ZeroTier (--quitar-zerotier): sale de la red, deshabilita el servicio y
#      desinstala el paquete sin descargar nada.
# Copia de cada fichero que toca en /var/backups/lims-cambiar-red-<fecha>/
# (con RESTAURAR.txt). Registro en /var/log/lims-cambiar-red-<fecha>.log (root).
#
# Uso (como root, en la consola):
#   ./cambiar-red.sh --simular --nombre lims.idic.local --ip 10.20.30.40 --mascara 24 \
#       --puerta 10.20.30.1 --dns "10.20.1.10 10.20.1.11" --ntp 10.20.1.10 \
#       --redes-usuarios "10.20.0.0/16" --redes-admin "10.20.30.0/24" \
#       --cert-autofirmado --quitar-zerotier --quitar-redes-antiguas
#   (lo mismo sin --simular para aplicarlo)
#
# Opciones:
#   --nombre FQDN            nombre interno del LIMS (obligatorio), p. ej. lims.idic.local
#   --nombre-equipo N        hostname corto (por defecto, la primera parte de --nombre)
#   --ip IP --mascara M --puerta GW
#                            IP fija (M: 24 o 255.255.255.0) y puerta de enlace
#   --interfaz IF            tarjeta de red (por defecto, la de la ruta por defecto)
#   --dns "A B"              servidores DNS internos     --buscar DOM   dominio de búsqueda
#   --ntp "A B"              servidores NTP internos
#   --redes-usuarios "R.."   redes que abren el LIMS (80/443)
#   --redes-admin "R.."      redes que entran por SSH (22)
#   --redes-bi "R.."         redes que abren https://bi.<nombre> (BI_IPS_PERMITIDAS)
#   --quitar-redes-antiguas  no conserva en el cortafuegos las redes que ya tenía
#                            (p. ej. 192.168.1.0/24 y 10.50.92.0/24)
#   --cert-autofirmado       certificado firmado por una CA propia del LIMS
#   --cert-idic CRT --clave-idic KEY [--cadena-idic PEM]
#                            certificado entregado por el IDIC
#   --exportar-ca DIR        dónde dejar el certificado de la CA para los PC
#                            (por defecto /opt/lims-idic/ca-para-equipos)
#   --quitar-zerotier        sale de ZeroTier y desinstala zerotier-one
#   --sin-red | --sin-cortafuegos | --sin-hora | --sin-nombre-equipo
#                            omite ese paso
#   --tiempo-confirmacion S  segundos para confirmar la red nueva (por defecto 180)
#   --si                     no pide la confirmación inicial (la de la red, sí)
#   --forzar                 sigue aunque la sesión venga por ZeroTier o el
#                            certificado no cubra el nombre
#   --simular                muestra lo que haría, sin cambiar nada
# =============================================================================
set -euo pipefail
umask 022

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-/opt/lims-idic}"
ENV_FILE="$APP_DIR/.env"
FECHA="$(date '+%Y%m%d-%H%M%S')"
BK="/var/backups/lims-cambiar-red-$FECHA"
LOG_FILE="/var/log/lims-cambiar-red-$FECHA.log"

NOMBRE=""; NOMBRE_EQUIPO=""; IP=""; MASCARA=""; PUERTA=""; IFACE=""; DNS=""; BUSCAR=""; NTP=""
REDES_USU=""; REDES_ADM=""; REDES_BI=""; QUITAR_ANTIGUAS="no"
CERT_MODO=""; CERT_CRT=""; CERT_KEY=""; CERT_CADENA=""; EXPORTAR_CA=""
QUITAR_ZT="no"; SIN_RED="no"; SIN_FW="no"; SIN_HORA="no"; SIN_HOST="no"
T_CONFIRMA=180; SI="no"; FORZAR="no"; SIMULAR="no"
CAMBIOS=0; AVISOS=0

_t() { if [ -w "$LOG_FILE" ]; then tee -a "$LOG_FILE"; else cat; fi; }
log()   { printf '\033[1;34m>>\033[0m %s\n' "$*" | _t; }
ok()    { printf '\033[1;32m ✓\033[0m %s\n' "$*" | _t; }
warn()  { printf '\033[1;33m ⚠\033[0m %s\n' "$*" | _t >&2; AVISOS=$((AVISOS+1)); }
fatal() { printf '\033[1;31m ✗ ERROR:\033[0m %s\n' "$*" | _t >&2; exit 1; }
paso()  { printf '\n\033[1;37m─── %s\033[0m\n' "$*" | _t; }
sim()   { printf '\033[1;35m [simulación]\033[0m %s\n' "$*" | _t; }

while [ $# -gt 0 ]; do
  case "$1" in
    --nombre)            NOMBRE="${2:-}"; shift 2 ;;
    --nombre-equipo)     NOMBRE_EQUIPO="${2:-}"; shift 2 ;;
    --ip)                IP="${2:-}"; shift 2 ;;
    --mascara)           MASCARA="${2:-}"; shift 2 ;;
    --puerta)            PUERTA="${2:-}"; shift 2 ;;
    --interfaz)          IFACE="${2:-}"; shift 2 ;;
    --dns)               DNS="${2:-}"; shift 2 ;;
    --buscar)            BUSCAR="${2:-}"; shift 2 ;;
    --ntp)               NTP="${2:-}"; shift 2 ;;
    --redes-usuarios)    REDES_USU="${2:-}"; shift 2 ;;
    --redes-admin)       REDES_ADM="${2:-}"; shift 2 ;;
    --redes-bi)          REDES_BI="${2:-}"; shift 2 ;;
    --quitar-redes-antiguas) QUITAR_ANTIGUAS="si"; shift ;;
    --cert-autofirmado)  CERT_MODO="autofirmado"; shift ;;
    --cert-idic)         CERT_MODO="idic"; CERT_CRT="${2:-}"; shift 2 ;;
    --clave-idic)        CERT_KEY="${2:-}"; shift 2 ;;
    --cadena-idic)       CERT_CADENA="${2:-}"; shift 2 ;;
    --exportar-ca)       EXPORTAR_CA="${2:-}"; shift 2 ;;
    --quitar-zerotier)   QUITAR_ZT="si"; shift ;;
    --sin-red)           SIN_RED="si"; shift ;;
    --sin-cortafuegos)   SIN_FW="si"; shift ;;
    --sin-hora)          SIN_HORA="si"; shift ;;
    --sin-nombre-equipo) SIN_HOST="si"; shift ;;
    --tiempo-confirmacion) T_CONFIRMA="${2:-180}"; shift 2 ;;
    --si)                SI="si"; shift ;;
    --forzar)            FORZAR="si"; shift ;;
    --simular)           SIMULAR="si"; shift ;;
    -h|--help) sed -n '2,62p' "$0"; exit 0 ;;
    *) echo "Argumento desconocido: $1 (use --help)" >&2; exit 2 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "Ejecútelo como root (sudo)." >&2; exit 1; }
if [ "$SIMULAR" != "si" ]; then
  : > "$LOG_FILE" && chmod 600 "$LOG_FILE"
  mkdir -p "$BK"; chmod 700 "$BK"
  echo "# Ficheros originales guardados por cambiar-red.sh el $FECHA. Para deshacer a mano: cp -a <copia> <destino>" > "$BK/RESTAURAR.txt"
fi

if [ -r "$AQUI/lib/comun-lims.sh" ]; then
  # shellcheck source=lib/comun-lims.sh
  . "$AQUI/lib/comun-lims.sh"
elif [ -r "$APP_DIR/deploy/lib/comun-lims.sh" ]; then
  # shellcheck source=lib/comun-lims.sh
  . "$APP_DIR/deploy/lib/comun-lims.sh"
else
  fatal "Falta lib/comun-lims.sh junto a este guion."
fi

# --- Utilidades -----------------------------------------------------------------
ip_valida() { printf '%s' "$1" | grep -qE '^((25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])$'; }
red_valida() {
  local ip="${1%/*}" pre="${1#*/}"
  [ "$pre" = "$1" ] && pre=32
  ip_valida "$ip" && printf '%s' "$pre" | grep -qE '^([0-9]|[12][0-9]|3[0-2])$'
}
nombre_valido() { printf '%s' "$1" | grep -qE '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'; }
mascara_a_prefijo() {
  local m="$1" n=0 o
  if printf '%s' "$m" | grep -qE '^([0-9]|[12][0-9]|3[0-2])$'; then echo "$m"; return 0; fi
  ip_valida "$m" || return 1
  for o in ${m//./ }; do
    case "$o" in 255) n=$((n+8));; 254) n=$((n+7));; 252) n=$((n+6));; 248) n=$((n+5));;
      240) n=$((n+4));; 224) n=$((n+3));; 192) n=$((n+2));; 128) n=$((n+1));; 0) ;; *) return 1;; esac
  done
  echo "$n"
}

# respaldar FICHERO: copia el original (si existe) en $BK conservando la ruta.
respaldar() {
  local f="$1"
  [ "$SIMULAR" = "si" ] && return 0
  [ -e "$f" ] || [ -L "$f" ] || return 0
  [ -e "$BK$f" ] && return 0
  cp -a --parents "$f" "$BK/"
  printf 'cp -a %q %q\n' "$BK$f" "$f" >> "$BK/RESTAURAR.txt"
}

# escribir DESTINO [MODO] < contenido: solo si cambia; con copia previa; respeta --simular.
escribir() {
  local destino="$1" modo="${2:-644}" nuevo
  nuevo="$(mktemp)"; cat > "$nuevo"
  if [ -f "$destino" ] && cmp -s "$nuevo" "$destino"; then
    ok "$destino ya está al día"; rm -f "$nuevo"; return 1
  fi
  if [ "$SIMULAR" = "si" ]; then
    sim "cambiaría $destino:"
    if [ -f "$destino" ]; then diff -u "$destino" "$nuevo" | tail -n +3 | sed 's/^/      /' | _t || true
    else sed 's/^/      + /' "$nuevo" | _t; fi
    rm -f "$nuevo"; return 0
  fi
  respaldar "$destino"
  mkdir -p "$(dirname "$destino")"
  if [ -f "$destino" ] && [ ! -L "$destino" ]; then
    # En el mismo inodo: /etc/hosts o /etc/resolv.conf pueden ser puntos de montaje.
    cat "$nuevo" > "$destino"; chmod "$modo" "$destino"; chown root:root "$destino"
  else
    install -m "$modo" -o root -g root "$nuevo" "$destino"
  fi
  rm -f "$nuevo"
  ok "escrito $destino"; CAMBIOS=$((CAMBIOS+1)); return 0
}
ejecutar() { if [ "$SIMULAR" = "si" ]; then sim "ejecutaría: $*"; else "$@" >>"$LOG_FILE" 2>&1; fi; }
hay_systemd() { [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; }

# --- Validación -----------------------------------------------------------------
[ -n "$NOMBRE" ] || fatal "Falta --nombre (p. ej. --nombre lims.idic.local)."
NOMBRE="$(printf '%s' "$NOMBRE" | tr '[:upper:]' '[:lower:]')"
nombre_valido "$NOMBRE" || fatal "Nombre no válido: '$NOMBRE' (use un nombre DNS completo, p. ej. lims.idic.local)."
[ -n "$NOMBRE_EQUIPO" ] || NOMBRE_EQUIPO="${NOMBRE%%.*}"
printf '%s' "$NOMBRE_EQUIPO" | grep -qE '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' || fatal "Nombre de equipo no válido: '$NOMBRE_EQUIPO'"
PREFIJO=""
if [ "$SIN_RED" != "si" ]; then
  [ -n "$IP" ] && [ -n "$MASCARA" ] && [ -n "$PUERTA" ] || fatal "Indique --ip, --mascara y --puerta (o --sin-red para no tocar la red)."
  ip_valida "$IP"     || fatal "IP no válida: $IP"
  ip_valida "$PUERTA" || fatal "Puerta de enlace no válida: $PUERTA"
  PREFIJO="$(mascara_a_prefijo "$MASCARA")" || fatal "Máscara no válida: $MASCARA"
fi
for d in $DNS $NTP; do ip_valida "$d" || nombre_valido "$d" || fatal "Servidor no válido: $d"; done
for r in $REDES_USU $REDES_ADM $REDES_BI; do red_valida "$r" || fatal "Red no válida: $r (use a.b.c.d/nn)"; done
[ -z "$BUSCAR" ] || nombre_valido "$BUSCAR" || fatal "Dominio de búsqueda no válido: $BUSCAR"
case "$CERT_MODO" in
  idic) [ -f "$CERT_CRT" ] && [ -f "$CERT_KEY" ] || fatal "--cert-idic necesita el .crt y --clave-idic el .key (ficheros existentes)."
        [ -z "$CERT_CADENA" ] || [ -f "$CERT_CADENA" ] || fatal "No existe la cadena $CERT_CADENA" ;;
esac
printf '%s' "$T_CONFIRMA" | grep -qE '^[0-9]+$' && [ "$T_CONFIRMA" -ge 30 ] || fatal "--tiempo-confirmacion debe ser un número de segundos (mínimo 30)."
[ -f "$ENV_FILE" ] || fatal "No existe $ENV_FILE: el LIMS no está instalado en $APP_DIR."

DOMAIN_ANT="$(lims_leer_env "$ENV_FILE" DOMAIN)"
DATA_DIR="$(lims_leer_env "$ENV_FILE" LIMS_DATA_DIR)"; DATA_DIR="${DATA_DIR:-/srv/lims-idic}"
PGU="$(lims_leer_env "$ENV_FILE" POSTGRES_USER)"; PGU="${PGU:-lims}"
MBDB="$(lims_leer_env "$ENV_FILE" METABASE_DB)"; MBDB="${MBDB:-lims_metabase}"
CERT_DIR="$DATA_DIR/certs"; CERT="$CERT_DIR/lims.crt"; KEY="$CERT_DIR/lims.key"
CA_DIR="$CERT_DIR/ca"
[ -n "$EXPORTAR_CA" ] || EXPORTAR_CA="$APP_DIR/ca-para-equipos"
COMPOSE="docker compose -f $APP_DIR/docker-compose.onpremise.yml --env-file $ENV_FILE"

# Interfaz: la de la ruta por defecto, salvo que se indique (también con
# --sin-red: de ella sale la IP que se anota en /etc/hosts).
if [ -z "$IFACE" ]; then
  IFACE="$(ip -o -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}')"
  case "$IFACE" in zt*|docker*|br-*|veth*|"")
    IFACE="$(ip -o link show | awk -F': ' '{print $2}' | sed 's/@.*//' | grep -vE '^(lo|zt|docker|br-|veth)' | head -1 || true)" ;;
  esac
fi
if [ "$SIN_RED" != "si" ]; then
  [ -n "$IFACE" ] && ip link show "$IFACE" >/dev/null 2>&1 || fatal "No se encuentra la interfaz de red '$IFACE' (indíquela con --interfaz)."
fi

# Desde dónde se ejecuta: cambiar la red o quitar ZeroTier por SSH corta la sesión.
IP_SSH="$(printf '%s' "${SSH_CONNECTION:-${SSH_CLIENT:-}}" | awk '{print $1}')"
IF_SSH=""
if [ -n "$IP_SSH" ]; then
  IF_SSH="$(ip -o route get "$IP_SSH" 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}')"
  if { [ "$QUITAR_ZT" = "si" ] && case "$IF_SSH" in zt*) true;; *) false;; esac; } \
     || { [ "$SIN_RED" != "si" ] && [ "$IF_SSH" = "$IFACE" ]; }; then
    if [ "$FORZAR" != "si" ] && [ "$SIMULAR" != "si" ]; then
      fatal "Está conectado por SSH ($IP_SSH, interfaz $IF_SSH) y este cambio cortaría su sesión.
   Ejecútelo desde la consola del servidor (teclado y pantalla). --forzar solo si sabe lo que hace."
    fi
    warn "Conectado por SSH desde $IP_SSH ($IF_SSH): el cambio puede cortar esta sesión."
  fi
fi

# Sistema de red.
GESTOR_RED=""
if [ "$SIN_RED" != "si" ]; then
  if command -v netplan >/dev/null 2>&1 && ls /etc/netplan/*.yaml >/dev/null 2>&1; then GESTOR_RED="netplan"
  elif [ -f /etc/network/interfaces ] && command -v ifup >/dev/null 2>&1; then GESTOR_RED="ifupdown"
  else fatal "No se reconoce la configuración de red (ni netplan ni ifupdown). Configure la IP a mano y repita con --sin-red."; fi
fi

# --- Resumen y confirmación -------------------------------------------------------
log "LIMS IDIC · paso a la red del IDIC · $(date '+%Y-%m-%d %H:%M:%S')$( [ "$SIMULAR" = si ] && printf ' · SIMULACIÓN (no cambia nada)')"
cat <<TXT | _t
   Nombre del LIMS   : $NOMBRE   (antes: ${DOMAIN_ANT:-sin definir})
   Nombre del equipo : $( [ "$SIN_HOST" = si ] && echo "(no se cambia)" || echo "$NOMBRE_EQUIPO   (ahora: $(hostname))")
   Red               : $( [ "$SIN_RED" = si ] && echo "(no se cambia)" || echo "$IFACE  $IP/$PREFIJO  puerta $PUERTA  ($GESTOR_RED)")
   DNS               : ${DNS:-(no se cambia)}${BUSCAR:+  búsqueda $BUSCAR}
   NTP               : $( [ "$SIN_HORA" = si ] && echo "(no se cambia)" || echo "${NTP:-(no se cambia)}")
   Certificado       : ${CERT_MODO:-(se conserva el actual)}
   Redes usuarios    : ${REDES_USU:-(se conservan)}
   Redes administr.  : ${REDES_ADM:-(se conservan)}
   Redes BI          : ${REDES_BI:-(se conservan)}
   Quitar ZeroTier   : $QUITAR_ZT
   Copias            : $BK
TXT
if [ "$SIMULAR" != "si" ] && [ "$SI" != "si" ]; then
  printf '\n  Escriba «si» para aplicar estos cambios: '
  read -r RESP; [ "$RESP" = "si" ] || { log "Cancelado: no se ha cambiado nada."; exit 0; }
fi

# =============================================================================
paso "1/7 · Nombre del equipo y /etc/hosts"
# =============================================================================
if [ "$SIN_HOST" = "si" ]; then
  log "Omitido (--sin-nombre-equipo)."
else
  if [ "$(hostname)" != "$NOMBRE_EQUIPO" ]; then
    escribir /etc/hostname 644 <<<"$NOMBRE_EQUIPO" || true
    if command -v hostnamectl >/dev/null 2>&1; then ejecutar hostnamectl set-hostname "$NOMBRE_EQUIPO"
    else ejecutar hostname "$NOMBRE_EQUIPO"; fi
  else
    ok "El equipo ya se llama $NOMBRE_EQUIPO"
  fi
fi
# Bloque propio en /etc/hosts: el servidor se resuelve a sí mismo por su nombre
# aunque el DNS del IDIC todavía no tenga la entrada.
IP_HOSTS="$IP"
if [ -z "$IP_HOSTS" ] && [ -n "$IFACE" ]; then
  IP_HOSTS="$(ip -o -4 addr show dev "$IFACE" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | grep -v '^127\.' | head -1 || true)"
fi
HOSTS_NUEVO="$(mktemp)"
{
  sed -e '/^# LIMS IDIC (cambiar-red.sh) inicio/,/^# LIMS IDIC (cambiar-red.sh) fin/d' /etc/hosts \
    | { if [ "$SIN_HOST" != "si" ]; then sed -E "s/^127\.0\.1\.1[[:space:]].*/127.0.1.1\t$NOMBRE_EQUIPO/"; else cat; fi; } \
    | { if [ -n "$DOMAIN_ANT" ] && [ "$DOMAIN_ANT" != "$NOMBRE" ]; then grep -vF " $DOMAIN_ANT" || true; else cat; fi; }
  if [ -n "$IP_HOSTS" ]; then
    echo "# LIMS IDIC (cambiar-red.sh) inicio"
    printf '%s\t%s %s bi.%s\n' "$IP_HOSTS" "$NOMBRE" "$NOMBRE_EQUIPO" "$NOMBRE"
    echo "# LIMS IDIC (cambiar-red.sh) fin"
  fi
} > "$HOSTS_NUEVO"
escribir /etc/hosts 644 < "$HOSTS_NUEVO" || true
rm -f "$HOSTS_NUEVO"

# =============================================================================
paso "2/7 · Hora (NTP interno)"
# =============================================================================
if [ "$SIN_HORA" = "si" ] || [ -z "$NTP" ]; then
  log "Omitido$( [ -z "$NTP" ] && printf ' (sin --ntp)')."
elif hay_systemd && systemctl is-active chrony >/dev/null 2>&1; then
  { echo "# LIMS IDIC (cambiar-red.sh): NTP interno del IDIC"; for s in $NTP; do echo "server $s iburst"; done; } \
    | escribir /etc/chrony/sources.d/lims-idic.sources 644 && ejecutar chronyc reload sources || true
  warn "chrony está activo: añadidas las fuentes del IDIC. Quite las públicas de /etc/chrony/chrony.conf (pool ...)."
else
  if printf '[Time]\n# LIMS IDIC (cambiar-red.sh): solo el NTP interno del IDIC, sin servidores públicos de reserva.\nNTP=%s\nFallbackNTP=\n' "$NTP" \
       | escribir /etc/systemd/timesyncd.conf.d/50-lims-idic.conf 644; then
    ejecutar timedatectl set-ntp true
    ejecutar systemctl restart systemd-timesyncd
  fi
fi

# =============================================================================
paso "3/7 · Certificado TLS"
# =============================================================================
cubre() { openssl x509 -in "$1" -noout -ext subjectAltName 2>/dev/null | grep -qE "DNS:$(printf '%s' "$2" | sed 's/[.]/[.]/g')([,[:space:]]|\$)"; }
CERT_CAMBIADO="no"
guardar_certs_anteriores() {
  [ "$SIMULAR" = "si" ] && return 0
  respaldar "$CERT"; respaldar "$KEY"
}
case "$CERT_MODO" in
  autofirmado)
    command -v openssl >/dev/null || fatal "Falta openssl."
    if [ ! -f "$CA_DIR/ca.key" ] || [ ! -f "$CA_DIR/ca.crt" ]; then
      if [ "$SIMULAR" = "si" ]; then sim "crearía la CA propia del LIMS en $CA_DIR (10 años)"
      else
        mkdir -p "$CA_DIR"; chmod 700 "$CA_DIR"
        openssl req -x509 -new -newkey rsa:4096 -sha256 -days 3650 -nodes \
          -keyout "$CA_DIR/ca.key" -out "$CA_DIR/ca.crt" \
          -subj "/C=CL/O=Ejercito de Chile/OU=IDIC/CN=CA interna LIMS IDIC" \
          -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
          -addext "keyUsage=critical,keyCertSign,cRLSign" >>"$LOG_FILE" 2>&1 || fatal "No se pudo crear la CA."
        chmod 600 "$CA_DIR/ca.key"; chmod 644 "$CA_DIR/ca.crt"
        ok "CA propia creada: $CA_DIR/ca.crt (la clave privada no sale del servidor)"
      fi
    else
      ok "Se reutiliza la CA propia existente ($CA_DIR/ca.crt)"
    fi
    VIGENTE="no"
    if [ -f "$CERT" ] && [ -f "$CA_DIR/ca.crt" ] && openssl verify -CAfile "$CA_DIR/ca.crt" "$CERT" >/dev/null 2>&1 \
       && cubre "$CERT" "$NOMBRE" && cubre "$CERT" "bi.$NOMBRE" && openssl x509 -in "$CERT" -noout -checkend 5184000 >/dev/null 2>&1 \
       && { [ -z "$IP" ] || openssl x509 -in "$CERT" -noout -ext subjectAltName 2>/dev/null | grep -qF "IP Address:$IP"; }; then
      VIGENTE="si"
    fi
    if [ "$VIGENTE" = "si" ]; then
      ok "El certificado actual ya está firmado por la CA propia y cubre $NOMBRE y bi.$NOMBRE"
    elif [ "$SIMULAR" = "si" ]; then
      sim "emitiría $CERT para $NOMBRE, bi.$NOMBRE${IP:+ e IP $IP} (825 días), firmado por la CA propia"
    else
      guardar_certs_anteriores
      TMPC="$(mktemp -d)"
      {
        echo "basicConstraints=CA:FALSE"
        echo "keyUsage=critical,digitalSignature,keyEncipherment"
        echo "extendedKeyUsage=serverAuth"
        echo "subjectKeyIdentifier=hash"
        echo "authorityKeyIdentifier=keyid,issuer"
        echo "subjectAltName=DNS:$NOMBRE,DNS:bi.$NOMBRE${IP:+,IP:$IP}"
      } > "$TMPC/ext.cnf"
      openssl req -new -newkey rsa:2048 -sha256 -nodes -keyout "$TMPC/lims.key" -out "$TMPC/lims.csr" \
        -subj "/C=CL/O=Ejercito de Chile/OU=IDIC/CN=$NOMBRE" >>"$LOG_FILE" 2>&1 || fatal "No se pudo generar la clave del servidor."
      openssl x509 -req -in "$TMPC/lims.csr" -CA "$CA_DIR/ca.crt" -CAkey "$CA_DIR/ca.key" \
        -CAserial "$CA_DIR/ca.srl" -CAcreateserial -days 825 -sha256 -extfile "$TMPC/ext.cnf" \
        -out "$TMPC/lims.crt" >>"$LOG_FILE" 2>&1 || fatal "No se pudo firmar el certificado del servidor."
      install -m 600 -o root -g root "$TMPC/lims.key" "$KEY"
      install -m 644 -o root -g root "$TMPC/lims.crt" "$CERT"
      rm -rf "$TMPC"
      CERT_CAMBIADO="si"; CAMBIOS=$((CAMBIOS+1))
      ok "Certificado emitido para $NOMBRE y bi.$NOMBRE · caduca $(openssl x509 -in "$CERT" -noout -enddate | cut -d= -f2)"
    fi
    # Certificado de la CA para instalar en los PC (público: no es un secreto).
    if [ "$SIMULAR" = "si" ]; then sim "dejaría el certificado de la CA en $EXPORTAR_CA (LIMS-IDIC-CA.crt y .cer)"
    else
      mkdir -p "$EXPORTAR_CA"; chmod 755 "$EXPORTAR_CA"
      install -m 644 "$CA_DIR/ca.crt" "$EXPORTAR_CA/LIMS-IDIC-CA.crt"
      openssl x509 -in "$CA_DIR/ca.crt" -outform der -out "$EXPORTAR_CA/LIMS-IDIC-CA.cer"; chmod 644 "$EXPORTAR_CA/LIMS-IDIC-CA.cer"
      openssl x509 -in "$CA_DIR/ca.crt" -noout -fingerprint -sha256 | sed 's/^/# /' > "$EXPORTAR_CA/HUELLA-SHA256.txt"
      ok "CA para los PC en $EXPORTAR_CA (LIMS-IDIC-CA.cer para Windows; huella en HUELLA-SHA256.txt)"
    fi
    ;;
  idic)
    PUB_CRT="$(openssl x509 -in "$CERT_CRT" -noout -pubkey 2>/dev/null | openssl sha256)" || fatal "$CERT_CRT no es un certificado PEM legible."
    PUB_KEY="$(openssl pkey -in "$CERT_KEY" -pubout 2>/dev/null | openssl sha256)" || fatal "$CERT_KEY no es una clave privada PEM sin contraseña."
    [ "$PUB_CRT" = "$PUB_KEY" ] || fatal "El certificado y la clave entregados NO se corresponden."
    openssl x509 -in "$CERT_CRT" -noout -checkend 0 >/dev/null 2>&1 || fatal "El certificado entregado está caducado."
    if ! cubre "$CERT_CRT" "$NOMBRE"; then
      [ "$FORZAR" = "si" ] || fatal "El certificado entregado no cubre $NOMBRE (SAN). Pida uno con ese nombre o use --forzar."
      warn "El certificado entregado no cubre $NOMBRE: los navegadores avisarán."
    fi
    cubre "$CERT_CRT" "bi.$NOMBRE" || warn "El certificado entregado no cubre bi.$NOMBRE: el BI (Metabase) no será accesible por https://bi.$NOMBRE."
    NUEVO_CRT="$(mktemp)"
    { cat "$CERT_CRT"; [ -n "$CERT_CADENA" ] && cat "$CERT_CADENA"; true; } | sed 's/\r$//' > "$NUEVO_CRT"
    if [ -f "$CERT" ] && cmp -s "$NUEVO_CRT" "$CERT" && cmp -s <(sed 's/\r$//' "$CERT_KEY") "$KEY"; then
      ok "El certificado del IDIC ya está instalado"
    elif [ "$SIMULAR" = "si" ]; then
      sim "instalaría el certificado del IDIC ($(openssl x509 -in "$CERT_CRT" -noout -subject)) en $CERT"
    else
      guardar_certs_anteriores
      install -m 644 -o root -g root "$NUEVO_CRT" "$CERT"
      sed 's/\r$//' "$CERT_KEY" > "$KEY.nuevo" && install -m 600 -o root -g root "$KEY.nuevo" "$KEY" && rm -f "$KEY.nuevo"
      CERT_CAMBIADO="si"; CAMBIOS=$((CAMBIOS+1))
      ok "Certificado del IDIC instalado · caduca $(openssl x509 -in "$CERT" -noout -enddate | cut -d= -f2)"
    fi
    rm -f "$NUEVO_CRT"
    ;;
  *)
    if [ -f "$CERT" ] && cubre "$CERT" "$NOMBRE"; then
      ok "Se conserva el certificado actual: ya cubre $NOMBRE"
    elif [ "$SIMULAR" = "si" ]; then
      warn "El certificado actual no cubre $NOMBRE: indique --cert-autofirmado o --cert-idic."
    else
      fatal "El certificado actual no cubre $NOMBRE. Indique --cert-autofirmado o --cert-idic <crt> --clave-idic <key>."
    fi
    ;;
esac
BI_CUBIERTO="no"
if [ "$SIMULAR" = "si" ] && [ "$CERT_MODO" = "autofirmado" ]; then BI_CUBIERTO="si"
elif [ "$SIMULAR" = "si" ] && [ "$CERT_MODO" = "idic" ]; then cubre "$CERT_CRT" "bi.$NOMBRE" && BI_CUBIERTO="si"
elif [ -f "$CERT" ] && cubre "$CERT" "bi.$NOMBRE"; then BI_CUBIERTO="si"; fi

# =============================================================================
paso "4/7 · Cortafuegos (nftables)"
# =============================================================================
FW_NFT=/etc/lims-idic/cortafuegos.nft
elementos() { [ -r "$FW_NFT" ] && sed -n -E "s/.*set $1 \\{.*elements = \\{ ([^}]*) \\}.*/\\1/p" "$FW_NFT" | tr -d ',' | head -1; true; }
if [ "$SIN_FW" = "si" ]; then
  log "Omitido (--sin-cortafuegos)."
elif [ -z "$REDES_USU$REDES_ADM" ] && [ "$QUITAR_ZT" != "si" ]; then
  log "Sin --redes-usuarios ni --redes-admin: el cortafuegos se deja como está."
else
  ANT_USU="$(elementos usuarios_v4)"; ANT_ADM="$(elementos admin_v4)"
  if [ "$QUITAR_ANTIGUAS" = "si" ]; then FW_USU="$REDES_USU"; FW_ADM="$REDES_ADM"
  else FW_USU="$ANT_USU $REDES_USU"; FW_ADM="$ANT_ADM $REDES_ADM"; fi
  FW_USU="$(printf '%s\n' $FW_USU | awk 'NF && !v[$0]++' | tr '\n' ' ' | sed 's/ $//')"
  FW_ADM="$(printf '%s\n' $FW_ADM | awk 'NF && !v[$0]++' | tr '\n' ' ' | sed 's/ $//')"
  [ -n "$FW_USU" ] && [ -n "$FW_ADM" ] || fatal "Faltan redes para el cortafuegos: indique --redes-usuarios y --redes-admin."
  ZT_FW="$(lims_leer_env /etc/lims-idic/endurecer.conf ENDURECER_ZEROTIER)"
  [ "$QUITAR_ZT" = "si" ] && ZT_FW="no"
  [ -n "$ZT_FW" ] || ZT_FW="no"
  log "Usuarios (80/443): $FW_USU · Administración (22): $FW_ADM · ZeroTier: $ZT_FW"
  CONF_NUEVA="$(mktemp)"
  if [ -f /etc/lims-idic/endurecer.conf ]; then cp /etc/lims-idic/endurecer.conf "$CONF_NUEVA"
  else echo "# LIMS IDIC · parámetros de endurecer-servidor.sh (los escribe cambiar-red.sh)" > "$CONF_NUEVA"; fi
  lims_fijar_env "$CONF_NUEVA" ENDURECER_RED_USUARIOS "\"$FW_USU\""
  lims_fijar_env "$CONF_NUEVA" ENDURECER_RED_ADMIN "\"$FW_ADM\""
  lims_fijar_env "$CONF_NUEVA" ENDURECER_ZEROTIER "$ZT_FW"
  [ "$ZT_FW" = "no" ] && lims_fijar_env "$CONF_NUEVA" ENDURECER_RED_ZEROTIER "\"\""
  escribir /etc/lims-idic/endurecer.conf 600 < "$CONF_NUEVA" || true
  rm -f "$CONF_NUEVA"
  ENDURECER="$AQUI/endurecer-servidor.sh"; [ -f "$ENDURECER" ] || ENDURECER="$APP_DIR/deploy/endurecer-servidor.sh"
  [ -f "$ENDURECER" ] || fatal "No se encuentra endurecer-servidor.sh (ni en $AQUI ni en $APP_DIR/deploy)."
  command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active' \
    && warn "ufw está activo: este servidor usa nftables (tabla inet lims_idic). Desactive ufw para no duplicar reglas."
  # Por el entorno (prioridad sobre los ficheros), para que valga también en --simular.
  OPC_END=(--sin-ssh --sin-fail2ban --sin-actualizaciones); [ "$SIMULAR" = "si" ] && OPC_END+=(--simular)
  if ENDURECER_RED_USUARIOS="$FW_USU" ENDURECER_RED_ADMIN="$FW_ADM" ENDURECER_ZEROTIER="$ZT_FW" ENDURECER_RED_ZEROTIER="" \
       bash "$ENDURECER" "${OPC_END[@]}" 2>&1 | _t; then
    ok "Cortafuegos revisado"
  else
    warn "endurecer-servidor.sh terminó con error: revise el cortafuegos (nft list table inet lims_idic)."
  fi
fi

# =============================================================================
paso "5/7 · Red: IP fija, puerta de enlace y DNS"
# =============================================================================
RED_CAMBIADA="no"
escribir_resolv() {
  [ -n "$DNS" ] || return 0
  local f
  f="$(mktemp)"
  { echo "# LIMS IDIC (cambiar-red.sh): DNS internos del IDIC"; [ -n "$BUSCAR" ] && echo "search $BUSCAR"
    for d in $DNS; do echo "nameserver $d"; done; } > "$f"
  if hay_systemd && systemctl is-active systemd-resolved >/dev/null 2>&1; then
    printf '[Resolve]\nDNS=%s\nDomains=%s\nFallbackDNS=\n' "$DNS" "${BUSCAR:-}" | escribir /etc/systemd/resolved.conf.d/50-lims-idic.conf 644 \
      && ejecutar systemctl restart systemd-resolved
  else
    if [ -L /etc/resolv.conf ] && [ "$SIMULAR" != "si" ]; then respaldar /etc/resolv.conf; rm -f /etc/resolv.conf; fi
    escribir /etc/resolv.conf 644 < "$f" || true
  fi
  rm -f "$f"
}

if [ "$SIN_RED" = "si" ]; then
  log "Omitido (--sin-red)."
  escribir_resolv
else
  IP_ACTUAL="$(ip -o -4 addr show dev "$IFACE" | awk '{print $4}' | head -1)"
  GW_ACTUAL="$(ip -o -4 route show default dev "$IFACE" 2>/dev/null | awk '{print $3; exit}')"
  log "Ahora: $IFACE ${IP_ACTUAL:-sin IPv4} puerta ${GW_ACTUAL:-ninguna} · nueva: $IP/$PREFIJO puerta $PUERTA"

  REVERTIR="$BK/revertir-red.sh"
  if [ "$GESTOR_RED" = "ifupdown" ]; then
    NUEVO_IF="$(mktemp)"
    cat > "$NUEVO_IF" <<FIN_IF
# Interfaces de red · LIMS IDIC (cambiar-red.sh, $(date '+%Y-%m-%d')). Ver interfaces(5).
source /etc/network/interfaces.d/*

auto lo
iface lo inet loopback

# Red interna del IDIC: IP fija.
auto $IFACE
iface $IFACE inet static
    address $IP/$PREFIJO
    gateway $PUERTA
FIN_IF
    # Otras definiciones de la misma interfaz en interfaces.d chocarían con esta.
    OTRAS_DEF="$(grep -lE "^[[:space:]]*(iface|auto|allow-hotplug)[[:space:]]+$IFACE([[:space:]]|\$)" /etc/network/interfaces.d/* 2>/dev/null || true)"
    if cmp -s "$NUEVO_IF" /etc/network/interfaces && [ -z "$OTRAS_DEF" ] && [ "$IP_ACTUAL" = "$IP/$PREFIJO" ] && [ "$GW_ACTUAL" = "$PUERTA" ]; then
      ok "La red ya está configurada así"
      rm -f "$NUEVO_IF"
      escribir_resolv
    elif [ "$SIMULAR" = "si" ]; then
      escribir /etc/network/interfaces 644 < "$NUEVO_IF" || true
      [ -n "$OTRAS_DEF" ] && sim "apartaría (a $BK) las definiciones de $IFACE en: $OTRAS_DEF"
      escribir_resolv
      sim "aplicaría la red con ifdown/ifup y vuelta atrás automática a los $((T_CONFIRMA + 60)) s si no se confirma"
      rm -f "$NUEVO_IF"
    else
      respaldar /etc/network/interfaces; respaldar /etc/resolv.conf
      for f in $OTRAS_DEF; do respaldar "$f"; done
      # Vuelta atrás independiente de esta sesión (systemd-run): si nadie
      # confirma, deja la red como estaba.
      cat > "$REVERTIR" <<REV
#!/bin/bash
# Vuelta atrás de la red (cambiar-red.sh $FECHA)
ifdown --force $IFACE >/dev/null 2>&1 || true
ip addr flush dev $IFACE || true
cp -a "$BK/etc/network/interfaces" /etc/network/interfaces
$(for f in $OTRAS_DEF; do printf 'cp -a "%s%s" "%s"\n' "$BK" "$f" "$f"; done)
[ -e "$BK/etc/resolv.conf" ] && { rm -f /etc/resolv.conf; cp -a "$BK/etc/resolv.conf" /etc/resolv.conf; }
ifup $IFACE || true
logger -t lims-cambiar-red "Red devuelta a la configuración anterior (sin confirmación)"
REV
      chmod 700 "$REVERTIR"
      UNIDAD_REV="lims-red-revertir-$FECHA"
      if hay_systemd; then
        systemd-run --unit="$UNIDAD_REV" --on-active=$((T_CONFIRMA + 60)) /bin/bash "$REVERTIR" >>"$LOG_FILE" 2>&1 \
          || warn "No se pudo programar la vuelta atrás automática de la red."
      fi
      ifdown "$IFACE" >>"$LOG_FILE" 2>&1 || true
      dhcpcd -x "$IFACE" >>"$LOG_FILE" 2>&1 || true
      ip addr flush dev "$IFACE" >>"$LOG_FILE" 2>&1 || true
      for f in $OTRAS_DEF; do mv "$f" "$f.lims-apartado-$FECHA"; done
      install -m 644 -o root -g root "$NUEVO_IF" /etc/network/interfaces; rm -f "$NUEVO_IF"
      escribir_resolv
      ifup "$IFACE" >>"$LOG_FILE" 2>&1 || warn "ifup $IFACE devolvió error (ver $LOG_FILE)."
      RED_CAMBIADA="si"; CAMBIOS=$((CAMBIOS+1))
    fi
  else
    # netplan: fichero propio y «netplan try», que vuelve atrás solo si no se confirma.
    NUEVO_NP="$(mktemp)"
    {
      echo "# LIMS IDIC (cambiar-red.sh): red interna del IDIC, IP fija"
      echo "network:"
      echo "  version: 2"
      echo "  ethernets:"
      echo "    $IFACE:"
      echo "      dhcp4: false"
      echo "      addresses: [$IP/$PREFIJO]"
      echo "      routes:"
      echo "        - to: default"
      echo "          via: $PUERTA"
      if [ -n "$DNS" ]; then
        echo "      nameservers:"
        echo "        addresses: [$(printf '%s' "$DNS" | sed -E 's/[[:space:]]+/, /g')]"
        [ -n "$BUSCAR" ] && echo "        search: [$BUSCAR]"
      fi
    } > "$NUEVO_NP"
    OTRAS_DEF="$(grep -lE "^[[:space:]]+$IFACE:" /etc/netplan/*.yaml 2>/dev/null | grep -v '/90-lims-idic.yaml$' || true)"
    if cmp -s "$NUEVO_NP" /etc/netplan/90-lims-idic.yaml && [ -z "$OTRAS_DEF" ]; then
      ok "La red ya está configurada así (netplan)"
    elif [ "$SIMULAR" = "si" ]; then
      escribir /etc/netplan/90-lims-idic.yaml 600 < "$NUEVO_NP" || true
      [ -n "$OTRAS_DEF" ] && sim "apartaría (a $BK) las definiciones de $IFACE en: $OTRAS_DEF"
      sim "aplicaría con «netplan try --timeout $T_CONFIRMA»"
    else
      respaldar /etc/netplan
      for f in $OTRAS_DEF; do mv "$f" "$BK/$(basename "$f").apartado"; done
      install -m 600 -o root -g root "$NUEVO_NP" /etc/netplan/90-lims-idic.yaml
      netplan generate >>"$LOG_FILE" 2>&1 || { for f in $OTRAS_DEF; do mv "$BK/$(basename "$f").apartado" "$f"; done
        rm -f /etc/netplan/90-lims-idic.yaml; fatal "netplan rechaza la configuración nueva: se deja la anterior."; }
      log "netplan try: pulse INTRO en los próximos $T_CONFIRMA s si sigue teniendo acceso; si no, vuelve solo a la red anterior."
      if netplan try --timeout "$T_CONFIRMA"; then
        ok "Red nueva confirmada (netplan)"; RED_CAMBIADA="si"; CAMBIOS=$((CAMBIOS+1))
      else
        for f in $OTRAS_DEF; do mv "$BK/$(basename "$f").apartado" "$f"; done
        rm -f /etc/netplan/90-lims-idic.yaml; netplan generate >/dev/null 2>&1 || true
        fatal "La red nueva no se confirmó: netplan volvió a la anterior. No se ha tocado el LIMS."
      fi
    fi
    rm -f "$NUEVO_NP"
  fi

  if [ "$GESTOR_RED" = "ifupdown" ] && [ "$RED_CAMBIADA" = "si" ]; then
    sleep 3
    ip -o -4 addr show dev "$IFACE" | grep -qF " $IP/$PREFIJO " && ok "$IFACE tiene $IP/$PREFIJO" || warn "$IFACE no muestra $IP/$PREFIJO todavía."
    ping -c 2 -W 2 "$PUERTA" >/dev/null 2>&1 && ok "La puerta de enlace $PUERTA responde" || warn "La puerta de enlace $PUERTA no responde al ping (puede estar filtrado)."
    CONFIRMADO="no"
    printf '\n  La red nueva está aplicada. Compruebe ahora el acceso (p. ej. ping a %s desde un PC del IDIC).\n' "$IP"
    printf '  Escriba «si» en los próximos %s segundos para conservarla; si no, se vuelve a la red anterior: ' "$T_CONFIRMA"
    if read -r -t "$T_CONFIRMA" RESP && [ "$RESP" = "si" ]; then CONFIRMADO="si"; fi
    echo
    if [ "$CONFIRMADO" = "si" ]; then
      hay_systemd && systemctl stop "$UNIDAD_REV.timer" "$UNIDAD_REV.service" >/dev/null 2>&1 || true
      ok "Red nueva confirmada; vuelta atrás automática cancelada"
    else
      warn "Sin confirmación: se vuelve a la red anterior."
      hay_systemd && systemctl stop "$UNIDAD_REV.timer" >/dev/null 2>&1 || true
      bash "$REVERTIR" >>"$LOG_FILE" 2>&1 || true
      fatal "Red devuelta a la configuración anterior. No se ha tocado el LIMS (.env ni contenedores)."
    fi
  fi
fi

# =============================================================================
paso "6/7 · LIMS: nombre, URL y contenedores"
# =============================================================================
URL_BI_ANT="$(lims_leer_env "$ENV_FILE" URL_BI)"
BI_ACTIVO="$(lims_leer_env "$ENV_FILE" BI_ACTIVO)"
ENV_NUEVO="$(mktemp)"; chmod 600 "$ENV_NUEVO"
cp "$ENV_FILE" "$ENV_NUEVO"
lims_fijar_env "$ENV_NUEVO" DOMAIN "$NOMBRE"
if [ -n "$URL_BI_ANT" ] || [ "$BI_ACTIVO" = "si" ]; then
  if [ "$BI_CUBIERTO" = "si" ]; then URL_BI_NUEVA="https://bi.$NOMBRE"
  else URL_BI_NUEVA=""; warn "El certificado no cubre bi.$NOMBRE: URL_BI queda vacía (el menú del BI dirá que no está configurado)."; fi
  lims_fijar_env "$ENV_NUEVO" URL_BI "$URL_BI_NUEVA"
else
  URL_BI_NUEVA=""
fi
# URL que contenían el nombre anterior (verificación de documentos, integración BPCH).
for var in URL_VERIFICACION LIMS_URL_INTEGRACION; do
  val="$(lims_leer_env "$ENV_FILE" "$var")"
  if [ -n "$val" ] && [ -n "$DOMAIN_ANT" ] && printf '%s' "$val" | grep -qF "$DOMAIN_ANT"; then
    lims_fijar_env "$ENV_NUEVO" "$var" "${val//$DOMAIN_ANT/$NOMBRE}"
  fi
done
[ -n "$REDES_BI" ] && lims_fijar_env "$ENV_NUEVO" BI_IPS_PERMITIDAS "$REDES_BI"
ENV_CAMBIADO="no"
if cmp -s "$ENV_NUEVO" "$ENV_FILE"; then
  ok ".env ya tiene DOMAIN=$NOMBRE"
else
  # Solo se muestran los nombres de las variables y sus valores NO secretos.
  for var in DOMAIN URL_BI URL_VERIFICACION LIMS_URL_INTEGRACION BI_IPS_PERMITIDAS; do
    a="$(lims_leer_env "$ENV_FILE" "$var")"; b="$(lims_leer_env "$ENV_NUEVO" "$var")"
    [ "$a" = "$b" ] || log "   .env  $var: «$a» -> «$b»"
  done
  if [ "$SIMULAR" = "si" ]; then sim "escribiría esos cambios en $ENV_FILE"
  else
    respaldar "$ENV_FILE"
    install -m 600 -o root -g root "$ENV_NUEVO" "$ENV_FILE"
    ENV_CAMBIADO="si"; CAMBIOS=$((CAMBIOS+1)); ok ".env actualizado (copia en $BK)"
  fi
fi
rm -f "$ENV_NUEVO"

# Caddyfile: usa {$DOMAIN}; solo se corrige si alguien escribió el nombre a mano.
CADDY_CAMBIADO="no"
if [ -f "$APP_DIR/Caddyfile.onpremise" ]; then
  if grep -qF '{$DOMAIN}' "$APP_DIR/Caddyfile.onpremise" \
     && { [ -z "$DOMAIN_ANT" ] || ! grep -qF "$DOMAIN_ANT" "$APP_DIR/Caddyfile.onpremise"; }; then
    ok "Caddyfile.onpremise toma el nombre de DOMAIN ({\$DOMAIN}): no necesita cambios"
  else
    PLANTILLA_CADDY="$AQUI/conf/Caddyfile.onpremise"
    [ -f "$PLANTILLA_CADDY" ] || fatal "Caddyfile.onpremise tiene el nombre escrito a mano y no hay plantilla en $AQUI/conf para regenerarlo."
    escribir "$APP_DIR/Caddyfile.onpremise" 644 < "$PLANTILLA_CADDY" && CADDY_CAMBIADO="si" || true
  fi
fi

if [ "$SIMULAR" = "si" ]; then
  sim "recrearía caddy, api y web (docker compose up -d caddy api web) y esperaría a https://$NOMBRE/api/health"
elif [ "$ENV_CAMBIADO" = "si" ] || [ "$CERT_CAMBIADO" = "si" ] || [ "$CADDY_CAMBIADO" = "si" ]; then
  log "Recreando caddy, api y web con el nombre nuevo..."
  $COMPOSE up -d caddy api web >>"$LOG_FILE" 2>&1 || fatal "Falló docker compose up -d (ver $LOG_FILE)."
  # Mismo nombre pero certificado o Caddyfile nuevos: Caddy no los relee solo.
  [ "$ENV_CAMBIADO" = "si" ] || $COMPOSE restart caddy >>"$LOG_FILE" 2>&1 || true
  # URL pública de Metabase (site-url) en su base interna.
  if [ -n "$URL_BI_NUEVA" ] && [ "$(lims_estado_contenedor lims-metabase)" != "ausente" ]; then
    N_MB="$(printf "UPDATE setting SET value = :'url' WHERE key = 'site-url' AND value IS DISTINCT FROM :'url';\n" \
            | $COMPOSE exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -v url="$URL_BI_NUEVA" -U "$PGU" -d "$MBDB" 2>>"$LOG_FILE" || true)"
    printf '%s\n' "$N_MB" >> "$LOG_FILE"
    $COMPOSE restart metabase >>"$LOG_FILE" 2>&1 && ok "Metabase: URL $URL_BI_NUEVA y reiniciado" || warn "No se pudo reiniciar Metabase."
  fi
  log "Esperando a que el LIMS responda como https://$NOMBRE ..."
  LIMITE=$(( $(date +%s) + 300 )); MOTIVO=""
  until MOTIVO="$(lims_salud_ahora "$NOMBRE")"; do
    [ "$(date +%s)" -lt "$LIMITE" ] || fatal "El LIMS no responde con el nombre nuevo: $MOTIVO. Revise $COMPOSE logs --tail 80 caddy api"
    sleep 5
  done
  ok "LIMS respondiendo en https://$NOMBRE (api, web y Caddy)"
else
  ok "Contenedores sin cambios"
fi

# =============================================================================
paso "7/7 · ZeroTier"
# =============================================================================
if [ "$QUITAR_ZT" != "si" ]; then
  log "Se deja como está (sin --quitar-zerotier)."
elif ! dpkg -s zerotier-one >/dev/null 2>&1 && ! command -v zerotier-cli >/dev/null 2>&1; then
  ok "ZeroTier no está instalado"
else
  if command -v zerotier-cli >/dev/null 2>&1; then
    for nw in $(zerotier-cli listnetworks 2>/dev/null | awk '$1=="200" && $3 ~ /^[0-9a-f]{16}$/ {print $3}'); do
      ejecutar zerotier-cli leave "$nw" && ok "Salida de la red ZeroTier ${nw:0:6}…"
    done
  fi
  hay_systemd && ejecutar systemctl disable --now zerotier-one
  # Sin Internet: «purge» no descarga nada; borra también la identidad del nodo.
  if [ "$SIMULAR" = "si" ]; then sim "ejecutaría: apt-get purge -y --no-download zerotier-one (o dpkg --purge)"
  elif DEBIAN_FRONTEND=noninteractive apt-get purge -y --no-download zerotier-one >>"$LOG_FILE" 2>&1 \
       || dpkg --purge zerotier-one >>"$LOG_FILE" 2>&1; then
    ok "Paquete zerotier-one desinstalado"; CAMBIOS=$((CAMBIOS+1))
  else
    warn "No se pudo desinstalar zerotier-one (ver $LOG_FILE). El servicio queda deshabilitado."
  fi
  # Su repositorio apt no se alcanzará nunca desde el IDIC: se aparta.
  for f in /etc/apt/sources.list.d/*zerotier*; do
    [ -e "$f" ] || continue
    if [ "$SIMULAR" = "si" ]; then sim "apartaría $f"; else respaldar "$f"; rm -f "$f"; ok "Apartado $f (copia en $BK)"; fi
  done
fi

# =============================================================================
echo | _t
if [ "$SIMULAR" = "si" ]; then
  log "Simulación terminada: no se ha cambiado nada. Avisos: $AVISOS."
  exit 0
fi
cat <<TXT | _t
╔══════════════════════════════════════════════════════════════════════╗
║  LIMS IDIC · servidor en la red del IDIC                       AIUKEN ║
╚══════════════════════════════════════════════════════════════════════╝
  Dirección del LIMS : https://$NOMBRE
  BI (Metabase)      : ${URL_BI_NUEVA:-no publicado}
  IP del servidor    : ${IP:-(sin cambios)}
  Cambios            : $CAMBIOS · avisos: $AVISOS
  Copias             : $BK  (RESTAURAR.txt)
  Registro           : $LOG_FILE

  En los PC del IDIC:
    · El nombre $NOMBRE${URL_BI_NUEVA:+ y bi.$NOMBRE} debe resolver a ${IP:-la IP del servidor}
      (registro A en el DNS del IDIC o, si no, una línea en el fichero hosts:
       ${IP:-<IP>}  $NOMBRE${URL_BI_NUEVA:+ bi.$NOMBRE}).
$( [ "$CERT_MODO" = "autofirmado" ] && printf '    · Instale la CA del LIMS como «Entidad de certificación raíz de confianza»:\n      %s/LIMS-IDIC-CA.cer (huella en HUELLA-SHA256.txt)\n' "$EXPORTAR_CA")
TXT
