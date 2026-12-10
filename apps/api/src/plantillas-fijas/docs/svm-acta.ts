/**
 * Plantilla del documento «Resumen y acta de entrega de novedades» (SIS-SVM-ACTA). PENDIENTE de conversión.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_SVM_ACTA: DefinicionFija = {
  clave: "SIS-SVM-ACTA",
  nombre: "Resumen y acta de entrega de novedades",
  proceso: "SVM · vehículos",
  unidad: "SVM / LVM",
  entidad: "formulario",
  estado: "no_convertido",
  motivo: "Pendiente.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
