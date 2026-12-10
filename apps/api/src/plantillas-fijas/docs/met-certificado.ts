/**
 * Plantilla del documento «Certificado de calibración (N hojas)» (SIS-MET-CERT). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_MET_CERTIFICADO: DefinicionFija = {
  clave: "SIS-MET-CERT",
  nombre: "Certificado de calibración (N hojas)",
  proceso: "Metrología · calibración",
  unidad: "LMT",
  entidad: "met_calibracion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
