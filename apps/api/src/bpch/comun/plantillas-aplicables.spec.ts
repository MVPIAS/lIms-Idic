import { certificadoControlCanonico, plantillasAplicables } from "./plantillas-aplicables";
import { errorCertificadoDeOtroProducto } from "./reglas-bpch";

const P = (id: string, repid: string, nombre: string, tipo = "CERTIFICADO", extra: any = {}) => ({ id, repid, nombre, tipo, ...extra });

describe("BPCHB-02 · plantillas del BPCH", () => {
  const filas = [
    P("a", "inbas", "Certificado Basico"),
    P("b", "inbas", "CERTIFICADO CONTROL EXPLOSIVOS y QUÍMICOS", "CERTIFICADO", { usos: 3 }),
    P("c", "STGO1", "CERTIFICADO RETARDO"),
    P("d", "SCCII", "SCC Informe de Inspección", "I.TECNICO", { tipoDocumento: "INFORME_INSPECCION", usos: 6 }),
    P("e", "BPCH-RECH", "BPCH · Informe de rechazo", "OTRO", { tipoDocumento: "INFORME_RECHAZO" }),
    P("f", "IFINN", "Informe de ensayo", "I.ENSAYO"),
    P("g", "inbas", "Informe Técnico", "I.TECNICO"),
  ];
  it("propone una sola variante del certificado de control (la más usada)", () => {
    expect(certificadoControlCanonico(filas)?.id).toBe("b");
  });
  it("sin uso, la que dice «control»", () => {
    expect(certificadoControlCanonico([P("x", "VEL2", "CERTIFICADO VEL DETONACION"), P("y", "inbas", "Certificado de control productos")])?.id).toBe("y");
  });
  it("en una OT del BPCH ofrece el certificado de control primero y las propias del BPCH; no las demás variantes ni las de otros labs", () => {
    const r = plantillasAplicables("bpch", filas)!;
    expect(r.propuesta).toBe("b");
    expect(r.ids).toEqual(["b", "d", "e"]);
  });
  it("fuera del BPCH no filtra", () => {
    expect(plantillasAplicables(null, filas)).toBeNull();
    expect(plantillasAplicables("d11", filas)).toBeNull();
  });
});

describe("BPCHB-05 · certificado de la reactivación", () => {
  const base = { certificado: "3005/0207/00036/000001", cncProducto: "SQ-I/5/-/120/89/7", enLims: true, ligadoACodificacion: false };
  it("rechaza el certificado de otro producto", () => {
    expect(errorCertificadoDeOtroProducto({ ...base, cncsDelCertificado: ["E-I/88/5062/1/2/6"] })).toMatch(/otro producto/);
  });
  it("acepta el del mismo código (aunque cambie el formato)", () => {
    expect(errorCertificadoDeOtroProducto({ ...base, cncsDelCertificado: ["sq-i/5/-/120/89/7 "] })).toBeNull();
  });
  it("acepta si la OT está ligada a la codificación", () => {
    expect(errorCertificadoDeOtroProducto({ ...base, ligadoACodificacion: true, cncsDelCertificado: [] })).toBeNull();
  });
  it("rechaza un certificado del LIMS sin código de producto en su OT", () => {
    expect(errorCertificadoDeOtroProducto({ ...base, cncsDelCertificado: [] })).toMatch(/no está ligado/);
  });
  it("un número externo (no del LIMS) no se puede comprobar: se acepta", () => {
    expect(errorCertificadoDeOtroProducto({ ...base, enLims: false, cncsDelCertificado: [] })).toBeNull();
  });
});

describe("D11-S09 · circuito de armas por tipo de producto (por confirmar con el IDIC)", () => {
  const { esInternacionDeArmas } = require("./reglas-bpch");
  it("con listado de armas: circuito D11", () => expect(esInternacionDeArmas(2, [])).toBe(true));
  it("arma sin listado aún: circuito D11", () => expect(esInternacionDeArmas(0, ["Arma de fuego corta"])).toBe(true));
  it("munición o cartuchos de la D11: circuito BPCH normal", () => {
    expect(esInternacionDeArmas(0, ["Cartuchos de caza calibre 12"])).toBe(false);
    expect(esInternacionDeArmas(0, ["Munición para armas de fuego"])).toBe(false);
    expect(esInternacionDeArmas(0, [null, "Explosivo"])).toBe(false);
    expect(esInternacionDeArmas(0, [])).toBe(false);
  });
});
