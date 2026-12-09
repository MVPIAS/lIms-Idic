-- =============================================================================
-- align_seguridad_0912.sql · Correcciones del pentest de diciembre de 2026
-- Idempotente: solo INSERT ... ON CONFLICT DO NOTHING; no cambia valores ya
-- configurados. Se aplica antes de align_cierre_permisos.sql (ver ORDEN_SQL.txt).
-- =============================================================================

-- --- SAST-36 · 2FA obligatorio para Superadministración y Administración -----
-- Parámetros del sistema › «Sesión de los usuarios». DESACTIVADO por defecto
-- («no»): con «si», un SUPERADMIN o ADMIN sin 2FA solo puede activarlo antes de
-- usar el sistema (apps/api/src/auth/dos-factores.ts). Requiere la variable
-- CLAVE_CIFRADO_SECRETOS en el servidor (el secreto TOTP se guarda cifrado).
INSERT INTO parametro_sistema (tenant_id, categoria, codigo, etiqueta, orden, valor)
SELECT t.id, v.categoria, v.codigo, v.etiqueta, 2, v.valor
  FROM tenant t
 CROSS JOIN (VALUES
  ('sesion', '2fa_obligatorio_admin', 'Exigir la verificación en dos pasos (2FA) a Superadministración y Administración', 'no')
 ) AS v(categoria, codigo, etiqueta, valor)
ON CONFLICT (tenant_id, categoria, codigo) DO NOTHING;
