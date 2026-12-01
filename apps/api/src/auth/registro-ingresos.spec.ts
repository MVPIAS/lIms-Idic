import { filaIngreso, ipAdmisible, LARGO_USUARIO_INTENTADO, TopeFallidos, usuarioIntentado } from "./registro-ingresos";

describe("bitácora de ingresos (§4.7.1)", () => {
  it("la fila lleva evento, usuario, IP y motivo, y ninguna contraseña", () => {
    const f = filaIngreso({ evento: "ingreso-fallido", username: "prueba.usuario", motivo: "Contraseña incorrecta", origen: { ip: "::ffff:10.0.0.7", userAgent: "x".repeat(900) } });
    expect(f).toMatchObject({ accion: "ingreso-fallido", entidadTipo: "auth", username: "prueba.usuario", ip: "10.0.0.7", usuarioId: null, motivo: "Contraseña incorrecta" });
    expect(f.userAgent).toHaveLength(500);
    expect(JSON.stringify(f)).not.toMatch(/password/i);
  });

  it("el usuario intentado se limpia y se recorta", () => {
    expect(usuarioIntentado(" a\nb ")).toBe("a b");
    expect(usuarioIntentado("x".repeat(80))).toHaveLength(LARGO_USUARIO_INTENTADO + 1);
  });

  it("IP no reconocible → null", () => {
    expect(ipAdmisible("300.1.1.1")).toBeNull();
    expect(ipAdmisible("no-es-ip")).toBeNull();
    expect(ipAdmisible(undefined)).toBeNull();
    expect(ipAdmisible("fe80::1")).toBe("fe80::1");
  });

  it("no inunda: tope por IP y en total por minuto", () => {
    const t = new TopeFallidos(2, 3, 1000);
    expect([t.permite("a", 0), t.permite("a", 1), t.permite("a", 2)]).toEqual([true, true, false]);
    expect(t.permite("b", 3)).toBe(true);
    expect(t.permite("c", 4)).toBe(false);
    expect(t.permite("a", 1500)).toBe(true);
  });
});
