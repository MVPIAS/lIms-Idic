-- =============================================================================
-- align_cierre_contrato.sql · Brechas halladas al recorrer la guía del contrato
-- LIMS IDIC (Aiuken)
-- -----------------------------------------------------------------------------
-- ADITIVO e IDEMPOTENTE: una pasada deja la misma base que dos. Va ANTES de
-- align_cierre_permisos.sql y DESPUÉS de align_fallos_v5.sql. No crea permisos.
--
--   1. §4.5.2 · Feriados y plazos de la OT en días hábiles.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Feriados y días hábiles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS feriado (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenant(id),
  fecha           DATE NOT NULL,
  nombre          VARCHAR(120) NOT NULL,
  activo          BOOLEAN NOT NULL DEFAULT TRUE,
  actualizado_por UUID REFERENCES usuario(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT feriado_tenant_fecha UNIQUE (tenant_id, fecha)
);
COMMENT ON TABLE feriado IS
  'Días que no cuentan como hábiles. Se mantienen en Administración › Parámetros del sistema › Feriados (no se borran: se desactivan).';

-- Feriados nacionales de Chile 2026 y 2027. Los trasladables siguen la ley 19.668
-- (29-06 y 12-10: en 2026 caen lunes; en 2027, martes → lunes anterior) y la ley
-- 20.299 (31-10: sábado en 2026 y domingo en 2027, no se mueve). Los feriados que
-- se agreguen por ley (elecciones, regionales) se cargan en la pantalla.
INSERT INTO feriado (tenant_id, fecha, nombre)
SELECT t.id, v.fecha::date, v.nombre
  FROM tenant t
 CROSS JOIN (VALUES
  ('2026-01-01', 'Año Nuevo'),
  ('2026-04-03', 'Viernes Santo'),
  ('2026-04-04', 'Sábado Santo'),
  ('2026-05-01', 'Día Nacional del Trabajo'),
  ('2026-05-21', 'Día de las Glorias Navales'),
  ('2026-06-21', 'Día Nacional de los Pueblos Indígenas'),
  ('2026-06-29', 'San Pedro y San Pablo'),
  ('2026-07-16', 'Virgen del Carmen'),
  ('2026-08-15', 'Asunción de la Virgen'),
  ('2026-09-18', 'Independencia Nacional'),
  ('2026-09-19', 'Día de las Glorias del Ejército'),
  ('2026-10-12', 'Encuentro de Dos Mundos'),
  ('2026-10-31', 'Día de las Iglesias Evangélicas y Protestantes'),
  ('2026-11-01', 'Día de Todos los Santos'),
  ('2026-12-08', 'Inmaculada Concepción'),
  ('2026-12-25', 'Navidad'),
  ('2027-01-01', 'Año Nuevo'),
  ('2027-03-26', 'Viernes Santo'),
  ('2027-03-27', 'Sábado Santo'),
  ('2027-05-01', 'Día Nacional del Trabajo'),
  ('2027-05-21', 'Día de las Glorias Navales'),
  ('2027-06-21', 'Día Nacional de los Pueblos Indígenas'),
  ('2027-06-28', 'San Pedro y San Pablo'),
  ('2027-07-16', 'Virgen del Carmen'),
  ('2027-08-15', 'Asunción de la Virgen'),
  ('2027-09-17', 'Feriado adicional de Fiestas Patrias'),
  ('2027-09-18', 'Independencia Nacional'),
  ('2027-09-19', 'Día de las Glorias del Ejército'),
  ('2027-10-11', 'Encuentro de Dos Mundos'),
  ('2027-10-31', 'Día de las Iglesias Evangélicas y Protestantes'),
  ('2027-11-01', 'Día de Todos los Santos'),
  ('2027-12-08', 'Inmaculada Concepción'),
  ('2027-12-25', 'Navidad')
 ) AS v(fecha, nombre)
ON CONFLICT (tenant_id, fecha) DO NOTHING;

CREATE OR REPLACE FUNCTION fn_plazo_habil(p_tenant UUID, p_desde DATE, p_dias INT) RETURNS DATE AS $$
DECLARE
  v DATE := p_desde;
  n INT := 0;
BEGIN
  IF p_desde IS NULL OR p_dias IS NULL THEN RETURN NULL; END IF;
  WHILE n < p_dias LOOP
    v := v + 1;
    IF extract(isodow FROM v) < 6
       AND NOT EXISTS (SELECT 1 FROM feriado f WHERE f.tenant_id = p_tenant AND f.activo AND f.fecha = v)
    THEN n := n + 1; END IF;
  END LOOP;
  RETURN v;
END $$ LANGUAGE plpgsql STABLE;
COMMENT ON FUNCTION fn_plazo_habil(UUID, DATE, INT) IS
  'Fecha + n días hábiles (lunes a viernes, sin los feriados activos). Igual que common/dias-habiles.ts.';

-- Compromiso de la OT que nace de una cotización: ahora sin los feriados. Las OT
-- ya creadas conservan su fecha.
CREATE OR REPLACE FUNCTION fn_ot_fecha_compromiso() RETURNS trigger AS $$
DECLARE
  v_plazo INT;
BEGIN
  IF NEW.fecha_compromiso IS NULL AND NEW.cotizacion_id IS NOT NULL THEN
    SELECT c.plazo_entrega_dias INTO v_plazo FROM cotizacion c WHERE c.id = NEW.cotizacion_id;
    IF v_plazo IS NOT NULL THEN
      NEW.fecha_compromiso := fn_plazo_habil(NEW.tenant_id, (COALESCE(NEW.fecha_recepcion, now()) AT TIME ZONE 'America/Santiago')::date, v_plazo);
      NEW.fecha_compromiso_origen := 'cotizacion';
      NEW.fecha_compromiso_at := now();
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- Plazos por defecto de la OT (parámetros ot_plazo): en días hábiles. El IDIC no ha
-- fijado «corridos» para ningún laboratorio (MET-09, por confirmar); se puede cambiar.
INSERT INTO parametro_sistema (tenant_id, categoria, codigo, etiqueta, orden, valor)
SELECT t.id, v.categoria, v.codigo, v.etiqueta, v.orden, v.valor
  FROM tenant t
 CROSS JOIN (VALUES
  ('ot_plazo', 'tipo_dias', 'Cómo se cuentan los plazos por defecto de la OT (habil | corrido)', 0, 'habil')
 ) AS v(categoria, codigo, etiqueta, orden, valor)
ON CONFLICT (tenant_id, categoria, codigo) DO NOTHING;
UPDATE parametro_sistema SET etiqueta = replace(etiqueta, ', en días corridos desde', ', en días desde')
 WHERE categoria = 'ot_plazo' AND etiqueta LIKE '%, en días corridos desde%';
