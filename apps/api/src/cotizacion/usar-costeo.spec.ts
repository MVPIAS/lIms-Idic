import { errorPedido, lineaAdmiteCosteo, motivoNoUsable, netoCosteo, nombreCosteo, valorEnLinea, type CosteoAprobado } from "./usar-costeo";

const SOL: CosteoAprobado = {
  estado: "aprobado", numero: "FORM-2026-PRUEBA/001", unidad: "LQC",
  resultado: { precioParticular: 145704, precioEjercito: 93400 }, plazoEntregaDias: 15,
};
const ABIERTA = { estado: "abierta", noEditable: null, precotizacion: false };

describe("usar valores del costeo · cuándo", () => {
  it("solo con V°B°, cotización Abierta y editable", () => {
    expect(motivoNoUsable(SOL, ABIERTA)).toBeNull();
    expect(motivoNoUsable({ ...SOL, estado: "respondido" }, ABIERTA)).toContain("V°B°");
    expect(motivoNoUsable(SOL, { ...ABIERTA, estado: "aceptada" })).toContain("Abierta");
    expect(motivoNoUsable(SOL, { ...ABIERTA, noEditable: "En firma" })).toBe("En firma");
    expect(motivoNoUsable(SOL, { ...ABIERTA, precotizacion: true })).toContain("pre-cotización");
  });
  it("pide motivo y al menos un valor", () => {
    expect(errorPedido({ usarNeto: false, usarPlazo: false, motivo: "Motivo de PRUEBA" })).toContain("Elija");
    expect(errorPedido({ usarNeto: true, usarPlazo: false, motivo: "corto" })).toContain("motivo");
    expect(errorPedido({ usarNeto: false, usarPlazo: true, motivo: "Plazo del FORM06 PRUEBA" })).toBeNull();
  });
});

describe("usar valores del costeo · neto", () => {
  it("particular o Ejército según el cliente, y en US$ con el dólar de la cotización", () => {
    expect(netoCosteo(SOL, { ejercito: false, moneda: "CLP", dolar: null })).toEqual({ valor: 145704, columna: "particular" });
    expect(netoCosteo(SOL, { ejercito: true, moneda: "CLP", dolar: null })).toEqual({ valor: 93400, columna: "ejercito" });
    expect(netoCosteo(SOL, { ejercito: false, moneda: "USD", dolar: 1000 })?.valor).toBe(145.7);
    expect(netoCosteo(SOL, { ejercito: false, moneda: "USD", dolar: null })).toBeNull();
    expect(netoCosteo({ ...SOL, resultado: null }, { ejercito: false, moneda: "CLP", dolar: null })).toBeNull();
  });
  it("una línea con precio de lista o ficha no lo admite; una manual sí", () => {
    expect(lineaAdmiteCosteo({ catEnsayoId: "e", precioOrigen: "Lista PRUEBA" })).toBe(false);
    expect(lineaAdmiteCosteo({ catEnsayoId: "e", precioOrigen: "Precio manual (sin precio en lista ni ficha): x" })).toBe(true);
    expect(lineaAdmiteCosteo({ catEnsayoId: "e", precioOrigen: "Costeo FORM05 1: x" })).toBe(true);
    expect(lineaAdmiteCosteo({ catEnsayoId: null, precioOrigen: null })).toBe(false);
  });
  it("reparte el neto en la cantidad solo si cuadra", () => {
    expect(valorEnLinea(145704, 2, "CLP")).toEqual({ precioUnitario: 72852, subtotal: 145704 });
    expect(valorEnLinea(100, 3, "CLP").error).toContain("línea nueva");
  });
  it("nombre del costeo", () => {
    expect(nombreCosteo(SOL)).toBe("FORM05 FORM-2026-PRUEBA/001");
    expect(nombreCosteo({ numero: null, unidad: "LQC" })).toBe("FORM05 LQC");
  });
});
