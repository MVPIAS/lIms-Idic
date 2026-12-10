import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { createHash } from "crypto";
import { anioChile, SQL_ZONA } from "../common/fecha-chile";
import { AlcanceService } from "../rbac/alcance.service";
import { esDeSoloLectura } from "./registro";
import { arbolCarpetas, condicionOtEnAlcance, condicionSinSaec, resolverVeSaec, derechosDocumento, esDescendiente, gestionaEnUnidad, nombreSeguro, subarbol, tipoArchivo, type CarpetaFila, type CarpetaNodo } from "./gestor";

// ===========================================================================
// Gestor documental (contrato §4.6.1, §4.6.2, §4.6.3) · packages/db/align_gestor_documental.sql
//
// Quién ve qué:
//   · una carpeta con unidad (propia o heredada) solo la ven quienes tienen esa
//     unidad en su alcance; los perfiles globales lo ven todo;
//   · un documento vinculado a una OT o a una muestra solo lo ven quienes tienen
//     la unidad de la OT en su alcance (como la propia OT), esté en la carpeta
//     que esté (condicionOtEnAlcance);
//   · un documento «restringido» solo lo ven quienes figuran en doc_acceso,
//     quien lo creó y los perfiles globales con documento.gestionar;
//   · quien solo tiene documento.ver ve y descarga solo documentos con versión
//     PUBLICADA (un documento aún en borrador no le aparece); los borradores y
//     versiones anteriores, quien puede editar el documento;
//   · el permiso por documento «Ver y editar» (doc_acceso.nivel = 'editar')
//     deja subir y publicar versiones y cambiar título, descripción y vínculos
//     aunque la persona no tenga documento.gestionar; mover de carpeta, cambiar
//     permisos y eliminar siguen siendo de quien gestiona (derechosDocumento).
//   · documento.gestionar vale en las unidades donde se tiene (por rol o por
//     permiso puntual): crear y cambiar carpetas, subir y administrar
//     documentos solo en carpetas de esas unidades. Las carpetas sin unidad
//     (comunes) y la raíz las gestiona solo un perfil global.
// Todos los valores viajan como parámetros posicionales.
// ===========================================================================

type Archivo = { originalname?: string; mimetype?: string; buffer?: Buffer; size?: number } | undefined;

const tenantDe = (req: any): string => {
  const id = req?.user?.tenantId;
  if (!id) throw new NotFoundException("Tenant no resuelto en el token");
  return id;
};
const usuarioDe = (req: any): string | null => req?.user?.sub ?? req?.user?.id ?? null;
const esSuper = (req: any) => (req?.user?.roles ?? []).includes("SUPERADMIN");
const tiene = (req: any, p: string) => esSuper(req) || (req?.user?.permisos ?? []).includes(p);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOpcional = (v: unknown, que: string): string | null => {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !UUID_RE.test(v)) throw new BadRequestException(`${que} inválido.`);
  return v;
};
const texto = (v: unknown, max: number, que: string, obligatorio = false): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) {
    if (obligatorio) throw new BadRequestException(`Indique ${que}.`);
    return null;
  }
  if (s.length > max) throw new BadRequestException(`${que[0].toUpperCase()}${que.slice(1)}: como máximo ${max} caracteres.`);
  return s;
};
const verdadero = (v: unknown) => v === true || v === "true" || v === "1" || v === "si";

export interface FiltrosGestor {
  carpetaId?: string;
  otId?: string;
  otCodigo?: string;
  muestraId?: string;
  clienteId?: string;
  proyectoId?: string;
  unidadId?: string;
  tipo?: string;
  origen?: string;
  desde?: string;
  hasta?: string;
  texto?: string;
  subcarpetas?: string;
  orden?: string;
}

interface Contexto {
  tenantId: string;
  usuarioId: string | null;
  unidades: string[] | null; // null = global
  gestiona: boolean;
  /** Unidades donde gestiona documentos; null = en todas (perfil global). */
  gestionaEn: string[] | null;
  /** ¿Ve certificados SAEC (ámbito D11 + evidencia.ver)? (pentest SAST-10) */
  veSaec: boolean;
}

@Injectable()
export class GestorDocumentalService {
  readonly prisma = new PrismaClient();

  constructor(private readonly alcance: AlcanceService) {}

  private async ctx(req: any): Promise<Contexto> {
    const gestiona = tiene(req, "documento.gestionar");
    return {
      tenantId: tenantDe(req),
      usuarioId: usuarioDe(req),
      unidades: await this.alcance.filtroUnidades(req, "documento.ver"),
      gestiona,
      gestionaEn: gestiona ? (esSuper(req) ? null : await this.alcance.filtroUnidades(req, "documento.gestionar")) : [],
      veSaec: await resolverVeSaec(this.alcance, req),
    };
  }

  /** ¿Gestiona documentos en esta unidad? (null = carpeta común: solo el perfil global). */
  private gestionaEn(k: Contexto, unidadId: string | null | undefined) {
    return gestionaEnUnidad(k.gestiona, k.gestionaEn, unidadId ?? null);
  }

  /** Carpetas (de las visibles) donde la persona gestiona documentos. */
  private gestionables(k: Contexto, vis: CarpetaNodo[]): string[] {
    return vis.filter((c) => this.gestionaEn(k, c.unidadEfectiva)).map((c) => c.id);
  }

  private exigirGestion(k: Contexto, unidadId: string | null | undefined, que: string) {
    if (!this.gestionaEn(k, unidadId))
      throw new ForbiddenException(
        unidadId
          ? `No gestiona documentos en la unidad de ${que}.`
          : `${que[0].toUpperCase()}${que.slice(1)} es común (sin unidad): la gestiona un perfil global (Calidad, Dirección o Administración).`,
      );
  }

  /* ----------------------------------------------------------- carpetas --- */

  private async filasCarpetas(tenantId: string): Promise<(CarpetaFila & { descripcion: string | null; sistema: boolean })[]> {
    const f = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, padre_id, nombre, unidad_id, descripcion, sistema FROM doc_carpeta WHERE tenant_id = $1::uuid AND deleted_at IS NULL`,
      tenantId,
    );
    return f.map((x) => ({ id: x.id, padreId: x.padre_id, nombre: x.nombre, unidadId: x.unidad_id, descripcion: x.descripcion, sistema: !!x.sistema }));
  }

  private visible(c: CarpetaNodo, k: Contexto) {
    return !k.unidades || !c.unidadEfectiva || k.unidades.includes(c.unidadEfectiva);
  }

  /** Carpetas visibles. Una carpeta oculta oculta también su subárbol. */
  private async carpetasVisibles(k: Contexto): Promise<CarpetaNodo[]> {
    const filas = await this.filasCarpetas(k.tenantId);
    const arbol = arbolCarpetas(filas);
    const ocultas = new Set<string>();
    for (const c of arbol) if (!this.visible(c, k)) for (const id of subarbol(filas, c.id)) ocultas.add(id);
    return arbol.filter((c) => !ocultas.has(c.id));
  }

  private async carpeta(k: Contexto, id: string): Promise<CarpetaNodo> {
    const c = (await this.carpetasVisibles(k)).find((x) => x.id === id);
    if (!c) throw new NotFoundException("Carpeta no encontrada.");
    return c;
  }

  async arbol(req: any) {
    const k = await this.ctx(req);
    const vis = await this.carpetasVisibles(k);
    // Cuenta solo los documentos que esta persona ve (restringidos y borradores aparte).
    const argsCuenta: any[] = [k.tenantId];
    const wCuenta = this.condicionVisible(k, vis.map((c) => c.id), argsCuenta, this.gestionables(k, vis));
    const cuenta = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT d.carpeta_id, count(*)::int AS n FROM doc_documento d WHERE d.tenant_id = $1::uuid AND d.deleted_at IS NULL ${wCuenta} GROUP BY d.carpeta_id`,
      ...argsCuenta,
    );
    const n = new Map(cuenta.map((x) => [x.carpeta_id, x.n]));
    const unidades = await this.prisma.$queryRawUnsafe<any[]>(`SELECT id, codigo, nombre FROM unidad WHERE tenant_id = $1::uuid`, k.tenantId);
    const u = new Map(unidades.map((x) => [x.id, `${x.codigo} · ${x.nombre}`]));
    return {
      puedeGestionar: k.gestiona,
      gestionaRaiz: k.gestiona && k.gestionaEn === null,
      // Unidades donde gestiona (null = todas): las que puede dar a una carpeta.
      gestionaEn: k.gestiona ? k.gestionaEn : [],
      carpetas: vis.map((c) => ({
        ...c,
        gestionable: !c.sistema && this.gestionaEn(k, c.unidadEfectiva),
        unidad: c.unidadId ? u.get(c.unidadId) ?? null : null,
        unidadHeredada: !c.unidadId && c.unidadEfectiva ? u.get(c.unidadEfectiva) ?? null : null,
        documentos: n.get(c.id) ?? 0,
      })),
    };
  }

  private async exigirUnidadPropia(k: Contexto, unidadId: string | null) {
    if (unidadId && k.gestionaEn && !k.gestionaEn.includes(unidadId))
      throw new ForbiddenException("Solo puede restringir carpetas a unidades donde gestiona documentos.");
  }

  async crearCarpeta(req: any, b: any) {
    const k = await this.ctx(req);
    const nombre = texto(b?.nombre, 120, "el nombre de la carpeta", true)!;
    if (/[\/\\]/.test(nombre)) throw new BadRequestException("El nombre no puede llevar / ni \\.");
    const padreId = uuidOpcional(b?.padreId, "Carpeta padre");
    const padre = padreId ? await this.carpeta(k, padreId) : null;
    if (padre) this.exigirCarpetaManual(padre);
    else if (k.gestionaEn) throw new ForbiddenException("Las carpetas raíz las crea un perfil global (Calidad, Dirección o Administración).");
    const unidadId = uuidOpcional(b?.unidadId, "Unidad");
    await this.exigirUnidadPropia(k, unidadId);
    // La carpeta nueva queda en la unidad indicada o en la que hereda del padre.
    this.exigirGestion(k, unidadId ?? padre?.unidadEfectiva, "la carpeta");
    try {
      const r = await this.prisma.$queryRawUnsafe<any[]>(
        `INSERT INTO doc_carpeta (tenant_id, padre_id, nombre, descripcion, unidad_id, creado_por)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6::uuid) RETURNING id`,
        k.tenantId, padreId, nombre, texto(b?.descripcion, 500, "la descripción"), unidadId, k.usuarioId,
      );
      return { id: r[0].id };
    } catch (e: any) {
      if (/23505/.test(String(e?.message ?? ""))) throw new ConflictException("Ya existe una carpeta con ese nombre en el mismo lugar.");
      throw e;
    }
  }

  /** Las carpetas del sistema las crea y ordena el LIMS: no se tocan a mano ni reciben subidas. */
  private exigirCarpetaManual(c: CarpetaNodo) {
    if (c.sistema)
      throw new ForbiddenException("Las carpetas de «Documentos del sistema» las llena el LIMS: no admiten cambios ni subidas manuales.");
  }

  async editarCarpeta(req: any, id: string, b: any) {
    const k = await this.ctx(req);
    const c = await this.carpeta(k, id);
    this.exigirCarpetaManual(c);
    this.exigirGestion(k, c.unidadEfectiva, "la carpeta");
    const sets: string[] = [];
    const args: any[] = [id, k.tenantId];
    if (b?.nombre !== undefined) {
      const nombre = texto(b.nombre, 120, "el nombre de la carpeta", true)!;
      if (/[\/\\]/.test(nombre)) throw new BadRequestException("El nombre no puede llevar / ni \\.");
      args.push(nombre);
      sets.push(`nombre = $${args.length}`);
    }
    if (b?.padreId !== undefined) {
      const padreId = uuidOpcional(b.padreId, "Carpeta padre");
      if (padreId) {
        const padre = await this.carpeta(k, padreId);
        this.exigirCarpetaManual(padre);
        if (esDescendiente(await this.filasCarpetas(k.tenantId), id, padreId)) throw new BadRequestException("No se puede mover una carpeta dentro de sí misma.");
        // Si la carpeta no tiene unidad propia, pasa a heredar la del nuevo padre.
        if (!c.unidadId && b?.unidadId === undefined) this.exigirGestion(k, padre.unidadEfectiva, "la carpeta de destino");
      } else if (k.gestionaEn) throw new ForbiddenException("Solo un perfil global deja una carpeta en la raíz.");
      args.push(padreId);
      sets.push(`padre_id = $${args.length}::uuid`);
    }
    if (b?.unidadId !== undefined) {
      const unidadId = uuidOpcional(b.unidadId, "Unidad");
      await this.exigirUnidadPropia(k, unidadId);
      if (!unidadId && c.unidadId && k.gestionaEn) throw new ForbiddenException("Solo un perfil global quita la restricción de unidad.");
      args.push(unidadId);
      sets.push(`unidad_id = $${args.length}::uuid`);
    }
    if (b?.descripcion !== undefined) {
      args.push(texto(b.descripcion, 500, "la descripción"));
      sets.push(`descripcion = $${args.length}`);
    }
    if (!sets.length) return { id };
    try {
      await this.prisma.$executeRawUnsafe(
        `UPDATE doc_carpeta SET ${sets.join(", ")}, actualizado_en = now() WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        ...args,
      );
    } catch (e: any) {
      if (/23505/.test(String(e?.message ?? ""))) throw new ConflictException("Ya existe una carpeta con ese nombre en el mismo lugar.");
      throw e;
    }
    return { id };
  }

  async borrarCarpeta(req: any, id: string) {
    const k = await this.ctx(req);
    const c = await this.carpeta(k, id);
    this.exigirCarpetaManual(c);
    this.exigirGestion(k, c.unidadEfectiva, "la carpeta");
    const r = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT (SELECT count(*)::int FROM doc_carpeta WHERE padre_id = $1::uuid AND deleted_at IS NULL) AS hijas,
              (SELECT count(*)::int FROM doc_documento WHERE carpeta_id = $1::uuid AND deleted_at IS NULL) AS docs`,
      id,
    );
    if (r[0].hijas || r[0].docs) throw new ConflictException("Solo se elimina una carpeta vacía (sin subcarpetas ni documentos).");
    await this.prisma.$executeRawUnsafe(`UPDATE doc_carpeta SET deleted_at = now() WHERE id = $1::uuid AND tenant_id = $2::uuid`, id, k.tenantId);
    return { ok: true };
  }

  /* --------------------------------------------------------- documentos --- */

  /**
   * Condición SQL (alias `d`) de documentos visibles para quien consulta; añade
   * parámetros a `args`. Un documento sin versión publicada solo lo ve quien
   * puede editarlo (misma regla que derechosDocumento).
   */
  private condicionVisible(k: Contexto, carpetas: string[], args: any[], gestionables?: string[]): string {
    args.push(carpetas);
    let s = ` AND d.carpeta_id = ANY($${args.length}::uuid[])`;
    // Certificados SAEC: solo con el ámbito D11 y evidencia.ver, aunque el perfil
    // sea global (SAST-10). Pasan por aquí el árbol, el buscador, la carpeta de la
    // OT, el detalle y la descarga.
    if (!k.veSaec) s += condicionSinSaec(args);
    // Un documento subido a mano y vinculado a una OT (o a una muestra) solo lo ve
    // quien tiene la unidad de la OT en su alcance, aunque la carpeta no tenga
    // unidad. Un documento del sistema lo gobierna su unidad emisora (la
    // cotización de Ventas de una OT del LQC la ve Ventas); sin unidad emisora,
    // vale la regla de la OT.
    const ot = condicionOtEnAlcance(k.unidades, args);
    if (ot) {
      const u = `$${args.length}::uuid[]`;
      s += ` AND (CASE WHEN d.origen <> 'MANUAL' AND d.unidad_id IS NOT NULL THEN d.unidad_id = ANY(${u}) ELSE (TRUE${ot}) END)`;
    }
    if (!(k.gestiona && !k.unidades && k.gestionaEn === null)) {
      args.push(k.usuarioId);
      const u = `$${args.length}::uuid`;
      const editaPorAcceso = `EXISTS (SELECT 1 FROM doc_acceso a WHERE a.documento_id = d.id AND a.usuario_id = ${u} AND a.nivel = 'editar')`;
      s += ` AND (NOT d.restringido OR d.creado_por = ${u} OR EXISTS (SELECT 1 FROM doc_acceso a WHERE a.documento_id = d.id AND a.usuario_id = ${u}))`;
      // Los borradores los ve quien gestiona documentos en la carpeta del documento.
      const gestionadas = gestionables ?? [];
      if (gestionadas.length) {
        args.push(gestionadas);
        const g = `$${args.length}::uuid[]`;
        s += ` AND (d.version_publicada IS NOT NULL OR (d.carpeta_id = ANY(${g}) AND (NOT d.restringido OR d.creado_por = ${u})) OR ${editaPorAcceso})`;
      } else s += ` AND (d.version_publicada IS NOT NULL OR ${editaPorAcceso})`;
    }
    return s;
  }

  async listar(req: any, q: FiltrosGestor) {
    return (await this.consultar(req, q)).data;
  }

  /** Buscador del gestor: mismos filtros que listar, con total y paginación. */
  async buscar(req: any, q: FiltrosGestor & { page?: string; limit?: string }) {
    const page = Math.max(1, parseInt(q.page ?? "1", 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(q.limit ?? "50", 10) || 50));
    const r = await this.consultar(req, q, { limit, offset: (page - 1) * limit });
    return { data: r.data, meta: { page, limit, total: r.total } };
  }

  private async consultar(req: any, q: FiltrosGestor, pag?: { limit: number; offset: number }) {
    const k = await this.ctx(req);
    const vis = await this.carpetasVisibles(k);
    let ids = vis.map((c) => c.id);
    const carpetaId = uuidOpcional(q.carpetaId, "Carpeta");
    if (carpetaId) {
      if (!ids.includes(carpetaId)) throw new NotFoundException("Carpeta no encontrada.");
      ids = verdadero(q.subcarpetas) ? subarbol(vis, carpetaId).filter((x) => ids.includes(x)) : [carpetaId];
    }
    const args: any[] = [k.tenantId];
    const gest = this.gestionables(k, vis);
    let w = this.condicionVisible(k, ids, args, gest);
    for (const [col, v, que] of [
      ["ot_id", q.otId, "OT"],
      ["muestra_id", q.muestraId, "Muestra"],
      ["cliente_id", q.clienteId, "Cliente"],
      ["proyecto_id", q.proyectoId, "Proyecto"],
      ["unidad_id", q.unidadId, "Unidad"],
    ] as const) {
      const id = uuidOpcional(v, que);
      if (id) {
        args.push(id);
        w += ` AND d.${col} = $${args.length}::uuid`;
      }
    }
    if (q.otCodigo?.trim()) {
      args.push(q.otCodigo.trim().slice(0, 40));
      w += ` AND upper(ot.codigo) = upper($${args.length})`;
    }
    if (q.tipo?.trim()) {
      args.push(q.tipo.trim().split(",").map((x) => x.trim()).filter(Boolean).slice(0, 30));
      w += ` AND d.tipo_documental = ANY($${args.length}::text[])`;
    }
    if (q.origen && ["MANUAL", "SISTEMA", "ADJUNTO"].includes(q.origen.toUpperCase())) {
      args.push(q.origen.toUpperCase());
      w += ` AND d.origen = $${args.length}`;
    }
    const fecha = (v: string | undefined, que: string) => {
      if (!v?.trim()) return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) throw new BadRequestException(`${que}: use el formato AAAA-MM-DD.`);
      return v.trim();
    };
    const desde = fecha(q.desde, "Desde");
    const hasta = fecha(q.hasta, "Hasta");
    if (desde) {
      args.push(desde);
      w += ` AND COALESCE(d.fecha_emision, d.creado_en) >= ($${args.length}::date::timestamp AT TIME ZONE ${SQL_ZONA})`;
    }
    if (hasta) {
      args.push(hasta);
      w += ` AND COALESCE(d.fecha_emision, d.creado_en) < (($${args.length}::date + 1)::timestamp AT TIME ZONE ${SQL_ZONA})`;
    }
    if (q.texto?.trim()) {
      args.push(`%${q.texto.trim().slice(0, 100)}%`);
      const n = `$${args.length}`;
      w += ` AND (d.titulo ILIKE ${n} OR d.codigo ILIKE ${n} OR d.descripcion ILIKE ${n} OR d.numero_oficial ILIKE ${n}
                  OR ot.codigo ILIKE ${n} OR cl.razon_social ILIKE ${n} OR pr.codigo ILIKE ${n})`;
    }
    const porFecha = "COALESCE(d.fecha_emision, d.creado_en) DESC, d.codigo DESC";
    const orden = q.orden === "titulo" ? "d.titulo" : q.orden === "fecha" || pag ? porFecha : "d.titulo";
    let lim = "LIMIT 500";
    if (pag) {
      args.push(pag.limit, pag.offset);
      lim = `LIMIT $${args.length - 1} OFFSET $${args.length}`;
    }
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT d.id, d.codigo, d.titulo, d.descripcion, d.carpeta_id, d.restringido, d.version_publicada,
              d.creado_en, d.actualizado_en, d.ot_id, d.muestra_id, d.cliente_id, d.proyecto_id,
              d.origen, d.tipo_documental, td.nombre AS tipo_nombre, d.numero_oficial, d.fecha_emision, d.estado_origen,
              d.unidad_id, un.codigo AS unidad_codigo,
              ot.codigo AS ot_codigo, m.codigo AS muestra_codigo, cl.razon_social AS cliente, pr.codigo AS proyecto_codigo,
              uc.nombre_completo AS creado_por_nombre,
              (SELECT max(v.numero) FROM doc_version v WHERE v.documento_id = d.id) AS ultima_version,
              (SELECT v.nombre_archivo FROM doc_version v WHERE v.documento_id = d.id
                 ORDER BY (v.estado = 'PUBLICADA') DESC, v.numero DESC LIMIT 1) AS archivo,
              count(*) OVER () AS total_filas
         FROM doc_documento d
         LEFT JOIN doc_tipo_documental td ON td.codigo = d.tipo_documental
         LEFT JOIN unidad un        ON un.id = d.unidad_id
         LEFT JOIN orden_trabajo ot ON ot.id = d.ot_id
         LEFT JOIN muestra m        ON m.id = d.muestra_id
         LEFT JOIN cliente cl       ON cl.id = d.cliente_id
         LEFT JOIN proyecto pr      ON pr.id = d.proyecto_id
         LEFT JOIN usuario uc       ON uc.id = d.creado_por
        WHERE d.tenant_id = $1::uuid AND d.deleted_at IS NULL ${w}
        ORDER BY ${orden}
        ${lim}`,
      ...args,
    );
    const ruta = new Map(vis.map((c) => [c.id, c.ruta]));
    // Quien no gestiona documentos en la carpeta no sabe de borradores salvo en los que tiene «Ver y editar».
    const enGestion = new Set(gest);
    let editables: Set<string> | null = null;
    if (filas.some((f) => !enGestion.has(f.carpeta_id))) {
      const e = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT documento_id FROM doc_acceso WHERE usuario_id = $1::uuid AND nivel = 'editar' AND documento_id = ANY($2::uuid[])`,
        k.usuarioId,
        filas.map((f) => f.id),
      );
      editables = new Set(e.map((x) => x.documento_id));
    }
    const data = filas.map((f) => ({
      id: f.id,
      codigo: f.codigo,
      titulo: f.titulo,
      descripcion: f.descripcion,
      carpetaId: f.carpeta_id,
      carpeta: ruta.get(f.carpeta_id) ?? null,
      restringido: f.restringido,
      versionPublicada: f.version_publicada,
      ultimaVersion: !enGestion.has(f.carpeta_id) && editables && !editables.has(f.id) ? f.version_publicada : f.ultima_version,
      archivo: f.archivo,
      origen: f.origen,
      tipo: f.tipo_documental,
      tipoNombre: f.tipo_nombre,
      numeroOficial: f.numero_oficial,
      fechaEmision: f.fecha_emision,
      estadoOrigen: f.estado_origen,
      unidadId: f.unidad_id,
      unidad: f.unidad_codigo,
      otId: f.ot_id,
      otCodigo: f.ot_codigo,
      muestraId: f.muestra_id,
      muestraCodigo: f.muestra_codigo,
      clienteId: f.cliente_id,
      cliente: f.cliente,
      proyectoId: f.proyecto_id,
      proyectoCodigo: f.proyecto_codigo,
      creadoPor: f.creado_por_nombre,
      creadoEn: f.creado_en,
      actualizadoEn: f.actualizado_en,
    }));
    return { data, total: filas.length ? Number(filas[0].total_filas) : 0 };
  }

  /** Documento visible + si quien consulta puede editarlo. */
  private async documento(k: Contexto, id: string) {
    const vis = await this.carpetasVisibles(k);
    const args: any[] = [k.tenantId, id];
    const w = this.condicionVisible(k, vis.map((c) => c.id), args, this.gestionables(k, vis));
    const f = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT d.* FROM doc_documento d WHERE d.tenant_id = $1::uuid AND d.id = $2::uuid AND d.deleted_at IS NULL ${w}`,
      ...args,
    );
    if (!f.length) throw new NotFoundException("Documento no encontrado.");
    const d = f[0];
    const a = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT nivel FROM doc_acceso WHERE documento_id = $1::uuid AND usuario_id = $2::uuid`,
      id,
      k.usuarioId,
    );
    const carpetaDoc = vis.find((c) => c.id === d.carpeta_id);
    const { edita, administra } = derechosDocumento({
      gestiona: this.gestionaEn(k, carpetaDoc?.unidadEfectiva),
      global: !k.unidades,
      restringido: !!d.restringido,
      esCreador: !!k.usuarioId && d.creado_por === k.usuarioId,
      nivelAcceso: a[0]?.nivel === "editar" ? "editar" : a[0]?.nivel === "ver" ? "ver" : null,
    });
    // Los documentos del sistema y los adjuntos se cambian en su módulo: aquí solo se leen.
    if (esDeSoloLectura(d.origen)) return { d, edita: false, administra: false, carpetas: vis };
    return { d, edita, administra, carpetas: vis };
  }

  private exigirEdicion(edita: boolean) {
    if (!edita) throw new ForbiddenException("No tiene permiso para modificar este documento.");
  }

  private exigirAdministracion(administra: boolean) {
    if (!administra)
      throw new ForbiddenException("Mover de carpeta, cambiar permisos o eliminar un documento exige el permiso de gestionar documentos.");
  }

  async ver(req: any, id: string) {
    const k = await this.ctx(req);
    const { d, edita, administra, carpetas } = await this.documento(k, id);
    const versiones = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT v.numero, v.nombre_archivo, v.mime, v.bytes, v.hash_sha256, v.estado, v.comentario,
              v.subido_en, us.nombre_completo AS subido_por, v.publicado_en, up.nombre_completo AS publicado_por
         FROM doc_version v
         LEFT JOIN usuario us ON us.id = v.subido_por
         LEFT JOIN usuario up ON up.id = v.publicado_por
        WHERE v.documento_id = $1::uuid ORDER BY v.numero DESC`,
      id,
    );
    const accesos = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT a.usuario_id, u.nombre_completo AS nombre, u.username, a.nivel FROM doc_acceso a JOIN usuario u ON u.id = a.usuario_id
        WHERE a.documento_id = $1::uuid ORDER BY u.nombre_completo`,
      id,
    );
    const v = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT (SELECT codigo FROM orden_trabajo WHERE id = $1::uuid) AS ot,
              (SELECT codigo FROM muestra WHERE id = $2::uuid) AS muestra,
              (SELECT razon_social FROM cliente WHERE id = $3::uuid) AS cliente,
              (SELECT nombre_completo FROM usuario WHERE id = $4::uuid) AS creador,
              (SELECT codigo || ' · ' || nombre FROM proyecto WHERE id = $5::uuid) AS proyecto,
              (SELECT nombre FROM doc_tipo_documental WHERE codigo = $6) AS tipo,
              (SELECT codigo || ' · ' || nombre FROM unidad WHERE id = $7::uuid) AS unidad,
              (SELECT mu.codigo || ' · ' || COALESCE(cm.codigo || ' ' || cm.nombre, 'análisis')
                 FROM analisis_programado ap JOIN muestra mu ON mu.id = ap.muestra_id
                 LEFT JOIN metodo_version mv ON mv.id = ap.metodo_version_id
                 LEFT JOIN metodo cm ON cm.id = mv.metodo_id
                WHERE ap.id = $8::uuid) AS analisis`,
      d.ot_id,
      d.muestra_id,
      d.cliente_id,
      d.creado_por,
      d.proyecto_id,
      d.tipo_documental,
      d.unidad_id,
      d.analisis_id,
    );
    return {
      id: d.id,
      codigo: d.codigo,
      titulo: d.titulo,
      descripcion: d.descripcion,
      carpetaId: d.carpeta_id,
      carpeta: carpetas.find((c) => c.id === d.carpeta_id)?.ruta ?? null,
      restringido: d.restringido,
      versionPublicada: d.version_publicada,
      otId: d.ot_id,
      otCodigo: v[0].ot,
      muestraId: d.muestra_id,
      muestraCodigo: v[0].muestra,
      clienteId: d.cliente_id,
      cliente: v[0].cliente,
      creadoPor: v[0].creador,
      creadoEn: d.creado_en,
      origen: d.origen,
      tipo: d.tipo_documental,
      tipoNombre: v[0].tipo,
      entidad: d.entidad,
      entidadId: d.entidad_id,
      numeroOficial: d.numero_oficial,
      fechaEmision: d.fecha_emision,
      estadoOrigen: d.estado_origen,
      unidadId: d.unidad_id,
      unidad: v[0].unidad,
      proyectoId: d.proyecto_id,
      proyecto: v[0].proyecto,
      analisisId: d.analisis_id,
      analisis: v[0].analisis,
      soloLectura: esDeSoloLectura(d.origen),
      puedeEditar: edita,
      puedeAdministrar: administra,
      // Quien solo lee ve únicamente la versión publicada; en los documentos del
      // sistema no hay borradores y se muestra toda la historia de reemisiones.
      versiones: (edita || esDeSoloLectura(d.origen) ? versiones : versiones.filter((x) => x.estado === "PUBLICADA")).map((x) => ({
        numero: x.numero,
        archivo: x.nombre_archivo,
        mime: x.mime,
        bytes: x.bytes,
        hashSha256: x.hash_sha256,
        estado: x.estado,
        comentario: x.comentario,
        subidoEn: x.subido_en,
        subidoPor: x.subido_por,
        publicadoEn: x.publicado_en,
        publicadoPor: x.publicado_por,
      })),
      accesos: administra ? accesos.map((a) => ({ usuarioId: a.usuario_id, nombre: a.nombre, username: a.username, nivel: a.nivel })) : [],
    };
  }

  private validarArchivo(archivo: Archivo) {
    if (!archivo?.buffer?.length) throw new BadRequestException("Adjunte el archivo.");
    const nombre = nombreSeguro(archivo.originalname);
    const t = tipoArchivo(nombre, archivo.buffer);
    if ("error" in t) throw new BadRequestException(t.error);
    return { nombre, mime: t.mime, datos: archivo.buffer };
  }

  /** Valida que la OT, la muestra y el cliente existan y estén en el alcance. */
  private async vinculos(k: Contexto, req: any, b: any) {
    // La pantalla puede indicar la OT y la muestra por su código.
    const porCodigo = async (tabla: "orden_trabajo" | "muestra", codigo: unknown, que: string): Promise<string | null> => {
      const c = typeof codigo === "string" ? codigo.trim() : "";
      if (!c) return null;
      const f = await this.prisma.$queryRawUnsafe<any[]>(`SELECT id FROM ${tabla} WHERE tenant_id = $1::uuid AND upper(codigo) = upper($2) LIMIT 1`, k.tenantId, c);
      if (!f.length) throw new BadRequestException(`No existe ${que} ${c}.`);
      return f[0].id;
    };
    const otId = uuidOpcional(b?.otId, "OT") ?? (await porCodigo("orden_trabajo", b?.otCodigo, "la OT"));
    const muestraId = uuidOpcional(b?.muestraId, "Muestra") ?? (await porCodigo("muestra", b?.muestraCodigo, "la muestra"));
    let clienteId = uuidOpcional(b?.clienteId, "Cliente");
    if (otId) {
      const o = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT unidad_principal, cliente_id FROM orden_trabajo WHERE id = $1::uuid AND tenant_id = $2::uuid`, otId, k.tenantId);
      if (!o.length) throw new BadRequestException("La OT no existe.");
      await this.alcance.exigirUnidad(req, o[0].unidad_principal, "la OT", "documento.ver");
      clienteId = clienteId ?? o[0].cliente_id ?? null;
    }
    if (muestraId) {
      const m = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT m.ot_id, o.unidad_principal FROM muestra m LEFT JOIN orden_trabajo o ON o.id = m.ot_id
          WHERE m.id = $1::uuid AND m.tenant_id = $2::uuid`, muestraId, k.tenantId);
      if (!m.length) throw new BadRequestException("La muestra no existe.");
      if (otId && m[0].ot_id !== otId) throw new BadRequestException("La muestra no pertenece a la OT indicada.");
      await this.alcance.exigirUnidad(req, m[0].unidad_principal, "la muestra", "documento.ver");
    }
    if (clienteId) {
      const c = await this.prisma.$queryRawUnsafe<any[]>(`SELECT 1 FROM cliente WHERE id = $1::uuid AND tenant_id = $2::uuid`, clienteId, k.tenantId);
      if (!c.length) throw new BadRequestException("El cliente no existe.");
    }
    // Proyecto (§4.6.1): por id o por código; sin indicarlo, el de la OT.
    let proyectoId = uuidOpcional(b?.proyectoId, "Proyecto");
    const proyCod = typeof b?.proyectoCodigo === "string" ? b.proyectoCodigo.trim() : "";
    if (!proyectoId && proyCod) {
      const p = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT id FROM proyecto WHERE tenant_id = $1::uuid AND upper(codigo) = upper($2) LIMIT 1`, k.tenantId, proyCod);
      if (!p.length) throw new BadRequestException(`No existe el proyecto ${proyCod}.`);
      proyectoId = p[0].id;
    }
    if (proyectoId) {
      const p = await this.prisma.$queryRawUnsafe<any[]>(`SELECT 1 FROM proyecto WHERE id = $1::uuid AND tenant_id = $2::uuid`, proyectoId, k.tenantId);
      if (!p.length) throw new BadRequestException("El proyecto no existe.");
    } else if (otId && b?.proyectoId === undefined && !proyCod) {
      const p = await this.prisma.$queryRawUnsafe<any[]>(`SELECT proyecto_id FROM orden_trabajo WHERE id = $1::uuid`, otId);
      proyectoId = p[0]?.proyecto_id ?? null;
    }
    // Análisis (§4.6.1): uno de la muestra indicada.
    const analisisId = uuidOpcional(b?.analisisId, "Análisis");
    if (analisisId) {
      const an = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT ap.muestra_id, ap.ot_id, o.unidad_principal FROM analisis_programado ap JOIN orden_trabajo o ON o.id = ap.ot_id
          WHERE ap.id = $1::uuid AND o.tenant_id = $2::uuid`, analisisId, k.tenantId);
      if (!an.length) throw new BadRequestException("El análisis no existe.");
      if (muestraId && an[0].muestra_id !== muestraId) throw new BadRequestException("El análisis no es de la muestra indicada.");
      if (otId && an[0].ot_id !== otId) throw new BadRequestException("El análisis no es de la OT indicada.");
      await this.alcance.exigirUnidad(req, an[0].unidad_principal, "el análisis", "documento.ver");
    }
    return { otId, muestraId, clienteId, proyectoId, analisisId };
  }

  async crear(req: any, archivo: Archivo, b: any) {
    const k = await this.ctx(req);
    const a = this.validarArchivo(archivo);
    const carpetaId = uuidOpcional(b?.carpetaId, "Carpeta");
    if (!carpetaId) throw new BadRequestException("Indique la carpeta.");
    const c = await this.carpeta(k, carpetaId);
    this.exigirCarpetaManual(c);
    this.exigirGestion(k, c.unidadEfectiva, "la carpeta");
    return this.insertarManual(req, k, a, b, carpetaId);
  }

  /**
   * Documento adjuntado desde la Carpeta de Trabajo de una OT (§4.6.1/§4.6.2):
   * cualquier persona que trabaje la OT (documento.ver con la OT en su alcance)
   * sube el archivo con la misma ficha que en el gestor (tipo, título,
   * descripción, muestra, análisis). Queda en «Documentos del sistema / Unidad
   * / Año de la OT / Documentos adjuntos a las OT», vinculado a la OT; lo
   * edita quien lo subió. Con la carpeta física archivada ya no se adjunta.
   * `carpetaDe` resuelve (o crea) esa carpeta para la unidad y la fecha de la OT.
   */
  async adjuntarAOt(req: any, otId: string, archivo: Archivo, b: any, carpetaDe: (unidadId: string | null, fecha: Date) => Promise<string>) {
    const k = await this.ctx(req);
    const o = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT unidad_principal, created_at, carpeta_archivada_at FROM orden_trabajo WHERE id = $1::uuid AND tenant_id = $2::uuid`, otId, k.tenantId);
    if (!o.length) throw new NotFoundException("OT no encontrada.");
    await this.alcance.exigirUnidad(req, o[0].unidad_principal, "la OT", "documento.ver");
    if (o[0].carpeta_archivada_at) throw new ConflictException("La Carpeta de Trabajo de esta OT ya está archivada: no admite documentos nuevos.");
    const a = this.validarArchivo(archivo);
    const carpetaId = await carpetaDe(o[0].unidad_principal ?? null, o[0].created_at);
    return this.insertarManual(req, k, a, { ...b, otId, otCodigo: undefined }, carpetaId);
  }

  private async insertarManual(req: any, k: Contexto, a: { nombre: string; mime: string; datos: Buffer }, b: any, carpetaId: string) {
    const titulo = texto(b?.titulo, 200, "el título") ?? a.nombre.replace(/\.[^.]+$/, "");
    const v = await this.vinculos(k, req, b);
    const tipo = await this.tipoManual(b?.tipo);
    const publicar = verdadero(b?.publicar);
    const id = await this.prisma.$transaction(async (tx) => {
      const r = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO doc_documento (tenant_id, codigo, carpeta_id, titulo, descripcion, ot_id, muestra_id, cliente_id, creado_por, version_publicada,
                                    origen, tipo_documental, proyecto_id, analisis_id)
         VALUES ($1::uuid, 'DOC-' || $10::text || '-' || lpad(nextval('doc_documento_seq')::text, 5, '0'),
                 $2::uuid, $3, $4, $5::uuid, $6::uuid, $7::uuid, $8::uuid, $9, 'MANUAL', $11, $12::uuid, $13::uuid) RETURNING id, codigo`,
        k.tenantId, carpetaId, titulo, texto(b?.descripcion, 2000, "la descripción"), v.otId, v.muestraId, v.clienteId, k.usuarioId, publicar ? 1 : null, String(anioChile()),
        tipo, v.proyectoId, v.analisisId,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO doc_version (tenant_id, documento_id, numero, nombre_archivo, mime, bytes, contenido, hash_sha256, estado, comentario, subido_por, publicado_por, publicado_en)
         VALUES ($1::uuid, $2::uuid, 1, $3, $4, $5, $6, $7, $8, $9, $10::uuid, $11::uuid, $12::timestamptz)`,
        k.tenantId, r[0].id, a.nombre, a.mime, a.datos.length, a.datos,
        createHash("sha256").update(a.datos).digest("hex"), publicar ? "PUBLICADA" : "BORRADOR",
        texto(b?.comentario, 500, "el comentario") ?? "Versión inicial", k.usuarioId, publicar ? k.usuarioId : null, publicar ? new Date() : null,
      );
      return r[0].id as string;
    });
    return this.ver(req, id);
  }

  async nuevaVersion(req: any, id: string, archivo: Archivo, b: any) {
    const k = await this.ctx(req);
    const { edita } = await this.documento(k, id);
    this.exigirEdicion(edita);
    const a = this.validarArchivo(archivo);
    const publicar = verdadero(b?.publicar);
    await this.prisma.$transaction(async (tx) => {
      // Bloquea el documento: dos subidas a la vez no toman el mismo número.
      await tx.$queryRawUnsafe(`SELECT 1 FROM doc_documento WHERE id = $1::uuid FOR UPDATE`, id);
      const n = await tx.$queryRawUnsafe<any[]>(`SELECT COALESCE(max(numero), 0) + 1 AS n FROM doc_version WHERE documento_id = $1::uuid`, id);
      const numero = Number(n[0].n);
      // Los borradores anteriores quedan en el historial; se publica el que se elija.
      await tx.$executeRawUnsafe(
        `INSERT INTO doc_version (tenant_id, documento_id, numero, nombre_archivo, mime, bytes, contenido, hash_sha256, estado, comentario, subido_por)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, 'BORRADOR', $9, $10::uuid)`,
        k.tenantId, id, numero, a.nombre, a.mime, a.datos.length, a.datos,
        createHash("sha256").update(a.datos).digest("hex"), texto(b?.comentario, 500, "el comentario"), k.usuarioId,
      );
      await tx.$executeRawUnsafe(`UPDATE doc_documento SET actualizado_en = now(), actualizado_por = $2::uuid WHERE id = $1::uuid`, id, k.usuarioId);
      if (publicar) await this.publicarEn(tx, id, numero, k.usuarioId);
    });
    return this.ver(req, id);
  }

  private async publicarEn(tx: any, id: string, numero: number, usuarioId: string | null) {
    await tx.$executeRawUnsafe(`UPDATE doc_version SET estado = 'REEMPLAZADA' WHERE documento_id = $1::uuid AND estado = 'PUBLICADA' AND numero <> $2`, id, numero);
    await tx.$executeRawUnsafe(
      `UPDATE doc_version SET estado = 'PUBLICADA', publicado_por = $3::uuid, publicado_en = now() WHERE documento_id = $1::uuid AND numero = $2`,
      id, numero, usuarioId,
    );
    await tx.$executeRawUnsafe(
      `UPDATE doc_documento SET version_publicada = $2, actualizado_en = now(), actualizado_por = $3::uuid WHERE id = $1::uuid`,
      id, numero, usuarioId,
    );
  }

  async publicar(req: any, id: string, numero: number) {
    const k = await this.ctx(req);
    const { edita } = await this.documento(k, id);
    this.exigirEdicion(edita);
    const v = await this.prisma.$queryRawUnsafe<any[]>(`SELECT estado FROM doc_version WHERE documento_id = $1::uuid AND numero = $2`, id, numero);
    if (!v.length) throw new NotFoundException("Versión no encontrada.");
    if (v[0].estado === "PUBLICADA") throw new ConflictException("Esa versión ya es la publicada.");
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT 1 FROM doc_documento WHERE id = $1::uuid FOR UPDATE`, id);
      await this.publicarEn(tx, id, numero, k.usuarioId);
    });
    return this.ver(req, id);
  }

  async editar(req: any, id: string, b: any) {
    const k = await this.ctx(req);
    const { d, edita, administra } = await this.documento(k, id);
    this.exigirEdicion(edita);
    const sets: string[] = [];
    const args: any[] = [id, k.usuarioId];
    if (b?.titulo !== undefined) {
      args.push(texto(b.titulo, 200, "el título", true));
      sets.push(`titulo = $${args.length}`);
    }
    if (b?.descripcion !== undefined) {
      args.push(texto(b.descripcion, 2000, "la descripción"));
      sets.push(`descripcion = $${args.length}`);
    }
    if (b?.carpetaId !== undefined) {
      const carpetaId = uuidOpcional(b.carpetaId, "Carpeta");
      if (!carpetaId) throw new BadRequestException("Indique la carpeta.");
      if (carpetaId !== d.carpeta_id) {
        this.exigirAdministracion(administra);
        const destino = await this.carpeta(k, carpetaId);
        this.exigirCarpetaManual(destino);
        this.exigirGestion(k, destino.unidadEfectiva, "la carpeta de destino");
      }
      args.push(carpetaId);
      sets.push(`carpeta_id = $${args.length}::uuid`);
    }
    if (b?.tipo !== undefined) {
      args.push(await this.tipoManual(b.tipo));
      sets.push(`tipo_documental = $${args.length}`);
    }
    if ([b?.otId, b?.muestraId, b?.clienteId, b?.otCodigo, b?.muestraCodigo, b?.proyectoId, b?.proyectoCodigo, b?.analisisId].some((x) => x !== undefined)) {
      const v = await this.vinculos(k, req, {
        otId: b?.otId !== undefined ? b.otId : b?.otCodigo !== undefined ? null : d.ot_id,
        otCodigo: b?.otCodigo,
        muestraId: b?.muestraId !== undefined ? b.muestraId : b?.muestraCodigo !== undefined ? null : d.muestra_id,
        muestraCodigo: b?.muestraCodigo,
        clienteId: b?.clienteId !== undefined ? b.clienteId : d.cliente_id,
        proyectoId: b?.proyectoId !== undefined ? b.proyectoId : b?.proyectoCodigo !== undefined ? null : d.proyecto_id,
        proyectoCodigo: b?.proyectoCodigo,
        analisisId: b?.analisisId !== undefined ? b.analisisId : d.analisis_id,
      });
      for (const [col, val] of [["ot_id", v.otId], ["muestra_id", v.muestraId], ["cliente_id", v.clienteId], ["proyecto_id", v.proyectoId], ["analisis_id", v.analisisId]] as const) {
        args.push(val);
        sets.push(`${col} = $${args.length}::uuid`);
      }
    }
    if (!sets.length) return this.ver(req, id);
    await this.prisma.$executeRawUnsafe(
      `UPDATE doc_documento SET ${sets.join(", ")}, actualizado_en = now(), actualizado_por = $2::uuid WHERE id = $1::uuid`,
      ...args,
    );
    return this.ver(req, id);
  }

  async accesos(req: any, id: string, b: any) {
    const k = await this.ctx(req);
    const { administra } = await this.documento(k, id);
    this.exigirAdministracion(administra);
    const lista: { usuarioId: string; nivel: string }[] = Array.isArray(b?.accesos) ? b.accesos : [];
    if (lista.length > 200) throw new BadRequestException("Como máximo 200 usuarios.");
    for (const a of lista) {
      if (!UUID_RE.test(String(a?.usuarioId ?? ""))) throw new BadRequestException("Usuario inválido.");
      if (!["ver", "editar"].includes(a?.nivel)) throw new BadRequestException("Nivel inválido: ver o editar.");
    }
    const ids = [...new Set(lista.map((a) => a.usuarioId))];
    if (ids.length) {
      const ok = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT count(*)::int AS n FROM usuario WHERE id = ANY($1::uuid[]) AND tenant_id = $2::uuid AND NOT es_plantilla`, ids, k.tenantId);
      if (ok[0].n !== ids.length) throw new BadRequestException("Algún usuario no existe.");
    }
    const restringido = verdadero(b?.restringido);
    if (restringido && !lista.length)
      throw new BadRequestException("Un documento restringido necesita al menos una persona con acceso (además de quien lo creó y los perfiles globales).");
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`UPDATE doc_documento SET restringido = $2, actualizado_en = now() WHERE id = $1::uuid`, id, restringido);
      await tx.$executeRawUnsafe(`DELETE FROM doc_acceso WHERE documento_id = $1::uuid`, id);
      for (const a of lista)
        await tx.$executeRawUnsafe(
          `INSERT INTO doc_acceso (documento_id, usuario_id, nivel, otorgado_por) VALUES ($1::uuid, $2::uuid, $3, $4::uuid)
           ON CONFLICT (documento_id, usuario_id) DO UPDATE SET nivel = EXCLUDED.nivel`,
          id, a.usuarioId, a.nivel, k.usuarioId,
        );
    });
    return this.ver(req, id);
  }

  async borrar(req: any, id: string) {
    const k = await this.ctx(req);
    const { administra } = await this.documento(k, id);
    this.exigirAdministracion(administra);
    await this.prisma.$executeRawUnsafe(
      `UPDATE doc_documento SET deleted_at = now(), actualizado_por = $2::uuid WHERE id = $1::uuid`, id, k.usuarioId);
    return { ok: true };
  }

  async descargar(req: any, id: string, numero?: number) {
    const k = await this.ctx(req);
    const { d, edita } = await this.documento(k, id);
    const n = numero ?? d.version_publicada;
    if (!n) throw new NotFoundException("El documento no tiene versión publicada.");
    if (!edita && n !== d.version_publicada) throw new ForbiddenException("Solo puede descargar la versión publicada.");
    const v = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT nombre_archivo, mime, contenido, datos FROM doc_version WHERE documento_id = $1::uuid AND numero = $2`, id, n);
    if (!v.length) throw new NotFoundException("Versión no encontrada.");
    // contenido (bytea); las versiones anteriores a la conversión pueden venir aún en base64.
    const datos = v[0].contenido ? Buffer.from(v[0].contenido) : Buffer.from(v[0].datos ?? "", "base64");
    return { nombre: v[0].nombre_archivo, mime: v[0].mime, datos };
  }

  /** Catálogo de tipos documentales activos. */
  async tipos() {
    const f = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT codigo, nombre, origen, grupo FROM doc_tipo_documental WHERE activo ORDER BY orden, nombre`,
    );
    return f.map((x) => ({ codigo: x.codigo, nombre: x.nombre, origen: x.origen, grupo: x.grupo }));
  }

  /** Tipo para un documento subido a mano: uno MANUAL activo; sin indicar, «Otro». */
  private async tipoManual(v: unknown): Promise<string> {
    const c = typeof v === "string" && v.trim() ? v.trim().toUpperCase() : "OTRO";
    const t = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT codigo FROM doc_tipo_documental WHERE codigo = $1 AND origen = 'MANUAL' AND activo`,
      c,
    );
    if (!t.length) throw new BadRequestException("Tipo documental no válido para un documento subido a mano.");
    return t[0].codigo;
  }

  /** Usuarios activos para la lista de permisos (solo quien gestiona). */
  async usuarios(req: any, q?: string) {
    const k = await this.ctx(req);
    const args: any[] = [k.tenantId];
    let w = "";
    if (q?.trim()) {
      args.push(`%${q.trim().slice(0, 60)}%`);
      w = ` AND (nombre_completo ILIKE $2 OR username::text ILIKE $2)`;
    }
    return this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, nombre_completo AS nombre, username FROM usuario
        WHERE tenant_id = $1::uuid AND deleted_at IS NULL AND COALESCE(estado, 'activo') = 'activo' ${w} ORDER BY nombre_completo LIMIT 30`,
      ...args,
    );
  }
}
