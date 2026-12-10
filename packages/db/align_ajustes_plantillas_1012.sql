-- =============================================================================
-- LIMS IDIC · Ajustes a los formatos originales del IDIC (10-12-2026) · Aiuken
-- =============================================================================
-- Decisiones del 10-12-2026 sobre las plantillas de align_originales_idic_1012.sql:
--
--   LEM-CMED  Certificado de medición del LEM (LEM-PG01-IT03-Anexo05): la
--             incertidumbre pasa a ser ELEGIBLE. El formato de la plantilla
--             trae la columna apagada (columnaIncertidumbre = false, el LEM
--             emite sin incertidumbre) y quien emite puede activarla; si la
--             activa, bajo la tabla de resultados sale la nota de la
--             incertidumbre expandida (k = 2, ~95 %).
--   SCCID     Reporte de incumplimiento BPCH (IDIC-PG09-Anexo06-02 Rev01): el
--   SCCIN     formulario tiene TRES espacios de firma: Jefe de la Sección
--             Certificación de la Conformidad y Jefe de la Sucursal o
--             Delegación en la misma fila, y el Subdirector del Banco de
--             Pruebas de Chile centrado debajo. Solo firma el Jefe de Sucursal
--             (el circuito no cambia: una firma obligatoria); los otros dos
--             quedan en blanco, como en el reporte real. La tabla de producto
--             se conserva (Producto / Lote / Cantidad / Informe).
--
-- Cómo cambia una plantilla (igual que align_originales_idic_1012.sql): la
-- versión VIGENTE pasa a RETIRADA y se crea una versión nueva VIGENTE (origen
-- «script», aprobada al aplicar) con la marca [ajustes-1012] en el motivo. La
-- versión nueva parte del cuerpo de la VIGENTE y solo cambia el trozo indicado:
-- si ese trozo ya no está (la plantilla se editó en pantalla), no se toca y se
-- avisa con un NOTICE. Si la plantilla ya tiene una versión con la marca, no se
-- toca: el fichero se puede aplicar varias veces y no pisa lo que se edite
-- después en pantalla. Volver atrás: Plantillas › Versiones › restaurar.
--
-- Sin datos reales. General: se aplica en demo, sin-demo y producción.
-- =============================================================================

BEGIN;

-- Todas las plantillas con su versión VIGENTE antes de crear las nuevas.
SELECT plantilla_sincronizar_versiones();

-- ------------------------------------------------------------- función ---
CREATE OR REPLACE FUNCTION fn_plantilla_version_ajuste_1012(
  p_repid text, p_tipo text, p_patron text, p_reemplazo text, p_config jsonb, p_motivo text
) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  marca CONSTANT text := '[ajustes-1012]';
  n integer := 0;
  r record;
  base text;
  config_base jsonb;
  nueva uuid;
BEGIN
  FOR r IN
    SELECT p.id, p.tenant_id, p.repid, p.cuerpo_html AS cuerpo_p, p.config_informe AS config_p,
           v.id AS vigente_id, v.cuerpo_html AS cuerpo_v, v.config_informe AS config_v
      FROM plantilla_informe p
      LEFT JOIN plantilla_informe_version v ON v.plantilla_id = p.id AND v.estado = 'VIGENTE'
     WHERE p.repid = p_repid AND p.tipo = p_tipo AND p.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM plantilla_informe_version x WHERE x.plantilla_id = p.id AND x.motivo LIKE '%' || marca || '%')
  LOOP
    base := COALESCE(CASE WHEN r.vigente_id IS NOT NULL THEN r.cuerpo_v ELSE r.cuerpo_p END, '');
    config_base := CASE WHEN r.vigente_id IS NOT NULL THEN r.config_v ELSE r.config_p END;
    IF base !~ p_patron THEN
      RAISE NOTICE 'Plantilla % (%): la versión vigente no tiene el formato esperado (¿editada en pantalla?); no se cambia.', r.repid, r.id;
      CONTINUE;
    END IF;
    IF r.vigente_id IS NOT NULL THEN
      UPDATE plantilla_informe_version SET estado = 'RETIRADA', retirado_en = now() WHERE id = r.vigente_id;
    END IF;
    INSERT INTO plantilla_informe_version
      (tenant_id, plantilla_id, numero, cuerpo_html, config_informe, estado, motivo, origen, basada_en_id, aprobado_en)
    VALUES (r.tenant_id, r.id,
            (SELECT COALESCE(MAX(numero), 0) + 1 FROM plantilla_informe_version WHERE plantilla_id = r.id),
            regexp_replace(base, p_patron, p_reemplazo),
            CASE WHEN p_config IS NULL THEN config_base ELSE COALESCE(config_base, '{}'::jsonb) || p_config END,
            'VIGENTE', p_motivo || ' ' || marca, 'script', r.vigente_id, now())
    RETURNING id INTO nueva;
    -- Espejo de la vigente (lo que comprueba plantilla_sincronizar_versiones).
    UPDATE plantilla_informe p
       SET cuerpo_html = v.cuerpo_html, config_informe = v.config_informe
      FROM plantilla_informe_version v
     WHERE v.id = nueva AND p.id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION fn_plantilla_version_ajuste_1012(text, text, text, text, jsonb, text) IS
  'Ajustes 10-12-2026: nueva versión VIGENTE a partir de la vigente, cambiando el trozo que coincide con el patrón. Idempotente por la marca [ajustes-1012]; no toca una vigente sin el trozo.';

-- --------------------------------------------- LEM-CMED · incertidumbre ---
-- La nota va justo bajo la tabla de resultados y solo si la columna está activa en el documento.
SELECT fn_plantilla_version_ajuste_1012(
  'LEM-CMED', 'CERTIFICADO',
  $p$\{\{tabla_resultados\}\}$p$,
  $r$\&
{{#si informe.incertidumbre}}<p class="nota">La incertidumbre informada es la incertidumbre expandida, calculada con un factor de cobertura k = 2, que corresponde a un nivel de confianza de aproximadamente 95 %.</p>{{/si}}$r$,
  '{"columnaIncertidumbre": false}'::jsonb,
  'Certificado de medición del LEM: incertidumbre elegible al emitir (apagada por defecto) y nota k = 2 cuando se incluye (decisión del 10-12-2026).'
);

-- ------------------------------- SCCID / SCCIN · tres espacios de firma ---
SELECT fn_plantilla_version_ajuste_1012(
  r, 'I.TECNICO',
  $p$<div class="firmas">\s*<div class="firma"><span class="linea"></span>Jefe de la Sucursal o Delegación &middot; Banco de Pruebas de Chile</div>\s*</div>$p$,
  $r$<div class="firmas firmas-anexo">
  <div class="firma"><span class="linea"></span>Jefe de la Sección Certificación de la Conformidad &middot; Banco de Pruebas de Chile</div>
  <div class="firma firma-circuito"><span class="linea"></span>Jefe de la Sucursal o Delegación ({{unidad.nombre}}) &middot; Banco de Pruebas de Chile</div>
</div>
<div class="firmas firmas-anexo">
  <div class="firma firma-centro"><span class="linea"></span>Subdirector del Banco de Pruebas de Chile</div>
</div>$r$,
  NULL,
  'IDIC-PG09-Anexo06-02 Rev01 con sus tres espacios de firma; firma electrónicamente solo el Jefe de la Sucursal o Delegación (decisión del 10-12-2026).'
)
  FROM unnest(ARRAY['SCCID', 'SCCIN']) r;

COMMIT;
