import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_D11_GUIA_ENTREGA as CUERPO, D11_GUIA_EJEMPLO as base, DEF_D11_GUIA_ENTREGA, contextoD11GuiaEntrega, htmlGuiaEntrega } from "./d11-guia-entrega";

const variantes: [string, any][] = [
  ["con documento y observaciones", base],
  ["sin documento, observaciones ni armas", { ...base, en: { ...base.en, receptor_documento: null, observaciones: null, registrada_por: null }, ot: { codigo: "OT-PRUEBA-2" }, armas: [] }],
  ["textos con <marcas> & comillas", { ...base, en: { ...base.en, receptor_nombre: `Receptor <b>"PRUEBA"</b> & 'Cía'`, observaciones: "a < b" } }],
];

describe("Plantilla SIS-D11-GUIA · guía de entrega de armas", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    const plantilla = renderCuerpoFijo(CUERPO, DEF_D11_GUIA_ENTREGA, contextoD11GuiaEntrega(d));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(htmlGuiaEntrega(d)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const html = renderCuerpoFijo(CUERPO.replace("GUÍA DE ENTREGA DE ARMAS Nº", "GUÍA PRUEBA Nº"), DEF_D11_GUIA_ENTREGA, contextoD11GuiaEntrega(base));
    expect(html).toContain("GUÍA PRUEBA Nº GE-PRUEBA-0001");
  });
});
