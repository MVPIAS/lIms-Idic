/**
 * Escritura del libro .xlsx de una PLANILLA DE CAPTURA (sin dependencias, como
 * common/xlsx-escritura.ts, cuyo ZIP reutiliza): celdas con estilo (fijas en
 * gris y bloqueadas, editables en amarillo y desbloqueadas), hoja protegida sin
 * contraseña, columnas y filas ocultas, hojas ocultas (control y listas) y
 * validaciones de datos de Excel (listas desplegables y números con rango).
 * Probado en planilla-captura.spec.ts (se vuelve a leer con tabla-archivo.ts).
 */
import { columna, nombreHoja, zip, type Celda } from "../common/xlsx-escritura";

export type EstiloCelda = "normal" | "titulo" | "cabecera" | "cabeceraEditable" | "fija" | "editable" | "editableTexto" | "bloqueada" | "nota";
export interface CeldaPlanilla {
  v: Celda;
  e?: EstiloCelda;
}
export interface ValidacionDatos {
  /** Rango(s) de Excel separados por espacio: «H4:H20 H25». */
  sqref: string;
  tipo: "lista" | "decimal" | "entero";
  /** Opciones de una lista en línea (sin comas dentro de cada opción). */
  opciones?: string[];
  /** Rango con las opciones (otra hoja): 'Listas'!$A$2:$A$9. */
  rango?: string;
  min?: number | null;
  max?: number | null;
  titulo?: string;
  mensaje?: string;
}
export interface HojaPlanilla {
  nombre: string;
  filas: (CeldaPlanilla | Celda)[][];
  anchos?: number[];
  /** Índices (0-based) de columnas ocultas. */
  columnasOcultas?: number[];
  /** Números de fila (1-based) ocultas. */
  filasOcultas?: number[];
  /** Hoja protegida: solo se escribe en las celdas desbloqueadas (estilo editable). */
  proteger?: boolean;
  /** Hoja oculta (control, listas). */
  oculta?: boolean;
  validaciones?: ValidacionDatos[];
  /** Panel fijo: filas de arriba y columnas de la izquierda que no se desplazan. */
  fijar?: { filas: number; columnas: number };
}

const ESTILO: Record<EstiloCelda, number> = {
  normal: 0,
  titulo: 1,
  cabecera: 2,
  cabeceraEditable: 7,
  fija: 3,
  editable: 4,
  editableTexto: 5,
  bloqueada: 6,
  nota: 8,
};

const xml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const esCelda = (c: CeldaPlanilla | Celda): c is CeldaPlanilla => c !== null && typeof c === "object";

const ESTILOS_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF595959"/><name val="Calibri"/></font></fonts>` +
  `<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFFF3BF"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFF8D7DA"/><bgColor indexed="64"/></patternFill></fill></fills>` +
  `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>` +
  `<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="9">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>` +
  `<xf numFmtId="49" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>` +
  `<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyProtection="1"><protection locked="0"/></xf>` +
  `<xf numFmtId="49" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyProtection="1"><protection locked="0"/></xf>` +
  `<xf numFmtId="49" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>` +
  `<xf numFmtId="0" fontId="1" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>` +
  `</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function validacionXml(v: ValidacionDatos): string {
  const comun = `allowBlank="1" showInputMessage="1" showErrorMessage="1"${v.titulo ? ` errorTitle="${xml(v.titulo.slice(0, 32))}" promptTitle="${xml(v.titulo.slice(0, 32))}"` : ""}${
    v.mensaje ? ` error="${xml(v.mensaje.slice(0, 225))}" prompt="${xml(v.mensaje.slice(0, 250))}"` : ""
  } sqref="${xml(v.sqref)}"`;
  if (v.tipo === "lista") {
    const f = v.rango ?? `"${(v.opciones ?? []).map((o) => o.replace(/[",]/g, " ")).join(",")}"`;
    return `<dataValidation type="list" ${comun}><formula1>${xml(f)}</formula1></dataValidation>`;
  }
  const min = v.min ?? -9.99e307;
  const max = v.max ?? 9.99e307;
  return `<dataValidation type="${v.tipo === "entero" ? "whole" : "decimal"}" operator="between" ${comun}><formula1>${min}</formula1><formula2>${max}</formula2></dataValidation>`;
}

function hojaXml(h: HojaPlanilla): string {
  const ocultas = new Set(h.filasOcultas ?? []);
  const cuerpo = h.filas
    .map((fila, i) => {
      const celdas = fila
        .map((c, j) => {
          const { v, e } = esCelda(c) ? c : { v: c, e: undefined };
          const ref = `${columna(j)}${i + 1}`;
          const s = e && ESTILO[e] ? ` s="${ESTILO[e]}"` : "";
          if (v === null || v === undefined || v === "") return s ? `<c r="${ref}"${s}/>` : "";
          if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
        })
        .join("");
      return `<row r="${i + 1}"${ocultas.has(i + 1) ? ` hidden="1"` : ""}>${celdas}</row>`;
    })
    .join("");
  const f = h.fijar;
  const vista =
    f && (f.filas > 0 || f.columnas > 0)
      ? `<sheetViews><sheetView workbookViewId="0"${h.oculta ? "" : ""}><pane${f.columnas ? ` xSplit="${f.columnas}"` : ""}${f.filas ? ` ySplit="${f.filas}"` : ""} topLeftCell="${columna(f.columnas)}${f.filas + 1}" activePane="${
          f.columnas && f.filas ? "bottomRight" : f.filas ? "bottomLeft" : "topRight"
        }" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
  const ncol = Math.max(1, ...h.filas.map((x) => x.length), h.anchos?.length ?? 0);
  const ocultasCol = new Set(h.columnasOcultas ?? []);
  const cols = Array.from({ length: ncol }, (_x, j) => {
    const w = h.anchos?.[j];
    const oculta = ocultasCol.has(j);
    if (w == null && !oculta) return "";
    return `<col min="${j + 1}" max="${j + 1}" width="${Math.max(4, Math.min(80, w ?? 10))}" customWidth="1"${oculta ? ` hidden="1"` : ""}/>`;
  }).join("");
  const proteccion = h.proteger
    ? `<sheetProtection sheet="1" objects="1" scenarios="1" formatColumns="0" formatRows="0" selectLockedCells="0" selectUnlockedCells="0"/>`
    : "";
  const vals = (h.validaciones ?? []).filter((v) => v.sqref.trim());
  const validaciones = vals.length ? `<dataValidations count="${vals.length}">${vals.map(validacionXml).join("")}</dataValidations>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${vista}<sheetFormatPr defaultRowHeight="15"/>${
    cols ? `<cols>${cols}</cols>` : ""
  }<sheetData>${cuerpo}</sheetData>${proteccion}${validaciones}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/></worksheet>`;
}

/** Libro .xlsx de la planilla: la primera hoja visible queda activa. */
export function libroPlanillaXlsx(hojas: HojaPlanilla[]): Buffer {
  const usados = new Set<string>();
  const hs = hojas.map((h) => ({ ...h, nombre: nombreHoja(h.nombre, usados) }));
  const activa = Math.max(0, hs.findIndex((h) => !h.oculta));
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const archivos = [
    {
      nombre: "[Content_Types].xml",
      datos: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${hs
        .map((_h, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join("")}</Types>`,
    },
    {
      nombre: "_rels/.rels",
      datos: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      nombre: "xl/workbook.xml",
      datos: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><bookViews><workbookView activeTab="${activa}" firstSheet="${activa}"/></bookViews><sheets>${hs
        .map((h, i) => `<sheet name="${xml(h.nombre)}" sheetId="${i + 1}"${h.oculta ? ` state="hidden"` : ""} r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    },
    {
      nombre: "xl/_rels/workbook.xml.rels",
      datos: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hs
        .map((_h, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join("")}<Relationship Id="rId${hs.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    },
    { nombre: "xl/styles.xml", datos: ESTILOS_XML },
    ...hs.map((h, i) => ({ nombre: `xl/worksheets/sheet${i + 1}.xml`, datos: hojaXml(h) })),
  ];
  return zip(archivos.map((a) => ({ nombre: a.nombre, datos: Buffer.from(a.datos, "utf8") })));
}

/** Rangos compactos de Excel para una columna y unas filas (1-based): «H4:H6 H9». */
export function sqrefColumna(col: number, filas: number[]): string {
  const ord = [...new Set(filas)].sort((a, b) => a - b);
  const tramos: string[] = [];
  let i = 0;
  while (i < ord.length) {
    let j = i;
    while (j + 1 < ord.length && ord[j + 1] === ord[j] + 1) j++;
    const c = columna(col);
    tramos.push(i === j ? `${c}${ord[i]}` : `${c}${ord[i]}:${c}${ord[j]}`);
    i = j + 1;
  }
  return tramos.join(" ");
}
