import { claveFirmas, diferenciasCircuito, exigirMotivoCircuito, pasosDeFoto } from "./circuito-version";

describe("versiones de los circuitos en uso (§4.5.2)", () => {
  const firma = (orden: number, extra: object = {}) => ({ orden, accion: "FIRMA", rol: "JEFE_LAB", rolNombre: "Jefe de Laboratorio", nivelUnidad: "MISMA", obligatorio: true, activo: true, ...extra });

  it("la clave distingue la regla general de la excepción de una unidad", () => {
    expect(claveFirmas("INFORME_ENSAYO", null)).toBe("INFORME_ENSAYO|GENERAL");
    expect(claveFirmas("INFORME_ENSAYO", "u1")).toBe("INFORME_ENSAYO|u1");
  });

  it("el motivo es obligatorio", () => {
    expect(() => exigirMotivoCircuito(undefined)).toThrow(/motivo/);
    expect(() => exigirMotivoCircuito("  abc ")).toThrow();
    expect(exigirMotivoCircuito("  Resolución interna ")).toBe("Resolución interna");
    expect(exigirMotivoCircuito("x".repeat(900))).toHaveLength(500);
  });

  it("compara: agregado, quitado y cambiado", () => {
    const antes = [firma(1), firma(2, { accion: "OFICIALIZA", rolNombre: "Jefe de Departamento" })];
    const despues = [firma(1, { obligatorio: false }), firma(2, { accion: "OFICIALIZA", rolNombre: "Jefe de Departamento" }), firma(3)];
    expect(diferenciasCircuito("FIRMAS", antes, despues)).toEqual([
      { tipo: "cambiado", orden: 1, paso: "FIRMA · Jefe de Laboratorio", cambios: [{ etiqueta: "Obligatorio", antes: "Sí", despues: "No" }] },
      { tipo: "agregado", orden: 3, paso: "FIRMA · Jefe de Laboratorio", cambios: [] },
    ]);
    expect(diferenciasCircuito("FIRMAS", despues, antes).map((d) => d.tipo)).toEqual(["cambiado", "quitado"]);
    expect(diferenciasCircuito("FIRMAS", antes, antes)).toEqual([]);
  });

  it("varios pasos con el mismo orden se comparan por su lugar", () => {
    const a = [{ orden: 2, nombre: "A" }, { orden: 2, nombre: "B" }];
    expect(diferenciasCircuito("PASOS_METODO", a, [a[0], { orden: 2, nombre: "B2", unidad: "mL" }])).toEqual([
      { tipo: "cambiado", orden: 2, paso: "B2", cambios: [{ etiqueta: "Nombre", antes: "B", despues: "B2" }, { etiqueta: "Unidad", antes: null, despues: "mL" }] },
    ]);
  });

  it("la foto devuelve solo los pasos activos", () => {
    const p = pasosDeFoto([{ orden: 1, nombre: "V", activo: true, valorDefecto: 2.5 }, { orden: 2, nombre: "viejo", activo: false }]);
    expect(p).toEqual([{ nombre: "V", unidad: null, tipo_dato: "numero", valor_defecto: 2.5, simbolo: null, por_confirmar: null, instruccion: null }]);
  });
});
