import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_SAEC_ACTA_SALIDA as CUERPO, DEF_SAEC_ACTA_SALIDA, SAEC_ACTA_SALIDA_EJEMPLO as base, contextoSaecActaSalida, htmlActaSalida } from "./saec-acta-salida";

const variantes: [string, any][] = [
  ["entregada", base],
  ["devuelta", { ...base, estado: "devuelto", devuelto_at: new Date("2026-12-05T10:00:00Z"), estado_reingreso: "íntegra", ubicacion_retorno: "Estante PRUEBA" }],
  ["datos vacíos", { ...base, nue: null, evidencia_descripcion: null, organismo_solicitante: "", motivo: null, fecha_devolucion_prevista: null, entregado_at: null, entregado_por: null, receptor_nombre: null, solicitante_documento: null }],
  ["textos con <marcas> & comillas", { ...base, motivo: `Peritaje <b>"PRUEBA"</b> & 'Cía'`, receptor_nombre: "O'Higgins <x>" }],
];

describe("Plantilla SIS-SAEC-ACTA-SAL · acta de salida de evidencia", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    const plantilla = renderCuerpoFijo(CUERPO, DEF_SAEC_ACTA_SALIDA, contextoSaecActaSalida(d));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(htmlActaSalida(d)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const html = renderCuerpoFijo(CUERPO.replace("ACTA DE SALIDA DE EVIDENCIA ·", "ACTA PRUEBA ·"), DEF_SAEC_ACTA_SALIDA, contextoSaecActaSalida(base));
    expect(html).toContain("ACTA PRUEBA · PRE-PRUEBA-0001");
  });
});
