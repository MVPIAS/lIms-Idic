/**
 * Expediente de una evidencia para su certificado SAEC (RF-K07.1): peritajes,
 * cadena de custodia, hits IBIS, arma y unidad emisora. Lo usan la emisión
 * (saec.module.ts) y la vista previa de la plantilla SIS-SAEC-CERT.
 */
export async function cargarExpedienteCertificadoSaec(db: any, tenantId: string, id: string) {
  const [peritajes, movimientos, hits, armas, uEmisoras] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT p.*, u.nombre_completo AS perito_nombre
         FROM peritaje_balistico p
         LEFT JOIN usuario u ON u.id = p.perito_id
        WHERE p.tenant_id = $1::uuid AND p.evidencia_id = $2::uuid AND p.deleted_at IS NULL
        ORDER BY p.fecha_peritaje DESC`,
      tenantId, id,
    ) as Promise<any[]>,
    db.$queryRawUnsafe(
      `SELECT m.*, du.nombre_completo AS desde_usuario, hu.nombre_completo AS hacia_usuario
         FROM evidencia_movimiento m
         LEFT JOIN usuario du ON du.id = m.desde_usuario_id
         LEFT JOIN usuario hu ON hu.id = m.hacia_usuario_id
        WHERE m.tenant_id = $1::uuid AND m.evidencia_id = $2::uuid
        ORDER BY m.fecha ASC`,
      tenantId, id,
    ) as Promise<any[]>,
    db.$queryRawUnsafe(
      `SELECT h.*, ea.codigo AS evidencia_a_codigo, eb.codigo AS evidencia_b_codigo
         FROM ibis_hit h
         LEFT JOIN evidencia ea ON ea.id = h.evidencia_a_id
         LEFT JOIN evidencia eb ON eb.id = h.evidencia_b_id
        WHERE h.tenant_id = $1::uuid AND h.deleted_at IS NULL
          AND (h.evidencia_a_id = $2::uuid OR h.evidencia_b_id = $2::uuid)
        ORDER BY h.score DESC NULLS LAST`,
      tenantId, id,
    ) as Promise<any[]>,
    db.$queryRawUnsafe(
      `SELECT * FROM arma
        WHERE tenant_id = $1::uuid AND evidencia_id = $2::uuid AND deleted_at IS NULL
        LIMIT 1`,
      tenantId, id,
    ) as Promise<any[]>,
    db.$queryRawUnsafe(
      `SELECT u.nombre, p.nombre AS padre FROM unidad u LEFT JOIN unidad p ON p.id = u.padre_id
        WHERE u.tenant_id = $1::uuid AND u.codigo = 'D11' LIMIT 1`,
      tenantId,
    ) as Promise<{ nombre: string; padre: string | null }[]>,
  ]);
  const uEmisora = uEmisoras[0];
  const unidadEmisora = uEmisora ? [uEmisora.nombre, uEmisora.padre].filter(Boolean).join(" · ") : null;
  return { peritajes, movimientos, hits, armas, unidadEmisora };
}

/** Evidencia con su caso (to_jsonb), como la lee la emisión del certificado. */
export async function cargarEvidenciaSaec(db: any, tenantId: string, id: string): Promise<any | null> {
  const rows: any[] = await db.$queryRawUnsafe(
    `SELECT e.*, to_jsonb(c.*) AS caso
       FROM evidencia e
       LEFT JOIN saec_caso c ON c.id = e.caso_id
      WHERE e.id = $1::uuid AND e.tenant_id = $2::uuid AND e.deleted_at IS NULL
      LIMIT 1`,
    id, tenantId,
  );
  return rows[0] ?? null;
}
