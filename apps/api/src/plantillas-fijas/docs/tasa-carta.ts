/**
 * Plantilla de la «Carta al cliente de la tasa 1,5 %» · SIS-TASA-CARTA.
 *
 * El cuerpo de bpch/internacion/documentos-tasa.ts (cuerpoCartaCliente) como
 * plantilla. Los párrafos, la referencia y el cargo de la firma siguen siendo
 * parámetros del sistema (Administración › Parámetros · tasa_carta) y llegan
 * como variables: el IDIC puede seguir cambiándolos allí sin tocar la
 * plantilla, o mover el texto a la plantilla si lo prefiere.
 */
import { cuerpoCartaCliente } from "../../bpch/internacion/documentos-tasa";
import type { DefinicionFija } from "../motor-fijo";
import { CUERPO_TASA_CARTA, TASA_EJEMPLO, VARIABLES_TASA_CARTA, contextoTasa } from "./tasa-cb";

export { CUERPO_TASA_CARTA };

export const DEF_TASA_CARTA: DefinicionFija = {
  clave: "SIS-TASA-CARTA",
  nombre: "Carta al cliente de la tasa 1,5 %",
  proceso: "BPCH · internación (tasa 1,5 %)",
  unidad: "SDBPCH / Sucursales",
  entidad: "bpch_internacion",
  estado: "convertido",
  variables: VARIABLES_TASA_CARTA,
  cuerpoInicial: CUERPO_TASA_CARTA,
  ejemplo: () => contextoTasa(TASA_EJEMPLO),
  prueba: () => ({ fijo: cuerpoCartaCliente(TASA_EJEMPLO), ctx: contextoTasa(TASA_EJEMPLO) }),
};
