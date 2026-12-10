/**
 * Plantilla de la «Solicitud de adquisición» (IDIC-PG06-IT02-FORM01 Rev02) · SIS-ADQ-SOLICITUD.
 *
 * El cuerpo de solicitud-adquisicion/reglas-adquisicion.ts (htmlSolicitud)
 * escrito como plantilla. Los totales (subtotal, IVA, total) los calcula el
 * código; las filas de los ítems son un bloque.
 */
import { escapeHtml } from "../../plantilla-render/html.util";
import { htmlSolicitud, totales, type VistaSolicitud } from "../../solicitud-adquisicion/reglas-adquisicion";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export const CUERPO_ADQ_SOLICITUD = `
<div class="membrete"><div class="escudo">IDIC</div><div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile</span></div>
<div class="doc"><b>IDIC-PG06-IT02-FORM01</b><span>Revisión 02 · Emisión 02/01/2026</span></div></div>
<h1>SOLICITUD DE ADQUISICIÓN DE BIENES Y/O SERVICIOS</h1>
<table class="meta"><tr><th>USO EXCLUSIVO SAB · Nº (registro interno Sección Abastecimiento)</th><td>{{sab.numero}}</td>
<th>Fecha</th><td>{{sab.fecha}}</td></tr></table>
<h2>Datos del solicitante</h2>
<table class="meta"><tr><th>Nombre y centro de costo del solicitante</th><td>{{solicitud.centro_costo}}</td>
<th>Fecha (D/M/A)</th><td>{{solicitud.fecha}}</td></tr>
<tr><th>Nº registro (interno centro de costo solicitante)</th><td>{{solicitud.numero}}</td>
<th>Nombre del usuario solicitante</th><td>{{solicitud.solicitante}}</td></tr>
<tr><th>Compra con delegación de atribuciones</th><td>{{solicitud.delegacion}}</td>
<th>OT relacionada</th><td>{{solicitud.ot}}</td></tr></table>
<table class="rep"><thead><tr><th class="num">ID</th><th class="num">Cantidad a adquirir</th>
<th>Características detalladas del bien o servicio requerido (cantidad de unidades, envases, unidad de medida)</th>
<th>Uso y aprobación exclusiva del Depto. de Finanzas (clasificación · Subt. · Ítem · Asig. · Denominación)</th>
<th class="num">Valor unitario</th><th class="num">Valor total</th></tr></thead><tbody>{{filas_items}}
<tr><td></td><td></td><td></td><td></td><th class="num">SUB-TOTAL</th><td class="num">{{totales.subtotal}}</td></tr>
<tr><td></td><td></td><td></td><td></td><th class="num">19% IVA</th><td class="num">{{totales.iva}}</td></tr>
<tr><td></td><td></td><td></td><td></td><th class="num">TOTAL (valor referencial)</th><td class="num">{{totales.total}}</td></tr>
</tbody></table>
<p class="nota">(Indicar valor de referencia final, impuestos incluidos, del bien a adquirir.){{#si totales.sin_valor}} Hay ítems sin valor estimado.{{/si}}</p>
<h2>Objetivo de la adquisición</h2>
<p>{{solicitud.objetivo}}</p>
<table class="meta"><tr><th>Nº registro (interno Sección Finanzas) · Firma y timbre Jefe de Presupuesto</th><td></td></tr>
<tr><th>Monto asignado al ítem · Gastado incluyendo esta adquisición · Saldo disponible</th><td></td></tr></table>
{{#si oc.numero}}<h2>Orden de compra (registrada por SAB)</h2><table class="meta"><tr><th>Nº O/C</th><td>{{oc.numero}}</td><th>Fecha</th><td>{{oc.fecha}}</td></tr><tr><th>Proveedor</th><td>{{oc.proveedor}}</td><th>Estado</th><td>{{oc.estado}}</td></tr></table>{{/si}}
<div class="firmas"><div class="firma"><span class="linea"></span>{{firmas.vb}}</div><div class="firma"><span class="linea"></span>Responsable cuenta centralizada</div><div class="firma"><span class="linea"></span>{{firmas.sab}}</div></div>
<div class="firmas"><div class="firma"><span class="linea"></span>Jefe Departamento Finanzas</div><div class="firma"><span class="linea"></span>Subdirector del IDIC</div><div class="firma"><span class="linea"></span>V°B° Director del IDIC</div></div>
<p class="nota">Nota 1) Todas las solicitudes superiores a 800 UTM que se tramiten por Licitación Pública o superiores a 300 UTM que se tramiten por trato directo deben incluir el oficio conductor por «Solicitud de Delegación» y la proposición de oficio por «Delegación de Atribuciones», con su «Certificado de Fondos» del Departamento de Finanzas.</p>
<p class="nota">Nota 2) Este documento lo realiza directamente el usuario solicitante con visación del Asesor Jurídico y debe incluir en su distribución al Departamento de Finanzas y a la Sección de Abastecimiento.</p>
<p class="nota">El V°B° de la jefatura y la recepción en Abastecimiento quedan registrados en el LIMS. Las firmas de Finanzas y Dirección y la emisión de la O/C siguen en los sistemas de SAB y Finanzas.</p>`;

export const VARIABLES_ADQ_SOLICITUD: VariableFija[] = [
  { clave: "solicitud.numero", descripcion: "Nº de registro de la solicitud («(se asigna al enviar)» en borrador)" },
  { clave: "solicitud.fecha", descripcion: "Fecha de la solicitud (dd/mm/aaaa)" },
  { clave: "solicitud.estado", descripcion: "Estado de la solicitud (borrador, enviada, visada…)" },
  { clave: "solicitud.centro_costo", descripcion: "Nombre y centro de costo del solicitante" },
  { clave: "solicitud.solicitante", descripcion: "Nombre y cargo del usuario solicitante" },
  { clave: "solicitud.delegacion", descripcion: "Compra con delegación de atribuciones: «SÍ (X)» o «NO (X)»" },
  { clave: "solicitud.con_delegacion", descripcion: "Verdadero si es con delegación de atribuciones (para {{#si}})" },
  { clave: "solicitud.ot", descripcion: "OT relacionada («—» si no tiene)" },
  { clave: "solicitud.objetivo", descripcion: "Objetivo de la adquisición" },
  { clave: "solicitud.aplica_iva", descripcion: "Verdadero si se suma IVA (para {{#si}})" },
  { clave: "totales.subtotal", descripcion: "Subtotal en pesos" },
  { clave: "totales.iva", descripcion: "IVA 19 % en pesos (vacío si no aplica)" },
  { clave: "totales.total", descripcion: "Total referencial en pesos" },
  { clave: "totales.sin_valor", descripcion: "Verdadero si hay ítems sin valor estimado (para {{#si}})" },
  { clave: "sab.numero", descripcion: "Nº de registro interno de la Sección Abastecimiento" },
  { clave: "sab.fecha", descripcion: "Fecha de recepción en Abastecimiento" },
  { clave: "oc.numero", descripcion: "Nº de la orden de compra (vacío si no hay)" },
  { clave: "oc.fecha", descripcion: "Fecha de la orden de compra" },
  { clave: "oc.proveedor", descripcion: "Proveedor de la orden de compra" },
  { clave: "oc.estado", descripcion: "Estado de la orden de compra" },
  { clave: "firmas.vb", descripcion: "V°B° de la jefatura (nombre, cargo y fecha) o el rótulo de la firma" },
  { clave: "firmas.sab", descripcion: "Recepción en Abastecimiento (nombre y fecha) o el rótulo de la firma" },
  { clave: "filas_items", descripcion: "Filas de los ítems: ID, cantidad, características, Finanzas, valor unitario y total", bloque: true },
];

const pesos = (n: number | null) => (n == null ? "" : `$${n.toLocaleString("es-CL", { maximumFractionDigits: 0 })}`);
const ddmmaaaa = (iso: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};

export function contextoAdqSolicitud(v: VistaSolicitud): ContextoFijo {
  const t = totales(v.items, v.aplicaIva);
  const [a, m, d] = (v.fecha ?? "").split("-");
  const filas = v.items
    .map((it, i) => {
      const desc = [it.descripcion, it.unidadMedida ? `(${it.unidadMedida})` : "", it.vinculo ? `· ${it.vinculo}` : ""].filter(Boolean).join(" ");
      return `<tr><td class="num">${i + 1}</td><td class="num">${escapeHtml(String(it.cantidad).replace(".", ","))}</td><td>${escapeHtml(desc)}</td><td></td><td class="num">${escapeHtml(pesos(it.valorUnitario == null ? null : Math.round(Number(it.valorUnitario))))}</td><td class="num">${escapeHtml(pesos(t.lineas[i]))}</td></tr>`;
    })
    .join("");
  return {
    datos: {
      solicitud: {
        numero: v.numero ?? "(se asigna al enviar)",
        fecha: d && m && a ? `${d}/${m}/${a}` : "",
        estado: v.estado,
        centro_costo: v.centroCosto,
        solicitante: [v.solicitanteNombre, v.solicitanteCargo].filter(Boolean).join(" · "),
        delegacion: v.delegacionAtribuciones ? "SÍ (X)" : "NO (X)",
        con_delegacion: v.delegacionAtribuciones,
        ot: v.ot ?? "—",
        objetivo: v.objetivo,
        aplica_iva: v.aplicaIva,
      },
      totales: { subtotal: pesos(t.subtotal), iva: v.aplicaIva ? pesos(t.iva) : "", total: pesos(t.total), sin_valor: !!t.sinValor },
      sab: { numero: v.sab?.numero ?? "", fecha: v.sab?.fecha ?? "" },
      oc: v.oc
        ? { numero: v.oc.numero, fecha: ddmmaaaa(v.oc.fecha), proveedor: v.oc.proveedor, estado: v.oc.estado ?? "—" }
        : { numero: "", fecha: "", proveedor: "", estado: "" },
      firmas: {
        vb: v.vb ? `V°B° ${v.vb.nombre}${v.vb.cargo ? `, ${v.vb.cargo}` : ""} · ${v.vb.fecha}` : "Responsable del Depto./Sección solicitante",
        sab: v.sab?.nombre ? `Recibida por ${v.sab.nombre}${v.sab.fecha ? ` · ${v.sab.fecha}` : ""}` : "Jefe Sección Abastecimiento",
      },
    },
    bloques: { filas_items: filas },
  };
}

export const ADQ_SOLICITUD_EJEMPLO: VistaSolicitud = {
  numero: "SA-PRUEBA-0001",
  estado: "visada" as any,
  fecha: "2026-12-01",
  centroCosto: "CC PRUEBA · Laboratorio PRUEBA",
  solicitanteNombre: "Solicitante PRUEBA",
  solicitanteCargo: "Analista PRUEBA",
  delegacionAtribuciones: false,
  objetivo: "Objetivo PRUEBA de la adquisición.",
  aplicaIva: true,
  items: [
    { descripcion: "Reactivo PRUEBA", unidadMedida: "frasco 1 L", cantidad: 2, valorUnitario: 15000, vinculo: "consumible CON-PRUEBA" } as any,
    { descripcion: "Servicio PRUEBA", unidadMedida: null, cantidad: 1.5, valorUnitario: null } as any,
  ],
  ot: "OT-PRUEBA-1",
  vb: { nombre: "Jefe PRUEBA", cargo: "Jefe de sección", fecha: "01-12-2026 10:00" },
  sab: { numero: "SAB-PRUEBA-9", fecha: "02-12-2026", nombre: "Abastecimiento PRUEBA" },
  oc: { numero: "OC-PRUEBA-5", fecha: "2026-12-03", proveedor: "Proveedor PRUEBA", estado: null },
};

export const DEF_ADQ_SOLICITUD: DefinicionFija = {
  clave: "SIS-ADQ-SOLICITUD",
  nombre: "Solicitud de adquisición (IDIC-PG06-IT02-FORM01 Rev02)",
  proceso: "Adquisiciones",
  unidad: "Todas",
  entidad: "solicitud_adquisicion",
  estado: "convertido",
  variables: VARIABLES_ADQ_SOLICITUD,
  cuerpoInicial: CUERPO_ADQ_SOLICITUD,
  ejemplo: () => contextoAdqSolicitud(ADQ_SOLICITUD_EJEMPLO),
  prueba: () => ({ fijo: htmlSolicitud(ADQ_SOLICITUD_EJEMPLO), ctx: contextoAdqSolicitud(ADQ_SOLICITUD_EJEMPLO) }),
};
