import { cambiaInspeccion, diferencias, erroresCabecera, erroresInspectores, exigeInspectores, heredarCabecera, faltantesParaEmitirInspeccion, iniciales, loteEnUnidades, camposLotesImpresos, tamanoCabeceraImpreso, complementoDesdeCliente } from "./reglas-cabecera";
import { muestraSuperaLote } from "../comun/reglas-bpch";

describe("BPCH · cabecera de inspección de la OT (EP-10 10.3)", () => {
  const I1 = "00000000-0000-4000-8000-000000000001";
  const I2 = "00000000-0000-4000-8000-000000000002";
  const ok = { procedimiento: "SAC-PG01-P01", lugarInspeccion: "Polvorín de prueba", fechaInspeccion: "2026-10-20", modalidad: "TERRENO" as const, inspectorIds: [I1, I2] };

  it("guardar exige el procedimiento de control", () => {
    expect(erroresCabecera(ok)).toEqual([]);
    expect(erroresCabecera({ ...ok, procedimiento: null }).join(" ")).toMatch(/procedimiento de control/);
  });

  it("BPCH-48: en terreno exige dos inspectores; el trabajo administrativo, uno", () => {
    expect(erroresCabecera({ ...ok, inspectorIds: [I1] }).join(" ")).toMatch(/en terreno exige dos inspectores/);
    expect(erroresCabecera({ ...ok, inspectorIds: [I1, I1] }).join(" ")).toMatch(/dos veces/);
    expect(erroresCabecera({ ...ok, modalidad: "ADMINISTRATIVO", inspectorIds: [I1] })).toEqual([]);
    expect(erroresCabecera({ ...ok, modalidad: "ADMINISTRATIVO", inspectorIds: [] }).join(" ")).toMatch(/al menos un inspector/);
    expect(erroresCabecera({ ...ok, modalidad: null }).join(" ")).toMatch(/en terreno .* o un trabajo administrativo/);
    expect(erroresInspectores({ modalidad: "TERRENO", inspectorIds: [I1, I2] }, new Set([I1])).join(" ")).toMatch(/rol Inspector/);
    expect(erroresInspectores({ modalidad: "TERRENO", inspectorIds: [I1, I2] }, new Set([I1, I2]))).toEqual([]);
    // Auditoría: una cabecera anterior (sin modalidad) se guarda sin exigirlos.
    expect(erroresCabecera({ ...ok, modalidad: null, inspectorIds: null }, { exigirInspectores: false })).toEqual([]);
  });

  it("valida el CNC-DGMN, los tamaños NCh 44 y las fechas", () => {
    expect(erroresCabecera({ ...ok, cncDgmn: "E-I/7/176/673/30365/3202" })).toEqual([]);
    expect(erroresCabecera({ ...ok, cncDgmn: "123" }).join(" ")).toMatch(/CNC-DGMN/);
    expect(erroresCabecera({ ...ok, tamanoLote: 10, tamanoMuestra: 20 }).join(" ")).toMatch(/no puede superar/);
    expect(erroresCabecera({ ...ok, fechaInspeccion: "20-10-2026" }).join(" ")).toMatch(/fecha no válida/);
    expect(erroresCabecera({ ...ok, vigenciaInforme: "2026-10-01" }).join(" ")).toMatch(/vigencia del informe no puede ser anterior/);
  });

  it("la fecha de inspección futura se admite (se programa; por confirmar con el IDIC)", () => {
    expect(erroresCabecera({ ...ok, fechaInspeccion: "2099-01-01" })).toEqual([]);
  });

  it("en internación o reinspección solo se agregan dirección, comuna y contacto", () => {
    expect(erroresCabecera({ direccion: "Ruta 5 km 10", contacto: "R. R." }, { soloComplemento: true })).toEqual([]);
    expect(erroresCabecera({ direccion: "x", lugarInspeccion: "otro" }, { soloComplemento: true }).join(" ")).toMatch(/se registra en su expediente/);
  });

  it("antes de emitir el Informe de Inspección: lugar y fecha (EP-10 10.11)", () => {
    expect(faltantesParaEmitirInspeccion({ lugar_inspeccion: "Polvorín", fecha_inspeccion: "20-10-2026" })).toEqual([]);
    expect(faltantesParaEmitirInspeccion(null).join(" ")).toMatch(/Registre la cabecera de inspección/);
    expect(faltantesParaEmitirInspeccion({ lugar_inspeccion: "", fecha_inspeccion: null })).toEqual([
      "La cabecera de inspección no tiene el lugar de inspección.",
      "La cabecera de inspección no tiene la fecha de inspección.",
    ]);
  });

  it("historial: solo lo que cambió; inspectores por iniciales", () => {
    expect(diferencias({ lugarInspeccion: "A", comuna: null }, { lugarInspeccion: "B", comuna: null })).toEqual({ lugarInspeccion: { antes: "A", despues: "B" } });
    expect(diferencias(null, { lugarInspeccion: "A" })).toEqual({ lugarInspeccion: { antes: null, despues: "A" } });
    expect(iniciales("rosa elena riquelme soto")).toBe("R. E. R.");
    // B-093: nombres con puntos, números, signos y paréntesis.
    expect(iniciales("Inspector 1 · SCC (prueba)")).toBe("I. S.");
    expect(iniciales("María de la Luz Ñúñez")).toBe("M. L. Ñ.");
    expect(iniciales("J. P. Soto")).toBe("J. P. S.");
  });
});

describe("B-019 · la cabecera hereda lo conocido", () => {
  it("Producción Nacional: clase/división y grupo, Nº ONU, RAF y lote", () => {
    const h = heredarCabecera({ documentoOrigen: "RAF 123", claseDivision: "1.1", grupoCompatibilidad: "d", numeroOnu: "UN 0081", lote: "L-7", esquema: "LOTES", elemento: "Dinamita" }, null);
    expect(h).toEqual({ documentoOrigen: "RAF 123", esquema: "LOTES", elementoGenerico: "Dinamita", claseDivisionUn: "1.1D", numeroUn: "0081", identificacionLote: "L-7" });
  });
  it("prototipo: solicitud DGMN, esquema TIPO y elemento; lo ya escrito manda", () => {
    const h = heredarCabecera({ documentoOrigen: "Sol. 45/2026", esquema: "TIPO", elemento: "Granada", tamanoMuestra: 5 }, { elementoGenerico: "Granada de mano M-2" });
    expect(h).toEqual({ documentoOrigen: "Sol. 45/2026", esquema: "TIPO", tamanoMuestra: 5 });
  });
  it("D07-12 · Producción Nacional: el tamaño del lote es la cantidad programada (entera); lo escrito manda", () => {
    expect(heredarCabecera({ lote: "L-9", tamanoLote: "1200" }, null)).toEqual({ identificacionLote: "L-9", tamanoLote: 1200 });
    expect(heredarCabecera({ tamanoLote: "12.5" }, null)).toEqual({});
    expect(heredarCabecera({ tamanoLote: 1200 }, { tamanoLote: 900 })).toEqual({});
  });
  it("sin fuente: nada", () => {
    expect(heredarCabecera(null, null)).toEqual({});
  });
});

describe("F005 · lote y muestra en la misma escala", () => {
  // BPCH-48: modalidad e inspectores obligatorios al guardar la cabecera.
  const ok = { procedimiento: "SAC-PG01-P01", modalidad: "ADMINISTRATIVO" as const, inspectorIds: ["00000000-0000-4000-8000-000000000001"] };
  it("2 Toneladas de lote y 5 Kilos de muestra es válido", () => {
    expect(erroresCabecera({ ...ok, tamanoLote: 2, unidadLote: "t", tamanoMuestra: 5, unidadMuestra: "kg" })).toEqual([]);
  });
  it("5 Toneladas de muestra para 2 Toneladas de lote no", () => {
    expect(erroresCabecera({ ...ok, tamanoLote: 2, unidadLote: "t", tamanoMuestra: 5, unidadMuestra: "t" }).join(" ")).toMatch(/5 Toneladas.*2 Toneladas/);
  });
  it("unidades incompatibles no se comparan; sin unidades, tal cual", () => {
    expect(muestraSuperaLote(2, "t", 50, "unidades")).toBeNull();
    expect(muestraSuperaLote(2, null, 5, null)).toBe(true);
    expect(muestraSuperaLote(3000, "g", 2, "kg")).toBe(false);
  });
  it("F014: el documento imprime todos los lotes con unidad y vencimiento", () => {
    const r = camposLotesImpresos([
      { identificacion: "L-PRUEBA-V4-A1", tamanoLote: "800.000", unidadLote: "kg", tamanoMuestra: "13", unidadMuestra: "kg", vencimiento: "2027-01-31" },
      { identificacion: "L-PRUEBA-V4-A2", tamanoLote: 2, unidadLote: "t", tamanoMuestra: 5, unidadMuestra: "kg", vencimiento: null },
    ]);
    expect(r?.lote).toBe("L-PRUEBA-V4-A1 · L-PRUEBA-V4-A2");
    expect(r?.tamano_lote_muestra).toBe("L-PRUEBA-V4-A1: 800 Kilos / 13 Kilos · L-PRUEBA-V4-A2: 2 Toneladas / 5 Kilos");
    expect(r?.vencimiento_producto).toBe("L-PRUEBA-V4-A1: 31-01-2027");
    expect(camposLotesImpresos([])).toBeNull();
    expect(tamanoCabeceraImpreso({ tamanoLote: "1500", unidadLote: "unidades", tamanoMuestra: "13", unidadMuestra: "unidades" })).toBe("1.500 Unidades / 13 Unidades");
    expect(tamanoCabeceraImpreso({ tamanoLote: 800, tamanoMuestra: 13 })).toBeNull();
  });
  it("el plan NCh 44 solo se propone con el lote en unidades", () => {
    expect(loteEnUnidades("unidades")).toBe(true);
    expect(loteEnUnidades("pares")).toBe(true);
    expect(loteEnUnidades(null)).toBe(true);
    expect(loteEnUnidades("t")).toBe(false);
  });
});

describe("BPCH-48 · cuándo se exigen modalidad e inspectores (auditoría 17-11-2026)", () => {
  const I = "00000000-0000-4000-8000-000000000001";
  it("nuevo, ya informado o cambiado: se exigen; anterior sin tocar: no", () => {
    expect(exigeInspectores(null, {})).toBe(true);
    expect(exigeInspectores({ registrada: false }, {})).toBe(true);
    expect(exigeInspectores({ registrada: true, modalidad: "TERRENO", inspectorIds: [I] }, {})).toBe(true);
    expect(exigeInspectores({ registrada: true, modalidad: null, inspectorIds: null }, {})).toBe(false);
    expect(exigeInspectores({ registrada: true, modalidad: null, inspectorIds: null }, { modalidad: null, inspectorIds: [] })).toBe(false);
    expect(exigeInspectores({ registrada: true, modalidad: null, inspectorIds: null }, { modalidad: "ADMINISTRATIVO" })).toBe(true);
    expect(exigeInspectores({ registrada: true, modalidad: null, inspectorIds: null }, { inspectorIds: [I] })).toBe(true);
  });
  it("cambiaInspeccion compara sin orden y trata null como vacío", () => {
    expect(cambiaInspeccion({ modalidad: "TERRENO", inspectorIds: ["a", "b"] }, { inspectorIds: ["b", "a"] })).toBe(false);
    expect(cambiaInspeccion({ modalidad: "TERRENO", inspectorIds: ["a"] }, { modalidad: "ADMINISTRATIVO" })).toBe(true);
    expect(cambiaInspeccion(null, { modalidad: null, inspectorIds: null })).toBe(false);
  });
});

describe("BPA-01 · dirección, comuna y contacto desde la ficha del cliente", () => {
  const cliente = { direccion: "Camino PRUEBA 100", comuna: "Lampa", contactoNombre: "R. S. (PRUEBA)", contactoTelefono: "+56 2 0000 0000" };
  it("con la cabecera vacía toma la ficha del cliente", () => {
    expect(complementoDesdeCliente({}, cliente)).toEqual({ direccion: "Camino PRUEBA 100", comuna: "Lampa", contacto: "R. S. (PRUEBA) · +56 2 0000 0000" });
  });
  it("lo registrado en la cabecera manda", () => {
    expect(complementoDesdeCliente({ direccion: "Bodega 3", comuna: " ", contacto: "J. P." }, cliente)).toEqual({ direccion: "Bodega 3", comuna: "Lampa", contacto: "J. P." });
  });
  it("sin contacto en la ficha usa el contacto principal; sin nada, queda vacío", () => {
    expect(complementoDesdeCliente({}, { direccion: null }, { nombre: "A. B.", telefono: "123" }).contacto).toBe("A. B. · 123");
    expect(complementoDesdeCliente({}, null)).toEqual({ direccion: "", comuna: "", contacto: "" });
  });
});

describe("BPA-08 · cabecera completa para emitir el certificado de control", () => {
  const completa = { proceso: "PRODUCCION_NACIONAL", lugar_inspeccion: "PRUEBA · Planta", fecha_inspeccion: "11-12-2026", procedimiento: "SAC-PG01-P01", inspectores: "I. S. · I. S.", tamano_lote_muestra: "500 / 13" };
  it("completa y guardada: nada falta", () => {
    expect(faltantesParaEmitirInspeccion(completa, { registrada: true })).toEqual([]);
  });
  it("Producción Nacional sin cabecera guardada y sin procedimiento, inspectores ni tamaños: lo dice", () => {
    const f = faltantesParaEmitirInspeccion({ ...completa, procedimiento: "", inspectores: null, tamano_lote_muestra: "— / —" }, { registrada: false }).join(" ");
    expect(f).toMatch(/no está guardada/);
    expect(f).toMatch(/procedimiento de control/);
    expect(f).toMatch(/inspectores/);
    expect(f).toMatch(/tamaño del lote/);
  });
  it("internación: la cabecera vive en el expediente (no se exige fila en la OT)", () => {
    expect(faltantesParaEmitirInspeccion({ ...completa, proceso: "INTERNACION" }, { registrada: false })).toEqual([]);
    expect(faltantesParaEmitirInspeccion({ ...completa, proceso: "INTERNACION", procedimiento: null }, { registrada: false }).join(" ")).toMatch(/expediente/);
  });
});

describe("BPA-03 · cabecera impresa con dos lotes del mismo producto", () => {
  const { depurarCabeceraImpresa } = require("./reglas-cabecera");
  it("producto común una vez y miles con punto", () => {
    const d = depurarCabeceraImpresa({ elemento_generico: "Explosivo encartuchado / Explosivo encartuchado", cnc_dgmn: "E-I/1 / E-I/1", elemento_especifico: "A / B", tamano_lote_muestra: "1482 / 36 · 900 / 32" });
    expect(d.elemento_generico).toBe("Explosivo encartuchado");
    expect(d.cnc_dgmn).toBe("E-I/1");
    expect(d.elemento_especifico).toBe("A / B");
    expect(d.tamano_lote_muestra).toBe("1.482 / 36 · 900 / 32");
  });
  it("no toca lo ya formateado", () => {
    expect(depurarCabeceraImpresa({ tamano_lote_muestra: "1.482 Unidades / 2,5 Kilos" }).tamano_lote_muestra).toBe("1.482 Unidades / 2,5 Kilos");
  });
});
