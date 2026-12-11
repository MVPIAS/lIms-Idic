import { leerLibroXlsx } from "../common/tabla-archivo";
import { generarLibroAdmin, leerLibroAdmin, LibroAdminError, buscarOpcion } from "./libro-admin";
import {
  analizarUsuarios,
  columnasUsuarios,
  definicionUsuarios,
  HOJA_USUARIOS,
  NOMBRE_PLANILLA_USUARIOS,
  TIPO_PLANILLA_USUARIOS,
  VERSION_PLANILLA_USUARIOS,
  type DatosUsuarios,
  type UsuarioInfo,
} from "./planilla-usuarios";
import { celdaAdmin, rellenarAdmin } from "./prueba-xlsx";

const SECRETO = "secreto-de-prueba-0123456789-abcdef";
const AHORA = new Date("2026-12-11T12:00:00Z");
const ANTES = new Date("2026-01-01T00:00:00Z");

const R = {
  analista: { id: "r1", codigo: "ANALISTA", nombre: "Analista", alcance: "UNIDAD", aliasDe: null, nivel: "OPERATIVO", activo: true },
  jefeLab: { id: "r2", codigo: "JEFE_LAB", nombre: "Jefe de Laboratorio", alcance: "UNIDAD", aliasDe: null, nivel: "JEFATURA", activo: true },
  recepcion: { id: "r3", codigo: "RECEPCION", nombre: "Recepción Central", alcance: "GLOBAL", aliasDe: null, nivel: "OPERATIVO", activo: true },
  superadmin: { id: "r4", codigo: "SUPERADMIN", nombre: "Super Administrador", alcance: "GLOBAL", aliasDe: null, nivel: "SISTEMA", activo: true },
  viejo: { id: "r5", codigo: "TECNICO", nombre: "Técnico de Laboratorio", alcance: "UNIDAD", aliasDe: null, nivel: "OPERATIVO", activo: false },
};
const U = {
  lqc: { id: "u1", codigo: "LQC", nombre: "Laboratorio PRUEBA Químico", tipo: "LABORATORIO", activa: true },
  lmb: { id: "u2", codigo: "LMB", nombre: "Laboratorio PRUEBA Microbiología", tipo: "LABORATORIO", activa: true },
  cerrada: { id: "u3", codigo: "LXX", nombre: "Laboratorio PRUEBA cerrado", tipo: "LABORATORIO", activa: false },
};
const asig = (id: string, rolId: string, unidadId: string | null, extra: Partial<UsuarioInfo["asignaciones"][number]> = {}) => ({
  id,
  rolId,
  unidadId,
  vigenteDesde: ANTES,
  vigenteHasta: null,
  ...extra,
});
const persona = (id: string, username: string, extra: Partial<UsuarioInfo> = {}): UsuarioInfo => ({
  id,
  username,
  nombre: `Persona ${username} PRUEBA`,
  email: `${username}@prueba.local`,
  cargo: "Cargo PRUEBA",
  estado: "activo",
  esPlantilla: false,
  sistema: false,
  unidadPrincipalId: null,
  asignaciones: [],
  ...extra,
});

const datos = (): DatosUsuarios => ({
  roles: Object.values(R),
  unidades: Object.values(U),
  actorId: "p-admin",
  ahora: AHORA,
  usuarios: [
    persona("p-admin", "admin.prueba"),
    persona("p-ana", "ana.prueba", { unidadPrincipalId: U.lqc.id, asignaciones: [asig("a1", R.analista.id, U.lqc.id), asig("a2", R.analista.id, U.lmb.id, { vigenteHasta: ANTES })] }),
    persona("p-beto", "beto.prueba", {
      asignaciones: [
        asig("b1", R.jefeLab.id, U.lqc.id),
        asig("b2", R.analista.id, U.lmb.id, { reemplazoDe: "p-ana", vigenteHasta: new Date("2027-01-01T00:00:00Z") }),
      ],
    }),
    persona("p-root", "root.prueba", { sistema: true, asignaciones: [asig("s1", R.superadmin.id, null)] }),
    persona("p-pl", "plantilla.analista", { esPlantilla: true, estado: "plantilla", email: null, asignaciones: [asig("pl1", R.analista.id, U.lqc.id)] }),
  ],
});

const cols = columnasUsuarios();
const esperado = { tipo: TIPO_PLANILLA_USUARIOS, version: VERSION_PLANILLA_USUARIOS, hojaDatos: HOJA_USUARIOS, columnas: cols, nombrePantalla: NOMBRE_PLANILLA_USUARIOS };
const generar = (d = datos()) => generarLibroAdmin(definicionUsuarios(d), SECRETO, { usuario: "prueba", ahora: AHORA });
const analizar = (b: Buffer, d = datos()) => analizarUsuarios(leerLibroAdmin(b, esperado, SECRETO).filas, d);
const c = (clave: string, fila: number) => celdaAdmin(cols, clave, fila);

/** Filas del libro: 0 admin, 1 ana, 2 beto (orden por usuario); la 3 es la primera vacía. */
const FILA = { admin: 0, ana: 1, beto: 2, nueva: 3 };

describe("planilla de usuarios · generador", () => {
  const b = generar();
  const hojas = leerLibroXlsx(b);

  it("tiene Usuarios, Listas, Instrucciones y Control (oculta)", () => {
    expect(hojas.map((h) => [h.nombre, h.oculta])).toEqual([
      ["Usuarios", false],
      ["Listas", false],
      ["Instrucciones", false],
      ["Control", true],
    ]);
  });

  it("precarga a las personas, sin plantillas ni usuarios de sistema ni claves", () => {
    const filas = hojas[0].filas.slice(3).filter((f) => f[3]);
    expect(filas.map((f) => f[3])).toEqual(["admin.prueba", "ana.prueba", "beto.prueba"]);
    const datosTxt = JSON.stringify(hojas[0].filas);
    expect(datosTxt.includes("plantilla.analista")).toBe(false);
    expect(JSON.stringify(hojas).includes("root.prueba")).toBe(false);
  });

  it("pone los roles vigentes en pares y aparte lo que no se toca (reemplazo)", () => {
    const ana = hojas[0].filas[3 + FILA.ana];
    const j = (k: string) => 3 + cols.findIndex((x) => x.clave === k);
    expect(ana[j("rol1")]).toBe("Analista");
    expect(ana[j("unidad1")]).toBe("LQC — Laboratorio PRUEBA Químico");
    expect(ana[j("rol2")] ?? "").toBe(""); // la cerrada no se lista
    expect(ana[j("unidad_principal")]).toBe("LQC — Laboratorio PRUEBA Químico");
    const beto = hojas[0].filas[3 + FILA.beto];
    expect(beto[j("rol1")]).toBe("Jefe de Laboratorio");
    expect(beto[j("otros")]).toBe("Analista · LMB (reemplazo)");
  });

  it("la hoja Listas trae roles (sin Super Administrador ni desactivados), unidades activas y plantillas", () => {
    const listas = hojas[1].filas;
    expect(listas[0]).toEqual(["Roles", "¿Lleva unidad?", "Unidades", "Usuarios plantilla"]);
    const roles = listas.slice(1).map((f) => f[0]).filter(Boolean);
    expect(roles).toEqual(["Analista", "Jefe de Laboratorio", "Recepción Central"]);
    expect(listas.slice(1).map((f) => f[2]).filter(Boolean)).toEqual(["LMB — Laboratorio PRUEBA Microbiología", "LQC — Laboratorio PRUEBA Químico"]);
    expect(listas[1][3]).toBe("plantilla.analista — Persona plantilla.analista PRUEBA");
  });
});

describe("planilla de usuarios · análisis", () => {
  it("sin tocar nada no hay cambios", () => {
    const r = analizar(generar());
    expect(r.resumen).toEqual({ listo: 0, sin_cambios: 3, error: 0, omitida: 0 });
  });

  it("crea una persona nueva con sus roles y la copia de una plantilla", () => {
    const b = rellenarAdmin(generar(), {
      [c("usuario", FILA.nueva)]: "nueva.prueba",
      [c("nombre", FILA.nueva)]: "Nueva Persona PRUEBA",
      [c("correo", FILA.nueva)]: "nueva@prueba.local",
      [c("unidad_principal", FILA.nueva)]: "LMB",
      [c("rol1", FILA.nueva)]: "Recepción Central",
      [c("copiar_de", FILA.nueva)]: "plantilla.analista — Persona plantilla.analista PRUEBA",
    });
    const f = analizar(b).filas.find((x) => x.username === "nueva.prueba")!;
    expect(f.estado).toBe("listo");
    expect(f.acciones.map((a) => a.t)).toEqual(["crear", "agregar_rol", "agregar_rol"]);
    // La copia lleva el Analista de LQC a LMB (unidad principal del mismo tipo).
    expect(f.acciones).toContainEqual(expect.objectContaining({ t: "agregar_rol", rolId: R.analista.id, unidadId: U.lmb.id }));
    expect(f.acciones).toContainEqual(expect.objectContaining({ t: "agregar_rol", rolId: R.recepcion.id, unidadId: null }));
    expect(f.cambios[0]).toMatch(/contraseña temporal/);
  });

  it("cambia un rol: quita el que venía en la fila (lo cierra) y da el nuevo; reabre una asignación cerrada", () => {
    const b = rellenarAdmin(generar(), { [c("unidad1", FILA.ana)]: "LMB" });
    const f = analizar(b).filas.find((x) => x.username === "ana.prueba")!;
    expect(f.estado).toBe("listo");
    expect(f.acciones).toEqual([
      { t: "agregar_rol", usuarioId: "p-ana", username: "ana.prueba", rolId: R.analista.id, unidadId: U.lmb.id, reabreId: "a2" },
      { t: "quitar_rol", usuarioId: "p-ana", username: "ana.prueba", asignacionId: "a1", rolId: R.analista.id, unidadId: U.lqc.id },
    ]);
    expect(f.cambios[1]).toMatch(/se cierra hoy y queda en el historial/);
  });

  it("no quita lo que no venía en la fila (reemplazos temporales)", () => {
    const b = rellenarAdmin(generar(), { [c("rol1", FILA.beto)]: "", [c("unidad1", FILA.beto)]: "" });
    const f = analizar(b).filas.find((x) => x.username === "beto.prueba")!;
    expect(f.acciones).toEqual([{ t: "quitar_rol", usuarioId: "p-beto", username: "beto.prueba", asignacionId: "b1", rolId: R.jefeLab.id, unidadId: U.lqc.id }]);
  });

  it("desactiva (nunca borra) y no deja desactivarse a uno mismo", () => {
    const b = rellenarAdmin(generar(), { [c("estado", FILA.beto)]: "Inactivo", [c("estado", FILA.admin)]: "Inactivo" });
    const r = analizar(b);
    expect(r.filas.find((x) => x.username === "beto.prueba")!.acciones).toEqual([{ t: "estado", usuarioId: "p-beto", username: "beto.prueba", estado: "inactivo" }]);
    expect(r.filas.find((x) => x.username === "admin.prueba")!.errores).toEqual(["No puede desactivar su propia cuenta."]);
  });

  it("marca los errores con su causa", () => {
    const b = rellenarAdmin(generar(), {
      [c("usuario", 3)]: "uno.prueba",
      [c("nombre", 3)]: "Uno PRUEBA",
      [c("rol1", 3)]: "Rol inventado",
      [c("usuario", 4)]: "dos.prueba",
      [c("nombre", 4)]: "Dos PRUEBA",
      [c("rol1", 4)]: "Recepción Central",
      [c("unidad1", 4)]: "LQC",
      [c("correo", 4)]: "ana.prueba@prueba.local",
      [c("usuario", 5)]: "tres.prueba",
      [c("nombre", 5)]: "Tres PRUEBA",
      [c("rol1", 5)]: "Analista",
      [c("usuario", 6)]: "cuatro.prueba",
      [c("nombre", 6)]: "Cuatro PRUEBA",
      [c("rol1", 6)]: "Super Administrador",
      [c("rol2", 6)]: "Técnico de Laboratorio",
      [c("unidad2", 6)]: "LQC",
      [c("usuario", 7)]: "plantilla.mala",
      [c("nombre", 7)]: "Cinco PRUEBA",
      [c("usuario", 8)]: "uno.prueba",
      [c("nombre", 8)]: "Uno otra vez PRUEBA",
      [c("rol1", 9)]: "Analista",
      [c("unidad1", 9)]: "LXX",
      [c("usuario", 9)]: "seis.prueba",
      [c("nombre", 9)]: "Seis PRUEBA",
    });
    const err = (u: string) => analizar(b).filas.find((x) => x.username === u)!.errores.join(" | ");
    expect(err("uno.prueba")).toMatch(/Rol 1: «Rol inventado» no existe/);
    expect(err("dos.prueba")).toMatch(/Correo repetido: «ana.prueba@prueba.local» ya está en la fila 5/);
    expect(err("dos.prueba")).toMatch(/no corresponde\. Recepción Central vale en todo el IDIC/);
    expect(err("tres.prueba")).toMatch(/Analista vale en una unidad; indique cuál/);
    expect(err("cuatro.prueba")).toMatch(/no se asigna por planilla/);
    expect(err("cuatro.prueba")).toMatch(/está desactivado/);
    expect(err("plantilla.mala")).toMatch(/reservados/);
    expect(analizar(b).filas.filter((x) => x.username === "uno.prueba")[1].errores.join()).toMatch(/repetida \(también en la fila/);
    expect(err("seis.prueba")).toMatch(/LXX está inactiva/);
  });

  it("no toca usuarios plantilla ni de sistema aunque se escriban a mano", () => {
    const b = rellenarAdmin(generar(), {
      [c("usuario", 3)]: "root.prueba",
      [c("nombre", 3)]: "Raíz",
      [c("estado", 3)]: "Inactivo",
      [c("usuario", 4)]: "plantilla.analista",
      [c("nombre", 4)]: "X",
    });
    const r = analizar(b);
    expect(r.filas.filter((x) => x.estado === "omitida").map((x) => x.username)).toEqual(["root.prueba", "plantilla.analista"]);
    expect(r.filas.every((x) => x.estado !== "listo")).toBe(true);
  });

  it("una fila nueva de alguien que ya existe se compara con su cuenta (subir dos veces no repite)", () => {
    const b = rellenarAdmin(generar(), {
      [c("usuario", 3)]: "ANA.PRUEBA",
      [c("nombre", 3)]: "Persona ana.prueba PRUEBA",
      [c("correo", 3)]: "ana.prueba@prueba.local",
      [c("cargo", 3)]: "Cargo PRUEBA",
      [c("unidad_principal", 3)]: "LQC",
      [c("rol1", 3)]: "Analista",
      [c("unidad1", 3)]: "LQC",
      // la fila original de ana se deja como está: queda repetida
    });
    const filas = analizar(b).filas.filter((x) => x.username.toLowerCase() === "ana.prueba");
    expect(filas[1].errores.join()).toMatch(/repetida/);
  });

  it("rechaza filas con las columnas ocultas alteradas y planillas de otro tipo", () => {
    const b = rellenarAdmin(generar(), { [`B${4 + FILA.ana}`]: "r9|u9" });
    const l = leerLibroAdmin(b, esperado, SECRETO);
    expect(l.errores).toEqual([{ filaExcel: 4 + FILA.ana, error: expect.stringMatching(/Fila alterada/) }]);
    expect(() => leerLibroAdmin(generar(), { ...esperado, tipo: "otra" }, SECRETO)).toThrow(LibroAdminError);
    expect(() => leerLibroAdmin(generar(), esperado, "otro-secreto")).toThrow(/no fue generada por este LIMS/);
  });

  it("busca opciones por texto completo, código o nombre, sin tildes", () => {
    const op = [{ valor: 1, textos: ["LQC — Laboratorio Químico", "LQC", "Laboratorio Químico"] }];
    expect(buscarOpcion("lqc", op)).toBe(1);
    expect(buscarOpcion("laboratorio quimico", op)).toBe(1);
    expect(buscarOpcion("LQC — otro nombre", op)).toBe(1);
    expect(buscarOpcion("LMB", op)).toBeNull();
  });
});

describe("planilla de usuarios · datos cargados antes", () => {
  it("un par que ya existe fuera de la regla de alcance se mantiene con aviso, sin error ni cambio", () => {
    const d = datos();
    d.usuarios[1].asignaciones.push(asig("a3", R.recepcion.id, U.lqc.id));
    const r = analizar(generar(d), d);
    const ana = r.filas.find((f) => f.username === "ana.prueba")!;
    expect(ana.estado).toBe("sin_cambios");
    expect(ana.avisos.join(" ")).toMatch(/ya lo tiene así y se mantiene/);
  });
  it("el mismo par nuevo para otra persona sí es error", () => {
    const b = rellenarAdmin(generar(), { [c("rol2", FILA.ana)]: "Recepción Central", [c("unidad2", FILA.ana)]: "LMB" });
    expect(analizar(b).filas[FILA.ana].errores[0]).toMatch(/vale en todo el IDIC/);
  });
});
