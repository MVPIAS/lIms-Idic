/**
 * Plantilla de las «Etiquetas de evidencia de la OT» (D11, 11.7) · SIS-D11-ETIQ.
 *
 * La plantilla es UNA etiqueta (la de cada arma). El código la dibuja una vez
 * por arma y las pone en la hoja imprimible (`paginaEtiquetasHtml`, cuya hoja
 * de estilo sigue en el código). El código de barras es un bloque generado.
 */
import { svgCode128 } from "../../common/code128";
import { escapeHtml, fmtFechaHora } from "../../plantilla-render/html.util";
import { NOMBRE_TIPO_ARMA } from "../../saec/d11/reglas-d11";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

const tipoArma = (t: string) => (NOMBRE_TIPO_ARMA as Record<string, string>)[t] ?? t;

/** Formato fijo de una etiqueta (el de antes de la plantilla). */
export function htmlEtiquetaArma(otCodigo: string, a: Record<string, any>): string {
  return `<div class="etiqueta">
  <div class="cab"><b>${escapeHtml(otCodigo)}</b><span>BPCH · Delegación Nº 11</span></div>
  ${svgCode128(a.codigo_barras ?? a.muestra)}
  <div class="txt">${escapeHtml(tipoArma(a.tipo))} ${escapeHtml(a.marca ?? "")} ${escapeHtml(a.modelo ?? "")}</div>
  <div class="txt">Serie ${escapeHtml(a.serie ?? "sin serie")} · ${escapeHtml(a.calibre ?? "")}</div>
</div>`;
}

/** Hoja imprimible con las etiquetas ya dibujadas. */
export function paginaEtiquetasHtml(otCodigo: string, etiquetas: string[], generada = fmtFechaHora(new Date())): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Etiquetas ${escapeHtml(otCodigo)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:12px;color:#111}
  .barra{margin-bottom:10px;font-size:12px;color:#444}
  .hoja{display:grid;grid-template-columns:repeat(auto-fill,minmax(70mm,1fr));gap:6mm}
  .etiqueta{border:1px dashed #888;padding:3mm;break-inside:avoid;page-break-inside:avoid}
  .etiqueta svg{display:block;max-width:100%;height:auto}
  .cab{display:flex;justify-content:space-between;font-size:11px;margin-bottom:2mm}
  .txt{font-size:10.5px;margin-top:1mm}
  @media print{.barra{display:none} body{margin:0}}
</style></head><body>
<div class="barra">${etiquetas.length} etiqueta(s) · ${escapeHtml(generada)} · imprima con Ctrl + P</div>
<div class="hoja">
${etiquetas.join("\n")}
</div></body></html>`;
}

export const CUERPO_D11_ETIQUETAS = `<div class="etiqueta">
  <div class="cab"><b>{{ot.codigo}}</b><span>BPCH · Delegación Nº 11</span></div>
  {{codigo_barras}}
  <div class="txt">{{arma.tipo}} {{arma.marca}} {{arma.modelo}}</div>
  <div class="txt">Serie {{arma.serie}} · {{arma.calibre}}</div>
</div>`;

export const VARIABLES_D11_ETIQUETAS: VariableFija[] = [
  { clave: "ot.codigo", descripcion: "Código de la OT" },
  { clave: "arma.codigo", descripcion: "Código de la muestra (arma) en la OT" },
  { clave: "arma.tipo", descripcion: "Tipo de arma (Pistola, Revólver…)" },
  { clave: "arma.marca", descripcion: "Marca" },
  { clave: "arma.modelo", descripcion: "Modelo" },
  { clave: "arma.serie", descripcion: "Número de serie («sin serie» si falta)" },
  { clave: "arma.calibre", descripcion: "Calibre" },
  { clave: "codigo_barras", descripcion: "Código de barras Code 128 del arma (imagen)", bloque: true },
];

export function contextoD11Etiqueta(otCodigo: string, a: Record<string, any>): ContextoFijo {
  return {
    datos: {
      ot: { codigo: otCodigo },
      arma: {
        codigo: String(a.muestra ?? ""),
        tipo: tipoArma(a.tipo),
        marca: String(a.marca ?? ""),
        modelo: String(a.modelo ?? ""),
        serie: String(a.serie ?? "sin serie"),
        calibre: String(a.calibre ?? ""),
      },
    },
    bloques: { codigo_barras: svgCode128(a.codigo_barras ?? a.muestra) },
  };
}

export const D11_ETIQUETA_EJEMPLO = {
  ot: "OT-PRUEBA-1",
  arma: { muestra: "ARM-PRUEBA-1", codigo_barras: "ARMPRUEBA1", tipo: "pistola", marca: "Marca PRUEBA", modelo: "Modelo PRUEBA", serie: "SERIE-PRUEBA", calibre: "9 mm" },
};

export const DEF_D11_ETIQUETAS: DefinicionFija = {
  clave: "SIS-D11-ETIQ",
  nombre: "Etiquetas de evidencia de la OT",
  proceso: "SAEC / D11 · armas",
  unidad: "D11",
  entidad: "orden_trabajo",
  estado: "convertido",
  motivo: "La plantilla es la etiqueta de un arma; la hoja que acomoda varias etiquetas sigue en el código.",
  variables: VARIABLES_D11_ETIQUETAS,
  cuerpoInicial: CUERPO_D11_ETIQUETAS,
  ejemplo: () => contextoD11Etiqueta(D11_ETIQUETA_EJEMPLO.ot, D11_ETIQUETA_EJEMPLO.arma),
  prueba: () => ({
    fijo: htmlEtiquetaArma(D11_ETIQUETA_EJEMPLO.ot, D11_ETIQUETA_EJEMPLO.arma),
    ctx: contextoD11Etiqueta(D11_ETIQUETA_EJEMPLO.ot, D11_ETIQUETA_EJEMPLO.arma),
  }),
};
