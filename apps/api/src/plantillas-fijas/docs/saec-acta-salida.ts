/**
 * Plantilla del «Acta de salida de evidencia» (SAEC, 11.33) · SIS-SAEC-ACTA-SAL.
 *
 * Página imprimible (HTML con su estilo) que se firma en papel al entregar una
 * evidencia en préstamo. `htmlActaSalida` es el formato fijo de siempre
 * (respaldo); la versión inicial de la plantilla da el mismo HTML.
 */
import { escapeHtml, fmtFechaHora } from "../../plantilla-render/html.util";
import { fechaChile } from "../../common/fecha-chile";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

/** Fila de evidencia_prestamo con los datos de la evidencia y de quien entregó. */
export type FilaActaSalida = Record<string, any>;

/** Formato fijo del acta (el de antes de la plantilla). */
export function htmlActaSalida(p: FilaActaSalida): string {
  const fila = (k: string, v: unknown) => `<tr><th>${k}</th><td>${escapeHtml(v == null || v === "" ? "—" : String(v))}</td></tr>`;
  const plazo = p.fecha_devolucion_prevista ? fechaChile(p.fecha_devolucion_prevista) : "—";
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta ${escapeHtml(p.codigo)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:5px 7px;text-align:left;vertical-align:top}
  th{background:#eef2f6;width:32%}
  .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:30mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px}
  .barra{margin-bottom:10px;color:#444} @media print{.barra{display:none} body{margin:12mm}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P: una copia para quien recibe y otra para la cadena de custodia.</div>
<h1>ACTA DE SALIDA DE EVIDENCIA · ${escapeHtml(p.codigo)}</h1>
<div class="sub">Instituto de Investigaciones y Control · Delegación Nº 11 · Banco de evidencias (SAEC)</div>
<table>
${fila("Evidencia", `${p.evidencia_codigo} · NUE ${p.nue ?? "—"}`)}
${fila("Tipo y descripción", `${p.evidencia_tipo}${p.evidencia_descripcion ? ` · ${p.evidencia_descripcion}` : ""}`)}
${fila("Oficio de ingreso · RUC", `${p.oficio_numero ?? "—"} · ${p.ruc_causa ?? "—"}`)}
${fila("Organismo solicitante", p.organismo_solicitante)}
${fila("Solicitante · documento", `${p.solicitante_nombre}${p.solicitante_documento ? ` · ${p.solicitante_documento}` : ""}`)}
${fila("Motivo", p.motivo)}
${fila("Plazo de devolución", plazo)}
${fila("Fecha y hora de salida", p.entregado_at ? fmtFechaHora(p.entregado_at) : "—")}
${fila("Entrega (custodio)", p.entregado_por)}
${fila("Recibe", p.receptor_nombre)}
${p.estado === "devuelto" ? fila("Reingreso", `${p.devuelto_at ? fmtFechaHora(p.devuelto_at) : ""} · ${p.estado_reingreso ?? ""} · ${p.ubicacion_retorno ?? ""}`) : ""}
</table>
<div class="firmas"><div>Entrega · ${escapeHtml(p.entregado_por ?? "Custodio D11")}</div><div>Recibe · ${escapeHtml(p.receptor_nombre ?? "")}</div></div>
</body></html>`;
}

export const CUERPO_SAEC_ACTA_SALIDA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta {{acta.codigo}}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:5px 7px;text-align:left;vertical-align:top}
  th{background:#eef2f6;width:32%}
  .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:30mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px}
  .barra{margin-bottom:10px;color:#444} @media print{.barra{display:none} body{margin:12mm}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P: una copia para quien recibe y otra para la cadena de custodia.</div>
<h1>ACTA DE SALIDA DE EVIDENCIA · {{acta.codigo}}</h1>
<div class="sub">Instituto de Investigaciones y Control · Delegación Nº 11 · Banco de evidencias (SAEC)</div>
<table>
<tr><th>Evidencia</th><td>{{acta.evidencia}}</td></tr>
<tr><th>Tipo y descripción</th><td>{{acta.tipo_descripcion}}</td></tr>
<tr><th>Oficio de ingreso · RUC</th><td>{{acta.oficio_ruc}}</td></tr>
<tr><th>Organismo solicitante</th><td>{{acta.organismo_solicitante}}</td></tr>
<tr><th>Solicitante · documento</th><td>{{acta.solicitante}}</td></tr>
<tr><th>Motivo</th><td>{{acta.motivo}}</td></tr>
<tr><th>Plazo de devolución</th><td>{{acta.plazo_devolucion}}</td></tr>
<tr><th>Fecha y hora de salida</th><td>{{acta.fecha_salida}}</td></tr>
<tr><th>Entrega (custodio)</th><td>{{acta.entregado_por}}</td></tr>
<tr><th>Recibe</th><td>{{acta.receptor}}</td></tr>
{{#si acta.devuelto}}<tr><th>Reingreso</th><td>{{acta.reingreso}}</td></tr>{{/si}}
</table>
<div class="firmas"><div>Entrega · {{acta.firma_entrega}}</div><div>Recibe · {{acta.firma_recibe}}</div></div>
</body></html>`;

export const VARIABLES_SAEC_ACTA_SALIDA: VariableFija[] = [
  { clave: "acta.codigo", descripcion: "Código de la solicitud de préstamo" },
  { clave: "acta.evidencia", descripcion: "Código de la evidencia y su NUE" },
  { clave: "acta.tipo_descripcion", descripcion: "Tipo y descripción de la evidencia" },
  { clave: "acta.oficio_ruc", descripcion: "Oficio de ingreso y RUC de la causa" },
  { clave: "acta.organismo_solicitante", descripcion: "Organismo solicitante («—» si falta)" },
  { clave: "acta.solicitante", descripcion: "Solicitante y su documento" },
  { clave: "acta.motivo", descripcion: "Motivo de la salida" },
  { clave: "acta.plazo_devolucion", descripcion: "Plazo de devolución (dd-mm-aaaa)" },
  { clave: "acta.fecha_salida", descripcion: "Fecha y hora de salida" },
  { clave: "acta.entregado_por", descripcion: "Custodio que entregó («—» si falta)" },
  { clave: "acta.receptor", descripcion: "Quién recibe («—» si falta)" },
  { clave: "acta.devuelto", descripcion: "Verdadero si la evidencia ya volvió (para {{#si}})" },
  { clave: "acta.reingreso", descripcion: "Reingreso: fecha, estado y ubicación de retorno" },
  { clave: "acta.firma_entrega", descripcion: "Nombre bajo la firma de entrega (custodio o «Custodio D11»)" },
  { clave: "acta.firma_recibe", descripcion: "Nombre bajo la firma de quien recibe" },
];

export function contextoSaecActaSalida(p: FilaActaSalida): ContextoFijo {
  const v = (x: unknown) => (x == null || x === "" ? "—" : String(x));
  return {
    datos: {
      acta: {
        codigo: String(p.codigo ?? ""),
        evidencia: v(`${p.evidencia_codigo} · NUE ${p.nue ?? "—"}`),
        tipo_descripcion: v(`${p.evidencia_tipo}${p.evidencia_descripcion ? ` · ${p.evidencia_descripcion}` : ""}`),
        oficio_ruc: v(`${p.oficio_numero ?? "—"} · ${p.ruc_causa ?? "—"}`),
        organismo_solicitante: v(p.organismo_solicitante),
        solicitante: v(`${p.solicitante_nombre}${p.solicitante_documento ? ` · ${p.solicitante_documento}` : ""}`),
        motivo: v(p.motivo),
        plazo_devolucion: p.fecha_devolucion_prevista ? fechaChile(p.fecha_devolucion_prevista) : "—",
        fecha_salida: p.entregado_at ? fmtFechaHora(p.entregado_at) : "—",
        entregado_por: v(p.entregado_por),
        receptor: v(p.receptor_nombre),
        devuelto: p.estado === "devuelto",
        reingreso: v(`${p.devuelto_at ? fmtFechaHora(p.devuelto_at) : ""} · ${p.estado_reingreso ?? ""} · ${p.ubicacion_retorno ?? ""}`),
        firma_entrega: String(p.entregado_por ?? "Custodio D11"),
        firma_recibe: String(p.receptor_nombre ?? ""),
      },
    },
    bloques: {},
  };
}

export const SAEC_ACTA_SALIDA_EJEMPLO: FilaActaSalida = {
  codigo: "PRE-PRUEBA-0001",
  estado: "entregado",
  evidencia_codigo: "EV-PRUEBA-1",
  nue: "NUE-PRUEBA",
  evidencia_tipo: "arma",
  evidencia_descripcion: "Pistola PRUEBA",
  oficio_numero: "OF-PRUEBA",
  ruc_causa: "RUC-PRUEBA",
  organismo_solicitante: "Fiscalía PRUEBA",
  solicitante_nombre: "Solicitante PRUEBA",
  solicitante_documento: "11.111.111-1",
  motivo: "Peritaje PRUEBA",
  fecha_devolucion_prevista: "2026-12-20",
  entregado_at: new Date("2026-12-01T14:00:00Z"),
  entregado_por: "Custodio PRUEBA",
  receptor_nombre: "Receptor PRUEBA",
};

export const DEF_SAEC_ACTA_SALIDA: DefinicionFija = {
  clave: "SIS-SAEC-ACTA-SAL",
  nombre: "Acta de salida de evidencia",
  proceso: "SAEC / D11 · evidencias",
  unidad: "SAEC",
  entidad: "evidencia_prestamo",
  estado: "convertido",
  variables: VARIABLES_SAEC_ACTA_SALIDA,
  cuerpoInicial: CUERPO_SAEC_ACTA_SALIDA,
  ejemplo: () => contextoSaecActaSalida(SAEC_ACTA_SALIDA_EJEMPLO),
  prueba: () => ({ fijo: htmlActaSalida(SAEC_ACTA_SALIDA_EJEMPLO), ctx: contextoSaecActaSalida(SAEC_ACTA_SALIDA_EJEMPLO) }),
};
