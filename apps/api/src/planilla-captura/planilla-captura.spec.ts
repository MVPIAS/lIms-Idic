import { inflateRawSync } from "node:zlib";
import { leerLibroXlsx } from "../common/tabla-archivo";
import { columna, zip } from "../common/xlsx-escritura";
import {
  analizarPlanilla,
  fechaDe,
  generarPlanilla,
  leerPlanilla,
  numeroDe,
  PlanillaError,
  PRIMERA_FILA_DATOS,
  type DefinicionPlanilla,
} from "./planilla-captura";
import { definicionResultadosOt, entradaDeFila, lecturasDe, metaDe, validadorResultados, type ResultadoDeOt } from "./resultados-ot";
import { aplicarPuntos, datosPuntosDe, definicionPuntos } from "./metrologia-puntos";

const SECRETO = "secreto-de-prueba-0123456789-abcdef";

/* --------------------------- utilidades: «rellenar en Excel» por programa --- */

function entradas(b: Buffer): { nombre: string; datos: Buffer }[] {
  const out: { nombre: string; datos: Buffer }[] = [];
  let p = 0;
  while (p + 30 <= b.length && b.readUInt32LE(p) === 0x04034b50) {
    const metodo = b.readUInt16LE(p + 8);
    const comp = b.readUInt32LE(p + 18);
    const ln = b.readUInt16LE(p + 26);
    const le = b.readUInt16LE(p + 28);
    const nombre = b.toString("utf8", p + 30, p + 30 + ln);
    const crudo = b.subarray(p + 30 + ln + le, p + 30 + ln + le + comp);
    out.push({ nombre, datos: metodo === 8 ? inflateRawSync(crudo) : Buffer.from(crudo) });
    p += 30 + ln + le + comp;
  }
  return out;
}

/** Escribe valores en celdas de la hoja Datos (como lo haría el usuario en Excel). */
function rellenar(b: Buffer, celdas: Record<string, string | number>, hoja = "xl/worksheets/sheet1.xml"): Buffer {
  const es = entradas(b).map((e) => {
    if (e.nombre !== hoja) return e;
    let x = e.datos.toString("utf8");
    for (const [ref, v] of Object.entries(celdas)) {
      const nueva = typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
      const re = new RegExp(`<c r="${ref}"(?: [^>/]*)?(?:/>|>[\\s\\S]*?</c>)`);
      if (!re.test(x)) throw new Error(`No existe la celda ${ref}`);
      x = x.replace(re, nueva);
    }
    return { nombre: e.nombre, datos: Buffer.from(x, "utf8") };
  });
  return zip(es);
}

const ref = (def: DefinicionPlanilla, clave: string, fila: number) => `${columna(2 + def.columnas.findIndex((c) => c.clave === clave))}${PRIMERA_FILA_DATOS + fila}`;

/* ----------------------------------------------------------- datos PRUEBA --- */

const OT = { id: "11111111-1111-4111-8111-111111111111", codigo: "OT-PRUEBA-0001" };
const base: ResultadoDeOt = {
  id: "",
  estado: "pendiente",
  tipoDato: "numerico",
  unidad: "g",
  limiteInf: "10",
  limiteSup: "20",
  muestra: { codigo: "OT-PRUEBA-0001-M1" },
  catAnalito: { nombre: "Densidad PRUEBA" },
  catMetodo: { codigo: "M-PRUEBA", nombre: "Método PRUEBA" },
  laboratorio: "LQC",
  laboratorioId: "aaaaaaaa-0000-4000-8000-000000000001",
  puedo: { capturar: true },
  condicionesAmbientales: "opcional",
};
const resultados: ResultadoDeOt[] = [
  { ...base, id: "r0000000-0000-4000-8000-000000000001" },
  { ...base, id: "r0000000-0000-4000-8000-000000000002", tipoDato: "atributo", limiteInf: null, limiteSup: null, nominal: "Cumple", catAnalito: { nombre: "Inspección visual PRUEBA" } },
  { ...base, id: "r0000000-0000-4000-8000-000000000003", estado: "aprobado", valorNumerico: 15, valorTexto: "15", veredicto: "cumple" },
  { ...base, id: "r0000000-0000-4000-8000-000000000004", estado: "capturado", valorNumerico: 12, valorTexto: "12", veredicto: "cumple", temperatura: 21, observacion: "PRUEBA previa" },
  { ...base, id: "r0000000-0000-4000-8000-000000000005", formulaAplicable: "C1/C2", nCampos: 2, campos: [{ nombre: "masa", unidad: "g" }, { nombre: "volumen", unidad: "mL" }] },
];
const equipos = [
  { id: "eeeeeeee-0000-4000-8000-000000000001", codigo: "EQ-PRUEBA-1", unidadId: "aaaaaaaa-0000-4000-8000-000000000001", apto: true },
  { id: "eeeeeeee-0000-4000-8000-000000000002", codigo: "EQ-PRUEBA-2", unidadId: "aaaaaaaa-0000-4000-8000-000000000099", apto: true },
];
const def = () => definicionResultadosOt({ ot: OT, resultados }, equipos);
const validar = () => validadorResultados(new Map(resultados.map((r) => [r.id, metaDe(r)])), equipos);
const analizar = (b: Buffer, d = def()) => analizarPlanilla(d, leerPlanilla(b), SECRETO, validar());

/* ------------------------------------------------------------------ tests --- */

describe("planilla de captura · generador", () => {
  const b = generarPlanilla(def(), SECRETO, { usuario: "prueba" });
  const hojas = leerLibroXlsx(b);

  it("tiene Datos, Instrucciones y las hojas ocultas Listas y Control", () => {
    expect(hojas.map((h) => [h.nombre, h.oculta])).toEqual([
      ["Datos", false],
      ["Instrucciones", false],
      ["Listas", true],
      ["Control", true],
    ]);
    const ctl = Object.fromEntries(hojas[3].filas.map((f) => [f[0], f[1]]));
    expect(ctl.tipo).toBe("resultados-ot");
    expect(ctl.contexto).toBe(OT.id);
    expect(ctl.firma).toMatch(/^[0-9a-f]{32}$/);
  });

  it("protege la hoja, oculta id y sello y valida listas y números", () => {
    const xml = entradas(b).find((e) => e.nombre === "xl/worksheets/sheet1.xml")!.datos.toString("utf8");
    expect(xml).toContain("<sheetProtection");
    expect(xml).toMatch(/<col min="1" max="1"[^>]*hidden="1"/);
    expect(xml).toMatch(/<col min="2" max="2"[^>]*hidden="1"/);
    expect(xml).toContain('<row r="3" hidden="1">');
    expect(xml).toContain('type="list"');
    expect(xml).toContain("&quot;Cumple,No cumple&quot;");
    expect(xml).toContain("'Listas'!$A$2:$A$3");
    expect(xml).toMatch(/type="decimal" operator="between"[^>]*><formula1>0<\/formula1><formula2>100<\/formula2>/);
  });

  it("escribe la identificación y deja vacías las celdas a rellenar", () => {
    const datos = hojas[0].filas;
    expect(datos[1]).toContain("Resultado");
    expect(datos[3][0]).toBe(resultados[0].id);
    expect(datos[3]).toContain("Densidad PRUEBA");
    // La fila aprobada sale rosada (sin celdas a rellenar) y con su valor en «Valor actual».
    expect(datos[5]).toContain("15");
  });
});

describe("planilla de captura · lectura y vista previa", () => {
  const d = def();
  const limpia = generarPlanilla(d, SECRETO);

  it("celdas vacías = no tocar: una planilla sin rellenar no cambia nada", () => {
    const a = analizar(limpia);
    expect(a.filas).toEqual([]);
    expect(a.resumen.vacias).toBe(resultados.length);
  });

  it("detecta los cambios de las filas rellenadas y lee coma decimal y listas", () => {
    const b = rellenar(limpia, {
      [ref(d, "valor", 0)]: "12,5",
      [ref(d, "temperatura", 0)]: 21.5,
      [ref(d, "equipo", 0)]: "eq-prueba-1",
      [ref(d, "atributo", 1)]: "no cumple",
      [ref(d, "observacion", 1)]: "Rayas PRUEBA",
    });
    const a = analizar(b);
    const f0 = a.filas.find((f) => f.id === resultados[0].id)!;
    expect(f0.estado).toBe("listo");
    expect(f0.valores).toMatchObject({ valor: "12,5", temperatura: 21.5, equipo: "EQ-PRUEBA-1" });
    expect(f0.cambios.map((c) => c.clave)).toEqual(["valor", "equipo", "temperatura"]);
    const f1 = a.filas.find((f) => f.id === resultados[1].id)!;
    expect(f1.estado).toBe("listo");
    expect(f1.valores.atributo).toBe("No cumple");
  });

  it("rechaza la planilla de otra OT", () => {
    const otra = definicionResultadosOt({ ot: { id: "22222222-2222-4222-8222-222222222222", codigo: "OT-PRUEBA-0002" }, resultados }, equipos);
    const b = generarPlanilla(otra, SECRETO);
    expect(() => analizar(b, d)).toThrow(PlanillaError);
    expect(() => analizar(b, d)).toThrow(/OT-PRUEBA-0002/);
  });

  it("rechaza la planilla con un id alterado (firma) y la fila con columnas grises alteradas", () => {
    expect(() => analizar(rellenar(limpia, { [`A${PRIMERA_FILA_DATOS}`]: resultados[4].id, [ref(d, "valor", 0)]: "1" }))).toThrow(/alterada/);
    const a = analizar(rellenar(limpia, { [ref(d, "ensayo", 0)]: "Otro ensayo", [ref(d, "valor", 0)]: "11" }));
    expect(a.filas[0].estado).toBe("error");
    expect(a.filas[0].errores[0]).toMatch(/Fila alterada.*Ensayo/);
  });

  it("valor no numérico o fuera de rango en una columna numérica", () => {
    const a = analizar(rellenar(limpia, { [ref(d, "valor", 0)]: "12", [ref(d, "humedad", 0)]: "mucha", [ref(d, "temperatura", 0)]: 5000 }));
    expect(a.filas[0].estado).toBe("error");
    expect(a.filas[0].errores.join(" ")).toMatch(/HR \(%\).*no es un número/);
    expect(a.filas[0].errores.join(" ")).toMatch(/T \(°C\).*fuera del rango/);
  });

  it("un resultado aprobado (firmado) nunca se sobrescribe: queda bloqueado", () => {
    const a = analizar(rellenar(limpia, { [ref(d, "observacion", 2)]: "intento PRUEBA" }));
    const f = a.filas.find((x) => x.id === resultados[2].id)!;
    expect(f.estado).toBe("bloqueada");
    expect(f.errores[0]).toMatch(/aprobado/);
  });

  it("la fila que cambió en el LIMS después de descargar queda desactualizada", () => {
    const b = rellenar(limpia, { [ref(d, "valor", 0)]: "13" });
    const ahora = definicionResultadosOt({ ot: OT, resultados: resultados.map((r, i) => (i === 0 ? { ...r, estado: "capturado", valorTexto: "14", valorNumerico: 14 } : r)) }, equipos);
    const a = analizarPlanilla(ahora, leerPlanilla(b), SECRETO);
    expect(a.filas[0].errores[0]).toMatch(/cambió en el LIMS/);
  });

  it("corregir lo ya capturado exige resultado y motivo; el equipo debe ser del laboratorio", () => {
    const a = analizar(rellenar(limpia, { [ref(d, "temperatura", 3)]: 22, [ref(d, "valor", 0)]: "12", [ref(d, "equipo", 0)]: "EQ-PRUEBA-2" }));
    const corr = a.filas.find((x) => x.id === resultados[3].id)!;
    expect(corr.errores.join(" ")).toMatch(/escriba de nuevo su resultado/);
    expect(corr.errores.join(" ")).toMatch(/motivo de la corrección/);
    expect(a.filas.find((x) => x.id === resultados[0].id)!.errores.join(" ")).toMatch(/no es del laboratorio/);
  });

  it("«No cumple» sin observación y dos formas de resultado a la vez", () => {
    const a = analizar(rellenar(limpia, { [ref(d, "atributo", 1)]: "No cumple", [ref(d, "valor", 0)]: "12", [ref(d, "replicas", 0)]: "12; 13" }));
    expect(a.filas.find((x) => x.id === resultados[1].id)!.errores.join(" ")).toMatch(/observación/);
    expect(a.filas.find((x) => x.id === resultados[0].id)!.errores.join(" ")).toMatch(/una sola forma/);
  });

  it("no acepta archivos que no son planillas del LIMS", () => {
    expect(() => leerPlanilla(Buffer.from("no es un excel"))).toThrow(PlanillaError);
    const otroLibro = zip([{ nombre: "[Content_Types].xml", datos: Buffer.from("<x/>") }]);
    expect(() => leerPlanilla(otroLibro)).toThrow(PlanillaError);
  });
});

describe("planilla de captura · cuerpo de la captura (mismo servicio que la pantalla)", () => {
  const d = def();
  const meta = new Map(resultados.map((r) => [r.id, metaDe(r)]));

  it("lo no escrito conserva el valor actual y la corrección lleva el motivo", () => {
    const fila = d.filas[3];
    const e = entradaDeFila(fila, { valor: "13,1", motivo: "Error de digitación PRUEBA" }, meta.get(fila.id)!, equipos, { archivo: "p.xlsx" });
    expect(e).toMatchObject({ valor: 13.1, temperatura: 21, observacion: "PRUEBA previa", motivo: "Error de digitación PRUEBA (planilla Excel p.xlsx)" });
    expect(e).not.toHaveProperty("humedad");
  });

  it("atributo, equipo por código y lecturas C1..Cn", () => {
    const e1 = entradaDeFila(d.filas[1], { atributo: "Cumple" }, meta.get(d.filas[1].id)!, equipos, { archivo: "p.xlsx" });
    expect(e1).toMatchObject({ atributo: "cumple", motivo: "Captura por planilla Excel (p.xlsx)" });
    const e5 = entradaDeFila(d.filas[4], { C1: "10; 11", C2: "2;2", equipo: "EQ-PRUEBA-1" }, meta.get(d.filas[4].id)!, equipos, { archivo: "p.xlsx", confirmarAvisos: true });
    expect(e5).toMatchObject({ lecturas: [{ C1: 10, C2: 2 }, { C1: 11, C2: 2 }], equipoId: equipos[0].id, confirmarAvisos: true });
    expect(lecturasDe({ C1: "1;2", C2: "3" }, 2).error).toMatch(/mismo número/);
  });
});

describe("planilla de captura · tipos de celda", () => {
  it("números con coma, punto o exponente", () => {
    expect(numeroDe("12,5")).toBe(12.5);
    expect(numeroDe(" -0.25 ")).toBe(-0.25);
    expect(numeroDe("1E-3")).toBe(0.001);
    expect(numeroDe("1.234,5")).toBeNull();
    expect(numeroDe("abc")).toBeNull();
  });
  it("fechas en hora de Chile: texto o número de serie de Excel", () => {
    expect(fechaDe("10-12-2026 09:30")).toBe("2026-12-10T12:30:00.000Z");
    expect(fechaDe("2026-07-01 08:00")).toBe("2026-07-01T12:00:00.000Z");
    expect(fechaDe("46366.5")).toBe(fechaDe("10-12-2026 12:00"));
    expect(fechaDe("31-02-x")).toBeNull();
  });
});

describe("planilla de captura · puntos de calibración (metrología)", () => {
  const datos = datosPuntosDe({ unidad: "V", series: 2, kPatron: 2, regla: "con_u", pts: [{ funcion: "DC PRUEBA", nominal: 10, unidad: "V", res: 0.01, Upat: 0.002, emp: null, inst: [10.01, null], pat: [10, 10] }] });
  const d = definicionPuntos(datos, { contextoId: "nueva", magnitud: "Eléctrica" });

  it("ida y vuelta: lo escrito se suma al formulario y las filas libres agregan puntos", () => {
    const b = rellenar(generarPlanilla(d, SECRETO), { [ref(d, "i2", 0)]: 10.02, [ref(d, "nominal", 1)]: 20, [ref(d, "i1", 1)]: "20,01", [ref(d, "p1", 1)]: 20 });
    const a = analizarPlanilla(d, leerPlanilla(b), SECRETO);
    expect(a.resumen).toMatchObject({ listo: 2, error: 0 });
    const r = aplicarPuntos(datos, a.filas.filter((f) => f.estado === "listo"));
    expect(r.pts[0].inst).toEqual([10.01, 10.02]);
    expect(r.pts[1]).toMatchObject({ nominal: 20, inst: [20.01, null], pat: [20, null], unidad: "V" });
  });

  it("rechaza la planilla con otro número de series", () => {
    const otra = definicionPuntos({ ...datos, series: 3 }, { contextoId: "nueva", magnitud: "Eléctrica" });
    expect(() => analizarPlanilla(d, leerPlanilla(generarPlanilla(otra, SECRETO)), SECRETO)).toThrow(/3 series/);
  });
});

describe("QA-01 · métodos con duplicado en la planilla de la OT", () => {
  const { definicionResultadosOt, validadorResultados, metaDe, entradaDeFila, fusionarDuplicado, coma } = require("./resultados-ot");
  const r = { id: "r1", estado: "pendiente", tipoDato: "numerico", formulaAplicable: "C1*C2", nCampos: 2, duplicado: true, limiteInf: "15.0", catAnalito: { nombre: "Proteína cruda PRUEBA" } };
  const def = definicionResultadosOt({ ot: { id: "o", codigo: "OT-PRUEBA" }, resultados: [r] }, []);
  const meta = new Map([["r1", metaDe(r)]]);
  const fila = def.filas[0];
  it("la planilla trae columnas X′ y el Mín. con coma", () => {
    const claves = def.columnas.map((c: any) => c.clave);
    expect(claves).toEqual(expect.arrayContaining(["valor2", "C1x", "C2x"]));
    expect(fila.editables).toEqual(expect.arrayContaining(["valor2", "C1x", "C2x"]));
    expect(fila.valores.min).toBe("15,0");
    expect(coma("0.0001")).toBe("0,0001");
  });
  it("con una sola determinación la vista previa dice «No se grabará»", () => {
    const err = validadorResultados(meta, [])(fila, { C1: "1,2", C2: "3" });
    expect(err.join(" ")).toMatch(/No se grabará: el método pide duplicado/);
  });
  it("con X y X′ se graban dos lecturas", () => {
    const v = { C1: "1,2", C2: "3", C1x: "1,3", C2x: "3,1" };
    expect(validadorResultados(meta, [])(fila, v)).toEqual([]);
    const e = entradaDeFila(fila, v, meta.get("r1"), [], { archivo: "x.xlsx" });
    expect(e.lecturas).toEqual([{ C1: 1.2, C2: 3 }, { C1: 1.3, C2: 3.1 }]);
  });
  it("Resultado + Resultado X′ pasan a réplicas", () => {
    expect(fusionarDuplicado({ valor: "12,3", valor2: "12,5" }, 0)).toEqual({ replicas: "12,3; 12,5" });
  });
});

describe("VD-02 · réplicas con texto", () => {
  const { definicionResultadosOt, validadorResultados, metaDe } = require("./resultados-ot");
  it("«1,11;uno;1,12» es error", () => {
    const r = { id: "r2", estado: "pendiente", tipoDato: "numerico", catAnalito: { nombre: "PRUEBA" } };
    const def = definicionResultadosOt({ ot: { id: "o", codigo: "OT-PRUEBA" }, resultados: [r] }, []);
    const err = validadorResultados(new Map([["r2", metaDe(r)]]), [])(def.filas[0], { replicas: "1,11;uno;1,12" });
    expect(err.join(" ")).toMatch(/«uno» no es un número/);
    expect(validadorResultados(new Map([["r2", metaDe(r)]]), [])(def.filas[0], { replicas: "1,11; 1,12" })).toEqual([]);
  });
});
