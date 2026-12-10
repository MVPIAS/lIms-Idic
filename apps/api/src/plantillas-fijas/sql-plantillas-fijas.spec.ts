import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFINICIONES_FIJAS, DEFINICIONES_CON_PLANTILLA } from "./catalogo";
import { erroresAntesDeAprobar, normalizarHtml, renderCuerpoFijo, textoDeHtml, validarCuerpoFijo } from "./motor-fijo";
import { sqlPlantillasFijas } from "./sql-plantillas-fijas";

const RAIZ = join(__dirname, "..", "..", "..", "..");

describe("catálogo de documentos del sistema", () => {
  it("tiene los 24 documentos del inventario, con REPID único de 20 caracteres como máximo", () => {
    expect(DEFINICIONES_FIJAS).toHaveLength(24);
    const claves = DEFINICIONES_FIJAS.map((d) => d.clave);
    expect(new Set(claves).size).toBe(24);
    for (const c of claves) expect(c.length).toBeLessThanOrEqual(20);
  });

  it("los no convertidos explican por qué", () => {
    for (const d of DEFINICIONES_FIJAS.filter((x) => x.estado === "no_convertido")) expect((d.motivo ?? "").length).toBeGreaterThan(20);
  });

  it.each(DEFINICIONES_CON_PLANTILLA().map((d) => [d.clave, d] as const))("%s: la versión inicial es válida, se puede aprobar y rinde el ejemplo", (_c, d) => {
    expect(validarCuerpoFijo(d.cuerpoInicial, d.variables)).toEqual([]);
    expect(erroresAntesDeAprobar(d, d.cuerpoInicial)).toEqual([]);
    expect(d.variables.every((v) => v.descripcion.trim().length > 3)).toBe(true);
  });

  it.each(DEFINICIONES_CON_PLANTILLA().filter((d) => d.prueba).map((d) => [d.clave, d] as const))(
    "%s: con los datos PRUEBA, plantilla inicial y formato fijo dan el mismo texto",
    (_c, d) => {
      const { fijo, ctx } = d.prueba!();
      const plantilla = renderCuerpoFijo(d.cuerpoInicial, d, ctx);
      const norm = (h: string) => textoDeHtml(normalizarHtml(h)).replace(/&#39;/g, "'");
      expect(norm(plantilla)).toBe(norm(fijo));
    },
  );
});

describe("align_plantillas_fijas_1012.sql", () => {
  const sql = readFileSync(join(RAIZ, "packages", "db", "align_plantillas_fijas_1012.sql"), "utf8").replace(/\r\n/g, "\n");

  it("coincide con el catálogo (regenerar con src/cli/generar-sql-plantillas-fijas.ts)", () => {
    expect(sql).toBe(sqlPlantillasFijas(DEFINICIONES_FIJAS));
  });

  it("es idempotente y no toca documentos emitidos ni correos enviados", () => {
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/\bUPDATE\s+(certificado|correo_enviado|plantilla_informe|correo_plantilla)\b/i);
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    for (const d of DEFINICIONES_CON_PLANTILLA()) expect(sql).toContain(`'${d.clave}'`);
  });

  it("está en ORDEN_SQL.txt antes de align_cierre_permisos.sql", () => {
    const orden = readFileSync(join(RAIZ, "packages", "db", "ORDEN_SQL.txt"), "utf8").split(/\r?\n/).map((l) => l.trim());
    const i = orden.indexOf("align_plantillas_fijas_1012.sql");
    expect(i).toBeGreaterThan(orden.indexOf("align_plantilla_versiones.sql"));
    expect(i).toBeLessThan(orden.indexOf("align_cierre_permisos.sql"));
  });
});
