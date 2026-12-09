/**
 * Pentest SAST-36 · 2FA obligatorio para SUPERADMIN/ADMIN (parámetro del
 * sistema, desactivado por defecto) y secreto TOTP cifrado.
 */
import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { authenticator } from "otplib";
import { AuthService } from "./auth.service";
import { PERMITE_ALTA_2FA_KEY } from "./cambio-clave.decorator";
import { CODIGO_ALTA_2FA, dosFactoresObligatorio, exigeAlta2fa } from "./dos-factores";
import { PermisoGuard } from "./permiso.guard";
import { cifrarSecreto, descifrarSecreto, estaCifrado } from "../common/cifrado-secretos";
import { defConfigurable } from "../catalogo/parametro-configurable";

const CLAVE = "clave-de-pruebas-PRUEBA-0123456789abcdef";

describe("SAST-36 · regla del 2FA obligatorio", () => {
  it("desactivado por defecto: sin fila, inactiva o «no» no se exige", () => {
    expect(dosFactoresObligatorio(null)).toBe(false);
    expect(dosFactoresObligatorio({ valor: "no" })).toBe(false);
    expect(dosFactoresObligatorio({ valor: "si", activo: false })).toBe(false);
    expect(dosFactoresObligatorio({ valor: "si" })).toBe(true);
    expect(defConfigurable("sesion", "2fa_obligatorio_admin")?.porDefecto).toBe("no");
  });

  it("solo a SUPERADMIN y ADMIN sin 2FA activo", () => {
    expect(exigeAlta2fa({ obligatorio: true, roles: ["ADMIN"], totpActivo: false })).toBe(true);
    expect(exigeAlta2fa({ obligatorio: true, roles: ["SUPERADMIN"], totpActivo: false })).toBe(true);
    expect(exigeAlta2fa({ obligatorio: true, roles: ["ADMIN"], totpActivo: true })).toBe(false);
    expect(exigeAlta2fa({ obligatorio: true, roles: ["ANALISTA"], totpActivo: false })).toBe(false);
    expect(exigeAlta2fa({ obligatorio: false, roles: ["ADMIN"], totpActivo: false })).toBe(false);
  });

  it("PermisoGuard: con el claim alta2fa solo pasan las rutas de activación", async () => {
    const ctxCon = (permite: boolean) => {
      const reflector = { getAllAndOverride: jest.fn((k: string) => (k === PERMITE_ALTA_2FA_KEY ? permite : undefined)) } as unknown as Reflector;
      const req = { user: { sub: "u", roles: ["ADMIN"], permisos: [], alta2fa: true } };
      const ctx = { getHandler: () => () => undefined, getClass: () => class {}, switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
      return { guard: new PermisoGuard(reflector, {} as any), ctx };
    };
    const bloqueada = ctxCon(false);
    const e = await Promise.resolve()
      .then(() => bloqueada.guard.canActivate(bloqueada.ctx))
      .catch((x) => x);
    expect(e).toBeInstanceOf(ForbiddenException);
    expect((e as ForbiddenException).getResponse()).toMatchObject({ codigo: CODIGO_ALTA_2FA });
    const permitida = ctxCon(true);
    await expect(Promise.resolve(permitida.guard.canActivate(permitida.ctx))).resolves.toBe(true);
  });
});

describe("SAST-36 · secreto TOTP cifrado", () => {
  const antes = process.env.CLAVE_CIFRADO_SECRETOS;
  afterEach(() => {
    if (antes === undefined) delete process.env.CLAVE_CIFRADO_SECRETOS;
    else process.env.CLAVE_CIFRADO_SECRETOS = antes;
  });

  function montar(usuario: any) {
    const db = { usuario };
    const prisma = {
      usuario: {
        findUnique: jest.fn(async () => db.usuario),
        update: jest.fn(async ({ data }: any) => (db.usuario = { ...db.usuario, ...data })),
      },
    };
    const svc = new AuthService({ sign: jest.fn(() => "tok") } as any, {} as any, {} as any);
    (svc as any).prisma = prisma;
    (svc as any).emitirSesion = jest.fn(async () => ({ accessToken: "nuevo" }));
    return { svc, db };
  }

  it("el alta guarda el secreto cifrado; sin clave se rechaza", async () => {
    process.env.CLAVE_CIFRADO_SECRETOS = CLAVE;
    const { svc, db } = montar({ id: "u", username: "admin.prueba", totpActivo: false, totpSecret: null });
    await svc.setup2fa("u");
    expect(estaCifrado(db.usuario.totpSecret)).toBe(true);
    delete process.env.CLAVE_CIFRADO_SECRETOS;
    await expect(montar({ id: "u", username: "a", totpActivo: false }).svc.setup2fa("u")).rejects.toThrow(/CLAVE_CIFRADO_SECRETOS/);
  });

  it("activar con el secreto cifrado funciona y devuelve sesión nueva", async () => {
    process.env.CLAVE_CIFRADO_SECRETOS = CLAVE;
    const secreto = authenticator.generateSecret();
    const { svc } = montar({ id: "u", totpActivo: false, totpSecret: cifrarSecreto(secreto) });
    await expect(svc.activar2fa("u", authenticator.generate(secreto))).resolves.toMatchObject({ ok: true, accessToken: "nuevo" });
  });

  it("un secreto antiguo en claro sigue valiendo y se cifra al usarlo", async () => {
    process.env.CLAVE_CIFRADO_SECRETOS = CLAVE;
    const secreto = authenticator.generateSecret();
    const { svc, db } = montar({ id: "u", totpActivo: false, totpSecret: secreto });
    await svc.activar2fa("u", authenticator.generate(secreto));
    expect(estaCifrado(db.usuario.totpSecret)).toBe(true);
    expect(descifrarSecreto(db.usuario.totpSecret)).toBe(secreto);
  });
});
