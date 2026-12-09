/**
 * Pentest SAST-34 · JwtStrategy revoca el access token del usuario desactivado,
 * borrado o con tokenVersion distinta (caché de 30 s) y, sin claim unidadGlobal,
 * no concede alcance global.
 */
import { UnauthorizedException } from "@nestjs/common";
import { JwtStrategy } from "./jwt.strategy";
import { CACHE_SESION_MS, SesionVigenteService, sesionVigente } from "./sesion-vigente";

process.env.JWT_SECRET = process.env.JWT_SECRET || "secreto-de-pruebas-PRUEBA-0123456789-abcdef";

function prismaCon(fila: any) {
  return { usuario: { findUnique: jest.fn(async () => (typeof fila === "function" ? fila() : fila)) } } as any;
}

describe("SAST-34 · sesionVigente", () => {
  it("activa y misma versión → vigente; inactiva, borrada o versión distinta → no", () => {
    expect(sesionVigente({ tokenVersion: 2, activo: true }, 2)).toBe(true);
    expect(sesionVigente({ tokenVersion: 0, activo: true }, undefined)).toBe(true);
    expect(sesionVigente({ tokenVersion: 3, activo: true }, 2)).toBe(false);
    expect(sesionVigente({ tokenVersion: 2, activo: false }, 2)).toBe(false);
    expect(sesionVigente(null, 0)).toBe(false);
  });
});

describe("SAST-34 · SesionVigenteService (caché de 30 s)", () => {
  it("consulta la base una vez por usuario cada 30 s", async () => {
    const prisma = prismaCon({ tokenVersion: 1, estado: "activo", deletedAt: null });
    const s = new SesionVigenteService(prisma);
    expect(await s.vigente("u1", 1, 1000)).toBe(true);
    expect(await s.vigente("u1", 1, 2000)).toBe(true);
    expect(prisma.usuario.findUnique).toHaveBeenCalledTimes(1);
    expect(await s.vigente("u1", 1, 1000 + CACHE_SESION_MS + 1)).toBe(true);
    expect(prisma.usuario.findUnique).toHaveBeenCalledTimes(2);
  });

  it("logout (tokenVersion++) o desactivación revocan el token anterior al vencer la caché", async () => {
    let fila: any = { tokenVersion: 1, estado: "activo", deletedAt: null };
    const s = new SesionVigenteService(prismaCon(() => fila));
    expect(await s.vigente("u1", 1, 0)).toBe(true);
    fila = { tokenVersion: 2, estado: "activo", deletedAt: null };
    expect(await s.vigente("u1", 1, CACHE_SESION_MS + 1)).toBe(false);
    fila = { tokenVersion: 2, estado: "inactivo", deletedAt: null };
    expect(await s.vigente("u1", 2, 3 * CACHE_SESION_MS)).toBe(false);
    fila = { tokenVersion: 2, estado: "activo", deletedAt: new Date() };
    expect(await s.vigente("u1", 2, 5 * CACHE_SESION_MS)).toBe(false);
  });

  it("un token más nuevo que la caché (nuevo ingreso) relee la base y no se rechaza", async () => {
    let fila: any = { tokenVersion: 1, estado: "activo", deletedAt: null };
    const prisma = prismaCon(() => fila);
    const s = new SesionVigenteService(prisma);
    expect(await s.vigente("u1", 1, 0)).toBe(true);
    fila = { tokenVersion: 2, estado: "activo", deletedAt: null };
    expect(await s.vigente("u1", 2, 10)).toBe(true);
    expect(prisma.usuario.findUnique).toHaveBeenCalledTimes(2);
  });

  it("usuario inexistente → no vigente", async () => {
    expect(await new SesionVigenteService(prismaCon(null)).vigente("x", 0)).toBe(false);
  });
});

describe("SAST-34 · JwtStrategy.validate", () => {
  const integracion = { validar: jest.fn() } as any;
  const base = { sub: "u1", username: "analista.prueba", tenantId: "t1", roles: [], permisos: ["ot.ver"], tv: 1 };

  it("rechaza con 401 el token de un usuario desactivado o con otra versión", async () => {
    const st = new JwtStrategy(integracion, undefined, new SesionVigenteService(prismaCon({ tokenVersion: 2, estado: "activo", deletedAt: null })));
    await expect(st.validate({}, base)).rejects.toBeInstanceOf(UnauthorizedException);
    const st2 = new JwtStrategy(integracion, undefined, new SesionVigenteService(prismaCon({ tokenVersion: 1, estado: "inactivo", deletedAt: null })));
    await expect(st2.validate({}, base)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("sin claim unidadGlobal el usuario NO es global (falla cerrado)", async () => {
    const st = new JwtStrategy(integracion, undefined, new SesionVigenteService(prismaCon({ tokenVersion: 1, estado: "activo", deletedAt: null })));
    const u = await st.validate({}, base);
    expect(u.unidadGlobal).toBe(false);
    expect((await st.validate({}, { ...base, unidadGlobal: true })).unidadGlobal).toBe(true);
  });
});
