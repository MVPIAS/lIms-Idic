import { cuerpoDocumentoCobroHtml } from "../../facturacion/documento-cobro";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_DOCUMENTO_COBRO, DEF_DOCUMENTO_COBRO, DOCUMENTO_COBRO_EJEMPLO, contextoDocumentoCobro } from "./documento-cobro";

const base = DOCUMENTO_COBRO_EJEMPLO;
const variantes: [string, any][] = [
  ["emitida CLP con referencias", base],
  ["pendiente, sin referencias ni centro de costo", { ...base, factura: { ...base.factura, estado: "pendiente" }, referencias: [], centroCosto: null }],
  ["USD exenta, sin líneas", { ...base, factura: { ...base.factura, moneda: "USD", exenta: true, exentaIva: true, ivaMonto: 0 }, lineas: [] }],
  ["anulada, cliente sin datos y textos con <marcas> & comillas", {
    ...base,
    factura: { ...base.factura, estado: "anulada" },
    receptor: { razonSocial: `Cliente <b>"PRUEBA"</b> & 'Cía'` },
    emisor: { ...base.emisor, razonSocial: "" },
  }],
];

describe("Plantilla SIS-COBRO · documento de cobro", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    const fijo = cuerpoDocumentoCobroHtml(d);
    const plantilla = renderCuerpoFijo(CUERPO_DOCUMENTO_COBRO, DEF_DOCUMENTO_COBRO, contextoDocumentoCobro(d));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(fijo));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_DOCUMENTO_COBRO.replace("<h1>DOCUMENTO DE COBRO</h1>", "<h1>NOTA DE COBRO PRUEBA</h1>");
    const html = renderCuerpoFijo(cuerpo, DEF_DOCUMENTO_COBRO, contextoDocumentoCobro(base));
    expect(html).toContain("NOTA DE COBRO PRUEBA");
    expect(html).toContain("DC-PRUEBA-0001");
  });
});
