import {
  CUERPO_INFORME_TECNICO_PN,
  contextoInformeTecnico,
  cuerpoInformeTecnico,
  type DatosInformeTecnico,
} from "../../bpch/produccion-nacional/documento-informe-tecnico";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { DEF_PN_INFORME_TECNICO, INFORME_TECNICO_PN_EJEMPLO } from "./pn-informe-tecnico";

const base = INFORME_TECNICO_PN_EJEMPLO;
const variantes: [string, DatosInformeTecnico][] = [
  ["conforme", base],
  [
    "no conforme con requerimiento a la Sucursal y a la DGMN",
    {
      ...base,
      conforme: false,
      linea: "Móvil (camión fábrica)",
      requerimientoSucursal: "Requerimiento PRUEBA",
      respuestaSucursal: "Respuesta PRUEBA",
      responde: false,
      solicitudDgmn: "Solicitud PRUEBA",
      respuestaDgmn: "Respuesta DGMN PRUEBA",
      propuestaTecnica: "Propuesta PRUEBA",
      filas: [
        { ocProductoId: "p1", producto: "Producto PRUEBA", unidadMedida: "kg", ventas: 12, inspeccionado: 10, desviacion: 2 },
        { ocProductoId: "p2", producto: "Producto PRUEBA 2", unidadMedida: "u", ventas: null, inspeccionado: 5, desviacion: null },
      ],
    },
  ],
  ["sin filas ni observaciones", { ...base, filas: [], observaciones: "", responde: true, requerimientoSucursal: "R" }],
  [
    "textos con <marcas> & comillas",
    { ...base, fabricante: `Fábrica <b>"PRUEBA"</b> & 'Cía'`, observaciones: `a < b > c & "d"`, elaboro: `O'Neil <PRUEBA>` },
  ],
];

describe("Plantilla SIS-PN-INF-TEC · informe técnico de producción nacional", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, d) => {
    expect(normalizarHtml(renderCuerpoFijo(CUERPO_INFORME_TECNICO_PN, DEF_PN_INFORME_TECNICO, contextoInformeTecnico(d)))).toBe(
      normalizarHtml(cuerpoInformeTecnico(d)),
    );
  });

  it("la prueba de la definición cuadra", () => {
    const p = DEF_PN_INFORME_TECNICO.prueba!();
    expect(normalizarHtml(renderCuerpoFijo(DEF_PN_INFORME_TECNICO.cuerpoInicial, DEF_PN_INFORME_TECNICO, p.ctx))).toBe(normalizarHtml(p.fijo));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_INFORME_TECNICO_PN.replace("<h1>INFORME TÉCNICO · PRODUCCIÓN NACIONAL</h1>", "<h1>INFORME PRUEBA CAMBIADO</h1>");
    const html = renderCuerpoFijo(cuerpo, DEF_PN_INFORME_TECNICO, contextoInformeTecnico(base));
    expect(html).toContain("INFORME PRUEBA CAMBIADO");
    expect(html).toContain("ITPN-PRUEBA-0001");
  });
});
