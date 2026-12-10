/**
 * Plantilla de las «Cartas de remisión de encuesta» (DCO-PG01-P04-IT05
 * FORM06, FORM07 y FORM08) · SIS-ENC-CARTA.
 *
 * Una sola plantilla para las tres cartas: el código, el formulario y el
 * criterio van como variables, y el párrafo de cada una está en la plantilla
 * con {{#si carta.es_form06}}… para que cada texto se pueda corregir. Qué
 * encuestas entran y el período los decide el código (encuesta/cartas-remision.ts):
 * el encabezado y las filas de la tabla son bloques (sus columnas dependen de la carta).
 */
import { escapeHtml as esc } from "../../plantilla-render/html.util";
import { NOMBRE_TRIMESTRE } from "../../encuesta/informe-trimestral";
import { CARTAS, armarCarta, cuerpoCartaHtml, type CartaRemision, type Periodo } from "../../encuesta/cartas-remision";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export const CUERPO_ENCUESTA_CARTA = `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile &middot; Departamento Comercial</span></div>
  <div class="doc"><b>{{carta.formulario}}</b><span>Revisión {{carta.revision}}</span></div>
</div>
<p>Santiago, {{carta.fecha}}</p>
<p><b>Sres.</b></p>
<p>{{#si carta.es_form06}}Sección Planificación, Estudios y Control Comercial, se informa a UD detalle de encuestas remitidas con fecha {{carta.fecha}}, correspondiente al período {{periodo.texto}}, para su conocimiento y seguimiento.{{/si}}{{#si carta.es_form07}}Sección Planificación, Estudios y Control Comercial, se informa a UD detalle de encuestas realizadas con fecha {{carta.fecha}}, correspondientes al período {{periodo.texto}}, para su conocimiento.{{/si}}{{#si carta.es_form08}}Sección Planificación, Estudios y Control Comercial, se informa a UD detalle de encuestas remitidas al cliente Ejército, correspondiente al {{periodo.texto_trimestral}}, para su conocimiento y seguimiento.{{/si}}</p>
<table class="rep">
  <thead><tr>{{encabezado_tabla}}</tr></thead>
  <tbody>{{filas_encuestas}}</tbody>
</table>
<p class="nota">Total: {{carta.total}} encuesta(s).</p>
<div class="firmas"><div class="firma">{{remitente.nombre}}{{#si remitente.cargo}} · {{remitente.cargo}}{{/si}}</div></div>`;

export const VARIABLES_ENCUESTA_CARTA: VariableFija[] = [
  { clave: "carta.codigo", descripcion: "Código de la carta: FORM06, FORM07 o FORM08" },
  { clave: "carta.es_form06", descripcion: "Verdadero en la FORM06 (encuestas remitidas) (para {{#si}})" },
  { clave: "carta.es_form07", descripcion: "Verdadero en la FORM07 (encuestas realizadas) (para {{#si}})" },
  { clave: "carta.es_form08", descripcion: "Verdadero en la FORM08 (remitidas al cliente Ejército, trimestral) (para {{#si}})" },
  { clave: "carta.formulario", descripcion: "Código del formulario impreso (DCO-PG01-P04-IT05-FORM0x)" },
  { clave: "carta.revision", descripcion: "Revisión del formulario" },
  { clave: "carta.nombre", descripcion: "Nombre de la carta (Encuestas remitidas, realizadas…)" },
  { clave: "carta.fecha", descripcion: "Fecha de la carta (dd-mm-aaaa)" },
  { clave: "carta.total", descripcion: "Cantidad de encuestas de la carta" },
  { clave: "carta.texto", descripcion: "Párrafo estándar de la carta según su código (texto del formulario Rev00)" },
  { clave: "periodo.texto", descripcion: "Período: «noviembre de 2026» o «julio a septiembre de 2026 (tercer trimestre)»" },
  { clave: "periodo.texto_trimestral", descripcion: "Período de la FORM08: «tercer Trimestre del año 2026»" },
  { clave: "periodo.anio", descripcion: "Año del período" },
  { clave: "remitente.nombre", descripcion: "Quien remite la carta (usuario conectado)" },
  { clave: "remitente.cargo", descripcion: "Cargo de quien remite (vacío si no tiene)" },
  { clave: "encabezado_tabla", descripcion: "Encabezado de la tabla (las columnas dependen de la carta)", bloque: true },
  { clave: "filas_encuestas", descripcion: "Filas de las encuestas de la carta (o el aviso de que no hay)", bloque: true },
];

const fechaDma = (iso: string | null) => {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "—";
};
const nota = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : (Math.round(v * 10) / 10).toFixed(1).replace(".", ","));

export function contextoEncuestaCarta(c: CartaRemision): ContextoFijo {
  const realizadas = c.carta.criterio === "realizadas";
  const cab = [
    "Nº",
    "Nº OT / PIA",
    realizadas ? "Empresa o persona natural" : "Empresa o persona",
    ...(c.carta.soloEjercito ? [] : ["Formulario"]),
    realizadas ? "Fecha de la respuesta" : "Fecha de envío",
    ...(realizadas ? ["Nota promedio"] : []),
  ];
  const filas = c.lineas.length
    ? c.lineas
        .map(
          (l, i) =>
            `<tr><td class="num">${i + 1}</td><td>${esc(l.referencia)}</td><td>${esc(l.cliente ?? "—")}</td>` +
            (c.carta.soloEjercito ? "" : `<td>${esc(l.formulario ?? l.tipo ?? "—")}</td>`) +
            `<td>${fechaDma(l.fecha)}</td>` +
            (realizadas ? `<td class="num">${nota(l.promedio)}</td>` : "") +
            `</tr>`,
        )
        .join("")
    : `<tr><td class="vacio" colspan="${cab.length}">Sin encuestas ${realizadas ? "realizadas" : "remitidas"} en el período.</td></tr>`;
  const p = c.periodo;
  return {
    datos: {
      carta: {
        codigo: c.carta.codigo,
        es_form06: c.carta.codigo === "FORM06",
        es_form07: c.carta.codigo === "FORM07",
        es_form08: c.carta.codigo === "FORM08",
        formulario: c.carta.formulario,
        revision: c.carta.revision,
        nombre: c.carta.nombre,
        fecha: c.fecha,
        total: String(c.lineas.length),
        texto: c.texto,
      },
      periodo: {
        texto: p.texto,
        texto_trimestral: p.trimestre ? `${NOMBRE_TRIMESTRE[p.trimestre - 1]} Trimestre del año ${p.anio}` : p.texto,
        anio: String(p.anio),
      },
      remitente: { nombre: c.remitente.nombre, cargo: c.remitente.cargo ?? "" },
    },
    bloques: {
      encabezado_tabla: cab.map((h, i) => `<th${i === 0 || h === "Nota promedio" ? ' class="num"' : ""}>${esc(h)}</th>`).join(""),
      filas_encuestas: filas,
    },
  };
}

const PERIODO_PRUEBA: Periodo = { anio: 2026, mes: 11, trimestre: null, desde: "2026-11-01", hasta: "2026-12-01", texto: "noviembre de 2026" };

export const ENCUESTA_CARTA_EJEMPLO: CartaRemision = armarCarta(
  CARTAS.FORM07,
  PERIODO_PRUEBA,
  [
    { id: "e1", tipo: "FORM01", formulario: "DCO-PG01-P04-IT05-FORM01", estado: "registrada", fechaEnvio: "2026-11-02", fechaRespuesta: "2026-11-10", referencia: "OT-PRUEBA-1", cliente: "Cliente PRUEBA", promedio: 6.25 },
  ],
  "2026-12-01",
  { nombre: "Remitente PRUEBA", cargo: "Ejecutivo PRUEBA" },
);

export const DEF_ENCUESTA_CARTA: DefinicionFija = {
  clave: "SIS-ENC-CARTA",
  nombre: "Cartas de remisión de encuesta (FORM06, FORM07, FORM08)",
  proceso: "Comercial · encuestas",
  unidad: "DCO",
  entidad: "encuesta_carta",
  estado: "convertido",
  variables: VARIABLES_ENCUESTA_CARTA,
  cuerpoInicial: CUERPO_ENCUESTA_CARTA,
  ejemplo: () => contextoEncuestaCarta(ENCUESTA_CARTA_EJEMPLO),
  prueba: () => ({ fijo: cuerpoCartaHtml(ENCUESTA_CARTA_EJEMPLO), ctx: contextoEncuestaCarta(ENCUESTA_CARTA_EJEMPLO) }),
};

/** Registro de la carta en plantilla_uso: «FORM06:2026-11» o «FORM08:2026-T4». */
export function idCarta(c: CartaRemision): string {
  const p = c.periodo.trimestre ? `${c.periodo.anio}-T${c.periodo.trimestre}` : `${c.periodo.anio}-${String(c.periodo.mes).padStart(2, "0")}`;
  return `${c.carta.codigo}:${p}`;
}
