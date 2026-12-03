/**
 * Administración delegada por departamento (IDIC 02-12-2026): el jefe de
 * departamento administra las personas de su rama, con roles delegables, nunca
 * sobre sí mismo ni fuera de su rama.
 */
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import {
  Delegacion,
  motivoAsignacionNoPermitida,
  motivoPersonaNoPermitida,
  motivoPuntualNoPermitido,
  motivoReglaFirmaNoPermitida,
  motivoRolNoDelegable,
} from "./admin-delegada";
import { DelegacionService } from "./delegacion.service";
import { UsuariosController } from "./usuarios.controller";

// Rama del Depto. Químico: DQO → SQU → {LPN, LQC}
const RAMA_DQO = new Set(["DQO", "SQU", "LPN", "LQC"]);
const JEFE = "jefe-dqo";
const deptoDqo: Delegacion = { modo: "departamento", actorId: JEFE, unidades: RAMA_DQO };
const total: Delegacion = { modo: "total", actorId: "admin" };

// Roles tal como están en la base (rol.nivel / rol.alcance) con sus permisos de administración.
const ROLES = {
  ANALISTA: { codigo: "ANALISTA", nivel: "OPERATIVO", alcance: "UNIDAD", permisos: ["ot.ver", "resultado.crear"] },
  REVISOR: { codigo: "REVISOR", nivel: "OPERATIVO", alcance: "UNIDAD", permisos: ["resultado.revisar"] },
  ANALISTA_SR: { codigo: "ANALISTA_SR", aliasDe: "REVISOR", nivel: "OPERATIVO", alcance: "UNIDAD", permisos: ["resultado.revisar"] },
  JEFE_LAB: { codigo: "JEFE_LAB", nivel: "JEFATURA", alcance: "UNIDAD", permisos: ["resultado.aprobar"] },
  JEFE_SECCION: { codigo: "JEFE_SECCION", nivel: "JEFATURA", alcance: "DESCENDENCIA", permisos: ["resultado.aprobar"] },
  ASESOR_TECNICO: { codigo: "ASESOR_TECNICO", nivel: "OPERATIVO", alcance: "DESCENDENCIA", permisos: ["ot.ver"] },
  JEFE_DEPTO: { codigo: "JEFE_DEPTO", nivel: "JEFATURA", alcance: "DESCENDENCIA", permisos: ["resultado.aprobar", "admin.usuarios.departamento"] },
  ADMIN: { codigo: "ADMIN", nivel: "SISTEMA", alcance: "GLOBAL", permisos: ["admin.usuarios"] },
  SUPERADMIN: { codigo: "SUPERADMIN", nivel: "SISTEMA", alcance: "GLOBAL", permisos: [] },
  DIRECTOR: { codigo: "DIRECTOR", nivel: "DIRECCION", alcance: "GLOBAL", permisos: [] },
  SUBDIRECTOR: { codigo: "SUBDIRECTOR", nivel: "DIRECCION", alcance: "GLOBAL", permisos: [] },
  CALIDAD: { codigo: "CALIDAD", nivel: "SOPORTE", alcance: "GLOBAL", permisos: [] },
  LECTOR: { codigo: "LECTOR", nivel: "SOPORTE", alcance: "GLOBAL", permisos: [] },
  COMERCIAL: { codigo: "COMERCIAL", nivel: "OPERATIVO", alcance: "GLOBAL", permisos: [] },
  RECEPCION: { codigo: "RECEPCION", nivel: "OPERATIVO", alcance: "GLOBAL", permisos: [] },
  CLIENTE: { codigo: "CLIENTE", nivel: "SOPORTE", alcance: "UNIDAD", permisos: [] },
};

describe("administración delegada · regla de roles delegables", () => {
  it.each(["ANALISTA", "REVISOR", "ANALISTA_SR", "JEFE_LAB", "JEFE_SECCION", "ASESOR_TECNICO"])("%s se puede delegar", (c) => {
    expect(motivoRolNoDelegable((ROLES as any)[c])).toBeNull();
  });
  it.each(["ADMIN", "SUPERADMIN", "DIRECTOR", "SUBDIRECTOR", "CALIDAD", "LECTOR", "COMERCIAL", "RECEPCION", "CLIENTE", "JEFE_DEPTO"])(
    "%s NO se puede delegar",
    (c) => {
      expect(motivoRolNoDelegable((ROLES as any)[c])).toEqual(expect.any(String));
    },
  );
});

describe("administración delegada · asignaciones", () => {
  it("dentro de su rama: permitido", () => {
    expect(motivoAsignacionNoPermitida(deptoDqo, { usuarioId: "ana", rol: ROLES.ANALISTA, unidadId: "LQC" })).toBeNull();
    expect(motivoAsignacionNoPermitida(deptoDqo, { usuarioId: "ana", rol: ROLES.JEFE_SECCION, unidadId: "SQU" })).toBeNull();
  });
  it("fuera de su rama: rechazado", () => {
    expect(motivoAsignacionNoPermitida(deptoDqo, { usuarioId: "ana", rol: ROLES.ANALISTA, unidadId: "LMT" })).toMatch(/no pertenece/);
  });
  it("sin unidad: rechazado (un delegado no da roles «en todo el IDIC»)", () => {
    expect(motivoAsignacionNoPermitida(deptoDqo, { usuarioId: "ana", rol: ROLES.ANALISTA, unidadId: null })).toMatch(/unidad/);
  });
  it("roles prohibidos aunque la unidad sea suya", () => {
    for (const r of [ROLES.ADMIN, ROLES.DIRECTOR, ROLES.CALIDAD, ROLES.LECTOR, ROLES.COMERCIAL, ROLES.JEFE_DEPTO]) {
      expect(motivoAsignacionNoPermitida(deptoDqo, { usuarioId: "ana", rol: r, unidadId: "DQO" })).toEqual(expect.any(String));
    }
  });
  it("sobre sí mismo: rechazado", () => {
    expect(motivoAsignacionNoPermitida(deptoDqo, { usuarioId: JEFE, rol: ROLES.ANALISTA, unidadId: "LQC" })).toMatch(/propios/);
  });
  it("Administración no tiene esas restricciones", () => {
    expect(motivoAsignacionNoPermitida(total, { usuarioId: "admin", rol: ROLES.DIRECTOR, unidadId: null })).toBeNull();
  });
  it("personas: solo las que tienen roles en su rama, y nunca él mismo", () => {
    expect(motivoPersonaNoPermitida(deptoDqo, "ana", ["LPN", null])).toBeNull();
    expect(motivoPersonaNoPermitida(deptoDqo, "pedro", ["LMT"])).toMatch(/no tiene roles/);
    expect(motivoPersonaNoPermitida(deptoDqo, JEFE, ["DQO"])).toMatch(/sí mismo/);
  });
});

describe("administración delegada · matriz de firmas y permisos puntuales", () => {
  it("solo excepciones de su rama; la regla general es de Administración", () => {
    expect(motivoReglaFirmaNoPermitida(deptoDqo, { unidadId: "LQC" })).toBeNull();
    expect(motivoReglaFirmaNoPermitida(deptoDqo, { unidadId: null })).toMatch(/regla general/);
    expect(motivoReglaFirmaNoPermitida(deptoDqo, { unidadId: "LMT" })).toMatch(/no pertenece/);
  });
  it("unidad fija del paso: de su rama o la que ya usa la regla general", () => {
    expect(motivoReglaFirmaNoPermitida(deptoDqo, { unidadId: "LQC", unidadDestinoId: "SQU" })).toBeNull();
    expect(motivoReglaFirmaNoPermitida(deptoDqo, { unidadId: "LQC", unidadDestinoId: "SVT" }, new Set(["SVT"]))).toBeNull();
    expect(motivoReglaFirmaNoPermitida(deptoDqo, { unidadId: "LQC", unidadDestinoId: "LMT" })).toMatch(/unidad fija/);
  });
  it("permisos puntuales del jefe: con unidad de su rama, solo los que él tiene, nunca admin.* ni a sí mismo", () => {
    const p = (o: any, tiene = true) => motivoPuntualNoPermitido(deptoDqo, { usuarioId: "ana", permiso: "resultado.aprobar", unidadId: "LQC", ...o }, tiene);
    expect(p({})).toBeNull();
    expect(p({}, false)).toMatch(/no tiene el permiso/);
    expect(p({ unidadId: null })).toMatch(/unidad/);
    expect(p({ unidadId: "LMT" })).toMatch(/no pertenece/);
    expect(p({ permiso: "admin.usuarios" })).toMatch(/administración/);
    expect(p({ usuarioId: JEFE })).toMatch(/sí mismo/);
    expect(motivoPuntualNoPermitido(total, { usuarioId: "x", permiso: "admin.usuarios", unidadId: null }, false)).toBeNull();
  });
});

// ─── Controlador de usuarios con la delegación real (Prisma simulado) ───────

describe("administración delegada · UsuariosController", () => {
  // Las rutas validan uuid: en esta parte las unidades y los roles llevan ids reales.
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const U: Record<string, string> = { DQO: uuid(1), SQU: uuid(2), LPN: uuid(3), LQC: uuid(4), LMT: uuid(5) };
  const RAMA = new Set([U.DQO, U.SQU, U.LPN, U.LQC]);
  const rolFila = (id: string, r: any) => ({
    id,
    codigo: r.codigo,
    nombre: r.codigo,
    nivel: r.nivel,
    alcance: r.alcance,
    aliasDe: r.aliasDe ?? null,
    rolPermisos: r.permisos.map((codigo: string) => ({ permiso: { codigo } })),
  });
  const filasRol = [rolFila(uuid(11), ROLES.ANALISTA), rolFila(uuid(12), ROLES.DIRECTOR), rolFila(uuid(13), ROLES.JEFE_DEPTO)];
  const usuarioFila = (id: string, unidades: string[]) => ({
    id,
    username: `prueba.${id}`,
    nombreCompleto: `PRUEBA ${id}`,
    estado: "activo",
    tenantId: "t1",
    intentosFallidos: 0,
    usuarioRoles: unidades.map((u, i) => ({
      id: `${id}-a${i}`,
      rolId: uuid(11),
      unidadId: u,
      vigenteDesde: new Date("2026-01-01"),
      vigenteHasta: null,
      rol: { id: uuid(11), codigo: "ANALISTA", nombre: "Analista", nivel: "OPERATIVO", alcance: "UNIDAD", aliasDe: null },
      unidad: { id: u, codigo: u, nombre: u, tipo: "LABORATORIO" },
    })),
  });
  const personas: Record<string, any> = {
    ana: usuarioFila("ana", [U.LPN]),
    pedro: usuarioFila("pedro", [U.LMT]),
    [JEFE]: usuarioFila(JEFE, [U.DQO]),
  };
  let prisma: any;
  let ctrl: UsuariosController;
  const reqJefe = () => ({ user: { sub: JEFE, tenantId: "t1", username: "prueba.jefe", roles: ["JEFE_DEPTO"], permisos: ["admin.usuarios.departamento", "resultado.aprobar"] } });

  beforeEach(() => {
    prisma = {
      rol: { findMany: jest.fn().mockResolvedValue(filasRol), findFirst: jest.fn(async ({ where }: any) => filasRol.find((r) => r.id === where.id) ?? null) },
      usuario: {
        findFirst: jest.fn(async ({ where }: any) => personas[where.id] ?? null),
        findMany: jest.fn().mockResolvedValue([personas.ana]),
        count: jest.fn().mockResolvedValue(1),
      },
      unidad: { findFirst: jest.fn(async ({ where }: any) => ({ id: where.id, codigo: where.id, activa: true })) },
      usuarioRol: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }: any) => ({ id: "nueva", ...data })),
        findUniqueOrThrow: jest.fn(async () => ({
          id: "nueva",
          vigenteDesde: new Date(),
          vigenteHasta: null,
          rol: { id: uuid(11), codigo: "ANALISTA", nombre: "Analista", nivel: "OPERATIVO" },
          unidad: { id: U.LQC, codigo: "LQC", nombre: "LQC", tipo: "LABORATORIO" },
        })),
      },
      unidadJefe: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    };
    const alcance: any = {
      alcancePermisos: jest.fn().mockResolvedValue({ esGlobal: false, unidadIds: [...RAMA], rolesGlobales: [], unidadesPropias: [...RAMA] }),
      arbol: jest.fn(),
    };
    ctrl = new UsuariosController(prisma, new DelegacionService(prisma, alcance), alcance, { invalidar: jest.fn() } as any);
  });

  it("asigna un rol delegable en una unidad de su rama y lo deja en la bitácora", async () => {
    const r = await ctrl.asignar("ana", { rolId: uuid(11), unidadId: U.LQC }, reqJefe());
    expect(r.rol.codigo).toBe("ANALISTA");
    expect(prisma.usuarioRol.create).toHaveBeenCalled();
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ accion: "asignar_rol", usuarioId: JEFE, metadata: expect.objectContaining({ delegacion: "departamento" }) }) }),
    );
  });
  it("rechaza una unidad fuera de su rama", async () => {
    await expect(ctrl.asignar("ana", { rolId: uuid(11), unidadId: U.LMT }, reqJefe())).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
  });
  it("rechaza roles prohibidos (Director, Jefe de Departamento)", async () => {
    await expect(ctrl.asignar("ana", { rolId: uuid(12), unidadId: U.DQO }, reqJefe())).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.asignar("ana", { rolId: uuid(13), unidadId: U.SQU }, reqJefe())).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
  });
  it("rechaza asignarse algo a sí mismo", async () => {
    await expect(ctrl.asignar(JEFE, { rolId: uuid(11), unidadId: U.LQC }, reqJefe())).rejects.toBeInstanceOf(ForbiddenException);
  });
  it("la lista se acota a su rama y el detalle de alguien de otro departamento no existe para él", async () => {
    await ctrl.list(reqJefe());
    const where = prisma.usuario.findMany.mock.calls[0][0].where;
    expect(where.AND).toEqual([{ usuarioRoles: { some: { unidadId: { in: [...RAMA] } } } }]);
    await expect(ctrl.detalle("pedro", reqJefe())).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctrl.detalle("ana", reqJefe())).resolves.toMatchObject({ id: "ana" });
  });
  it("cerrar (DELETE) una asignación de su rama la vence, no la borra", async () => {
    prisma.usuarioRol.findFirst.mockResolvedValue({ ...personas.ana.usuarioRoles[0], rol: personas.ana.usuarioRoles[0].rol });
    prisma.usuarioRol.update = jest.fn().mockResolvedValue({});
    prisma.usuarioRol.delete = jest.fn();
    const r = await ctrl.desasignar("ana", "ana-a0", reqJefe());
    expect(r).toMatchObject({ ok: true, cerrada: true });
    expect(prisma.usuarioRol.delete).not.toHaveBeenCalled();
    expect(prisma.usuarioRol.update).toHaveBeenCalledWith(expect.objectContaining({ data: { vigenteHasta: expect.any(Date) } }));
  });
  it("sin ninguno de los dos permisos: 403", async () => {
    const req = { user: { sub: "x", tenantId: "t1", roles: ["ANALISTA"], permisos: ["ot.ver"] } };
    await expect(ctrl.list(req)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
