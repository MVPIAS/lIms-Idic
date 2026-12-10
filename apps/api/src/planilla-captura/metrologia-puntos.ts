/**
 * Planilla de los PUNTOS DE CALIBRACIÓN (formulario estándar por puntos de
 * Metrología, PuntosPanel): N puntos × n series con la lectura del instrumento y
 * la del patrón. Es una planilla que RELLENA EL FORMULARIO de la pantalla: al
 * subirla se devuelven los puntos completos y la pantalla los carga; se graba
 * con «Guardar borrador» (el mismo servicio de siempre). Funciones PURAS,
 * probadas en planilla-captura.spec.ts.
 */
import type { ColumnaPlanilla, DefinicionPlanilla, FilaPlanilla, ValorCelda } from "./planilla-captura";

export const TIPO_METROLOGIA_PUNTOS = "metrologia-puntos";
export const VERSION_METROLOGIA_PUNTOS = 1;
const MAX_SERIES = 10;
const MAX_PUNTOS = 200;
/** Filas vacías que se ofrecen para agregar puntos nuevos desde Excel. */
const FILAS_EXTRA = 20;

export interface PuntoCal {
  funcion: string;
  nominal: number | null;
  unidad: string;
  res: number | null;
  Upat: number | null;
  emp: number | null;
  inst: (number | null)[];
  pat: (number | null)[];
}
export interface DatosPuntos {
  unidad: string;
  series: number;
  kPatron: number;
  regla: "con_u" | "simple";
  pts: PuntoCal[];
}

const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Normaliza lo que manda la pantalla (defensa: tamaños y tipos). */
export function datosPuntosDe(x: any): DatosPuntos {
  const series = Math.min(MAX_SERIES, Math.max(1, Math.trunc(Number(x?.series) || 3)));
  const pts: PuntoCal[] = (Array.isArray(x?.pts) ? x.pts : []).slice(0, MAX_PUNTOS).map((p: any) => ({
    funcion: String(p?.funcion ?? "").slice(0, 120),
    nominal: n(p?.nominal),
    unidad: String(p?.unidad ?? "").slice(0, 20),
    res: n(p?.res),
    Upat: n(p?.Upat),
    emp: n(p?.emp),
    inst: Array.from({ length: series }, (_x, i) => n(p?.inst?.[i])),
    pat: Array.from({ length: series }, (_x, i) => n(p?.pat?.[i])),
  }));
  return {
    unidad: String(x?.unidad ?? "").slice(0, 20),
    series,
    kPatron: n(x?.kPatron) ?? 2,
    regla: x?.regla === "simple" ? "simple" : "con_u",
    pts,
  };
}

export function definicionPuntos(d: DatosPuntos, ctx: { contextoId: string; magnitud: string }): DefinicionPlanilla {
  const s = d.series;
  const columnas: ColumnaPlanilla[] = [
    { clave: "n", titulo: "Punto", tipo: "texto", editable: false, ancho: 7 },
    { clave: "funcion", titulo: "Función / rango", tipo: "texto", editable: true, ancho: 18, maxLargo: 120 },
    { clave: "nominal", titulo: "Nominal", tipo: "numero", editable: true, ancho: 11 },
    { clave: "unidad", titulo: "Unidad", tipo: "texto", editable: true, ancho: 9, maxLargo: 20 },
    { clave: "res", titulo: "Resolución d", tipo: "numero", editable: true, ancho: 11, min: 0, ayuda: "Opcional: sin resolución no se suma su contribución." },
    { clave: "Upat", titulo: "U patrón", tipo: "numero", editable: true, ancho: 10, min: 0, ayuda: "Incertidumbre expandida del certificado del patrón en el punto." },
    { clave: "emp", titulo: "Tolerancia ± (informativa)", tipo: "numero", editable: true, ancho: 13, min: 0, ayuda: "Tolerancia del fabricante: solo informativa." },
    ...Array.from({ length: s }, (_x, i): ColumnaPlanilla => ({ clave: `i${i + 1}`, titulo: `Instr. ${i + 1}`, tipo: "numero", editable: true, ancho: 10, ayuda: `Lectura ${i + 1} del instrumento.` })),
    ...Array.from({ length: s }, (_x, i): ColumnaPlanilla => ({ clave: `p${i + 1}`, titulo: `Patrón ${i + 1}`, tipo: "numero", editable: true, ancho: 10, ayuda: `Lectura ${i + 1} del patrón.` })),
  ];
  const total = Math.min(MAX_PUNTOS, Math.max(d.pts.length + FILAS_EXTRA, 30));
  const filas: FilaPlanilla[] = Array.from({ length: total }, (_x, i) => {
    const p = d.pts[i];
    const valores: Record<string, string | number | null> = { n: String(i + 1) };
    if (p) {
      Object.assign(valores, { funcion: p.funcion, nominal: p.nominal, unidad: p.unidad, res: p.res, Upat: p.Upat, emp: p.emp });
      p.inst.forEach((v, j) => (valores[`i${j + 1}`] = v));
      p.pat.forEach((v, j) => (valores[`p${j + 1}`] = v));
    }
    return { id: `P${i + 1}`, estado: "formulario", valores };
  });
  return {
    tipo: TIPO_METROLOGIA_PUNTOS,
    version: VERSION_METROLOGIA_PUNTOS,
    contextoId: `${ctx.contextoId}|${ctx.magnitud}|${s}`,
    contextoTexto: `la calibración por puntos (${ctx.magnitud}, ${s} series)`,
    titulo: `Puntos de calibración · ${ctx.magnitud} · ${s} series`,
    nombreArchivo: `puntos_calibracion_${ctx.magnitud}`,
    columnas,
    filas,
    conValoresActuales: true,
    instrucciones: [
      "Una fila por punto: nominal, resolución, U del patrón y las lecturas del instrumento y del patrón de cada serie.",
      "Escriba solo en las celdas amarillas. Las filas al final están libres para agregar puntos.",
      "Una celda vacía no cambia el valor que ya tiene el formulario (para borrar un valor, hágalo en la pantalla).",
      "Al subirla, el LIMS muestra la vista previa; al confirmar, los puntos se cargan en el formulario y se guardan con «Guardar borrador».",
      "No cambie el número de series en Excel: si necesita otro, cámbielo en la pantalla y descargue la planilla de nuevo.",
    ],
  };
}

/** Puntos resultantes: los actuales con lo escrito en la planilla encima; las filas nuevas con datos se agregan. */
export function aplicarPuntos(d: DatosPuntos, filas: { id: string; valores: Record<string, ValorCelda> }[]): DatosPuntos {
  const out: DatosPuntos = { ...d, pts: d.pts.map((p) => ({ ...p, inst: [...p.inst], pat: [...p.pat] })) };
  const porIndice = filas
    .map((f) => ({ i: Number(/^P(\d+)$/.exec(f.id)?.[1] ?? 0) - 1, v: f.valores }))
    .filter((f) => f.i >= 0)
    .sort((a, b) => a.i - b.i);
  for (const { i, v } of porIndice) {
    let p = out.pts[i];
    if (!p) {
      p = { funcion: "", nominal: null, unidad: out.unidad, res: null, Upat: null, emp: null, inst: Array(d.series).fill(null), pat: Array(d.series).fill(null) };
      out.pts.push(p);
    }
    if (v.funcion !== undefined) p.funcion = String(v.funcion);
    if (v.unidad !== undefined) p.unidad = String(v.unidad);
    for (const k of ["nominal", "res", "Upat", "emp"] as const) if (typeof v[k] === "number") p[k] = v[k] as number;
    for (let j = 0; j < d.series; j++) {
      if (typeof v[`i${j + 1}`] === "number") p.inst[j] = v[`i${j + 1}`] as number;
      if (typeof v[`p${j + 1}`] === "number") p.pat[j] = v[`p${j + 1}`] as number;
    }
  }
  return out;
}
