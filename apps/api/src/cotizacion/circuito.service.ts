import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service";
import { AlcanceService } from "../rbac/alcance.service";
import { FirmasMatrizService } from "../rbac/firmas-matriz.controller";
import type { ReglaFirma } from "../rbac/firmas-resolver";
import { MensajeriaService } from "../mensajeria/mensajeria.module";
import { CotizacionService } from "./cotizacion.service";
import { exigirCotizacionEnAlcance, exigirCotizacionPorCosteo, leeSoloPorCosteo } from "./alcance-cotizacion";
import { leerConfigCircuito } from "./circuito-config";
import {
  ETIQUETA_SOLICITUD,
  calcularRutaCotizacion,
  estadoTrasRespuesta,
  estadoTrasVb,
  esRefirmaReapertura,
  destinoEnvio,
  faltantesParaFirma,
  motivoNoRevisa,
  type DevueltaEn,
  type RevisionMatriz,
  type RevisionResultado,
  motivoNoEditable,
  motivoNoEnviable,
  nivelVbPendiente,
  puedeResponder,
  type FirmaEstado,
  type NivelVb,
  type RespuestaLab,
  type SolicitudRuta,
  unicasPorId,
} from "./circuito-cotizacion";
import { exigirMedioEnvioActivo, textoEnFrase } from "../common/medios-envio";
import { calcularForm05, erroresForm05, erroresPrograma, type Form05Entrada, type ProgramaTrabajo, exigeCosteo, type TipoServicio } from "./form05";
import { errorPedido, lineaAdmiteCosteo, lineaDeCosteo, motivoNoUsable, netoCosteo, nombreCosteo, valorEnLinea, type CosteoAprobado, type PedidoCosteo } from "./usar-costeo";
import { numeroFormulario } from "./numeracion-cotizacion";
import { htmlCotizacion, pdfCotizacion, type FirmasCotizacion } from "./cotizacion-documento";
import { cuerpoCotizacionVigente } from "./plantilla-cotizacion";
import { hoyEnChile, soloFecha } from "./validez";
import { leerReferenciasCosteo } from "./referencias-costeo";
import { hoyCl } from "../ot/plazos";
import { esPrecotizacion } from "./precotizacion";
import { leerMuestras } from "./cotizacion-s1";
import { registrarFuenteDocumental } from "../documentos/registro-documental.service";
import { fuenteSql, unidadCodigo, yaEnGestor } from "../documentos/fuente-sql";
import { nombreArchivoEmitido } from "../documentos/registro";
import { reqSistema } from "../common/req-sistema";
import { avisarGestor } from "../common/eventos";

/** Tipos de unidad a los que Comercial pide fechas y costo (laboratorios y sus equivalentes). */
const TIPOS_CONSULTABLES = ["LABORATORIO", "SUCURSAL", "DELEGACION", "SECCION"];

export interface FilaCot {
  id: string;
  tenantId: string;
  codigo: string;
  estado: string;
  circuito: string | null;
  firmaEstado: FirmaEstado;
  firmaDevueltaMotivo: string | null;
  firmadaAt: Date | null;
  firmadaPorNombre: string | null;
  firmaSolicitadaAt: Date | null;
  firmaSolicitadaPor: string | null;
  revisadaAt: Date | null;
  revisadaPorNombre: string | null;
  revisionComentario: string | null;
  revisionResultado: RevisionResultado;
  devueltaEn: DevueltaEn;
  revisionVersionId: string | null;
  ejecutivoId: string | null;
  enviadaAt: Date | null;
  enviadaMedio: string | null;
  enviadaMedioTexto: string | null;
  enviadaDestinatarios: string | null;
  envioObservacion: string | null;
  ejecutivoNombre: string | null;
  createdAt: Date;
  lineas: number;
  clienteId: string;
  centroCostoId: string | null;
  tipoDocumento: string | null;
  otCodigo: string | null;
}

export interface FilaSol {
  id: string;
  cotizacionId: string;
  unidadId: string | null;
  unidadCodigo: string | null;
  unidadNombre: string | null;
  numero: string | null;
  tipoServicio: string | null;
  estado: string;
  comentarioEjecutivo: string | null;
  conCopia: string | null;
  solicitadaAt: Date | null;
  solicitadaPorNombre: string | null;
  respuesta: string | null;
  comentarioLab: string | null;
  programa: any;
  costeo: any;
  plazoEntregaDias: number | null;
  fechaInicio: Date | null;
  fechaTermino: Date | null;
  respondidaAt: Date | null;
  respondidaPorNombre: string | null;
  vbLabAt: Date | null;
  vbLabPorNombre: string | null;
  vbLabComentario: string | null;
  vbDeptoAt: Date | null;
  vbDeptoPorNombre: string | null;
  vbDeptoComentario: string | null;
  devueltaMotivo: string | null;
  horasHombre: number;
  costoDirecto: number;
}

const SQL_COT = `
  SELECT c.id, c.tenant_id AS "tenantId", c.codigo, c.estado, c.circuito, c.firma_estado AS "firmaEstado",
         c.firma_devuelta_motivo AS "firmaDevueltaMotivo", c.firmada_at AS "firmadaAt", fp.nombre_completo AS "firmadaPorNombre",
         c.firma_solicitada_at AS "firmaSolicitadaAt", c.firma_solicitada_por AS "firmaSolicitadaPor",
         c.revisada_at AS "revisadaAt", rv.nombre_completo AS "revisadaPorNombre", c.revision_comentario AS "revisionComentario",
         c.revision_resultado AS "revisionResultado", c.devuelta_en AS "devueltaEn", c.revision_version_id AS "revisionVersionId",
         c.ejecutivo_id AS "ejecutivoId", c.enviada_at AS "enviadaAt", c.enviada_medio AS "enviadaMedio",
         (SELECT p.etiqueta FROM parametro_sistema p
           WHERE p.tenant_id = c.tenant_id AND p.categoria = 'medio_envio' AND p.codigo = c.enviada_medio LIMIT 1) AS "enviadaMedioTexto",
         c.enviada_destinatarios AS "enviadaDestinatarios", c.envio_observacion AS "envioObservacion",
         e.nombre_completo AS "ejecutivoNombre", c.created_at AS "createdAt", c.cliente_id AS "clienteId",
         c.centro_costo_id AS "centroCostoId", c.tipo_documento AS "tipoDocumento",
         (SELECT count(*)::int FROM linea_cotizacion l WHERE l.cotizacion_id = c.id) AS lineas,
         (SELECT o.codigo FROM orden_trabajo o WHERE o.cotizacion_id = c.id ORDER BY o.created_at LIMIT 1) AS "otCodigo"
    FROM cotizacion c
    LEFT JOIN usuario fp ON fp.id = c.firmada_por
    LEFT JOIN usuario rv ON rv.id = c.revisada_por
    LEFT JOIN usuario e  ON e.id = c.ejecutivo_id
   WHERE c.id = $1::uuid AND c.tenant_id = $2::uuid`;

const SQL_SOL = `
  SELECT s.id, s.cotizacion_id AS "cotizacionId", s.unidad_id AS "unidadId", u.codigo AS "unidadCodigo", u.nombre AS "unidadNombre",
         s.numero, s.tipo_servicio AS "tipoServicio", s.estado, s.comentario_ejecutivo AS "comentarioEjecutivo", s.con_copia AS "conCopia",
         s.solicitada_at AS "solicitadaAt", us.nombre_completo AS "solicitadaPorNombre", s.respuesta, s.comentario_lab AS "comentarioLab",
         s.programa, s.costeo, s.plazo_entrega_dias AS "plazoEntregaDias", s.fecha_inicio AS "fechaInicio", s.fecha_termino AS "fechaTermino",
         s.respondida_at AS "respondidaAt", ur.nombre_completo AS "respondidaPorNombre",
         s.vb_lab_at AS "vbLabAt", ul.nombre_completo AS "vbLabPorNombre", s.vb_lab_comentario AS "vbLabComentario",
         s.vb_depto_at AS "vbDeptoAt", ud.nombre_completo AS "vbDeptoPorNombre", s.vb_depto_comentario AS "vbDeptoComentario",
         s.devuelta_motivo AS "devueltaMotivo", s.horas_hombre::float8 AS "horasHombre", s.costo_directo::float8 AS "costoDirecto"
    FROM solicitud_costeo s
    LEFT JOIN unidad u   ON u.id = s.unidad_id
    LEFT JOIN usuario us ON us.id = s.solicitada_por
    LEFT JOIN usuario ur ON ur.id = s.respondida_por
    LEFT JOIN usuario ul ON ul.id = s.vb_lab_por
    LEFT JOIN usuario ud ON ud.id = s.vb_depto_por
   WHERE s.deleted_at IS NULL AND s.tenant_id = $2::uuid`;

/**
 * Circuito de la cotización (EP-00 2.3–2.8, 3.4): solicitud al laboratorio,
 * respuesta con programa y costeo, V°B°, firma del Jefe DCO, documento y envío.
 * Reglas puras en circuito-cotizacion.ts y form05.ts.
 */
@Injectable()
export class CircuitoCotizacionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
    private readonly matriz: FirmasMatrizService,
    private readonly mensajeria: MensajeriaService,
    private readonly cotizaciones: CotizacionService,
  ) {
    // Gestor documental: la cotización emitida (firmada por el Jefe DCO, o histórica)
    // queda con el PDF que recibe el cliente; una reapertura firmada es versión nueva.
    registrarFuenteDocumental(
      fuenteSql({
        entidad: "cotizacion",
        tipo: "COTIZACION",
        tabla: "cotizacion",
        donde: `((x.firma_estado = 'firmada' OR (COALESCE(x.circuito, 'r1') <> 'r1' AND x.estado NOT IN ('borrador', 'anulada')))
                 OR (x.estado = 'anulada' AND ${yaEnGestor("cotizacion")}))`,
        huella: `COALESCE(x.firma_estado, '') || ':' || COALESCE(x.firmada_at::text, '') || ':' ||
                 CASE WHEN x.estado = 'anulada' THEN 'anulada' ELSE 'vigente' END || ':' || COALESCE(x.total::text, '')`,
        orden: "COALESCE(x.firmada_at, x.created_at) DESC",
        columnas: `x.codigo, x.estado, COALESCE(x.firmada_at, x.fecha_emision::timestamptz, x.created_at) AS fecha,
                   x.cliente_id::text AS cliente_id, x.ot_id::text AS ot_id, x.proyecto_id::text AS proyecto_id,
                   ${unidadCodigo("DCO")}::text AS unidad_id`,
        construir: async (_db, f) => {
          const { pdf } = await this.pdf(reqSistema(f.tenant_id), f.id);
          return {
            tenantId: f.tenant_id,
            entidad: "cotizacion",
            entidadId: f.id,
            tipo: "COTIZACION",
            origen: "SISTEMA",
            titulo: `Cotización ${f.codigo}`,
            numeroOficial: f.codigo,
            unidadId: f.unidad_id,
            otId: f.ot_id,
            clienteId: f.cliente_id,
            proyectoId: f.proyecto_id,
            fechaEmision: f.fecha,
            estadoOrigen: f.estado,
            huellaOrigen: f.huella,
            grupo: "Cotizaciones",
            archivo: { nombre: nombreArchivoEmitido(f.codigo, "Cotización"), mime: "application/pdf", datos: pdf },
            comentario: f.estado === "anulada" ? "Estado en el origen: anulada" : "Cotización emitida",
          };
        },
      }),
    );
  }

  private tenant(req: any): string {
    const t = req?.user?.tenantId;
    if (!t) throw new ForbiddenException("Tenant no resuelto en el token");
    return t;
  }

  private yo(req: any): string | null {
    return req?.user?.sub ?? null;
  }

  private async cot(id: string, tenantId: string): Promise<FilaCot> {
    const f = await this.prisma.$queryRawUnsafe<FilaCot[]>(SQL_COT, id, tenantId);
    if (!f[0]) throw new NotFoundException("Cotización no encontrada");
    return f[0];
  }

  private async solicitudes(cotizacionId: string, tenantId: string): Promise<FilaSol[]> {
    return this.prisma.$queryRawUnsafe<FilaSol[]>(`${SQL_SOL} AND s.cotizacion_id = $1::uuid ORDER BY s.created_at`, cotizacionId, tenantId);
  }

  private async solicitud(id: string, tenantId: string): Promise<FilaSol> {
    const f = await this.prisma.$queryRawUnsafe<FilaSol[]>(`${SQL_SOL} AND s.id = $1::uuid`, id, tenantId);
    if (!f[0]) throw new NotFoundException("Solicitud al laboratorio no encontrada");
    return f[0];
  }

  private async evento(tenantId: string, cotizacionId: string, accion: string, usuarioId: string | null, comentario?: string | null, detalle?: unknown, solicitudId?: string | null) {
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO cotizacion_evento (tenant_id, cotizacion_id, solicitud_id, accion, comentario, detalle, usuario_id)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::jsonb, $7::uuid)`,
      tenantId,
      cotizacionId,
      solicitudId ?? null,
      accion,
      comentario ?? null,
      detalle === undefined ? null : JSON.stringify(detalle),
      usuarioId,
    );
  }

  /* ------------------------------------------------------- responsables --- */

  private async rolesPorCodigo(codigos: string[]) {
    return this.prisma.rol.findMany({
      where: { codigo: { in: codigos } },
      select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true, aliasDe: true },
    });
  }

  /** Quién da el V°B° de un nivel para la unidad de la solicitud (Jefe de Laboratorio · Jefe de Departamento). */
  async responsablesVb(nivel: NivelVb, unidadId: string, tenantId: string) {
    const codigo = nivel === "lab" ? "JEFE_LAB" : "JEFE_DEPTO";
    const rol = (await this.rolesPorCodigo([codigo])).find((r) => r.codigo === codigo);
    if (!rol) return { rol: nivel === "lab" ? "Jefe de Laboratorio" : "Jefe de Departamento", unidad: null as string | null, personas: [] as { id: string; nombre: string }[] };
    const regla: ReglaFirma = {
      id: `vb-${nivel}`,
      tipoDocumento: "COTIZACION_VB",
      unidadId: null,
      orden: 1,
      accion: "VB",
      rolId: rol.id,
      nivelUnidad: nivel === "lab" ? "MISMA" : "DEPARTAMENTO",
      unidadDestinoId: null,
      obligatorio: true,
      activo: true,
      rol,
    };
    const res = await this.matriz.resolver("COTIZACION_VB", unidadId, tenantId, { reglasFijas: [regla] });
    const paso = res.pasos[0];
    return {
      rol: nivel === "lab" ? "Jefe de Laboratorio" : "Jefe de Departamento",
      unidad: paso?.unidad?.codigo ?? null,
      personas: (paso?.responsables ?? []).map((r) => ({ id: r.usuarioId, nombre: r.nombre })),
    };
  }

  /** Responsables del paso FIRMA de la matriz COTIZACION (la cotización la emite el Departamento Comercial). */
  async firmantes(tenantId: string) {
    const dco = (await this.alcance.arbol(tenantId)).porCodigo.get("DCO")?.id ?? null;
    const res = await this.matriz.resolver("COTIZACION", dco, tenantId);
    const pasos = res.pasos.filter((p) => p.accion === "FIRMA");
    const personas = new Map<string, string>();
    for (const p of pasos) for (const r of p.responsables) personas.set(r.usuarioId, r.nombre);
    return [...personas].map(([id, nombre]) => ({ id, nombre }));
  }

  /**
   * Paso REVISA de la matriz COTIZACION (Jefe de la Sección Ventas), resuelto
   * igual que la FIRMA (titular, subrogante, asignación y alternativo). Si la
   * cotización ya está en revisión se resuelve con la versión de la matriz con
   * que se envió (contrato §4.5.2); si no, con la vigente, que se devuelve en
   * `versionId` para fijarla al enviar.
   */
  async revisionMatriz(tenantId: string, versionId?: string | null): Promise<RevisionMatriz & { versionId: string | null }> {
    const dco = (await this.alcance.arbol(tenantId)).porCodigo.get("DCO")?.id ?? null;
    const reglasFijas = versionId ? await this.matriz.reglasDeVersion(versionId) : [];
    const res = await this.matriz.resolver("COTIZACION", dco, tenantId, reglasFijas.length ? { reglasFijas } : {});
    const pasos = res.pasos.filter((p) => p.accion === "REVISA");
    const personas = new Map<string, string>();
    for (const p of pasos) for (const r of p.responsables) personas.set(r.usuarioId, r.nombre);
    const vigente = versionId ?? (await this.matriz.versionVigente("COTIZACION", res.unidadRegla?.id ?? null, tenantId).catch(() => null));
    return { pasoConfigurado: pasos.length > 0, revisores: [...personas].map(([id, nombre]) => ({ id, nombre })), versionId: vigente };
  }

  /**
   * Lectura de la ficha y del documento: el alcance de cotizacion.ver o, si no
   * alcanza, ser revisor designado de la cotización (paso REVISA). El Jefe de la
   * Sección Ventas tiene alcance de su sección (SVT) y la cotización es del
   * Departamento Comercial: sin esto no podría abrir lo que debe revisar.
   */
  private async exigirLectura(req: any, id: string, tenantId: string) {
    try {
      await exigirCotizacionEnAlcance(this.prisma, this.alcance, req, id, "cotizacion.ver");
    } catch (e) {
      if (!(e instanceof ForbiddenException)) throw e;
      const yo = this.yo(req);
      const c = await this.cot(id, tenantId);
      if (!yo || c.circuito !== "r1" || !c.firmaEstado) throw e;
      const rev = await this.revisoresDe(c, tenantId);
      if (!rev.revisores.some((r) => r.id === yo)) throw e;
    }
  }

  /** Revisores de una cotización: con la versión del envío mientras está en revisión. */
  private revisoresDe(c: FilaCot, tenantId: string) {
    return this.revisionMatriz(tenantId, c.firmaEstado === "revision" ? c.revisionVersionId : null);
  }

  private tienePermiso(req: any, permisos: string[]): boolean {
    if ((req?.user?.roles ?? []).includes("SUPERADMIN")) return true;
    const tiene: string[] = req?.user?.permisos ?? [];
    return permisos.every((p) => tiene.includes(p));
  }

  /* ------------------------------------------------------------- estado --- */

  /** Todo lo que pinta la ficha de la cotización: ruta, solicitudes, V°B°, firma, envío y bitácora. */
  async estado(req: any, id: string) {
    const tenantId = this.tenant(req);
    // COM-09: quien solo costea (analista) abre la ficha de las cotizaciones con solicitud a su laboratorio.
    if (leeSoloPorCosteo(req?.user)) await exigirCotizacionPorCosteo(this.prisma, this.alcance, req, id);
    else await this.exigirLectura(req, id, tenantId);
    await this.cotizaciones.vencerFueraDeValidez(tenantId, id);
    const [c, sols, cfg, firmantes] = await Promise.all([
      this.cot(id, tenantId),
      this.solicitudes(id, tenantId),
      leerConfigCircuito(this.prisma, tenantId),
      this.firmantes(tenantId),
    ]);
    const revision = await this.revisoresDe(c, tenantId);
    const yo = this.yo(req);
    const conVb: (FilaSol & { vb: SolicitudRuta["vb"]; puedoResponder: boolean; puedoVb: boolean })[] = [];
    for (const s of sols) {
      const nivel = s.unidadId ? nivelVbPendiente(s.estado, cfg.niveles) : null;
      const vb = nivel && s.unidadId ? { nivel, ...(await this.responsablesVb(nivel, s.unidadId, tenantId)) } : null;
      const enAlcance = s.unidadId ? await this.alcance.puedeVerUnidad(req, s.unidadId, "cotizacion.costear") : false;
      const editable = c.estado === "abierta" && !motivoNoEditable(c.firmaEstado);
      conVb.push({
        ...s,
        vb,
        puedoResponder: editable && puedeResponder(s.estado) && this.tienePermiso(req, ["cotizacion.costear"]) && enAlcance,
        puedoVb: editable && !!vb && this.tienePermiso(req, ["cotizacion.vb"]) && !!yo && vb.personas.some((p) => p.id === yo),
      });
    }
    const hechos = {
      codigo: c.codigo,
      estado: c.estado,
      circuito: c.circuito,
      firmaEstado: c.firmaEstado,
      lineas: c.lineas,
      firmaDevueltaMotivo: c.firmaDevueltaMotivo,
      firmadaPor: c.firmadaPorNombre,
      enviadaAt: c.enviadaAt,
      enviadaMedio: c.enviadaMedio,
      enviadaMedioTexto: c.enviadaMedioTexto,
      ot: c.otCodigo ? { codigo: c.otCodigo } : null,
      precotizacion: esPrecotizacion(c),
      solicitudes: conVb.map((s) => ({ id: s.id, estado: s.estado, unidad: s.unidadCodigo, unidadId: s.unidadId, numero: s.numero, vb: s.vb })),
      firmantes,
      revision: { pasoConfigurado: revision.pasoConfigurado, revisores: revision.revisores },
      revisionResultado: c.revisionResultado,
      revisadaPor: c.revisadaPorNombre,
      devueltaEn: c.devueltaEn,
    };
    const ruta = calcularRutaCotizacion(hechos, cfg);
    let puedoActuar = false;
    const a = ruta.siguiente?.accion;
    if (a) {
      puedoActuar = this.tienePermiso(req, a.permisos);
      if (puedoActuar && a.usuarios) puedoActuar = !!yo && a.usuarios.includes(yo);
      if (puedoActuar && a.unidadId) puedoActuar = await this.alcance.puedeVerUnidad(req, a.unidadId, "cotizacion.costear");
    }
    const eventos = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.id, e.accion, e.comentario, e.detalle, e.created_at AS "createdAt", u.nombre_completo AS "usuarioNombre",
              s.numero AS "solicitudNumero", un.codigo AS "unidadCodigo"
         FROM cotizacion_evento e
         LEFT JOIN usuario u ON u.id = e.usuario_id
         LEFT JOIN solicitud_costeo s ON s.id = e.solicitud_id
         LEFT JOIN unidad un ON un.id = s.unidad_id
        WHERE e.cotizacion_id = $1::uuid AND e.tenant_id = $2::uuid
        ORDER BY e.created_at`,
      id,
      tenantId,
    );
    // Destinatarios sugeridos para «Enviar al cliente»: correo del cliente y de sus contactos.
    const destinatarios = await this.prisma.$queryRawUnsafe<{ nombre: string; cargo: string | null; email: string; principal: boolean }[]>(
      `SELECT cl.razon_social AS nombre, NULL::text AS cargo, cl.email::text AS email, TRUE AS principal
         FROM cliente cl WHERE cl.id = $1::uuid AND cl.email IS NOT NULL AND cl.email::text <> ''
       UNION ALL
       SELECT ct.nombre, ct.cargo, ct.email::text, COALESCE(ct.principal, ct.es_principal, FALSE)
         FROM contacto ct WHERE ct.cliente_id = $1::uuid AND ct.deleted_at IS NULL AND COALESCE(ct.activo, TRUE)
          AND ct.email IS NOT NULL AND ct.email::text <> ''`,
      c.clienteId,
    );
    const faltanFirma = faltantesParaFirma(c, sols.map((s) => ({ id: s.id, estado: s.estado, unidad: s.unidadCodigo, numero: s.numero })), cfg, "enviar");
    const editable = c.estado === "abierta" && !motivoNoEditable(c.firmaEstado);
    return {
      // F030: las muestras de la cotización, para que el laboratorio asigne a una muestra los ensayos que agrega.
      cotizacion: { ...c, muestras: (await leerMuestras(this.prisma as any, id)).map((m) => ({ n: m.n, descripcion: m.descripcion })) },
      config: { niveles: cfg.niveles, exigirConsulta: cfg.exigirConsulta, exigirFirma: cfg.exigirFirma, cfaPct: cfg.cfaPct, margenParticularPct: cfg.margenParticularPct, ivaPct: cfg.ivaPct, precioEjercito: cfg.precioEjercito },
      ruta: { ...ruta, siguiente: ruta.siguiente ? { ...ruta.siguiente, puedoActuar } : null },
      solicitudes: conVb.map((s) => ({ ...s, etiquetaEstado: ETIQUETA_SOLICITUD[s.estado] ?? s.estado })),
      firmantes: firmantes.map((f) => f.nombre),
      revisores: revision.revisores.map((f) => f.nombre),
      revisionConfigurada: revision.pasoConfigurado,
      faltantesFirma: faltanFirma,
      eventos,
      destinatarios,
      puedo: {
        solicitar: editable && this.tienePermiso(req, ["cotizacion.crear"]),
        enviarAFirma: faltanFirma.length === 0 && c.circuito === "r1" && this.tienePermiso(req, ["cotizacion.crear"]),
        // Regla expresa: quien elaboró también revisa si la matriz lo designa (motivoNoRevisa).
        revisar: c.circuito === "r1" && c.estado === "abierta" && this.tienePermiso(req, ["cotizacion.revisar"]) && !motivoNoRevisa(c, revision.revisores, yo, c.ejecutivoId),
        firmar: c.firmaEstado === "pendiente" && (c.estado === "abierta" || esRefirmaReapertura(c)) && this.tienePermiso(req, ["cotizacion.firmar"]) && !!yo && firmantes.some((f) => f.id === yo),
        enviarCliente: !motivoNoEnviable(c) && this.tienePermiso(req, ["cotizacion.crear"]),
      },
    };
  }

  /* --------------------------------------------------------- solicitudes --- */

  /** 2.3 / 2.4 · El ejecutivo pide fechas (servicio estándar) o abre el formulario de costeo (no estándar). */
  async solicitar(req: any, id: string, b: { unidadId: string; tipoServicio: TipoServicio; comentario?: string | null; conCopia?: string | null }) {
    const tenantId = this.tenant(req);
    await exigirCotizacionEnAlcance(this.prisma, this.alcance, req, id);
    const c = await this.cot(id, tenantId);
    if (c.estado !== "abierta") throw new ConflictException(`La cotización ${c.codigo} no está Abierta: no se puede consultar al laboratorio.`);
    const noEditable = motivoNoEditable(c.firmaEstado);
    if (noEditable) throw new ConflictException(noEditable);
    const un = (await this.alcance.arbol(tenantId)).porId.get(b.unidadId);
    if (!un) throw new BadRequestException("El laboratorio indicado no existe.");
    if (!TIPOS_CONSULTABLES.includes(String(un.tipo ?? "").toUpperCase()))
      throw new BadRequestException(`${un.codigo} no es un laboratorio: elija el laboratorio que realizará el servicio.`);
    const viva = await this.prisma.$queryRawUnsafe<{ numero: string | null }[]>(
      `SELECT numero FROM solicitud_costeo WHERE cotizacion_id = $1::uuid AND unidad_id = $2::uuid AND deleted_at IS NULL AND estado <> 'rechazado'`,
      id,
      b.unidadId,
    );
    if (viva.length) throw new ConflictException(`Ya hay una solicitud vigente a ${un.codigo} en esta cotización.`);
    const fila = await this.prisma.$transaction(async (tx) => {
      let numero: string | null = null;
      if (exigeCosteo(b.tipoServicio)) {
        const r = await tx.$queryRawUnsafe<{ n: number }[]>(
          `UPDATE cotizacion SET form_correlativo = form_correlativo + 1 WHERE id = $1::uuid RETURNING form_correlativo AS n`,
          id,
        );
        numero = numeroFormulario(c.codigo, Number(r[0].n));
      }
      const ins = await tx.$queryRawUnsafe<{ id: string }[]>(
        `INSERT INTO solicitud_costeo (tenant_id, cotizacion_id, unidad_id, numero, tipo_servicio, estado, comentario_ejecutivo, con_copia,
                                       solicitada_por, solicitada_at, glosa, updated_at)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'solicitado', $6, $7, $8::uuid, now(), $9, now())
         RETURNING id`,
        tenantId,
        id,
        b.unidadId,
        numero,
        b.tipoServicio,
        b.comentario?.trim() || null,
        b.conCopia?.trim() || null,
        this.yo(req),
        b.tipoServicio === "no_estandar" ? "Formulario de cotización (FORM05)" : b.tipoServicio === "comision" ? "Costeo de comisión (FORM05)" : "Solicitud de fechas",
      );
      return { id: ins[0].id, numero };
    });
    await this.evento(tenantId, id, "solicitud", this.yo(req), b.comentario ?? null, { unidad: un.codigo, tipoServicio: b.tipoServicio, numero: fila.numero }, fila.id);
    return { ok: true, id: fila.id, numero: fila.numero, mensaje: `Solicitud enviada a ${un.codigo}${fila.numero ? ` (${fila.numero})` : ""}.` };
  }

  /** El ejecutivo retira una solicitud aún sin V°B° (p. ej. el laboratorio no realiza el servicio). */
  async retirar(req: any, solicitudId: string, motivo: string) {
    const tenantId = this.tenant(req);
    const s = await this.solicitud(solicitudId, tenantId);
    await exigirCotizacionEnAlcance(this.prisma, this.alcance, req, s.cotizacionId);
    const c = await this.cot(s.cotizacionId, tenantId);
    const noEditable = motivoNoEditable(c.firmaEstado);
    if (noEditable) throw new ConflictException(noEditable);
    if (!["solicitado", "devuelto", "rechazado"].includes(s.estado))
      throw new ConflictException(`La solicitud ya tiene respuesta o V°B° (${ETIQUETA_SOLICITUD[s.estado] ?? s.estado}): no se retira.`);
    await this.prisma.$executeRawUnsafe(`UPDATE solicitud_costeo SET deleted_at = now(), updated_at = now() WHERE id = $1::uuid`, solicitudId);
    await this.evento(tenantId, s.cotizacionId, "solicitud_retirada", this.yo(req), motivo, { unidad: s.unidadCodigo }, solicitudId);
    return { ok: true, mensaje: `Solicitud a ${s.unidadCodigo} retirada.` };
  }

  /**
   * Contrato 4.1.4 · tarifas HH/HM vigentes (las HM, de los equipos del
   * laboratorio de la solicitud) y consumibles con su costo, para precargar el
   * FORM05. Mismo permiso y alcance que responder la solicitud.
   */
  async referenciasCosteo(req: any, solicitudId: string) {
    const tenantId = this.tenant(req);
    const s = await this.solicitud(solicitudId, tenantId);
    await this.alcance.exigirUnidad(req, s.unidadId, `la solicitud ${s.numero ?? ""}`.trim(), "cotizacion.costear");
    return leerReferenciasCosteo(this.prisma, tenantId, s.unidadId, hoyCl());
  }

  /** 2.5 · El laboratorio responde: programa de trabajo (FORM06) y, si no es estándar, formulario de costeo (FORM05). */
  async responder(
    req: any,
    solicitudId: string,
    b: { respuesta: RespuestaLab; comentario?: string | null; programa?: ProgramaTrabajo | null; costeo?: Form05Entrada | null },
  ) {
    const tenantId = this.tenant(req);
    const s = await this.solicitud(solicitudId, tenantId);
    await this.alcance.exigirUnidad(req, s.unidadId, `la solicitud ${s.numero ?? ""}`.trim(), "cotizacion.costear");
    const c = await this.cot(s.cotizacionId, tenantId);
    if (c.estado !== "abierta") throw new ConflictException(`La cotización ${c.codigo} ya no está Abierta (${c.estado}).`);
    const noEditable = motivoNoEditable(c.firmaEstado);
    if (noEditable) throw new ConflictException(noEditable);
    if (!puedeResponder(s.estado))
      throw new ConflictException(`La solicitud ya fue respondida (${ETIQUETA_SOLICITUD[s.estado] ?? s.estado}).`);
    const comentario = b.comentario?.trim() || null;
    if ((b.respuesta === "rechazar" || b.respuesta === "aceptar_con_comentario") && !comentario)
      throw new BadRequestException(b.respuesta === "rechazar" ? "Indique por qué el laboratorio no realiza el servicio." : "Escriba el comentario para Comercial.");
    const cfg = await leerConfigCircuito(this.prisma, tenantId);
    let programa: ProgramaTrabajo | null = null;
    let costeo: any = null;
    if (b.respuesta !== "rechazar") {
      if (!b.programa) throw new BadRequestException("Complete el programa de trabajo (FORM06): al menos el plazo de entrega propuesto.");
      const ep = erroresPrograma(b.programa);
      if (ep.length) throw new BadRequestException(ep.join(" "));
      programa = b.programa;
      if (exigeCosteo(s.tipoServicio)) {
        if (!b.costeo)
          throw new BadRequestException(
            s.tipoServicio === "comision"
              ? "Comisión: complete el costeo (horas por rol, viáticos, pasajes, traslados y arriendo) en el formulario de costeo (FORM05)."
              : "Servicio no estandarizado: complete el formulario de costeo (FORM05).",
          );
        const ec = erroresForm05(b.costeo);
        if (ec.length) throw new BadRequestException(ec.join(" "));
        costeo = { ...b.costeo, resultado: calcularForm05(b.costeo, cfg) };
      } else if (b.costeo) {
        const ec = erroresForm05(b.costeo);
        if (!ec.length) costeo = { ...b.costeo, resultado: calcularForm05(b.costeo, cfg) };
      }
    }
    const nuevo = estadoTrasRespuesta(b.respuesta, cfg.niveles);
    await this.prisma.$executeRawUnsafe(
      `UPDATE solicitud_costeo
          SET estado = $2, respuesta = $3, comentario_lab = $4, programa = $5::jsonb, costeo = $6::jsonb,
              plazo_entrega_dias = $7, fecha_inicio = $8::date, fecha_termino = $9::date,
              horas_hombre = $10, costo_directo = $11,
              respondida_por = $12::uuid, respondida_at = now(),
              vb_lab_por = NULL, vb_lab_at = NULL, vb_lab_comentario = NULL,
              vb_depto_por = NULL, vb_depto_at = NULL, vb_depto_comentario = NULL,
              updated_at = now()
        WHERE id = $1::uuid`,
      solicitudId,
      nuevo,
      b.respuesta,
      comentario,
      programa ? JSON.stringify(programa) : null,
      costeo ? JSON.stringify(costeo) : null,
      programa?.plazoEntregaDias ?? null,
      programa?.fechaInicio || null,
      programa?.fechaTermino || null,
      costeo?.resultado?.horasHombreTotal ?? 0,
      costeo?.resultado?.cdt ?? 0,
      this.yo(req),
    );
    await this.evento(tenantId, s.cotizacionId, b.respuesta === "rechazar" ? "laboratorio_rechaza" : "respuesta_laboratorio", this.yo(req), comentario, {
      respuesta: b.respuesta,
      plazoEntregaDias: programa?.plazoEntregaDias ?? null,
      cdt: costeo?.resultado?.cdt ?? null,
      precioParticular: costeo?.resultado?.precioParticular ?? null,
    }, solicitudId);
    return {
      ok: true,
      estado: nuevo,
      resultado: costeo?.resultado ?? null,
      mensaje: b.respuesta === "rechazar" ? "Respuesta registrada: el laboratorio no realiza el servicio. Comercial queda avisado." : `Respuesta enviada. ${nuevo === "aprobado" ? "Queda lista para la firma." : "Queda pendiente del V°B°."}`,
    };
  }

  /**
   * Cotización compartida (sesiones 27-10 y 06-11): mientras responde la
   * solicitud, el laboratorio agrega los ensayos (y su cantidad) a una
   * cotización que Comercial guardó solo con la cabecera.
   */
  async agregarEnsayos(req: any, solicitudId: string, b: { lineas: { catEnsayoId: string; cantidad?: number; motivoPrecioManual?: string | null; precioUnitario?: number; muestraN?: number | null }[] }) {
    const tenantId = this.tenant(req);
    const s = await this.solicitud(solicitudId, tenantId);
    await this.alcance.exigirUnidad(req, s.unidadId, `la solicitud ${s.numero ?? ""}`.trim(), "cotizacion.costear");
    if (!puedeResponder(s.estado))
      throw new ConflictException(`La solicitud ya fue respondida (${ETIQUETA_SOLICITUD[s.estado] ?? s.estado}): pida a Comercial que la devuelva para agregar ensayos.`);
    if (!b.lineas?.length) throw new BadRequestException("Elija al menos un ensayo.");
    const r = await this.cotizaciones.agregarLineas(
      s.cotizacionId,
      b.lineas.map((l) => ({ catEnsayoId: l.catEnsayoId, cantidad: l.cantidad ?? 1, motivoPrecioManual: l.motivoPrecioManual ?? undefined, precioUnitario: l.precioUnitario, muestraN: l.muestraN ?? null })) as any,
      tenantId,
      this.yo(req) ?? undefined,
      s.unidadCodigo ?? null,
    );
    return {
      ok: true,
      agregadas: r.agregadas,
      omitidas: r.omitidas,
      mensaje: `${r.agregadas} ensayo(s) agregado(s) a la cotización${r.omitidas ? `; ${r.omitidas} ya estaba(n)` : ""}.`,
    };
  }

  /* --------------------------------------------- valores del costeo (4.1.4) --- */

  private aCosteo(s: FilaSol): CosteoAprobado {
    return { estado: s.estado, numero: s.numero, unidad: s.unidadCodigo, resultado: s.costeo?.resultado ?? null, plazoEntregaDias: s.plazoEntregaDias };
  }

  private async contextoCosteo(req: any, solicitudId: string) {
    const tenantId = this.tenant(req);
    const s = await this.solicitud(solicitudId, tenantId);
    await exigirCotizacionEnAlcance(this.prisma, this.alcance, req, s.cotizacionId);
    const c = await this.cot(s.cotizacionId, tenantId);
    const cot = await this.cotizaciones.detalle(s.cotizacionId, tenantId);
    const validez = await this.cotizaciones.calcularValidezPara(tenantId, cot.clienteId, cot.centroCostoId, cot.fechaEmision ?? undefined, (cot as any).tipoClienteCodigo ?? null);
    const neto = netoCosteo(this.aCosteo(s), {
      ejercito: validez.reglaPrecio === "EJERCITO",
      moneda: cot.moneda,
      dolar: cot.dolarValor != null ? Number(cot.dolarValor) : null,
    });
    const bloqueo = motivoNoUsable(this.aCosteo(s), { estado: c.estado, noEditable: motivoNoEditable(c.firmaEstado), precotizacion: esPrecotizacion(c) });
    return { tenantId, s, c, cot, neto, bloqueo };
  }

  /** Lo que «Usar valores del costeo» llevaría y lo que la cotización tiene hoy (nada se cambia). */
  async valoresCosteo(req: any, solicitudId: string) {
    const { s, cot, neto, bloqueo } = await this.contextoCosteo(req, solicitudId);
    const nombre = nombreCosteo({ numero: s.numero, unidad: s.unidadCodigo });
    return {
      bloqueo,
      nombre,
      moneda: cot.moneda,
      neto,
      plazoDias: s.plazoEntregaDias,
      actual: { plazoDias: cot.plazoEntregaDias ?? null, neto: Number(cot.neto ?? 0), total: Number(cot.total ?? 0) },
      yaAgregado: cot.lineas.some((l: any) => lineaDeCosteo(l, nombre)),
      lineas: cot.lineas
        .filter((l: any) => lineaAdmiteCosteo(l))
        .map((l: any) => ({ id: l.id, orden: l.orden, descripcion: l.descripcion, cantidad: l.cantidad, precioUnitario: Number(l.precioUnitario), origen: l.precioOrigen })),
    };
  }

  /**
   * Contrato 4.1.4 · el ejecutivo lleva a la cotización el neto del FORM05 y el
   * plazo del FORM06. No invalida el V°B°: los valores son los del costeo aprobado.
   */
  async usarValores(req: any, solicitudId: string, p: PedidoCosteo) {
    const e = errorPedido(p);
    if (e) throw new BadRequestException(e);
    const { tenantId, s, cot, neto, bloqueo } = await this.contextoCosteo(req, solicitudId);
    if (bloqueo) throw new ConflictException(bloqueo);
    if (p.usarNeto && !neto) throw new BadRequestException("La respuesta del laboratorio no trae un costeo con valor neto (o falta el dólar de la cotización en US$).");
    if (p.usarPlazo && !s.plazoEntregaDias) throw new BadRequestException("La respuesta del laboratorio no trae plazo de entrega.");
    const nombre = nombreCosteo({ numero: s.numero, unidad: s.unidadCodigo });
    const motivo = p.motivo.trim();
    const antes: Record<string, unknown> = {};
    const despues: Record<string, unknown> = {};
    const linea = p.usarNeto && p.lineaId ? cot.lineas.find((l: any) => l.id === p.lineaId) : null;
    if (p.usarNeto && p.lineaId) {
      if (!linea) throw new BadRequestException("La línea elegida ya no está en la cotización: vuelva a abrir el diálogo.");
      if (!lineaAdmiteCosteo(linea as any)) throw new ConflictException("Esa línea toma su precio de la lista o de la ficha: no admite el valor del costeo.");
    }
    if (p.usarNeto && !p.lineaId && cot.lineas.some((l: any) => lineaDeCosteo(l, nombre)))
      throw new ConflictException(`La cotización ya tiene una línea con el ${nombre}: elíjala para actualizar su valor.`);
    let nueva: any = null;
    let cambio: { id: string; precioUnitario: number; subtotal: number; precioOrigen: string } | null = null;
    if (p.usarNeto && neto) {
      if (linea) {
        const v = valorEnLinea(neto.valor, Number((linea as any).cantidad) || 1, cot.moneda);
        if (v.error) throw new BadRequestException(v.error);
        cambio = { id: (linea as any).id, precioUnitario: v.precioUnitario, subtotal: v.subtotal, precioOrigen: `Costeo ${nombre}: ${motivo}`.slice(0, 300) };
        antes.linea = { descripcion: (linea as any).descripcion, precioUnitario: Number((linea as any).precioUnitario), origen: (linea as any).precioOrigen ?? null };
        despues.linea = { descripcion: (linea as any).descripcion, precioUnitario: v.precioUnitario, neto: neto.valor, columna: neto.columna };
      } else {
        const orden = cot.lineas.reduce((m: number, l: any) => Math.max(m, Number(l.orden ?? 0)), 0) + 1;
        nueva = {
          tipo: "otros", descripcion: `Servicio según costeo ${nombre}`, cantidad: 1, precioUnitario: neto.valor, subtotal: neto.valor,
          descuentoPct: 0, orden, precioOrigen: `Costeo ${nombre}: ${motivo}`.slice(0, 300),
        };
        despues.linea = { descripcion: nueva.descripcion, precioUnitario: neto.valor, neto: neto.valor, columna: neto.columna, nueva: true };
      }
    }
    if (p.usarPlazo) {
      antes.plazoEntregaDias = cot.plazoEntregaDias ?? null;
      despues.plazoEntregaDias = s.plazoEntregaDias;
    }
    const r = await this.cotizaciones.aplicarCosteo(cot, { nueva, cambio, plazoEntregaDias: p.usarPlazo ? s.plazoEntregaDias : undefined });
    antes.total = Number(cot.total ?? 0);
    despues.total = Number(r.total ?? 0);
    await this.evento(tenantId, s.cotizacionId, "valores_costeo", this.yo(req), motivo, { costeo: nombre, unidad: s.unidadCodigo, moneda: cot.moneda, antes, despues }, solicitudId);
    const partes = [p.usarNeto ? `el neto del ${nombre}` : null, p.usarPlazo ? `el plazo de ${s.plazoEntregaDias} días hábiles` : null].filter(Boolean);
    return { ok: true, mensaje: `La cotización tomó ${partes.join(" y ")}. Queda en su bitácora.` };
  }

  /** 2.6 · V°B° del laboratorio o del departamento: dar o devolver con comentario. */
  async vb(req: any, solicitudId: string, b: { accion: "dar" | "devolver"; comentario?: string | null }) {
    const tenantId = this.tenant(req);
    const s = await this.solicitud(solicitudId, tenantId);
    const c = await this.cot(s.cotizacionId, tenantId);
    if (c.estado !== "abierta") throw new ConflictException(`La cotización ${c.codigo} ya no está Abierta (${c.estado}).`);
    const noEditable = motivoNoEditable(c.firmaEstado);
    if (noEditable) throw new ConflictException(noEditable);
    const cfg = await leerConfigCircuito(this.prisma, tenantId);
    const nivel = s.unidadId ? nivelVbPendiente(s.estado, cfg.niveles) : null;
    if (!nivel || !s.unidadId) throw new ConflictException(`La solicitud no espera V°B° (${ETIQUETA_SOLICITUD[s.estado] ?? s.estado}).`);
    const resp = await this.responsablesVb(nivel, s.unidadId, tenantId);
    const yo = this.yo(req);
    if (!yo || !resp.personas.some((p) => p.id === yo))
      throw new ForbiddenException(
        `El V°B° ${nivel === "lab" ? "del laboratorio" : "del departamento"} lo da ${resp.rol}${resp.unidad ? ` de ${resp.unidad}` : ""}` +
          `${resp.personas.length ? ` (${resp.personas.map((p) => p.nombre).join(", ")})` : ": no hay nadie asignado a esa jefatura"}.`,
      );
    const comentario = b.comentario?.trim() || null;
    if (b.accion === "devolver" && !comentario) throw new BadRequestException("Indique el motivo de la devolución.");
    const nuevo = estadoTrasVb(nivel, cfg.niveles, b.accion);
    const col = nivel === "lab" ? "vb_lab" : "vb_depto";
    if (b.accion === "dar") {
      await this.prisma.$executeRawUnsafe(
        `UPDATE solicitud_costeo SET estado = $2, ${col}_por = $3::uuid, ${col}_at = now(), ${col}_comentario = $4, updated_at = now() WHERE id = $1::uuid`,
        solicitudId,
        nuevo,
        yo,
        comentario,
      );
    } else {
      await this.prisma.$executeRawUnsafe(
        `UPDATE solicitud_costeo SET estado = 'devuelto', devuelta_motivo = $2,
                vb_lab_por = NULL, vb_lab_at = NULL, vb_lab_comentario = NULL,
                vb_depto_por = NULL, vb_depto_at = NULL, vb_depto_comentario = NULL, updated_at = now()
          WHERE id = $1::uuid`,
        solicitudId,
        comentario,
      );
    }
    await this.evento(tenantId, s.cotizacionId, b.accion === "dar" ? `vb_${nivel}` : `vb_${nivel}_devuelto`, yo, comentario, { unidad: s.unidadCodigo }, solicitudId);
    return {
      ok: true,
      estado: nuevo,
      mensaje: b.accion === "dar" ? `V°B° ${nivel === "lab" ? "del laboratorio" : "del departamento"} registrado.` : "Respuesta devuelta al laboratorio con su comentario.",
    };
  }

  /** Bandeja del laboratorio: solicitudes de sus unidades (por responder, por V°B° o todas). */
  async bandejaLaboratorio(req: any, filtro: { estado?: string }) {
    const tenantId = this.tenant(req);
    const unidades = await this.alcance.filtroUnidades(req);
    const estados =
      filtro.estado === "por_responder" ? ["solicitado", "devuelto"] : filtro.estado === "vb" ? ["respondido", "vb_lab"] : null;
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT s.id, s.numero, s.estado, s.tipo_servicio AS "tipoServicio", s.solicitada_at AS "solicitadaAt",
              s.respondida_at AS "respondidaAt", s.plazo_entrega_dias AS "plazoEntregaDias", s.comentario_ejecutivo AS "comentarioEjecutivo",
              u.id AS "unidadId", u.codigo AS "unidadCodigo", u.nombre AS "unidadNombre",
              c.id AS "cotizacionId", c.codigo AS "cotizacionCodigo", c.estado AS "cotizacionEstado", cl.razon_social AS "cliente",
              us.nombre_completo AS "solicitadaPorNombre"
         FROM solicitud_costeo s
         JOIN cotizacion c ON c.id = s.cotizacion_id
         JOIN unidad u ON u.id = s.unidad_id
         LEFT JOIN cliente cl ON cl.id = c.cliente_id
         LEFT JOIN usuario us ON us.id = s.solicitada_por
        WHERE s.deleted_at IS NULL AND s.tenant_id = $1::uuid
          AND ($2::uuid[] IS NULL OR s.unidad_id = ANY($2::uuid[]))
          AND ($3::text[] IS NULL OR s.estado = ANY($3::text[]))
          AND ($3::text[] IS NULL OR c.estado = 'abierta')
        ORDER BY s.solicitada_at DESC NULLS LAST
        LIMIT 300`,
      tenantId,
      unidades,
      estados,
    );
    const cfg = await leerConfigCircuito(this.prisma, tenantId);
    const yo = this.yo(req);
    const data = [];
    const cache = new Map<string, Awaited<ReturnType<CircuitoCotizacionService["responsablesVb"]>>>();
    for (const f of unicasPorId(filas)) {
      const nivel = nivelVbPendiente(f.estado, cfg.niveles);
      let vb = null as Awaited<ReturnType<CircuitoCotizacionService["responsablesVb"]>> | null;
      if (nivel) {
        const k = `${nivel}:${f.unidadId}`;
        if (!cache.has(k)) cache.set(k, await this.responsablesVb(nivel, f.unidadId, tenantId));
        vb = cache.get(k) ?? null;
      }
      data.push({
        ...f,
        etiquetaEstado: ETIQUETA_SOLICITUD[f.estado] ?? f.estado,
        nivelVb: nivel,
        vbResponsables: vb?.personas.map((p) => p.nombre) ?? [],
        meToca: puedeResponder(f.estado) || (!!vb && !!yo && vb.personas.some((p) => p.id === yo)),
      });
    }
    return { data };
  }

  /* ---------------------------------------------------------------- firma --- */

  /** 2.7 → 2.8 · El ejecutivo envía la cotización a firma del Jefe DCO. */
  async enviarAFirma(req: any, id: string) {
    const tenantId = this.tenant(req);
    await exigirCotizacionEnAlcance(this.prisma, this.alcance, req, id);
    const c = await this.cot(id, tenantId);
    if (c.circuito !== "r1") throw new ConflictException("Cotización anterior al circuito de firma: no se envía a firma.");
    const sols = await this.solicitudes(id, tenantId);
    const cfg = await leerConfigCircuito(this.prisma, tenantId);
    const f = faltantesParaFirma(c, sols.map((s) => ({ id: s.id, estado: s.estado, unidad: s.unidadCodigo, numero: s.numero })), cfg, "enviar");
    if (f.length) throw new ConflictException(`No se puede enviar a firma: ${f.join(" ")}`);
    const firmantes = await this.firmantes(tenantId);
    if (!firmantes.length)
      throw new ConflictException("La matriz de firmas COTIZACION no tiene a nadie para firmar (Jefe del Departamento Comercial): asígnelo en Administración › Estructura.");
    // Paso REVISA (Jefe de la Sección Ventas): con revisores va a revisión; sin
    // nadie asignado no se detiene y pasa directo a firma (destinoEnvio).
    const rev = await this.revisionMatriz(tenantId);
    const destino = destinoEnvio(rev);
    const filas = (await this.prisma.$queryRawUnsafe(
      `UPDATE cotizacion SET firma_estado = $3, firma_solicitada_por = $2::uuid, firma_solicitada_at = now(),
              firma_devuelta_motivo = NULL, devuelta_en = NULL, revisada_por = NULL, revisada_at = NULL,
              revision_comentario = NULL, revision_resultado = $4, revision_version_id = $5::uuid, updated_at = now()
        WHERE id = $1::uuid AND (firma_estado IS NULL OR firma_estado = 'devuelta') RETURNING id`,
      id,
      this.yo(req),
      destino.firmaEstado,
      destino.revisionResultado,
      destino.firmaEstado === "revision" ? rev.versionId : null,
    )) as unknown[];
    if (!filas.length) throw new ConflictException("La cotización ya fue enviada: recárguela.");
    if (destino.firmaEstado === "revision") {
      await this.evento(tenantId, id, "enviada_a_revision", this.yo(req), null, { revisores: rev.revisores.map((x) => x.nombre), versionMatriz: rev.versionId });
      return { ok: true, mensaje: `Cotización ${c.codigo} enviada a revisión de ${rev.revisores.map((x) => x.nombre).join(", ")} (Jefe de la Sección Ventas).` };
    }
    await this.evento(tenantId, id, "revision_sin_revisor", this.yo(req), destino.sinRevisor, { pasoConfigurado: rev.pasoConfigurado });
    await this.evento(tenantId, id, "enviada_a_firma", this.yo(req), null, { firmantes: firmantes.map((x) => x.nombre), sinRevisor: true });
    return { ok: true, mensaje: `Cotización ${c.codigo} enviada a firma de ${firmantes.map((x) => x.nombre).join(", ")} (sin revisor asignado en la matriz).` };
  }

  /* ------------------------------------------------------------- revisión --- */

  /** Exige que quien llama sea revisor designado (paso REVISA). Quien elaboró puede serlo: motivoNoRevisa. */
  private async exigirRevisor(req: any, c: FilaCot, tenantId: string) {
    const rev = await this.revisoresDe(c, tenantId);
    const motivo = motivoNoRevisa(c, rev.revisores, this.yo(req), c.ejecutivoId ?? c.firmaSolicitadaPor);
    if (!motivo) return rev;
    if (c.firmaEstado !== "revision") throw new ConflictException(motivo);
    throw new ForbiddenException(motivo);
  }

  /** El Jefe de la Sección Ventas aprueba la revisión: la cotización pasa a firma del Jefe DCO. */
  async aprobarRevision(req: any, id: string, comentario?: string | null) {
    const tenantId = this.tenant(req);
    const c = await this.cot(id, tenantId);
    if (c.circuito !== "r1") throw new ConflictException("Cotización anterior al circuito de firma: no tiene revisión.");
    await this.exigirRevisor(req, c, tenantId);
    const sols = await this.solicitudes(id, tenantId);
    const cfg = await leerConfigCircuito(this.prisma, tenantId);
    const f = faltantesParaFirma(c, sols.map((s) => ({ id: s.id, estado: s.estado, unidad: s.unidadCodigo, numero: s.numero })), cfg, "revisar");
    if (f.length) throw new ConflictException(`No se puede aprobar la revisión: ${f.join(" ")}`);
    const firmantes = await this.firmantes(tenantId);
    const filas = (await this.prisma.$queryRawUnsafe(
      `UPDATE cotizacion SET firma_estado = 'pendiente', revisada_por = $2::uuid, revisada_at = now(), revision_comentario = $3,
              revision_resultado = 'aprobada', updated_at = now()
        WHERE id = $1::uuid AND firma_estado = 'revision' RETURNING id`,
      id,
      this.yo(req),
      comentario?.trim() || null,
    )) as unknown[];
    if (!filas.length) throw new ConflictException("La cotización ya no está en revisión: recárguela.");
    await this.evento(tenantId, id, "revision_aprobada", this.yo(req), comentario?.trim() || null, {
      autoRevision: !!this.yo(req) && this.yo(req) === (c.ejecutivoId ?? c.firmaSolicitadaPor),
    });
    await this.evento(tenantId, id, "enviada_a_firma", this.yo(req), null, { firmantes: firmantes.map((x) => x.nombre), trasRevision: true });
    return { ok: true, mensaje: `Revisión aprobada. Cotización ${c.codigo} enviada a firma de ${firmantes.map((x) => x.nombre).join(", ") || "el Jefe DCO"}.` };
  }

  /** El Jefe de la Sección Ventas devuelve la cotización al ejecutivo con observaciones. */
  async devolverRevision(req: any, id: string, motivo: string) {
    const tenantId = this.tenant(req);
    const c = await this.cot(id, tenantId);
    await this.exigirRevisor(req, c, tenantId);
    const filas = (await this.prisma.$queryRawUnsafe(
      `UPDATE cotizacion SET firma_estado = 'devuelta', devuelta_en = 'revision', firma_devuelta_motivo = $2, updated_at = now()
        WHERE id = $1::uuid AND firma_estado = 'revision' RETURNING id`,
      id,
      motivo,
    )) as unknown[];
    if (!filas.length) throw new ConflictException("La cotización ya no está en revisión: recárguela.");
    await this.evento(tenantId, id, "revision_devuelta", this.yo(req), motivo);
    return { ok: true, mensaje: `Cotización ${c.codigo} devuelta al ejecutivo con observaciones.` };
  }

  /** Mi bandeja: cotizaciones en revisión que le tocan al usuario (paso REVISA, con la versión de cada envío). */
  async porRevisar(req: any): Promise<{ id: string; codigo: string; cliente: string | null; enviadaAt: Date | null; ejecutivo: string | null }[]> {
    const tenantId = req?.user?.tenantId;
    const yo = this.yo(req);
    if (!tenantId || !yo) return [];
    const filas = await this.prisma.$queryRawUnsafe<{ id: string; codigo: string; cliente: string | null; enviadaAt: Date | null; ejecutivo: string | null; version: string | null }[]>(
      `SELECT c.id, c.codigo, cl.razon_social AS cliente, c.firma_solicitada_at AS "enviadaAt", e.nombre_completo AS ejecutivo,
              c.revision_version_id AS version
         FROM cotizacion c
         LEFT JOIN cliente cl ON cl.id = c.cliente_id
         LEFT JOIN usuario e ON e.id = c.ejecutivo_id
        WHERE c.tenant_id = $1::uuid AND c.estado = 'abierta' AND c.firma_estado = 'revision'
        ORDER BY c.firma_solicitada_at NULLS LAST, c.codigo`,
      tenantId,
    );
    const porVersion = new Map<string, string[]>();
    const out: typeof filas = [];
    for (const f of filas) {
      const k = f.version ?? "";
      if (!porVersion.has(k)) porVersion.set(k, (await this.revisionMatriz(tenantId, f.version)).revisores.map((r) => r.id));
      if (porVersion.get(k)!.includes(yo)) out.push(f);
    }
    return out.map(({ version: _v, ...f }) => f);
  }

  /**
   * COM-02: la reapertura la autoriza el Jefe DCO o su subrogante, los mismos
   * que firman la cotización según la matriz COTIZACION. SUPERADMIN pasa.
   */
  async exigirJefeDco(req: any) {
    if ((req?.user?.roles ?? []).includes("SUPERADMIN")) return;
    const tenantId = this.tenant(req);
    const firmantes = await this.firmantes(tenantId);
    const yo = this.yo(req);
    if (!yo || !firmantes.some((f) => f.id === yo))
      throw new ForbiddenException(
        `La reapertura la autoriza el Jefe del Departamento Comercial o su subrogante${firmantes.length ? ` (${firmantes.map((f) => f.nombre).join(", ")})` : ""}.`,
      );
  }

  private async exigirFirmante(req: any, tenantId: string) {
    const firmantes = await this.firmantes(tenantId);
    const yo = this.yo(req);
    if (!yo || !firmantes.some((f) => f.id === yo))
      throw new ForbiddenException(
        `Según la matriz de firmas COTIZACION, la firma el Jefe del Departamento Comercial${firmantes.length ? ` (${firmantes.map((f) => f.nombre).join(", ")})` : ""}.`,
      );
  }

  /** 2.8 · El Jefe DCO firma: la cotización queda emitida, con fecha de emisión y validez de hoy. */
  async firmar(req: any, id: string) {
    const tenantId = this.tenant(req);
    await this.exigirFirmante(req, tenantId);
    const c = await this.cot(id, tenantId);
    const sols = await this.solicitudes(id, tenantId);
    const cfg = await leerConfigCircuito(this.prisma, tenantId);
    const f = faltantesParaFirma(c, sols.map((s) => ({ id: s.id, estado: s.estado, unidad: s.unidadCodigo, numero: s.numero })), cfg, "firmar");
    if (f.length) throw new ConflictException(`No se puede firmar: ${f.join(" ")}`);
    if (esRefirmaReapertura(c)) {
      // Nueva firma de la versión reabierta (COM-02): la cotización ya fue
      // aceptada; su fecha de emisión y su validez no cambian.
      const f2 = (await this.prisma.$queryRawUnsafe(
        `UPDATE cotizacion SET firma_estado = 'firmada', firmada_por = $2::uuid, firmada_at = now(), updated_at = now()
          WHERE id = $1::uuid AND firma_estado = 'pendiente' RETURNING id`,
        id,
        this.yo(req),
      )) as unknown[];
      if (!f2.length) throw new ConflictException("La cotización ya no está en firma: recárguela.");
      await this.evento(tenantId, id, "firmada", this.yo(req), null, { reapertura: true });
      avisarGestor("cotizacion", id);
      return { ok: true, mensaje: `Nueva versión de la cotización ${c.codigo} firmada. Ya puede enviarla al cliente.` };
    }
    // Al emitir, la validez corre desde hoy (IT DCO-PG01-P01-IT02).
    const hoy = hoyEnChile();
    const validez = await this.cotizaciones.calcularValidezPara(tenantId, c.clienteId, c.centroCostoId, hoy);
    await this.prisma.$executeRawUnsafe(
      `UPDATE cotizacion SET firma_estado = 'firmada', firmada_por = $2::uuid, firmada_at = now(),
              fecha_emision = $3::date, valida_hasta = $4::date, expira_at = $4::date, validez_dias = $5, updated_at = now()
        WHERE id = $1::uuid AND firma_estado = 'pendiente'`,
      id,
      this.yo(req),
      hoy.toISOString().slice(0, 10),
      soloFecha(validez.validaHasta).toISOString().slice(0, 10),
      validez.dias,
    );
    await this.evento(tenantId, id, "firmada", this.yo(req), null, { validaHasta: soloFecha(validez.validaHasta).toISOString().slice(0, 10) });
    avisarGestor("cotizacion", id);
    return { ok: true, mensaje: `Cotización ${c.codigo} firmada y emitida. Válida hasta el ${soloFecha(validez.validaHasta).toISOString().slice(0, 10).split("-").reverse().join("-")}.` };
  }

  /** 2.8 · El Jefe DCO devuelve al ejecutivo con motivo. */
  async devolverFirma(req: any, id: string, motivo: string) {
    const tenantId = this.tenant(req);
    await this.exigirFirmante(req, tenantId);
    const c = await this.cot(id, tenantId);
    if (c.firmaEstado !== "pendiente") throw new ConflictException("La cotización no está en firma.");
    await this.prisma.$executeRawUnsafe(
      `UPDATE cotizacion SET firma_estado = 'devuelta', devuelta_en = 'firma', firma_devuelta_motivo = $2, updated_at = now() WHERE id = $1::uuid`,
      id,
      motivo,
    );
    await this.evento(tenantId, id, "firma_devuelta", this.yo(req), motivo);
    return { ok: true, mensaje: `Cotización ${c.codigo} devuelta al ejecutivo.` };
  }

  /* ------------------------------------------------------------ documento --- */

  private async documento(req: any, id: string) {
    const tenantId = this.tenant(req);
    await this.exigirLectura(req, id, tenantId);
    const cot = await this.cotizaciones.detalle(id, tenantId);
    const c = await this.cot(id, tenantId);
    const firmantes = c.firmaEstado === "firmada" ? [] : await this.firmantes(tenantId);
    const firmas: FirmasCotizacion = {
      elabora: { nombre: c.ejecutivoNombre, fecha: c.createdAt },
      firma: c.firmaEstado === "firmada" ? { nombre: c.firmadaPorNombre, fecha: c.firmadaAt } : null,
      pendientes: firmantes.map((f) => f.nombre),
    };
    const doc = { ...cot, circuito: c.circuito, firmaEstado: c.firmaEstado, firmadaAt: c.firmadaAt };
    // 4.6.8: el cuerpo sale de la plantilla «Cotización» vigente (o la anterior si falla).
    const cuerpo = await cuerpoCotizacionVigente(this.prisma, tenantId, doc, firmas);
    return { cot: doc, firmas, codigo: c.codigo, cuerpo };
  }

  async html(req: any, id: string): Promise<string> {
    const d = await this.documento(req, id);
    return htmlCotizacion(d.cot, d.firmas, d.cuerpo);
  }

  async pdf(req: any, id: string): Promise<{ pdf: Buffer; codigo: string }> {
    const d = await this.documento(req, id);
    return { pdf: await pdfCotizacion(d.cot, d.firmas, d.cuerpo), codigo: d.codigo };
  }

  /* ---------------------------------------------------------------- envío --- */

  /** 3.4 · Enviar al cliente (correo con el PDF) o registrar la entrega en mano / courier. */
  async enviarCliente(
    req: any,
    id: string,
    b: { medio: string; destinatarios?: string[]; observacion?: string | null; plantilla?: string },
  ) {
    const tenantId = this.tenant(req);
    await exigirCotizacionEnAlcance(this.prisma, this.alcance, req, id);
    // Frente f5: el medio es uno activo de «Parámetros del sistema › medio_envio».
    const texto = await exigirMedioEnvioActivo(this.prisma, tenantId, b.medio);
    const c = await this.cot(id, tenantId);
    const no = motivoNoEnviable(c);
    if (no) throw new ConflictException(no);
    const obs = b.observacion?.trim() || null;
    let resultado: { ok: boolean; error?: string | null; destinatarios?: string[] } = { ok: true };
    if (b.medio === "correo") {
      if (!b.destinatarios?.length) throw new BadRequestException("Indique al menos un destinatario.");
      const { pdf } = await this.pdf(req, id);
      resultado = await this.mensajeria.enviarCotizacion(req, id, { destinatarios: b.destinatarios, plantilla: b.plantilla }, { pdf });
      if (!resultado.ok) {
        await this.evento(tenantId, id, "envio_fallido", this.yo(req), resultado.error ?? null, { destinatarios: resultado.destinatarios ?? b.destinatarios });
        return {
          ok: false,
          error: resultado.error,
          mensaje: `No se pudo enviar el correo: ${(resultado.error ?? "error del servidor de correo").replace(/\s*para este tenant\.?/i, " en esta instalación (Administración › Correo)").replace(/\.$/, "")}. El envío no quedó registrado: reintente o registre la entrega en mano o por courier.`,
        };
      }
    } else if (!obs) {
      throw new BadRequestException(
        b.medio === "oficio" || b.medio === "oficina_partes"
          ? `Envío ${b.medio === "oficio" ? "por oficio" : "por la Oficina de partes"}: indique el Nº del oficio o del registro de la Oficina de partes.`
          : `${texto}: indique a quién se entregó, el número de seguimiento o la referencia del envío.`,
      );
    }
    const dest = b.medio === "correo" ? (resultado.destinatarios ?? b.destinatarios ?? []).join(", ") : null;
    await this.prisma.$executeRawUnsafe(
      `UPDATE cotizacion SET enviada_at = now(), enviada_por = $2::uuid, enviada_medio = $3, enviada_destinatarios = $4,
              envio_observacion = $5, updated_at = now() WHERE id = $1::uuid`,
      id,
      this.yo(req),
      b.medio,
      dest,
      obs,
    );
    await this.evento(tenantId, id, "enviada_cliente", this.yo(req), obs, { medio: b.medio, destinatarios: dest });
    return { ok: true, mensaje: `Envío de la cotización ${c.codigo} registrado (${b.medio === "correo" ? `correo a ${dest}` : textoEnFrase(texto)}).` };
  }
}
