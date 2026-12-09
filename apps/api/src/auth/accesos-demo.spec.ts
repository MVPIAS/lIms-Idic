/**
 * Pentest SAST-24 · accesos de prueba sin clave embebida en el código.
 * Solo se activan con ACCESOS_DEMO=true Y ACCESOS_DEMO_CLAVE de 12 caracteres
 * o más; la clave solo se publica con ACCESOS_DEMO_MOSTRAR_CLAVE=true.
 */
import * as fs from "fs";
import * as path from "path";
import { Logger } from "@nestjs/common";
import { accesosDemo, LARGO_MINIMO_CLAVE_DEMO } from "./auth.service";

describe("SAST-24 · accesos de prueba", () => {
  const antes = { ...process.env };
  beforeEach(() => {
    delete process.env.ACCESOS_DEMO;
    delete process.env.ACCESOS_DEMO_CLAVE;
    delete process.env.ACCESOS_DEMO_MOSTRAR_CLAVE;
  });
  afterAll(() => {
    process.env = antes;
  });

  it("el código ya no trae una clave de demostración embebida", () => {
    const fuente = fs.readFileSync(path.join(__dirname, "auth.service.ts"), "utf8");
    expect(fuente).not.toMatch(/CLAVE_DEMO_EMBEBIDA/);
  });

  it("apagados por defecto", () => {
    expect(accesosDemo()).toEqual({ habilitado: false, clave: "", mostrarClave: false });
  });

  it("ACCESOS_DEMO=true sin clave: apagados y avisa en el log (una vez)", () => {
    const aviso = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    process.env.ACCESOS_DEMO = "true";
    expect(accesosDemo().habilitado).toBe(false);
    expect(accesosDemo().habilitado).toBe(false);
    expect(aviso).toHaveBeenCalledTimes(1);
    aviso.mockRestore();
  });

  it("clave de menos de 12 caracteres: apagados", () => {
    process.env.ACCESOS_DEMO = "true";
    process.env.ACCESOS_DEMO_CLAVE = "x".repeat(LARGO_MINIMO_CLAVE_DEMO - 1);
    expect(accesosDemo()).toMatchObject({ habilitado: false, clave: "" });
  });

  it("clave de 12 o más y ACCESOS_DEMO=true: encendidos; la clave no se muestra salvo que se pida", () => {
    process.env.ACCESOS_DEMO = "true";
    process.env.ACCESOS_DEMO_CLAVE = "Clave-PRUEBA-2026";
    expect(accesosDemo()).toEqual({ habilitado: true, clave: "Clave-PRUEBA-2026", mostrarClave: false });
    process.env.ACCESOS_DEMO_MOSTRAR_CLAVE = "true";
    expect(accesosDemo().mostrarClave).toBe(true);
  });

  it("con clave pero sin ACCESOS_DEMO=true: apagados", () => {
    process.env.ACCESOS_DEMO_CLAVE = "Clave-PRUEBA-2026";
    expect(accesosDemo().habilitado).toBe(false);
  });

  it("los compose dejan ACCESOS_DEMO y ACCESOS_DEMO_MOSTRAR_CLAVE en false por defecto", () => {
    const raiz = path.join(__dirname, "..", "..", "..", "..");
    for (const f of ["docker-compose.prod.yml", "docker-compose.onpremise.yml"]) {
      const y = fs.readFileSync(path.join(raiz, f), "utf8");
      expect(y).toContain("ACCESOS_DEMO: ${ACCESOS_DEMO:-false}");
      expect(y).toContain("ACCESOS_DEMO_MOSTRAR_CLAVE: ${ACCESOS_DEMO_MOSTRAR_CLAVE:-false}");
      expect(y).toContain("ACCESOS_DEMO_CLAVE: ${ACCESOS_DEMO_CLAVE:-}");
    }
  });
});
