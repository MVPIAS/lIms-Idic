import { fichaFormularioHtml } from "../../muestreo/ficha-formulario";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_MUESTREO_FICHA, DEF_MUESTREO_FICHA, MUESTREO_FICHA_EJEMPLO, contextoMuestreoFicha } from "./muestreo-ficha";

const { mu, fotos } = MUESTREO_FICHA_EJEMPLO;
const variantes: [string, any, any[]][] = [
  ["completo con unidades y fotos", mu, fotos],
  ["mínimo: sin plan, sellos, unidades ni fotos", { otCodigo: "OT-PRUEBA-2", numeroFormulario: "", sellos: [], unidades: [] }, []],
  ["textos con <marcas> & comillas", {
    ...mu, lugar: `Lugar <b>"PRUEBA"</b> & 'Cía'`, observaciones: "<script>x</script>", unidadLote: "u&m",
    unidades: [{ posicion: 1, identificacion: "<Caja>", reemplazada: false }],
  }, [{ mime: "image/jpeg", datos: "AAA", pie: null }, { mime: "image/png", datos: "BBB", pie: "Pie & <x>" }]],
];

describe("Plantilla SIS-MUE-FICHA · formulario de muestreo", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, m, f) => {
    const plantilla = renderCuerpoFijo(CUERPO_MUESTREO_FICHA, DEF_MUESTREO_FICHA, contextoMuestreoFicha(m, f));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(fichaFormularioHtml(m, f)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_MUESTREO_FICHA.replace("<h1>Selección y extracción de muestras</h1>", "<h1>Acta de muestreo PRUEBA</h1>");
    const html = renderCuerpoFijo(cuerpo, DEF_MUESTREO_FICHA, contextoMuestreoFicha(mu, fotos));
    expect(html).toContain("Acta de muestreo PRUEBA");
    expect(html).toContain("FM-PRUEBA-01");
  });
});
