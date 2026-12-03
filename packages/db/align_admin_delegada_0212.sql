-- =============================================================================
-- align_admin_delegada_0212.sql · Administración delegada y permisos puntuales
-- -----------------------------------------------------------------------------
-- Criterio del IDIC (02-12-2026):
--   · «El jefe de departamento … administra su departamento».
--   · «Los accesos extra se dan de forma puntual (agregar o quitar permisos)»;
--     el administrador asigna «permisos puntuales».
--
-- 1. Permisos nuevos, del Jefe de Departamento:
--      admin.usuarios.departamento · roles, vigencias y subrogancias de las
--                                    personas de su departamento;
--      admin.firmas.departamento   · excepciones de la matriz de firmas de las
--                                    unidades de su departamento.
--    El reparto al rol se hace UNA sola vez (sql_paso_aplicado): si el IDIC se los
--    quita después en Administración › Roles, volver a correr el SQL no los repone.
-- 2. Tabla usuario_permiso: permisos puntuales por persona (CONCEDER / NEGAR,
--    con o sin unidad, con vigencia y motivo). Se cierran, no se borran.
--
-- Idempotente. Va en ORDEN_SQL.txt antes de align_cierre_permisos.sql.
-- Reglas en apps/api/src/rbac/admin-delegada.ts y permisos-puntuales.ts.
-- =============================================================================

-- Marca «aplicado una vez» (la crea align_tercer_envio_comercial.sql; se repite
-- aquí por si este fichero se aplica suelto sobre una base anterior).
CREATE TABLE IF NOT EXISTS sql_paso_aplicado (
  codigo      VARCHAR(80)  PRIMARY KEY,
  descripcion TEXT,
  aplicado_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION pg_temp.ad_primera_vez(p_codigo TEXT, p_descripcion TEXT)
RETURNS boolean AS $$
DECLARE n INTEGER;
BEGIN
  INSERT INTO sql_paso_aplicado (codigo, descripcion) VALUES (p_codigo, p_descripcion)
  ON CONFLICT (codigo) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- 1. Permisos de administración delegada
-- -----------------------------------------------------------------------------
INSERT INTO permiso (id, codigo, modulo, accion, descripcion) VALUES
  (gen_random_uuid(), 'admin.usuarios.departamento', 'admin', 'usuarios_departamento',
   'Administrar las personas de su departamento: asignar y cerrar roles de su rama (no globales ni de administración), vigencias, subrogancias y permisos puntuales que él mismo tiene.'),
  (gen_random_uuid(), 'admin.firmas.departamento', 'admin', 'firmas_departamento',
   'Editar las excepciones de la matriz de firmas de las unidades de su departamento (la regla general es de Administración).')
ON CONFLICT (codigo) DO UPDATE SET descripcion = EXCLUDED.descripcion;

-- SUPERADMIN tiene todos los permisos (también lo repite align_cierre_permisos.sql).
INSERT INTO rol_permiso (rol_id, permiso_id)
SELECT r.id, p.id
  FROM rol r JOIN permiso p ON p.codigo IN ('admin.usuarios.departamento', 'admin.firmas.departamento')
 WHERE r.codigo = 'SUPERADMIN'
ON CONFLICT DO NOTHING;

DO $$
BEGIN
  IF pg_temp.ad_primera_vez('ad0212.JEFE_DEPTO', 'Administración delegada: admin.usuarios.departamento y admin.firmas.departamento al Jefe de Departamento (IDIC 02-12-2026)') THEN
    INSERT INTO rol_permiso (rol_id, permiso_id)
    SELECT r.id, p.id
      FROM rol r JOIN permiso p ON p.codigo IN ('admin.usuarios.departamento', 'admin.firmas.departamento')
     WHERE COALESCE(r.alias_de, r.codigo) = 'JEFE_DEPTO'
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Permisos puntuales por persona
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS usuario_permiso (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id    UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  permiso_id    UUID NOT NULL REFERENCES permiso(id) ON DELETE CASCADE,
  unidad_id     UUID REFERENCES unidad(id) ON DELETE CASCADE,
  efecto        VARCHAR(10) NOT NULL,
  motivo        TEXT NOT NULL,
  vigente_desde TIMESTAMPTZ NOT NULL DEFAULT now(),
  vigente_hasta TIMESTAMPTZ,
  asignado_por  UUID REFERENCES usuario(id) ON DELETE SET NULL,
  cerrado_por   UUID REFERENCES usuario(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Columnas añadidas después de la primera versión de la tabla (bases de prueba).
ALTER TABLE usuario_permiso ADD COLUMN IF NOT EXISTS cerrado_por UUID REFERENCES usuario(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_permiso_efecto_chk') THEN
    ALTER TABLE usuario_permiso ADD CONSTRAINT usuario_permiso_efecto_chk CHECK (efecto IN ('CONCEDER', 'NEGAR'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_permiso_motivo_chk') THEN
    ALTER TABLE usuario_permiso ADD CONSTRAINT usuario_permiso_motivo_chk CHECK (length(btrim(motivo)) >= 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_permiso_vigencia_chk') THEN
    ALTER TABLE usuario_permiso ADD CONSTRAINT usuario_permiso_vigencia_chk CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS usuario_permiso_usuario_idx ON usuario_permiso (usuario_id);
CREATE INDEX IF NOT EXISTS usuario_permiso_permiso_idx ON usuario_permiso (permiso_id);

COMMENT ON TABLE usuario_permiso IS
  'Permisos puntuales por persona (IDIC 02-12-2026). Permisos efectivos = roles vigentes + CONCEDER − NEGAR; NEGAR gana. Con unidad vale en esa unidad (regla UNIDAD); sin unidad, en todo el IDIC. Se cierran fijando vigente_hasta, nunca se borran.';
COMMENT ON COLUMN usuario_permiso.efecto IS 'CONCEDER (suma el permiso) o NEGAR (lo quita; gana a roles y a CONCEDER).';
COMMENT ON COLUMN usuario_permiso.unidad_id IS 'Unidad donde vale. NULL = en todo el IDIC (solo Administración).';
COMMENT ON COLUMN usuario_permiso.motivo IS 'Por qué se da o se quita (obligatorio, mínimo 5 caracteres).';
