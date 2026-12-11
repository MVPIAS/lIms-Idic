/**
 * PLANILLAS EXCEL DE ADMINISTRACIÓN · núcleo común (funciones PURAS, sin BD).
 *
 * A diferencia de la planilla de captura (planilla-captura.ts), aquí el IDIC
 * puede AGREGAR filas (personas nuevas) y la planilla describe el estado que
 * se quiere: el servidor compara cada fila con lo que hoy tiene el LIMS y solo
 * aplica las diferencias. Por eso subir dos veces el mismo archivo no cambia
 * nada la segunda vez.
 *
 * Libro:
 *   · hoja de datos protegida: cabecera y columnas grises bloqueadas; celdas
 *     amarillas libres, también en las filas vacías del final para agregar;
 *   · columnas ocultas `_id`, `_base` y `_sello`: el registro de la fila, lo
 *     que tenía al descargar y una huella HMAC de ambos (si alguien los toca, la
 *     fila se rechaza);
 *   · hoja «Listas» visible y protegida (desplegables);
 *   · hoja «Instrucciones»;
 *   · hoja oculta «Control» con el tipo y la versión.
 *
 * Escritura con planilla-xlsx.ts y lectura con tabla-archivo.ts, las mismas de
 * la planilla de captura. Probado en libro-admin.spec.ts.
 */
import { createHmac } from "node:crypto";
import { leerLibroXlsx, TablaError } from "../common/tabla-archivo";
import { fechaHoraChile } from "../common/fecha-chile";
import { columna, type Celda } from "../common/xlsx-escritura";
import { libroPlanillaXlsx, type CeldaPlanilla, type HojaPlanilla, type ValidacionDatos } from "../planilla-captura/planilla-xlsx";

export class LibroAdminError extends Error {}

export interface ColumnaAdmin {
  clave: string;
  titulo: string;
  /** true = la rellena el IDIC (amarilla); false = informativa (gris). */
  editable: boolean;
  ancho?: number;
  /** Texto de la hoja Instrucciones y del mensaje del desplegable. */
  ayuda?: string;
  /** Nombre de una lista de `listas` (desplegable). */
  lista?: string;
  /** Opciones fijas (desplegable en línea). */
  opciones?: string[];
  /** Solo se escribe en filas nuevas (en las existentes queda gris). */
  soloNuevas?: boolean;
}

export interface FilaAdmin {
  id: string;
  /** Lo que tenía el registro al descargar (lo que la fila puede quitar). */
  base: string;
  valores: Record<string, Celda>;
}

export interface ListaAdmin {
  nombre: string;
  titulo: string;
  valores: string[];
}

export interface DefinicionLibroAdmin {
  tipo: string;
  version: number;
  titulo: string;
  hojaDatos: string;
  nombreArchivo: string;
  columnas: ColumnaAdmin[];
  filas: FilaAdmin[];
  /** Filas vacías al final para agregar registros (0 = no se agregan). */
  filasNuevas: number;
  listas: ListaAdmin[];
  instrucciones: string[];
}

export const HOJA_LISTAS = "Listas";
export const HOJA_CONTROL = "Control";
export const HOJA_INSTRUCCIONES = "Instrucciones";
const FILA_TITULO = 1;
const FILA_CABECERA = 2;
const FILA_CLAVES = 3;
export const PRIMERA_FILA = 4;
const OCULTAS = ["_id", "_base", "_sello"] as const;

const hmac = (secreto: string, texto: string, largo: number) =>
  createHmac("sha256", secreto || "lims-planilla").update(texto).digest("hex").slice(0, largo);

/** Huella de una fila: tipo, registro y lo que tenía al descargar. */
export function selloAdmin(secreto: string, tipo: string, id: string, base: string): string {
  return hmac(secreto, `${tipo}|${id}|${base}`, 16);
}
/** Firma del libro: tipo y versión (que el archivo sea de esta pantalla). */
export function firmaLibroAdmin(secreto: string, tipo: string, version: number): string {
  return hmac(secreto, `libro-admin|${tipo}|${version}`, 32);
}

/** Rango de una lista en la hoja Listas (columna j, valores desde la fila 2). */
function rangoLista(j: number, n: number): string {
  return `'${HOJA_LISTAS}'!$${columna(j)}$2:$${columna(j)}$${Math.max(2, n + 1)}`;
}

export function generarLibroAdmin(def: DefinicionLibroAdmin, secreto: string, meta: { usuario?: string | null; ahora?: Date } = {}): Buffer {
  const cols: ColumnaAdmin[] = [
    { clave: "_id", titulo: "Id (no modificar)", editable: false, ancho: 6 },
    { clave: "_base", titulo: "Base (no modificar)", editable: false, ancho: 6 },
    { clave: "_sello", titulo: "Sello (no modificar)", editable: false, ancho: 6 },
    ...def.columnas,
  ];
  const filas: (CeldaPlanilla | Celda)[][] = [];
  filas[FILA_TITULO - 1] = [{ v: "", e: "fija" }, { v: "", e: "fija" }, { v: "", e: "fija" }, { v: def.titulo, e: "titulo" }];
  filas[FILA_CABECERA - 1] = cols.map((c) => ({ v: c.titulo, e: c.editable ? "cabeceraEditable" : "cabecera" }));
  filas[FILA_CLAVES - 1] = cols.map((c) => c.clave);
  const celda = (c: ColumnaAdmin, v: Celda, nueva: boolean): CeldaPlanilla => {
    const editable = c.editable && (nueva || !c.soloNuevas);
    return { v: v == null ? "" : v, e: editable ? "editableTexto" : "fija" };
  };
  for (const f of def.filas) {
    filas.push(
      cols.map((c) => {
        if (c.clave === "_id") return { v: f.id, e: "fija" };
        if (c.clave === "_base") return { v: f.base, e: "fija" };
        if (c.clave === "_sello") return { v: selloAdmin(secreto, def.tipo, f.id, f.base), e: "fija" };
        return celda(c, f.valores[c.clave] ?? "", false);
      }),
    );
  }
  for (let i = 0; i < def.filasNuevas; i++) filas.push(cols.map((c) => (OCULTAS.includes(c.clave as any) ? { v: "", e: "fija" } : celda(c, "", true))));

  // Desplegables sobre todas las filas de datos (existentes y nuevas).
  const desde = PRIMERA_FILA;
  const hasta = PRIMERA_FILA + def.filas.length + def.filasNuevas - 1;
  const indiceLista = new Map(def.listas.map((l, j) => [l.nombre, j]));
  const validaciones: ValidacionDatos[] = [];
  if (hasta >= desde)
    cols.forEach((c, j) => {
      if (!c.editable) return;
      const sqref = `${columna(j)}${desde}:${columna(j)}${hasta}`;
      if (c.lista && indiceLista.has(c.lista)) {
        const k = indiceLista.get(c.lista)!;
        const l = def.listas[k];
        if (l.valores.length)
          validaciones.push({ sqref, tipo: "lista", rango: rangoLista(k, l.valores.length), titulo: c.titulo, mensaje: c.ayuda ?? "Elija un valor de la lista." });
      } else if (c.opciones?.length) {
        validaciones.push({ sqref, tipo: "lista", opciones: c.opciones, titulo: c.titulo, mensaje: c.ayuda ?? "Elija un valor de la lista." });
      }
    });

  const nFijas = cols.findIndex((c, j) => j >= OCULTAS.length && c.editable);
  const largo = Math.max(0, ...def.listas.map((l) => l.valores.length));
  const hojas: HojaPlanilla[] = [
    {
      nombre: def.hojaDatos,
      filas,
      anchos: cols.map((c) => c.ancho ?? Math.min(40, Math.max(12, c.titulo.length + 2))),
      columnasOcultas: [0, 1, 2],
      filasOcultas: [FILA_CLAVES],
      proteger: true,
      validaciones,
      fijar: { filas: FILA_CLAVES, columnas: nFijas > 0 ? Math.min(nFijas, OCULTAS.length + 2) : 0 },
    },
    {
      nombre: HOJA_LISTAS,
      proteger: true,
      anchos: def.listas.map((l) => Math.min(60, Math.max(18, ...l.valores.map((v) => v.length + 2), l.titulo.length + 2))),
      filas: [
        def.listas.map((l) => ({ v: l.titulo, e: "cabecera" as const })),
        ...Array.from({ length: largo }, (_x, i) => def.listas.map((l) => l.valores[i] ?? "")),
      ],
    },
    {
      nombre: HOJA_INSTRUCCIONES,
      anchos: [30, 100],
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
              (c.editable ? (c.soloNuevas ? "Se rellena solo en las filas nuevas. " : "Se rellena. ") : "Informativa: no se modifica. ") +
              (c.ayuda ?? "") +
              (c.opciones?.length ? ` Valores: ${c.opciones.join(" / ")}.` : "") +
              (c.lista ? ` Elija de la lista «${def.listas.find((l) => l.nombre === c.lista)?.titulo ?? c.lista}» (hoja ${HOJA_LISTAS}).` : ""),
            e: "nota" as const,
          },
        ]),
      ],
    },
    {
      nombre: HOJA_CONTROL,
      oculta: true,
      proteger: true,
      filas: [
        ["tipo", def.tipo],
        ["version", def.version],
        ["firma", firmaLibroAdmin(secreto, def.tipo, def.version)],
        ["generada", fechaHoraChile(meta.ahora ?? new Date())],
        ["usuario", meta.usuario ?? ""],
        ["filas", def.filas.length],
      ],
    },
  ];
  return libroPlanillaXlsx(hojas);
}

/* --------------------------------------------------------------- leer --- */

export interface FilaLeidaAdmin {
  filaExcel: number;
  id: string;
  base: string;
  celdas: Record<string, string>;
}

/**
 * Lee el libro subido y comprueba que sea de este tipo y versión, que no le
 * falten columnas y que las columnas ocultas de cada fila estén intactas. Las
 * filas totalmente vacías se ignoran. Lanza LibroAdminError con el motivo.
 */
export function leerLibroAdmin(
  contenido: Buffer,
  esperado: { tipo: string; version: number; hojaDatos: string; columnas: ColumnaAdmin[]; nombrePantalla: string },
  secreto: string,
): { filas: FilaLeidaAdmin[]; errores: { filaExcel: number; error: string }[] } {
  let hojas: ReturnType<typeof leerLibroXlsx>;
  try {
    hojas = leerLibroXlsx(contenido);
  } catch (e) {
    if (e instanceof TablaError) throw new LibroAdminError(e.message);
    throw new LibroAdminError("No se pudo leer el archivo: súbalo como Excel (.xlsx), tal como lo descargó del LIMS.");
  }
  const control = hojas.find((h) => h.nombre === HOJA_CONTROL);
  const datos = hojas.find((h) => h.nombre === esperado.hojaDatos);
  if (!control || !datos)
    throw new LibroAdminError(`Este Excel no es la ${esperado.nombrePantalla} del LIMS (le faltan sus hojas). Descárguela desde la pantalla y rellénela.`);
  const ctl: Record<string, string> = {};
  for (const f of control.filas) if (f[0]) ctl[f[0].trim()] = (f[1] ?? "").trim();
  if (ctl.tipo !== esperado.tipo) throw new LibroAdminError(`Este Excel es otra planilla («${ctl.tipo || "desconocida"}»). Suba la ${esperado.nombrePantalla}.`);
  if (Number(ctl.version) !== esperado.version) throw new LibroAdminError(`La planilla es de una versión anterior del LIMS: descargue una ${esperado.nombrePantalla} nueva.`);
  if (ctl.firma !== firmaLibroAdmin(secreto, esperado.tipo, esperado.version))
    throw new LibroAdminError(`La planilla no fue generada por este LIMS. Descargue la ${esperado.nombrePantalla} desde la pantalla.`);
  const claves = (datos.filas[FILA_CLAVES - 1] ?? []).map((c) => (c ?? "").trim());
  if (claves[0] !== "_id" || claves[1] !== "_base" || claves[2] !== "_sello")
    throw new LibroAdminError("Se movieron o borraron columnas de la planilla. Descargue una planilla nueva y escriba solo en las celdas amarillas.");
  const faltan = esperado.columnas.filter((c) => c.editable && !claves.includes(c.clave));
  if (faltan.length) throw new LibroAdminError(`A la planilla le faltan columnas (${faltan.map((c) => c.titulo).join(", ")}): descargue una planilla nueva.`);

  const filas: FilaLeidaAdmin[] = [];
  const errores: { filaExcel: number; error: string }[] = [];
  datos.filas.forEach((f, i) => {
    if (i < PRIMERA_FILA - 1) return;
    const id = (f[0] ?? "").trim();
    const base = (f[1] ?? "").trim();
    const sello = (f[2] ?? "").trim();
    const celdas: Record<string, string> = {};
    claves.forEach((k, j) => {
      if (j >= OCULTAS.length && k) celdas[k] = (f[j] ?? "").replace(/\r\n?/g, "\n").trim();
    });
    if (!id && !base && !Object.values(celdas).some((v) => v !== "")) return;
    if ((id || base || sello) && sello !== selloAdmin(secreto, esperado.tipo, id, base)) {
      errores.push({ filaExcel: i + 1, error: "Fila alterada: se tocaron sus columnas ocultas o se copió desde otra planilla. Descargue una planilla nueva." });
      return;
    }
    filas.push({ filaExcel: i + 1, id, base, celdas });
  });
  return { filas, errores };
}

/* ------------------------------------------------------------- textos --- */

export const sinTildes = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Separador de las listas «código — nombre». */
export const SEP = " — ";

/**
 * Busca un valor escrito en una lista de opciones «código — nombre»: vale el
 * texto completo, solo el código o solo el nombre (sin distinguir tildes ni
 * mayúsculas). Devuelve la opción o null.
 */
export function buscarOpcion<T>(escrito: string, opciones: { valor: T; textos: string[] }[]): T | null {
  const s = sinTildes(escrito);
  if (!s) return null;
  for (const o of opciones) if (o.textos.some((t) => sinTildes(t) === s)) return o.valor;
  const corto = sinTildes(escrito.split(SEP)[0] ?? "");
  for (const o of opciones) if (o.textos.some((t) => sinTildes(t) === corto)) return o.valor;
  return null;
}

/** Nombre de archivo seguro para la descarga. */
export function nombreArchivoAdmin(base: string): string {
  return `${base.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_+/g, "_").slice(0, 80)}.xlsx`;
}

export type EstadoFilaAdmin = "listo" | "sin_cambios" | "error" | "omitida";

export interface FilaPlanAdmin<A> {
  filaExcel: number;
  /** Identificación legible de la fila. */
  etiqueta: string;
  estado: EstadoFilaAdmin;
  errores: string[];
  /** Qué hará, en palabras. */
  cambios: string[];
  /** Notas que no impiden aplicar. */
  avisos: string[];
  acciones: A[];
}

export function resumenAdmin(filas: { estado: EstadoFilaAdmin }[]) {
  const r = { listo: 0, sin_cambios: 0, error: 0, omitida: 0 };
  for (const f of filas) r[f.estado]++;
  return r;
}
