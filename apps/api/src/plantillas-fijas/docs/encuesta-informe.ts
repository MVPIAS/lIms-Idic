/**
 * Plantilla del documento «Informe trimestral de encuestas (Anexos 01–06)» (SIS-ENC-INF-TRIM). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_ENCUESTA_INFORME: DefinicionFija = {
  clave: "SIS-ENC-INF-TRIM",
  nombre: "Informe trimestral de encuestas (Anexos 01–06)",
  proceso: "Comercial · encuestas",
  unidad: "DCO",
  entidad: "encuesta_informe",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
