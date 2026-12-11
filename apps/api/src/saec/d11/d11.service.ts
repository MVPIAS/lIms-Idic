import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import { enSerie } from "../../common/en-serie";
import * as QRCode from "qrcode";
import { z } from "zod";
import { PrismaService } from "../../common/prisma.service";
import { AlcanceService } from "../../rbac/alcance.service";
import { PuenteAnalisisService, RegistroMuestrasService } from "../../flujo-real/flujo-real.module";
import { PlantillaRenderService, type DocumentoEnRender } from "../../plantilla-render/plantilla-render.service";
import { FirmaDocumentoService } from "../../plantilla-render/firma-documento.service";
import { escapeHtml, fmtFecha, fmtFechaHora } from "../../plantilla-render/html.util";
import { MARCA_PENDIENTE_IBIS, bloqueIbisArma, debeReemitirPorIbis, type IbisDeArma } from "../ibis-testigos";
import { registrarFuenteBandeja } from "../../rbac/bandeja.service";
import { anioChile, hoyChile } from "../../common/fecha-chile";
import { elegirCuerpoFijo } from "../../plantillas-fijas/motor-fijo";
import { cuerpoFijo, registrarUsoPlantilla, versionesFijas } from "../../plantillas-fijas/version-fija";
import { DEF_D11_ETIQUETAS, contextoD11Etiqueta, htmlEtiquetaArma, paginaEtiquetasHtml } from "../../plantillas-fijas/docs/d11-etiquetas";
import { DEF_D11_GUIA_ENTREGA, contextoD11GuiaEntrega, htmlGuiaEntrega, type VistaGuiaEntrega } from "../../plantillas-fijas/docs/d11-guia-entrega";
import { leerTabla, TablaError } from "../../common/tabla-archivo";
import { SELECT_ARMAS, estadoDe, type FilaArma } from "./datos-d11";
import { MunicionService } from "./municion.service";
import { cerrarReanalisisAutomatico } from "../../calidad/reanalisis";
import { UsoFuegoBody } from "./municion";
import { MOTIVO_SIN_CERTIFICADO_D11, otEnSistemaArmas } from "../../integracion/armas/bloqueo-d11";
import {
  CLASES,
  NOMBRE_CAMINO,
  NOMBRE_CLASE,
  NOMBRE_ETAPA_ARMA,
  NOMBRE_GRUPO,
  NOMBRE_TIPO_ARMA,
  TIPOS_ARMA,
  avanceD11,
  caminoDe,
  certificadoVigente,
  configD11,
  enmascararSerie,
  erroresAcunacion,
  erroresCapturaExplicita,
  erroresCertificado,
  erroresDevolucion,
  erroresLiberar,
  erroresPendiente,
  etapaArma,
  NOMBRE_MOTIVO_PENDIENTE,
  type MotivoPendiente,
  grupoEnsayo,
  mapearPlanilla,
  normalizarSerie,
  rangoEmision,
  requiereAcunacion,
  resultadoActa,
  tipoEntrada,
  totalSegunResolucion,
  verificarContraResolucion,
  vigenciaHasta,
  type ConfigD11,
  type EnsayoArma,
  type EstadoArma,
  type TipoArma, usoYaDescontado
} from "./reglas-d11";

/* ======================================================================== */
/* Cuerpos de las peticiones                                                 */
/* ======================================================================== */

const fechaDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha AAAA-MM-DD");
const texto = (max: number) => z.string().trim().max(max);
const opcional = (max: number) => texto(max).optional().nullable();
const uuid = z.string().uuid();

export const ProgramacionBody = z.object({
  fecha: fechaDia,
  lugar: texto(240).min(3, "Indique el lugar de la recepción (p. ej. el arsenal)."),
  responsableId: uuid,
});
export const LlegadaBody = z.object({
  fecha: fechaDia,
  transportista: texto(200).min(2, "Indique el transportista."),
  bultos: z.number().int().min(1, "Indique cuántos bultos llegan.").max(100_000),
  avisoPrevio: z.boolean({ required_error: "Indique si el importador avisó con 24 h de anticipación." }),
  observaciones: opcional(2000),
});
export const ActaBody = z.object({
  bultos: z.number().int().min(0).max(100_000),
  cantidad: z.number().int().min(0).max(100_000),
  ubicacion: texto(160).min(2, "Indique la ubicación en bodega."),
  responsableId: uuid,
  observaciones: opcional(4000),
});
const ArmaBody = z.object({
  resolucionArmaId: uuid.optional().nullable(),
  tipo: z.enum(TIPOS_ARMA),
  marcaId: uuid,
  modeloId: uuid,
  calibreId: uuid,
  paisOrigen: texto(80).min(2, "Indique el país de origen."),
  serie: opcional(80),
  sinSerie: z.boolean().optional(),
  accesorios: opcional(300),
  lote: opcional(80),
});
export const RegistroArmasBody = z.object({ armas: z.array(ArmaBody).min(1, "Indique al menos un arma.").max(200, "Registre como máximo 200 armas de una vez.") });
export const ClasificacionBody = z.object({
  items: z
    .array(
      z.object({
        armaOtId: uuid,
        clase: z.enum(CLASES),
        permisibilidad: z.enum(["permitida", "prohibida"]),
        camino: z.enum(["cip", "completa"]).optional().nullable(),
      }),
    )
    .min(1)
    .max(200),
  motivo: opcional(500),
});
export const EnsayosBody = z.object({
  valores: z
    .array(
      z.object({
        resultadoId: uuid,
        valor: z.union([z.number().finite(), z.string().max(120)]).optional().nullable(),
        atributo: z.enum(["cumple", "no_cumple"]).optional().nullable(),
        observacion: opcional(2000),
      }),
    )
    .max(200),
  motivo: opcional(1000),
  /** 11.17 · prueba de fuego (IT04): lote y cartuchos usados, obligatorio al capturarla por primera vez. */
  municion: UsoFuegoBody.optional().nullable(),
});
export const AcunacionBody = z.object({
  items: z
    .array(
      z.object({
        armaOtId: uuid,
        numero: texto(30).min(1, "Indique el Nº del cuño."),
        anio: z.number().int().min(1990).max(2100),
      }),
    )
    .min(1)
    .max(200),
});
export const CertificadosBody = z.object({ armaOtIds: z.array(uuid).min(1).max(200) });
export const MovimientoBody = z.object({
  evento: z.literal("cambio_ubicacion"),
  ubicacion: texto(160).min(2, "Indique la nueva ubicación."),
  motivo: texto(300).min(5, "Indique el motivo (mínimo 5 caracteres)."),
});
export const EntregaBody = z.object({
  receptorNombre: texto(200).min(2, "Indique quién recibe."),
  receptorDocumento: opcional(40),
  fecha: fechaDia,
  codigos: z.array(texto(60)).min(1, "Lea o escriba el código de barras de al menos un arma.").max(500),
  entregarCertificados: z.boolean().optional(),
  observaciones: opcional(2000),
});
/** D11-S03: entrega del certificado de un arma ya entregada (nueva versión con IBIS). */
export const EntregaCertificadoBody = z.object({
  receptorNombre: texto(200).min(2, "Indique quién recibe el certificado."),
  fecha: fechaDia,
  medio: opcional(30),
  observaciones: opcional(500),
});
/** Fichero que entrega multer (FileInterceptor, en memoria). */
export type ArchivoSubido = { buffer: Buffer; originalname?: string; size?: number; mimetype?: string };
export const CatalogoMarcaBody = z.object({ nombre: texto(160).min(2), pais: opcional(80) });
export const CatalogoModeloBody = z.object({ marcaId: uuid, nombre: texto(160).min(1) });
export const CatalogoCalibreBody = z.object({ nombre: texto(80).min(1), cip: z.boolean().optional() });
export const CatalogoEstadoBody = z.object({ activo: z.boolean(), nombre: opcional(160), pais: opcional(80), cip: z.boolean().optional() });

/* ======================================================================== */

const tenantDe = (req: any): string => {
  const t = req?.user?.tenantId;
  if (!t) throw new ForbiddenException("Sesión sin institución.");
  return t;
};
const usuarioDe = (req: any): string | null => req?.user?.sub ?? null;
const tiene = (req: any, p: string) => (req?.user?.roles ?? []).includes("SUPERADMIN") || (req?.user?.permisos ?? []).includes(p);

const OT_CERRADA = ["cerrada", "anulada"];

type Db = Pick<PrismaService, "$queryRawUnsafe" | "$executeRawUnsafe">;

/**
 * Delegación Nº 11 · certificación de armas internadas (EP-11, camino A). La
 * OT es la del flujo general (nace de la internación con la D11 como unidad
 * que inspecciona); aquí viven los pasos propios de la D11. Cada arma es una
 * MUESTRA de la OT, con sus ensayos del catálogo (DTCG-PG03), la revisión y
 * aprobación del flujo general y su certificado por arma en el circuito de
 * firma de la matriz. Reglas puras: reglas-d11.ts.
 */
@Injectable()
export class D11Service implements OnModuleInit {
  private readonly logPlantillas = new Logger("D11Plantillas");

  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
    private readonly registro: RegistroMuestrasService,
    private readonly puente: PuenteAnalisisService,
    private readonly render: PlantillaRenderService,
    private readonly firmas: FirmaDocumentoService,
    private readonly municion: MunicionService,
  ) {}

  onModuleInit() {
    this.render.registrarContexto("arma", (otId, tenantId, plantilla, doc) => this.contextoCertificado(otId, tenantId, plantilla, doc));
    this.render.registrarVerificacion("CERTIFICADO_ARMA", (certificadoId) => this.verificacionPublica(certificadoId));
    // F039: tarjeta de Mi bandeja con los certificados por arma que deben reemitirse porque llegó su registro de IBIS.
    registrarFuenteBandeja(async (req) => {
      const permisos: string[] = req?.user?.permisos ?? [];
      if (!(req?.user?.roles ?? []).includes("SUPERADMIN") && !permisos.includes("certificado.emitir")) return [];
      const tenantId = tenantDe(req);
      const visibles = await this.alcance.filtroUnidades(req, "certificado.emitir").catch(() => [] as string[]);
      const rama = await this.unidadesD11(tenantId);
      const unidades = visibles ? rama.filter((u) => visibles.includes(u)) : rama;
      if (!unidades.length) return [];
      const filas = await this.certificadosPorReemitirIbis(tenantId, unidades).catch(() => []);
      if (!filas.length) return [];
      return [
        {
          clave: "d11_reemitir_ibis",
          titulo: "Certificados por arma por reemitir (llegó IBIS)",
          descripcion: "Se emitieron «Pendiente de IBIS» y ya llegó el registro balístico del arma: reemítalos para incorporarlo.",
          cantidad: filas.length,
          ruta: `/saec/ot/${filas[0].otId}`,
          severidad: "alta" as const,
          elementos: filas.slice(0, 5).map((f) => ({
            id: f.id,
            texto: `${f.numero} · OT ${f.ot}`,
            detalle: f.muestra,
            ruta: `/saec/ot/${f.otId}`,
            fecha: f.fecha,
          })),
        },
      ];
    });
  }

  /* ------------------------------------------------------------ comunes --- */

  async config(tenantId: string, db: Db = this.prisma): Promise<ConfigD11> {
    const filas = await db.$queryRawUnsafe<{ codigo: string; valor: string | null; activo: boolean }[]>(
      `SELECT codigo, valor, activo FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = 'd11'`,
      tenantId,
    );
    return configD11(filas);
  }

  /** Unidades de la rama de la Delegación Nº 11 (D11 y lo que cuelgue de ella). */
  private async unidadesD11(tenantId: string): Promise<string[]> {
    const filas = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `WITH RECURSIVE rama AS (
         SELECT id FROM unidad WHERE tenant_id = $1::uuid AND codigo = 'D11'
         UNION ALL SELECT u.id FROM unidad u JOIN rama r ON u.padre_id = r.id)
       SELECT id FROM rama`,
      tenantId,
    );
    return filas.map((f) => f.id);
  }

  /** OT de la D11, del tenant y del alcance del usuario (404 si no). */
  private async otD11(req: any, otId: string) {
    const tenantId = tenantDe(req);
    const [ot] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT o.id, o.codigo, o.estado, o.unidad_principal, o.cliente_id, o.numero_ley, o.origen_trabajo, o.con_cobro,
              o.created_at, c.razon_social AS cliente, c.rut AS cliente_rut, u.codigo AS unidad_codigo
         FROM orden_trabajo o
         LEFT JOIN cliente c ON c.id = o.cliente_id
         LEFT JOIN unidad u  ON u.id = o.unidad_principal
        WHERE o.id = $1::uuid AND o.tenant_id = $2::uuid`,
      otId,
      tenantId,
    );
    if (!ot) throw new NotFoundException("OT no encontrada.");
    const rama = await this.unidadesD11(tenantId);
    if (!ot.unidad_principal || !rama.includes(ot.unidad_principal))
      throw new NotFoundException(`La OT ${ot.codigo} no es de la Delegación Nº 11.`);
    await this.alcance.exigirUnidad(req, ot.unidad_principal, `la OT ${ot.codigo}`);
    return ot as {
      id: string;
      codigo: string;
      estado: string;
      unidad_principal: string;
      cliente_id: string;
      numero_ley: string | null;
      origen_trabajo: string | null;
      cliente: string | null;
      cliente_rut: string | null;
    };
  }

  private otAbierta(ot: { codigo: string; estado: string }) {
    if (OT_CERRADA.includes(ot.estado)) throw new ConflictException(`La OT ${ot.codigo} está ${ot.estado}: no admite cambios.`);
  }

  private async expedienteFila(otId: string, db: Db = this.prisma) {
    const [e] = await db.$queryRawUnsafe<any[]>(`SELECT * FROM d11_expediente WHERE ot_id = $1::uuid`, otId);
    return e ?? null;
  }

  private async internacionDe(otId: string) {
    const [i] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, numero, resolucion_numero, resolucion_fecha, estado FROM bpch_internacion WHERE ot_id = $1::uuid`,
      otId,
    );
    return i ?? null;
  }

  private async listadoDe(internacionId: string | null) {
    if (!internacionId) return [];
    return this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, orden, tipo, marca, modelo, calibre, serie, serie_normalizada, accesorios, cantidad
         FROM d11_resolucion_arma WHERE internacion_id = $1::uuid ORDER BY orden`,
      internacionId,
    );
  }

  private armas(otId: string, db: Db = this.prisma, ids?: string[]): Promise<FilaArma[]> {
    return db.$queryRawUnsafe<FilaArma[]>(
      `${SELECT_ARMAS} WHERE a.ot_id = $1::uuid ${ids ? "AND a.id = ANY($2::uuid[])" : ""} ORDER BY a.orden`,
      otId,
      ...(ids ? [ids] : []),
    );
  }

  private async usuarioDeD11(tenantId: string, usuarioId: string, que: string) {
    const rama = await this.unidadesD11(tenantId);
    const [u] = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT u.id FROM usuario u JOIN usuario_rol ur ON ur.usuario_id = u.id
        WHERE u.id = $1::uuid AND u.deleted_at IS NULL AND NOT u.es_plantilla AND ur.unidad_id = ANY($2::uuid[]) LIMIT 1`,
      usuarioId,
      rama,
    );
    if (!u) throw new BadRequestException(`El ${que} debe ser personal de la Delegación Nº 11.`);
  }

  /* ----------------------------------------------------------- consulta --- */

  async listar(req: any) {
    const tenantId = tenantDe(req);
    const rama = await this.unidadesD11(tenantId);
    const visibles = await this.alcance.filtroUnidades(req, "arma.ver");
    const unidades = visibles ? rama.filter((u) => visibles.includes(u)) : rama;
    if (!unidades.length) return { data: [] };
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT o.id, o.codigo, o.estado, o.created_at AS "createdAt", o.numero_ley AS resolucion, o.origen_trabajo AS origen,
              c.razon_social AS cliente, i.numero AS internacion,
              (SELECT count(*) FROM d11_arma_ot a JOIN muestra m ON m.id = a.muestra_id AND m.deleted_at IS NULL WHERE a.ot_id = o.id)::int AS armas,
              (SELECT COALESCE(sum(r.cantidad), 0) FROM d11_resolucion_arma r WHERE r.internacion_id = i.id)::int AS "segunResolucion",
              (SELECT count(*) FROM certificado ce WHERE ce.ot_id = o.id AND ce.deleted_at IS NULL AND ce.tipo_documento = 'CERTIFICADO_ARMA'
                                                    AND ce.estado IN ('oficial', 'emitido'))::int AS certificados,
              e.acta_firmada_at AS "actaFirmadaAt", e.programacion_fecha AS "programadaPara",
              e.programacion_lugar AS "lugar", ur.nombre_completo AS "responsable",
              e.llegada_fecha AS "llegadaFecha", e.llegada_transportista AS "transportista", e.llegada_bultos AS "bultos",
              e.llegada_aviso_previo AS "avisoPrevio"
         FROM orden_trabajo o
         LEFT JOIN cliente c ON c.id = o.cliente_id
         LEFT JOIN bpch_internacion i ON i.ot_id = o.id
         LEFT JOIN d11_expediente e ON e.ot_id = o.id
         LEFT JOIN usuario ur ON ur.id = e.programacion_responsable
        WHERE o.tenant_id = $1::uuid AND o.unidad_principal = ANY($2::uuid[]) AND o.estado <> 'anulada'
        ORDER BY o.created_at DESC
        LIMIT 200`,
      tenantId,
      unidades,
    );
    return { data: filas };
  }

  async expediente(req: any, otId: string) {
    const ot = await this.otD11(req, otId);
    const tenantId = tenantDe(req);
    const [cfg, e, internacion, armas, emisiones, entregas, personal] = await Promise.all([
      this.config(tenantId),
      this.expedienteFila(otId),
      this.internacionDe(otId),
      this.armas(otId),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT em.id, em.desde, em.hasta, em.cantidad, em.created_at AS "createdAt", u.nombre_completo AS "emitidaPor",
                (SELECT count(*) FROM d11_certificado_arma ca JOIN certificado c ON c.id = ca.certificado_id
                  WHERE ca.emision_id = em.id AND c.estado = 'en_firma')::int AS "enFirma",
                (SELECT count(*) FROM d11_certificado_arma ca JOIN certificado c ON c.id = ca.certificado_id
                  WHERE ca.emision_id = em.id AND c.estado IN ('oficial', 'emitido'))::int AS oficiales,
                (SELECT count(*) FROM d11_certificado_arma ca JOIN certificado c ON c.id = ca.certificado_id
                  WHERE ca.emision_id = em.id AND c.estado IN ('oficial', 'emitido') AND c.entregado_at IS NOT NULL)::int AS entregados,
                (SELECT count(*) FROM d11_certificado_arma ca JOIN certificado c ON c.id = ca.certificado_id
                  WHERE ca.emision_id = em.id AND c.estado IN ('devuelto', 'anulado'))::int AS anulados
           FROM d11_emision em LEFT JOIN usuario u ON u.id = em.created_by
          WHERE em.ot_id = $1::uuid ORDER BY em.created_at`,
        otId,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT en.id, en.numero, en.receptor_nombre AS "receptorNombre", en.receptor_documento AS "receptorDocumento", en.fecha,
                en.observaciones, en.created_at AS "createdAt", u.nombre_completo AS "registradaPor",
                (SELECT count(*) FROM d11_arma_ot a WHERE a.entrega_id = en.id)::int AS armas
           FROM d11_entrega en LEFT JOIN usuario u ON u.id = en.created_by
          WHERE en.ot_id = $1::uuid ORDER BY en.created_at`,
        otId,
      ),
      this.prisma.$queryRawUnsafe<{ id: string; nombre: string }[]>(
        `SELECT DISTINCT u.id, u.nombre_completo AS nombre
           FROM usuario u JOIN usuario_rol ur ON ur.usuario_id = u.id
          WHERE u.deleted_at IS NULL AND NOT u.es_plantilla AND ur.unidad_id = ANY($1::uuid[])
          ORDER BY u.nombre_completo`,
        await this.unidadesD11(tenantId),
      ),
    ]);
    const listado = await this.listadoDe(internacion?.id ?? null);
    const verificacion =
      listado.length || armas.length
        ? verificarContraResolucion(
            listado.map((l) => ({ ...l, cantidad: Number(l.cantidad) })),
            armas.map((a) => ({ tipo: a.tipo, marca: a.marca ?? "", modelo: a.modelo, calibre: a.calibre, serie: a.serie, accesorios: a.accesorios })),
          )
        : null;
    const estados = armas.map(estadoDe);
    const avance = avanceD11(
      {
        programada: Boolean(e?.programacion_fecha),
        llegada: Boolean(e?.llegada_fecha),
        actaFirmada: Boolean(e?.acta_firmada_at),
        recibidas: e?.acta_cantidad ?? null,
        armas: estados,
      },
      cfg,
    );
    const nombre = (id: string | null) => personal.find((p) => p.id === id)?.nombre ?? null;
    const enSistemaArmas = await otEnSistemaArmas(this.prisma, otId);
    return {
      // Paso 9: con la OT en el software de armas del BPCH, los certificados los emite ese sistema.
      sistemaArmas: enSistemaArmas ? { certificadosBloqueados: true, motivo: MOTIVO_SIN_CERTIFICADO_D11 } : null,
      ot: {
        id: ot.id,
        codigo: ot.codigo,
        estado: ot.estado,
        cliente: ot.cliente,
        clienteRut: ot.cliente_rut,
        resolucion: ot.numero_ley,
        origen: ot.origen_trabajo,
        abierta: !OT_CERRADA.includes(ot.estado),
      },
      internacion: internacion
        ? { id: internacion.id, numero: internacion.numero, resolucion: internacion.resolucion_numero, resolucionFecha: internacion.resolucion_fecha }
        : null,
      listado,
      segunResolucion: listado.length ? totalSegunResolucion(listado.map((l) => ({ ...l, cantidad: Number(l.cantidad) }))) : null,
      expediente: e
        ? {
            programacion: e.programacion_fecha
              ? { fecha: e.programacion_fecha, lugar: e.programacion_lugar, responsableId: e.programacion_responsable, responsable: nombre(e.programacion_responsable), registradaAt: e.programada_at }
              : null,
            llegada: e.llegada_fecha
              ? { fecha: e.llegada_fecha, transportista: e.llegada_transportista, bultos: e.llegada_bultos, avisoPrevio: e.llegada_aviso_previo, observaciones: e.llegada_observaciones, registradaAt: e.llegada_registrada_at }
              : null,
            acta: e.acta_firmada_at
              ? {
                  bultos: e.acta_bultos,
                  cantidad: e.acta_cantidad,
                  segunResolucion: e.acta_segun_resolucion,
                  resultado: e.acta_resultado,
                  ubicacion: e.acta_ubicacion,
                  responsableId: e.acta_responsable,
                  responsable: nombre(e.acta_responsable),
                  observaciones: e.acta_observaciones,
                  firmadaAt: e.acta_firmada_at,
                  firmadaPor: nombre(e.acta_firmada_por) ?? null,
                }
              : null,
          }
        : { programacion: null, llegada: null, acta: null },
      armas: armas.map((a, i) => {
        const est = estados[i];
        const etapa = etapaArma(est, cfg);
        return {
          id: a.id,
          orden: a.orden,
          resolucionArmaId: a.resolucion_arma_id,
          muestraId: a.muestra_id,
          muestra: a.muestra,
          codigoBarras: a.codigo_barras ?? a.muestra,
          tipo: a.tipo,
          tipoNombre: NOMBRE_TIPO_ARMA[a.tipo] ?? a.tipo,
          marca: a.marca,
          modelo: a.modelo,
          calibre: a.calibre,
          pais: a.pais_origen,
          serie: a.serie,
          sinSerie: a.sin_serie,
          accesorios: a.accesorios,
          lote: a.lote,
          ubicacion: a.ubicacion,
          clase: a.clase,
          claseNombre: a.clase ? NOMBRE_CLASE[a.clase] : null,
          permisibilidad: a.permisibilidad,
          camino: a.camino,
          caminoNombre: a.camino ? NOMBRE_CAMINO[a.camino] : null,
          ensayos: est.ensayos,
          pendientes: est.pendientes,
          aprobados: est.aprobados,
          veredicto: a.veredicto,
          acunacion: a.acunada_at ? { numero: a.acunacion_numero, anio: a.acunacion_anio, fecha: a.acunada_at } : null,
          requiereAcunacion: requiereAcunacion(est, cfg),
          certificado: a.certificado,
          entregada: Boolean(a.entrega_id),
          pendiente: a.pendiente_motivo
            ? {
                motivo: a.pendiente_motivo,
                motivoNombre: NOMBRE_MOTIVO_PENDIENTE[a.pendiente_motivo as MotivoPendiente] ?? a.pendiente_motivo,
                detalle: a.pendiente_detalle,
                desde: a.pendiente_at,
              }
            : null,
          liberada: a.liberada_at ? { resolucion: a.liberada_resolucion, fecha: a.liberada_at } : null,
          etapa,
          etapaNombre: NOMBRE_ETAPA_ARMA[etapa],
          puedeAcunar: erroresAcunacion(est, cfg).length === 0,
          puedeCertificar: erroresCertificado(est, cfg).length === 0,
          motivoNoCertifica: erroresCertificado(est, cfg)[0] ?? null,
        };
      }),
      verificacion,
      avance,
      emisiones,
      entregas,
      devoluciones: await this.devoluciones(otId),
      incumplimientos: await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT c.id, c.numero, c.estado, c.created_at AS "createdAt"
           FROM certificado c
          WHERE c.ot_id = $1::uuid AND c.deleted_at IS NULL AND c.tipo_documento = 'INFORME_INCUMPLIMIENTO_ARMA'
          ORDER BY c.created_at DESC`,
        otId,
      ),
      personal,
      config: { acunacionCip: cfg.acunacionCip, vigenciaAnios: cfg.vigenciaAnios },
      puedo: {
        programar: tiene(req, "arma.programar"),
        registrar: tiene(req, "arma.registrar"),
        catalogo: tiene(req, "arma.catalogo"),
        emitir: tiene(req, "certificado.emitir"),
        aprobar: tiene(req, "resultado.aprobar"),
        entregarCertificados: tiene(req, "certificado.entregar"),
        devolver: tiene(req, "arma.devolver"),
      },
    };
  }

  /* ------------------------------------------------- 11.4 · 11.5 · 11.6 --- */

  async programar(req: any, otId: string, body: unknown) {
    const ot = await this.otD11(req, otId);
    this.otAbierta(ot);
    const d = ProgramacionBody.parse(body ?? {});
    if (d.fecha < hoyChile()) throw new BadRequestException("La fecha de recepción acordada no puede ser anterior a hoy.");
    await this.usuarioDeD11(tenantDe(req), d.responsableId, "responsable de la recepción");
    const e = await this.expedienteFila(otId);
    if (e?.acta_firmada_at) throw new ConflictException("El acta de recepción ya está firmada: la programación no se cambia.");
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO d11_expediente (ot_id, tenant_id, programacion_fecha, programacion_lugar, programacion_responsable, programada_por, programada_at)
       VALUES ($1::uuid, $2::uuid, $3::date, $4, $5::uuid, $6::uuid, now())
       ON CONFLICT (ot_id) DO UPDATE SET programacion_fecha = EXCLUDED.programacion_fecha, programacion_lugar = EXCLUDED.programacion_lugar,
         programacion_responsable = EXCLUDED.programacion_responsable, programada_por = EXCLUDED.programada_por,
         programada_at = now(), updated_at = now()`,
      otId,
      tenantDe(req),
      d.fecha,
      d.lugar,
      d.responsableId,
      usuarioDe(req),
    );
    await this.historial(otId, tenantDe(req), "d11_programacion", { fecha: d.fecha, lugar: d.lugar }, usuarioDe(req));
    return this.expediente(req, otId);
  }

  async llegada(req: any, otId: string, body: unknown) {
    const ot = await this.otD11(req, otId);
    this.otAbierta(ot);
    const d = LlegadaBody.parse(body ?? {});
    const e = await this.expedienteFila(otId);
    if (!e?.programacion_fecha) throw new ConflictException("Primero programe la recepción con el importador (paso 1).");
    if (e.acta_firmada_at) throw new ConflictException("El acta de recepción ya está firmada: la llegada no se cambia.");
    await this.prisma.$executeRawUnsafe(
      `UPDATE d11_expediente SET llegada_fecha = $2::date, llegada_transportista = $3, llegada_bultos = $4, llegada_aviso_previo = $5,
              llegada_observaciones = $6, llegada_registrada_por = $7::uuid, llegada_registrada_at = now(), updated_at = now()
        WHERE ot_id = $1::uuid`,
      otId,
      d.fecha,
      d.transportista,
      d.bultos,
      d.avisoPrevio,
      d.observaciones?.trim() || null,
      usuarioDe(req),
    );
    await this.historial(otId, tenantDe(req), "d11_llegada", { fecha: d.fecha, bultos: d.bultos }, usuarioDe(req));
    return this.expediente(req, otId);
  }

  async acta(req: any, otId: string, body: unknown) {
    const ot = await this.otD11(req, otId);
    this.otAbierta(ot);
    const d = ActaBody.parse(body ?? {});
    const e = await this.expedienteFila(otId);
    if (!e?.llegada_fecha) throw new ConflictException("Primero confirme la llegada de las armas (paso 2).");
    if (e.acta_firmada_at) throw new ConflictException("El acta de recepción ya está firmada.");
    await this.usuarioDeD11(tenantDe(req), d.responsableId, "responsable de la bodega");
    const internacion = await this.internacionDe(otId);
    const listado = await this.listadoDe(internacion?.id ?? null);
    const segun = listado.length ? totalSegunResolucion(listado.map((l) => ({ ...l, cantidad: Number(l.cantidad) }))) : null;
    const resultado = segun === null ? null : resultadoActa(segun, d.cantidad);
    await this.prisma.$executeRawUnsafe(
      `UPDATE d11_expediente SET acta_bultos = $2, acta_cantidad = $3, acta_ubicacion = $4, acta_responsable = $5::uuid,
              acta_observaciones = $6, acta_resultado = $7, acta_segun_resolucion = $8, acta_firmada_por = $9::uuid,
              acta_firmada_at = now(), updated_at = now()
        WHERE ot_id = $1::uuid`,
      otId,
      d.bultos,
      d.cantidad,
      d.ubicacion,
      d.responsableId,
      d.observaciones?.trim() || null,
      resultado,
      segun,
      usuarioDe(req),
    );
    await this.historial(otId, tenantDe(req), "d11_acta", { cantidad: d.cantidad, segunResolucion: segun, resultado }, usuarioDe(req));
    return this.expediente(req, otId);
  }

  /* ------------------------------------------------------ 11.8 · 11.7 ---- */

  /** Carga masiva: lee la planilla del importador y propone el catálogo de cada fila. */
  async leerPlanilla(req: any, archivo: ArchivoSubido | undefined) {
    const tenantId = tenantDe(req);
    if (!archivo?.buffer?.length) throw new BadRequestException("Adjunte la planilla (.xlsx o .csv) en el campo «archivo».");
    let filas: string[][];
    try {
      filas = leerTabla(archivo.originalname ?? "planilla", archivo.buffer);
    } catch (e) {
      if (e instanceof TablaError) throw new BadRequestException(e.message);
      throw new BadRequestException("No se pudo leer el archivo: guárdelo como .xlsx o .csv.");
    }
    const r = mapearPlanilla(filas);
    const [marcas, calibres] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ id: string; nombre: string; pais: string | null }[]>(
        `SELECT id, nombre, pais FROM d11_marca WHERE tenant_id = $1::uuid AND activo`,
        tenantId,
      ),
      this.prisma.$queryRawUnsafe<{ id: string; nombre: string }[]>(`SELECT id, nombre FROM d11_calibre WHERE tenant_id = $1::uuid AND activo`, tenantId),
    ]);
    const k = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
    const modelos = await this.prisma.$queryRawUnsafe<{ id: string; marca_id: string; nombre: string }[]>(
      `SELECT id, marca_id, nombre FROM d11_modelo WHERE tenant_id = $1::uuid AND activo`,
      tenantId,
    );
    return {
      columnas: r.columnas,
      errores: r.errores,
      filas: r.filas.map((f) => {
        const enMarca = marcas.filter((m) => k(m.nombre) === k(f.marca));
        const marca = enMarca.find((m) => !f.pais || k(m.pais) === k(f.pais)) ?? enMarca[0] ?? null;
        const modelo = marca ? modelos.find((m) => m.marca_id === marca.id && k(m.nombre) === k(f.modelo)) ?? null : null;
        const calibre = calibres.find((c) => k(c.nombre) === k(f.calibre)) ?? null;
        return {
          ...f,
          marcaId: marca?.id ?? null,
          modeloId: modelo?.id ?? null,
          calibreId: calibre?.id ?? null,
          pais: f.pais || marca?.pais || "",
        };
      }),
    };
  }

  async registrarArmas(req: any, otId: string, body: unknown) {
    return enSerie(`d11:${otId}`, () => this.registrarArmasEnSerie(req, otId, body));
  }

  private async registrarArmasEnSerie(req: any, otId: string, body: unknown) {
    const ot = await this.otD11(req, otId);
    this.otAbierta(ot);
    const tenantId = tenantDe(req);
    const d = RegistroArmasBody.parse(body ?? {});
    const e = await this.expedienteFila(otId);
    if (!e?.acta_firmada_at) throw new ConflictException("Primero firme el acta de recepción (paso 3): las armas se registran contra lo recibido y contado.");
    const cfg = await this.config(tenantId);

    // Catálogo: marcas, modelos y calibres del tenant y activos.
    const ids = (k: "marcaId" | "modeloId" | "calibreId") => [...new Set(d.armas.map((a) => a[k]))];
    const [marcas, modelos, calibres] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ id: string; nombre: string; pais: string | null }[]>(
        `SELECT id, nombre, pais FROM d11_marca WHERE tenant_id = $1::uuid AND activo AND id = ANY($2::uuid[])`,
        tenantId,
        ids("marcaId"),
      ),
      this.prisma.$queryRawUnsafe<{ id: string; nombre: string; marca_id: string }[]>(
        `SELECT id, nombre, marca_id FROM d11_modelo WHERE tenant_id = $1::uuid AND activo AND id = ANY($2::uuid[])`,
        tenantId,
        ids("modeloId"),
      ),
      this.prisma.$queryRawUnsafe<{ id: string; nombre: string }[]>(
        `SELECT id, nombre FROM d11_calibre WHERE tenant_id = $1::uuid AND activo AND id = ANY($2::uuid[])`,
        tenantId,
        ids("calibreId"),
      ),
    ]);
    const internacion = await this.internacionDe(otId);
    const listado = await this.listadoDe(internacion?.id ?? null);
    const yaRegistradas = await this.armas(otId);
    const errores: string[] = [];
    const seriesNuevas = new Map<string, number>();
    const preparadas = d.armas.map((a, i) => {
      const n = `Arma ${i + 1}`;
      const marca = marcas.find((m) => m.id === a.marcaId);
      const modelo = modelos.find((m) => m.id === a.modeloId);
      const calibre = calibres.find((c) => c.id === a.calibreId);
      if (!marca) errores.push(`${n}: la marca no existe o está desactivada.`);
      if (!modelo) errores.push(`${n}: el modelo no existe o está desactivado.`);
      else if (marca && modelo.marca_id !== marca.id) errores.push(`${n}: el modelo ${modelo.nombre} no es de la marca ${marca.nombre}.`);
      if (!calibre) errores.push(`${n}: el calibre no existe o está desactivado.`);
      const serieNorm = normalizarSerie(a.serie);
      if (!serieNorm && !a.sinSerie) errores.push(`${n}: indique el nº de serie o marque «sin número de serie» (numeración IT09).`);
      if (serieNorm && a.sinSerie) errores.push(`${n}: tiene nº de serie y está marcada «sin número de serie».`);
      if (serieNorm) {
        if (seriesNuevas.has(serieNorm)) errores.push(`${n}: el nº de serie se repite (arma ${seriesNuevas.get(serieNorm)}).`);
        seriesNuevas.set(serieNorm, i + 1);
        if (yaRegistradas.some((x) => x.serie_normalizada === serieNorm)) errores.push(`${n}: la serie ${a.serie} ya está registrada en esta OT.`);
      }
      if (a.resolucionArmaId && !listado.some((l) => l.id === a.resolucionArmaId)) errores.push(`${n}: la fila de la resolución indicada no es de esta OT.`);
      return { a, marca, modelo, calibre, serieNorm };
    });
    const recibidas = Number(e.acta_cantidad ?? 0);
    if (yaRegistradas.length + d.armas.length > recibidas)
      errores.push(
        `El acta registra ${recibidas} arma(s) recibidas y contadas; ya hay ${yaRegistradas.length} registradas y se intenta registrar ${d.armas.length} más.`,
      );
    if (errores.length) throw new BadRequestException(errores.join(" "));

    // Métodos del registro (IT05 · clasificación), del catálogo del tenant.
    const metodos = await this.metodosPorCodigo(tenantId, cfg.metodosRegistro);
    if (!metodos.length)
      throw new ConflictException(`No hay métodos activos para el registro del arma (${cfg.metodosRegistro.join(", ")}): revise el parámetro d11.metodos_registro.`);

    const usuario = usuarioDe(req);
    const creadas = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(`SELECT ot_id FROM d11_expediente WHERE ot_id = $1::uuid FOR UPDATE`, otId);
        const [{ n: orden0, total }] = await tx.$queryRawUnsafe<{ n: number; total: number }[]>(
          `SELECT COALESCE(max(orden), 0)::int AS n, count(*)::int AS total FROM d11_arma_ot WHERE ot_id = $1::uuid`,
          otId,
        );
        // Con el expediente bloqueado se cuenta de nuevo: dos registros a la vez no superan el acta.
        if (Number(total) + d.armas.length > recibidas)
          throw new ConflictException(
            `El acta registra ${recibidas} arma(s) recibidas y contadas; ya hay ${total} registradas y se intenta registrar ${d.armas.length} más. Vuelva a cargar la OT.`,
          );
        const out: { id: string; muestra: string }[] = [];
        for (let i = 0; i < preparadas.length; i += 50) {
          const tramo = preparadas.slice(i, i + 50);
          const r = await this.registro.registrar(
            otId,
            {
              muestras: tramo.map((p) => ({
                nombre: `${NOMBRE_TIPO_ARMA[p.a.tipo]} ${p.marca!.nombre} ${p.modelo!.nombre}${p.a.serie ? ` · serie ${p.a.serie.trim()}` : " · sin serie"}`.slice(0, 200),
                metodoIds: metodos.map((m) => m.id),
              })),
            },
            tenantId,
            req,
            tx as any,
          );
          for (let j = 0; j < tramo.length; j++) {
            const p = tramo[j];
            const m = r.muestras[j];
            const orden = orden0 + i + j + 1;
            await tx.$executeRawUnsafe(
              `UPDATE muestra SET codigo_barras = codigo, numero_lote = $2, ubicacion = $3, fabricante = $4 WHERE id = $1::uuid`,
              m.id,
              p.a.lote?.trim() || null,
              e.acta_ubicacion,
              p.marca!.nombre.slice(0, 120),
            );
            const armaId = await this.fichaArma(tx, tenantId, p, otId, usuario);
            const [fila] = await tx.$queryRawUnsafe<{ id: string }[]>(
              `INSERT INTO d11_arma_ot (tenant_id, ot_id, arma_id, muestra_id, resolucion_arma_id, orden, tipo, serie_normalizada, sin_serie,
                                        accesorios, lote, ubicacion, created_by)
               VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8, $9, $10, $11, $12, $13::uuid) RETURNING id`,
              tenantId,
              otId,
              armaId,
              m.id,
              p.a.resolucionArmaId ?? null,
              orden,
              p.a.tipo,
              p.serieNorm,
              Boolean(p.a.sinSerie),
              p.a.accesorios?.trim() || null,
              p.a.lote?.trim() || null,
              e.acta_ubicacion,
              usuario,
            );
            // 11.7 · primer movimiento de la cadena de custodia.
            await tx.$executeRawUnsafe(
              `INSERT INTO d11_arma_movimiento (tenant_id, arma_ot_id, evento, ubicacion, motivo, responsable)
               VALUES ($1::uuid, $2::uuid, 'entrada', $3, $4, $5::uuid)`,
              tenantId,
              fila.id,
              e.acta_ubicacion,
              `Ingreso a bodega con el acta de recepción de la OT ${ot.codigo}`,
              usuario,
            );
            out.push({ id: fila.id, muestra: m.codigo });
          }
        }
        return out;
      },
      { maxWait: 15_000, timeout: 180_000 },
    );
    await this.historial(otId, tenantId, "d11_registro_armas", { armas: creadas.map((c) => c.muestra) }, usuario);
    return { ...(await this.expediente(req, otId)), registradas: creadas };
  }

  /** Ficha registral del arma (tabla SAEC): se reutiliza si ya existe la misma serie y marca. */
  private async fichaArma(
    tx: Db,
    tenantId: string,
    p: { a: z.infer<typeof ArmaBody>; marca?: { id: string; nombre: string }; modelo?: { id: string; nombre: string }; calibre?: { id: string; nombre: string }; serieNorm: string | null },
    otId: string,
    usuario: string | null,
  ): Promise<string> {
    if (p.serieNorm) {
      const [existe] = await tx.$queryRawUnsafe<{ id: string; ot_abierta: string | null }[]>(
        `SELECT ar.id,
                (SELECT o.codigo FROM d11_arma_ot x JOIN orden_trabajo o ON o.id = x.ot_id
                  WHERE x.arma_id = ar.id AND o.estado NOT IN ('cerrada', 'anulada') AND o.id <> $4::uuid LIMIT 1) AS ot_abierta
           FROM arma ar
          WHERE ar.tenant_id = $1::uuid AND ar.deleted_at IS NULL AND ar.serie_borrada = FALSE
            AND (ar.serie_normalizada = $2 OR upper(regexp_replace(COALESCE(ar.serie, ''), '[^A-Za-z0-9]', '', 'g')) = $2)
            AND (ar.marca_id = $3::uuid OR upper(COALESCE(ar.marca, '')) = upper($5))
          LIMIT 1`,
        tenantId,
        p.serieNorm,
        p.marca!.id,
        otId,
        p.marca!.nombre,
      );
      if (existe?.ot_abierta)
        throw new ConflictException(`El arma ${p.marca!.nombre} serie ${p.a.serie} está en otra OT abierta (${existe.ot_abierta}).`);
      if (existe) {
        await tx.$executeRawUnsafe(
          `UPDATE arma SET marca_id = $2::uuid, modelo_id = $3::uuid, calibre_id = $4::uuid, modelo = $5, calibre = $6, pais_origen = $7,
                  serie_normalizada = $8, ot_id = $9::uuid, tipo = $10
            WHERE id = $1::uuid`,
          existe.id,
          p.marca!.id,
          p.modelo!.id,
          p.calibre!.id,
          p.modelo!.nombre,
          p.calibre!.nombre,
          p.a.paisOrigen,
          p.serieNorm,
          otId,
          p.a.tipo === "carabina" ? "fusil" : p.a.tipo,
        );
        return existe.id;
      }
    }
    const [nueva] = await tx.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO arma (tenant_id, ot_id, serie, serie_borrada, marca, modelo, calibre, tipo, estado_registral, estado,
                         pais_origen, marca_id, modelo_id, calibre_id, serie_normalizada, observaciones, created_by)
       VALUES ($1::uuid, $2::uuid, $3, FALSE, $4, $5, $6, $7, 'en_tramite', 'en_custodia', $8, $9::uuid, $10::uuid, $11::uuid, $12, $13, $14::uuid)
       RETURNING id`,
      tenantId,
      otId,
      p.a.serie?.trim() || null,
      p.marca!.nombre,
      p.modelo!.nombre,
      p.calibre!.nombre,
      p.a.tipo === "carabina" ? "fusil" : p.a.tipo,
      p.a.paisOrigen,
      p.marca!.id,
      p.modelo!.id,
      p.calibre!.id,
      p.serieNorm,
      p.a.sinSerie ? "Sin número de serie: numeración IT09 por confirmar (EP-11 11.14)." : null,
      usuario,
    );
    return nueva.id;
  }

  private metodosPorCodigo(tenantId: string, codigos: string[], db: Db = this.prisma) {
    return db.$queryRawUnsafe<{ id: string; codigo: string; nombre: string }[]>(
      `SELECT m.id, m.codigo, m.nombre FROM cat_metodo m
        WHERE m.tenant_id = $1::uuid AND m.codigo = ANY($2::text[]) AND m.deleted_at IS NULL AND m.activo
          AND EXISTS (SELECT 1 FROM cat_analito a WHERE a.metodo_id = m.id AND a.deleted_at IS NULL AND a.activo)
        ORDER BY array_position($2::text[], m.codigo::text)`,
      tenantId,
      codigos,
    );
  }

  /** 11.7 · cambio de ubicación en bodega (movimiento inmutable). */
  async movimiento(req: any, armaOtId: string, body: unknown) {
    const a = await this.armaOt(req, armaOtId);
    const d = MovimientoBody.parse(body ?? {});
    if (a.entrega_id) throw new ConflictException("El arma ya se entregó al importador.");
    await this.prisma.$transaction([
      this.prisma.$executeRawUnsafe(
        `INSERT INTO d11_arma_movimiento (tenant_id, arma_ot_id, evento, ubicacion, motivo, responsable)
         VALUES ($1::uuid, $2::uuid, 'cambio_ubicacion', $3, $4, $5::uuid)`,
        tenantDe(req),
        armaOtId,
        d.ubicacion,
        d.motivo,
        usuarioDe(req),
      ),
      this.prisma.$executeRawUnsafe(`UPDATE d11_arma_ot SET ubicacion = $2, updated_at = now() WHERE id = $1::uuid`, armaOtId, d.ubicacion),
      this.prisma.$executeRawUnsafe(`UPDATE muestra SET ubicacion = $2 WHERE id = $1::uuid`, a.muestra_id, d.ubicacion),
    ]);
    return this.fichaArmaOt(req, armaOtId);
  }

  private async armaOt(req: any, armaOtId: string) {
    const [a] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT a.*, o.codigo AS ot_codigo FROM d11_arma_ot a JOIN orden_trabajo o ON o.id = a.ot_id
        WHERE a.id = $1::uuid AND a.tenant_id = $2::uuid`,
      armaOtId,
      tenantDe(req),
    );
    if (!a) throw new NotFoundException("Arma no encontrada.");
    await this.otD11(req, a.ot_id);
    return a;
  }

  /** Ficha del arma en la OT: ensayos con su forma de captura y la custodia. */
  async fichaArmaOt(req: any, armaOtId: string) {
    const a0 = await this.armaOt(req, armaOtId);
    const cfg = await this.config(tenantDe(req));
    const [a] = await this.armas(a0.ot_id, this.prisma, [armaOtId]);
    const [ensayos, movimientos, usosMunicion] = await Promise.all([
      this.ensayosDe(a.muestra_id),
      this.movimientos(armaOtId),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT m.cantidad, l.lote, l.calibre, m.created_at AS "createdAt", u.nombre_completo AS usuario
           FROM d11_municion_movimiento m JOIN d11_municion_lote l ON l.id = m.lote_id LEFT JOIN usuario u ON u.id = m.registrado_por
          WHERE m.arma_ot_id = $1::uuid AND m.tipo = 'uso' ORDER BY m.created_at`,
        armaOtId,
      ),
    ]);
    const est = estadoDe(a);
    return {
      fuego: { requiere: ensayos.some((e) => cfg.metodosFuego.includes(e.metodoCodigo ?? "")), metodos: cfg.metodosFuego, usos: usosMunicion },
      id: a.id,
      otId: a0.ot_id,
      otCodigo: a0.ot_codigo,
      muestra: a.muestra,
      muestraId: a.muestra_id,
      descripcion: `${NOMBRE_TIPO_ARMA[a.tipo]} ${a.marca ?? ""} ${a.modelo ?? ""}`.trim(),
      serie: a.serie,
      calibre: a.calibre,
      clase: a.clase,
      permisibilidad: a.permisibilidad,
      camino: a.camino,
      caminoNombre: a.camino ? NOMBRE_CAMINO[a.camino] : null,
      veredicto: a.veredicto,
      etapa: etapaArma(est, cfg),
      etapaNombre: NOMBRE_ETAPA_ARMA[etapaArma(est, cfg)],
      ensayos: ensayos.map((e) => {
        const g = grupoEnsayo(e);
        const sufijo = g.split(":")[1];
        return {
          ...e,
          entrada: tipoEntrada(e),
          grupo: g,
          grupoNombre: sufijo ? NOMBRE_GRUPO[sufijo] : e.metodoNombre,
        };
      }),
      movimientos,
    };
  }

  private ensayosDe(muestraId: string, db: Db = this.prisma) {
    return db.$queryRawUnsafe<(EnsayoArma & { metodoNombre: string | null; valor: string | null; veredicto: string | null; unidad: string | null; norma: string | null })[]>(
      `SELECT r.id AS "resultadoId", r.estado, COALESCE(an.nombre, an.codigo, 'Ensayo') AS analito, m.codigo AS "metodoCodigo",
              m.nombre AS "metodoNombre", m.norma, r.tipo_dato AS "tipoDato", r.limite_inf AS "limiteInf", r.limite_sup AS "limiteSup",
              COALESCE(r.valor_texto, r.valor_numerico::text) AS valor, r.veredicto, r.unidad
         FROM resultado r
         LEFT JOIN cat_analito an ON an.id = r.cat_analito_id
         LEFT JOIN cat_metodo m   ON m.id = r.cat_metodo_id
        WHERE r.muestra_id = $1::uuid AND r.deleted_at IS NULL
        ORDER BY m.norma NULLS LAST, m.codigo, an.codigo`,
      muestraId,
    );
  }

  private movimientos(armaOtId: string) {
    return this.prisma.$queryRawUnsafe<any[]>(
      `SELECT mv.id, mv.evento, mv.fecha, mv.ubicacion, mv.motivo, mv.receptor, u.nombre_completo AS responsable, en.numero AS entrega
         FROM d11_arma_movimiento mv
         LEFT JOIN usuario u ON u.id = mv.responsable
         LEFT JOIN d11_entrega en ON en.id = mv.entrega_id
        WHERE mv.arma_ot_id = $1::uuid ORDER BY mv.fecha, mv.created_at`,
      armaOtId,
    );
  }

  /* ------------------------------------------------ 11.11 · 11.12 -------- */

  async clasificar(req: any, otId: string, body: unknown) {
    const ot = await this.otD11(req, otId);
    this.otAbierta(ot);
    const tenantId = tenantDe(req);
    const d = ClasificacionBody.parse(body ?? {});
    const cfg = await this.config(tenantId);
    const armas = await this.armas(otId, this.prisma, d.items.map((x) => x.armaOtId));
    const errores: string[] = [];
    const planes = d.items.map((it) => {
      const a = armas.find((x) => x.id === it.armaOtId);
      if (!a) {
        errores.push("Una de las armas no es de esta OT.");
        return null;
      }
      const c = caminoDe(it, cfg);
      errores.push(...c.errores.map((e) => `${a.muestra}: ${e}`));
      if (a.clase && !d.motivo?.trim()) errores.push(`${a.muestra} ya está clasificada: para reclasificar indique el motivo.`);
      return { it, a, c };
    });
    if (errores.length) throw new BadRequestException(errores.join(" "));
    const metodosUsados = [...new Set(planes.flatMap((p) => p!.c.metodos))];
    const catalogo = await this.metodosPorCodigo(tenantId, metodosUsados);
    const faltan = metodosUsados.filter((c) => !catalogo.some((m) => m.codigo === c));
    if (faltan.length) throw new ConflictException(`Métodos del camino sin analitos activos en el catálogo: ${faltan.join(", ")} (parámetros d11).`);
    const registroIds = (await this.metodosPorCodigo(tenantId, cfg.metodosRegistro)).map((m) => m.id);

    for (const p of planes) {
      const { it, a, c } = p!;
      const ensayos = await this.ensayosDe(a.muestra_id);
      // Reclasificar: solo si los ensayos del camino anterior siguen sin capturar.
      const delCamino = ensayos.filter((e) => !cfg.metodosRegistro.includes(e.metodoCodigo ?? ""));
      if (a.clase && delCamino.some((e) => e.estado !== "pendiente"))
        throw new ConflictException(`${a.muestra}: ya tiene ensayos del camino capturados; no se reclasifica (devuelva los resultados primero).`);
      // IT05 · permisibilidad capturada explícitamente por el armero (0 = permitida, 1 = prohibida).
      const it05 = ensayos.filter((e) => cfg.metodosRegistro.includes(e.metodoCodigo ?? "") && tipoEntrada(e) === "defecto");
      for (const e of it05) {
        if (["revisado_n1", "aprobado"].includes(e.estado))
          throw new ConflictException(`${a.muestra}: la clasificación ya está ${e.estado === "aprobado" ? "aprobada" : "revisada"}.`);
        const valor = it.permisibilidad === "prohibida" ? 1 : 0;
        if (e.estado !== "pendiente" && Number(e.valor) === valor) continue;
        await this.puente.capturarValor(
          e.resultadoId,
          { valor, ...(e.estado !== "pendiente" ? { motivo: d.motivo?.trim() || "Reclasificación del arma (IT05)" } : {}) } as any,
          tenantId,
          req,
          undefined,
          // F045: la permisibilidad la fija la clasificación: no abre re-análisis ni avisa al armero.
          { sinReanalisis: true },
        );
        // Un arma prohibida da «No cumple» en la permisibilidad y abriría el
        // re-análisis automático: repetir la determinación no tiene sentido (es
        // la clasificación del armero), así que queda sin efecto.
        await cerrarReanalisisAutomatico(this.prisma as any, {
          resultadoId: e.resultadoId,
          usuarioId: req?.user?.sub ?? null,
          motivo: "No aplica: la permisibilidad la fija la clasificación del arma (IT05); no se repite la determinación.",
        });
      }
      await this.prisma.$transaction(async (tx) => {
        if (a.clase && delCamino.length)
          await tx.$executeRawUnsafe(
            `UPDATE resultado SET deleted_at = now() WHERE muestra_id = $1::uuid AND deleted_at IS NULL AND estado = 'pendiente'
               AND NOT (cat_metodo_id = ANY($2::uuid[]))`,
            a.muestra_id,
            registroIds,
          );
        if (c.metodos.length) {
          await this.puente.generarAnalisis(
            otId,
            { muestraId: a.muestra_id, metodoIds: catalogo.filter((m) => c.metodos.includes(m.codigo)).map((m) => m.id) },
            tenantId,
            req,
            tx as any,
          );
        }
        await tx.$executeRawUnsafe(
          `UPDATE d11_arma_ot SET clase = $2, permisibilidad = $3, camino = $4, clasificada_por = $5::uuid, clasificada_at = now(), updated_at = now()
            WHERE id = $1::uuid`,
          a.id,
          it.clase,
          it.permisibilidad,
          c.camino,
          usuarioDe(req),
        );
      });
    }
    await this.historial(
      otId,
      tenantId,
      "d11_clasificacion",
      { armas: planes.map((p) => ({ muestra: p!.a.muestra, clase: p!.it.clase, permisibilidad: p!.it.permisibilidad, camino: p!.c.camino })) },
      usuarioDe(req),
    );
    return this.expediente(req, otId);
  }

  /* ------------------------------------------- 11.15 · 11.20 (BL-038) ---- */

  async registrarEnsayos(req: any, armaOtId: string, body: unknown) {
    return enSerie(`d11-arma:${armaOtId}`, () => this.registrarEnsayosEnSerie(req, armaOtId, body));
  }

  private async registrarEnsayosEnSerie(req: any, armaOtId: string, body: unknown) {
    const a = await this.armaOt(req, armaOtId);
    const ot = await this.otD11(req, a.ot_id);
    this.otAbierta(ot);
    if (a.pendiente_motivo)
      throw new ConflictException("El arma está pendiente de una nueva resolución: libérela con la nueva resolución (paso de clasificación del expediente) antes de registrar sus ensayos.");
    if (!a.clase) throw new ConflictException("Primero clasifique el arma y elija su camino (paso 5).");
    const d = EnsayosBody.parse(body ?? {});
    const ensayos = await this.ensayosDe(a.muestra_id);
    const errores = erroresCapturaExplicita(ensayos, d.valores);
    if (errores.length) throw new BadRequestException(errores.join(" "));
    const tenantId = tenantDe(req);
    const cfg = await this.config(tenantId);
    const fuegoNuevo = d.valores.some((v) => {
      const e = ensayos.find((x) => x.resultadoId === v.resultadoId);
      return !!e && e.estado === "pendiente" && cfg.metodosFuego.includes(e.metodoCodigo ?? "");
    });
    if (fuegoNuevo && !d.municion)
      throw new BadRequestException("Prueba de fuego (IT04): indique el lote de munición de prueba y los cartuchos usados.");
    // Los cartuchos se gastaron al disparar: el movimiento se registra antes de la captura.
    // Si un intento anterior ya los descontó y la captura de la prueba de fuego falló
    // (sigue pendiente), el reintento no los vuelve a descontar.
    if (d.municion) {
      const [previo] = fuegoNuevo
        ? await this.prisma.$queryRawUnsafe<{ n: number }[]>(
            `SELECT count(*)::int AS n FROM d11_municion_movimiento WHERE arma_ot_id = $1::uuid AND tipo = 'uso'`,
            armaOtId,
          )
        : [{ n: 0 }];
      if (!usoYaDescontado(fuegoNuevo, Number(previo?.n ?? 0))) {
        // D11-S02: el lote debe ser del calibre del arma.
        const [info] = await this.armas(a.ot_id, this.prisma, [armaOtId]);
        await this.prisma.$transaction((tx) =>
          this.municion.usarEnPrueba(tx, req, { otId: a.ot_id, armaOtId, muestra: a.ot_codigo, calibre: info?.calibre ?? null }, d.municion),
        );
      }
    }
    let capturados = 0;
    for (const v of d.valores) {
      const e = ensayos.find((x) => x.resultadoId === v.resultadoId)!;
      const t = tipoEntrada(e);
      const entrada: Record<string, unknown> =
        t === "atributo"
          ? { atributo: v.atributo }
          : t === "texto"
            ? { valor: String(v.valor).trim() }
            : { valor: Number(String(v.valor).trim().replace(",", ".")) };
      if (v.observacion?.trim()) entrada.observacion = v.observacion.trim();
      if (e.estado !== "pendiente") entrada.motivo = d.motivo?.trim() || undefined;
      await this.puente.capturarValor(e.resultadoId, entrada as any, tenantId, req);
      capturados++;
    }
    return { capturados, ficha: await this.fichaArmaOt(req, armaOtId) };
  }

  /* --------------------------------------------------------- 11.22 IT08 --- */

  async acunar(req: any, otId: string, body: unknown) {
    const ot = await this.otD11(req, otId);
    this.otAbierta(ot);
    const d = AcunacionBody.parse(body ?? {});
    const cfg = await this.config(tenantDe(req));
    const armas = await this.armas(otId, this.prisma, d.items.map((x) => x.armaOtId));
    const errores: string[] = [];
    const cunos = new Set<string>();
    for (const it of d.items) {
      const a = armas.find((x) => x.id === it.armaOtId);
      if (!a) {
        errores.push("Una de las armas no es de esta OT.");
        continue;
      }
      errores.push(...erroresAcunacion(estadoDe(a), cfg).map((e) => `${a.muestra}: ${e}.`));
      const k = `${it.numero.trim().toUpperCase()}/${it.anio}`;
      if (cunos.has(k)) errores.push(`El cuño Nº ${k} se repite.`);
      cunos.add(k);
    }
    if (errores.length) throw new BadRequestException(errores.join(" "));
    await this.prisma.$transaction(
      d.items.map((it) =>
        this.prisma.$executeRawUnsafe(
          `UPDATE d11_arma_ot SET acunacion_numero = $2, acunacion_anio = $3, acunada_por = $4::uuid, acunada_at = now(), updated_at = now()
            WHERE id = $1::uuid AND acunada_at IS NULL`,
          it.armaOtId,
          it.numero.trim(),
          it.anio,
          usuarioDe(req),
        ),
      ),
    );
    await this.historial(otId, tenantDe(req), "d11_acunacion", { armas: d.items.length }, usuarioDe(req));
    return this.expediente(req, otId);
  }

  /* -------------------------------------------- 11.23 certificado por arma */

  private async plantillaCertificado(tenantId: string) {
    const [p] = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id FROM plantilla_informe WHERE tenant_id = $1::uuid AND repid = 'CERTARMA' AND activo AND deleted_at IS NULL
        ORDER BY created_at LIMIT 1`,
      tenantId,
    );
    if (!p) throw new ConflictException("No hay plantilla activa del certificado por arma (CERTARMA): revise Configuración › Plantillas.");
    return p.id;
  }

  /* ----------------------- 11.24 informe de incumplimiento de armas (06-03) */

  private async plantillaIncumplimiento(tenantId: string) {
    const [p] = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id FROM plantilla_informe WHERE tenant_id = $1::uuid AND repid = 'D11-INCARM' AND activo AND deleted_at IS NULL
        ORDER BY created_at LIMIT 1`,
      tenantId,
    );
    if (!p) throw new ConflictException("No hay plantilla activa del informe de incumplimiento de armas (D11-INCARM): revise Configuración › Plantillas.");
    return p.id;
  }

  /** Muestras de las armas que van al informe de incumplimiento: prohibidas o con veredicto «no cumple». */
  private async coberturaIncumplimiento(otId: string) {
    const muestraIds = (await this.armas(otId)).filter((a) => a.permisibilidad === "prohibida" || a.veredicto === "no_cumple").map((a) => a.muestra_id);
    if (!muestraIds.length) throw new ConflictException("La OT no tiene armas prohibidas ni que no cumplan: no corresponde informe de incumplimiento de armas.");
    return { cobertura: "muestra" as const, muestraIds };
  }

  /** Qué falta para emitir el informe de incumplimiento de armas (IDIC-PG09 Anexo 06-03) de la OT. */
  async condicionesIncumplimiento(req: any, otId: string) {
    await this.otD11(req, otId);
    const tenantId = tenantDe(req);
    return this.render.condicionesEmision(otId, await this.plantillaIncumplimiento(tenantId), tenantId, {
      tipoDocumento: "INFORME_INCUMPLIMIENTO_ARMA",
      cobertura: await this.coberturaIncumplimiento(otId),
    });
  }

  /**
   * Emite el informe de incumplimiento de armas de la OT (armas prohibidas o que
   * no cumplen) con la plantilla D11-INCARM; queda en firma según la matriz.
   */
  async emitirIncumplimiento(req: any, otId: string) {
    await this.otD11(req, otId);
    const tenantId = tenantDe(req);
    return enSerie(`d11:${otId}`, async () => {
      const r = await this.render.emitir(otId, await this.plantillaIncumplimiento(tenantId), tenantId, usuarioDe(req) ?? undefined, {
        tipoDocumento: "INFORME_INCUMPLIMIENTO_ARMA",
        cobertura: await this.coberturaIncumplimiento(otId),
        desdeD11: true,
      });
      return { certificado: r.certificado, expediente: await this.expediente(req, otId) };
    });
  }

  /** Condiciones de emisión de cada arma (vista previa del bloque «Emitir certificados»). */
  async condicionesCertificados(req: any, otId: string, body: unknown) {
    await this.otD11(req, otId);
    const d = CertificadosBody.parse(body ?? {});
    const cfg = await this.config(tenantDe(req));
    const armas = await this.armas(otId, this.prisma, d.armaOtIds);
    // OT en el software de armas del BPCH: los certificados los emite ese sistema (sin doble numeración).
    const bloqueo = (await otEnSistemaArmas(this.prisma, otId)) ? [MOTIVO_SIN_CERTIFICADO_D11] : [];
    return armas.map((a) => ({ id: a.id, muestra: a.muestra, faltantes: [...bloqueo, ...erroresCertificado(estadoDe(a), cfg)] }));
  }

  async emitirCertificados(req: any, otId: string, body: unknown) {
    // En serie por OT: un doble clic no emite dos certificados para la misma arma
    // (la segunda petición vuelve a leer las armas y ya las ve con certificado).
    return enSerie(`d11:${otId}`, () => this.emitirCertificadosEnSerie(req, otId, body));
  }

  private async emitirCertificadosEnSerie(req: any, otId: string, body: unknown) {
    const ot = await this.otD11(req, otId);
    this.otAbierta(ot);
    if (await otEnSistemaArmas(this.prisma, otId)) throw new ConflictException(MOTIVO_SIN_CERTIFICADO_D11);
    const tenantId = tenantDe(req);
    const d = CertificadosBody.parse(body ?? {});
    const cfg = await this.config(tenantId);
    const armas = await this.armas(otId, this.prisma, d.armaOtIds);
    if (armas.length !== new Set(d.armaOtIds).size) throw new BadRequestException("Una de las armas no es de esta OT.");
    const errores = armas.flatMap((a) => erroresCertificado(estadoDe(a), cfg).map((e) => `${a.muestra}: ${e}.`));
    if (errores.length) throw new BadRequestException(errores.join(" "));
    const plantillaId = await this.plantillaCertificado(tenantId);
    const emitidos: { armaOtId: string; certificadoId: string; numero: string; desde: string; hasta: string }[] = [];
    const fallos: string[] = [];
    for (const a of armas) {
      try {
        const r = await this.render.emitir(otId, plantillaId, tenantId, usuarioDe(req) ?? undefined, {
          tipoDocumento: "CERTIFICADO_ARMA",
          cobertura: { cobertura: "muestra", muestraIds: [a.muestra_id] },
          desdeD11: true,
        });
        const desde = hoyChile(new Date(r.certificado.fecha));
        const x = { armaOtId: a.id, certificadoId: r.certificado.id, numero: r.numero ?? r.certificado.codigo, desde, hasta: vigenciaHasta(desde, cfg.vigenciaAnios) };
        // El certificado queda ligado a su arma y con su vigencia en cuanto se emite: si la
        // tanda se corta a mitad, los ya emitidos no quedan sueltos (el rango se completa abajo).
        await this.prisma.$executeRawUnsafe(
          `INSERT INTO d11_certificado_arma (tenant_id, arma_ot_id, certificado_id, emision_id, vigente_desde, vigente_hasta)
           VALUES ($1::uuid, $2::uuid, $3::uuid, NULL, $4::date, $5::date) ON CONFLICT (certificado_id) DO NOTHING`,
          tenantId,
          x.armaOtId,
          x.certificadoId,
          x.desde,
          x.hasta,
        );
        emitidos.push(x);
      } catch (e: any) {
        fallos.push(`${a.muestra}: ${e?.message ?? "no se pudo emitir"}`);
      }
    }
    let emision: any = null;
    const rango = rangoEmision(emitidos.map((x) => x.numero));
    if (rango) {
      emision = await this.prisma.$transaction(async (tx) => {
        const [em] = await tx.$queryRawUnsafe<any[]>(
          `INSERT INTO d11_emision (tenant_id, ot_id, desde, hasta, cantidad, created_by) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid) RETURNING id`,
          tenantId,
          otId,
          rango.desde,
          rango.hasta,
          rango.cantidad,
          usuarioDe(req),
        );
        await tx.$executeRawUnsafe(
          `UPDATE d11_certificado_arma SET emision_id = $1::uuid WHERE certificado_id = ANY($2::uuid[]) AND emision_id IS NULL`,
          em.id,
          emitidos.map((x) => x.certificadoId),
        );
        return { id: em.id, ...rango };
      });
      await this.historial(otId, tenantId, "d11_certificados", { desde: rango.desde, hasta: rango.hasta, cantidad: rango.cantidad }, usuarioDe(req));
    }
    if (!emitidos.length) throw new ConflictException(`No se emitió ningún certificado. ${fallos.join(" ")}`);
    return { emision, emitidos: emitidos.length, fallos, expediente: await this.expediente(req, otId) };
  }

  /**
   * fx5-c · F039 · Reemite el certificado de un arma que salió «Pendiente de IBIS»
   * cuando ya llegó su registro: modificación (OT abierta) o reemplazo (OT
   * cerrada) con el mismo motivo, para que el nuevo documento incorpore el bloque
   * IBIS. La nueva versión hereda la vigencia y el rango del certificado anterior.
   */
  async reemitirConIbis(req: any, certificadoId: string) {
    const tenantId = tenantDe(req);
    const [c] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id, c.ot_id, c.estado, c.documento_html, COALESCE(c.numero, c.codigo) AS numero, ca.arma_ot_id, ca.emision_id,
              to_char(ca.vigente_desde, 'YYYY-MM-DD') AS desde, to_char(ca.vigente_hasta, 'YYYY-MM-DD') AS hasta, ao.arma_id,
              EXISTS (SELECT 1 FROM ibis_resultado ir WHERE ir.arma_id = ao.arma_id AND ir.estado = 'asignado' AND ir.deleted_at IS NULL) AS ibis
         FROM certificado c
         LEFT JOIN d11_certificado_arma ca ON ca.certificado_id = c.id
         LEFT JOIN d11_arma_ot ao ON ao.id = ca.arma_ot_id
        WHERE c.id = $1::uuid AND c.tenant_id = $2::uuid AND c.deleted_at IS NULL AND c.tipo_documento = 'CERTIFICADO_ARMA'`,
      certificadoId,
      tenantId,
    );
    if (!c) throw new NotFoundException("Certificado por arma no encontrado.");
    const ot = await this.otD11(req, c.ot_id);
    if (!debeReemitirPorIbis({ estado: c.estado, documentoHtml: c.documento_html, ibisAsignado: Boolean(c.ibis) }))
      throw new ConflictException(`El certificado ${c.numero} no está «Pendiente de IBIS» con un registro de IBIS ya asociado: no hay nada que incorporar.`);
    if (c.estado === "en_firma")
      throw new ConflictException(`El certificado ${c.numero} aún está en firma: devuélvalo desde «Ver certificado» y emítalo de nuevo para incorporar el registro de IBIS.`);
    if (ot.estado === "anulada") throw new ConflictException(`La OT ${ot.codigo} está anulada: no admite nuevos documentos.`);
    // D11-S03 (recorrido v6): siempre como modificación, también con la OT cerrada: la nueva versión
    // conserva el número con su sufijo (000003-1), dentro del rango de la emisión, en vez de tomar
    // un correlativo nuevo fuera de él.
    const modalidad = "modificacion" as const;
    const r = await this.render.emitir(c.ot_id, await this.plantillaCertificado(tenantId), tenantId, usuarioDe(req) ?? undefined, {
      reemplazaId: c.id,
      reemision: { modalidad, motivo: "Se incorpora el registro balístico de IBIS, que llegó después de emitir el certificado." },
      tipoDocumento: "CERTIFICADO_ARMA",
      desdeD11: true,
    });
    if (c.arma_ot_id && c.desde && c.hasta)
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO d11_certificado_arma (tenant_id, arma_ot_id, certificado_id, emision_id, vigente_desde, vigente_hasta)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::date, $6::date) ON CONFLICT (certificado_id) DO NOTHING`,
        tenantId,
        c.arma_ot_id,
        r.certificado.id,
        c.emision_id,
        c.desde,
        c.hasta,
      );
    await this.historial(c.ot_id, tenantId, "d11_reemision_ibis", { anterior: c.numero, nuevo: r.numero, modalidad }, usuarioDe(req));
    return { numero: r.numero, certificadoId: r.certificado.id, expediente: await this.expediente(req, c.ot_id) };
  }

  /**
   * D11-S03 (recorrido v6): entrega al importador del certificado de un arma ya
   * entregada (p. ej. la nueva versión que incorpora IBIS). Va al circuito
   * general de entrega (certificado.entregar), también con la OT cerrada, y
   * queda en el historial de la OT y en el del arma.
   */
  async entregarCertificado(req: any, certificadoId: string, body: unknown) {
    const tenantId = tenantDe(req);
    const d = EntregaCertificadoBody.parse(body ?? {});
    if (d.fecha > hoyChile()) throw new BadRequestException("La fecha de entrega no puede ser futura.");
    const [c] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id, c.ot_id, COALESCE(c.numero, c.codigo) AS numero, ca.arma_ot_id, ao.entrega_id, en.numero AS guia
         FROM certificado c
         JOIN d11_certificado_arma ca ON ca.certificado_id = c.id
         JOIN d11_arma_ot ao ON ao.id = ca.arma_ot_id
         LEFT JOIN d11_entrega en ON en.id = ao.entrega_id
        WHERE c.id = $1::uuid AND c.tenant_id = $2::uuid AND c.deleted_at IS NULL AND c.tipo_documento = 'CERTIFICADO_ARMA'`,
      certificadoId,
      tenantId,
    );
    if (!c) throw new NotFoundException("Certificado por arma no encontrado.");
    await this.otD11(req, c.ot_id);
    if (!c.entrega_id)
      throw new ConflictException(`El arma del certificado ${c.numero} aún no se entrega: el certificado se entrega junto con el arma en «Entrega al importador».`);
    await this.firmas.entregar(
      c.id,
      {
        fecha: new Date(`${d.fecha}T00:00:00Z`),
        medio: d.medio ?? "mano",
        destinatario: d.receptorNombre,
        observacion: d.observaciones?.trim() || `Arma entregada con la guía ${c.guia ?? "—"}`,
      },
      req,
    );
    await this.historial(c.ot_id, tenantId, "d11_entrega_certificado", { certificado: c.numero, guia: c.guia ?? null }, usuarioDe(req));
    return { numero: c.numero, expediente: await this.expediente(req, c.ot_id) };
  }

  /** F039: certificados por arma que deben reemitirse porque llegó su registro de IBIS (bandeja y aviso al adjuntar). */
  async certificadosPorReemitirIbis(tenantId: string, unidades: string[] | null, otId?: string) {
    return this.prisma.$queryRawUnsafe<{ id: string; numero: string; otId: string; ot: string; fecha: string; muestra: string | null }[]>(
      `SELECT c.id, COALESCE(c.numero, c.codigo) AS numero, o.id AS "otId", o.codigo AS ot, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, m.codigo AS muestra
         FROM certificado c
         JOIN orden_trabajo o ON o.id = c.ot_id
         JOIN d11_certificado_arma ca ON ca.certificado_id = c.id
         JOIN d11_arma_ot ao ON ao.id = ca.arma_ot_id
         LEFT JOIN muestra m ON m.id = ao.muestra_id
        WHERE c.tenant_id = $1::uuid AND c.deleted_at IS NULL AND c.tipo_documento = 'CERTIFICADO_ARMA'
          AND c.estado IN ('en_firma', 'oficial', 'emitido') AND c.documento_html LIKE '%' || $4 || '%'
          AND EXISTS (SELECT 1 FROM ibis_resultado ir WHERE ir.arma_id = ao.arma_id AND ir.estado = 'asignado' AND ir.deleted_at IS NULL)
          AND ($2::uuid[] IS NULL OR o.unidad_principal = ANY($2::uuid[]))
          AND ($3::uuid IS NULL OR o.id = $3::uuid)
        ORDER BY c.fecha`,
      tenantId,
      unidades,
      otId ?? null,
      MARCA_PENDIENTE_IBIS,
    );
  }

  /** Firma de un rango: el responsable del paso actual firma todos sus certificados en firma. */
  async firmarEmision(req: any, emisionId: string) {
    const [em] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, ot_id FROM d11_emision WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      emisionId,
      tenantDe(req),
    );
    if (!em) throw new NotFoundException("Emisión no encontrada.");
    await this.otD11(req, em.ot_id);
    const certs = await this.prisma.$queryRawUnsafe<{ id: string; numero: string }[]>(
      `SELECT c.id, COALESCE(c.numero, c.codigo) AS numero FROM d11_certificado_arma ca JOIN certificado c ON c.id = ca.certificado_id
        WHERE ca.emision_id = $1::uuid AND c.estado = 'en_firma' ORDER BY c.numero`,
      emisionId,
    );
    if (!certs.length) throw new ConflictException("No hay certificados en firma en este rango.");
    let firmados = 0;
    const fallos: string[] = [];
    for (const c of certs) {
      try {
        await this.firmas.firmar(c.id, req, "Firma del rango de certificados por arma");
        firmados++;
      } catch (e: any) {
        fallos.push(`${c.numero}: ${e?.message ?? "no se pudo firmar"}`);
      }
    }
    if (!firmados) throw new ForbiddenException(fallos[0] ?? "No le corresponde firmar estos certificados.");
    return { firmados, fallos, expediente: await this.expediente(req, em.ot_id) };
  }

  /** Contexto de la plantilla CERTARMA: datos del arma, vigencia y QR del código de verificación. */
  private async contextoCertificado(otId: string, tenantId: string | undefined, plantilla: { repid: string }, doc?: DocumentoEnRender) {
    if (plantilla.repid !== "CERTARMA") return null;
    if (!doc?.muestraIds || doc.muestraIds.length !== 1)
      throw new ConflictException("El certificado por arma cubre una sola arma: emítalo desde BPCH · SAEC › Certificación de armas.");
    const [a] = await this.prisma.$queryRawUnsafe<any[]>(
      `${SELECT_ARMAS} WHERE a.ot_id = $1::uuid AND a.muestra_id = $2::uuid`,
      otId,
      doc.muestraIds[0],
    );
    if (!a) throw new ConflictException("La muestra no es un arma registrada en la Delegación Nº 11.");
    const [extra] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.razon_social AS importador, o.numero_ley AS resolucion, o.tenant_id FROM orden_trabajo o
         LEFT JOIN cliente c ON c.id = o.cliente_id WHERE o.id = $1::uuid`,
      otId,
    );
    const cfg = await this.config(tenantId ?? extra?.tenant_id);
    // Reemisión de un certificado oficial (p. ej. al llegar IBIS): el nuevo documento
    // conserva la vigencia del que reemplaza, la misma que muestra la verificación pública.
    const [vigente] = await this.prisma.$queryRawUnsafe<{ desde: string; hasta: string }[]>(
      `SELECT to_char(ca.vigente_desde, 'YYYY-MM-DD') AS desde, to_char(ca.vigente_hasta, 'YYYY-MM-DD') AS hasta
         FROM d11_certificado_arma ca JOIN certificado c ON c.id = ca.certificado_id
        WHERE ca.arma_ot_id = $1::uuid AND c.deleted_at IS NULL AND c.estado IN ('oficial', 'emitido')
        ORDER BY ca.created_at LIMIT 1`,
      a.id,
    );
    const desde = vigente?.desde ?? hoyChile(doc.fecha);
    const hasta = vigente?.hasta ?? vigenciaHasta(desde, cfg.vigenciaAnios);
    const qr = await QRCode.toDataURL(doc.urlVerificacion, { margin: 1, width: 132, errorCorrectionLevel: "M" });
    const veredicto = a.veredicto === "cumple" ? "Cumple" : a.veredicto === "no_cumple" ? "No cumple" : "Pendiente";
    return {
      datos: {
        tipo: NOMBRE_TIPO_ARMA[a.tipo as TipoArma] ?? a.tipo,
        clase: a.clase ? NOMBRE_CLASE[a.clase as keyof typeof NOMBRE_CLASE] : "",
        marca: a.marca ?? "",
        modelo: a.modelo ?? "",
        calibre: a.calibre ?? "",
        pais: a.pais_origen ?? "",
        serie: a.serie ?? "Sin número de serie",
        accesorios: a.accesorios ?? "—",
        importador: extra?.importador ?? "",
        resolucion: extra?.resolucion ?? "",
        muestra: a.muestra,
        camino: a.camino ? NOMBRE_CAMINO[a.camino as keyof typeof NOMBRE_CAMINO] : "",
        resultado: a.acunada_at ? `${veredicto} · acuñada BPCH` : veredicto,
        acunacion: a.acunada_at ? `Nº ${a.acunacion_numero}/${a.acunacion_anio}` : "No corresponde",
        vigente_desde: fmtFecha(desde),
        vigente_hasta: fmtFecha(hasta),
        url_verificacion: doc.urlVerificacion,
      },
      bloques: {
        qr_verificacion: `<div class="foto esquema"><img src="${qr}" alt="Código QR de verificación"><span>Escanee el código para verificar el certificado</span></div>`,
        ibis_arma: bloqueIbisArma(await this.ibisDeArma(a.arma_id)),
      },
    };
  }

  /** Resultado de IBIS del arma (el último asociado) y sus evidencias de prueba; null = «Pendiente de IBIS». */
  private async ibisDeArma(armaId: string | null): Promise<IbisDeArma | null> {
    if (!armaId) return null;
    const [r] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT uuid_ibis, exhibit_number, fecha_prueba, hit_count FROM ibis_resultado
        WHERE arma_id = $1::uuid AND estado = 'asignado' AND deleted_at IS NULL ORDER BY asignado_at DESC NULLS LAST LIMIT 1`,
      armaId,
    );
    const ev = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT codigo, tipo, exhibit_number, hit_count, ubicacion, fecha_disparo FROM evidencia
        WHERE arma_id = $1::uuid AND deleted_at IS NULL ORDER BY tipo DESC, codigo`,
      armaId,
    );
    if (!r && !ev.length) return null;
    const fecha = r?.fecha_prueba ?? ev.find((e) => e.fecha_disparo)?.fecha_disparo ?? null;
    const hits = Math.max(Number(r?.hit_count ?? 0), ...ev.map((e) => Number(e.hit_count ?? 0)));
    return {
      uuid: r?.uuid_ibis ?? null,
      exhibit: r?.exhibit_number ?? null,
      fechaPrueba: fecha ? fmtFecha(fecha) : null,
      hitCount: hits,
      evidencias: ev.map((e) => ({ codigo: e.codigo, tipo: e.tipo, exhibit: e.exhibit_number, hitCount: Number(e.hit_count ?? 0), ubicacion: e.ubicacion })),
    };
  }

  /** Verificación pública del certificado por arma: arma con la serie oculta y vigencia. Sin datos personales. */
  private async verificacionPublica(certificadoId: string) {
    const [c] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.fecha, c.muestra_ids, c.tenant_id, ca.vigente_desde, ca.vigente_hasta,
              ar.tipo, ar.marca, ar.modelo, ar.calibre, ar.serie, a.tipo AS tipo_ot
         FROM certificado c
         LEFT JOIN d11_certificado_arma ca ON ca.certificado_id = c.id
         LEFT JOIN d11_arma_ot a ON a.muestra_id = c.muestra_ids[1]
         LEFT JOIN arma ar ON ar.id = a.arma_id
        WHERE c.id = $1::uuid`,
      certificadoId,
    );
    if (!c) return null;
    const cfg = await this.config(c.tenant_id);
    const desde = c.vigente_desde ? String(c.vigente_desde instanceof Date ? c.vigente_desde.toISOString() : c.vigente_desde).slice(0, 10) : hoyChile(new Date(c.fecha));
    const hasta = c.vigente_hasta
      ? String(c.vigente_hasta instanceof Date ? c.vigente_hasta.toISOString() : c.vigente_hasta).slice(0, 10)
      : vigenciaHasta(desde, cfg.vigenciaAnios);
    const tipo = (c.tipo_ot ?? c.tipo) as TipoArma;
    return {
      arma: c.marca
        ? { tipo: NOMBRE_TIPO_ARMA[tipo] ?? tipo, marca: c.marca, modelo: c.modelo, calibre: c.calibre, serie: enmascararSerie(c.serie) }
        : null,
      vigenteDesde: fmtFecha(desde),
      vigenteHasta: fmtFecha(hasta),
      vigente: certificadoVigente(hasta, hoyChile()),
    };
  }

  /* ---------------------------------------------- etiquetas (11.7) -------- */

  /** OT y armas a etiquetar (con las comprobaciones de la OT D11 y su alcance). */
  async datosEtiquetas(req: any, otId: string, ids?: string[]) {
    const ot = await this.otD11(req, otId);
    const armas = await this.armas(otId, this.prisma, ids?.length ? ids : undefined);
    if (!armas.length) throw new NotFoundException("No hay armas registradas para etiquetar.");
    return { ot, armas };
  }

  async etiquetas(req: any, otId: string, ids?: string[]) {
    const { ot, armas } = await this.datosEtiquetas(req, otId, ids);
    // Cada etiqueta con la plantilla SIS-D11-ETIQ vigente (o el formato fijo si no hay ninguna).
    const versiones = await versionesFijas(this.prisma, tenantDe(req), DEF_D11_ETIQUETAS.clave);
    let usada: { id: string } | null = null;
    const etiquetas = armas.map((a) => {
      const r = elegirCuerpoFijo(DEF_D11_ETIQUETAS, contextoD11Etiqueta(ot.codigo, a), versiones, () => htmlEtiquetaArma(ot.codigo, a));
      if (r.avisos.length) this.logPlantillas.warn(r.avisos.join(" "));
      if (r.version) usada = r.version;
      return r.cuerpo;
    });
    const version = usada as { id: string } | null;
    if (version)
      await registrarUsoPlantilla(this.prisma, { tenantId: tenantDe(req), versionId: version.id, entidad: DEF_D11_ETIQUETAS.entidad, entidadId: otId, usuarioId: usuarioDe(req) });
    return paginaEtiquetasHtml(ot.codigo, etiquetas);
  }

  /* ---------------------------------------------- 11.27 · entrega -------- */

  async entregar(req: any, otId: string, body: unknown) {
    const ot = await this.otD11(req, otId);
    this.otAbierta(ot);
    const tenantId = tenantDe(req);
    const d = EntregaBody.parse(body ?? {});
    if (d.fecha > hoyChile()) throw new BadRequestException("La fecha de entrega no puede ser futura.");
    if (d.entregarCertificados && !tiene(req, "certificado.entregar"))
      throw new ForbiddenException("Registrar la entrega de los certificados exige el permiso certificado.entregar.");
    const cfg = await this.config(tenantId);
    const armas = await this.armas(otId);
    const codigos = [...new Set(d.codigos.map((c) => c.trim().toUpperCase()).filter(Boolean))];
    const errores: string[] = [];
    const elegidas = codigos.map((c) => {
      const a = armas.find((x) => (x.codigo_barras ?? x.muestra).toUpperCase() === c || x.muestra.toUpperCase() === c);
      if (!a) errores.push(`El código ${c} no es un arma de la OT ${ot.codigo}.`);
      else if (a.entrega_id) errores.push(`${a.muestra} ya se entregó.`);
      else {
        const etapa = etapaArma(estadoDe(a), cfg);
        if (etapa === "prohibida") errores.push(`${a.muestra} es prohibida: su destino lo decide la DGMN (no se entrega al importador).`);
        else if (!["certificada", "no_cumple"].includes(etapa))
          errores.push(`${a.muestra} aún no se puede entregar (${NOMBRE_ETAPA_ARMA[etapa].toLowerCase()}).`);
      }
      return a;
    });
    if (errores.length) throw new BadRequestException(errores.join(" "));
    const usuario = usuarioDe(req);
    const entrega = await this.prisma.$transaction(async (tx) => {
      const anio = anioChile();
      const [c] = await tx.$queryRawUnsafe<{ ultimo: number }[]>(
        `INSERT INTO bpch_correlativo (tenant_id, tipo, anio, ultimo) VALUES ($1::uuid, 'GE', $2, 1)
         ON CONFLICT (tenant_id, tipo, anio) DO UPDATE SET ultimo = bpch_correlativo.ultimo + 1, updated_at = now()
         RETURNING ultimo`,
        tenantId,
        anio,
      );
      const numero = `GE-${anio}-${String(Number(c.ultimo)).padStart(4, "0")}`;
      const [en] = await tx.$queryRawUnsafe<{ id: string }[]>(
        `INSERT INTO d11_entrega (tenant_id, ot_id, numero, receptor_nombre, receptor_documento, fecha, observaciones, created_by)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::date, $7, $8::uuid) RETURNING id`,
        tenantId,
        otId,
        numero,
        d.receptorNombre,
        d.receptorDocumento?.trim() || null,
        d.fecha,
        d.observaciones?.trim() || null,
        usuario,
      );
      for (const a of elegidas) {
        const r = await tx.$executeRawUnsafe(`UPDATE d11_arma_ot SET entrega_id = $2::uuid, updated_at = now() WHERE id = $1::uuid AND entrega_id IS NULL`, a!.id, en.id);
        if (r !== 1) throw new ConflictException(`${a!.muestra} se entregó mientras tanto. Actualice la pantalla.`);
        await tx.$executeRawUnsafe(
          `INSERT INTO d11_arma_movimiento (tenant_id, arma_ot_id, evento, ubicacion, motivo, responsable, receptor, entrega_id)
           VALUES ($1::uuid, $2::uuid, 'salida', NULL, $3, $4::uuid, $5, $6::uuid)`,
          tenantId,
          a!.id,
          `Entrega al importador · guía ${numero}`,
          usuario,
          d.receptorNombre,
          en.id,
        );
        await tx.$executeRawUnsafe(`UPDATE arma SET estado = 'devuelta' WHERE id = $1::uuid`, a!.arma_id);
      }
      return { id: en.id, numero };
    });
    // Certificados oficiales de las armas entregadas: su entrega en el circuito general (cuenta para el cierre).
    const certificadosEntregados: string[] = [];
    const avisos: string[] = [];
    if (d.entregarCertificados)
      for (const a of elegidas) {
        const cert = a!.certificado;
        if (!cert || cert.estado === "en_firma" || cert.entregadoAt) continue;
        try {
          await this.firmas.entregar(cert.id, { medio: "mano", destinatario: d.receptorNombre, observacion: `Guía de entrega ${entrega.numero}` }, req);
          certificadosEntregados.push(cert.numero);
        } catch (e: any) {
          avisos.push(`${cert.numero}: ${e?.message ?? "no se registró la entrega"}`);
        }
      }
    await this.historial(otId, tenantId, "d11_entrega", { guia: entrega.numero, armas: elegidas.length }, usuario);
    return { entrega, certificadosEntregados, avisos, expediente: await this.expediente(req, otId) };
  }

  /** Entrega, OT y armas entregadas de una guía (con las comprobaciones de la OT D11 y su alcance). */
  async datosGuia(req: any, entregaId: string): Promise<VistaGuiaEntrega> {
    const [en] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT en.*, u.nombre_completo AS registrada_por FROM d11_entrega en LEFT JOIN usuario u ON u.id = en.created_by
        WHERE en.id = $1::uuid AND en.tenant_id = $2::uuid`,
      entregaId,
      tenantDe(req),
    );
    if (!en) throw new NotFoundException("Guía de entrega no encontrada.");
    const ot = await this.otD11(req, en.ot_id);
    const armas = (await this.armas(en.ot_id)).filter((a) => a.entrega_id === en.id);
    return { en, ot, armas };
  }

  async guiaEntrega(req: any, entregaId: string) {
    const v = await this.datosGuia(req, entregaId);
    // Formato de la plantilla SIS-D11-GUIA vigente (o el fijo si no hay ninguna).
    const r = await cuerpoFijo(this.prisma, tenantDe(req), DEF_D11_GUIA_ENTREGA, () => contextoD11GuiaEntrega(v), () => htmlGuiaEntrega(v), {
      entidadId: entregaId,
      usuarioId: usuarioDe(req),
    });
    return r.cuerpo;
  }

  /* ------------------------------------------------------- catálogos ----- */

  async catalogos(req: any) {
    const tenantId = tenantDe(req);
    const [marcas, modelos, calibres] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT id, nombre, pais, activo, origen FROM d11_marca WHERE tenant_id = $1::uuid ORDER BY activo DESC, nombre, pais`,
        tenantId,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT id, marca_id AS "marcaId", nombre, activo FROM d11_modelo WHERE tenant_id = $1::uuid ORDER BY nombre`,
        tenantId,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT id, nombre, cip, activo FROM d11_calibre WHERE tenant_id = $1::uuid ORDER BY activo DESC, nombre`,
        tenantId,
      ),
    ]);
    return { marcas, modelos, calibres, puedeEditar: tiene(req, "arma.catalogo"), puedeAgregar: tiene(req, "arma.registrar") || tiene(req, "arma.catalogo") };
  }

  private duplicado(e: any, que: string): never {
    if (String(e?.message ?? "").includes("duplicate key") || e?.code === "P2010" || e?.meta?.code === "23505")
      throw new ConflictException(`${que} ya existe en el catálogo.`);
    throw e;
  }

  async crearMarca(req: any, body: unknown) {
    const d = CatalogoMarcaBody.parse(body ?? {});
    try {
      const [m] = await this.prisma.$queryRawUnsafe<any[]>(
        `INSERT INTO d11_marca (tenant_id, nombre, pais, created_by) VALUES ($1::uuid, $2, $3, $4::uuid) RETURNING id, nombre, pais, activo, origen`,
        tenantDe(req),
        d.nombre,
        d.pais?.trim() || null,
        usuarioDe(req),
      );
      return m;
    } catch (e) {
      this.duplicado(e, `La marca ${d.nombre}${d.pais ? ` (${d.pais})` : ""}`);
    }
  }

  async crearModelo(req: any, body: unknown) {
    const d = CatalogoModeloBody.parse(body ?? {});
    const [marca] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id FROM d11_marca WHERE id = $1::uuid AND tenant_id = $2::uuid AND activo`,
      d.marcaId,
      tenantDe(req),
    );
    if (!marca) throw new BadRequestException("La marca no existe o está desactivada.");
    try {
      const [m] = await this.prisma.$queryRawUnsafe<any[]>(
        `INSERT INTO d11_modelo (tenant_id, marca_id, nombre, created_by) VALUES ($1::uuid, $2::uuid, $3, $4::uuid)
         RETURNING id, marca_id AS "marcaId", nombre, activo`,
        tenantDe(req),
        d.marcaId,
        d.nombre,
        usuarioDe(req),
      );
      return m;
    } catch (e) {
      this.duplicado(e, `El modelo ${d.nombre}`);
    }
  }

  async crearCalibre(req: any, body: unknown) {
    const d = CatalogoCalibreBody.parse(body ?? {});
    try {
      const [c] = await this.prisma.$queryRawUnsafe<any[]>(
        `INSERT INTO d11_calibre (tenant_id, nombre, cip, created_by) VALUES ($1::uuid, $2, $3, $4::uuid) RETURNING id, nombre, cip, activo`,
        tenantDe(req),
        d.nombre,
        Boolean(d.cip),
        usuarioDe(req),
      );
      return c;
    } catch (e) {
      this.duplicado(e, `El calibre ${d.nombre}`);
    }
  }

  async editarCatalogo(req: any, tabla: "marca" | "modelo" | "calibre", id: string, body: unknown) {
    const d = CatalogoEstadoBody.parse(body ?? {});
    const t = { marca: "d11_marca", modelo: "d11_modelo", calibre: "d11_calibre" }[tabla];
    const sets = ["activo = $3", "updated_at = now()"];
    const args: unknown[] = [id, tenantDe(req), d.activo];
    if (d.nombre?.trim()) {
      args.push(d.nombre.trim());
      sets.push(`nombre = $${args.length}`);
    }
    if (tabla === "marca" && d.pais !== undefined) {
      args.push(d.pais?.trim() || null);
      sets.push(`pais = $${args.length}`);
    }
    if (tabla === "calibre" && d.cip !== undefined) {
      args.push(d.cip);
      sets.push(`cip = $${args.length}`);
    }
    try {
      const filas = await this.prisma.$queryRawUnsafe<any[]>(
        `UPDATE ${t} SET ${sets.join(", ")} WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
        ...args,
      );
      if (!filas.length) throw new NotFoundException("No existe en el catálogo.");
      return filas[0];
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      this.duplicado(e, "Ese nombre");
    }
  }

  /* ------------------------------------- R12 · pendientes y devoluciones -- */

  private async armaParaEspera(req: any, armaOtId: string) {
    const a = await this.armaOt(req, armaOtId);
    const [c] = await this.prisma.$queryRawUnsafe<{ id: string; numero: string; estado: string; entregado: boolean }[]>(
      `SELECT c.id, COALESCE(c.numero, c.codigo) AS numero, c.estado, (c.entregado_at IS NOT NULL) AS entregado
         FROM certificado c
        WHERE c.ot_id = $1::uuid AND c.deleted_at IS NULL AND c.tipo_documento = 'CERTIFICADO_ARMA'
          AND c.estado IN ('en_firma', 'oficial', 'emitido') AND c.muestra_ids @> ARRAY[$2::uuid]
        ORDER BY c.created_at DESC LIMIT 1`,
      a.ot_id,
      a.muestra_id,
    );
    return {
      a,
      cert: c ?? null,
      hechos: { entregada: Boolean(a.entrega_id), pendiente: Boolean(a.pendiente_motivo), certificadoEntregado: Boolean(c?.entregado) },
    };
  }

  /** R12 · el arma falla o su serie no coincide: queda pendiente hasta una nueva resolución. */
  async dejarPendiente(req: any, armaOtId: string, body: unknown) {
    const d = z.object({ motivo: z.string().max(20), detalle: z.string().trim().max(1000).nullable().optional() }).strict().parse(body ?? {});
    const { a, hechos } = await this.armaParaEspera(req, armaOtId);
    const ot = await this.otD11(req, a.ot_id);
    this.otAbierta(ot);
    const errores = erroresPendiente(hechos, d.motivo, d.detalle);
    if (errores.length) throw new BadRequestException(errores.join(" "));
    await this.prisma.$executeRawUnsafe(
      `UPDATE d11_arma_ot SET pendiente_motivo = $2, pendiente_detalle = $3, pendiente_por = $4::uuid, pendiente_at = now(),
              liberada_resolucion = NULL, liberada_por = NULL, liberada_at = NULL, updated_at = now()
        WHERE id = $1::uuid AND pendiente_motivo IS NULL`,
      armaOtId,
      d.motivo,
      d.detalle?.trim() || null,
      usuarioDe(req),
    );
    await this.historial(
      a.ot_id,
      tenantDe(req),
      "d11_arma_pendiente",
      { arma: armaOtId, motivo: NOMBRE_MOTIVO_PENDIENTE[d.motivo as MotivoPendiente], detalle: d.detalle?.trim() || null },
      usuarioDe(req),
    );
    return this.expediente(req, a.ot_id);
  }

  /** R12 · llegó la nueva resolución: el arma vuelve a su curso en la OT (abierta). */
  async liberarPendiente(req: any, armaOtId: string, body: unknown) {
    const d = z.object({ resolucion: z.string().trim().max(60) }).strict().parse(body ?? {});
    const { a, hechos } = await this.armaParaEspera(req, armaOtId);
    const ot = await this.otD11(req, a.ot_id);
    const errores = erroresLiberar(hechos, d.resolucion, !OT_CERRADA.includes(ot.estado));
    if (errores.length) throw new BadRequestException(errores.join(" "));
    await this.prisma.$executeRawUnsafe(
      `UPDATE d11_arma_ot SET pendiente_motivo = NULL, liberada_resolucion = $2, liberada_por = $3::uuid, liberada_at = now(), updated_at = now()
        WHERE id = $1::uuid`,
      armaOtId,
      d.resolucion.trim(),
      usuarioDe(req),
    );
    await this.historial(a.ot_id, tenantDe(req), "d11_arma_liberada", { arma: armaOtId, resolucion: d.resolucion.trim() }, usuarioDe(req));
    return this.expediente(req, a.ot_id);
  }

  /**
   * R12 · devolución técnica en cualquier paso: el certificado del arma (en
   * firma u oficial, sin entregar) se anula y sus resultados vuelven al
   * inspector («devuelto») para rehacer las pruebas o enmendar.
   */
  async devolverArma(req: any, armaOtId: string, body: unknown) {
    const d = z.object({ motivo: z.string().trim().max(2000) }).strict().parse(body ?? {});
    const { a, cert, hechos } = await this.armaParaEspera(req, armaOtId);
    const ot = await this.otD11(req, a.ot_id);
    this.otAbierta(ot);
    const errores = erroresDevolucion(hechos, d.motivo);
    if (errores.length) throw new BadRequestException(errores.join(" "));
    const cfg = await this.config(tenantDe(req));
    const [fila] = await this.armas(a.ot_id, this.prisma, [armaOtId]);
    const etapa = etapaArma(estadoDe(fila), cfg);
    const motivo = d.motivo.trim();
    const usuario = usuarioDe(req);
    const devueltos = await this.prisma.$transaction(async (tx) => {
      if (cert) {
        await tx.$executeRawUnsafe(
          `UPDATE certificado SET estado = 'anulado', anulado_at = now(), anulado_por = $2::uuid, anulado_motivo = $3 WHERE id = $1::uuid`,
          cert.id,
          usuario,
          `Devolución técnica del arma: ${motivo}`.slice(0, 2000),
        );
        await tx.$executeRawUnsafe(`UPDATE documento_firma SET estado = 'anulado' WHERE certificado_id = $1::uuid AND estado = 'pendiente'`, cert.id);
      }
      const n = await tx.$executeRawUnsafe(
        `UPDATE resultado SET estado = 'devuelto', motivo_devolucion = $2
          WHERE muestra_id = $1::uuid AND deleted_at IS NULL AND estado IN ('capturado', 'revisado_n1', 'aprobado')`,
        a.muestra_id,
        `Devolución técnica (D11): ${motivo}`.slice(0, 2000),
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO d11_devolucion (tenant_id, ot_id, arma_ot_id, etapa, motivo, certificado, resultados, devuelta_por)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::uuid)`,
        tenantDe(req),
        a.ot_id,
        armaOtId,
        etapa,
        motivo,
        cert?.numero ?? null,
        n,
        usuario,
      );
      return n;
    });
    await this.historial(a.ot_id, tenantDe(req), "d11_devolucion", { arma: armaOtId, etapa, motivo, certificado: cert?.numero ?? null, resultados: devueltos }, usuario);
    return this.expediente(req, a.ot_id);
  }

  /** R12 · armas pendientes de nueva resolución en las OT de la D11 que ve el usuario. */
  async armasPendientes(req: any) {
    const tenantId = tenantDe(req);
    const rama = await this.unidadesD11(tenantId);
    const visibles = await this.alcance.filtroUnidades(req, "arma.ver");
    const unidades = visibles ? rama.filter((u) => visibles.includes(u)) : rama;
    if (!unidades.length) return { data: [] };
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT a.id, a.ot_id AS "otId", o.codigo AS ot, o.estado AS "otEstado", o.numero_ley AS resolucion, m.codigo AS muestra,
              ar.serie, ar.marca, ar.modelo, ar.calibre, a.pendiente_motivo AS motivo, a.pendiente_detalle AS detalle,
              a.pendiente_at AS desde, u.nombre_completo AS "registradaPor", c.razon_social AS cliente
         FROM d11_arma_ot a
         JOIN orden_trabajo o ON o.id = a.ot_id
         JOIN arma ar ON ar.id = a.arma_id
         JOIN muestra m ON m.id = a.muestra_id AND m.deleted_at IS NULL
         LEFT JOIN cliente c ON c.id = o.cliente_id
         LEFT JOIN usuario u ON u.id = a.pendiente_por
        WHERE a.tenant_id = $1::uuid AND a.pendiente_motivo IS NOT NULL AND o.unidad_principal = ANY($2::uuid[])
        ORDER BY a.pendiente_at`,
      tenantId,
      unidades,
    );
    return { data: filas.map((f) => ({ ...f, motivoNombre: NOMBRE_MOTIVO_PENDIENTE[f.motivo as MotivoPendiente] ?? f.motivo })) };
  }

  private devoluciones(otId: string) {
    return this.prisma.$queryRawUnsafe<any[]>(
      `SELECT d.id, d.arma_ot_id AS "armaOtId", m.codigo AS muestra, d.etapa, d.motivo, d.certificado, d.resultados,
              d.created_at AS "createdAt", u.nombre_completo AS "devueltaPor"
         FROM d11_devolucion d
         JOIN d11_arma_ot a ON a.id = d.arma_ot_id
         JOIN muestra m ON m.id = a.muestra_id
         LEFT JOIN usuario u ON u.id = d.devuelta_por
        WHERE d.ot_id = $1::uuid ORDER BY d.created_at DESC`,
      otId,
    );
  }

  /* ---------------------------------------------------------- historial -- */

  private historial(otId: string, tenantId: string, tipo: string, detalle: unknown, usuarioId: string | null) {
    return this.prisma.$executeRawUnsafe(
      `INSERT INTO ot_historial (tenant_id, ot_id, tipo, detalle, usuario_id) VALUES ($1::uuid, $2::uuid, $3, $4::jsonb, $5::uuid)`,
      tenantId,
      otId,
      tipo,
      JSON.stringify(detalle ?? {}),
      usuarioId,
    );
  }
}
