import { cuerpoCertificadoSaec } from "../../saec/saec-certificado.plantilla";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_SAEC_CERTIFICADO_ALIAS as CUERPO, DEF_SAEC_CERTIFICADO, SAEC_CERTIFICADO_EJEMPLO as base, contextoSaecCertificado } from "./saec-certificado";

const variantes: [string, any][] = [
  ["con arma y peritaje", base],
  ["sin arma ni caso, serie borrada no aplica", { ...base, arma: null, caso: null, hits: [], movimientos: [] }],
  ["serie borrada y hits IBIS", { ...base, arma: { ...base.arma, serie_borrada: true }, hits: [{ evidencia_a_codigo: "EV-PRUEBA-1", evidencia_b_codigo: "EV-PRUEBA-9", score: 87, estado: "confirmado", fecha_hit: new Date("2026-11-30T10:00:00Z") }] }],
  ["textos con <marcas> & comillas", { ...base, evidencia: { ...base.evidencia, descripcion: `Pistola <b>"PRUEBA"</b> & 'Cía'` }, emisor: { nombre: null, unidad: null } }],
];

describe("Plantilla SIS-SAEC-CERT · certificado de evidencia", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    const fijo = cuerpoCertificadoSaec(d).html;
    const plantilla = renderCuerpoFijo(CUERPO, DEF_SAEC_CERTIFICADO, contextoSaecCertificado(d));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(fijo));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO.replace("<h1>CERTIFICADO DE EVIDENCIA Y PERITAJE</h1>", "<h1>CERTIFICADO PRUEBA</h1>");
    const html = renderCuerpoFijo(cuerpo, DEF_SAEC_CERTIFICADO, contextoSaecCertificado(base));
    expect(html).toContain("CERTIFICADO PRUEBA");
    expect(html).toContain("CERT-SAEC-PRUEBA-0001");
  });
});
