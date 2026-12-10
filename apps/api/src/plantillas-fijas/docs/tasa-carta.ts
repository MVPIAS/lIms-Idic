/**
 * Plantilla del documento «Carta al cliente de la tasa 1,5 %» (SIS-TASA-CARTA). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_TASA_CARTA: DefinicionFija = {
  clave: "SIS-TASA-CARTA",
  nombre: "Carta al cliente de la tasa 1,5 %",
  proceso: "BPCH · internación (tasa 1,5 %)",
  unidad: "SDBPCH / Sucursales",
  entidad: "internacion",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
