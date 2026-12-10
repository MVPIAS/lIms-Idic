/**
 * Circuito de la cotización · reglas PURAS (circuito-cotizacion.spec.ts).
 * Contrato: docs/FLUJO_COTIZACION_ENCUESTAS.md · EP-00 pasos 2.3–2.8, 3.4 y 4.1.
 *
 *   1 Elaboración (Ejecutivo) → 2 Costeo del laboratorio (Jefe de Laboratorio:
 *   FORM06 + FORM05) → 3 V°B° del laboratorio y del departamento → 4 Firma del
 *   Jefe DCO (matriz COTIZACION) → 5 Envío al cliente → 6 Aceptación y OT.
 *
 * Como la «Ruta de la OT» (ot/avance-ot.ts), la etapa NO se guarda: se deduce
 * de lo que existe, y una sola función da la barra y el «Siguiente paso · Le
 * toca a».
 */

/* --------------------------------------------------------------- solicitud --- */

import { textoEnFrase } from "../common/medios-envio";

export type EstadoSolicitud =
  | "solicitado"
  | "respondido"
  | "vb_lab"
  | "aprobado"
  | "devuelto"
  | "rechazado"
  // heredados del costeo D2 (sin circuito): no bloquean ni cuentan
  | "estimado"
  | "consolidado";

export type NivelesVb = "lab_depto" | "lab" | "ninguno";
export type RespuestaLab = "aceptar" | "aceptar_con_comentario" | "rechazar";
export type NivelVb = "lab" | "depto";

export const ETIQUETA_SOLICITUD: Record<string, string> = {
  solicitado: "Solicitada al laboratorio",
  respondido: "Respondida · espera V°B° del laboratorio",
  vb_lab: "Con V°B° del laboratorio · espera V°B° del departamento",
  aprobado: "Con V°B°",
  devuelto: "Devuelta al laboratorio",
  rechazado: "El laboratorio no realiza el servicio",
  estimado: "Estimación (sin circuito)",
  consolidado: "Consolidada (sin circuito)",
};

export function nivelesVb(valor: string | null | undefined): NivelesVb {
  const v = String(valor ?? "").trim().toLowerCase();
  // COM-09 (IDIC 17-11-2026): el V°B° lo da solo el Jefe de Laboratorio.
  return v === "lab_depto" || v === "ninguno" ? v : "lab";
}

export const siNo = (valor: string | null | undefined, def: boolean): boolean => {
  const v = String(valor ?? "").trim().toLowerCase();
  if (["si", "sí", "true", "1", "s"].includes(v)) return true;
  if (["no", "false", "0", "n"].includes(v)) return false;
  return def;
};

/** El laboratorio responde (o vuelve a responder) solo una solicitud pendiente o devuelta. */
export const puedeResponder = (estado: string) => estado === "solicitado" || estado === "devuelto";

/** Estado de la solicitud tras la respuesta del laboratorio. */
export function estadoTrasRespuesta(respuesta: RespuestaLab, niveles: NivelesVb): EstadoSolicitud {
  if (respuesta === "rechazar") return "rechazado";
  return niveles === "ninguno" ? "aprobado" : "respondido";
}

/** Nivel de V°B° que falta en la solicitud (null = ninguno). */
export function nivelVbPendiente(estado: string, niveles: NivelesVb): NivelVb | null {
  if (niveles === "ninguno") return null;
  if (estado === "respondido") return "lab";
  if (estado === "vb_lab" && niveles === "lab_depto") return "depto";
  return null;
}

/** Estado tras dar o devolver el V°B° de un nivel. */
export function estadoTrasVb(nivel: NivelVb, niveles: NivelesVb, accion: "dar" | "devolver"): EstadoSolicitud {
  if (accion === "devolver") return "devuelto";
  if (nivel === "lab" && niveles === "lab_depto") return "vb_lab";
  return "aprobado";
}

/**
 * F025 · Comercial cambia las líneas después del V°B° del costeo: el V°B° dado
 * ya no vale y se vuelve a pedir antes de la firma. Devuelve el estado al que
 * vuelve la solicitud (null = no cambia).
 */
export function estadoTrasCambioLineas(estado: string, niveles: NivelesVb): EstadoSolicitud | null {
  if (niveles === "ninguno") return null;
  return estado === "vb_lab" || estado === "aprobado" ? "respondido" : null;
}

/** Huella de las líneas para saber si cambió lo cotizado (ensayo o texto, muestra, cantidad y precio). */
export interface LineaHuella {
  catEnsayoId?: string | null;
  descripcion?: string | null;
  tipo?: string | null;
  muestraN?: number | null;
  cantidad?: number | string | null;
  precioUnitario?: number | string | null;
}
export function lineasCambiaron(antes: LineaHuella[], despues: LineaHuella[]): boolean {
  const n = (v: unknown) => (v === null || v === undefined || v === "" ? "" : String(Number(v)));
  const h = (l: LineaHuella) =>
    [l.catEnsayoId ?? `libre:${l.tipo ?? ""}:${String(l.descripcion ?? "").trim()}`, l.muestraN ?? "", n(l.cantidad ?? 1), n(l.precioUnitario)].join("|");
  const a = antes.map(h).sort();
  const d = despues.map(h).sort();
  return a.length !== d.length || a.some((x, i) => x !== d[i]);
}

/** Una fila por id, en el orden en que llegan (bandeja del laboratorio, F029). */
export function unicasPorId<T extends { id: string }>(filas: T[]): T[] {
  const vistos = new Set<string>();
  return filas.filter((f) => (vistos.has(f.id) ? false : (vistos.add(f.id), true)));
}

/** Solicitudes que forman parte del circuito (con laboratorio; las heredadas D2 no cuentan). */
export interface SolicitudCircuito {
  id: string;
  estado: string;
  unidad: string | null;
  numero?: string | null;
}
const delCircuito = (s: SolicitudCircuito[]) => s.filter((x) => x.unidad && !["estimado", "consolidado"].includes(x.estado));
const nombreSol = (s: SolicitudCircuito) => `${s.numero ? `${s.numero} · ` : ""}${s.unidad ?? "laboratorio"}`;

/* ------------------------------------------------------------- cotización --- */

export type FirmaEstado = "revision" | "pendiente" | "firmada" | "devuelta" | null;
/** Paso que devolvió la cotización al ejecutivo (align_revision_cotizacion_0912.sql). */
export type DevueltaEn = "revision" | "firma" | null;
/** Resultado del paso REVISA del último envío: aprobada · sin_revisor (pasó directo a firma) · null. */
export type RevisionResultado = "aprobada" | "sin_revisor" | null;

export interface CotizacionCircuito {
  codigo: string;
  estado: string;
  /** historico (anterior al circuito) | r1 */
  circuito: string | null;
  firmaEstado: FirmaEstado;
  lineas: number;
}

export interface ConfigCircuito {
  niveles: NivelesVb;
  exigirConsulta: boolean;
  exigirFirma: boolean;
}

/** ¿Se puede editar el contenido? No mientras está en firma ni ya firmada. */
export function motivoNoEditable(firmaEstado: FirmaEstado): string | null {
  if (firmaEstado === "revision")
    return "La cotización está en revisión del Jefe de Ventas: no se puede editar. Pida que se la devuelvan con observaciones si necesita corregirla.";
  if (firmaEstado === "pendiente")
    return "La cotización está en firma del Jefe DCO: no se puede editar. Pida que se la devuelvan si necesita corregirla.";
  if (firmaEstado === "firmada")
    return "La cotización ya está firmada (emitida): no se puede editar aquí. Para cambiarla, edítela indicando el motivo: vuelve a Autorización pendiente del Jefe DCO.";
  return null;
}

/** Motivo mínimo de una modificación de una cotización en firma o firmada. */
export const MIN_MOTIVO_MODIFICACION = 5;

/**
 * Modificación de una cotización ya enviada a firma o firmada por el Jefe DCO y
 * no aceptada (quinto envío del IDIC, 21-11-2026 · §4.1): se permite editar,
 * con motivo; la cotización vuelve a «Autorización pendiente» (en firma del
 * Jefe DCO) y queda la traza (usuario, fecha, versión anterior). NO se anula
 * ni se crea otra, para no inflar las estadísticas de nulas.
 *
 *  · `requiere` = la edición es una modificación con traza (Abierta del
 *    circuito r1, en firma o firmada).
 *  · `error`    = falta el motivo.
 * Aceptada → reapertura COM-02 (otro flujo); el resto, la regla general.
 */
export function reglaModificacion(
  c: Pick<CotizacionCircuito, "estado" | "circuito" | "firmaEstado">,
  motivo: string | null | undefined,
): { requiere: boolean; error: string | null } {
  const requiere = c.estado === "abierta" && (c.firmaEstado === "pendiente" || c.firmaEstado === "firmada");
  if (!requiere) return { requiere: false, error: null };
  const m = String(motivo ?? "").trim();
  if (m.length < MIN_MOTIVO_MODIFICACION)
    return {
      requiere,
      error: `La cotización ${c.firmaEstado === "firmada" ? "ya está firmada por el Jefe DCO" : "está en firma del Jefe DCO"}: indique el motivo de la modificación (mínimo ${MIN_MOTIVO_MODIFICACION} caracteres). Al guardar vuelve a Autorización pendiente.`,
    };
  return { requiere, error: null };
}

/**
 * Lo que falta para enviar a firma (y para firmar): Abierta, en elaboración o
 * devuelta, con líneas, y cada consulta al laboratorio con su V°B° completo.
 */
/**
 * Nueva firma de una versión reabierta (COM-02 · auditoría 17-11-2026): la
 * cotización Aceptada cuyo valor final se registró vuelve a firma del Jefe DCO.
 * No repite las consultas al laboratorio (el V°B° es de la versión aceptada).
 */
export const esRefirmaReapertura = (c: Pick<CotizacionCircuito, "estado" | "circuito" | "firmaEstado">) =>
  c.estado === "aceptada" && c.circuito === "r1" && (c.firmaEstado === "pendiente" || c.firmaEstado === "devuelta");

export function faltantesParaFirma(c: CotizacionCircuito, solicitudes: SolicitudCircuito[], cfg: ConfigCircuito, etapa: "enviar" | "revisar" | "firmar"): string[] {
  const f: string[] = [];
  const refirma = esRefirmaReapertura(c);
  if (c.estado !== "abierta" && !refirma) f.push(`La cotización ${c.codigo} no está Abierta (está «${c.estado}»).`);
  if (etapa === "enviar" && c.firmaEstado === "revision") f.push("Ya está enviada: está en revisión del Jefe de Ventas.");
  if (etapa === "enviar" && c.firmaEstado === "pendiente") f.push("Ya está enviada a firma del Jefe DCO.");
  if (etapa === "enviar" && c.firmaEstado === "firmada") f.push("Ya está firmada.");
  if (etapa === "revisar" && c.firmaEstado !== "revision") f.push("La cotización no está en revisión: el ejecutivo debe enviarla primero (o ya fue revisada).");
  if (etapa === "firmar" && c.firmaEstado === "revision") f.push("La cotización aún está en revisión del Jefe de Ventas: se firma una vez aprobada la revisión.");
  else if (etapa === "firmar" && c.firmaEstado !== "pendiente") f.push("La cotización no está enviada a firma: el ejecutivo debe enviarla primero.");
  if (c.lineas < 1) f.push("La cotización no tiene líneas.");
  if (refirma) return f;
  const sol = delCircuito(solicitudes);
  for (const s of sol) {
    if (s.estado === "rechazado") f.push(`El laboratorio ${s.unidad} indicó que no realiza el servicio (${nombreSol(s)}): retire la solicitud o anule la cotización.`);
    else if (s.estado !== "aprobado") f.push(`Falta la respuesta o el V°B° de ${nombreSol(s)} (${ETIQUETA_SOLICITUD[s.estado] ?? s.estado}).`);
  }
  if (cfg.exigirConsulta && !sol.some((s) => s.estado === "aprobado"))
    f.push("Debe consultar al laboratorio (fechas y costo) y contar con su V°B° antes de la firma.");
  return f;
}

/* --------------------------------------------------------------- revisión --- */

/**
 * Paso REVISA de la matriz COTIZACION (esquema de roles del IDIC, 02-12-2026):
 * el Jefe de Ventas revisa la cotización antes de la firma del Jefe
 * del Departamento Comercial.
 *   · `pasoConfigurado` = la matriz tiene un paso REVISA activo.
 *   · `revisores`       = quienes lo resuelven (titular, subrogante, asignación
 *                         o alternativo), con la versión de la matriz del envío.
 *                         Desde align_jefe_ventas_1012.sql: rol Jefe de Ventas
 *                         en SVT, la jefatura titular o subrogante de SVT y, como
 *                         alternativo, el Jefe de Sección asignado en SVT.
 */
export interface RevisionMatriz {
  pasoConfigurado: boolean;
  revisores: { id: string; nombre: string }[];
}

/**
 * A dónde va la cotización al enviarla. Con revisores, a revisión. Sin nadie
 * asignado al paso REVISA (o sin paso REVISA en la matriz), la cotización NO se
 * detiene (decisión del usuario, 09-12-2026): pasa directo a firma del Jefe DCO
 * y la bitácora deja «sin revisor asignado». Es distinto del criterio de los
 * documentos emitidos (reglas-emision.ts · pasosDesdeMatriz), donde un paso
 * obligatorio sin responsables impide emitir: aquí se pidió expresamente que
 * la falta de revisor no bloquee la venta.
 */
export function destinoEnvio(r: RevisionMatriz): {
  firmaEstado: "revision" | "pendiente";
  revisionResultado: RevisionResultado;
  sinRevisor: string | null;
} {
  if (r.revisores.length) return { firmaEstado: "revision", revisionResultado: null, sinRevisor: null };
  return {
    firmaEstado: "pendiente",
    revisionResultado: "sin_revisor",
    sinRevisor: r.pasoConfigurado
      ? "Sin revisor asignado: nadie activo tiene el rol Jefe de Ventas ni la jefatura de la Sección Ventas (paso REVISA de la matriz COTIZACION); pasa directo a firma del Jefe DCO."
      : "Sin revisor asignado: la matriz COTIZACION no tiene paso REVISA; pasa directo a firma del Jefe DCO.",
  };
}

/**
 * ¿Puede `usuarioId` aprobar o devolver la revisión? Debe estar designado por
 * el paso REVISA y la cotización debe estar en revisión.
 *
 * EXCEPCIÓN EXPLÍCITA A LA SEPARACIÓN DE FUNCIONES (decisión del usuario,
 * 09-12-2026, «aunque se repita el usuario validador»): quien ELABORÓ la
 * cotización SÍ puede revisarla si la matriz también lo designa revisor (tiene
 * los roles Comercial y Jefe de Sección en SVT). Por eso esta regla recibe a
 * quien elaboró y, a propósito, NO lo usa para bloquear; tampoco se reutiliza
 * decidirFirma (plantilla-render/reglas-emision.ts), que impide firmar a quien
 * ya firmó otro paso. La excepción vale solo para ELABORA → REVISA de la
 * cotización; la firma del Jefe DCO sigue con su regla de siempre.
 */
export function motivoNoRevisa(
  c: Pick<CotizacionCircuito, "codigo" | "firmaEstado">,
  revisores: { id: string; nombre: string }[],
  usuarioId: string | null,
  _elaboradoPor?: string | null,
): string | null {
  if (c.firmaEstado !== "revision") return `La cotización ${c.codigo} no está en revisión.`;
  if (!usuarioId || !revisores.some((r) => r.id === usuarioId))
    return `Según la matriz de firmas COTIZACION, la revisa el Jefe de Ventas${revisores.length ? ` (${revisores.map((r) => r.nombre).join(", ")})` : ""}.`;
  return null;
}

/** Motivo mínimo de una devolución con observaciones (mismo mínimo que la devolución de firma en pantalla). */
export const MIN_OBSERVACION_DEVOLUCION = 3;

/** Regla de aceptación: una cotización del circuito nuevo se acepta firmada (si así está configurado). */
export function motivoNoAceptable(c: CotizacionCircuito, cfg: ConfigCircuito): string | null {
  if (!cfg.exigirFirma || c.circuito !== "r1") return null;
  if (c.firmaEstado === "firmada") return null;
  return `La cotización ${c.codigo} aún no está firmada por el Jefe del Departamento Comercial: no se puede registrar la aceptación. Envíela a firma y, una vez firmada, envíela al cliente.`;
}

/** ¿Se puede enviar al cliente? Firmada (o histórica) y Abierta o Aceptada. */
export function motivoNoEnviable(c: CotizacionCircuito): string | null {
  if (!["abierta", "aceptada"].includes(c.estado)) return `La cotización ${c.codigo} está «${c.estado}»: no se envía al cliente.`;
  if (c.circuito === "r1" && c.firmaEstado !== "firmada")
    return `La cotización ${c.codigo} aún no está firmada por el Jefe DCO: solo se envía al cliente una cotización firmada.`;
  return null;
}

/* ------------------------------------------------------------------- ruta --- */

export type EstadoEtapa = "hecho" | "en_curso" | "pendiente" | "no_aplica" | "bloqueado";
export type PestanaCot = "datos" | "laboratorio" | "documento" | "envio" | "aceptacion" | "bitacora";

export interface Etapa { clave: string; titulo: string; estado: EstadoEtapa; detalle: string | null }
export interface LeToca { rol: string; unidad: string | null; personas: string[] }
export interface Accion { texto: string; pestana: PestanaCot; permisos: string[]; usuarios?: string[]; unidadId?: string | null }
export interface Siguiente { etapa: string; texto: string; leToca: LeToca | null; accion: Accion | null }

export interface SolicitudRuta extends SolicitudCircuito {
  unidadId: string | null;
  /** Responsables del V°B° pendiente (si lo hay). */
  vb?: { nivel: NivelVb; rol: string; unidad: string | null; personas: { id: string; nombre: string }[] } | null;
}

export interface HechosCotizacion extends CotizacionCircuito {
  firmaDevueltaMotivo?: string | null;
  firmadaPor?: string | null;
  enviadaAt?: Date | string | null;
  enviadaMedio?: string | null;
  /** Texto del medio en «Parámetros del sistema › medio_envio» (frente f5). */
  enviadaMedioTexto?: string | null;
  ot?: { codigo: string } | null;
  /** Pre-cotización: no se acepta ni genera OT, así que su ruta no tiene esa etapa (F037). */
  precotizacion?: boolean;
  solicitudes: SolicitudRuta[];
  /** Responsables del paso FIRMA de la matriz COTIZACION. */
  firmantes: { id: string; nombre: string }[];
  /** Paso REVISA de la matriz (sin el dato, la ruta no muestra la etapa de revisión). */
  revision?: RevisionMatriz | null;
  revisionResultado?: RevisionResultado;
  revisadaPor?: string | null;
  devueltaEn?: DevueltaEn;
}

export interface RutaCotizacion {
  etapas: Etapa[];
  etapaActual: string | null;
  siguiente: Siguiente | null;
  avisos: string[];
}

const et = (clave: string, titulo: string, estado: EstadoEtapa, detalle?: string | null): Etapa => ({ clave, titulo, estado, detalle: detalle ?? null });
const EJECUTIVO: LeToca = { rol: "Ejecutivo de Ventas", unidad: "SVT", personas: [] };

export function calcularRutaCotizacion(h: HechosCotizacion, cfg: ConfigCircuito): RutaCotizacion {
  const avisos: string[] = [];
  const sol = delCircuito(h.solicitudes) as SolicitudRuta[];
  const cerrada = ["anulada", "expirada", "rechazada"].includes(h.estado);
  const aceptada = h.estado === "aceptada";
  const historica = h.circuito !== "r1";
  // COM-02 · reapertura: «Reabierta» se corrige y se registra el valor final;
  // al registrarlo vuelve a Aceptada y (circuito r1) a firma del Jefe DCO.
  const reabierta = h.estado === "reabierta";
  const refirma = esRefirmaReapertura(h);
  const yaAceptada = aceptada || reabierta;

  // 2 · Costeo
  const respondidas = sol.filter((s) => !["solicitado", "devuelto"].includes(s.estado));
  const costeo: Etapa = !sol.length
    ? et("costeo", "Costeo del laboratorio", cfg.exigirConsulta && !historica && !aceptada ? "pendiente" : "no_aplica", cfg.exigirConsulta ? "Sin consulta al laboratorio" : "Sin consulta al laboratorio (opcional)")
    : et(
        "costeo",
        "Costeo del laboratorio",
        respondidas.length === sol.length ? "hecho" : respondidas.length ? "en_curso" : "pendiente",
        `${respondidas.length} de ${sol.length} ${sol.length === 1 ? "respondida" : "respondidas"}`,
      );

  // 3 · V°B°
  const rechazadas = sol.filter((s) => s.estado === "rechazado");
  const aprobadas = sol.filter((s) => s.estado === "aprobado");
  const tituloVb = cfg.niveles === "lab" ? "V°B° del laboratorio" : "V°B° laboratorio y departamento";
  const vb: Etapa =
    !sol.length || cfg.niveles === "ninguno"
      ? et("vb", tituloVb, "no_aplica", cfg.niveles === "ninguno" ? "No exigido (configuración)" : null)
      : rechazadas.length
        ? et("vb", tituloVb, "bloqueado", `${rechazadas.map((s) => s.unidad).join(", ")} no realiza el servicio`)
        : et(
            "vb",
            tituloVb,
            aprobadas.length === sol.length ? "hecho" : sol.some((s) => ["respondido", "vb_lab", "aprobado"].includes(s.estado)) ? "en_curso" : "pendiente",
            `${aprobadas.length} de ${sol.length} con V°B°`,
          );

  // 4a · Revisión del Jefe de Ventas (paso REVISA de la matriz)
  const devueltaRevision = h.firmaEstado === "devuelta" && h.devueltaEn === "revision";
  const conRevision = !historica && (!!h.revision || h.firmaEstado === "revision" || !!h.revisionResultado || devueltaRevision);
  const TIT_REV = "Revisión del Jefe de Sección Ventas";
  const revision: Etapa | null = !conRevision
    ? null
    : h.firmaEstado === "revision"
      ? et("revision", TIT_REV, "en_curso", "En revisión")
      : devueltaRevision
        ? et("revision", TIT_REV, "bloqueado", `Devuelta con observaciones${h.firmaDevueltaMotivo ? `: ${h.firmaDevueltaMotivo}` : ""}`)
        : h.revisionResultado === "aprobada" && (h.firmaEstado === "pendiente" || h.firmaEstado === "firmada" || h.firmaEstado === "devuelta")
          ? et("revision", TIT_REV, "hecho", h.revisadaPor ? `Revisada por ${h.revisadaPor}` : "Revisada")
          : h.revisionResultado === "sin_revisor" && h.firmaEstado
            ? et("revision", TIT_REV, "no_aplica", "Sin revisor asignado: pasó directo a firma")
            : !h.firmaEstado && h.revision && !h.revision.revisores.length
              ? et("revision", TIT_REV, "no_aplica", "Sin revisor asignado en la matriz: pasará directo a firma")
              : h.firmaEstado
                ? et("revision", TIT_REV, "no_aplica", "Sin revisión en este envío")
                : et("revision", TIT_REV, "pendiente", null);

  // 4 · Firma
  const firma: Etapa = historica
    ? et("firma", "Firma del Jefe DCO", "no_aplica", "Cotización anterior al circuito de firma")
    : h.firmaEstado === "firmada"
      ? et("firma", "Firma del Jefe DCO", "hecho", h.firmadaPor ? `Firmada por ${h.firmadaPor}` : "Firmada")
      : h.firmaEstado === "pendiente"
        ? et("firma", "Firma del Jefe DCO", "en_curso", "En firma")
        : h.firmaEstado === "devuelta" && !devueltaRevision
          ? et("firma", "Firma del Jefe DCO", "bloqueado", `Devuelta${h.firmaDevueltaMotivo ? `: ${h.firmaDevueltaMotivo}` : ""}`)
          : et("firma", "Firma del Jefe DCO", "pendiente", null);

  // 5 · Envío
  const envio: Etapa = h.enviadaAt
    ? et("envio", "Envío al cliente", "hecho", h.enviadaMedio ? `Por ${h.enviadaMedioTexto ? textoEnFrase(h.enviadaMedioTexto) : h.enviadaMedio}` : "Enviada")
    : yaAceptada || cerrada
      ? et("envio", "Envío al cliente", "no_aplica", "Sin registro de envío")
      : et("envio", "Envío al cliente", "pendiente", null);

  // 6 · Aceptación
  const aceptacion: Etapa = yaAceptada
    ? et("aceptacion", "Aceptación y OT", "hecho", h.ot ? `OT ${h.ot.codigo}` : "Aceptada")
    : h.estado === "anulada"
      ? et("aceptacion", "Aceptación y OT", "no_aplica", "Anulada")
      : h.estado === "expirada"
        ? et("aceptacion", "Aceptación y OT", "bloqueado", "Vencida: ya no se puede aceptar")
        : et("aceptacion", "Aceptación y OT", "pendiente", null);

  // Una cotización aceptada o cerrada no deja pasos atrás «pendientes» (salvo
  // la nueva firma de la versión reabierta, que sí está pendiente).
  const cerrar = (e: Etapa): Etapa =>
    (yaAceptada || cerrada) && e.estado !== "hecho" && e.estado !== "no_aplica" && !(refirma && e.clave === "firma") ? { ...e, estado: "no_aplica" } : e;
  const etapas: Etapa[] = [
    et("elaboracion", "Elaboración", h.lineas > 0 ? "hecho" : "en_curso", `${h.lineas} ${h.lineas === 1 ? "línea" : "líneas"}`),
    cerrar(costeo),
    cerrar(vb),
    ...(revision ? [cerrar(revision)] : []),
    cerrar(firma),
    envio,
    ...(h.precotizacion ? [] : [aceptacion]),
    ...(reabierta
      ? [et("valor_final", "Valor final (reapertura)", "en_curso", "Corregir las líneas y registrar el valor final")]
      : refirma
        ? [et("valor_final", "Valor final (reapertura)", "hecho", "Valor final registrado · vuelve a firma del Jefe DCO")]
        : []),
  ];

  if (h.estado === "anulada") avisos.push("La cotización está anulada.");
  if (h.estado === "expirada") avisos.push("La cotización venció: no se puede aceptar. Emita una nueva o anúlela.");
  if (rechazadas.length && !cerrada && !aceptada)
    avisos.push(`El laboratorio ${rechazadas.map((s) => s.unidad).join(", ")} indicó que no realiza el servicio.`);

  const actual = etapas.find((e) => e.estado !== "hecho" && e.estado !== "no_aplica") ?? null;
  return { etapas, etapaActual: actual?.clave ?? null, siguiente: cerrada || !actual ? null : siguiente(actual.clave, h, sol, cfg), avisos };
}

function siguiente(clave: string, h: HechosCotizacion, sol: SolicitudRuta[], cfg: ConfigCircuito): Siguiente | null {
  const nombre = (s: SolicitudRuta) => nombreSol(s);
  if (clave === "elaboracion")
    return { etapa: clave, texto: "Agregar las líneas de la cotización", leToca: EJECUTIVO, accion: { texto: "Ir a Datos", pestana: "datos", permisos: ["cotizacion.crear"] } };
  if (clave === "costeo") {
    const pend = sol.find((s) => s.estado === "solicitado" || s.estado === "devuelto");
    if (!pend)
      return {
        etapa: clave,
        texto: "Solicitar fechas y costo al laboratorio",
        leToca: EJECUTIVO,
        accion: { texto: "Ir a Laboratorio", pestana: "laboratorio", permisos: ["cotizacion.crear"] },
      };
    return {
      etapa: clave,
      texto: `${pend.estado === "devuelto" ? "Corregir y volver a responder" : "Responder"} ${nombre(pend)}: programa de trabajo${pend.numero ? " y formulario de costeo" : " y fechas"}`,
      leToca: { rol: "Jefe de Laboratorio", unidad: pend.unidad, personas: [] },
      accion: { texto: "Responder", pestana: "laboratorio", permisos: ["cotizacion.costear"], unidadId: pend.unidadId },
    };
  }
  if (clave === "vb") {
    const rech = sol.find((s) => s.estado === "rechazado");
    if (rech)
      return {
        etapa: clave,
        texto: `${rech.unidad} no realiza el servicio: retire esa solicitud (y consulte a otro laboratorio) o anule la cotización`,
        leToca: EJECUTIVO,
        accion: { texto: "Ir a Laboratorio", pestana: "laboratorio", permisos: ["cotizacion.crear"] },
      };
    const s = sol.find((x) => nivelVbPendiente(x.estado, cfg.niveles));
    if (s) {
      const nivel = nivelVbPendiente(s.estado, cfg.niveles) as NivelVb;
      const personas = s.vb?.personas ?? [];
      return {
        etapa: clave,
        texto: `Dar el V°B° ${nivel === "lab" ? "del laboratorio" : "del departamento"} a ${nombre(s)}`,
        leToca: {
          rol: s.vb?.rol ?? (nivel === "lab" ? "Jefe de Laboratorio" : "Jefe de Departamento"),
          unidad: s.vb?.unidad ?? s.unidad,
          personas: personas.map((p) => p.nombre),
        },
        accion: { texto: "Ir a V°B°", pestana: "laboratorio", permisos: ["cotizacion.vb"], usuarios: personas.map((p) => p.id) },
      };
    }
    // Aún falta la respuesta de algún laboratorio: el paso es el del costeo.
    return siguiente("costeo", h, sol, cfg);
  }
  if (clave === "valor_final")
    return {
      etapa: clave,
      texto: "Corregir las líneas de la cotización reabierta y pulsar «Registrar valor final»",
      leToca: EJECUTIVO,
      accion: { texto: "Ir a Datos", pestana: "datos", permisos: ["cotizacion.crear"] },
    };
  if (clave === "revision") {
    const revisores = h.revision?.revisores ?? [];
    if (h.firmaEstado === "revision")
      return {
        etapa: clave,
        texto: `Revisar la cotización ${h.codigo}: aprobar la revisión (pasa a firma del Jefe DCO) o devolverla con observaciones`,
        leToca: { rol: "Jefe de Ventas", unidad: "SVT", personas: revisores.map((p) => p.nombre) },
        accion: { texto: "Revisar la cotización", pestana: "documento", permisos: ["cotizacion.revisar"], usuarios: revisores.map((p) => p.id) },
      };
    return {
      etapa: clave,
      texto: h.firmaEstado === "devuelta"
        ? "Corregir lo observado por el Jefe de Ventas y volver a enviar a revisión"
        : "Revisar la vista previa y enviar a revisión del Jefe de Ventas",
      leToca: EJECUTIVO,
      accion: { texto: "Ir a Documento y firma", pestana: "documento", permisos: ["cotizacion.crear"] },
    };
  }
  if (clave === "firma") {
    const refirma = esRefirmaReapertura(h);
    if (h.firmaEstado === "pendiente")
      return {
        etapa: clave,
        texto: refirma
          ? `Revisar y firmar la nueva versión (valor final) de la cotización ${h.codigo}: «Firmar → emitir»`
          : `Revisar y firmar la cotización ${h.codigo}`,
        leToca: { rol: "Jefe del Departamento Comercial", unidad: "DCO", personas: h.firmantes.map((p) => p.nombre) },
        accion: { texto: "Ir a Documento y firma", pestana: "documento", permisos: ["cotizacion.firmar"], usuarios: h.firmantes.map((p) => p.id) },
      };
    return {
      etapa: clave,
      texto: refirma
        ? "El Jefe DCO devolvió la nueva versión: revise lo observado y vuelva a enviarla a firma"
        : h.firmaEstado === "devuelta"
          ? h.revision?.revisores.length
            ? "Corregir lo observado por el Jefe DCO y volver a enviar (pasa de nuevo por la revisión del Jefe de Ventas)"
            : "Corregir lo observado y volver a enviar a firma del Jefe DCO"
          : "Revisar la vista previa y enviar a firma del Jefe DCO",
      leToca: EJECUTIVO,
      accion: { texto: "Ir a Documento y firma", pestana: "documento", permisos: ["cotizacion.crear"] },
    };
  }
  if (clave === "envio")
    return { etapa: clave, texto: "Enviar la cotización firmada al cliente y registrar el envío", leToca: EJECUTIVO, accion: { texto: "Ir a Envío", pestana: "envio", permisos: ["cotizacion.crear"] } };
  if (clave === "aceptacion")
    return {
      etapa: clave,
      texto: "Registrar la aceptación del cliente (genera la OT)",
      leToca: EJECUTIVO,
      accion: { texto: "Ir a Aceptación", pestana: "aceptacion", permisos: ["cotizacion.aceptar"] },
    };
  return null;
}
