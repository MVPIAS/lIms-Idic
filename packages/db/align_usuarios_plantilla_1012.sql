-- =============================================================================
-- align_usuarios_plantilla_1012.sql · Usuarios PLANTILLA por perfil · Aiuken
-- -----------------------------------------------------------------------------
-- PARTE GENERAL: vale para producción y para cualquier instalación.
--
-- Un usuario plantilla es un perfil de ejemplo («plantilla.jefe.laboratorio»,
-- «plantilla.analista»…) con un rol en una unidad representativa. NO es una
-- persona: sirve para que Administración (o el jefe de departamento, en su
-- rama) use «Copiar accesos de…» en la ficha de una persona real y le dé de
-- una vez los roles del perfil, re-mapeando la unidad a la de la persona.
--
-- Una plantilla NO puede iniciar sesión, por diseño y con defensa en la base:
--   · password_hash NULL (no hay contraseña que validar) y estado 'plantilla'
--     (el ingreso local y la renovación exigen estado 'activo');
--   · origen LOCAL: con el Active Directory encendido, una ficha local nunca se
--     convierte en cuenta del dominio (auth.service.ts › autenticarDirectorio);
--   · restricción usuario_plantilla_sin_ingreso: una fila con es_plantilla no
--     puede tener contraseña ni otro estado. Ni la API ni un UPDATE a mano lo
--     saltan sin quitar antes la marca.
-- Tampoco figura como firmante, en bandejas, avisos, asignación de OT ni en los
-- selectores de personas (todos piden estado 'activo' o excluyen es_plantilla).
--
-- Unidades representativas (genéricas; al copiar se re-mapean): LQC
-- (laboratorio), SAYM (sección), DQO (departamento), SANTOF y SSTGO
-- (sucursales BPCH), LMT (Metrología), D11 (Delegación Nº 11), DIR (Dirección).
-- Los roles GLOBAL van sin unidad. Si falta un rol o una unidad en la base, esa
-- plantilla queda sin asignación (no falla).
--
-- No incluye SUPERADMIN ni el rol Jefe de Ventas (lo añade otro SQL).
--
-- Idempotente: crea lo que falte y no borra nada. No toca usuarios que no sean
-- plantilla: si ya existiera una persona real con uno de estos nombres de
-- usuario, se respeta y esa plantilla no se crea. Requiere align_accesos_demo.sql
-- (usuario.es_demo) y align_roles_0212.sql (rol.activo). Va al final del bloque
-- del 10-12, antes de align_cierre_permisos.sql. No depende de usuario.origen
-- (align_ad_0212.sql va después): la ficha queda LOCAL por defecto.
-- «No borra nada» salvo una jefatura (unidad_jefe) puesta a una plantilla por
-- error: una plantilla no puede dirigir una unidad.
-- =============================================================================

BEGIN;

ALTER TABLE usuario ADD COLUMN IF NOT EXISTS es_plantilla BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_usuario_es_plantilla ON usuario (tenant_id) WHERE es_plantilla;

COMMENT ON COLUMN usuario.es_plantilla IS
  'Perfil de ejemplo para «Copiar accesos de…» (align_usuarios_plantilla_1012.sql). No es una persona: no inicia sesión (sin contraseña, estado plantilla) ni figura como firmante, en bandejas, avisos o selectores de personas.';

-- Una plantilla existente queda siempre sin contraseña, sin segundo factor y en
-- estado 'plantilla' (antes de crear la restricción, por si alguien la tocó).
UPDATE usuario
   SET password_hash = NULL, estado = 'plantilla', totp_activo = false, totp_secret = NULL,
       debe_cambiar_password = false, intentos_fallidos = 0, updated_at = now()
 WHERE es_plantilla
   AND (password_hash IS NOT NULL OR estado IS DISTINCT FROM 'plantilla' OR COALESCE(totp_activo, false) OR totp_secret IS NOT NULL);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_plantilla_sin_ingreso') THEN
    ALTER TABLE usuario ADD CONSTRAINT usuario_plantilla_sin_ingreso
      CHECK (NOT es_plantilla OR (password_hash IS NULL AND estado = 'plantilla' AND NOT COALESCE(totp_activo, false)));
  END IF;
END $$;

-- Catálogo de plantillas: usuario, nombre visible, rol (código canónico) y
-- unidad representativa (NULL = rol global, sin unidad).
CREATE TEMP TABLE _plantilla (username text PRIMARY KEY, nombre text, rol text, unidad text) ON COMMIT DROP;
INSERT INTO _plantilla (username, nombre, rol, unidad) VALUES
  ('plantilla.administrador',         'PLANTILLA · Administrador del sistema',        'ADMIN',               NULL),
  ('plantilla.director',              'PLANTILLA · Director',                         'DIRECTOR',            NULL),
  ('plantilla.subdirector',           'PLANTILLA · Subdirector',                      'SUBDIRECTOR',         NULL),
  ('plantilla.jefe.departamento',     'PLANTILLA · Jefe de Departamento',             'JEFE_DEPTO',          'DQO'),
  ('plantilla.jefe.seccion',          'PLANTILLA · Jefe de Sección',                  'JEFE_SECCION',        'SAYM'),
  ('plantilla.jefe.laboratorio',      'PLANTILLA · Jefe de Laboratorio',              'JEFE_LAB',            'LQC'),
  ('plantilla.jefe.sucursal',         'PLANTILLA · Jefe de Sucursal (BPCH)',          'JEFE_LAB',            'SANTOF'),
  ('plantilla.revisor',               'PLANTILLA · Revisor',                          'REVISOR',             'LQC'),
  ('plantilla.analista',              'PLANTILLA · Analista',                         'ANALISTA',            'LQC'),
  ('plantilla.inspector.bpch',        'PLANTILLA · Inspector (BPCH)',                 'INSPECTOR',           'SSTGO'),
  ('plantilla.metrologo',             'PLANTILLA · Metrólogo',                        'METROLOGO',           'LMT'),
  ('plantilla.operador.metrologia',   'PLANTILLA · Operador de Metrología',           'OPERADOR_METROLOGIA', 'LMT'),
  ('plantilla.perito.saec',           'PLANTILLA · Perito SAEC (Delegación Nº 11)',   'PERITO_SAEC',         'D11'),
  ('plantilla.asesor.tecnico',        'PLANTILLA · Asesor Técnico',                   'ASESOR_TECNICO',      'DQO'),
  ('plantilla.auditor',               'PLANTILLA · Auditor (solo lectura)',           'LECTOR',              'DIR'),
  ('plantilla.recepcion',             'PLANTILLA · Recepción Central',                'RECEPCION',           NULL),
  ('plantilla.comercial',             'PLANTILLA · Analista de Ventas',               'COMERCIAL',           NULL),
  ('plantilla.facturacion',           'PLANTILLA · Facturación',                      'FINANZAS',            NULL),
  ('plantilla.planificacion',         'PLANTILLA · Analista de Planificación y Control', 'PLANIFICACION',    NULL),
  ('plantilla.muestreo',              'PLANTILLA · Muestreo',                         'MUESTREO',            NULL),
  ('plantilla.abastecimiento',        'PLANTILLA · Abastecimiento',                   'ABASTECIMIENTO',      NULL),
  ('plantilla.calidad',               'PLANTILLA · Encargado de Calidad',             'CALIDAD',             NULL);

-- Fichas: sin correo, sin contraseña, estado 'plantilla'. El origen queda en su
-- valor por defecto (LOCAL): en una instalación de una sola pasada la columna la
-- crea align_ad_0212.sql, que va después en ORDEN_SQL.txt.
INSERT INTO usuario (tenant_id, username, nombre_completo, cargo, password_hash, estado,
                     es_plantilla, es_demo, debe_cambiar_password, totp_activo)
SELECT t.id, p.username, p.nombre, 'Perfil de ejemplo para copiar accesos (no es una persona)', NULL, 'plantilla',
       true, false, false, false
  FROM _plantilla p
  CROSS JOIN (SELECT id FROM tenant WHERE codigo = 'IDIC') t
ON CONFLICT (tenant_id, username) DO NOTHING;

-- Asignación del rol en su unidad representativa (solo a filas plantilla; solo
-- si no la tiene ya, vigente o no: lo que Administración haya cerrado a mano
-- no se reabre).
INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, vigente_desde, vigente_hasta)
SELECT us.id, r.id, un.id, now(), NULL
  FROM _plantilla p
  JOIN usuario us ON us.username::text = p.username AND us.es_plantilla
  JOIN LATERAL (
        SELECT r.id FROM rol r
         WHERE r.tenant_id = us.tenant_id AND r.codigo = p.rol AND r.activo IS NOT FALSE
         LIMIT 1) r ON true
  LEFT JOIN unidad un ON un.codigo = p.unidad AND un.tenant_id = us.tenant_id AND un.activa
 WHERE (p.unidad IS NULL OR un.id IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM usuario_rol x
                    WHERE x.usuario_id = us.id AND x.rol_id = r.id
                      AND x.unidad_id IS NOT DISTINCT FROM un.id);

-- Una plantilla nunca dirige una unidad (unidad_jefe) ni figura como jefe legado.
DELETE FROM unidad_jefe j USING usuario us WHERE j.usuario_id = us.id AND us.es_plantilla;
UPDATE unidad un SET jefe_usuario_id = NULL
  FROM usuario us
 WHERE un.jefe_usuario_id = us.id AND us.es_plantilla;

COMMIT;
