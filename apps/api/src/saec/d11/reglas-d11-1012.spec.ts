import { erroresAcunacion, faltantesIncumplimientoArmas, MENSAJE_CERTIFICADO_ARMA_SOLO_D11, usoYaDescontado, type EstadoArma } from "./reglas-d11";

/** Revisión de internaciones y delegaciones (10-12-2026): reglas de la Delegación Nº 11. */
const arma = (p: Partial<EstadoArma> = {}): EstadoArma => ({
  clase: "arma",
  permisibilidad: "permitida",
  camino: "completa",
  ensayos: 3,
  pendientes: 0,
  aprobados: 3,
  veredicto: "cumple",
  acunada: false,
  certificado: null,
  entregada: false,
  ...p,
});

describe("D11 · acuñación de un arma pendiente de nueva resolución (R12)", () => {
  it("un arma que cumple se acuña", () => {
    expect(erroresAcunacion(arma(), { acunacionCip: false })).toEqual([]);
  });
  it("un arma pendiente de nueva resolución no se acuña aunque cumpla", () => {
    expect(erroresAcunacion(arma({ pendiente: true }), { acunacionCip: false })).toEqual(["está pendiente de una nueva resolución"]);
  });
});

describe("D11 · informe de incumplimiento de armas (Anexo 06-03)", () => {
  it("sin armas registradas no se emite", () => {
    expect(faltantesIncumplimientoArmas([])[0]).toMatch(/armas registradas por la Delegación Nº 11/);
  });
  it("solo armas prohibidas o que no cumplen", () => {
    expect(faltantesIncumplimientoArmas([{ muestra: "M1", prohibida: true, veredicto: "cumple" }, { muestra: "M2", prohibida: false, veredicto: "no_cumple" }])).toEqual([]);
  });
  it("un arma permitida que cumple no entra en el informe", () => {
    const f = faltantesIncumplimientoArmas([{ muestra: "M1", prohibida: true, veredicto: null }, { muestra: "M2", prohibida: false, veredicto: "cumple" }]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/M2/);
    expect(f[0]).not.toMatch(/M1/);
  });
  it("el certificado por arma se emite solo desde Certificación de armas", () => {
    expect(MENSAJE_CERTIFICADO_ARMA_SOLO_D11).toMatch(/Certificación de armas/);
  });
});

describe("D11 · munición de la prueba de fuego (IT04) no se descuenta dos veces", () => {
  it("primer intento: se descuenta", () => {
    expect(usoYaDescontado(true, 0)).toBe(false);
  });
  it("reintento tras una captura fallida: ya estaba descontada", () => {
    expect(usoYaDescontado(true, 1)).toBe(true);
  });
  it("una nueva prueba (la anterior ya capturada) sí descuenta", () => {
    expect(usoYaDescontado(false, 1)).toBe(false);
  });
});
