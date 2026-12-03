/**
 * Administración delegada por departamento (criterio IDIC 02-12-2026: «El jefe
 * de departamento … administra su departamento»). Lógica PURA, sin Prisma; se
 * prueba en admin-delegada.spec.ts.
 *
 * Quien tiene `admin.usuarios.departamento` (rol JEFE_DEPTO) administra las
 * personas de la rama del organigrama donde ejerce ese rol (su unidad y toda su
 * descendencia, más la de las jefaturas que tenga en ella). Quien tiene
 * `admin.firmas.departamento` edita las excepciones de la matriz de firmas de
 * esa misma rama. Administración (admin.usuarios / admin.firmas) no cambia.
 *
 * REGLA DE ROLES DELEGABLES. El jefe de departamento solo asigna roles:
 *   · de alcance UNIDAD o DESCENDENCIA (nunca GLOBAL: Dirección, Calidad,
 *     Comercial, Recepción, Lector/Auditor, Administración…);
 *   · de nivel JEFATURA u OPERATIVO (no SISTEMA, DIRECCION ni SOPORTE: este
 *     último incluye al Cliente externo y a los roles de apoyo transversales);
 *   · que no concedan ningún permiso de administración (admin.*). Así no puede
 *     crear otro Jefe de Departamento ni repartir la propia delegación.
 * Y además:
 *   · la unidad de la asignación tiene que estar en su rama;
 *   · nunca sobre sí mismo (ni asignarse, ni cerrarse, ni darse permisos);
 *   · no crea ni edita cuentas, roles ni permisos (eso sigue siendo de Administración).
 */
import { alcanceDe } from "./alcance";

export const PERMISO_ADMIN_TOTAL = "admin.usuarios";
export const PERMISO_ADMIN_DEPTO = "admin.usuarios.departamento";
export const PERMISO_FIRMAS_TOTAL = "admin.firmas";
export const PERMISO_FIRMAS_DEPTO = "admin.firmas.departamento";

/** Niveles de rol que el jefe de departamento puede asignar. */
export const NIVELES_DELEGABLES = ["JEFATURA", "OPERATIVO"] as const;
/** Alcances de rol que el jefe de departamento puede asignar. */
export const ALCANCES_DELEGABLES = ["UNIDAD", "DESCENDENCIA"] as const;

export interface RolDelegable {
  codigo: string;
  aliasDe?: string | null;
  alcance?: string | null;
  nivel?: string | null;
  /** Permisos que concede el rol (para excluir los que administran). */
  permisos?: readonly string[] | null;
}

/** Ámbito de quien administra: todo (Administración) o una rama del organigrama. */
export type Delegacion =
  | { modo: "total"; actorId: string | null }
  | { modo: "departamento"; actorId: string | null; unidades: ReadonlySet<string> };

/** null = el rol se puede delegar; si no, el motivo. */
export function motivoRolNoDelegable(rol: RolDelegable): string | null {
  const alcance = alcanceDe({ rolCodigo: rol.codigo, aliasDe: rol.aliasDe, alcance: rol.alcance, unidadId: null });
  if (!(ALCANCES_DELEGABLES as readonly string[]).includes(alcance)) {
    return `El rol ${rol.codigo} tiene alcance ${alcance}: solo Administración lo asigna.`;
  }
  const nivel = (rol.nivel ?? "").toUpperCase();
  if (!(NIVELES_DELEGABLES as readonly string[]).includes(nivel)) {
    return `El rol ${rol.codigo} es de nivel ${nivel || "sin nivel"}: solo Administración lo asigna.`;
  }
  if ((rol.permisos ?? []).some((p) => p.startsWith("admin."))) {
    return `El rol ${rol.codigo} administra el sistema o un departamento: solo Administración lo asigna.`;
  }
  return null;
}

export function rolDelegable(rol: RolDelegable): boolean {
  return motivoRolNoDelegable(rol) === null;
}

export function unidadEnRama(d: Delegacion, unidadId: string | null | undefined): boolean {
  if (d.modo === "total") return true;
  return !!unidadId && d.unidades.has(unidadId);
}

/**
 * Valida una asignación (crear, cerrar o cambiar su vigencia) hecha por un
 * administrador delegado. Devuelve el motivo del rechazo o null si procede.
 */
export function motivoAsignacionNoPermitida(
  d: Delegacion,
  a: { usuarioId: string; rol: RolDelegable; unidadId: string | null },
): string | null {
  if (d.modo === "total") return null;
  if (d.actorId && a.usuarioId === d.actorId) return "No puede modificar sus propios roles: lo hace Administración.";
  if (!a.unidadId) return "Indique la unidad: los roles que asigna un jefe de departamento se ejercen en una unidad de su departamento.";
  if (!d.unidades.has(a.unidadId)) return "La unidad no pertenece a su departamento.";
  return motivoRolNoDelegable(a.rol);
}

/** ¿Puede tocar la persona? (no a sí mismo, y solo si es total o la persona está en su rama). */
export function motivoPersonaNoPermitida(d: Delegacion, usuarioId: string, unidadesDeLaPersona: readonly (string | null)[]): string | null {
  if (d.modo === "total") return null;
  if (d.actorId && usuarioId === d.actorId) return "No puede administrarse a sí mismo: lo hace Administración.";
  if (!unidadesDeLaPersona.some((u) => !!u && d.unidades.has(u))) return "La persona no tiene roles en su departamento.";
  return null;
}

/**
 * Reglas de la matriz de firmas. El delegado solo edita reglas CON unidad de su
 * rama (excepciones por unidad); la regla general (unidad null) es de
 * Administración. Un paso con unidad fija (FIJA) puede apuntar a una unidad de
 * su rama o a una que ya use la regla general del mismo documento (Ventas,
 * Certificación…), para poder copiar la regla general en su excepción.
 */
export function motivoReglaFirmaNoPermitida(
  d: Delegacion,
  r: { unidadId: string | null | undefined; unidadDestinoId?: string | null },
  destinosGenerales: ReadonlySet<string> = new Set(),
): string | null {
  if (d.modo === "total") return null;
  if (!r.unidadId) return "La regla general de la matriz de firmas la edita Administración. Cree una excepción para una unidad de su departamento.";
  if (!d.unidades.has(r.unidadId)) return "La unidad de la regla no pertenece a su departamento.";
  if (r.unidadDestinoId && !d.unidades.has(r.unidadDestinoId) && !destinosGenerales.has(r.unidadDestinoId)) {
    return "La unidad fija del paso no pertenece a su departamento ni a la regla general de este documento.";
  }
  return null;
}

/**
 * Permisos puntuales dados por un jefe de departamento:
 *   · siempre con unidad, y la unidad en su rama;
 *   · solo permisos que él mismo tiene en esa unidad (`permisosDelActorEnUnidad`);
 *   · nunca de administración (admin.*), nunca a sí mismo.
 * Administración no tiene estas restricciones (CONCEDER sin unidad = global).
 */
export function motivoPuntualNoPermitido(
  d: Delegacion,
  p: { usuarioId: string; permiso: string; unidadId: string | null },
  actorTieneEnUnidad: boolean,
): string | null {
  if (d.modo === "total") return null;
  if (d.actorId && p.usuarioId === d.actorId) return "No puede darse ni quitarse permisos a sí mismo: lo hace Administración.";
  if (!p.unidadId) return "Indique la unidad: un jefe de departamento da o quita permisos en una unidad de su departamento.";
  if (!d.unidades.has(p.unidadId)) return "La unidad no pertenece a su departamento.";
  if (p.permiso.startsWith("admin.")) return "Los permisos de administración solo los da Administración.";
  if (!actorTieneEnUnidad) return `Usted no tiene el permiso ${p.permiso} en esa unidad: no puede darlo ni quitarlo.`;
  return null;
}
