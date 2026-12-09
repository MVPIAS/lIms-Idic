-- =============================================================================
-- align_seguridad_0912.sql · Correcciones del pentest de diciembre de 2026
-- Idempotente: INSERT ... ON CONFLICT DO NOTHING y ADD COLUMN IF NOT EXISTS; no
-- cambia valores ya configurados. Se aplica antes de align_cierre_permisos.sql (ver ORDEN_SQL.txt).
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

-- --- SAST-36 (pasada 2) · un código TOTP vale una sola vez -------------------
-- Último paso de tiempo TOTP (30 s) aceptado para el usuario. La API consume el
-- paso con un UPDATE condicional y rechaza un código del mismo paso o anterior
-- (auth.service.ts codigoTotpValido). Nulo = aún no ha usado ningún código.
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS totp_ultimo_paso integer;
