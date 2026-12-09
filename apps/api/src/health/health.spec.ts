import { saludDetalle, saludPublica } from "./health.module";

describe("/api/health (pentest INF-22/30)", () => {
  it("la respuesta pública solo lleva el estado", () => {
    const r = saludPublica(true);
    expect(r.codigo).toBe(200);
    expect(r.cuerpo).toEqual({ status: "ok" });
    expect(Object.keys(r.cuerpo)).toEqual(["status"]);
  });

  it("con la base caída responde 503 y degraded, sin detalle", () => {
    const r = saludPublica(false);
    expect(r.codigo).toBe(503);
    expect(r.cuerpo).toEqual({ status: "degraded" });
  });

  it("el detalle (con sesión y permiso) conserva base, zona y versión", () => {
    const d = saludDetalle(true, "America/Santiago");
    expect(d.status).toBe("ok");
    expect(d.services.database).toBe("ok");
    expect(d.zonaHoraria.sesionBd).toBe("America/Santiago");
    expect(d.version).toBeDefined();
    expect(saludDetalle(false, null).services.database).toBe("down");
  });
});
