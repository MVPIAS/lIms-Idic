import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { createHash } from "crypto";
import { alEvento } from "../common/eventos";
import { accionRegistro, anioEmision, rutaSistema, type AccionRegistro, type DocumentoARegistrar } from "./registro";

// ===========================================================================
// Registro documental · lleva al gestor (doc_documento / doc_version) cada
// documento que el LIMS emite y cada adjunto con estructura (revisión del
// gestor 02-12-2026, contrato §4.6.1–§4.6.3). packages/db/align_gestor_sistema_0212.sql
//
// Cómo llega un documento:
//   · inmediato: el módulo que emite avisa con emitirEvento("documento.registrar",
//     { entidad, id }) después de confirmar su transacción; el aviso nunca alarga
//     ni rompe la emisión;
//   · de respaldo: cada GESTOR_SINCRONIZAR_MIN minutos (5 por defecto) se recorre
//     cada fuente buscando documentos emitidos que aún no están en el gestor o
//     cuya huella cambió (reemisión). Recupera avisos perdidos y lo emitido antes
//     de esta versión. Un recorrido no empieza si el anterior sigue en curso; dos
//     registros del mismo documento a la vez los ordena un candado de Postgres
//     por documento, y registrar es idempotente (mismo contenido = sin versión).
//
// Cada registro guarda el archivo en bytes (el PDF congelado, no se vuelve a
// dibujar) con su SHA-256 como versión PUBLICADA; si el contenido cambió, la
// anterior queda REEMPLAZADA. Los documentos de sistema son de solo lectura en
// el gestor: se cambian en su módulo.
// ===========================================================================

/** Una fuente de documentos (un tipo de documento del LIMS). */
export interface FuenteDocumental {
  /** Tabla de origen; es la «entidad» del aviso y de doc_documento. */
  entidad: string;
  /** Tipos documentales que registra (normalmente uno). */
  tipos: string[];
  /**
   * Ids de documentos emitidos que faltan o cambiaron: no tienen fila en el
   * gestor con la misma huella. Recibe el límite de filas por pasada.
   */
  pendientes(prisma: PrismaClient, limite: number): Promise<string[]>;
  /** Arma el documento (con el archivo) o null si ya no corresponde registrarlo. */
  construir(prisma: PrismaClient, id: string): Promise<DocumentoARegistrar[] | DocumentoARegistrar | null>;
}


/**
 * Registro de fuentes compartido por todo el proceso. Cada módulo dueño de un
 * documento registra su fuente (con sus propios servicios) al arrancar, sin
 * inyectar el gestor: así no hay dependencias circulares entre módulos.
 */
const FUENTES = new Map<string, FuenteDocumental>();
export function registrarFuenteDocumental(f: FuenteDocumental): void {
  FUENTES.set(f.entidad, f);
}

@Injectable()
export class RegistroDocumentalService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("RegistroDocumental");
  readonly prisma = new PrismaClient();
  private readonly fuentes = FUENTES;
  private reloj: NodeJS.Timeout | null = null;
  private quitarOyente: (() => void) | null = null;
  private corriendo = false;

  registrarFuente(f: FuenteDocumental) {
    registrarFuenteDocumental(f);
  }

  listaFuentes(): string[] {
    return [...this.fuentes.keys()];
  }

  onModuleInit() {
    const q1 = alEvento("documento.registrar", (e) => this.sincronizarUno(e.entidad, e.id));
    // Un informe o certificado que queda oficial con la última firma.
    const q2 = alEvento("documento.oficial", (e) => this.sincronizarUno("certificado", e.certificadoId));
    this.quitarOyente = () => {
      q1();
      q2();
    };
    const min = Number(process.env.GESTOR_SINCRONIZAR_MIN ?? "5");
    if (process.env.NODE_ENV !== "test" && min > 0) {
      // Primera pasada al minuto de arrancar (no compite con el arranque).
      setTimeout(() => this.sincronizarTodo().catch(() => undefined), 60_000).unref?.();
      this.reloj = setInterval(() => this.sincronizarTodo().catch(() => undefined), min * 60_000);
      this.reloj.unref?.();
    }
  }

  onModuleDestroy() {
    if (this.reloj) clearInterval(this.reloj);
    this.quitarOyente?.();
  }

  /** Registra un documento concreto de una fuente (aviso inmediato o reintento). */
  async sincronizarUno(entidad: string, id: string, reintento = true): Promise<AccionRegistro[]> {
    const f = this.fuentes.get(entidad);
    if (!f) return [];
    try {
      const r = await f.construir(this.prisma, id);
      // Un aviso dado dentro de la transacción de emisión puede llegar antes del
      // COMMIT (el documento aún no se ve emitido): se reintenta una vez a los 3 s.
      if (r == null && reintento) {
        setTimeout(() => this.sincronizarUno(entidad, id, false).catch(() => undefined), 3000).unref?.();
        return [];
      }
      const docs = r == null ? [] : Array.isArray(r) ? r : [r];
      const out: AccionRegistro[] = [];
      for (const d of docs) out.push((await this.registrar(d)).accion);
      return out;
    } catch (e: any) {
      // El recorrido periódico lo volverá a intentar.
      this.log.warn(`No se pudo registrar ${entidad} ${id}: ${e?.message ?? e}`);
      return [];
    }
  }

  /**
   * Recorre todas las fuentes. Devuelve cuántos documentos quedaron creados,
   * con versión nueva o sin cambios, por fuente.
   */
  async sincronizarTodo(limite = 200): Promise<Record<string, Record<AccionRegistro | "error", number>>> {
    if (this.corriendo) return {};
    this.corriendo = true;
    const resumen: Record<string, Record<AccionRegistro | "error", number>> = {};
    try {
      for (const f of this.fuentes.values()) {
        const r = (resumen[f.entidad] = { creado: 0, nueva_version: 0, sin_cambios: 0, error: 0 });
        let ids: string[] = [];
        try {
          ids = await f.pendientes(this.prisma, limite);
        } catch (e: any) {
          // Una fuente cuyo módulo no está instalado en este entorno (tabla ausente) se salta.
          this.log.warn(`Fuente ${f.entidad}: ${e?.message ?? e}`);
          r.error++;
          continue;
        }
        for (const id of ids) {
          const acc = await this.sincronizarUno(f.entidad, id, false);
          if (!acc.length) r.error++;
          for (const a of acc) r[a]++;
        }
      }
      return resumen;
    } finally {
      this.corriendo = false;
    }
  }

  /** Carpeta donde caen los documentos que se adjuntan desde la Carpeta de Trabajo de una OT. */
  carpetaAdjuntosOt(tenantId: string, unidadId: string | null, fechaOt: Date): Promise<string> {
    return this.carpetaSistema(this.prisma, { tenantId, unidadId, fechaEmision: fechaOt, grupo: "Documentos adjuntos a las OT" });
  }

  /** Carpeta del sistema para la unidad, el año y el grupo (la crea si falta). */
  async carpetaSistema(tx: any, d: Pick<DocumentoARegistrar, "tenantId" | "unidadId" | "fechaEmision" | "grupo">): Promise<string> {
    let unidad: { id: string; codigo: string; nombre: string } | null = null;
    if (d.unidadId) {
      const u = await tx.$queryRawUnsafe(`SELECT id, codigo, nombre FROM unidad WHERE id = $1::uuid`, d.unidadId);
      unidad = u[0] ?? null;
    }
    const ruta = rutaSistema({ unidad, anio: anioEmision(d.fechaEmision), grupo: d.grupo });
    let padre: string | null = null;
    for (const t of ruta) {
      const r: any[] = await tx.$queryRawUnsafe(
        `INSERT INTO doc_carpeta (tenant_id, padre_id, nombre, unidad_id, sistema, clave, descripcion)
         VALUES ($1::uuid, $2::uuid, $3, $4::uuid, TRUE, $5, $6)
         ON CONFLICT (tenant_id, clave) WHERE clave IS NOT NULL
         DO UPDATE SET nombre = doc_carpeta.nombre
         RETURNING id`,
        d.tenantId, padre, t.nombre, t.unidadId, t.clave, t.descripcion ?? null,
      );
      padre = r[0].id;
    }
    return padre!;
  }

  /**
   * Registra (o actualiza) un documento de sistema o adjunto. Idempotente: el
   * mismo contenido no crea versión nueva.
   */
  async registrar(d: DocumentoARegistrar): Promise<{ documentoId: string; version: number | null; accion: AccionRegistro }> {
    const hash = createHash("sha256").update(d.archivo.datos).digest("hex");
    return this.prisma.$transaction(async (tx) => {
      // Serializa los registros del mismo origen (aviso y recorrido a la vez).
      await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))::text`, `${d.entidad}:${d.entidadId}:${d.tipo}`);
      const previo: any[] = await tx.$queryRawUnsafe(
        `SELECT d.id, d.version_publicada,
                (SELECT v.hash_sha256 FROM doc_version v WHERE v.documento_id = d.id AND v.estado = 'PUBLICADA') AS hash_publicado
           FROM doc_documento d
          WHERE d.tenant_id = $1::uuid AND d.entidad = $2 AND d.entidad_id = $3::uuid AND d.tipo_documental = $4 AND d.deleted_at IS NULL`,
        d.tenantId, d.entidad, d.entidadId, d.tipo,
      );
      const p = previo[0] ?? null;
      const accion = accionRegistro(p ? { hashPublicado: p.hash_publicado } : null, hash);
      const meta = [
        d.titulo.slice(0, 200), d.numeroOficial ?? null, d.unidadId ?? null, d.otId ?? null, d.muestraId ?? null,
        d.clienteId ?? null, d.proyectoId ?? null, d.analisisId ?? null,
        d.fechaEmision ? new Date(d.fechaEmision) : null, d.estadoOrigen ?? null, d.huellaOrigen ?? null,
      ];
      let id: string;
      if (!p) {
        const carpetaId = await this.carpetaSistema(tx, d);
        const r: any[] = await tx.$queryRawUnsafe(
          `INSERT INTO doc_documento (tenant_id, codigo, carpeta_id, titulo, numero_oficial, unidad_id, ot_id, muestra_id, cliente_id,
                                      proyecto_id, analisis_id, fecha_emision, estado_origen, huella_origen,
                                      origen, tipo_documental, entidad, entidad_id, creado_por, version_publicada)
           VALUES ($1::uuid, 'DOC-' || $2::text || '-' || lpad(nextval('doc_documento_seq')::text, 5, '0'), $3::uuid,
                   $4, $5, $6::uuid, $7::uuid, $8::uuid, $9::uuid, $10::uuid, $11::uuid, $12::timestamptz, $13, $14,
                   $15, $16, $17, $18::uuid, $19::uuid, 1)
           RETURNING id`,
          d.tenantId, String(anioEmision(d.fechaEmision)), carpetaId, ...meta,
          d.origen, d.tipo, d.entidad, d.entidadId, d.usuarioId ?? null,
        );
        id = r[0].id;
        await this.insertarVersion(tx, d, id, 1, hash, d.comentario ?? "Emisión");
        return { documentoId: id, version: 1, accion };
      }
      id = p.id;
      await tx.$executeRawUnsafe(
        `UPDATE doc_documento SET titulo = $2, numero_oficial = $3, unidad_id = $4::uuid, ot_id = $5::uuid, muestra_id = $6::uuid,
                cliente_id = $7::uuid, proyecto_id = $8::uuid, analisis_id = $9::uuid, fecha_emision = COALESCE($10::timestamptz, fecha_emision),
                estado_origen = $11, huella_origen = $12, actualizado_en = now()
          WHERE id = $1::uuid`,
        id, ...meta,
      );
      if (accion === "sin_cambios") return { documentoId: id, version: p.version_publicada, accion };
      await tx.$queryRawUnsafe(`SELECT 1 FROM doc_documento WHERE id = $1::uuid FOR UPDATE`, id);
      const n: any[] = await tx.$queryRawUnsafe(`SELECT COALESCE(max(numero), 0) + 1 AS n FROM doc_version WHERE documento_id = $1::uuid`, id);
      const numero = Number(n[0].n);
      await tx.$executeRawUnsafe(`UPDATE doc_version SET estado = 'REEMPLAZADA' WHERE documento_id = $1::uuid AND estado = 'PUBLICADA'`, id);
      await this.insertarVersion(tx, d, id, numero, hash, d.comentario ?? "Reemisión");
      await tx.$executeRawUnsafe(`UPDATE doc_documento SET version_publicada = $2, actualizado_en = now() WHERE id = $1::uuid`, id, numero);
      return { documentoId: id, version: numero, accion };
    }, { timeout: 60_000 });
  }

  private async insertarVersion(tx: any, d: DocumentoARegistrar, documentoId: string, numero: number, hash: string, comentario: string) {
    await tx.$executeRawUnsafe(
      `INSERT INTO doc_version (tenant_id, documento_id, numero, nombre_archivo, mime, bytes, contenido, hash_sha256, estado,
                                comentario, subido_por, publicado_por, publicado_en)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, 'PUBLICADA', $9, $10::uuid, $10::uuid, now())`,
      d.tenantId, documentoId, numero, d.archivo.nombre.slice(0, 220), d.archivo.mime, d.archivo.datos.length, d.archivo.datos,
      hash, comentario.slice(0, 500), d.usuarioId ?? null,
    );
  }

  /** Solo actualiza el estado en el origen (p. ej. al anular), sin versión nueva. */
  async marcarEstado(tenantId: string, entidad: string, entidadId: string, estado: string) {
    await this.prisma.$executeRawUnsafe(
      `UPDATE doc_documento SET estado_origen = $4, actualizado_en = now()
        WHERE tenant_id = $1::uuid AND entidad = $2 AND entidad_id = $3::uuid AND deleted_at IS NULL`,
      tenantId, entidad, entidadId, estado,
    );
  }
}
