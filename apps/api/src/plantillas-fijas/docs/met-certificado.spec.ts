import { armarCertificado } from "../../metrologia/metrologia.certificado";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CONTEXTO_CERTIFICADO_PRUEBA as CTX, CUERPO_MET_CERTIFICADO, DEF_MET_CERTIFICADO, calibracionPrueba, contextoCertificadoLmt } from "./met-certificado";

const igualar = (h: string) => normalizarHtml(h.replace(/&#39;/g, "'"));
const base = calibracionPrueba();
const variantes: [string, any, any][] = [
  ["borrador acreditado", base, CTX],
  ["emitido sin acreditación, en dependencias del cliente", calibracionPrueba({ acreditacion: null, numero_certificado: "LMT-PRUEBA-1", emitido_at: "2026-12-02T14:30:00.000Z",
    instrumento: { ...base.instrumento, lugar: "cliente" } }), CTX],
  ["acreditado con logo y reemplazo", base, { ...CTX, logo: { src: "data:image/png;base64,AAAA" }, reemplazaNumero: "LMT-PRUEBA-0" }],
  ["reemisión y textos con <marcas> & comillas", calibracionPrueba({
    norma: `Norma <b>"PRUEBA"</b> & 'otra'`,
    instrumento: { ...base.instrumento, item: `Termómetro <x> & "PRUEBA"`, cliente: `Cliente <i>"PRUEBA"</i> & 'Cía'`, marca: "", direccion: null },
  }), { ...CTX, departamento: `Depto. <PRUEBA> & "X"`, reemision: { modalidad: "reemplazo", numeroAnterior: "LMT-PRUEBA-0", fechaAnterior: "2026-10-01", motivo: "Error PRUEBA" } }],
];

describe("Plantilla SIS-MET-CERT · certificado de calibración del LMT", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, cal, ctx) => {
    const fijo = armarCertificado(cal, ctx).html;
    const plantilla = renderCuerpoFijo(CUERPO_MET_CERTIFICADO, DEF_MET_CERTIFICADO, contextoCertificadoLmt(cal, ctx));
    expect(igualar(plantilla)).toBe(igualar(fijo));
  });

  it("un texto cambiado en la plantilla sale en el documento y las hojas de resultados siguen", () => {
    const cuerpo = CUERPO_MET_CERTIFICADO.replace("Identificación del cliente", "Datos del cliente PRUEBA");
    const html = renderCuerpoFijo(cuerpo, DEF_MET_CERTIFICADO, contextoCertificadoLmt(base, CTX));
    expect(html).toContain("Datos del cliente PRUEBA");
    expect(html).toContain("Fin del certificado de calibración");
  });
});
