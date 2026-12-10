/**
 * Plantilla del «Resumen / Acta de entrega de novedades» del lote SVM · SIS-SVM-ACTA.
 *
 * El cuerpo de formularios/bloques-formularios.ts (actaNovedades) escrito como
 * plantilla. La evaluación del lote por clase (AQL, Ac/Re, decisión) la sigue
 * calculando el código (formularios/hcp.ts): las novedades y las clases son
 * bloques. El acta se sella al emitirla: la plantilla se aplica solo a las
 * que se emitan desde ahora.
 */
import { escapeHtml } from "../../plantilla-render/html.util";
import { actaNovedades } from "../../formularios/bloques-formularios";
import type { LoteSvm, Novedad } from "../../formularios/hcp";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export interface DatosActaSvm {
  ot: string;
  cliente: string | null;
  plantilla: string;
  fecha: string;
  lote: LoteSvm;
  novedades: Novedad[];
  emitidaPor: string | null;
}

export const CUERPO_SVM_ACTA = `
<div class="membrete"><div class="escudo">IDIC</div><div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
<span>Ejército de Chile &middot; Departamento Sistemas de Armas &middot; Sección Vehículos Militares</span></div>
<div class="doc"><b>Acta de novedades · OT {{ot.codigo}}</b><span>LVM-PG01-P02-IT02</span></div></div>
<h1>RESUMEN / ACTA DE ENTREGA DE NOVEDADES</h1>
<table class="meta"><tr><th>Orden de Trabajo</th><td>{{ot.codigo}}</td><th>Fecha</th><td>{{acta.fecha}}</td></tr>
<tr><th>Cliente</th><td>{{ot.cliente}}</td><th>HCP</th><td>{{acta.hcp}}</td></tr>
<tr><th>Tamaño del lote</th><td>{{lote.tamano}}</td><th>Vehículos inspeccionados</th><td>{{lote.inspeccionados}} de {{lote.muestra}}</td></tr></table>
<h2>Novedades por vehículo</h2>
<table class="rep"><thead><tr><th>Vehículo</th><th>Ítem</th><th>Clase</th><th>Descripción</th><th>Acción del proveedor</th></tr></thead><tbody>{{filas_novedades}}</tbody></table>
<h2>Evaluación del lote por clase de defecto</h2><ul>{{clases_lote}}</ul>
<p><b>Veredicto del lote: {{lote.veredicto}}.</b> Regla por confirmar con el IDIC (AQL y Ac/Re por clase, EP-05 P15).</p>
<div class="firmas"><div class="firma"><span class="linea"></span>Analista SVM</div><div class="firma"><span class="linea"></span>Analista SVM</div><div class="firma"><span class="linea"></span>Jefe de Comisión Inspectora</div></div>`;

export const VARIABLES_SVM_ACTA: VariableFija[] = [
  { clave: "ot.codigo", descripcion: "Código de la OT" },
  { clave: "ot.cliente", descripcion: "Cliente de la OT («—» si falta)" },
  { clave: "acta.fecha", descripcion: "Fecha y hora de emisión del acta" },
  { clave: "acta.hcp", descripcion: "Hoja de control del protocolo (HCP) usada" },
  { clave: "acta.emitida_por", descripcion: "Quien emite el acta" },
  { clave: "lote.tamano", descripcion: "Tamaño del lote" },
  { clave: "lote.muestra", descripcion: "Vehículos que se deben inspeccionar (n)" },
  { clave: "lote.inspeccionados", descripcion: "Vehículos inspeccionados" },
  { clave: "lote.veredicto", descripcion: "Veredicto del lote: CUMPLE, NO CUMPLE o PENDIENTE" },
  { clave: "lote.regla", descripcion: "Regla aplicada al lote (texto del cálculo)" },
  { clave: "lote.con_novedades", descripcion: "Verdadero si hay novedades (para {{#si}})" },
  { clave: "filas_novedades", descripcion: "Filas de las novedades por vehículo (o el aviso de que no hay)", bloque: true },
  { clave: "clases_lote", descripcion: "Evaluación por clase de defecto (elementos de lista)", bloque: true },
];

const GUION = "-.-";
const td = (v: unknown) => `<td>${v === null || v === undefined || v === "" ? GUION : escapeHtml(v)}</td>`;

export function contextoSvmActa(p: DatosActaSvm): ContextoFijo {
  const filas = p.novedades.length
    ? p.novedades
        .map((x) => "<tr>" + td(`Nº ${x.vehiculo}${x.chasis ? ` · ${x.chasis}` : ""}`) + td(x.item) + td(x.clase) + td(x.descripcion) + td(x.accionProveedor) + "</tr>")
        .join("")
    : `<tr><td colspan="5" class="vacio">Sin novedades: todos los ítems inspeccionados están conformes.</td></tr>`;
  const clases = p.lote.clases
    .map((c) => `<li>Clase ${escapeHtml(c.clase)} (AQL ${escapeHtml(c.aql)}): ${c.vehiculosConNc} vehículo(s) con N/C · Ac ${c.ac} / Re ${c.re} → ${c.decision === "acepta" ? "acepta" : "rechaza"}</li>`)
    .join("");
  const veredicto = p.lote.veredicto === "cumple" ? "CUMPLE" : p.lote.veredicto === "no_cumple" ? "NO CUMPLE" : "PENDIENTE";
  return {
    datos: {
      ot: { codigo: p.ot, cliente: p.cliente ?? "—" },
      acta: { fecha: p.fecha, hcp: p.plantilla, emitida_por: p.emitidaPor ?? "" },
      lote: {
        tamano: String(p.lote.tamanoLote),
        muestra: String(p.lote.muestra),
        inspeccionados: String(p.lote.inspeccionados),
        veredicto,
        regla: p.lote.regla ?? "",
        con_novedades: p.novedades.length > 0,
      },
    },
    bloques: { filas_novedades: filas, clases_lote: clases },
  };
}

export const SVM_ACTA_EJEMPLO: DatosActaSvm = {
  ot: "OT-PRUEBA-1",
  cliente: "Cliente PRUEBA",
  plantilla: "HCP PRUEBA",
  fecha: "01-12-2026 10:00",
  lote: {
    tamanoLote: 1200,
    muestra: 8,
    inspeccionados: 8,
    clases: [
      { clase: "A" as any, aql: "1,0", ac: 0, re: 1, vehiculosConNc: 0, decision: "acepta", texto: "" },
      { clase: "B" as any, aql: "2,5", ac: 0, re: 1, vehiculosConNc: 1, decision: "rechaza", texto: "" },
    ],
    veredicto: "no_cumple" as any,
    regla: "Regla PRUEBA",
    errores: [],
  },
  novedades: [{ vehiculo: 3, chasis: "CH-PRUEBA", item: "1.2 Luces", clase: "B" as any, descripcion: "Luz PRUEBA", accionProveedor: null }],
  emitidaPor: "Analista PRUEBA",
};

export const DEF_SVM_ACTA: DefinicionFija = {
  clave: "SIS-SVM-ACTA",
  nombre: "Resumen y acta de entrega de novedades",
  proceso: "SVM · vehículos",
  unidad: "SVM / LVM",
  entidad: "orden_trabajo",
  estado: "convertido",
  variables: VARIABLES_SVM_ACTA,
  cuerpoInicial: CUERPO_SVM_ACTA,
  ejemplo: () => contextoSvmActa(SVM_ACTA_EJEMPLO),
  prueba: () => ({ fijo: actaNovedades(SVM_ACTA_EJEMPLO), ctx: contextoSvmActa(SVM_ACTA_EJEMPLO) }),
};
