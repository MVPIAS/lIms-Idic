/**
 * Plantilla del «Informe trimestral de encuestas» (Anexos 01 a 06 de
 * DCO-PG01-P04-IT05) · SIS-ENC-INF-TRIM.
 *
 * La plantilla es UN anexo (encuesta/informe-trimestral.documento.ts,
 * seccionHtml): el PDF la dibuja una vez por formulario de encuesta y las une
 * con un salto de página, como el formato fijo. Los promedios, índices y
 * conteos los calcula el código (informe-trimestral.ts); las filas de los
 * cuadros, las preguntas abiertas, las observaciones y la distribución son
 * bloques. El Excel (planilla de análisis) sigue en el código.
 */
import { escapeHtml as esc } from "../../plantilla-render/html.util";
import { ETIQUETA_TRIMESTRE, calcularInforme, textoNota, textoPct, type FilaEncuesta, type InformeTrimestral, type SeccionInforme, type TipoEncuesta } from "../../encuesta/informe-trimestral";
import { codigoAnexo, cuerpoInformeHtml, seccionHtml } from "../../encuesta/informe-trimestral.documento";
import { elegirCuerpoFijo, type ContextoFijo, type DefinicionFija, type VariableFija } from "../motor-fijo";
import { registrarUsoPlantilla, versionesFijas } from "../version-fija";

export const CUERPO_ENCUESTA_INFORME = `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile &middot; Departamento Comercial</span></div>
  <div class="doc"><b>{{anexo.codigo}}</b><span>Revisión {{anexo.revision}}</span></div>
</div>
<table class="meta">
  <tr><th>Instrucción de Trabajo</th><td>{{anexo.instruccion}}</td><th>Fecha de emisión</th><td>{{anexo.emision}}</td></tr>
  <tr><th>Anexo Nº</th><td>{{anexo.numero}}</td><th>Revisión Nº</th><td>{{anexo.revision}}</td></tr>
  <tr><th>Formulario de encuesta</th><td colspan="3">{{formulario.codigo}}{{#si formulario.revision}} · Revisión {{formulario.revision}}{{/si}} · {{formulario.nombre}}</td></tr>
</table>
<h1>{{anexo.titulo}}</h1>
<p>En conformidad a lo estipulado en el IDIC-PG02-Anexo02 «Objetivos de la Calidad y sus indicadores», adjunto se remite cuadro informe de {{anexo.objeto}}, correspondiente al {{periodo.texto}}.</p>
<table class="rep">
  <thead><tr><th>TRIMESTRES · AÑO {{periodo.anio}}</th><th class="num">{{periodo.trimestre}} TRIMESTRE</th></tr></thead>
  <tbody>
    <tr><td>TOTAL Nº DE ENCUESTAS CONTESTADAS</td><td class="num">{{resumen.contestadas}}</td></tr>
    <tr><td>TOTAL Nº DE ENCUESTAS CON ÍNDICE DE SATISFACCIÓN AL CLIENTE SOBRE EL {{resumen.umbral}} %</td><td class="num">{{resumen.sobre_umbral}}</td></tr>
    <tr><td>PORCENTAJE DE ENCUESTAS CON ÍNDICE DE SATISFACCIÓN AL CLIENTE SOBRE {{resumen.umbral}} %</td><td class="num">{{resumen.porcentaje_sobre_umbral}}</td></tr>
  </tbody>
</table>
<table class="rep">
  <thead><tr><th>ÍTEMES</th><th class="num">EVALUACIÓN PROMEDIO</th><th class="num">ÍNDICE SATISFACCIÓN PROMEDIO</th></tr></thead>
  <tbody>{{filas_items}}</tbody>
</table>
<table class="rep">
  <thead><tr><th>{{seccion.agrupacion}}</th><th class="num">EVALUACIÓN PROMEDIO</th><th class="num">ÍNDICE SATISFACCIÓN PROMEDIO</th></tr></thead>
  <tbody>{{filas_grupos}}</tbody>
</table>
{{preguntas_abiertas}}
{{#si seccion.con_observaciones}}<h2>Observaciones señaladas por los encuestados</h2><ul>{{lista_observaciones}}</ul>{{/si}}
<h2>Control de aplicación de las encuestas</h2>
<table class="rep compacta">
  <thead><tr><th>Encuestas del trimestre</th><th class="num">Contestadas</th><th class="num">Pendientes</th><th class="num">Sin respuesta</th><th class="num">Tasa de respuesta</th></tr></thead>
  <tbody><tr><td class="num">{{aplicacion.total}}</td><td class="num">{{aplicacion.contestadas}}</td><td class="num">{{aplicacion.pendientes}}</td><td class="num">{{aplicacion.sin_respuesta}}</td><td class="num">{{aplicacion.tasa_respuesta}}</td></tr></tbody>
</table>
{{#si aplicacion.grupos_sin_contestar}}<p class="nota">Sin ninguna encuesta contestada en el trimestre (la instrucción pide al menos una por laboratorio): {{aplicacion.grupos_sin_contestar}}.</p>{{/si}}
<p>Saluda a UD.</p>
<div class="firmas"><div class="firma">Jefe Departamento Comercial</div></div>
{{#si seccion.con_distribucion}}<p><b>DISTRIBUCIÓN:</b></p><ol>{{lista_distribucion}}</ol>{{/si}}`;

export const VARIABLES_ENCUESTA_INFORME: VariableFija[] = [
  { clave: "anexo.codigo", descripcion: "Código del anexo (DCO-PG01-P04-IT05-Anexo04)" },
  { clave: "anexo.instruccion", descripcion: "Instrucción de trabajo (DCO-PG01-P04-IT05)" },
  { clave: "anexo.numero", descripcion: "Número del anexo («—» si falta)" },
  { clave: "anexo.revision", descripcion: "Revisión del anexo («—» si falta)" },
  { clave: "anexo.emision", descripcion: "Fecha de emisión del anexo («—» si falta)" },
  { clave: "anexo.titulo", descripcion: "Título del informe del formulario" },
  { clave: "anexo.objeto", descripcion: "Objeto del informe (qué encuestas se informan)" },
  { clave: "formulario.codigo", descripcion: "Código del formulario de encuesta" },
  { clave: "formulario.revision", descripcion: "Revisión del formulario de encuesta (vacía si no tiene)" },
  { clave: "formulario.nombre", descripcion: "Nombre del formulario de encuesta" },
  { clave: "periodo.texto", descripcion: "Trimestre en texto: «tercer trimestre del año 2026»" },
  { clave: "periodo.anio", descripcion: "Año del informe" },
  { clave: "periodo.trimestre", descripcion: "Trimestre abreviado: 1er, 2do, 3er o 4to" },
  { clave: "periodo.etiqueta", descripcion: "Etiqueta del trimestre (p. ej. 2026-T3)" },
  { clave: "resumen.contestadas", descripcion: "Encuestas contestadas (dos dígitos)" },
  { clave: "resumen.sobre_umbral", descripcion: "Encuestas con índice sobre el umbral (dos dígitos)" },
  { clave: "resumen.umbral", descripcion: "Umbral del índice de satisfacción (%)" },
  { clave: "resumen.porcentaje_sobre_umbral", descripcion: "Porcentaje de encuestas sobre el umbral" },
  { clave: "seccion.agrupacion", descripcion: "Título de la columna de agrupación: LABORATORIO o SUCURSAL" },
  { clave: "seccion.con_observaciones", descripcion: "Verdadero si hay observaciones de los encuestados (para {{#si}})" },
  { clave: "seccion.con_distribucion", descripcion: "Verdadero si el formulario tiene distribución (para {{#si}})" },
  { clave: "aplicacion.total", descripcion: "Encuestas del trimestre" },
  { clave: "aplicacion.contestadas", descripcion: "Encuestas contestadas" },
  { clave: "aplicacion.pendientes", descripcion: "Encuestas pendientes" },
  { clave: "aplicacion.sin_respuesta", descripcion: "Encuestas sin respuesta" },
  { clave: "aplicacion.tasa_respuesta", descripcion: "Tasa de respuesta (%)" },
  { clave: "aplicacion.grupos_sin_contestar", descripcion: "Laboratorios o sucursales sin ninguna encuesta contestada, separados por comas" },
  { clave: "filas_items", descripcion: "Filas del cuadro por ítem: evaluación e índice promedio", bloque: true },
  { clave: "filas_grupos", descripcion: "Filas del cuadro por laboratorio o sucursal", bloque: true },
  { clave: "preguntas_abiertas", descripcion: "Preguntas abiertas con sus respuestas (título y lista)", bloque: true },
  { clave: "lista_observaciones", descripcion: "Observaciones de los encuestados (elementos de lista)", bloque: true },
  { clave: "lista_distribucion", descripcion: "Distribución del informe (elementos de lista)", bloque: true },
];

const dos = (n: number) => String(n).padStart(2, "0");

/** Contexto de UN anexo (sección) del informe. */
export function contextoEncuestaInforme(inf: InformeTrimestral, s: SeccionInforme): ContextoFijo {
  const t = s.tipo;
  const vacio = `<tr><td class="vacio" colspan="3">Sin encuestas contestadas en el trimestre.</td></tr>`;
  const a = s.aplicacion;
  return {
    datos: {
      anexo: {
        codigo: codigoAnexo(t),
        instruccion: t.instruccion,
        numero: t.anexoNumero ?? "—",
        revision: t.anexoRevision ?? "—",
        emision: t.anexoEmision ?? "—",
        titulo: t.tituloInforme,
        objeto: t.objetoInforme,
      },
      formulario: { codigo: t.formulario, revision: t.formularioRevision ?? "", nombre: t.nombre },
      periodo: { texto: inf.texto, anio: String(inf.anio), trimestre: ETIQUETA_TRIMESTRE[inf.trimestre - 1], etiqueta: inf.etiqueta },
      resumen: {
        contestadas: dos(s.resumen.contestadas),
        sobre_umbral: dos(s.resumen.sobreUmbral),
        umbral: String(Math.round(t.umbralPct)),
        porcentaje_sobre_umbral: s.resumen.porcentajeSobreUmbral === null ? "0 %" : textoPct(s.resumen.porcentajeSobreUmbral),
      },
      seccion: {
        agrupacion: t.agruparPor === "sucursal" ? "SUCURSAL" : "LABORATORIO",
        con_observaciones: s.observaciones.length > 0,
        con_distribucion: t.distribucion.length > 0,
      },
      aplicacion: {
        total: String(a.total),
        contestadas: String(a.contestadas),
        pendientes: String(a.pendientes),
        sin_respuesta: String(a.sinRespuesta),
        tasa_respuesta: textoPct(a.tasaRespuesta),
        grupos_sin_contestar: a.gruposSinContestar.join(", "),
      },
    },
    bloques: {
      filas_items: s.items.length
        ? s.items.map((i) => `<tr><td>${esc(i.texto)}</td><td class="num">${textoNota(i.promedio)}</td><td class="num">${textoPct(i.indice)}</td></tr>`).join("")
        : vacio,
      filas_grupos: s.grupos.length
        ? s.grupos.map((x) => `<tr><td>${esc(x.grupo)}</td><td class="num">${textoNota(x.promedio)}</td><td class="num">${textoPct(x.indice)}</td></tr>`).join("")
        : vacio,
      preguntas_abiertas: s.abiertas
        .map(
          (p) =>
            `<h2>${esc(p.pregunta)}</h2>` +
            (p.respuestas.length
              ? `<ul>${p.respuestas.map((r) => `<li><b>${esc(r.referencia)}</b> (${esc(r.grupo)}): ${esc(r.texto)}</li>`).join("")}</ul>`
              : `<p class="nota">Sin respuestas en el trimestre.</p>`),
        )
        .join(""),
      lista_observaciones: s.observaciones.map((o) => `<li><b>${esc(o.referencia)}</b> (${esc(o.grupo)}): ${esc(o.texto)}</li>`).join(""),
      lista_distribucion: t.distribucion.map((d) => `<li>${esc(d)}</li>`).join(""),
    },
  };
}

/** Registro del informe en plantilla_uso: «2026-T3» o «2026-T3:FORM04» si es de un solo formulario. */
export function idInformeEncuestas(inf: InformeTrimestral, tipo?: string | null): string {
  return `${inf.anio}-T${inf.trimestre}${tipo ? `:${tipo}` : ""}`;
}

/**
 * Cuerpo del PDF: cada anexo con la versión vigente de la plantilla (o la
 * anterior si falla, o el formato fijo), unidos con salto de página. Sin
 * formularios activos, el aviso del formato fijo. Anota la versión usada.
 */
export async function cuerpoInformeEncuestas(
  db: any,
  tenantId: string | null | undefined,
  inf: InformeTrimestral,
  uso?: { entidadId: string; usuarioId?: string | null } | null,
): Promise<string> {
  if (!inf.secciones.length) return cuerpoInformeHtml(inf);
  const versiones = await versionesFijas(db, tenantId, DEF_ENCUESTA_INFORME.clave);
  if (!versiones.length) return cuerpoInformeHtml(inf);
  let usada: string | null = null;
  const partes = inf.secciones.map((s) => {
    const r = elegirCuerpoFijo(DEF_ENCUESTA_INFORME, contextoEncuestaInforme(inf, s), versiones, () => seccionHtml(inf, s));
    usada = usada ?? r.version?.id ?? null;
    return r.cuerpo;
  });
  if (usada && uso?.entidadId && tenantId)
    await registrarUsoPlantilla(db, { tenantId, versionId: usada, entidad: DEF_ENCUESTA_INFORME.entidad, entidadId: uso.entidadId, usuarioId: uso.usuarioId });
  return partes.join(`\n<div class="salto-pagina"></div>\n`);
}

const TIPO_PRUEBA: TipoEncuesta = {
  codigo: "FORM04",
  nombre: "Formulario PRUEBA",
  formulario: "DCO-PG01-P04-IT05-FORM04",
  formularioRevision: "00",
  instruccion: "DCO-PG01-P04-IT05",
  anexoNumero: "04",
  anexoRevision: "00",
  anexoEmision: "01/01/2026",
  tituloInforme: "INFORME PRUEBA",
  objetoInforme: "encuestas PRUEBA",
  agruparPor: "sucursal",
  notaMaxima: 7,
  umbralPct: 85,
  distribucion: ["DESTINO PRUEBA"],
  orden: 4,
} as TipoEncuesta;

const FILA_PRUEBA: FilaEncuesta = {
  id: "e-prueba",
  tipo: "FORM04",
  estado: "registrada",
  fecha: "2026-08-01",
  grupo: "Sucursal PRUEBA",
  referencia: "PIA-PRUEBA-1",
  promedio: null,
  respuestas: [1, 2, 3].map((i) => ({ codigo: `F04_0${i}`, texto: `Afirmación PRUEBA ${i}`, valor: 6, escala: [1, 2, 3, 4, 5, 6, 7] })) as any,
  comentario: "Comentario PRUEBA",
};

export const ENCUESTA_INFORME_EJEMPLO: InformeTrimestral = calcularInforme([TIPO_PRUEBA], [FILA_PRUEBA], 2026, 3);

export const DEF_ENCUESTA_INFORME: DefinicionFija = {
  clave: "SIS-ENC-INF-TRIM",
  nombre: "Informe trimestral de encuestas (Anexos 01–06)",
  proceso: "Comercial · encuestas",
  unidad: "DCO",
  entidad: "encuesta_informe",
  estado: "presentacion",
  motivo:
    "La plantilla es el cuerpo de un anexo y se repite por formulario de encuesta; los promedios, índices y conteos siguen en el código. La planilla Excel de análisis sigue con el formato del código.",
  variables: VARIABLES_ENCUESTA_INFORME,
  cuerpoInicial: CUERPO_ENCUESTA_INFORME,
  ejemplo: () => contextoEncuestaInforme(ENCUESTA_INFORME_EJEMPLO, ENCUESTA_INFORME_EJEMPLO.secciones[0]),
  prueba: () => ({
    fijo: seccionHtml(ENCUESTA_INFORME_EJEMPLO, ENCUESTA_INFORME_EJEMPLO.secciones[0]),
    ctx: contextoEncuestaInforme(ENCUESTA_INFORME_EJEMPLO, ENCUESTA_INFORME_EJEMPLO.secciones[0]),
  }),
};
