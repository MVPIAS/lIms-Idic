/**
 * Plantilla del documento «Comunicación breve (CB) de la tasa 1,5 %» (SIS-TASA-CB). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_TASA_CB: DefinicionFija = {
  clave: "SIS-TASA-CB",
  nombre: "Comunicación breve (CB) de la tasa 1,5 %",
  proceso: "BPCH · internación (tasa 1,5 %)",
  unidad: "SDBPCH / Sucursales",
  entidad: "internacion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
