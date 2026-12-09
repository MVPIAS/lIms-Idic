/**
 * Pentest SAST-10 · certificados SAEC (evidencias de armas, Delegación Nº 11)
 * en el gestor documental: un perfil global con documento.ver (Comercial) NO
 * los lista ni los abre ni los descarga; el perito de la D11 con evidencia.ver sí.
 */
import { NotFoundException } from "@nestjs/common";
import { condicionSinSaec, resolverVeSaec, veCertificadosSaec } from "./gestor";
import { GestorDocumentalService } from "./gestor.service";

describe("SAST-10 · regla de visibilidad de certificados SAEC", () => {
  it("sin evidencia.ver no se ven, aunque el perfil sea global", () => {
    expect(veCertificadosSaec({ superadmin: false, permisos: ["documento.ver"], enAmbitoD11: true })).toBe(false);
  });
  it("con evidencia.ver hace falta además el ámbito D11", () => {
    expect(veCertificadosSaec({ superadmin: false, permisos: ["evidencia.ver"], enAmbitoD11: false })).toBe(false);
    expect(veCertificadosSaec({ superadmin: false, permisos: ["evidencia.ver"], enAmbitoD11: true })).toBe(true);
  });
  it("ámbito no evaluable (falta la unidad D11): falla cerrado", () => {
    expect(veCertificadosSaec({ superadmin: false, permisos: ["evidencia.ver"], enAmbitoD11: null })).toBe(false);
  });
  it("SUPERADMIN siempre", () => {
    expect(veCertificadosSaec({ superadmin: true, permisos: [], enAmbitoD11: null })).toBe(true);
  });
  it("resolverVeSaec solo consulta el ámbito D11 si tiene evidencia.ver", async () => {
    const alcance = { entraEnAmbito: jest.fn(async () => ({ entra: true })) };
    expect(await resolverVeSaec(alcance, { user: { roles: ["COMERCIAL"], permisos: ["documento.ver"] } })).toBe(false);
    expect(alcance.entraEnAmbito).not.toHaveBeenCalled();
    expect(await resolverVeSaec(alcance, { user: { roles: ["PERITO_SAEC"], permisos: ["evidencia.ver"] } })).toBe(true);
    expect(alcance.entraEnAmbito).toHaveBeenCalledWith(expect.anything(), "D11", "evidencia.ver");
  });
  it("condicionSinSaec deja el tipo como parámetro (nunca en el texto)", () => {
    const args: any[] = ["t1"];
    const sql = condicionSinSaec(args);
    expect(args[1]).toEqual(["CERT_SAEC"]);
    expect(sql).toContain("$2::text[]");
    expect(sql).not.toContain("'CERT_SAEC'");
  });
});

describe("SAST-10 · gestor documental con un usuario COMERCIAL (global)", () => {
  const docs = [
    { id: "doc-saec", carpeta_id: "raiz", ot_id: null, titulo: "PRUEBA certificado SAEC", tipo_documental: "CERT_SAEC", origen: "SISTEMA" },
    { id: "doc-inf", carpeta_id: "raiz", ot_id: null, titulo: "PRUEBA informe", tipo_documental: "INFORME", origen: "SISTEMA" },
  ];
  /** Simula la base: aplica la exclusión de tipos SAEC si la consulta la trae. */
  function servicio(entraD11: boolean) {
    const alcance: any = {
      filtroUnidades: jest.fn().mockResolvedValue(null), // perfil global
      entraEnAmbito: jest.fn().mockResolvedValue({ entra: entraD11, nombre: "Delegación Nº 11" }),
    };
    const svc = new GestorDocumentalService(alcance);
    (svc as any).prisma = {
      $queryRawUnsafe: jest.fn(async (sql: string, ...args: any[]) => {
        if (sql.includes("FROM doc_carpeta")) return [{ id: "raiz", padre_id: null, nombre: "Documentos", unidad_id: null, descripcion: null }];
        if (sql.includes("FROM doc_documento d")) {
          const m = /d\.tipo_documental = ANY\(\$(\d+)::text\[\]\)\)\)/.exec(sql);
          const excluidos: string[] = m ? args[Number(m[1]) - 1] : [];
          let filas = docs.filter((d) => !excluidos.includes(d.tipo_documental));
          if (sql.includes("d.id = $2::uuid")) filas = filas.filter((d) => d.id === args[1]);
          return filas.map((d) => ({ ...d, restringido: false, version_publicada: 1, creado_por: null }));
        }
        return [];
      }),
    };
    return svc;
  }
  const comercial = { user: { sub: "u-com", tenantId: "t1", roles: ["COMERCIAL"], permisos: ["documento.ver", "ot.ver"] } };
  const perito = { user: { sub: "u-per", tenantId: "t1", roles: ["PERITO_SAEC"], permisos: ["documento.ver", "evidencia.ver"] } };

  it("el listado (y la carpeta de la OT) no trae el certificado SAEC", async () => {
    const r = await servicio(false).listar(comercial, {});
    expect(r.map((d: any) => d.id)).toEqual(["doc-inf"]);
  });
  it("el buscador tampoco", async () => {
    const r = await servicio(false).buscar(comercial, { texto: "PRUEBA" });
    expect(r.data.map((d: any) => d.id)).toEqual(["doc-inf"]);
  });
  it("el detalle y la descarga responden 404", async () => {
    const svc = servicio(false);
    await expect(svc.ver(comercial, "doc-saec")).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.descargar(comercial, "doc-saec")).rejects.toBeInstanceOf(NotFoundException);
  });
  it("el perito de la D11 con evidencia.ver sí lo ve", async () => {
    const r = await servicio(true).listar(perito, {});
    expect(r.map((d: any) => d.id).sort()).toEqual(["doc-inf", "doc-saec"]);
  });
  it("evidencia.ver fuera de la D11 no basta", async () => {
    const r = await servicio(false).listar(perito, {});
    expect(r.map((d: any) => d.id)).toEqual(["doc-inf"]);
  });
});
