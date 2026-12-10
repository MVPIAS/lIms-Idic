import { htmlOficio, type VistaOficio } from "../../oficio/reglas-oficio";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_OFICIO, DEF_OFICIO, OFICIO_EJEMPLO, contextoOficio } from "./oficio";

const base = OFICIO_EJEMPLO;
const variantes: [string, VistaOficio][] = [
  ["completo", base],
  ["borrador sin número, sin cuerpo, sin referencias ni distribución ni despacho", { ...base, numero: null, cuerpo: "   ", referencias: [], distribucion: [], despacho: null }],
  ["cuerpo nulo", { ...base, cuerpo: null }],
  ["textos con <marcas> & comillas", {
    ...base,
    materia: `Materia <b>"PRUEBA"</b> & 'Cía'`,
    destinatario: "Sr. <i>PRUEBA</i>",
    cuerpo: "Párrafo con <script>x</script> & \"comillas\".\n\n\n'Otro'",
    unidad: { codigo: "L&Q", nombre: "Lab <PRUEBA>" },
    distribucion: [{ destinatario: "A & B", ejemplares: 2 }, { destinatario: "<C>", ejemplares: 1 }],
  }],
];

describe("Plantilla SIS-OFICIO · oficio conductor", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, v) => {
    const plantilla = renderCuerpoFijo(CUERPO_OFICIO, DEF_OFICIO, contextoOficio(v));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(htmlOficio(v)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_OFICIO.replace("<p>Santiago, {{oficio.fecha}}</p>", "<p>Ciudad PRUEBA, {{oficio.fecha}}</p>");
    const html = renderCuerpoFijo(cuerpo, DEF_OFICIO, contextoOficio(base));
    expect(html).toContain("Ciudad PRUEBA, 01-12-2026");
    expect(html).toContain("OF-PRUEBA-0001");
  });
});
