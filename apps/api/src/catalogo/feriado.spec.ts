import { FeriadoCreate, FeriadoUpdate, esDiaValido } from "./feriado.module";

describe("Feriados · validación", () => {
  it("la fecha es un día real del calendario", () => {
    expect(esDiaValido("2026-12-08")).toBe(true);
    expect(esDiaValido("2026-02-30")).toBe(false);
    expect(esDiaValido("08-12-2026")).toBe(false);
    expect(esDiaValido("1999-01-01")).toBe(false);
  });
  it("nombre obligatorio y activo por defecto", () => {
    expect(FeriadoCreate.parse({ fecha: "2026-12-08", nombre: " Inmaculada Concepción " })).toEqual({ fecha: "2026-12-08", nombre: "Inmaculada Concepción", activo: true });
    expect(FeriadoCreate.safeParse({ fecha: "2026-12-08", nombre: " " }).success).toBe(false);
  });
  it("el cambio parcial no reactiva el feriado", () => {
    expect(FeriadoUpdate.parse({ nombre: "Navidad" })).toEqual({ nombre: "Navidad" });
  });
});
