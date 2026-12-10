import { UnauthorizedException } from "@nestjs/common";
import { AuthService, MENSAJE_INGRESO_FALLIDO, esCuentaPlantilla } from "./auth.service";
import type { ResultadoDirectorio } from "./directorio";

/**
 * Los usuarios plantilla (align_usuarios_plantilla_1012.sql) NUNCA inician
 * sesión: ni con contraseña local, ni con el atajo de desarrollo, ni con la
 * clave de los accesos de prueba, ni por el Active Directory, ni renovando un
 * token. Base en memoria con solo lo que usa el ingreso. Datos de PRUEBA.
 */
const TENANT = "00000000-0000-0000-0000-0000000000aa";

function montar(dir?: ResultadoDirectorio) {
  let n = 0;
  const usuarios: Record<string, any>[] = [];
  const coincide = (u: Record<string, any>, w: Record<string, any>): boolean =>
    Object.entries(w).every(([k, v]) => {
      if (k === "NOT") return !coincide(u, v);
      if (k === "username") return String(u.username).toLowerCase() === String(v).toLowerCase();
      if (k === "deletedAt") return (u.deletedAt ?? null) === v;
      return u[k] === v;
    });
  const prisma = {
    usuario: {
      findFirst: jest.fn(async ({ where }: any) => usuarios.find((u) => coincide(u, where)) ?? null),
      update: jest.fn(async ({ where, data }: any) => Object.assign(usuarios.find((u) => u.id === where.id)!, data)),
      create: jest.fn(async ({ data }: any) => {
        const u = { id: `00000000-0000-0000-0000-${String(++n).padStart(12, "0")}`, esPlantilla: false, deletedAt: null, ...data };
        usuarios.push(u);
        return u;
      }),
    },
    tenant: { findFirst: jest.fn(async () => ({ id: TENANT })) },
    auditLog: { create: jest.fn(async () => ({})) },
    rol: { findFirst: jest.fn(async () => null) },
    usuarioRol: { findFirst: jest.fn(async () => null), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    rolPermiso: { findMany: jest.fn(async () => []) },
    $queryRaw: jest.fn(async () => [{ es_demo: false }]),
  };
  const jwt = { sign: jest.fn(() => "token-prueba"), verify: jest.fn() };
  const alcance = {
    contexto: jest.fn(async () => ({ asignacionesVigentes: [], unidadIds: [], esGlobal: false, perfil: "LECTOR", perfilActivo: null })),
  };
  const directorio = { autenticar: jest.fn(async () => dir ?? ({ ok: false, motivo: "clave" } as ResultadoDirectorio)) };
  const svc = new AuthService(jwt as any, alcance as any, directorio as any);
  (svc as any).prisma = prisma;
  const plantilla = (extra: Record<string, any> = {}) => {
    const u = {
      id: `00000000-0000-0000-0000-${String(++n).padStart(12, "0")}`, tenantId: TENANT, username: "plantilla.jefe.laboratorio",
      nombreCompleto: "PLANTILLA · Jefe de Laboratorio", passwordHash: null, estado: "plantilla", esPlantilla: true, origen: "LOCAL",
      intentosFallidos: 0, tokenVersion: 0, totpActivo: false, totpSecret: null, deletedAt: null, updatedAt: new Date(), ...extra,
    };
    usuarios.push(u);
    return u;
  };
  return { svc, prisma, jwt, directorio, usuarios, plantilla };
}

async function rechazo(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as any;
  }
  throw new Error("Se esperaba un rechazo");
}

const ENV = { ...process.env };

describe("Usuarios plantilla · no inician sesión", () => {
  beforeEach(() => {
    delete process.env.LDAP_ENABLED;
    delete process.env.ACCESOS_DEMO;
    delete process.env.ACCESOS_DEMO_CLAVE;
  });
  afterAll(() => {
    process.env = ENV;
  });

  it("esCuentaPlantilla reconoce la marca y el estado", () => {
    expect(esCuentaPlantilla({ esPlantilla: true, estado: "plantilla" })).toBe(true);
    expect(esCuentaPlantilla({ esPlantilla: false, estado: "plantilla" })).toBe(true);
    expect(esCuentaPlantilla({ esPlantilla: true, estado: "activo" })).toBe(true);
    expect(esCuentaPlantilla({ esPlantilla: false, estado: "activo" })).toBe(false);
    expect(esCuentaPlantilla(null)).toBe(false);
  });

  it("ingreso local: rechazada con el mensaje neutro (sin contraseña y con el atajo «demo» de desarrollo)", async () => {
    const { svc, plantilla, jwt } = montar();
    plantilla();
    for (const clave of ["demo", "", "cualquier-cosa-PRUEBA1"]) {
      const e = await rechazo(svc.login("plantilla.jefe.laboratorio", clave));
      expect(e).toBeInstanceOf(UnauthorizedException);
      expect(e.message).toBe(MENSAJE_INGRESO_FALLIDO);
    }
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it("aunque alguien forzara estado 'activo' en la base, la marca es_plantilla la sigue dejando fuera", async () => {
    const { svc, plantilla, jwt } = montar();
    plantilla({ estado: "activo" });
    const e = await rechazo(svc.login("plantilla.jefe.laboratorio", "demo"));
    expect(e).toBeInstanceOf(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it("accesos de prueba encendidos (clave compartida): tampoco entra", async () => {
    process.env.ACCESOS_DEMO = "true";
    process.env.ACCESOS_DEMO_CLAVE = "ClaveCompartida-PRUEBA-1";
    const { svc, plantilla, jwt } = montar();
    plantilla();
    const e = await rechazo(svc.login("plantilla.jefe.laboratorio", "ClaveCompartida-PRUEBA-1"));
    expect(e).toBeInstanceOf(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it("con el Active Directory encendido: no se consulta al dominio ni se crea ficha, aunque el dominio aceptara ese nombre", async () => {
    process.env.LDAP_ENABLED = "true";
    const dominioOk: ResultadoDirectorio = {
      ok: true, esAdmin: true, servidor: "ldaps://dc.prueba.local:636",
      persona: { dn: "CN=x,DC=prueba,DC=local", usuario: "plantilla.jefe.laboratorio", nombre: "X PRUEBA", email: null, cargo: null, departamento: null },
    } as any;
    const { svc, plantilla, directorio, usuarios, jwt } = montar(dominioOk);
    plantilla();
    const e = await rechazo(svc.login("plantilla.jefe.laboratorio", "ClaveDominio-PRUEBA1"));
    expect(e).toBeInstanceOf(UnauthorizedException);
    expect(e.message).toBe(MENSAJE_INGRESO_FALLIDO);
    expect(directorio.autenticar).not.toHaveBeenCalled();
    expect(usuarios).toHaveLength(1);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it("con el Active Directory encendido y la ficha marcada AD por error: sigue rechazada", async () => {
    process.env.LDAP_ENABLED = "true";
    const { svc, plantilla, jwt } = montar({ ok: true, esAdmin: false, servidor: "x", persona: { usuario: "plantilla.jefe.laboratorio", nombre: "X" } } as any);
    plantilla({ origen: "AD" });
    const e = await rechazo(svc.login("plantilla.jefe.laboratorio", "ClaveDominio-PRUEBA1"));
    expect(e).toBeInstanceOf(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it("un token de renovación a nombre de una plantilla no renueva", async () => {
    const { svc, plantilla, jwt } = montar();
    const p = plantilla({ estado: "activo" });
    jwt.verify.mockReturnValue({ sub: p.id, type: "refresh", tv: 0 });
    const e = await rechazo(svc.refresh("token-prueba"));
    expect(e).toBeInstanceOf(UnauthorizedException);
  });
});
