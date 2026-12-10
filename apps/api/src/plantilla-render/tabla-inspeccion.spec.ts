import { renderizar, tablaInspeccion, tablaControl } from "./template.engine";
import { esConteoDeFallas, filaControl, filaInspeccion, valorInformado } from "./filas-informe";

describe("{{tabla_inspeccion}} · documentos BPCH", () => {
  const fila = { inspeccion: "Defecto crítico (Inspección visual)", muestra: "OT-1-M1", minimo: "0", maximo: "0", resultado: "0", unidad: "Obs.", condicion: "Cumple" };

  it("pinta Inspección · Mínimo · Máximo · Resultado · Unidad · Condición", () => {
    const html = tablaInspeccion([fila, { ...fila, inspeccion: "Defecto menor", maximo: "6", resultado: "7", condicion: "No cumple" }]);
    expect(html).toContain("<th>Inspección</th>");
    expect(html).toContain("Mínimo");
    expect(html).toContain('<td class="ok">Cumple</td>');
    expect(html).toContain('<td class="no">No cumple</td>');
    // Una sola muestra: no repite la columna de lote.
    expect(html).not.toContain("Lote / muestra");
  });

  it("con varios lotes añade la columna del lote", () => {
    expect(tablaInspeccion([fila, { ...fila, muestra: "OT-1-M2" }])).toContain("Lote / muestra");
  });

  it("escapa los datos y marca la tabla vacía", () => {
    expect(tablaInspeccion([{ ...fila, inspeccion: "<script>x</script>" }])).toContain("&lt;script&gt;");
    expect(tablaInspeccion([])).toContain("Sin inspecciones registradas");
  });

  it("se inyecta como bloque y la cabecera {{bpch.*}} se escapa como cualquier dato", () => {
    const { html, faltantes } = renderizar("<p>{{bpch.cnc_dgmn}}</p>{{tabla_inspeccion}}", { bpch: { cnc_dgmn: "E-I/7/176/673/30365/3202 <b>" } }, {
      tabla_inspeccion: tablaInspeccion([fila]),
    });
    expect(html).toContain("E-I/7/176/673/30365/3202 &lt;b&gt;");
    expect(html).toContain("<table");
    expect(faltantes).toEqual([]);
  });
});

describe("{{tabla_inspeccion}} · valor informado (hallazgo 1 de la revisión r3)", () => {
  const base = { catAnalito: { nombre: "Densidad" }, muestra: { codigo: "OT-1-M1" }, limiteInf: "150", limiteSup: "250", unidad: "g", veredicto: "cumple" };
  it("imprime el resultado final (fórmula o factor), no el promedio crudo", () => {
    // Réplicas [2, 2] con fórmula PROMEDIO(RN)*100: promedio 2, resultado 200 (la condición se calculó con 200).
    const f = filaInspeccion({ ...base, promedio: "2", valorNumerico: "200", resultadoFinal: "200" });
    expect(f.resultado).toBe("200");
    expect(f.condicion).toBe("Cumple");
  });
  it("sin resultado final: el valor capturado; sin él, el promedio; sin número, el texto", () => {
    expect(filaInspeccion({ ...base, valorNumerico: "0", promedio: "1" }).resultado).toBe("0");
    expect(filaInspeccion({ ...base, promedio: "1.5" }).resultado).toBe("1,5");
    expect(filaInspeccion({ ...base, valorTexto: "Sin defectos" }).resultado).toBe("Sin defectos");
  });
  it("toma los límites del analito si el ensayo no los trae", () => {
    const f = filaInspeccion({ ...base, limiteInf: null, limiteSup: null, unidad: null, valorNumerico: 3 }, { limiteInf: "0", limiteSup: "6", unidad: "Obs." });
    expect([f.minimo, f.maximo, f.unidad]).toEqual(["0", "6", "Obs."]);
  });
  it("valorInformado: resultado final > valor capturado > promedio", () => {
    expect(valorInformado({ resultadoFinal: 5, valorNumerico: 5, promedio: 10 })).toBe(5);
    expect(valorInformado({ valorNumerico: 0, promedio: 10 })).toBe(0);
    expect(valorInformado({})).toBeNull();
  });
});

describe("{{tabla_control}} · certificado de control BPCH (formato de los certificados emitidos, séptimo envío)", () => {
  const fila = { inspeccion: "Inspección visual", muestra: "OT-1-M1", minimo: "0", maximo: "2", resultado: "1", unidad: "Obs.", condicion: "Cumple" };

  it("pinta Pruebas físicas · Parámetro de control Mínimo/Máximo · Nº de fallas · Condición, sin unidad", () => {
    const html = tablaControl([fila, { ...fila, inspeccion: "Prueba de presión", resultado: "3", condicion: "No cumple" }]);
    expect(html).toContain("Pruebas físicas, ensayos o inspecciones");
    expect(html).toContain("Parámetro de control · Mínimo");
    expect(html).toContain("Nº de fallas");
    expect(html).toContain('<td class="ok">Cumple</td>');
    expect(html).toContain('<td class="no">No cumple</td>');
    expect(html).not.toContain("Obs.");
    expect(html).not.toContain("<th>Lote</th>");
  });

  it("con varios lotes añade la columna del lote; vacía, lo dice", () => {
    expect(tablaControl([fila, { ...fila, muestra: "OT-1-M2" }])).toContain("<th>Lote</th>");
    expect(tablaControl([])).toContain("Sin pruebas registradas");
  });
});

describe("{{tabla_control}} · Nº de fallas parametrizable (10-12-2026)", () => {
  const atributo = { catAnalito: { nombre: "Inspección visual" }, muestra: { codigo: "OT-1-M1" }, limiteInf: "0", limiteSup: "2", unidad: "u", valorNumerico: "1", veredicto: "cumple" };
  const densidad = { catAnalito: { nombre: "Densidad" }, muestra: { codigo: "OT-1-M1" }, limiteInf: "1.30", limiteSup: "1.40", unidad: "g/cm³", tipoDato: "numerico", valorNumerico: "1.35", veredicto: "cumple" };

  it("distingue el conteo de defectuosos (atributo) del valor medido (paramétrico)", () => {
    expect(esConteoDeFallas(atributo)).toBe(true);
    expect(esConteoDeFallas({ ...atributo, unidad: null })).toBe(true);
    expect(esConteoDeFallas({ tipoDato: "atributo", veredicto: "cumple" } as any)).toBe(true);
    expect(esConteoDeFallas(densidad)).toBe(false);
    // Un entero con unidad de magnitud es una medición.
    expect(esConteoDeFallas({ ...densidad, valorNumerico: "2", limiteInf: "1", limiteSup: "3" })).toBe(false);
    // Un decimal nunca es un conteo.
    expect(esConteoDeFallas({ ...atributo, valorNumerico: "1.5" })).toBe(false);
  });

  it("atributo: el número de fallas frente al parámetro Mín / Máx de fallas admitidas", () => {
    const f = filaControl(atributo);
    expect([f.minimo, f.maximo, f.resultado, f.condicion, f.nota]).toEqual(["0", "2", "1", "Cumple", ""]);
  });

  it("prueba funcional sin conteo: 0 fallas si cumple, 1 si no cumple, vacío si está pendiente", () => {
    const funcional = { catAnalito: { nombre: "Prueba de funcionamiento" }, tipoDato: "atributo", valorTexto: "Funciona", veredicto: "cumple" };
    expect(filaControl(funcional).resultado).toBe("0");
    expect(filaControl({ ...funcional, veredicto: "no_cumple" }).resultado).toBe("1");
    expect(filaControl({ ...funcional, veredicto: "pendiente" }).resultado).toBe("");
  });

  it("paramétrico: 0 / 1 fallas con 0 admitidas y una nota con el valor medido y sus límites", () => {
    const f = filaControl(densidad);
    expect([f.minimo, f.maximo, f.resultado]).toEqual(["0", "0", "0"]);
    expect(f.nota).toBe("Densidad: valor medido 1,35 g/cm³ (mín. 1,3, máx. 1,4).");
    expect(filaControl({ ...densidad, valorNumerico: "1.45", veredicto: "no_cumple" }).resultado).toBe("1");
  });

  it("paramétrico con réplicas: cuenta las mediciones fuera de rango", () => {
    const f = filaControl({ ...densidad, replicas: [1.31, 1.42, 1.29, 1.35], promedio: "1.34", valorNumerico: null, veredicto: "no_cumple" });
    expect(f.resultado).toBe("2");
    expect(f.nota).toContain("valor medido 1,34 g/cm³");
  });

  it("paramétrico sin límites: la nota no inventa cotas", () => {
    expect(filaControl({ ...densidad, limiteInf: null, limiteSup: null }).nota).toBe("Densidad: valor medido 1,35 g/cm³.");
  });

  it("modo «resultado»: la fila de inspección tal cual (el valor informado)", () => {
    const f = filaControl(densidad, null, "resultado");
    expect([f.minimo, f.maximo, f.resultado, f.nota]).toEqual(["1,3", "1,4", "1,35", ""]);
  });

  it("no ejecutado: se informa como tal en cualquier modo", () => {
    expect(filaControl({ ...densidad, estado: "no_ejecutado" }).resultado).toBe("No ejecutado");
  });

  it("la tabla usa la etiqueta configurada y pone las notas bajo la tabla (escapadas)", () => {
    const html = tablaControl([filaControl(atributo), filaControl({ ...densidad, catAnalito: { nombre: "Densidad <x>" } })], { etiqueta: "Fallas" });
    expect(html).toContain('<th class="num">Fallas</th>');
    expect(html).not.toContain("Nº de fallas");
    expect(html).toContain('<p class="nota">Densidad &lt;x&gt;: valor medido 1,35 g/cm³ (mín. 1,3, máx. 1,4).</p>');
    // Sin etiqueta: la de siempre.
    expect(tablaControl([filaControl(atributo)])).toContain("Nº de fallas");
  });

  it("con varios lotes la nota dice de qué lote es", () => {
    const html = tablaControl([filaControl(atributo), filaControl({ ...densidad, muestra: { codigo: "OT-1-M2" } })]);
    expect(html).toContain("Lote OT-1-M2 · Densidad: valor medido");
  });
});
