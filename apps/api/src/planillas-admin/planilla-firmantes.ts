/**
 * PLANILLA EXCEL DE FIRMANTES POR PROCESO (Administración › Matriz de firmas) ·
 * reglas PURAS.
 *
 * Una fila por paso de firma de la matriz vigente, con los MISMOS pasos que
 * revisa el aviso «Pasos de firma sin firmante» (firmas-sin-firmante.ts ›
 * pasosRevisados): documento, unidad que emite, paso, rol requerido, unidad
 * donde se busca a quien firma y quiénes pueden firmarlo hoy. El IDIC escribe
 * el usuario TITULAR y, si lo hay, el SUBROGANTE; también puede cambiar el rol
 * que pide el paso.
 *
 * Cómo se aplica (coherente con firmas-resolver.ts › responsablesDe, que es lo
 * que usa la emisión para decidir quién firma):
 *   · titular y subrogante reciben el ROL del paso en la UNIDAD donde se firma
 *     (usuario_rol; sin unidad si el rol es de todo el IDIC);
 *   · si el rol es de jefatura o dirección, además quedan como titular o
 *     subrogante de esa unidad (unidad_jefe), como en Estructura;
 *   · cambiar el rol de un paso edita esa regla de la matriz y deja una versión
 *     nueva de la cadena con el motivo (common/circuito-version.ts). Si la regla
 *     es la general, el cambio vale para todas las unidades que la usan.
 * Nunca quita roles ni jefaturas a nadie, salvo el titular anterior de una
 * jefatura cuando se nombra a otro (lo dice la vista previa).
 * Probado en planilla-firmantes.spec.ts.
 */
import type { NodoUnidad } from "../rbac/alcance";
import { alcanceDe } from "../rbac/alcance";
import { notaPasoOpcional, type PasoRevisado } from "../rbac/firmas-sin-firmante";
import { responsablesDe, type JefeUnidad, type RolFirma, type TenenciaRol } from "../rbac/firmas-resolver";
import { codigoCanonico } from "../rbac/rbac.constants";
import { SEP, buscarOpcion, resumenAdmin, type ColumnaAdmin, type DefinicionLibroAdmin, type FilaLeidaAdmin, type FilaPlanAdmin } from "./libro-admin";
import { textosRoles, type RolInfo } from "./planilla-usuarios";

export const TIPO_PLANILLA_FIRMANTES = "firmantes-proceso";
export const VERSION_PLANILLA_FIRMANTES = 1;
export const HOJA_FIRMANTES = "Firmantes por proceso";
export const NOMBRE_PLANILLA_FIRMANTES = "planilla de firmantes";

/** Nombre de cada tipo de documento (mismos textos que la pantalla de la matriz). */
export const NOMBRE_DOCUMENTO: Record<string, string> = {
  INFORME_ENSAYO: "Informe de ensayo",
  IVC: "Informe de verificación de calidad (IVC)",
  INFORME_TECNICO: "Informe técnico",
  CERTIFICADO_CALIBRACION: "Certificado de calibración",
  INFORME_INSPECCION: "Informe de inspección",
  CERTIFICADO_CONFORMIDAD: "Certificado de conformidad",
  INFORME_INCUMPLIMIENTO: "Informe de incumplimiento",
  COTIZACION: "Cotización",
  OT_DISPOSICION: "OT · disposición",
  SOLICITUD_ADQUISICION: "Solicitud de adquisición",
  OFICIO: "Oficio",
  OFICIO_COTIZACION: "Oficio conductor de la cotización",
  CERTIFICADO_RESISTENCIA_BALISTICA: "Certificado de Resistencia Balística (CRB)",
  INFORME_RECHAZO: "Informe de Ensayo de Rechazo",
  CERTIFICADO_ARMA: "Certificado por arma (D11)",
  INFORME_INCUMPLIMIENTO_ARMA: "Informe de incumplimiento de armas (D11)",
  CERTIFICADO_EVIDENCIA: "Certificado de evidencia (SAEC)",
  INFORME_PERICIAL: "Informe técnico pericial (D11)",
  NOTA_NO_CONFORMIDAD: "Nota de no conformidad (D11)",
};
export const NOMBRE_ACCION: Record<string, string> = {
  ELABORA: "Elabora",
  REVISA: "Revisa",
  APRUEBA: "Aprueba",
  FIRMA: "Firma",
  OFICIALIZA: "Oficializa",
  VB: "VºBº",
};

export interface PersonaFirma {
  id: string;
  username: string;
  nombre: string;
  /** Solo las personas activas que no son plantilla pueden firmar. */
  activo: boolean;
}
/** usuario_rol de una persona (también las cerradas, para reabrirlas). */
export interface TenenciaFirma {
  id: string;
  usuarioId: string;
  rolId: string;
  unidadId: string | null;
  vigenteDesde: Date | string | null;
  vigenteHasta: Date | string | null;
}
export interface DatosFirmantes {
  pasos: PasoRevisado[];
  roles: RolInfo[];
  personas: PersonaFirma[];
  tenencias: TenenciaFirma[];
  jefes: JefeUnidad[];
  ahora?: Date;
}

export type AccionFirmante =
  | { t: "cambiar_rol"; reglaId: string; tipoDocumento: string; unidadReglaId: string | null; rolAntesId: string; rolId: string }
  | { t: "agregar_rol"; usuarioId: string; username: string; rolId: string; unidadId: string | null; reabreId: string | null }
  | { t: "jefatura"; usuarioId: string; username: string; unidadId: string; rol: "titular" | "subrogante"; reemplazaA: string | null };

export interface FilaPlanFirmante extends FilaPlanAdmin<AccionFirmante> {
  /** El paso está hoy en el aviso «Pasos de firma sin firmante». */
  enAviso: boolean;
  /** Tras aplicar, ¿alguien podrá firmarlo? */
  conFirmanteDespues: boolean;
}

/* ------------------------------------------------------------ comunes --- */

const idFila = (p: PasoRevisado) => `${p.reglaId}|${p.unidad?.id ?? "-"}`;
const textoPersona = (p: PersonaFirma) => `${p.username}${SEP}${p.nombre}`;
const fecha = (v: Date | string | null | undefined) => (v ? (v instanceof Date ? v : new Date(v)) : null);
const abierta = (t: { vigenteHasta: Date | string | null }, ahora: Date) => {
  const h = fecha(t.vigenteHasta);
  return !h || h.getTime() > ahora.getTime();
};
const alcanceDeRol = (r: RolInfo) => alcanceDe({ rolCodigo: r.codigo, aliasDe: r.aliasDe, alcance: r.alcance, unidadId: null });
/** Mismo criterio que firmas-resolver.ts › responsablesDe. */
export function esRolJefatura(r: { codigo: string; aliasDe?: string | null; nivel?: string | null }): boolean {
  return r.nivel === "JEFATURA" || r.nivel === "DIRECCION" || codigoCanonico(r.codigo, r.aliasDe).startsWith("JEFE_");
}
const esSuperadmin = (r: RolInfo) => codigoCanonico(r.codigo, r.aliasDe) === "SUPERADMIN";

export function columnasFirmantes(): ColumnaAdmin[] {
  return [
    { clave: "documento", titulo: "Proceso / documento", editable: false, ancho: 34 },
    { clave: "unidad_emite", titulo: "Unidad que emite", editable: false, ancho: 26, ayuda: "«Todas (regla general)» = el paso no depende de quién emite." },
    { clave: "regla", titulo: "Regla", editable: false, ancho: 22, ayuda: "General o excepción de una unidad." },
    { clave: "orden", titulo: "Orden", editable: false, ancho: 7 },
    { clave: "paso", titulo: "Paso", editable: false, ancho: 12 },
    { clave: "rol", titulo: "Rol requerido", editable: false, ancho: 28 },
    { clave: "unidad_firma", titulo: "Unidad donde se firma", editable: false, ancho: 26, ayuda: "Unidad en que se busca a la persona con ese rol." },
    { clave: "obligatorio", titulo: "Obligatorio", editable: false, ancho: 11 },
    { clave: "firmantes_hoy", titulo: "Firman hoy", editable: false, ancho: 40, ayuda: "Personas activas que hoy pueden firmar el paso. «SIN FIRMANTE» = el documento se detiene aquí." },
    {
      clave: "rol_nuevo",
      titulo: "Cambiar rol a (opcional)",
      editable: true,
      ancho: 28,
      lista: "roles",
      ayuda: "Solo si el paso debe pedir otro rol. Cambia la matriz de firmas (queda una versión nueva). Vacío = se mantiene.",
    },
    { clave: "titular", titulo: "Usuario titular", editable: true, ancho: 34, lista: "personas", ayuda: "Persona que firma el paso. Recibe el rol en la unidad donde se firma." },
    { clave: "subrogante", titulo: "Usuario subrogante", editable: true, ancho: 34, lista: "personas", ayuda: "Opcional. Firma cuando el titular no está. También recibe el rol." },
  ];
}

/* ----------------------------------------------------------- generar --- */

export function definicionFirmantes(d: DatosFirmantes): DefinicionLibroAdmin {
  const nombreRol = textosRoles(d.roles);
  const personas = d.personas.filter((p) => p.activo).sort((a, b) => a.username.localeCompare(b.username, "es"));
  const usernames = new Map(d.personas.map((p) => [p.id, p.username]));
  const filas = d.pasos.map((p) => ({
    id: idFila(p),
    base: "",
    valores: {
      documento: NOMBRE_DOCUMENTO[p.tipoDocumento] ?? p.tipoDocumento,
      unidad_emite: p.unidad ? `${p.unidad.codigo}${SEP}${p.unidad.nombre}` : "Todas (regla general)",
      regla: p.origen === "UNIDAD" && p.unidadRegla ? `Excepción de ${p.unidadRegla.codigo}` : "General",
      orden: p.orden,
      paso: NOMBRE_ACCION[p.accion] ?? p.accion,
      rol: nombreRol.get(p.rol.id) ?? p.rol.nombre,
      unidad_firma: p.unidadPaso ? `${p.unidadPaso.codigo}${SEP}${p.unidadPaso.nombre}` : "(no se encontró)",
      obligatorio: p.obligatorio ? "Sí" : "No",
      firmantes_hoy: p.responsables.length
        ? p.responsables.map((r) => `${usernames.get(r.usuarioId) ?? r.nombre}${r.via === "titular" ? " (titular)" : r.via === "subrogante" ? " (subrogante)" : r.via === "alternativo" ? " (alternativo)" : ""}`).join("; ")
        : notaPasoOpcional(p.tipoDocumento, p.accion)
          ? "Sin firmante (el paso se salta)"
          : "SIN FIRMANTE",
    },
  }));
  const roles = d.roles.filter((r) => r.activo && !esSuperadmin(r)).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  return {
    tipo: TIPO_PLANILLA_FIRMANTES,
    version: VERSION_PLANILLA_FIRMANTES,
    titulo: "LIMS IDIC · Planilla de firmantes por proceso",
    hojaDatos: HOJA_FIRMANTES,
    nombreArchivo: "Planilla_firmantes_LIMS",
    columnas: columnasFirmantes(),
    filas,
    filasNuevas: 0,
    listas: [
      { nombre: "personas", titulo: "Personas activas", valores: personas.map(textoPersona) },
      { nombre: "roles", titulo: "Roles", valores: roles.map((r) => nombreRol.get(r.id)!) },
    ],
    instrucciones: [
      "Una fila por paso de firma de la matriz vigente: qué documento, qué unidad lo emite, qué paso (Elabora, Revisa, Firma, Oficializa, VºBº…), qué rol pide y en qué unidad se busca a quien firma.",
      "La columna «Firman hoy» muestra quiénes pueden firmar el paso hoy. «SIN FIRMANTE» significa que los documentos se detendrán en ese paso.",
      "Escriba en las celdas amarillas el usuario titular y, si lo hay, el subrogante. Elíjalos de la lista «Personas activas» (hoja Listas). Vacío = no se cambia nada.",
      "Titular y subrogante reciben el rol del paso en la unidad donde se firma. Si el rol es de jefatura (Jefe de Laboratorio, de Sección, de Departamento, Director…), quedan además como titular o subrogante de esa unidad.",
      "Nombrar un titular nuevo de una jefatura reemplaza al titular anterior de esa unidad. La vista previa lo indica antes de aplicar.",
      "«Cambiar rol a» cambia el rol que pide el paso en la matriz de firmas y deja una versión nueva. Si el paso es de la regla general, el cambio vale para todas las unidades que la usan.",
      "Al subir la planilla verá una vista previa con lo que recibirá cada persona y los pasos que siguen sin firmante. Nada se graba hasta que confirme, con un motivo.",
      "Las filas no se agregan ni se borran: los pasos nuevos se crean en la pantalla de la matriz y luego se descarga una planilla nueva.",
    ],
  };
}

/* ----------------------------------------------------------- analizar --- */

export function analizarFirmantes(
  leidas: FilaLeidaAdmin[],
  d: DatosFirmantes,
): { filas: FilaPlanFirmante[]; resumen: ReturnType<typeof resumenAdmin>; pendientes: string[] } {
  const ahora = d.ahora ?? new Date();
  const nombreRol = textosRoles(d.roles);
  const roles = new Map(d.roles.map((r) => [r.id, r]));
  const pasos = new Map(d.pasos.map((p) => [idFila(p), p]));
  const personas = new Map(d.personas.map((p) => [p.id, p]));
  const opcionesPersona = d.personas.map((p) => ({ valor: p, textos: [textoPersona(p), p.username, p.nombre] }));
  const opcionesRol = d.roles.map((r) => ({ valor: r, textos: [nombreRol.get(r.id)!, r.nombre, r.codigo] }));

  // Estado simulado: lo de hoy + lo que la planilla agrega (para no repetir y para ver qué queda sin firmante).
  const tenencias = d.tenencias.map((t) => ({ ...t }));
  const jefes = d.jefes.map((j) => ({ ...j }));
  const rolPorRegla = new Map<string, { rolId: string; fila: number }>();
  const jefaturaPlan = new Map<string, { usuarioId: string; fila: number }>(); // unidad|rol → persona
  const rolPlan = new Map<string, number>(); // usuario|rol|unidad → fila
  const out: FilaPlanFirmante[] = [];
  const vistos = new Set<string>();

  for (const l of leidas) {
    const p = pasos.get(l.id);
    const errores: string[] = [];
    const avisos: string[] = [];
    const cambios: string[] = [];
    const acciones: AccionFirmante[] = [];
    const etiqueta = p
      ? `${NOMBRE_DOCUMENTO[p.tipoDocumento] ?? p.tipoDocumento} · ${p.unidad?.codigo ?? "general"} · ${p.orden}. ${NOMBRE_ACCION[p.accion] ?? p.accion}`
      : `Fila ${l.filaExcel}`;
    const base = { filaExcel: l.filaExcel, etiqueta, errores, cambios, avisos, acciones, enAviso: false, conFirmanteDespues: false };
    const escrito = (k: string) => (l.celdas[k] ?? "").trim();
    if (!l.id || !p) {
      if (escrito("titular") || escrito("subrogante") || escrito("rol_nuevo")) {
        errores.push("Este paso ya no existe en la matriz de firmas (se cambió después de descargar). Descargue una planilla nueva.");
        out.push({ ...base, estado: "error" });
      }
      continue;
    }
    if (vistos.has(l.id)) {
      errores.push("El paso está repetido en la planilla.");
      out.push({ ...base, estado: "error" });
      continue;
    }
    vistos.add(l.id);
    base.enAviso = !p.responsables.length && !notaPasoOpcional(p.tipoDocumento, p.accion);

    // Rol del paso
    let rol = roles.get(p.rol.id) ?? null;
    if (escrito("rol_nuevo")) {
      const r = buscarOpcion(escrito("rol_nuevo"), opcionesRol);
      if (!r) errores.push(`«Cambiar rol a»: «${escrito("rol_nuevo")}» no existe. Elíjalo de la lista.`);
      else if (esSuperadmin(r)) errores.push("«Cambiar rol a»: el Super Administrador no firma documentos.");
      else if (!r.activo) errores.push(`«Cambiar rol a»: ${r.nombre} está desactivado.`);
      else if (r.id !== p.rol.id) {
        const otro = rolPorRegla.get(p.reglaId);
        if (otro && otro.rolId !== r.id) errores.push(`La fila ${otro.fila} cambia este mismo paso de la matriz a otro rol (${nombreRol.get(otro.rolId)}). Deje un solo rol.`);
        else {
          rol = r;
          if (!otro) {
            rolPorRegla.set(p.reglaId, { rolId: r.id, fila: l.filaExcel });
            acciones.push({ t: "cambiar_rol", reglaId: p.reglaId, tipoDocumento: p.tipoDocumento, unidadReglaId: p.unidadRegla?.id ?? null, rolAntesId: p.rol.id, rolId: r.id });
            cambios.push(
              `Cambiar el rol del paso en la matriz: ${nombreRol.get(p.rol.id) ?? p.rol.nombre} → ${nombreRol.get(r.id)} (${p.origen === "UNIDAD" && p.unidadRegla ? `excepción de ${p.unidadRegla.codigo}` : "regla general: vale para todas las unidades que la usan"}).`,
            );
          } else avisos.push(`El cambio de rol de este paso ya lo pide la fila ${otro.fila}.`);
        }
      }
    } else {
      const otro = rolPorRegla.get(p.reglaId);
      if (otro) rol = roles.get(otro.rolId) ?? rol;
    }
    if (!rol) errores.push("El rol del paso no existe en el LIMS: corrija la matriz de firmas.");

    // Personas
    const leerPersona = (k: "titular" | "subrogante") => {
      const t = escrito(k);
      if (!t) return null;
      const per = buscarOpcion(t, opcionesPersona);
      if (!per) {
        errores.push(`Usuario ${k}: «${t}» no existe. Elíjalo de la lista de personas activas.`);
        return null;
      }
      if (!per.activo) {
        errores.push(`Usuario ${k}: ${per.username} no está activo o es un usuario plantilla; no puede firmar.`);
        return null;
      }
      return per;
    };
    const titular = leerPersona("titular");
    const subrogante = leerPersona("subrogante");
    if (titular && subrogante && titular.id === subrogante.id) errores.push("El titular y el subrogante deben ser personas distintas.");
    if ((titular || subrogante) && !p.unidadPaso && rol && alcanceDeRol(rol) !== "GLOBAL")
      errores.push("No se encontró la unidad donde se firma este paso (revise el nivel de unidad del paso en la matriz).");

    if (!errores.length && rol) {
      const global = alcanceDeRol(rol) === "GLOBAL";
      const unidadId = global ? null : p.unidadPaso?.id ?? null;
      const jefatura = esRolJefatura(rol) && !!p.unidadPaso;
      const donde = unidadId ? (p.unidadPaso?.codigo ?? "?") : "todo el IDIC";
      for (const [quien, via] of [
        [titular, "titular"],
        [subrogante, "subrogante"],
      ] as const) {
        if (!quien) continue;
        // Rol en la unidad
        const k = `${quien.id}|${rol.id}|${unidadId ?? ""}`;
        const yaTiene = tenencias.find((t) => t.usuarioId === quien.id && t.rolId === rol!.id && (t.unidadId ?? null) === unidadId && abierta(t, ahora));
        if (!yaTiene) {
          const cerrada = tenencias.find((t) => t.usuarioId === quien.id && t.rolId === rol!.id && (t.unidadId ?? null) === unidadId);
          acciones.push({ t: "agregar_rol", usuarioId: quien.id, username: quien.username, rolId: rol.id, unidadId, reabreId: cerrada?.id ?? null });
          cambios.push(`${quien.username} recibe el rol ${nombreRol.get(rol.id)} en ${donde}.`);
          if (cerrada) cerrada.vigenteHasta = null;
          else tenencias.push({ id: `nuevo:${k}`, usuarioId: quien.id, rolId: rol.id, unidadId, vigenteDesde: ahora, vigenteHasta: null });
          rolPlan.set(k, l.filaExcel);
        } else if (rolPlan.has(k) && rolPlan.get(k) !== l.filaExcel) {
          avisos.push(`${quien.username} ya recibe ${nombreRol.get(rol.id)} en ${donde} por la fila ${rolPlan.get(k)}.`);
        }
        // Jefatura de la unidad
        if (jefatura) {
          const u = p.unidadPaso!.id;
          const kj = `${u}|${via}`;
          const plan = jefaturaPlan.get(kj);
          if (plan && plan.usuarioId !== quien.id) {
            errores.push(`La fila ${plan.fila} nombra a otra persona como ${via} de ${p.unidadPaso!.codigo}. Deje una sola.`);
            continue;
          }
          const actual = jefes.filter((j) => j.unidadId === u && j.rol === via);
          if (actual.some((j) => j.usuarioId === quien.id)) continue;
          const anterior = actual[0] ?? null;
          acciones.push({ t: "jefatura", usuarioId: quien.id, username: quien.username, unidadId: u, rol: via, reemplazaA: anterior ? personas.get(anterior.usuarioId)?.username ?? anterior.nombre : null });
          cambios.push(`${quien.username} queda como ${via} de ${p.unidadPaso!.codigo}${anterior ? ` (reemplaza a ${personas.get(anterior.usuarioId)?.username ?? anterior.nombre})` : ""}.`);
          // Estado simulado: una persona tiene un solo papel por unidad (PK unidad+usuario).
          for (let i = jefes.length - 1; i >= 0; i--)
            if (jefes[i].unidadId === u && (jefes[i].rol === via || jefes[i].usuarioId === quien.id)) jefes.splice(i, 1);
          jefes.push({ unidadId: u, usuarioId: quien.id, nombre: quien.nombre, rol: via });
          jefaturaPlan.set(kj, { usuarioId: quien.id, fila: l.filaExcel });
        }
      }
      if (errores.length) {
        acciones.length = 0;
        cambios.length = 0;
      }
    }
    out.push({ ...base, estado: errores.length ? "error" : acciones.length ? "listo" : "sin_cambios" });
  }

  // ¿Quién podrá firmar cada paso después de aplicar? (mismo responsablesDe que la emisión)
  const nombres = new Map(d.personas.map((p) => [p.id, p.nombre]));
  const tenenciasRol: TenenciaRol[] = tenencias
    .filter((t) => personas.get(t.usuarioId)?.activo)
    .map((t) => ({ usuarioId: t.usuarioId, nombre: nombres.get(t.usuarioId) ?? "", rolCodigo: roles.get(t.rolId)?.codigo ?? "?", aliasDe: roles.get(t.rolId)?.aliasDe ?? null, unidadId: t.unidadId, vigenteDesde: t.vigenteDesde, vigenteHasta: t.vigenteHasta }));
  const jefesActivos = jefes.filter((j) => personas.get(j.usuarioId)?.activo);
  const pendientes: string[] = [];
  const porId = new Map(out.map((f) => [f.filaExcel, f]));
  const filaDe = new Map(leidas.map((l) => [l.id, l.filaExcel]));
  for (const p of d.pasos) {
    const cambio = rolPorRegla.get(p.reglaId);
    const rol = roles.get(cambio?.rolId ?? p.rol.id);
    let con = p.responsables.length > 0 && !cambio;
    if (!con && rol && p.unidadPaso) {
      const rf: RolFirma = { id: rol.id, codigo: rol.codigo, nombre: rol.nombre, nivel: rol.nivel, alcance: rol.alcance, aliasDe: rol.aliasDe };
      con = responsablesDe(rf, p.unidadPaso as NodoUnidad, jefesActivos, tenenciasRol, ahora).length > 0;
      // El responsable alternativo de hoy sigue valiendo si no cambió el rol.
      if (!con && !cambio) con = p.responsables.some((r) => r.via === "alternativo");
    }
    const f = porId.get(filaDe.get(idFila(p)) ?? -1);
    if (f) f.conFirmanteDespues = con;
    if (!con && !notaPasoOpcional(p.tipoDocumento, p.accion))
      pendientes.push(
        `${NOMBRE_DOCUMENTO[p.tipoDocumento] ?? p.tipoDocumento} · ${p.unidad ? p.unidad.codigo : "regla general"} · paso ${p.orden} (${NOMBRE_ACCION[p.accion] ?? p.accion}): ${rol?.nombre ?? p.rol.nombre}${p.unidadPaso ? ` de ${p.unidadPaso.codigo}` : ""}`,
      );
  }
  return { filas: out, resumen: resumenAdmin(out), pendientes };
}
