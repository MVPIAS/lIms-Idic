import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_D11_ETIQUETAS as CUERPO, D11_ETIQUETA_EJEMPLO as base, DEF_D11_ETIQUETAS, contextoD11Etiqueta, htmlEtiquetaArma, paginaEtiquetasHtml } from "./d11-etiquetas";

const variantes: [string, string, any][] = [
  ["con datos", base.ot, base.arma],
  ["sin serie ni marca", "OT-PRUEBA-2", { ...base.arma, codigo_barras: null, serie: null, marca: null, modelo: null, calibre: null, tipo: "otro_tipo" }],
  ["textos con <marcas> & comillas", "OT <1>", { ...base.arma, marca: `S&W "PRUEBA"`, modelo: "<b>'x'</b>" }],
];

describe("Plantilla SIS-D11-ETIQ · etiquetas de la OT", () => {
  it.each(variantes)("la versión inicial da la misma etiqueta que el formato fijo (%s)", (_n, ot, a) => {
    const plantilla = renderCuerpoFijo(CUERPO, DEF_D11_ETIQUETAS, contextoD11Etiqueta(ot, a));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(htmlEtiquetaArma(ot, a)));
  });

  it("un texto cambiado en la plantilla sale en la etiqueta y la hoja las reúne", () => {
    const e = renderCuerpoFijo(CUERPO.replace("BPCH · Delegación Nº 11", "D11 PRUEBA"), DEF_D11_ETIQUETAS, contextoD11Etiqueta(base.ot, base.arma));
    expect(e).toContain("D11 PRUEBA");
    const hoja = paginaEtiquetasHtml(base.ot, [e, e], "hoy");
    expect(hoja).toContain("2 etiqueta(s)");
  });
});
