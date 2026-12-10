#!/usr/bin/env bash
# =============================================================================
# LIMS IDIC · Paquete de actualización por disco · Aiuken
# =============================================================================
# SE EJECUTA EN PREPRODUCCIÓN (o en la máquina donde se construyen las imágenes),
# NUNCA en el servidor del IDIC. El servidor del IDIC no tiene Internet ni acceso
# remoto: las versiones nuevas llegan en un disco y se instalan con
# actualizar-lims.sh, que viaja dentro del propio paquete.
#
# Qué deja en el paquete:
#   imagenes/      lims-idic/api:<versión> y lims-idic/web:<versión> (docker save | gzip)
#                  y, con --con-terceros, caddy, postgres y metabase
#   codigo/        docker-compose.onpremise.yml, packages/db/*.sql + ORDEN_SQL.txt,
#                  scripts/orden-sql.sh, scripts/backup, scripts/metabase
#   conf/          Caddyfile.onpremise, env.onpremise.example, systemd, monitorización
#   plantillas/    (con --plantillas) SQL idempotente con las versiones VIGENTES
#                  de esas plantillas de informe en preproducción
#   actualizar-lims.sh, cambiar-red.sh, instalar-onpremise.sh, endurecer-servidor.sh, lib/
#   MANIFIESTO.txt versión, commit, fecha, versión mínima de origen y el sha256
#                  de cada fichero del paquete
# y, junto al directorio, paquete-lims-idic-<versión>.tar y su .sha256.
#
# Uso:
#   ./crear-paquete-actualizacion.sh --version 1.0.1 --desde-version 1.0.0-rc6.3 --desde-commit 95023eb
#   ./crear-paquete-actualizacion.sh --version 1.0.1 --desde-version 1.0.0-rc6.3 \
#        --imagen-api lims-idic-api:latest --imagen-web lims-idic-web:latest
#   ./crear-paquete-actualizacion.sh --version 1.0.1 --desde-version 1.0.0-rc6.3 --construir
#   ./crear-paquete-actualizacion.sh --version 1.0.1 --desde-version 1.0.0-rc6.3 \
#        --plantillas LEM-CMED,SCCID,SCCIN
#   ./crear-paquete-actualizacion.sh ... --simular       # muestra el plan, no escribe nada
#
# Opciones:
#   --version V            versión nueva (etiqueta de las imágenes en el servidor)
#   --desde-version V      versión mínima que debe tener el servidor para aplicar
#                          este paquete (normalmente, la que tiene ahora)
#   --desde-commit C       commit de la versión de origen (trazabilidad y lista de
#                          SQL cambiados desde entonces)
#   --imagen-api REF       imagen de origen de la API (por defecto lims-idic/api:V)
#   --imagen-web REF       imagen de origen de la web (por defecto lims-idic/web:V)
#   --construir            construye api y web desde el repositorio (docker build)
#   --sin-imagenes         paquete sin imágenes: solo SQL, plantillas y guiones
#                          (el servidor debe tener ya lims-idic/api|web:V)
#   --con-terceros         incluye caddy, postgres y metabase (las etiquetas de
#                          conf/env.onpremise.example)
#   --plantillas A,B       exporta las versiones VIGENTES de esas plantillas (REPID)
#   --pg-contenedor N      contenedor de PostgreSQL de origen (por defecto lims-postgres)
#   --pg-usuario U         usuario (por defecto POSTGRES_USER de --env-origen, o lims)
#   --pg-bd B              base (por defecto POSTGRES_DB de --env-origen, o lims_idic)
#   --env-origen F         .env de preproducción del que leer usuario y base
#                          (por defecto /opt/lims-idic/.env si se puede leer)
#   --salida DIR           dónde dejar el paquete (por defecto ./salida)
#   --repo DIR             raíz del monorepo (por defecto ../.. de este guion)
#   --simular              comprueba todo y muestra el plan; no escribe nada
# =============================================================================
set -euo pipefail
umask 022

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERSION=""; DESDE_VERSION=""; DESDE_COMMIT=""
IMAGEN_API_ORIGEN=""; IMAGEN_WEB_ORIGEN=""
CONSTRUIR="no"; SIN_IMAGENES="no"; CON_TERCEROS="no"; SIMULAR="no"
PLANTILLAS=""
PG_CONT="lims-postgres"; PG_USUARIO=""; PG_BD=""; ENV_ORIGEN=""
SALIDA=""; REPO_DIR=""
PLATAFORMA="${PLATAFORMA:-linux/amd64}"

log()   { printf '\033[1;34m>>\033[0m %s\n' "$*"; }
ok()    { printf '\033[1;32m ✓\033[0m %s\n' "$*"; }
warn()  { printf '\033[1;33m ⚠\033[0m %s\n' "$*" >&2; }
fatal() { printf '\033[1;31m ✗ ERROR:\033[0m %s\n' "$*" >&2; exit 1; }
sim()   { printf '\033[1;35m [simulación]\033[0m %s\n' "$*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --version)        VERSION="${2:-}"; shift 2 ;;
    --desde-version)  DESDE_VERSION="${2:-}"; shift 2 ;;
    --desde-commit)   DESDE_COMMIT="${2:-}"; shift 2 ;;
    --imagen-api)     IMAGEN_API_ORIGEN="${2:-}"; shift 2 ;;
    --imagen-web)     IMAGEN_WEB_ORIGEN="${2:-}"; shift 2 ;;
    --construir)      CONSTRUIR="si"; shift ;;
    --sin-imagenes)   SIN_IMAGENES="si"; shift ;;
    --con-terceros)   CON_TERCEROS="si"; shift ;;
    --plantillas)     PLANTILLAS="${2:-}"; shift 2 ;;
    --pg-contenedor)  PG_CONT="${2:-}"; shift 2 ;;
    --pg-usuario)     PG_USUARIO="${2:-}"; shift 2 ;;
    --pg-bd)          PG_BD="${2:-}"; shift 2 ;;
    --env-origen)     ENV_ORIGEN="${2:-}"; shift 2 ;;
    --salida)         SALIDA="${2:-}"; shift 2 ;;
    --repo)           REPO_DIR="${2:-}"; shift 2 ;;
    --simular)        SIMULAR="si"; shift ;;
    -h|--help) sed -n '2,62p' "$0"; exit 0 ;;
    *) fatal "Argumento desconocido: $1 (use --help)" ;;
  esac
done

# shellcheck source=lib/comun-lims.sh
. "$AQUI/lib/comun-lims.sh"

# --- Validación de argumentos -------------------------------------------------
version_valida() { printf '%s' "$1" | grep -qE '^[0-9][0-9A-Za-z._-]{0,40}$'; }
[ -n "$VERSION" ]       || fatal "Falta --version (p. ej. --version 1.0.1)"
[ -n "$DESDE_VERSION" ] || fatal "Falta --desde-version (la versión que tiene hoy el servidor, p. ej. 1.0.0-rc6.3)"
version_valida "$VERSION"       || fatal "Versión no válida: '$VERSION'"
version_valida "$DESDE_VERSION" || fatal "Versión de origen no válida: '$DESDE_VERSION'"
[ "$(lims_version_cmp "$VERSION" "$DESDE_VERSION")" -ge 0 ] \
  || fatal "La versión nueva ($VERSION) es anterior a la de origen ($DESDE_VERSION)."
[ "$SIN_IMAGENES" = "si" ] && [ "$CONSTRUIR" = "si" ] && fatal "--sin-imagenes y --construir son excluyentes."
if [ -n "$DESDE_COMMIT" ]; then
  printf '%s' "$DESDE_COMMIT" | grep -qE '^[0-9a-f]{7,40}$' || fatal "--desde-commit debe ser un hash de git: '$DESDE_COMMIT'"
fi

[ -n "$REPO_DIR" ] || REPO_DIR="$AQUI/../.."
[ -d "$REPO_DIR" ] || fatal "No existe el repositorio: $REPO_DIR"
REPO_DIR="$(cd "$REPO_DIR" && pwd)"
[ -f "$REPO_DIR/pnpm-workspace.yaml" ] || fatal "$REPO_DIR no parece el monorepo lims-idic"
[ -n "$SALIDA" ] || SALIDA="$AQUI/salida"

NOMBRE="paquete-lims-idic-$VERSION"
PKG="$SALIDA/$NOMBRE"
FECHA_UTC="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
FECHA_DMY="$(date '+%d-%m-%Y')"

log "LIMS IDIC · paquete de actualización $VERSION (desde $DESDE_VERSION)$( [ "$SIMULAR" = si ] && printf ' · SIMULACIÓN')"

# --- 1. Repositorio -----------------------------------------------------------
bash "$REPO_DIR/scripts/verificar-orden-sql.sh" >/dev/null \
  || fatal "ORDEN_SQL.txt no está al día (scripts/verificar-orden-sql.sh). Corríjalo antes de empaquetar."
ok "ORDEN_SQL.txt al día"
GIT_COMMIT="$(git -C "$REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo desconocido)"
if [ -n "$(git -C "$REPO_DIR" status --porcelain -- packages/db scripts deploy docker-compose.onpremise.yml 2>/dev/null)" ]; then
  warn "Hay cambios SIN CONFIRMAR en packages/db, scripts o deploy: el paquete no será reproducible desde git."
  GIT_COMMIT="$GIT_COMMIT+cambios-locales"
fi
SQL_CAMBIADOS=""
if [ -n "$DESDE_COMMIT" ]; then
  git -C "$REPO_DIR" cat-file -e "$DESDE_COMMIT^{commit}" 2>/dev/null \
    || fatal "El commit de origen $DESDE_COMMIT no existe en este repositorio."
  SQL_CAMBIADOS="$(git -C "$REPO_DIR" diff --name-only "$DESDE_COMMIT" HEAD -- packages/db \
                   | sed -n 's|^packages/db/||p' | grep -E '\.sql$|^ORDEN_SQL\.txt$' | tr '\n' ' ' || true)"
  ok "Commit $GIT_COMMIT · desde $DESDE_COMMIT · SQL cambiados: ${SQL_CAMBIADOS:-ninguno}"
else
  ok "Commit $GIT_COMMIT (sin --desde-commit: no se lista qué SQL cambiaron)"
fi

# --- 2. Imágenes --------------------------------------------------------------
IMG_API="lims-idic/api:$VERSION"
IMG_WEB="lims-idic/web:$VERSION"
TERCEROS=()
if [ "$SIN_IMAGENES" != "si" ]; then
  command -v docker >/dev/null || fatal "docker no está instalado en esta máquina."
  docker info >/dev/null 2>&1   || fatal "el demonio Docker no responde."
  if [ "$CONSTRUIR" = "si" ]; then
    if [ "$SIMULAR" = "si" ]; then
      sim "construiría $IMG_API y $IMG_WEB desde $REPO_DIR ($PLATAFORMA)"
    else
      log "Construyendo $IMG_API y $IMG_WEB ($PLATAFORMA)..."
      docker build --platform "$PLATAFORMA" -f "$REPO_DIR/apps/api/Dockerfile" -t "$IMG_API" "$REPO_DIR"
      docker build --platform "$PLATAFORMA" --build-arg NEXT_PUBLIC_IDLE_MINUTES="${IDLE_MINUTES:-}" \
        -f "$REPO_DIR/apps/web/Dockerfile" -t "$IMG_WEB" "$REPO_DIR"
    fi
    IMAGEN_API_ORIGEN="$IMG_API"; IMAGEN_WEB_ORIGEN="$IMG_WEB"
  fi
  [ -n "$IMAGEN_API_ORIGEN" ] || IMAGEN_API_ORIGEN="$IMG_API"
  [ -n "$IMAGEN_WEB_ORIGEN" ] || IMAGEN_WEB_ORIGEN="$IMG_WEB"
  if [ "$CONSTRUIR" != "si" ] || [ "$SIMULAR" != "si" ]; then
    for ref in "$IMAGEN_API_ORIGEN" "$IMAGEN_WEB_ORIGEN"; do
      docker image inspect "$ref" >/dev/null 2>&1 || fatal "No existe la imagen $ref en esta máquina.
   Indique la de origen con --imagen-api / --imagen-web, o use --construir."
      plat="$(docker image inspect -f '{{.Os}}/{{.Architecture}}' "$ref")"
      [ "$plat" = "$PLATAFORMA" ] || fatal "$ref es $plat; el servidor del IDIC necesita $PLATAFORMA."
    done
    ok "Imágenes de origen: $IMAGEN_API_ORIGEN -> $IMG_API · $IMAGEN_WEB_ORIGEN -> $IMG_WEB"
  fi
  if [ "$CON_TERCEROS" = "si" ]; then
    for var in CADDY_IMAGE POSTGRES_IMAGE METABASE_IMAGE; do
      ref="$(lims_leer_env "$AQUI/conf/env.onpremise.example" "$var")"
      [ -n "$ref" ] || fatal "No se encuentra $var en conf/env.onpremise.example"
      docker image inspect "$ref" >/dev/null 2>&1 || fatal "No existe la imagen de terceros $ref en esta máquina."
      TERCEROS+=("$ref")
    done
    ok "Imágenes de terceros: ${TERCEROS[*]}"
  fi
else
  ok "Paquete sin imágenes: el servidor debe tener ya $IMG_API y $IMG_WEB"
fi

# --- 3. Plantillas (origen: base de preproducción) ----------------------------
REPIDS=()
if [ -n "$PLANTILLAS" ]; then
  IFS=',' read -r -a REPIDS <<<"$PLANTILLAS"
  for r in "${REPIDS[@]}"; do
    printf '%s' "$r" | grep -qE '^[A-Za-z0-9._-]{1,20}$' || fatal "REPID no válido en --plantillas: '$r'"
  done
  if [ -z "$ENV_ORIGEN" ] && [ -r /opt/lims-idic/.env ]; then ENV_ORIGEN=/opt/lims-idic/.env; fi
  if [ -n "$ENV_ORIGEN" ]; then
    [ -n "$PG_USUARIO" ] || PG_USUARIO="$(lims_leer_env "$ENV_ORIGEN" POSTGRES_USER)"
    [ -n "$PG_BD" ]      || PG_BD="$(lims_leer_env "$ENV_ORIGEN" POSTGRES_DB)"
  fi
  PG_USUARIO="${PG_USUARIO:-lims}"; PG_BD="${PG_BD:-lims_idic}"
  docker inspect "$PG_CONT" >/dev/null 2>&1 || fatal "No existe el contenedor $PG_CONT (use --pg-contenedor)."
  LISTA_PG="{$(IFS=,; printf '%s' "${REPIDS[*]}")}"
  psql_origen() { docker exec -i -e PGCLIENTENCODING=UTF8 "$PG_CONT" psql -X -q -tA -v ON_ERROR_STOP=1 -U "$PG_USUARIO" -d "$PG_BD" "$@"; }
  FALTAN="$(psql_origen -v repids="$LISTA_PG" <<'SQL'
SELECT string_agg(r, ' ' ORDER BY r)
  FROM unnest(:'repids'::text[]) r
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.repid = r AND p.deleted_at IS NULL);
SQL
)" || fatal "No se pudo consultar la base de origen ($PG_CONT, $PG_BD)."
  [ -z "$(printf '%s' "$FALTAN" | tr -d '[:space:]')" ] || fatal "Estas plantillas no existen en la base de origen: $FALTAN"
  # Por la entrada estándar: psql no sustituye variables (:'repids') en -c.
  N_PL="$(echo "SELECT count(*) FROM plantilla_informe WHERE deleted_at IS NULL AND repid = ANY(:'repids'::text[]);" \
          | psql_origen -v repids="$LISTA_PG" | tr -d '[:space:]')"
  ok "Plantillas: ${REPIDS[*]} ($N_PL en la base $PG_BD de $PG_CONT)"
fi

if [ "$SIMULAR" = "si" ]; then
  echo
  sim "crearía $PKG/ y $SALIDA/$NOMBRE.tar (+ .sha256)"
  sim "versión $VERSION · origen mínimo $DESDE_VERSION · commit $GIT_COMMIT"
  [ "$SIN_IMAGENES" = "si" ] || sim "imágenes: $IMG_API $IMG_WEB ${TERCEROS[*]:-}"
  sim "SQL: $(ls -1 "$REPO_DIR"/packages/db/*.sql | wc -l) ficheros + ORDEN_SQL.txt"
  [ "${#REPIDS[@]}" -gt 0 ] && sim "plantillas: ${REPIDS[*]} con motivo «Traspaso desde preproducción $FECHA_DMY»"
  log "Simulación terminada: no se ha escrito nada."
  exit 0
fi

# --- 4. Directorio del paquete ------------------------------------------------
mkdir -p "$SALIDA"
rm -rf "$PKG" "$SALIDA/$NOMBRE.tar" "$SALIDA/$NOMBRE.tar.sha256"
mkdir -p "$PKG"/{imagenes,codigo/packages/db,codigo/scripts,conf,lib}

log "Copiando SQL, guiones y configuración..."
cp "$REPO_DIR"/packages/db/*.sql          "$PKG/codigo/packages/db/"
cp "$REPO_DIR/packages/db/ORDEN_SQL.txt"  "$PKG/codigo/packages/db/"
cp "$REPO_DIR/docker-compose.onpremise.yml" "$PKG/codigo/"
cp "$REPO_DIR/scripts/orden-sql.sh"       "$PKG/codigo/scripts/"
cp -r "$REPO_DIR/scripts/backup"          "$PKG/codigo/scripts/"
cp -r "$REPO_DIR/scripts/metabase"        "$PKG/codigo/scripts/"
cp "$AQUI/conf/Caddyfile.onpremise"       "$PKG/conf/"
cp "$AQUI/conf/env.onpremise.example"     "$PKG/conf/"
sed -i "s|^LIMS_VERSION=.*|LIMS_VERSION=$VERSION|" "$PKG/conf/env.onpremise.example"
cp -r "$AQUI/systemd"                     "$PKG/conf/"
cp -r "$AQUI/monitorizacion"              "$PKG/conf/"
cp "$AQUI/lib/comun-lims.sh"              "$PKG/lib/"
for g in actualizar-lims.sh cambiar-red.sh instalar-onpremise.sh endurecer-servidor.sh; do
  cp "$AQUI/$g" "$PKG/"; chmod 755 "$PKG/$g"
done
cp "$AQUI/GUIA_ONPREMISE.md" "$AQUI/PITR.md" "$PKG/" 2>/dev/null || true
# Sin finales de línea de Windows (una copia hecha desde Windows los traería).
find "$PKG" -type f \( -name '*.sh' -o -name '*.sql' -o -name '*.txt' -o -name '*.yml' -o -name 'Caddyfile*' -o -name '*.example' \) \
  -exec sed -i 's/\r$//' {} +
chmod 755 "$PKG"/codigo/scripts/*.sh "$PKG"/codigo/scripts/backup/*.sh "$PKG"/codigo/scripts/metabase/*.sh 2>/dev/null || true
ok "$(ls -1 "$PKG"/codigo/packages/db/*.sql | wc -l) SQL, guiones y configuración"

# --- 5. Imágenes --------------------------------------------------------------
guardar_imagen() {
  local ref="$1" archivo
  archivo="$(printf '%s' "$ref" | tr '/:' '__').tar.gz"
  printf '    guardando %-40s -> imagenes/%s\n' "$ref" "$archivo"
  docker save "$ref" | gzip -1 > "$PKG/imagenes/$archivo"
}
ID_API=""; ID_WEB=""
if [ "$SIN_IMAGENES" != "si" ]; then
  log "Guardando imágenes (docker save | gzip)..."
  [ "$IMAGEN_API_ORIGEN" = "$IMG_API" ] || docker tag "$IMAGEN_API_ORIGEN" "$IMG_API"
  [ "$IMAGEN_WEB_ORIGEN" = "$IMG_WEB" ] || docker tag "$IMAGEN_WEB_ORIGEN" "$IMG_WEB"
  ID_API="$(docker image inspect -f '{{.Id}}' "$IMG_API")"
  ID_WEB="$(docker image inspect -f '{{.Id}}' "$IMG_WEB")"
  guardar_imagen "$IMG_API"
  guardar_imagen "$IMG_WEB"
  for ref in "${TERCEROS[@]}"; do guardar_imagen "$ref"; done
  ok "Imágenes: $(du -sh "$PKG/imagenes" | cut -f1)"
fi

# --- 6. Plantillas ------------------------------------------------------------
PLANTILLAS_SQL=""
if [ "${#REPIDS[@]}" -gt 0 ]; then
  mkdir -p "$PKG/plantillas"
  PLANTILLAS_SQL="plantillas/traspaso_plantillas_$(date '+%Y%m%d_%H%M%S').sql"
  MOTIVO="Traspaso desde preproducción $FECHA_DMY"
  log "Exportando las versiones vigentes de ${REPIDS[*]}..."
  {
    cat <<CAB
-- =============================================================================
-- LIMS IDIC · Traspaso de plantillas de informe desde preproducción · Aiuken
-- =============================================================================
-- Generado por crear-paquete-actualizacion.sh el $FECHA_UTC
-- Paquete $VERSION · commit $GIT_COMMIT · base de origen: $PG_BD ($PG_CONT)
-- Plantillas (REPID): ${REPIDS[*]}
--
-- Para cada plantilla (REPID + nombre) trae el cuerpo y el formato de su versión
-- VIGENTE en preproducción. En destino:
--   · si coincide con la vigente, no hace nada;
--   · si difiere, la vigente pasa a RETIRADA y se crea una versión nueva
--     VIGENTE (origen «script», aprobada al aplicar) con el motivo
--     «$MOTIVO»;
--   · si la plantilla no existe, la crea con esa versión 1 VIGENTE.
-- Los documentos ya emitidos conservan la versión con que se emitieron.
-- Idempotente: aplicarlo dos veces deja lo mismo que una. Solo plantillas: no
-- lleva órdenes de trabajo, clientes ni resultados.
-- Volver atrás: Plantillas › Versiones › restaurar la versión anterior.
-- =============================================================================
\\set ON_ERROR_STOP 1
SET client_encoding = 'UTF8';
BEGIN;

-- Todas las plantillas con su versión VIGENTE antes de comparar.
SELECT plantilla_sincronizar_versiones();

CREATE FUNCTION pg_temp.lims_traspaso_plantilla(
  p_repid text, p_nombre text, p_tipo text, p_emision text, p_tipo_documento text,
  p_activo boolean, p_cuerpo text, p_config jsonb
) RETURNS void
LANGUAGE plpgsql AS \$fn\$
DECLARE
  motivo CONSTANT text := '$MOTIVO';
  pl record;
  v_id uuid; v_cuerpo text; v_config jsonb;
  t uuid; nueva_pl uuid;
  n integer := 0;
BEGIN
  FOR pl IN SELECT id, tenant_id FROM plantilla_informe
             WHERE repid = p_repid AND nombre = p_nombre AND deleted_at IS NULL
  LOOP
    n := n + 1;
    v_id := NULL; v_cuerpo := NULL; v_config := NULL;
    SELECT id, cuerpo_html, config_informe INTO v_id, v_cuerpo, v_config
      FROM plantilla_informe_version WHERE plantilla_id = pl.id AND estado = 'VIGENTE';
    IF v_id IS NOT NULL AND v_cuerpo IS NOT DISTINCT FROM p_cuerpo AND v_config IS NOT DISTINCT FROM p_config THEN
      RAISE NOTICE 'Plantilla % · %: igual a la vigente, sin cambios.', p_repid, p_nombre;
      CONTINUE;
    END IF;
    IF v_id IS NOT NULL THEN
      UPDATE plantilla_informe_version SET estado = 'RETIRADA', retirado_en = now() WHERE id = v_id;
    END IF;
    INSERT INTO plantilla_informe_version
      (tenant_id, plantilla_id, numero, cuerpo_html, config_informe, estado, motivo, origen, basada_en_id, aprobado_en)
    VALUES (pl.tenant_id, pl.id,
            (SELECT COALESCE(MAX(numero), 0) + 1 FROM plantilla_informe_version WHERE plantilla_id = pl.id),
            p_cuerpo, p_config, 'VIGENTE', motivo, 'script', v_id, now());
    -- Espejo de la vigente (lo que comprueba plantilla_sincronizar_versiones).
    UPDATE plantilla_informe SET cuerpo_html = p_cuerpo, config_informe = p_config WHERE id = pl.id;
    RAISE NOTICE 'Plantilla % · %: versión nueva VIGENTE.', p_repid, p_nombre;
  END LOOP;

  IF n = 0 THEN
    IF EXISTS (SELECT 1 FROM plantilla_informe WHERE repid = p_repid AND nombre = p_nombre) THEN
      RAISE NOTICE 'Plantilla % · %: existe pero está eliminada; no se recrea.', p_repid, p_nombre;
      RETURN;
    END IF;
    SELECT tenant_id INTO t FROM plantilla_informe GROUP BY tenant_id ORDER BY count(*) DESC LIMIT 1;
    IF t IS NULL THEN SELECT id INTO t FROM tenant LIMIT 1; END IF;
    INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, activo, cuerpo_html, config_informe, tipo_documento)
    VALUES (t, p_repid, p_nombre, p_tipo, COALESCE(p_emision, 'conjunto'), COALESCE(p_activo, true), p_cuerpo, p_config, p_tipo_documento)
    RETURNING id INTO nueva_pl;
    INSERT INTO plantilla_informe_version
      (tenant_id, plantilla_id, numero, cuerpo_html, config_informe, estado, motivo, origen, aprobado_en)
    VALUES (t, nueva_pl, 1, p_cuerpo, p_config, 'VIGENTE', motivo, 'script', now());
    RAISE NOTICE 'Plantilla % · %: creada (no existía).', p_repid, p_nombre;
  END IF;
END
\$fn\$;

CAB
    # %L escapa cada valor como literal SQL (también comillas y barras); un NULL
    # sale como NULL sin comillas.
    psql_origen -v repids="$LISTA_PG" <<'SQL'
SELECT format('SELECT pg_temp.lims_traspaso_plantilla(%L, %L, %L, %L, %L, %L, %L, %L);',
              p.repid, p.nombre, p.tipo, p.emision, p.tipo_documento, p.activo,
              CASE WHEN v.id IS NOT NULL THEN v.cuerpo_html ELSE p.cuerpo_html END,
              (CASE WHEN v.id IS NOT NULL THEN v.config_informe ELSE p.config_informe END)::text)
  FROM plantilla_informe p
  LEFT JOIN plantilla_informe_version v ON v.plantilla_id = p.id AND v.estado = 'VIGENTE'
 WHERE p.deleted_at IS NULL AND p.repid = ANY(:'repids'::text[])
 ORDER BY p.repid, p.nombre;
SQL
    printf '\nCOMMIT;\n'
  } > "$PKG/$PLANTILLAS_SQL" || fatal "No se pudo exportar las plantillas."
  N_SQL="$(grep -c '^SELECT pg_temp.lims_traspaso_plantilla(' "$PKG/$PLANTILLAS_SQL" || true)"
  [ "$N_SQL" -eq "$N_PL" ] || fatal "Se esperaban $N_PL plantillas y el SQL tiene $N_SQL."
  ok "$PLANTILLAS_SQL ($N_SQL plantilla(s))"
fi

# --- 7. Manifiesto ------------------------------------------------------------
log "Escribiendo MANIFIESTO.txt..."
{
  echo "# LIMS IDIC · Paquete de actualización por disco · Aiuken"
  echo "# Lo lee actualizar-lims.sh. No editar: el sha256 de cada fichero va abajo."
  echo "PAQUETE=$NOMBRE"
  echo "VERSION=$VERSION"
  echo "VERSION_ORIGEN_MINIMA=$DESDE_VERSION"
  echo "COMMIT=$GIT_COMMIT"
  echo "COMMIT_ORIGEN=${DESDE_COMMIT:-desconocido}"
  echo "FECHA=$FECHA_UTC"
  echo "CREADO_EN=$(hostname)"
  echo "IMAGENES=$( [ "$SIN_IMAGENES" = si ] && echo no || echo si)"
  echo "IMAGEN_API=$IMG_API"
  echo "IMAGEN_WEB=$IMG_WEB"
  echo "IMAGEN_API_ID=$ID_API"
  echo "IMAGEN_WEB_ID=$ID_WEB"
  echo "IMAGENES_TERCEROS=${TERCEROS[*]:-}"
  echo "PLANTILLAS=${PLANTILLAS_SQL}"
  echo "PLANTILLAS_REPID=${REPIDS[*]:-}"
  echo "SQL_CAMBIADOS_DESDE_ORIGEN=${SQL_CAMBIADOS}"
  echo "# FICHEROS (sha256)"
  ( cd "$PKG" && find . -type f ! -name MANIFIESTO.txt -print0 | sort -z | xargs -0 sha256sum )
} > "$PKG/MANIFIESTO.txt"
ok "MANIFIESTO.txt ($(sed -n '/^# FICHEROS/,$p' "$PKG/MANIFIESTO.txt" | grep -c '  \./') ficheros)"

# --- 8. Paquete y su sha256 ---------------------------------------------------
log "Empaquetando..."
# Sin comprimir: las imágenes ya van en gzip y el resto pesa poco.
tar -C "$SALIDA" -cf "$SALIDA/$NOMBRE.tar" "$NOMBRE"
( cd "$SALIDA" && sha256sum "$NOMBRE.tar" > "$NOMBRE.tar.sha256" )
SHA="$(cut -d' ' -f1 < "$SALIDA/$NOMBRE.tar.sha256")"

echo
ok "PAQUETE LISTO"
cat <<TXT
   Paquete : $SALIDA/$NOMBRE.tar  ($(du -sh "$SALIDA/$NOMBRE.tar" | cut -f1))
   SHA-256 : $SHA
   Versión : $DESDE_VERSION (o posterior)  ->  $VERSION   · commit $GIT_COMMIT

   1. Copie al disco de actualizaciones estos DOS ficheros:
        $NOMBRE.tar
        $NOMBRE.tar.sha256
      Anote el SHA-256 en el acta de entrega del disco.
   2. En el servidor del IDIC (como root):
        cd /media/<disco>
        sha256sum -c $NOMBRE.tar.sha256          # debe decir: OK
        tar -xf $NOMBRE.tar -C /var/tmp
        cd /var/tmp/$NOMBRE
        ./actualizar-lims.sh --solo-verificar    # no cambia nada
        ./actualizar-lims.sh                     # actualiza (pide confirmación)
TXT
