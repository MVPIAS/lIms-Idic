/**
 * Plantilla del documento «Etiquetas de evidencia de la OT» (SIS-D11-ETIQ). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_D11_ETIQUETAS: DefinicionFija = {
  clave: "SIS-D11-ETIQ",
  nombre: "Etiquetas de evidencia de la OT",
  proceso: "SAEC / D11 · armas",
  unidad: "D11",
  entidad: "orden_trabajo",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
