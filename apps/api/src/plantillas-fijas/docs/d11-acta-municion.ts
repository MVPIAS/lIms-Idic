/**
 * Plantilla del documento «Acta de munición de prueba» (SIS-D11-ACTA-MUN). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_D11_ACTA_MUNICION: DefinicionFija = {
  clave: "SIS-D11-ACTA-MUN",
  nombre: "Acta de munición de prueba",
  proceso: "SAEC / D11 · armas",
  unidad: "D11",
  entidad: "d11_municion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
