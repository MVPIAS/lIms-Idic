import { hoyChile } from "../common/fecha-chile";
/**
 * Reglas del circuito del Certificado de Calibración (puras, sin base de datos).
 *
 *   borrador ─enviar─▶ en_revision ─firmar (jefe de laboratorio)─▶ en_firma ─emitir (jefe de departamento)─▶ emitida
 *      ▲                   │                                         │                                       │
 *      └─────devolver──────┴──────────────devolver───────────────────┘                    reemitir: borrador nuevo que,
 *                                                                                          al emitirse, deja esta «reemplazada»
 *
 * Los pasos y sus responsables salen de la matriz de firmas CERTIFICADO_CALIBRACION
 * (Administración › Matriz de firmas; para la Sección Metrología: ELABORA metrólogo →
 * FIRMA jefe del laboratorio, titular o subrogante → FIRMA jefe del departamento),
 * como en el registro de firmas autorizadas del LMT (LMT-PG01 Anexo 11).
 *
 *  - Solo quien elaboró la calibración la edita y la envía (mientras es borrador); para
 *    enviarla debe figurar en el registro de firmas autorizadas para la magnitud.
 *  - Firma cada paso un responsable de ESE paso según la matriz (nadie se adelanta).
 *    Quien elaboró puede firmar el paso del jefe si es su responsable (decisión del
 *    14-10-2026: laboratorios de dos personas).
 *  - Devuelve (con motivo) un responsable del paso pendiente.
 *  - Sin matriz resoluble (sin reglas, error al resolverla o sin pasos de firma después
 *    del ELABORA) NO se envía: nadie podría firmar ni devolver (revisión r3, hallazgo 5).
 *    Las que ya estaban en el circuito sin matriz las firma quien tiene `metrologia.emitir`.
 *  - La firma ELABORA se registra aparte (orden 0 si la matriz no tiene paso ELABORA) y
 *    nunca cuenta como otro paso: cada paso se identifica por (orden, acción) (hallazgo 4).
 *  - Una calibración emitida no cambia: se reemite (nuevo certificado que la reemplaza).
 *  - Emisión por el metrólogo (decisión provisional del 18-10-2026, pendiente de
 *    confirmar con el IDIC): si la matriz da al paso de emisión un responsable
 *    ALTERNATIVO (rol Metrólogo), lo firma también un metrólogo HABILITADO para la
 *    magnitud en el registro de firmas (no basta con que el registro no la declare).
 *    La revisión del Jefe LMT o su subrogante sigue siendo obligatoria y anterior:
 *    nadie se adelanta. Quitar el alternativo en la matriz lo desactiva.
 */
export type EstadoCal = "borrador" | "en_revision" | "en_firma" | "emitida" | "reemplazada";
export type AccionCal = "EDITAR" | "ENVIAR" | "DEVOLVER" | "FIRMAR" | "EMITIR" | "REEMITIR";

export interface ContextoCal {
  estado: string;
  esAutor: boolean;
  puedeCrear: boolean;
  puedeEmitir: boolean;
  /** Calibración con resultado completo (sin él no se envía ni se emite). */
  calculada: boolean;
  /** El usuario puede firmar el paso pendiente según la matriz (sin matriz: tiene metrologia.emitir). */
  responsablePaso?: boolean;
  /** El paso pendiente es el último: firmarlo emite el certificado. */
  ultimoPaso?: boolean;
  /** Motivo por el que el usuario no está habilitado para la magnitud (registro de firmas), o null. */
  habilitacion?: string | null;
  /** Ya hay una reemisión en curso de esta calibración. */
  reemisionEnCurso?: boolean;
  /** B-028: la calibración tiene al menos un patrón del maestro (undefined = no se sabe; no bloquea). */
  tienePatron?: boolean;
  /** Por qué el usuario no puede firmar el paso pendiente (si lo sabemos), en lugar del mensaje genérico. */
  motivoPaso?: string | null;
  /** F055: separación de funciones en una reemisión (quien la elaboró no aprueba su revisión). */
  autoRevision?: string | null;
  /**
   * MET-02: el usuario es responsable del paso «Elabora» de la matriz de firmas en
   * la unidad de la calibración (el metrólogo): puede elaborar la reemisión, que
   * firma después el jefe. Así un laboratorio sin subrogante (LNF) no se bloquea.
   */
  elaboraPaso?: boolean;
}

/** Normaliza estados antiguos («calculada» = borrador guardado). */
export const estadoDe = (e: string | null | undefined): EstadoCal =>
  e === "emitida" || e === "en_revision" || e === "en_firma" || e === "reemplazada" ? e : "borrador";

const enCircuito = (e: EstadoCal) => e === "en_revision" || e === "en_firma";

/** Motivo por el que la acción no procede, o null si procede. */
export function motivoRechazo(accion: AccionCal, c: ContextoCal): string | null {
  const e = estadoDe(c.estado);
  if (e === "reemplazada") return "El certificado fue reemplazado por otro y no admite cambios";
  if (accion === "REEMITIR") {
    if (e !== "emitida") return "Solo se reemite un certificado emitido";
    if (!c.puedeCrear || !(c.puedeEmitir || c.elaboraPaso)) return "No tiene permiso para reemitir certificados de calibración";
    if (c.reemisionEnCurso) return "Ya hay una reemisión en curso de este certificado";
    return null;
  }
  if (e === "emitida") return "La calibración ya fue emitida y no admite cambios (si hay un error, reemita el certificado)";
  switch (accion) {
    case "EDITAR":
      if (e !== "borrador") return "Solo se edita una calibración en borrador (si está en revisión, el revisor debe devolverla)";
      if (!c.puedeCrear) return "No tiene permiso para registrar calibraciones";
      if (!c.esAutor) return "Solo quien elaboró la calibración puede editarla";
      return null;
    case "ENVIAR":
      if (e !== "borrador") return "Solo se envía a revisión una calibración en borrador";
      if (!c.puedeCrear) return "No tiene permiso para registrar calibraciones";
      if (!c.esAutor) return "Solo quien elaboró la calibración puede enviarla a revisión";
      if (!c.calculada) return "La calibración no tiene resultado calculado";
      if (c.habilitacion) return c.habilitacion;
      if (c.tienePatron === false)
        return "Elija al menos un patrón vigente del maestro en la hoja de control: el certificado imprime su trazabilidad (EP-04 P3.3)";
      return null;
    case "DEVOLVER":
    case "FIRMAR":
    case "EMITIR":
      if (!enCircuito(e)) return "La calibración debe estar enviada a revisión";
      if (!(c.responsablePaso ?? c.puedeEmitir)) return c.motivoPaso || "No le corresponde firmar el paso pendiente según la matriz de firmas";
      if (accion !== "DEVOLVER" && c.autoRevision) return c.autoRevision;
      if (accion !== "DEVOLVER" && !c.calculada) return "La calibración no tiene resultado calculado";
      if (accion === "FIRMAR" && (c.ultimoPaso ?? true)) return "El paso pendiente emite el certificado: use «Emitir»";
      if (accion === "EMITIR" && !(c.ultimoPaso ?? true)) return "Faltan firmas anteriores a la emisión";
      return null;
  }
  return "Acción desconocida";
}

/** Estado al que lleva cada acción (FIRMAR deja la calibración esperando el paso siguiente). */
export const ESTADO_TRAS: Record<Exclude<AccionCal, "REEMITIR">, EstadoCal> = {
  EDITAR: "borrador", ENVIAR: "en_revision", DEVOLVER: "borrador", FIRMAR: "en_firma", EMITIR: "emitida",
};

/** Acciones disponibles para mostrar en la lista. */
export function accionesDisponibles(c: ContextoCal): AccionCal[] {
  return (["EDITAR", "ENVIAR", "DEVOLVER", "FIRMAR", "EMITIR", "REEMITIR"] as AccionCal[]).filter((a) => motivoRechazo(a, c) === null);
}

/** Paso de la matriz resuelto para la calibración (subconjunto de firmas-resolver). */
export interface PasoFirmaCal {
  orden: number; accion: string; obligatorio: boolean; descripcion?: string | null;
  rol: { codigo: string; nombre: string }; unidad: { codigo: string } | null;
  responsables: { usuarioId: string; nombre: string; via: string }[];
  /** Responsable alternativo del paso según la matriz (p. ej. Metrólogo en la emisión). */
  alternativo?: { rol: { codigo: string; nombre: string } } | null;
}
export interface FirmaHecha { orden: number; usuarioId: string | null; accion: string }

/**
 * Pasos de firma de los jefes (los posteriores al ELABORA, que es el envío del metrólogo),
 * sin los opcionales que nadie puede firmar, y el paso pendiente según las firmas hechas.
 */
export function pasoPendiente(pasos: PasoFirmaCal[], firmas: FirmaHecha[]) {
  const elabora = pasos.find((p) => p.accion === "ELABORA") ?? null;
  const jefes = pasos
    .filter((p) => p.accion !== "ELABORA" && (p.obligatorio || p.responsables.length))
    .sort((a, b) => a.orden - b.orden);
  // Un paso está hecho si hay una firma con su MISMO (orden, acción): la del
  // metrólogo (ELABORA) nunca da por firmado un paso de jefe con el mismo orden.
  const hechas = new Set(firmas.filter((f) => f.accion !== "ELABORA").map((f) => clavePaso(f)));
  const pendientes = jefes.filter((p) => !hechas.has(clavePaso(p)));
  return { elabora, jefes, actual: pendientes[0] ?? null, ultimo: pendientes.length === 1 };
}

/** Identidad de un paso de la matriz (o de su firma): orden y acción. */
export const clavePaso = (p: { orden: number; accion: string }) => `${p.orden}|${p.accion}`;

/** Orden con el que se registra la firma ELABORA: el de su paso en la matriz o 0 (aparte de los pasos 1..99). */
export const ordenElabora = (elabora: PasoFirmaCal | null | undefined) => elabora?.orden ?? 0;

/**
 * Por qué no se puede enviar la calibración a revisión según su matriz de
 * firmas (null = se puede). Sin matriz que resolver, con error al resolverla o
 * sin ningún paso de firma después del ELABORA, nadie podría firmarla ni
 * devolverla: quedaría atascada en revisión.
 */
export function motivoNoEnviable(pasos: PasoFirmaCal[] | null, errorMatriz?: string | null): string | null {
  const ayuda = "Configúrela en Administración › Matriz de firmas (documento CERTIFICADO_CALIBRACION) para la unidad de la calibración o sus superiores.";
  if (errorMatriz) return `No se puede enviar: la matriz de firmas no se pudo resolver (${errorMatriz}). ${ayuda}`;
  if (!pasos) return `No se puede enviar: no hay matriz de firmas para el Certificado de Calibración. ${ayuda}`;
  if (!pasoPendiente(pasos, []).jefes.length)
    return `No se puede enviar: la matriz de firmas no tiene ningún paso de firma después del metrólogo (ELABORA). ${ayuda}`;
  const faltan = pasosSinResponsable(pasos);
  if (faltan.length) return `No se puede enviar: la matriz de firmas no tiene quién firme. ${faltan.join(" ")}`;
  return null;
}

/**
 * ¿Puede el usuario firmar el paso? Debe ser responsable; si ya firmó otro paso de jefe en
 * esta calibración, solo si es el único responsable posible (si no, quedaría bloqueada).
 */
export function puedeFirmarPaso(
  paso: PasoFirmaCal | null,
  usuarioId: string,
  firmas: FirmaHecha[],
  /** Motivo por el que NO está habilitado para firmar como alternativo (null = habilitado). */
  habilitacionAlternativo: string | null = null,
): boolean {
  if (!paso) return false;
  const mias = paso.responsables.filter((r) => r.usuarioId === usuarioId);
  if (!mias.length) return false;
  // Responsable SOLO como alternativo (p. ej. metrólogo en la emisión): exige su habilitación.
  if (mias.every((r) => r.via === "alternativo") && habilitacionAlternativo) return false;
  const yaFirmoJefe = firmas.some((f) => f.usuarioId === usuarioId && f.accion !== "ELABORA");
  return !yaFirmoJefe || paso.responsables.length === 1;
}

/** Pasos obligatorios sin nadie que pueda firmarlos (bloquearían el circuito). */
export function pasosSinResponsable(pasos: PasoFirmaCal[]): string[] {
  return pasos
    .filter((p) => p.accion !== "ELABORA" && p.obligatorio && !p.responsables.length)
    .map((p) => `Paso ${p.orden} de la matriz de firmas (${p.descripcion ?? p.rol.nombre}): nadie tiene el rol «${p.rol.nombre}» en ${p.unidad?.codigo ?? "la unidad"}. Asígnelo en Administración › Usuarios o ajuste la matriz de firmas.`);
}

/**
 * F055 · separación de funciones: en una modificación o un reemplazo de certificado,
 * quien firmó la elaboración (ELABORA) no aprueba su propia revisión técnica ni la
 * emisión; lo hace otro responsable del paso (p. ej. el subrogante).
 */
export function motivoAutoRevision(c: { esReemision: boolean; usuarioId: string | null | undefined; firmas: FirmaHecha[] }): string | null {
  if (!c.esReemision || !c.usuarioId) return null;
  const elaboro = c.firmas.some((f) => f.accion === "ELABORA" && f.usuarioId === c.usuarioId);
  return elaboro
    ? "Usted elaboró esta reemisión: la revisión técnica y la firma las hace otro responsable del paso (separación de funciones)."
    : null;
}

/**
 * Reemisión que nadie más podría firmar: quien la elaboró es el único responsable de un paso
 * obligatorio (p. ej. laboratorio sin subrogante). Se avisa ANTES de enviarla, para que no quede
 * detenida en revisión. Null = se puede enviar.
 */
export function motivoReemisionSinRevisor(pasos: PasoFirmaCal[] | null, usuarioId: string): string | null {
  const paso = (pasos ?? []).find((p) => p.accion !== "ELABORA" && p.obligatorio && p.responsables.length > 0 && p.responsables.every((r) => r.usuarioId === usuarioId));
  return paso
    ? `No se puede enviar: usted elabora esta reemisión y es la única persona que puede firmar «${paso.descripcion ?? paso.rol.nombre}». Pida que la elabore el metrólogo del laboratorio (paso «Elabora» de la matriz de firmas) o asigne un subrogante${paso.unidad?.codigo ? ` de ${paso.unidad.codigo}` : ""} en Administración › Unidades.`
    : null;
}

/**
 * F054 · motivo de la verificación pública de un certificado reemplazado. `cadena` son
 * los certificados que lo siguieron, en orden (el que lo reemplazó, el que reemplazó a
 * ese…), con su número y estado. Nombra el que lo reemplazó y, si este a su vez fue
 * reemplazado, el que está vigente hoy.
 */
export function motivoReemplazado(cadena: { numero: string | null; estado: string | null }[]): string {
  const conNumero = cadena.filter((x) => !!x.numero);
  const inmediato = conNumero[0];
  if (!inmediato) return "El certificado fue reemplazado por otro certificado.";
  const base = `El certificado fue reemplazado por el N° ${inmediato.numero}`;
  const vigente = [...conNumero].reverse().find((x) => x.estado === "emitida");
  if (!vigente || vigente.numero === inmediato.numero) return `${base}.`;
  return `${base}, que a su vez fue reemplazado; el certificado vigente es el N° ${vigente.numero}.`;
}

/**
 * F056 · la fecha de calibración no puede ser posterior a hoy en Chile.
 * Devuelve el motivo del rechazo o null.
 */
export function motivoFechaFutura(fecha: string | null | undefined, hoy: Date = new Date()): string | null {
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null;
  const h = hoyChile(hoy);
  if (fecha <= h) return null;
  const dmy = (x: string) => `${x.slice(8, 10)}-${x.slice(5, 7)}-${x.slice(0, 4)}`;
  return `La fecha de calibración (${dmy(fecha)}) no puede ser posterior a hoy (${dmy(h)}, hora de Chile).`;
}

/** Fecha de calibración válida (AAAA-MM-DD) o la de hoy en Chile. */
export function fechaCalibracion(fecha?: string | null, hoy: Date = new Date()): string {
  if (fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) && !Number.isNaN(Date.parse(fecha + "T12:00:00Z"))) return fecha;
  return hoyChile(hoy);
}

/** Código interno de la calibración (correlativo por año): no es el número del certificado. */
export const codigoCalibracion = (fecha: string, n: number) => `CAL-${fecha.slice(0, 4)}-${String(n).padStart(4, "0")}`;

/**
 * Formulario vacío a partir de la estructura de un caso: números → null,
 * textos → "", conserva la forma (filas, series, columnas) para poder escribir.
 */
export function plantillaVacia(v: any): any {
  if (Array.isArray(v)) return v.map(plantillaVacia);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plantillaVacia(x)]));
  if (typeof v === "number") return null;
  if (typeof v === "string") return "";
  return v ?? null;
}
