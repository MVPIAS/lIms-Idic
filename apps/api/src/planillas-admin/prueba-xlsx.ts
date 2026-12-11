/**
 * Utilidades de PRUEBA para las planillas de administración: escriben celdas
 * en un libro generado, como lo haría una persona en Excel. Solo las usan los
 * *.spec.ts de esta carpeta y la prueba real contra la base.
 */
import { inflateRawSync } from "node:zlib";
import { columna, zip } from "../common/xlsx-escritura";
import { PRIMERA_FILA, type ColumnaAdmin } from "./libro-admin";

function entradas(b: Buffer): { nombre: string; datos: Buffer }[] {
  const out: { nombre: string; datos: Buffer }[] = [];
  let p = 0;
  while (p + 30 <= b.length && b.readUInt32LE(p) === 0x04034b50) {
    const metodo = b.readUInt16LE(p + 8);
    const comp = b.readUInt32LE(p + 18);
    const ln = b.readUInt16LE(p + 26);
    const le = b.readUInt16LE(p + 28);
    const nombre = b.toString("utf8", p + 30, p + 30 + ln);
    const crudo = b.subarray(p + 30 + ln + le, p + 30 + ln + le + comp);
    out.push({ nombre, datos: metodo === 8 ? inflateRawSync(crudo) : Buffer.from(crudo) });
    p += 30 + ln + le + comp;
  }
  return out;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Referencia de celda: columna por clave (tras las 3 ocultas) y fila de datos (0 = primera). */
export function celdaAdmin(columnas: ColumnaAdmin[], clave: string, fila: number): string {
  const j = columnas.findIndex((c) => c.clave === clave);
  if (j < 0) throw new Error(`No existe la columna ${clave}`);
  return `${columna(3 + j)}${PRIMERA_FILA + fila}`;
}

/** Escribe valores en celdas de la primera hoja (la de datos). "" deja la celda vacía. */
export function rellenarAdmin(b: Buffer, celdas: Record<string, string>, hoja = "xl/worksheets/sheet1.xml"): Buffer {
  const es = entradas(b).map((e) => {
    if (e.nombre !== hoja) return e;
    let x = e.datos.toString("utf8");
    for (const [ref, v] of Object.entries(celdas)) {
      const nueva = v === "" ? `<c r="${ref}"/>` : `<c r="${ref}" t="inlineStr"><is><t>${xml(v)}</t></is></c>`;
      const re = new RegExp(`<c r="${ref}"(?: [^>/]*)?(?:/>|>[\\s\\S]*?</c>)`);
      if (!re.test(x)) throw new Error(`No existe la celda ${ref}`);
      x = x.replace(re, nueva);
    }
    return { nombre: e.nombre, datos: Buffer.from(x, "utf8") };
  });
  return zip(es);
}
