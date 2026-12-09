/**
 * Pentest SAST-36 · segundo factor (TOTP) obligatorio para los perfiles de
 * administración. Lo decide el parámetro del sistema «sesion /
 * 2fa_obligatorio_admin» (Parámetros del sistema › Sesión de los usuarios),
 * DESACTIVADO por defecto («no»). Con «si», un SUPERADMIN o ADMIN sin 2FA
 * activo recibe un token con el claim `alta2fa`: PermisoGuard solo le deja usar
 * las rutas de activación del 2FA (@PermiteAlta2faPendiente) hasta que lo active.
 */
export const ROLES_2FA_OBLIGATORIO = ["SUPERADMIN", "ADMIN"];
export const PARAMETRO_2FA = { categoria: "sesion", codigo: "2fa_obligatorio_admin" } as const;
export const CODIGO_ALTA_2FA = "ALTA_2FA_REQUERIDA";

/** ¿El parámetro está en «si» (fila activa)? Sin fila o inactiva: no. */
export function dosFactoresObligatorio(fila: { valor: string | null; activo?: boolean } | null | undefined): boolean {
  if (!fila || fila.activo === false) return false;
  return String(fila.valor ?? "").trim().toLowerCase() === "si";
}

/** ¿Debe activar el 2FA antes de usar el sistema? */
export function exigeAlta2fa(a: { obligatorio: boolean; roles: string[]; totpActivo: boolean }): boolean {
  return a.obligatorio && !a.totpActivo && a.roles.some((r) => ROLES_2FA_OBLIGATORIO.includes(r));
}
