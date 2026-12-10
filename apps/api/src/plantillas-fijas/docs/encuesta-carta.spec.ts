import { CARTAS, armarCarta, cuerpoCartaHtml, type CartaRemision, type FilaCarta, type Periodo } from "../../encuesta/cartas-remision";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_ENCUESTA_CARTA, DEF_ENCUESTA_CARTA, ENCUESTA_CARTA_EJEMPLO, contextoEncuestaCarta, idCarta } from "./encuesta-carta";

const mes: Periodo = { anio: 2026, mes: 11, trimestre: null, desde: "2026-11-01", hasta: "2026-12-01", texto: "noviembre de 2026" };
const tri: Periodo = { anio: 2026, mes: null, trimestre: 4, desde: "2026-10-01", hasta: "2027-01-01", texto: "octubre a diciembre de 2026 (cuarto trimestre)" };
const filas: FilaCarta[] = [
  { id: "1", tipo: "FORM03", formulario: "DCO-FORM03", estado: "pendiente", fechaEnvio: "2026-11-05", fechaRespuesta: null, referencia: "OT <1> & 'x'", cliente: `Cliente "PRUEBA"`, promedio: null },
  { id: "2", tipo: "FORM01", formulario: null, estado: "registrada", fechaEnvio: "2026-11-01", fechaRespuesta: "2026-11-20", referencia: "OT-2", cliente: null, promedio: 5.55 },
];
const rem = { nombre: "Remitente <PRUEBA>", cargo: null };

const variantes: [string, CartaRemision][] = [
  ["FORM07 realizadas", ENCUESTA_CARTA_EJEMPLO],
  ["FORM06 remitidas con < > & comillas, sin cargo", armarCarta(CARTAS.FORM06, mes, filas, "2026-12-01", rem)],
  ["FORM08 trimestral Ejército", armarCarta(CARTAS.FORM08, tri, filas, "2027-01-05", { nombre: "R", cargo: "C & D" })],
  ["FORM06 sin encuestas", armarCarta(CARTAS.FORM06, mes, [], "2026-12-01", rem)],
];

describe("Plantilla SIS-ENC-CARTA · cartas de remisión de encuestas", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, c) => {
    const plantilla = renderCuerpoFijo(CUERPO_ENCUESTA_CARTA, DEF_ENCUESTA_CARTA, contextoEncuestaCarta(c));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(cuerpoCartaHtml(c)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_ENCUESTA_CARTA.replace("<p><b>Sres.</b></p>", "<p><b>Señores PRUEBA</b></p>");
    const html = renderCuerpoFijo(cuerpo, DEF_ENCUESTA_CARTA, contextoEncuestaCarta(ENCUESTA_CARTA_EJEMPLO));
    expect(html).toContain("Señores PRUEBA");
    expect(html).toContain("OT-PRUEBA-1");
  });

  it("identifica la carta por código y período", () => {
    expect(idCarta(variantes[1][1])).toBe("FORM06:2026-11");
    expect(idCarta(variantes[2][1])).toBe("FORM08:2026-T4");
  });
});
