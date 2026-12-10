/**
 * Plantilla del documento «Informe técnico de producción nacional» (SIS-PN-INF-TEC). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_PN_INFORME_TECNICO: DefinicionFija = {
  clave: "SIS-PN-INF-TEC",
  nombre: "Informe técnico de producción nacional",
  proceso: "BPCH · producción nacional",
  unidad: "SDBPCH",
  entidad: "bpch_produccion_nacional",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
