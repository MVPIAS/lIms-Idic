import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import {
  CUERPO_MET_INFORME_NO_CALIBRADO, DEF_MET_INFORME_NO_CALIBRADO, INFORME_NO_CALIBRADO_EJEMPLO, contextoInformeNoCalibrado, cuerpoInformeNoCalibradoHtml,
} from "./met-informe-no-calibrado";

/** El motor escapa también el apóstrofo (&#39;); el formato fijo lo deja tal cual: misma lectura. */
const igualar = (h: string) => normalizarHtml(h.replace(/&#39;/g, "'"));
const { inf, it: item, ot } = INFORME_NO_CALIBRADO_EJEMPLO;
const variantes: [string, any, any, any][] = [
  ["emitido", inf, item, ot],
  ["borrador sin firmas ni recomendación, ítem sin datos", { ...inf, numero: null, enviado_at: null, emitido_at: null, emitido_nombre: null, emitido_cargo: null, recomendacion: null, motivo: "" },
    { descripcion: "Instrumento PRUEBA" }, { codigo: "OT-PRUEBA-2", fechaOt: null, laboratorio: "LNF" }],
  ["textos con <marcas> & comillas", { ...inf, hallazgos: `Daño <b>"grave"</b> & 'visible'\n\nOtra línea PRUEBA` },
    { ...item, descripcion: `Balanza <x> & "PRUEBA"`, modelo: "" }, { ...ot, cliente: `Cliente <i>"PRUEBA"</i> & 'Cía'`, solicitante: null, labSolicitante: "Lab PRUEBA" }],
];

describe("Plantilla SIS-MET-INF-NOCAL · informe técnico de instrumento no calibrado", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, i, t, o) => {
    const fijo = cuerpoInformeNoCalibradoHtml(i, t, o);
    const plantilla = renderCuerpoFijo(CUERPO_MET_INFORME_NO_CALIBRADO, DEF_MET_INFORME_NO_CALIBRADO, contextoInformeNoCalibrado(i, t, o));
    expect(igualar(plantilla)).toBe(igualar(fijo));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_MET_INFORME_NO_CALIBRADO.replace("<h2 class=\"compacta\">Hallazgos</h2>", "<h2 class=\"compacta\">Observaciones PRUEBA</h2>");
    const html = renderCuerpoFijo(cuerpo, DEF_MET_INFORME_NO_CALIBRADO, contextoInformeNoCalibrado(inf, item, ot));
    expect(html).toContain("Observaciones PRUEBA");
    expect(html).toContain("IT-PRUEBA-0001");
  });
});
