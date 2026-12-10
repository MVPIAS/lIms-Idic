/**
 * Plantilla del «Certificado de calibración» del LMT · SIS-MET-CERT.
 *
 * Solo la PRESENTACIÓN pasa a plantilla: la hoja 1 (membrete, título, OT,
 * instrumento, cliente, condiciones, método, patrones, síntesis, firmas y los
 * cinco textos legales) se redacta en pantalla. El CÁLCULO y las hojas de
 * resultados siguen en el código (metrologia/metrologia.certificado.ts): las
 * tablas propias de cada IT, partidas en hojas según su alto, con su cabecera,
 * observaciones y «Fin del certificado» llegan como el bloque
 * {{hojas_resultados}}. Las tablas de pares rótulo/valor de la hoja 1 cambian
 * de filas según la IT, por eso también son bloques; sus datos sueltos están
 * como variables para quien prefiera escribirlas a mano.
 */
import { MOTORES, MOTORES_1510 } from "../../metrologia/motores";
import { CASOS_REFERENCIA } from "../../metrologia/motores/paridad";
import { armarCertificado, partesCertificadoLmt, type ContextoCertificado } from "../../metrologia/metrologia.certificado";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export const CUERPO_MET_CERTIFICADO = `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL, IDIC</b><span>Ejército de Chile · Laboratorio de Metrología</span></div>
  <div class="doc">{{logo_acreditacion}}<b>{{certificado.numero}}</b><span>{{#si certificado.acreditado}}Acreditación {{certificado.codigo_acreditacion}}{{/si}}</span></div>
</div>
<h1 class="compacta">{{certificado.titulo}}</h1>
<p class="paginacion">Página 1 de {{certificado.hojas}}</p>
<p class="linea-acred"><b>{{certificado.linea_acreditacion}}</b></p>
{{#si certificado.leyenda_reemplazo}}<p class="reemplaza"><b>{{certificado.leyenda_reemplazo}}</b></p>{{/si}}
<table class="meta compacta"><tbody>
  <tr><th>Orden de trabajo número</th><td>{{ot.numero}}</td><th>Fecha</th><td>{{ot.fecha}}</td><th>Fecha de emisión del certificado</th><td>{{certificado.fecha_emision}}</td></tr>
</tbody></table>
<h2 class="compacta">Identificación del instrumento calibrado</h2>
{{tabla_instrumento}}
<h2 class="compacta">Identificación del cliente</h2>
{{tabla_cliente}}
<h2 class="compacta">Condiciones de calibración</h2>
<table class="meta compacta"><tbody>
  <tr><th>Lugar de la calibración</th><td>{{calibracion.lugar}}</td></tr>
</tbody></table>
{{tabla_condiciones}}
<p class="nota legal">Los valores indicados corresponden a la temperatura y humedad relativa durante la calibración. Además, se indica los valores de incertidumbre del instrumento con que fue medido.{{#si calibracion.equivalencias_si}} {{calibracion.equivalencias_si}}{{/si}}</p>
{{tabla_metodo}}
<h2 class="compacta">Identificación del patrón</h2>
{{tabla_patrones}}
<h2 class="compacta">Resultados de la calibración</h2>
<p><b>Síntesis de la calibración:</b> {{#si calibracion.sintesis}}{{calibracion.sintesis}}{{/si}}{{#no calibracion.sintesis}}los resultados se presentan en la tabla de resultados.{{/no}}</p>
<div class="pie-hoja">
{{firmas_hoja1}}
<p class="nota legal">Los patrones utilizados en la calibración cuentan con trazabilidad a patrones nacionales y/o internacionales, los que a su vez están referidos a patrones primarios de acuerdo al Sistema Internacional de Unidades (SI).</p>
<p class="nota legal">El laboratorio de Calibración posee la competencia técnica y cumple con las exigencias de la norma NCh-ISO 17025 «Requisitos generales para la competencia de los Laboratorios de Ensayos y Calibración».</p>
<p class="nota legal">Los resultados de la calibración están referidos solo al ítem calibrado, al momento y condiciones en las cuales fueron efectuadas las mediciones.</p>
<p class="nota legal">Este Certificado de Calibración no puede ser reproducido total o parcialmente, excepto con el permiso del laboratorio emisor.</p>
<p class="nota legal">El laboratorio no asume responsabilidades por los daños posteriores a la calibración, ocasionados por el mal empleo del instrumento.</p>
</div>
{{hojas_resultados}}`;

export const VARIABLES_MET_CERTIFICADO: VariableFija[] = [
  { clave: "certificado.numero", descripcion: "Número del certificado («BORRADOR CAL-…» hasta emitir)" },
  { clave: "certificado.titulo", descripcion: "«CERTIFICADO DE CALIBRACIÓN N° …»" },
  { clave: "certificado.hojas", descripcion: "Total de hojas del certificado (la 1 más las de resultados)" },
  { clave: "certificado.linea_acreditacion", descripcion: "«Laboratorio de Calibración [Acreditado] en la magnitud …»" },
  { clave: "certificado.acreditado", descripcion: "Verdadero si el certificado sale acreditado (para {{#si}})" },
  { clave: "certificado.codigo_acreditacion", descripcion: "Código de la acreditación (vacío si no sale acreditado)" },
  { clave: "certificado.leyenda_reemplazo", descripcion: "Leyenda de reemisión o «ESTE CERTIFICADO REEMPLAZA AL CERTIFICADO N° …» (vacía si no aplica)" },
  { clave: "certificado.fecha_emision", descripcion: "Fecha de emisión (dd-mm-aaaa; «Pendiente» antes de emitir)" },
  { clave: "certificado.departamento", descripcion: "Nombre del departamento (parámetro del certificado)" },
  { clave: "ot.numero", descripcion: "Número de la orden de trabajo" },
  { clave: "ot.fecha", descripcion: "Fecha de la OT" },
  { clave: "instrumento.item", descripcion: "Descripción del ítem" },
  { clave: "instrumento.marca", descripcion: "Marca" },
  { clave: "instrumento.modelo", descripcion: "Modelo" },
  { clave: "instrumento.serie", descripcion: "Número de serie" },
  { clave: "instrumento.id_especial", descripcion: "Identificación especial" },
  { clave: "instrumento.capacidad", descripcion: "Capacidad o valor nominal" },
  { clave: "instrumento.resolucion", descripcion: "Resolución" },
  { clave: "instrumento.rango", descripcion: "Rango" },
  { clave: "instrumento.clase", descripcion: "Clase" },
  { clave: "cliente.nombre", descripcion: "Cliente" },
  { clave: "cliente.solicitante", descripcion: "Solicitante" },
  { clave: "cliente.contacto", descripcion: "Contacto" },
  { clave: "cliente.direccion", descripcion: "Dirección" },
  { clave: "calibracion.magnitud", descripcion: "Magnitud" },
  { clave: "calibracion.lugar", descripcion: "Texto del lugar de la calibración (instalaciones del IDIC o del cliente)" },
  { clave: "calibracion.fecha_recepcion", descripcion: "Fecha de recepción" },
  { clave: "calibracion.fecha", descripcion: "Fecha de calibración" },
  { clave: "calibracion.temperatura", descripcion: "Temperatura promedio con su incertidumbre" },
  { clave: "calibracion.humedad", descripcion: "Humedad relativa promedio con su incertidumbre" },
  { clave: "calibracion.presion", descripcion: "Presión atmosférica promedio con su incertidumbre" },
  { clave: "calibracion.equivalencias_si", descripcion: "Equivalencias en el SI de capacidad, resolución y rango (vacía si no aplica)" },
  { clave: "calibracion.metodo", descripcion: "Método de calibración con su revisión" },
  { clave: "calibracion.desviaciones", descripcion: "Desviaciones del método" },
  { clave: "calibracion.norma", descripcion: "Documento o norma base del método" },
  { clave: "calibracion.sintesis", descripcion: "Síntesis de la calibración (vacía si no hay)" },
  { clave: "logo_acreditacion", descripcion: "Logo de acreditación (solo si el certificado sale acreditado y hay logo configurado)", bloque: true },
  { clave: "tabla_instrumento", descripcion: "Tabla de identificación del instrumento (filas según la IT)", bloque: true },
  { clave: "tabla_cliente", descripcion: "Tabla de identificación del cliente", bloque: true },
  { clave: "tabla_condiciones", descripcion: "Tabla de fechas y condiciones ambientales (y las propias de la IT)", bloque: true },
  { clave: "tabla_metodo", descripcion: "Tabla de método, desviaciones y norma", bloque: true },
  { clave: "tabla_patrones", descripcion: "Tabla de los patrones usados (hasta 3)", bloque: true },
  { clave: "firmas_hoja1", descripcion: "Firmas de la hoja 1 (Jefe de Departamento y Jefe de Laboratorio)", bloque: true },
  { clave: "hojas_resultados", descripcion: "Hojas 2 a N: cabecera, tablas de resultados, observaciones, firmas y «Fin del certificado» (cálculo del código)", bloque: true },
];

/** Contexto de la plantilla con las mismas piezas que el formato fijo. */
export function contextoCertificadoLmt(cal: any, ctx: ContextoCertificado): ContextoFijo {
  const p = partesCertificadoLmt(cal, ctx);
  return { datos: p.datos, bloques: p.bloques };
}

/** Calibración PRUEBA (caso de referencia T-2890 del motor ITT02). */
export function calibracionPrueba(extra: any = {}) {
  const caso = CASOS_REFERENCIA.find((x) => x.it === "ITT02") ?? CASOS_REFERENCIA[0];
  const m = (MOTORES as any)[caso.it] ?? (MOTORES_1510 as any)[caso.it];
  const resultado = m.calcular(caso.datos, {});
  return {
    codigo: "CAL-PRUEBA-0001", proceso: caso.it, motor: caso.it, resultado, resumen: m.resumen(resultado, caso.datos), datos: caso.datos,
    acreditacion: "LC PRUEBA", magnitud_nombre: "Temperatura", unidad: m.unidad, intervalo_meses: 12, metodo: `LMT-PG01-P01-${caso.it}`,
    revision: "Rev. 00", norma: "Norma PRUEBA", fecha_calibracion: "2026-11-24",
    instrumento: {
      item: "Termómetro PRUEBA", marca: "Marca PRUEBA", modelo: "Modelo PRUEBA", serie: "S-PRUEBA", idEspecial: "ID-PRUEBA", cap: "100 °C", res: "0,1",
      rango: "(0 a 100) °C", cliente: "Cliente PRUEBA", solicitante: "Solicitante PRUEBA", contacto: "Anexo PRUEBA", direccion: "Dirección PRUEBA",
      ot: "OT-PRUEBA-1", fechaOt: "2026-11-20", fechaRecepcion: "2026-11-20", lugar: "instalaciones", desviacion: "No",
    },
    ambiente: { temp: "20,1", tempU: "0,6", hum: "50", humU: "2,5", pres: "954,6", presU: "0,2" },
    patrones: [{ nombre: "Patrón PRUEBA", marca: "Marca", modelo: "M", serie: "P-1", n_certificado: "C-PRUEBA", vence: "2027-05-19", emisor: "IDIC", trazabilidad: "PRUEBA" }],
    ...extra,
  };
}

const firmaPrueba = (nombre: string, rol: string) => ({ accion: "FIRMA", rol, nombre, cargo: rol, pendiente: true });
export const CONTEXTO_CERTIFICADO_PRUEBA: ContextoCertificado = {
  departamento: "Departamento PRUEBA",
  metrologo: firmaPrueba("Metrólogo PRUEBA", "Metrólogo"),
  jefeLab: firmaPrueba("Jefe Lab PRUEBA", "Jefe LMT"),
  jefeDepto: firmaPrueba("Jefe Depto PRUEBA", "Jefe de Departamento"),
};

export const DEF_MET_CERTIFICADO: DefinicionFija = {
  clave: "SIS-MET-CERT",
  nombre: "Certificado de calibración (N hojas)",
  proceso: "Metrología · calibración",
  unidad: "LMT",
  entidad: "met_calibracion",
  estado: "presentacion",
  motivo:
    "El cálculo y las hojas de resultados (tablas propias de cada IT, paginadas según su alto, con observaciones y «Fin del certificado») siguen en el código y entran como el bloque {{hojas_resultados}}; la hoja 1 completa es editable.",
  variables: VARIABLES_MET_CERTIFICADO,
  cuerpoInicial: CUERPO_MET_CERTIFICADO,
  ejemplo: () => contextoCertificadoLmt(calibracionPrueba(), CONTEXTO_CERTIFICADO_PRUEBA),
  prueba: () => {
    const cal = calibracionPrueba();
    return { fijo: armarCertificado(cal, CONTEXTO_CERTIFICADO_PRUEBA).html, ctx: contextoCertificadoLmt(cal, CONTEXTO_CERTIFICADO_PRUEBA) };
  },
};
