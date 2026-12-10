/**
 * Comprueba, contra una base de datos, que cada documento del sistema sale
 * igual con la versión INICIAL de su plantilla (la v1 que se cargó con el
 * formato del código) que con el formato del código, y que la versión
 * VIGENTE se dibuja sin errores. Si la vigente es la inicial, es la misma
 * comprobación; si es posterior (p. ej. el formato original del IDIC del
 * séptimo envío, align_originales_idic_1012.sql), se valida, se rinde con
 * los datos PRUEBA y se guarda su PDF para revisarlo, sin exigir que sea
 * igual al formato del código. Usa los datos PRUEBA de cada definición,
 * genera los PDF y compara su texto (pdftotext). No escribe nada salvo, si se pide con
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
import { renderCuerpoFijo } from "../plantillas-fijas/motor-fijo";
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
      console.log(`${def.clave.padEnd(20)} FALLO: no hay versión vigente utilizable en la base${r.avisos.length ? " · " + r.avisos.join(" ") : ""}`);
      continue;
    }
    // La vigente no debe haber fallado (elegirCuerpoFijo salta a una retirada si falla).
    const [vig] = await db.$queryRawUnsafe<{ id: string; numero: number; origen: string }[]>(
      `SELECT v.id, v.numero, v.origen FROM plantilla_informe_version v JOIN plantilla_informe p ON p.id = v.plantilla_id
        WHERE p.tenant_id = $1::uuid AND p.tipo = 'DOCUMENTO_SISTEMA' AND p.repid = $2 AND p.deleted_at IS NULL AND v.estado = 'VIGENTE'
        ORDER BY p.created_at, p.id LIMIT 1`,
      t.id,
      def.clave,
    );
    if (!vig || vig.id !== r.version.id) {
      fallos++;
      console.log(`${def.clave.padEnd(20)} FALLO: la versión vigente no se pudo usar · ${r.avisos.join(" ")}`);
      continue;
    }
    // Versión inicial (formato del código escrito con variables): debe dar el mismo documento.
    const [ini] = await db.$queryRawUnsafe<{ numero: number; cuerpo: string | null }[]>(
      `SELECT v.numero, v.cuerpo_html AS cuerpo FROM plantilla_informe_version v JOIN plantilla_informe p ON p.id = v.plantilla_id
        WHERE p.tenant_id = $1::uuid AND p.tipo = 'DOCUMENTO_SISTEMA' AND p.repid = $2 AND p.deleted_at IS NULL
        ORDER BY p.created_at, p.id, v.numero LIMIT 1`,
      t.id,
      def.clave,
    );
    const cuerpoInicial = ini?.cuerpo?.trim() ? renderCuerpoFijo(ini.cuerpo, def, ctx) : fijo;
    const a = textoPdf(await generarPdf(fijo, SELLO, def.nombre), join(salida, `${def.clave}_codigo.pdf`));
    const b = textoPdf(await generarPdf(cuerpoInicial, SELLO, def.nombre), join(salida, `${def.clave}_v${ini?.numero ?? 1}.pdf`));
    const ok = a === b;
    if (!ok) {
      fallos++;
      writeFileSync(join(salida, `${def.clave}_codigo.txt`), a);
      writeFileSync(join(salida, `${def.clave}_v${ini?.numero ?? 1}.txt`), b);
    }
    let vigente = "";
    if (vig.numero !== (ini?.numero ?? 1)) {
      const c = textoPdf(await generarPdf(r.cuerpo, SELLO, def.nombre), join(salida, `${def.clave}_vigente_v${vig.numero}.pdf`));
      vigente = c.length > 0 ? ` · vigente v${vig.numero} (${vig.origen}) se dibuja (${c.length} caracteres)` : ` · vigente v${vig.numero} VACÍA`;
      if (!c.length) fallos++;
    }
    console.log(`${def.clave.padEnd(20)} v${ini?.numero ?? 1} ${ok ? "igual" : "DISTINTO"} (${a.length} caracteres)${vigente}${r.avisos.length ? " · " + r.avisos.join(" ") : ""}`);
  }
  await db.$disconnect();
  console.log(fallos ? `${fallos} documentos con diferencias o errores` : "Todos los documentos salen igual con su versión inicial y la vigente se dibuja sin errores.");
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(2);
});
