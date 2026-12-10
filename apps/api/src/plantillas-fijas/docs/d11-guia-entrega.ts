/**
 * Plantilla del documento «Guía de entrega de armas» (SIS-D11-GUIA). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_D11_GUIA_ENTREGA: DefinicionFija = {
  clave: "SIS-D11-GUIA",
  nombre: "Guía de entrega de armas",
  proceso: "SAEC / D11 · armas",
  unidad: "D11",
  entidad: "d11_guia",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
