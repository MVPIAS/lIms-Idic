import { claveEspecificacion, filtrosPanel } from "./catalogo-v2.module";
import { contiene } from "../common/base-crud.service";

describe("paneles de ensayo · filtros en el servidor", () => {
  it("sin filtros no agrega condiciones", () => {
    expect(filtrosPanel({ search: "  ", elemento: "" })).toEqual({ sql: "", args: [] });
  });
  it("cada columna busca por código o nombre en su maestra y con parámetros", () => {
    const f = filtrosPanel({ elemento: "Pinturas PRUEBA", metodo: "904" });
    expect(f.args).toEqual(["Pinturas PRUEBA", "904"]);
    expect(f.sql).toContain("p.elemento_id IN (SELECT x.id FROM cat_elemento");
    expect(f.sql).toContain("$2");
    expect(f.sql).toContain("$3");
    expect(f.sql).not.toContain("PRUEBA");
  });
  it("el buscador mira elemento, método, ensayo y tipo con un solo parámetro", () => {
    const f = filtrosPanel({ search: "pH" });
    expect(f.args).toEqual(["pH"]);
    for (const t of ["cat_elemento", "cat_metodo", "cat_ensayo", "inspec_tipo"]) expect(f.sql).toContain(t);
  });
  it("orden numérico y estado; un texto que no corresponde no devuelve filas", () => {
    expect(filtrosPanel({ orden: "3" }).args).toEqual([3]);
    expect(filtrosPanel({ orden: "x" }).sql).toContain("FALSE");
    expect(filtrosPanel({ activo: "inac" }).sql).toContain("NOT p.activo");
    expect(filtrosPanel({ activo: "act" }).sql).toBe(" AND p.activo");
    expect(filtrosPanel({ activo: "zz" }).sql).toContain("FALSE");
  });
});

describe("búsqueda por relaciones y clave de la especificación", () => {
  it("«analito.metodo.codigo» se anida", () => {
    expect(contiene("analito.metodo.codigo", "403")).toEqual({ analito: { metodo: { codigo: { contains: "403", mode: "insensitive" } } } });
    expect(contiene("codigo", "403")).toEqual({ codigo: { contains: "403", mode: "insensitive" } });
  });
  it("el mismo contenido da la misma clave; otro límite, otra", () => {
    const a = claveEspecificacion({ ambito: "estandar", limiteInf: "1" });
    expect(a).toBe(claveEspecificacion({ ambito: "estandar ", limiteInf: "1", texto: null }));
    expect(a).not.toBe(claveEspecificacion({ ambito: "estandar", limiteInf: "2" }));
    expect(a).toHaveLength(32);
  });
});
