/**
 * Plantilla del documento «Certificado de calibración del LNF» (SIS-MET-CERT-LNF). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_MET_CERTIFICADO_LNF: DefinicionFija = {
  clave: "SIS-MET-CERT-LNF",
  nombre: "Certificado de calibración del LNF",
  proceso: "Metrología · calibración",
  unidad: "LNF",
  entidad: "met_calibracion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
