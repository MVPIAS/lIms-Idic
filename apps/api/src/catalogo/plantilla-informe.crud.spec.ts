import { BadRequestException } from "@nestjs/common";
import { PlantillaCreate, PlantillaInformeService, motivoEdicionNoPermitida, whereEstado } from "./plantilla-informe.crud";

describe("Plantillas de informe · desactivar en vez de borrar", () => {
  it("el listado por defecto muestra solo las activas; el filtro «inactivas» las desactivadas", () => {
    expect(whereEstado(undefined)).toEqual({ activo: true });
    expect(whereEstado("inactivas")).toEqual({ activo: false });
    expect(whereEstado("todas")).toEqual({});
    expect(whereEstado("cualquier")).toEqual({ activo: true });
  });

  it("desde la pantalla no se crea una plantilla de cotización ni de documento del sistema", () => {
    expect(PlantillaCreate.safeParse({ repid: "X", nombre: "PRUEBA", tipo: "COTIZACION" }).success).toBe(false);
    expect(PlantillaCreate.safeParse({ repid: "X", nombre: "PRUEBA", tipo: "DOCUMENTO_SISTEMA" }).success).toBe(false);
    expect(PlantillaCreate.safeParse({ repid: "X", nombre: "PRUEBA", tipo: "IVC" }).success).toBe(true);
  });

  it("la cotización y los documentos del sistema se renombran pero conservan tipo y REPID", () => {
    const cot = { tipo: "COTIZACION", repid: "DCO-FORM04" };
    expect(motivoEdicionNoPermitida(cot, { tipo: "COTIZACION", repid: "DCO-FORM04" })).toBeNull();
    expect(motivoEdicionNoPermitida(cot, { tipo: "IVC" })).toMatch(/conserva su tipo/);
    expect(motivoEdicionNoPermitida({ tipo: "DOCUMENTO_SISTEMA", repid: "SIS-OFICIO" }, { repid: "OTRO" })).toMatch(/conservan su tipo/);
    expect(motivoEdicionNoPermitida({ tipo: "IVC", repid: "A" }, { tipo: "COTIZACION" })).toMatch(/Tipo no admitido/);
    expect(motivoEdicionNoPermitida({ tipo: "IVC", repid: "A" }, { tipo: "BOLETIN", repid: "B" })).toBeNull();
  });

  function servicio(fila: any) {
    const sql: string[] = [];
    const prisma: any = {
      plantillaInforme: {
        findFirst: jest.fn(async () => fila),
        update: jest.fn(async ({ data }: any) => Object.assign(fila, data)),
        delete: jest.fn(async () => {
          throw new Error("no debe borrar");
        }),
      },
      $executeRawUnsafe: jest.fn(async (q: string, ...p: unknown[]) => {
        sql.push(`${q} ${JSON.stringify(p)}`);
        return 1;
      }),
    };
    return { svc: new PlantillaInformeService(prisma), prisma, sql };
  }
  const req = { user: { tenantId: "00000000-0000-0000-0000-000000000001", sub: "00000000-0000-0000-0000-0000000000aa", username: "prueba" } };

  it("«Eliminar» desactiva, no borra, y deja la acción en auditoría", async () => {
    const fila = { id: "p1", repid: "PRUEBA-1", nombre: "PRUEBA", activo: true, tenantId: req.user.tenantId };
    const { svc, prisma, sql } = servicio(fila);
    const r = await svc.cambiarActivo("p1", false, req);
    expect(r.activo).toBe(false);
    expect(prisma.plantillaInforme.delete).not.toHaveBeenCalled();
    expect(prisma.plantillaInforme.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { activo: false } });
    expect(sql.join("\n")).toMatch(/INSERT INTO audit_log[\s\S]*"desactivar"/);
    await expect(svc.cambiarActivo("p1", false, req)).rejects.toThrow(/ya está desactivada/);
    const re = await svc.cambiarActivo("p1", true, req);
    expect(re.activo).toBe(true);
    expect(sql.join("\n")).toMatch(/"reactivar"/);
  });

  it("al editar la cotización con su mismo tipo se guarda el nombre; cambiar su REPID se rechaza", async () => {
    const fila = { id: "c1", repid: "DCO-FORM04", nombre: "Cotización", tipo: "COTIZACION", activo: true, tenantId: req.user.tenantId };
    const { svc, prisma } = servicio(fila);
    await svc.actualizarSeguro("c1", { tipo: "COTIZACION", repid: "DCO-FORM04", nombre: "Cotización PRUEBA", activo: false }, req.user.tenantId);
    expect(prisma.plantillaInforme.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: expect.objectContaining({ nombre: "Cotización PRUEBA" }) });
    expect(prisma.plantillaInforme.update.mock.calls[0][0].data.activo).toBeUndefined();
    expect(prisma.plantillaInforme.update.mock.calls[0][0].data.tipo).toBeUndefined();
    await expect(svc.actualizarSeguro("c1", { repid: "OTRO" }, req.user.tenantId)).rejects.toBeInstanceOf(BadRequestException);
  });
});
