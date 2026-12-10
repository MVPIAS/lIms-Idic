import { cuerpoDocumentoClasificacion, type DatosDocumentoClasificacion } from "../../bpch/clasificacion/documento-clasificacion";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CLASIFICACION_EJEMPLO, DEF_SAC_CLASIFICACION } from "./sac-clasificacion";
import { CUERPO_CLASIFICACION, contextoClasificacion } from "../../bpch/clasificacion/documento-clasificacion";

const base = CLASIFICACION_EJEMPLO;
const variantes: [string, DatosDocumentoClasificacion][] = [
  ["no explosiva, sin pruebas", base],
  [
    "explosiva con IT22 e IT23 y versión 2",
    {
      ...base,
      numero: "CLAS-PRUEBA-0001-V2",
      version: 2,
      explosiva: true,
      claseDivision: "1.1",
      grupoCompatibilidad: "D",
      numeroOnu: "0081",
      nombreEnvio: "EXPLOSIVO PRUEBA",
      pruebas: {
        it22: { aplica: true, serie: 1, masaMuestraG: 30, ensayos: [{ orificioMm: 12, efecto: "F" }, { orificioMm: 5, efecto: "A" }] },
        it23: { aplica: true, masaMuestraG: 5, ensayos: [{ presionMaxKpa: 2500, tiempoMs: 20 }, { presionMaxKpa: 800 }, { presionMaxKpa: 900 }] },
      },
    },
  ],
  ["explosividad sin determinar y campos vacíos", { ...base, explosiva: null as any, fabricante: "", rut: "", ot: "", muestra: "", descripcion: "", justificacion: "" }],
  [
    "textos con <marcas> & comillas",
    { ...base, sustancia: `Sustancia <b>"PRUEBA"</b> & 'Cía'`, descripcion: `Antecedentes <script>x</script> & "y"`, justificacion: `a < b > c & "d"`, clasificadoPor: `O'Neil <PRUEBA>` },
  ],
];

describe("Plantilla SIS-SAC-CLASIF · clasificación de sustancia", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    expect(normalizarHtml(renderCuerpoFijo(CUERPO_CLASIFICACION, DEF_SAC_CLASIFICACION, contextoClasificacion(d)))).toBe(
      normalizarHtml(cuerpoDocumentoClasificacion(d)),
    );
  });

  it("la prueba de la definición cuadra", () => {
    const p = DEF_SAC_CLASIFICACION.prueba!();
    expect(normalizarHtml(renderCuerpoFijo(DEF_SAC_CLASIFICACION.cuerpoInicial, DEF_SAC_CLASIFICACION, p.ctx))).toBe(normalizarHtml(p.fijo));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_CLASIFICACION.replace("<h1>CLASIFICACIÓN DE SUSTANCIA · SERIES DE PRUEBA ONU</h1>", "<h1>CLASIFICACIÓN PRUEBA CAMBIADA</h1>");
    const html = renderCuerpoFijo(cuerpo, DEF_SAC_CLASIFICACION, contextoClasificacion(base));
    expect(html).toContain("CLASIFICACIÓN PRUEBA CAMBIADA");
    expect(html).toContain("CLAS-PRUEBA-0001");
  });
});
