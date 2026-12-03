-- =============================================================================
-- LIMS IDIC · Organigrama y roles definidos por el IDIC el 02-12-2026 · Aiuken
-- =============================================================================
-- Fuente: «Esquema de roles y perfiles LIMS IDIC.xlsx» y «Organigrama_IDIC_
-- general_y_LIMS-VF_rev2.pdf» (sexto envío del IDIC).
--
-- Regla de todo el fichero: NO se borra ninguna unidad ni ningún rol. Se
-- desactivan, porque usuario_rol y flujo_firma se borran en cascada y la
-- historia (OT, firmas, resultados) queda atada a ellos. Las asignaciones de
-- rol que dejan de valer se cierran con vigente_hasta = now().
--
--   1. Estructura de unidades
--        · DSA pasa a «Departamento Sistemas de Armas» con 4 secciones:
--          SAYM (LRB, LAM), SELO (SEO), SVMI (SVM) y SEM (LEM, LNF, SAM).
--          SAM queda como LABORATORIO «Laboratorio de Metrología» y conserva
--          el código (lo usa el módulo de Metrología); LMT, LMTE y LCAD siguen
--          colgando de él.
--        · Químico (DQO) sin secciones: los 8 laboratorios cuelgan del
--          departamento; SAL, SQU y SVE quedan inactivas.
--        · Comercial: Abastecimiento (SAB) pasa a sección de DCO; Finanzas
--          (DFZ) y la sección genérica COM quedan inactivas.
--        · BPCH: escalones Internaciones (EINT) y Producción Nacional (EPN)
--          bajo la Sección Certificación de la Conformidad (SCC).
--   2. Asignaciones de las personas en unidades que se desactivan.
--   3. Roles: columna rol.activo, roles fuera del esquema desactivados,
--      Auditor (LECTOR) acotable, accesos complementarios, Comercial sin
--      facturación.
--   4. Matriz de firmas: LME, LNF y Cotización.
--   5. Referencias a las unidades que se mueven o se desactivan.
--
-- Idempotente: se puede aplicar dos veces (y sobre una base recién instalada,
-- donde va justo antes de align_cierre_permisos.sql en ORDEN_SQL.txt).
-- =============================================================================

BEGIN;

-- Unidades que se desactivan y a quién pasan sus datos maestros.
CREATE TEMP TABLE _r0212_reemplazo (origen VARCHAR(20) PRIMARY KEY, destino VARCHAR(20) NOT NULL) ON COMMIT DROP;
INSERT INTO _r0212_reemplazo VALUES ('SAL', 'DQO'), ('SQU', 'DQO'), ('SVE', 'DQO'), ('DFZ', 'DCO'), ('COM', 'DCO');

-- Laboratorios que tenía a cargo cada sección del Químico que desaparece.
CREATE TEMP TABLE _r0212_reparto (seccion VARCHAR(20), lab VARCHAR(20), PRIMARY KEY (seccion, lab)) ON COMMIT DROP;
INSERT INTO _r0212_reparto VALUES
  ('SAL', 'LQA'), ('SAL', 'LMB'), ('SAL', 'LES'),
  ('SQU', 'LME'), ('SQU', 'LQC'), ('SQU', 'LPN'),
  ('SVE', 'LTX'), ('SVE', 'LCC');

-- -----------------------------------------------------------------------------
-- 1. Estructura de unidades
-- -----------------------------------------------------------------------------
UPDATE unidad SET nombre = 'Departamento Sistemas de Armas'
 WHERE codigo = 'DSA' AND nombre <> 'Departamento Sistemas de Armas';

-- Secciones nuevas. sede_id es obligatorio: se toma la del departamento o la
-- sección de la que cuelgan.
INSERT INTO unidad (tenant_id, sede_id, codigo, nombre, tipo, padre_id, sigla, icono, color, orden, activa)
SELECT p.tenant_id, p.sede_id, x.codigo, x.nombre, 'SECCION', p.id, x.codigo, p.icono, p.color, x.orden, TRUE
  FROM (VALUES
          ('SAYM', 'Sección Armamento y Munición',    'DSA', 41),
          ('SELO', 'Sección Electrónica y Optrónica', 'DSA', 43),
          ('SVMI', 'Sección Vehículos Militares',     'DSA', 44),
          ('EINT', 'Escalón Internaciones',           'SCC', 62),
          ('EPN',  'Escalón Producción Nacional',     'SCC', 63)
       ) AS x(codigo, nombre, padre, orden)
  JOIN unidad p ON p.codigo = x.padre
ON CONFLICT (tenant_id, codigo) DO NOTHING;

-- Padres y tipos (se repiten en cada pasada: dejan la estructura en su sitio
-- aunque alguien la haya movido a mano entre medio).
UPDATE unidad u SET padre_id = p.id
  FROM (VALUES
          ('SAYM', 'DSA'), ('SELO', 'DSA'), ('SVMI', 'DSA'), ('SEM', 'DSA'),
          ('LRB', 'SAYM'), ('LAM', 'SAYM'),
          ('SEO', 'SELO'), ('SVM', 'SVMI'),
          ('LNF', 'SEM'), ('SAM', 'SEM'), ('LEM', 'SEM'),
          ('LQC', 'DQO'), ('LPN', 'DQO'), ('LME', 'DQO'), ('LQA', 'DQO'),
          ('LMB', 'DQO'), ('LES', 'DQO'), ('LTX', 'DQO'), ('LCC', 'DQO'),
          ('SAB', 'DCO'),
          ('EINT', 'SCC'), ('EPN', 'SCC')
       ) AS m(hijo, padre)
  JOIN unidad p ON p.codigo = m.padre
 WHERE u.codigo = m.hijo AND u.tenant_id = p.tenant_id
   AND u.padre_id IS DISTINCT FROM p.id;

-- Metrología: de sección a laboratorio dentro de Ensayos Mecánicos. El código
-- SAM se mantiene (ámbito del módulo de Metrología y sus reglas de firma).
UPDATE unidad SET tipo = 'LABORATORIO', nombre = 'Laboratorio de Metrología'
 WHERE codigo = 'SAM' AND (tipo IS DISTINCT FROM 'LABORATORIO' OR nombre <> 'Laboratorio de Metrología');

UPDATE unidad SET tipo = 'SECCION', nombre = 'Sección Abastecimiento'
 WHERE codigo = 'SAB' AND (tipo IS DISTINCT FROM 'SECCION' OR nombre <> 'Sección Abastecimiento');

UPDATE unidad SET activa = FALSE
 WHERE codigo IN (SELECT origen FROM _r0212_reemplazo) AND activa IS DISTINCT FROM FALSE;

UPDATE unidad SET descripcion = 'Inactiva desde el organigrama del IDIC del 02-12-2026. Se conserva por la historia (OT, firmas y asignaciones antiguas).'
 WHERE codigo IN (SELECT origen FROM _r0212_reemplazo)
   AND COALESCE(descripcion, '') NOT LIKE 'Inactiva desde el organigrama del IDIC del 02-12-2026%';

-- Si quedara alguna unidad colgando de una que se desactiva (datos cargados a
-- mano), pasa a la unidad que la reemplaza.
UPDATE unidad u SET padre_id = d.id
  FROM unidad o
  JOIN _r0212_reemplazo r ON r.origen = o.codigo
  JOIN unidad d ON d.codigo = r.destino AND d.tenant_id = o.tenant_id
 WHERE u.padre_id = o.id AND u.id <> d.id;

-- -----------------------------------------------------------------------------
-- 2. Asignaciones de las personas
-- -----------------------------------------------------------------------------
-- 2a. Ex jefes de sección del Químico: Jefe de Laboratorio en cada laboratorio
--     que tenían a cargo (una persona puede ser jefe de varios laboratorios).
--     Una subrogancia vigente se traspasa con su misma fecha de término.
INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, vigente_desde, vigente_hasta, reemplazo_de, motivo_reemplazo)
SELECT ur.usuario_id, jl.id, lab.id, now(), ur.vigente_hasta, ur.reemplazo_de, ur.motivo_reemplazo
  FROM usuario_rol ur
  JOIN rol r       ON r.id = ur.rol_id AND COALESCE(r.alias_de, r.codigo) = 'JEFE_SECCION'
  JOIN unidad s    ON s.id = ur.unidad_id
  JOIN _r0212_reparto m ON m.seccion = s.codigo
  JOIN unidad lab  ON lab.codigo = m.lab AND lab.tenant_id = s.tenant_id
  JOIN rol jl      ON jl.codigo = 'JEFE_LAB' AND jl.tenant_id = r.tenant_id
 WHERE ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
ON CONFLICT DO NOTHING;

-- 2b. Funciones globales que estaban en Finanzas o en la sección COM
--     (Facturación, Comercial…): siguen en la Sección Ventas.
INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, vigente_desde, vigente_hasta, reemplazo_de, motivo_reemplazo)
SELECT ur.usuario_id, ur.rol_id, svt.id, now(), ur.vigente_hasta, ur.reemplazo_de, ur.motivo_reemplazo
  FROM usuario_rol ur
  JOIN rol r    ON r.id = ur.rol_id AND r.alcance = 'GLOBAL'
  JOIN unidad o ON o.id = ur.unidad_id AND o.codigo IN ('DFZ', 'COM')
  JOIN unidad svt ON svt.codigo = 'SVT' AND svt.tenant_id = o.tenant_id
 WHERE ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
ON CONFLICT DO NOTHING;

-- 2c. SEO y SVM: el jefe del laboratorio es también el jefe de su sección.
INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, vigente_desde, vigente_hasta, reemplazo_de, motivo_reemplazo)
SELECT ur.usuario_id, js.id, sec.id, now(), ur.vigente_hasta, ur.reemplazo_de, ur.motivo_reemplazo
  FROM usuario_rol ur
  JOIN rol r    ON r.id = ur.rol_id AND COALESCE(r.alias_de, r.codigo) = 'JEFE_LAB'
  JOIN unidad l ON l.id = ur.unidad_id
  JOIN (VALUES ('SEO', 'SELO'), ('SVM', 'SVMI')) AS m(lab, seccion) ON m.lab = l.codigo
  JOIN unidad sec ON sec.codigo = m.seccion AND sec.tenant_id = l.tenant_id
  JOIN rol js   ON js.codigo = 'JEFE_SECCION' AND js.tenant_id = r.tenant_id
 WHERE ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
ON CONFLICT DO NOTHING;

INSERT INTO unidad_jefe (tenant_id, unidad_id, usuario_id, rol)
SELECT j.tenant_id, sec.id, j.usuario_id, 'titular'
  FROM unidad_jefe j
  JOIN unidad l ON l.id = j.unidad_id
  JOIN (VALUES ('SEO', 'SELO'), ('SVM', 'SVMI')) AS m(lab, seccion) ON m.lab = l.codigo
  JOIN unidad sec ON sec.codigo = m.seccion AND sec.tenant_id = l.tenant_id
 WHERE j.rol = 'titular'
   AND NOT EXISTS (SELECT 1 FROM unidad_jefe x WHERE x.unidad_id = sec.id AND x.rol = 'titular');

-- 2d. Regla general: toda asignación vigente en una unidad inactiva se cierra
--     (queda en el historial; no se borra).
UPDATE usuario_rol ur SET vigente_hasta = now()
  FROM unidad o
 WHERE o.id = ur.unidad_id AND o.codigo IN (SELECT origen FROM _r0212_reemplazo)
   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now());

-- 2e. Jefaturas (titular/subrogante) de las unidades inactivas: nadie dirige
--     ya esas unidades. Sin esto, la persona seguiría con perfil de Jefe de
--     Sección en Mi bandeja.
DELETE FROM unidad_jefe j
 USING unidad o
 WHERE o.id = j.unidad_id AND o.codigo IN (SELECT origen FROM _r0212_reemplazo);

-- -----------------------------------------------------------------------------
-- 3. Roles
-- -----------------------------------------------------------------------------
ALTER TABLE rol ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE;
COMMENT ON COLUMN rol.activo IS
  'FALSE = rol fuera del esquema vigente: no se ofrece ni se puede asignar. No se borra (asignaciones y reglas de firma antiguas).';

-- Roles que el esquema del IDIC no menciona y no tienen uso real.
UPDATE rol SET activo = FALSE
 WHERE codigo IN ('ANALISTA_SR', 'TECNICO', 'COBRANZA', 'CLIENTE', 'PLANIFICADOR_LAB', 'PRUEBA_CONSULTA_B')
   AND activo;

UPDATE usuario_rol ur SET vigente_hasta = now()
  FROM rol r
 WHERE r.id = ur.rol_id AND NOT r.activo
   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now());

-- RECEPCION, METROLOGO, OPERADOR_METROLOGIA, PERITO_SAEC y ASESOR_TECNICO
-- siguen activos: dependen de respuestas pendientes del IDIC.

-- Auditor único de solo lectura: el administrador lo acota a la unidad que se
-- quiere auditar (en la Dirección ve todo el IDIC).
UPDATE rol SET alcance = 'DESCENDENCIA', nombre = 'Auditor (solo lectura)',
       descripcion = 'Solo lectura de la unidad asignada y de todo lo que cuelga de ella. Asignado en la Dirección, ve todo el IDIC.'
 WHERE codigo = 'LECTOR' AND (alcance IS DISTINCT FROM 'DESCENDENCIA' OR nombre <> 'Auditor (solo lectura)');

-- Las asignaciones antiguas de LECTOR sin unidad pasan a la Dirección, para
-- que sigan viendo todo con el alcance nuevo.
UPDATE usuario_rol ur SET unidad_id = d.id
  FROM rol r, unidad d
 WHERE r.id = ur.rol_id AND r.codigo = 'LECTOR' AND ur.unidad_id IS NULL
   AND d.codigo = 'DIR' AND d.tenant_id = r.tenant_id
   AND NOT EXISTS (SELECT 1 FROM usuario_rol x WHERE x.usuario_id = ur.usuario_id AND x.rol_id = ur.rol_id AND x.unidad_id = d.id);

-- Accesos complementarios (se suman al rol base de la persona).
UPDATE rol SET nombre = 'Revisor (acceso complementario)',
       descripcion = 'Se suma a Analista: revisa los informes de su laboratorio, nunca los que capturó él mismo.'
 WHERE codigo = 'REVISOR' AND nombre <> 'Revisor (acceso complementario)';
UPDATE rol SET nombre = 'Facturación (acceso complementario)',
       descripcion = 'Se suma a Comercial: emite, anula y cobra facturas. La facturación ya no va en el rol Comercial.'
 WHERE codigo = 'FINANZAS' AND nombre <> 'Facturación (acceso complementario)';

-- Comercial cotiza y vende; factura solo quien tiene el acceso de Facturación.
DELETE FROM rol_permiso rp
 USING rol r, permiso p
 WHERE rp.rol_id = r.id AND rp.permiso_id = p.id
   AND r.codigo = 'COMERCIAL' AND p.codigo LIKE 'factura.%';

-- «Aprobaciones de abastecimiento»: no se crea. El LIMS no tiene un permiso de
-- aprobación propio de Abastecimiento (adquisicion.visar es el V°B° de la
-- jefatura del laboratorio y adquisicion.gestionar ya es de ABASTECIMIENTO).

-- -----------------------------------------------------------------------------
-- 4. Matriz de firmas
-- -----------------------------------------------------------------------------
-- 4a. Informe de ensayo del LME: la aprobación la hacía el Jefe de la Sección
--     Química, que ya no existe. Pasaría al Jefe de Laboratorio, que ya firma en
--     el paso 1, así que el paso se desactiva para que no firme dos veces.
UPDATE flujo_firma f SET activo = FALSE, updated_at = now()
  FROM unidad u
 WHERE u.id = f.unidad_id AND u.codigo = 'LME'
   AND f.tipo_documento = 'INFORME_ENSAYO' AND f.accion = 'APRUEBA' AND f.activo;

-- 4b. LNF sale de Metrología (SAM) y se quedaba sin reglas del certificado de
--     calibración: se le copian las de SAM.
INSERT INTO flujo_firma (tenant_id, tipo_documento, unidad_id, orden, accion, rol_id, nivel_unidad, unidad_destino_id,
                         obligatorio, activo, descripcion, rol_alternativo_id, nivel_unidad_alternativo, alternativo_configurado_at)
SELECT f.tenant_id, f.tipo_documento, lnf.id, f.orden, f.accion, f.rol_id, f.nivel_unidad, f.unidad_destino_id,
       f.obligatorio, f.activo, f.descripcion, f.rol_alternativo_id, f.nivel_unidad_alternativo, f.alternativo_configurado_at
  FROM flujo_firma f
  JOIN unidad sam ON sam.id = f.unidad_id AND sam.codigo = 'SAM'
  JOIN unidad lnf ON lnf.codigo = 'LNF' AND lnf.tenant_id = sam.tenant_id
 WHERE f.tipo_documento = 'CERTIFICADO_CALIBRACION'
   AND NOT EXISTS (SELECT 1 FROM flujo_firma x WHERE x.unidad_id = lnf.id AND x.tipo_documento = 'CERTIFICADO_CALIBRACION');

-- 4c. Cotización: el Jefe de Ventas revisa antes de la firma del Jefe del
--     Departamento Comercial. Se inserta como paso 2 de la regla general y los
--     pasos siguientes bajan un lugar (el resolver ordena por «orden»).
DO $$
DECLARE
  t RECORD;
BEGIN
  FOR t IN
    SELECT DISTINCT f.tenant_id, svt.id AS svt_id, js.id AS js_id
      FROM flujo_firma f
      JOIN unidad svt ON svt.codigo = 'SVT' AND svt.tenant_id = f.tenant_id
      JOIN rol js ON js.codigo = 'JEFE_SECCION' AND js.tenant_id = f.tenant_id
     WHERE f.tipo_documento = 'COTIZACION' AND f.unidad_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM flujo_firma x
                        WHERE x.tenant_id = f.tenant_id AND x.tipo_documento = 'COTIZACION'
                          AND x.unidad_id IS NULL AND x.accion = 'REVISA')
  LOOP
    UPDATE flujo_firma SET orden = orden + 1, updated_at = now()
     WHERE tenant_id = t.tenant_id AND tipo_documento = 'COTIZACION' AND unidad_id IS NULL AND orden >= 2;
    INSERT INTO flujo_firma (tenant_id, tipo_documento, unidad_id, orden, accion, rol_id, nivel_unidad, unidad_destino_id,
                             obligatorio, activo, descripcion)
    VALUES (t.tenant_id, 'COTIZACION', NULL, 2, 'REVISA', t.js_id, 'FIJA', t.svt_id, TRUE, TRUE,
            'Revisa el Jefe de la Sección Ventas antes de la firma del Jefe del Departamento Comercial (esquema IDIC 02-12-2026).');
  END LOOP;
END $$;

-- 4d. Reglas propias de una sección del Químico que desaparece: cada
--     laboratorio que tenía a cargo recibe una copia (si no tiene ya reglas de
--     ese documento) y las de la sección quedan inactivas.
INSERT INTO flujo_firma (tenant_id, tipo_documento, unidad_id, orden, accion, rol_id, nivel_unidad, unidad_destino_id,
                         obligatorio, activo, descripcion, rol_alternativo_id, nivel_unidad_alternativo, alternativo_configurado_at)
SELECT f.tenant_id, f.tipo_documento, lab.id, f.orden, f.accion, f.rol_id,
       CASE WHEN f.nivel_unidad = 'SECCION' THEN 'MISMA' ELSE f.nivel_unidad END,
       f.unidad_destino_id, f.obligatorio, f.activo, f.descripcion, f.rol_alternativo_id,
       CASE WHEN f.nivel_unidad_alternativo = 'SECCION' THEN 'MISMA' ELSE f.nivel_unidad_alternativo END,
       f.alternativo_configurado_at
  FROM flujo_firma f
  JOIN unidad s ON s.id = f.unidad_id
  JOIN _r0212_reparto m ON m.seccion = s.codigo
  JOIN unidad lab ON lab.codigo = m.lab AND lab.tenant_id = s.tenant_id
 WHERE f.activo
   AND NOT EXISTS (SELECT 1 FROM flujo_firma x WHERE x.unidad_id = lab.id AND x.tipo_documento = f.tipo_documento);

UPDATE flujo_firma f SET activo = FALSE, updated_at = now()
  FROM unidad o
 WHERE o.id = f.unidad_id AND o.codigo IN (SELECT origen FROM _r0212_reemplazo) AND f.activo;

-- -----------------------------------------------------------------------------
-- 5. Referencias a las unidades que se mueven o se desactivan
-- -----------------------------------------------------------------------------
-- 5a. Numeración de documentos: la regla de la sección pasa a cada
--     laboratorio (el formato usa {LAB}, así que vale igual) y la de la
--     sección queda inactiva. Con el árbol nuevo ya no la heredarían.
INSERT INTO numeracion_documento (tenant_id, unidad_id, tipo_documento, formato, reinicio, correlativo_por_unidad,
                                  por_confirmar, fuente, activo)
SELECT n.tenant_id, lab.id, n.tipo_documento, n.formato, n.reinicio, n.correlativo_por_unidad, n.por_confirmar,
       left(COALESCE(n.fuente || ' · ', '') || 'Copiada de ' || s.codigo || ' (organigrama 02-12-2026).', 1000), TRUE
  FROM numeracion_documento n
  JOIN unidad s ON s.id = n.unidad_id
  JOIN _r0212_reparto m ON m.seccion = s.codigo
  JOIN unidad lab ON lab.codigo = m.lab AND lab.tenant_id = s.tenant_id
 WHERE n.activo
   AND NOT EXISTS (SELECT 1 FROM numeracion_documento x
                    WHERE x.tenant_id = n.tenant_id AND x.unidad_id = lab.id AND x.activo
                      AND COALESCE(x.tipo_documento, '*') = COALESCE(n.tipo_documento, '*'));

UPDATE numeracion_documento n SET activo = FALSE, updated_at = now()
  FROM unidad o
 WHERE o.id = n.unidad_id AND o.codigo IN (SELECT origen FROM _r0212_reemplazo) AND n.activo;

-- 5b. Cobertura documental (informe por OT, por laboratorio…): igual que la
--     numeración. Es configuración sin historia: la fila de la sección se quita.
INSERT INTO documento_cobertura_unidad (tenant_id, unidad_id, cobertura, por_confirmar, fuente)
SELECT d.tenant_id, lab.id, d.cobertura, d.por_confirmar,
       left(COALESCE(d.fuente || ' · ', '') || 'Copiada de ' || s.codigo || ' (organigrama 02-12-2026).', 1000)
  FROM documento_cobertura_unidad d
  JOIN unidad s ON s.id = d.unidad_id
  JOIN _r0212_reparto m ON m.seccion = s.codigo
  JOIN unidad lab ON lab.codigo = m.lab AND lab.tenant_id = s.tenant_id
ON CONFLICT (tenant_id, unidad_id) DO NOTHING;

DELETE FROM documento_cobertura_unidad d
 USING unidad o
 WHERE o.id = d.unidad_id AND o.codigo IN (SELECT origen FROM _r0212_reemplazo);

-- 5c. Datos maestros que apuntan a una unidad inactiva: pasan a la unidad que
--     la reemplaza (Químico → DQO; Finanzas y COM → DCO). La lista de precios
--     2026 trae 79 ítems del centro CDOSECALI asociados a la Sección Alimentos:
--     no dicen de qué laboratorio son, así que quedan en el Departamento Químico.
DO $$
DECLARE
  c RECORD;
  n BIGINT;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('lista_precio_item',            'unidad_id'),
      ('centro_costo',                 'unidad_id'),
      ('equipo',                       'unidad_id'),
      ('bodega',                       'unidad_id'),
      ('ubicacion',                    'unidad_id'),
      ('doc_carpeta',                  'unidad_id'),
      ('agenda_recurso',               'unidad_id'),
      ('instrumento_perfil',           'unidad_id'),
      ('metodo',                       'unidad_responsable'),
      ('programa_mantencion',          'unidad_id'),
      ('acreditacion',                 'unidad_id'),
      ('especificacion_tecnica_punto', 'laboratorio_id'),
      ('flujo_def',                    'unidad_id'),
      ('codigo_documento',             'unidad_id'),
      ('seccion',                      'unidad_id')
    ) AS x(tabla, columna)
  LOOP
    CONTINUE WHEN to_regclass(c.tabla) IS NULL;
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                               WHERE table_schema = 'public' AND table_name = c.tabla AND column_name = c.columna);
    EXECUTE format(
      'UPDATE %I t SET %I = d.id
         FROM unidad o
         JOIN _r0212_reemplazo r ON r.origen = o.codigo
         JOIN unidad d ON d.codigo = r.destino AND d.tenant_id = o.tenant_id
        WHERE t.%I = o.id', c.tabla, c.columna, c.columna);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN RAISE NOTICE 'align_roles_0212: % fila(s) de %.% pasan a la unidad que reemplaza a la inactiva', n, c.tabla, c.columna; END IF;
  END LOOP;
END $$;

-- 5d. Registros históricos (OT, certificados, calibraciones, oficios,
--     solicitudes, encuestas, BPCH, SAEC, agenda, programación, tokens de
--     integración…): NO se tocan. Conservan la unidad con la que se hicieron;
--     las unidades inactivas siguen colgando de su departamento, así que su
--     jefe los sigue viendo. Solo se informa cuántos hay. Los tokens de
--     integración, si los hubiera, se revisan a mano (cambiar su unidad cambia
--     lo que ve la cuenta de servicio).
DO $$
DECLARE
  c RECORD;
  n BIGINT;
BEGIN
  FOR c IN
    SELECT cl.relname AS tabla, a.attname AS columna
      FROM pg_constraint k
      JOIN pg_class cl ON cl.oid = k.conrelid
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
     WHERE k.contype = 'f' AND k.confrelid = 'unidad'::regclass
       AND cl.relname NOT IN ('unidad', 'usuario_rol', 'unidad_jefe', 'flujo_firma', 'numeracion_documento',
                              'documento_cobertura_unidad', 'lista_precio_item', 'centro_costo', 'equipo', 'bodega',
                              'ubicacion', 'doc_carpeta', 'agenda_recurso', 'instrumento_perfil', 'metodo',
                              'programa_mantencion', 'acreditacion', 'especificacion_tecnica_punto', 'flujo_def',
                              'codigo_documento', 'seccion')
  LOOP
    EXECUTE format('SELECT count(*) FROM %I t JOIN unidad o ON o.id = t.%I WHERE o.codigo IN (SELECT origen FROM _r0212_reemplazo)',
                   c.tabla, c.columna) INTO n;
    IF n > 0 THEN RAISE NOTICE 'align_roles_0212: % registro(s) históricos de %.% quedan en una unidad inactiva (no se tocan)', n, c.tabla, c.columna; END IF;
  END LOOP;
END $$;

-- Versiones de la matriz de firmas (§4.5.2): deja registrada la versión que
-- resulta de este cambio. En una instalación nueva lo repite
-- align_cierre_permisos.sql; en una actualización ese fichero no se reaplica.
DO $$
BEGIN
  IF to_regprocedure('fn_circuito_sincronizar()') IS NOT NULL THEN
    PERFORM fn_circuito_sincronizar();
  END IF;
END $$;

COMMIT;
