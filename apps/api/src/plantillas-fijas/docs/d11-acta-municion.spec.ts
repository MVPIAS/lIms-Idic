import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_D11_ACTA_MUNICION as CUERPO, D11_ACTA_MUNICION_EJEMPLO as base, DEF_D11_ACTA_MUNICION, contextoD11ActaMunicion, htmlActaMunicion } from "./d11-acta-municion";

const variantes: [string, any][] = [
  ["entregada sin rendir", base],
  ["cerrada", { ...base, usados: 20, devueltos: 4, cerradoPor: "Usuario PRUEBA", cerradoAt: new Date("2026-12-04T12:00:00Z"), velocidadTolMs: null }],
  ["datos vacíos", { ...base, otCodigo: null, itemHcp: null, nivel: null, calibre: null, lote: null, masaBalaG: null, velocidadMs: null, entregadoPor: null, entregadoAt: null }],
  ["textos con <marcas> & comillas", { ...base, unidadNombre: `Lab <b>"PRUEBA"</b> & 'Cía'`, lote: "L<1>" }],
];

describe("Plantilla SIS-D11-ACTA-MUN · acta de munición de prueba", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    const plantilla = renderCuerpoFijo(CUERPO, DEF_D11_ACTA_MUNICION, contextoD11ActaMunicion(d));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(htmlActaMunicion(d)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const html = renderCuerpoFijo(CUERPO.replace("ACTA DE MUNICIÓN DE PRUEBA ·", "ACTA PRUEBA ·"), DEF_D11_ACTA_MUNICION, contextoD11ActaMunicion(base));
    expect(html).toContain("ACTA PRUEBA · MUN-PRUEBA-0001");
  });
});
