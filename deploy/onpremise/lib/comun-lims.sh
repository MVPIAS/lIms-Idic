# shellcheck shell=bash
# =============================================================================
# LIMS IDIC · Funciones comunes de los guiones on-premise · Aiuken
# =============================================================================
# Lo cargan (source) instalar-onpremise.sh, actualizar-lims.sh y cambiar-red.sh.
# No ejecuta nada por sí solo.
#
# Registro de SQL aplicados (_lims_instalacion)
#   Las funciones rsql_* necesitan que quien las carga defina psql_run, que
#   ejecuta psql contra la base del LIMS como dueño de la base, por ejemplo:
#     psql_run() { $COMPOSE exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"; }
#
# Ninguna función imprime valores del .env salvo las que se piden por nombre
# (lims_leer_env), que solo se usan con variables que no son secretas.
# =============================================================================

# --- .env ---------------------------------------------------------------------

# lims_leer_env FICHERO VAR -> valor (última asignación activa; sin comillas).
# Solo para variables NO secretas (DOMAIN, LIMS_VERSION, rutas...).
lims_leer_env() {
  local f="$1" var="$2"
  [ -r "$f" ] || return 0
  sed -n -E "s/^[[:space:]]*${var}=[\"']?([^\"']*)[\"']?[[:space:]]*$/\1/p" "$f" | tail -1
}

# lims_fijar_env FICHERO VAR VALOR
# Reemplaza la línea activa, o la comentada «# VAR=», o la añade al final.
# No imprime el valor: se usa también con secretos.
lims_fijar_env() {
  local f="$1" var="$2" valor="$3" esc
  # El valor va como reemplazo de sed con delimitador '|': se escapan \ | &.
  esc="$(printf '%s' "$valor" | sed -e 's/[\\|&]/\\&/g')"
  if grep -qE "^${var}=" "$f"; then
    sed -i "s|^${var}=.*|${var}=${esc}|" "$f"
  elif grep -qE "^# ?${var}=" "$f"; then
    sed -i "0,/^# \?${var}=.*/s||${var}=${esc}|" "$f"
  else
    printf '%s=%s\n' "$var" "$valor" >> "$f"
  fi
}

# --- Versiones ----------------------------------------------------------------

# lims_version_cmp A B -> imprime -1, 0 o 1.
# 1.0.0 > 1.0.0-rc6.3 > 1.0.0-rc6.2 > 0.9.9 (una versión sin sufijo es mayor
# que sus candidatas, como en SemVer). Con sort -V a secas, 1.0.0-rc6 quedaría
# por encima de 1.0.0.
lims_version_cmp() {
  local a="$1" b="$2" ab bb ap bp primero
  [ "$a" = "$b" ] && { echo 0; return; }
  ab="${a%%-*}"; bb="${b%%-*}"
  if [ "$ab" != "$bb" ]; then
    primero="$(printf '%s\n%s\n' "$ab" "$bb" | sort -V | head -1)"
    [ "$primero" = "$ab" ] && echo -1 || echo 1
    return
  fi
  ap=""; bp=""
  [ "$a" != "$ab" ] && ap="${a#*-}"
  [ "$b" != "$bb" ] && bp="${b#*-}"
  if [ -z "$ap" ]; then echo 1; return; fi
  if [ -z "$bp" ]; then echo -1; return; fi
  primero="$(printf '%s\n%s\n' "$ap" "$bp" | sort -V | head -1)"
  [ "$primero" = "$ap" ] && echo -1 || echo 1
}

# --- Contenedores -------------------------------------------------------------

# lims_estado_contenedor NOMBRE -> running/healthy, running/sin-sonda, exited/..., ausente
lims_estado_contenedor() {
  docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}sin-sonda{{end}}' "$1" 2>/dev/null || echo ausente
}

# --- Registro de SQL aplicados (_lims_instalacion) ------------------------------

rsql_preparar_tabla() {
  psql_run -q -c "
    SET client_min_messages = warning;
    CREATE TABLE IF NOT EXISTS _lims_instalacion (
      fichero     TEXT PRIMARY KEY,
      sha256      TEXT NOT NULL,
      aplicado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
      version     TEXT
    );" </dev/null >/dev/null
}

# rsql_lista_orden DIR_SQL ORDEN_SH MODO -> rutas absolutas, una por línea, en
# el orden de DIR_SQL/ORDEN_SQL.txt (MODO: demo | sin-demo).
rsql_lista_orden() {
  local dir="$1" orden_sh="$2" modo="$3" nombre
  ORDEN_SQL="$dir/ORDEN_SQL.txt" bash "$orden_sh" "$modo" | while IFS= read -r nombre; do
    [ -n "$nombre" ] && printf '%s/%s\n' "$dir" "$nombre"
  done
}

# rsql_sha FICHERO -> sha256 del fichero
rsql_sha() { sha256sum "$1" | cut -d' ' -f1; }

# rsql_previo NOMBRE -> sha256 registrado (vacío si nunca se aplicó)
rsql_previo() {
  # El nombre sale de ORDEN_SQL.txt o del paquete; aun así no se interpola sin validar.
  case "$1" in *\'*) return 1 ;; esac
  # </dev/null: se llama dentro de bucles «while read» y docker compose exec
  # se comería la entrada estándar del bucle.
  psql_run -tAq -c "SELECT sha256 FROM _lims_instalacion WHERE fichero='$1'" </dev/null 2>/dev/null | tr -d '[:space:]' || true
}

# rsql_registrar NOMBRE SHA VERSION
rsql_registrar() {
  case "$1$2$3" in *\'*) return 1 ;; esac
  psql_run -q -c "INSERT INTO _lims_instalacion (fichero, sha256, version)
                  VALUES ('$1','$2','$3')
                  ON CONFLICT (fichero) DO UPDATE
                    SET sha256=EXCLUDED.sha256, aplicado_en=now(), version=EXCLUDED.version;" </dev/null >/dev/null
}

# rsql_estado FICHERO -> «al-dia», «nuevo», «cambiado» o «schema-ya-creado».
# schema.sql crea la base desde cero (CREATE TABLE sin IF NOT EXISTS): sobre una
# base ya instalada no se reaplica nunca; los cambios llegan por los align_*.sql.
rsql_estado() {
  local f="$1" nombre suma previo
  nombre="$(basename "$f")"; suma="$(rsql_sha "$f")"; previo="$(rsql_previo "$nombre")"
  if [ "$previo" = "$suma" ]; then echo "al-dia"
  elif [ -z "$previo" ]; then echo "nuevo"
  elif [ "$nombre" = "schema.sql" ]; then echo "schema-ya-creado"
  else echo "cambiado"
  fi
}

# rsql_gestiona_transaccion FICHERO -> 0 si el fichero abre y cierra su propia
# transacción (BEGIN; ... COMMIT;) o contiene órdenes que no admiten una
# transacción (CONCURRENTLY, VACUUM, ALTER SYSTEM, CREATE DATABASE). En ese caso
# no se envuelve con --single-transaction.
rsql_gestiona_transaccion() {
  grep -qiE '^[[:space:]]*(BEGIN|START[[:space:]]+TRANSACTION)[[:space:]]*;' "$1" && return 0
  grep -qiE 'CONCURRENTLY|^[[:space:]]*VACUUM|ALTER[[:space:]]+SYSTEM|CREATE[[:space:]]+DATABASE' "$1" && return 0
  return 1
}

# lims_salud_ahora DOMINIO -> 0 si postgres, api, web y caddy están en marcha y
# /api/health y /login responden a través de Caddy (como los pediría un
# usuario). Si no, imprime qué falla y devuelve 1.
lims_salud_ahora() {
  local dominio="$1" c e
  for c in lims-postgres lims-api lims-web lims-caddy; do
    e="$(lims_estado_contenedor "$c")"
    case "$e" in running/healthy|running/sin-sonda) : ;; *) echo "$c($e)"; return 1 ;; esac
  done
  docker exec lims-api node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>r.json()).then(j=>process.exit(j.status==='ok'?0:1)).catch(()=>process.exit(1))" \
    >/dev/null 2>&1 || { echo "api:/api/health"; return 1; }
  docker exec lims-caddy wget -q --no-check-certificate -O - "https://$dominio/api/health" 2>/dev/null | grep -q '"status":"ok"' \
    || { echo "caddy:https://$dominio/api/health"; return 1; }
  docker exec lims-caddy wget -q --no-check-certificate -O /dev/null "https://$dominio/login" >/dev/null 2>&1 \
    || { echo "caddy:https://$dominio/login"; return 1; }
  return 0
}
