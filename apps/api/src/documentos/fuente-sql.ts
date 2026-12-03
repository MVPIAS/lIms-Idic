import type { PrismaClient } from "@prisma/client";
import type { FuenteDocumental } from "./registro-documental.service";
import type { DocumentoARegistrar } from "./registro";

/**
 * Piezas para declarar una fuente del registro documental con SQL (sin
 * dependencias de otros módulos: la importan oficio, cotización y BPCH para
 * registrar su propia fuente).
 */

type Db = PrismaClient;

/** Huella de la copia firmada con FEA vigente (vacía si no hay). */
export const huellaFea = (origen: string) =>
  `COALESCE((SELECT f.hash_sha256 FROM documento_fea_archivo f WHERE f.origen = '${origen}' AND f.documento_id = x.id AND f.clase = 'firmado' AND f.vigente LIMIT 1), '')`;

/**
 * SQL de pendientes: filas `x` de `tabla` que cumplen `donde` y no tienen en el
 * gestor un documento de (entidad, tipo) con la misma huella. $1 = límite.
 */
export function sqlPendientes(p: { tabla: string; join?: string; donde: string; huella: string; entidad: string; tipo: string; orden?: string }): string {
  return `SELECT x.id::text AS id FROM ${p.tabla} x ${p.join ?? ""}
           WHERE ${p.donde}
             AND NOT EXISTS (SELECT 1 FROM doc_documento d
                              WHERE d.tenant_id = x.tenant_id AND d.entidad = '${p.entidad}' AND d.entidad_id = x.id
                                AND d.tipo_documental = '${p.tipo}' AND d.deleted_at IS NULL
                                AND d.huella_origen IS NOT DISTINCT FROM (${p.huella}))
           ORDER BY ${p.orden ?? "x.id"}
           LIMIT $1`;
}

/** Fuente armada a partir de su definición SQL y de cómo se obtiene el archivo. */
export function fuenteSql(def: {
  entidad: string;
  tipo: string;
  tabla: string;
  join?: string;
  /** Condición de «documento emitido» (alias x). */
  donde: string;
  huella: string;
  orden?: string;
  /** Columnas extra para construir (alias x y los del join). */
  columnas: string;
  construir: (db: Db, fila: any) => Promise<DocumentoARegistrar | null>;
}): FuenteDocumental {
  return {
    entidad: def.entidad,
    tipos: [def.tipo],
    async pendientes(db, limite) {
      const f = await db.$queryRawUnsafe<{ id: string }[]>(sqlPendientes(def), limite);
      return f.map((r) => r.id);
    },
    async construir(db, id) {
      const f = await db.$queryRawUnsafe<any[]>(
        `SELECT x.id::text AS id, x.tenant_id::text AS tenant_id, (${def.huella}) AS huella, ${def.columnas}
           FROM ${def.tabla} x ${def.join ?? ""}
          WHERE x.id = $1::uuid AND ${def.donde}`,
        id,
      );
      if (!f.length) return null;
      return def.construir(db, f[0]);
    },
  };
}


/** Unidad de un código fijo (D11, DCO, BPCH…) como subconsulta sobre el alias x. */
export const unidadCodigo = (codigo: string) => `(SELECT u.id FROM unidad u WHERE u.tenant_id = x.tenant_id AND u.codigo = '${codigo}' LIMIT 1)`;

/** Condición: el documento ya está en el gestor (para seguir sus anulaciones sin registrar borradores anulados). */
export const yaEnGestor = (entidad: string) =>
  `EXISTS (SELECT 1 FROM doc_documento d2 WHERE d2.tenant_id = x.tenant_id AND d2.entidad = '${entidad}' AND d2.entidad_id = x.id AND d2.deleted_at IS NULL)`;
