/**
 * «Informe mensual de la tasa 1,5 %» (SIS-TASA-MENSUAL) · NO convertido.
 *
 * bpch/internacion/tasa-mensual.ts solo produce la tabla de la pantalla y la
 * descarga Excel / CSV (una fila por tasa, con el reparto por centro): no
 * existe un documento HTML / PDF que el motor de plantillas pueda dibujar.
 * Las columnas del Excel siguen en el código.
 */
import type { DefinicionFija } from "../motor-fijo";

export const DEF_TASA_MENSUAL: DefinicionFija = {
  clave: "SIS-TASA-MENSUAL",
  nombre: "Informe mensual de la tasa 1,5 %",
  proceso: "BPCH · internación (tasa 1,5 %)",
  unidad: "SDBPCH",
  entidad: "calculo_tasa_internacion",
  estado: "no_convertido",
  motivo:
    "Sale solo como tabla en pantalla y como Excel / CSV (una fila por tasa con su reparto); no tiene documento HTML ni PDF que dibuje el motor de plantillas. Cambiar sus columnas exige desarrollo.",
  variables: [],
  cuerpoInicial: "",
  ejemplo: () => ({ datos: {}, bloques: {} }),
};
