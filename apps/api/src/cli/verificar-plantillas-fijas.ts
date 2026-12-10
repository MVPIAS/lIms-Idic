/**
 * Comprueba, contra una base de datos, que cada documento del sistema sale
 * igual con la versión vigente de su plantilla que con el formato que tenía
 * en el código. Usa los datos PRUEBA de cada definición, genera los dos PDF y
 * compara su texto (pdftotext). No escribe nada salvo, si se pide con
 * --registrar-uso, una fila de plantilla_uso por documento con entidad_id
 * «PRUEBA-VERIFICACION» para comprobar que se guarda la versión usada.
 *
 *   DATABASE_URL=... npx ts-node --transpile-only src/cli/verificar-plantillas-fijas.ts [--registrar-uso] [--salida <carpeta>]
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEFINICIONES_FIJAS } from "../plantillas-fijas/catalogo";
import { cuerpoFijo } from "../plantillas-fijas/version-fija";
import { generarPdf } from "../plantilla-render/pdf.renderer";
import type { Sello } from "../plantilla-render/plantilla-defecto";

const SELLO: Sello = { numero: "PRUEBA-0001", codigoVerificacion: "PRUEBA", hash: "0".repeat(64), fecha: "10-12-2026", urlVerificacion: "el IDIC", borrador: true };

function textoPdf(pdf: Buffer, ruta: string): string {
  writeFileSync(ruta, pdf);
  return execFileSync("pdftotext", ["-layout", ruta, "-"], { encoding: "utf8" }).replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

async function main() {
  const args = process.argv.slice(2);
  const registrar = args.includes("--registrar-uso");
  const i = args.indexOf("--salida");
  const salida = i >= 0 ? args[i + 1] : join(process.cwd(), "verificacion-plantillas-fijas");
  mkdirSync(salida, { recursive: true });
  const db = new PrismaClient();
  const [t] = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM tenant ORDER BY created_at LIMIT 1`);
  let fallos = 0;
  for (const def of DEFINICIONES_FIJAS) {
    if (def.estado === "no_convertido" || !def.prueba) {
      console.log(`${def.clave.padEnd(20)} sin plantilla (${def.estado})`);
      continue;
    }
    const { fijo, ctx } = def.prueba();
    const r = await cuerpoFijo(db, t.id, def, ctx, () => fijo, registrar ? { entidadId: "PRUEBA-VERIFICACION" } : null);
    if (!r.version) {
      fallos++;
      console.log(`${def.clave.padEnd(20)} FALLO: no hay versión vigente en la base`);
      continue;
    }
    const a = textoPdf(await generarPdf(fijo, SELLO, def.nombre), join(salida, `${def.clave}_antes.pdf`));
    const b = textoPdf(await generarPdf(r.cuerpo, SELLO, def.nombre), join(salida, `${def.clave}_despues.pdf`));
    const ok = a === b;
    if (!ok) {
      fallos++;
      writeFileSync(join(salida, `${def.clave}_antes.txt`), a);
      writeFileSync(join(salida, `${def.clave}_despues.txt`), b);
    }
    console.log(`${def.clave.padEnd(20)} v${r.version.numero} ${ok ? "igual" : "DISTINTO"} (${a.length} caracteres)${r.avisos.length ? " · " + r.avisos.join(" ") : ""}`);
  }
  await db.$disconnect();
  console.log(fallos ? `${fallos} documentos con diferencias` : "Todos los documentos salen igual con la plantilla vigente.");
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(2);
});
