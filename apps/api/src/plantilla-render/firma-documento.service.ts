import { instanteFechaIngreso } from "../common/fecha-chile";
import { motivoNoReemite, type ModalidadReemision } from "../common/leyenda-reemision";
import { emitirEvento } from "../common/eventos";
import { textoErrorCorreo } from "../metrologia/ficha.datos";
import { faltaOficio, receptorDe, seguimientoDocumento } from "../seguimiento/datos-seguimiento";
import { puedeRecibirDespacho } from "../seguimiento/recibir-despacho";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "crypto";
import { PrismaService } from "../common/prisma.service";
import { AlcanceService } from "../rbac/alcance.service";
import { MailService } from "../configuracion/configuracion.module";
import { PlantillaRenderService } from "./plantilla-render.service";
import {
  decidirFirma,
  decidirFirmaOpcional,
  esOficial,
  pasosActuales,
  pasosOpcionalesPendientes,
  quedaOficial,
  puedeTransitarDocumento,
  SQL_PASO_ACTUAL,
} from "./reglas-emision";
import { escapeHtml, fmtFecha, fmtFechaHora } from "./html.util";
import { exigirMedioEnvioActivo } from "../common/medios-envio";
import { errorEntregaBpch, FINALES_BPCH } from "../bpch/comun/entrega-bpch";
import { otEsBpch } from "../bpch/cabecera/cabecera-ot";
import { estadoCorreo } from "../avisos/reglas-avisos";
import { errorEntregaSinFea } from "../fea/fea.datos";

// Medios de entrega: «Parámetros del sistema › medio_envio» (common/medios-envio.ts, frente f5).

function usuarioDe(req: any): string {
  const id = req?.user?.sub ?? req?.user?.id;
  if (!id) throw new ForbiddenException("Usuario no identificado");
  return id;
}
function tenantDe(req: any): string | undefined {
  return req?.user?.tenantId;
}
function tienePermiso(req: any, codigo: string): boolean {
  const u = req?.user ?? {};
  return (u.roles ?? []).includes("SUPERADMIN") || (u.permisos ?? []).includes(codigo);
}

/**
 * Circuito de firma de informes y certificados (ver docs/FLUJO_FIRMA_CIERRE.md):
 * bandeja «Documentos por firmar», firmar, devolver, anular, reemitir, entregar
 * y enviar por correo. La EMISIÓN (que crea el documento en firma con sus pasos)
 * vive en PlantillaRenderService.emitir.
 */
@Injectable()
export class FirmaDocumentoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
    private readonly render: PlantillaRenderService,
    private readonly mail: MailService,
  ) {}

  /* ---------------------------------------------------------------------- */
  /* Lectura                                                                 */
  /* ---------------------------------------------------------------------- */

  private async cargar(id: string, req: any) {
    const tenantId = tenantDe(req);
    const cert = await this.prisma.certificado.findFirst({
      where: { id, deletedAt: null, ...(tenantId ? { tenantId } : {}) },
      include: {
        firmas: { orderBy: [{ orden: "asc" }, { createdAt: "asc" }] },
        plantilla: { select: { id: true, repid: true, nombre: true, tipo: true } },
        ot: { select: { id: true, codigo: true, estado: true, unidadPrincipal: true, cliente: { select: { razonSocial: true, email: true } } } },
      },
    });
    if (!cert) throw new NotFoundException(`Documento ${id} no encontrado`);
    const [v] = await this.prisma.$queryRawUnsafe<{ numero: number; fecha: Date }[]>(
      `SELECT v.numero, v.created_at AS fecha FROM certificado c JOIN circuito_version v ON v.id = c.firmas_version_id WHERE c.id = $1::uuid`,
      id,
    );
    return { ...cert, firmasVersion: v ? { numero: Number(v.numero), fecha: v.fecha } : null };
  }

  /** Vista del documento para la pantalla: estado, pasos, paso actual y qué puede hacer el usuario. */
  private vista(cert: Awaited<ReturnType<FirmaDocumentoService["cargar"]>>, usuarioId: string, req: any) {
    const pasos = cert.firmas.map((f) => ({
      id: f.id,
      orden: f.orden,
      accion: f.accion,
      rolCodigo: f.rolCodigo,
      rolNombre: f.rolNombre,
      unidadCodigo: f.unidadCodigo,
      unidadNombre: f.unidadNombre,
      obligatorio: f.obligatorio,
      responsables: f.responsables,
      estado: f.estado,
      firmadoPor: f.firmadoPor,
      firmadoAt: f.firmadoAt,
      firmanteNombre: f.firmanteNombre,
      firmanteCargo: f.firmanteCargo,
      via: f.via,
      tieneImagen: !!f.imagenData,
      hashFirma: f.hashFirma,
      motivo: f.motivo,
    }));
    // Documento oficial con un paso opcional pendiente (V°B° de la Dirección):
    // ese paso se puede firmar todavía, sin cambiar el estado del documento.
    const actuales =
      cert.estado === "en_firma" ? pasosActuales(pasos) : cert.estado === "oficial" ? pasosOpcionalesPendientes(pasos) : [];
    const decision =
      cert.estado === "en_firma"
        ? decidirFirma(pasos, usuarioId)
        : cert.estado === "oficial" && actuales.length
          ? decidirFirmaOpcional(pasos, usuarioId)
          : { paso: null, motivo: null };
    return {
      id: cert.id,
      numero: cert.numero ?? cert.codigo,
      version: cert.version,
      firmasVersion: cert.firmasVersion,
      reemplazaId: cert.reemplazaId,
      tipo: cert.tipo,
      tipoDocumento: cert.tipoDocumento,
      estado: cert.estado,
      oficial: esOficial(cert.estado),
      fecha: cert.fecha,
      oficialAt: cert.oficialAt,
      codigoVerificacion: cert.codigoVerificacion,
      hashSha256: cert.hashSha256,
      devueltoAt: cert.devueltoAt,
      devueltoMotivo: cert.devueltoMotivo,
      anuladoAt: cert.anuladoAt,
      anuladoMotivo: cert.anuladoMotivo,
      entregadoAt: cert.entregadoAt,
      entregaMedio: cert.entregaMedio,
      entregaDestinatario: cert.entregaDestinatario,
      entregaObservacion: cert.entregaObservacion,
      ot: cert.ot ? { id: cert.ot.id, codigo: cert.ot.codigo, estado: cert.ot.estado, cliente: cert.ot.cliente?.razonSocial ?? null, emailCliente: cert.ot.cliente?.email ?? null } : null,
      plantilla: cert.plantilla,
      pasos,
      pasoActual: actuales.map((p) => ({ id: p.id, orden: p.orden, accion: p.accion, rolNombre: p.rolNombre, unidadCodigo: p.unidadCodigo, responsables: p.responsables })),
      puedo: {
        firmar: !!decision.paso,
        motivoNoFirmar: cert.estado === "en_firma" || actuales.length ? decision.motivo : null,
        anular: tienePermiso(req, "certificado.anular") && puedeTransitarDocumento(cert.estado, "anulado"),
        reemitir: tienePermiso(req, "certificado.emitir") && (cert.estado === "devuelto" || cert.estado === "anulado"),
        entregar: tienePermiso(req, "certificado.entregar") && esOficial(cert.estado) && !cert.entregadoAt,
      },
    };
  }

  async circuito(id: string, req: any) {
    const cert = await this.cargar(id, req);
    const usuarioId = usuarioDe(req);
    // Quien es responsable de un paso lo ve aunque el laboratorio no sea el suyo
    // (p. ej. Calidad o la jefatura de departamento); el resto, según su alcance.
    const esResponsable = cert.firmas.some((f) =>
      Array.isArray(f.responsables) && (f.responsables as any[]).some((r) => r?.usuarioId === usuarioId),
    );
    // B-002 (frente c1): quien lo emitió y el laboratorio responsable de la OT también lo siguen.
    const esEmisor = !!usuarioId && (cert as any).emitidoPor === usuarioId;
    const veOt = !!cert.ot?.unidadPrincipal && (await this.alcance.puedeVerUnidad(req, cert.ot.unidadPrincipal));
    if (!esResponsable && !esEmisor && !veOt)
      await this.alcance.exigirUnidad(req, cert.unidadId ?? cert.ot?.unidadPrincipal, `el documento ${cert.numero ?? cert.codigo}`);
    const reemplazo = await this.prisma.certificado.findFirst({
      where: { reemplazaId: cert.id, deletedAt: null },
      select: { id: true, numero: true, estado: true },
    });
    const { modalidad } = await this.render.datosDeDocumento(cert.id);
    const v = this.vista(cert, usuarioId, req);
    // Despacho, guía, oficios (frente r4c): se suman sin cambiar la forma anterior.
    const seguimiento = await seguimientoDocumento(this.prisma, cert.id);
    // Versión de la plantilla con que se emitió (null: BD sin versiones o documento sin plantilla).
    const pv = await this.prisma.$queryRaw<{ numero: number; estado: string }[]>`
      SELECT v.numero, v.estado FROM certificado c JOIN plantilla_informe_version v ON v.id = c.plantilla_version_id
       WHERE c.id = ${cert.id}::uuid`.catch(() => []);
    return {
      ...v,
      modalidad,
      plantillaVersion: pv[0] ? { numero: pv[0].numero, estado: pv[0].estado } : null,
      reemplazadoPor: reemplazo,
      seguimiento,
      puedo: {
        ...v.puedo,
        // Ya sustituido por una versión nueva: no se reemite otra vez (la API lo rechaza).
        reemitir: v.puedo.reemitir && !reemplazo,
        // R9: un documento oficial se modifica (OT abierta, mismo número con versión) o se reemplaza (número nuevo).
        modificar: tienePermiso(req, "certificado.emitir") && esOficial(cert.estado) && !reemplazo && !["cerrada", "anulada"].includes(String(cert.ot?.estado ?? "")),
        reemplazar: tienePermiso(req, "certificado.emitir") && esOficial(cert.estado) && !reemplazo,
        despachar: tienePermiso(req, "certificado.despachar") && esOficial(cert.estado) && !seguimiento.despacho,
        // F015: lo da por recibido el destino (DCO = Comercial), no quien remitió.
        recibirDespacho:
          tienePermiso(req, "certificado.entregar") && !!seguimiento.despacho && !seguimiento.despacho.recibidoAt &&
          puedeRecibirDespacho(seguimiento.despacho.destino, await receptorDe(this.prisma, req), seguimiento.despacho.unidadDestino),
        oficio: tienePermiso(req, "oficio.crear") && esOficial(cert.estado),
      },
    };
  }

  /**
   * Listado de documentos (pantallas Informes y Certificados) con su estado de
   * firma y entrega. Acotado al alcance por laboratorio del usuario.
   */
  async listar(req: any, f: { otId?: string; estado?: string; search?: string; page?: string; limit?: string }) {
    const tenantId = tenantDe(req);
    const filtro = await this.alcance.filtroUnidades(req);
    const page = Math.max(1, parseInt(f.page ?? "1") || 1);
    const limit = Math.min(200, Math.max(1, parseInt(f.limit ?? "50") || 50));
    const where: any = { deletedAt: null, ...(tenantId ? { tenantId } : {}) };
    if (f.otId) where.otId = f.otId;
    if (f.estado === "por_entregar") {
      // Igual que la tarjeta «Documentos por entregar» de Mi bandeja: oficiales sin
      // entrega de OT que siguen vivas (una OT cerrada o anulada ya no espera entrega).
      where.estado = { in: ["oficial", "emitido"] };
      where.entregadoAt = null;
      where.ot = { is: { estado: { notIn: ["cerrada", "anulada"] } } };
    } else if (f.estado) where.estado = f.estado;
    if (filtro) where.OR = [{ unidadId: { in: filtro } }, { unidadId: null, ot: { unidadPrincipal: { in: filtro } } }];
    if (f.search) {
      const s = { contains: f.search, mode: "insensitive" };
      where.AND = [{ OR: [{ numero: s }, { codigo: s }, { ot: { codigo: s } }, { ot: { cliente: { razonSocial: s } } }] }];
    }
    const [filas, total] = await Promise.all([
      this.prisma.certificado.findMany({
        where,
        orderBy: { fecha: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          numero: true,
          codigo: true,
          version: true,
          tipo: true,
          tipoDocumento: true,
          estado: true,
          fecha: true,
          oficialAt: true,
          entregadoAt: true,
          entregaMedio: true,
          entregaDestinatario: true,
          anuladoMotivo: true,
          devueltoMotivo: true,
          hashSha256: true,
          codigoVerificacion: true,
          ot: { select: { id: true, codigo: true, cliente: { select: { razonSocial: true } } } },
          plantilla: { select: { repid: true, nombre: true } },
          firmas: { select: { orden: true, estado: true, accion: true, rolNombre: true, unidadCodigo: true, responsables: true, obligatorio: true } },
        },
      }),
      this.prisma.certificado.count({ where }),
    ]);
    // Modalidad del informe (cumplimiento / solo resultados): columna de
    // align_informe_ensayo.sql, fuera del modelo Prisma.
    const modalidades = new Map<string, string | null>();
    // Cobertura del documento (align_r1b_documentos_ot.sql): muestra, producto o laboratorio.
    const coberturas = new Map<string, { etiqueta: string | null; noEmitido: boolean }>();
    // Versión de la plantilla con que se emitió (align_plantilla_versiones.sql).
    const versionesPlantilla = new Map<string, number | null>();
    if (filas.length) {
      try {
        const ms = await this.prisma.$queryRaw<{ id: string; modalidad: string | null }[]>`
          SELECT id, modalidad FROM certificado WHERE id = ANY(${filas.map((c) => c.id)}::uuid[])`;
        for (const m of ms) modalidades.set(m.id, m.modalidad);
      } catch {
        /* BD sin la columna: sin modalidad */
      }
      try {
        const vs = await this.prisma.$queryRaw<{ id: string; numero: number | null }[]>`
          SELECT c.id, v.numero FROM certificado c LEFT JOIN plantilla_informe_version v ON v.id = c.plantilla_version_id
           WHERE c.id = ANY(${filas.map((c) => c.id)}::uuid[])`;
        for (const v of vs) versionesPlantilla.set(v.id, v.numero);
      } catch {
        /* BD sin versiones de plantilla */
      }
      try {
        const cs = await this.prisma.$queryRaw<{ id: string; cobertura_etiqueta: string | null; no_emitido: boolean }[]>`
          SELECT id, cobertura_etiqueta, no_emitido FROM certificado WHERE id = ANY(${filas.map((c) => c.id)}::uuid[])`;
        for (const c of cs) coberturas.set(c.id, { etiqueta: c.cobertura_etiqueta, noEmitido: Boolean(c.no_emitido) });
      } catch {
        /* BD sin las columnas: documento de toda la OT */
      }
    }
    const data = filas.map(({ firmas, ...c }) => {
      const actuales = c.estado === "en_firma" ? pasosActuales(firmas.map((x, i) => ({ ...x, id: String(i) }))) : [];
      return {
        ...c,
        modalidad: modalidades.get(c.id) ?? null,
        cobertura: coberturas.get(c.id)?.etiqueta ?? null,
        noEmitido: coberturas.get(c.id)?.noEmitido ?? false,
        plantillaVersion: versionesPlantilla.get(c.id) ?? null,
        numero: c.numero ?? c.codigo,
        firmasHechas: firmas.filter((x) => x.estado === "firmado").length,
        // Pasos del circuito, también los que quedaron anulados al devolver o anular («1 de 3», no «1 de 2»).
        firmasTotal: firmas.length,
        pendienteDe: actuales.map((p) => ({
          accion: p.accion,
          rol: p.rolNombre,
          unidad: p.unidadCodigo,
          responsables: Array.isArray(p.responsables) ? (p.responsables as any[]).map((r) => r?.nombre).filter(Boolean) : [],
        })),
      };
    });
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  /** Documentos cuyo paso ACTUAL tiene al usuario entre sus responsables. */
  async porFirmar(req: any) {
    const usuarioId = usuarioDe(req);
    const tenantId = tenantDe(req) ?? null;
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id, COALESCE(c.numero, c.codigo) AS numero, c.version, c.tipo, c.tipo_documento AS "tipoDocumento",
              c.fecha, o.id AS "otId", o.codigo AS "otCodigo", cl.razon_social AS cliente,
              p.repid AS "plantillaRepid", p.nombre AS "plantillaNombre",
              df.id AS "pasoId", df.orden, df.accion, df.rol_nombre AS "rolNombre", df.unidad_codigo AS "unidadCodigo",
              (SELECT count(*) FROM documento_firma y WHERE y.certificado_id = c.id AND y.estado = 'firmado')::int AS "firmasHechas",
              (SELECT count(*) FROM documento_firma y WHERE y.certificado_id = c.id)::int AS "firmasTotal"
         FROM documento_firma df
         JOIN certificado c ON c.id = df.certificado_id
         JOIN orden_trabajo o ON o.id = c.ot_id
         LEFT JOIN cliente cl ON cl.id = o.cliente_id
         LEFT JOIN plantilla_informe p ON p.id = c.plantilla_id
        WHERE c.estado IN ('en_firma', 'oficial') AND c.deleted_at IS NULL
          AND c.tenant_id = COALESCE($1::uuid, c.tenant_id)
          AND df.responsables @> jsonb_build_array(jsonb_build_object('usuarioId', $2::text))
          AND ${SQL_PASO_ACTUAL}
        ORDER BY c.fecha ASC`,
      tenantId,
      usuarioId,
    );
    // Un documento puede salir dos veces si el usuario es responsable de dos
    // pasos paralelos: se deja una fila por documento.
    const vistos = new Set<string>();
    return filas.filter((f) => (vistos.has(f.id) ? false : (vistos.add(f.id), true)));
  }

  /* ---------------------------------------------------------------------- */
  /* Firmar / devolver                                                       */
  /* ---------------------------------------------------------------------- */

  async firmar(id: string, req: any, comentario?: string) {
    const usuarioId = usuarioDe(req);
    const cert = await this.cargar(id, req);
    // Un documento oficial solo admite la firma de un paso OPCIONAL que quedó
    // pendiente (V°B° posterior); no cambia su estado ni su fecha oficial.
    const posterior = cert.estado === "oficial" && pasosOpcionalesPendientes(cert.firmas).length > 0;
    if (cert.estado !== "en_firma" && !posterior)
      throw new ConflictException(`El documento ${cert.numero ?? cert.codigo} no está en firma (estado: ${cert.estado}).`);
    const { paso, motivo } = posterior ? decidirFirmaOpcional(cert.firmas, usuarioId) : decidirFirma(cert.firmas, usuarioId);
    if (!paso) throw new ForbiddenException(motivo ?? "No le corresponde firmar este documento.");

    const [usuario, firmaReg] = await Promise.all([
      this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: { nombreCompleto: true, cargo: true, grado: true } }),
      this.prisma.firma.findUnique({ where: { usuarioId }, select: { imagenData: true, hashSha256: true } }),
    ]);
    const via = (Array.isArray(paso.responsables) ? (paso.responsables as any[]) : []).find((r) => r?.usuarioId === usuarioId)?.via ?? null;
    const ahora = new Date();
    const hashFirma = createHash("sha256")
      .update(`${cert.hashSha256 ?? ""}|${paso.id}|${usuarioId}|${ahora.toISOString()}`, "utf8")
      .digest("hex");
    const imagen = firmaReg?.imagenData ?? null;
    const imagenHash = imagen ? createHash("sha256").update(imagen, "utf8").digest("hex") : null;

    const oficial = !posterior && quedaOficial(cert.firmas, paso.id);
    await this.prisma.$transaction(async (tx) => {
      // Firma optimista: si otro responsable firmó este paso a la vez, no se pisa.
      const r = await tx.documentoFirma.updateMany({
        where: { id: paso.id, estado: "pendiente" },
        data: {
          estado: "firmado",
          firmadoPor: usuarioId,
          firmadoAt: ahora,
          firmanteNombre: usuario?.nombreCompleto ?? null,
          firmanteCargo: usuario?.cargo ?? null,
          firmanteGrado: usuario?.grado ?? null,
          via,
          imagenData: imagen,
          imagenHash,
          hashFirma,
          motivo: comentario?.trim() || null,
        },
      });
      if (r.count !== 1) throw new ConflictException("Este paso ya fue firmado por otra persona. Actualice la pantalla.");
      if (oficial) {
        const c = await tx.certificado.updateMany({
          where: { id: cert.id, estado: "en_firma" },
          data: { estado: "oficial", oficialAt: ahora },
        });
        if (c.count !== 1) throw new ConflictException("El documento cambió de estado mientras firmaba. Actualice la pantalla.");
      }
    });
    // «Documento listo» (frente r4c): se avisa a Comercial tras confirmar.
    if (oficial) emitirEvento("documento.oficial", { certificadoId: cert.id, tenantId: cert.tenantId, usuarioId });
    return this.circuito(id, req);
  }

  async devolver(id: string, motivo: string, req: any) {
    const usuarioId = usuarioDe(req);
    const texto = (motivo ?? "").trim();
    if (texto.length < 5) throw new BadRequestException("Indique el motivo de la devolución (al menos 5 caracteres).");
    const cert = await this.cargar(id, req);
    if (cert.estado !== "en_firma")
      throw new ConflictException(`El documento ${cert.numero ?? cert.codigo} no está en firma (estado: ${cert.estado}).`);
    const { paso, motivo: noPuede } = decidirFirma(cert.firmas, usuarioId);
    if (!paso) throw new ForbiddenException(noPuede ?? "Solo devuelve el documento quien debe firmar el paso actual.");
    const ahora = new Date();
    await this.prisma.$transaction(async (tx) => {
      const c = await tx.certificado.updateMany({
        where: { id: cert.id, estado: "en_firma" },
        data: { estado: "devuelto", devueltoAt: ahora, devueltoPor: usuarioId, devueltoMotivo: texto },
      });
      if (c.count !== 1) throw new ConflictException("El documento cambió de estado. Actualice la pantalla.");
      await tx.documentoFirma.update({
        where: { id: paso.id },
        data: { estado: "devuelto", firmadoPor: usuarioId, firmadoAt: ahora, motivo: texto },
      });
      await tx.documentoFirma.updateMany({
        where: { certificadoId: cert.id, estado: "pendiente" },
        data: { estado: "anulado" },
      });
    });
    return this.circuito(id, req);
  }

  /* ---------------------------------------------------------------------- */
  /* Anular / reemitir                                                       */
  /* ---------------------------------------------------------------------- */

  async anular(id: string, motivo: string, req: any) {
    const usuarioId = usuarioDe(req);
    const texto = (motivo ?? "").trim();
    if (texto.length < 5) throw new BadRequestException("Indique el motivo de la anulación (al menos 5 caracteres).");
    const cert = await this.cargar(id, req);
    await this.alcance.exigirUnidad(req, cert.unidadId ?? cert.ot?.unidadPrincipal, `el documento ${cert.numero ?? cert.codigo}`);
    if (!puedeTransitarDocumento(cert.estado, "anulado"))
      throw new ConflictException(`El documento ${cert.numero ?? cert.codigo} ya está ${cert.estado}.`);
    const ahora = new Date();
    await this.prisma.$transaction([
      this.prisma.certificado.update({
        where: { id: cert.id },
        data: { estado: "anulado", anuladoAt: ahora, anuladoPor: usuarioId, anuladoMotivo: texto },
      }),
      this.prisma.documentoFirma.updateMany({
        where: { certificadoId: cert.id, estado: "pendiente" },
        data: { estado: "anulado" },
      }),
    ]);
    emitirEvento("documento.registrar", { entidad: "certificado", id: cert.id });
    return this.circuito(id, req);
  }

  /** Modificación o reemplazo de un documento OFICIAL (R9): la emisión anula el anterior y lo cita. */
  async reemitirOficial(id: string, modalidad: ModalidadReemision, motivo: string, req: any) {
    const cert = await this.cargar(id, req);
    await this.alcance.exigirUnidad(req, cert.unidadId ?? cert.ot?.unidadPrincipal, `el documento ${cert.numero ?? cert.codigo}`);
    const noPuede = motivoNoReemite({
      modalidad, tipo: "documento", estadoDocumento: cert.estado, otCerrada: ["cerrada", "anulada"].includes(String(cert.ot?.estado ?? "")),
    });
    if (noPuede) throw new ConflictException(noPuede);
    return this.render.emitir(cert.otId, cert.plantillaId ?? "", cert.tenantId, usuarioDe(req), {
      reemplazaId: cert.id, reemision: { modalidad, motivo: motivo.trim() },
    });
  }

  async reemitir(id: string, req: any) {
    const cert = await this.cargar(id, req);
    await this.alcance.exigirUnidad(req, cert.unidadId ?? cert.ot?.unidadPrincipal, `el documento ${cert.numero ?? cert.codigo}`);
    return this.render.emitir(cert.otId, cert.plantillaId ?? "", cert.tenantId, usuarioDe(req), { reemplazaId: cert.id });
  }

  /* ---------------------------------------------------------------------- */
  /* Entrega                                                                 */
  /* ---------------------------------------------------------------------- */

  /** FEA (frente F4): si el parámetro la exige para el tipo, no se entrega ni envía sin la versión firmada. */
  private async exigirFea(cert: { id: string; tenantId: string; tipoDocumento: string | null; numero: string | null; codigo: string }) {
    const motivo = await errorEntregaSinFea(this.prisma, {
      tenantId: cert.tenantId,
      origen: "informe",
      documentoId: cert.id,
      tipoDocumento: cert.tipoDocumento,
      numero: cert.numero ?? cert.codigo,
    });
    if (motivo) throw new ConflictException(motivo);
  }

  async entregar(
    id: string,
    dto: {
      fecha?: Date;
      medio: string;
      destinatario: string;
      observacion?: string;
      guia?: string;
      ejemplares?: number;
      copias?: string;
      oficioId?: string;
      devolucionMuestras?: boolean;
    },
    req: any,
  ) {
    const cert = await this.cargar(id, req);
    await this.alcance.exigirUnidad(req, cert.unidadId ?? cert.ot?.unidadPrincipal, `el documento ${cert.numero ?? cert.codigo}`);
    await exigirMedioEnvioActivo(this.prisma, cert.tenantId, dto.medio);
    // EP-05 7.2: IVC, Informe Técnico y Rechazo del DSA salen con oficio conductor firmado (parámetro).
    const sinOficio = esOficial(cert.estado) && !cert.entregadoAt
      ? await faltaOficio(this.prisma, {
          id: cert.id,
          tenantId: cert.tenantId,
          tipoDocumento: cert.tipoDocumento,
          unidadId: cert.unidadId ?? cert.ot?.unidadPrincipal ?? null,
          numero: cert.numero ?? cert.codigo,
        })
      : null;
    if (sinOficio) throw new ConflictException(sinOficio);
    if (dto.oficioId) {
      const [o] = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
        `SELECT id FROM oficio WHERE id = $1::uuid AND tenant_id = $2::uuid AND $3::uuid = ANY(documentos) AND estado IN ('firmado', 'despachado')`,
        dto.oficioId,
        cert.tenantId,
        cert.id,
      );
      if (!o) throw new BadRequestException("El oficio indicado no conduce este documento o aún no está firmado.");
    }
    if (!esOficial(cert.estado))
      throw new ConflictException(
        `Solo se entrega un documento oficial. ${cert.numero ?? cert.codigo} está ${cert.estado === "en_firma" ? "en firma" : cert.estado}.`,
      );
    if (cert.entregadoAt)
      throw new ConflictException(`La entrega de ${cert.numero ?? cert.codigo} ya está registrada (${fmtFecha(cert.entregadoAt)}).`);
    await this.exigirFea(cert);
    // R4 (BPCH · 17065): el documento final del BPCH lo entrega Comercial tras recibirlo de la sucursal.
    if (cert.otId && (FINALES_BPCH as readonly string[]).includes(cert.tipoDocumento ?? "")) {
      const [h] = await this.prisma.$queryRawUnsafe<{ origen: string | null; destino: string | null; recibido_at: Date | null }[]>(
        `SELECT o.origen_trabajo AS origen, d.destino, d.recibido_at
           FROM orden_trabajo o LEFT JOIN documento_despacho d ON d.certificado_id = $2::uuid
          WHERE o.id = $1::uuid ORDER BY d.created_at DESC NULLS LAST LIMIT 1`,
        cert.otId,
        cert.id,
      );
      const motivo = errorEntregaBpch({
        tipoDocumento: cert.tipoDocumento,
        esBpch: await otEsBpch(this.prisma, cert.ot?.unidadPrincipal ?? null),
        origen: h?.origen ?? null,
        despacho: h?.destino ? { destino: h.destino, recibidoAt: h.recibido_at } : null,
      });
      if (motivo) throw new ConflictException(motivo);
    }
    // La web manda el día como medianoche UTC: se guarda como instante de ese día en Chile.
    const fecha = instanteFechaIngreso(dto.fecha) ?? new Date();
    if (fecha.getTime() > Date.now() + 60_000) throw new BadRequestException("La fecha de entrega no puede ser futura.");
    await this.prisma.certificado.update({
      where: { id: cert.id },
      data: {
        entregadoAt: fecha,
        entregaMedio: dto.medio,
        entregaDestinatario: dto.destinatario.trim(),
        entregaObservacion: dto.observacion?.trim() || null,
        entregaRegistradaPor: usuarioDe(req),
      },
    });
    // Guía, ejemplares, copias, oficio y devolución de muestras (EP-05 8.1, frente r4c).
    if (dto.guia || dto.ejemplares || dto.copias || dto.oficioId || dto.devolucionMuestras !== undefined)
      await this.prisma.$executeRawUnsafe(
        `UPDATE certificado SET entrega_guia = $2, entrega_ejemplares = $3, entrega_copias = $4, entrega_oficio_id = $5::uuid,
                entrega_devolucion_muestras = $6 WHERE id = $1::uuid`,
        cert.id,
        dto.guia?.trim() || null,
        dto.ejemplares ?? null,
        dto.copias?.trim() || null,
        dto.oficioId ?? null,
        dto.devolucionMuestras ?? null,
      );
    return this.circuito(id, req);
  }

  /**
   * Envía el PDF oficial por correo con la configuración SMTP del tenant
   * (MailService de Configuración, el mismo que usa Mensajería) y lo deja en la
   * bitácora `correo_enviado` (tipo 'informe'). Si el envío sale bien y la
   * entrega no estaba registrada, la registra (medio «correo»). Si el SMTP no
   * está operativo, responde { ok:false, error } sin registrar la entrega.
   */
  async enviarCorreo(id: string, dto: { destinatarios: string[]; mensaje?: string }, req: any) {
    const cert = await this.cargar(id, req);
    await this.alcance.exigirUnidad(req, cert.unidadId ?? cert.ot?.unidadPrincipal, `el documento ${cert.numero ?? cert.codigo}`);
    if (!esOficial(cert.estado))
      throw new ConflictException(`Solo se envía un documento oficial. ${cert.numero ?? cert.codigo} está ${cert.estado}.`);
    const destinatarios = [...new Set(dto.destinatarios.map((d) => d.trim()).filter(Boolean))];
    if (!destinatarios.length) throw new BadRequestException("Indique al menos un correo de destino.");
    await this.exigirFea(cert);

    const { buffer, nombre } = await this.render.pdf(cert.id, cert.tenantId);
    const numero = cert.numero ?? cert.codigo;
    const asunto = `IDIC · ${cert.plantilla?.nombre ?? "Informe"} ${numero} · OT ${cert.ot?.codigo ?? ""}`.slice(0, 300);
    const html =
      `<p>Estimado(a) ${escapeHtml(cert.ot?.cliente?.razonSocial ?? "cliente")}:</p>` +
      `<p>Adjuntamos el documento <b>${escapeHtml(numero)}</b> correspondiente a la orden de trabajo ` +
      `<b>${escapeHtml(cert.ot?.codigo ?? "")}</b>.</p>` +
      (dto.mensaje?.trim() ? `<p>${escapeHtml(dto.mensaje.trim())}</p>` : "") +
      `<p>Puede verificar su autenticidad con el código <b>${escapeHtml(cert.codigoVerificacion ?? "")}</b>` +
      (cert.urlVerificacion ? ` en ${escapeHtml(cert.urlVerificacion)}` : "") +
      `.</p><p>Instituto de Investigaciones y Control del Ejército de Chile</p>`;

    let ok = true;
    let error: string | null = null;
    let messageId: string | null = null;
    try {
      const r = await this.mail.sendMail(cert.tenantId, {
        to: destinatarios,
        subject: asunto,
        html,
        attachments: [{ filename: nombre, content: buffer, contentType: "application/pdf" }],
      });
      messageId = r.messageId ?? null;
    } catch (e: any) {
      ok = false;
      error = String(e?.response ?? e?.message ?? "Error al enviar").slice(0, 300);
    }

    // Bitácora de Mensajería (tabla de align_correo_log.sql). Defensiva: si la
    // tabla no existe en esta BD, el envío no se cae por eso.
    try {
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO correo_enviado (tenant_id, tipo, destinatarios, asunto, cuerpo_resumen, plantilla,
                                     ot_id, estado, error, message_id, enviado_por)
         VALUES ($1::uuid, 'informe', $2, $3, $4, NULL, $5::uuid, $6, $7, $8, $9::uuid)`,
        cert.tenantId,
        destinatarios.join(", "),
        asunto,
        `Envío del documento ${numero} (PDF adjunto).`,
        cert.otId,
        // Sin servidor de correo: «Sin servidor de correo» (mismo criterio que los avisos).
        ok ? "enviado" : estadoCorreo({ quiere: true, destinatarios: destinatarios.length, error }),
        error,
        messageId,
        usuarioDe(req),
      );
    } catch {
      /* sin bitácora de correo en esta BD */
    }

    if (ok && !cert.entregadoAt) {
      await this.prisma.certificado.update({
        where: { id: cert.id },
        data: {
          entregadoAt: new Date(),
          entregaMedio: "correo",
          entregaDestinatario: destinatarios.join(", ").slice(0, 200),
          entregaObservacion: `Enviado por correo desde el LIMS el ${fmtFechaHora(new Date())}.`,
          entregaRegistradaPor: usuarioDe(req),
        },
      });
    }
    return {
      ok,
      error: ok ? null : `No se pudo enviar el correo: ${textoErrorCorreo(error)}. Revise la configuración de correo o registre la entrega manualmente.`,
      destinatarios,
      documento: await this.circuito(id, req),
    };
  }
}
