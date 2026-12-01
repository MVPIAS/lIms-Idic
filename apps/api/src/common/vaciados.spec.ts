import { z } from "zod";
import { admiteNulo, separarVaciados } from "./vaciados";

const Alta = z.object({
  codigo: z.string().min(1),
  norma: z.string().max(10).optional(),
  factor: z.number().nullable().optional(),
  activo: z.boolean().default(true),
});
const vaciable = (c: string) => c === "norma" || c === "factor";

describe("separarVaciados (campos vaciados en una edición)", () => {
  it("separa el opcional vaciado y deja el resto al esquema", () => {
    const r = separarVaciados(Alta.partial(), vaciable, { codigo: "PRUEBA", norma: null });
    expect(r).toEqual({ cuerpo: { codigo: "PRUEBA" }, vaciados: { norma: null } });
  });
  it("funciona por dentro de un superRefine", () => {
    const s = Alta.partial().superRefine(() => undefined);
    expect(separarVaciados(s, vaciable, { norma: null }).vaciados).toEqual({ norma: null });
  });
  it("lo que el esquema ya admite nulo no se toca", () => {
    expect(separarVaciados(Alta.partial(), vaciable, { factor: null })).toEqual({ cuerpo: { factor: null }, vaciados: {} });
  });
  it("un obligatorio vacío se rechaza con su nombre", () => {
    expect(() => separarVaciados(Alta.partial(), vaciable, { codigo: null })).toThrow("«codigo»");
  });
  it("no inventa campos que el esquema no conoce", () => {
    expect(separarVaciados(Alta.partial(), () => true, { otro: null })).toEqual({ cuerpo: { otro: null }, vaciados: {} });
  });
  it("sin esquema o sin objeto, el cuerpo queda igual", () => {
    expect(separarVaciados(undefined, vaciable, { a: null }).cuerpo).toEqual({ a: null });
    expect(separarVaciados(Alta, vaciable, "x").cuerpo).toBe("x");
  });
});

describe("admiteNulo (modelo de datos)", () => {
  it("norma del método sí; código, activo y relaciones no", () => {
    expect(admiteNulo("catMetodo", "norma")).toBe(true);
    expect(admiteNulo("catMetodo", "ensayoId")).toBe(true);
    expect(admiteNulo("catMetodo", "codigo")).toBe(false);
    expect(admiteNulo("catMetodo", "activo")).toBe(false);
    expect(admiteNulo("catMetodo", "ensayo")).toBe(false);
  });
});
