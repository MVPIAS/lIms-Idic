-- =============================================================================
-- LIMS IDIC · Matriz de firmas según el séptimo envío del IDIC (09-12-2026) · Aiuken
-- =============================================================================
-- PL-01  Certificado de calibración LMT, LMTE y LCAD (regla de la Sección
--        Metrología, SAM): elabora el metrólogo → firma el Jefe del Laboratorio
--        de Metrología (jefatura de SAM, titular o subrogante, la resuelve la
--        tabla unidad_jefe) → firma el Jefe del Departamento Sistemas de Armas
--        (titular o subrogante). El metrólogo deja de ser alternativo del último
--        paso. El paso 2 apunta a SAM (FIJA): antes era «la misma unidad» y en
--        el LCAD, sin jefatura propia, no había responsable y el envío se
--        bloqueaba.
-- PL-02  LNF: dos firmas, encargado de la calibración → Jefe del LNF (titular)
--        o Subjefe (subrogante). El paso del Jefe de Departamento queda
--        inactivo (no se borra: se puede reactivar en la matriz).
-- PL-08  Reporte de incumplimiento BPCH (IDIC-PG09-Anexo06-02 Rev01): lo firma
--        el Jefe de la Sucursal o Delegación que lo emite (decisión 2). Regla
--        por sucursal y delegación; la regla general (Jefe SCC) queda para las
--        unidades sin regla propia.
-- PL-10  Informe de rechazo del proceso de certificación BPCH (Anexo 06-01):
--        firma el Subdirector BPCH «por orden del Director del IDIC». El
--        Informe de Rechazo del LRB conserva su regla general.
-- PL-17  Informe de ensayo del LME: elabora el analista → firma el Jefe LME →
--        oficializa el Jefe del Departamento Químico (Calidad no firma,
--        respuestas IDIC 09-12-2026).
--
-- Solo agrega o ajusta reglas; no borra ninguna. Idempotente. General: demo,
-- sin-demo y producción. Al final recalcula los circuitos en curso.
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------- PL-01 SAM ---
UPDATE flujo_firma f
   SET nivel_unidad = 'FIJA',
       unidad_destino_id = f.unidad_id,
       descripcion = 'Firma el Jefe del Laboratorio de Metrología, titular o subrogante',
       updated_at = now()
  FROM unidad u
 WHERE u.id = f.unidad_id AND u.codigo = 'SAM'
   AND f.tipo_documento = 'CERTIFICADO_CALIBRACION' AND f.orden = 2 AND f.accion = 'FIRMA'
   AND (f.nivel_unidad <> 'FIJA' OR f.unidad_destino_id IS DISTINCT FROM f.unidad_id);

UPDATE flujo_firma f
   SET rol_alternativo_id = NULL,
       nivel_unidad_alternativo = NULL,
       alternativo_configurado_at = now(),
       descripcion = 'Firma el Jefe del Departamento Sistemas de Armas, titular o subrogante',
       updated_at = now()
  FROM unidad u
 WHERE u.id = f.unidad_id AND u.codigo = 'SAM'
   AND f.tipo_documento = 'CERTIFICADO_CALIBRACION' AND f.orden = 3 AND f.accion = 'FIRMA'
   AND (f.rol_alternativo_id IS NOT NULL OR f.descripcion IS DISTINCT FROM 'Firma el Jefe del Departamento Sistemas de Armas, titular o subrogante');

-- ------------------------------------------------------------- PL-02 LNF ---
UPDATE flujo_firma f
   SET descripcion = 'Firma el Jefe del LNF, titular, o el Subjefe como subrogante',
       updated_at = now()
  FROM unidad u
 WHERE u.id = f.unidad_id AND u.codigo = 'LNF'
   AND f.tipo_documento = 'CERTIFICADO_CALIBRACION' AND f.orden = 2 AND f.accion = 'FIRMA'
   AND f.descripcion IS DISTINCT FROM 'Firma el Jefe del LNF, titular, o el Subjefe como subrogante';

UPDATE flujo_firma f
   SET activo = FALSE,
       rol_alternativo_id = NULL,
       nivel_unidad_alternativo = NULL,
       descripcion = 'Firma del Jefe de Departamento · Desactivada: el LNF firma con dos firmas (séptimo envío IDIC 09-12-2026)',
       updated_at = now()
  FROM unidad u
 WHERE u.id = f.unidad_id AND u.codigo = 'LNF'
   AND f.tipo_documento = 'CERTIFICADO_CALIBRACION' AND f.orden = 3 AND f.accion = 'FIRMA'
   AND f.activo;

UPDATE flujo_firma f
   SET descripcion = 'Calibra y elabora el encargado de la calibración', updated_at = now()
  FROM unidad u
 WHERE u.id = f.unidad_id AND u.codigo = 'LNF'
   AND f.tipo_documento = 'CERTIFICADO_CALIBRACION' AND f.orden = 1 AND f.accion = 'ELABORA'
   AND f.descripcion IS DISTINCT FROM 'Calibra y elabora el encargado de la calibración';

-- --------------------------------------------- PL-08 incumplimiento BPCH ---
INSERT INTO flujo_firma (tenant_id, tipo_documento, unidad_id, orden, accion, rol_id, nivel_unidad, obligatorio, activo, descripcion)
SELECT u.tenant_id, 'INFORME_INCUMPLIMIENTO', u.id, 1, 'FIRMA', r.id, 'MISMA', TRUE, TRUE,
       'Firma el Jefe de la Sucursal o Delegación (IDIC-PG09-Anexo06-02 Rev01)'
  FROM unidad u
  JOIN rol r ON r.codigo = 'JEFE_LAB' AND (r.tenant_id = u.tenant_id OR r.tenant_id IS NULL)
 WHERE u.codigo IN ('SANTOF', 'SCALAM', 'SCOPIAP', 'SIQUIQU', 'SSEREN', 'SSTGO', 'D11')
   AND NOT EXISTS (SELECT 1 FROM flujo_firma f WHERE f.tenant_id = u.tenant_id AND f.unidad_id = u.id AND f.tipo_documento = 'INFORME_INCUMPLIMIENTO');

-- ------------------------------------------------ PL-10 rechazo BPCH ---
INSERT INTO flujo_firma (tenant_id, tipo_documento, unidad_id, orden, accion, rol_id, nivel_unidad, obligatorio, activo, descripcion)
SELECT u.tenant_id, 'INFORME_RECHAZO', u.id, 1, 'FIRMA', r.id, 'DEPARTAMENTO', TRUE, TRUE,
       'Firma el Subdirector BPCH «por orden del Director del IDIC» (IDIC-PG09-Anexo06-01)'
  FROM unidad u
  JOIN rol r ON r.codigo = 'JEFE_DEPTO' AND (r.tenant_id = u.tenant_id OR r.tenant_id IS NULL)
 WHERE u.codigo = 'BPCH'
   AND NOT EXISTS (SELECT 1 FROM flujo_firma f WHERE f.tenant_id = u.tenant_id AND f.unidad_id = u.id AND f.tipo_documento = 'INFORME_RECHAZO');

-- ----------------------------------------------------- PL-17 circuito LME ---
-- Elabora el analista: los pasos actuales del LME bajan un orden y el nuevo queda primero.
WITH lme AS (
  SELECT u.id, u.tenant_id FROM unidad u
   WHERE u.codigo = 'LME'
     AND EXISTS (SELECT 1 FROM flujo_firma f WHERE f.unidad_id = u.id AND f.tipo_documento = 'INFORME_ENSAYO')
     AND NOT EXISTS (SELECT 1 FROM flujo_firma f WHERE f.unidad_id = u.id AND f.tipo_documento = 'INFORME_ENSAYO' AND f.accion = 'ELABORA')
), mover AS (
  UPDATE flujo_firma f SET orden = f.orden + 1, updated_at = now()
    FROM lme WHERE f.unidad_id = lme.id AND f.tipo_documento = 'INFORME_ENSAYO'
  RETURNING f.unidad_id
)
INSERT INTO flujo_firma (tenant_id, tipo_documento, unidad_id, orden, accion, rol_id, nivel_unidad, obligatorio, activo, descripcion)
SELECT lme.tenant_id, 'INFORME_ENSAYO', lme.id, 1, 'ELABORA', r.id, 'MISMA', TRUE, TRUE,
       'Elabora el analista del LME (circuito Analista → Jefe LME → Jefe DQO)'
  FROM lme JOIN rol r ON r.codigo = 'ANALISTA' AND (r.tenant_id = lme.tenant_id OR r.tenant_id IS NULL)
 WHERE (SELECT count(*) FROM mover) >= 0;

-- Circuitos en curso con la matriz nueva.
SELECT fn_circuito_sincronizar();

COMMIT;
