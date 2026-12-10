import { configDelDocumento, configEfectiva, configPorTipo } from "./config-informe";

describe("config-informe · incertidumbre y certificado de control (10-12-2026)", () => {
  it("por defecto: sin columna de incertidumbre y el certificado de control con «Nº de fallas»", () => {
    const cfg = configPorTipo("CERTIFICADO");
    expect(cfg.columnaIncertidumbre).toBe(false);
    expect(cfg.columnaControl).toBe("fallas");
    expect(cfg.etiquetas.incertidumbre).toBe("Incertidumbre");
    expect(cfg.etiquetas.fallas).toBe("Nº de fallas");
  });

  it("la plantilla puede activar la incertidumbre, elegir el resultado medido y renombrar las columnas", () => {
    const cfg = configEfectiva("CERTIFICADO", {
      columnaIncertidumbre: true,
      columnaControl: "resultado",
      etiquetas: { incertidumbre: "U (k=2)", fallas: "Resultado" },
    });
    expect(cfg.columnaIncertidumbre).toBe(true);
    expect(cfg.columnaControl).toBe("resultado");
    expect(cfg.etiquetas.incertidumbre).toBe("U (k=2)");
    expect(cfg.etiquetas.fallas).toBe("Resultado");
    // Las demás etiquetas no cambian.
    expect(cfg.etiquetas.resultado).toBe("Resultado");
  });

  it("un valor inválido guardado a mano se ignora (no rompe la emisión)", () => {
    const cfg = configEfectiva("CERTIFICADO", { columnaControl: "otra", columnaIncertidumbre: "si" });
    expect(cfg.columnaControl).toBe("fallas");
    expect(cfg.columnaIncertidumbre).toBe(false);
  });

  it("quien emite activa o quita la columna en su documento; sin elección rige la plantilla", () => {
    const base = configPorTipo("CERTIFICADO");
    expect(configDelDocumento(base, { incertidumbre: true }).columnaIncertidumbre).toBe(true);
    expect(configDelDocumento(base, null)).toBe(base);
    expect(configDelDocumento(base, { incertidumbre: null })).toBe(base);
    const con = configEfectiva("CERTIFICADO", { columnaIncertidumbre: true });
    expect(configDelDocumento(con, { incertidumbre: false }).columnaIncertidumbre).toBe(false);
    expect(configDelDocumento(con, {})).toBe(con);
  });
});
