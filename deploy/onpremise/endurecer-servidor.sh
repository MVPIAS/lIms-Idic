#!/usr/bin/env bash
# =============================================================================
# LIMS IDIC · Endurecimiento del sistema operativo (OPCIONAL) · Aiuken
# =============================================================================
# Corrige los hallazgos del pentest de infraestructura del servidor (09-12-2026):
#
#   cortafuegos      nftables con política DROP (INF-45): 80/443 solo desde la
#                    red de usuarios, 22 solo desde la red de administración,
#                    ZeroTier (udp 9993) solo si se indica. Incluye los puertos
#                    que Docker publica (80/443 de Caddy), que no pasan por INPUT.
#   ssh              /etc/ssh/sshd_config.d/10-lims-endurecido.conf (INF-37..41):
#                    PasswordAuthentication no, PermitRootLogin no,
#                    X11Forwarding no, AllowTcpForwarding no, sin compresión,
#                    solo KEX/cifrados/MAC modernos.
#   fail2ban         jaula sshd, si el paquete está disponible (INF-43).
#   actualizaciones  unattended-upgrades de seguridad, sin reinicio automático
#                    (INF-46/47).
#
# NO toca /etc/sudoers.d (decisión del IDIC del 09-12-2026: se mantiene sudo sin
# contraseña por ahora; INF-48 queda abierto y documentado).
#
# Protecciones para no dejar a nadie fuera:
#   · no desactiva la contraseña de SSH si quien lo ejecuta no tiene una llave
#     en ~/.ssh/authorized_keys;
#   · no aplica el cortafuegos si la IP desde la que está conectado por SSH no
#     está en la red de administración;
#   · valida cada fichero (sshd -t, nft -c) antes de activarlo y deja copia del
#     anterior (*.lims-antes-<fecha>).
#
# IDEMPOTENTE: reejecutarlo no cambia nada si ya está aplicado.
#
# Uso (como root):
#   ./endurecer-servidor.sh --simular        # muestra lo que haría, no cambia nada
#   ./endurecer-servidor.sh                  # aplica
#   ./endurecer-servidor.sh --sin-cortafuegos --sin-fail2ban   # por partes
#
# Variables (en el entorno, en /etc/lims-idic/endurecer.conf o en el .env del
# LIMS, /opt/lims-idic/.env, por ese orden de prioridad):
#   ENDURECER_RED_USUARIOS   redes con acceso a 80/443 (separadas por espacio)
#   ENDURECER_RED_ADMIN      redes con acceso a SSH (22)
#   ENDURECER_ZEROTIER       si = permite udp 9993 y SSH desde ENDURECER_RED_ZEROTIER
#   ENDURECER_RED_ZEROTIER   red ZeroTier de soporte (p. ej. 10.147.0.0/16)
#   ENDURECER_SSH_USUARIOS   opcional: AllowUsers (cuentas separadas por espacio)
#   ENDURECER_PUERTOS_ADMIN  opcional: puertos TCP extra solo desde la red de
#                            administración (p. ej. «3000 9090» de la monitorización)
# =============================================================================
set -euo pipefail
umask 022

SIMULAR="no"; FORZAR="no"
HACER_FW="si"; HACER_SSH="si"; HACER_F2B="si"; HACER_UPG="si"
FECHA="$(date '+%Y%m%d-%H%M%S')"
CAMBIOS=0; AVISOS=0

log()   { printf '\033[1;34m>>\033[0m %s\n' "$*"; }
ok()    { printf '\033[1;32m ✓\033[0m %s\n' "$*"; }
warn()  { printf '\033[1;33m ⚠\033[0m %s\n' "$*" >&2; AVISOS=$((AVISOS+1)); }
fatal() { printf '\033[1;31m ✗ ERROR:\033[0m %s\n' "$*" >&2; exit 1; }
sim()   { printf '\033[1;35m [simulación]\033[0m %s\n' "$*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --simular)            SIMULAR="si"; shift ;;
    --sin-cortafuegos)    HACER_FW="no"; shift ;;
    --sin-ssh)            HACER_SSH="no"; shift ;;
    --sin-fail2ban)       HACER_F2B="no"; shift ;;
    --sin-actualizaciones) HACER_UPG="no"; shift ;;
    --forzar)             FORZAR="si"; shift ;;
    -h|--help) sed -n '2,48p' "$0"; exit 0 ;;
    *) fatal "Argumento desconocido: $1 (use --help)" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || fatal "Ejecútelo como root (sudo)."

# --- Configuración ------------------------------------------------------------
# Prioridad: entorno > /etc/lims-idic/endurecer.conf > /opt/lims-idic/.env.
leer_conf() {
  local f="$1" var val
  [ -r "$f" ] || return 0
  for var in ENDURECER_RED_USUARIOS ENDURECER_RED_ADMIN ENDURECER_ZEROTIER ENDURECER_RED_ZEROTIER \
             ENDURECER_SSH_USUARIOS ENDURECER_PUERTOS_ADMIN; do
    [ -n "${!var:-}" ] && continue
    val="$(sed -n -E "s/^[[:space:]]*${var}=[\"']?([^\"'#]*)[\"']?.*$/\1/p" "$f" | tail -1)"
    [ -n "$val" ] && printf -v "$var" '%s' "$val"
  done
  return 0
}
leer_conf /etc/lims-idic/endurecer.conf
leer_conf "${APP_DIR:-/opt/lims-idic}/.env"
RED_USUARIOS="${ENDURECER_RED_USUARIOS:-}"
RED_ADMIN="${ENDURECER_RED_ADMIN:-}"
ZEROTIER="${ENDURECER_ZEROTIER:-no}"
RED_ZT="${ENDURECER_RED_ZEROTIER:-}"
SSH_USUARIOS="${ENDURECER_SSH_USUARIOS:-}"
PUERTOS_ADMIN="${ENDURECER_PUERTOS_ADMIN:-}"

# Valida «a.b.c.d» o «a.b.c.d/n» (IPv4); las redes IPv6 se aceptan tal cual (contienen ':').
red_valida() {
  local r="$1"
  case "$r" in *:*) return 0 ;; esac
  printf '%s' "$r" | grep -qE '^([0-9]{1,3}\.){3}[0-9]{1,3}(/([0-9]|[12][0-9]|3[0-2]))?$'
}
for r in $RED_USUARIOS $RED_ADMIN $RED_ZT; do red_valida "$r" || fatal "Red no válida: '$r'"; done
for pto in $PUERTOS_ADMIN; do printf '%s' "$pto" | grep -qE '^[0-9]{1,5}$' || fatal "Puerto no válido en ENDURECER_PUERTOS_ADMIN: '$pto'"; done
case "$ZEROTIER" in si|no) : ;; *) fatal "ENDURECER_ZEROTIER debe ser si o no" ;; esac

# ¿Está la IPv4 $1 dentro de la red $2?
ip_a_num() { local IFS=.; set -- $1; echo $(( ($1<<24) + ($2<<16) + ($3<<8) + $4 )); }
ip_en_red() {
  local ip="$1" red="$2" base bits mascara
  case "$ip$red" in *:*) return 1 ;; esac
  base="${red%/*}"; bits="${red#*/}"; [ "$bits" = "$red" ] && bits=32
  mascara=$(( bits == 0 ? 0 : (0xFFFFFFFF << (32-bits)) & 0xFFFFFFFF ))
  [ $(( $(ip_a_num "$ip") & mascara )) -eq $(( $(ip_a_num "$base") & mascara )) ]
}

# Escribe $1 con el contenido de stdin si cambia. Copia del anterior. Respeta --simular.
escribir() {
  local destino="$1" modo="${2:-644}" nuevo
  nuevo="$(mktemp)"; cat > "$nuevo"
  if [ -f "$destino" ] && cmp -s "$nuevo" "$destino"; then
    ok "$destino ya está al día"; rm -f "$nuevo"; return 1
  fi
  if [ "$SIMULAR" = "si" ]; then
    sim "escribiría $destino:"; sed 's/^/      | /' "$nuevo"; rm -f "$nuevo"; return 0
  fi
  mkdir -p "$(dirname "$destino")"
  [ -f "$destino" ] && cp -p "$destino" "$destino.lims-antes-$FECHA"
  install -m "$modo" -o root -g root "$nuevo" "$destino"; rm -f "$nuevo"
  ok "escrito $destino"; CAMBIOS=$((CAMBIOS+1)); return 0
}
ejecutar() { if [ "$SIMULAR" = "si" ]; then sim "ejecutaría: $*"; else "$@"; fi; }
# ¿Ofrece el repositorio apt configurado el paquete $1? (sin tubería con grep -q:
# con pipefail, el SIGPIPE de apt-cache daría un falso «no»).
disponible_apt() { local pol; pol="$(apt-cache policy "$1" 2>/dev/null || true)"; case "$pol" in *"Candidate: "[0-9]*) return 0 ;; esac; return 1; }
hay_systemd() { [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; }

# Quién lo ejecuta de verdad (detrás de sudo) y desde dónde.
USUARIO_REAL="${SUDO_USER:-$(logname 2>/dev/null || echo root)}"
HOME_REAL="$(getent passwd "$USUARIO_REAL" | cut -d: -f6)"; HOME_REAL="${HOME_REAL:-/root}"
IP_SSH="$(printf '%s' "${SSH_CONNECTION:-${SSH_CLIENT:-}}" | awk '{print $1}')"

log "LIMS IDIC · endurecimiento del servidor · $(date '+%Y-%m-%d %H:%M:%S')$( [ "$SIMULAR" = si ] && printf ' · MODO SIMULACIÓN (no cambia nada)')"
log "Usuario: $USUARIO_REAL · conexión SSH desde: ${IP_SSH:-(consola local)}"
# Garantía explícita del alcance: sudoers no se toca (decisión del IDIC).
log "/etc/sudoers.d no se modifica (sudo sin contraseña se mantiene por decisión del IDIC; INF-48 sigue abierto)."

# =============================================================================
# 1 · Cortafuegos (nftables)
# =============================================================================
if [ "$HACER_FW" = "si" ]; then
  log "1/4 · Cortafuegos nftables (política DROP)"
  if [ -z "$RED_USUARIOS" ] || [ -z "$RED_ADMIN" ]; then
    warn "Faltan ENDURECER_RED_USUARIOS o ENDURECER_RED_ADMIN: no se aplica el cortafuegos (no se adivinan redes)."
  elif ! command -v nft >/dev/null 2>&1 && [ "$SIMULAR" != "si" ]; then
    warn "nftables no está instalado (apt install nftables desde el repositorio interno): no se aplica el cortafuegos."
  else
    ADMIN_OK="no"
    if [ -z "$IP_SSH" ]; then ADMIN_OK="si"; else
      for r in $RED_ADMIN $( [ "$ZEROTIER" = si ] && echo "$RED_ZT" ); do ip_en_red "$IP_SSH" "$r" && ADMIN_OK="si"; done
    fi
    if [ "$ADMIN_OK" != "si" ] && [ "$FORZAR" != "si" ]; then
      warn "Su conexión SSH viene de $IP_SSH, que NO está en ENDURECER_RED_ADMIN ($RED_ADMIN): el cortafuegos le dejaría fuera. No se aplica (use --forzar solo desde la consola)."
    else
      coma() { printf '%s' "$*" | sed -E 's/[[:space:]]+/, /g'; }
      V4_USU="$(for r in $RED_USUARIOS; do case "$r" in *:*) ;; *) printf '%s ' "$r";; esac; done)"
      V4_ADM="$(for r in $RED_ADMIN $( [ "$ZEROTIER" = si ] && echo "$RED_ZT" ); do case "$r" in *:*) ;; *) printf '%s ' "$r";; esac; done)"
      V6_USU="$(for r in $RED_USUARIOS; do case "$r" in *:*) printf '%s ' "$r";; esac; done)"
      V6_ADM="$(for r in $RED_ADMIN; do case "$r" in *:*) printf '%s ' "$r";; esac; done)"
      TMP_FW="$(mktemp)"
      {
        echo "# LIMS IDIC · cortafuegos (endurecer-servidor.sh, $(date '+%Y-%m-%d')). No editar a mano: reejecute el guion."
        echo "# Tabla propia: NO vacía el resto del ruleset (las reglas de Docker siguen intactas)."
        echo "table inet lims_idic"
        echo "delete table inet lims_idic"
        echo "table inet lims_idic {"
        echo "  set usuarios_v4 { type ipv4_addr; flags interval; elements = { $(coma $V4_USU) } }"
        echo "  set admin_v4 { type ipv4_addr; flags interval; elements = { $(coma $V4_ADM) } }"
        [ -n "$V6_USU" ] && echo "  set usuarios_v6 { type ipv6_addr; flags interval; elements = { $(coma $V6_USU) } }"
        [ -n "$V6_ADM" ] && echo "  set admin_v6 { type ipv6_addr; flags interval; elements = { $(coma $V6_ADM) } }"
        echo ""
        echo "  chain entrada {"
        echo "    type filter hook input priority filter; policy drop;"
        echo "    iif \"lo\" accept"
        echo "    ct state established,related accept"
        echo "    ct state invalid drop"
        echo "    # Contenedores hacia el propio servidor (DNS de Docker, puertos publicados en loopback)."
        echo "    iifname \"docker0\" accept"
        echo "    iifname \"br-*\" accept"
        echo "    ip protocol icmp icmp type { echo-request, destination-unreachable, time-exceeded } limit rate 10/second accept"
        echo "    meta l4proto ipv6-icmp accept"
        echo "    udp dport 68 accept"
        echo "    tcp dport 22 ip saddr @admin_v4 accept"
        [ -n "$V6_ADM" ] && echo "    tcp dport 22 ip6 saddr @admin_v6 accept"
        echo "    tcp dport { 80, 443 } ip saddr @usuarios_v4 accept"
        [ -n "$V6_USU" ] && echo "    tcp dport { 80, 443 } ip6 saddr @usuarios_v6 accept"
        for pto in $PUERTOS_ADMIN; do echo "    tcp dport $pto ip saddr @admin_v4 accept"; done
        [ "$ZEROTIER" = "si" ] && echo "    udp dport 9993 accept   # ZeroTier (soporte remoto, mientras exista)"
        echo "  }"
        echo ""
        echo "  # Los puertos que publica Docker (80/443 de Caddy) llegan por FORWARD tras"
        echo "  # el DNAT, no por INPUT: se filtran aquí, antes que las reglas de Docker."
        echo "  chain reenvio {"
        echo "    type filter hook forward priority filter - 1; policy accept;"
        echo "    iifname \"docker0\" accept"
        echo "    iifname \"br-*\" accept"
        echo "    ct status dnat ct original proto-dst { 80, 443 } ip saddr @usuarios_v4 accept"
        [ -n "$V6_USU" ] && echo "    ct status dnat ct original proto-dst { 80, 443 } ip6 saddr @usuarios_v6 accept"
        echo "    ct status dnat ct state new drop"
        echo "  }"
        echo "}"
      } > "$TMP_FW"
      FW_CAMBIO="no"
      if escribir /etc/lims-idic/cortafuegos.nft 600 < "$TMP_FW"; then FW_CAMBIO="si"; fi
      rm -f "$TMP_FW"

      escribir /etc/systemd/system/lims-cortafuegos.service 644 <<'UNIT' || true
[Unit]
Description=LIMS IDIC · cortafuegos nftables (tabla inet lims_idic)
Documentation=file:/opt/lims-idic/GUIA_ONPREMISE.md
Wants=network-pre.target
Before=network-pre.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/lims-idic/cortafuegos.nft
ExecReload=/usr/sbin/nft -f /etc/lims-idic/cortafuegos.nft
ExecStop=/usr/sbin/nft delete table inet lims_idic

[Install]
WantedBy=multi-user.target
UNIT

      if [ "$SIMULAR" = "si" ]; then
        sim "comprobaría (nft -c) y cargaría /etc/lims-idic/cortafuegos.nft; activaría lims-cortafuegos.service"
      elif [ "$FW_CAMBIO" = "si" ] || ! nft list table inet lims_idic >/dev/null 2>&1; then
        nft -c -f /etc/lims-idic/cortafuegos.nft || fatal "nft rechaza /etc/lims-idic/cortafuegos.nft (no se ha cargado nada)."
        if nft -f /etc/lims-idic/cortafuegos.nft; then ok "Reglas cargadas (tabla inet lims_idic, política DROP)"; else fatal "No se pudieron cargar las reglas."; fi
        if hay_systemd; then
          systemctl daemon-reload && systemctl enable lims-cortafuegos.service >/dev/null 2>&1 \
            && ok "lims-cortafuegos.service activado (reglas en cada arranque)" || warn "No se pudo activar lims-cortafuegos.service"
        else
          warn "Sin systemd: las reglas están cargadas, pero no se recargarán solas al reiniciar."
        fi
      fi
      if hay_systemd && [ -f /etc/nftables.conf ] && grep -q '^[[:space:]]*flush ruleset' /etc/nftables.conf \
         && systemctl is-enabled nftables >/dev/null 2>&1; then
        warn "nftables.service está activo y /etc/nftables.conf hace «flush ruleset»: al reiniciarlo borraría las reglas de Docker y las del LIMS. Desactívelo (systemctl disable nftables) o quite esa línea."
      fi
    fi
  fi
fi

# =============================================================================
# 2 · SSH
# =============================================================================
if [ "$HACER_SSH" = "si" ]; then
  log "2/4 · Servidor SSH"
  if ! command -v sshd >/dev/null 2>&1 && [ ! -x /usr/sbin/sshd ]; then
    warn "No hay servidor SSH instalado: nada que endurecer."
  else
    SSHD="$(command -v sshd || echo /usr/sbin/sshd)"
    # Sin Include de sshd_config.d el fichero no tendría efecto.
    if ! grep -qiE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/\*\.conf' /etc/ssh/sshd_config 2>/dev/null; then
      warn "/etc/ssh/sshd_config no incluye /etc/ssh/sshd_config.d/*.conf: añada «Include /etc/ssh/sshd_config.d/*.conf» al principio y reejecute."
    else
      # Desactivar la contraseña solo si quien ejecuta tiene llave (para no quedarse fuera).
      LLAVES="$HOME_REAL/.ssh/authorized_keys"
      if [ -s "$LLAVES" ] && grep -qE '^[^#]*(ssh-(ed25519|rsa)|ecdsa-sha2-nistp[0-9]+|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh.com) ' "$LLAVES"; then
        CLAVE_SSH="no"
      else
        CLAVE_SSH="yes"
        warn "$USUARIO_REAL no tiene ninguna llave en $LLAVES: NO se desactiva la contraseña de SSH (se aplica el resto). Añada su llave pública y reejecute."
      fi
      if [ -n "$SSH_USUARIOS" ] && ! printf ' %s ' "$SSH_USUARIOS" | grep -q " $USUARIO_REAL "; then
        warn "ENDURECER_SSH_USUARIOS no incluye a $USUARIO_REAL (quien ejecuta): no se fija AllowUsers para no dejarle fuera."
        SSH_USUARIOS=""
      fi
      # Algoritmos: solo los modernos que ESTE OpenSSH conoce (sshd -t fallaría con uno desconocido).
      filtrar() { local tipo="$1"; shift; local disp; disp="$(ssh -Q "$tipo" 2>/dev/null || true)"
        local out="" a; for a in "$@"; do { [ -z "$disp" ] || printf '%s\n' "$disp" | grep -qxF "$a"; } && out="$out,$a"; done; printf '%s' "${out#,}"; }
      KEX="$(filtrar kex mlkem768x25519-sha256 sntrup761x25519-sha512 sntrup761x25519-sha512@openssh.com curve25519-sha256 curve25519-sha256@libssh.org diffie-hellman-group16-sha512 diffie-hellman-group18-sha512)"
      CIF="$(filtrar cipher chacha20-poly1305@openssh.com aes256-gcm@openssh.com aes128-gcm@openssh.com aes256-ctr aes192-ctr aes128-ctr)"
      MACS="$(filtrar mac hmac-sha2-512-etm@openssh.com hmac-sha2-256-etm@openssh.com umac-128-etm@openssh.com)"
      TMP_SSH="$(mktemp)"
      {
        echo "# LIMS IDIC · SSH endurecido (endurecer-servidor.sh, pentest INF-37..41)."
        echo "# No editar a mano: reejecute el guion. Va en 10-* para ganar a 50-cloud-init.conf."
        echo "PasswordAuthentication $CLAVE_SSH"
        echo "KbdInteractiveAuthentication no"
        echo "PermitRootLogin no"
        echo "PermitEmptyPasswords no"
        echo "X11Forwarding no"
        echo "AllowTcpForwarding no"
        echo "AllowAgentForwarding no"
        echo "PermitTunnel no"
        echo "Compression no"
        echo "MaxAuthTries 3"
        echo "LoginGraceTime 30"
        echo "ClientAliveInterval 300"
        echo "ClientAliveCountMax 2"
        [ -n "$KEX" ]  && echo "KexAlgorithms $KEX"
        [ -n "$CIF" ]  && echo "Ciphers $CIF"
        [ -n "$MACS" ] && echo "MACs $MACS"
        [ -n "$SSH_USUARIOS" ] && echo "AllowUsers $SSH_USUARIOS"
        true
      } > "$TMP_SSH"
      SSH_CAMBIO="no"
      if escribir /etc/ssh/sshd_config.d/10-lims-endurecido.conf 644 < "$TMP_SSH"; then SSH_CAMBIO="si"; fi
      rm -f "$TMP_SSH"

      if [ "$SIMULAR" = "si" ]; then
        sim "validaría con sshd -t y recargaría el servicio ssh"
      elif [ "$SSH_CAMBIO" = "si" ]; then
        mkdir -p /run/sshd 2>/dev/null || true
        if ! "$SSHD" -t; then
          ANT="$(ls -1t /etc/ssh/sshd_config.d/10-lims-endurecido.conf.lims-antes-* 2>/dev/null | head -1 || true)"
          if [ -n "$ANT" ]; then mv -f "$ANT" /etc/ssh/sshd_config.d/10-lims-endurecido.conf; else rm -f /etc/ssh/sshd_config.d/10-lims-endurecido.conf; fi
          fatal "sshd -t rechaza la configuración: se ha dejado como estaba. No se ha recargado nada."
        fi
        ok "sshd -t: configuración válida"
        if hay_systemd; then
          systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null \
            && ok "SSH recargado (las sesiones abiertas siguen; pruebe a entrar desde OTRA terminal antes de cerrar esta)" \
            || warn "No se pudo recargar ssh: hágalo a mano (systemctl reload ssh)."
        else
          warn "Sin systemd: recargue sshd a mano para aplicar la configuración."
        fi
      fi
    fi
  fi
fi

# =============================================================================
# 3 · fail2ban
# =============================================================================
if [ "$HACER_F2B" = "si" ]; then
  log "3/4 · fail2ban (jaula sshd)"
  if ! command -v fail2ban-client >/dev/null 2>&1; then
    if disponible_apt fail2ban; then
      ejecutar env DEBIAN_FRONTEND=noninteractive apt-get install -y -q fail2ban \
        || warn "No se pudo instalar fail2ban desde los repositorios configurados."
    else
      warn "fail2ban no está disponible en los repositorios configurados (servidor sin Internet): se omite. Con SSH solo por llave el riesgo es menor."
    fi
  fi
  if command -v fail2ban-client >/dev/null 2>&1 || [ "$SIMULAR" = "si" ]; then
    BANACCION="nftables-multiport"
    F2B_CAMBIO="no"
    escribir /etc/fail2ban/jail.d/lims-sshd.local 644 <<JAIL && F2B_CAMBIO="si" || true
# LIMS IDIC · jaula sshd (endurecer-servidor.sh, pentest INF-43)
[sshd]
enabled  = true
backend  = systemd
maxretry = 5
findtime = 10m
bantime  = 1h
banaction = $BANACCION
ignoreip = 127.0.0.1/8 ::1 $RED_ADMIN
JAIL
    if [ "$SIMULAR" != "si" ] && [ "$F2B_CAMBIO" = "si" ]; then
      if hay_systemd; then
        systemctl enable --now fail2ban >/dev/null 2>&1 && systemctl restart fail2ban \
          && ok "fail2ban activo con la jaula sshd" || warn "No se pudo arrancar fail2ban (journalctl -u fail2ban)."
      else
        warn "Sin systemd: arranque fail2ban a mano."
      fi
    fi
  fi
fi

# =============================================================================
# 4 · Actualizaciones automáticas de seguridad
# =============================================================================
if [ "$HACER_UPG" = "si" ]; then
  log "4/4 · Actualizaciones automáticas de seguridad (unattended-upgrades)"
  if ! dpkg -s unattended-upgrades >/dev/null 2>&1; then
    if disponible_apt unattended-upgrades; then
      ejecutar env DEBIAN_FRONTEND=noninteractive apt-get install -y -q unattended-upgrades \
        || warn "No se pudo instalar unattended-upgrades."
    else
      warn "unattended-upgrades no está disponible (servidor sin Internet ni espejo apt): aplique el procedimiento mensual de parches de GUIA_ONPREMISE.md §3.5."
    fi
  fi
  if dpkg -s unattended-upgrades >/dev/null 2>&1 || [ "$SIMULAR" = "si" ]; then
    escribir /etc/apt/apt.conf.d/20auto-upgrades 644 <<'APT' || true
// LIMS IDIC (endurecer-servidor.sh, pentest INF-46/47)
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
APT
    # Solo seguridad y SIN reinicio automático: el reinicio y docker-ce se hacen
    # en la ventana mensual (reiniciar Docker detiene el LIMS).
    escribir /etc/apt/apt.conf.d/52lims-unattended 644 <<'APT' || true
// LIMS IDIC (endurecer-servidor.sh): solo parches de seguridad, sin reinicio automático.
Unattended-Upgrade::Origins-Pattern {
        "origin=Debian,codename=${distro_codename}-security,label=Debian-Security";
        "origin=Debian,codename=${distro_codename},label=Debian-Security";
        "origin=Ubuntu,archive=${distro_codename}-security";
};
Unattended-Upgrade::Package-Blacklist { "docker-ce"; "docker-ce-cli"; "containerd.io"; "docker-compose-plugin"; };
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
APT
  fi
fi

echo
if [ "$SIMULAR" = "si" ]; then
  log "Simulación terminada: no se ha cambiado nada. Avisos: $AVISOS."
else
  log "Endurecimiento terminado: $CAMBIOS fichero(s) cambiado(s), $AVISOS aviso(s)."
  [ "$CAMBIOS" -gt 0 ] && log "Copias de lo anterior: *.lims-antes-$FECHA junto a cada fichero."
fi
exit 0
