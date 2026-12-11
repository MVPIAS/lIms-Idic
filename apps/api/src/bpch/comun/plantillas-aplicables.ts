/**
 * BPCHB-02 (recorrido v6) · Plantillas que se ofrecen al emitir un documento de
 * una OT del BPCH (reglas PURAS, probadas en plantillas-aplicables.spec.ts).
 *
 * Las plantillas heredadas no guardan su laboratorio. Las del certificado de
 * control con el formato de las sucursales (PL-07, align_originales_idic_1012.sql)
 * están repartidas en 10 REPID con unas 30 variantes de nombre (con y sin
 * tilde) y TODAS llevan el mismo formato vigente: se ofrece una sola, la más
 * usada (o, sin uso, la de nombre «Certificado de control»). Para una OT del
 * BPCH la lista se limita a esa y a las plantillas propias del BPCH (Informe de
 * Inspección, Certificado de Conformidad, incumplimiento, rechazo); el resto
 * queda a un clic («Ver todas las plantillas») por si se necesita.
 */

/** REPID del certificado de control BPCH (PL-07), con tipo CERTIFICADO. */
export const REPIDS_CERTIFICADO_CONTROL = ["inbas", "i2bas", "STGO1", "ret2", "RET2", "SSTG2", "SSTG3", "SSTG4", "VEL2", "cervt"] as const;

/** REPID propios de los documentos del BPCH. */
export const REPIDS_BPCH = ["SCCII", "SCCCC", "SCCDG", "SCCID", "SCCIN", "BPCH-RECH"] as const;

/** Tipos de documento propios del BPCH. */
export const TIPOS_DOCUMENTO_BPCH = ["INFORME_INSPECCION", "CERTIFICADO_CONFORMIDAD", "INFORME_INCUMPLIMIENTO", "INFORME_RECHAZO"] as const;

export interface PlantillaFila {
  id: string;
  repid: string | null;
  nombre: string | null;
  tipo: string | null;
  tipoDocumento?: string | null;
  usos?: number | null;
}

const norm = (s: string | null | undefined) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export const esCertificadoControl = (p: PlantillaFila) =>
  String(p.tipo ?? "").toUpperCase() === "CERTIFICADO" && (REPIDS_CERTIFICADO_CONTROL as readonly string[]).includes(String(p.repid ?? "").trim());

/** La plantilla del certificado de control que se ofrece: la más usada; sin uso, la que dice «control». */
export function certificadoControlCanonico(filas: PlantillaFila[]): PlantillaFila | null {
  const cands = filas.filter(esCertificadoControl);
  if (!cands.length) return null;
  const puntaje = (p: PlantillaFila) => [Number(p.usos ?? 0), /control/.test(norm(p.nombre)) ? 1 : 0, p.repid === "inbas" ? 1 : 0, /[áéíóú]/i.test(p.nombre ?? "") ? 1 : 0];
  return [...cands].sort((a, b) => {
    const x = puntaje(a);
    const y = puntaje(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
    return String(a.nombre ?? "").localeCompare(String(b.nombre ?? ""), "es");
  })[0];
}

/** ¿La plantilla es propia del BPCH (sin contar las variantes del certificado de control)? */
export const esPlantillaBpch = (p: PlantillaFila) =>
  (REPIDS_BPCH as readonly string[]).includes(String(p.repid ?? "").trim().toUpperCase()) ||
  (TIPOS_DOCUMENTO_BPCH as readonly string[]).includes(String(p.tipoDocumento ?? "").toUpperCase());

/**
 * Ids de las plantillas que se ofrecen para una OT de la rama indicada, la
 * propuesta en primer lugar. `null` = sin filtro (otras ramas).
 */
export function plantillasAplicables(rama: "bpch" | "d11" | null, filas: PlantillaFila[]): { ids: string[]; propuesta: string | null } | null {
  if (rama !== "bpch") return null;
  const cc = certificadoControlCanonico(filas);
  const propias = filas.filter((p) => !esCertificadoControl(p) && esPlantillaBpch(p));
  const ids = [...(cc ? [cc.id] : []), ...propias.map((p) => p.id)];
  return { ids, propuesta: cc?.id ?? propias.find((p) => String(p.repid ?? "").toUpperCase() === "SCCII")?.id ?? null };
}
