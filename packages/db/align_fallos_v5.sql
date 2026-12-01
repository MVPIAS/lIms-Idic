-- =============================================================================
-- align_fallos_v5.sql · Correcciones del recorrido de los manuales 5.0
-- LIMS IDIC (Aiuken)
-- -----------------------------------------------------------------------------
-- ADITIVO e IDEMPOTENTE: una pasada deja la misma base que dos. Va ANTES de
-- align_cierre_permisos.sql y DESPUÉS de align_firma_cierre.sql. No crea permisos.
--
--   1. Fecha de compromiso de la OT que nace de una cotización: el plazo se pide
--      y se imprime en días hábiles (IDIC-PG03 Rev18, align_q1_cotizacion.sql);
--      el disparador sumaba días corridos. Misma cuenta que el cierre de la OT:
--      lunes a viernes, sin feriados. Las OT ya creadas conservan su fecha.
--      Los plazos por defecto (parámetros ot_plazo) siguen en días corridos.
--   2. Factura: el saldo (total − pagos − notas de crédito) y el vencimiento
--      (emisión + días de crédito del cliente, 30 si no tiene) no los escribía
--      nadie: «Deudores a la fecha», «Morosos y bloqueados» y el libro de
--      facturas salían en cero. Es la misma regla del bloqueo por mora
--      (cliente/mora.ts), que ya la calculaba al consultar. Se rellenan las
--      facturas existentes.
--   3. LQC · método 293 Cloruro: el catálogo heredó tres juegos de campos de
--      lectura mezclados y los títulos C1…C4 no correspondían a la fórmula
--      (((C1 − C2) × C3) × 35450) / C4. Queda el juego de la planilla, en el
--      orden de la fórmula (A muestra, B blanco, N titulante, V muestra). Solo si
--      el método sigue con los campos sembrados y con esa fórmula; los demás
--      campos quedan inactivos, no se borran. Mismo patrón que B-031.
--   4. BPCH · cabecera de inspección: la restricción comparaba los números del lote
--      y de la muestra sin sus unidades (2 Toneladas y 5 Kilos daba error). La
--      comparación, en la misma escala, la hace la API con su mensaje; la base solo
--      exige tamaños positivos. Lo mismo en la reinspección, que también lleva unidad.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Compromiso de la OT en días hábiles
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_sumar_dias_habiles(p_desde DATE, p_dias INT) RETURNS DATE AS $$
DECLARE
  v DATE := p_desde;
  n INT := 0;
BEGIN
  IF p_desde IS NULL OR p_dias IS NULL THEN RETURN NULL; END IF;
  WHILE n < p_dias LOOP
    v := v + 1;
    IF extract(isodow FROM v) < 6 THEN n := n + 1; END IF;
  END LOOP;
  RETURN v;
END $$ LANGUAGE plpgsql IMMUTABLE;
COMMENT ON FUNCTION fn_sumar_dias_habiles(DATE, INT) IS
  'Fecha + n días hábiles (lunes a viernes, sin feriados). Igual que common/dias-habiles.ts.';

CREATE OR REPLACE FUNCTION fn_ot_fecha_compromiso() RETURNS trigger AS $$
DECLARE
  v_plazo INT;
BEGIN
  IF NEW.fecha_compromiso IS NULL AND NEW.cotizacion_id IS NOT NULL THEN
    SELECT c.plazo_entrega_dias INTO v_plazo FROM cotizacion c WHERE c.id = NEW.cotizacion_id;
    IF v_plazo IS NOT NULL THEN
      NEW.fecha_compromiso := fn_sumar_dias_habiles((COALESCE(NEW.fecha_recepcion, now()) AT TIME ZONE 'America/Santiago')::date, v_plazo);
      NEW.fecha_compromiso_origen := 'cotizacion';
      NEW.fecha_compromiso_at := now();
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

COMMENT ON COLUMN cotizacion.plazo_entrega_dias IS
  'Plazo de entrega comprometido con el cliente, en días hábiles desde la recepción de la OT.';

-- ---------------------------------------------------------------------------
-- 2. Factura: saldo y vencimiento
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_factura_saldo() RETURNS trigger AS $$
BEGIN
  -- Una factura anulada no se cobra (igual que facturacion.module.ts).
  NEW.saldo := CASE WHEN NEW.estado = 'anulada' THEN 0 ELSE
    COALESCE(NEW.total, 0)
      - COALESCE((SELECT sum(p.monto) FROM pago p WHERE p.factura_id = NEW.id), 0)
      - COALESCE((SELECT sum(n.monto) FROM nota_credito n WHERE n.factura_id = NEW.id), 0) END;
  IF TG_OP = 'UPDATE' AND NEW.fecha_vencimiento IS NOT DISTINCT FROM OLD.fecha_vencimiento
     AND OLD.fecha_vencimiento IS NOT NULL AND OLD.fecha_emision IS NOT NULL
     AND NEW.fecha_emision IS DISTINCT FROM OLD.fecha_emision THEN
    -- Se corrige la emisión: el vencimiento conserva el mismo plazo.
    NEW.fecha_vencimiento := OLD.fecha_vencimiento + (NEW.fecha_emision - OLD.fecha_emision);
  ELSIF NEW.fecha_vencimiento IS NULL AND NEW.estado NOT IN ('pendiente', 'anulada') THEN
    NEW.fecha_vencimiento := NEW.fecha_emision
      + COALESCE((SELECT CASE WHEN c.dias_credito >= 0 THEN c.dias_credito END FROM cliente c WHERE c.id = NEW.cliente_id), 30);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_factura_saldo ON factura;
CREATE TRIGGER trg_factura_saldo
  BEFORE INSERT OR UPDATE OF total, estado, saldo, fecha_emision, fecha_vencimiento ON factura
  FOR EACH ROW EXECUTE FUNCTION fn_factura_saldo();

-- Pagos y notas de crédito: recalculan el saldo de su factura (y de la anterior, si cambia).
CREATE OR REPLACE FUNCTION fn_factura_saldo_movimiento() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.factura_id IS NOT NULL THEN
    UPDATE factura SET saldo = saldo WHERE id = OLD.factura_id;
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.factura_id IS DISTINCT FROM OLD.factura_id) THEN
    UPDATE factura SET saldo = saldo WHERE id = NEW.factura_id;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_pago_saldo_factura ON pago;
CREATE TRIGGER trg_pago_saldo_factura
  AFTER INSERT OR DELETE OR UPDATE OF monto, factura_id ON pago
  FOR EACH ROW EXECUTE FUNCTION fn_factura_saldo_movimiento();

DROP TRIGGER IF EXISTS trg_nota_credito_saldo_factura ON nota_credito;
CREATE TRIGGER trg_nota_credito_saldo_factura
  AFTER INSERT OR DELETE OR UPDATE OF monto, factura_id ON nota_credito
  FOR EACH ROW EXECUTE FUNCTION fn_factura_saldo_movimiento();

-- Facturas existentes: solo las que no cuadran (el disparador hace la cuenta).
UPDATE factura f
   SET saldo = f.saldo
 WHERE (f.fecha_vencimiento IS NULL AND f.fecha_emision IS NOT NULL AND f.estado NOT IN ('pendiente', 'anulada'))
    OR f.saldo IS DISTINCT FROM CASE WHEN f.estado = 'anulada' THEN 0 ELSE
         COALESCE(f.total, 0)
           - COALESCE((SELECT sum(p.monto) FROM pago p WHERE p.factura_id = f.id), 0)
           - COALESCE((SELECT sum(n.monto) FROM nota_credito n WHERE n.factura_id = f.id), 0) END;

-- ---------------------------------------------------------------------------
-- 3. LQC · 293 Cloruro: lecturas en el orden de la fórmula
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  m RECORD;
BEGIN
  FOR m IN
    SELECT cm.id, cm.tenant_id
      FROM cat_metodo cm
     WHERE cm.codigo = '293'
       AND EXISTS (SELECT 1 FROM cat_analito a WHERE a.metodo_id = cm.id AND a.deleted_at IS NULL)
       AND NOT EXISTS (
             SELECT 1 FROM cat_analito a
              WHERE a.metodo_id = cm.id AND a.deleted_at IS NULL
                AND regexp_replace(lower(coalesce(a.formula, '')), '\s', '', 'g') NOT LIKE
                    '%f1:=val(ssql[1,2])-val(ssql[2,2]);acum:=acum+(((f1)*val(ssql[3,2]))*35450)/val(ssql[4,2])%')
       -- Solo con los campos sembrados (seed_pasos_metodo.sql): si el laboratorio
       -- agregó, renombró o retiró alguno, no se toca.
       AND (SELECT count(*) FROM paso_metodo p WHERE p.cat_metodo_id = cm.id AND p.activo AND p.deleted_at IS NULL) = 13
       AND NOT EXISTS (
             SELECT 1 FROM paso_metodo p
              WHERE p.cat_metodo_id = cm.id AND p.activo AND p.deleted_at IS NULL
                AND (p.orden, p.nombre::text) NOT IN (
                  (2, 'A'), (2, 'A (Vol. AgNO3 gastado en muest'), (2, 'Ppm'),
                  (4, 'B'), (4, 'B (Vol AgNO3 gastado en blanco'),
                  (6, 'AgNO3 Concentr.'), (6, 'N'), (8, 'V'), (8, 'V (Volumen muestra)'),
                  (10, 'Vol. Nitrato de Plata en blanc'), (12, 'AgNO3'),
                  (14, 'Vol. Nitrato de Plata en muest'), (16, 'Volumen de Muestras')))
  LOOP
    UPDATE paso_metodo SET activo = FALSE WHERE cat_metodo_id = m.id AND activo;
    INSERT INTO paso_metodo (tenant_id, cat_metodo_id, orden, nombre, tipo_dato, unidad, obligatorio, activo)
    SELECT m.tenant_id, m.id, v.orden, v.nombre, 'numero', v.unidad, TRUE, TRUE
      FROM (VALUES (1, 'A · nitrato de plata gastado en la muestra', 'mL'),
                   (2, 'B · nitrato de plata gastado en el blanco',  'mL'),
                   (3, 'N · normalidad del nitrato de plata',        'N'),
                   (4, 'V · volumen de muestra',                     'mL')) AS v(orden, nombre, unidad)
    ON CONFLICT (tenant_id, cat_metodo_id, orden, nombre)
    DO UPDATE SET activo = TRUE, unidad = EXCLUDED.unidad, deleted_at = NULL;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 4. BPCH · tamaños del lote y de la muestra con unidades distintas
-- ---------------------------------------------------------------------------
ALTER TABLE bpch_cabecera_ot DROP CONSTRAINT IF EXISTS ck_bpch_cabecera_tamanos;
ALTER TABLE bpch_cabecera_ot ADD CONSTRAINT ck_bpch_cabecera_tamanos CHECK (
  (tamano_lote IS NULL OR tamano_lote > 0) AND (tamano_muestra IS NULL OR tamano_muestra > 0));
ALTER TABLE bpch_reinspeccion DROP CONSTRAINT IF EXISTS ck_bpch_reinsp_muestra_lote;
