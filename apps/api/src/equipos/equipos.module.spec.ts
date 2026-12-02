import { disponeDeLaMuestra, eslabonRecepcion, erroresDevolucion } from "./equipos.module";

describe("custodia · devolución del excedente del lote (B-034)", () => {
  it("el excedente no dispone de la muestra ni de la contramuestra", () => {
    expect(disponeDeLaMuestra({ evento: "devolucion", porcion: "excedente" })).toBe(false);
    expect(disponeDeLaMuestra({ evento: "devolucion", porcion: "muestra" })).toBe(true);
    expect(disponeDeLaMuestra({ evento: "devolucion" })).toBe(true);
    expect(disponeDeLaMuestra({ evento: "destruccion" })).toBe(true);
    expect(disponeDeLaMuestra({ evento: "transferencia" })).toBe(false);
  });
  it("la devolución sigue pidiendo cantidad y guía", () => {
    expect(erroresDevolucion({ evento: "devolucion", cantidadDevuelta: null, guiaDespacho: "" })).toHaveLength(2);
  });
});

describe("custodia · primer eslabón al recepcionar (§4.2.1)", () => {
  it("toma la fecha, el receptor, la ubicación y el sello de la recepción", () => {
    expect(
      eslabonRecepcion({ id: "m1", ubicacion: "Estante PRUEBA", sello_numero: "S".repeat(60), sello_integro: true, recepcionada_at: "2026-12-01T12:00:00.000Z", recepcionada_por: "u1" }, "u2"),
    ).toEqual({ muestraId: "m1", evento: "recepcion", aUsuarioId: "u1", fecha: "2026-12-01T12:00:00.000Z", motivo: "Recepción de la muestra.", ubicacionDestino: "Estante PRUEBA", selloNumero: "S".repeat(40), selloIntegro: true });
  });
  it("sin datos de recepción queda quien la registró y la fecha actual", () => {
    expect(eslabonRecepcion({ id: "m1" }, "u2")).toMatchObject({ aUsuarioId: "u2", fecha: null, ubicacionDestino: null, selloNumero: null, selloIntegro: null });
  });
});
