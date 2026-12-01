import { diasHabilesEntre, feriadosDe, sumarDiasHabiles } from "./dias-habiles";

describe("días hábiles con feriados", () => {
  const feriados = new Set(["2026-12-08", "2026-12-25", "2027-01-01"]);

  it("descuenta fines de semana y feriados", () => {
    expect(sumarDiasHabiles("2026-12-01", 10, feriados)).toBe("2026-12-16");
    expect(sumarDiasHabiles("2026-12-01", 10)).toBe("2026-12-15");
    expect(sumarDiasHabiles("2026-12-24", 1, feriados)).toBe("2026-12-28");
    expect(sumarDiasHabiles("2026-12-31", 1, feriados)).toBe("2027-01-04");
  });

  it("un feriado en fin de semana no resta dos veces", () => {
    expect(sumarDiasHabiles("2026-08-14", 1, new Set(["2026-08-15"]))).toBe("2026-08-17");
  });

  it("entre dos fechas es la inversa de sumar", () => {
    for (const n of [1, 5, 10, 20]) expect(diasHabilesEntre("2026-12-01", sumarDiasHabiles("2026-12-01", n, feriados), feriados)).toBe(n);
    expect(diasHabilesEntre("2026-12-07", "2026-12-08", feriados)).toBe(0);
  });

  it("lee los feriados activos del instituto", async () => {
    const db = { $queryRawUnsafe: async () => [{ fecha: "2026-12-08" }] as any };
    expect([...(await feriadosDe(db, "t"))]).toEqual(["2026-12-08"]);
  });
});
