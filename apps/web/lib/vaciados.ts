/**
 * Campos que el usuario dejó VACÍOS al editar: tenían valor y ya no. Viajan como
 * `null` para que la API los guarde vacíos (o responda por qué no se puede); antes
 * se omitían y la pantalla decía «Cambios guardados.» sin guardar el cambio.
 */
export interface CampoVaciable {
  name: string;
  tipo?: string;
  requerido?: boolean;
  soloLecturaEnEdicion?: boolean;
}

const vacio = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

export function camposVaciados(campos: CampoVaciable[], original: Record<string, any>, form: Record<string, any>): string[] {
  return campos
    .filter((c) => c.tipo !== "checkbox" && !c.requerido && !c.soloLecturaEnEdicion && !vacio(original[c.name]) && vacio(form[c.name]))
    .map((c) => c.name);
}

/** Añade al cuerpo los campos vaciados que la pantalla no envía (o envía como texto vacío). */
export function agregarVaciados(payload: Record<string, any>, vaciados: string[]): Record<string, any> {
  const out = { ...payload };
  for (const c of vaciados) if (vacio(out[c])) out[c] = null;
  return out;
}
