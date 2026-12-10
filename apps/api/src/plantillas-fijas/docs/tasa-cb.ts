/**
 * Plantilla de la «Comunicación Breve (CB) de la tasa 1,5 %» · SIS-TASA-CB.
 *
 * El cuerpo de bpch/internacion/documentos-tasa.ts (cuerpoComunicacionBreve)
 * escrito como plantilla. El cálculo de la tasa, el reparto por centro de
 * costo y las filas condicionales del cálculo siguen en el código (bloques);
 * la plantilla decide textos, tablas de datos y orden. El cargo de la firma
 * sigue siendo un parámetro del sistema (categoría tasa_carta) y llega como
 * variable.
 */
import { clp } from "../../cotizacion/cotizacion-documento";
import { porcentajeChile } from "../../common/numero-chile";
import {
  cuerpoComunicacionBreve,
  diaTasa,
  filasCalculoTasa,
  filasCertificadosTasa,
  filasRepartoTasa,
  tcTasa,
  usdTasa,
  type DatosDocumentosTasa,
} from "../../bpch/internacion/documentos-tasa";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

const MEMBRETE = (titulo: string) => `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Banco de Pruebas de Chile &middot; Departamento Comercial</span>
  </div>
  <div class="doc">
    <b>{{ot.codigo}}</b>
    <span>${titulo}</span>
  </div>
</div>`;

const FIRMA = `
<p>Saluda a Ud.</p>
<div class="firmas"><div class="firma"><span class="linea"></span>{{firma.cargo}}</div></div>`;

export const CUERPO_TASA_CB = `${MEMBRETE("Comunicación Breve")}

<h1>COMUNICACIÓN BREVE</h1>

<table class="meta">
  <tr><th>Nº control DTCG</th><td>{{ot.codigo}}</td><th>Fecha</th><td>{{documento.fecha}}</td></tr>
</table>
<p>Adjunto se remite cálculo de tasa {{tasa.porcentaje}} para efectos de facturación correspondiente a O/T Nº {{ot.codigo}}.</p>

<table class="meta">
  <tr><th>Empresa</th><td>{{cliente.razon_social}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Dirección</th><td>{{cliente.direccion}}</td><th>Comuna</th><td>{{cliente.comuna}}</td></tr>
  <tr><th>Teléfono</th><td>{{cliente.telefono}}</td><th>Correo</th><td>{{cliente.email}}</td></tr>
  <tr><th>Resolución</th><td>{{internacion.resolucion_numero}}</td><th>Internación</th><td>{{internacion.numero}}</td></tr>
  <tr><th>Agencia de aduana</th><td>{{calculo.agencia_aduana}}</td><th>Declaración de Ingreso</th><td>{{calculo.din_numero}}</td></tr>
  <tr><th>Monto CIF</th><td>{{calculo.cif_usd}}</td><th>Tipo de cambio US$</th><td>{{calculo.tipo_cambio}}</td></tr>
</table>

<h2>Cálculo de la tasa (en pesos)</h2>
<table class="rep">
  <thead><tr><th>Letra</th><th>Concepto</th><th>Detalle</th><th class="num">Monto</th></tr></thead>
  <tbody>{{filas_calculo}}</tbody>
</table>
<p>Fecha de recepción de documentos SDBPCH: {{calculo.fecha_recepcion_sdbpch}}.</p>

<h2>Certificados de control asociados a la resolución</h2>
<table class="rep">
  <thead><tr><th>Nº certificado</th><th>Condición</th></tr></thead>
  <tbody>{{filas_certificados}}</tbody>
</table>
<p>Total de certificados: {{certificados.total}}.</p>

<h2>Cargar a centro de costo</h2>
<table class="rep">
  <thead><tr><th>Centro de costo</th><th class="num">%</th><th class="num">Monto</th></tr></thead>
  <tbody>{{filas_reparto}}<tr><td><b>Total</b></td><td></td><td class="num"><b>{{reparto.total}}</b></td></tr></tbody>
</table>
${FIRMA}
<p class="nota">Copia Depto. Comercial.</p>`;

export const CUERPO_TASA_CARTA = `${MEMBRETE("Carta al cliente · tasa de internación")}

<h1>DEPARTAMENTO COMERCIAL</h1>

<table class="meta">
  <tr><th>Empresa</th><td>{{cliente.razon_social}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Planta</th><td>{{cliente.planta}}</td><th>Correo</th><td>{{cliente.email}}</td></tr>
  <tr><th>De</th><td>Banco de Pruebas de Chile</td><th>Fecha</th><td>{{documento.fecha}}</td></tr>
  <tr><th>IDIC.BPCH.DTCG Nº</th><td>{{ot.codigo}}</td><th>Referencia</th><td>{{textos.referencia}}</td></tr>
</table>

{{parrafos_numerados}}

<table class="meta">
  <tr><th>Nº doc./resolución</th><td>{{internacion.resolucion_numero}}</td></tr>
  <tr><th>Fecha documento</th><td>{{internacion.resolucion_fecha}}</td></tr>
  <tr><th>Monto a cancelar</th><td><b>{{tasa.monto}}</b></td></tr>
</table>
${FIRMA}`;

/** Variables comunes de la CB y de la carta. */
const COMUNES: VariableFija[] = [
  { clave: "ot.codigo", descripcion: "Nº de la OT (es el Nº de control DTCG)" },
  { clave: "documento.fecha", descripcion: "Fecha del documento (dd-mm-aaaa)" },
  { clave: "cliente.razon_social", descripcion: "Razón social del cliente («—» si falta)" },
  { clave: "cliente.rut", descripcion: "RUT del cliente («—» si falta)" },
  { clave: "cliente.direccion", descripcion: "Dirección del cliente («—» si falta)" },
  { clave: "cliente.comuna", descripcion: "Comuna del cliente («—» si falta)" },
  { clave: "cliente.planta", descripcion: "Dirección y comuna juntas («—» si faltan)" },
  { clave: "cliente.telefono", descripcion: "Teléfono del cliente («—» si falta)" },
  { clave: "cliente.email", descripcion: "Correo del cliente («—» si falta)" },
  { clave: "internacion.numero", descripcion: "Nº de la internación" },
  { clave: "internacion.resolucion_numero", descripcion: "Nº de la resolución DGMN" },
  { clave: "internacion.resolucion_fecha", descripcion: "Fecha de la resolución (dd-mm-aaaa)" },
  { clave: "unidad.codigo", descripcion: "Código de la sucursal o unidad que atendió la internación" },
  { clave: "unidad.nombre", descripcion: "Nombre de la sucursal o unidad que atendió la internación" },
  { clave: "tasa.porcentaje", descripcion: "Porcentaje de la tasa («1,5 %»)" },
  { clave: "tasa.monto", descripcion: "Total a cancelar de la tasa en pesos" },
  { clave: "calculo.cif_usd", descripcion: "Monto CIF declarado en US$" },
  { clave: "calculo.tipo_cambio", descripcion: "Tipo de cambio US$ usado" },
  { clave: "calculo.cif_clp", descripcion: "CIF en pesos" },
  { clave: "calculo.base_calculo", descripcion: "Total base de cálculo en pesos" },
  { clave: "calculo.porcentaje_afecto", descripcion: "% afecto de la base" },
  { clave: "calculo.base_afecta", descripcion: "Base afecta en pesos" },
  { clave: "calculo.agencia_aduana", descripcion: "Agencia de aduana («—» si falta)" },
  { clave: "calculo.din_numero", descripcion: "Nº de la Declaración de Ingreso («—» si falta)" },
  { clave: "calculo.fecha_recepcion_sdbpch", descripcion: "Fecha de recepción de documentos en la SDBPCH (dd-mm-aaaa)" },
  { clave: "certificados.total", descripcion: "Cantidad de certificados de control de la resolución" },
  { clave: "reparto.total", descripcion: "Total del reparto por centro de costo en pesos" },
  { clave: "textos.referencia", descripcion: "Referencia de la carta (Administración › Parámetros · tasa_carta; «—» si vacía)" },
  { clave: "textos.parrafo_1", descripcion: "Párrafo 1 de la carta (Parámetros · tasa_carta)" },
  { clave: "textos.parrafo_2", descripcion: "Párrafo 2 de la carta (Parámetros · tasa_carta)" },
  { clave: "textos.parrafo_3", descripcion: "Párrafo 3 de la carta (Parámetros · tasa_carta)" },
  { clave: "textos.parrafo_4", descripcion: "Párrafo 4 de la carta (Parámetros · tasa_carta)" },
  { clave: "firma.cargo", descripcion: "Cargo de quien firma (Parámetros · tasa_carta; por defecto Jefe Departamento Comercial)" },
];

export const VARIABLES_TASA_CB: VariableFija[] = [
  ...COMUNES,
  { clave: "filas_calculo", descripcion: "Filas del cálculo de la tasa (CIF, ad valorem, agencia, flete, base, % afecto y total)", bloque: true },
  { clave: "filas_certificados", descripcion: "Filas de los certificados de control (Nº y condición)", bloque: true },
  { clave: "filas_reparto", descripcion: "Filas del reparto por centro de costo (sin la fila del total)", bloque: true },
];

export const VARIABLES_TASA_CARTA: VariableFija[] = [
  ...COMUNES,
  { clave: "parrafos_numerados", descripcion: "Párrafos de la carta no vacíos, numerados «1.-», «2.-»…", bloque: true },
];

const raya = (v: string | null | undefined) => (String(v ?? "").trim() ? String(v) : "—");

/** Contexto común de la CB y de la carta, con los mismos cálculos que el formato fijo. */
export function contextoTasa(d: DatosDocumentosTasa): ContextoFijo {
  const c = d.calculo;
  const parrafos = d.textos.parrafos.map((p) => String(p ?? "").trim()).filter(Boolean);
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  return {
    datos: {
      ot: { codigo: d.otCodigo },
      documento: { fecha: diaTasa(d.fecha) },
      cliente: {
        razon_social: raya(d.cliente.razonSocial),
        rut: raya(d.cliente.rut),
        direccion: raya(d.cliente.direccion),
        comuna: raya(d.cliente.comuna),
        planta: raya([d.cliente.direccion, d.cliente.comuna].filter((x) => String(x ?? "").trim()).join(", ")),
        telefono: raya(d.cliente.telefono),
        email: raya(d.cliente.email),
      },
      internacion: { numero: raya(d.internacionNumero), resolucion_numero: raya(d.resolucionNumero), resolucion_fecha: diaTasa(d.resolucionFecha) },
      unidad: { codigo: d.unidad.codigo, nombre: d.unidad.nombre },
      tasa: { porcentaje: porcentajeChile(c.tasaPct), monto: clp(c.tasa) },
      calculo: {
        cif_usd: usdTasa(c.cifUsd),
        tipo_cambio: tcTasa(c.paridad),
        cif_clp: clp(c.cifClp),
        base_calculo: clp(c.baseCalculo),
        porcentaje_afecto: porcentajeChile(c.pctAfecto),
        base_afecta: clp(c.baseAfecta),
        agencia_aduana: raya(c.agenciaAduana),
        din_numero: raya(c.dinNumero),
        fecha_recepcion_sdbpch: diaTasa(c.fechaRecepcionSdbpch),
      },
      certificados: { total: String(d.certificados.length) },
      reparto: { total: clp(d.reparto.reduce((s, p) => s + p.monto, 0)) },
      textos: {
        referencia: raya(d.textos.referencia),
        parrafo_1: d.textos.parrafos[0] ?? "",
        parrafo_2: d.textos.parrafos[1] ?? "",
        parrafo_3: d.textos.parrafos[2] ?? "",
        parrafo_4: d.textos.parrafos[3] ?? "",
      },
      firma: { cargo: d.textos.firmaCargo },
    },
    bloques: {
      filas_calculo: filasCalculoTasa(d).join(""),
      filas_certificados: filasCertificadosTasa(d),
      filas_reparto: filasRepartoTasa(d),
      parrafos_numerados: parrafos.map((p, i) => `<p>${i + 1}.- ${esc(p)}</p>`).join("\n"),
    },
  };
}

/** Datos PRUEBA para comprobar una versión antes de aprobarla. */
export const TASA_EJEMPLO: DatosDocumentosTasa = {
  otCodigo: "OT-PRUEBA-0001",
  internacionNumero: "INT-PRUEBA-1",
  resolucionNumero: "RES-PRUEBA-1",
  resolucionFecha: "2026-11-02",
  fecha: "2026-12-01",
  cliente: { razonSocial: "Importadora PRUEBA", rut: "11.111.111-1", direccion: "Calle PRUEBA 123", comuna: "Comuna PRUEBA", telefono: "000000000", email: "prueba@ejemplo.invalid" },
  unidad: { codigo: "SUC-PRUEBA", nombre: "Sucursal PRUEBA" },
  calculo: {
    cifUsd: 10000, paridad: 950, cifClp: 9500000, adValoremUsd: 100, adValoremClp: 95000, fleteNacional: 100000,
    agenciaTotalFactura: 300000, agenciaIvaInternacion: 50000, agenciaNeto: 250000, otrosGastosCliente: 20000,
    baseCalculo: 9965000, pctAfecto: 100, baseAfecta: 9965000, tasaPct: 1.5, tasa: 149475,
    dinNumero: "DIN-PRUEBA", facturaAgenciaNumero: "1", facturaAgenciaEmisor: "Agencia PRUEBA",
    facturaTransporteNumero: "2", facturaTransporteEmisor: "Transporte PRUEBA", fechaRecepcionSdbpch: "2026-11-10", agenciaAduana: "Agencia PRUEBA",
  },
  reparto: [
    { codigo: "sucursal", etiqueta: "Sucursal", pct: 85, monto: 127054 },
    { codigo: "dtcg", etiqueta: "DTCG PRUEBA", pct: 10, monto: 14948 },
    { codigo: "sdbpch", etiqueta: "SDBPCH PRUEBA", pct: 5, monto: 7473 },
  ],
  certificados: [{ numero: "CC-PRUEBA-1", condicion: "CUMPLE" }],
  textos: { referencia: "Referencia PRUEBA", parrafos: ["Párrafo PRUEBA uno.", "Párrafo PRUEBA dos.", "", "Párrafo PRUEBA cuatro."], firmaCargo: "Jefe Departamento Comercial" },
};

export const DEF_TASA_CB: DefinicionFija = {
  clave: "SIS-TASA-CB",
  nombre: "Comunicación breve (CB) de la tasa 1,5 %",
  proceso: "BPCH · internación (tasa 1,5 %)",
  unidad: "SDBPCH / Sucursales",
  entidad: "bpch_internacion",
  estado: "presentacion",
  motivo: "El cálculo de la tasa, sus filas condicionales y el reparto por centro de costo siguen en el código (bloques filas_calculo, filas_certificados y filas_reparto); la plantilla da forma al resto.",
  variables: VARIABLES_TASA_CB,
  cuerpoInicial: CUERPO_TASA_CB,
  ejemplo: () => contextoTasa(TASA_EJEMPLO),
  prueba: () => ({ fijo: cuerpoComunicacionBreve(TASA_EJEMPLO), ctx: contextoTasa(TASA_EJEMPLO) }),
};
