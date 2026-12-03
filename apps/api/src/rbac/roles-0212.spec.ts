import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { NodoUnidad, construirArbol, resolverAmbito } from "./alcance";
import { definicionAmbito } from "./rbac.constants";
import { ReglaFirma, resolverFirmas, unidadParaNivel } from "./firmas-resolver";
import { RolesController } from "./roles.controller";
import { UsuariosController, verificarRolAsignable } from "./usuarios.controller";

/**
 * Organigrama y esquema de roles del IDIC del 02-12-2026 (align_roles_0212.sql):
 * roles desactivados que no se pueden asignar, Metrología con el LNF fuera de
 * SAM y Químico sin secciones.
 */

const ROL_ACTIVO = { id: "11111111-1111-4111-8111-111111111111", tenantId: "t1", codigo: "ANALISTA", nombre: "Analista", alcance: "UNIDAD", aliasDe: null, activo: true };
const ROL_INACTIVO = { ...ROL_ACTIVO, id: "22222222-2222-4222-8222-222222222222", codigo: "TECNICO", nombre: "Técnico de Laboratorio", activo: false };
const USUARIO_ID = "33333333-3333-4333-8333-333333333333";
const LAB_ID = "44444444-4444-4444-8444-444444444444";

describe("roles 02-12 · un rol desactivado no se asigna", () => {
  it("verificarRolAsignable rechaza el rol inactivo y deja pasar el activo (o sin la columna)", () => {
    expect(() => verificarRolAsignable(ROL_INACTIVO)).toThrow(BadRequestException);
    expect(() => verificarRolAsignable(ROL_INACTIVO)).toThrow(/desactivado/);
    expect(() => verificarRolAsignable(ROL_ACTIVO)).not.toThrow();
    expect(() => verificarRolAsignable({ codigo: "X" })).not.toThrow();
  });

  function controlador(rol: any) {
    const prisma: any = {
      usuario: { findFirst: jest.fn().mockResolvedValue({ id: USUARIO_ID, tenantId: "t1", usuarioRoles: [] }) },
      rol: { findFirst: jest.fn().mockResolvedValue(rol) },
      unidad: { findFirst: jest.fn().mockResolvedValue({ id: LAB_ID, codigo: "LQC", activa: true }) },
      usuarioRol: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
    };
    // Administrador total: la delegación por departamento no interviene en esta prueba.
    const deleg: any = { usuarios: jest.fn().mockResolvedValue({ modo: "total", actorId: "admin" }) };
    return { c: new UsuariosController(prisma, deleg, {} as any, { invalidar: jest.fn() } as any), prisma };
  }
  const req = { user: { tenantId: "t1", sub: USUARIO_ID } };

  it("POST /usuarios/:id/asignaciones con un rol inactivo responde 400 y no crea nada", async () => {
    const { c, prisma } = controlador(ROL_INACTIVO);
    await expect(c.asignar(USUARIO_ID, { rolId: ROL_INACTIVO.id, unidadId: LAB_ID }, req)).rejects.toThrow(/desactivado/);
    expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
  });

  it("con un rol activo la asignación sigue su curso", async () => {
    const { c, prisma } = controlador(ROL_ACTIVO);
    const creada = {
      id: "a1", rol: { id: ROL_ACTIVO.id, codigo: "ANALISTA", nombre: "Analista", nivel: "OPERATIVO" }, unidad: { id: LAB_ID }, vigenteDesde: new Date(), vigenteHasta: null,
    };
    prisma.usuarioRol.create.mockResolvedValue(creada);
    prisma.usuarioRol.findUniqueOrThrow = jest.fn().mockResolvedValue(creada);
    prisma.$executeRawUnsafe = jest.fn().mockResolvedValue(1);
    (c as any).deleg.auditar = jest.fn().mockResolvedValue(undefined);
    const r = await c.asignar(USUARIO_ID, { rolId: ROL_ACTIVO.id, unidadId: LAB_ID }, req);
    expect(r.rol.codigo).toBe("ANALISTA");
    expect(prisma.usuarioRol.create).toHaveBeenCalledTimes(1);
  });
});

describe("roles 02-12 · desactivar un rol desde Administración › Roles", () => {
  function controlador(actual: any) {
    const tx: any = {
      usuarioRol: { findMany: jest.fn().mockResolvedValue([{ usuarioId: "u1" }, { usuarioId: "u1" }, { usuarioId: "u2" }]), updateMany: jest.fn() },
      usuario: { updateMany: jest.fn() },
      rol: { update: jest.fn().mockResolvedValue({ ...actual, activo: false, _count: { rolPermisos: 3, usuarioRoles: 3 } }) },
    };
    const prisma: any = {
      rol: { findFirst: jest.fn().mockResolvedValue(actual) },
      $transaction: jest.fn((fn: any) => fn(tx)),
    };
    return { c: new RolesController(prisma), tx };
  }
  const req = { user: { tenantId: "t1" } };

  it("cierra las asignaciones abiertas y obliga a recalcular los permisos de esas personas", async () => {
    const { c, tx } = controlador({ ...ROL_ACTIVO, codigo: "COBRANZA" });
    const r = await c.actualizar(ROL_ACTIVO.id, { activo: false }, req);
    expect(r.activo).toBe(false);
    expect(tx.usuarioRol.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { vigenteHasta: expect.any(Date) } }));
    expect(tx.usuario.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["u1", "u2"] } }, data: { tokenVersion: { increment: 1 } } });
  });

  it("los roles de administración y dirección no se desactivan", async () => {
    for (const codigo of ["SUPERADMIN", "ADMIN", "DIRECTOR"]) {
      const { c, tx } = controlador({ ...ROL_ACTIVO, codigo });
      await expect(c.actualizar(ROL_ACTIVO.id, { activo: false }, req)).rejects.toThrow(ForbiddenException);
      expect(tx.rol.update).not.toHaveBeenCalled();
    }
  });

  it("reactivar no toca las asignaciones", async () => {
    const { c, tx } = controlador({ ...ROL_INACTIVO });
    await c.actualizar(ROL_INACTIVO.id, { activo: true }, req);
    expect(tx.usuarioRol.updateMany).not.toHaveBeenCalled();
    expect(tx.rol.update).toHaveBeenCalled();
  });
});

/** Árbol tras el organigrama del 02-12-2026 (extracto). */
const N = (codigo: string, padreId: string | null, tipo: string, activa = true): NodoUnidad => ({
  id: codigo, padreId, codigo, nombre: codigo, tipo, activa,
});
const arbol = construirArbol([
  N("DIR", null, "DIRECCION"),
  N("DQO", "DIR", "DEPARTAMENTO"),
  N("SQU", "DQO", "SECCION", false),
  N("LQC", "DQO", "LABORATORIO"),
  N("LME", "DQO", "LABORATORIO"),
  N("DSA", "DIR", "DEPARTAMENTO"),
  N("SAYM", "DSA", "SECCION"),
  N("LRB", "SAYM", "LABORATORIO"),
  N("SEM", "DSA", "SECCION"),
  N("LEM", "SEM", "LABORATORIO"),
  N("LNF", "SEM", "LABORATORIO"),
  N("SAM", "SEM", "LABORATORIO"),
  N("LMT", "SAM", "LABORATORIO"),
  N("LMTE", "SAM", "LABORATORIO"),
  N("DCO", "DIR", "DEPARTAMENTO"),
  N("SVT", "DCO", "SECCION"),
]);

describe("roles 02-12 · Metrología con el LNF en Ensayos Mecánicos", () => {
  it("el ámbito SAM sigue incluyendo al LNF, pero no a LEM", () => {
    const a = resolverAmbito(arbol, definicionAmbito("SAM"))!;
    expect([...a.unidades].sort()).toEqual(["LMT", "LMTE", "LNF", "SAM"]);
  });
  it("una unidad de «incluye» que no existe no rompe el ámbito", () => {
    const a = resolverAmbito(arbol, { raiz: "SAM", incluye: ["NO_EXISTE"] })!;
    expect(a.unidades.has("LMT")).toBe(true);
  });
  it("el departamento de Metrología y del LNF sigue siendo Sistemas de Armas", () => {
    expect(unidadParaNivel(arbol, "LMT", "DEPARTAMENTO", null)?.codigo).toBe("DSA");
    expect(unidadParaNivel(arbol, "LNF", "DEPARTAMENTO", null)?.codigo).toBe("DSA");
  });
});

const rol = (codigo: string, nivel = "JEFATURA") => ({ id: codigo, codigo, nombre: codigo, nivel, alcance: "UNIDAD" });
const regla = (p: Partial<ReglaFirma> & { rolCodigo: string }): ReglaFirma => ({
  id: `${p.tipoDocumento}-${p.unidadId}-${p.orden}-${p.accion}`,
  tipoDocumento: p.tipoDocumento ?? "INFORME_ENSAYO",
  unidadId: p.unidadId ?? null,
  orden: p.orden ?? 1,
  accion: p.accion ?? "FIRMA",
  rolId: p.rolCodigo,
  nivelUnidad: p.nivelUnidad ?? "MISMA",
  unidadDestinoId: p.unidadDestinoId ?? null,
  obligatorio: true,
  activo: p.activo ?? true,
  rol: rol(p.rolCodigo, p.rolCodigo === "COMERCIAL" ? "OPERATIVO" : "JEFATURA"),
});

describe("roles 02-12 · matriz de firmas con el árbol nuevo", () => {
  it("sin secciones en el Químico, un paso de nivel SECCION no encuentra unidad (por eso el SQL desactiva el del LME)", () => {
    expect(unidadParaNivel(arbol, "LME", "SECCION", null)).toBeNull();
  });

  it("informe de ensayo del LME: con el paso APRUEBA inactivo, todos los pasos tienen unidad y firmante", () => {
    const reglas = [
      regla({ unidadId: "LME", orden: 1, accion: "FIRMA", rolCodigo: "JEFE_LAB" }),
      regla({ unidadId: "LME", orden: 2, accion: "APRUEBA", rolCodigo: "JEFE_SECCION", nivelUnidad: "SECCION", activo: false }),
      regla({ unidadId: "LME", orden: 3, accion: "OFICIALIZA", rolCodigo: "JEFE_DEPTO", nivelUnidad: "DEPARTAMENTO" }),
    ];
    const res = resolverFirmas({
      tipoDocumento: "INFORME_ENSAYO", unidadId: "LME", reglas, arbol,
      jefes: [{ unidadId: "LME", usuarioId: "j1", nombre: "PRUEBA Jefe LME", rol: "titular" }, { unidadId: "DQO", usuarioId: "j2", nombre: "PRUEBA Jefe DQO", rol: "titular" }],
      tenencias: [],
    });
    expect(res.pasos.map((p) => p.accion)).toEqual(["FIRMA", "OFICIALIZA"]);
    expect(res.pasos.every((p) => p.unidad && p.responsables.length && !p.advertencia)).toBe(true);
  });

  it("certificado de calibración del LNF: usa sus propias reglas (copiadas de SAM), no las de SAM ni ninguna", () => {
    const deSam = [
      regla({ tipoDocumento: "CERTIFICADO_CALIBRACION", unidadId: "SAM", orden: 1, accion: "ELABORA", rolCodigo: "METROLOGO" }),
      regla({ tipoDocumento: "CERTIFICADO_CALIBRACION", unidadId: "SAM", orden: 2, accion: "FIRMA", rolCodigo: "JEFE_LAB" }),
      regla({ tipoDocumento: "CERTIFICADO_CALIBRACION", unidadId: "SAM", orden: 3, accion: "FIRMA", rolCodigo: "JEFE_DEPTO", nivelUnidad: "DEPARTAMENTO" }),
    ];
    const sinCopia = resolverFirmas({ tipoDocumento: "CERTIFICADO_CALIBRACION", unidadId: "LNF", reglas: deSam, arbol, jefes: [], tenencias: [] });
    expect(sinCopia.origen).toBe("SIN_REGLAS");
    const copia = deSam.map((r) => ({ ...r, id: `${r.id}-lnf`, unidadId: "LNF" }));
    const res = resolverFirmas({
      tipoDocumento: "CERTIFICADO_CALIBRACION", unidadId: "LNF", reglas: [...deSam, ...copia], arbol,
      jefes: [{ unidadId: "LNF", usuarioId: "j1", nombre: "PRUEBA Jefe LNF", rol: "titular" }, { unidadId: "DSA", usuarioId: "j2", nombre: "PRUEBA Jefe DSA", rol: "titular" }],
      tenencias: [{ usuarioId: "m1", nombre: "PRUEBA Metrólogo", rolCodigo: "METROLOGO", unidadId: "LNF" }],
    });
    expect(res.unidadRegla?.codigo).toBe("LNF");
    expect(res.pasos.map((p) => p.unidad?.codigo)).toEqual(["LNF", "LNF", "DSA"]);
    expect(res.pasos.every((p) => p.responsables.length > 0)).toBe(true);
  });

  it("cotización: el Jefe de Ventas revisa entre la elaboración y la firma", () => {
    const reglas = [
      regla({ tipoDocumento: "COTIZACION", orden: 1, accion: "ELABORA", rolCodigo: "COMERCIAL", nivelUnidad: "FIJA", unidadDestinoId: "SVT" }),
      regla({ tipoDocumento: "COTIZACION", orden: 3, accion: "FIRMA", rolCodigo: "JEFE_DEPTO", nivelUnidad: "COMERCIAL" }),
      regla({ tipoDocumento: "COTIZACION", orden: 2, accion: "REVISA", rolCodigo: "JEFE_SECCION", nivelUnidad: "FIJA", unidadDestinoId: "SVT" }),
    ];
    const res = resolverFirmas({
      tipoDocumento: "COTIZACION", unidadId: "DCO", reglas, arbol,
      jefes: [{ unidadId: "SVT", usuarioId: "jv", nombre: "PRUEBA Jefe Ventas", rol: "titular" }, { unidadId: "DCO", usuarioId: "jd", nombre: "PRUEBA Jefe DCO", rol: "titular" }],
      tenencias: [{ usuarioId: "c1", nombre: "PRUEBA Comercial", rolCodigo: "COMERCIAL", unidadId: "SVT" }],
    });
    expect(res.pasos.map((p) => `${p.orden}:${p.accion}:${p.unidad?.codigo}`)).toEqual(["1:ELABORA:SVT", "2:REVISA:SVT", "3:FIRMA:DCO"]);
    expect(res.pasos[1].responsables.map((r) => r.usuarioId)).toEqual(["jv"]);
  });
});
