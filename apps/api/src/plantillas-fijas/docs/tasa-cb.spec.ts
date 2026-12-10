import { cuerpoCartaCliente, cuerpoComunicacionBreve, type DatosDocumentosTasa } from "../../bpch/internacion/documentos-tasa";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_TASA_CARTA, CUERPO_TASA_CB, DEF_TASA_CB, TASA_EJEMPLO, contextoTasa } from "./tasa-cb";
import { DEF_TASA_CARTA } from "./tasa-carta";

const base = TASA_EJEMPLO;
const MARCAS = `Cliente <b>"PRUEBA"</b> & 'Cía' > otro`;
export const VARIANTES_TASA: [string, DatosDocumentosTasa][] = [
  ["completa", base],
  ["sin certificados, sin reparto ni resolución", { ...base, certificados: [], reparto: [], resolucionNumero: null as any, resolucionFecha: null as any }],
  [
    "cálculo mínimo (sin flete, agencia ni ad valorem) y afecto parcial",
    {
      ...base,
      calculo: { ...base.calculo, adValoremUsd: 0, adValoremClp: 0, fleteNacional: 0, agenciaTotalFactura: 0, agenciaIvaInternacion: 0, agenciaNeto: 0, otrosGastosCliente: 0, pctAfecto: 40, dinNumero: "", facturaAgenciaNumero: null as any, facturaAgenciaEmisor: null as any, agenciaAduana: "" },
    },
  ],
  [
    "textos con <marcas> & comillas, cliente sin datos",
    {
      ...base,
      cliente: { razonSocial: MARCAS, rut: "", direccion: "", comuna: "", telefono: "", email: "" } as any,
      unidad: { codigo: "S<1>", nombre: `Sucursal "A" & B` },
      textos: { referencia: `Ref <x> & "y"`, parrafos: [`Uno <b>&</b> "dos"`, "", "", ""], firmaCargo: `Jefe <DCO> & 'Cía'` },
      certificados: [{ numero: `CC<1>&"2"`, condicion: "NO_CUMPLE" } as any],
    },
  ],
];

describe("Plantilla SIS-TASA-CB · comunicación breve de la tasa", () => {
  it.each(VARIANTES_TASA)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    expect(normalizarHtml(renderCuerpoFijo(CUERPO_TASA_CB, DEF_TASA_CB, contextoTasa(d)))).toBe(normalizarHtml(cuerpoComunicacionBreve(d)));
  });

  it("la prueba de la definición cuadra", () => {
    const p = DEF_TASA_CB.prueba!();
    expect(normalizarHtml(renderCuerpoFijo(DEF_TASA_CB.cuerpoInicial, DEF_TASA_CB, p.ctx))).toBe(normalizarHtml(p.fijo));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_TASA_CB.replace("Comunicación Breve", "Comunicación PRUEBA CAMBIADA");
    expect(cuerpo).not.toBe(CUERPO_TASA_CB);
    const html = renderCuerpoFijo(cuerpo, DEF_TASA_CB, contextoTasa(base));
    expect(html).toContain("Comunicación PRUEBA CAMBIADA");
    expect(html).toContain("OT-PRUEBA-0001");
  });
});

describe("Plantilla SIS-TASA-CARTA · carta al cliente de la tasa", () => {
  it.each(VARIANTES_TASA)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    expect(normalizarHtml(renderCuerpoFijo(CUERPO_TASA_CARTA, DEF_TASA_CARTA, contextoTasa(d)))).toBe(normalizarHtml(cuerpoCartaCliente(d)));
  });
});
