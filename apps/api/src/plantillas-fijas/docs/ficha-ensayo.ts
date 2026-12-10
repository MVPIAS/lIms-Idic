/**
 * Plantilla del documento «Ficha de ensayo» (SIS-FICHA-ENSAYO). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_FICHA_ENSAYO: DefinicionFija = {
  clave: "SIS-FICHA-ENSAYO",
  nombre: "Ficha de ensayo",
  proceso: "Comercial · sesiones",
  unidad: "DCO",
  entidad: "ficha_ensayo",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
