import { htmlSolicitud, type VistaSolicitud } from "../../solicitud-adquisicion/reglas-adquisicion";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { ADQ_SOLICITUD_EJEMPLO, CUERPO_ADQ_SOLICITUD, DEF_ADQ_SOLICITUD, contextoAdqSolicitud } from "./adq-solicitud";

const base = ADQ_SOLICITUD_EJEMPLO;
const variantes: [string, VistaSolicitud][] = [
  ["completa con O/C", base],
  ["borrador sin número, sin IVA, sin V°B°, SAB ni O/C, con delegación", {
    ...base, numero: null, aplicaIva: false, vb: null, sab: null, oc: null, ot: null, delegacionAtribuciones: true, solicitanteCargo: null,
  }],
  ["sin ítems ni fecha", { ...base, items: [], fecha: "" }],
  ["textos con <marcas> & comillas", {
    ...base,
    objetivo: `Objetivo <b>"PRUEBA"</b> & 'Cía'`,
    centroCosto: "CC <x>",
    items: [{ descripcion: "Ítem <script>", unidadMedida: "u & m", cantidad: 1, valorUnitario: 10 } as any],
    oc: { numero: "OC<1>", fecha: "2026-12-03", proveedor: "Prov & Cía", estado: "emitida" },
    sab: { numero: null, fecha: null, nombre: "SAB 'PRUEBA'" },
  }],
];

describe("Plantilla SIS-ADQ-SOLICITUD · solicitud de adquisición", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, v) => {
    const plantilla = renderCuerpoFijo(CUERPO_ADQ_SOLICITUD, DEF_ADQ_SOLICITUD, contextoAdqSolicitud(v));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(htmlSolicitud(v)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_ADQ_SOLICITUD.replace("<h2>Objetivo de la adquisición</h2>", "<h2>Finalidad PRUEBA</h2>");
    const html = renderCuerpoFijo(cuerpo, DEF_ADQ_SOLICITUD, contextoAdqSolicitud(base));
    expect(html).toContain("Finalidad PRUEBA");
    expect(html).toContain("SA-PRUEBA-0001");
  });
});
