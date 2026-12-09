/**
 * Revisión de la cotización por el Jefe de la Sección Ventas (paso REVISA de la
 * matriz COTIZACION, esquema IDIC 02-12-2026 · align_revision_cotizacion_0912.sql).
 * Reglas puras (circuito-cotizacion.ts) y servicio (circuito.service.ts) con la
 * BD y la matriz simuladas.
 */
import { ConflictException, ForbiddenException } from "@nestjs/common";
import {
  calcularRutaCotizacion,
  destinoEnvio,
  faltantesParaFirma,
  motivoNoEditable,
  motivoNoRevisa,
  reglaModificacion,
  type ConfigCircuito,
  type HechosCotizacion,
} from "./circuito-cotizacion";
import { CircuitoCotizacionService } from "./circuito.service";

const cfg: ConfigCircuito = { niveles: "lab", exigirConsulta: false, exigirFirma: true };
const cot = { codigo: "2026-00077", estado: "abierta", circuito: "r1", firmaEstado: null, lineas: 1 } as const;
const JV = { id: "u-jv", nombre: "Jefe Ventas PRUEBA" };
const A = { id: "u-a", nombre: "Comercial A PRUEBA" };

describe("Revisión de la cotización · reglas puras", () => {
  it("con revisores va a revisión; sin nadie asignado pasa directo a firma y lo deja dicho", () => {
    expect(destinoEnvio({ pasoConfigurado: true, revisores: [JV] })).toEqual({ firmaEstado: "revision", revisionResultado: null, sinRevisor: null });
    const sin = destinoEnvio({ pasoConfigurado: true, revisores: [] });
    expect(sin.firmaEstado).toBe("pendiente");
    expect(sin.revisionResultado).toBe("sin_revisor");
    expect(sin.sinRevisor).toMatch(/^Sin revisor asignado/);
    expect(destinoEnvio({ pasoConfigurado: false, revisores: [] }).sinRevisor).toMatch(/no tiene paso REVISA/);
  });

  it("revisa quien designa el paso REVISA, y solo mientras está en revisión", () => {
    const enRev = { ...cot, firmaEstado: "revision" as const };
    expect(motivoNoRevisa(enRev, [JV], JV.id)).toBeNull();
    expect(motivoNoRevisa(enRev, [JV], A.id)).toMatch(/Jefe de la Sección Ventas \(Jefe Ventas PRUEBA\)/);
    expect(motivoNoRevisa(enRev, [JV], null)).not.toBeNull();
    expect(motivoNoRevisa({ ...cot, firmaEstado: "pendiente" }, [JV], JV.id)).toMatch(/no está en revisión/);
  });

  it("EXCEPCIÓN: quien elaboró la cotización puede revisarla si la matriz también lo designa revisor", () => {
    const enRev = { ...cot, firmaEstado: "revision" as const };
    expect(motivoNoRevisa(enRev, [A], A.id, A.id)).toBeNull();
    // Y ser el elaborador no basta: debe estar designado.
    expect(motivoNoRevisa(enRev, [JV], A.id, A.id)).not.toBeNull();
  });

  it("en revisión no se edita ni se reenvía; el Jefe DCO no firma antes de la revisión", () => {
    expect(motivoNoEditable("revision")).toMatch(/en revisión del Jefe de la Sección Ventas/);
    expect(reglaModificacion({ estado: "abierta", circuito: "r1", firmaEstado: "revision" }, "motivo PRUEBA")).toEqual({ requiere: false, error: null });
    const enRev = { ...cot, firmaEstado: "revision" as const };
    expect(faltantesParaFirma(enRev, [], cfg, "enviar").join(" ")).toMatch(/en revisión/);
    expect(faltantesParaFirma(enRev, [], cfg, "firmar").join(" ")).toMatch(/aún está en revisión/);
    expect(faltantesParaFirma(enRev, [], cfg, "revisar")).toEqual([]);
    expect(faltantesParaFirma({ ...cot, firmaEstado: "pendiente" }, [], cfg, "revisar").join(" ")).toMatch(/no está en revisión/);
  });
});

describe("Revisión de la cotización · ruta y siguiente paso", () => {
  const base: HechosCotizacion = { ...cot, solicitudes: [], firmantes: [{ id: "j", nombre: "Jefe DCO PRUEBA" }], revision: { pasoConfigurado: true, revisores: [JV] } };

  it("la ruta suma la etapa de revisión entre el V°B° y la firma", () => {
    const r = calcularRutaCotizacion(base, cfg);
    expect(r.etapas.map((e) => e.clave)).toEqual(["elaboracion", "costeo", "vb", "revision", "firma", "envio", "aceptacion"]);
    expect(r.etapaActual).toBe("revision");
    expect(r.siguiente?.texto).toMatch(/enviar a revisión del Jefe de la Sección Ventas/);
    expect(r.siguiente?.leToca?.rol).toBe("Ejecutivo de Ventas");
  });

  it("en revisión le toca al Jefe de la Sección Ventas: «Revisar la cotización»", () => {
    const r = calcularRutaCotizacion({ ...base, firmaEstado: "revision" }, cfg);
    expect(r.etapas.find((e) => e.clave === "revision")).toMatchObject({ estado: "en_curso" });
    expect(r.siguiente?.leToca).toEqual({ rol: "Jefe de la Sección Ventas", unidad: "SVT", personas: ["Jefe Ventas PRUEBA"] });
    expect(r.siguiente?.accion).toMatchObject({ texto: "Revisar la cotización", pestana: "documento", permisos: ["cotizacion.revisar"], usuarios: ["u-jv"] });
  });

  it("aprobada pasa a la firma del Jefe DCO; devuelta en revisión vuelve al ejecutivo sin bloquear la firma", () => {
    const ap = calcularRutaCotizacion({ ...base, firmaEstado: "pendiente", revisionResultado: "aprobada", revisadaPor: "Jefe Ventas PRUEBA" }, cfg);
    expect(ap.etapas.find((e) => e.clave === "revision")).toMatchObject({ estado: "hecho", detalle: "Revisada por Jefe Ventas PRUEBA" });
    expect(ap.etapaActual).toBe("firma");
    const dev = calcularRutaCotizacion({ ...base, firmaEstado: "devuelta", devueltaEn: "revision", firmaDevueltaMotivo: "Falta plazo PRUEBA" }, cfg);
    expect(dev.etapas.find((e) => e.clave === "revision")).toMatchObject({ estado: "bloqueado", detalle: "Devuelta con observaciones: Falta plazo PRUEBA" });
    expect(dev.etapas.find((e) => e.clave === "firma")?.estado).toBe("pendiente");
    expect(dev.siguiente?.texto).toMatch(/volver a enviar a revisión/);
  });

  it("sin revisor asignado la etapa no aplica y la cotización sigue a firma", () => {
    const antes = calcularRutaCotizacion({ ...base, revision: { pasoConfigurado: true, revisores: [] } }, cfg);
    expect(antes.etapas.find((e) => e.clave === "revision")).toMatchObject({ estado: "no_aplica", detalle: expect.stringMatching(/Sin revisor asignado/) });
    expect(antes.etapaActual).toBe("firma");
    const despues = calcularRutaCotizacion({ ...base, revision: { pasoConfigurado: true, revisores: [] }, firmaEstado: "pendiente", revisionResultado: "sin_revisor" }, cfg);
    expect(despues.etapas.find((e) => e.clave === "revision")?.detalle).toMatch(/pasó directo a firma/);
    expect(despues.siguiente?.leToca?.rol).toBe("Jefe del Departamento Comercial");
  });

  it("devuelta por el Jefe DCO tras la revisión: la revisión queda hecha y la firma bloqueada", () => {
    const r = calcularRutaCotizacion({ ...base, firmaEstado: "devuelta", devueltaEn: "firma", revisionResultado: "aprobada", firmaDevueltaMotivo: "x" }, cfg);
    expect(r.etapas.find((e) => e.clave === "revision")?.estado).toBe("hecho");
    expect(r.etapas.find((e) => e.clave === "firma")?.estado).toBe("bloqueado");
    expect(r.siguiente?.texto).toMatch(/pasa de nuevo por la revisión/);
  });
});

/* ----------------------------------------------------------- servicio --- */

type Fila = Record<string, any>;

function montar(opts: { fila?: Fila; pasos?: any[]; version?: string | null; yo?: string; permisos?: string[] }) {
  const fila: Fila = {
    id: "c1", tenantId: "t1", codigo: "2026-00077", estado: "abierta", circuito: "r1", firmaEstado: null,
    firmaSolicitadaPor: null, ejecutivoId: A.id, revisionVersionId: null, lineas: 1, clienteId: "cl1", ...opts.fila,
  };
  const updates: { sql: string; args: unknown[] }[] = [];
  const eventos: { accion: string; comentario: unknown; detalle: unknown }[] = [];
  const prisma: any = {
    cotizacion: { findFirst: jest.fn(async () => ({ id: "c1", codigo: fila.codigo })) },
    $queryRawUnsafe: jest.fn(async (sql: string, ...args: unknown[]) => {
      if (/FROM cotizacion c\s+LEFT JOIN usuario fp/.test(sql)) return [{ ...fila }];
      if (/FROM parametro_sistema/.test(sql)) return [{ codigo: "exigir_consulta_laboratorio", valor: "no" }];
      if (/^\s*UPDATE cotizacion/.test(sql)) {
        updates.push({ sql, args });
        if (/firma_estado = 'revision' RETURNING/.test(sql) && fila.firmaEstado !== "revision") return [];
        return [{ id: "c1" }];
      }
      return [];
    }),
    $executeRawUnsafe: jest.fn(async (sql: string, ...args: unknown[]) => {
      if (/INSERT INTO cotizacion_evento/.test(sql)) eventos.push({ accion: args[3] as string, comentario: args[4], detalle: args[5] ? JSON.parse(args[5] as string) : null });
      else updates.push({ sql, args });
      return 1;
    }),
  };
  const alcance: any = {
    arbol: jest.fn(async () => ({ porCodigo: new Map([["DCO", { id: "dco" }]]) })),
    filtroUnidades: jest.fn(async () => null),
  };
  const pasos = opts.pasos ?? [
    { accion: "ELABORA", responsables: [] },
    { accion: "REVISA", responsables: [{ usuarioId: JV.id, nombre: JV.nombre, via: "titular" }] },
    { accion: "FIRMA", responsables: [{ usuarioId: "u-dco", nombre: "Jefe DCO PRUEBA", via: "titular" }] },
  ];
  const matriz: any = {
    resolver: jest.fn(async () => ({ pasos, unidadRegla: null, origen: "DEFECTO" })),
    reglasDeVersion: jest.fn(async () => [{ id: "v1:1" }]),
    versionVigente: jest.fn(async () => (opts.version === undefined ? "ver-1" : opts.version)),
  };
  const svc = new CircuitoCotizacionService(prisma, alcance, matriz, {} as any, {} as any);
  const req = { user: { sub: opts.yo ?? A.id, tenantId: "t1", roles: [], permisos: opts.permisos ?? ["cotizacion.crear", "cotizacion.revisar", "cotizacion.ver"] } };
  return { svc, req, updates, eventos, matriz, fila };
}

describe("Revisión de la cotización · servicio", () => {
  it("enviar: va a revisión del Jefe de la Sección Ventas y fija la versión de la matriz", async () => {
    const m = montar({});
    const r = await m.svc.enviarAFirma(m.req, "c1");
    expect(r.mensaje).toMatch(/enviada a revisión de Jefe Ventas PRUEBA/);
    const u = m.updates.find((x) => /SET firma_estado = \$3/.test(x.sql))!;
    expect(u.args.slice(2)).toEqual(["revision", null, "ver-1"]);
    expect(m.eventos.map((e) => e.accion)).toEqual(["enviada_a_revision"]);
  });

  it("enviar sin revisor asignado: pasa directo a firma y la bitácora dice «sin revisor asignado»", async () => {
    const m = montar({ pasos: [{ accion: "REVISA", responsables: [] }, { accion: "FIRMA", responsables: [{ usuarioId: "u-dco", nombre: "Jefe DCO PRUEBA" }] }] });
    const r = await m.svc.enviarAFirma(m.req, "c1");
    expect(r.mensaje).toMatch(/sin revisor asignado/);
    const u = m.updates.find((x) => /SET firma_estado = \$3/.test(x.sql))!;
    expect(u.args.slice(2)).toEqual(["pendiente", "sin_revisor", null]);
    expect(m.eventos.map((e) => e.accion)).toEqual(["revision_sin_revisor", "enviada_a_firma"]);
    expect(String(m.eventos[0].comentario)).toMatch(/^Sin revisor asignado/);
  });

  it("aprobar: el revisor designado la pasa a firma, con bitácora", async () => {
    const m = montar({ fila: { firmaEstado: "revision", revisionVersionId: "ver-1" }, yo: JV.id });
    const r = await m.svc.aprobarRevision(m.req, "c1", "Conforme PRUEBA");
    expect(r.mensaje).toMatch(/Revisión aprobada.*Jefe DCO PRUEBA/);
    // Mientras está en revisión se resuelve con la versión del envío.
    expect(m.matriz.reglasDeVersion).toHaveBeenCalledWith("ver-1");
    expect(m.updates.some((x) => /revision_resultado = 'aprobada'/.test(x.sql))).toBe(true);
    expect(m.eventos.map((e) => e.accion)).toEqual(["revision_aprobada", "enviada_a_firma"]);
    expect(m.eventos[0]).toMatchObject({ comentario: "Conforme PRUEBA", detalle: { autoRevision: false } });
  });

  it("aprobar: quien elaboró y también es revisor designado puede revisar (queda marcado en la bitácora)", async () => {
    const pasos = [{ accion: "REVISA", responsables: [{ usuarioId: A.id, nombre: A.nombre }] }, { accion: "FIRMA", responsables: [{ usuarioId: "u-dco", nombre: "Jefe DCO PRUEBA" }] }];
    const m = montar({ fila: { firmaEstado: "revision", firmaSolicitadaPor: A.id }, pasos, yo: A.id });
    await m.svc.aprobarRevision(m.req, "c1", null);
    expect(m.eventos[0]).toMatchObject({ accion: "revision_aprobada", detalle: { autoRevision: true } });
  });

  it("aprobar: quien no está designado recibe 403; fuera de revisión, 409", async () => {
    const m = montar({ fila: { firmaEstado: "revision" }, yo: "u-otro" });
    await expect(m.svc.aprobarRevision(m.req, "c1", null)).rejects.toBeInstanceOf(ForbiddenException);
    const n = montar({ fila: { firmaEstado: "pendiente" }, yo: JV.id });
    await expect(n.svc.aprobarRevision(n.req, "c1", null)).rejects.toBeInstanceOf(ConflictException);
  });

  it("devolver: vuelve al ejecutivo con observaciones (devuelta en revisión)", async () => {
    const m = montar({ fila: { firmaEstado: "revision" }, yo: JV.id });
    const r = await m.svc.devolverRevision(m.req, "c1", "Corregir plazo PRUEBA");
    expect(r.mensaje).toMatch(/devuelta al ejecutivo con observaciones/);
    const u = m.updates.find((x) => /devuelta_en = 'revision'/.test(x.sql))!;
    expect(u.args).toEqual(["c1", "Corregir plazo PRUEBA"]);
    expect(m.eventos).toEqual([{ accion: "revision_devuelta", comentario: "Corregir plazo PRUEBA", detalle: null }]);
  });
});
