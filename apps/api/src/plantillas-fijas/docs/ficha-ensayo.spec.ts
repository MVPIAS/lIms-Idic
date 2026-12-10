import { htmlFichaEnsayo, type VistaFicha } from "../../comercial/ficha-ensayo.documento";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_FICHA_ENSAYO, DEF_FICHA_ENSAYO, FICHA_ENSAYO_EJEMPLO, contextoFichaEnsayo, vistaFichaPrueba } from "./ficha-ensayo";

const variantes: [string, VistaFicha][] = [
  ["completa, con estructura del precio", FICHA_ENSAYO_EJEMPLO],
  ["vacía, sin versión, sin lista ni laboratorio", vistaFichaPrueba([], {
    ficha: { version: 0, observaciones: null, actualizadaAt: null, actualizadaPor: null },
    precioLista: null,
    ensayo: { codigo: "ENS-2", nombre: "Otro", precio: 0, familia: null },
  })],
  ["incompleta, textos con < > & comillas", vistaFichaPrueba(
    [{ bloque: "equipos", descripcion: `Equipo <A> & "B"`, categoria: "Cat 'x'", cantidad: null, unidad: null, horas: 1.5, valorUnitario: null }],
    {
      ensayo: { codigo: "ENS<3>", nombre: "Ensayo & 'más'", precio: 1234.5, familia: { nombre: "Lab \"PRUEBA\"" } },
      ficha: { version: 1, observaciones: "Línea <1>\n\n  Línea & 2 ", actualizadaAt: "2026-12-01T13:00:00Z", actualizadaPor: null },
      precioLista: { precio: 10, lista: "Lista <PRUEBA> & 'x'" },
    },
  )],
];

describe("Plantilla SIS-FICHA-ENSAYO · ficha de ensayo", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo (%s)", (_n, f) => {
    const plantilla = renderCuerpoFijo(CUERPO_FICHA_ENSAYO, DEF_FICHA_ENSAYO, contextoFichaEnsayo(f));
    expect(normalizarHtml(plantilla)).toBe(normalizarHtml(htmlFichaEnsayo(f)));
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const cuerpo = CUERPO_FICHA_ENSAYO.replace("<h1>FICHA DE ENSAYO</h1>", "<h1>FICHA PRUEBA</h1>");
    const html = renderCuerpoFijo(cuerpo, DEF_FICHA_ENSAYO, contextoFichaEnsayo(FICHA_ENSAYO_EJEMPLO));
    expect(html).toContain("FICHA PRUEBA");
    expect(html).toContain("ENS-PRUEBA-1");
  });
});
