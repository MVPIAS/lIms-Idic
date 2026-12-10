/**
 * Plantilla del documento «Formulario de selección y extracción de muestras» (SIS-MUE-FICHA). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_MUESTREO_FICHA: DefinicionFija = {
  clave: "SIS-MUE-FICHA",
  nombre: "Formulario de selección y extracción de muestras",
  proceso: "Muestreo",
  unidad: "Sección Muestreo",
  entidad: "muestreo",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
