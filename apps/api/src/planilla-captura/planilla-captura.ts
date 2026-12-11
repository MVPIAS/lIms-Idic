/**
 * PLANILLA DE CAPTURA EN EXCEL · núcleo genérico (funciones PURAS, sin BD).
 *
 * Cualquier tabla a rellenar del LIMS (resultados de una OT, puntos de
 * calibración…) se describe con una `DefinicionPlanilla`: columnas fijas de
 * identificación (bloqueadas, en gris), columnas editables (en amarillo) con su
 * tipo y validación, y las filas con su id y su «sello» (huella del estado
 * actual de la fila en el LIMS). Con ella:
 *
 *   · generarPlanilla → libro .xlsx con la hoja «Datos» protegida, la hoja
 *     «Instrucciones», la hoja oculta «Listas» (desplegables) y la hoja oculta
 *     «Control» con el tipo, el contexto (p. ej. la OT) y una FIRMA (HMAC) del
 *     contexto y de las filas. Las columnas de id y sello van ocultas.
 *   · leerPlanilla → lee el libro subido (también si Excel o LibreOffice lo
 *     guardaron de nuevo).
 *   · analizarPlanilla → compara lo leído con la definición ACTUAL: rechaza la
 *     planilla de otro contexto o alterada; por fila, detecta la fila que ya no
 *     existe, la alterada (columnas grises cambiadas), la desactualizada (cambió
 *     en el LIMS después de descargarla), la bloqueada (revisada, aprobada…), los
 *     tipos y rangos; una celda vacía NO toca el dato. Devuelve la vista previa
 *     con los cambios. Grabar lo hace cada adaptador con el MISMO servicio que la
 *     pantalla.
 *
 * Probado en planilla-captura.spec.ts.
 */
import { createHmac } from "node:crypto";
import { leerLibroXlsx, TablaError } from "../common/tabla-archivo";
import { instanteDeHoraChile, fechaHoraChile } from "../common/fecha-chile";
import { columna, type Celda } from "../common/xlsx-escritura";
import { libroPlanillaXlsx, sqrefColumna, type CeldaPlanilla, type HojaPlanilla, type ValidacionDatos } from "./planilla-xlsx";

export class PlanillaError extends Error {}

export type TipoColumna = "texto" | "valor" | "numero" | "entero" | "fecha" | "lista";

export interface ColumnaPlanilla {
  clave: string;
  titulo: string;
  tipo: TipoColumna;
  /** false = identificación (gris, bloqueada); true = se rellena (amarillo). */
  editable: boolean;
  ancho?: number;
  /** Texto de ayuda (hoja Instrucciones y mensaje de la validación). */
  ayuda?: string;
  /** Opciones de una lista (desplegable). */
  opciones?: string[];
  /** Nombre de una lista de `DefinicionPlanilla.listas` (p. ej. equipos). */
  lista?: string;
  min?: number;
  max?: number;
  maxLargo?: number;
}

export interface FilaPlanilla {
  /** Id del registro (oculto en la planilla). */
  id: string;
  /** Huella del estado de la fila en el LIMS: si cambia, la planilla está desactualizada. */
  estado: string;
  /** Valores actuales: los de las columnas fijas se escriben; los editables sirven para comparar. */
  valores: Record<string, Celda>;
  /** Motivo por el que la fila no se puede modificar (revisada, aprobada, sin permiso…). */
  bloqueo?: string | null;
  /** Columnas editables que aplican a la fila (por defecto, todas). */
  editables?: string[];
}

export interface DefinicionPlanilla {
  tipo: string;
  version: number;
  contextoId: string;
  /** Texto del contexto para los mensajes («OT-2026-0012»). */
  contextoTexto: string;
  titulo: string;
  nombreArchivo: string;
  columnas: ColumnaPlanilla[];
  filas: FilaPlanilla[];
  instrucciones: string[];
  listas?: Record<string, string[]>;
  /** Escribir los valores editables actuales en la planilla (por defecto, no: se ven en las columnas grises). */
  conValoresActuales?: boolean;
}

/* ------------------------------------------------------------- firma --- */

export const HOJA_DATOS = "Datos";
export const HOJA_CONTROL = "Control";
const HOJA_LISTAS = "Listas";
const FILA_TITULO = 1;
const FILA_CABECERA = 2;
const FILA_CLAVES = 3;
export const PRIMERA_FILA_DATOS = 4;
const COL_ID = "_id";
const COL_SELLO = "_sello";

function hmac(secreto: string, texto: string, largo = 32): string {
  return createHmac("sha256", secreto || "lims-planilla").update(texto).digest("hex").slice(0, largo);
}

/** Sello de una fila: depende del contexto, del id y de su estado actual. */
export function selloFila(secreto: string, tipo: string, contextoId: string, f: { id: string; estado: string }): string {
  return hmac(secreto, `${tipo}|${contextoId}|${f.id}|${f.estado}`, 16);
}

/** Firma de la planilla: tipo, versión, contexto y la lista de filas con su sello. */
export function firmaPlanilla(secreto: string, tipo: string, version: number, contextoId: string, filas: { id: string; sello: string }[]): string {
  return hmac(secreto, `${tipo}|${version}|${contextoId}|${filas.map((f) => `${f.id}:${f.sello}`).join(",")}`);
}

/* ------------------------------------------------------------- generar --- */

const visibles = (def: DefinicionPlanilla) => def.columnas;
/** Columnas de la hoja Datos: id y sello (ocultas) y luego las de la definición. */
function columnasHoja(def: DefinicionPlanilla): ColumnaPlanilla[] {
  return [
    { clave: COL_ID, titulo: "Id (no modificar)", tipo: "texto", editable: false, ancho: 6 },
    { clave: COL_SELLO, titulo: "Sello (no modificar)", tipo: "texto", editable: false, ancho: 6 },
    ...visibles(def),
  ];
}

const aplica = (f: FilaPlanilla, c: ColumnaPlanilla) => c.editable && !f.bloqueo && (!f.editables || f.editables.includes(c.clave));

export function generarPlanilla(def: DefinicionPlanilla, secreto: string, meta: { usuario?: string | null; ahora?: Date } = {}): Buffer {
  const cols = columnasHoja(def);
  const sellos = def.filas.map((f) => ({ id: f.id, sello: selloFila(secreto, def.tipo, def.contextoId, f) }));
  const firma = firmaPlanilla(secreto, def.tipo, def.version, def.contextoId, sellos);

  const listas = Object.entries(def.listas ?? {});
  const rangoLista = new Map<string, string>();
  listas.forEach(([nombre, valores], j) => {
    rangoLista.set(nombre, `'${HOJA_LISTAS}'!$${columna(j)}$2:$${columna(j)}$${Math.max(2, valores.length + 1)}`);
  });

  const filas: (CeldaPlanilla | Celda)[][] = [];
  filas[FILA_TITULO - 1] = [{ v: def.titulo, e: "titulo" }];
  filas[FILA_CABECERA - 1] = cols.map((c) => ({ v: c.titulo, e: c.editable ? "cabeceraEditable" : "cabecera" }));
  filas[FILA_CLAVES - 1] = cols.map((c) => c.clave);
  def.filas.forEach((f, i) => {
    filas.push(
      cols.map((c): CeldaPlanilla => {
        if (c.clave === COL_ID) return { v: f.id, e: "fija" };
        if (c.clave === COL_SELLO) return { v: sellos[i].sello, e: "fija" };
        if (!c.editable) return { v: f.valores[c.clave] == null ? "" : String(f.valores[c.clave]), e: "fija" };
        if (!aplica(f, c)) return { v: "", e: "bloqueada" };
        const v = def.conValoresActuales ? f.valores[c.clave] ?? "" : "";
        return { v, e: c.tipo === "numero" || c.tipo === "entero" ? "editable" : "editableTexto" };
      }),
    );
  });

  // Validaciones de Excel sobre las celdas que se rellenan.
  const validaciones: ValidacionDatos[] = [];
  cols.forEach((c, j) => {
    if (!c.editable) return;
    const filasExcel = def.filas.map((f, i) => (aplica(f, c) ? PRIMERA_FILA_DATOS + i : 0)).filter((n) => n > 0);
    if (!filasExcel.length) return;
    const sqref = sqrefColumna(j, filasExcel);
    // Una lista vacía (p. ej. sin equipos aptos) no lleva desplegable: Excel rechazaría todo lo escrito.
    if (c.tipo === "lista" && (c.opciones?.length || (c.lista && def.listas?.[c.lista]?.length)))
      validaciones.push({
        sqref,
        tipo: "lista",
        opciones: c.opciones,
        rango: c.lista ? rangoLista.get(c.lista) : undefined,
        titulo: c.titulo,
        mensaje: c.ayuda ?? "Elija un valor de la lista.",
      });
    else if (c.tipo === "numero" || c.tipo === "entero")
      validaciones.push({
        sqref,
        tipo: c.tipo === "entero" ? "entero" : "decimal",
        min: c.min ?? null,
        max: c.max ?? null,
        titulo: c.titulo,
        mensaje: c.ayuda ?? `Escriba un número${c.min != null && c.max != null ? ` entre ${c.min} y ${c.max}` : ""}.`,
      });
  });

  const nFijas = cols.findIndex((c, j) => j >= 2 && c.editable);
  const hojas: HojaPlanilla[] = [
    {
      nombre: HOJA_DATOS,
      filas,
      anchos: cols.map((c) => c.ancho ?? Math.min(40, Math.max(10, c.titulo.length + 2))),
      columnasOcultas: [0, 1],
      filasOcultas: [FILA_CLAVES],
      proteger: true,
      validaciones,
      fijar: { filas: FILA_CLAVES, columnas: nFijas > 0 ? Math.min(nFijas, 4) : 0 },
    },
    {
      nombre: "Instrucciones",
      anchos: [28, 100],
      proteger: true,
      filas: [
        [{ v: def.titulo, e: "titulo" }],
        [],
        ...def.instrucciones.map((t) => [{ v: "", e: "normal" as const }, { v: t, e: "nota" as const }]),
        [],
        [{ v: "Columna", e: "cabecera" }, { v: "Qué escribir", e: "cabecera" }],
        ...def.columnas.map((c) => [
          { v: c.titulo, e: c.editable ? ("editableTexto" as const) : ("fija" as const) },
          {
            v:
              (c.editable ? "Se rellena. " : "Identificación: no se modifica. ") +
              (c.ayuda ?? "") +
              (c.tipo === "lista" && c.opciones?.length ? ` Valores: ${c.opciones.join(" / ")}.` : "") +
              (c.tipo === "fecha" ? " Formato: dd-mm-aaaa hh:mm (hora de Chile)." : "") +
              ((c.tipo === "numero" || c.tipo === "entero") && c.min != null && c.max != null ? ` Entre ${c.min} y ${c.max}.` : ""),
            e: "nota" as const,
          },
        ]),
      ],
    },
    {
      nombre: HOJA_LISTAS,
      oculta: true,
      proteger: true,
      filas: listas.length
        ? [listas.map(([n]) => n), ...Array.from({ length: Math.max(...listas.map(([, v]) => v.length)) }, (_x, i) => listas.map(([, v]) => v[i] ?? ""))]
        : [["(sin listas)"]],
    },
    {
      nombre: HOJA_CONTROL,
      oculta: true,
      proteger: true,
      filas: [
        ["tipo", def.tipo],
        ["version", def.version],
        ["contexto", def.contextoId],
        ["contexto_texto", def.contextoTexto],
        ["firma", firma],
        ["generada", fechaHoraChile(meta.ahora ?? new Date())],
        ["usuario", meta.usuario ?? ""],
        ["filas", def.filas.length],
      ],
    },
  ];
  return libroPlanillaXlsx(hojas);
}

/* --------------------------------------------------------------- leer --- */

export interface FilaLeida {
  filaExcel: number;
  id: string;
  sello: string;
  celdas: Record<string, string>;
}
export interface PlanillaLeida {
  control: Record<string, string>;
  claves: string[];
  filas: FilaLeida[];
}

export function leerPlanilla(contenido: Buffer): PlanillaLeida {
  let hojas: ReturnType<typeof leerLibroXlsx>;
  try {
    hojas = leerLibroXlsx(contenido);
  } catch (e) {
    if (e instanceof TablaError) throw new PlanillaError(e.message);
    throw new PlanillaError("No se pudo leer el archivo: súbalo como Excel (.xlsx) descargado desde el LIMS.");
  }
  const datos = hojas.find((h) => h.nombre === HOJA_DATOS);
  const control = hojas.find((h) => h.nombre === HOJA_CONTROL);
  if (!datos || !control)
    throw new PlanillaError("Este Excel no es una planilla de captura del LIMS (le faltan sus hojas). Descargue la planilla desde la pantalla y rellénela.");
  const ctl: Record<string, string> = {};
  for (const f of control.filas) if (f[0]) ctl[f[0].trim()] = (f[1] ?? "").trim();
  const claves = (datos.filas[FILA_CLAVES - 1] ?? []).map((c) => (c ?? "").trim());
  if (claves[0] !== COL_ID || claves[1] !== COL_SELLO)
    throw new PlanillaError("La planilla fue modificada (se movieron o borraron columnas). Descargue una planilla nueva.");
  const filas: FilaLeida[] = [];
  datos.filas.forEach((f, i) => {
    if (i < PRIMERA_FILA_DATOS - 1) return;
    const id = (f[0] ?? "").trim();
    const celdas: Record<string, string> = {};
    claves.forEach((k, j) => {
      if (j >= 2 && k) celdas[k] = (f[j] ?? "").replace(/\r\n?/g, "\n").trim();
    });
    const algo = id || Object.values(celdas).some((v) => v !== "");
    if (!algo) return;
    filas.push({ filaExcel: i + 1, id, sello: (f[1] ?? "").trim(), celdas });
  });
  return { control: ctl, claves, filas };
}

/* ---------------------------------------------------- tipos de celda --- */

/** Número escrito en Excel o a mano: «12,5», «12.5», «-0,3». null si no es número. */
export function numeroDe(s: string): number | null {
  const t = s.trim().replace(/\s/g, "");
  if (!/^[+-]?(\d+([.,]\d+)?|[.,]\d+)([eE][+-]?\d+)?$/.test(t)) return null;
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Fecha y hora del ensayo: número de serie de Excel (si la celda quedó como
 * fecha), «dd-mm-aaaa [hh:mm]», «dd/mm/aaaa [hh:mm]» o «aaaa-mm-dd[ T]hh:mm».
 * Se interpreta en hora de Chile. Devuelve ISO o null.
 */
export function fechaDe(s: string): string | null {
  const t = s.trim();
  const serie = numeroDe(t);
  if (serie !== null) {
    if (serie < 20000 || serie > 80000) return null;
    const dias = Math.floor(serie);
    const minutos = Math.round((serie - dias) * 24 * 60);
    const base = new Date(Date.UTC(1899, 11, 30) + dias * 86_400_000);
    return instanteDeHoraChile(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), Math.floor(minutos / 60), minutos % 60).toISOString();
  }
  let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(t);
  let a: number, me: number, d: number, h: number, mi: number;
  if (m) [d, me, a, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)];
  else {
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(t);
    if (!m) return null;
    [a, me, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)];
  }
  if (me < 1 || me > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const x = instanteDeHoraChile(a, me, d, h, mi);
  return Number.isNaN(x.getTime()) ? null : x.toISOString();
}

export type ValorCelda = string | number;

/** Lee una celda según su columna: valor o mensaje de error. "" → undefined (no se toca). */
export function leerCelda(c: ColumnaPlanilla, bruto: string, listas: Record<string, string[]> = {}): { valor?: ValorCelda; error?: string } {
  const s = bruto.trim();
  if (s === "") return {};
  switch (c.tipo) {
    case "numero":
    case "entero": {
      const n = numeroDe(s);
      if (n === null) return { error: `«${c.titulo}»: «${s}» no es un número (use coma o punto decimal, sin separador de miles).` };
      if (c.tipo === "entero" && !Number.isInteger(n)) return { error: `«${c.titulo}»: debe ser un número entero.` };
      if ((c.min != null && n < c.min) || (c.max != null && n > c.max))
        return { error: `«${c.titulo}»: ${s} está fuera del rango permitido (${c.min ?? "−∞"} a ${c.max ?? "∞"}).` };
      return { valor: n };
    }
    case "fecha": {
      const f = fechaDe(s);
      return f ? { valor: f } : { error: `«${c.titulo}»: «${s}» no es una fecha válida (dd-mm-aaaa hh:mm).` };
    }
    case "lista": {
      const opciones = c.opciones ?? (c.lista ? listas[c.lista] ?? [] : []);
      const o = opciones.find((x) => sinTildes(x) === sinTildes(s));
      return o !== undefined ? { valor: o } : { error: `«${c.titulo}»: «${s}» no está en la lista (${opciones.slice(0, 8).join(", ")}${opciones.length > 8 ? "…" : ""}).` };
    }
    default: {
      if (c.maxLargo != null && s.length > c.maxLargo) return { error: `«${c.titulo}»: admite como máximo ${c.maxLargo} caracteres.` };
      return { valor: s };
    }
  }
}

/* ------------------------------------------------------------ analizar --- */

export type EstadoFila = "listo" | "sin_cambios" | "error" | "bloqueada";
export interface CambioCelda {
  clave: string;
  titulo: string;
  antes: string;
  despues: string;
}
export interface FilaAnalizada {
  filaExcel: number;
  id: string;
  /** Identificación legible (columnas fijas). */
  etiqueta: string;
  estado: EstadoFila;
  errores: string[];
  cambios: CambioCelda[];
  /** Valores leídos (solo celdas con algo escrito). */
  valores: Record<string, ValorCelda>;
}
export interface AnalisisPlanilla {
  tipo: string;
  contextoId: string;
  contextoTexto: string;
  filas: FilaAnalizada[];
  resumen: { listo: number; sin_cambios: number; error: number; bloqueada: number; vacias: number };
}

const textoCelda = (v: unknown) => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
/** Comparación tolerante: «10» = «10,0» = 10. */
function iguales(a: unknown, b: unknown): boolean {
  const ta = textoCelda(a);
  const tb = textoCelda(b);
  if (ta === tb) return true;
  const na = numeroDe(ta);
  const nb = numeroDe(tb);
  if (na !== null && nb !== null) return na === nb;
  return sinTildes(ta) === sinTildes(tb);
}
const verValor = (c: ColumnaPlanilla, v: unknown) =>
  v == null || v === "" ? "—" : c.tipo === "fecha" ? fechaHoraChile(v) : typeof v === "number" ? String(v).replace(".", ",")
    // QA-02: lo escrito con punto decimal se muestra como se interpreta, con coma («20.032» → «20,032»; «1,2; 1.3» → «1,2; 1,3»).
    : /^[\d\s.,;+-]+$/.test(String(v)) ? String(v).replace(/(\d)\.(\d)/g, "$1,$2") : String(v);

/**
 * Validación propia del tipo de planilla (obligatorios que dependen de la fila,
 * motivo de corrección…): errores de la fila.
 */
export type ValidarFila = (fila: FilaPlanilla, valores: Record<string, ValorCelda>) => string[];

export function analizarPlanilla(def: DefinicionPlanilla, leida: PlanillaLeida, secreto: string, validar?: ValidarFila): AnalisisPlanilla {
  const ctl = leida.control;
  if (ctl.tipo !== def.tipo) throw new PlanillaError(`Esta planilla es de otro tipo («${ctl.tipo || "desconocido"}»): descargue la planilla desde esta pantalla.`);
  if (ctl.contexto !== def.contextoId)
    throw new PlanillaError(
      // MET-04: con el mismo texto (p. ej. descargada antes de guardar el borrador) no se repite: se dice qué hacer.
      ctl.contexto_texto && ctl.contexto_texto === def.contextoTexto
        ? `La planilla se descargó de otro registro (por ejemplo, antes de guardar el borrador o desde otra calibración): no corresponde a este. Descárguela de nuevo desde esta pantalla, cópiele los valores y súbala.`
        : `La planilla es de ${ctl.contexto_texto || "otro registro"}, no de ${def.contextoTexto}. Suba la planilla descargada desde ${def.contextoTexto}.`,
    );
  if (Number(ctl.version) !== def.version) throw new PlanillaError("La planilla es de una versión anterior del LIMS: descargue una planilla nueva.");
  const firma = firmaPlanilla(
    secreto,
    def.tipo,
    def.version,
    def.contextoId,
    leida.filas.filter((f) => f.id).map((f) => ({ id: f.id, sello: f.sello })),
  );
  if (firma !== ctl.firma)
    throw new PlanillaError(
      "La planilla fue alterada (se cambiaron, copiaron o borraron filas o columnas protegidas). Descargue una planilla nueva y escriba solo en las celdas amarillas.",
    );
  const faltan = def.columnas.filter((c) => c.editable && !leida.claves.includes(c.clave));
  if (faltan.length) throw new PlanillaError(`A la planilla le faltan columnas (${faltan.map((c) => c.titulo).join(", ")}): descargue una planilla nueva.`);

  const porId = new Map(def.filas.map((f) => [f.id, f]));
  const vistos = new Set<string>();
  const fijas = def.columnas.filter((c) => !c.editable);
  const etiquetaDe = (f: FilaPlanilla | undefined, l: FilaLeida) =>
    fijas
      .slice(0, 3)
      .map((c) => textoCelda(f ? f.valores[c.clave] : l.celdas[c.clave]))
      .filter(Boolean)
      .join(" · ");

  const out: FilaAnalizada[] = [];
  let vacias = 0;
  for (const l of leida.filas) {
    const actual = porId.get(l.id);
    const base: FilaAnalizada = { filaExcel: l.filaExcel, id: l.id, etiqueta: etiquetaDe(actual, l), estado: "error", errores: [], cambios: [], valores: {} };
    const escritas = def.columnas.filter((c) => c.editable && (l.celdas[c.clave] ?? "") !== "");
    if (!l.id || !actual) {
      if (!escritas.length) {
        vacias++;
        continue;
      }
      out.push({ ...base, errores: ["La fila no existe en el LIMS (se agregó a mano, se quitó el registro o se alteró su id). Descargue una planilla nueva."] });
      continue;
    }
    if (vistos.has(l.id)) {
      out.push({ ...base, errores: ["La fila está repetida en la planilla."] });
      continue;
    }
    vistos.add(l.id);
    if (!escritas.length) {
      vacias++;
      continue;
    }
    // Primero el sello: las columnas grises de estado (Estado, Valor actual) cambian con la fila.
    if (l.sello !== selloFila(secreto, def.tipo, def.contextoId, actual)) {
      out.push({
        ...base,
        errores: ["La fila cambió en el LIMS después de descargar la planilla (alguien capturó, revisó o devolvió). Descargue una planilla nueva para no pisar ese cambio."],
      });
      continue;
    }
    const alteradas = fijas.filter((c) => l.celdas[c.clave] !== undefined && !iguales(l.celdas[c.clave], actual.valores[c.clave]));
    if (alteradas.length) {
      out.push({ ...base, errores: [`Fila alterada: se modificó ${alteradas.map((c) => `«${c.titulo}»`).join(", ")} (columnas grises). Descargue una planilla nueva.`] });
      continue;
    }
    if (actual.bloqueo) {
      out.push({ ...base, estado: "bloqueada", errores: [actual.bloqueo] });
      continue;
    }
    const errores: string[] = [];
    const valores: Record<string, ValorCelda> = {};
    for (const c of escritas) {
      if (actual.editables && !actual.editables.includes(c.clave)) {
        errores.push(`«${c.titulo}» no aplica a esta fila: deje la celda vacía.`);
        continue;
      }
      const r = leerCelda(c, l.celdas[c.clave] ?? "", def.listas);
      if (r.error) errores.push(r.error);
      else if (r.valor !== undefined) valores[c.clave] = r.valor;
    }
    if (!errores.length && validar) errores.push(...validar(actual, valores));
    const cambios = escritas
      .filter((c) => valores[c.clave] !== undefined && !iguales(valores[c.clave], actual.valores[c.clave]))
      .map((c) => ({ clave: c.clave, titulo: c.titulo, antes: verValor(c, actual.valores[c.clave]), despues: verValor(c, valores[c.clave]) }));
    out.push({ ...base, valores, errores, cambios, estado: errores.length ? "error" : cambios.length ? "listo" : "sin_cambios" });
  }
  const resumen = { listo: 0, sin_cambios: 0, error: 0, bloqueada: 0, vacias };
  for (const f of out) resumen[f.estado]++;
  return { tipo: def.tipo, contextoId: def.contextoId, contextoTexto: def.contextoTexto, filas: out, resumen };
}

/** Nombre de archivo seguro para la descarga. */
export function nombreArchivoPlanilla(base: string): string {
  return `${base.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_+/g, "_").slice(0, 80)}.xlsx`;
}
