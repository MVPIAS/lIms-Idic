/**
 * Plantilla del «Formulario de selección y extracción de muestras» · SIS-MUE-FICHA.
 *
 * La ficha imprimible de muestreo/ficha-formulario.ts (página HTML completa,
 * se imprime desde el navegador) escrita como plantilla. El plan NCh 44, las
 * unidades seleccionadas y el registro fotográfico los arma el código: las
 * unidades y las fotos son bloques.
 */
import { escapeHtml, fmtFecha, fmtFechaHora } from "../../plantilla-render/html.util";
import { fichaFormularioHtml } from "../../muestreo/ficha-formulario";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export const CUERPO_MUESTREO_FICHA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Formulario de muestreo {{formulario.numero}}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;font-size:11pt;margin:16mm;color:#111}
  h1{font-size:14pt;margin:0 0 4mm} table{border-collapse:collapse;width:100%;margin-bottom:5mm}
  th,td{border:1px solid #999;padding:3px 6px;text-align:left;vertical-align:top} th{width:34%;background:#f2f2f2}
  .fotos{display:grid;grid-template-columns:1fr 1fr;gap:4mm} .fotos figure{margin:0} .fotos img{width:100%;border:1px solid #ccc}
  figcaption{font-size:9pt;color:#444} .firmas{display:grid;grid-template-columns:1fr 1fr;gap:20mm;margin-top:20mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:3px}
</style></head><body>
<h1>Selección y extracción de muestras</h1>
<table>
<tr><th>OT</th><td>{{ot.codigo}}</td></tr>
<tr><th>Nº de formulario</th><td>{{formulario.numero}}</td></tr>
<tr><th>Lugar de muestreo</th><td>{{formulario.lugar}}</td></tr>
<tr><th>Fecha de la toma</th><td>{{formulario.fecha_toma}}</td></tr>
<tr><th>Hora de inicio · término</th><td>{{formulario.horas}}</td></tr>
<tr><th>Responsable</th><td>{{formulario.responsable}}</td></tr>
<tr><th>Solicitado por</th><td>{{formulario.solicitado_por}}</td></tr>
<tr><th>Producto</th><td>{{formulario.producto}}</td></tr>
<tr><th>Especificación técnica</th><td>{{formulario.especificacion_tecnica}}</td></tr>
<tr><th>Protocolo o norma</th><td>{{formulario.protocolo_norma}}</td></tr>
<tr><th>Proveedor</th><td>{{formulario.proveedor}}</td></tr>
<tr><th>Guía de despacho</th><td>{{formulario.guia_despacho}}</td></tr>
<tr><th>Nº de lote</th><td>{{formulario.lote}}</td></tr>
<tr><th>Fecha de fabricación</th><td>{{formulario.fecha_fabricacion}}</td></tr>
<tr><th>Tamaño del lote</th><td>{{formulario.tamano_lote}}</td></tr>
<tr><th>Tamaño de la muestra</th><td>{{formulario.tamano_muestra}}</td></tr>
<tr><th>Norma del muestreo</th><td>{{formulario.norma_muestreo}}</td></tr>
<tr><th>Plan de muestreo</th><td>{{formulario.plan}}</td></tr>
<tr><th>Muestras de la selección al azar</th><td>{{formulario.cantidad_aleatoria}}</td></tr>
<tr><th>Cantidad y envase</th><td>{{formulario.cantidad_envase}}</td></tr>
<tr><th>Sellos</th><td>{{formulario.sellos}}</td></tr>
<tr><th>Detalle de las muestras</th><td>{{formulario.detalle_muestras}}</td></tr>
<tr><th>Observaciones</th><td>{{formulario.observaciones}}</td></tr>
</table>
{{#si formulario.con_unidades}}<h2 style="font-size:12pt">Unidades seleccionadas</h2><table><tr><th>Posición</th><td><b>Identificación</b></td></tr>{{filas_unidades}}</table>{{/si}}
{{#si formulario.con_fotos}}<h2 style="font-size:12pt">Registro fotográfico</h2><div class="fotos">{{fotos}}</div>{{/si}}
<div class="firmas"><div>Inspector / muestreador</div><div>Proveedor</div></div>
</body></html>`;

export const VARIABLES_MUESTREO_FICHA: VariableFija[] = [
  { clave: "ot.codigo", descripcion: "Código de la OT («—» si falta)" },
  { clave: "formulario.numero", descripcion: "Nº de formulario («—» si falta)" },
  { clave: "formulario.lugar", descripcion: "Lugar de muestreo («—» si falta)" },
  { clave: "formulario.fecha_toma", descripcion: "Fecha y hora de la toma («—» si falta)" },
  { clave: "formulario.horas", descripcion: "Hora de inicio · hora de término («—» si falta)" },
  { clave: "formulario.responsable", descripcion: "Responsable del muestreo («—» si falta)" },
  { clave: "formulario.solicitado_por", descripcion: "Quien solicitó el muestreo («—» si falta)" },
  { clave: "formulario.producto", descripcion: "Producto («—» si falta)" },
  { clave: "formulario.especificacion_tecnica", descripcion: "Especificación técnica («—» si falta)" },
  { clave: "formulario.protocolo_norma", descripcion: "Protocolo o norma («—» si falta)" },
  { clave: "formulario.proveedor", descripcion: "Proveedor («—» si falta)" },
  { clave: "formulario.guia_despacho", descripcion: "Guía de despacho («—» si falta)" },
  { clave: "formulario.lote", descripcion: "Identificación del lote («—» si falta)" },
  { clave: "formulario.fecha_fabricacion", descripcion: "Fecha de fabricación («—» si falta)" },
  { clave: "formulario.tamano_lote", descripcion: "Tamaño del lote con su unidad («—» si falta)" },
  { clave: "formulario.tamano_muestra", descripcion: "Tamaño de la muestra con su unidad («—» si falta)" },
  { clave: "formulario.norma_muestreo", descripcion: "Norma del muestreo («—» si falta)" },
  { clave: "formulario.plan", descripcion: "Plan NCh 44: nivel, letra código y n («Sin plan NCh 44») («—» si falta)" },
  { clave: "formulario.cantidad_aleatoria", descripcion: "Muestras de la selección al azar («—» si falta)" },
  { clave: "formulario.cantidad_envase", descripcion: "Cantidad y envase («—» si falta)" },
  { clave: "formulario.sellos", descripcion: "Sellos, separados por comas («—» si falta)" },
  { clave: "formulario.detalle_muestras", descripcion: "Detalle de las muestras («—» si falta)" },
  { clave: "formulario.observaciones", descripcion: "Observaciones («—» si falta)" },
  { clave: "formulario.con_unidades", descripcion: "Verdadero si hay unidades seleccionadas (para {{#si}})" },
  { clave: "formulario.con_fotos", descripcion: "Verdadero si hay registro fotográfico (para {{#si}})" },
  { clave: "filas_unidades", descripcion: "Filas de las unidades seleccionadas: posición e identificación", bloque: true },
  { clave: "fotos", descripcion: "Fotos del muestreo con su pie", bloque: true },
];

type Foto = { mime: string; datos: string; pie: string | null };

const t = (x: unknown) => (x === null || x === undefined || x === "" ? "—" : String(x));
const v = (x: unknown) => (x === null || x === undefined || x === "" ? "—" : escapeHtml(String(x)));

export function contextoMuestreoFicha(mu: any, fotos: Foto[]): ContextoFijo {
  const unidades = (mu.unidades ?? []) as { posicion: number | null; identificacion: string | null; reemplazada: boolean }[];
  return {
    datos: {
      ot: { codigo: t(mu.otCodigo) },
      formulario: {
        numero: t(mu.numeroFormulario),
        lugar: t(mu.lugar),
        fecha_toma: mu.fechaToma ? fmtFechaHora(mu.fechaToma) : "—",
        horas: `${t(mu.horaInicio)} · ${t(mu.horaTermino)}`,
        responsable: t(mu.responsable),
        solicitado_por: t(mu.solicitadoPor),
        producto: t(mu.producto),
        especificacion_tecnica: t(mu.especificacionTecnica),
        protocolo_norma: t(mu.protocoloNorma),
        proveedor: t(mu.proveedor),
        guia_despacho: t(mu.guiaDespacho),
        lote: t(mu.identificacionLote),
        fecha_fabricacion: mu.fechaElaboracion ? fmtFecha(mu.fechaElaboracion) : "—",
        tamano_lote: `${t(mu.tamanoLote)} ${mu.unidadLote ? mu.unidadLote : ""}`,
        tamano_muestra: `${t(mu.tamanoMuestra)} ${mu.unidadMuestra ? mu.unidadMuestra : ""}`,
        norma_muestreo: t(mu.normaMuestreo),
        plan: mu.plan ? `nivel ${mu.plan.nivel ?? "—"} · letra código ${mu.plan.letra ?? "—"} · n ${mu.plan.n ?? "—"}` : "Sin plan NCh 44",
        cantidad_aleatoria: t(mu.cantidadAleatoria),
        cantidad_envase: t(mu.cantidadEnvase),
        sellos: (mu.sellos ?? []).length ? (mu.sellos as string[]).join(", ") : "—",
        detalle_muestras: t(mu.detalleMuestras),
        observaciones: t(mu.observaciones),
        con_unidades: unidades.length > 0,
        con_fotos: fotos.length > 0,
      },
    },
    bloques: {
      filas_unidades: unidades.map((u) => `<tr><th>${v(u.posicion)}</th><td>${v(u.identificacion)}${u.reemplazada ? " (reemplazada)" : ""}</td></tr>`).join(""),
      fotos: fotos
        .map((f) => `<figure><img src="data:${f.mime === "image/png" ? "image/png" : "image/jpeg"};base64,${f.datos}" alt="${v(f.pie ?? "Foto del muestreo")}"><figcaption>${v(f.pie)}</figcaption></figure>`)
        .join(""),
    },
  };
}

export const MUESTREO_FICHA_EJEMPLO = {
  mu: {
    otCodigo: "OT-PRUEBA-1",
    numeroFormulario: "FM-PRUEBA-01",
    lugar: "Bodega PRUEBA",
    fechaToma: "2026-12-01T13:30:00.000Z",
    horaInicio: "10:00",
    horaTermino: "11:00",
    responsable: "Muestreador PRUEBA",
    solicitadoPor: "Cliente PRUEBA",
    producto: "Producto PRUEBA",
    proveedor: "Proveedor PRUEBA",
    identificacionLote: "L-PRUEBA",
    fechaElaboracion: "2026-11-01",
    tamanoLote: 500,
    unidadLote: "cajas",
    tamanoMuestra: 13,
    unidadMuestra: "cajas",
    normaMuestreo: "NCh 44",
    plan: { nivel: "II", letra: "H", n: 50 },
    sellos: ["S-1", "S-2"],
    unidades: [{ posicion: 1, identificacion: "Caja 7", reemplazada: false }, { posicion: 2, identificacion: "Caja 9", reemplazada: true }],
  },
  fotos: [{ mime: "image/png", datos: "iVBORw0KGgo=", pie: "Foto PRUEBA" }] as Foto[],
};

export const DEF_MUESTREO_FICHA: DefinicionFija = {
  clave: "SIS-MUE-FICHA",
  nombre: "Formulario de selección y extracción de muestras",
  proceso: "Muestreo",
  unidad: "Sección Muestreo",
  entidad: "ot_muestreo",
  estado: "convertido",
  variables: VARIABLES_MUESTREO_FICHA,
  cuerpoInicial: CUERPO_MUESTREO_FICHA,
  ejemplo: () => contextoMuestreoFicha(MUESTREO_FICHA_EJEMPLO.mu, MUESTREO_FICHA_EJEMPLO.fotos),
  prueba: () => ({
    fijo: fichaFormularioHtml(MUESTREO_FICHA_EJEMPLO.mu, MUESTREO_FICHA_EJEMPLO.fotos),
    ctx: contextoMuestreoFicha(MUESTREO_FICHA_EJEMPLO.mu, MUESTREO_FICHA_EJEMPLO.fotos),
  }),
};
