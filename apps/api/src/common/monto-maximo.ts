/**
 * Tope de los importes que se guardan en columnas numeric(14,2) (precio
 * unitario, subtotal, neto, IVA y total de cotizaciones y facturas): 12 dígitos
 * enteros. Sin tope, un precio o una cantidad enormes desbordaban la columna y
 * la API respondía 500 (pentest pasada 2, DAST-76 y DAST-89); ahora el DTO lo
 * rechaza con 400 y un mensaje claro.
 */
export const MONTO_MAXIMO = 999_999_999_999.99;
/** Cantidad máxima por línea (ninguna cotización ni factura real se acerca). */
export const CANTIDAD_MAXIMA_LINEA = 1_000_000;
/** IVA máximo admitido en los DTO (100 %): el total con IVA debe caber en la columna. */
const FACTOR_IVA_MAXIMO = 2;

type Linea = { cantidad?: number | null; precioUnitario?: number | null };

/** ¿El subtotal de la línea cabe en numeric(14,2)? Una línea sin precio (la valoriza el catálogo) cuenta como 0. */
export function lineaDentroDeRango(l: Linea): boolean {
  return Math.abs(Number(l.cantidad ?? 1) * Number(l.precioUnitario ?? 0)) <= MONTO_MAXIMO;
}

/** ¿La suma de las líneas, con el IVA máximo, cabe en numeric(14,2)? */
export function totalDentroDeRango(lineas: Linea[] | null | undefined): boolean {
  const neto = (lineas ?? []).reduce((a, l) => a + Math.abs(Number(l.cantidad ?? 1) * Number(l.precioUnitario ?? 0)), 0);
  return neto * FACTOR_IVA_MAXIMO <= MONTO_MAXIMO;
}

export const MENSAJE_MONTO_MAXIMO = "El importe supera el máximo admitido (999.999.999.999,99).";
