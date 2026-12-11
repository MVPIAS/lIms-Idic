-- =============================================================================
-- LIMS IDIC · Planillas Excel de usuarios y de firmantes (11-12-2026) · Aiuken
-- =============================================================================
-- Administración › Usuarios › «Planilla Excel de usuarios»: el IDIC rellena una
-- fila por persona con su UNIDAD PRINCIPAL (la unidad a la que pertenece). Sirve
-- para ordenar la planilla y para «Copiar accesos de…»: los roles del usuario
-- plantilla se llevan a esa unidad cuando es del mismo tipo (copiar-accesos.ts).
--
-- No borra nada ni crea permisos nuevos: las planillas usan admin.usuarios y
-- admin.firmas, que ya existen. Idempotente.
-- =============================================================================
BEGIN;

ALTER TABLE usuario ADD COLUMN IF NOT EXISTS unidad_principal_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_unidad_principal_fkey') THEN
    ALTER TABLE usuario
      ADD CONSTRAINT usuario_unidad_principal_fkey
      FOREIGN KEY (unidad_principal_id) REFERENCES unidad(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS usuario_unidad_principal_idx ON usuario (unidad_principal_id) WHERE unidad_principal_id IS NOT NULL;

COMMENT ON COLUMN usuario.unidad_principal_id IS
  'Unidad a la que pertenece la persona (planilla Excel de usuarios, 11-12-2026). Informativa: el alcance lo dan sus roles.';

COMMIT;
