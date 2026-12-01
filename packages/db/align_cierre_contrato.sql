-- =============================================================================
-- align_cierre_contrato.sql · Brechas halladas al recorrer la guía del contrato
-- LIMS IDIC (Aiuken)
-- -----------------------------------------------------------------------------
-- ADITIVO e IDEMPOTENTE: una pasada deja la misma base que dos. Va ANTES de
-- align_cierre_permisos.sql y DESPUÉS de align_fallos_v5.sql. No crea permisos.
--
--   1. §4.5.2 · Feriados y plazos de la OT en días hábiles.
--   2. §4.5.2 · Versiones de los circuitos en uso (matriz de firmas y pasos por método).
--   3. §4.7.1 · Bitácora de solo añadir y particiones hasta 2030.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Feriados y días hábiles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS feriado (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenant(id),
  fecha           DATE NOT NULL,
  nombre          VARCHAR(120) NOT NULL,
  activo          BOOLEAN NOT NULL DEFAULT TRUE,
  actualizado_por UUID REFERENCES usuario(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT feriado_tenant_fecha UNIQUE (tenant_id, fecha)
);
COMMENT ON TABLE feriado IS
  'Días que no cuentan como hábiles. Se mantienen en Administración › Parámetros del sistema › Feriados (no se borran: se desactivan).';

-- Feriados nacionales de Chile 2026 y 2027. Los trasladables siguen la ley 19.668
-- (29-06 y 12-10: en 2026 caen lunes; en 2027, martes → lunes anterior) y la ley
-- 20.299 (31-10: sábado en 2026 y domingo en 2027, no se mueve). Los feriados que
-- se agreguen por ley (elecciones, regionales) se cargan en la pantalla.
INSERT INTO feriado (tenant_id, fecha, nombre)
SELECT t.id, v.fecha::date, v.nombre
  FROM tenant t
 CROSS JOIN (VALUES
  ('2026-01-01', 'Año Nuevo'),
  ('2026-04-03', 'Viernes Santo'),
  ('2026-04-04', 'Sábado Santo'),
  ('2026-05-01', 'Día Nacional del Trabajo'),
  ('2026-05-21', 'Día de las Glorias Navales'),
  ('2026-06-21', 'Día Nacional de los Pueblos Indígenas'),
  ('2026-06-29', 'San Pedro y San Pablo'),
  ('2026-07-16', 'Virgen del Carmen'),
  ('2026-08-15', 'Asunción de la Virgen'),
  ('2026-09-18', 'Independencia Nacional'),
  ('2026-09-19', 'Día de las Glorias del Ejército'),
  ('2026-10-12', 'Encuentro de Dos Mundos'),
  ('2026-10-31', 'Día de las Iglesias Evangélicas y Protestantes'),
  ('2026-11-01', 'Día de Todos los Santos'),
  ('2026-12-08', 'Inmaculada Concepción'),
  ('2026-12-25', 'Navidad'),
  ('2027-01-01', 'Año Nuevo'),
  ('2027-03-26', 'Viernes Santo'),
  ('2027-03-27', 'Sábado Santo'),
  ('2027-05-01', 'Día Nacional del Trabajo'),
  ('2027-05-21', 'Día de las Glorias Navales'),
  ('2027-06-21', 'Día Nacional de los Pueblos Indígenas'),
  ('2027-06-28', 'San Pedro y San Pablo'),
  ('2027-07-16', 'Virgen del Carmen'),
  ('2027-08-15', 'Asunción de la Virgen'),
  ('2027-09-17', 'Feriado adicional de Fiestas Patrias'),
  ('2027-09-18', 'Independencia Nacional'),
  ('2027-09-19', 'Día de las Glorias del Ejército'),
  ('2027-10-11', 'Encuentro de Dos Mundos'),
  ('2027-10-31', 'Día de las Iglesias Evangélicas y Protestantes'),
  ('2027-11-01', 'Día de Todos los Santos'),
  ('2027-12-08', 'Inmaculada Concepción'),
  ('2027-12-25', 'Navidad')
 ) AS v(fecha, nombre)
ON CONFLICT (tenant_id, fecha) DO NOTHING;

CREATE OR REPLACE FUNCTION fn_plazo_habil(p_tenant UUID, p_desde DATE, p_dias INT) RETURNS DATE AS $$
DECLARE
  v DATE := p_desde;
  n INT := 0;
BEGIN
  IF p_desde IS NULL OR p_dias IS NULL THEN RETURN NULL; END IF;
  WHILE n < p_dias LOOP
    v := v + 1;
    IF extract(isodow FROM v) < 6
       AND NOT EXISTS (SELECT 1 FROM feriado f WHERE f.tenant_id = p_tenant AND f.activo AND f.fecha = v)
    THEN n := n + 1; END IF;
  END LOOP;
  RETURN v;
END $$ LANGUAGE plpgsql STABLE;
COMMENT ON FUNCTION fn_plazo_habil(UUID, DATE, INT) IS
  'Fecha + n días hábiles (lunes a viernes, sin los feriados activos). Igual que common/dias-habiles.ts.';

-- Compromiso de la OT que nace de una cotización: ahora sin los feriados. Las OT
-- ya creadas conservan su fecha.
CREATE OR REPLACE FUNCTION fn_ot_fecha_compromiso() RETURNS trigger AS $$
DECLARE
  v_plazo INT;
BEGIN
  IF NEW.fecha_compromiso IS NULL AND NEW.cotizacion_id IS NOT NULL THEN
    SELECT c.plazo_entrega_dias INTO v_plazo FROM cotizacion c WHERE c.id = NEW.cotizacion_id;
    IF v_plazo IS NOT NULL THEN
      NEW.fecha_compromiso := fn_plazo_habil(NEW.tenant_id, (COALESCE(NEW.fecha_recepcion, now()) AT TIME ZONE 'America/Santiago')::date, v_plazo);
      NEW.fecha_compromiso_origen := 'cotizacion';
      NEW.fecha_compromiso_at := now();
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- Plazos por defecto de la OT (parámetros ot_plazo): en días hábiles. El IDIC no ha
-- fijado «corridos» para ningún laboratorio (MET-09, por confirmar); se puede cambiar.
INSERT INTO parametro_sistema (tenant_id, categoria, codigo, etiqueta, orden, valor)
SELECT t.id, v.categoria, v.codigo, v.etiqueta, v.orden, v.valor
  FROM tenant t
 CROSS JOIN (VALUES
  ('ot_plazo', 'tipo_dias', 'Cómo se cuentan los plazos por defecto de la OT (habil | corrido)', 0, 'habil')
 ) AS v(categoria, codigo, etiqueta, orden, valor)
ON CONFLICT (tenant_id, categoria, codigo) DO NOTHING;
UPDATE parametro_sistema SET etiqueta = replace(etiqueta, ', en días corridos desde', ', en días desde')
 WHERE categoria = 'ot_plazo' AND etiqueta LIKE '%, en días corridos desde%';

-- ---------------------------------------------------------------------------
-- 2. §4.5.2 · Versiones de los circuitos en uso: matriz de firmas (por tipo de
--    documento y unidad) y pasos por método. Cada cambio deja una versión
--    numerada con su foto, fecha, autor y motivo. Las crea la API al guardar
--    (fn_circuito_versionar) y, si un SQL de instalación cambió un circuito,
--    fn_circuito_sincronizar (aquí y en align_cierre_permisos.sql).
--      FIRMAS       · clave = <tipo de documento>|<unidad o GENERAL>
--      PASOS_METODO · clave = id del método
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circuito_version (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenant(id),
  tipo        VARCHAR(20) NOT NULL CHECK (tipo IN ('FIRMAS', 'PASOS_METODO')),
  clave       VARCHAR(120) NOT NULL,
  numero      INT NOT NULL,
  instantanea JSONB NOT NULL,
  motivo      VARCHAR(500),
  origen      VARCHAR(12) NOT NULL DEFAULT 'pantalla' CHECK (origen IN ('pantalla', 'instalacion')),
  usuario_id  UUID REFERENCES usuario(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT circuito_version_numero UNIQUE (tenant_id, tipo, clave, numero)
);
COMMENT ON TABLE circuito_version IS
  'Versiones de la matriz de firmas y de los pasos por método: foto del circuito tras cada cambio, con fecha, autor y motivo.';

CREATE OR REPLACE FUNCTION fn_circuito_foto(p_tenant UUID, p_tipo TEXT, p_clave TEXT) RETURNS JSONB AS $$
BEGIN
  IF p_tipo = 'FIRMAS' THEN
    RETURN (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'orden', f.orden, 'accion', f.accion, 'rolId', f.rol_id, 'rol', r.codigo, 'rolNombre', r.nombre,
               'nivelUnidad', f.nivel_unidad, 'unidadDestinoId', f.unidad_destino_id, 'unidadDestino', ud.codigo,
               'obligatorio', f.obligatorio, 'activo', f.activo, 'descripcion', f.descripcion,
               'rolAlternativoId', f.rol_alternativo_id, 'rolAlternativo', ra.codigo, 'rolAlternativoNombre', ra.nombre,
               'nivelUnidadAlternativo', f.nivel_unidad_alternativo) ORDER BY f.orden, f.accion, r.codigo, f.id), '[]'::jsonb)
        FROM flujo_firma f
        JOIN rol r ON r.id = f.rol_id
        LEFT JOIN rol ra ON ra.id = f.rol_alternativo_id
        LEFT JOIN unidad ud ON ud.id = f.unidad_destino_id
       WHERE f.tenant_id = p_tenant
         AND f.tipo_documento = split_part(p_clave, '|', 1)
         AND COALESCE(f.unidad_id::text, 'GENERAL') = split_part(p_clave, '|', 2));
  END IF;
  RETURN (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'orden', p.orden, 'nombre', p.nombre, 'tipoDato', p.tipo_dato, 'unidad', p.unidad, 'formato', p.formato,
             'instruccion', p.instruccion, 'obligatorio', p.obligatorio, 'activo', p.activo,
             'valorDefecto', p.valor_defecto, 'simbolo', p.simbolo, 'porConfirmar', p.por_confirmar) ORDER BY p.orden, p.created_at, p.id), '[]'::jsonb)
      FROM paso_metodo p
     WHERE p.tenant_id = p_tenant AND p.cat_metodo_id = p_clave::uuid AND p.deleted_at IS NULL);
END $$ LANGUAGE plpgsql STABLE;

-- Nombres de rol fuera de la comparación: renombrar un rol no cambia el circuito.
CREATE OR REPLACE FUNCTION fn_circuito_comparable(p_foto JSONB) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(e - 'rolNombre' - 'rolAlternativoNombre' ORDER BY n), '[]'::jsonb)
    FROM jsonb_array_elements(p_foto) WITH ORDINALITY AS x(e, n);
$$ LANGUAGE sql IMMUTABLE;

-- Registra la versión siguiente si el circuito cambió. Devuelve el número vigente
-- (NULL si el circuito no tiene pasos ni versiones).
CREATE OR REPLACE FUNCTION fn_circuito_versionar(p_tenant UUID, p_tipo TEXT, p_clave TEXT, p_motivo TEXT, p_usuario UUID, p_origen TEXT DEFAULT 'pantalla') RETURNS INT AS $$
DECLARE
  v_foto JSONB;
  v_ult  circuito_version%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('circuito|' || p_tenant || '|' || p_tipo || '|' || p_clave));
  v_foto := fn_circuito_foto(p_tenant, p_tipo, p_clave);
  SELECT * INTO v_ult FROM circuito_version
   WHERE tenant_id = p_tenant AND tipo = p_tipo AND clave = p_clave ORDER BY numero DESC LIMIT 1;
  IF v_ult.id IS NULL AND v_foto = '[]'::jsonb THEN RETURN NULL; END IF;
  IF v_ult.id IS NOT NULL AND fn_circuito_comparable(v_ult.instantanea) = fn_circuito_comparable(v_foto) THEN RETURN v_ult.numero; END IF;
  INSERT INTO circuito_version (tenant_id, tipo, clave, numero, instantanea, motivo, origen, usuario_id)
  VALUES (p_tenant, p_tipo, p_clave, COALESCE(v_ult.numero, 0) + 1, v_foto, left(btrim(p_motivo), 500), p_origen, p_usuario);
  RETURN COALESCE(v_ult.numero, 0) + 1;
END $$ LANGUAGE plpgsql;

-- Pone al día las versiones de todos los circuitos (instalación y actualizaciones por SQL).
CREATE OR REPLACE FUNCTION fn_circuito_sincronizar() RETURNS INT AS $$
DECLARE
  c RECORD;
  v_antes BIGINT;
BEGIN
  SELECT count(*) INTO v_antes FROM circuito_version;
  FOR c IN
    SELECT DISTINCT tenant_id, 'FIRMAS' AS tipo, tipo_documento || '|' || COALESCE(unidad_id::text, 'GENERAL') AS clave FROM flujo_firma
    UNION SELECT DISTINCT tenant_id, 'PASOS_METODO', cat_metodo_id::text FROM paso_metodo
    UNION SELECT DISTINCT tenant_id, tipo, clave FROM circuito_version
  LOOP
    -- El candado de fn_circuito_versionar no hace falta aquí (miles de circuitos en una sola transacción).
    INSERT INTO circuito_version (tenant_id, tipo, clave, numero, instantanea, motivo, origen)
    SELECT c.tenant_id, c.tipo, c.clave, COALESCE(u.numero, 0) + 1, f.foto,
           CASE WHEN u.numero IS NULL THEN 'Situación inicial' ELSE 'Actualización de la instalación' END, 'instalacion'
      FROM (SELECT fn_circuito_foto(c.tenant_id, c.tipo, c.clave) AS foto) f
      LEFT JOIN LATERAL (SELECT v.numero, v.instantanea FROM circuito_version v
                          WHERE v.tenant_id = c.tenant_id AND v.tipo = c.tipo AND v.clave = c.clave ORDER BY v.numero DESC LIMIT 1) u ON TRUE
     WHERE (u.numero IS NULL AND f.foto <> '[]'::jsonb)
        OR (u.numero IS NOT NULL AND fn_circuito_comparable(u.instantanea) <> fn_circuito_comparable(f.foto))
    ON CONFLICT ON CONSTRAINT circuito_version_numero DO NOTHING;
  END LOOP;
  RETURN (SELECT count(*) FROM circuito_version) - v_antes;
END $$ LANGUAGE plpgsql;

SELECT fn_circuito_sincronizar();

-- Con qué versión se inició cada documento, calibración o ensayo.
ALTER TABLE certificado     ADD COLUMN IF NOT EXISTS firmas_version_id UUID REFERENCES circuito_version(id);
ALTER TABLE met_calibracion ADD COLUMN IF NOT EXISTS firmas_version_id UUID REFERENCES circuito_version(id);
ALTER TABLE resultado       ADD COLUMN IF NOT EXISTS pasos_version     INT;
COMMENT ON COLUMN certificado.firmas_version_id IS 'Versión de la matriz de firmas con que se emitió (circuito_version).';
COMMENT ON COLUMN met_calibracion.firmas_version_id IS 'Versión de la matriz de firmas con que se envió a firma: el circuito en curso sigue con esa.';
COMMENT ON COLUMN resultado.pasos_version IS 'Versión de los pasos del método con que se capturó por primera vez (circuito_version, PASOS_METODO).';

-- El ensayo queda con los pasos vigentes en su primera captura.
CREATE OR REPLACE FUNCTION fn_resultado_pasos_version() RETURNS trigger AS $$
BEGIN
  NEW.pasos_version := (SELECT max(v.numero) FROM circuito_version v
                         WHERE v.tenant_id = NEW.tenant_id AND v.tipo = 'PASOS_METODO' AND v.clave = NEW.cat_metodo_id::text);
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_resultado_pasos_version ON resultado;
CREATE TRIGGER trg_resultado_pasos_version BEFORE INSERT OR UPDATE OF lecturas ON resultado
  FOR EACH ROW WHEN (NEW.pasos_version IS NULL AND NEW.lecturas IS NOT NULL AND NEW.cat_metodo_id IS NOT NULL)
  EXECUTE FUNCTION fn_resultado_pasos_version();

-- Ensayos ya capturados y documentos en circuito al activar las versiones.
UPDATE resultado r
   SET pasos_version = v.numero
  FROM (SELECT tenant_id, clave, max(numero) AS numero FROM circuito_version WHERE tipo = 'PASOS_METODO' GROUP BY 1, 2) v
 WHERE r.pasos_version IS NULL AND r.lecturas IS NOT NULL AND v.tenant_id = r.tenant_id AND v.clave = r.cat_metodo_id::text;

-- ---------------------------------------------------------------------------
-- 3. §4.7.1 · Bitácora general y versiones de circuitos: solo se añade. El
--    disparador rechaza UPDATE y DELETE fila a fila (como saec_auditoria). La
--    retención, si el IDIC la define, se hace por partición (DETACH), no borrando.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_solo_anadir() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es de solo añadir: % no permitido', TG_TABLE_NAME, TG_OP;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_audit_log_solo_anadir ON audit_log;
CREATE TRIGGER trg_audit_log_solo_anadir BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION fn_solo_anadir();
DROP TRIGGER IF EXISTS trg_circuito_version_solo_anadir ON circuito_version;
CREATE TRIGGER trg_circuito_version_solo_anadir BEFORE UPDATE OR DELETE ON circuito_version
  FOR EACH ROW EXECUTE FUNCTION fn_solo_anadir();

-- Particiones mensuales de la bitácora hasta 2030: las de la instalación llegan a
-- febrero de 2027 y sin partición la escritura falla.
DO $$
DECLARE
  d DATE := DATE '2027-03-01';
BEGIN
  IF (SELECT relkind FROM pg_class WHERE oid = 'audit_log'::regclass) <> 'p' THEN RETURN; END IF;
  WHILE d < DATE '2031-01-01' LOOP
    IF to_regclass('audit_log_' || to_char(d, 'YYYY_MM')) IS NULL THEN
      BEGIN
        EXECUTE format('CREATE TABLE %I PARTITION OF audit_log FOR VALUES FROM (%L) TO (%L)',
                       'audit_log_' || to_char(d, 'YYYY_MM'), d, (d + interval '1 month')::date);
      EXCEPTION WHEN invalid_object_definition THEN
        RAISE NOTICE 'La bitácora ya cubre %: no se crea su partición', to_char(d, 'YYYY-MM');
      END;
    END IF;
    d := (d + interval '1 month')::date;
  END LOOP;
END $$;
