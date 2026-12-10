import { cuerpoCartaCliente } from "../../bpch/internacion/documentos-tasa";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { TASA_EJEMPLO, contextoTasa } from "./tasa-cb";
import { CUERPO_TASA_CARTA, DEF_TASA_CARTA } from "./tasa-carta";

describe("Plantilla SIS-TASA-CARTA · prueba y cambios", () => {
  it("la prueba de la definición cuadra", () => {
    const p = DEF_TASA_CARTA.prueba!();
    expect(normalizarHtml(renderCuerpoFijo(DEF_TASA_CARTA.cuerpoInicial, DEF_TASA_CARTA, p.ctx))).toBe(normalizarHtml(p.fijo));
    expect(p.fijo).toBe(cuerpoCartaCliente(TASA_EJEMPLO));
  });

  it("los párrafos siguen viniendo de los parámetros (variables) y un texto cambiado sale", () => {
    const d = { ...TASA_EJEMPLO, textos: { ...TASA_EJEMPLO.textos, parrafos: ["Párrafo desde Parámetros PRUEBA.", "", "", ""] } };
    const cuerpo = CUERPO_TASA_CARTA + "<p>Pie PRUEBA CAMBIADO</p>";
    const html = renderCuerpoFijo(cuerpo, DEF_TASA_CARTA, contextoTasa(d));
    expect(html).toContain("Párrafo desde Parámetros PRUEBA.");
    expect(html).toContain("Pie PRUEBA CAMBIADO");
  });
});
