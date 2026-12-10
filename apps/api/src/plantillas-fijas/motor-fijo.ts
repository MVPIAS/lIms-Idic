/**
 * Documentos del sistema con plantilla editable · reglas PURAS (motor-fijo.spec.ts).
 *
 * Hasta el 10-12-2026, 24 documentos (Metrología, SAEC/D11, oficio, documento
 * de cobro, tasa 1,5 %, listados BPCH, encuestas, solicitud de adquisición…)
 * tenían el formato escrito en el código: cambiar un texto exigía desarrollo.
 * Ahora cada uno es una plantilla del repositorio (tipo DOCUMENTO_SISTEMA,
 * REPID propio) con el mismo circuito que los informes: borrador → vista
 * previa con un registro real → aprobación por otra persona → vigente.
 *
 *  · El CÁLCULO sigue en el código: cada documento arma su contexto (datos ya
 *    formateados y bloques HTML de las partes repetidas, como las filas de una
 *    tabla). La plantilla solo decide la PRESENTACIÓN.
 *  · La versión inicial de cada plantilla (packages/db/align_plantillas_fijas_1012.sql)
 *    es `cuerpoInicial`, que con el motor da el mismo HTML que el formato fijo
 *    (lo prueba el spec de cada documento): nada cambia hasta que se apruebe
 *    otra versión.
 *  · Al emitir se usa la VIGENTE; si falla (marca mal escrita, variable que no
 *    existe…), la vigente anterior; sin ninguna utilizable o sin plantilla en
 *    la BD, el formato fijo del código.
 *
 * Mismo motor que los informes (template.engine.ts): `{{ruta}}` escapado,
 * `{{bloque}}` crudo generado por el código, `{{#si x}}…{{/si}}` y `{{#no x}}…{{/no}}`.
 */
import { renderizar } from "../plantilla-render/template.engine";

export const TIPO_DOCUMENTO_SISTEMA = "DOCUMENTO_SISTEMA";

/** Tipos de plantilla con formato propio: no son informes de OT ni se emiten desde «Emitir informe». */
export function esPlantillaPropia(tipo: string | null | undefined): boolean {
  return tipo === "COTIZACION" || tipo === TIPO_DOCUMENTO_SISTEMA;
}

export interface VariableFija {
  clave: string;
  descripcion: string;
  /** Bloque HTML generado por el código (no se escapa; no sirve en {{#si}}). */
  bloque?: boolean;
}

export interface ContextoFijo {
  datos: Record<string, unknown>;
  bloques: Record<string, string>;
}

export interface DefinicionFija {
  /** REPID de la plantilla (único por documento). */
  clave: string;
  nombre: string;
  /** Proceso y unidad que lo emite (para la pantalla y el inventario). */
  proceso: string;
  unidad: string;
  /** Tabla u objeto de origen: se guarda con la versión usada (plantilla_uso.entidad). */
  entidad: string;
  /**
   * convertido: todo el documento sale de la plantilla.
   * presentacion: el cálculo o una parte técnica sigue en el código (bloques) y solo la presentación pasa a plantilla.
   * no_convertido: sigue con el formato del código (ver `motivo`); no tiene plantilla en la BD.
   */
  estado: "convertido" | "presentacion" | "no_convertido";
  /** Qué quedó en el código y por qué (para presentacion / no_convertido). */
  motivo?: string;
  variables: VariableFija[];
  /** Versión 1: rendida con el contexto da el mismo HTML que el formato fijo. */
  cuerpoInicial: string;
  /** Contexto con datos PRUEBA: se usa para comprobar una versión antes de aprobarla. */
  ejemplo: () => ContextoFijo;
  /**
   * Los mismos datos PRUEBA dibujados con el formato fijo del código y como
   * contexto de la plantilla: la verificación compara los dos (texto del PDF).
   */
  prueba?: () => { fijo: string; ctx: ContextoFijo };
}

/* -------------------------------------------------------------- validación --- */

/**
 * Errores de un cuerpo de plantilla, en frases para la pantalla: cuerpo vacío,
 * marcas `{{…}}` mal escritas o sin cerrar, variables que el documento no
 * tiene, condicionales sin cerrar o anidados del mismo tipo (el motor no los
 * resuelve) y bloques usados como condición.
 */
export function validarCuerpoFijo(cuerpo: string | null | undefined, variables: VariableFija[]): string[] {
  const datos = new Set(variables.filter((v) => !v.bloque).map((v) => v.clave));
  const bloques = new Set(variables.filter((v) => v.bloque).map((v) => v.clave));
  const errores: string[] = [];
  const c = cuerpo ?? "";
  if (!c.trim()) return ["El cuerpo de la plantilla está vacío."];
  const marcas = [...c.matchAll(/\{\{([^{}]*)\}\}/g)];
  const abiertas = (c.match(/\{\{/g) ?? []).length;
  if (abiertas !== marcas.length) errores.push("Hay una marca «{{» sin su cierre «}}» (o con llaves de más).");
  const pila: { tipo: string; ruta: string }[] = [];
  for (const m of marcas) {
    const t = m[1].trim();
    let x: RegExpMatchArray | null;
    if ((x = t.match(/^#(si|no)\s+([A-Za-z0-9_.]+)$/))) {
      const [, tipo, ruta] = x;
      if (pila.some((p) => p.tipo === tipo))
        errores.push(`No se puede poner un {{#${tipo}}} dentro de otro {{#${tipo}}} (condición «${ruta}»).`);
      if (bloques.has(ruta)) errores.push(`La condición «${ruta}» es un bloque: use la variable de texto correspondiente.`);
      else if (!datos.has(ruta)) errores.push(`La condición usa la variable «${ruta}», que no existe en este documento.`);
      pila.push({ tipo, ruta });
    } else if ((x = t.match(/^\/(si|no)$/))) {
      const ultimo = pila.pop();
      if (!ultimo) errores.push(`Hay un {{/${x[1]}}} sin su {{#${x[1]} …}}.`);
      else if (ultimo.tipo !== x[1]) errores.push(`El {{#${ultimo.tipo} ${ultimo.ruta}}} se cierra con {{/${x[1]}}}.`);
    } else if (/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/.test(t)) {
      if (!datos.has(t) && !bloques.has(t)) errores.push(`La variable «{{${t}}}» no existe en este documento.`);
    } else {
      errores.push(`La marca «{{${m[1]}}}» está mal escrita.`);
    }
  }
  for (const p of pila) errores.push(`Falta cerrar {{#${p.tipo} ${p.ruta}}} con {{/${p.tipo}}}.`);
  return [...new Set(errores)];
}

/* ------------------------------------------------------------------ render --- */

/** Copia de objetos planos (las fechas y demás valores se conservan tal cual). */
function clonar(v: unknown): unknown {
  if (v === null || typeof v !== "object" || v instanceof Date) return v;
  if (Array.isArray(v)) return v.map(clonar);
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return v;
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = clonar(x);
  return o;
}

/** Pone `valor` en `obj` siguiendo la ruta `a.b.c` (crea los objetos que falten). */
function ponerRuta(obj: Record<string, unknown>, ruta: string, valor: unknown) {
  const partes = ruta.split(".");
  let o: any = obj;
  for (const p of partes.slice(0, -1)) {
    if (o[p] === null || o[p] === undefined || typeof o[p] !== "object") o[p] = {};
    o = o[p];
  }
  const ult = partes[partes.length - 1];
  if (o[ult] === undefined || o[ult] === null) o[ult] = "";
}

/**
 * Contexto con TODAS las variables documentadas presentes (vacías si el
 * documento no trae el dato), para que una variable válida nunca se tome por
 * inexistente. No modifica el original.
 */
export function completarContexto(ctx: ContextoFijo, variables: VariableFija[]): ContextoFijo {
  const datos = clonar(ctx.datos ?? {}) as Record<string, unknown>;
  for (const v of variables) if (!v.bloque) ponerRuta(datos, v.clave, "");
  const bloques = { ...(ctx.bloques ?? {}) };
  for (const v of variables) if (v.bloque && bloques[v.clave] === undefined) bloques[v.clave] = "";
  return { datos, bloques };
}

/** Cuerpo rendido con una versión. Lanza si la plantilla tiene errores o deja variables sin dato. */
export function renderCuerpoFijo(cuerpo: string, def: Pick<DefinicionFija, "variables">, ctx: ContextoFijo): string {
  const errores = validarCuerpoFijo(cuerpo, def.variables);
  if (errores.length) throw new Error(errores.join(" "));
  const c = completarContexto(ctx, def.variables);
  const r = renderizar(cuerpo, c.datos, c.bloques);
  if (r.faltantes.length) throw new Error(`Variables sin dato: ${r.faltantes.join(", ")}.`);
  return r.html;
}

/** Render tolerante para la vista previa: lo que se pueda, sin lanzar. */
export function renderTolerante(cuerpo: string, def: Pick<DefinicionFija, "variables">, ctx: ContextoFijo): string {
  const c = completarContexto(ctx, def.variables);
  return renderizar(cuerpo, c.datos, c.bloques).html;
}

/* --------------------------------------------------------------- versiones --- */

export interface VersionFija {
  id: string;
  numero: number;
  estado: string;
  cuerpoHtml: string | null;
}

export interface CuerpoFijoElegido {
  cuerpo: string;
  /** Versión usada; null = formato fijo del código. */
  version: { id: string; numero: number } | null;
  /** Versiones que fallaron y se saltaron. */
  avisos: string[];
}

/**
 * Cuerpo con la primera versión que rinda bien: la VIGENTE y, si falla, las
 * anteriores (RETIRADA, de la más reciente a la más antigua). Sin ninguna
 * utilizable, el formato fijo del código. Una versión sin cuerpo equivale al
 * formato fijo (queda registrada como usada).
 */
export function elegirCuerpoFijo(def: DefinicionFija, ctx: ContextoFijo, versiones: VersionFija[], formatoFijo: () => string): CuerpoFijoElegido {
  const avisos: string[] = [];
  for (const v of versiones) {
    if (!v.cuerpoHtml || !v.cuerpoHtml.trim()) return { cuerpo: formatoFijo(), version: { id: v.id, numero: v.numero }, avisos };
    try {
      return { cuerpo: renderCuerpoFijo(v.cuerpoHtml, def, ctx), version: { id: v.id, numero: v.numero }, avisos };
    } catch (e: any) {
      avisos.push(`La versión ${v.numero} de la plantilla ${def.clave} no se pudo usar: ${e?.message ?? e}`);
    }
  }
  return { cuerpo: formatoFijo(), version: null, avisos };
}

/**
 * Vista previa de una versión concreta (borrador incluido): si tiene errores
 * se muestra lo que se pueda con los avisos; sin cuerpo, el formato fijo.
 */
export function previaCuerpoFijo(def: DefinicionFija, ctx: ContextoFijo, version: { cuerpoHtml: string | null }, formatoFijo: () => string): { cuerpo: string; avisos: string[] } {
  if (!version.cuerpoHtml?.trim()) return { cuerpo: formatoFijo(), avisos: [] };
  const avisos = validarCuerpoFijo(version.cuerpoHtml, def.variables);
  if (!avisos.length) {
    try {
      return { cuerpo: renderCuerpoFijo(version.cuerpoHtml, def, ctx), avisos };
    } catch (e: any) {
      avisos.push(String(e?.message ?? e));
    }
  }
  avisos.push("Con estos errores la versión no se puede aprobar; si fuera la vigente, el documento saldría con la versión vigente anterior.");
  return { cuerpo: renderTolerante(version.cuerpoHtml, def, ctx), avisos };
}

/** Errores de una versión antes de aprobarla: validación y prueba con el ejemplo. */
export function erroresAntesDeAprobar(def: DefinicionFija, cuerpo: string | null | undefined): string[] {
  if (!cuerpo?.trim()) return [];
  const errores = validarCuerpoFijo(cuerpo, def.variables);
  if (errores.length) return errores;
  try {
    renderCuerpoFijo(cuerpo, def, def.ejemplo());
  } catch (e: any) {
    return [String(e?.message ?? e)];
  }
  return [];
}

/* ------------------------------------------------------------ comparación --- */

/**
 * HTML normalizado para comparar el formato fijo con la plantilla: los saltos
 * y espacios entre etiquetas no cambian el documento.
 */
export function normalizarHtml(html: string): string {
  return html.replace(/>\s+</g, "><").replace(/\s+/g, " ").trim();
}

/** Texto visible de un HTML (para comparar lo que se lee en el PDF). */
export function textoDeHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Párrafos escapados de un texto con saltos de línea (bloque habitual). */
export function parrafosHtml(t: unknown, separador: RegExp = /\r?\n/): string {
  return String(t ?? "")
    .split(separador)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => `<p>${escaparHtml(x)}</p>`)
    .join("");
}

function escaparHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
