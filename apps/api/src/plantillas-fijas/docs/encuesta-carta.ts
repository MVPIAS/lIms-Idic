/**
 * Plantilla del documento «Cartas de remisión de encuesta (FORM06, FORM07, FORM08)» (SIS-ENC-CARTA). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_ENCUESTA_CARTA: DefinicionFija = {
  clave: "SIS-ENC-CARTA",
  nombre: "Cartas de remisión de encuesta (FORM06, FORM07, FORM08)",
  proceso: "Comercial · encuestas",
  unidad: "DCO",
  entidad: "encuesta_carta",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
