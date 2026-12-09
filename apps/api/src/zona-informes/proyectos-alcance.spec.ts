/**
 * Pentest SAST-13 · el filtro «Proyecto» de la Zona de informes respeta la
 * unidad del perfil y el tenant.
 */
import { INFORMES, filtrosDe } from "./catalogo";
import { SQL_PROYECTOS_ZONA, ZonaInformesController } from "./zona-informes.module";

describe("SAST-13 · proyectos de la Zona de informes", () => {
  const def = INFORMES.find((d) => filtrosDe(d).includes("proyecto"))!;

  it("la consulta filtra por tenant y, si hay unidades, por OT de esas unidades", () => {
    expect(SQL_PROYECTOS_ZONA).toContain("p.tenant_id = $1::uuid");
    expect(SQL_PROYECTOS_ZONA).toContain("$2::uuid[] IS NULL OR EXISTS");
    expect(SQL_PROYECTOS_ZONA).toContain("o.unidad_principal = ANY($2::uuid[])");
  });

  it("pasa las unidades del alcance (con el permiso del informe) a la consulta", async () => {
    expect(def).toBeDefined();
    const prisma = { $queryRawUnsafe: jest.fn(async () => []) } as any;
    const alcance = { filtroUnidades: jest.fn(async () => ["u-lqc"]) } as any;
    const req = { user: { tenantId: "t-1", roles: [], permisos: [def.permiso] } };
    await new ZonaInformesController(prisma, alcance).proyectos(req, def.clave);
    expect(alcance.filtroUnidades).toHaveBeenCalledWith(req, def.permiso);
    expect(prisma.$queryRawUnsafe).toHaveBeenCalledWith(SQL_PROYECTOS_ZONA, "t-1", ["u-lqc"]);
  });
});
