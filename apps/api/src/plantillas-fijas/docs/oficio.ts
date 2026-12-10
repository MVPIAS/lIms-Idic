/**
 * Plantilla del documento «Oficio conductor» (SIS-OFICIO). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_OFICIO: DefinicionFija = {
  clave: "SIS-OFICIO",
  nombre: "Oficio conductor",
  proceso: "Transversal · oficios",
  unidad: "Todas",
  entidad: "oficio",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
