/**
 * Rol «Jefe de Ventas» (align_jefe_ventas_1012.sql, decisión del 10-12-2026).
 * Matriz COTIZACION tal como la deja el SQL: el paso REVISA (FIJA en SVT) lo
 * resuelve el rol JEFE_VENTAS en SVT (y, por ser jefatura, la jefatura titular o
 * subrogante de SVT); el Jefe de Sección asignado en SVT es el alternativo. Sin
 * nadie, la cotización pasa directo a firma del Jefe DCO y el aviso de la
 * matriz no lo cuenta como bloqueo.
 */
import { NodoUnidad, construirArbol, perfilDe } from "./alcance";
import { resolverFirmas, type JefeUnidad, type ReglaFirma, type TenenciaRol } from "./firmas-resolver";
import { pasosOpcionalesSinFirmante, pasosSinFirmante } from "./firmas-sin-firmante";
import { destinoEnvio } from "../cotizacion/circuito-cotizacion";

const N = (id: string, padreId: string | null, tipo: string): NodoUnidad => ({ id, padreId, codigo: id, nombre: `Unidad ${id}`, tipo, activa: true });
const arbol = construirArbol([
  N("DIR", null, "DIRECCION"),
  N("DCO", "DIR", "DEPARTAMENTO"),
  N("SVT", "DCO", "SECCION"),
  N("SPC", "DCO", "SECCION"),
]);

const ROLES = {
  COMERCIAL: { id: "r-com", codigo: "COMERCIAL", nombre: "Analista de Ventas", nivel: "OPERATIVO", alcance: "GLOBAL" },
  JEFE_SECCION: { id: "r-js", codigo: "JEFE_SECCION", nombre: "Jefe de Sección", nivel: "JEFATURA", alcance: "DESCENDENCIA" },
  JEFE_VENTAS: { id: "r-jv", codigo: "JEFE_VENTAS", nombre: "Jefe de Ventas", nivel: "JEFATURA", alcance: "UNIDAD" },
  JEFE_DEPTO: { id: "r-jd", codigo: "JEFE_DEPTO", nombre: "Jefe de Departamento", nivel: "JEFATURA", alcance: "DESCENDENCIA" },
};

const base = { tipoDocumento: "COTIZACION", unidadId: null, obligatorio: true, activo: true, descripcion: null };
const COTIZACION: ReglaFirma[] = [
  { ...base, id: "ff-1", orden: 1, accion: "ELABORA", rolId: "r-com", rol: ROLES.COMERCIAL, nivelUnidad: "FIJA", unidadDestinoId: "SVT", rolAlternativo: ROLES.JEFE_SECCION, nivelUnidadAlternativo: "MISMA" },
  { ...base, id: "ff-2", orden: 2, accion: "REVISA", rolId: "r-jv", rol: ROLES.JEFE_VENTAS, nivelUnidad: "FIJA", unidadDestinoId: "SVT", rolAlternativo: ROLES.JEFE_SECCION, nivelUnidadAlternativo: "MISMA" },
  { ...base, id: "ff-3", orden: 3, accion: "FIRMA", rolId: "r-jd", rol: ROLES.JEFE_DEPTO, nivelUnidad: "COMERCIAL", unidadDestinoId: null },
];

const jefeDco: JefeUnidad = { unidadId: "DCO", usuarioId: "u-dco", nombre: "Jefe DCO PRUEBA", rol: "titular" };
const analista: TenenciaRol = { usuarioId: "u-av", nombre: "Analista PRUEBA", rolCodigo: "COMERCIAL", unidadId: "SVT" };
const AHORA = new Date("2026-12-10T12:00:00Z");

function revisores(jefes: JefeUnidad[], tenencias: TenenciaRol[]) {
  const res = resolverFirmas({ tipoDocumento: "COTIZACION", unidadId: "DCO", reglas: COTIZACION, arbol, jefes, tenencias, ahora: AHORA });
  const paso = res.pasos.find((p) => p.accion === "REVISA")!;
  return paso.responsables;
}

describe("Jefe de Ventas · paso Revisa de la cotización", () => {
  it("SIN Jefe de Ventas ni jefatura de SVT: nadie revisa y la cotización pasa directo a firma del Jefe DCO", () => {
    const r = revisores([jefeDco], [analista]);
    expect(r).toEqual([]);
    const d = destinoEnvio({ pasoConfigurado: true, revisores: r.map((x) => ({ id: x.usuarioId, nombre: x.nombre })) });
    expect(d.firmaEstado).toBe("pendiente");
    expect(d.revisionResultado).toBe("sin_revisor");
    expect(d.sinRevisor).toMatch(/Jefe de Ventas/);
  });

  it("CON el rol Jefe de Ventas en SVT: lo revisa esa persona (vía asignación) y la cotización va a revisión", () => {
    const jv: TenenciaRol = { usuarioId: "u-jv", nombre: "Jefe de Ventas PRUEBA", rolCodigo: "JEFE_VENTAS", unidadId: "SVT" };
    const r = revisores([jefeDco], [analista, jv]);
    expect(r).toEqual([{ usuarioId: "u-jv", nombre: "Jefe de Ventas PRUEBA", via: "asignacion" }]);
    expect(destinoEnvio({ pasoConfigurado: true, revisores: r.map((x) => ({ id: x.usuarioId, nombre: x.nombre })) }).firmaEstado).toBe("revision");
  });

  it("el rol Jefe de Ventas fuera de SVT, o vencido, no cuenta", () => {
    const enSpc: TenenciaRol = { usuarioId: "u-x", nombre: "PRUEBA", rolCodigo: "JEFE_VENTAS", unidadId: "SPC" };
    const vencido: TenenciaRol = { usuarioId: "u-y", nombre: "PRUEBA", rolCodigo: "JEFE_VENTAS", unidadId: "SVT", vigenteHasta: "2026-12-01" };
    expect(revisores([jefeDco], [enSpc, vencido])).toEqual([]);
  });

  it("sigue aceptando a la jefatura titular o subrogante de SVT y al Jefe de Sección asignado en SVT (alternativo)", () => {
    const tit: JefeUnidad = { unidadId: "SVT", usuarioId: "u-tit", nombre: "Titular SVT PRUEBA", rol: "titular" };
    const sub: JefeUnidad = { unidadId: "SVT", usuarioId: "u-sub", nombre: "Subrogante SVT PRUEBA", rol: "subrogante" };
    const js: TenenciaRol = { usuarioId: "u-js", nombre: "Jefe de Sección PRUEBA", rolCodigo: "JEFE_SECCION", unidadId: "SVT" };
    expect(revisores([jefeDco, tit, sub], [analista, js])).toEqual([
      { usuarioId: "u-tit", nombre: "Titular SVT PRUEBA", via: "titular" },
      { usuarioId: "u-sub", nombre: "Subrogante SVT PRUEBA", via: "subrogante" },
      { usuarioId: "u-js", nombre: "Jefe de Sección PRUEBA", via: "alternativo" },
    ]);
    // La jefatura de OTRA sección no revisa.
    expect(revisores([jefeDco, { ...tit, unidadId: "SPC" }], [analista])).toEqual([]);
  });

  it("su bandeja es la comercial (no la de un laboratorio, que daría su nivel de jefatura)", () => {
    expect(perfilDe([{ rolCodigo: "JEFE_VENTAS", nivel: "JEFATURA", alcance: "UNIDAD", unidadId: "SVT" }])).toBe("COMERCIAL");
  });
});

describe("Jefe de Ventas · aviso «Pasos de firma sin firmante»", () => {
  it("sin Jefe de Ventas la revisión NO aparece como bloqueo: va aparte como opcional con su nota", () => {
    const entrada = { reglas: COTIZACION, arbol, jefes: [jefeDco], tenencias: [analista], ahora: AHORA };
    expect(pasosSinFirmante(entrada)).toEqual([]);
    const op = pasosOpcionalesSinFirmante(entrada);
    expect(op).toHaveLength(1);
    expect(op[0]).toMatchObject({ tipoDocumento: "COTIZACION", accion: "REVISA", rol: { codigo: "JEFE_VENTAS" }, unidadPaso: { codigo: "SVT" } });
    expect(op[0].nota).toMatch(/^Opcional: sin Jefe de Ventas .* pasa directo a firma del Jefe DCO\.$/);
  });

  it("con Jefe de Ventas no hay nada que avisar; la firma del Jefe DCO sin titular SÍ es bloqueo", () => {
    const jv: TenenciaRol = { usuarioId: "u-jv", nombre: "PRUEBA", rolCodigo: "JEFE_VENTAS", unidadId: "SVT" };
    expect(pasosOpcionalesSinFirmante({ reglas: COTIZACION, arbol, jefes: [jefeDco], tenencias: [analista, jv], ahora: AHORA })).toEqual([]);
    const sinDco = pasosSinFirmante({ reglas: COTIZACION, arbol, jefes: [], tenencias: [analista, jv], ahora: AHORA });
    expect(sinDco.map((p) => `${p.orden}:${p.accion}`)).toEqual(["3:FIRMA"]);
  });
});
