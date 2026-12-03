/**
 * Permisos puntuales por persona (usuario_permiso, align_admin_delegada_0212.sql).
 * Lógica PURA, sin Prisma: la usan AlcanceService, AuthService y JwtStrategy, y
 * se prueba en permisos-puntuales.spec.ts.
 *
 * Criterio del IDIC (02-12-2026): «Los accesos extra se dan de forma puntual
 * (agregar o quitar permisos)». Reglas:
 *
 *   · Permisos efectivos = los de los roles vigentes + CONCEDER − NEGAR.
 *   · NEGAR gana siempre a CONCEDER y a los roles.
 *   · CONCEDER con unidad vale en ESA unidad (regla del alcance UNIDAD: sin
 *     descendencia ni ampliación por jefatura). CONCEDER sin unidad vale en
 *     toda la institución (alcance global); solo lo puede dar Administración.
 *   · NEGAR sin unidad quita el permiso en todas partes (también de la lista
 *     del token: el menú deja de ofrecerlo). NEGAR con unidad lo quita solo en
 *     esa unidad (la persona lo sigue teniendo en las demás).
 *   · Solo cuentan los vigentes (vigente_desde ≤ ahora < vigente_hasta).
 *   · SUPERADMIN no se ve afectado: PermisoGuard lo deja pasar siempre.
 */
import { AlcancePermiso, Arbol, esVigente } from "./alcance";

export type EfectoPuntual = "CONCEDER" | "NEGAR";

export interface PermisoPuntual {
  permiso: string;
  efecto: EfectoPuntual;
  unidadId: string | null;
  vigenteDesde?: Date | string | null;
  vigenteHasta?: Date | string | null;
}

/** Código con que el alcance identifica un permiso dado sin unidad (como un rol global). */
export const ROL_PUNTUAL = "PERMISO_PUNTUAL";

export function puntualesVigentes(puntuales: readonly PermisoPuntual[] | null | undefined, ahora: Date = new Date()): PermisoPuntual[] {
  return (puntuales ?? []).filter((p) => esVigente(p, ahora));
}

/**
 * Lista de permisos de la persona (la del token y la del menú): los de sus roles,
 * más los CONCEDER vigentes (con o sin unidad), menos los NEGAR vigentes SIN
 * unidad. Un NEGAR con unidad no quita el código de la lista: el permiso sigue
 * valiendo en sus otras unidades y el alcance lo recorta en esa.
 */
export function permisosEfectivos(
  permisosRol: readonly string[],
  puntuales: readonly PermisoPuntual[] | null | undefined,
  ahora: Date = new Date(),
): string[] {
  const vig = puntualesVigentes(puntuales, ahora);
  const set = new Set(permisosRol);
  for (const p of vig) if (p.efecto === "CONCEDER") set.add(p.permiso);
  for (const p of vig) if (p.efecto === "NEGAR" && !p.unidadId) set.delete(p.permiso);
  return [...set];
}

/**
 * Códigos que la persona tiene SOLO por un CONCEDER (no por sus roles). Viajan
 * en el token (claim `pp`) para que JwtStrategy pueda quitarlos en vivo si el
 * permiso puntual se cierra antes de que el token venza.
 */
export function soloPorPuntual(permisosRol: readonly string[], puntuales: readonly PermisoPuntual[] | null | undefined, ahora: Date = new Date()): string[] {
  const rol = new Set(permisosRol);
  return [...new Set(puntualesVigentes(puntuales, ahora).filter((p) => p.efecto === "CONCEDER" && !rol.has(p.permiso)).map((p) => p.permiso))];
}

/**
 * Recalcula en vivo la lista de un token ya emitido: parte de los permisos de
 * rol que llevaba (los del token menos `pp`) y aplica los puntuales vigentes AHORA.
 */
export function permisosEnVivo(
  permisosToken: readonly string[],
  soloPuntualToken: readonly string[] | null | undefined,
  puntuales: readonly PermisoPuntual[] | null | undefined,
  ahora: Date = new Date(),
): string[] {
  const quitar = new Set(soloPuntualToken ?? []);
  return permisosEfectivos(permisosToken.filter((p) => !quitar.has(p)), puntuales, ahora);
}

/**
 * Aplica los puntuales al alcance de UN permiso ya calculado con los roles.
 *   · NEGAR sin unidad → sin alcance (ni global ni unidades).
 *   · CONCEDER sin unidad → global.
 *   · CONCEDER con unidad → suma esa unidad.
 *   · NEGAR con unidad → resta esa unidad (si era global, pasa a ser «todas
 *     las unidades del árbol menos esa»).
 */
export function aplicarPuntualesAlAlcance(
  base: AlcancePermiso,
  puntuales: readonly PermisoPuntual[] | null | undefined,
  permiso: string,
  arbol: Arbol,
  ahora: Date = new Date(),
): AlcancePermiso {
  const delPermiso = puntualesVigentes(puntuales, ahora).filter((p) => p.permiso === permiso);
  if (!delPermiso.length) return base;
  if (delPermiso.some((p) => p.efecto === "NEGAR" && !p.unidadId)) {
    return { esGlobal: false, unidadIds: [], rolesGlobales: [], unidadesPropias: [] };
  }
  let esGlobal = base.esGlobal;
  const rolesGlobales = new Set(base.rolesGlobales);
  const unidades = new Set(base.unidadIds);
  const propias = new Set(base.unidadesPropias);
  for (const p of delPermiso) {
    if (p.efecto !== "CONCEDER") continue;
    if (!p.unidadId) {
      esGlobal = true;
      rolesGlobales.add(ROL_PUNTUAL);
    } else if (arbol.porId.has(p.unidadId)) {
      unidades.add(p.unidadId);
      propias.add(p.unidadId);
    }
  }
  const negadas = new Set(delPermiso.filter((p) => p.efecto === "NEGAR" && p.unidadId).map((p) => p.unidadId as string));
  if (negadas.size) {
    if (esGlobal) {
      esGlobal = false;
      rolesGlobales.clear();
      for (const id of arbol.porId.keys()) unidades.add(id);
    }
    for (const id of negadas) {
      unidades.delete(id);
      propias.delete(id);
    }
  }
  return {
    esGlobal,
    unidadIds: esGlobal ? [] : [...unidades],
    rolesGlobales: esGlobal ? [...rolesGlobales] : [],
    unidadesPropias: [...propias],
  };
}
