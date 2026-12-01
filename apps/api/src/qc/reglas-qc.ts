/**
 * Independencia en el control de calidad (QC) · LIMS IDIC. Reglas PURAS,
 * probadas en reglas-qc.spec.ts. Misma regla que en resultados (ISO/IEC 17025):
 * quien registra un control no lo aprueba.
 *
 *  · Al registrar, el sistema evalúa el control contra su criterio. Si NO lo
 *    cumple queda «rechazado»; si lo cumple queda «pendiente» de aprobación,
 *    con la evaluación automática a la vista (`evaluacion`).
 *  · Aprobar exige `resultado.revisar` y ser OTRA persona que quien lo registró.
 *  · Rechazar o volver a pendiente es un acto correctivo: basta `resultado.crear`.
 *  · Los controles anteriores a esta regla (sin `registrado_por`) los aprueba
 *    cualquiera con `resultado.revisar`.
 */

export type ResultadoQc = "aprobado" | "rechazado" | "pendiente";

/* ------------------------------------------ QC por método (BL-167) --- */

/**
 * Tipos de control: blanco, estándar, curva, duplicado y, desde el frente r4d,
 * MRC (material de referencia certificado: % de recuperación del valor
 * certificado) y patrón de verificación (% del valor del patrón).
 */
export const TIPOS_QC = ["blanco", "estandar", "curva", "duplicado", "mrc", "patron", "positivo", "negativo"] as const;
export type TipoQc = (typeof TIPOS_QC)[number];

/**
 * Criterio por defecto de cada tipo cuando ni el control ni el método lo traen.
 * Los criterios por ensayo los entrega el IDIC (EP-01 §10 P11): mientras tanto
 * rigen estos, y cada método puede fijar los suyos (cat_metodo.qc_criterios).
 */
export const CRITERIO_DEFECTO: Record<TipoQc, string> = {
  blanco: "",
  estandar: "80-120",
  curva: "0.995",
  duplicado: "10",
  mrc: "90-110",
  patron: "95-105",
  // QC microbiológico (EP-02 ALI-D6): el positivo crece (+), el negativo no (−).
  positivo: "+",
  negativo: "-",
};

/** Criterio que se aplica: el del control, el del método para ese tipo o el por defecto. */
export function criterioAplicable(tipo: string, delControl: string | null | undefined, delMetodo: Record<string, string> | null | undefined): string | null {
  if (delControl && delControl.trim()) return delControl.trim();
  const m = delMetodo?.[tipo];
  if (m && String(m).trim()) return String(m).trim().replace(/,/g, ".");
  const d = (CRITERIO_DEFECTO as Record<string, string>)[tipo];
  return d ? d : null;
}

/**
 * Lo que falta para que el QC de un método esté aprobado en la OT: con tipos
 * exigidos, un control APROBADO de cada tipo; sin tipos, uno aprobado de
 * cualquier tipo (regla anterior).
 */
export function tiposQcFaltantes(exigidos: string[] | null | undefined, aprobados: string[]): string[] {
  const t = (exigidos ?? []).filter(Boolean);
  if (!t.length) return aprobados.length ? [] : ["cualquiera"];
  return t.filter((x) => !aprobados.includes(x));
}

export function erroresConfigQc(c: { qcTipos?: string[]; qcCriterios?: Record<string, string> }): string[] {
  const e: string[] = [];
  for (const t of c.qcTipos ?? []) if (!(TIPOS_QC as readonly string[]).includes(t)) e.push(`Tipo de control desconocido: ${t}.`);
  for (const [t, v] of Object.entries(c.qcCriterios ?? {})) {
    if (!(TIPOS_QC as readonly string[]).includes(t)) e.push(`Criterio de un tipo desconocido: ${t}.`);
    else if (v && !(TIPOS_CUALITATIVOS as readonly string[]).includes(t) && !/\d/.test(String(v))) e.push(`El criterio de ${t} debe tener un número o un rango (p. ej. 90-110).`);
  }
  return e;
}

/** Estado con el que queda un control recién registrado según su evaluación automática. */
export function resultadoAlRegistrar(evaluacion: ResultadoQc): ResultadoQc {
  return evaluacion === "aprobado" ? "pendiente" : evaluacion;
}

/** Por qué el usuario no puede dejar el control en `nuevo` (null = puede). */
export function motivoNoRevisable(
  nuevo: ResultadoQc,
  control: { registradoPor: string | null; resultado?: string | null },
  usuarioId: string | undefined,
  puedeRevisar: boolean,
  observaciones?: string | null,
): { codigo: 400 | 403 | 409; mensaje: string } | null {
  if (nuevo !== "aprobado") return null;
  if (!puedeRevisar)
    return { codigo: 403, mensaje: "Aprobar un control de calidad exige el permiso «resultado.revisar» (revisor o jefatura)." };
  if (control.registradoPor && usuarioId && control.registradoPor === usuarioId)
    return {
      codigo: 409,
      mensaje:
        "Segregación de funciones (ISO/IEC 17025): quien registró el control de calidad no puede aprobarlo. Debe hacerlo otra persona.",
    };
  // Un control rechazado (no cumplió su criterio, p. ej. un negativo que creció) no
  // se aprueba sin más: queda escrito por qué se acepta.
  if (control.resultado === "rechazado" && (observaciones ?? "").trim().length < 5)
    return {
      codigo: 400,
      mensaje: "El control está rechazado: para aprobarlo indique en la observación por qué se acepta (mínimo 5 caracteres).",
    };
  return null;
}

/* ------------------------------------- QC microbiológico (EP-02 ALI-D6) --- */

/** Controles que se leen como crece (+) / no crece (−). El blanco también, si se registra así. */
export const TIPOS_CUALITATIVOS = ["positivo", "negativo"] as const;

/** Resultado esperado: el control positivo crece (+); el negativo y el blanco de medio no (−). */
export function cualitativoEsperado(tipo: string): "+" | "-" | null {
  if (tipo === "positivo") return "+";
  if (tipo === "negativo" || tipo === "blanco") return "-";
  return null;
}

/** Evaluación de un control cualitativo: aprobado si da lo esperado; si no, rechazado. */
export function evaluarCualitativo(tipo: string, obtenido: string | null | undefined): ResultadoQc {
  const e = cualitativoEsperado(tipo);
  if (!e || (obtenido !== "+" && obtenido !== "-")) return "pendiente";
  return obtenido === e ? "aprobado" : "rechazado";
}

/** Datos que exige un control microbiológico (vacío = completo). */
export function faltantesMicrobiologico(c: { tipo: string; resultadoCualitativo?: string | null; loteMedio?: string | null; cepaId?: string | null }): string[] {
  const micro = (TIPOS_CUALITATIVOS as readonly string[]).includes(c.tipo) || (c.tipo === "blanco" && !!c.resultadoCualitativo);
  if (!micro) return [];
  const f: string[] = [];
  if (c.resultadoCualitativo !== "+" && c.resultadoCualitativo !== "-") f.push("resultado (+)/(−)");
  if (!c.loteMedio || !c.loteMedio.trim()) f.push("lote del medio de cultivo");
  if (c.tipo === "positivo" && !c.cepaId) f.push("cepa de referencia ATCC");
  return f;
}

/* ------------------------------ alcance por orden interna (F070) --- */

/** Qué parte de la OT ve el usuario (AlcanceResultadoService.alcanceEnOt). */
export interface VistaQcOt {
  todo: boolean;
  labs: Set<string>;
}

/**
 * Métodos de la OT cuyo QC ve y registra el usuario. `null` = todos (alcance
 * sobre el laboratorio responsable). Con alcance solo sobre el destino de una
 * orden interna recibida, los métodos de los ensayos derivados a sus
 * laboratorios: la misma regla que la captura de resultados.
 */
export function metodosQcDelAlcance(
  vista: VistaQcOt,
  ensayos: { metodoId: string | null; unidadId: string | null }[],
): Set<string> | null {
  if (vista.todo) return null;
  const s = new Set<string>();
  for (const e of ensayos) if (e.metodoId && e.unidadId && vista.labs.has(e.unidadId)) s.add(e.metodoId);
  return s;
}

/**
 * Métodos que, aun con alcance sobre el laboratorio responsable, son SOLO de ensayos
 * derivados por orden interna a laboratorios que el usuario no tiene: su QC lo registra
 * el destino.
 */
export function metodosQcAjenos(
  vista: VistaQcOt,
  ensayos: { metodoId: string | null; unidadId: string | null; derivado?: boolean }[],
  ve: (unidadId: string | null) => boolean,
): Set<string> {
  if (!vista.todo) return new Set();
  const propio = (e: { unidadId: string | null; derivado?: boolean }) => !e.derivado || ve(e.unidadId);
  const propios = new Set(ensayos.filter(propio).map((e) => e.metodoId));
  return new Set(ensayos.filter((e) => e.metodoId && !propios.has(e.metodoId)).map((e) => e.metodoId!));
}

/** Recorta el estado del QC de la OT a los métodos visibles y recalcula lo pendiente. */
export function recortarEstadoQc<
  E extends {
    metodos: { id: string; codigo: string; nombre: string; aprobado: boolean }[];
    controles: { catMetodoId: string | null }[];
    estado: { aprobado: boolean; faltantes: { id: string; codigo: string; nombre: string }[] };
  },
>(e: E, permitidos: Set<string> | null, ajenos: Set<string> = new Set()): E {
  if (!permitidos && !ajenos.size) return e;
  const metodos = e.metodos.filter((m) => (!permitidos || permitidos.has(m.id)) && !ajenos.has(m.id));
  const faltantes = metodos.filter((m) => !m.aprobado).map(({ id, codigo, nombre }) => ({ id, codigo, nombre }));
  return {
    ...e,
    metodos,
    controles: e.controles.filter((c) => (permitidos ? !!c.catMetodoId && permitidos.has(c.catMetodoId) : !c.catMetodoId || !ajenos.has(c.catMetodoId))),
    estado: { aprobado: faltantes.length === 0, faltantes },
  };
}
