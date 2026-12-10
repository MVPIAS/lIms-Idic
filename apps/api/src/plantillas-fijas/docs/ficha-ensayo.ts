/**
 * Plantilla de la «Ficha de ensayo» (SIS-FICHA-ENSAYO): recursos del ensayo
 * por bloque, costo directo y estructura del precio.
 *
 * Los importes, subtotales y la estructura del precio los calcula el código
 * (comercial/ficha-ensayo.ts); aquí van ya formateados. Las cinco tablas de
 * recursos son un bloque (su número de filas varía); la estructura del precio
 * y las observaciones son texto editable con {{#si}}.
 */
import { clp, esc } from "../../cotizacion/cotizacion-documento";
import { fechaHoraChile } from "../../common/fecha-chile";
import { BLOQUES_FICHA, TITULO_BLOQUE, totalesFicha } from "../../comercial/ficha-ensayo";
import { htmlFichaEnsayo, type VistaFicha } from "../../comercial/ficha-ensayo.documento";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export const CUERPO_FICHA_ENSAYO = `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile &middot; Ficha de ensayo</span></div>
  <div class="doc"><b>{{ensayo.codigo}}</b><span>Ficha de ensayo</span></div>
</div>
<h1>FICHA DE ENSAYO</h1>
<table class="meta">
  <tr><th>Ensayo</th><td colspan="3">{{ensayo.codigo}} · {{ensayo.nombre}}</td></tr>
  <tr><th>Laboratorio</th><td>{{ensayo.laboratorio}}</td><th>Versión de la ficha</th><td>{{ficha.version}}</td></tr>
  <tr><th>Precio de la ficha</th><td>{{ensayo.precio}}</td><th>Lista de precios vigente</th><td>{{ensayo.precio_lista}}</td></tr>
  {{#si ficha.actualizada}}<tr><th>Actualizada</th><td colspan="3">{{ficha.actualizada}}</td></tr>{{/si}}
</table>
{{tablas_recursos}}
<h2>Costo directo y estructura del precio</h2>
{{#si precio.con_estructura}}<table class="meta">
  <tr><th>Costo directo</th><td>{{precio.costo_directo}}</td><th>Costo indirecto ({{precio.ci_pct}} %)</th><td>{{precio.costo_indirecto}}</td></tr>
  <tr><th>Costo total (Ejército)</th><td>{{precio.costo_total}}</td><th>Recargo ({{precio.recargo_pct}} %)</th><td>{{precio.recargo}}</td></tr>
  <tr><th>Neto particular</th><td>{{precio.neto}}</td><th>IVA ({{precio.iva_pct}} %)</th><td>{{precio.iva}}</td></tr>
</table>{{/si}}{{#si precio.sin_desglose}}<p>La ficha aún no tiene el desglose de recursos. El precio vigente sale de la lista de precios.</p>{{/si}}{{#si precio.incompleto}}<p>Costo directo incompleto ({{precio.costo_directo}} con los valores registrados): faltan valores unitarios. El precio vigente sale de la lista de precios.</p>{{/si}}
{{#si ficha.con_observaciones}}<h2>Observaciones</h2>{{parrafos_observaciones}}{{/si}}
<p class="nota">Documento interno generado por el sistema LIMS IDIC. Importe = cantidad × horas × valor unitario; valores en pesos chilenos (CLP), netos.</p>`;

export const VARIABLES_FICHA_ENSAYO: VariableFija[] = [
  { clave: "ensayo.codigo", descripcion: "Código del ensayo" },
  { clave: "ensayo.nombre", descripcion: "Nombre del ensayo" },
  { clave: "ensayo.laboratorio", descripcion: "Laboratorio del ensayo («—» si falta)" },
  { clave: "ensayo.precio", descripcion: "Precio de la ficha (CLP)" },
  { clave: "ensayo.precio_lista", descripcion: "Precio y lista de precios vigente («—» si no está en la lista)" },
  { clave: "ficha.version", descripcion: "Versión de la ficha («sin registrar» si nunca se guardó)" },
  { clave: "ficha.actualizada", descripcion: "Fecha y hora de la última actualización y quién la hizo (vacía si no tiene)" },
  { clave: "ficha.actualizada_por", descripcion: "Quien actualizó la ficha por última vez" },
  { clave: "ficha.vacia", descripcion: "Verdadero si la ficha no tiene recursos (para {{#si}})" },
  { clave: "ficha.con_observaciones", descripcion: "Verdadero si hay observaciones (para {{#si}})" },
  { clave: "precio.con_estructura", descripcion: "Verdadero si el costo directo está completo y hay estructura del precio (para {{#si}})" },
  { clave: "precio.sin_desglose", descripcion: "Verdadero si la ficha no tiene recursos (para {{#si}})" },
  { clave: "precio.incompleto", descripcion: "Verdadero si hay recursos sin valor unitario y no se puede armar la estructura (para {{#si}})" },
  { clave: "precio.costo_directo", descripcion: "Costo directo (CLP)" },
  { clave: "precio.costo_indirecto", descripcion: "Costo indirecto (CLP)" },
  { clave: "precio.costo_total", descripcion: "Costo total Ejército (CLP)" },
  { clave: "precio.recargo", descripcion: "Recargo particular (CLP)" },
  { clave: "precio.neto", descripcion: "Neto particular (CLP)" },
  { clave: "precio.iva", descripcion: "IVA (CLP)" },
  { clave: "precio.ci_pct", descripcion: "Porcentaje de costo indirecto" },
  { clave: "precio.recargo_pct", descripcion: "Porcentaje de recargo particular" },
  { clave: "precio.iva_pct", descripcion: "Porcentaje de IVA" },
  { clave: "tablas_recursos", descripcion: "Las cinco tablas de recursos (personal, equipos, vehículos, insumos, otros) con su subtotal", bloque: true },
  { clave: "parrafos_observaciones", descripcion: "Observaciones de la ficha, un párrafo por línea", bloque: true },
];

const num = (v: unknown, dec = 2) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("es-CL", { maximumFractionDigits: dec }));

export function contextoFichaEnsayo(f: VistaFicha): ContextoFijo {
  const tablas = BLOQUES_FICHA.map((b) => {
    const its = f.items.filter((it: any) => it.bloque === b);
    const filas = its.length
      ? its
          .map(
            (it: any) => `<tr><td>${esc(it.descripcion)}</td><td>${esc(it.categoria ?? "")}</td><td class="num">${num(it.cantidad, 3)}${it.unidad ? ` ${esc(it.unidad)}` : ""}</td>
              <td class="num">${num(it.horas)}</td><td class="num">${it.valorUnitario == null ? "—" : clp(it.valorUnitario)}</td><td class="num">${it.importe == null ? "—" : clp(it.importe)}</td></tr>`,
          )
          .join("")
      : `<tr><td class="vacio" colspan="6">Sin recursos registrados.</td></tr>`;
    const t = f.totales.porBloque[b];
    return `<h2>${esc(TITULO_BLOQUE[b])}</h2>
<table class="rep"><thead><tr><th>Recurso</th><th>Categoría / código</th><th class="num">Cantidad</th><th class="num">Horas</th><th class="num">Valor unitario</th><th class="num">Importe</th></tr></thead>
<tbody>${filas}</tbody>
<tfoot><tr><td colspan="5" class="num">Subtotal${t.sinValor ? ` (${t.sinValor} sin valor)` : ""}</td><td class="num">${clp(t.importe)}</td></tr></tfoot></table>`;
  }).join("\n");
  const est = f.totales.estructura;
  const obs = f.ficha.observaciones
    ? String(f.ficha.observaciones)
        .split(/\r?\n/)
        .filter((x) => x.trim())
        .map((x) => `<p>${esc(x.trim())}</p>`)
        .join("")
    : "";
  return {
    datos: {
      ensayo: {
        codigo: f.ensayo.codigo,
        nombre: f.ensayo.nombre,
        laboratorio: f.ensayo.familia?.nombre ?? "—",
        precio: clp(f.ensayo.precio),
        precio_lista: f.precioLista ? `${clp(f.precioLista.precio)} (${f.precioLista.lista})` : "—",
      },
      ficha: {
        version: String(f.ficha.version || "sin registrar"),
        actualizada: f.ficha.actualizadaAt ? `${fechaHoraChile(f.ficha.actualizadaAt)}${f.ficha.actualizadaPor ? ` · ${f.ficha.actualizadaPor}` : ""}` : "",
        actualizada_por: f.ficha.actualizadaPor ?? "",
        vacia: f.totales.vacia,
        con_observaciones: !!f.ficha.observaciones,
      },
      precio: {
        con_estructura: !!est,
        sin_desglose: !est && f.totales.vacia,
        incompleto: !est && !f.totales.vacia,
        costo_directo: clp(est ? est.costoDirecto : f.totales.costoDirecto),
        costo_indirecto: est ? clp(est.costoIndirecto) : "",
        costo_total: est ? clp(est.costoTotal) : "",
        recargo: est ? clp(est.recargo) : "",
        neto: est ? clp(est.neto) : "",
        iva: est ? clp(est.iva) : "",
        ci_pct: String(f.pct.ciPct),
        recargo_pct: String(f.pct.recargoPct),
        iva_pct: String(f.pct.ivaPct),
      },
    },
    bloques: { tablas_recursos: tablas, parrafos_observaciones: obs },
  };
}

const PCT_PRUEBA = { ciPct: 20, recargoPct: 30, ivaPct: 19 };
const ITEMS_PRUEBA = [
  { bloque: "personal", descripcion: "Analista PRUEBA", categoria: "HH", cantidad: 1, unidad: "persona", horas: 2, valorUnitario: 15000 },
  { bloque: "insumos", descripcion: "Reactivo PRUEBA", categoria: null, cantidad: 0.5, unidad: "L", horas: null, valorUnitario: 8000 },
];

export function vistaFichaPrueba(items: any[] = ITEMS_PRUEBA, extra: Partial<VistaFicha> = {}): VistaFicha {
  return {
    ensayo: { codigo: "ENS-PRUEBA-1", nombre: "Ensayo PRUEBA", precio: 50000, familia: { nombre: "Laboratorio PRUEBA" } },
    ficha: { version: 2, observaciones: "Observación PRUEBA\nSegunda línea", actualizadaAt: "2026-12-01T13:00:00Z", actualizadaPor: "Usuario PRUEBA" },
    items: items.map((it) => ({ ...it, importe: it.valorUnitario == null ? null : Math.round((it.cantidad ?? 1) * (it.horas ?? 1) * it.valorUnitario * 100) / 100 })),
    totales: totalesFicha(items, PCT_PRUEBA),
    pct: PCT_PRUEBA,
    precioLista: { precio: 52000, lista: "LP-PRUEBA · Lista PRUEBA" },
    ...extra,
  };
}

export const FICHA_ENSAYO_EJEMPLO: VistaFicha = vistaFichaPrueba();

export const DEF_FICHA_ENSAYO: DefinicionFija = {
  clave: "SIS-FICHA-ENSAYO",
  nombre: "Ficha de ensayo",
  proceso: "Comercial · sesiones",
  unidad: "DCO",
  entidad: "cat_ensayo",
  estado: "convertido",
  variables: VARIABLES_FICHA_ENSAYO,
  cuerpoInicial: CUERPO_FICHA_ENSAYO,
  ejemplo: () => contextoFichaEnsayo(FICHA_ENSAYO_EJEMPLO),
  prueba: () => ({ fijo: htmlFichaEnsayo(FICHA_ENSAYO_EJEMPLO), ctx: contextoFichaEnsayo(FICHA_ENSAYO_EJEMPLO) }),
};
