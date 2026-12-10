import * as argon2 from "argon2";
import { UnauthorizedException, ServiceUnavailableException, BadRequestException } from "@nestjs/common";
import {
  AuthService,
  MENSAJE_DIRECTORIO_NO_DISPONIBLE,
  MENSAJE_INGRESO_FALLIDO,
  MENSAJE_SIN_ACCESO,
  MENSAJE_SIN_PERFIL,
} from "./auth.service";
import type { ResultadoDirectorio } from "./directorio";

/**
 * Ingreso con el Active Directory (AuthService + directorio simulado). La base
 * es un doble en memoria con solo lo que usa el ingreso. Datos de PRUEBA.
 */
const TENANT = "00000000-0000-0000-0000-0000000000aa";
const ROL_ADMIN = "00000000-0000-0000-0000-0000000000ad";

type Fila = Record<string, any>;

function baseEnMemoria() {
  let n = 0;
  const id = () => `00000000-0000-0000-0000-${String(++n).padStart(12, "0")}`;
  const usuarios: Fila[] = [];
  const usuarioRoles: Fila[] = [];
  const bitacora: Fila[] = [];
  const roles = [{ id: ROL_ADMIN, tenantId: TENANT, codigo: "ADMIN" }];

  const coincide = (u: Fila, w: Fila): boolean =>
    Object.entries(w).every(([k, v]) => {
      if (k === "NOT") return !coincide(u, v);
      if (k === "username" || k === "email") return String(u[k] ?? "").toLowerCase() === String(v ?? "").toLowerCase() && u[k] != null;
      if (k === "deletedAt") return (u.deletedAt ?? null) === v;
      // Columna con DEFAULT false en la base (align_usuarios_plantilla_1012.sql).
      if (k === "esPlantilla") return (u.esPlantilla ?? false) === v;
      return u[k] === v;
    });
  const aplicar = (u: Fila, data: Fila) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === "object" && "increment" in v) u[k] = (u[k] ?? 0) + v.increment;
      else u[k] = v;
    }
    return u;
  };

  const prisma = {
    usuario: {
      findFirst: jest.fn(async ({ where }: any) => usuarios.find((u) => coincide(u, where)) ?? null),
      update: jest.fn(async ({ where, data }: any) => aplicar(usuarios.find((u) => u.id === where.id)!, data)),
      create: jest.fn(async ({ data }: any) => {
        const u = {
          id: id(), intentosFallidos: 0, tokenVersion: 0, totpActivo: false, totpSecret: null, grado: null,
          deletedAt: null, updatedAt: new Date(), debeCambiarPassword: false, es_demo: false, ...data,
        };
        usuarios.push(u);
        return u;
      }),
    },
    tenant: { findFirst: jest.fn(async () => ({ id: TENANT })) },
    auditLog: { create: jest.fn(async ({ data }: any) => bitacora.push(data)) },
    rol: { findFirst: jest.fn(async ({ where }: any) => roles.find((r) => r.codigo === where.codigo && r.tenantId === where.tenantId) ?? null) },
    usuarioRol: {
      findFirst: jest.fn(async ({ where }: any) =>
        usuarioRoles.find((a) => a.usuarioId === where.usuarioId && a.rolId === where.rolId && (a.unidadId ?? null) === where.unidadId) ?? null),
      create: jest.fn(async ({ data }: any) => {
        const a = { id: id(), vigenteDesde: new Date(Date.now() - 1000), vigenteHasta: null, ...data };
        usuarioRoles.push(a);
        return a;
      }),
      update: jest.fn(async ({ where, data }: any) => aplicar(usuarioRoles.find((a) => a.id === where.id)!, data)),
      delete: jest.fn(async ({ where }: any) => usuarioRoles.splice(usuarioRoles.findIndex((a) => a.id === where.id), 1)[0]),
    },
    rolPermiso: { findMany: jest.fn(async () => []) },
    $queryRaw: jest.fn(async (_s: TemplateStringsArray, uid: string) => [{ es_demo: usuarios.find((u) => u.id === uid)?.es_demo === true }]),
  };
  return { prisma, usuarios, usuarioRoles, bitacora, id };
}

function montar(resultado?: ResultadoDirectorio | ((u: string, c: string) => ResultadoDirectorio)) {
  const db = baseEnMemoria();
  const jwt = { sign: jest.fn(() => "token-prueba") };
  const alcance = {
    contexto: jest.fn(async (usuarioId: string) => {
      const vig = db.usuarioRoles
        .filter((a) => a.usuarioId === usuarioId && (!a.vigenteHasta || a.vigenteHasta > new Date()))
        .map((a) => ({ rolId: a.rolId, rolCodigo: a.rolId === ROL_ADMIN ? "ADMIN" : "OTRO", unidadId: a.unidadId ?? null }));
      return { asignacionesVigentes: vig, unidadIds: [], esGlobal: vig.length > 0, perfil: vig.length ? "ADMIN" : "LECTOR", perfilActivo: null };
    }),
  };
  const directorio = {
    autenticar: jest.fn(async (u: string, c: string) =>
      typeof resultado === "function" ? resultado(u, c) : resultado ?? { ok: false as const, motivo: "clave" as const }),
  };
  const svc = new AuthService(jwt as any, alcance as any, directorio as any);
  (svc as any).prisma = db.prisma;
  return { svc, db, directorio, jwt };
}

const tick = () => new Promise((r) => setImmediate(r));

function personaOk(extra: Partial<Extract<ResultadoDirectorio, { ok: true }>> = {}): ResultadoDirectorio {
  return {
    ok: true,
    esAdmin: false,
    servidor: "ldaps://dc01.prueba.local:636",
    persona: {
      dn: "CN=Juan Perez PRUEBA,OU=Personas,DC=prueba,DC=local",
      usuario: "jperez",
      nombre: "Juan Pérez PRUEBA",
      email: "jperez@prueba.local",
      cargo: "Analista PRUEBA",
      departamento: "Laboratorio PRUEBA",
    },
    ...extra,
  };
}

async function rechazo(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as any;
  }
  throw new Error("Se esperaba un rechazo");
}

const ENV_ORIGINAL = { ...process.env };

describe("AuthService · ingreso con el Active Directory (LDAP_ENABLED=true)", () => {
  beforeEach(() => {
    process.env.LDAP_ENABLED = "true";
    delete process.env.LDAP_USER_ATTRIBUTE;
    delete process.env.ACCESOS_DEMO;
  });
  afterAll(() => {
    process.env = ENV_ORIGINAL;
  });

  it("primer ingreso: crea la ficha AD sin roles, sin contraseña, y avisa que falta el perfil", async () => {
    const { svc, db, directorio } = montar(personaOk());
    const s: any = await svc.login("PRUEBA\\JPerez", "ClaveDominio-PRUEBA1", undefined, { ip: "10.0.0.5" });
    expect(directorio.autenticar).toHaveBeenCalledWith("jperez", "ClaveDominio-PRUEBA1");
    expect(db.usuarios).toHaveLength(1);
    expect(db.usuarios[0]).toMatchObject({
      username: "jperez",
      origen: "AD",
      passwordHash: null,
      nombreCompleto: "Juan Pérez PRUEBA",
      email: "jperez@prueba.local",
      cargo: "Analista PRUEBA",
      departamento: "Laboratorio PRUEBA",
      estado: "activo",
      debeCambiarPassword: false,
      es_demo: false,
    });
    expect(db.usuarioRoles).toHaveLength(0);
    expect(s.sinPerfil).toBe(true);
    expect(s.mensajeSinPerfil).toBe(MENSAJE_SIN_PERFIL);
    await tick();
    expect(db.bitacora).toHaveLength(1);
    expect(db.bitacora[0]).toMatchObject({ accion: "ingreso", usuarioId: db.usuarios[0].id, ip: "10.0.0.5" });
    expect(db.bitacora[0].motivo).toMatch(/primera vez/);
  });

  it("ingresos siguientes: refresca nombre, correo, cargo y departamento; no duplica la ficha", async () => {
    let r = personaOk();
    const { svc, db } = montar(() => r);
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    r = personaOk({
      persona: { ...(personaOk() as any).persona, nombre: "Juan A. Pérez PRUEBA", cargo: "Jefe PRUEBA", departamento: "Otro PRUEBA", email: "jap@prueba.local" },
    });
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    expect(db.usuarios).toHaveLength(1);
    expect(db.usuarios[0]).toMatchObject({ nombreCompleto: "Juan A. Pérez PRUEBA", cargo: "Jefe PRUEBA", departamento: "Otro PRUEBA", email: "jap@prueba.local" });
    expect(db.usuarios[0].ultimoLoginAt).toBeInstanceOf(Date);
  });

  it("fuera del grupo de acceso: rechazo con «no tiene acceso» y queda en la bitácora, sin crear ficha", async () => {
    const { svc, db } = montar({ ok: false, motivo: "sin-grupo", detalle: "x" });
    const e = await rechazo(svc.login("externo", "ClaveDominio-PRUEBA1"));
    expect(e).toBeInstanceOf(UnauthorizedException);
    expect(e.message).toBe(MENSAJE_SIN_ACCESO);
    expect(db.usuarios).toHaveLength(0);
    await tick();
    expect(db.bitacora[0]).toMatchObject({ accion: "ingreso-fallido", usuarioId: null });
    expect(db.bitacora[0].motivo).toMatch(/grupo de acceso/);
  });

  it("contraseña equivocada: mensaje neutro, bitácora y suma un intento a la ficha existente", async () => {
    let r: ResultadoDirectorio = personaOk();
    const { svc, db } = montar(() => r);
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    r = { ok: false, motivo: "clave" };
    const e = await rechazo(svc.login("jperez", "mala"));
    expect(e).toBeInstanceOf(UnauthorizedException);
    expect(e.message).toBe(MENSAJE_INGRESO_FALLIDO);
    expect(db.usuarios[0].intentosFallidos).toBe(1);
    await tick();
    expect(db.bitacora.at(-1)).toMatchObject({ accion: "ingreso-fallido", motivo: "Directorio: contraseña incorrecta" });
  });

  it("cuenta deshabilitada en el dominio: mensaje neutro", async () => {
    const { svc } = montar({ ok: false, motivo: "deshabilitada" });
    expect((await rechazo(svc.login("baja", "x"))).message).toBe(MENSAJE_INGRESO_FALLIDO);
  });

  it("respeta el bloqueo por intentos: no consulta al directorio mientras dure", async () => {
    const { svc, db, directorio } = montar(personaOk());
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    Object.assign(db.usuarios[0], { intentosFallidos: 99, updatedAt: new Date() });
    directorio.autenticar.mockClear();
    expect((await rechazo(svc.login("jperez", "ClaveDominio-PRUEBA1"))).message).toBe(MENSAJE_INGRESO_FALLIDO);
    expect(directorio.autenticar).not.toHaveBeenCalled();
  });

  it("ficha AD desactivada en el LIMS: no entra aunque el dominio la acepte", async () => {
    const { svc, db } = montar(personaOk());
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    db.usuarios[0].estado = "inactivo";
    expect((await rechazo(svc.login("jperez", "ClaveDominio-PRUEBA1"))).message).toBe(MENSAJE_INGRESO_FALLIDO);
  });

  it("directorio caído: 503 con mensaje propio, sin sumar intentos", async () => {
    const { svc } = montar({ ok: false, motivo: "no-disponible", detalle: "ldaps://dc01: ECONNREFUSED" });
    const e = await rechazo(svc.login("jperez", "x"));
    expect(e).toBeInstanceOf(ServiceUnavailableException);
    expect(e.message).toBe(MENSAJE_DIRECTORIO_NO_DISPONIBLE);
  });

  it("grupo de administradores: asigna ADMIN (marcado AD) y lo retira al salir del grupo", async () => {
    let r = personaOk({ esAdmin: true });
    const { svc, db } = montar(() => r);
    const s1: any = await svc.login("jperez", "ClaveDominio-PRUEBA1");
    expect(db.usuarioRoles).toEqual([expect.objectContaining({ rolId: ROL_ADMIN, unidadId: null, origen: "AD" })]);
    expect(s1.sinPerfil).toBe(false);
    // Segundo ingreso como admin: no duplica.
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    expect(db.usuarioRoles).toHaveLength(1);
    // Sale del grupo.
    r = personaOk({ esAdmin: false });
    const tv = db.usuarios[0].tokenVersion;
    const s2: any = await svc.login("jperez", "ClaveDominio-PRUEBA1");
    expect(db.usuarioRoles).toHaveLength(0);
    expect(db.usuarios[0].tokenVersion).toBe(tv + 1);
    expect(s2.sinPerfil).toBe(true);
    await tick();
    expect(db.bitacora.map((b) => b.motivo)).toEqual(
      expect.arrayContaining([expect.stringMatching(/ADMIN asignado/), expect.stringMatching(/ADMIN retirado/)]),
    );
  });

  it("no retira un ADMIN que asignó a mano el administrador del LIMS", async () => {
    const { svc, db } = montar(personaOk({ esAdmin: false }));
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    db.usuarioRoles.push({ id: db.id(), usuarioId: db.usuarios[0].id, rolId: ROL_ADMIN, unidadId: null, origen: null, vigenteHasta: null });
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    expect(db.usuarioRoles).toHaveLength(1);
  });

  it("cuenta local de emergencia: entra con su contraseña del LIMS sin consultar al directorio", async () => {
    const { svc, db, directorio } = montar({ ok: false, motivo: "no-disponible" });
    db.usuarios.push({
      id: db.id(), tenantId: TENANT, username: "admin", origen: "LOCAL", estado: "activo", deletedAt: null,
      passwordHash: await argon2.hash("Emergencia-PRUEBA-2026"), intentosFallidos: 0, tokenVersion: 0,
      totpActivo: false, totpSecret: null, nombreCompleto: "Administrador PRUEBA", email: null, grado: null, cargo: null, updatedAt: new Date(),
    });
    const s: any = await svc.login("admin", "Emergencia-PRUEBA-2026");
    expect(s.accessToken).toBe("token-prueba");
    expect(directorio.autenticar).not.toHaveBeenCalled();
    expect((await rechazo(svc.login("admin", "mala"))).message).toBe(MENSAJE_INGRESO_FALLIDO);
    expect(directorio.autenticar).not.toHaveBeenCalled();
  });

  it("una ficha AD no entra con una contraseña local aunque tenga hash: siempre valida el directorio", async () => {
    const { svc, db, directorio } = montar({ ok: false, motivo: "clave" });
    db.usuarios.push({
      id: db.id(), tenantId: TENANT, username: "jperez", origen: "AD", estado: "activo", deletedAt: null,
      passwordHash: await argon2.hash("Local-PRUEBA-2026"), intentosFallidos: 0, tokenVersion: 0,
      totpActivo: false, totpSecret: null, nombreCompleto: "Juan PRUEBA", email: null, updatedAt: new Date(),
    });
    expect((await rechazo(svc.login("jperez", "Local-PRUEBA-2026"))).message).toBe(MENSAJE_INGRESO_FALLIDO);
    expect(directorio.autenticar).toHaveBeenCalledWith("jperez", "Local-PRUEBA-2026");
  });

  it("una cuenta local inactiva no se convierte en cuenta del directorio", async () => {
    const { svc, db, directorio } = montar(personaOk({ persona: { ...(personaOk() as any).persona, usuario: "operador" } }));
    db.usuarios.push({ id: db.id(), tenantId: TENANT, username: "operador", origen: "LOCAL", estado: "inactivo", deletedAt: null, intentosFallidos: 0 });
    expect((await rechazo(svc.login("operador", "x"))).message).toBe(MENSAJE_INGRESO_FALLIDO);
    expect(directorio.autenticar).not.toHaveBeenCalled();
    expect(db.usuarios).toHaveLength(1);
  });

  it("no copia un correo que ya usa otra ficha", async () => {
    const { svc, db } = montar(personaOk());
    db.usuarios.push({ id: db.id(), tenantId: TENANT, username: "otra", origen: "LOCAL", estado: "activo", deletedAt: null, email: "jperez@prueba.local" });
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    expect(db.usuarios.find((u) => u.username === "jperez")?.email).toBeNull();
  });

  it("una ficha AD no puede cambiar su contraseña en el LIMS", async () => {
    const { svc, db } = montar(personaOk());
    await svc.login("jperez", "ClaveDominio-PRUEBA1");
    await expect(svc.cambiarPassword(db.usuarios[0].id, "x", "NuevaClave2026")).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("AuthService · LDAP_ENABLED=false (como hoy)", () => {
  beforeEach(() => {
    process.env.LDAP_ENABLED = "false";
    delete process.env.ACCESOS_DEMO;
  });
  afterAll(() => {
    process.env = ENV_ORIGINAL;
  });

  it("no consulta al directorio y la cuenta local entra con su contraseña", async () => {
    const { svc, db, directorio } = montar(personaOk());
    db.usuarios.push({
      id: db.id(), tenantId: TENANT, username: "admin", origen: "LOCAL", estado: "activo", deletedAt: null,
      passwordHash: await argon2.hash("Local-PRUEBA-2026"), intentosFallidos: 0, tokenVersion: 0,
      totpActivo: false, totpSecret: null, nombreCompleto: "Administrador PRUEBA", email: null, updatedAt: new Date(),
    });
    await expect(svc.login("admin", "Local-PRUEBA-2026")).resolves.toMatchObject({ accessToken: "token-prueba" });
    expect((await rechazo(svc.login("nadie", "x"))).message).toBe(MENSAJE_INGRESO_FALLIDO);
    expect(directorio.autenticar).not.toHaveBeenCalled();
  });

  it("una ficha AD no entra (ni con el atajo de desarrollo) mientras el directorio esté apagado", async () => {
    const { svc, db, directorio } = montar(personaOk());
    db.usuarios.push({ id: db.id(), tenantId: TENANT, username: "jperez", origen: "AD", estado: "activo", deletedAt: null, passwordHash: null, intentosFallidos: 0 });
    expect((await rechazo(svc.login("jperez", "demo"))).message).toBe(MENSAJE_INGRESO_FALLIDO);
    expect(directorio.autenticar).not.toHaveBeenCalled();
  });

  it("los usuarios de prueba (es_demo) siguen entrando con la clave compartida", async () => {
    process.env.ACCESOS_DEMO = "true";
    process.env.ACCESOS_DEMO_CLAVE = "ClaveCompartida-PRUEBA";
    const { svc, db } = montar();
    db.usuarios.push({
      id: db.id(), tenantId: TENANT, username: "demo.analista", origen: "LOCAL", es_demo: true, estado: "activo", deletedAt: null,
      passwordHash: null, intentosFallidos: 0, tokenVersion: 0, totpActivo: false, totpSecret: null, nombreCompleto: "Analista PRUEBA", email: null,
    });
    await expect(svc.login("demo.analista", "ClaveCompartida-PRUEBA")).resolves.toMatchObject({ accessToken: "token-prueba" });
    delete process.env.ACCESOS_DEMO_CLAVE;
  });
});
