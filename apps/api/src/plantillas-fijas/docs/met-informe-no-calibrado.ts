/**
 * Plantilla del documento «Informe técnico de instrumento no calibrado» (SIS-MET-INF-NOCAL). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_MET_INFORME_NO_CALIBRADO: DefinicionFija = {
  clave: "SIS-MET-INF-NOCAL",
  nombre: "Informe técnico de instrumento no calibrado",
  proceso: "Metrología · calibración",
  unidad: "LMT / LNF",
  entidad: "met_calibracion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
