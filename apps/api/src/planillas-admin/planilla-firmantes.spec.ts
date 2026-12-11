import { leerLibroXlsx } from "../common/tabla-archivo";
import type { PasoRevisado } from "../rbac/firmas-sin-firmante";
import { generarLibroAdmin, leerLibroAdmin } from "./libro-admin";
import {
  analizarFirmantes,
  columnasFirmantes,
  definicionFirmantes,
  esRolJefatura,
  HOJA_FIRMANTES,
  NOMBRE_PLANILLA_FIRMANTES,
  TIPO_PLANILLA_FIRMANTES,
  VERSION_PLANILLA_FIRMANTES,
  type DatosFirmantes,
} from "./planilla-firmantes";
import { celdaAdmin, rellenarAdmin } from "./prueba-xlsx";

const SECRETO = "secreto-de-prueba-0123456789-abcdef";
const AHORA = new Date("2026-12-11T12:00:00Z");

const R = {
  analista: { id: "r1", codigo: "ANALISTA", nombre: "Analista", alcance: "UNIDAD", aliasDe: null, nivel: "OPERATIVO", activo: true },
  revisor: { id: "r2", codigo: "REVISOR", nombre: "Revisor", alcance: "UNIDAD", aliasDe: null, nivel: "OPERATIVO", activo: true },
  jefeLab: { id: "r3", codigo: "JEFE_LAB", nombre: "Jefe de Laboratorio", alcance: "UNIDAD", aliasDe: null, nivel: "JEFATURA", activo: true },
  calidad: { id: "r4", codigo: "CALIDAD", nombre: "Encargado de Calidad", alcance: "GLOBAL", aliasDe: null, nivel: "SOPORTE", activo: true },
};
const LQC = { id: "u1", codigo: "LQC", nombre: "Laboratorio PRUEBA Químico", tipo: "LABORATORIO" };
const DGC = { id: "u2", codigo: "DGC", nombre: "Gestión de Calidad PRUEBA", tipo: "DEPARTAMENTO" };

const paso = (reglaId: string, orden: number, accion: string, rol: (typeof R)[keyof typeof R], unidadPaso: typeof LQC | null, responsables: PasoRevisado["responsables"] = []): PasoRevisado => ({
  tipoDocumento: "INFORME_ENSAYO",
  unidad: LQC,
  origen: "DEFECTO",
  unidadRegla: null,
  reglaId,
  orden,
  accion,
  obligatorio: true,
  rol: { id: rol.id, codigo: rol.codigo, nombre: rol.nombre },
  unidadPaso,
  motivo: responsables.length ? "" : "Nadie",
  responsables,
});

const datos = (): DatosFirmantes => ({
  ahora: AHORA,
  roles: Object.values(R),
  personas: [
    { id: "p1", username: "ana.prueba", nombre: "Ana PRUEBA", activo: true },
    { id: "p2", username: "beto.prueba", nombre: "Beto PRUEBA", activo: true },
    { id: "p3", username: "caro.prueba", nombre: "Caro PRUEBA", activo: true },
    { id: "p4", username: "baja.prueba", nombre: "Baja PRUEBA", activo: false },
  ],
  tenencias: [{ id: "t1", usuarioId: "p1", rolId: R.revisor.id, unidadId: LQC.id, vigenteDesde: AHORA, vigenteHasta: null }],
  jefes: [{ unidadId: LQC.id, usuarioId: "p3", nombre: "Caro PRUEBA", rol: "titular" }],
  pasos: [
    paso("f1", 1, "REVISA", R.revisor, LQC, [{ usuarioId: "p1", nombre: "Ana PRUEBA", via: "asignacion" }]),
    paso("f2", 2, "APRUEBA", R.jefeLab, LQC, [{ usuarioId: "p3", nombre: "Caro PRUEBA", via: "titular" }]),
    paso("f3", 3, "VB", R.calidad, DGC, []),
    { ...paso("f4", 4, "FIRMA", R.analista, LQC, []), obligatorio: false },
  ],
});

const cols = columnasFirmantes();
const esperado = { tipo: TIPO_PLANILLA_FIRMANTES, version: VERSION_PLANILLA_FIRMANTES, hojaDatos: HOJA_FIRMANTES, columnas: cols, nombrePantalla: NOMBRE_PLANILLA_FIRMANTES };
const generar = (d = datos()) => generarLibroAdmin(definicionFirmantes(d), SECRETO, { ahora: AHORA });
const analizar = (b: Buffer, d = datos()) => analizarFirmantes(leerLibroAdmin(b, esperado, SECRETO).filas, d);
const c = (clave: string, fila: number) => celdaAdmin(cols, clave, fila);

describe("planilla de firmantes · generador", () => {
  const hojas = leerLibroXlsx(generar());
  it("una fila por paso, con quién firma hoy y SIN FIRMANTE cuando no hay nadie", () => {
    expect(hojas[0].nombre).toBe("Firmantes por proceso");
    const filas = hojas[0].filas.slice(3);
    expect(filas).toHaveLength(4);
    const j = (k: string) => 3 + cols.findIndex((x) => x.clave === k);
    expect(filas.map((f) => f[j("paso")])).toEqual(["Revisa", "Aprueba", "VºBº", "Firma"]);
    expect(filas[0][j("firmantes_hoy")]).toBe("ana.prueba");
    expect(filas[1][j("firmantes_hoy")]).toBe("caro.prueba (titular)");
    expect(filas[2][j("firmantes_hoy")]).toBe("SIN FIRMANTE");
    expect(filas[3][j("obligatorio")]).toBe("No");
    expect(filas[0][j("documento")]).toBe("Informe de ensayo");
  });
  it("lista solo personas activas", () => {
    expect(hojas[1].filas.map((f) => f[0]).filter(Boolean)).toEqual(["Personas activas", "ana.prueba — Ana PRUEBA", "beto.prueba — Beto PRUEBA", "caro.prueba — Caro PRUEBA"]);
  });
});

describe("planilla de firmantes · análisis", () => {
  it("sin escribir nada no hay cambios y los pasos sin firmante quedan pendientes", () => {
    const r = analizar(generar());
    expect(r.resumen).toEqual({ listo: 0, sin_cambios: 4, error: 0, omitida: 0 });
    expect(r.pendientes).toHaveLength(2);
  });

  it("asigna titular y subrogante: rol en la unidad donde se firma (sin unidad si es global)", () => {
    const b = rellenarAdmin(generar(), { [c("titular", 2)]: "beto.prueba", [c("subrogante", 2)]: "ana.prueba — Ana PRUEBA", [c("titular", 3)]: "caro.prueba" });
    const r = analizar(b);
    expect(r.filas[2].acciones).toEqual([
      { t: "agregar_rol", usuarioId: "p2", username: "beto.prueba", rolId: R.calidad.id, unidadId: null, reabreId: null },
      { t: "agregar_rol", usuarioId: "p1", username: "ana.prueba", rolId: R.calidad.id, unidadId: null, reabreId: null },
    ]);
    expect(r.filas[3].acciones).toEqual([{ t: "agregar_rol", usuarioId: "p3", username: "caro.prueba", rolId: R.analista.id, unidadId: LQC.id, reabreId: null }]);
    expect(r.filas[2].conFirmanteDespues).toBe(true);
    expect(r.pendientes).toEqual([]);
  });

  it("en un paso de jefatura nombra titular de la unidad (reemplaza al anterior) y le da el rol", () => {
    const b = rellenarAdmin(generar(), { [c("titular", 1)]: "beto.prueba" });
    const f = analizar(b).filas[1];
    expect(f.acciones).toEqual([
      { t: "agregar_rol", usuarioId: "p2", username: "beto.prueba", rolId: R.jefeLab.id, unidadId: LQC.id, reabreId: null },
      { t: "jefatura", usuarioId: "p2", username: "beto.prueba", unidadId: LQC.id, rol: "titular", reemplazaA: "caro.prueba" },
    ]);
    expect(f.cambios[1]).toMatch(/reemplaza a caro\.prueba/);
  });

  it("quien ya firma no recibe nada (subir dos veces no repite)", () => {
    const b = rellenarAdmin(generar(), { [c("titular", 0)]: "ana.prueba" });
    expect(analizar(b).filas[0].estado).toBe("sin_cambios");
  });

  it("cambiar el rol del paso edita la regla y lo que se asigna usa el rol nuevo", () => {
    const b = rellenarAdmin(generar(), { [c("rol_nuevo", 3)]: "Revisor", [c("titular", 3)]: "beto.prueba" });
    const f = analizar(b).filas[3];
    expect(f.acciones[0]).toEqual({ t: "cambiar_rol", reglaId: "f4", tipoDocumento: "INFORME_ENSAYO", unidadReglaId: null, rolAntesId: R.analista.id, rolId: R.revisor.id });
    expect(f.acciones[1]).toMatchObject({ t: "agregar_rol", rolId: R.revisor.id, unidadId: LQC.id });
    expect(f.cambios[0]).toMatch(/regla general: vale para todas las unidades/);
  });

  it("marca los errores con su causa", () => {
    const b = rellenarAdmin(generar(), {
      [c("titular", 0)]: "nadie.prueba",
      [c("titular", 1)]: "baja.prueba",
      [c("titular", 2)]: "beto.prueba",
      [c("subrogante", 2)]: "beto.prueba",
      [c("rol_nuevo", 3)]: "Rol inventado",
    });
    const r = analizar(b);
    expect(r.filas[0].errores[0]).toMatch(/«nadie\.prueba» no existe/);
    expect(r.filas[1].errores[0]).toMatch(/no está activo/);
    expect(r.filas[2].errores[0]).toMatch(/personas distintas/);
    expect(r.filas[3].errores[0]).toMatch(/«Rol inventado» no existe/);
    expect(r.filas.every((f) => f.acciones.length === 0)).toBe(true);
  });

  it("criterio de jefatura igual al del resolver", () => {
    expect(esRolJefatura({ codigo: "JEFE_LAB", nivel: "JEFATURA" })).toBe(true);
    expect(esRolJefatura({ codigo: "JEFELAB", aliasDe: "JEFE_LAB", nivel: null })).toBe(true);
    expect(esRolJefatura({ codigo: "DIRECTOR", nivel: "DIRECCION" })).toBe(true);
    expect(esRolJefatura({ codigo: "ANALISTA", nivel: "OPERATIVO" })).toBe(false);
  });
});
