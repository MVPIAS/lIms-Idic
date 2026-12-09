/**
 * Pentest SAST-12 · GET /personas/:id solo devuelve usuario y unidades a quien
 * administra personas o firmas; al resto, nombre, cargo y grado.
 */
import { PersonasController } from "./usuarios-personas.controller";

const FILA = {
  id: "00000000-0000-0000-0000-000000000001",
  nombre_completo: "Persona PRUEBA",
  username: "persona.prueba",
  cargo: "Analista",
  grado: null,
  activo: true,
  unidades: [{ codigo: "LQC", nombre: "Laboratorio PRUEBA" }],
};

function controlador() {
  const prisma = { $queryRawUnsafe: jest.fn(async () => [FILA]) } as any;
  return new PersonasController(prisma, {} as any);
}

describe("SAST-12 · detalle de persona", () => {
  it("un usuario corriente no recibe el nombre de usuario ni las unidades", async () => {
    const r: any = await controlador().detalle(FILA.id, { user: { tenantId: "t", roles: ["ANALISTA"], permisos: ["ot.ver"] } });
    expect(r).toEqual({ id: FILA.id, nombreCompleto: "Persona PRUEBA", nombre: "Persona PRUEBA", cargo: "Analista", grado: null, activo: true });
    expect(r.username).toBeUndefined();
    expect(r.unidades).toBeUndefined();
  });

  it.each([["admin.usuarios"], ["admin.usuarios.departamento"], ["admin.firmas"], ["admin.firmas.departamento"]])(
    "con %s recibe el detalle completo",
    async (permiso) => {
      const r: any = await controlador().detalle(FILA.id, { user: { tenantId: "t", roles: [], permisos: [permiso] } });
      expect(r.username).toBe("persona.prueba");
      expect(r.unidades).toHaveLength(1);
    },
  );

  it("SUPERADMIN recibe el detalle completo", async () => {
    const r: any = await controlador().detalle(FILA.id, { user: { tenantId: "t", roles: ["SUPERADMIN"], permisos: [] } });
    expect(r.username).toBe("persona.prueba");
  });
});
