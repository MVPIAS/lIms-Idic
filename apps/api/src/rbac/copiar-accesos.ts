/**
 * «Copiar accesos de…» (10-12-2026). Lógica PURA, sin Prisma; se prueba en
 * copiar-accesos.spec.ts. La usa CopiarAccesosController.
 *
 * Copia a una persona (destino) los ROLES VIGENTES de otra (origen: una persona
 * real o un usuario plantilla, align_usuarios_plantilla_1012.sql) con su unidad,
 * y sus PERMISOS PUNTUALES vigentes. Cada fila se puede re-mapear a otra unidad
 * (p. ej. «Jefe de Laboratorio · LQC» de la plantilla → «· LMB», el laboratorio
 * de la persona) y omitir.
 *
 * NO se copia: jefaturas (titular/subrogante de unidad_jefe), firma
 * digitalizada, contraseña y segundo factor, datos personales, reemplazos
 * temporales ni las asignaciones puestas por el Active Directory.
 *
 * Valen las MISMAS reglas que la asignación manual (usuarios.controller.ts):
 *   · rol activo; unidad existente y activa; rol GLOBAL sin unidad (si el
 *     origen lo tenía con unidad, se copia sin ella) y rol acotado con unidad;
 *   · administración delegada (admin-delegada.ts): solo roles delegables, en
 *     unidades de su rama, nunca sobre sí mismo; permisos puntuales solo los
 *     que el propio jefe tiene en esa unidad y nunca admin.*;
 *   · SUPERADMIN solo lo copia otro SUPERADMIN.
 * Una fila no permitida BLOQUEA la copia hasta que se omita: no se copia «lo
 * que se pueda» en silencio.
 *
 * Por defecto NO quita nada a la persona. Con `reemplazar`, cierra (vigencia =
 * ahora, queda en el historial) sus roles y permisos puntuales vigentes que no
 * estén en la copia y que quien administra podría cerrar a mano; conserva los
 * reemplazos temporales y lo que puso el Active Directory.
 */
import { alcanceDe } from "./alcance";
import { Delegacion, motivoAsignacionNoPermitida, motivoPuntualNoPermitido, type RolDelegable } from "./admin-delegada";

export interface UnidadRef {
  id: string;
  codigo: string;
  nombre?: string | null;
  tipo?: string | null;
  activa?: boolean | null;
}

export interface RolRef extends RolDelegable {
  id: string;
  nombre: string;
  activo?: boolean | null;
}

export interface AsignacionCopia {
  id: string;
  rol: RolRef;
  unidadId: string | null;
  vigenteDesde: Date | string | null;
  vigenteHasta: Date | string | null;
  /** Asignación recibida por un reemplazo temporal (usuario_rol.reemplazo_de). */
  reemplazoDe?: string | null;
  /** 'AD' = la puso el Active Directory. */
  origen?: string | null;
}

export interface PuntualCopia {
  id: string;
  permisoId: string;
  permiso: string;
  efecto: "CONCEDER" | "NEGAR";
  unidadId: string | null;
  vigenteDesde: Date | string | null;
  vigenteHasta: Date | string | null;
  motivo?: string | null;
}

export type AccionFila = "crear" | "reabrir" | "ya_tiene" | "duplicada" | "no_permitido" | "omitida";

export interface FilaRol {
  clave: string;
  rol: { id: string; codigo: string; nombre: string; alcance: string };
  unidadOrigen: UnidadRef | null;
  unidadDestino: UnidadRef | null;
  remapeada: boolean;
  vigenteHasta: string | null;
  accion: AccionFila;
  motivo: string | null;
  nota: string | null;
  /** Fila del destino que se reabre (accion «reabrir»). */
  reabreId?: string;
}

export interface FilaPermiso {
  clave: string;
  permisoId: string;
  permiso: string;
  efecto: "CONCEDER" | "NEGAR";
  unidadOrigen: UnidadRef | null;
  unidadDestino: UnidadRef | null;
  remapeada: boolean;
  vigenteHasta: string | null;
  accion: AccionFila;
  motivo: string | null;
}

export interface FilaCierre {
  tipo: "rol" | "permiso";
  id: string;
  texto: string;
  /** null = se cierra; texto = se conserva y por qué. */
  conserva: string | null;
}

export interface PlanCopia {
  roles: FilaRol[];
  permisos: FilaPermiso[];
  /** Con `reemplazar`: lo vigente de la persona que no está en la copia. */
  cierres: FilaCierre[];
  noSeCopia: string[];
  /** Filas no permitidas sin omitir: la copia no procede hasta resolverlas. */
  bloqueos: string[];
  /** Cuántas filas crea, reabre o cierra la confirmación. */
  cambios: number;
}

export interface EntradaPlan {
  delegacion: Delegacion;
  actorEsSuperadmin: boolean;
  destinoId: string;
  origen: { asignaciones: AsignacionCopia[]; puntuales: PuntualCopia[]; jefaturas: number; esPlantilla: boolean };
  destino: { asignaciones: AsignacionCopia[]; puntuales: PuntualCopia[] };
  unidades: ReadonlyMap<string, UnidadRef>;
  /** Unidad de la persona: re-mapea las filas cuya unidad es del MISMO tipo (laboratorio → laboratorio). */
  unidadDestinoId?: string | null;
  /** Re-mapeo explícito por fila (clave → unidad; gana a unidadDestinoId). */
  mapeo?: Readonly<Record<string, string | null | undefined>>;
  omitir?: ReadonlySet<string>;
  reemplazar?: boolean;
  /** Delegada: ¿tiene quien administra ese permiso en esa unidad? (motivoPuntualNoPermitido). */
  actorTieneEnUnidad?: (permiso: string, unidadId: string | null) => boolean;
  ahora?: Date;
}

export const NO_SE_COPIA = [
  "Jefaturas de unidad (titular o subrogante): se asignan en Estructura.",
  "Firma digitalizada: cada persona registra la suya.",
  "Contraseña y segundo factor: la persona conserva los suyos.",
  "Datos personales (nombre, correo, cargo, grado).",
  "Reemplazos temporales y asignaciones puestas por el Active Directory.",
];

const fecha = (v: Date | string | null | undefined): Date | null => (v ? (v instanceof Date ? v : new Date(v)) : null);
const iso = (v: Date | string | null | undefined): string | null => fecha(v)?.toISOString() ?? null;

export function esVigenteEn(a: { vigenteDesde: Date | string | null; vigenteHasta: Date | string | null }, ahora: Date): boolean {
  const d = fecha(a.vigenteDesde);
  const h = fecha(a.vigenteHasta);
  return (!d || d.getTime() <= ahora.getTime()) && (!h || h.getTime() > ahora.getTime());
}

/** Unidad a la que va una fila: re-mapeo explícito, o unidad de la persona si es del mismo tipo, o la del origen. */
export function unidadDeDestino(
  clave: string,
  unidadOrigenId: string | null,
  unidades: ReadonlyMap<string, UnidadRef>,
  unidadDestinoId: string | null | undefined,
  mapeo: Readonly<Record<string, string | null | undefined>> = {},
): string | null {
  if (Object.prototype.hasOwnProperty.call(mapeo, clave) && mapeo[clave] !== undefined) return mapeo[clave] ?? null;
  if (!unidadDestinoId) return unidadOrigenId;
  if (!unidadOrigenId) return unidadDestinoId;
  const o = unidades.get(unidadOrigenId);
  const d = unidades.get(unidadDestinoId);
  return o && d && (o.tipo ?? "") === (d.tipo ?? "") ? unidadDestinoId : unidadOrigenId;
}

export function textoUnidad(u: UnidadRef | null): string {
  return u ? u.codigo : "todo el IDIC";
}

export function planificarCopia(e: EntradaPlan): PlanCopia {
  const ahora = e.ahora ?? new Date();
  const omitir = e.omitir ?? new Set<string>();
  const mapeo = e.mapeo ?? {};
  const d = e.delegacion;
  const bloqueos: string[] = [];
  const ref = (id: string | null): UnidadRef | null => (id ? e.unidades.get(id) ?? { id, codigo: "(no existe)", activa: false } : null);

  /* ------------------------------------------------------------- roles --- */
  const roles: FilaRol[] = [];
  const vistas = new Set<string>();
  const propias = e.origen.asignaciones.filter((a) => esVigenteEn(a, ahora) && !a.reemplazoDe && a.origen !== "AD");
  for (const a of propias) {
    const clave = `rol:${a.id}`;
    const alcance = alcanceDe({ rolCodigo: a.rol.codigo, aliasDe: a.rol.aliasDe, alcance: a.rol.alcance, unidadId: a.unidadId });
    let nota: string | null = null;
    let destinoId: string | null;
    if (alcance === "GLOBAL") {
      destinoId = null;
      if (a.unidadId) nota = `Rol de alcance global: se asigna sin unidad (en el origen figuraba en ${ref(a.unidadId)?.codigo}).`;
    } else {
      destinoId = unidadDeDestino(clave, a.unidadId, e.unidades, e.unidadDestinoId, mapeo);
    }
    const unidadDestino = ref(destinoId);
    const fila: FilaRol = {
      clave,
      rol: { id: a.rol.id, codigo: a.rol.codigo, nombre: a.rol.nombre, alcance },
      unidadOrigen: ref(a.unidadId),
      unidadDestino,
      remapeada: alcance !== "GLOBAL" && destinoId !== a.unidadId,
      vigenteHasta: iso(a.vigenteHasta),
      accion: "crear",
      motivo: null,
      nota,
    };
    const llave = `${a.rol.id}|${destinoId ?? ""}`;
    if (omitir.has(clave)) fila.accion = "omitida";
    else {
      const motivo = motivoRolNoCopiable(e, a.rol, alcance, destinoId, unidadDestino);
      if (motivo) {
        fila.accion = "no_permitido";
        fila.motivo = motivo;
        bloqueos.push(`${a.rol.nombre} · ${textoUnidad(unidadDestino)}: ${motivo}`);
      } else if (vistas.has(llave)) {
        fila.accion = "duplicada";
        fila.motivo = "Otra fila ya da este rol en esta unidad.";
      } else {
        const mismo = e.destino.asignaciones.find((x) => x.rol.id === a.rol.id && (x.unidadId ?? null) === destinoId);
        if (mismo && esVigenteEn(mismo, ahora)) {
          fila.accion = "ya_tiene";
          fila.motivo = "La persona ya tiene este rol en esta unidad.";
        } else if (mismo) {
          // El índice único (usuario, rol, unidad) no admite otra fila: se reabre (como la asignación manual).
          fila.accion = "reabrir";
          fila.reabreId = mismo.id;
        }
      }
    }
    if (fila.accion !== "omitida" && fila.accion !== "no_permitido") vistas.add(llave);
    roles.push(fila);
  }

  /* -------------------------------------------------- permisos puntuales --- */
  const permisos: FilaPermiso[] = [];
  const vistosP = new Set<string>();
  for (const p of e.origen.puntuales.filter((x) => esVigenteEn(x, ahora))) {
    const clave = `perm:${p.id}`;
    const destinoId = p.unidadId ? unidadDeDestino(clave, p.unidadId, e.unidades, e.unidadDestinoId, mapeo) : (mapeo[clave] ?? null);
    const unidadDestino = ref(destinoId);
    const fila: FilaPermiso = {
      clave,
      permisoId: p.permisoId,
      permiso: p.permiso,
      efecto: p.efecto,
      unidadOrigen: ref(p.unidadId),
      unidadDestino,
      remapeada: destinoId !== p.unidadId,
      vigenteHasta: iso(p.vigenteHasta),
      accion: "crear",
      motivo: null,
    };
    const llave = `${p.permisoId}|${p.efecto}|${destinoId ?? ""}`;
    if (omitir.has(clave)) fila.accion = "omitida";
    else {
      const motivo = motivoPuntualNoCopiable(e, p, destinoId, unidadDestino);
      if (motivo) {
        fila.accion = "no_permitido";
        fila.motivo = motivo;
        bloqueos.push(`${p.efecto === "CONCEDER" ? "Dar" : "Quitar"} ${p.permiso} · ${textoUnidad(unidadDestino)}: ${motivo}`);
      } else if (vistosP.has(llave)) {
        fila.accion = "duplicada";
        fila.motivo = "Otra fila ya da este permiso en esta unidad.";
      } else if (
        e.destino.puntuales.some((x) => x.permisoId === p.permisoId && x.efecto === p.efecto && (x.unidadId ?? null) === destinoId && esVigenteEn(x, ahora))
      ) {
        fila.accion = "ya_tiene";
        fila.motivo = "La persona ya tiene este permiso puntual.";
      }
    }
    if (fila.accion !== "omitida" && fila.accion !== "no_permitido") vistosP.add(llave);
    permisos.push(fila);
  }

  /* ------------------------------------------------------- reemplazar --- */
  const cierres: FilaCierre[] = [];
  if (e.reemplazar) {
    const quedan = new Set(roles.filter((f) => f.accion !== "omitida" && f.accion !== "no_permitido").map((f) => `${f.rol.id}|${f.unidadDestino?.id ?? ""}`));
    for (const a of e.destino.asignaciones.filter((x) => esVigenteEn(x, ahora))) {
      if (quedan.has(`${a.rol.id}|${a.unidadId ?? ""}`)) continue;
      // Delegada: lo que está fuera de su rama no se muestra ni se toca.
      if (d.modo === "departamento" && !(a.unidadId && d.unidades.has(a.unidadId))) continue;
      const texto = `${a.rol.nombre} · ${textoUnidad(ref(a.unidadId))}`;
      let conserva: string | null = null;
      if (a.reemplazoDe) conserva = "Es un reemplazo temporal: se termina en la pestaña Reemplazos.";
      else if (a.origen === "AD") conserva = "La puso el Active Directory (grupo de administradores).";
      else if (d.modo === "departamento") conserva = motivoAsignacionNoPermitida(d, { usuarioId: e.destinoId, rol: a.rol, unidadId: a.unidadId });
      cierres.push({ tipo: "rol", id: a.id, texto, conserva });
    }
    const quedanP = new Set(
      permisos.filter((f) => f.accion !== "omitida" && f.accion !== "no_permitido").map((f) => `${f.permisoId}|${f.efecto}|${f.unidadDestino?.id ?? ""}`),
    );
    for (const p of e.destino.puntuales.filter((x) => esVigenteEn(x, ahora))) {
      if (quedanP.has(`${p.permisoId}|${p.efecto}|${p.unidadId ?? ""}`)) continue;
      if (d.modo === "departamento" && !(p.unidadId && d.unidades.has(p.unidadId))) continue;
      const texto = `${p.efecto === "CONCEDER" ? "Da" : "Quita"} ${p.permiso} · ${textoUnidad(ref(p.unidadId))}`;
      const conserva = d.modo === "departamento" && p.permiso.startsWith("admin.") ? "Los permisos de administración solo los cierra Administración." : null;
      cierres.push({ tipo: "permiso", id: p.id, texto, conserva });
    }
  }

  const noSeCopia = [...NO_SE_COPIA];
  if (e.origen.jefaturas > 0) noSeCopia.unshift(`El origen dirige ${e.origen.jefaturas} unidad(es) como titular o subrogante: eso NO se copia.`);
  const cambios =
    roles.filter((f) => f.accion === "crear" || f.accion === "reabrir").length +
    permisos.filter((f) => f.accion === "crear").length +
    cierres.filter((c) => !c.conserva).length;
  return { roles, permisos, cierres, noSeCopia, bloqueos, cambios };
}

/** Mismas reglas que POST /usuarios/:id/asignaciones (validarAsignacion + exigirAsignacion). */
function motivoRolNoCopiable(e: EntradaPlan, rol: RolRef, alcance: string, unidadId: string | null, unidad: UnidadRef | null): string | null {
  if (rol.activo === false) return `El rol ${rol.nombre} está desactivado: no se puede asignar.`;
  const canon = (rol.aliasDe ?? rol.codigo).toUpperCase();
  if (canon === "SUPERADMIN" && !e.actorEsSuperadmin) return "Solo un Super Administrador puede dar el rol Super Administrador.";
  if (alcance !== "GLOBAL" && !unidadId) return `El rol ${rol.nombre} tiene alcance ${alcance}: indique la unidad.`;
  if (unidadId && (!unidad || unidad.codigo === "(no existe)")) return "La unidad no existe.";
  if (unidad && unidad.activa === false) return `La unidad ${unidad.codigo} está inactiva.`;
  return motivoAsignacionNoPermitida(e.delegacion, { usuarioId: e.destinoId, rol, unidadId });
}

/** Mismas reglas que POST /usuarios/:id/permisos-puntuales. */
function motivoPuntualNoCopiable(e: EntradaPlan, p: PuntualCopia, unidadId: string | null, unidad: UnidadRef | null): string | null {
  if (unidadId && (!unidad || unidad.codigo === "(no existe)")) return "La unidad no existe.";
  if (unidad && unidad.activa === false) return `La unidad ${unidad.codigo} está inactiva.`;
  const tiene = e.delegacion.modo === "total" ? true : !!e.actorTieneEnUnidad?.(p.permiso, unidadId);
  return motivoPuntualNoPermitido(e.delegacion, { usuarioId: e.destinoId, permiso: p.permiso, unidadId }, tiene);
}
