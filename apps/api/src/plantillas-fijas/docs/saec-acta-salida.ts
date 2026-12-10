/**
 * Plantilla del documento «Acta de salida de evidencia» (SIS-SAEC-ACTA-SAL). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_SAEC_ACTA_SALIDA: DefinicionFija = {
  clave: "SIS-SAEC-ACTA-SAL",
  nombre: "Acta de salida de evidencia",
  proceso: "SAEC / D11 · evidencias",
  unidad: "SAEC",
  entidad: "saec_evidencia",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
