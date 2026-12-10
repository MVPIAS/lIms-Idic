-- =============================================================================
-- align_jefe_ventas_demo_1012.sql · Jefe de Ventas de PRUEBA · Aiuken
-- -----------------------------------------------------------------------------
-- SOLO DEMOSTRACIÓN (etiqueta `demo` en ORDEN_SQL.txt). Además, no hace NADA si
-- la base no tiene usuarios de prueba (usuario.es_demo con nombre «demo.*»): en
-- la instalación de producción del IDIC es inocuo aunque se aplique por error.
-- Solo toca a demo.svt.jefe. Complementa align_jefe_ventas_1012.sql.
--
--   demo.svt.jefe (el que revisa la cotización en preproducción) pasa a tener
--   el rol Jefe de Ventas en SVT en lugar del de Jefe de Sección: el panel de
--   accesos muestra «Jefe de Ventas · SVT» y «Analista de Ventas · SVT». La
--   asignación de Jefe de Sección se cierra (vigente_hasta), no se borra. Sigue
--   como titular de SVT si ya lo era (unidad_jefe no se toca).
--   Así se recorre en preproducción ventas → revisión (Jefe de Ventas) → firma
--   (Jefe DCO) sin reaplicar seed_accesos_demo.sql.
--
-- Idempotente. Va DESPUÉS de align_jefe_ventas_1012.sql (que crea el rol) y de
-- align_roles_demo_1012.sql.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario WHERE es_demo AND username::text LIKE 'demo.%') THEN
    RAISE NOTICE 'align_jefe_ventas_demo_1012: sin usuarios de prueba; no se aplica nada.';
    RETURN;
  END IF;

  -- Jefe de Ventas en SVT.
  INSERT INTO usuario_rol (id, usuario_id, rol_id, unidad_id)
  SELECT gen_random_uuid(), us.id, r.id, u.id
    FROM usuario us
    JOIN rol r    ON r.codigo = 'JEFE_VENTAS' AND r.tenant_id = us.tenant_id AND r.activo
    JOIN unidad u ON u.codigo = 'SVT' AND u.tenant_id = us.tenant_id AND u.activa
   WHERE us.es_demo AND us.username::text = 'demo.svt.jefe'
     AND NOT EXISTS (SELECT 1 FROM usuario_rol x
                      WHERE x.usuario_id = us.id AND x.rol_id = r.id AND x.unidad_id = u.id
                        AND (x.vigente_hasta IS NULL OR x.vigente_hasta > now()));

  -- Jefe de Sección en SVT: se cierra (solo si ya tiene el de Jefe de Ventas).
  UPDATE usuario_rol ur SET vigente_hasta = now()
    FROM usuario us, rol r, unidad u
   WHERE ur.usuario_id = us.id AND us.es_demo AND us.username::text = 'demo.svt.jefe'
     AND r.id = ur.rol_id AND r.codigo = 'JEFE_SECCION'
     AND u.id = ur.unidad_id AND u.codigo = 'SVT'
     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
     AND EXISTS (SELECT 1 FROM usuario_rol x JOIN rol rv ON rv.id = x.rol_id AND rv.codigo = 'JEFE_VENTAS'
                  WHERE x.usuario_id = us.id AND x.unidad_id = u.id
                    AND (x.vigente_hasta IS NULL OR x.vigente_hasta > now()));
END $$;

COMMIT;
