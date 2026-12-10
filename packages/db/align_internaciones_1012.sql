-- =============================================================================
-- LIMS IDIC · Revisión de internaciones y delegaciones (10-12-2026) · Aiuken
--
-- 1. Numeración propia del Informe de incumplimiento de armas (IDIC-PG09
--    Anexo 06-03, D11) y del Informe de rechazo (IDIC-PG09 Anexo 06-01, BPCH):
--    sin regla salían con el número genérico «CERT-AAAA-NNNN». Formato por
--    confirmar con el IDIC; se cambia en Administración › Numeración.
-- 2. Matriz de firmas del 06-03: el formato oficial del IDIC tiene un solo
--    espacio de firma (Jefe de la Delegación Nº 11). El VºBº de la Subdirección
--    BPCH sembrado en r4b («por confirmar») se desactiva, no se borra: la
--    Subdirección sigue registrando la notificación a DGMN (EP-10 10.15).
--
-- Idempotente: se puede correr varias veces.
-- =============================================================================

INSERT INTO numeracion_documento
  (tenant_id, unidad_id, tipo_documento, formato, reinicio, correlativo_por_unidad, por_confirmar, fuente)
SELECT t.id, u.id, 'INFORME_INCUMPLIMIENTO_ARMA', 'D11-INC-{N:4}/{AAAA}', 'anual', FALSE, TRUE,
       'Revisión 10-12-2026: correlativo anual del informe de incumplimiento de armas (Anexo 06-03). Formato por confirmar con el IDIC.'
  FROM tenant t JOIN unidad u ON u.tenant_id = t.id AND u.codigo = 'D11'
 WHERE NOT EXISTS (SELECT 1 FROM numeracion_documento n
                    WHERE n.tenant_id = t.id AND n.unidad_id = u.id AND n.tipo_documento = 'INFORME_INCUMPLIMIENTO_ARMA');

INSERT INTO numeracion_documento
  (tenant_id, unidad_id, tipo_documento, formato, reinicio, correlativo_por_unidad, por_confirmar, fuente)
SELECT t.id, u.id, 'INFORME_RECHAZO', 'IR-{N:4}/{AAAA}', 'anual', FALSE, TRUE,
       'Revisión 10-12-2026: correlativo anual del BPCH para el informe de rechazo (Anexo 06-01); la plantilla ya imprime «IDIC BPCH <unidad> N.º». Formato por confirmar con el IDIC.'
  FROM tenant t JOIN unidad u ON u.tenant_id = t.id AND u.codigo = 'BPCH'
 WHERE NOT EXISTS (SELECT 1 FROM numeracion_documento n
                    WHERE n.tenant_id = t.id AND n.unidad_id = u.id AND n.tipo_documento = 'INFORME_RECHAZO');

UPDATE flujo_firma f
   SET activo = FALSE,
       descripcion = f.descripcion || ' · Desactivado 10-12-2026: el formato oficial 06-03 tiene una sola firma (Jefe D11).'
  FROM unidad u, rol r
 WHERE u.id = f.unidad_id AND u.codigo = 'D11'
   AND r.id = f.rol_id AND r.codigo = 'JEFE_DEPTO'
   AND f.tipo_documento = 'INFORME_INCUMPLIMIENTO_ARMA'
   AND f.accion = 'VB'
   AND f.activo;
