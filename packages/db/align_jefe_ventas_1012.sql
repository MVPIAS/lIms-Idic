-- =============================================================================
-- align_jefe_ventas_1012.sql · Rol «Jefe de Ventas» y paso Revisa de la cotización · Aiuken
-- -----------------------------------------------------------------------------
-- Decisión del usuario (10-12-2026): «el Jefe de Ventas sí existe; dejarlo listo
-- solo para asignar la persona». PARTE GENERAL: vale para producción y para
-- cualquier instalación. No toca usuarios ni asignaciones (usuario_rol).
--
--   1. Rol JEFE_VENTAS, con el literal del IDIC «Jefe de Ventas» (hoja «Roles
--      LIMS» del esquema del 02-12-2026; cargo de demo.svt.jefe). Jefatura,
--      alcance UNIDAD: se asigna en la Sección Ventas (SVT) desde la ficha del
--      usuario, como cualquier rol.
--   2. Permisos del revisor de la cotización: los que usa hoy el Jefe de
--      Sección de SVT para revisar o devolver la cotización (cotizacion.revisar)
--      y para ver lo comercial (solo lectura). NO hereda la cascada técnica del
--      Jefe de Sección (resultados, armas, BPCH...): solo lo comercial.
--   3. Matriz COTIZACION, paso REVISA (FIJA en SVT): lo resuelve quien tenga el
--      rol Jefe de Ventas en SVT y, por ser jefatura, la jefatura titular o
--      subrogante de SVT; el Jefe de Sección asignado en SVT queda como
--      responsable alternativo, así se acepta a todos los que se aceptaban.
--      Si nadie activo lo tiene, la cotización sigue pasando directo a firma
--      del Jefe DCO (destinoEnvio, revision_resultado = 'sin_revisor').
--      Una sola vez (marca jv1012.cotizacion_revisa) y solo si el paso está
--      como lo dejó align_roles_0212.sql (Jefe de Sección, sin alternativo): un
--      cambio hecho después en Administración › Matriz de firmas no se pisa.
--      La versión nueva de la matriz se registra con su motivo (§4.5.2); las
--      cotizaciones ya en revisión siguen con la versión con que se enviaron.
--
-- Idempotente. Requiere align_roles_0212.sql (rol.activo, paso REVISA),
-- align_revision_cotizacion_0912.sql (cotizacion.revisar) y
-- align_cierre_contrato.sql (versiones de circuito).
-- Va DESPUÉS de align_ajustes_plantillas_1012.sql y ANTES de align_cierre_permisos.sql.
-- =============================================================================

BEGIN;

-- 1. Rol ------------------------------------------------------------------------
INSERT INTO rol (id, tenant_id, codigo, nombre, descripcion, es_sistema, nivel, alcance, orden, activo)
SELECT gen_random_uuid(), t.id, 'JEFE_VENTAS', 'Jefe de Ventas',
       'Depto. Comercial, Sección Ventas: revisa la cotización antes de la firma del Jefe del Departamento Comercial (aprueba la revisión o la devuelve con observaciones). Se asigna en la Sección Ventas (SVT). Sin nadie con este rol ni jefatura en SVT, la cotización pasa directo a firma.',
       TRUE, 'JEFATURA', 'UNIDAD', 23, TRUE
  FROM tenant t
 WHERE EXISTS (SELECT 1 FROM rol r WHERE r.tenant_id = t.id AND r.codigo = 'JEFE_SECCION')
ON CONFLICT (tenant_id, codigo) DO NOTHING;

-- 2. Permisos: revisión de la cotización + lectura comercial ---------------------
INSERT INTO rol_permiso (rol_id, permiso_id)
SELECT r.id, p.id
  FROM rol r
  JOIN permiso p ON p.codigo IN (
         'cotizacion.revisar', 'cotizacion.ver',
         'cliente.ver', 'lista_precio.ver', 'tarifa.ver',
         'ot.ver', 'ot.seguimiento', 'encuesta.ver', 'reclamo.ver',
         'reporte.comercial.ver', 'documento.ver', 'plantilla.ver', 'oficio.ver',
         'agenda.ver', 'mensaje.usar')
 WHERE r.codigo = 'JEFE_VENTAS'
ON CONFLICT DO NOTHING;

-- 3. Matriz COTIZACION · paso REVISA ---------------------------------------------
CREATE TABLE IF NOT EXISTS sql_paso_aplicado (
  codigo      VARCHAR(80) PRIMARY KEY,
  descripcion TEXT,
  aplicado_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
DECLARE
  c RECORD;
  n INTEGER := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM sql_paso_aplicado WHERE codigo = 'jv1012.cotizacion_revisa') THEN
    RETURN;
  END IF;

  FOR c IN
    UPDATE flujo_firma f
       SET rol_id = jv.id,
           rol_alternativo_id = js.id,
           nivel_unidad_alternativo = 'MISMA',
           alternativo_configurado_at = COALESCE(f.alternativo_configurado_at, now()),
           descripcion = 'Revisa el Jefe de Ventas (Sección Ventas) antes de la firma del Jefe del Departamento Comercial. Sin nadie con el rol ni jefatura en la sección, la cotización pasa directo a firma.',
           updated_at = now()
      FROM rol jv, rol js, rol actual, unidad svt
     WHERE f.tipo_documento = 'COTIZACION' AND f.accion = 'REVISA' AND f.activo
       AND actual.id = f.rol_id AND COALESCE(actual.alias_de, actual.codigo) = 'JEFE_SECCION'
       AND f.rol_alternativo_id IS NULL
       AND f.nivel_unidad = 'FIJA' AND svt.id = f.unidad_destino_id AND svt.codigo = 'SVT'
       AND jv.tenant_id = f.tenant_id AND jv.codigo = 'JEFE_VENTAS'
       AND js.tenant_id = f.tenant_id AND js.codigo = 'JEFE_SECCION'
    RETURNING f.tenant_id, f.tipo_documento || '|' || COALESCE(f.unidad_id::text, 'GENERAL') AS clave
  LOOP
    n := n + 1;
    IF to_regproc('fn_circuito_versionar') IS NOT NULL THEN
      PERFORM fn_circuito_versionar(c.tenant_id, 'FIRMAS', c.clave,
        'Paso Revisa: lo resuelve el rol Jefe de Ventas en la Sección Ventas (decisión del 10-12-2026); el Jefe de Sección queda como alternativo.',
        NULL, 'instalacion');
    END IF;
  END LOOP;

  IF n > 0 THEN
    INSERT INTO sql_paso_aplicado (codigo, descripcion)
    VALUES ('jv1012.cotizacion_revisa', 'Matriz COTIZACION: paso Revisa con el rol Jefe de Ventas (10-12-2026)')
    ON CONFLICT (codigo) DO NOTHING;
  END IF;
END $$;

COMMIT;
