import { armarCertificadoLnf } from "../../metrologia/certificado/lnf";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CONTEXTO_CERTIFICADO_PRUEBA as CTX } from "./met-certificado";
import { CUERPO_MET_CERTIFICADO_LNF, DEF_MET_CERTIFICADO_LNF, calibracionLnfPrueba, contextoCertificadoLnf } from "./met-certificado-lnf";

const igualar = (h: string) => normalizarHtml(h.replace(/&#39;/g, "'"));
const base = calibracionLnfPrueba();
const variantes: [string, any, any][] = [
  ["borrador sin acreditación", base, CTX],
  ["emitido acreditado con reemplazo", calibracionLnfPrueba({ acreditacion: "LC PRUEBA", numero_certificado: "LCPNF-PRUEBA.26", emitido_at: "2026-12-02T14:30:00.000Z" }),
    { ...CTX, reemplazaNumero: "LCPNF-PRUEBA.25" }],
  ["sin norma ni accesorios, textos con <marcas> & comillas", calibracionLnfPrueba({
    norma: null, instrumento_accesorios: [],
    instrumento: { ...base.instrumento, item: `Celda <x> & "PRUEBA"`, cliente: `Cliente <i>"PRUEBA"</i> & 'Cía'`, direccion: null },
  }), { ...CTX, reemision: { modalidad: "reemplazo", numeroAnterior: "LCPNF-PRUEBA.25", motivo: "Error PRUEBA" } }],
];

describe("Plantilla SIS-MET-CERT-LNF · certificado bilingüe del LNF", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, cal, ctx) => {
    const fijo = armarCertificadoLnf(cal, ctx).html;
    const plantilla = renderCuerpoFijo(CUERPO_MET_CERTIFICADO_LNF, DEF_MET_CERTIFICADO_LNF, contextoCertificadoLnf(cal, ctx));
    expect(igualar(plantilla)).toBe(igualar(fijo));
  });

  it("un texto cambiado en la plantilla sale en el documento y las hojas de resultados siguen", () => {
    const cuerpo = CUERPO_MET_CERTIFICADO_LNF.replace("Patrón nacional <i>(National standard)</i>", "Patrón PRUEBA <i>(Standard)</i>");
    const html = renderCuerpoFijo(cuerpo, DEF_MET_CERTIFICADO_LNF, contextoCertificadoLnf(base, CTX));
    expect(html).toContain("Patrón PRUEBA");
    expect(html).toMatch(/Página 7 de|Página 6 de/);
  });
});
