/**
 * Plantilla del documento «Solicitud de adquisición (IDIC-PG06-IT02-FORM01 Rev02)» (SIS-ADQ-SOLICITUD). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_ADQ_SOLICITUD: DefinicionFija = {
  clave: "SIS-ADQ-SOLICITUD",
  nombre: "Solicitud de adquisición (IDIC-PG06-IT02-FORM01 Rev02)",
  proceso: "Adquisiciones",
  unidad: "Todas",
  entidad: "solicitud_adquisicion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
