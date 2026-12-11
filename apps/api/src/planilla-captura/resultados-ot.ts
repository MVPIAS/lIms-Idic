/**
 * Planilla de captura de RESULTADOS DE UNA OT (todos los laboratorios, incluidas
 * las inspecciones BPCH del certificado de control, que son ensayos de la OT).
 * Funciones PURAS: arman la definición a partir de lo que devuelve
 * GET /flujo/ot/:id/resultados (lo que ve la pantalla de captura) y traducen
 * cada fila leída al cuerpo de POST /flujo/resultado/:id/valor, que es el que
 * graba (mismas reglas, alcance, auditoría y estados que la pantalla).
 * Probado en planilla-captura.spec.ts.
 */
import { motivoNoCapturable } from "../laboratorio/flujo-resultado";
import { exigeMotivoCorreccion, teniaValor } from "../laboratorio/traza";
import { sinCondicion } from "../laboratorio/especificacion";
import { numeroDe, type ColumnaPlanilla, type DefinicionPlanilla, type FilaPlanilla, type ValidarFila, type ValorCelda } from "./planilla-captura";

export const TIPO_RESULTADOS_OT = "resultados-ot";
export const VERSION_RESULTADOS_OT = 2; // 2: columnas X′ de los métodos con duplicado (QA-01)
const MAX_CAMPOS = 10;

const ESTADO_TEXTO: Record<string, string> = {
  pendiente: "Por capturar",
  capturado: "Por revisar",
  revisado_n1: "Revisado",
  aprobado: "Aprobado",
  devuelto: "Devuelto",
  rechazado: "Rechazado",
  no_ejecutado: "No ejecutado",
};
const VEREDICTO_TEXTO: Record<string, string> = { cumple: "Cumple", no_cumple: "No cumple", informativo: "Informativo", pendiente: "Pendiente" };

/** Lo que la planilla usa de cada resultado (forma de resultadosDeOt). */
export interface ResultadoDeOt {
  id: string;
  estado?: string | null;
  veredicto?: string | null;
  tipoDato?: string | null;
  evaluacion?: string | null;
  unidad?: string | null;
  limiteInf?: string | null;
  nominal?: string | null;
  limiteSup?: string | null;
  valorNumerico?: unknown;
  valorTexto?: string | null;
  resultadoFinal?: unknown;
  promedio?: unknown;
  replicas?: unknown;
  lecturas?: unknown;
  observacion?: string | null;
  fechaEnsayo?: Date | string | null;
  temperatura?: unknown;
  humedad?: unknown;
  incertidumbre?: string | null;
  valorCondicion2?: unknown;
  condicion2?: unknown;
  equipoId?: string | null;
  equipo?: { codigo: string } | null;
  equipoRequerido?: boolean;
  analitoId?: string | null;
  analitoNombre?: string | null;
  catAnalito?: { nombre?: string | null; unidad?: string | null } | null;
  catMetodo?: { codigo?: string | null; nombre?: string | null } | null;
  analito?: { nombre?: string | null } | null;
  muestra?: { codigo?: string | null; nombre?: string | null } | null;
  laboratorio?: string | null;
  laboratorioId?: string | null;
  formulaAplicable?: string | null;
  nCampos?: number;
  campos?: { nombre: string; unidad?: string | null }[];
  condicionesAmbientales?: string | null;
  qcBloqueo?: { mensaje: string } | null;
  puedo?: { capturar: boolean } | null;
  /** QA-01: el método exige duplicado (X y X′) en sus reglas de captura. */
  duplicado?: boolean;
}
export interface EquipoPlanilla {
  id: string;
  codigo: string;
  nombre?: string | null;
  unidadId?: string | null;
  apto: boolean;
}

const txt = (v: unknown) => (v == null ? "" : String(v).trim());
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/** QA-02: número con coma decimal (formato chileno) en lo que solo se muestra: «15.0» → «15,0». */
export const coma = (v: unknown) => {
  const t = txt(v);
  return /^[+-]?\d+\.\d+$/.test(t) ? t.replace(".", ",") : t;
};
const iso = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : null);
const nCamposDe = (r: ResultadoDeOt) => (r.formulaAplicable && r.nCampos ? Math.min(MAX_CAMPOS, r.nCampos) : 0);
const esAtributo = (r: ResultadoDeOt) => r.tipoDato === "atributo" && !sinCondicion(r.evaluacion);
const columnasResultado = (n: number) => ["valor", "atributo", "replicas", ...Array.from({ length: n }, (_x, i) => `C${i + 1}`)];

/** Huella del estado del resultado: si algo de esto cambia, la planilla está desactualizada. */
export function estadoResultado(r: ResultadoDeOt): string {
  return JSON.stringify([
    r.estado ?? "pendiente", txt(r.valorTexto), txt(r.valorNumerico), txt(r.resultadoFinal), txt(r.limiteInf), txt(r.nominal), txt(r.limiteSup),
    r.tipoDato ?? "", r.evaluacion ?? "", r.equipoId ?? "", iso(r.fechaEnsayo) ?? "", r.puedo?.capturar ?? null,
  ]);
}

/** Motivo por el que la fila no se puede capturar desde la planilla (null = se puede). */
export function bloqueoResultado(r: ResultadoDeOt, especial?: string | null): string | null {
  const m = motivoNoCapturable(r.estado);
  if (m) return m;
  if (r.puedo && !r.puedo.capturar)
    return "No le corresponde capturar este ensayo (es de otro laboratorio, está derivado o su rol no captura).";
  if (r.qcBloqueo) return r.qcBloqueo.mensaje;
  if (r.analitoId) return "Ensayo del catálogo antiguo (por réplicas): se corrige en la pantalla con «Corregir réplicas…».";
  if (especial) return especial;
  return null;
}

function camposTexto(r: ResultadoDeOt): string {
  const n = nCamposDe(r);
  if (!n) return "";
  return Array.from({ length: n }, (_x, i) => {
    const c = r.campos?.[i];
    return `C${i + 1}=${c ? `${c.nombre}${c.unidad ? ` (${c.unidad})` : ""}` : "campo"}`;
  }).join("; ");
}

function lecturasActuales(r: ResultadoDeOt, n: number): Record<string, string> {
  const out: Record<string, string> = {};
  const ls = Array.isArray(r.lecturas) ? (r.lecturas as Record<string, unknown>[]) : [];
  for (let c = 1; c <= n; c++) out[`C${c}`] = ls.map((l) => txt(l?.[`C${c}`])).join("; ");
  return out;
}

export function definicionResultadosOt(
  datos: { ot: { id: string; codigo: string }; resultados: ResultadoDeOt[] },
  equipos: EquipoPlanilla[],
  especiales: Map<string, string | null> = new Map(),
): DefinicionPlanilla {
  const maxCampos = Math.max(0, ...datos.resultados.map(nCamposDe));
  const dup = datos.resultados.filter((r) => r.duplicado && !esAtributo(r));
  const hayDuplicado = dup.length > 0;
  const maxCamposDuplicado = Math.max(0, ...dup.map(nCamposDe));
  const aptos = equipos.filter((e) => e.apto).map((e) => e.codigo);
  const columnas: ColumnaPlanilla[] = [
    { clave: "muestra", titulo: "Muestra", tipo: "texto", editable: false, ancho: 16 },
    { clave: "ensayo", titulo: "Ensayo / inspección", tipo: "texto", editable: false, ancho: 34 },
    { clave: "metodo", titulo: "Método", tipo: "texto", editable: false, ancho: 18 },
    { clave: "lab", titulo: "Lab.", tipo: "texto", editable: false, ancho: 7 },
    { clave: "tipo", titulo: "Tipo", tipo: "texto", editable: false, ancho: 10 },
    { clave: "unidad", titulo: "Unidad", tipo: "texto", editable: false, ancho: 9 },
    { clave: "min", titulo: "Mín.", tipo: "texto", editable: false, ancho: 9 },
    { clave: "nom", titulo: "Nominal", tipo: "texto", editable: false, ancho: 10 },
    { clave: "max", titulo: "Máx.", tipo: "texto", editable: false, ancho: 9 },
    { clave: "estado", titulo: "Estado", tipo: "texto", editable: false, ancho: 12 },
    { clave: "actual", titulo: "Valor actual", tipo: "texto", editable: false, ancho: 12 },
    { clave: "veredictoActual", titulo: "Veredicto actual", tipo: "texto", editable: false, ancho: 12 },
    ...(maxCampos || hayDuplicado ? [{ clave: "campos", titulo: "Campos de la fórmula", tipo: "texto" as const, editable: false, ancho: 30 }] : []),
    {
      clave: "valor", titulo: "Resultado", tipo: "valor", editable: true, ancho: 13, maxLargo: 120,
      ayuda: "Valor medido o Nº de fallas (coma o punto decimal). Admite texto como «< 10» o lo observado en un atributo.",
    },
    {
      clave: "atributo", titulo: "Cumple / No cumple", tipo: "lista", editable: true, ancho: 14, opciones: ["Cumple", "No cumple"],
      ayuda: "Solo en ensayos de atributo (inspecciones). «No cumple» exige observación.",
    },
    {
      clave: "replicas", titulo: "Réplicas (separadas por ;)", tipo: "texto", editable: true, ancho: 20, maxLargo: 4000,
      ayuda: "En vez del resultado: los valores de cada réplica o unidad separados por punto y coma («12,3; 12,5»). El LIMS calcula el promedio.",
    },
    ...Array.from({ length: maxCampos }, (_x, i): ColumnaPlanilla => ({
      clave: `C${i + 1}`, titulo: `C${i + 1}`, tipo: "texto", editable: true, ancho: 10, maxLargo: 400,
      ayuda: `En vez del resultado: el campo C${i + 1} de la fórmula del método (ver «Campos de la fórmula»). Varias lecturas: sepárelas con «;».`,
    })),
    // QA-01: métodos con duplicado (X y X′): una columna por determinación.
    ...(hayDuplicado
      ? [{
          clave: "valor2", titulo: "Resultado X′ (duplicado)", tipo: "valor" as const, editable: true, ancho: 13, maxLargo: 120,
          ayuda: "Solo en métodos con duplicado: la segunda determinación (X′). Con «Resultado» (X) el LIMS calcula el promedio y comprueba la diferencia.",
        }]
      : []),
    ...Array.from({ length: maxCamposDuplicado }, (_x, i): ColumnaPlanilla => ({
      clave: `C${i + 1}x`, titulo: `C${i + 1} X′`, tipo: "texto", editable: true, ancho: 10, maxLargo: 400,
      ayuda: `Solo en métodos con duplicado: el campo C${i + 1} de la segunda determinación (X′).`,
    })),
    ...(datos.resultados.some((r) => r.condicion2)
      ? [{ clave: "cond2", titulo: "2ª condición", tipo: "numero" as const, editable: true, ancho: 11, ayuda: "Valor de la segunda condición del requisito, si el ensayo la tiene." }]
      : []),
    { clave: "observacion", titulo: "Observación", tipo: "texto", editable: true, ancho: 28, maxLargo: 2000 },
    { clave: "fechaEnsayo", titulo: "Fecha y hora del ensayo", tipo: "fecha", editable: true, ancho: 18, ayuda: "Vacía = la que ya tiene el ensayo (o la hora de la carga)." },
    {
      clave: "equipo", titulo: "Equipo (código)", tipo: "lista", editable: true, ancho: 16, lista: "Equipos",
      ayuda: "Código de un equipo apto del laboratorio del ensayo (con la calibración vigente).",
    },
    { clave: "temperatura", titulo: "T (°C)", tipo: "numero", editable: true, ancho: 8, min: -80, max: 1200 },
    { clave: "humedad", titulo: "HR (%)", tipo: "numero", editable: true, ancho: 8, min: 0, max: 100 },
    { clave: "incertidumbre", titulo: "Incertidumbre", tipo: "texto", editable: true, ancho: 13, maxLargo: 60 },
    {
      clave: "motivo", titulo: "Motivo de la corrección", tipo: "texto", editable: true, ancho: 26, maxLargo: 900,
      ayuda: "Obligatorio si el ensayo ya tiene un valor capturado (mínimo 5 caracteres). Queda en el historial.",
    },
  ];

  const filas: FilaPlanilla[] = datos.resultados.map((r) => {
    const n = nCamposDe(r);
    const atributo = esAtributo(r);
    const comunes = ["observacion", "fechaEnsayo", "equipo", "incertidumbre", "motivo", ...(r.condicionesAmbientales === "no_aplica" ? [] : ["temperatura", "humedad"])];
    const editables = atributo
      ? ["atributo", "valor", ...comunes]
      : [
          "valor",
          ...(r.duplicado ? ["valor2"] : []),
          "replicas",
          ...Array.from({ length: n }, (_x, i) => `C${i + 1}`),
          ...(r.duplicado ? Array.from({ length: n }, (_x, i) => `C${i + 1}x`) : []),
          ...(r.condicion2 ? ["cond2"] : []),
          ...comunes,
        ];
    const reps = Array.isArray(r.replicas) ? (r.replicas as unknown[]).map(txt).filter(Boolean).join("; ") : "";
    return {
      id: r.id,
      estado: estadoResultado(r),
      bloqueo: bloqueoResultado(r, especiales.get(r.id) ?? null),
      editables,
      valores: {
        muestra: txt(r.muestra?.codigo),
        ensayo: txt(r.analitoNombre ?? r.catAnalito?.nombre ?? r.analito?.nombre) || "—",
        metodo: [txt(r.catMetodo?.codigo), txt(r.catMetodo?.nombre)].filter(Boolean).join(" ").slice(0, 80),
        lab: txt(r.laboratorio),
        tipo: atributo ? "Atributo" : "Numérico",
        unidad: txt(r.unidad ?? r.catAnalito?.unidad),
        min: coma(r.limiteInf),
        nom: coma(r.nominal),
        max: coma(r.limiteSup),
        estado: ESTADO_TEXTO[r.estado ?? "pendiente"] ?? txt(r.estado),
        actual: txt(r.valorTexto) || coma(r.valorNumerico),
        veredictoActual: VEREDICTO_TEXTO[r.veredicto ?? ""] ?? txt(r.veredicto),
        campos: [camposTexto(r), r.duplicado && !atributo ? "Método con duplicado: escriba X y X′" : ""].filter(Boolean).join(" · "),
        // Valores actuales de lo editable (para comparar y para no borrar lo que no se escribe).
        valor: txt(r.valorTexto) || txt(r.valorNumerico),
        valor2: "",
        atributo: atributo ? VEREDICTO_TEXTO[r.veredicto ?? ""] ?? "" : "",
        replicas: reps,
        ...lecturasActuales(r, n),
        cond2: num(r.valorCondicion2),
        observacion: txt(r.observacion),
        fechaEnsayo: iso(r.fechaEnsayo),
        equipo: r.equipo?.codigo ?? "",
        temperatura: num(r.temperatura),
        humedad: num(r.humedad),
        incertidumbre: txt(r.incertidumbre),
        motivo: "",
      },
    };
  });

  return {
    tipo: TIPO_RESULTADOS_OT,
    version: VERSION_RESULTADOS_OT,
    contextoId: datos.ot.id,
    contextoTexto: `la OT ${datos.ot.codigo}`,
    titulo: `Planilla de captura de resultados · OT ${datos.ot.codigo}`,
    nombreArchivo: `captura_${datos.ot.codigo}`,
    columnas,
    filas,
    listas: { Equipos: aptos },
    instrucciones: [
      `Planilla de la OT ${datos.ot.codigo}. Súbala en la pantalla «Captura y revisión por OT» de esta misma OT.`,
      "Escriba solo en las celdas AMARILLAS. Las grises identifican el ensayo y están protegidas; las rosadas no se pueden capturar (revisado, aprobado, de otro laboratorio, con QC pendiente o formulario especializado).",
      "Una celda vacía NO cambia nada en el LIMS. Para corregir un ensayo ya capturado, escriba de nuevo su resultado y el motivo de la corrección.",
      "El resultado se escribe de UNA forma: «Resultado» (valor final o Nº de fallas), «Réplicas» o los campos C1, C2… de la fórmula. En atributos, «Cumple / No cumple».",
      "No inserte, borre ni ordene filas o columnas: la planilla lleva una firma y se rechaza si se altera. Si alguien capturó en el LIMS después de descargarla, esa fila se rechaza: descargue una nueva.",
      "Al subirla, el LIMS muestra una vista previa con los errores por fila y lo que va a cambiar. Nada se graba hasta confirmar; se graba con las mismas reglas que la captura en pantalla.",
      "Lo revisado, aprobado o firmado nunca se sobrescribe desde la planilla.",
    ],
  };
}

/** Datos de cada fila que la validación necesita (además de los de la definición). */
export interface MetaFila {
  estado: string;
  teniaValor: boolean;
  equipoRequerido: boolean;
  equipoActual: string | null;
  laboratorioId: string | null;
  condiciones: string | null;
  atributo: boolean;
  nCampos: number;
  observacionActual: string | null;
  temperaturaActual: number | null;
  humedadActual: number | null;
  duplicado?: boolean;
}

export function metaDe(r: ResultadoDeOt): MetaFila {
  return {
    estado: r.estado ?? "pendiente",
    teniaValor: teniaValor(r),
    equipoRequerido: !!r.equipoRequerido,
    equipoActual: r.equipoId ?? null,
    laboratorioId: r.laboratorioId ?? null,
    condiciones: r.condicionesAmbientales ?? null,
    atributo: esAtributo(r),
    nCampos: nCamposDe(r),
    observacionActual: r.observacion ?? null,
    temperaturaActual: num(r.temperatura),
    humedadActual: num(r.humedad),
    duplicado: !!r.duplicado,
  };
}

/**
 * QA-01: junta las columnas del duplicado con las de X: «Resultado» + «Resultado X′»
 * pasan a «Réplicas» («X; X′») y «Ck» + «Ck X′» a «Ck» con dos lecturas. Lo demás, igual.
 */
export function fusionarDuplicado(v: Record<string, ValorCelda>, n: number): Record<string, ValorCelda> {
  const out: Record<string, ValorCelda> = { ...v };
  if (out.valor2 !== undefined) {
    out.replicas = out.valor !== undefined ? `${out.valor}; ${out.valor2}` : out.valor2;
    delete out.valor;
    delete out.valor2;
  }
  for (let c = 1; c <= Math.max(n, 10); c++) {
    const k = `C${c}x`;
    if (out[k] === undefined) continue;
    out[`C${c}`] = out[`C${c}`] !== undefined ? `${out[`C${c}`]}; ${out[k]}` : out[k];
    delete out[k];
  }
  return out;
}

/** Nº de determinaciones que se graban (réplicas o lecturas); 1 con «Resultado». */
function determinaciones(v: Record<string, ValorCelda>, n: number): number {
  if (v.replicas !== undefined) return String(v.replicas).split(";").map((x) => x.trim()).filter(Boolean).length;
  const l = lecturasDe(v, n);
  if (l.lecturas) return l.lecturas.length;
  return v.valor !== undefined ? 1 : 0;
}

/** Lecturas C1..Cn de la fila: «1,2; 1,3» en cada campo = dos lecturas. */
export function lecturasDe(valores: Record<string, ValorCelda>, n: number): { lecturas: Record<string, number>[] | null; error: string | null } {
  const columnas = Array.from({ length: n }, (_x, i) => `C${i + 1}`).filter((c) => valores[c] !== undefined);
  if (!columnas.length) return { lecturas: null, error: null };
  const partes = columnas.map((c) => String(valores[c]).split(";").map((s) => s.trim()));
  const k = Math.max(...partes.map((p) => p.length));
  const lecturas: Record<string, number>[] = Array.from({ length: k }, () => ({}));
  for (let j = 0; j < columnas.length; j++) {
    if (partes[j].length !== k) return { lecturas: null, error: `Los campos C1… deben tener el mismo número de lecturas (separadas por «;»).` };
    for (let i = 0; i < k; i++) {
      const v = numeroDe(partes[j][i]);
      if (v === null) return { lecturas: null, error: `«${columnas[j]}», lectura ${i + 1}: «${partes[j][i]}» no es un número.` };
      lecturas[i][columnas[j]] = v;
    }
  }
  return { lecturas, error: null };
}

/** Validación de la fila antes de grabar (lo que la planilla puede saber sin grabar). */
export function validadorResultados(meta: Map<string, MetaFila>, equipos: EquipoPlanilla[]): ValidarFila {
  const porCodigo = new Map(equipos.map((e) => [e.codigo.toLowerCase(), e]));
  return (fila, v0) => {
    const m = meta.get(fila.id);
    if (!m) return [];
    const v = fusionarDuplicado(v0, m.nCampos);
    const errores: string[] = [];
    const formas = columnasResultado(m.nCampos).filter((c) => v[c] !== undefined);
    const formaLectura = formas.some((c) => /^C\d+$/.test(c));
    const nFormas = formas.filter((c) => !/^C\d+$/.test(c) && c !== "atributo").length + (formaLectura ? 1 : 0);
    if (!formas.length)
      errores.push(
        m.teniaValor
          ? "Para corregir este ensayo escriba de nuevo su resultado (y el motivo): las demás columnas solas no se graban."
          : "Falta el resultado del ensayo: escriba el valor (o las réplicas / lecturas). Las demás columnas solas no se graban.",
      );
    if (nFormas > 1) errores.push("Escriba el resultado de una sola forma: «Resultado», «Réplicas» o los campos C1, C2….");
    if (formaLectura) {
      const l = lecturasDe(v, m.nCampos);
      if (l.error) errores.push(l.error);
    }
    // VD-02: cada réplica debe ser un número (coma o punto decimal).
    if (v.replicas !== undefined) {
      const partes = String(v.replicas).split(";").map((x) => x.trim()).filter(Boolean);
      const malas = partes.filter((x) => numeroDe(x) === null);
      if (malas.length) errores.push(`«Réplicas»: ${malas.map((x) => `«${x}»`).join(", ")} no es un número. Escriba solo números separados por «;» (p. ej. «1,11; 1,12»).`);
    }
    if (m.atributo && v.atributo === undefined && v.valor === undefined && formas.length) errores.push("Elija «Cumple» o «No cumple».");
    // QA-01: la vista previa no dice «Se grabará» si el método pide duplicado y hay una sola determinación.
    if (m.duplicado && !m.atributo && formas.length && nFormas <= 1 && determinaciones(v, m.nCampos) < 2)
      errores.push("No se grabará: el método pide duplicado (X y X′). Escriba también la segunda determinación en las columnas «X′» (o las dos lecturas separadas por «;»), o captúrelo en pantalla.");
    const obs = v.observacion !== undefined ? String(v.observacion) : m.observacionActual ?? "";
    if (m.atributo && v.atributo === "No cumple" && !obs.trim()) errores.push("«No cumple» exige la observación: qué no cumple y por qué.");
    if (exigeMotivoCorreccion(m.estado, m.teniaValor) && String(v.motivo ?? "").trim().length < 5)
      errores.push("El ensayo ya tiene un valor capturado: indique el motivo de la corrección (mínimo 5 caracteres).");
    if (v.equipo !== undefined) {
      const eq = porCodigo.get(String(v.equipo).toLowerCase());
      if (!eq) errores.push(`El equipo «${v.equipo}» no está entre los equipos aptos para esta OT.`);
      else if (eq.unidadId && m.laboratorioId && eq.unidadId !== m.laboratorioId)
        errores.push(`El equipo ${eq.codigo} no es del laboratorio de este ensayo: elija uno de ese laboratorio o un equipo común.`);
    } else if (m.equipoRequerido && !m.equipoActual && formas.length) errores.push("Indique el equipo con que se ejecutó el ensayo: es obligatorio para este método.");
    if (m.condiciones === "obligatoria" && formas.length) {
      const t = v.temperatura !== undefined ? v.temperatura : m.temperaturaActual;
      const h = v.humedad !== undefined ? v.humedad : m.humedadActual;
      if (t == null || h == null) errores.push("Este ensayo exige registrar la temperatura (°C) y la humedad relativa (%).");
    }
    return errores;
  };
}

/**
 * Cuerpo de POST /flujo/resultado/:id/valor a partir de la fila. Lo que no se
 * escribió conserva el valor actual (observación, fecha, T, HR, incertidumbre,
 * equipo): una celda vacía no borra nada.
 */
export function entradaDeFila(
  fila: FilaPlanilla,
  v: Record<string, ValorCelda>,
  meta: MetaFila,
  equipos: EquipoPlanilla[],
  opciones: { archivo: string; confirmarAvisos?: boolean },
): Record<string, unknown> {
  v = fusionarDuplicado(v, meta.nCampos);
  const e: Record<string, unknown> = {};
  if (v.atributo !== undefined) e.atributo = v.atributo === "Cumple" ? "cumple" : "no_cumple";
  if (v.valor !== undefined) e.valor = typeof v.valor === "string" && numeroDe(v.valor) !== null ? (numeroDe(v.valor) as number) : v.valor;
  if (v.replicas !== undefined) e.replicasTexto = String(v.replicas);
  const l = lecturasDe(v, meta.nCampos);
  if (l.lecturas) e.lecturas = l.lecturas;
  const actual = fila.valores;
  const conserva = (clave: string, nombre = clave) => {
    if (v[clave] !== undefined) e[nombre] = v[clave];
    else if (actual[clave] != null && actual[clave] !== "") e[nombre] = actual[clave];
  };
  conserva("observacion");
  conserva("fechaEnsayo");
  conserva("temperatura");
  conserva("humedad");
  conserva("incertidumbre");
  conserva("cond2", "valorCondicion2");
  if (v.equipo !== undefined) e.equipoId = equipos.find((x) => x.codigo.toLowerCase() === String(v.equipo).toLowerCase())?.id;
  const motivo = String(v.motivo ?? "").trim();
  if (motivo) e.motivo = `${motivo} (planilla Excel ${opciones.archivo})`.slice(0, 1000);
  else if (!meta.teniaValor) e.motivo = `Captura por planilla Excel (${opciones.archivo})`.slice(0, 1000);
  if (opciones.confirmarAvisos) e.confirmarAvisos = true;
  return e;
}
