import { idsDeOt, sqlIdsDeOt } from "./ids-de-ot";
import { whereAuditoria } from "./filtro-auditoria";

describe("bitácora por código de OT", () => {
  it("reúne los ids de lo que cuelga de la OT", async () => {
    const db = { $queryRawUnsafe: jest.fn(async () => [{ id: "a" }, { id: "b" }]) };
    expect(await idsDeOt(db as any, " OT-2026-PRUEBA ", "t")).toEqual(["a", "b"]);
    expect((db.$queryRawUnsafe.mock.calls[0] as any[]).slice(1)).toEqual(["OT-2026-PRUEBA", "t"]);
  });
  it("un texto corto no consulta nada", async () => {
    const db = { $queryRawUnsafe: jest.fn() };
    expect(await idsDeOt(db as any, "OT", "t")).toEqual([]);
    expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
  });
  it("incluye muestras, ensayos, custodia, alícuotas y controles", () => {
    const q = sqlIdsDeOt();
    for (const t of ["FROM muestra ", "FROM resultado ", "muestra_custodia", "alicuota_movimiento", "qc_control", "certificado"]) expect(q).toContain(t);
  });
  it("el filtro suma los ids al código y conserva el alcance", () => {
    expect(whereAuditoria({ entidadCodigo: "OT-1", entidadIds: ["a"] }, "t", ["u"])).toEqual({
      AND: [
        { tenantId: "t" },
        { OR: [{ entidadCodigo: { contains: "OT-1", mode: "insensitive" } }, { entidadId: { in: ["a"] } }] },
        { usuarioId: { in: ["u"] } },
      ],
    });
  });
});
