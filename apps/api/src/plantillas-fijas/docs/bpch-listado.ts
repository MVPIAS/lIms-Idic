/**
 * Plantilla del documento «Listados oficiales (Explosivos, Sustancias químicas, En receso)» (SIS-BPCH-LISTADO). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_BPCH_LISTADO: DefinicionFija = {
  clave: "SIS-BPCH-LISTADO",
  nombre: "Listados oficiales (Explosivos, Sustancias químicas, En receso)",
  proceso: "BPCH · codificación",
  unidad: "SDBPCH",
  entidad: "bpch_listado",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
