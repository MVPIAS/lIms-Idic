import { fichaEvidencia } from "../../saec/ibis-testigos";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_SAEC_FICHA_TESTIGOS as CUERPO, DEF_SAEC_FICHA_TESTIGOS, SAEC_FICHA_EJEMPLO as base, contextoSaecFichaTestigos } from "./saec-ficha-testigos";

const variantes: [string, any][] = [
  ["vaina con datos", base],
  ["proyectil sin arma ni ubicación", { ...base, tipo: "proyectil", serie: null, marca: null, modelo: null, calibre: null, ot: null, fechaDisparo: null, exhibit: null, uuidIbis: null, ubicacion: "  ", codigoBarras: null, hitCount: 3 }],
  ["textos con <marcas> & comillas", { ...base, ubicacion: `Cajón <b>"PRUEBA"</b> & 'A'`, marca: "S&W" }],
];

describe("Plantilla SIS-SAEC-FICHA-TEST · ficha de biblioteca de testigos", () => {
  it.each(variantes)("la versión inicial da la misma ficha que el formato fijo (%s)", (_n, d) => {
    const plantilla = renderCuerpoFijo(CUERPO, DEF_SAEC_FICHA_TESTIGOS, contextoSaecFichaTestigos(d));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(fichaEvidencia(d)));
  });

  it("un texto cambiado en la plantilla sale en la ficha", () => {
    const html = renderCuerpoFijo(CUERPO.replace("<th>Ubicación</th>", "<th>Casillero</th>"), DEF_SAEC_FICHA_TESTIGOS, contextoSaecFichaTestigos(base));
    expect(html).toContain("<th>Casillero</th>");
    expect(html).toContain("Cajón PRUEBA");
  });
});
