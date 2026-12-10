import { Delegacion } from "./admin-delegada";
import { type AsignacionCopia, type PuntualCopia, type RolRef, type UnidadRef, planificarCopia, unidadDeDestino } from "./copiar-accesos";

/**
 * «Copiar accesos de…» · reglas puras (copiar-accesos.ts). Datos de PRUEBA:
 * unidades y roles con códigos de ejemplo, sin personas reales.
 */
const U = (id: string, tipo: string, activa = true): UnidadRef => ({ id, codigo: id, nombre: `Unidad ${id}`, tipo, activa });
const UNIDADES = new Map<string, UnidadRef>(
  [U("DQO", "DEPARTAMENTO"), U("DSA", "DEPARTAMENTO"), U("LQC", "LABORATORIO"), U("LMB", "LABORATORIO"), U("LMT", "LABORATORIO"),
    U("SANTOF", "SUCURSAL"), U("SCALAM", "SUCURSAL"), U("SVT", "SECCION"), U("LOLD", "LABORATORIO", false)].map((u) => [u.id, u]),
);

const R = (id: string, codigo: string, nivel: string, alcance: string, extra: Partial<RolRef> = {}): RolRef => ({ id, codigo, nombre: codigo, nivel, alcance, permisos: [], activo: true, ...extra });
const JEFE_LAB = R("r-jl", "JEFE_LAB", "JEFATURA", "UNIDAD");
const ANALISTA = R("r-an", "ANALISTA", "OPERATIVO", "UNIDAD");
const JEFE_DEPTO = R("r-jd", "JEFE_DEPTO", "JEFATURA", "DESCENDENCIA", { permisos: ["admin.usuarios.departamento"] });
const COMERCIAL = R("r-co", "COMERCIAL", "OPERATIVO", "GLOBAL");
const SUPERADMIN = R("r-sa", "SUPERADMIN", "SISTEMA", "GLOBAL");
const TECNICO = R("r-te", "TECNICO", "OPERATIVO", "UNIDAD", { activo: false });

const AHORA = new Date("2026-12-10T12:00:00Z");
const AYER = new Date("2026-12-09T12:00:00Z");
let n = 0;
const A = (rol: RolRef, unidadId: string | null, extra: Partial<AsignacionCopia> = {}): AsignacionCopia => ({
  id: `a${++n}`, rol, unidadId, vigenteDesde: AYER, vigenteHasta: null, reemplazoDe: null, origen: null, ...extra,
});
const P = (permiso: string, unidadId: string | null, extra: Partial<PuntualCopia> = {}): PuntualCopia => ({
  id: `p${++n}`, permisoId: `perm-${permiso}`, permiso, efecto: "CONCEDER", unidadId, vigenteDesde: AYER, vigenteHasta: null, ...extra,
});

const TOTAL: Delegacion = { modo: "total", actorId: "admin" };
const JEFE_DSA: Delegacion = { modo: "departamento", actorId: "jefe-dsa", unidades: new Set(["DSA", "LMT"]) };

function plan(o: Partial<Parameters<typeof planificarCopia>[0]> & { origen?: AsignacionCopia[]; puntOrigen?: PuntualCopia[]; destino?: AsignacionCopia[]; puntDestino?: PuntualCopia[] }) {
  const { origen = [], puntOrigen = [], destino = [], puntDestino = [], ...resto } = o;
  return planificarCopia({
    delegacion: TOTAL,
    actorEsSuperadmin: false,
    destinoId: "persona",
    origen: { asignaciones: origen, puntuales: puntOrigen, jefaturas: 0, esPlantilla: true },
    destino: { asignaciones: destino, puntuales: puntDestino },
    unidades: UNIDADES,
    ahora: AHORA,
    ...resto,
  } as any);
}

describe("copiar accesos · unidad de destino", () => {
  it("re-mapea a la unidad de la persona solo si es del mismo tipo; el re-mapeo por fila gana", () => {
    expect(unidadDeDestino("rol:x", "LQC", UNIDADES, "LMB")).toBe("LMB");
    expect(unidadDeDestino("rol:x", "DQO", UNIDADES, "LMB")).toBe("DQO");
    expect(unidadDeDestino("rol:x", "DQO", UNIDADES, "LMB", { "rol:x": "DSA" })).toBe("DSA");
    expect(unidadDeDestino("rol:x", "LQC", UNIDADES, null)).toBe("LQC");
  });
});

describe("copiar accesos · plan", () => {
  it("plantilla Jefe de Laboratorio · LQC → la persona queda Jefe de Laboratorio · LMB (re-mapeo de unidad)", () => {
    const a = A(JEFE_LAB, "LQC");
    const p = plan({ origen: [a], unidadDestinoId: "LMB" });
    expect(p.roles).toHaveLength(1);
    expect(p.roles[0]).toMatchObject({ clave: `rol:${a.id}`, accion: "crear", remapeada: true, unidadOrigen: { id: "LQC" }, unidadDestino: { id: "LMB" } });
    expect(p.bloqueos).toEqual([]);
    expect(p.cambios).toBe(1);
    expect(p.noSeCopia.join(" ")).toMatch(/Jefaturas/);
    expect(p.noSeCopia.join(" ")).toMatch(/Firma/);
    expect(p.noSeCopia.join(" ")).toMatch(/Contraseña/);
  });

  it("rol global: se copia sin unidad aunque el origen la tuviera, con nota", () => {
    const p = plan({ origen: [A(COMERCIAL, "SVT")], unidadDestinoId: "LMB" });
    expect(p.roles[0]).toMatchObject({ accion: "crear", unidadDestino: null, remapeada: false });
    expect(p.roles[0].nota).toMatch(/global/);
  });

  it("no copia asignaciones vencidas, reemplazos temporales ni las del Active Directory", () => {
    const p = plan({
      origen: [
        A(ANALISTA, "LQC", { vigenteHasta: AYER }),
        A(JEFE_LAB, "LQC", { reemplazoDe: "otro" }),
        A(SUPERADMIN, null, { origen: "AD" }),
        A(ANALISTA, "LMB"),
      ],
    });
    expect(p.roles.map((f) => `${f.rol.codigo}·${f.unidadDestino?.id}`)).toEqual(["ANALISTA·LMB"]);
  });

  it("ya tiene → no duplica; cerrada → se reabre (índice único usuario, rol, unidad)", () => {
    const vigente = A(ANALISTA, "LMB");
    const cerrada = A(JEFE_LAB, "LMB", { vigenteHasta: AYER, vigenteDesde: new Date("2026-01-01") });
    const p = plan({ origen: [A(ANALISTA, "LQC"), A(JEFE_LAB, "LQC")], destino: [vigente, cerrada], unidadDestinoId: "LMB" });
    expect(p.roles.map((f) => f.accion)).toEqual(["ya_tiene", "reabrir"]);
    expect(p.roles[1].reabreId).toBe(cerrada.id);
    expect(p.cambios).toBe(1);
  });

  it("dos filas que caen en el mismo rol y unidad: la segunda queda como duplicada", () => {
    const p = plan({ origen: [A(ANALISTA, "LQC"), A(ANALISTA, "LMT")], unidadDestinoId: "LMB" });
    expect(p.roles.map((f) => f.accion)).toEqual(["crear", "duplicada"]);
  });

  it("rol desactivado, unidad inactiva y SUPERADMIN sin serlo: no permitido y bloquea", () => {
    const p = plan({ origen: [A(TECNICO, "LQC"), A(ANALISTA, "LOLD"), A(SUPERADMIN, null)] });
    expect(p.roles.map((f) => f.accion)).toEqual(["no_permitido", "no_permitido", "no_permitido"]);
    expect(p.bloqueos).toHaveLength(3);
    expect(plan({ origen: [A(SUPERADMIN, null)], actorEsSuperadmin: true }).roles[0].accion).toBe("crear");
  });

  it("omitir una fila no permitida la saca de los bloqueos", () => {
    const t = A(TECNICO, "LQC");
    const p = plan({ origen: [t, A(ANALISTA, "LQC")], omitir: new Set([`rol:${t.id}`]) });
    expect(p.roles.map((f) => f.accion)).toEqual(["omitida", "crear"]);
    expect(p.bloqueos).toEqual([]);
  });

  it("jefe de departamento: no puede dar Jefe de Departamento (administra) ni roles fuera de su rama", () => {
    const p = plan({
      delegacion: JEFE_DSA,
      origen: [A(JEFE_DEPTO, "DSA"), A(ANALISTA, "LQC"), A(ANALISTA, "LMT"), A(COMERCIAL, null)],
    });
    expect(p.roles.map((f) => f.accion)).toEqual(["no_permitido", "no_permitido", "crear", "no_permitido"]);
    expect(p.roles[0].motivo).toMatch(/solo Administración/);
    expect(p.roles[1].motivo).toMatch(/no pertenece a su departamento/);
    expect(p.bloqueos).toHaveLength(3);
  });

  it("jefe de departamento: re-mapear la plantilla a un laboratorio de su rama sí procede", () => {
    const p = plan({ delegacion: JEFE_DSA, origen: [A(ANALISTA, "LQC")], unidadDestinoId: "LMT" });
    expect(p.roles[0]).toMatchObject({ accion: "crear", unidadDestino: { id: "LMT" } });
  });

  it("jefe de departamento: no se copia accesos a sí mismo", () => {
    const p = plan({ delegacion: JEFE_DSA, destinoId: "jefe-dsa", origen: [A(ANALISTA, "LMT")] });
    expect(p.roles[0].accion).toBe("no_permitido");
  });

  it("permisos puntuales: se copian con su unidad re-mapeada; el delegado solo los que él tiene en esa unidad", () => {
    const pts = [P("resultado.aprobar", "LQC"), P("ot.cerrar", "LQC", { efecto: "NEGAR" }), P("admin.usuarios", "LQC")];
    const total = plan({ puntOrigen: pts, unidadDestinoId: "LMT" });
    expect(total.permisos.map((f) => [f.accion, f.unidadDestino?.id])).toEqual([["crear", "LMT"], ["crear", "LMT"], ["crear", "LMT"]]);
    const deleg = plan({
      delegacion: JEFE_DSA, puntOrigen: pts, unidadDestinoId: "LMT",
      actorTieneEnUnidad: (permiso, unidad) => permiso === "resultado.aprobar" && unidad === "LMT",
    });
    expect(deleg.permisos.map((f) => f.accion)).toEqual(["crear", "no_permitido", "no_permitido"]);
    expect(deleg.permisos[2].motivo).toMatch(/administración/);
  });

  it("sin «reemplazar» no cierra nada; con «reemplazar» cierra lo que sobra y conserva reemplazos y AD", () => {
    const sobra = A(ANALISTA, "LQC");
    const temporal = A(JEFE_LAB, "LMT", { reemplazoDe: "otro" });
    const ad = A(SUPERADMIN, null, { origen: "AD" });
    const igual = A(ANALISTA, "LMB");
    const puntual = P("ot.ver", "LQC");
    const base = { origen: [A(ANALISTA, "LQC")], unidadDestinoId: "LMB", destino: [sobra, temporal, ad, igual], puntDestino: [puntual] };
    expect(plan(base).cierres).toEqual([]);
    const p = plan({ ...base, reemplazar: true });
    expect(p.roles[0].accion).toBe("ya_tiene");
    expect(p.cierres.map((c) => [c.id, c.conserva ? "conserva" : "cierra"])).toEqual([
      [sobra.id, "cierra"], [temporal.id, "conserva"], [ad.id, "conserva"], [puntual.id, "cierra"],
    ]);
    expect(p.cambios).toBe(2);
  });

  it("reemplazar en delegada: solo ve y cierra lo de su rama y lo que podría cerrar a mano", () => {
    const fuera = A(ANALISTA, "LQC");
    const jefeDepto = A(JEFE_DEPTO, "DSA");
    const propio = A(ANALISTA, "LMT");
    const p = plan({ delegacion: JEFE_DSA, origen: [], destino: [fuera, jefeDepto, propio], reemplazar: true });
    expect(p.cierres.map((c) => [c.id, c.conserva ? "conserva" : "cierra"])).toEqual([[jefeDepto.id, "conserva"], [propio.id, "cierra"]]);
  });

  it("avisa si el origen dirige unidades: las jefaturas no se copian", () => {
    const p = planificarCopia({
      delegacion: TOTAL, actorEsSuperadmin: false, destinoId: "persona",
      origen: { asignaciones: [], puntuales: [], jefaturas: 2, esPlantilla: false },
      destino: { asignaciones: [], puntuales: [] }, unidades: UNIDADES, ahora: AHORA,
    });
    expect(p.noSeCopia[0]).toMatch(/dirige 2 unidad/);
    expect(p.cambios).toBe(0);
  });
});
