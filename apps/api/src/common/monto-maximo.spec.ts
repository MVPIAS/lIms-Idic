/**
 * Pentest pasada 2 (DAST-76, DAST-89): un precio o una cantidad enormes
 * desbordaban numeric(14,2) y la API respondía 500. El tope se aplica en los
 * DTO de cotización y factura con estas reglas.
 */
import { CANTIDAD_MAXIMA_LINEA, MONTO_MAXIMO, lineaDentroDeRango, totalDentroDeRango } from "./monto-maximo";

describe("monto-maximo · importes que caben en numeric(14,2)", () => {
  it("una línea normal, una sin precio (la valoriza el catálogo) y un ajuste negativo caben", () => {
    expect(lineaDentroDeRango({ cantidad: 3, precioUnitario: 125_000 })).toBe(true);
    expect(lineaDentroDeRango({ cantidad: 2 })).toBe(true);
    expect(lineaDentroDeRango({ cantidad: 1, precioUnitario: -50_000 })).toBe(true);
  });

  it("rechaza el subtotal que no cabe (precio 1e15, o cantidad 1e12 × 1.000)", () => {
    expect(lineaDentroDeRango({ cantidad: 1, precioUnitario: 1e15 })).toBe(false);
    expect(lineaDentroDeRango({ cantidad: 1e12, precioUnitario: 1000 })).toBe(false);
    expect(lineaDentroDeRango({ cantidad: CANTIDAD_MAXIMA_LINEA, precioUnitario: 1e7 })).toBe(false);
    expect(lineaDentroDeRango({ cantidad: 1, precioUnitario: MONTO_MAXIMO })).toBe(true);
  });

  it("el total con el IVA máximo también debe caber (muchas líneas grandes)", () => {
    const grande = { cantidad: 1, precioUnitario: 300_000_000_000 };
    expect(totalDentroDeRango([grande])).toBe(true);
    expect(totalDentroDeRango([grande, grande])).toBe(false);
    expect(totalDentroDeRango([])).toBe(true);
  });
});
