/**
 * Pentest SAST-11 · facturas, pagos y notas de crédito con alcance por unidad.
 * Finanzas (global) ve todo; un jefe de departamento con factura.ver solo las
 * facturas de las unidades de su alcance (por la OT o el centro de costo).
 */
import { NotFoundException } from "@nestjs/common";
import { AlcanceFacturaService, sqlUnidadFactura } from "./alcance-factura";
import { FacturaController, NotaCreditoController, PagoController } from "./facturacion.module";
import { ExportacionFacturaController } from "./exportacion-factura.controller";

// Facturas PRUEBA: una de una OT del LQC, otra de una cotización con centro de costo del LMB.
const UNIDAD_FACTURA: Record<string, string> = { "fac-lqc": "U-LQC", "fac-lmb": "U-LMB" };

function alcanceFactura(unidades: string[] | null) {
  const prisma: any = {
    $queryRawUnsafe: jest.fn(async (sql: string, ...args: any[]) => {
      if (sql.includes("f.id = $1::uuid")) {
        const [id, us] = args;
        return us.includes(UNIDAD_FACTURA[id]) ? [{ id }] : [];
      }
      const us: string[] = args[1];
      return Object.entries(UNIDAD_FACTURA)
        .filter(([, u]) => us.includes(u))
        .map(([id]) => ({ id }));
    }),
  };
  const alcance: any = { filtroUnidades: jest.fn().mockResolvedValue(unidades) };
  return { svc: new AlcanceFacturaService(prisma, alcance), prisma, alcance };
}

const jefeLqc = { user: { sub: "jefe", tenantId: "t1", roles: ["JEFE_DEPTO"], permisos: ["factura.ver"] } };
const finanzas = { user: { sub: "fin", tenantId: "t1", roles: ["FINANZAS"], permisos: ["factura.ver", "factura.emitir", "factura.cobrar"] } };

describe("SAST-11 · AlcanceFacturaService", () => {
  it("la unidad de la factura sale de la OT y, si no, del centro de costo (factura o cotización)", () => {
    const sql = sqlUnidadFactura("f");
    expect(sql).toContain("o.unidad_principal");
    expect(sql).toContain("cc.unidad_id");
    expect(sql).toContain("cot.centro_costo_id");
  });
  it("perfil global: sin filtro", async () => {
    const { svc, prisma } = alcanceFactura(null);
    expect(await svc.whereFactura(finanzas)).toEqual({});
    await expect(svc.exigir(finanzas, "fac-lmb")).resolves.toBeUndefined();
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });
  it("jefe del LQC: solo las facturas de su unidad", async () => {
    const { svc, alcance } = alcanceFactura(["U-LQC"]);
    expect(await svc.whereFactura(jefeLqc)).toEqual({ id: { in: ["fac-lqc"] } });
    expect(await svc.wherePorFactura(jefeLqc)).toEqual({ facturaId: { in: ["fac-lqc"] } });
    expect(alcance.filtroUnidades).toHaveBeenCalledWith(jefeLqc, "factura.ver");
    await expect(svc.exigir(jefeLqc, "fac-lqc")).resolves.toBeUndefined();
    await expect(svc.exigir(jefeLqc, "fac-lmb")).rejects.toBeInstanceOf(NotFoundException);
  });
  it("alcance vacío: nada", async () => {
    const { svc } = alcanceFactura([]);
    expect(await svc.whereFactura(jefeLqc)).toEqual({ id: { in: [] } });
    await expect(svc.exigir(jefeLqc, "fac-lqc")).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe("SAST-11 · controladores de facturación", () => {
  it("GET /facturas pasa el filtro de alcance al listado", async () => {
    const { svc: af } = alcanceFactura(["U-LQC"]);
    const facturas: any = { listarFinanzas: jest.fn(async () => ({ data: [] })) };
    await new FacturaController(facturas, af).listar("1", "20", undefined, jefeLqc);
    expect(facturas.listarFinanzas).toHaveBeenCalledWith(expect.anything(), "t1", { id: { in: ["fac-lqc"] } });
  });
  it("GET /facturas/:id de otro departamento: 404 sin leerla", async () => {
    const { svc: af } = alcanceFactura(["U-LQC"]);
    const facturas: any = { detalle: jest.fn() };
    await expect(new FacturaController(facturas, af).detalle("fac-lmb", jefeLqc)).rejects.toBeInstanceOf(NotFoundException);
    expect(facturas.detalle).not.toHaveBeenCalled();
  });
  it("GET /pagos y /notas-credito filtran por la factura", async () => {
    const { svc: af } = alcanceFactura(["U-LQC"]);
    const pagos: any = { listar: jest.fn(async () => ({ data: [] })) };
    const notas: any = { listar: jest.fn(async () => ({ data: [] })) };
    await new PagoController(pagos, af).listar("1", "20", undefined, jefeLqc);
    await new NotaCreditoController(notas, af).listar("1", "20", undefined, jefeLqc);
    expect(pagos.listar.mock.calls[0][0].where).toEqual({ facturaId: { in: ["fac-lqc"] } });
    expect(notas.listar.mock.calls[0][0].where).toEqual({ facturaId: { in: ["fac-lqc"] } });
  });
  it("detalle de un pago de una factura ajena: 404", async () => {
    const { svc: af } = alcanceFactura(["U-LQC"]);
    const pagos: any = { detalle: jest.fn(async () => ({ id: "p1", facturaId: "fac-lmb" })) };
    await expect(new PagoController(pagos, af).detalle("p1", jefeLqc)).rejects.toBeInstanceOf(NotFoundException);
  });
  it("exportación en lote: el jefe exporta con sus unidades; Finanzas sin filtro", async () => {
    const exp: any = { exportarLote: jest.fn(async () => ({})) };
    const res: any = { setHeader: jest.fn(), end: jest.fn() };
    await new ExportacionFacturaController(exp, alcanceFactura(["U-LQC"]).svc).lote("2026-01-01", "2026-01-31", undefined, jefeLqc, res);
    expect(exp.exportarLote.mock.calls[0][2]).toEqual(["U-LQC"]);
    await new ExportacionFacturaController(exp, alcanceFactura(null).svc).lote("2026-01-01", "2026-01-31", undefined, finanzas, res);
    expect(exp.exportarLote.mock.calls[1][2]).toBeNull();
  });
  it("documento de cobro de una factura ajena: 404", async () => {
    const exp: any = { datos: jest.fn() };
    const res: any = { setHeader: jest.fn(), end: jest.fn() };
    await expect(new ExportacionFacturaController(exp, alcanceFactura(["U-LQC"]).svc).pdf("fac-lmb", jefeLqc, res)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(exp.datos).not.toHaveBeenCalled();
  });
});
