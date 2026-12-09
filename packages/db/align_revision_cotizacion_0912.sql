-- =============================================================================
-- LIMS IDIC · Revisión de la cotización por el Jefe de la Sección Ventas · Aiuken
-- =============================================================================
-- Esquema de roles del IDIC (02-12-2026): la cotización la ELABORA el
-- Ejecutivo de Ventas, la REVISA el Jefe de la Sección Ventas (SVT) y la FIRMA
-- el Jefe del Departamento Comercial (DCO). La matriz COTIZACION ya tiene los
-- tres pasos (align_roles_0212.sql, 4c); este fichero añade lo que necesita el
-- circuito para el paso REVISA:
--
--   1. cotizacion.firma_estado admite 'revision' (enviada, en revisión del Jefe
--      de la Sección Ventas). El ciclo queda:
--        NULL → revision → pendiente (en firma del Jefe DCO) → firmada
--                 └→ devuelta (devuelta_en = 'revision')
--                              └→ devuelta (devuelta_en = 'firma')
--      Sin revisor asignado en la matriz la cotización no se detiene: pasa
--      directo a 'pendiente' y queda revision_resultado = 'sin_revisor'.
--   2. Columnas de la revisión: quién y cuándo, observaciones, resultado, en
--      qué paso se devolvió y la versión de la matriz con que se envió
--      (circuito_version · contrato §4.5.2: un circuito ya iniciado sigue con
--      la versión con que se envió).
--   3. Permiso cotizacion.revisar para el Jefe de Sección (la cascada de
--      align_cierre_permisos.sql lo lleva también al Jefe de Departamento).
--      Además de tener el permiso, quien revisa debe estar designado por el
--      paso REVISA de la matriz (titular, subrogante, asignación o alternativo).
--
-- Aditivo e idempotente. Va antes de align_cierre_permisos.sql en ORDEN_SQL.txt.
-- =============================================================================

BEGIN;

-- --- 1 · Estado «en revisión» ---------------------------------------------------
ALTER TABLE cotizacion DROP CONSTRAINT IF EXISTS ck_cotizacion_firma_estado;
ALTER TABLE cotizacion ADD CONSTRAINT ck_cotizacion_firma_estado
  CHECK (firma_estado IS NULL OR firma_estado IN ('revision', 'pendiente', 'firmada', 'devuelta'));
COMMENT ON COLUMN cotizacion.firma_estado IS
  'Circuito de revisión y firma (matriz COTIZACION): NULL = en elaboración · revision = en revisión del Jefe de la Sección Ventas · pendiente = en firma del Jefe DCO · firmada = emitida · devuelta = devuelta al ejecutivo con motivo (ver devuelta_en).';

-- --- 2 · Datos de la revisión ---------------------------------------------------
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS revisada_por        UUID REFERENCES usuario(id);
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS revisada_at         TIMESTAMPTZ;
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS revision_comentario TEXT;
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS revision_resultado  VARCHAR(12);
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS devuelta_en         VARCHAR(10);
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS revision_version_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_cotizacion_revision_resultado') THEN
    ALTER TABLE cotizacion ADD CONSTRAINT ck_cotizacion_revision_resultado
      CHECK (revision_resultado IS NULL OR revision_resultado IN ('aprobada', 'sin_revisor'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_cotizacion_devuelta_en') THEN
    ALTER TABLE cotizacion ADD CONSTRAINT ck_cotizacion_devuelta_en
      CHECK (devuelta_en IS NULL OR devuelta_en IN ('revision', 'firma'));
  END IF;
  -- La versión de la matriz apunta a circuito_version si la tabla existe
  -- (align_cierre_contrato.sql va antes en ORDEN_SQL.txt).
  IF to_regclass('circuito_version') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_cotizacion_revision_version') THEN
    ALTER TABLE cotizacion ADD CONSTRAINT fk_cotizacion_revision_version
      FOREIGN KEY (revision_version_id) REFERENCES circuito_version(id);
  END IF;
END $$;

COMMENT ON COLUMN cotizacion.revisada_por IS 'Jefe de la Sección Ventas (o quien designe el paso REVISA de la matriz COTIZACION) que aprobó la revisión.';
COMMENT ON COLUMN cotizacion.revisada_at IS 'Fecha y hora de la aprobación de la revisión.';
COMMENT ON COLUMN cotizacion.revision_comentario IS 'Observaciones de quien revisó al aprobar (opcional).';
COMMENT ON COLUMN cotizacion.revision_resultado IS
  'Resultado del paso REVISA del último envío: aprobada · sin_revisor (la matriz no tenía a nadie asignado y pasó directo a firma) · NULL = sin revisión (anterior al paso o aún en revisión).';
COMMENT ON COLUMN cotizacion.devuelta_en IS 'Paso que devolvió la cotización al ejecutivo: revision (Jefe de la Sección Ventas) o firma (Jefe DCO).';
COMMENT ON COLUMN cotizacion.revision_version_id IS 'Versión de la matriz de firmas COTIZACION (circuito_version) con que se envió a revisión: resuelve a los revisores mientras dure.';

-- --- 3 · Permiso cotizacion.revisar ---------------------------------------------
INSERT INTO permiso (id, codigo, modulo, accion, descripcion) VALUES
  (gen_random_uuid(), 'cotizacion.revisar', 'cotizacion', 'revisar',
   'Revisar la cotización antes de la firma del Jefe DCO (aprobar la revisión o devolverla con observaciones), si la matriz de firmas COTIZACION lo designa en el paso REVISA.')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO rol_permiso (rol_id, permiso_id)
SELECT r.id, p.id
  FROM rol r
  JOIN permiso p ON p.codigo = 'cotizacion.revisar'
 WHERE COALESCE(r.alias_de, r.codigo) IN ('JEFE_SECCION', 'JEFE_DEPTO')
ON CONFLICT DO NOTHING;

COMMIT;
