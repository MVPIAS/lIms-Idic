/**
 * Plantilla del documento «Informe mensual de la tasa 1,5 %» (SIS-TASA-MENSUAL). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_TASA_MENSUAL: DefinicionFija = {
  clave: "SIS-TASA-MENSUAL",
  nombre: "Informe mensual de la tasa 1,5 %",
  proceso: "BPCH · internación (tasa 1,5 %)",
  unidad: "SDBPCH",
  entidad: "tasa_mensual",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
