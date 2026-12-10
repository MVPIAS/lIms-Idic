-- =============================================================================
-- align_roles_comerciales_1012.sql · Roles con el nombre que usa el IDIC · Aiuken
-- -----------------------------------------------------------------------------
-- PARTE GENERAL: vale para producción y para cualquier instalación. No toca
-- usuarios ni asignaciones (usuario_rol), solo el catálogo de roles:
--
--   1. Nombre visible y descripción de los roles según la hoja «Roles LIMS» del
--      «Esquema de roles y perfiles» del IDIC (02-12-2026). El CÓDIGO interno no
--      cambia: lo usan permisos, matriz de firmas y reglas.
--        COMERCIAL      → Analista de Ventas
--        FINANZAS       → Facturación (acceso complementario del Analista de Ventas)
--        PLANIFICACION  → Analista de Planificación y Control
--        ABASTECIMIENTO → Abastecimiento (Jefe y Analista de bodega)
--        CALIDAD        → Encargado de Calidad
--        DIRECTOR       → Director
--        ADMIN          → Administrador del sistema
--        INSPECTOR      → Inspector
--      Jefe de Ventas y Jefe de Planificación y Control son JEFE_SECCION en SVT
--      y en SPC: se distinguen por la unidad y el cargo, no por el rol.
--   2. FINANZAS pierde proveedor.gestionar (heredado del antiguo Finanzas; no es
--      facturación). Conserva proveedor.ver como cualquier lectura.
--   3. Rol SUPREMO (alta manual fuera del esquema): se desactiva si existe. No se
--      borra ni se tocan asignaciones.
--
-- Idempotente: cada sentencia solo actúa si hay algo distinto. Requiere
-- align_roles_0212.sql (columna rol.activo).
-- Va DESPUÉS de align_roles_0212.sql y ANTES de align_cierre_permisos.sql.
-- =============================================================================

BEGIN;

-- 1. Nombres y descripciones del esquema del IDIC -----------------------------
UPDATE rol SET nombre = v.nombre, descripcion = v.descripcion
  FROM (VALUES
    ('COMERCIAL',      'Analista de Ventas',
     'Depto. Comercial, Sección Ventas: atiende clientes, cotiza, vende y abre la OT. Para facturar se le suma Facturación.'),
    ('FINANZAS',       'Facturación',
     'Acceso complementario del Analista de Ventas: emite, anula y cobra facturas. La facturación es comercial.'),
    ('PLANIFICACION',  'Analista de Planificación y Control',
     'Sección Planificación y Control: registra, distribuye y controla las OT; costeo y reportes de gestión.'),
    ('ABASTECIMIENTO', 'Abastecimiento',
     'Jefe y Analista de Abastecimiento (bodega): proveedores, solicitudes de adquisición y consumibles.'),
    ('CALIDAD',        'Encargado de Calidad',
     'Gestión de Calidad: no conformidades, reclamos, auditoría interna, equipos y control de calidad.'),
    ('DIRECTOR',       'Director',
     'Dirección del IDIC: supervisa todo el instituto y firma los oficios conductores.'),
    ('ADMIN',          'Administrador del sistema',
     'Alta de usuarios, roles, permisos puntuales, firmas y subrogancias. Todo el IDIC.'),
    ('INSPECTOR',      'Inspector',
     'BPCH: inspector de la Ley de Control de Armas en su sucursal o en la Delegación Nº 11.')
  ) AS v(codigo, nombre, descripcion)
 WHERE rol.codigo = v.codigo
   AND (rol.nombre IS DISTINCT FROM v.nombre OR rol.descripcion IS DISTINCT FROM v.descripcion);

-- 2. Facturación no gestiona proveedores ----------------------------------------
DELETE FROM rol_permiso rp
 USING rol r, permiso p
 WHERE rp.rol_id = r.id AND rp.permiso_id = p.id
   AND r.codigo = 'FINANZAS' AND p.codigo = 'proveedor.gestionar';

-- 3. Rol fuera del esquema: inactivo (no se borra) -------------------------------
UPDATE rol SET activo = FALSE
 WHERE codigo = 'SUPREMO' AND activo;

COMMIT;
