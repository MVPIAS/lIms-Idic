import { NodoUnidad, construirArbol } from "./alcance";
import type { JefeUnidad, ReglaFirma, TenenciaRol } from "./firmas-resolver";
import { TEXTO_AVISO_SIN_FIRMANTE, pasosSinFirmante } from "./firmas-sin-firmante";

const N = (id: string, padreId: string | null, tipo: string, activa = true): NodoUnidad => ({ id, padreId, codigo: id, nombre: `Unidad ${id}`, tipo, activa });
const arbol = construirArbol([
  N("DIR", null, "DIRECCION"),
  N("DSA", "DIR", "DEPARTAMENTO"),
  N("SAM", "DSA", "SECCION"),
  N("LMT", "SAM", "LABORATORIO"),
  N("LMTE", "SAM", "LABORATORIO"),
  N("LCAD", "SAM", "LABORATORIO"),
  N("LNF", "SAM", "LABORATORIO"),
  N("LOLD", "SAM", "LABORATORIO", false),
  N("DQO", "DIR", "DEPARTAMENTO"),
  N("SQU", "DQO", "SECCION"),
  N("LQC", "SQU", "LABORATORIO"),
  N("LPN", "SQU", "LABORATORIO"),
  N("DGC", "DIR", "APOYO"),
]);

const ROLES = {
  METROLOGO: { id: "r-met", codigo: "METROLOGO", nombre: "Metrólogo", nivel: "OPERATIVO", alcance: "UNIDAD" },
  JEFE_LAB: { id: "r-jl", codigo: "JEFE_LAB", nombre: "Jefe de Laboratorio", nivel: "JEFATURA", alcance: "UNIDAD" },
  JEFE_DEPTO: { id: "r-jd", codigo: "JEFE_DEPTO", nombre: "Jefe de Departamento", nivel: "JEFATURA", alcance: "DESCENDENCIA" },
  ANALISTA: { id: "r-an", codigo: "ANALISTA", nombre: "Analista", nivel: "OPERATIVO", alcance: "UNIDAD" },
  CALIDAD: { id: "r-cal", codigo: "CALIDAD", nombre: "Gestión de Calidad", nivel: "SOPORTE", alcance: "GLOBAL" },
};
let seq = 0;
const regla = (tipo: string, unidadId: string | null, orden: number, accion: string, rol: keyof typeof ROLES, nivel: string, extra: Partial<ReglaFirma> = {}): ReglaFirma => ({
  id: `ff-${++seq}`, tipoDocumento: tipo, unidadId, orden, accion, rolId: ROLES[rol].id, nivelUnidad: nivel, unidadDestinoId: null,
  obligatorio: true, activo: true, descripcion: null, rol: ROLES[rol], ...extra,
});

// Calibración de SAM (align_firmas_calibracion_1012.sql): metrólogo → Jefe de Metrología (SAM, FIJA) → Jefe DSA.
const CAL = [
  regla("CERTIFICADO_CALIBRACION", "SAM", 1, "ELABORA", "METROLOGO", "MISMA"),
  regla("CERTIFICADO_CALIBRACION", "SAM", 2, "FIRMA", "JEFE_LAB", "FIJA", { unidadDestinoId: "SAM" }),
  regla("CERTIFICADO_CALIBRACION", "SAM", 3, "FIRMA", "JEFE_DEPTO", "DEPARTAMENTO"),
  // El LNF tiene su propia excepción con dos firmas.
  regla("CERTIFICADO_CALIBRACION", "LNF", 1, "ELABORA", "METROLOGO", "MISMA"),
  regla("CERTIFICADO_CALIBRACION", "LNF", 2, "FIRMA", "JEFE_LAB", "MISMA"),
];
const ENSAYO = [
  regla("INFORME_ENSAYO", null, 1, "ELABORA", "ANALISTA", "MISMA"),
  regla("INFORME_ENSAYO", null, 2, "APRUEBA", "CALIDAD", "CALIDAD"),
];

const metrologos: TenenciaRol[] = ["LMT", "LMTE", "LCAD", "LNF"].map((u) => ({ usuarioId: `met-${u}`, nombre: "PRUEBA", rolCodigo: "METROLOGO", unidadId: u }));
const jefes: JefeUnidad[] = [{ unidadId: "LNF", usuarioId: "j-lnf", nombre: "PRUEBA", rol: "titular" }];

describe("pasos de firma sin firmante (aviso de la matriz, 10-12-2026)", () => {
  it("calibración SAM sin Jefe de Metrología ni Jefe DSA: avisa por cada laboratorio que hereda la regla", () => {
    const r = pasosSinFirmante({ reglas: CAL, arbol, jefes, tenencias: metrologos });
    const sam = r.filter((p) => p.unidadRegla?.codigo === "SAM");
    expect([...new Set(sam.map((p) => p.unidad?.codigo))].sort()).toEqual(["LCAD", "LMT", "LMTE"]);
    expect(sam.every((p) => p.orden === 2 || p.orden === 3)).toBe(true);
    expect(sam.find((p) => p.unidad?.codigo === "LMT" && p.orden === 2)).toMatchObject({ accion: "FIRMA", rol: { codigo: "JEFE_LAB" }, unidadPaso: { codigo: "SAM" }, origen: "UNIDAD" });
    expect(sam.find((p) => p.unidad?.codigo === "LMT" && p.orden === 3)?.unidadPaso?.codigo).toBe("DSA");
    // Ni el LNF (su excepción tiene firmantes) ni el laboratorio inactivo.
    expect(r.some((p) => p.unidad?.codigo === "LNF")).toBe(false);
    expect(r.some((p) => p.unidad?.codigo === "LOLD")).toBe(false);
  });

  it("con titular o subrogante activo en SAM y DSA no hay aviso", () => {
    const todos: JefeUnidad[] = [...jefes, { unidadId: "SAM", usuarioId: "j-sam", nombre: "PRUEBA", rol: "subrogante" }, { unidadId: "DSA", usuarioId: "j-dsa", nombre: "PRUEBA", rol: "titular" }];
    expect(pasosSinFirmante({ reglas: CAL, arbol, jefes: todos, tenencias: metrologos })).toEqual([]);
  });

  it("un rol con vigencia vencida no cuenta como firmante", () => {
    const vencido = metrologos.map((t) => (t.unidadId === "LMT" ? { ...t, vigenteHasta: "2026-01-01" } : t));
    const todos: JefeUnidad[] = [...jefes, { unidadId: "SAM", usuarioId: "j", nombre: "PRUEBA", rol: "titular" }, { unidadId: "DSA", usuarioId: "k", nombre: "PRUEBA", rol: "titular" }];
    const r = pasosSinFirmante({ reglas: CAL, arbol, jefes: todos, tenencias: vencido, ahora: new Date("2026-12-10T12:00:00Z") });
    expect(r.map((p) => `${p.unidad?.codigo}:${p.orden}`)).toEqual(["LMT:1"]);
  });

  it("un paso desactivado no se revisa", () => {
    const sinDepto = CAL.map((x) => (x.unidadId === "SAM" && x.orden === 3 ? { ...x, activo: false } : x));
    const conSam: JefeUnidad[] = [...jefes, { unidadId: "SAM", usuarioId: "j", nombre: "PRUEBA", rol: "titular" }];
    expect(pasosSinFirmante({ reglas: sinDepto, arbol, jefes: conSam, tenencias: metrologos })).toEqual([]);
  });

  it("regla general: los pasos fijos se revisan siempre y los de la unidad solo donde se emitió ese documento", () => {
    const r = pasosSinFirmante({
      reglas: ENSAYO,
      arbol,
      jefes: [],
      tenencias: [{ usuarioId: "a", nombre: "PRUEBA", rolCodigo: "ANALISTA", unidadId: "LQC" }],
      emisoras: [{ tipoDocumento: "INFORME_ENSAYO", unidadId: "LQC" }, { tipoDocumento: "INFORME_ENSAYO", unidadId: "LPN" }],
    });
    // Calidad (sin nadie) una vez, sin unidad; el analista falta solo en LPN.
    expect(r.filter((p) => p.rol.codigo === "CALIDAD").map((p) => p.unidad)).toEqual([null]);
    expect(r.filter((p) => p.rol.codigo === "ANALISTA").map((p) => p.unidad?.codigo)).toEqual(["LPN"]);
    expect(r.every((p) => p.origen === "DEFECTO")).toBe(true);
  });

  it("el texto del aviso es el acordado", () => {
    expect(TEXTO_AVISO_SIN_FIRMANTE).toBe("Pasos de firma sin firmante: los documentos quedarán detenidos en este paso hasta asignar el rol a un usuario activo.");
  });
});
