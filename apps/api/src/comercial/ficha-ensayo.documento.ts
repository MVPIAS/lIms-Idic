/**
 * Ficha de ensayo · formato fijo del PDF (cinco bloques de recursos, costo
 * directo y estructura del precio). Función pura: la usan el PDF
 * (sesiones-s1.module.ts) y la plantilla editable SIS-FICHA-ENSAYO.
 */
import { clp, esc } from "../cotizacion/cotizacion-documento";
import { fechaHoraChile } from "../common/fecha-chile";
import { BLOQUES_FICHA, TITULO_BLOQUE, type TotalesFicha } from "./ficha-ensayo";

/** Datos de la ficha tal como los arma FichaEnsayoService.ver. */
export interface VistaFicha {
  ensayo: { id?: string; codigo: string; nombre: string; precio: number; familia?: { nombre: string | null } | null };
  ficha: { version: number; observaciones: string | null; actualizadaAt: Date | string | null; actualizadaPor: string | null };
  items: any[];
  totales: TotalesFicha;
  pct: { ciPct: number; recargoPct: number; ivaPct: number };
  precioLista: { precio: number; lista: string } | null;
}

export function htmlFichaEnsayo(f: VistaFicha): string {
  const num = (v: unknown, dec = 2) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("es-CL", { maximumFractionDigits: dec }));
  const bloques = BLOQUES_FICHA.map((b) => {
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
  const estructura = est
    ? `<table class="meta">
  <tr><th>Costo directo</th><td>${clp(est.costoDirecto)}</td><th>Costo indirecto (${f.pct.ciPct} %)</th><td>${clp(est.costoIndirecto)}</td></tr>
  <tr><th>Costo total (Ejército)</th><td>${clp(est.costoTotal)}</td><th>Recargo (${f.pct.recargoPct} %)</th><td>${clp(est.recargo)}</td></tr>
  <tr><th>Neto particular</th><td>${clp(est.neto)}</td><th>IVA (${f.pct.ivaPct} %)</th><td>${clp(est.iva)}</td></tr>
</table>`
    : `<p>${f.totales.vacia ? "La ficha aún no tiene el desglose de recursos." : `Costo directo incompleto (${clp(f.totales.costoDirecto)} con los valores registrados): faltan valores unitarios.`} El precio vigente sale de la lista de precios.</p>`;
  return `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile &middot; Ficha de ensayo</span></div>
  <div class="doc"><b>${esc(f.ensayo.codigo)}</b><span>Ficha de ensayo</span></div>
</div>
<h1>FICHA DE ENSAYO</h1>
<table class="meta">
  <tr><th>Ensayo</th><td colspan="3">${esc(f.ensayo.codigo)} · ${esc(f.ensayo.nombre)}</td></tr>
  <tr><th>Laboratorio</th><td>${esc(f.ensayo.familia?.nombre ?? "—")}</td><th>Versión de la ficha</th><td>${esc(f.ficha.version || "sin registrar")}</td></tr>
  <tr><th>Precio de la ficha</th><td>${clp(f.ensayo.precio)}</td><th>Lista de precios vigente</th><td>${f.precioLista ? `${clp(f.precioLista.precio)} (${esc(f.precioLista.lista)})` : "—"}</td></tr>
  ${f.ficha.actualizadaAt ? `<tr><th>Actualizada</th><td colspan="3">${esc(fechaHoraChile(f.ficha.actualizadaAt))}${f.ficha.actualizadaPor ? ` · ${esc(f.ficha.actualizadaPor)}` : ""}</td></tr>` : ""}
</table>
${bloques}
<h2>Costo directo y estructura del precio</h2>
${estructura}
${f.ficha.observaciones ? `<h2>Observaciones</h2>${String(f.ficha.observaciones).split(/\r?\n/).filter((x) => x.trim()).map((x) => `<p>${esc(x.trim())}</p>`).join("")}` : ""}
<p class="nota">Documento interno generado por el sistema LIMS IDIC. Importe = cantidad × horas × valor unitario; valores en pesos chilenos (CLP), netos.</p>`;
}
