/**
 * Pentest SAST-32 · pino-http no escribe en el log el JWT, las cookies ni las
 * firmas de integración. Se prueba con pino real y la misma lista de rutas.
 */
import pino from "pino";
import { Writable } from "stream";
import { CABECERAS_REDACTADAS } from "./log-redaccion";

function registrar(obj: Record<string, unknown>): any {
  let salida = "";
  const destino = new Writable({
    write(chunk, _enc, listo) {
      salida += chunk.toString();
      listo();
    },
  });
  pino({ redact: { paths: CABECERAS_REDACTADAS, censor: "[REDACTADO]" } }, destino).info(obj, "petición");
  return JSON.parse(salida);
}

describe("SAST-32 · redacción de cabeceras sensibles en el log", () => {
  it("authorization, cookie, firmas y set-cookie quedan [REDACTADO]", () => {
    const l = registrar({
      req: {
        method: "GET",
        url: "/api/ot",
        headers: {
          authorization: "Bearer eyJ.PRUEBA.firma",
          cookie: "sesion=PRUEBA",
          "x-api-key": "clave-PRUEBA",
          "x-bpch-signature": "sha256=PRUEBA",
          "user-agent": "jest",
        },
      },
      res: { statusCode: 200, headers: { "set-cookie": "sesion=PRUEBA" } },
    });
    expect(l.req.headers.authorization).toBe("[REDACTADO]");
    expect(l.req.headers.cookie).toBe("[REDACTADO]");
    expect(l.req.headers["x-api-key"]).toBe("[REDACTADO]");
    expect(l.req.headers["x-bpch-signature"]).toBe("[REDACTADO]");
    expect(l.res.headers["set-cookie"]).toBe("[REDACTADO]");
    // Lo demás sigue en el log.
    expect(l.req.headers["user-agent"]).toBe("jest");
    expect(JSON.stringify(l)).not.toContain("eyJ.PRUEBA");
  });
});
