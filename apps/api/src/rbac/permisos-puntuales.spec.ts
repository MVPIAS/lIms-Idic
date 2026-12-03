/**
 * Permisos puntuales por persona (usuario_permiso): roles + CONCEDER − NEGAR,
 * NEGAR gana, CONCEDER con unidad vale solo en esa unidad, lo vencido no cuenta.
 */
import { AsignacionAlcance, NodoUnidad, alcanceDePermisos, construirArbol } from "./alcance";
import { AlcanceService } from "./alcance.service";
import {
  PermisoPuntual,
  aplicarPuntualesAlAlcance,
  permisosEfectivos,
  permisosEnVivo,
  soloPorPuntual,
} from "./permisos-puntuales";

const N = (id: string, padreId: string | null, tipo: string): NodoUnidad => ({ id, padreId, codigo: id, nombre: `Unidad ${id}`, tipo, activa: true });
// DIR → DQO → SQU → {LPN, LQC} · DIR → DSA → LMT
const NODOS = [
  N("DIR", null, "DIRECCION"),
  N("DQO", "DIR", "DEPARTAMENTO"),
  N("SQU", "DQO", "SECCION"),
  N("LPN", "SQU", "LABORATORIO"),
  N("LQC", "SQU", "LABORATORIO"),
  N("DSA", "DIR", "DEPARTAMENTO"),
  N("LMT", "DSA", "LABORATORIO"),
];
const arbol = construirArbol(NODOS);
const AHORA = new Date("2026-12-02T12:00:00Z");
const AYER = new Date("2026-12-01T12:00:00Z");
const MANANA = new Date("2026-12-03T12:00:00Z");

const analistaLPN: AsignacionAlcance = { rolCodigo: "ANALISTA", alcance: "UNIDAD", nivel: "OPERATIVO", unidadId: "LPN", permisos: ["ot.ver", "resultado.crear"] };
const P = (permiso: string, efecto: "CONCEDER" | "NEGAR", unidadId: string | null, extra: Partial<PermisoPuntual> = {}): PermisoPuntual => ({
  permiso,
  efecto,
  unidadId,
  vigenteDesde: AYER,
  vigenteHasta: null,
  ...extra,
});
const alcance = (puntuales: PermisoPuntual[], permiso: string, asignaciones: AsignacionAlcance[] = [analistaLPN]) =>
  alcanceDePermisos(asignaciones, [], arbol, [permiso], AHORA, false, (r, p) => aplicarPuntualesAlAlcance(r, puntuales, p, arbol, AHORA));

describe("permisos puntuales · lista de permisos (token y menú)", () => {
  it("NEGAR sin unidad quita un permiso que da el rol", () => {
    const r = permisosEfectivos(["ot.ver", "resultado.crear"], [P("resultado.crear", "NEGAR", null)], AHORA);
    expect(r).toEqual(["ot.ver"]);
  });
  it("NEGAR con unidad no lo quita de la lista (sigue valiendo en sus otras unidades)", () => {
    expect(permisosEfectivos(["ot.ver"], [P("ot.ver", "NEGAR", "LPN")], AHORA)).toEqual(["ot.ver"]);
  });
  it("CONCEDER suma un permiso que el rol no da", () => {
    expect(permisosEfectivos(["ot.ver"], [P("resultado.aprobar", "CONCEDER", "LPN")], AHORA).sort()).toEqual(["ot.ver", "resultado.aprobar"]);
  });
  it("NEGAR gana a CONCEDER del mismo permiso", () => {
    const r = permisosEfectivos([], [P("resultado.aprobar", "CONCEDER", null), P("resultado.aprobar", "NEGAR", null)], AHORA);
    expect(r).toEqual([]);
  });
  it("lo vencido o aún no vigente no cuenta", () => {
    const vencido = P("resultado.aprobar", "CONCEDER", null, { vigenteDesde: new Date("2026-11-01"), vigenteHasta: AYER });
    const futuro = P("ot.ver", "NEGAR", null, { vigenteDesde: MANANA });
    expect(permisosEfectivos(["ot.ver"], [vencido, futuro], AHORA)).toEqual(["ot.ver"]);
  });
  it("soloPorPuntual y permisosEnVivo: cerrar un CONCEDER lo quita del token en vivo", () => {
    const conceder = P("resultado.aprobar", "CONCEDER", "LPN");
    const token = permisosEfectivos(["ot.ver"], [conceder], AHORA);
    const pp = soloPorPuntual(["ot.ver"], [conceder], AHORA);
    expect(pp).toEqual(["resultado.aprobar"]);
    // Con el puntual aún vigente, todo igual.
    expect(permisosEnVivo(token, pp, [conceder], AHORA).sort()).toEqual(["ot.ver", "resultado.aprobar"]);
    // Cerrado (ya no viene en la lectura): desaparece sin esperar al próximo token.
    expect(permisosEnVivo(token, pp, [], AHORA)).toEqual(["ot.ver"]);
    // Un NEGAR nuevo vale de inmediato aunque el token se emitiera antes.
    expect(permisosEnVivo(["ot.ver"], [], [P("ot.ver", "NEGAR", null)], AHORA)).toEqual([]);
  });
});

describe("permisos puntuales · alcance por unidad", () => {
  it("NEGAR sin unidad deja el permiso del rol sin alcance", () => {
    const r = alcance([P("resultado.crear", "NEGAR", null)], "resultado.crear");
    expect(r).toMatchObject({ esGlobal: false, unidadIds: [] });
  });
  it("CONCEDER con unidad vale SOLO en esa unidad (regla UNIDAD, sin descendencia)", () => {
    const r = alcance([P("resultado.aprobar", "CONCEDER", "SQU")], "resultado.aprobar");
    expect(r.esGlobal).toBe(false);
    expect(r.unidadIds).toEqual(["SQU"]);
  });
  it("CONCEDER con unidad se suma al alcance que ya daba el rol", () => {
    const r = alcance([P("ot.ver", "CONCEDER", "LMT")], "ot.ver");
    expect(r.unidadIds.sort()).toEqual(["LMT", "LPN"]);
  });
  it("CONCEDER sin unidad = global", () => {
    const r = alcance([P("resultado.aprobar", "CONCEDER", null)], "resultado.aprobar");
    expect(r.esGlobal).toBe(true);
    expect(r.rolesGlobales).toContain("PERMISO_PUNTUAL");
  });
  it("NEGAR gana a CONCEDER en la misma unidad", () => {
    const r = alcance([P("resultado.aprobar", "CONCEDER", "LQC"), P("resultado.aprobar", "NEGAR", "LQC")], "resultado.aprobar");
    expect(r.unidadIds).toEqual([]);
  });
  it("NEGAR con unidad sobre un permiso global: todas las unidades menos esa", () => {
    const global: AsignacionAlcance = { rolCodigo: "CALIDAD", alcance: "GLOBAL", nivel: "SOPORTE", unidadId: null, permisos: ["documento.ver"] };
    const r = alcance([P("documento.ver", "NEGAR", "LQC")], "documento.ver", [global]);
    expect(r.esGlobal).toBe(false);
    expect(r.unidadIds).not.toContain("LQC");
    expect(r.unidadIds.sort()).toEqual(["DIR", "DQO", "DSA", "LMT", "LPN", "SQU"]);
  });
  it("un puntual vencido no cambia el alcance", () => {
    const vencido = P("resultado.crear", "NEGAR", null, { vigenteDesde: new Date("2026-11-01"), vigenteHasta: AYER });
    expect(alcance([vencido], "resultado.crear").unidadIds).toEqual(["LPN"]);
  });
  it("no toca a SUPERADMIN", () => {
    const r = alcanceDePermisos([], [], arbol, ["ot.ver"], AHORA, true, (x, p) => aplicarPuntualesAlAlcance(x, [P("ot.ver", "NEGAR", null)], p, arbol, AHORA));
    expect(r.esGlobal).toBe(true);
  });
});

describe("permisos puntuales · AlcanceService los lee de usuario_permiso", () => {
  const prisma: any = {
    unidad: { findMany: jest.fn().mockResolvedValue(NODOS.map((n) => ({ ...n }))) },
    usuarioRol: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: "a1",
          rolId: "rol-ANALISTA",
          unidadId: "LPN",
          vigenteDesde: new Date("2026-01-01"),
          vigenteHasta: null,
          rol: { id: "rol-ANALISTA", codigo: "ANALISTA", nombre: "Analista", nivel: "OPERATIVO", alcance: "UNIDAD", aliasDe: null, rolPermisos: [{ permiso: { codigo: "ot.ver" } }, { permiso: { codigo: "resultado.crear" } }] },
          unidad: { id: "LPN", codigo: "LPN", nombre: "LPN", tipo: "LABORATORIO" },
        },
      ]),
    },
    unidadJefe: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const puntualesSvc: any = {
    de: jest.fn().mockResolvedValue([
      { permiso: "resultado.crear", efecto: "NEGAR", unidadId: null, vigenteDesde: new Date("2026-01-01"), vigenteHasta: null },
      { permiso: "resultado.aprobar", efecto: "CONCEDER", unidadId: "LQC", vigenteDesde: new Date("2026-01-01"), vigenteHasta: null },
    ]),
  };
  const svc = new AlcanceService(prisma, puntualesSvc);
  const req = () => ({ user: { sub: "u1", tenantId: "t1", roles: ["ANALISTA"] } });

  it("el filtro por unidad de una ruta respeta NEGAR y CONCEDER", async () => {
    expect(await svc.filtroUnidades(req(), "resultado.crear")).toEqual([]);
    expect(await svc.filtroUnidades(req(), "resultado.aprobar")).toEqual(["LQC"]);
    expect(await svc.filtroUnidades(req(), "ot.ver")).toEqual(["LPN"]);
  });
  it("sin el servicio de puntuales (bases antiguas) todo sigue igual", async () => {
    const solo = new AlcanceService(prisma);
    expect(await solo.filtroUnidades(req(), "resultado.crear")).toEqual(["LPN"]);
  });
});
