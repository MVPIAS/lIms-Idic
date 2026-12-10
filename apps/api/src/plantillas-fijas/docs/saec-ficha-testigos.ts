/**
 * Plantilla del documento «Ficha de biblioteca de testigos (2 evidencias por arma)» (SIS-SAEC-FICHA-TEST). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_SAEC_FICHA_TESTIGOS: DefinicionFija = {
  clave: "SIS-SAEC-FICHA-TEST",
  nombre: "Ficha de biblioteca de testigos (2 evidencias por arma)",
  proceso: "SAEC / D11 · evidencias",
  unidad: "SAEC",
  entidad: "saec_evidencia",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
