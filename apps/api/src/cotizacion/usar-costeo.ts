/**
 * «Usar valores del costeo» (contrato 4.1.4) · reglas PURAS, probadas en
 * usar-costeo.spec.ts. El ejecutivo lleva a la cotización, con un botón y un
 * motivo, el valor neto del FORM05 y el plazo del FORM06 de una solicitud con
 * V°B°. Nunca se aplican solos ni pisan un precio de lista:
 *
 *   · solo con la cotización Abierta, sin firma pendiente y la solicitud aprobada;
 *   · el valor va a una línea nueva o a una línea cuyo precio ya es MANUAL
 *     (ensayo sin precio en lista ni ficha): las que toman precio de la lista o
 *     de la ficha siguen bloqueadas (EP-00 2.2);
 *   · la línea guarda de qué costeo salió y por qué, y la bitácora lo que había antes.
 */
import { redondearMoneda } from "../common/moneda";
import { MIN_MOTIVO_MANUAL } from "./precio-ficha";

const PREFIJOS_MANUAL = ["Precio manual", "Costeo "];

/** ¿La línea admite el valor del costeo? Un ensayo con precio manual (o ya tomado de un costeo) o la línea que agregó un costeo. */
export function lineaAdmiteCosteo(l: { catEnsayoId?: string | null; descripcion?: string | null; precioOrigen?: string | null }): boolean {
  if (!l.catEnsayoId) return (l.descripcion ?? "").startsWith("Servicio según costeo FORM05");
  return PREFIJOS_MANUAL.some((p) => (l.precioOrigen ?? "").startsWith(p));
}

export interface CosteoAprobado {
  estado: string;
  numero: string | null;
  unidad: string | null;
  resultado: { precioParticular?: number; precioEjercito?: number } | null;
  plazoEntregaDias: number | null;
}

/** Neto del FORM05 que corresponde al cliente, en la moneda de la cotización (null = no hay). */
export function netoCosteo(
  s: CosteoAprobado,
  o: { ejercito: boolean; moneda: string; dolar: number | null },
): { valor: number; columna: "ejercito" | "particular" } | null {
  const clp = Number(o.ejercito ? s.resultado?.precioEjercito : s.resultado?.precioParticular);
  if (!(clp > 0)) return null;
  if (o.moneda === "USD" && !(Number(o.dolar) > 0)) return null;
  const valor = redondearMoneda(o.moneda === "USD" ? clp / Number(o.dolar) : clp, o.moneda);
  return { valor, columna: o.ejercito ? "ejercito" : "particular" };
}

/** Por qué no se pueden usar los valores (null = sí). */
export function motivoNoUsable(s: CosteoAprobado, cot: { estado: string; noEditable: string | null; precotizacion: boolean }): string | null {
  if (cot.estado !== "abierta") return "Solo se usan los valores del costeo en una cotización Abierta.";
  if (cot.noEditable) return cot.noEditable;
  if (cot.precotizacion) return "La pre-cotización solo lleva valores referenciales.";
  if (s.estado !== "aprobado") return "El costeo aún no tiene el V°B° exigido: sus valores no se pueden usar.";
  return null;
}

export interface PedidoCosteo {
  usarNeto: boolean;
  usarPlazo: boolean;
  /** línea existente que toma el valor (null = línea nueva). */
  lineaId?: string | null;
  motivo: string;
}

export function errorPedido(p: PedidoCosteo): string | null {
  if (!p.usarNeto && !p.usarPlazo) return "Elija qué llevar a la cotización: el valor neto, el plazo o ambos.";
  if (p.motivo.trim().length < MIN_MOTIVO_MANUAL) return `Indique el motivo (mínimo ${MIN_MOTIVO_MANUAL} caracteres): queda en la línea y en la bitácora.`;
  return null;
}

/** Nombre del costeo: su número de formulario o, si no lo tiene, el laboratorio. */
export const nombreCosteo = (s: { numero: string | null; unidad: string | null }) => `FORM05 ${s.numero ?? s.unidad ?? ""}`.trim();

/** ¿La línea ya es la que se agregó con ese costeo? */
export const lineaDeCosteo = (l: { catEnsayoId?: string | null; descripcion?: string | null }, nombre: string) =>
  !l.catEnsayoId && (l.descripcion ?? "").trim() === `Servicio según costeo ${nombre}`;

/** Precio unitario y subtotal de la línea que toma el neto: unitario × cantidad = neto (o el motivo si no cuadra). */
export function valorEnLinea(neto: number, cantidad: number, moneda: string): { precioUnitario: number; subtotal: number; error?: string } {
  const precioUnitario = redondearMoneda(neto / cantidad, moneda);
  const subtotal = redondearMoneda(precioUnitario * cantidad, moneda);
  if (Math.abs(subtotal - neto) >= 0.005)
    return { precioUnitario, subtotal, error: `El neto no se reparte exacto entre ${cantidad} unidades (quedaría ${subtotal}). Agréguelo como línea nueva o deje la línea con cantidad 1.` };
  return { precioUnitario, subtotal };
}
