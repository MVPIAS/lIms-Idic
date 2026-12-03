-- =============================================================================
-- LIMS IDIC · Ingreso con el Active Directory (02-12-2026) · Aiuken
-- =============================================================================
-- ADITIVO e IDEMPOTENTE. Se puede aplicar varias veces.
--
--   1. usuario.origen        LOCAL = ficha creada en el LIMS, con contraseña propia
--                            (incluida la cuenta de emergencia). AD = ficha creada
--                            por el primer ingreso con la cuenta del dominio; no
--                            tiene contraseña en el LIMS ni puede usar una local.
--   2. usuario.departamento  Atributo «department» del directorio. Solo orienta al
--                            administrador al asignar la unidad: no da permisos.
--   3. usuario_rol.origen    'AD' = asignación puesta por el ingreso por directorio
--                            (grupo de administradores). Se retira sola cuando la
--                            persona sale del grupo. NULL = asignación manual.
--
-- Todas las fichas existentes quedan como LOCAL: nada cambia mientras
-- LDAP_ENABLED siga en false.
-- =============================================================================

BEGIN;

ALTER TABLE usuario ADD COLUMN IF NOT EXISTS origen VARCHAR(10) NOT NULL DEFAULT 'LOCAL';
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS departamento VARCHAR(200);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_origen_check') THEN
    ALTER TABLE usuario ADD CONSTRAINT usuario_origen_check CHECK (origen IN ('LOCAL', 'AD'));
  END IF;
END $$;

COMMENT ON COLUMN usuario.origen IS
  'LOCAL: creada en el LIMS, entra con contraseña del LIMS. AD: creada por el ingreso con el Active Directory, entra solo con la cuenta del dominio.';
COMMENT ON COLUMN usuario.departamento IS
  'Atributo department del Active Directory (se refresca en cada ingreso). Informativo: no da permisos.';

ALTER TABLE usuario_rol ADD COLUMN IF NOT EXISTS origen VARCHAR(10);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_rol_origen_check') THEN
    ALTER TABLE usuario_rol ADD CONSTRAINT usuario_rol_origen_check CHECK (origen IS NULL OR origen = 'AD');
  END IF;
END $$;

COMMENT ON COLUMN usuario_rol.origen IS
  'AD: asignación puesta por el grupo de administradores del Active Directory; se retira al salir del grupo. NULL: manual.';

-- Fichas del directorio sin roles: la lista de Administración las marca «Sin perfil asignado».
CREATE INDEX IF NOT EXISTS idx_usuario_origen_ad ON usuario (tenant_id) WHERE origen = 'AD';

COMMIT;
