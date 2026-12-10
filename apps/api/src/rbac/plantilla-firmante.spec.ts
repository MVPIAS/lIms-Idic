import { construirArbol, type NodoUnidad } from "./alcance";
import { FirmasMatrizService, puedeFirmar } from "./firmas-matriz.controller";

/**
 * Un usuario plantilla (align_usuarios_plantilla_1012.sql) tiene un rol en una
 * unidad representativa, pero NUNCA figura como firmante: ni en el resolver de
 * la matriz de firmas ni para tapar un «paso sin firmante». Datos de PRUEBA.
 */
const N = (id: string, padreId: string | null, tipo: string): NodoUnidad => ({ id, padreId, codigo: id, nombre: `Unidad ${id}`, tipo, activa: true });
const ARBOL = construirArbol([N("DIR", null, "DIRECCION"), N("DQO", "DIR", "DEPARTAMENTO"), N("LQC", "DQO", "LABORATORIO")]);
const JEFE_LAB = { id: "r-jl", codigo: "JEFE_LAB", nombre: "Jefe de Laboratorio", nivel: "JEFATURA", alcance: "UNIDAD", aliasDe: null };
const REGLA = {
  id: "ff-1", tipoDocumento: "INFORME_ENSAYO", unidadId: null, orden: 1, accion: "FIRMA", rolId: JEFE_LAB.id, nivelUnidad: "MISMA",
  unidadDestinoId: null, obligatorio: true, activo: true, descripcion: null, rolAlternativoId: null, rol: JEFE_LAB,
};
const tenencia = (usuarioId: string, nombre: string, usuario: Record<string, any>) => ({
  usuarioId, unidadId: "LQC", vigenteDesde: new Date(0), vigenteHasta: null, usuario: { nombreCompleto: nombre, ...usuario }, rol: { codigo: "JEFE_LAB", aliasDe: null },
});

function montar(tenencias: any[], jefes: any[] = []) {
  const prisma = {
    flujoFirma: { findMany: jest.fn(async () => [REGLA]) },
    unidadJefe: { findMany: jest.fn(async () => jefes) },
    // La base simulada devuelve TODO (como si el filtro de la consulta no existiera):
    // así se comprueba también la segunda barrera, el filtro en memoria.
    usuarioRol: { findMany: jest.fn(async () => tenencias) },
    rol: { findMany: jest.fn(async () => []) },
    $queryRawUnsafe: jest.fn(async () => []),
  };
  const alcance = { arbol: jest.fn(async () => ARBOL) };
  return { svc: new FirmasMatrizService(prisma as any, alcance as any), prisma };
}

describe("Usuarios plantilla · nunca firman", () => {
  it("puedeFirmar: activa, no borrada y no plantilla", () => {
    expect(puedeFirmar({ estado: "activo", esPlantilla: false })).toBe(true);
    expect(puedeFirmar({ estado: "plantilla", esPlantilla: true })).toBe(false);
    expect(puedeFirmar({ estado: "activo", esPlantilla: true })).toBe(false);
    expect(puedeFirmar({ estado: "inactivo", esPlantilla: false })).toBe(false);
  });

  it("el resolver no nombra a la plantilla Jefe de Laboratorio · LQC; sí a la persona real", async () => {
    const { svc, prisma } = montar([
      tenencia("u-plantilla", "PLANTILLA · Jefe de Laboratorio", { estado: "plantilla", esPlantilla: true }),
      tenencia("u-real", "Jefa LQC PRUEBA", { estado: "activo", esPlantilla: false }),
    ]);
    const r = await svc.resolver("INFORME_ENSAYO", "LQC");
    const ids = r.pasos.flatMap((p) => p.responsables.map((x) => x.usuarioId));
    expect(ids).toEqual(["u-real"]);
    // La consulta ya pide solo personas activas y no plantilla.
    expect((prisma.usuarioRol.findMany.mock.calls as any[][])[0][0].where.usuario).toMatchObject({ estado: "activo", esPlantilla: false });
  });

  it("una jefatura (titular) puesta por error a una plantilla tampoco firma", async () => {
    const { svc } = montar([], [{ unidadId: "LQC", usuarioId: "u-plantilla", rol: "titular", usuario: { nombreCompleto: "PLANTILLA", estado: "activo", deletedAt: null, esPlantilla: true } }]);
    const r = await svc.resolver("INFORME_ENSAYO", "LQC");
    expect(r.pasos.flatMap((p) => p.responsables)).toEqual([]);
  });

  it("si solo la plantilla tiene el rol, el paso sale como «sin firmante» (no la cuenta como firmante)", async () => {
    const { svc } = montar([tenencia("u-plantilla", "PLANTILLA · Jefe de Laboratorio", { estado: "plantilla", esPlantilla: true })]);
    const r = await svc.resolver("INFORME_ENSAYO", "LQC");
    expect(r.pasos[0].responsables).toEqual([]);
    expect(r.pasos[0].advertencia).toBeTruthy();
  });
});
