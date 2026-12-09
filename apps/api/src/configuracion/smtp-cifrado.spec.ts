/**
 * Pentest SAST-37 · la contraseña SMTP se guarda cifrada; sin clave de cifrado
 * se rechaza el guardado y un valor antiguo en claro se migra al leerlo.
 */
import { BadRequestException, Logger } from "@nestjs/common";
import { MailService } from "./configuracion.module";
import { descifrarSecreto, estaCifrado } from "../common/cifrado-secretos";

const CLAVE = "clave-de-pruebas-PRUEBA-0123456789abcdef";

function montar(fila: any) {
  const db = { fila };
  const prisma = {
    configuracionCorreo: {
      findUnique: jest.fn(async () => db.fila),
      upsert: jest.fn(async ({ create, update }: any) => (db.fila = { ...(db.fila ?? create), ...update })),
      update: jest.fn(async ({ data }: any) => (db.fila = { ...db.fila, ...data })),
    },
  };
  const svc = new MailService();
  (svc as any).prisma = prisma;
  return { svc, db, prisma };
}
const base = { tenantId: "t", host: "smtp.prueba.local", puerto: 587, seguridad: "starttls", usuario: "u", remitenteNombre: null, remitenteEmail: null, activo: true };

describe("SAST-37 · contraseña SMTP cifrada", () => {
  const antes = process.env.CLAVE_CIFRADO_SECRETOS;
  afterEach(() => {
    if (antes === undefined) delete process.env.CLAVE_CIFRADO_SECRETOS;
    else process.env.CLAVE_CIFRADO_SECRETOS = antes;
  });

  it("con clave: se guarda cifrada y se lee en claro para enviar; el GET la enmascara", async () => {
    process.env.CLAVE_CIFRADO_SECRETOS = CLAVE;
    const { svc, db } = montar(null);
    const pub = await svc.guardarConfig("t", { password: "Smtp-PRUEBA-2026" } as any);
    expect(estaCifrado(db.fila.passwordCifrada)).toBe(true);
    expect(descifrarSecreto(db.fila.passwordCifrada)).toBe("Smtp-PRUEBA-2026");
    expect(pub.password).toBe("********");
    expect((await svc.obtenerConfig("t"))?.password).toBe("Smtp-PRUEBA-2026");
  });

  it("sin clave: rechaza guardar una contraseña nueva con un mensaje claro", async () => {
    delete process.env.CLAVE_CIFRADO_SECRETOS;
    const { svc, prisma } = montar(null);
    await expect(svc.guardarConfig("t", { password: "Smtp-PRUEBA-2026" } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.guardarConfig("t", { password: "x" } as any)).rejects.toThrow(/CLAVE_CIFRADO_SECRETOS/);
    expect(prisma.configuracionCorreo.upsert).not.toHaveBeenCalled();
    // Sin contraseña nueva, el resto de la configuración se guarda.
    await expect(svc.guardarConfig("t", { host: "smtp2.prueba.local" } as any)).resolves.toBeDefined();
  });

  it("un valor antiguo en claro se cifra en la base al leerlo", async () => {
    process.env.CLAVE_CIFRADO_SECRETOS = CLAVE;
    const log = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    const { svc, db } = montar({ ...base, passwordCifrada: "antigua-en-claro" });
    expect((await svc.obtenerConfig("t"))?.password).toBe("antigua-en-claro");
    expect(estaCifrado(db.fila.passwordCifrada)).toBe(true);
    log.mockRestore();
  });
});
