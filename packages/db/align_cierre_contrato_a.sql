-- =============================================================================
-- LIMS IDIC · Cierre de brechas del contrato (A) · idempotente · Aiuken
-- =============================================================================

-- §4.2.5 · «Paneles de ensayo» se recorre en el servidor (decenas de miles de
-- filas): el índice sigue el orden de la pantalla (orden, id) y da cada página
-- sin ordenar la tabla entera.
CREATE INDEX IF NOT EXISTS idx_cat_panel_orden ON cat_panel(tenant_id, orden, id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cat_panel_ensayo ON cat_panel(ensayo_id) WHERE deleted_at IS NULL;

-- §4.3.3 · la foto del método incluye las fórmulas de sus analitos
-- ({código: fórmula}), el redondeo, las condiciones ambientales y las reglas de
-- repetibilidad: cambiarlas (en pantalla o desde Excel) crea revisión.
CREATE OR REPLACE FUNCTION fn_cat_metodo_foto(p_id UUID) RETURNS JSONB
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
           'codigo', m.codigo,
           'nombre', m.nombre,
           'ensayo', CASE WHEN e.id IS NULL THEN NULL ELSE e.codigo || ' · ' || e.nombre END,
           'norma', m.norma,
           'instrumento', m.instrumento,
           'version', m.version,
           'servgrp', m.servgrp,
           'factorOperacion', m.factor_operacion,
           'factorValor', m.factor_valor,
           'factorDescripcion', m.factor_descripcion,
           'equipoRequerido', m.equipo_requerido,
           'qcRequerido', m.qc_requerido,
           'qcTipos', to_jsonb(m.qc_tipos),
           'qcCriterios', m.qc_criterios,
           'margenAdvertenciaPct', m.margen_advertencia_pct,
           'activo', m.activo,
           'decimalesResultado', m.decimales_resultado,
           'condicionesAmbientales', m.condiciones_ambientales,
           'reglasCaptura', m.reglas_captura,
           'formulas', COALESCE((SELECT jsonb_object_agg(a.codigo, a.formula)
                                   FROM cat_analito a
                                  WHERE a.metodo_id = m.id AND a.deleted_at IS NULL
                                    AND NULLIF(btrim(a.formula), '') IS NOT NULL), '{}'::jsonb))
    FROM cat_metodo m LEFT JOIN cat_ensayo e ON e.id = m.ensayo_id
   WHERE m.id = p_id
$$;
