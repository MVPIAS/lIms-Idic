import { codigoPlazoOrigen, diasPorDefecto, fechaPorDefecto, plazoEnCorridos } from "./plazo-defecto";

describe("B-010 · plazo por defecto de toda OT", () => {
  const plazos = [
    { codigo: "internacion_dias", valor: "10" },
    { codigo: "produccion_nacional_dias", valor: "20" },
    { codigo: "defecto_dias", valor: "15" },
  ];
  const porLab = [{ codigo: "LME", valor: "30" }, { codigo: "LQC", valor: "" }];

  it("el código del origen", () => {
    expect(codigoPlazoOrigen("PRODUCCION_NACIONAL")).toBe("produccion_nacional_dias");
    expect(codigoPlazoOrigen(null)).toBe("");
  });

  it("manda el laboratorio, luego el origen, luego el defecto", () => {
    expect(diasPorDefecto(plazos, porLab, "PRODUCCION_NACIONAL", "LME")).toBe(30);
    expect(diasPorDefecto(plazos, porLab, "PRODUCCION_NACIONAL", "SCC")).toBe(20);
    expect(diasPorDefecto(plazos, porLab, "INTERNACION", null)).toBe(10);
    // OT directa del BPCH (sin origen) y laboratorio sin plazo propio válido.
    expect(diasPorDefecto(plazos, porLab, null, "LQC")).toBe(15);
  });

  it("días hábiles con feriados por defecto; corridos solo si el parámetro lo dice", () => {
    expect(plazoEnCorridos([])).toBe(false);
    expect(plazoEnCorridos([{ codigo: "tipo_dias", valor: "habil" }])).toBe(false);
    expect(plazoEnCorridos([{ codigo: "tipo_dias", valor: "corrido" }])).toBe(true);
    const feriados = new Set(["2026-12-08"]);
    expect(fechaPorDefecto("2026-12-01", 10, false, feriados)).toBe("2026-12-16");
    expect(fechaPorDefecto("2026-12-01", 10, true, feriados)).toBe("2026-12-11");
    expect(fechaPorDefecto("2026-12-01", null, false, feriados)).toBeNull();
  });

  it("valores inválidos o sin configurar: sin plazo", () => {
    expect(diasPorDefecto([{ codigo: "defecto_dias", valor: "0" }], [], null, null)).toBeNull();
    expect(diasPorDefecto([{ codigo: "defecto_dias", valor: "abc" }], [], null, null)).toBeNull();
    expect(diasPorDefecto([], [], "COTIZACION", "LQC")).toBeNull();
  });
});
