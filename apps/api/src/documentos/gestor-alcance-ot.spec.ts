/**
 * Gestor documental · fuga de alcance (revisión 02-12-2026, defecto 7): un
 * documento vinculado a una OT del laboratorio X, guardado en una carpeta sin
 * unidad, solo lo ve quien tiene la unidad de la OT en su alcance.
 */
import { condicionOtEnAlcance } from "./gestor";
import { GestorDocumentalService } from "./gestor.service";

describe("gestor documental · documento vinculado a una OT (alcance)", () => {
  it("alcance global: sin condición extra", () => {
    const args: any[] = ["t1"];
    expect(condicionOtEnAlcance(null, args)).toBe("");
    expect(args).toEqual(["t1"]);
  });

  it("alcance acotado: exige la unidad de la OT (y la de la OT de la muestra) en sus unidades", () => {
    const args: any[] = ["t1", ["c1"]];
    const sql = condicionOtEnAlcance(["U-LPN"], args);
    expect(args[2]).toEqual(["U-LPN"]);
    expect(sql).toContain("d.ot_id IS NULL OR EXISTS");
    expect(sql).toContain("o.unidad_principal = ANY($3::uuid[])");
    expect(sql).toContain("d.muestra_id IS NULL OR EXISTS");
  });

  /**
   * Simulación mínima de la base: carpeta raíz SIN unidad con dos documentos,
   * uno vinculado a una OT del LQC y otro a una OT del LPN. Evalúa la condición
   * que arma el servicio sobre esas filas (solo la parte de alcance de la OT).
   */
  function servicio(unidades: string[] | null) {
    const alcance: any = { filtroUnidades: jest.fn().mockResolvedValue(unidades) };
    const svc = new GestorDocumentalService(alcance);
    const docs = [
      { id: "doc-lqc", carpeta_id: "raiz", ot_id: "ot-lqc", titulo: "PRUEBA informe LQC" },
      { id: "doc-lpn", carpeta_id: "raiz", ot_id: "ot-lpn", titulo: "PRUEBA informe LPN" },
      { id: "doc-libre", carpeta_id: "raiz", ot_id: null, titulo: "PRUEBA procedimiento" },
    ];
    const unidadOt: Record<string, string> = { "ot-lqc": "U-LQC", "ot-lpn": "U-LPN" };
    const consultas: string[] = [];
    (svc as any).prisma = {
      $queryRawUnsafe: jest.fn(async (sql: string, ...args: any[]) => {
        consultas.push(sql);
        if (sql.includes("FROM doc_carpeta")) return [{ id: "raiz", padre_id: null, nombre: "Laboratorios", unidad_id: null, descripcion: null }];
        if (sql.includes("FROM doc_documento d") && sql.includes("ORDER BY d.titulo")) {
          // Busca el parámetro uuid[] de la condición de la OT (el que sigue a la lista de carpetas).
          const m = /o\.unidad_principal = ANY\(\$(\d+)::uuid\[\]\)/.exec(sql);
          const permitidas: string[] | null = m ? args[Number(m[1]) - 1] : null;
          return docs
            .filter((d) => !permitidas || !d.ot_id || permitidas.includes(unidadOt[d.ot_id]))
            .map((d) => ({ ...d, restringido: false, version_publicada: 1 }));
        }
        return [];
      }),
    };
    return { svc, consultas };
  }
  const req = { user: { sub: "u1", tenantId: "t1", roles: ["ANALISTA"], permisos: ["documento.ver"] } };

  it("un analista del LPN no ve el documento de la OT del LQC aunque la carpeta no tenga unidad", async () => {
    const { svc } = servicio(["U-LPN"]);
    const ids = (await svc.listar(req, {})).map((d: any) => d.id).sort();
    expect(ids).toEqual(["doc-libre", "doc-lpn"]);
  });

  it("un perfil global los ve todos", async () => {
    const { svc } = servicio(null);
    const ids = (await svc.listar(req, {})).map((d: any) => d.id).sort();
    expect(ids).toEqual(["doc-libre", "doc-lpn", "doc-lqc"]);
  });

  it("el detalle y la descarga usan la misma condición (404 para el de otra unidad)", async () => {
    const { svc, consultas } = servicio(["U-LPN"]);
    await expect(svc.ver(req, "00000000-0000-0000-0000-0000000000aa")).rejects.toThrow("Documento no encontrado.");
    expect(consultas.some((c) => c.includes("SELECT d.* FROM doc_documento d") && c.includes("o.unidad_principal = ANY("))).toBe(true);
  });
});
