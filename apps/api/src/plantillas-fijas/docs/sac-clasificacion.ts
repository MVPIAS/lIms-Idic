/**
 * Plantilla del documento de «Clasificación de sustancia» (SAC-PG01-FORM12 /
 * IT21-23) · SIS-SAC-CLASIF.
 *
 * El documento ya se armaba con el motor de plantillas a partir de un cuerpo
 * fijo en el código (bpch/clasificacion/documento-clasificacion.ts): ese cuerpo
 * es la versión 1. La evaluación de las pruebas IT21/IT22/IT23 (positivo /
 * negativo, lecturas e indicador) sigue en el código como bloque
 * {{tabla_pruebas}}. Se aplica al aprobar (el documento queda sellado).
 */
import {
  CUERPO_CLASIFICACION,
  contextoClasificacion,
  cuerpoDocumentoClasificacion,
  type DatosDocumentoClasificacion,
} from "../../bpch/clasificacion/documento-clasificacion";
import type { DefinicionFija, VariableFija } from "../motor-fijo";

export const VARIABLES_CLASIFICACION: VariableFija[] = [
  { clave: "doc.numero", descripcion: "Nº del documento (código y versión: CLAS-…-V2)" },
  { clave: "doc.fecha", descripcion: "Fecha de emisión (dd-mm-aaaa)" },
  { clave: "c.codigo", descripcion: "Código de la clasificación" },
  { clave: "c.version", descripcion: "Versión de la clasificación (1, 2…)" },
  { clave: "c.sustancia", descripcion: "Sustancia o producto" },
  { clave: "c.fabricante", descripcion: "Fabricante u origen («—» si falta)" },
  { clave: "c.rut", descripcion: "RUT del fabricante («—» si falta)" },
  { clave: "c.ot", descripcion: "OT de las pruebas («—» si falta)" },
  { clave: "c.muestra", descripcion: "Muestra («—» si falta)" },
  { clave: "c.descripcion", descripcion: "Antecedentes (vacío si no hay)" },
  { clave: "c.explosivaTexto", descripcion: "¿Es explosiva (Clase 1)?: Sí, No o «—»" },
  { clave: "c.claseDivision", descripcion: "Clase / División («—» si falta)" },
  { clave: "c.grupoCompatibilidad", descripcion: "Grupo de compatibilidad («—» si falta)" },
  { clave: "c.numeroOnu", descripcion: "Nº ONU con el prefijo «UN» («—» si falta)" },
  { clave: "c.nombreEnvio", descripcion: "Designación oficial de transporte («—» si falta)" },
  { clave: "c.justificacion", descripcion: "Justificación de la clasificación (vacía si no hay)" },
  { clave: "c.clasificadoPor", descripcion: "Quién clasificó" },
  { clave: "c.clasificadoAt", descripcion: "Fecha y hora de la clasificación" },
  { clave: "c.aprobadoPor", descripcion: "Quién aprobó" },
  { clave: "c.aprobadoAt", descripcion: "Fecha y hora de la aprobación" },
  { clave: "tabla_pruebas", descripcion: "Tabla de las pruebas IT21, IT22 (Koenen) e IT23 (TPT) con lecturas, resultado e indicador", bloque: true },
];

/** Datos PRUEBA para comprobar una versión antes de aprobarla. */
export const CLASIFICACION_EJEMPLO: DatosDocumentoClasificacion = {
  numero: "CLAS-PRUEBA-0001",
  fecha: "01-12-2026",
  codigo: "CLAS-PRUEBA-0001",
  version: 1,
  sustancia: "Sustancia PRUEBA",
  fabricante: "Fabricante PRUEBA",
  rut: "11.111.111-1",
  ot: "OT-PRUEBA-1",
  muestra: "M-PRUEBA-1",
  descripcion: "Antecedentes PRUEBA.",
  explosiva: false,
  claseDivision: "",
  grupoCompatibilidad: "",
  numeroOnu: "",
  nombreEnvio: "",
  justificacion: "Justificación PRUEBA.",
  clasificadoPor: "Analista PRUEBA",
  clasificadoAt: "30-11-2026 10:00",
  aprobadoPor: "Jefe PRUEBA",
  aprobadoAt: "01-12-2026 09:00",
  pruebas: {},
};

export const DEF_SAC_CLASIFICACION: DefinicionFija = {
  clave: "SIS-SAC-CLASIF",
  nombre: "Clasificación de sustancia (SAC-PG01-FORM12 / IT21-23)",
  proceso: "BPCH · clasificación",
  unidad: "SAC",
  entidad: "bpch_clasificacion",
  estado: "presentacion",
  motivo: "La evaluación de las pruebas IT21, IT22 e IT23 y su indicador sigue en el código (bloque tabla_pruebas); la plantilla da forma al resto del documento.",
  variables: VARIABLES_CLASIFICACION,
  cuerpoInicial: CUERPO_CLASIFICACION,
  ejemplo: () => contextoClasificacion(CLASIFICACION_EJEMPLO),
  prueba: () => ({ fijo: cuerpoDocumentoClasificacion(CLASIFICACION_EJEMPLO), ctx: contextoClasificacion(CLASIFICACION_EJEMPLO) }),
};
