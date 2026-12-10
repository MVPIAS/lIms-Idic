import { BadRequestException, ExecutionContext, ForbiddenException, NotFoundException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PermisoGuard } from "../auth/permiso.guard";
import { CopiarAccesosController } from "./copiar-accesos.controller";
import type { Delegacion } from "./admin-delegada";

/**
 * «Copiar accesos de…» · controlador con una base simulada en memoria. Datos de
 * PRUEBA: usuarios plantilla y personas ficticias, unidades con códigos de ejemplo.
 */
const T = "00000000-0000-0000-0000-0000000000aa";
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const UN = { DQO: id(101), DSA: id(102), LQC: id(103), LMB: id(104), LMT: id(105) };
const UNIDADES = [
  { id: UN.DQO, codigo: "DQO", nombre: "Depto. Químico", tipo: "DEPARTAMENTO", activa: true },
  { id: UN.DSA, codigo: "DSA", nombre: "Depto. Sistemas", tipo: "DEPARTAMENTO", activa: true },
  { id: UN.LQC, codigo: "LQC", nombre: "Lab. LQC", tipo: "LABORATORIO", activa: true },
  { id: UN.LMB, codigo: "LMB", nombre: "Lab. LMB", tipo: "LABORATORIO", activa: true },
  { id: UN.LMT, codigo: "LMT", nombre: "Lab. LMT", tipo: "LABORATORIO", activa: true },
];
const ROLES = [
  { id: id(201), codigo: "JEFE_LAB", nombre: "Jefe de Laboratorio", nivel: "JEFATURA", alcance: "UNIDAD", aliasDe: null, permisos: ["resultado.aprobar"] },
  { id: id(202), codigo: "JEFE_DEPTO", nombre: "Jefe de Departamento", nivel: "JEFATURA", alcance: "DESCENDENCIA", aliasDe: null, permisos: ["admin.usuarios.departamento"] },
  { id: id(203), codigo: "ANALISTA", nombre: "Analista", nivel: "OPERATIVO", alcance: "UNIDAD", aliasDe: null, permisos: ["resultado.registrar"] },
];
const [JEFE_LAB, JEFE_DEPTO, ANALISTA] = ROLES;
const ADMIN = id(1);
const JEFE_DSA = id(2);
const PERSONA = id(3);
const P_JEFE_LAB = id(11);
const P_JEFE_DEPTO = id(12);
const P_ANALISTA = id(13);
const OTRA_PERSONA = id(14);

function base() {
  const ayer = new Date(Date.now() - 86_400_000);
  const asig = (aid: number, rol: any, unidadId: string | null) => ({ id: id(aid), rolId: rol.id, unidadId, vigenteDesde: ayer, vigenteHasta: null, origen: null, rol: { codigo: rol.codigo, nombre: rol.nombre } });
  const usuarios: any[] = [
    { id: PERSONA, username: "persona.prueba", nombreCompleto: "Persona PRUEBA", estado: "activo", esPlantilla: false, tenantId: T, usuarioRoles: [] },
    { id: P_JEFE_LAB, username: "plantilla.jefe.laboratorio", nombreCompleto: "PLANTILLA · Jefe de Laboratorio", estado: "plantilla", esPlantilla: true, tenantId: T, usuarioRoles: [asig(301, JEFE_LAB, UN.LQC)] },
    { id: P_JEFE_DEPTO, username: "plantilla.jefe.departamento", nombreCompleto: "PLANTILLA · Jefe de Departamento", estado: "plantilla", esPlantilla: true, tenantId: T, usuarioRoles: [asig(302, JEFE_DEPTO, UN.DQO)] },
    { id: P_ANALISTA, username: "plantilla.analista", nombreCompleto: "PLANTILLA · Analista", estado: "plantilla", esPlantilla: true, tenantId: T, usuarioRoles: [asig(303, ANALISTA, UN.LQC)] },
    { id: OTRA_PERSONA, username: "otra.prueba", nombreCompleto: "Otra PRUEBA", estado: "activo", esPlantilla: false, tenantId: T, usuarioRoles: [asig(304, ANALISTA, UN.LQC)] },
  ];
  const ejecutadas: { sql: string; args: any[] }[] = [];
  const tx = {
    $executeRawUnsafe: jest.fn(async (sql: string, ...args: any[]) => (ejecutadas.push({ sql, args }), 1)),
    usuario: { update: jest.fn(async () => ({})) },
  };
  const prisma = {
    usuario: {
      findFirst: jest.fn(async ({ where }: any) => usuarios.find((u) => u.id === where.id) ?? null),
      findMany: jest.fn(async ({ where }: any) => usuarios.filter((u) => (where.esPlantilla === undefined || u.esPlantilla === where.esPlantilla))),
    },
    unidad: { findMany: jest.fn(async () => UNIDADES) },
    unidadJefe: { count: jest.fn(async () => 0) },
    rol: { findMany: jest.fn(async () => ROLES.map((r) => ({ id: r.id, activo: true }))) },
    $queryRawUnsafe: jest.fn(async () => []),
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  return { prisma, tx, ejecutadas, usuarios };
}

function montar(d: Delegacion) {
  const db = base();
  const deleg = {
    usuarios: jest.fn(async () => d),
    roles: jest.fn(async () => ROLES),
    auditar: jest.fn(async () => undefined),
  };
  const alcance = { puedeVerUnidad: jest.fn(async () => true) };
  const puntuales = { invalidar: jest.fn() };
  const ctl = new CopiarAccesosController(db.prisma as any, deleg as any, alcance as any, puntuales as any);
  return { ctl, db, deleg, puntuales };
}

const reqAdmin = { user: { sub: ADMIN, tenantId: T, roles: ["ADMIN"], permisos: ["admin.usuarios"] } };
const reqJefe = { user: { sub: JEFE_DSA, tenantId: T, roles: ["JEFE_DEPTO"], permisos: ["admin.usuarios.departamento"] } };
const TOTAL: Delegacion = { modo: "total", actorId: ADMIN };
const DSA: Delegacion = { modo: "departamento", actorId: JEFE_DSA, unidades: new Set([UN.DSA, UN.LMT]) };

async function rechazo(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as any;
  }
  throw new Error("Se esperaba un rechazo");
}

describe("CopiarAccesosController", () => {
  it("copia la plantilla Jefe de Laboratorio re-mapeando LQC → LMB, con motivo y auditoría", async () => {
    const { ctl, db, deleg, puntuales } = montar(TOTAL);
    const prev: any = await ctl.vistaPrevia(PERSONA, { origenId: P_JEFE_LAB, unidadDestinoId: UN.LMB }, reqAdmin);
    expect(prev.data.roles).toHaveLength(1);
    expect(prev.data.roles[0]).toMatchObject({ accion: "crear", remapeada: true, unidadOrigen: { codigo: "LQC" }, unidadDestino: { codigo: "LMB" } });
    expect(prev.data.noSeCopia.join(" ")).toMatch(/Jefaturas/);
    expect(db.ejecutadas).toHaveLength(0);

    const r: any = await ctl.copiar(PERSONA, { origenId: P_JEFE_LAB, unidadDestinoId: UN.LMB, motivo: "Alta del jefe del LMB (PRUEBA)" }, reqAdmin);
    expect(r.data).toMatchObject({ roles: 1, permisos: 0, cerrados: 0 });
    expect(db.ejecutadas).toHaveLength(1);
    expect(db.ejecutadas[0].sql).toMatch(/INSERT INTO usuario_rol/);
    expect(db.ejecutadas[0].args).toEqual([PERSONA, JEFE_LAB.id, UN.LMB, null, ADMIN]);
    expect(deleg.auditar).toHaveBeenCalledWith(reqAdmin, TOTAL, "copiar_accesos", "usuario", PERSONA, expect.objectContaining({
      origen: "plantilla.jefe.laboratorio", origenEsPlantilla: true, motivo: "Alta del jefe del LMB (PRUEBA)",
      roles: [{ rol: "JEFE_LAB", unidad: "LMB", desde: "LQC", accion: "crear" }],
    }));
    expect(puntuales.invalidar).toHaveBeenCalledWith(PERSONA);
  });

  it("sin motivo no copia", async () => {
    const { ctl, db } = montar(TOTAL);
    await expect(ctl.copiar(PERSONA, { origenId: P_JEFE_LAB, unidadDestinoId: UN.LMB }, reqAdmin)).rejects.toThrow(/motivo/i);
    expect(db.ejecutadas).toHaveLength(0);
  });

  it("jefe de departamento sin permisos suficientes: copiar Jefe de Departamento → 403 y no cambia nada", async () => {
    const { ctl, db } = montar(DSA);
    const prev: any = await ctl.vistaPrevia(PERSONA, { origenId: P_JEFE_DEPTO, mapeo: { [`rol:${id(302)}`]: UN.DSA } }, reqJefe);
    expect(prev.data.roles[0].accion).toBe("no_permitido");
    expect(prev.data.bloqueos).toHaveLength(1);
    const e = await rechazo(ctl.copiar(PERSONA, { origenId: P_JEFE_DEPTO, mapeo: { [`rol:${id(302)}`]: UN.DSA }, motivo: "Prueba sin permiso (PRUEBA)" }, reqJefe));
    expect(e).toBeInstanceOf(ForbiddenException);
    expect(e.getStatus()).toBe(403);
    expect(db.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("jefe de departamento: plantilla de laboratorio fuera de su rama sin re-mapear → 403; re-mapeada a su laboratorio → copia", async () => {
    const { ctl, db } = montar(DSA);
    const e = await rechazo(ctl.copiar(PERSONA, { origenId: P_ANALISTA, motivo: "Alta en LQC (PRUEBA)" }, reqJefe));
    expect(e).toBeInstanceOf(ForbiddenException);
    const r: any = await ctl.copiar(PERSONA, { origenId: P_ANALISTA, unidadDestinoId: UN.LMT, motivo: "Alta en LMT (PRUEBA)" }, reqJefe);
    expect(r.data.roles).toBe(1);
    expect(db.ejecutadas[0].args.slice(0, 3)).toEqual([PERSONA, ANALISTA.id, UN.LMT]);
  });

  it("jefe de departamento: una persona real fuera de su rama no sirve de origen (404)", async () => {
    const { ctl } = montar(DSA);
    const e = await rechazo(ctl.vistaPrevia(PERSONA, { origenId: OTRA_PERSONA, unidadDestinoId: UN.LMT }, reqJefe));
    expect(e).toBeInstanceOf(NotFoundException);
  });

  it("no se copia a sí mismo (403) ni a una plantilla (400)", async () => {
    const { ctl } = montar(TOTAL);
    const yo = { user: { ...reqAdmin.user, sub: PERSONA } };
    expect(await rechazo(ctl.vistaPrevia(PERSONA, { origenId: P_ANALISTA }, yo))).toBeInstanceOf(ForbiddenException);
    expect(await rechazo(ctl.vistaPrevia(P_JEFE_LAB, { origenId: P_ANALISTA }, reqAdmin))).toBeInstanceOf(BadRequestException);
  });

  it("si la persona ya tiene todo, la confirmación no hace nada (400)", async () => {
    const { ctl, db } = montar(TOTAL);
    db.usuarios[0].usuarioRoles = [{ id: id(399), rolId: ANALISTA.id, unidadId: UN.LQC, vigenteDesde: new Date(0), vigenteHasta: null, origen: null, rol: { codigo: "ANALISTA", nombre: "Analista" } }];
    expect(await rechazo(ctl.copiar(PERSONA, { origenId: P_ANALISTA, motivo: "Nada que hacer (PRUEBA)" }, reqAdmin))).toBeInstanceOf(BadRequestException);
  });

  it("las rutas exigen admin.usuarios o admin.usuarios.departamento (PermisoGuard → 403 a cualquier otro perfil)", () => {
    const guard = new PermisoGuard(new Reflector());
    const ctx = (handler: Function, user: any) =>
      ({ getHandler: () => handler, getClass: () => CopiarAccesosController, switchToHttp: () => ({ getRequest: () => ({ method: "POST", user }) }) }) as unknown as ExecutionContext;
    const analista = { sub: id(9), roles: ["ANALISTA"], permisos: ["resultado.registrar", "ot.ver"] };
    for (const h of [CopiarAccesosController.prototype.copiar, CopiarAccesosController.prototype.vistaPrevia, CopiarAccesosController.prototype.origenes]) {
      expect(() => guard.canActivate(ctx(h, analista))).toThrow(ForbiddenException);
      expect(guard.canActivate(ctx(h, reqJefe.user))).toBe(true);
    }
  });
});
