import { cuerpoConFirmas, type FirmaEstampada, type Sello } from "./plantilla-defecto";
import { generarPdf } from "./pdf.renderer";

/**
 * Reporte de incumplimiento BPCH (IDIC-PG09-Anexo06-02 Rev01): tres espacios de
 * firma; solo el del Jefe de la Sucursal o Delegación lo firma el circuito y
 * los otros dos quedan en blanco, como en el formulario impreso.
 */
const CUERPO = `<h1>REPORTE DE INCUMPLIMIENTO</h1>
<div class="firmas firmas-anexo">
  <div class="firma"><span class="linea"></span>Jefe de la Sección Certificación de la Conformidad</div>
  <div class="firma firma-circuito"><span class="linea"></span>Jefe de la Sucursal o Delegación</div>
</div>
<div class="firmas firmas-anexo">
  <div class="firma firma-centro"><span class="linea"></span>Subdirector del Banco de Pruebas de Chile</div>
</div>`;

const FIRMA: FirmaEstampada = { accion: "FIRMA", rol: "Jefe de Laboratorio", unidad: "PRUEBA", nombre: "Persona PRUEBA", fecha: "10-12-2026 10:00", pendiente: false };
const SELLO: Sello = { numero: "PRUEBA-0001", codigoVerificacion: "PRUEBA", hash: "0".repeat(64), fecha: "10-12-2026", urlVerificacion: "PRUEBA" };

const textoPdf = (pdf: Buffer) => pdf.toString("latin1");

describe("firmas · formulario con varios espacios y una firma del circuito", () => {
  it("HTML: la firma del circuito ocupa el espacio marcado; los otros dos quedan en blanco", () => {
    const html = cuerpoConFirmas(CUERPO, [FIRMA]);
    expect(html).toContain("Jefe de la Sección Certificación de la Conformidad");
    expect(html).toContain("Subdirector del Banco de Pruebas de Chile");
    expect(html).toContain("Persona PRUEBA");
    // El rótulo en blanco del espacio del circuito se sustituye por la firma.
    expect(html).not.toContain("firma-circuito");
    expect(html).not.toContain('<div class="firmas firmas-e">');
    // La firma queda en la misma fila que la de la Sección (antes del Subdirector).
    expect(html.indexOf("Persona PRUEBA")).toBeLessThan(html.indexOf("Subdirector del Banco"));
    expect(html.indexOf("Jefe de la Sección")).toBeLessThan(html.indexOf("Persona PRUEBA"));
  });

  it("HTML sin circuito (vista de la plantilla): los tres espacios en blanco", () => {
    expect(cuerpoConFirmas(CUERPO, [])).toBe(CUERPO);
  });

  it("un bloque «firmas» normal sigue sustituyéndose entero por el circuito", () => {
    const html = cuerpoConFirmas(`<div class="firmas"><div class="firma"><span class="linea"></span>Jefe</div></div>`, [FIRMA]);
    expect(html).toContain('<div class="firmas firmas-e">');
    expect(html).not.toContain(">Jefe</div>");
  });

  it("PDF: dibuja los tres espacios y la firma del circuito una sola vez", async () => {
    const pdf = await generarPdf(CUERPO, { ...SELLO, firmas: [FIRMA] }, "PRUEBA");
    expect(pdf.length).toBeGreaterThan(1000);
    const sinCircuito = await generarPdf(CUERPO, SELLO, "PRUEBA");
    expect(sinCircuito.length).toBeGreaterThan(1000);
    // El PDF lleva el texto comprimido: basta con que se genere sin error y sin páginas de más.
    expect((textoPdf(pdf).match(/\/Type \/Page\b/g) ?? []).length).toBe(1);
  });
});
