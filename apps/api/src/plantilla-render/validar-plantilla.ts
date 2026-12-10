/**
 * Validación de una versión de plantilla ANTES de aprobarla (todos los tipos).
 *
 * Lo que se comprueba, y nada más (es lo que dice la pantalla):
 *   1. Marcas bien escritas: cada «{{» tiene su «}}» y dentro solo hay una
 *      variable (`cliente.nombre`), una condición (`#si ruta` / `#no ruta`) o
 *      su cierre (`/si`, `/no`).
 *   2. Condiciones bien cerradas: cada {{#si}} / {{#no}} se cierra con el suyo,
 *      sin cierres sueltos ni un {{#si}} dentro de otro {{#si}} (el motor no
 *      lo resuelve).
 *   3. Variables conocidas: cada variable y cada condición existe en los datos
 *      del documento (o es un bloque que dibuja el sistema). En los informes y
 *      certificados de OT se comprueba contra los datos reales de una OT de
 *      prueba; en la cotización, los documentos del sistema y los correos,
 *      contra la lista documentada de su tipo.
 *   4. Sin scripts ni atributos de eventos (onclick=…).
 *   5. Render de prueba: la versión se dibuja con esos datos y no falla.
 *
 * Funciones puras (validar-plantilla.spec.ts).
 */

/** Bloques que añaden otros módulos solo en sus OT (formularios LRB/AQL, prototipos BPCH, certificado por arma). */
export const BLOQUES_MODULOS = ["tabla_ensayos", "tabla_disparos", "tabla_exigencia", "tabla_reemplazos", "tabla_aql", "qr_verificacion", "ibis_arma"] as const;
/** Datos que añaden otros módulos solo en sus OT: su contenido no se puede comprobar con cualquier OT. */
export const DATOS_MODULOS = ["prototipo", "lrb", "aql", "arma", "bpch"] as const;

export interface ReglasMarcas {
  /** ¿Existe la variable (o la ruta de la condición)? */
  conocida: (ruta: string) => boolean;
  /** ¿Es un bloque HTML del sistema? (vale como variable, no como condición). */
  esBloque: (ruta: string) => boolean;
  /** Para los mensajes: «en este documento», «en la etapa …». */
  ambito?: string;
}

/** Errores de marcas, condiciones y variables de un cuerpo (puntos 1–3). */
export function erroresMarcas(cuerpo: string | null | undefined, r: ReglasMarcas): string[] {
  const c = cuerpo ?? "";
  const donde = r.ambito ?? "en este documento";
  const errores: string[] = [];
  const marcas = [...c.matchAll(/\{\{([^{}]*)\}\}/g)];
  const abiertas = (c.match(/\{\{/g) ?? []).length;
  const cerradas = (c.match(/\}\}/g) ?? []).length;
  if (abiertas !== marcas.length || cerradas !== marcas.length) errores.push("Hay una marca «{{» sin su cierre «}}» (o con llaves de más).");
  const pila: { tipo: string; ruta: string }[] = [];
  for (const m of marcas) {
    const t = m[1].trim();
    let x: RegExpMatchArray | null;
    if ((x = t.match(/^#(si|no)\s+([A-Za-z0-9_.]+)$/))) {
      const [, tipo, ruta] = x;
      if (pila.some((p) => p.tipo === tipo)) errores.push(`No se puede poner un {{#${tipo}}} dentro de otro {{#${tipo}}} (condición «${ruta}»).`);
      if (r.esBloque(ruta)) errores.push(`La condición «${ruta}» es un bloque: use una variable de texto.`);
      else if (!r.conocida(ruta)) errores.push(`La condición usa la variable «${ruta}», que no existe ${donde}.`);
      pila.push({ tipo, ruta });
    } else if ((x = t.match(/^\/(si|no)$/))) {
      const ultimo = pila.pop();
      if (!ultimo) errores.push(`Hay un {{/${x[1]}}} sin su {{#${x[1]} …}}.`);
      else if (ultimo.tipo !== x[1]) errores.push(`El {{#${ultimo.tipo} ${ultimo.ruta}}} se cierra con {{/${x[1]}}}.`);
    } else if (/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/.test(t)) {
      if (!r.esBloque(t) && !r.conocida(t)) errores.push(`La variable «{{${t}}}» no existe ${donde}.`);
    } else {
      errores.push(`La marca «{{${m[1]}}}» está mal escrita.`);
    }
  }
  for (const p of pila) errores.push(`Falta cerrar {{#${p.tipo} ${p.ruta}}} con {{/${p.tipo}}}.`);
  return [...new Set(errores)];
}

/** Punto 4. */
export function erroresScripts(cuerpo: string | null | undefined): string[] {
  return /<script|javascript:|\son\w+\s*=/i.test(cuerpo ?? "") ? ["La plantilla no puede llevar scripts ni atributos de eventos (onclick=…)."] : [];
}

/**
 * ¿La ruta existe en los datos de la OT de prueba? Solo es desconocida si en
 * algún tramo un objeto no tiene esa clave. Si el camino llega a un valor vacío
 * (null, un texto, un objeto vacío…) antes del final, la ruta se da por buena:
 * con otra OT puede tener dato. Las claves de otros módulos ausentes en esta OT
 * también.
 */
export function rutaConocida(datos: Record<string, unknown>, ruta: string, modulos: readonly string[] = DATOS_MODULOS): boolean {
  const partes = ruta.split(".");
  if (!Object.prototype.hasOwnProperty.call(datos, partes[0]) && modulos.includes(partes[0])) return true;
  let actual: unknown = datos;
  for (const p of partes) {
    if (p === "__proto__" || p === "constructor" || p === "prototype") return false;
    if (actual === null || actual === undefined || typeof actual !== "object") return true;
    // Objeto vacío en esta OT (p. ej. `bpch` en una OT que no es de BPCH): no se puede comprobar.
    if (Object.keys(actual as object).length === 0) return true;
    if (!Object.prototype.hasOwnProperty.call(actual, p)) return false;
    actual = (actual as Record<string, unknown>)[p];
  }
  return true;
}

/** Errores de un informe o certificado de OT contra los datos de la OT de prueba. */
export function erroresInforme(
  cuerpo: string | null | undefined,
  prueba: { datos: Record<string, unknown>; bloques: string[] },
  bloquesMotor: readonly string[],
): string[] {
  const bloques = new Set<string>([...prueba.bloques, ...bloquesMotor, ...BLOQUES_MODULOS]);
  return [
    ...erroresMarcas(cuerpo, { conocida: (r) => rutaConocida(prueba.datos, r), esBloque: (r) => bloques.has(r) }),
    ...erroresScripts(cuerpo),
  ];
}

/** Errores sin OT de prueba (no hay ninguna): solo marcas, condiciones y scripts. */
export function erroresEstructura(cuerpo: string | null | undefined): string[] {
  return [...erroresMarcas(cuerpo, { conocida: () => true, esBloque: () => false }), ...erroresScripts(cuerpo)];
}
