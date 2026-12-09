#!/usr/bin/env bash
# =============================================================================
# LIMS IDIC · Cifrado de respaldos (funciones comunes) · Aiuken
# =============================================================================
# Lo cargan backup.sh, basebackup.sh, restore.sh y restore-pitr.sh con «source».
# Mismo esquema que la exportación portable (exportar-portable.sh): AES-256-CBC
# con clave derivada por PBKDF2-SHA256 de 600 000 iteraciones a partir de
# RESPALDO_CLAVE del .env (pentest INF-77/78). La clave viaja por variable de
# entorno (-pass env:), nunca en la línea de órdenes.
#
# GUARDE RESPALDO_CLAVE FUERA DEL SERVIDOR: sin ella, ningún respaldo cifrado se
# puede restaurar. Si la cambia, los respaldos anteriores siguen con la antigua.
# =============================================================================

CIFRADO_ITER=600000

# Comprueba que la clave existe y es razonable. Devuelve 1 con mensaje si no.
cifrado_preparar() {
  if [ -z "${RESPALDO_CLAVE:-}" ] || [ "${RESPALDO_CLAVE}" = "<<GENERAR>>" ]; then
    echo "RESPALDO_CLAVE no está definida en el .env: los respaldos se cifran siempre con ella (el instalador la genera)." >&2
    return 1
  fi
  [ "${#RESPALDO_CLAVE}" -ge 20 ] || { echo "RESPALDO_CLAVE es demasiado corta (mínimo 20 caracteres)." >&2; return 1; }
  command -v openssl >/dev/null || { echo "Falta openssl." >&2; return 1; }
  export RESPALDO_CLAVE
}

# stdin (en claro) -> fichero cifrado $1
cifrar_a() {
  openssl enc -aes-256-cbc -salt -pbkdf2 -iter "$CIFRADO_ITER" -md sha256 \
    -pass env:RESPALDO_CLAVE -out "$1"
}

# fichero cifrado $1 -> stdout (en claro)
descifrar() {
  openssl enc -d -aes-256-cbc -pbkdf2 -iter "$CIFRADO_ITER" -md sha256 \
    -pass env:RESPALDO_CLAVE -in "$1"
}

# Cifra un fichero en claro $1 a $1.enc, comprueba que el descifrado es idéntico
# y borra el original. Devuelve 1 (y deja el original) si algo no cuadra.
cifrar_fichero() {
  local f="$1" h1 h2
  h1="$(sha256sum "$f" | cut -d' ' -f1)"
  cifrar_a "$f.enc" < "$f" || { rm -f "$f.enc"; return 1; }
  h2="$(descifrar "$f.enc" | sha256sum | cut -d' ' -f1)"
  [ "$h1" = "$h2" ] || { rm -f "$f.enc"; return 1; }
  chmod 600 "$f.enc"
  rm -f "$f"
}
