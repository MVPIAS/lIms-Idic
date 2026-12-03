import {
  accionRegistro,
  anioEmision,
  claveGrupo,
  esDeSoloLectura,
  estadoAnulado,
  nombreArchivoEmitido,
  rutaSistema,
} from "./registro";

describe("registro documental · reglas puras", () => {
  describe("accionRegistro", () => {
    it("crea el documento si no existe", () => {
      expect(accionRegistro(null, "abc")).toBe("creado");
    });
    it("no versiona si el contenido es idéntico", () => {
      expect(accionRegistro({ hashPublicado: "abc" }, "abc")).toBe("sin_cambios");
    });
    it("versiona si cambia el contenido", () => {
      expect(accionRegistro({ hashPublicado: "abc" }, "def")).toBe("nueva_version");
    });
    it("versiona si no había versión publicada", () => {
      expect(accionRegistro({ hashPublicado: null }, "def")).toBe("nueva_version");
    });
  });

  describe("anioEmision", () => {
    it("usa la hora de Chile (el 1-ene 01:00 UTC aún es 31-dic en Santiago)", () => {
      expect(anioEmision("2026-01-01T01:00:00Z")).toBe(2025);
    });
    it("sin fecha o con fecha inválida usa la fecha actual", () => {
      const ahora = new Date("2026-06-15T12:00:00Z");
      expect(anioEmision(null, ahora)).toBe(2026);
      expect(anioEmision("no-es-fecha", ahora)).toBe(2026);
    });
  });

  describe("rutaSistema", () => {
    it("arma Sistema / Unidad / Año / Grupo con claves estables", () => {
      const r = rutaSistema({ unidad: { id: "u1", codigo: "DCO", nombre: "Comercial" }, anio: 2026, grupo: "Cotizaciones" });
      expect(r.map((t) => t.clave)).toEqual(["sis", "sis:u:u1", "sis:u:u1:2026", "sis:u:u1:2026:cotizaciones"]);
      expect(r[1]).toMatchObject({ nombre: "DCO · Comercial", unidadId: "u1" });
      expect(r[0].unidadId).toBeNull();
      expect(r[2].unidadId).toBeNull();
    });
    it("sin unidad cae en «Documentos comunes» sin restricción", () => {
      const r = rutaSistema({ unidad: null, anio: 2025, grupo: "  " });
      expect(r[1]).toMatchObject({ clave: "sis:u:-", nombre: "Documentos comunes", unidadId: null });
      expect(r[3].nombre).toBe("Otros");
    });
  });

  it("claveGrupo quita tildes y símbolos", () => {
    expect(claveGrupo("Informes y certificados")).toBe("informes-y-certificados");
    expect(claveGrupo("Órdenes de compra / clientes")).toBe("ordenes-de-compra-clientes");
  });

  it("nombreArchivoEmitido limpia caracteres raros", () => {
    expect(nombreArchivoEmitido("COT-2026/0012", "Cotización")).toBe("COT-2026_0012 Cotización.pdf");
    expect(nombreArchivoEmitido(null, "")).toBe("documento.pdf");
    expect(nombreArchivoEmitido("X", "Y", "docx")).toBe("X Y.docx");
  });

  it("solo los manuales se editan en el gestor", () => {
    expect(esDeSoloLectura("MANUAL")).toBe(false);
    expect(esDeSoloLectura(null)).toBe(false);
    expect(esDeSoloLectura("SISTEMA")).toBe(true);
    expect(esDeSoloLectura("ADJUNTO")).toBe(true);
  });

  it("estadoAnulado reconoce los estados de baja", () => {
    for (const e of ["anulado", "ANULADA", "revocado", "rechazada", "dado de baja", "eliminado"]) {
      expect(estadoAnulado(e)).toBe(true);
    }
    for (const e of ["firmada", "emitido", "", null, "vigente"]) {
      expect(estadoAnulado(e)).toBe(false);
    }
  });
});
