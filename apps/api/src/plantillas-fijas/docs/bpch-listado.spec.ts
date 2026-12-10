import { FIRMA_LISTADO, agruparListado, htmlListado, type ProductoListado, type TipoListado } from "../../bpch/codificacion/listado-oficial";
import { normalizarHtml } from "../motor-fijo";
import { CUERPO_BPCH_LISTADO, DEF_BPCH_LISTADO, LISTADO_EJEMPLO, elegirListado, listadoConPlantilla } from "./bpch-listado";

const firmas = { subdirector: FIRMA_LISTADO };
const p = (x: Partial<ProductoListado>): ProductoListado => ({ ...LISTADO_EJEMPLO[0], ...x });

const variantes: [string, ProductoListado[], TipoListado][] = [
  ["un fabricante", LISTADO_EJEMPLO, "EXPLOSIVOS"],
  [
    "dos fabricantes, varios grupos y familias, sustancias químicas",
    [
      p({ listado: "SUSTANCIAS_QUIMICAS" }),
      p({ listado: "SUSTANCIAS_QUIMICAS", cnc: "CNC-PRUEBA-3", grupoListado: "Grupo PRUEBA B", elementoGenerico: "Familia B", eqDin60: null, ptnPin: null }),
      p({ listado: "SUSTANCIAS_QUIMICAS", cnc: "CNC-PRUEBA-4", fabricanteNombre: "Otro fabricante PRUEBA", fabricanteRut: null }),
    ],
    "SUSTANCIAS_QUIMICAS",
  ],
  ["sin productos", [], "EN_RECESO"],
  [
    "textos con <marcas> & comillas",
    [p({ fabricanteNombre: `Fábrica <b>"PRUEBA"</b> & 'Cía'`, producto: `Prod <x> & "y"`, grupoListado: `G<1>`, elementoGenerico: `F & "2"` })],
    "EXPLOSIVOS",
  ],
];

describe("Plantilla SIS-BPCH-LISTADO · listados oficiales", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, productos, tipo) => {
    const secciones = agruparListado(productos, tipo);
    expect(normalizarHtml(listadoConPlantilla(CUERPO_BPCH_LISTADO, secciones, tipo, "2026-12-01", firmas))).toBe(
      normalizarHtml(htmlListado(secciones, tipo, "2026-12-01", firmas)),
    );
  });

  it("el título es variable: un solo cuerpo para los tres listados", () => {
    for (const tipo of ["EXPLOSIVOS", "SUSTANCIAS_QUIMICAS", "EN_RECESO"] as TipoListado[]) {
      const secciones = agruparListado(LISTADO_EJEMPLO.map((x) => ({ ...x, listado: tipo === "EN_RECESO" ? "EXPLOSIVOS" : tipo, estado: tipo === "EN_RECESO" ? "EN_RECESO" : "VIGENTE" })), tipo);
      expect(normalizarHtml(listadoConPlantilla(CUERPO_BPCH_LISTADO, secciones, tipo, "2026-12-01", firmas))).toBe(
        normalizarHtml(htmlListado(secciones, tipo, "2026-12-01", firmas)),
      );
    }
  });

  it("la prueba de la definición cuadra (hoja del fabricante)", () => {
    const x = DEF_BPCH_LISTADO.prueba!();
    expect(normalizarHtml(listadoConPlantilla(DEF_BPCH_LISTADO.cuerpoInicial, agruparListado(LISTADO_EJEMPLO, "EXPLOSIVOS"), "EXPLOSIVOS", "2026-12-01", firmas))).toBe(
      normalizarHtml(x.fijo),
    );
  });

  it("un texto cambiado sale en cada hoja; si la versión falla se usa la anterior o el formato fijo", () => {
    const secciones = agruparListado(variantes[1][1], "SUSTANCIAS_QUIMICAS");
    const cambiado = CUERPO_BPCH_LISTADO.replace("Banco de Pruebas de Chile", "Banco PRUEBA CAMBIADO");
    const html = listadoConPlantilla(cambiado, secciones, "SUSTANCIAS_QUIMICAS", "2026-12-01", firmas);
    expect(html.split("Banco PRUEBA CAMBIADO").length - 1).toBe(secciones.length);

    const rota = { id: "v2", numero: 2, cuerpoHtml: "{{no.existe}}" } as any;
    const buena = { id: "v1", numero: 1, cuerpoHtml: cambiado } as any;
    const e = elegirListado([rota, buena], secciones, "SUSTANCIAS_QUIMICAS", "2026-12-01", firmas);
    expect(e.version?.numero).toBe(1);
    expect(e.avisos.length).toBe(1);
    const sin = elegirListado([], secciones, "SUSTANCIAS_QUIMICAS", "2026-12-01", firmas);
    expect(sin.version).toBeNull();
    expect(sin.cuerpo).toBe(htmlListado(secciones, "SUSTANCIAS_QUIMICAS", "2026-12-01", firmas));
  });
});
