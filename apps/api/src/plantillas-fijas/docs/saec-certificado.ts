/**
 * Plantilla del documento «Certificado de evidencia y peritaje» (SIS-SAEC-CERT). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_SAEC_CERTIFICADO: DefinicionFija = {
  clave: "SIS-SAEC-CERT",
  nombre: "Certificado de evidencia y peritaje",
  proceso: "SAEC / D11 · evidencias",
  unidad: "SAEC",
  entidad: "saec_evidencia",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
