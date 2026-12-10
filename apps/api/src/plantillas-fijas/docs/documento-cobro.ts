/**
 * Plantilla del «Documento de cobro» (no tributario) · SIS-COBRO.
 *
 * El cuerpo de facturacion/documento-cobro.ts escrito como plantilla. Los
 * montos, el saldo, el tipo de DTE sugerido y las etiquetas los sigue
 * calculando el código; la plantilla decide textos y orden. Las filas del
 * detalle y de las referencias son bloques (el motor no tiene bucles).
 */
import { clp, esc, fechaCorta } from "../../cotizacion/cotizacion-documento";
import { cuerpoDocumentoCobroHtml } from "../../facturacion/documento-cobro";
import { esExenta, rutSii, separarCodigo, tipoDteDe } from "../../facturacion/exportacion-factura";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";
import {
  ESTADO_COBRO,
  ETQ_REF_COBRO,
  LEYENDA_NO_DTE,
  TIPO_SUGERIDO_COBRO,
  textoFormaPago,
  type DatosDocumentoCobro,
} from "../../facturacion/documento-cobro";

export const CUERPO_DOCUMENTO_COBRO = `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>{{emisor.nombre_membrete}}</b>
    <span>RUT {{emisor.rut}} &middot; {{emisor.giro}}</span>
  </div>
  <div class="doc">
    <b>{{factura.numero}}</b>
    <span>Documento de cobro</span>
  </div>
</div>

<h1>DOCUMENTO DE COBRO</h1>
<h2>No es un documento tributario electrónico</h2>
<p>Este documento informa el cobro de los servicios. La factura electrónica (DTE) la emite el sistema de facturación del IDIC{{#si factura.pendiente}}; el número de este documento es provisional hasta que se emita{{/si}}.</p>

<table class="meta">
  <tr><th>N° interno</th><td>{{factura.numero}}</td><th>Estado</th><td>{{factura.estado}}</td></tr>
  <tr><th>Fecha</th><td>{{factura.fecha}}</td><th>Forma de pago</th><td>{{factura.forma_pago}}</td></tr>
  <tr><th>Tipo sugerido</th><td>{{factura.tipo_sugerido}}</td><th>Centro de costo</th><td>{{factura.centro_costo}}</td></tr>
</table>

<h2>Emisor</h2>
<table class="meta">
  <tr><th>Razón social</th><td>{{emisor.razon_social}}</td><th>RUT</th><td>{{emisor.rut}}</td></tr>
  <tr><th>Dirección</th><td>{{emisor.direccion}}</td><th>Comuna · ciudad</th><td>{{emisor.comuna_ciudad}}</td></tr>
</table>

<h2>Cliente</h2>
<table class="meta">
  <tr><th>Razón social</th><td>{{cliente.razon_social}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Giro</th><td>{{cliente.giro}}</td><th>Contacto</th><td>{{cliente.contacto}}</td></tr>
  <tr><th>Dirección</th><td>{{cliente.direccion}}</td><th>Comuna · ciudad</th><td>{{cliente.comuna_ciudad}}</td></tr>
</table>

<h2>Detalle</h2>
<table class="rep">
  <thead><tr><th>#</th><th>Código</th><th>Descripción</th><th class="num">Cantidad</th><th class="num">P. unitario</th><th class="num">Monto</th></tr></thead>
  <tbody>{{filas_detalle}}</tbody>
</table>

<h2>Totales</h2>
<table class="meta">
  <tr><th>{{totales.etiqueta_neto}}</th><td>{{totales.neto}}</td><th>{{totales.etiqueta_iva}}</th><td>{{totales.iva}}</td></tr>
  <tr><th>TOTAL</th><td>{{totales.total}}</td><th>Saldo por pagar</th><td>{{totales.saldo}}</td></tr>
</table>

{{#si factura.con_referencias}}<h2>Referencias</h2><table class="meta">{{filas_referencias}}</table>{{/si}}

<p class="nota">{{leyenda}}. Generado por el LIMS IDIC. Montos en {{moneda_texto}}.</p>`;

export const VARIABLES_DOCUMENTO_COBRO: VariableFija[] = [
  { clave: "factura.numero", descripcion: "N° interno del documento (provisional si la factura está pendiente)" },
  { clave: "factura.estado", descripcion: "Estado: Emitida, Pago parcial, Pagada, Anulada…" },
  { clave: "factura.fecha", descripcion: "Fecha de emisión (dd-mm-aaaa; «—» si está pendiente)" },
  { clave: "factura.pendiente", descripcion: "Verdadero si la factura aún no se emite (para {{#si}})" },
  { clave: "factura.forma_pago", descripcion: "Forma de pago con los días de crédito" },
  { clave: "factura.tipo_sugerido", descripcion: "Tipo de DTE sugerido: Factura afecta (33), exenta (34), Boleta…" },
  { clave: "factura.centro_costo", descripcion: "Centro de costo «código · nombre» («—» si no tiene)" },
  { clave: "factura.con_referencias", descripcion: "Verdadero si hay referencias (OT, cotización, OC…) (para {{#si}})" },
  { clave: "emisor.nombre_membrete", descripcion: "Razón social del IDIC para el membrete" },
  { clave: "emisor.razon_social", descripcion: "Razón social del emisor" },
  { clave: "emisor.rut", descripcion: "RUT del emisor" },
  { clave: "emisor.giro", descripcion: "Giro del emisor" },
  { clave: "emisor.direccion", descripcion: "Dirección del emisor" },
  { clave: "emisor.comuna_ciudad", descripcion: "Comuna y ciudad del emisor" },
  { clave: "cliente.razon_social", descripcion: "Razón social del cliente" },
  { clave: "cliente.rut", descripcion: "RUT del cliente" },
  { clave: "cliente.giro", descripcion: "Giro del cliente" },
  { clave: "cliente.contacto", descripcion: "Contacto y correo del cliente" },
  { clave: "cliente.direccion", descripcion: "Dirección del cliente" },
  { clave: "cliente.comuna_ciudad", descripcion: "Comuna y ciudad del cliente" },
  { clave: "totales.etiqueta_neto", descripcion: "«Neto» o «Exento»" },
  { clave: "totales.neto", descripcion: "Neto (o exento) con su moneda" },
  { clave: "totales.etiqueta_iva", descripcion: "«IVA 19 %» o «IVA (exenta)»" },
  { clave: "totales.iva", descripcion: "Monto del IVA con su moneda" },
  { clave: "totales.total", descripcion: "TOTAL con su moneda" },
  { clave: "totales.saldo", descripcion: "Saldo por pagar (total menos pagos y notas de crédito)" },
  { clave: "moneda_texto", descripcion: "«pesos chilenos (CLP)» o la moneda extranjera" },
  { clave: "leyenda", descripcion: "Leyenda «Documento de cobro · no es un documento tributario electrónico»" },
  { clave: "filas_detalle", descripcion: "Filas del detalle: #, código, descripción, cantidad, P. unitario, monto", bloque: true },
  { clave: "filas_referencias", descripcion: "Filas de las referencias (tipo, folio, fecha)", bloque: true },
];

/** dd-mm-aaaa de una fecha de calendario «YYYY-MM-DD» (sin moverla de día). */
const dia = (f: string | null | undefined) => (f ? fechaCorta(new Date(`${String(f).slice(0, 10)}T00:00:00.000Z`)) : "—");

/** Contexto de la plantilla con los mismos cálculos que el formato fijo. */
export function contextoDocumentoCobro(d: DatosDocumentoCobro): ContextoFijo {
  const f = d.factura;
  const r: any = d.receptor ?? {};
  const e = d.emisor;
  const exenta = esExenta(f);
  const usd = String(f.moneda ?? "CLP").toUpperCase() !== "CLP";
  const monto = (v: unknown) => (usd ? `${esc(f.moneda)} ${Number(v ?? 0).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : clp(v));
  const filas = d.lineas
    .map((l, i) => {
      const { codigo, nombre } = separarCodigo(l.descripcion);
      return `<tr><td class="num">${i + 1}</td><td>${esc(codigo ?? "—")}</td><td>${esc(nombre)}</td><td class="num">${esc(Number(l.cantidad).toLocaleString("es-CL"))}</td><td class="num">${monto(l.precioUnitario)}</td><td class="num">${monto(l.subtotal)}</td></tr>`;
    })
    .join("");
  const refs = d.referencias.filter((x) => String(x.folio ?? "").trim());
  const saldo = f.estado === "anulada" ? 0 : Number(f.total) - d.pagado - d.notasCredito;
  const pendiente = f.estado === "pendiente";
  const rutE = rutSii(e.rut) ?? e.rut ?? "—";
  const rutR = rutSii(r.rut) ?? r.rut ?? "—";
  // Los montos ya vienen como texto con su moneda (el motor escapa: «US$» y «$» no se alteran).
  const txt = (h: string) => h.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  return {
    datos: {
      factura: {
        numero: f.numero,
        estado: ESTADO_COBRO[f.estado] ?? f.estado,
        fecha: pendiente ? "—" : dia(f.fechaEmision),
        pendiente,
        forma_pago: textoFormaPago(d.formaPago, r.diasCredito),
        tipo_sugerido: TIPO_SUGERIDO_COBRO[tipoDteDe(exenta, f.tipoDocumento)] ?? "",
        centro_costo: d.centroCosto ? `${d.centroCosto.codigo} · ${d.centroCosto.nombre}` : "—",
        con_referencias: refs.length > 0,
      },
      emisor: {
        nombre_membrete: e.razonSocial || "INSTITUTO DE INVESTIGACIONES Y CONTROL",
        razon_social: e.razonSocial ?? "—",
        rut: rutE,
        giro: e.giro ?? "",
        direccion: e.direccion ?? "—",
        comuna_ciudad: [e.comuna, e.ciudad].filter(Boolean).join(" · ") || "—",
      },
      cliente: {
        razon_social: r.razonSocial ?? "—",
        rut: rutR,
        giro: r.giro ?? "—",
        contacto: [r.contactoNombre, r.contactoCorreo].filter(Boolean).join(" · ") || "—",
        direccion: r.direccion ?? "—",
        comuna_ciudad: [r.comuna, r.ciudad].filter(Boolean).join(" · ") || "—",
      },
      totales: {
        etiqueta_neto: exenta ? "Exento" : "Neto",
        neto: txt(monto(f.neto)),
        etiqueta_iva: `IVA ${exenta ? "(exenta)" : `${Number(f.ivaPct).toLocaleString("es-CL")} %`}`,
        iva: txt(monto(f.ivaMonto)),
        total: txt(monto(f.total)),
        saldo: txt(monto(Math.max(0, saldo))),
      },
      moneda_texto: usd ? String(f.moneda ?? "") : "pesos chilenos (CLP)",
      leyenda: LEYENDA_NO_DTE,
    },
    bloques: {
      filas_detalle: filas || '<tr><td class="vacio" colspan="6">Sin líneas de detalle.</td></tr>',
      filas_referencias: refs.map((x) => `<tr><th>${esc(ETQ_REF_COBRO[x.tipo] ?? x.tipo)}</th><td>${esc(x.folio)}</td><th>Fecha</th><td>${dia(x.fecha)}</td></tr>`).join(""),
    },
  };
}

/** Datos PRUEBA para comprobar una versión antes de aprobarla. */
export const DOCUMENTO_COBRO_EJEMPLO: DatosDocumentoCobro = {
  factura: {
    numero: "DC-PRUEBA-0001",
    estado: "emitida",
    fechaEmision: "2026-12-01",
    moneda: "CLP",
    neto: 100000,
    ivaPct: 19,
    ivaMonto: 19000,
    total: 119000,
    tipoDocumento: null,
    exenta: false,
  } as any,
  lineas: [{ descripcion: "PRUEBA-01 · Ensayo PRUEBA", cantidad: 1, precioUnitario: 100000, subtotal: 100000 } as any],
  emisor: { razonSocial: "Instituto PRUEBA", rut: "11.111.111-1", giro: "Giro PRUEBA", direccion: "Dirección PRUEBA", comuna: "Comuna PRUEBA", ciudad: "Santiago" } as any,
  receptor: { razonSocial: "Cliente PRUEBA", rut: "22.222.222-2", giro: "Giro PRUEBA", direccion: "Calle PRUEBA 123", comuna: "Comuna", ciudad: "Santiago", diasCredito: 30 } as any,
  formaPago: { codigo: "transferencia", etiqueta: "Transferencia" },
  referencias: [{ tipo: "OT", folio: "OT-PRUEBA-1", fecha: "2026-11-20" } as any],
  centroCosto: { codigo: "CC-PRUEBA", nombre: "Centro PRUEBA" },
  pagado: 0,
  notasCredito: 0,
};

export const DEF_DOCUMENTO_COBRO: DefinicionFija = {
  clave: "SIS-COBRO",
  nombre: "Documento de cobro (no tributario)",
  proceso: "Facturación",
  unidad: "DCO",
  entidad: "factura",
  estado: "convertido",
  variables: VARIABLES_DOCUMENTO_COBRO,
  cuerpoInicial: CUERPO_DOCUMENTO_COBRO,
  ejemplo: () => contextoDocumentoCobro(DOCUMENTO_COBRO_EJEMPLO),
  prueba: () => ({ fijo: cuerpoDocumentoCobroHtml(DOCUMENTO_COBRO_EJEMPLO), ctx: contextoDocumentoCobro(DOCUMENTO_COBRO_EJEMPLO) }),
};
