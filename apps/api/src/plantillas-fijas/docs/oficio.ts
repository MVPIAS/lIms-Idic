/**
 * Plantilla del «Oficio conductor» · SIS-OFICIO.
 *
 * El cuerpo de oficio/reglas-oficio.ts (htmlOficio) escrito como plantilla.
 * Las firmas, el sello y el pie siguen fuera del cuerpo (pie del PDF). Los
 * párrafos del cuerpo y las filas de la distribución son bloques.
 */
import { escapeHtml } from "../../plantilla-render/html.util";
import { htmlOficio, type VistaOficio } from "../../oficio/reglas-oficio";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export const TEXTO_OFICIO_POR_DEFECTO = "Remito a usted lo indicado en la referencia, para su conocimiento y fines que estime pertinentes.";

export const CUERPO_OFICIO = `
<h3>Instituto de Investigaciones y Control del Ejército de Chile</h3>
<p>{{unidad.nombre}} ({{unidad.codigo}})</p>
<h1>OFICIO {{oficio.numero}}</h1>
<p>Santiago, {{oficio.fecha}}</p>
<table><tbody>
<tr><th>OBJ.</th><td>{{oficio.materia}}</td></tr>
{{#si oficio.referencias}}<tr><th>REF.</th><td>{{oficio.referencias}}</td></tr>{{/si}}
<tr><th>A</th><td>{{oficio.destinatario}}</td></tr>
</tbody></table>
{{#si oficio.con_cuerpo}}{{cuerpo_parrafos}}{{/si}}{{#no oficio.con_cuerpo}}<p>${TEXTO_OFICIO_POR_DEFECTO}</p>{{/no}}
{{#si oficio.con_distribucion}}<h3>Distribución</h3><table><thead><tr><th>Destinatario</th><th class="num">Ejemplares</th></tr></thead><tbody>{{filas_distribucion}}</tbody></table>{{/si}}
{{#si despacho.numero}}<p>Despachado por Oficina de partes: Nº {{despacho.numero}} del {{despacho.fecha}}.</p>{{/si}}`;

export const VARIABLES_OFICIO: VariableFija[] = [
  { clave: "unidad.codigo", descripcion: "Código de la unidad emisora" },
  { clave: "unidad.nombre", descripcion: "Nombre de la unidad emisora" },
  { clave: "oficio.numero", descripcion: "Número del oficio («(sin número: borrador)» si aún no tiene)" },
  { clave: "oficio.fecha", descripcion: "Fecha del oficio (dd-mm-aaaa)" },
  { clave: "oficio.materia", descripcion: "Materia (OBJ.)" },
  { clave: "oficio.destinatario", descripcion: "Destinatario (A)" },
  { clave: "oficio.referencias", descripcion: "Referencias (REF.): cotización, OT y documentos, separados por «; »" },
  { clave: "oficio.con_cuerpo", descripcion: "Verdadero si el oficio trae texto propio (para {{#si}}); si no, va el texto por defecto" },
  { clave: "oficio.con_distribucion", descripcion: "Verdadero si hay distribución (para {{#si}})" },
  { clave: "despacho.numero", descripcion: "Número de despacho de la Oficina de partes (vacío si no se ha despachado)" },
  { clave: "despacho.fecha", descripcion: "Fecha del despacho" },
  { clave: "cuerpo_parrafos", descripcion: "Texto del oficio en párrafos (separados por una línea en blanco)", bloque: true },
  { clave: "filas_distribucion", descripcion: "Filas de la distribución: destinatario y ejemplares", bloque: true },
];

export function contextoOficio(v: VistaOficio): ContextoFijo {
  const parrafos = (v.cuerpo ?? "")
    .split(/\n{2,}/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => `<p>${escapeHtml(x)}</p>`)
    .join("");
  return {
    datos: {
      unidad: { codigo: v.unidad.codigo, nombre: v.unidad.nombre },
      oficio: {
        numero: v.numero ?? "(sin número: borrador)",
        fecha: v.fecha,
        materia: v.materia,
        destinatario: v.destinatario,
        referencias: v.referencias.join("; "),
        con_cuerpo: parrafos !== "",
        con_distribucion: v.distribucion.length > 0,
      },
      despacho: { numero: v.despacho?.numero ?? "", fecha: v.despacho?.fecha ?? "" },
    },
    bloques: {
      cuerpo_parrafos: parrafos,
      filas_distribucion: v.distribucion.map((d) => `<tr><td>${escapeHtml(d.destinatario)}</td><td class="num">${d.ejemplares}</td></tr>`).join(""),
    },
  };
}

export const OFICIO_EJEMPLO: VistaOficio = {
  numero: "OF-PRUEBA-0001",
  unidad: { codigo: "DCO", nombre: "Departamento Comercial PRUEBA" },
  fecha: "01-12-2026",
  destinatario: "Destinatario PRUEBA",
  materia: "Materia PRUEBA",
  cuerpo: "Primer párrafo PRUEBA.\n\nSegundo párrafo PRUEBA.",
  referencias: ["Cotización COT-PRUEBA-1", "OT OT-PRUEBA-1"],
  distribucion: [{ destinatario: "Archivo PRUEBA", ejemplares: 1 }],
  despacho: { numero: "123", fecha: "02-12-2026" },
};

export const DEF_OFICIO: DefinicionFija = {
  clave: "SIS-OFICIO",
  nombre: "Oficio conductor",
  proceso: "Transversal · oficios",
  unidad: "Todas",
  entidad: "oficio",
  estado: "convertido",
  variables: VARIABLES_OFICIO,
  cuerpoInicial: CUERPO_OFICIO,
  ejemplo: () => contextoOficio(OFICIO_EJEMPLO),
  prueba: () => ({ fijo: htmlOficio(OFICIO_EJEMPLO), ctx: contextoOficio(OFICIO_EJEMPLO) }),
};
