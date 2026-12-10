/**
 * Plantilla del «Acta de munición de prueba» (D11 → laboratorio) · SIS-D11-ACTA-MUN.
 *
 * Página imprimible de la entrega de munición de prueba a un laboratorio y su
 * rendición. `htmlActaMunicion` es el formato fijo de siempre (respaldo).
 */
import { escapeHtml, fmtFechaHora } from "../../plantilla-render/html.util";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

/** Solicitud de munición como la devuelve MunicionService.solicitud. */
export type SolicitudMunicionActa = Record<string, any>;

const coma = (n: number | null | undefined) => (n == null ? "—" : String(n).replace(".", ","));

/** Formato fijo del acta (el de antes de la plantilla). */
export function htmlActaMunicion(s: SolicitudMunicionActa): string {
  const f = (k: string, v: unknown) => `<tr><th>${k}</th><td>${escapeHtml(v == null || v === "" ? "—" : String(v))}</td></tr>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta ${escapeHtml(s.codigo)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:5px 7px;text-align:left}
  th{background:#eef2f6;width:34%} .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:28mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px} .barra{margin-bottom:10px;color:#444} @media print{.barra{display:none}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P: una copia para el laboratorio y otra para la D11.</div>
<h1>ACTA DE MUNICIÓN DE PRUEBA · ${escapeHtml(s.codigo)}</h1>
<div class="sub">Instituto de Investigaciones y Control · Delegación Nº 11 → ${escapeHtml(s.unidadNombre)}</div>
<table>
${f("Laboratorio solicitante", `${s.unidadCodigo} · ${s.unidadNombre}`)}
${f("OT · ítem HCP", `${s.otCodigo ?? "—"} · ${s.itemHcp ?? "—"}`)}
${f("Norma · nivel", `${s.norma} · ${s.nivel ?? "—"}`)}
${f("Calibre", s.calibre)}
${f("Masa de bala (g) · velocidad (m/s)", `${coma(s.masaBalaG)} · ${coma(s.velocidadMs)}${s.velocidadTolMs != null ? ` ± ${coma(s.velocidadTolMs)}` : ""}`)}
${f("Cartuchos pedidos", s.cantidadPedida)}
${f("Lote de origen", s.lote)}
${f("Entregados", s.entregados)}
${f("Usados", s.usados ?? "pendiente de rendir")}
${f("Devueltos", s.devueltos ?? "pendiente de rendir")}
${f("Entregó · fecha", `${s.entregadoPor ?? "—"} · ${s.entregadoAt ? fmtFechaHora(s.entregadoAt) : "—"}`)}
${f("Cerró · fecha", `${s.cerradoPor ?? "—"} · ${s.cerradoAt ? fmtFechaHora(s.cerradoAt) : "—"}`)}
</table>
<div class="firmas"><div>Entrega · Delegación Nº 11</div><div>Recibe · ${escapeHtml(s.unidadCodigo)}</div></div>
</body></html>`;
}

export const CUERPO_D11_ACTA_MUNICION = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta {{acta.codigo}}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:5px 7px;text-align:left}
  th{background:#eef2f6;width:34%} .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:28mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px} .barra{margin-bottom:10px;color:#444} @media print{.barra{display:none}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P: una copia para el laboratorio y otra para la D11.</div>
<h1>ACTA DE MUNICIÓN DE PRUEBA · {{acta.codigo}}</h1>
<div class="sub">Instituto de Investigaciones y Control · Delegación Nº 11 → {{laboratorio.nombre}}</div>
<table>
<tr><th>Laboratorio solicitante</th><td>{{laboratorio.codigo_nombre}}</td></tr>
<tr><th>OT · ítem HCP</th><td>{{acta.ot_item}}</td></tr>
<tr><th>Norma · nivel</th><td>{{acta.norma_nivel}}</td></tr>
<tr><th>Calibre</th><td>{{acta.calibre}}</td></tr>
<tr><th>Masa de bala (g) · velocidad (m/s)</th><td>{{acta.masa_velocidad}}</td></tr>
<tr><th>Cartuchos pedidos</th><td>{{acta.pedidos}}</td></tr>
<tr><th>Lote de origen</th><td>{{acta.lote}}</td></tr>
<tr><th>Entregados</th><td>{{acta.entregados}}</td></tr>
<tr><th>Usados</th><td>{{acta.usados}}</td></tr>
<tr><th>Devueltos</th><td>{{acta.devueltos}}</td></tr>
<tr><th>Entregó · fecha</th><td>{{acta.entrego}}</td></tr>
<tr><th>Cerró · fecha</th><td>{{acta.cerro}}</td></tr>
</table>
<div class="firmas"><div>Entrega · Delegación Nº 11</div><div>Recibe · {{laboratorio.codigo}}</div></div>
</body></html>`;

export const VARIABLES_D11_ACTA_MUNICION: VariableFija[] = [
  { clave: "acta.codigo", descripcion: "Código de la orden de munición" },
  { clave: "acta.ot_item", descripcion: "OT e ítem de la HCP" },
  { clave: "acta.norma_nivel", descripcion: "Norma y nivel de protección" },
  { clave: "acta.calibre", descripcion: "Calibre («—» si falta)" },
  { clave: "acta.masa_velocidad", descripcion: "Masa de bala (g) y velocidad (m/s) con su tolerancia" },
  { clave: "acta.pedidos", descripcion: "Cartuchos pedidos" },
  { clave: "acta.lote", descripcion: "Lote de origen («—» si falta)" },
  { clave: "acta.entregados", descripcion: "Cartuchos entregados" },
  { clave: "acta.usados", descripcion: "Cartuchos usados («pendiente de rendir» si aún no se rinde)" },
  { clave: "acta.devueltos", descripcion: "Cartuchos devueltos («pendiente de rendir» si aún no se rinde)" },
  { clave: "acta.entrego", descripcion: "Quién entregó y cuándo" },
  { clave: "acta.cerro", descripcion: "Quién cerró el acta y cuándo" },
  { clave: "laboratorio.codigo", descripcion: "Código del laboratorio solicitante" },
  { clave: "laboratorio.nombre", descripcion: "Nombre del laboratorio solicitante" },
  { clave: "laboratorio.codigo_nombre", descripcion: "Código y nombre del laboratorio" },
];

export function contextoD11ActaMunicion(s: SolicitudMunicionActa): ContextoFijo {
  const v = (x: unknown) => (x == null || x === "" ? "—" : String(x));
  return {
    datos: {
      acta: {
        codigo: String(s.codigo ?? ""),
        ot_item: v(`${s.otCodigo ?? "—"} · ${s.itemHcp ?? "—"}`),
        norma_nivel: v(`${s.norma} · ${s.nivel ?? "—"}`),
        calibre: v(s.calibre),
        masa_velocidad: v(`${coma(s.masaBalaG)} · ${coma(s.velocidadMs)}${s.velocidadTolMs != null ? ` ± ${coma(s.velocidadTolMs)}` : ""}`),
        pedidos: v(s.cantidadPedida),
        lote: v(s.lote),
        entregados: v(s.entregados),
        usados: v(s.usados ?? "pendiente de rendir"),
        devueltos: v(s.devueltos ?? "pendiente de rendir"),
        entrego: v(`${s.entregadoPor ?? "—"} · ${s.entregadoAt ? fmtFechaHora(s.entregadoAt) : "—"}`),
        cerro: v(`${s.cerradoPor ?? "—"} · ${s.cerradoAt ? fmtFechaHora(s.cerradoAt) : "—"}`),
      },
      laboratorio: {
        codigo: String(s.unidadCodigo ?? ""),
        nombre: String(s.unidadNombre ?? ""),
        codigo_nombre: v(`${s.unidadCodigo} · ${s.unidadNombre}`),
      },
    },
    bloques: {},
  };
}

export const D11_ACTA_MUNICION_EJEMPLO: SolicitudMunicionActa = {
  codigo: "MUN-PRUEBA-0001",
  unidadCodigo: "LRB",
  unidadNombre: "Laboratorio PRUEBA",
  otCodigo: "OT-PRUEBA-1",
  itemHcp: "Ítem PRUEBA",
  norma: "NIJ 0101.06",
  nivel: "IIIA",
  calibre: "9 mm",
  masaBalaG: 8.0,
  velocidadMs: 435.5,
  velocidadTolMs: 9.1,
  cantidadPedida: 24,
  lote: "LOTE-PRUEBA",
  entregados: 24,
  usados: null,
  devueltos: null,
  entregadoPor: "Usuario PRUEBA",
  entregadoAt: new Date("2026-12-01T12:00:00Z"),
  cerradoPor: null,
  cerradoAt: null,
};

export const DEF_D11_ACTA_MUNICION: DefinicionFija = {
  clave: "SIS-D11-ACTA-MUN",
  nombre: "Acta de munición de prueba",
  proceso: "SAEC / D11 · armas",
  unidad: "D11",
  entidad: "d11_municion_solicitud",
  estado: "convertido",
  variables: VARIABLES_D11_ACTA_MUNICION,
  cuerpoInicial: CUERPO_D11_ACTA_MUNICION,
  ejemplo: () => contextoD11ActaMunicion(D11_ACTA_MUNICION_EJEMPLO),
  prueba: () => ({ fijo: htmlActaMunicion(D11_ACTA_MUNICION_EJEMPLO), ctx: contextoD11ActaMunicion(D11_ACTA_MUNICION_EJEMPLO) }),
};
