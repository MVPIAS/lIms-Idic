/**
 * Bitácora por código de OT (contrato 4.2.1): lo que se hizo sobre una OT queda
 * registrado con el id de lo que se tocó (muestra, ensayo, eslabón de custodia,
 * alícuota, control de calidad, documento…), no siempre con el de la OT. Al buscar
 * por el código COMPLETO de una OT se reúnen esos ids para traer toda su historia.
 */
type Db = { $queryRawUnsafe: <T = unknown>(q: string, ...p: unknown[]) => Promise<T> };

/** Tope de ids (una OT con miles de ensayos no vuelve enorme la consulta). */
export const MAX_IDS_OT = 5000;

/** Tablas que cuelgan de la OT, de sus muestras o de sus ensayos (los nombres son fijos, no entran del usuario). */
const POR_OT = ["qc_control", "certificado", "orden_interna", "ot_analista", "ot_documento_registro", "ot_firma", "ot_foto", "formulario_tecnico", "no_conformidad", "aviso", "oficio", "documento_despacho", "ot_interna", "ot_muestreo", "ot_costo_real", "agenda_evento", "met_ot_instrumento"];
const POR_MUESTRA = ["muestra_custodia", "alicuota", "muestra_distribucion", "movimiento_consumible"];
const POR_RESULTADO = ["resultado_reanalisis", "planilla_ejecucion", "consumo_pendiente"];

export function sqlIdsDeOt(): string {
  return `
    WITH o AS (SELECT id FROM orden_trabajo WHERE upper(codigo) = upper($1) AND tenant_id = COALESCE($2::uuid, tenant_id)),
         m AS (SELECT id FROM muestra WHERE ot_id IN (SELECT id FROM o)),
         r AS (SELECT id FROM resultado WHERE ot_id IN (SELECT id FROM o) OR muestra_id IN (SELECT id FROM m))
    SELECT DISTINCT id::text AS id FROM (
      SELECT id FROM o UNION ALL SELECT id FROM m UNION ALL SELECT id FROM r
      ${POR_OT.map((t) => `UNION ALL SELECT id FROM ${t} WHERE ot_id IN (SELECT id FROM o)`).join("\n      ")}
      ${POR_MUESTRA.map((t) => `UNION ALL SELECT id FROM ${t} WHERE muestra_id IN (SELECT id FROM m)`).join("\n      ")}
      ${POR_RESULTADO.map((t) => `UNION ALL SELECT id FROM ${t} WHERE resultado_id IN (SELECT id FROM r)`).join("\n      ")}
      UNION ALL SELECT mv.id FROM alicuota_movimiento mv JOIN alicuota a ON a.id = mv.alicuota_id WHERE a.muestra_id IN (SELECT id FROM m)
    ) x LIMIT ${MAX_IDS_OT}`;
}

/** Ids de la OT y de todo lo que cuelga de ella; vacío si el texto no es el código de una OT. */
export async function idsDeOt(db: Db, codigo: string, tenantId: string | null | undefined): Promise<string[]> {
  const c = codigo.trim();
  if (c.length < 4) return [];
  const f = await db.$queryRawUnsafe<{ id: string }[]>(sqlIdsDeOt(), c, tenantId ?? null);
  return f.map((x) => x.id);
}
