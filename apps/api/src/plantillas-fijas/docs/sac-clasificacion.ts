/**
 * Plantilla del documento «Clasificación de sustancia (SAC-PG01-FORM12 / IT21-23)» (SIS-SAC-CLASIF). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_SAC_CLASIFICACION: DefinicionFija = {
  clave: "SIS-SAC-CLASIF",
  nombre: "Clasificación de sustancia (SAC-PG01-FORM12 / IT21-23)",
  proceso: "BPCH · clasificación",
  unidad: "SAC",
  entidad: "bpch_clasificacion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
