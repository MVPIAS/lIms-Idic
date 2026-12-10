/**
 * «Formulario de costeo FORM05 y programa de trabajo FORM06» (SIS-FORM05):
 * no se convierte. El LIMS no emite un documento imprimible de estos
 * formularios: el laboratorio los llena en pantalla (circuito de la
 * cotización) y el código calcula el costeo (cotizacion/form05.ts). El PDF de
 * la cotización no los imprime (las observaciones internas y el costeo nunca
 * salen al cliente).
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_FORM05: DefinicionFija = {
  clave: "SIS-FORM05",
  nombre: "Formulario de costeo FORM05 y programa de trabajo FORM06",
  proceso: "Comercial · cotización",
  unidad: "DCO / laboratorios",
  entidad: "cotizacion",
  estado: "no_convertido",
  motivo:
    "No tiene documento imprimible: el FORM05 y el FORM06 son formularios en pantalla del circuito de la cotización (respuesta del laboratorio) y el costeo lo calcula el código. El PDF de la cotización no los incluye porque el costeo es interno. Si el IDIC pide imprimirlos, primero hay que crear ese documento.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
