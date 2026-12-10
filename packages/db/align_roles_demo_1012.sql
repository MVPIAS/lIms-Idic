-- =============================================================================
-- align_roles_demo_1012.sql · Usuarios de PRUEBA del panel de accesos · Aiuken
-- -----------------------------------------------------------------------------
-- SOLO DEMOSTRACIÓN (etiqueta `demo` en ORDEN_SQL.txt). Además, no hace NADA si
-- la base no tiene usuarios de prueba (usuario.es_demo con nombre «demo.*»): en
-- la instalación de producción del IDIC es inocuo aunque se aplique por error.
-- Solo toca usuarios es_demo. Complementa align_roles_comerciales_1012.sql.
--
--   S4  Ex jefes de las secciones extinguidas del Químico (SAL, SQU, SVE) y el
--       planificador de prueba de LQC: inactivos, sin asignaciones ni jefaturas
--       (cada laboratorio ya tiene su demo.<lab>.jefe).
--   S1  Asignaciones de prueba ya cerradas (DFZ, SAL, SQU, SVE, PLANIFICADOR_LAB):
--       fuera. En usuarios reales no se borra nada.
--   S2  demo.finanzas = Analista de Ventas que además factura (COMERCIAL +
--       FINANZAS en SVT).
--   S3  Nombres y cargos con el literal del IDIC; el Jefe de Ventas también
--       elabora cotizaciones (JEFE_SECCION + COMERCIAL en SVT). El Jefe del
--       Departamento Comercial CONSERVA Planificación en SPC (decisión del
--       usuario, 10-12-2026).
--   S5  demo.spc.jefe: Jefe de Planificación y Control (JEFE_SECCION +
--       PLANIFICACION en SPC, titular de SPC si no hay otro). Sin contraseña:
--       entra con la clave compartida ACCESOS_DEMO_CLAVE, como los demás.
--
-- Idempotente. Va DESPUÉS de align_roles_0212.sql (que crea SVT/SPC activas y
-- cierra DFZ, SAL, SQU, SVE) y de seed_accesos_demo.sql.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario WHERE es_demo AND username::text LIKE 'demo.%') THEN
    RAISE NOTICE 'align_roles_demo_1012: sin usuarios de prueba; no se aplica nada.';
    RETURN;
  END IF;

  -- S4 · Ex jefes de sección del Químico y planificador de prueba ---------------
  UPDATE usuario SET estado = 'inactivo', updated_at = now()
   WHERE es_demo AND estado <> 'inactivo'
     AND username::text IN ('demo.sal.jefe', 'demo.squ.jefe', 'demo.sve.jefe', 'demo.lqc.planificador');
  DELETE FROM unidad_jefe j
   USING usuario us
   WHERE j.usuario_id = us.id AND us.es_demo
     AND us.username::text IN ('demo.sal.jefe', 'demo.squ.jefe', 'demo.sve.jefe', 'demo.lqc.planificador');
  UPDATE usuario_rol ur SET vigente_hasta = now()
    FROM usuario us
   WHERE ur.usuario_id = us.id AND us.es_demo
     AND us.username::text IN ('demo.sal.jefe', 'demo.squ.jefe', 'demo.sve.jefe', 'demo.lqc.planificador')
     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now());

  -- S1 · Asignaciones de prueba cerradas: fuera ----------------------------------
  DELETE FROM usuario_rol ur
   USING usuario us
   WHERE ur.usuario_id = us.id AND us.es_demo
     AND ur.vigente_hasta IS NOT NULL AND ur.vigente_hasta <= now();

  -- S2 / S3 · Nombres y cargos del esquema del IDIC -------------------------------
  UPDATE usuario SET nombre_completo = v.nombre, cargo = v.cargo, updated_at = now()
    FROM (VALUES
      ('demo.dco.jefe',       'Jefe de Departamento Comercial (prueba)',            'Jefe de Departamento Comercial'),
      ('demo.svt.jefe',       'Jefe de Ventas (prueba)',                            'Jefe de Ventas'),
      ('demo.ventas',         'Analista de Ventas (prueba)',                        'Analista de Ventas'),
      ('demo.finanzas',       'Analista de Ventas con facturación (prueba)',        'Facturación'),
      ('demo.planificacion',  'Analista de Planificación y Control (prueba)',       'Analista de Planificación y Control'),
      ('demo.abastecimiento', 'Analista de Abastecimiento (prueba)',                'Analista de Abastecimiento (bodega)'),
      ('demo.director',       'Director (prueba)',                                  'Director'),
      ('demo.calidad',        'Encargado de Calidad (prueba)',                      'Encargado de Calidad'),
      ('demo.auditor',        'Auditor · solo lectura (prueba)',                    'Auditor (solo lectura)')
    ) AS v(username, nombre, cargo)
   WHERE usuario.username::text = v.username AND usuario.es_demo
     AND (usuario.nombre_completo IS DISTINCT FROM v.nombre OR usuario.cargo IS DISTINCT FROM v.cargo);

  -- Analista de Ventas para quien factura (demo.finanzas) y para el Jefe de Ventas.
  INSERT INTO usuario_rol (id, usuario_id, rol_id, unidad_id)
  SELECT gen_random_uuid(), us.id, r.id, u.id
    FROM usuario us
    JOIN rol r    ON r.codigo = 'COMERCIAL' AND r.tenant_id = us.tenant_id
    JOIN unidad u ON u.codigo = 'SVT' AND u.tenant_id = us.tenant_id
   WHERE us.es_demo AND us.username::text IN ('demo.finanzas', 'demo.svt.jefe')
     AND NOT EXISTS (SELECT 1 FROM usuario_rol x
                      WHERE x.usuario_id = us.id AND x.rol_id = r.id AND x.unidad_id = u.id
                        AND (x.vigente_hasta IS NULL OR x.vigente_hasta > now()));

  -- Facturación de demo.finanzas en SVT (por si la base no pasó por align_roles_0212).
  INSERT INTO usuario_rol (id, usuario_id, rol_id, unidad_id)
  SELECT gen_random_uuid(), us.id, r.id, u.id
    FROM usuario us
    JOIN rol r    ON r.codigo = 'FINANZAS' AND r.tenant_id = us.tenant_id
    JOIN unidad u ON u.codigo = 'SVT' AND u.tenant_id = us.tenant_id
   WHERE us.es_demo AND us.username::text = 'demo.finanzas'
     AND NOT EXISTS (SELECT 1 FROM usuario_rol x
                      WHERE x.usuario_id = us.id AND x.rol_id = r.id AND x.unidad_id = u.id
                        AND (x.vigente_hasta IS NULL OR x.vigente_hasta > now()));

  -- S5 · Jefe de Planificación y Control -----------------------------------------
  INSERT INTO usuario (id, tenant_id, username, nombre_completo, cargo, estado, es_demo)
  SELECT gen_random_uuid(), t.id, 'demo.spc.jefe', 'Jefe de Planificación y Control (prueba)',
         'Jefe de Planificación y Control', 'activo', true
    FROM (SELECT id FROM tenant ORDER BY (codigo = 'IDIC') DESC, created_at LIMIT 1) t
   WHERE EXISTS (SELECT 1 FROM unidad WHERE codigo = 'SPC' AND activa)
  ON CONFLICT (tenant_id, username) DO NOTHING;

  INSERT INTO usuario_rol (id, usuario_id, rol_id, unidad_id)
  SELECT gen_random_uuid(), us.id, r.id, u.id
    FROM usuario us
    JOIN rol r    ON r.codigo IN ('JEFE_SECCION', 'PLANIFICACION') AND r.tenant_id = us.tenant_id
    JOIN unidad u ON u.codigo = 'SPC' AND u.tenant_id = us.tenant_id
   WHERE us.es_demo AND us.username::text = 'demo.spc.jefe'
     AND NOT EXISTS (SELECT 1 FROM usuario_rol x
                      WHERE x.usuario_id = us.id AND x.rol_id = r.id AND x.unidad_id = u.id
                        AND (x.vigente_hasta IS NULL OR x.vigente_hasta > now()));

  INSERT INTO unidad_jefe (tenant_id, unidad_id, usuario_id, rol)
  SELECT us.tenant_id, u.id, us.id, 'titular'
    FROM usuario us
    JOIN unidad u ON u.codigo = 'SPC' AND u.tenant_id = us.tenant_id
   WHERE us.es_demo AND us.username::text = 'demo.spc.jefe'
     AND NOT EXISTS (SELECT 1 FROM unidad_jefe j WHERE j.unidad_id = u.id AND j.rol = 'titular');
END $$;

COMMIT;
