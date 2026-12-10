/**
 * Documentos del sistema con plantilla editable · lectura de versiones y
 * registro de la versión usada. Sin Nest ni catálogo: lo importan los
 * generadores de cada módulo (y el gestor documental) sin ciclos.
 */
import { Logger } from "@nestjs/common";
import { TIPO_DOCUMENTO_SISTEMA, elegirCuerpoFijo, type ContextoFijo, type CuerpoFijoElegido, type DefinicionFija, type VersionFija } from "./motor-fijo";

const logger = new Logger("PlantillasFijas");

/**
 * Versiones utilizables de la plantilla del documento, en orden de preferencia
 * (vigente primero, luego las retiradas más recientes). Lista vacía si la BD
 * aún no tiene la plantilla o está desactivada (se usa el formato fijo).
 */
export async function versionesFijas(db: any, tenantId: string | null | undefined, clave: string): Promise<VersionFija[]> {
  if (!tenantId) return [];
  try {
    return await db.$queryRawUnsafe(
      `SELECT v.id, v.numero, v.estado, v.cuerpo_html AS "cuerpoHtml"
         FROM plantilla_informe_version v
        WHERE v.plantilla_id = (
                SELECT p.id FROM plantilla_informe p
                 WHERE p.tenant_id = $1::uuid AND p.tipo = $2 AND p.repid = $3 AND p.activo AND p.deleted_at IS NULL
                 ORDER BY p.created_at, p.id LIMIT 1)
          AND v.estado IN ('VIGENTE', 'RETIRADA')
        ORDER BY (v.estado = 'VIGENTE') DESC, v.aprobado_en DESC NULLS LAST, v.numero DESC
        LIMIT 6`,
      tenantId,
      TIPO_DOCUMENTO_SISTEMA,
      clave,
    );
  } catch {
    return [];
  }
}

export interface UsoPlantilla {
  /** Registro de origen (id de la fila, o clave compuesta si el documento no tiene fila propia). */
  entidadId: string;
  usuarioId?: string | null;
}

/**
 * Anota que el registro `entidadId` se emitió con la versión `versionId`. Una
 * fila por versión y registro (volver a descargar el mismo documento con la
 * misma versión no duplica). Nunca hace fallar la emisión.
 */
export async function registrarUsoPlantilla(
  db: any,
  p: { tenantId: string; versionId: string; entidad: string; entidadId: string; usuarioId?: string | null },
): Promise<void> {
  try {
    await db.$executeRawUnsafe(
      `INSERT INTO plantilla_uso (tenant_id, plantilla_version_id, entidad, entidad_id, emitido_por)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid)
       ON CONFLICT (plantilla_version_id, entidad, entidad_id)
       DO UPDATE SET ultimo_uso = now(), veces = plantilla_uso.veces + 1`,
      p.tenantId,
      p.versionId,
      p.entidad.slice(0, 40),
      p.entidadId.slice(0, 200),
      p.usuarioId ?? null,
    );
  } catch (e: any) {
    logger.warn(`No se pudo anotar la versión de plantilla usada (${p.entidad} ${p.entidadId}): ${e?.message ?? e}`);
  }
}

/** Versión de plantilla con que se emitió por última vez un registro (null si nunca). */
export async function versionUsada(db: any, tenantId: string, entidad: string, entidadId: string): Promise<{ id: string; numero: number; repid: string } | null> {
  try {
    const f = await db.$queryRawUnsafe(
      `SELECT v.id, v.numero, p.repid
         FROM plantilla_uso u
         JOIN plantilla_informe_version v ON v.id = u.plantilla_version_id
         JOIN plantilla_informe p ON p.id = v.plantilla_id
        WHERE u.tenant_id = $1::uuid AND u.entidad = $2 AND u.entidad_id = $3
        ORDER BY u.ultimo_uso DESC LIMIT 1`,
      tenantId,
      entidad,
      entidadId,
    );
    return f[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Cuerpo del documento con la plantilla vigente del tenant (o la anterior si
 * falla, o el formato fijo). Con `uso`, anota la versión usada.
 */
export async function cuerpoFijo(
  db: any,
  tenantId: string | null | undefined,
  def: DefinicionFija,
  ctx: ContextoFijo | (() => ContextoFijo),
  formatoFijo: () => string,
  uso?: UsoPlantilla | null,
): Promise<CuerpoFijoElegido> {
  const versiones = await versionesFijas(db, tenantId, def.clave);
  if (!versiones.length) return { cuerpo: formatoFijo(), version: null, avisos: [] };
  const c = typeof ctx === "function" ? ctx() : ctx;
  const r = elegirCuerpoFijo(def, c, versiones, formatoFijo);
  for (const a of r.avisos) logger.warn(a);
  if (r.version && uso?.entidadId && tenantId)
    await registrarUsoPlantilla(db, { tenantId, versionId: r.version.id, entidad: def.entidad, entidadId: uso.entidadId, usuarioId: uso.usuarioId });
  return r;
}
