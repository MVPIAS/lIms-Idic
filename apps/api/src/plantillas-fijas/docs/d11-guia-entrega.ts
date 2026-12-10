/**
 * Plantilla de la «Guía de entrega de armas» (D11) · SIS-D11-GUIA.
 *
 * Página imprimible de la entrega al importador. Las filas de armas son un
 * bloque generado por el código; el resto (títulos, encabezado, textos y
 * firmas) se edita en la plantilla. `htmlGuiaEntrega` es el formato fijo de
 * siempre (respaldo).
 */
import { escapeHtml, fmtFecha, fmtFechaHora } from "../../plantilla-render/html.util";
import { NOMBRE_TIPO_ARMA } from "../../saec/d11/reglas-d11";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export interface VistaGuiaEntrega {
  /** Fila de d11_entrega con `registrada_por`. */
  en: Record<string, any>;
  /** OT D11 con `codigo`, `numero_ley` y `cliente`. */
  ot: Record<string, any>;
  armas: Array<Record<string, any>>;
}

function filasArmas(armas: VistaGuiaEntrega["armas"]): string {
  return armas
    .map(
      (a, i) =>
        `<tr><td>${i + 1}</td><td>${escapeHtml(a.muestra)}</td><td>${escapeHtml((NOMBRE_TIPO_ARMA as Record<string, string>)[a.tipo] ?? a.tipo)}</td><td>${escapeHtml(a.marca ?? "")}</td>` +
        `<td>${escapeHtml(a.modelo ?? "")}</td><td>${escapeHtml(a.calibre ?? "")}</td><td>${escapeHtml(a.serie ?? "sin serie")}</td>` +
        `<td>${escapeHtml(a.certificado?.numero ?? "—")}</td></tr>`,
    )
    .join("");
}

/** Formato fijo de la guía (el de antes de la plantilla). */
export function htmlGuiaEntrega({ en, ot, armas }: VistaGuiaEntrega): string {
  const filas = filasArmas(armas);
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Guía ${escapeHtml(en.numero)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:4px 6px;text-align:left}
  th{background:#eef2f6} .meta td{border:none;padding:2px 8px 2px 0}
  .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:28mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px}
  .barra{margin-bottom:10px;font-size:12px;color:#444} @media print{.barra{display:none} body{margin:12mm}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P (dos copias: una para el importador y otra para el expediente).</div>
<h1>GUÍA DE ENTREGA DE ARMAS Nº ${escapeHtml(en.numero)}</h1>
<div class="sub">Instituto de Investigaciones y Control · Banco de Pruebas de Chile · Delegación Nº 11</div>
<table class="meta">
  <tr><td><b>OT</b></td><td>${escapeHtml(ot.codigo)}</td><td><b>Resolución DGMN</b></td><td>${escapeHtml(ot.numero_ley ?? "—")}</td></tr>
  <tr><td><b>Importador</b></td><td>${escapeHtml(ot.cliente ?? "—")}</td><td><b>Fecha de entrega</b></td><td>${escapeHtml(fmtFecha(en.fecha))}</td></tr>
  <tr><td><b>Recibe</b></td><td>${escapeHtml(en.receptor_nombre)}${en.receptor_documento ? ` · ${escapeHtml(en.receptor_documento)}` : ""}</td>
      <td><b>Registró</b></td><td>${escapeHtml(en.registrada_por ?? "—")} · ${escapeHtml(fmtFechaHora(en.created_at))}</td></tr>
</table>
<table><thead><tr><th>#</th><th>Código</th><th>Tipo</th><th>Marca</th><th>Modelo</th><th>Calibre</th><th>Nº de serie</th><th>Certificado</th></tr></thead>
<tbody>${filas}</tbody></table>
<p>Total de armas entregadas: <b>${armas.length}</b>.${en.observaciones ? ` Observaciones: ${escapeHtml(en.observaciones)}` : ""}</p>
<div class="firmas"><div>Entrega · Delegación Nº 11</div><div>Recibe · ${escapeHtml(en.receptor_nombre)}</div></div>
</body></html>`;
}

export const CUERPO_D11_GUIA_ENTREGA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Guía {{guia.numero}}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:4px 6px;text-align:left}
  th{background:#eef2f6} .meta td{border:none;padding:2px 8px 2px 0}
  .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:28mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px}
  .barra{margin-bottom:10px;font-size:12px;color:#444} @media print{.barra{display:none} body{margin:12mm}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P (dos copias: una para el importador y otra para el expediente).</div>
<h1>GUÍA DE ENTREGA DE ARMAS Nº {{guia.numero}}</h1>
<div class="sub">Instituto de Investigaciones y Control · Banco de Pruebas de Chile · Delegación Nº 11</div>
<table class="meta">
  <tr><td><b>OT</b></td><td>{{ot.codigo}}</td><td><b>Resolución DGMN</b></td><td>{{ot.resolucion}}</td></tr>
  <tr><td><b>Importador</b></td><td>{{ot.importador}}</td><td><b>Fecha de entrega</b></td><td>{{guia.fecha}}</td></tr>
  <tr><td><b>Recibe</b></td><td>{{guia.receptor}}{{#si guia.receptor_documento}} · {{guia.receptor_documento}}{{/si}}</td>
      <td><b>Registró</b></td><td>{{guia.registrada_por}} · {{guia.registrada_en}}</td></tr>
</table>
<table><thead><tr><th>#</th><th>Código</th><th>Tipo</th><th>Marca</th><th>Modelo</th><th>Calibre</th><th>Nº de serie</th><th>Certificado</th></tr></thead>
<tbody>{{filas_armas}}</tbody></table>
<p>Total de armas entregadas: <b>{{guia.total_armas}}</b>.{{#si guia.observaciones}} Observaciones: {{guia.observaciones}}{{/si}}</p>
<div class="firmas"><div>Entrega · Delegación Nº 11</div><div>Recibe · {{guia.receptor}}</div></div>
</body></html>`;

export const VARIABLES_D11_GUIA_ENTREGA: VariableFija[] = [
  { clave: "guia.numero", descripcion: "Número de la guía (GE-aaaa-nnnn)" },
  { clave: "guia.fecha", descripcion: "Fecha de entrega (dd-mm-aaaa)" },
  { clave: "guia.receptor", descripcion: "Nombre de quien recibe" },
  { clave: "guia.receptor_documento", descripcion: "Documento de quien recibe (vacío si no se indicó)" },
  { clave: "guia.registrada_por", descripcion: "Usuario que registró la entrega («—» si falta)" },
  { clave: "guia.registrada_en", descripcion: "Fecha y hora del registro" },
  { clave: "guia.total_armas", descripcion: "Cantidad de armas entregadas" },
  { clave: "guia.observaciones", descripcion: "Observaciones de la entrega (vacío si no hay)" },
  { clave: "ot.codigo", descripcion: "Código de la OT" },
  { clave: "ot.resolucion", descripcion: "Resolución DGMN («—» si falta)" },
  { clave: "ot.importador", descripcion: "Importador (cliente de la OT; «—» si falta)" },
  { clave: "filas_armas", descripcion: "Filas de la tabla de armas: #, código, tipo, marca, modelo, calibre, serie y certificado", bloque: true },
];

export function contextoD11GuiaEntrega({ en, ot, armas }: VistaGuiaEntrega): ContextoFijo {
  return {
    datos: {
      guia: {
        numero: String(en.numero ?? ""),
        fecha: fmtFecha(en.fecha),
        receptor: String(en.receptor_nombre ?? ""),
        receptor_documento: en.receptor_documento ? String(en.receptor_documento) : "",
        registrada_por: String(en.registrada_por ?? "—"),
        registrada_en: fmtFechaHora(en.created_at),
        total_armas: String(armas.length),
        observaciones: en.observaciones ? String(en.observaciones) : "",
      },
      ot: {
        codigo: String(ot.codigo ?? ""),
        resolucion: String(ot.numero_ley ?? "—"),
        importador: String(ot.cliente ?? "—"),
      },
    },
    bloques: { filas_armas: filasArmas(armas) },
  };
}

export const D11_GUIA_EJEMPLO: VistaGuiaEntrega = {
  en: {
    numero: "GE-PRUEBA-0001",
    fecha: "2026-12-02",
    receptor_nombre: "Receptor PRUEBA",
    receptor_documento: "11.111.111-1",
    registrada_por: "Usuario PRUEBA",
    created_at: new Date("2026-12-02T13:00:00Z"),
    observaciones: "Observación PRUEBA",
  },
  ot: { codigo: "OT-PRUEBA-1", numero_ley: "RES-PRUEBA", cliente: "Importador PRUEBA" },
  armas: [{ muestra: "ARM-PRUEBA-1", tipo: "pistola", marca: "Marca PRUEBA", modelo: "Modelo PRUEBA", calibre: "9 mm", serie: "SERIE-PRUEBA", certificado: { numero: "CERT-PRUEBA" } }],
};

export const DEF_D11_GUIA_ENTREGA: DefinicionFija = {
  clave: "SIS-D11-GUIA",
  nombre: "Guía de entrega de armas",
  proceso: "SAEC / D11 · armas",
  unidad: "D11",
  entidad: "d11_entrega",
  estado: "convertido",
  variables: VARIABLES_D11_GUIA_ENTREGA,
  cuerpoInicial: CUERPO_D11_GUIA_ENTREGA,
  ejemplo: () => contextoD11GuiaEntrega(D11_GUIA_EJEMPLO),
  prueba: () => ({ fijo: htmlGuiaEntrega(D11_GUIA_EJEMPLO), ctx: contextoD11GuiaEntrega(D11_GUIA_EJEMPLO) }),
};
