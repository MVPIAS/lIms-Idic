import { actaNovedades } from "../../formularios/bloques-formularios";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_SVM_ACTA, DEF_SVM_ACTA, SVM_ACTA_EJEMPLO, contextoSvmActa, type DatosActaSvm } from "./svm-acta";

const base = SVM_ACTA_EJEMPLO;
const variantes: [string, DatosActaSvm][] = [
  ["con novedades, no cumple", base],
  ["sin novedades, cumple, sin cliente", { ...base, cliente: null, novedades: [], lote: { ...base.lote, veredicto: "cumple" as any } }],
  ["pendiente y textos con <marcas> & comillas", {
    ...base,
    ot: "OT<1>&",
    plantilla: `HCP "PRUEBA" 'x'`,
    lote: { ...base.lote, veredicto: "pendiente" as any },
    novedades: [{ vehiculo: 1, chasis: null, item: "<ítem>", clase: "A" as any, descripcion: "Desc & más", accionProveedor: "Cambiar 'pieza'" }],
  }],
];

describe("Plantilla SIS-SVM-ACTA · acta de novedades del lote", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    const plantilla = renderCuerpoFijo(CUERPO_SVM_ACTA, DEF_SVM_ACTA, contextoSvmActa(d));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(actaNovedades(d)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_SVM_ACTA.replace("Jefe de Comisión Inspectora", "Jefe de Comisión PRUEBA");
    const html = renderCuerpoFijo(cuerpo, DEF_SVM_ACTA, contextoSvmActa(base));
    expect(html).toContain("Jefe de Comisión PRUEBA");
    expect(html).toContain("OT-PRUEBA-1");
  });
});
