import { configEfectiva } from "./config-informe";
import { armarInforme, modalidadEfectiva, modalidadInicial, modalidadSugerida, origenModalidad, todosSoloResultado, type ResultadoParaInforme } from "./filas-informe";
import { bloqueResultados } from "./bloques-informe";
import { antecedentesInforme, datosRecepcionInforme, NO_APLICA } from "./antecedentes-informe";

/** Formatos de Alimentos (EP-02 5.1, revisión 29-10), tal como los siembra align_ali_alimentos.sql. */
const IVC_ALI = configEfectiva("PLANILLA", {
  agrupacion: "muestra",
  columnaMetodo: false,
  columnaUnidad: false,
  columnasRequisito: "min_max_otros",
  referencias: false,
  anexoFotografico: false,
  modalidadPorDefecto: "cumplimiento",
  etiquetas: { ensayo: "Análisis", minimo: "Mín.", maximo: "Máx.", otros: "Otros", resultado: "Resultado", veredicto: "Observ." },
});
const IE_ALI = configEfectiva("I.ENSAYO", {
  agrupacion: "muestra",
  columnaMetodo: false,
  columnaUnidad: true,
  referencias: false,
  modalidadPorDefecto: "solo_resultados",
  etiquetas: { ensayo: "Ensayos", resultado: "Resultado" },
});

const r = (p: Partial<ResultadoParaInforme>): ResultadoParaInforme => ({
  id: p.id ?? "r1",
  muestraId: p.muestraId ?? "m1",
  muestraCodigo: p.muestraCodigo ?? "OT-PRUEBA-0002-M1",
  ensayo: p.ensayo ?? "Recuento de aerobios mesófilos",
  tipoDato: "numerico",
  ...p,
});

const filas = [
  r({ id: "a", ensayo: "Salmonella en 25 g", nominal: "Ausencia", tipoDato: "texto", valorTexto: "Ausencia", veredicto: "cumple" }),
  r({ id: "b", ensayo: "Recuento de aerobios mesófilos", limiteSup: "100000", valorNumerico: 40, unidad: "ufc/g", veredicto: "cumple" }),
];
const cabeceras = (html: string) => [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);

describe("Reporte I.V.C. de Alimentos · Análisis · Mín. · Máx. · Otros · Resultado · Observ.", () => {
  const modalidad = modalidadInicial(IVC_ALI, filas);
  const html = bloqueResultados(armarInforme(filas, IVC_ALI, modalidad), IVC_ALI);
  it("propone cumplimiento y arma la cabecera de seis columnas", () => {
    expect(modalidad).toBe("cumplimiento");
    expect(cabeceras(html)).toEqual(["Análisis", "Mín.", "Máx.", "Otros", "Resultado", "Observ."]);
  });
  it("el requisito de texto va en «Otros» y el máximo en su columna", () => {
    expect(html).toMatch(/Salmonella en 25 g<\/td><td class="num">—<\/td><td class="num">—<\/td><td>Ausencia<\/td><td>Ausencia/);
    expect(html).toMatch(/<td class="num">100000<\/td><td>—<\/td><td>40/);
    expect(html).toContain("Cumple");
  });
  it("un requisito de atributo (P/A) sin cotas también va en «Otros»", () => {
    const pa = [r({ id: "c", ensayo: "Salmonella", requisito: "Ausencia en 25 g", tipoDato: "atributo", valorTexto: "Ausencia", veredicto: "cumple" })];
    const h = bloqueResultados(armarInforme(pa, IVC_ALI, "cumplimiento"), IVC_ALI);
    expect(h).toMatch(/<td class="num">—<\/td><td class="num">—<\/td><td>Ausencia en 25 g<\/td>/);
  });
});

describe("LQA · solo resultados, sin Cumple / No cumple (SAL-07)", () => {
  const lqa = [
    r({ id: "q1", ensayo: "Acidez", limiteSup: "1,5", valorNumerico: 0.8, unidad: "%", veredicto: "informativo", evaluacion: "solo_resultado" }),
    r({ id: "q2", ensayo: "Índice de peróxido", limiteSup: "10", valorNumerico: 4, unidad: "meq/kg", veredicto: "informativo", evaluacion: "solo_resultado" }),
  ];
  it("aunque el I.V.C. fije cumplimiento, sale sin requisito ni veredicto", () => {
    expect(todosSoloResultado(lqa)).toBe(true);
    const m = modalidadInicial(IVC_ALI, lqa);
    expect(m).toBe("solo_resultados");
    const html = bloqueResultados(armarInforme(lqa, IVC_ALI, m), IVC_ALI);
    expect(cabeceras(html)).toEqual(["Análisis", "Resultado"]);
    expect(html).not.toMatch(/Cumple|Informativo/);
  });
  it("quien emite pide cumplimiento: igual sale solo resultados", () => {
    expect(modalidadEfectiva("cumplimiento", lqa)).toBe("solo_resultados");
    expect(origenModalidad(IVC_ALI, lqa)).toBe("sugerida");
    expect(origenModalidad(IVC_ALI, filas)).toBe("plantilla");
  });
  it("si algún ensayo sí tiene condición, se respeta el cumplimiento", () => {
    const mixto = [...lqa, r({ id: "q3", ensayo: "Humedad", limiteSup: "14", valorNumerico: 12, veredicto: "cumple" })];
    expect(todosSoloResultado(mixto)).toBe(false);
    expect(modalidadEfectiva("cumplimiento", mixto)).toBe("cumplimiento");
    expect(todosSoloResultado([])).toBe(false);
  });
});

describe("Informe de Ensayos de Alimentos · solo resultados por defecto", () => {
  it("la plantilla fija la modalidad aunque los ensayos tengan requisito", () => {
    expect(modalidadInicial(IE_ALI, filas)).toBe("solo_resultados");
    const html = bloqueResultados(armarInforme(filas, IE_ALI, "solo_resultados"), IE_ALI);
    expect(cabeceras(html)).toEqual(["Ensayos", "Unidad", "Resultado"]);
    expect(html).not.toContain("Cumple");
  });
  it("dice que la modalidad es la de la plantilla, no la sugerida por los requisitos (F072)", () => {
    expect(origenModalidad(IE_ALI)).toBe("plantilla");
    expect(modalidadSugerida(filas)).toBe("cumplimiento");
    expect(origenModalidad(configEfectiva("I.ENSAYO", {}))).toBe("sugerida");
  });
  it("sin modalidad fija sigue la sugerida", () => {
    expect(modalidadInicial(configEfectiva("I.ENSAYO", {}), filas)).toBe("cumplimiento");
    expect(modalidadInicial(configEfectiva("I.ENSAYO", {}), [r({ valorNumerico: 1 })])).toBe("solo_resultados");
  });
  it("un valor desconocido de modalidad o columnas se ignora", () => {
    const c = configEfectiva("I.ENSAYO", { modalidadPorDefecto: "otra", columnasRequisito: "cuatro" });
    expect(c.modalidadPorDefecto).toBe("sugerida");
    expect(c.columnasRequisito).toBe("texto");
  });
});

describe("Antecedentes del informe (muestreo, recepción, análisis, temperatura)", () => {
  // 07-09-2026 11:09 y 11:50 en Chile (UTC−3 en septiembre) y análisis a las 15:30.
  const toma = new Date("2026-09-07T14:09:00Z");
  const recep = new Date("2026-09-07T14:50:00Z");
  const analisis = new Date("2026-09-07T18:30:00Z");
  it("toma lo más temprano y formatea en hora de Chile", () => {
    const a = antecedentesInforme(
      [{ fechaTomaMuestra: toma, recepcionadaAt: recep, temperaturaRecepcion: 3.8, formularioMuestreo: "FORM-PRUEBA-01" }],
      [analisis, null],
      {},
      { contactoTelefono: "", telefono: "221234567" },
    );
    expect(a).toEqual({
      muestreo: "07-09-2026 11:09",
      recepcion: "07-09-2026 11:50",
      analisis: "07-09-2026 15:30",
      temperatura: "3,8 °C",
      formulario: "FORM-PRUEBA-01",
      contacto: "221234567",
      condiciones: "No aplica",
    });
  });
  it("sin datos imprime «No aplica» y la recepción cae en la fecha de la OT", () => {
    const a = antecedentesInforme([{}], [], { fechaRecepcion: recep });
    expect(a.muestreo).toBe(NO_APLICA);
    expect(a.analisis).toBe(NO_APLICA);
    expect(a.temperatura).toBe(NO_APLICA);
    expect(a.recepcion).toBe("07-09-2026 11:50");
    expect(a.contacto).toBe(NO_APLICA);
  });
  it("varias muestras: temperaturas y formularios distintos, sin repetir", () => {
    const a = antecedentesInforme(
      [{ temperaturaRecepcion: "3.8", formularioMuestreo: "F-1" }, { temperaturaRecepcion: 3.8, formularioMuestreo: "F-2" }, { temperaturaRecepcion: -18 }],
      [],
    );
    expect(a.temperatura).toBe("3,8 °C / -18 °C");
    expect(a.formulario).toBe("F-1 / F-2");
  });
  it("la identificación de la muestra lleva solo lo que tiene valor", () => {
    expect(datosRecepcionInforme({ temperaturaRecepcion: 3.8, formularioMuestreo: " FORM-PRUEBA-01 " })).toEqual([
      { etiqueta: "Temperatura de recepción", valor: "3,8 °C" },
      { etiqueta: "Formulario de muestreo", valor: "FORM-PRUEBA-01" },
    ]);
    expect(datosRecepcionInforme({ fechaTomaMuestra: toma })).toEqual([{ etiqueta: "Fecha y hora de toma de muestra", valor: "07-09-2026 11:09" }]);
    expect(datosRecepcionInforme({})).toEqual([]);
  });
});

describe("MET-01 · condiciones de la medición", () => {
  const { condicionesMedicion, antecedentesInforme: ant } = require("./antecedentes-informe");
  it("toma temperatura y humedad de los resultados", () => {
    expect(condicionesMedicion([{ temperatura: "21.5", humedad: "50" }, { temperatura: 21.5, humedad: 50 }])).toBe("21,5 °C / 50 % HR");
  });
  it("si varían, el rango", () => {
    expect(condicionesMedicion([{ temperatura: 20, humedad: 45 }, { temperatura: 22, humedad: 55.5 }])).toBe("20 – 22 °C / 45 – 55,5 % HR");
  });
  it("sin datos, «No aplica»; no usa la temperatura de recepción", () => {
    expect(condicionesMedicion([{ temperatura: null, humedad: "" }])).toBe("No aplica");
    const a = ant([{ temperaturaRecepcion: 4 } as any], [], {}, null, [{ temperatura: 21.5, humedad: 50 }]);
    expect(a.temperatura).toBe("4 °C");
    expect(a.condiciones).toBe("21,5 °C / 50 % HR");
  });
});
