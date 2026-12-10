import {
  elegirCuerpoFijo,
  erroresAntesDeAprobar,
  esPlantillaPropia,
  previaCuerpoFijo,
  renderCuerpoFijo,
  validarCuerpoFijo,
  type DefinicionFija,
} from "./motor-fijo";
import { cuerpoFijo, registrarUsoPlantilla } from "./version-fija";

const DEF: DefinicionFija = {
  clave: "SIS-PRUEBA",
  nombre: "Documento PRUEBA",
  proceso: "Pruebas",
  unidad: "Todas",
  entidad: "prueba",
  estado: "convertido",
  variables: [
    { clave: "doc.numero", descripcion: "Número" },
    { clave: "doc.anulado", descripcion: "Anulado" },
    { clave: "doc.nota", descripcion: "Nota opcional" },
    { clave: "filas", descripcion: "Filas", bloque: true },
  ],
  cuerpoInicial: "<h1>DOC {{doc.numero}}</h1>{{#si doc.anulado}}<p>ANULADO</p>{{/si}}<table>{{filas}}</table>",
  ejemplo: () => ({ datos: { doc: { numero: "PRUEBA-1", anulado: false } }, bloques: { filas: "<tr><td>x</td></tr>" } }),
};
const ctx = DEF.ejemplo();
const fijo = () => "<p>FORMATO FIJO</p>";

describe("motor de documentos del sistema", () => {
  it("valida marcas, variables, condicionales y bloques", () => {
    expect(validarCuerpoFijo(DEF.cuerpoInicial, DEF.variables)).toEqual([]);
    expect(validarCuerpoFijo("", DEF.variables)).toEqual(["El cuerpo de la plantilla está vacío."]);
    expect(validarCuerpoFijo("{{doc.inventada}}", DEF.variables).join(" ")).toMatch(/no existe/);
    expect(validarCuerpoFijo("{{#si doc.numero}}x", DEF.variables).join(" ")).toMatch(/Falta cerrar/);
    expect(validarCuerpoFijo("{{#si filas}}x{{/si}}", DEF.variables).join(" ")).toMatch(/es un bloque/);
    expect(validarCuerpoFijo("{{doc.numero}", DEF.variables).join(" ")).toMatch(/sin su cierre/);
  });

  it("una variable documentada sin dato sale vacía (no rompe la versión)", () => {
    const html = renderCuerpoFijo("A{{doc.nota}}B {{doc.numero}}", DEF, ctx);
    expect(html).toBe("AB PRUEBA-1");
  });

  it("los datos se escapan y los bloques no", () => {
    const html = renderCuerpoFijo(DEF.cuerpoInicial, DEF, { datos: { doc: { numero: "<b>&" } }, bloques: { filas: "<tr></tr>" } });
    expect(html).toContain("DOC &lt;b&gt;&amp;");
    expect(html).toContain("<table><tr></tr></table>");
  });

  it("genera con la plantilla vigente", () => {
    const r = elegirCuerpoFijo(DEF, ctx, [{ id: "v2", numero: 2, estado: "VIGENTE", cuerpoHtml: "<h2>V2 {{doc.numero}}</h2>" }], fijo);
    expect(r.cuerpo).toBe("<h2>V2 PRUEBA-1</h2>");
    expect(r.version).toEqual({ id: "v2", numero: 2 });
  });

  it("sin versión vigente cae al formato fijo", () => {
    const r = elegirCuerpoFijo(DEF, ctx, [], fijo);
    expect(r.cuerpo).toBe("<p>FORMATO FIJO</p>");
    expect(r.version).toBeNull();
  });

  it("si la vigente falla usa la anterior, y si ninguna sirve, el formato fijo", () => {
    const rotas = [
      { id: "v3", numero: 3, estado: "VIGENTE", cuerpoHtml: "{{doc.inexistente}}" },
      { id: "v2", numero: 2, estado: "RETIRADA", cuerpoHtml: "<p>V2 {{doc.numero}}</p>" },
    ];
    const r = elegirCuerpoFijo(DEF, ctx, rotas, fijo);
    expect(r.version?.numero).toBe(2);
    expect(r.avisos[0]).toMatch(/versión 3/);
    expect(elegirCuerpoFijo(DEF, ctx, [rotas[0]], fijo).cuerpo).toBe("<p>FORMATO FIJO</p>");
  });

  it("la vista previa de un borrador con errores muestra lo que puede y avisa", () => {
    const r = previaCuerpoFijo(DEF, ctx, { cuerpoHtml: "<p>{{doc.numero}} {{doc.mal}}</p>" }, fijo);
    expect(r.cuerpo).toContain("PRUEBA-1");
    expect(r.avisos.join(" ")).toMatch(/no existe/);
    expect(previaCuerpoFijo(DEF, ctx, { cuerpoHtml: null }, fijo).cuerpo).toBe("<p>FORMATO FIJO</p>");
  });

  it("no se aprueba una versión que no rinde con el ejemplo", () => {
    expect(erroresAntesDeAprobar(DEF, DEF.cuerpoInicial)).toEqual([]);
    expect(erroresAntesDeAprobar(DEF, "{{#no doc.numero}}x").length).toBeGreaterThan(0);
  });

  it("los documentos del sistema y la cotización son plantillas propias", () => {
    expect(esPlantillaPropia("DOCUMENTO_SISTEMA")).toBe(true);
    expect(esPlantillaPropia("COTIZACION")).toBe(true);
    expect(esPlantillaPropia("CERTIFICADO")).toBe(false);
  });
});

/** BD falsa: devuelve las versiones dadas y guarda los INSERT de plantilla_uso. */
function bdFalsa(versiones: any[]) {
  const usos: any[][] = [];
  return {
    usos,
    $queryRawUnsafe: async () => versiones,
    $executeRawUnsafe: async (_sql: string, ...args: any[]) => {
      usos.push(args);
      return 1;
    },
  };
}

describe("cuerpoFijo · versión vigente desde la BD y versión usada", () => {
  it("genera con la vigente y guarda la versión usada en el registro emitido", async () => {
    const db = bdFalsa([{ id: "11111111-1111-1111-1111-111111111111", numero: 4, estado: "VIGENTE", cuerpoHtml: "<p>V4 {{doc.numero}}</p>" }]);
    const r = await cuerpoFijo(db, "t1", DEF, ctx, fijo, { entidadId: "reg-1", usuarioId: "u1" });
    expect(r.cuerpo).toBe("<p>V4 PRUEBA-1</p>");
    expect(db.usos).toHaveLength(1);
    expect(db.usos[0]).toEqual(["t1", "11111111-1111-1111-1111-111111111111", "prueba", "reg-1", "u1"]);
  });

  it("sin plantilla en la BD: formato fijo y no anota versión", async () => {
    const db = bdFalsa([]);
    const r = await cuerpoFijo(db, "t1", DEF, ctx, fijo, { entidadId: "reg-1" });
    expect(r.cuerpo).toBe("<p>FORMATO FIJO</p>");
    expect(r.version).toBeNull();
    expect(db.usos).toHaveLength(0);
  });

  it("si la BD falla al leer versiones, formato fijo (no rompe la emisión)", async () => {
    const db = { $queryRawUnsafe: async () => { throw new Error("relation does not exist"); }, $executeRawUnsafe: async () => 1 };
    const r = await cuerpoFijo(db, "t1", DEF, ctx, fijo, { entidadId: "reg-1" });
    expect(r.cuerpo).toBe("<p>FORMATO FIJO</p>");
  });

  it("registrarUsoPlantilla nunca lanza", async () => {
    const db = { $executeRawUnsafe: async () => { throw new Error("sin tabla"); } };
    await expect(registrarUsoPlantilla(db, { tenantId: "t", versionId: "v", entidad: "e", entidadId: "i" })).resolves.toBeUndefined();
  });
});
