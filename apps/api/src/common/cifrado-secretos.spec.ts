/**
 * Pentest SAST-37 / SAST-36 · cifrado AES-256-GCM de secretos guardados en la
 * base (contraseña SMTP y secreto TOTP) con clave derivada de CLAVE_CIFRADO_SECRETOS.
 */
import {
  ClaveCifradoAusente,
  cifrarSecreto,
  descifrarSecreto,
  estaCifrado,
  hayClaveCifrado,
  leerSecreto,
} from "./cifrado-secretos";

const CON = { CLAVE_CIFRADO_SECRETOS: "clave-de-pruebas-PRUEBA-0123456789abcdef" } as NodeJS.ProcessEnv;
const OTRA = { CLAVE_CIFRADO_SECRETOS: "otra-clave-de-pruebas-PRUEBA-0123456789" } as NodeJS.ProcessEnv;
const SIN = {} as NodeJS.ProcessEnv;

describe("SAST-37/36 · cifrado de secretos", () => {
  it("cifra y descifra; el valor guardado no contiene el secreto y cambia en cada cifrado", () => {
    const a = cifrarSecreto("Smtp-PRUEBA-2026", CON);
    const b = cifrarSecreto("Smtp-PRUEBA-2026", CON);
    expect(estaCifrado(a)).toBe(true);
    expect(a).not.toContain("Smtp-PRUEBA");
    expect(a).not.toBe(b);
    expect(descifrarSecreto(a, CON)).toBe("Smtp-PRUEBA-2026");
  });

  it("sin clave (o con una de menos de 32 caracteres) no cifra: ClaveCifradoAusente", () => {
    expect(hayClaveCifrado(SIN)).toBe(false);
    expect(hayClaveCifrado({ CLAVE_CIFRADO_SECRETOS: "corta" } as any)).toBe(false);
    expect(() => cifrarSecreto("x", SIN)).toThrow(ClaveCifradoAusente);
    expect(() => descifrarSecreto(cifrarSecreto("x", CON), SIN)).toThrow(ClaveCifradoAusente);
  });

  it("con otra clave o con el valor alterado, falla (GCM autenticado)", () => {
    const v = cifrarSecreto("secreto", CON);
    expect(() => descifrarSecreto(v, OTRA)).toThrow();
    const b = Buffer.from(v.slice("enc:v1:".length), "base64");
    b[b.length - 1] ^= 1;
    expect(() => descifrarSecreto("enc:v1:" + b.toString("base64"), CON)).toThrow();
  });

  it("rechaza una etiqueta GCM recortada o un valor truncado (pasada 2, semgrep gcm-no-tag-length)", () => {
    const v = cifrarSecreto("secreto", CON);
    const b = Buffer.from(v.slice("enc:v1:".length), "base64");
    // IV + 4 bytes de etiqueta: sin authTagLength, GCM podría aceptar etiquetas cortas.
    expect(() => descifrarSecreto("enc:v1:" + b.subarray(0, 16).toString("base64"), CON)).toThrow(/incompleto/);
    expect(() => descifrarSecreto("enc:v1:" + b.subarray(0, 12).toString("base64"), CON)).toThrow();
  });

  it("un valor antiguo en claro se lee tal cual y se propone cifrado para migrarlo", () => {
    const r = leerSecreto("antiguo-en-claro", CON);
    expect(r.texto).toBe("antiguo-en-claro");
    expect(r.migrar && descifrarSecreto(r.migrar, CON)).toBe("antiguo-en-claro");
    expect(leerSecreto("antiguo-en-claro", SIN)).toEqual({ texto: "antiguo-en-claro", migrar: null });
    expect(leerSecreto(null, CON)).toEqual({ texto: null, migrar: null });
    expect(leerSecreto(cifrarSecreto("ya", CON), CON)).toEqual({ texto: "ya", migrar: null });
  });
});
