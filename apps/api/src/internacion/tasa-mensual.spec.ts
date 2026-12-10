import { csvTasa, estadoPagoTasa, rangoMes, resumenTasa, type FilaTasa } from "./tasa-mensual";

const fila = (p: Partial<FilaTasa>): FilaTasa => ({
  internacion: "INT-1", ot: "OT-1", otId: "o1", resolucion: "R-1", cliente: "C", centroCosto: "SSTGO", calculadaAt: "2026-10-05",
  tasa: 1000, iva: 190, total: 1190, factura: null, estadoFactura: null, pagado: 0, estadoPago: "sin_facturar", ...p,
});

describe("Tasa 1,5 % · informe mensual (EP-06 6.23, BL-164)", () => {
  it("estado de pago según la factura y lo pagado", () => {
    expect(estadoPagoTasa({ facturaEstado: null, total: 100, pagado: 0 })).toBe("sin_facturar");
    expect(estadoPagoTasa({ facturaEstado: "pendiente", total: 100, pagado: 0 })).toBe("sin_facturar");
    expect(estadoPagoTasa({ facturaEstado: "emitida", total: 100, pagado: 0 })).toBe("por_cobrar");
    expect(estadoPagoTasa({ facturaEstado: "parcial", total: 100, pagado: 40 })).toBe("abonada");
    expect(estadoPagoTasa({ facturaEstado: "emitida", total: 100, pagado: 100 })).toBe("pagada");
  });
  it("resumen por centro de costo", () => {
    const r = resumenTasa([fila({}), fila({ otId: "o2", centroCosto: "SANTOF", total: 2380, tasa: 2000 })]);
    expect(r).toMatchObject({ nOt: 2, tasa: 3000, total: 3570 });
    expect(r.porCentro).toEqual([{ centro: "SSTGO", total: 1190 }, { centro: "SANTOF", total: 2380 }]);
  });
  it("rango del mes y diciembre", () => {
    expect(rangoMes("2026-10")).toEqual({ desde: "2026-10-01", hasta: "2026-11-01" });
    expect(rangoMes("2026-12")).toEqual({ desde: "2026-12-01", hasta: "2027-01-01" });
    expect(() => rangoMes("2026-13")).toThrow();
  });
  it("CSV para Excel con «;» y texto entre comillas si hace falta", () => {
    const c = csvTasa("2026-10", [fila({ cliente: "Empresa; Ltda." })]);
    expect(c.startsWith("﻿Mes;Internación;OT")).toBe(true);
    expect(c).toContain('"Empresa; Ltda."');
    expect(c).toContain(";1190;;Sin facturar;0");
  });
});

describe("CSV de la tasa · fórmulas", () => {
  it("un texto que empieza con = no se abre como fórmula", () => {
    const { csvTasa: csv } = require("./tasa-mensual");
    expect(csv("2026-10", [{ internacion: "I", ot: "O", otId: "o", resolucion: "R", cliente: "=HYPERLINK(1)", centroCosto: "C", calculadaAt: "", tasa: 1, iva: 0, total: 1, factura: null, estadoFactura: null, pagado: 0, estadoPago: "sin_facturar" }])).toContain("'=HYPERLINK(1)");
  });
});

describe("tasa mensual · Excel (.xlsx)", () => {
  const { filasXlsxTasa } = require("./tasa-mensual");
  it("misma cabecera que el CSV y montos como números", () => {
    const f = filasXlsxTasa("2026-11", [{ internacion: "INT-1", ot: "OT-1", otId: "o", resolucion: "R", cliente: "C", centroCosto: null, calculadaAt: "", tasa: 1000.4, iva: 190, total: 1190, factura: null, estadoFactura: null, pagado: 0, estadoPago: "sin_facturar" }]);
    expect(f[0][0]).toBe("Mes");
    expect(f[1]).toEqual(["2026-11", "INT-1", "OT-1", "R", "C", null, 1000, 190, 1190, null, "Sin facturar", 0, 0, 0, 0]);
  });
});

describe("tasa mensual · reparto 85/10/5 (COM-03)", () => {
  const { repartoDelMes, csvTasa: csv, filasXlsxTasa: xlsx } = require("./tasa-mensual");
  const reparto = (s: number, d: number, b: number) => [
    { codigo: "sucursal", etiqueta: "Sucursal", pct: 85, monto: s },
    { codigo: "dtcg", etiqueta: "DTCG", pct: 10, monto: d },
    { codigo: "sdbpch", etiqueta: "SDBPCH", pct: 5, monto: b },
  ];
  it("la parte Sucursal va a la unidad que atendió y DTCG/SDBPCH se suman", () => {
    const r = repartoDelMes([
      fila({ unidad: "SSTGO", total: 150000, reparto: reparto(127500, 15000, 7500) }),
      fila({ otId: "o2", unidad: "SANTOF", total: 1001, reparto: reparto(850, 101, 50) }),
    ]);
    expect(r).toEqual([
      { centro: "Sucursal · SSTGO", total: 127500 },
      { centro: "DTCG", total: 15101 },
      { centro: "SDBPCH", total: 7550 },
      { centro: "Sucursal · SANTOF", total: 850 },
    ]);
    expect(r.reduce((s: number, x: { total: number }) => s + x.total, 0)).toBe(151001);
  });
  it("un cálculo anterior sin reparto queda aparte (no se inventa)", () => {
    expect(repartoDelMes([fila({ total: 1190, reparto: null })])).toEqual([{ centro: "Sin reparto (cálculo anterior)", total: 1190 }]);
  });
  it("el resumen trae el reparto y el CSV/Excel sus tres columnas", () => {
    const f = fila({ unidad: "D11", total: 150000, tasa: 150000, iva: 0, reparto: reparto(127500, 15000, 7500) });
    expect(resumenTasa([f]).porReparto[0]).toEqual({ centro: "Sucursal · D11", total: 127500 });
    expect(csv("2026-12", [f])).toContain(";127500;15000;7500");
    expect(xlsx("2026-12", [f])[1].slice(-3)).toEqual([127500, 15000, 7500]);
  });
});
