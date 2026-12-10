import { expedienteCambio, faltantesDocumentoFinalArmas, faltantesRemision, motivoIncumplimiento } from "./reglas-bpch";

/** Revisión de internaciones y delegaciones (10-12-2026). */
describe("Internación · análisis con el expediente corregido entretanto", () => {
  it("misma marca: no cambió", () => {
    expect(expedienteCambio("2026-12-10T20:00:00.123Z", new Date("2026-12-10T20:00:00.123Z"))).toBe(false);
  });
  it("otra marca: cambió (la OT no se genera con los datos de antes)", () => {
    expect(expedienteCambio("2026-12-10T20:00:00.123Z", "2026-12-10T20:00:01.000Z")).toBe(true);
  });
  it("sin marca no se afirma que cambió", () => {
    expect(expedienteCambio(null, "2026-12-10T20:00:01.000Z")).toBe(false);
  });
});

describe("Internación de armas (D11) · documento final para remitir la tasa", () => {
  const base = { sujetaTasa: true, docAdmEstado: "conforme", tasaCalculada: true, documentoFinalOficial: false, yaRemitida: false };
  it("sin Certificado de Conformidad pero con todas las armas certificadas: se remite", () => {
    const armas = faltantesDocumentoFinalArmas([
      { muestra: "M1", pendiente: false, cubierta: true },
      { muestra: "M2", pendiente: true, cubierta: false },
    ]);
    expect(armas).toEqual([]);
    expect(faltantesRemision({ ...base, faltantesArmas: armas })).toEqual([]);
  });
  it("con un arma sin certificado oficial no se remite y se dice cuál", () => {
    const armas = faltantesDocumentoFinalArmas([
      { muestra: "M1", pendiente: false, cubierta: true },
      { muestra: "M2", pendiente: false, cubierta: false },
    ]);
    const f = faltantesRemision({ ...base, faltantesArmas: armas });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/M2/);
    expect(f[0]).not.toMatch(/Certificado de Conformidad/);
  });
  it("sin armas registradas o todas pendientes: no hay documento final", () => {
    expect(faltantesDocumentoFinalArmas([])).toHaveLength(1);
    expect(faltantesDocumentoFinalArmas([{ muestra: "M1", pendiente: true, cubierta: false }])[0]).toMatch(/pendientes/);
  });
  it("una internación de explosivos sigue pidiendo su certificado o incumplimiento", () => {
    expect(faltantesRemision(base)[0]).toMatch(/Certificado de Conformidad o Informe de Incumplimiento/);
  });
});

describe("Reporte de Incumplimiento (Anexo 06-02) · motivo", () => {
  it("lista las inspecciones que no cumplen, sin repetir y con espacios limpios", () => {
    expect(motivoIncumplimiento([{ ensayo: "Defecto crítico ( Doc. Técnica )", lote: "L1" }, { ensayo: "Defecto crítico ( Doc. Técnica )", lote: "L1" }])).toBe(
      "No cumple: Defecto crítico (Doc. Técnica).",
    );
  });
  it("con varios lotes indica el lote", () => {
    expect(motivoIncumplimiento([{ ensayo: "Densidad", lote: "L1" }, { ensayo: "Densidad", lote: "L2" }])).toBe("No cumple: Densidad (lote L1); Densidad (lote L2).");
  });
  it("sin fallas no inventa un motivo", () => {
    expect(motivoIncumplimiento([])).toBe("");
  });
});
