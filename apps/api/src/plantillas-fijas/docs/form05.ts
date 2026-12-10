/**
 * Plantilla del documento «Formulario de costeo FORM05 y programa de trabajo FORM06» (SIS-FORM05). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_FORM05: DefinicionFija = {
  clave: "SIS-FORM05",
  nombre: "Formulario de costeo FORM05 y programa de trabajo FORM06",
  proceso: "Comercial · cotización",
  unidad: "DCO / laboratorios",
  entidad: "cotizacion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
