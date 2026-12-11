-- =============================================================================
-- align_correcciones_manuales_1012.sql · Correcciones del recorrido de manuales v6 · Aiuken
-- -----------------------------------------------------------------------------
-- PARTE GENERAL: vale para producción y para cualquier instalación.
--
-- Idempotente: se puede ejecutar varias veces. No borra datos.
-- Va al final de ORDEN_SQL.txt, después de align_internaciones_1012.sql.
-- Requiere align_usuarios_plantilla_1012.sql (usuario.es_plantilla) y
-- align_jefe_ventas_1012.sql (rol JEFE_VENTAS).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- COM-11 / TR-01 · Usuario plantilla del rol Jefe de Ventas (Sección Ventas, SVT)
-- Mismas reglas que align_usuarios_plantilla_1012.sql: sin contraseña, estado
-- 'plantilla', origen LOCAL por defecto; si ya existe una persona real con ese
-- nombre de usuario, se respeta y no se crea.
-- -----------------------------------------------------------------------------
INSERT INTO usuario (tenant_id, username, nombre_completo, cargo, password_hash, estado,
                     es_plantilla, es_demo, debe_cambiar_password, totp_activo)
SELECT t.id, 'plantilla.jefe.ventas', 'PLANTILLA · Jefe de Ventas',
       'Perfil de ejemplo para copiar accesos (no es una persona)', NULL, 'plantilla',
       true, false, false, false
  FROM tenant t
 WHERE t.codigo = 'IDIC'
ON CONFLICT (tenant_id, username) DO NOTHING;

INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, vigente_desde, vigente_hasta)
SELECT us.id, r.id, un.id, now(), NULL
  FROM usuario us
  JOIN rol r ON r.tenant_id = us.tenant_id AND r.codigo = 'JEFE_VENTAS' AND r.activo IS NOT FALSE
  JOIN unidad un ON un.tenant_id = us.tenant_id AND un.codigo = 'SVT' AND un.activa
 WHERE us.username::text = 'plantilla.jefe.ventas' AND us.es_plantilla
   AND NOT EXISTS (SELECT 1 FROM usuario_rol x
                    WHERE x.usuario_id = us.id AND x.rol_id = r.id AND x.unidad_id = un.id);

-- -----------------------------------------------------------------------------
-- COM-02 · OT nacida de una aceptación: el documento con que aceptó el cliente
-- (O/C, OPI, resolución, oficio…) queda como «Documento de respaldo» del encargo
-- cuando este aún no tiene uno. Desde ahora lo hace la API al crear la OT; aquí
-- se completan las OT ya creadas.
-- -----------------------------------------------------------------------------
UPDATE ot_encargo e
   SET doc_respaldo_tipo = CASE c.aceptacion_tipo
         WHEN 'OC' THEN 'Orden de compra' WHEN 'OPI_RESOLUCION' THEN 'OPI' WHEN 'RESOLUCION' THEN 'Resolución'
         WHEN 'OFICIO' THEN 'Oficio' WHEN 'CORREO' THEN 'Aprobación por correo' WHEN 'PAGO_ADELANTADO' THEN 'Comprobante de pago'
         ELSE 'Documento de aceptación' END,
       doc_respaldo_numero = LEFT(NULLIF(btrim(c.aceptacion_numero), ''), 60),
       doc_respaldo_fecha = COALESCE(e.doc_respaldo_fecha, c.aceptacion_fecha)
  FROM orden_trabajo o
  JOIN cotizacion c ON c.id = o.cotizacion_id
 WHERE e.ot_id = o.id
   AND COALESCE(btrim(e.doc_respaldo_tipo), '') = '' AND COALESCE(btrim(e.doc_respaldo_numero), '') = ''
   AND COALESCE(btrim(c.aceptacion_numero), '') <> ''
   AND c.aceptacion_tipo IS DISTINCT FROM 'DISPOSICION_DIRECTOR';

-- -----------------------------------------------------------------------------
-- D11-S04 / BPA-06 · Catálogo: rangos «0 – 0» en magnitudes medidas.
-- En el catálogo heredado, 0–0 en una magnitud con unidad (g/cc, m/s, mm, bar,
-- s, %…) y en la tensión del disparador (métodos 1202 y 10733) no es un
-- requisito real: es «sin dato». Daba «No cumple» y abría re-análisis. Queda
-- vacío hasta que el IDIC informe el rango. NO se toca el 0–0 de las
-- observaciones (Obs.): ahí significa «0 defectos» y es la regla de captura.
-- Solo resultados aún sin capturar; lo ya capturado conserva su historia.
-- -----------------------------------------------------------------------------
CREATE TEMP TABLE _unidad_medida (u text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO _unidad_medida VALUES
  ('g/cc'), ('gr/cc'), ('m/s'), ('mm'), ('bar'), ('s'), ('s/m'), ('seg.'), ('%'), ('micrones'),
  ('j/gr'), ('horas'), ('gr/m'), ('kg');

CREATE TEMP TABLE _analito_sin_rango ON COMMIT DROP AS
SELECT a.id
  FROM cat_analito a
  JOIN cat_metodo m ON m.id = a.metodo_id
 WHERE m.codigo IN ('1202', '10733')
    OR lower(btrim(COALESCE(a.unidad, ''))) IN (SELECT u FROM _unidad_medida)
    OR EXISTS (SELECT 1 FROM cat_especificacion e
                WHERE e.analito_id = a.id AND btrim(e.limite_inf) = '0' AND btrim(e.limite_sup) = '0'
                  AND lower(btrim(COALESCE(e.unidad, ''))) IN (SELECT u FROM _unidad_medida));

UPDATE cat_analito a
   SET rango_min = NULL, rango_max = NULL,
       rango_nominal = CASE WHEN btrim(COALESCE(a.rango_nominal, '')) = '0' THEN NULL ELSE a.rango_nominal END
 WHERE a.id IN (SELECT id FROM _analito_sin_rango)
   AND btrim(a.rango_min) = '0' AND btrim(a.rango_max) = '0';

UPDATE cat_especificacion e
   SET limite_inf = NULL, limite_sup = NULL,
       nominal = CASE WHEN btrim(COALESCE(e.nominal, '')) = '0' THEN NULL ELSE e.nominal END
 WHERE e.analito_id IN (SELECT id FROM _analito_sin_rango)
   AND btrim(e.limite_inf) = '0' AND btrim(e.limite_sup) = '0';

UPDATE resultado r
   SET limite_inf = NULL, limite_sup = NULL
 WHERE r.deleted_at IS NULL AND r.estado = 'pendiente'
   AND r.cat_analito_id IN (SELECT id FROM _analito_sin_rango)
   AND btrim(r.limite_inf) = '0' AND btrim(r.limite_sup) = '0';

-- BPA-06 · Tilde errónea «detonacíon» en el nombre visible del analito (el
-- código no se cambia: lo usan las cargas del catálogo como llave).
UPDATE cat_analito SET nombre = replace(nombre, 'detonacíon', 'detonación')
 WHERE nombre LIKE '%detonacíon%';

-- -----------------------------------------------------------------------------
-- Plantillas corregidas por el recorrido: nueva versión VIGENTE (la anterior
-- queda RETIRADA; lo ya emitido conserva su versión). Solo si la vigente aún
-- tiene el texto antiguo; idempotente por la marca [manuales-1012] + repid.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.version_con_cambios(p_repid text, p_de text[], p_a text[], p_motivo text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  marca CONSTANT text := '[manuales-1012]';
  r record;
  cuerpo text;
  nueva uuid;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT p.id, p.tenant_id, v.id AS vigente_id, v.cuerpo_html, v.config_informe
      FROM plantilla_informe p
      JOIN plantilla_informe_version v ON v.plantilla_id = p.id AND v.estado = 'VIGENTE'
     WHERE p.repid = p_repid AND p.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM plantilla_informe_version x WHERE x.plantilla_id = p.id AND x.motivo LIKE p_motivo || '%' || marca || '%')
  LOOP
    cuerpo := r.cuerpo_html;
    FOR k IN 1 .. array_length(p_de, 1) LOOP
      cuerpo := replace(cuerpo, p_de[k], p_a[k]);
    END LOOP;
    CONTINUE WHEN cuerpo = r.cuerpo_html;  -- ya corregida (instalación nueva) o editada a mano
    UPDATE plantilla_informe_version SET estado = 'RETIRADA', retirado_en = now() WHERE id = r.vigente_id;
    INSERT INTO plantilla_informe_version
      (tenant_id, plantilla_id, numero, cuerpo_html, config_informe, estado, motivo, origen, basada_en_id, aprobado_en)
    VALUES (r.tenant_id, r.id,
            (SELECT COALESCE(MAX(numero), 0) + 1 FROM plantilla_informe_version WHERE plantilla_id = r.id),
            cuerpo, r.config_informe, 'VIGENTE', p_motivo || ' ' || marca, 'script', r.vigente_id, now())
    RETURNING id INTO nueva;
    UPDATE plantilla_informe p SET cuerpo_html = v.cuerpo_html, config_informe = v.config_informe
      FROM plantilla_informe_version v WHERE v.id = nueva AND p.id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- BPCHB-04 · Informe de rechazo 06-01 (BPCH-RECH) de una OT directa: «2.
-- Resolución» y «d) Alcance» salían vacíos y «b) O/T o Resolución» con el
-- separador colgando.
SELECT pg_temp.version_con_cambios('BPCH-RECH',
  ARRAY['<td colspan="3">{{ot.codigo}} &middot; {{ot.numeroLey}}</td>',
        '<tr><th>d) Alcance</th><td colspan="3">{{ot.descripcionTrabajo}}</td></tr>',
        E'<h2>2. Resolución</h2>\n<p>{{ot.numeroLey}}</p>'],
  ARRAY['<td colspan="3">{{ot.codigo}}{{#si ot.numeroLey}} &middot; {{ot.numeroLey}}{{/si}}</td>',
        '<tr><th>d) Alcance</th><td colspan="3">{{#si ot.descripcionTrabajo}}{{ot.descripcionTrabajo}}{{/si}}{{#no ot.descripcionTrabajo}}No aplica.{{/no}}</td></tr>',
        E'<h2>2. Resolución</h2>\n{{#si ot.numeroLey}}<p>{{ot.numeroLey}}</p>{{/si}}\n{{#no ot.numeroLey}}<p>No aplica: OT directa, sin resolución de la DGMN.</p>{{/no}}'],
  'Recorrido de manuales v6 (BPCHB-04): «No aplica» en Resolución y Alcance de una OT directa.');

-- MET-01 · Certificado de medición (LEM-CMED) y boletín (LEM-BOL) del LEM:
-- «Temperatura / HR» imprimía la temperatura de RECEPCIÓN de la muestra; ahora
-- la temperatura y la humedad de la medición registradas en los resultados.
SELECT pg_temp.version_con_cambios(r,
  ARRAY['<td>{{antecedentes.temperatura}}</td>'],
  ARRAY['<td>{{antecedentes.condiciones}}</td>'],
  'Recorrido de manuales v6 (MET-01): condiciones de la medición tomadas de los resultados.')
  FROM unnest(ARRAY['LEM-CMED', 'LEM-BOL']) r;

-- BPA-06 · «Velocidad de detonación (nn)» sin unidad: la magnitud se informa
-- siempre en m/s (como las otras 877 filas del mismo ensayo). Solo donde falta.
UPDATE resultado r SET unidad = 'm/s'
  FROM cat_analito a
 WHERE r.cat_analito_id = a.id AND r.deleted_at IS NULL AND r.estado = 'pendiente'
   AND COALESCE(btrim(r.unidad), '') = ''
   AND a.nombre ILIKE 'velocidad de detonaci%' AND COALESCE(btrim(a.unidad), '') = '';
UPDATE cat_analito SET unidad = 'm/s'
 WHERE nombre ILIKE 'velocidad de detonaci%' AND COALESCE(btrim(unidad), '') = '';

-- VD-03 · Errata en el nombre de la plantilla IVC («Verifcación»).
UPDATE plantilla_informe SET nombre = replace(nombre, 'Verifcación', 'Verificación')
 WHERE nombre LIKE '%Verifcación%';

-- VD-04 · «Determinacion» sin tilde en el nombre visible de los métodos del
-- catálogo (el código no cambia).
UPDATE cat_metodo SET nombre = regexp_replace(nombre, '(^|\W)Determinacion(\W|$)', '\1Determinación\2', 'g')
 WHERE nombre ~ '(^|\W)Determinacion(\W|$)';

-- Decisión del usuario (11-12-2026) · excepción a la batería del BPCH: también el
-- Jefe de sucursal (JEFE_LAB asignado a la sucursal). El servidor exige que la
-- unidad de la OT o del expediente esté en el alcance del rol (bpch/comun/bateria.ts).
INSERT INTO rol_permiso (rol_id, permiso_id)
SELECT r.id, p.id FROM rol r JOIN permiso p ON p.codigo = 'bpch.bateria.excepcion'
 WHERE r.codigo = 'JEFE_LAB'
ON CONFLICT DO NOTHING;

-- Decisión del usuario (11-12-2026) · numeración de cotizaciones: mientras
-- convivan el Sistema Comercial y el LIMS, el LIMS numera desde «AAAA-50000».
-- Solo el contador de cotizaciones (cotizacion_correlativo) del año en curso; si
-- ya va en 49999 o más, no se toca. No afecta a OT ni a otros documentos.
INSERT INTO cotizacion_correlativo (tenant_id, serie, ultimo)
SELECT t.id, to_char(now() AT TIME ZONE 'America/Santiago', 'YYYY'), 49999 FROM tenant t
ON CONFLICT (tenant_id, serie)
DO UPDATE SET ultimo = 49999, updated_at = now()
 WHERE cotizacion_correlativo.ultimo < 49999;

COMMIT;
