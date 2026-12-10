/**
 * Plantilla del «Informe técnico de instrumento no calibrado» · SIS-MET-INF-NOCAL.
 *
 * El cuerpo que sellaba metrologia-documentos.controller.ts (cuerpoInforme),
 * escrito como plantilla. El formato fijo se conserva aquí como respaldo
 * (`cuerpoInformeNoCalibradoHtml`). Todo el texto sale de la plantilla; los
 * párrafos de motivo, hallazgos y recomendación son bloques (una línea = un
 * párrafo).
 */
import { ZONA_CHILE } from "../../common/fecha-chile";
import { solicitanteDeOt } from "../../metrologia/metrologia-ot.reglas";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const fechaHora = (x: any) => (x ? new Date(x).toLocaleString("es-CL", { timeZone: ZONA_CHILE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "");
const fechaOtTexto = (f: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(f ?? "")) ? String(f).split("-").reverse().join("-") : f);
const valor = (v: unknown) => (v == null || String(v).trim() === "" ? "--" : String(v));
const parrafos = (t: string) => String(t ?? "").split(/\r?\n/).filter((x) => x.trim()).map((x) => `<p>${esc(x)}</p>`).join("") || "<p>--</p>";

/** Formato fijo del código (el que se sellaba antes de las plantillas): respaldo sin versión vigente. */
export function cuerpoInformeNoCalibradoHtml(inf: any, it: any, ot: any): string {
  const fila = (l: string, v: unknown) => `<tr><th>${esc(l)}</th><td>${v == null || String(v).trim() === "" ? "--" : esc(v)}</td></tr>`;
  return `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL, IDIC</b><span>Ejército de Chile · Laboratorio de Metrología</span></div>
  <div class="doc"><b>${esc(inf.numero ?? "BORRADOR")}</b><span>Informe técnico</span></div>
</div>
<h1 class="compacta">INFORME TÉCNICO N° ${esc(inf.numero ?? "BORRADOR")}</h1>
<p class="linea-acred"><b>Instrumento no calibrable · ${esc(ot.laboratorioNombre ?? ot.laboratorio ?? "")}</b></p>
<table class="meta compacta"><tbody>
${fila("Orden de trabajo", ot.codigo)}${fila("Fecha de la OT", fechaOtTexto(ot.fechaOt))}${fila("Cliente", ot.cliente)}${fila("Solicitante", solicitanteDeOt(ot))}
${fila("Instrumento", it.descripcion)}${fila("Marca y modelo", [it.marca, it.modelo].filter(Boolean).join(" · "))}${fila("Número de serie", it.serie)}
${fila("Identificación especial", it.idEspecial)}${fila("Capacidad", it.capacidad)}${fila("Etiqueta de custodia", it.etiqueta)}
${fila("Recepción", fechaHora(it.recibidoAt))}${fila("Fecha de emisión", inf.emitido_at ? fechaHora(inf.emitido_at) : "Se fija al emitir")}
</tbody></table>
<h2 class="compacta">Motivo por el que no se calibra</h2>${parrafos(inf.motivo)}
<h2 class="compacta">Hallazgos</h2>${parrafos(inf.hallazgos)}
<h2 class="compacta">Recomendación</h2>${parrafos(inf.recomendacion)}
<div class="pie-hoja">
<table class="firmas-cert compacta"><tbody><tr>
<td><b>${esc(inf.elaborado_nombre ?? "")}</b><br>Metrólogo (elabora)<br>${inf.enviado_at ? `Firmado electrónicamente el ${esc(fechaHora(inf.enviado_at))}` : "Pendiente de firma"}</td>
<td><b>${esc(inf.emitido_nombre ?? "")}</b><br>${esc(inf.emitido_cargo ?? "Jefatura del laboratorio")} (emite)<br>${inf.emitido_at ? `Firmado electrónicamente el ${esc(fechaHora(inf.emitido_at))}` : "Pendiente de firma"}</td>
</tr></tbody></table>
<p class="fin"><b>Fin del informe técnico</b></p>
</div>`;
}

export const CUERPO_MET_INFORME_NO_CALIBRADO = `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL, IDIC</b><span>Ejército de Chile · Laboratorio de Metrología</span></div>
  <div class="doc"><b>{{informe.numero}}</b><span>Informe técnico</span></div>
</div>
<h1 class="compacta">INFORME TÉCNICO N° {{informe.numero}}</h1>
<p class="linea-acred"><b>Instrumento no calibrable · {{laboratorio.nombre}}</b></p>
<table class="meta compacta"><tbody>
<tr><th>Orden de trabajo</th><td>{{ot.codigo}}</td></tr><tr><th>Fecha de la OT</th><td>{{ot.fecha}}</td></tr><tr><th>Cliente</th><td>{{ot.cliente}}</td></tr><tr><th>Solicitante</th><td>{{ot.solicitante}}</td></tr>
<tr><th>Instrumento</th><td>{{instrumento.descripcion}}</td></tr><tr><th>Marca y modelo</th><td>{{instrumento.marca_modelo}}</td></tr><tr><th>Número de serie</th><td>{{instrumento.serie}}</td></tr>
<tr><th>Identificación especial</th><td>{{instrumento.id_especial}}</td></tr><tr><th>Capacidad</th><td>{{instrumento.capacidad}}</td></tr><tr><th>Etiqueta de custodia</th><td>{{instrumento.etiqueta}}</td></tr>
<tr><th>Recepción</th><td>{{instrumento.recepcion}}</td></tr><tr><th>Fecha de emisión</th><td>{{informe.fecha_emision}}</td></tr>
</tbody></table>
<h2 class="compacta">Motivo por el que no se calibra</h2>{{motivo_parrafos}}
<h2 class="compacta">Hallazgos</h2>{{hallazgos_parrafos}}
<h2 class="compacta">Recomendación</h2>{{recomendacion_parrafos}}
<div class="pie-hoja">
<table class="firmas-cert compacta"><tbody><tr>
<td><b>{{firmas.elabora_nombre}}</b><br>Metrólogo (elabora)<br>{{firmas.elabora_estado}}</td>
<td><b>{{firmas.emite_nombre}}</b><br>{{firmas.emite_cargo}} (emite)<br>{{firmas.emite_estado}}</td>
</tr></tbody></table>
<p class="fin"><b>Fin del informe técnico</b></p>
</div>`;

export const VARIABLES_MET_INFORME_NO_CALIBRADO: VariableFija[] = [
  { clave: "informe.numero", descripcion: "Número del informe (IT-NNNN; «BORRADOR» hasta emitir)" },
  { clave: "informe.fecha_emision", descripcion: "Fecha y hora de emisión («Se fija al emitir» antes)" },
  { clave: "informe.motivo", descripcion: "Motivo por el que no se calibra (texto plano)" },
  { clave: "informe.hallazgos", descripcion: "Hallazgos (texto plano)" },
  { clave: "informe.recomendacion", descripcion: "Recomendación (texto plano)" },
  { clave: "laboratorio.nombre", descripcion: "Nombre del laboratorio de la OT" },
  { clave: "laboratorio.codigo", descripcion: "Código del laboratorio de la OT" },
  { clave: "ot.codigo", descripcion: "Código de la OT («--» si falta)" },
  { clave: "ot.fecha", descripcion: "Fecha de la OT (dd-mm-aaaa)" },
  { clave: "ot.cliente", descripcion: "Cliente de la OT" },
  { clave: "ot.solicitante", descripcion: "Solicitante (o laboratorio solicitante)" },
  { clave: "instrumento.descripcion", descripcion: "Descripción del instrumento" },
  { clave: "instrumento.marca_modelo", descripcion: "Marca y modelo «marca · modelo»" },
  { clave: "instrumento.serie", descripcion: "Número de serie" },
  { clave: "instrumento.id_especial", descripcion: "Identificación especial" },
  { clave: "instrumento.capacidad", descripcion: "Capacidad" },
  { clave: "instrumento.etiqueta", descripcion: "Etiqueta de custodia" },
  { clave: "instrumento.recepcion", descripcion: "Fecha y hora de recepción" },
  { clave: "firmas.elabora_nombre", descripcion: "Metrólogo que elabora" },
  { clave: "firmas.elabora_estado", descripcion: "«Firmado electrónicamente el …» o «Pendiente de firma»" },
  { clave: "firmas.emite_nombre", descripcion: "Quien emite (jefatura del laboratorio)" },
  { clave: "firmas.emite_cargo", descripcion: "Cargo de quien emite («Jefatura del laboratorio» si no tiene)" },
  { clave: "firmas.emite_estado", descripcion: "«Firmado electrónicamente el …» o «Pendiente de firma»" },
  { clave: "motivo_parrafos", descripcion: "Motivo en párrafos («--» si está vacío)", bloque: true },
  { clave: "hallazgos_parrafos", descripcion: "Hallazgos en párrafos («--» si está vacío)", bloque: true },
  { clave: "recomendacion_parrafos", descripcion: "Recomendación en párrafos («--» si está vacía)", bloque: true },
];

/** Contexto con los mismos datos y formatos que el formato fijo. */
export function contextoInformeNoCalibrado(inf: any, it: any, ot: any): ContextoFijo {
  return {
    datos: {
      informe: {
        numero: inf.numero ?? "BORRADOR",
        fecha_emision: inf.emitido_at ? fechaHora(inf.emitido_at) : "Se fija al emitir",
        motivo: String(inf.motivo ?? ""),
        hallazgos: String(inf.hallazgos ?? ""),
        recomendacion: String(inf.recomendacion ?? ""),
      },
      laboratorio: { nombre: ot.laboratorioNombre ?? ot.laboratorio ?? "", codigo: ot.laboratorio ?? "" },
      ot: { codigo: valor(ot.codigo), fecha: valor(fechaOtTexto(ot.fechaOt)), cliente: valor(ot.cliente), solicitante: valor(solicitanteDeOt(ot)) },
      instrumento: {
        descripcion: valor(it.descripcion),
        marca_modelo: valor([it.marca, it.modelo].filter(Boolean).join(" · ")),
        serie: valor(it.serie),
        id_especial: valor(it.idEspecial),
        capacidad: valor(it.capacidad),
        etiqueta: valor(it.etiqueta),
        recepcion: valor(fechaHora(it.recibidoAt)),
      },
      firmas: {
        elabora_nombre: inf.elaborado_nombre ?? "",
        elabora_estado: inf.enviado_at ? `Firmado electrónicamente el ${fechaHora(inf.enviado_at)}` : "Pendiente de firma",
        emite_nombre: inf.emitido_nombre ?? "",
        emite_cargo: inf.emitido_cargo ?? "Jefatura del laboratorio",
        emite_estado: inf.emitido_at ? `Firmado electrónicamente el ${fechaHora(inf.emitido_at)}` : "Pendiente de firma",
      },
    },
    bloques: {
      motivo_parrafos: parrafos(inf.motivo),
      hallazgos_parrafos: parrafos(inf.hallazgos),
      recomendacion_parrafos: parrafos(inf.recomendacion),
    },
  };
}

/** Datos PRUEBA. */
export const INFORME_NO_CALIBRADO_EJEMPLO = {
  inf: {
    numero: "IT-PRUEBA-0001",
    motivo: "Instrumento PRUEBA con daño en el sensor.",
    hallazgos: "Hallazgo PRUEBA uno.\nHallazgo PRUEBA dos.",
    recomendacion: "Recomendación PRUEBA.",
    elaborado_nombre: "Metrólogo PRUEBA",
    enviado_at: "2026-12-01T13:00:00.000Z",
    emitido_nombre: "Jefatura PRUEBA",
    emitido_cargo: "Jefe Laboratorio PRUEBA",
    emitido_at: "2026-12-02T14:30:00.000Z",
  },
  it: { descripcion: "Manómetro PRUEBA", marca: "Marca PRUEBA", modelo: "M-1", serie: "S-PRUEBA", idEspecial: "", capacidad: "10 bar", etiqueta: "ET-PRUEBA", recibidoAt: "2026-11-20T12:00:00.000Z" },
  ot: { codigo: "OT-PRUEBA-1", fechaOt: "2026-11-20", cliente: "Cliente PRUEBA", solicitante: "Solicitante PRUEBA", laboratorio: "LMT", laboratorioNombre: "Laboratorio de Metrología PRUEBA" },
};

export const DEF_MET_INFORME_NO_CALIBRADO: DefinicionFija = {
  clave: "SIS-MET-INF-NOCAL",
  nombre: "Informe técnico de instrumento no calibrado",
  proceso: "Metrología · calibración",
  unidad: "LMT / LNF",
  entidad: "met_informe_tecnico",
  estado: "convertido",
  variables: VARIABLES_MET_INFORME_NO_CALIBRADO,
  cuerpoInicial: CUERPO_MET_INFORME_NO_CALIBRADO,
  ejemplo: () => contextoInformeNoCalibrado(INFORME_NO_CALIBRADO_EJEMPLO.inf, INFORME_NO_CALIBRADO_EJEMPLO.it, INFORME_NO_CALIBRADO_EJEMPLO.ot),
  prueba: () => {
    const { inf, it, ot } = INFORME_NO_CALIBRADO_EJEMPLO;
    return { fijo: cuerpoInformeNoCalibradoHtml(inf, it, ot), ctx: contextoInformeNoCalibrado(inf, it, ot) };
  },
};
