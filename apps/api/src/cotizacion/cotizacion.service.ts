import { avisarGestor } from "../common/eventos";
import { SQL_COTIZACIONES_DE_UNIDADES } from "./alcance-cotizacion";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { emitirEvento } from "../common/eventos";
import { PrismaService } from "../common/prisma.service";
import { exigirMedioEnvioActivo } from "../common/medios-envio";
import { DEV_TENANT } from "../common/base-crud.service";
import { validarTransicion } from "../common/estados";
import { generarCodigoOt } from "../common/codigo";
import {
  calcularValidez,
  reglaDeTipoCliente,
  soloFecha,
  hoyEnChile,
  ZONA_IDIC,
  DIAS_PARTICULAR_DEF,
  MESES_EJERCITO_OCT_DIC_DEF,
  isoFecha,
  type ResultadoValidez,
  type ReglaValidez,
} from "./validez";
import { elegirPrecioCliente, itemsListaVigente, precioParaCotizacion, textoConversionUsd, textoOrigenPrecio } from "../lista-precio/precio-lista";
import { leerCondicionesCliente } from "../lista-precio/condiciones-cliente";
import { monedaDe, redondearMoneda } from "../common/moneda";
import { calcularOpiPendiente, origenDesdeAceptacion, valorInicialOt } from "../ot/reglas-ot";
import { puedeRegistrarAceptacion } from "./permisos-cotizacion";
import { LaboratorioOtService } from "../ot/laboratorio-ot.service";
import { paginacion } from "../ot/lista-ot";
import { hoyCl, sumarDias } from "../ot/plazos";
import { Prisma } from "@prisma/client";
import { generarNumeroCotizacion } from "./numeracion-cotizacion";
import { estadoTrasCambioLineas, lineasCambiaron, motivoNoAceptable, motivoNoEditable, reglaModificacion } from "./circuito-cotizacion";
import { estadoCircuitoDe, leerConfigCircuito, reglaPrecioDe } from "./circuito-config";
import { claveLibre, precioDeLinea, type Existentes } from "./precio-ficha";
import { revisarOc } from "./aceptacion-oc";
import { heredarDeCotizacion } from "../ot/encargo/encargo.module";
import { entero, sino, valoresCategoria } from "../common/parametros-r4d";
import { EXTENSIONES_AMPLIADAS, MAX_BYTES_ADJUNTO_AMPLIADO, guardarAdjunto, leerAdjunto, listarAdjuntos, type ArchivoAdjunto } from "../common/adjuntos";
import { lineasDesdeCotizacion, totales as totalesFactura } from "../facturacion/reglas-factura";
import { aplicarMora } from "../cliente/mora.service";
import { mensajeClienteBloqueado } from "../cliente/mora";
import {
  ESTADO_REABIERTA,
  REAPERTURA_VIVA,
  errorCerrarReapertura,
  errorResolverReapertura,
  errorSolicitarReapertura,
  diferenciaReapertura,
  facturaTomaValorFinal,
  fotoCotizacion,
  netoDeDiferencia,
  requiereNuevaFirma,
  siguienteVersion as siguienteVersionReapertura,
} from "./reapertura";
import { validarOportunidad, enlazarOportunidad, ganarOportunidadDeCotizacion, cambiaSolicitud, guardarDatosSolicitud, leerDatosSolicitud, type DatosSolicitud } from "./cotizacion-extra";
import { claveEnsayoMuestra, normalizarMuestras, validarLineasMuestras, type MuestraEntrada } from "./muestras-cotizacion";
import {
  copiarProyectoCotizacion,
  cotizacionesDelProyecto,
  exigirProyectoDelCliente,
  fijarProyectoCotizacion,
  leerProyectosDeCotizaciones,
  proyectoDeCotizacion,
} from "../proyecto/proyecto-cotizacion";
import { MOTIVO_PRECOT_NO_ACEPTA, TIPO_PRECOTIZACION, codigoPrecotizacion, erroresLineasPrecot, esPrecotizacion, motivoNoConvertir, motivoNoNuevaVersion, siguienteVersion } from "./precotizacion";
import { resolverReglaValidez, textoOrigenRegla } from "./validez-config";
import { EXTRAS_VACIOS, guardarExtras, guardarMuestraDeLineas, guardarMuestras, leerExtras, leerMuestraDeLineas, leerMuestras, leerReglasValidez, siguienteSeriePrecot } from "./cotizacion-s1";
import { motivoClienteBloqueado } from "../cliente/bloqueo-cliente";
import { validarTipoCliente } from "../cliente/tipo-cliente";
import { TIPOS_ACEPTACION, errorDocumentoAceptacion } from "../ot/reglas-ot";

/** Cada cuánto el proceso periódico pasa a «Vencida» las cotizaciones fuera de validez. */
const INTERVALO_VENCIMIENTO_MS = Number(process.env.COTIZACION_VENCIMIENTO_MIN ?? 60) * 60_000;

/**
 * Estados del flujo comercial vigente; el resto es histórico de solo lectura.
 * 'expirada' («Vencida») es vigente: una Abierta fuera de validez pasa sola a ella.
 */
const ESTADOS_VIGENTES = ["abierta", "aceptada", "reabierta", "anulada", "expirada"] as const;

/** Condiciones adicionales: hasta 5.000 caracteres (reuniones 1 y 2; antes 2.000). */
export const CONDICIONES_MAX = 5000;

/** Días de aviso de «cotización por vencer» (igual que la tarjeta de Mi bandeja). */
const DIAS_POR_VENCER = 7;

/**
 * «Por vencer»: Abierta (o 'enviada' histórica) cuya validez termina entre hoy y
 * hoy + 7 días, con la fecha de Chile. Mismo criterio que la bandeja comercial.
 */
export function filtroPorVencer(ahora: Date = new Date()): Prisma.CotizacionWhereInput {
  const hoy = new Date(`${hoyCl(ahora)}T00:00:00Z`);
  const hasta = new Date(`${sumarDias(hoyCl(ahora), DIAS_POR_VENCER)}T00:00:00Z`);
  return {
    estado: { in: ["abierta", "enviada"] },
    OR: [{ validaHasta: { gte: hoy, lte: hasta } }, { validaHasta: null, expiraAt: { gte: hoy, lte: hasta } }],
  };
}

/** Estado inicial de toda cotización nueva (R1: Abierta / Aceptada / Anulada). */
export const ESTADO_ABIERTA = "abierta";
/** Clases de adjunto de la cotización. */
export const CLASES_ADJUNTO_COTIZACION = ["solicitud", "antecedente", "aceptacion"] as const;
/** Tope por defecto de un adjunto de la cotización (MB). */
export const MAX_MB_ADJUNTO_DEF = 15;

/** Grupo visible del combo de centros de costo (SVT2). */
export function grupoCentroCosto(tipo?: string | null): string {
  return tipo === "sucursal_bpch" || tipo === "delegacion_bpch" ? "Sucursales y Delegación BPCH" : "Laboratorios";
}

/** Línea con precio manual (ensayo sin precio en lista ni ficha), para la bitácora. */
interface LineaManual {
  orden: number;
  ensayoCodigo: string | null;
  precioUnitario: number;
  motivo: string;
}

/** Quita la marca `manual` de las líneas resueltas y devuelve aparte las de precio manual. */
function separarManuales<T extends { manual: boolean; orden: number; ensayoCodigo: string | null; precioUnitario: number; precioOrigen: string | null }>(resueltas: T[]) {
  const manuales: LineaManual[] = resueltas
    .filter((l) => l.manual)
    .map((l) => ({ orden: l.orden, ensayoCodigo: l.ensayoCodigo, precioUnitario: l.precioUnitario, motivo: (l.precioOrigen ?? "").replace(/^Precio manual \(sin precio en lista ni ficha\): /, "") }));
  const lineas = resueltas.map(({ manual: _m, ...l }) => l);
  return { lineas, manuales };
}

export interface LineaEntrada {
  tipo?: string;
  catEnsayoId?: string;
  ensayoCodigo?: string;
  descripcion?: string;
  categoria?: string;
  cantidad?: number;
  diasOHoras?: number;
  precioUnitario?: number;
  tramo?: string;
  /** B-045 · Metrología: instrumento de la línea. */
  instrumento?: string | null;
  instrumentoMarca?: string | null;
  instrumentoModelo?: string | null;
  instrumentoRango?: string | null;
  instrumentoPuntos?: string | null;
  instrumentoSentido?: string | null;
  /** Motivo del precio manual de un ensayo sin precio en lista ni ficha (precio-ficha.ts). */
  motivoPrecioManual?: string | null;
  /** Muestra de la cotización a la que pertenece (cotización por muestra, reunión 5). */
  muestraN?: number | null;
}

/** Campos de cabecera comunes a crear/editar (ya validados por zod en el controller). */
export interface CabeceraCotizacion {
  clienteId?: string;
  plantaId?: string;
  centroCostoId?: string | null;
  formato?: string;
  formaPago?: string | null;
  medioEnvio?: string | null;
  moneda?: "CLP" | "USD";
  dolarValor?: number | null;
  dolarFecha?: string | Date | null;
  dolarMotivo?: string | null;
  /** COM-38: dólar observado (CLP por USD) y su fecha, en una cotización en pesos. */
  dolarObservado?: number | null;
  dolarObservadoFecha?: string | Date | null;
  referencia?: string | null;
  descripcionTecnica?: string | null;
  condicionesAdicionales?: string | null;
  plazoEntregaDias?: number | null;
  observacionesInternas?: string | null;
  notas?: string | null;
  gastosAdminPct?: number;
  ivaPct?: number;
  descuentoPct?: number;
  validezDias?: number;
  fechaEmision?: string | Date;
  lineas?: LineaEntrada[];
  /** Solicitante y documento de solicitud (EP-01 0.1). */
  solicitud?: DatosSolicitud;
  /** Oportunidad del CRM desde la que se cotiza (EP-00 0.3). */
  oportunidadId?: string | null;
  /** Tipo de cliente de ESTA cotización (reunión 2): un mismo cliente puede venir como Ejército o particular. */
  tipoClienteCodigo?: string | null;
  /** Centro de costo de la sucursal que emite (reunión 2). */
  centroCostoEmisorId?: string | null;
  /** OT con costo (se factura) o sin costo (valorización estadística), desde el inicio (reunión 1). */
  conCobro?: boolean;
  /** Muestras de la cotización (reunión 5). `undefined` = no se tocan. */
  muestras?: MuestraEntrada[];
  /** cotizacion | precotizacion (reunión 10). Solo al crear. */
  tipoDocumento?: "cotizacion" | "precotizacion";
  /** Proyecto del cliente (quinto envío IDIC, lote 3). `undefined` = no se toca; null = sin proyecto. */
  proyectoId?: string | null;
}

export interface AceptacionEntrada {
  /** Monto de la orden de compra, para compararlo con el total cotizado (EP-00 4.2). */
  montoOc?: number;
  /** Discrepancia registrada cuando la O/C difiere de la cotización. */
  discrepancia?: string;
  /** Adjunto ya subido (POST /cotizaciones/:id/adjuntos, clase «aceptacion»). */
  adjuntoId?: string;
  tipo?: string;
  numero?: string;
  fecha?: string | Date;
  adjunto?: string;
  conCobro?: boolean;
  /** Laboratorio responsable de la OT que se genera (si no se puede deducir, es obligatorio). */
  unidadPrincipalId?: string;
}

@Injectable()
export class CotizacionService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CotizacionService.name);
  private temporizador?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly labs: LaboratorioOtService,
  ) {}

  // --------------------------------------------------------------------------
  // Vencimiento: Abierta (o 'enviada' histórica) fuera de validez → 'expirada'
  // (etiqueta «Vencida»). Lo hace el SISTEMA, no el usuario: por eso no pasa por
  // el mapa de transiciones de common/estados.ts (que no permite abierta →
  // expirada a mano). Se ejecuta al consultar (listar/detalle) y cada hora.
  // --------------------------------------------------------------------------

  onModuleInit() {
    if (process.env.NODE_ENV === "test" || !(INTERVALO_VENCIMIENTO_MS > 0)) return;
    this.temporizador = setInterval(() => void this.vencerFueraDeValidez().catch(() => undefined), INTERVALO_VENCIMIENTO_MS);
    this.temporizador.unref?.();
    void this.vencerFueraDeValidez().catch(() => undefined);
  }

  onModuleDestroy() {
    if (this.temporizador) clearInterval(this.temporizador);
  }

  /**
   * Pasa a 'expirada' las cotizaciones Abiertas/enviadas cuya validez
   * (valida_hasta, inclusive; o expira_at en las históricas) terminó según la
   * fecha de Chile. Deja traza en audit_log. Devuelve las cotizaciones vencidas.
   */
  async vencerFueraDeValidez(tenantId?: string | null, id?: string): Promise<{ id: string; codigo: string; tenant_id: string }[]> {
    let vencidas: { id: string; codigo: string; tenant_id: string }[] = [];
    try {
      vencidas = await this.prisma.$queryRawUnsafe(
        `UPDATE cotizacion c
            SET estado = 'expirada', vencida_at = now(), updated_at = now()
          WHERE c.estado IN ('abierta', 'enviada')
            AND COALESCE(c.valida_hasta, c.expira_at) < (now() AT TIME ZONE '${ZONA_IDIC}')::date
            AND ($1::uuid IS NULL OR c.tenant_id = $1::uuid)
            AND ($2::uuid IS NULL OR c.id = $2::uuid)
        RETURNING c.id, c.codigo, c.tenant_id`,
        tenantId ?? null,
        id ?? null,
      );
    } catch (e: any) {
      // BD sin align_comercial_usuarios.sql (falta vencida_at): no se cae la consulta.
      this.log.warn(`vencimiento de cotizaciones omitido: ${e?.message?.split("\n")[0]}`);
      return [];
    }
    if (vencidas.length) {
      this.log.log(`${vencidas.length} cotización(es) pasaron a Vencida: ${vencidas.map((v) => v.codigo).join(", ")}`);
      try {
        await this.prisma.$executeRawUnsafe(
          `INSERT INTO audit_log (tenant_id, username, accion, entidad_tipo, entidad_id, entidad_codigo, motivo, metadata)
           SELECT x.tenant_id, 'sistema', 'vencer', 'cotizaciones', x.id, x.codigo,
                  'Fuera de validez (IT DCO-PG01-P01-IT02)', jsonb_build_object('estado', 'expirada')
             FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, codigo text, tenant_id uuid)`,
          JSON.stringify(vencidas),
        );
      } catch (e: any) {
        this.log.warn(`no se pudo registrar el vencimiento en audit_log: ${e?.message?.split("\n")[0]}`);
      }
    }
    await this.anularVencidas(tenantId ?? null, id ?? null);
    return vencidas;
  }

  /**
   * Reunión 2 · «definir qué pasa con las vencidas (se planteó anularlas)»: si el
   * parámetro `cotizacion_vencidas.anular_dias` es mayor que 0, la Vencida sin OT
   * pasa sola a Anulada esos días después de su vencimiento. Con 0 (por defecto)
   * no se anula nada: la decisión es del IDIC.
   */
  private async anularVencidas(tenantId: string | null, id: string | null) {
    try {
      const anuladas = await this.prisma.$queryRawUnsafe<{ id: string; codigo: string; tenant_id: string; dias: string }[]>(
        `UPDATE cotizacion c
            SET estado = 'anulada', anulada_at = now(), updated_at = now(),
                anulacion_motivo = 'Anulada por el sistema: vencida hace más de ' || ps.valor || ' días (Parámetros › cotizacion_vencidas).'
           FROM parametro_sistema ps
          WHERE ps.tenant_id = c.tenant_id AND ps.categoria = 'cotizacion_vencidas' AND ps.codigo = 'anular_dias' AND ps.activo
            AND ps.valor ~ '^[0-9]{1,4}$' AND ps.valor::int > 0
            AND c.estado = 'expirada'
            AND COALESCE(c.valida_hasta, c.expira_at) + ps.valor::int < (now() AT TIME ZONE '${ZONA_IDIC}')::date
            AND NOT EXISTS (SELECT 1 FROM orden_trabajo o WHERE o.cotizacion_id = c.id)
            AND ($1::uuid IS NULL OR c.tenant_id = $1::uuid)
            AND ($2::uuid IS NULL OR c.id = $2::uuid)
        RETURNING c.id, c.codigo, c.tenant_id, ps.valor AS dias`,
        tenantId,
        id,
      );
      for (const a of anuladas)
        await this.hito(a.tenant_id, a.id, "anulada", undefined, `Anulada por el sistema: vencida hace más de ${a.dias} días.`, { estadoAnterior: "expirada", automatica: true });
    } catch (e: any) {
      this.log.warn(`anulación de vencidas omitida: ${e?.message?.split("\n")[0]}`);
    }
  }

  /**
   * Lista paginada con búsqueda y filtros en el servidor (antes: las 50 más
   * recientes, filtradas en el navegador). Devuelve `{ data, meta, conteos }`;
   * `conteos` = nº por estado con la búsqueda aplicada (para los chips).
   *   q        · N° de cotización, cliente (razón social) o referencia
   *   estado   · estado exacto (también `expirada` = Vencida), o `historico` (borrador/enviada/rechazada)
   *   sinOt    · 1 = aceptadas a las que aún no se les generó OT
   *   porVencer· 1 = abiertas que vencen en los próximos 7 días (fecha de Chile)
   */
  async listar(tenantId?: string, f: { q?: string; search?: string; estado?: string; sinOt?: string; porVencer?: string; firma?: string; enviada?: string; tipoDocumento?: string; proyectoId?: string; page?: string; limit?: string } = {}, unidadesLectura: string[] | null = null) {
    await this.vencerFueraDeValidez(tenantId ?? null);
    const { page, limit, skip } = paginacion(f.page, f.limit);
    const base: Prisma.CotizacionWhereInput = tenantId ? { tenantId } : {};
    const and: Prisma.CotizacionWhereInput[] = [base];
    const texto = (f.q ?? f.search ?? "").trim();
    if (texto) {
      const c = { contains: texto, mode: "insensitive" as const };
      and.push({ OR: [{ codigo: c }, { referencia: c }, { cliente: { razonSocial: c } }] });
    }
    // VD-01: lectura limitada a las cotizaciones con trabajo de las unidades del usuario.
    if (unidadesLectura) {
      const ids: { id: string }[] = await this.prisma.$queryRawUnsafe(SQL_COTIZACIONES_DE_UNIDADES, tenantId ?? null, unidadesLectura);
      and.push({ id: { in: ids.map((x) => x.id) } });
    }
    const conBusqueda: Prisma.CotizacionWhereInput = { AND: [...and] };

    if (f.estado === "historico") and.push({ estado: { notIn: [...ESTADOS_VIGENTES] } });
    else if (f.estado) and.push({ estado: f.estado });
    if (f.sinOt === "1") {
      const conOt = await this.prisma.ordenTrabajo.findMany({
        where: { cotizacionId: { not: null }, ...(tenantId ? { tenantId } : {}) },
        select: { cotizacionId: true },
      });
      // Reunión 1: las marcadas como excepción (con motivo) no cuentan como «aceptadas sin OT».
      const excepciones: { id: string }[] = await this.prisma
        .$queryRawUnsafe<{ id: string }[]>(`SELECT id::text AS id FROM cotizacion WHERE ($1::uuid IS NULL OR tenant_id = $1::uuid) AND sin_ot_motivo IS NOT NULL`, tenantId ?? null)
        .catch(() => []);
      and.push({ estado: "aceptada", id: { notIn: [...conOt.map((o) => o.cotizacionId as string), ...excepciones.map((x) => x.id)] } });
    }
    // Reunión 10: pre-cotizaciones (valores referenciales) o solo cotizaciones formales.
    const precots: { id: string }[] = await this.prisma
      .$queryRawUnsafe<{ id: string }[]>(`SELECT id::text AS id FROM cotizacion WHERE ($1::uuid IS NULL OR tenant_id = $1::uuid) AND tipo_documento = 'precotizacion'`, tenantId ?? null)
      .catch(() => []);
    if (f.tipoDocumento === "precotizacion") and.push({ id: { in: precots.map((x) => x.id) } });
    else if (f.tipoDocumento === "cotizacion" && precots.length) and.push({ id: { notIn: precots.map((x) => x.id) } });
    if (f.porVencer === "1") and.push(filtroPorVencer());
    // Lote 3: cotizaciones de un proyecto (enlace «Ver cotizaciones» del mantenedor de proyectos).
    if (f.proyectoId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(f.proyectoId)) throw new BadRequestException("proyectoId no es válido.");
      and.push({ id: { in: await cotizacionesDelProyecto(this.prisma, tenantId ?? null, f.proyectoId) } });
    }
    // Circuito de firma y envío (columnas fuera del modelo Prisma): ?firma=revision|pendiente|firmada|devuelta|sin_firma, ?enviada=0|1.
    if (f.firma || f.enviada) {
      const ids: { id: string }[] = await this.prisma.$queryRawUnsafe(
        `SELECT id FROM cotizacion
          WHERE ($1::uuid IS NULL OR tenant_id = $1::uuid)
            AND ($2::text IS NULL OR ($2 = 'sin_firma' AND firma_estado IS NULL AND circuito = 'r1') OR firma_estado = $2)
            AND ($3::text IS NULL OR ($3 = '1') = (enviada_at IS NOT NULL))`,
        tenantId ?? null,
        f.firma && ["revision", "pendiente", "firmada", "devuelta", "sin_firma"].includes(f.firma) ? f.firma : null,
        f.enviada === "1" || f.enviada === "0" ? f.enviada : null,
      );
      and.push({ id: { in: ids.map((x) => x.id) } });
    }
    const where: Prisma.CotizacionWhereInput = { AND: and };
    // Chip «En firma» (recorrido 30, fallo 47): abiertas con la firma del Jefe DCO pendiente.
    const enFirma: { id: string }[] = await this.prisma.$queryRawUnsafe(
      `SELECT id FROM cotizacion WHERE ($1::uuid IS NULL OR tenant_id = $1::uuid) AND estado IN ('abierta', 'aceptada') AND firma_estado = 'pendiente'`,
      tenantId ?? null,
    );

    const [cots, total, porEstado, nPorVencer, nEnFirma] = await Promise.all([
      this.prisma.cotizacion.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: { cliente: true, lineas: true },
      }),
      this.prisma.cotizacion.count({ where }),
      this.prisma.cotizacion.groupBy({ by: ["estado"], where: conBusqueda, _count: { _all: true } }),
      this.prisma.cotizacion.count({ where: { AND: [conBusqueda, filtroPorVencer()] } }),
      enFirma.length ? this.prisma.cotizacion.count({ where: { AND: [conBusqueda, { id: { in: enFirma.map((x) => x.id) } }] } }) : Promise.resolve(0),
    ]);
    // OT generada por cada cotización (sin relación Prisma): una sola consulta.
    const ids = cots.map((c) => c.id);
    const ots = ids.length
      ? await this.prisma.ordenTrabajo.findMany({
          where: { cotizacionId: { in: ids }, ...(tenantId ? { tenantId } : {}) },
          select: {
            id: true, codigo: true, cotizacionId: true, estado: true, opiPendiente: true, conCobro: true, origenTrabajo: true,
            unidad: { select: { id: true, codigo: true, nombre: true } },
          },
        })
      : [];
    const porCot = new Map(ots.map((o) => [o.cotizacionId, o]));
    const circuito = await estadoCircuitoDe(this.prisma, ids);
    const extras = await leerExtras(this.prisma, ids);
    const proyectos = await leerProyectosDeCotizaciones(this.prisma, ids);
    const conteos: Record<string, number> = {};
    for (const g of porEstado) conteos[g.estado] = g._count._all;
    // No es un estado: el chip «Por vencer (7 días)» de la lista.
    conteos.porVencer = nPorVencer;
    conteos.enFirma = nEnFirma;
    // COM-12: chip «En revisión» (revisión del Jefe de Ventas pendiente).
    const enRev: { id: string }[] = await this.prisma.$queryRawUnsafe(
      `SELECT id FROM cotizacion WHERE ($1::uuid IS NULL OR tenant_id = $1::uuid) AND estado IN ('abierta', 'aceptada') AND firma_estado = 'revision'`,
      tenantId ?? null,
    );
    conteos.enRevision = enRev.length ? await this.prisma.cotizacion.count({ where: { AND: [conBusqueda, { id: { in: enRev.map((x) => x.id) } }] } }) : 0;
    conteos.precotizaciones = precots.length ? await this.prisma.cotizacion.count({ where: { AND: [conBusqueda, { id: { in: precots.map((x) => x.id) } }] } }) : 0;
    return {
      data: cots.map((c) => ({
        ...c,
        ...(circuito.get(c.id) ?? {}),
        ...(extras.get(c.id) ?? EXTRAS_VACIOS),
        proyectoId: proyectos.get(c.id)?.proyectoId ?? null,
        proyecto: proyectos.get(c.id)?.proyecto ?? null,
        ot: porCot.get(c.id) ?? null,
      })),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      conteos,
    };
  }

  async detalle(id: string, tenantId?: string) {
    await this.vencerFueraDeValidez(tenantId ?? null, id);
    const cot = await this.prisma.cotizacion.findFirst({
      where: { id, ...(tenantId ? { tenantId } : {}) },
      include: {
        cliente: true,
        lineas: { orderBy: { orden: "asc" } },
        ejecutivo: { select: { id: true, nombreCompleto: true, username: true } },
      },
    });
    if (!cot) throw new NotFoundException();
    // OT generada (si la hay): la cotización no tiene relación Prisma hacia la OT.
    const ot = await this.prisma.ordenTrabajo.findFirst({
      where: { cotizacionId: id, tenantId: cot.tenantId },
      select: { id: true, codigo: true, estado: true, opiPendiente: true, conCobro: true, origenTrabajo: true },
    });
    const circuito = (await estadoCircuitoDe(this.prisma, [id])).get(id);
    const solicitud = await leerDatosSolicitud(this.prisma, id).catch(() => null);
    const adjuntos = await listarAdjuntos(this.prisma, cot.tenantId, "cotizacion", [id]).catch(() => []);
    // Frente S1: tipo de documento y versiones, emisor, excepción «sin OT» y muestras.
    const extras = (await leerExtras(this.prisma, [id])).get(id) ?? EXTRAS_VACIOS;
    const muestras = await leerMuestras(this.prisma, id);
    const muestraDe = await leerMuestraDeLineas(this.prisma, id);
    const lineas = cot.lineas.map((l) => ({ ...l, muestraN: muestraDe.get(l.id) ?? null }));
    // COM-02: reaperturas (versiones) de la cotización, la última primero.
    const reaperturas = await this.reaperturas(id).catch(() => []);
    // Lote 3: proyecto del cliente.
    const proy = (await leerProyectosDeCotizaciones(this.prisma, [id])).get(id);
    return { ...cot, lineas, ...(circuito ?? {}), ...extras, muestras, ot, solicitud, adjuntos, reaperturas, proyectoId: proy?.proyectoId ?? null, proyecto: proy?.proyecto ?? null };
  }

  // --------------------------------------------------------------------------
  // Configuración del formulario (combos + centros de costo agrupados)
  // --------------------------------------------------------------------------

  /** Valores de un combo de parámetros de negocio (solo activos por defecto). */
  private async parametros(tenantId: string, categoria: string, soloActivos = true) {
    return this.prisma.parametroSistema.findMany({
      where: { tenantId, categoria, ...(soloActivos ? { activo: true } : {}) },
      orderBy: { orden: "asc" },
      select: { codigo: true, etiqueta: true, valor: true, activo: true },
    });
  }

  private async numeroParametro(tenantId: string, codigo: string, def: number): Promise<number> {
    const p = await this.prisma.parametroSistema.findFirst({
      where: { tenantId, categoria: "validez_cotizacion", codigo, activo: true },
      select: { valor: true },
    });
    const n = Number(p?.valor);
    return Number.isFinite(n) && n > 0 ? n : def;
  }

  async config(tenantId?: string) {
    const t = tenantId ?? DEV_TENANT;
    const cats = ["tipo_cliente", "forma_pago", "formato_cotizacion", "moneda", "medio_envio", "aceptacion_tipo", "estado_cotizacion", "origen_trabajo"];
    const parametros: Record<string, any[]> = {};
    for (const c of cats) parametros[c] = await this.parametros(t, c, c !== "estado_cotizacion");

    const centros = await this.prisma.centroCosto.findMany({
      where: { tenantId: t, activo: true, deletedAt: null },
      orderBy: [{ tipo: "asc" }, { codigo: "asc" }],
    });
    return {
      parametros,
      // EP-05 0.2: unidades de reposición que se suman al lote del LRB (parámetro cotizacion_lrb.reposicion).
      reposicionLrb: entero((await valoresCategoria(this.prisma, t, "cotizacion_lrb")).reposicion, 4, 0, 50),
      centrosCosto: centros.map((c) => ({
        id: c.id,
        codigo: c.codigo,
        nombre: c.nombre,
        tipo: c.tipo ?? "laboratorio",
        grupo: grupoCentroCosto(c.tipo),
        laboratorio: c.laboratorio,
        condicionesBase: c.condicionesBase,
        validezParticularDias: c.validezParticularDias,
      })),
      validez: {
        particularDias: await this.numeroParametro(t, "particular_dias", DIAS_PARTICULAR_DEF),
        ejercitoMesesOctDic: await this.numeroParametro(t, "ejercito_meses_oct_dic", MESES_EJERCITO_OCT_DIC_DEF),
      },
      condicionesMax: CONDICIONES_MAX,
      // Reunión 2/3: el comprobante de aceptación es obligatorio (parámetro aceptacion_comprobante.exige).
      aceptacion: { exigeComprobante: sino((await valoresCategoria(this.prisma, t, "aceptacion_comprobante")).exige, true) },
      // Quinto envío: adjuntos de la cotización (correos, fotos, E.T.) y su tope (parámetro cotizacion_adjuntos.max_mb).
      adjuntos: { maxMb: await this.maxMbAdjuntos(t), extensiones: EXTENSIONES_AMPLIADAS, clases: [...CLASES_ADJUNTO_COTIZACION] },
      // Circuito de la cotización (V°B°, firma): la UI decide qué botones ofrece.
      circuito: await leerConfigCircuito(this.prisma, t),
    };
  }

  /**
   * Validez automática (IT DCO-PG01-P01-IT02) para un cliente y centro de costo.
   * Lee la regla del tipo de cliente (parametro_sistema.valor) y la validez
   * propia del laboratorio (centro_costo.validez_particular_dias).
   */
  async calcularValidezPara(
    tenantId: string,
    clienteId: string,
    centroCostoId?: string | null,
    fechaEmision?: string | Date,
    tipoElegido?: string | null,
  ): Promise<ResultadoValidez & { tipoClienteCodigo: string | null; reglaPrecio: ReglaValidez }> {
    const cliente = await this.prisma.cliente.findFirst({
      where: { id: clienteId, tenantId },
      select: { tipo: true },
    });
    if (!cliente) throw new BadRequestException("clienteId no existe o no pertenece al tenant");
    // Reunión 2: el tipo de cliente se elige en cada cotización (por defecto, el de la ficha).
    const tipo = tipoElegido || cliente.tipo || null;
    const param = tipo
      ? await this.prisma.parametroSistema.findFirst({
          where: { tenantId, categoria: "tipo_cliente", codigo: tipo },
          select: { valor: true, etiqueta: true },
        })
      : null;
    let diasLab: number | null = null;
    if (centroCostoId) {
      const cc = await this.prisma.centroCosto.findFirst({
        where: { id: centroCostoId, tenantId },
        select: { validezParticularDias: true },
      });
      if (!cc) throw new BadRequestException("centroCostoId no existe o no pertenece al tenant");
      diasLab = cc.validezParticularDias ?? null;
    }
    // El PRECIO (Ejército a costo directo, particular con recargo) sigue la regla del parámetro
    // tipo_cliente; la VALIDEZ se configura aparte por tipo de cliente y laboratorio (validez-config.ts).
    const base = reglaDeTipoCliente(tipo, param?.valor);
    const conf = resolverReglaValidez(await leerReglasValidez(this.prisma, tenantId), { tipoCliente: tipo, centroCostoId: centroCostoId ?? null, base });
    const r = calcularValidez({
      fechaEmision: fechaEmision ?? new Date(),
      regla: conf.regla,
      diasParticular: await this.numeroParametro(tenantId, "particular_dias", DIAS_PARTICULAR_DEF),
      diasParticularLab: conf.dias ?? diasLab,
      mesesEjercitoOctDic: conf.meses ?? (await this.numeroParametro(tenantId, "ejercito_meses_oct_dic", MESES_EJERCITO_OCT_DIC_DEF)),
    });
    const origen = textoOrigenRegla(conf.origen);
    if (origen && conf.origen !== "laboratorio") {
      const etiqueta = param?.etiqueta ?? tipo ?? "";
      const texto = r.explicacion.replace(/^(Ejército|Particular):/, `${etiqueta}:`).replace(" (validez propia del laboratorio)", "").replace(/\.$/, "");
      r.explicacion = `${texto} (${origen}).`;
    }
    // Checklist Comercial SVT 30 (IDIC 24-11-2026): FF.AA., de Orden y Gendarmería pagan el precio institucional.
    const cfgPrecio = await leerConfigCircuito(this.prisma, tenantId);
    return { ...r, tipoClienteCodigo: tipo, reglaPrecio: reglaPrecioDe(tipo, base, cfgPrecio.tiposPrecioInstitucional) };
  }

  // --------------------------------------------------------------------------
  // Líneas: ensayo del catálogo (código EN) valorizado por su ficha
  // --------------------------------------------------------------------------

  /**
   * Resuelve las líneas: las que traen `catEnsayoId` toman código, descripción y
   * PRECIO: el de la lista de precios vigente a la fecha de emisión si el ensayo
   * está en ella (neto para un particular; para el Ejército según el parámetro
   * `precio_ejercito`) y, si no, la ficha (cat_ensayo.precio). El precio
   * conserva la moneda de su lista (frente f6, precioParaCotizacion): en USD,
   * un precio en CLP se convierte con el dólar congelado de la cotización; en
   * CLP, un precio de una lista en USD bloquea la línea. Las líneas libres
   * (HH/HM/viático…) se siguen aceptando por compatibilidad.
   *
   * Contrato 4.1.3: si el cliente tiene una lista de precios PROPIA vigente,
   * sus precios mandan sobre la lista general; después se aplica su descuento
   * especial (%). Cada línea guarda de dónde salió su precio (`precioOrigen`).
   */
  private async resolverLineas(
    tenantId: string,
    lineas: LineaEntrada[],
    moneda: string,
    dolar: number | null,
    existentes: Existentes | undefined,
    ctx: { regla: ReglaValidez; fecha: string; clienteId: string; origenes?: Map<string, string | null>; dolarObservado?: number | null; dolarObservadoFecha?: string | null },
  ) {
    const ids = lineas.map((l) => l.catEnsayoId).filter((x): x is string => Boolean(x));
    const ensayos = ids.length
      ? await this.prisma.catEnsayo.findMany({
          where: { id: { in: ids }, tenantId, deletedAt: null },
          select: { id: true, codigo: true, nombre: true, precio: true },
        })
      : [];
    const porId = new Map(ensayos.map((e) => [e.id, e]));
    const lista = await itemsListaVigente(this.prisma, tenantId, [...porId.keys()], ctx.fecha, { preferir: moneda });
    const cfg = ids.length ? await leerConfigCircuito(this.prisma, tenantId) : null;
    const cond = ids.length ? await leerCondicionesCliente(this.prisma, tenantId, ctx.clienteId, ctx.fecha) : null;
    const listaCliente = cond?.lista?.vigente
      ? await itemsListaVigente(this.prisma, tenantId, [...porId.keys()], ctx.fecha, { preferir: moneda, listaId: cond.lista.id })
      : new Map();

    return lineas.map((l, i) => {
      let descripcion = l.descripcion;
      let ensayoCodigo = l.ensayoCodigo;
      let precioFicha: number | null = null;
      let fuente: string | undefined;
      let origen: string | null = null;
      let conversion: { precioUsd: number; tipoCambio: number } | null = null;
      if (l.catEnsayoId) {
        const e = porId.get(l.catEnsayoId);
        if (!e) throw new BadRequestException(`Línea ${i + 1}: el ensayo ${l.catEnsayoId} no existe en el catálogo.`);
        ensayoCodigo = e.codigo;
        descripcion = descripcion || `${e.codigo} · ${e.nombre}`;
        const elegido = elegirPrecioCliente(listaCliente.get(e.id), lista.get(e.id), e.precio != null ? Number(e.precio) : null, ctx.regla, cfg!.precioEjercito, cond?.descuentoPct);
        origen = textoOrigenPrecio(elegido);
        if (elegido?.origen === "lista") fuente = `la lista de precios vigente (${elegido.lista!.nombre}, ${elegido.lista!.itemCodigo}, ${elegido.moneda})`;
        if (elegido?.origen === "lista_cliente") fuente = `la lista propia del cliente (${elegido.lista!.nombre}, ${elegido.lista!.itemCodigo}, ${elegido.moneda})`;
        if (elegido?.descuentoPct) fuente = `${fuente ?? "su ficha de costos"} con el descuento especial del cliente`;
        if (elegido) {
          const conv = precioParaCotizacion(elegido, moneda, dolar, e.codigo, { dolarObservado: ctx.dolarObservado });
          if (conv.error !== undefined) {
            // Una línea ya cotizada que conserva su precio no se bloquea (precio-ficha.ts).
            const previo = existentes?.ensayos.get(e.id);
            const conserva = previo != null && (l.precioUnitario == null || Math.abs(Number(l.precioUnitario) - previo) < 0.005);
            if (!conserva) throw new BadRequestException(`Línea ${i + 1}: ${conv.error}`);
          } else {
            precioFicha = conv.precio > 0 ? conv.precio : null;
            // COM-38: precio en USD convertido con el dólar observado: queda en la línea.
            if (conv.conversion) {
              conversion = conv.conversion;
              origen = `${origen ?? "Precio en USD"} · ${textoConversionUsd(conv.conversion, ctx.dolarObservadoFecha)}`;
            }
          }
        }
      }
      // EP-00 2.2 (BL-149): el ensayo se valoriza con la lista vigente o su ficha; sin ensayo, solo gastos tipificados.
      const r = precioDeLinea({ ...l, ensayoCodigo, descripcion }, precioFicha, i + 1, existentes, fuente);
      if (r.error !== undefined) throw new BadRequestException(r.error);
      const precio = r.precio;
      const cantidad = l.cantidad ?? 1;
      // Línea ya cotizada que conserva un precio distinto del actual: conserva también su origen.
      if (l.catEnsayoId && (precioFicha == null || Math.abs(precio - precioFicha) >= 0.005) && existentes?.ensayos.has(l.catEnsayoId))
        origen = ctx.origenes?.get(l.catEnsayoId) ?? "Precio ya cotizado (se conserva)";
      // Ensayo sin precio en lista ni ficha: el precio manual guarda su motivo como origen (también al cambiarlo).
      if (r.manual) origen = `Precio manual (sin precio en lista ni ficha): ${l.motivoPrecioManual!.trim()}`;
      // La conversión solo vale si la línea quedó con el precio convertido.
      const usd = conversion && precioFicha != null && Math.abs(Number(r.precio) - precioFicha) < 0.005 ? conversion : null;
      return {
        tipo: l.catEnsayoId ? "producto" : l.tipo ?? "producto",
        descripcion: descripcion ?? null,
        categoria: l.categoria ?? null,
        cantidad,
        diasOHoras: l.diasOHoras ?? null,
        precioUnitario: Number(precio),
        descuentoPct: 0,
        // Frente f6: CLP sin decimales, USD a 2 decimales.
        subtotal: redondearMoneda(cantidad * Number(precio), moneda),
        tramo: l.tramo ?? null,
        orden: i + 1,
        catEnsayoId: l.catEnsayoId ?? null,
        ensayoCodigo: ensayoCodigo ?? null,
        // B-045: datos del instrumento (Metrología); vacío = sin dato.
        instrumento: l.instrumento?.trim() || null,
        instrumentoMarca: l.instrumentoMarca?.trim() || null,
        instrumentoModelo: l.instrumentoModelo?.trim() || null,
        instrumentoRango: l.instrumentoRango?.trim() || null,
        instrumentoPuntos: l.instrumentoPuntos?.trim() || null,
        instrumentoSentido: l.instrumentoSentido ?? null,
        precioOrigen: l.catEnsayoId ? origen?.slice(0, 300) ?? null : null,
        precioUsd: usd ? usd.precioUsd : null,
        tipoCambio: usd ? usd.tipoCambio : null,
        manual: r.manual === true,
      };
    });
  }

  /**
   * Precio de cada ensayo para un cliente (vista previa del formulario de la
   * cotización; misma regla que al guardar). GET /cotizaciones/precios-ensayo.
   */
  async preciosEnsayo(tenantId: string, clienteId: string, catEnsayoIds: string[], fecha?: string, monedaCot?: string, tipoCliente?: string | null, dolarObservado?: number | null) {
    const moneda = monedaDe(monedaCot);
    const fechaEmision = isoFecha(soloFecha(fecha ?? hoyEnChile()));
    const validez = await this.calcularValidezPara(tenantId, clienteId, null, fechaEmision, tipoCliente || null);
    const ensayos = catEnsayoIds.length
      ? await this.prisma.catEnsayo.findMany({ where: { id: { in: catEnsayoIds }, tenantId, deletedAt: null }, select: { id: true, codigo: true, precio: true } })
      : [];
    const ids = ensayos.map((e) => e.id);
    const lista = await itemsListaVigente(this.prisma, tenantId, ids, fechaEmision, { preferir: moneda });
    const cfg = await leerConfigCircuito(this.prisma, tenantId);
    // Contrato 4.1.3: lista propia del cliente (si está vigente) y descuento especial.
    const cond = await leerCondicionesCliente(this.prisma, tenantId, clienteId, fechaEmision);
    const listaCliente = cond.lista?.vigente ? await itemsListaVigente(this.prisma, tenantId, ids, fechaEmision, { preferir: moneda, listaId: cond.lista.id }) : new Map();
    return {
      regla: validez.reglaPrecio,
      tipoCliente: validez.tipoClienteCodigo,
      fecha: fechaEmision,
      moneda,
      precioEjercito: cfg.precioEjercito,
      condicionesCliente: cond,
      precios: Object.fromEntries(
        ensayos.map((e) => {
          const p = elegirPrecioCliente(listaCliente.get(e.id), lista.get(e.id), e.precio != null ? Number(e.precio) : null, validez.reglaPrecio, cfg.precioEjercito, cond.descuentoPct);
          // Frente f6: el precio va en la moneda de su lista; `bloqueo` = no se puede cotizar en la moneda pedida.
          // COM-38: con el dólar observado se convierte (conversion = precio en USD y tipo de cambio); sin él, se pide.
          const conv = p && p.moneda === "USD" && moneda === "CLP" ? precioParaCotizacion(p, moneda, null, e.codigo, { dolarObservado }) : null;
          const bloqueo = conv?.error ?? null;
          const conversion = conv && conv.error === undefined ? { ...conv.conversion!, precioClp: conv.precio } : null;
          return [
            e.id,
            p
              ? { precio: p.precio, moneda: p.moneda, origen: p.origen, columna: p.columna ?? null, lista: p.lista ?? null, bloqueo, conversion, texto: textoOrigenPrecio(p), descuentoPct: p.descuentoPct ?? null, precioSinDescuento: p.precioSinDescuento ?? null }
              : { precio: null, moneda: null, origen: null, columna: null, lista: null, bloqueo: null, conversion: null, texto: null, descuentoPct: null, precioSinDescuento: null },
          ];
        }),
      ),
    };
  }

  /**
   * Condiciones especiales del cliente para el formulario de la cotización
   * (contrato 4.1.3): lista propia y su vigencia, descuento, condiciones de
   * texto y forma de pago habitual. GET /cotizaciones/condiciones-cliente.
   */
  async condicionesCliente(tenantId: string, clienteId: string, fecha?: string) {
    const cli = await this.prisma.cliente.findFirst({ where: { id: clienteId, tenantId, deletedAt: null }, select: { id: true } });
    if (!cli) throw new NotFoundException("Cliente no encontrado.");
    return leerCondicionesCliente(this.prisma, tenantId, clienteId, isoFecha(soloFecha(fecha ?? hoyEnChile())));
  }

  /**
   * Totales (réplica de SIS_COMERCIAL, ADM/imprimir.php:300-338, IVA EXENTO):
   *   total = SUMA(líneas) [+ gastos admin si se piden] [+ IVA si se pide].
   * R1: la cotización ya NO tiene descuento (descuento = 0 siempre).
   */
  private totales(lineas: { subtotal: number }[], gastosAdminPct = 0, ivaPct = 0, moneda: string = "CLP") {
    // Frente f6: cada importe redondeado a su moneda (CLP sin decimales, USD a 2).
    const r = (v: number) => redondearMoneda(v, moneda);
    const subtotal = r(lineas.reduce((a, l) => a + l.subtotal, 0));
    const gastosAdminMonto = r(subtotal * (gastosAdminPct / 100));
    const neto = r(subtotal + gastosAdminMonto);
    const ivaMonto = r(neto * (ivaPct / 100));
    return {
      subtotal,
      descuentoPct: 0,
      descuentoMonto: 0,
      gastosAdminPct,
      gastosAdminMonto,
      neto,
      ivaPct,
      ivaMonto,
      total: r(neto + ivaMonto),
    };
  }

  private validarCondiciones(texto?: string | null) {
    if (texto && texto.length > CONDICIONES_MAX)
      throw new BadRequestException(`Condiciones adicionales: máximo ${CONDICIONES_MAX.toLocaleString("es-CL")} caracteres (tiene ${texto.length.toLocaleString("es-CL")}).`);
  }

  /** Reunión 2: el Jefe DCO bloquea a los clientes con facturas impagas; no se les cotiza ni se acepta. */
  private async exigirClienteNoBloqueado(tenantId: string, clienteId: string, accion: "cotizar" | "aceptar") {
    // COM-05: la mora se calcula al consultar (aviso 30 · bloqueo 60 · CDE 90): bloquea o levanta el bloqueo automático.
    const m = await aplicarMora(this.prisma, tenantId, clienteId);
    if (m?.bloqueado && m.bloqueo_origen === "mora") throw new ConflictException(mensajeClienteBloqueado(m.razon_social, m.motivo_bloqueo));
    const c = await this.prisma.cliente.findFirst({ where: { id: clienteId, tenantId }, select: { razonSocial: true, bloqueado: true, motivoBloqueo: true } });
    const motivo = motivoClienteBloqueado(c, accion);
    if (motivo) throw new ConflictException(motivo);
  }

  /**
   * Tipo de cliente elegido en la cotización (reunión 2). Vacío = el de la ficha.
   * Debe estar vigente en la lista, salvo que sea el mismo que ya tiene la ficha.
   */
  private async tipoClienteElegido(tenantId: string, clienteId: string, codigo: string | null | undefined): Promise<string | null> {
    if (!codigo) return null;
    const cli = await this.prisma.cliente.findFirst({ where: { id: clienteId, tenantId }, select: { tipo: true } });
    const lista = await this.parametros(tenantId, "tipo_cliente", false);
    const r = validarTipoCliente(codigo, lista, cli?.tipo ?? null);
    if (!r.ok) throw new BadRequestException(r.mensaje);
    return codigo;
  }

  /** El centro de costo emisor (sucursal) debe existir en el tenant. */
  private async exigirCentroCosto(tenantId: string, id: string | null | undefined) {
    if (!id) return;
    const cc = await this.prisma.centroCosto.findFirst({ where: { id, tenantId, deletedAt: null }, select: { id: true } });
    if (!cc) throw new BadRequestException("El centro de costo emisor no existe.");
  }

  /** Líneas de una pre-cotización: valores referenciales (descripción y monto), sin ensayo. */
  private lineasReferenciales(lineas: LineaEntrada[], moneda: string) {
    const e = erroresLineasPrecot(lineas as any);
    if (e.length) throw new BadRequestException(e.join(" "));
    return lineas.map((l, i) => {
      const cantidad = l.cantidad ?? 1;
      const precio = redondearMoneda(Number(l.precioUnitario), moneda);
      return {
        tipo: "referencial",
        descripcion: (l.descripcion ?? "").trim(),
        categoria: null,
        cantidad,
        diasOHoras: null,
        precioUnitario: precio,
        descuentoPct: 0,
        subtotal: redondearMoneda(cantidad * precio, moneda),
        tramo: null,
        orden: i + 1,
        catEnsayoId: null,
        ensayoCodigo: null,
        instrumento: null,
        instrumentoMarca: null,
        instrumentoModelo: null,
        instrumentoRango: null,
        instrumentoPuntos: null,
        instrumentoSentido: null,
        precioOrigen: "Valor referencial (pre-cotización)",
      };
    });
  }

  /**
   * Crea la cotización en estado **Abierta** con sus líneas, totales y la
   * validez automática calculada (y congelada) a la fecha de emisión.
   */
  async crear(data: CabeceraCotizacion & { clienteId: string; lineas: LineaEntrada[] }, tenantId?: string, usuarioId?: string) {
    const tenantIdFromJWT = tenantId ?? DEV_TENANT;
    const precot = data.tipoDocumento === TIPO_PRECOTIZACION;
    await this.exigirClienteNoBloqueado(tenantIdFromJWT, data.clienteId, "cotizar");
    this.validarCondiciones(data.condicionesAdicionales);
    if (data.medioEnvio) await exigirMedioEnvioActivo(this.prisma, tenantIdFromJWT, data.medioEnvio);
    await this.exigirCentroCosto(tenantIdFromJWT, data.centroCostoEmisorId);
    const moneda = data.moneda ?? "CLP";
    const dolar = moneda === "USD" ? Number(data.dolarValor) : null;
    if (moneda === "USD" && !(dolar && dolar > 0))
      throw new BadRequestException("Cotización en USD: indique el valor del dólar del día (dolarValor).");

    // «Hoy» es el de Chile (con new Date() a las 21:00 ya era mañana en UTC: D02-18).
    const fechaEmision = soloFecha(data.fechaEmision ?? hoyEnChile());
    const tipoElegido = await this.tipoClienteElegido(tenantIdFromJWT, data.clienteId, data.tipoClienteCodigo);
    const validez = await this.calcularValidezPara(tenantIdFromJWT, data.clienteId, data.centroCostoId, fechaEmision, tipoElegido);
    if (data.oportunidadId) await validarOportunidad(this.prisma, tenantIdFromJWT, data.clienteId, data.oportunidadId);
    // Lote 3: el proyecto tiene que ser del mismo cliente y estar activo.
    if (data.proyectoId) await exigirProyectoDelCliente(this.prisma, tenantIdFromJWT, data.clienteId, data.proyectoId);
    // COM-38: en pesos, el dólar observado del día convierte los ensayos con precio en USD.
    const dolarObs = moneda === "CLP" && Number(data.dolarObservado) > 0 ? Number(data.dolarObservado) : null;
    const dolarObsFecha = dolarObs ? isoFecha(soloFecha(data.dolarObservadoFecha ?? fechaEmision)) : null;

    // Reunión 5: muestras de la cotización (la pre-cotización no lleva muestras).
    if (precot && data.muestras?.length) throw new BadRequestException("La pre-cotización no lleva muestras: solo valores referenciales.");
    const nm = normalizarMuestras(data.muestras);
    if (nm.error) throw new BadRequestException(nm.error);
    let lineas: any[];
    let manuales: LineaManual[] = [];
    if (precot) lineas = this.lineasReferenciales(data.lineas, moneda);
    else {
      const em = validarLineasMuestras(data.lineas, nm.muestras.length);
      if (em) throw new BadRequestException(em);
      ({ lineas, manuales } = separarManuales(
        await this.resolverLineas(tenantIdFromJWT, data.lineas, moneda, dolar, undefined, {
          regla: validez.reglaPrecio,
          fecha: isoFecha(fechaEmision),
          clienteId: data.clienteId,
          dolarObservado: dolarObs,
          dolarObservadoFecha: dolarObsFecha,
        }),
      ));
    }
    const tot = this.totales(lineas, Number(data.gastosAdminPct ?? 0), Number(data.ivaPct ?? 0), moneda);
    // Ejecutivo = usuario autenticado, solo si existe (FK a usuario).
    const ejecutivo = usuarioId
      ? await this.prisma.usuario.findFirst({ where: { id: usuarioId }, select: { id: true } })
      : null;

    const crearCon = (db: any, codigo: string) =>
      db.cotizacion.create({
        data: {
          tenantId: tenantIdFromJWT,
          codigo,
          clienteId: data.clienteId,
          plantaId: data.plantaId,
          centroCostoId: data.centroCostoId ?? null,
          formato: data.formato,
          formaPago: data.formaPago ?? null,
          medioEnvio: data.medioEnvio ?? null,
          moneda,
          dolarValor: dolar,
          dolarFecha: moneda === "USD" ? soloFecha(data.dolarFecha ?? fechaEmision) : null,
          dolarObservado: dolarObs,
          dolarObservadoFecha: dolarObsFecha ? soloFecha(dolarObsFecha) : null,
          referencia: data.referencia ?? null,
          descripcionTecnica: data.descripcionTecnica ?? null,
          condicionesAdicionales: data.condicionesAdicionales ?? null,
          plazoEntregaDias: data.plazoEntregaDias ?? null,
          observacionesInternas: data.observacionesInternas ?? null,
          notas: data.notas ?? null,
          fechaEmision,
          validaHasta: soloFecha(validez.validaHasta),
          expiraAt: soloFecha(validez.validaHasta),
          validezDias: validez.dias,
          tipoClienteCodigo: validez.tipoClienteCodigo,
          ejecutivoId: ejecutivo?.id ?? null,
          ...tot,
          estado: ESTADO_ABIERTA,
          lineas: { create: lineas },
        },
        include: { lineas: true, cliente: true },
      });

    let creada: any;
    if (precot) {
      // Reunión 10: numeración propia PC-AAAA-NNNN, que no consume el correlativo oficial.
      creada = await this.prisma.$transaction(async (tx) => {
        const anio = fechaEmision.getUTCFullYear();
        const serie = await siguienteSeriePrecot(tx, tenantIdFromJWT, anio);
        const c = await crearCon(tx, codigoPrecotizacion(anio, serie));
        await guardarExtras(tx, c.id, { tipoDocumento: TIPO_PRECOTIZACION, precotSerie: serie, precotVersion: 1 });
        return c;
      });
    } else {
      // Número real (EP-00 2.1 · «2026-14324»), correlativo atómico por tenant.
      creada = await crearCon(this.prisma, await generarNumeroCotizacion(this.prisma, tenantIdFromJWT, fechaEmision));
    }
    await guardarExtras(this.prisma, creada.id, { centroCostoEmisorId: data.centroCostoEmisorId ?? null, conCobro: data.conCobro });
    if (nm.muestras.length) {
      await guardarMuestras(this.prisma, tenantIdFromJWT, creada.id, nm.muestras);
      await guardarMuestraDeLineas(this.prisma, creada.id, data.lineas.map((l, i) => ({ orden: i + 1, muestraN: l.muestraN ?? null })).filter((x) => x.muestraN != null));
    }
    if (data.solicitud) await guardarDatosSolicitud(this.prisma, creada.id, data.solicitud);
    if (data.oportunidadId) await enlazarOportunidad(this.prisma, tenantIdFromJWT, creada.id, data.clienteId, data.oportunidadId);
    if (data.proyectoId) await fijarProyectoCotizacion(this.prisma, tenantIdFromJWT, creada.id, data.proyectoId);
    await this.hitoPrecioManual(tenantIdFromJWT, creada.id, usuarioId, manuales, moneda);
    return { ...creada, proyectoId: data.proyectoId ?? null, tipoDocumento: precot ? TIPO_PRECOTIZACION : "cotizacion" };
  }

  /**
   * Editar una cotización. El CONTENIDO solo se edita mientras está **Abierta**
   * (las aceptadas, anuladas y las históricas son de solo lectura).
   * `estado` se admite por compatibilidad, validado como transición; la
   * aceptación y la anulación tienen sus propios endpoints con datos obligatorios.
   */
  async actualizar(
    id: string,
    data: CabeceraCotizacion & { estado?: string; motivoModificacion?: string | null },
    tenantId?: string,
    usuarioId?: string,
  ) {
    const actual = await this.detalle(id, tenantId); // existencia + tenant
    const { motivoModificacion, ...sinMotivo } = data;
    const { estado: _e, solicitud: _s, oportunidadId: _o2, ...cab } = sinMotivo;
    // Quinto envío (21-11-2026): una cotización en firma o firmada (no aceptada)
    // se modifica con motivo; vuelve a «Autorización pendiente» con traza.
    const modif = Object.values(cab).some((v) => v !== undefined)
      ? reglaModificacion(actual as any, motivoModificacion)
      : { requiere: false, error: null };
    if (modif.error) throw new BadRequestException(modif.error);
    const r = await this.actualizarContenido(actual, id, sinMotivo, usuarioId, modif.requiere);
    if (modif.requiere) await this.registrarModificacion(actual, String(motivoModificacion).trim(), usuarioId);
    return r;
  }

  /**
   * Traza de la modificación de una cotización en firma o firmada: evento
   * «modificacion» (usuario, fecha, motivo, nº de versión y la versión anterior
   * completa) y vuelta a «Autorización pendiente» (firma del Jefe DCO pendiente;
   * la firma anterior deja de valer). No cuenta como nula ni crea otra cotización.
   */
  private async registrarModificacion(actual: any, motivo: string, usuarioId: string | undefined) {
    const previas = await this.prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM cotizacion_evento WHERE cotizacion_id = $1::uuid AND accion = 'modificacion'`,
      actual.id,
    );
    const version = (previas[0]?.n ?? 0) + 1;
    const anterior = {
      estado: actual.estado,
      firmaEstado: actual.firmaEstado ?? null,
      firmadaPor: actual.firmadaPorNombre ?? actual.firmadaPor ?? null,
      firmadaAt: actual.firmadaAt ?? null,
      enviadaAt: actual.enviadaAt ?? null,
      enviadaMedio: actual.enviadaMedio ?? null,
      fechaEmision: actual.fechaEmision ?? null,
      validaHasta: actual.validaHasta ?? null,
      moneda: actual.moneda,
      subtotal: actual.subtotal,
      neto: actual.neto,
      ivaMonto: actual.ivaMonto,
      total: actual.total,
      referencia: actual.referencia ?? null,
      descripcionTecnica: actual.descripcionTecnica ?? null,
      condicionesAdicionales: actual.condicionesAdicionales ?? null,
      plazoEntregaDias: actual.plazoEntregaDias ?? null,
      formaPago: actual.formaPago ?? null,
      lineas: (actual.lineas ?? []).map((l: any) => ({
        catEnsayoId: l.catEnsayoId ?? null,
        tipo: l.tipo ?? null,
        descripcion: l.descripcion ?? null,
        cantidad: l.cantidad,
        precioUnitario: l.precioUnitario,
        subtotal: l.subtotal,
        muestraN: l.muestraN ?? null,
      })),
    };
    await this.prisma.$executeRawUnsafe(
      `UPDATE cotizacion SET firma_estado = 'pendiente', firma_solicitada_por = $2::uuid, firma_solicitada_at = now(),
              firmada_por = NULL, firmada_at = NULL, firma_devuelta_motivo = NULL,
              enviada_at = NULL, enviada_medio = NULL, enviada_destinatarios = NULL, updated_at = now()
        WHERE id = $1::uuid`,
      actual.id,
      usuarioId ?? null,
    );
    await this.hito(actual.tenantId, actual.id, "modificacion", usuarioId, motivo.slice(0, 2000), {
      version,
      versionAnterior: version - 1,
      estadoAnterior: actual.estado,
      firmaEstadoAnterior: actual.firmaEstado ?? null,
      anterior,
    });
  }

  private async actualizarContenido(
    actual: Awaited<ReturnType<CotizacionService["detalle"]>>,
    id: string,
    data: CabeceraCotizacion & { estado?: string },
    usuarioId: string | undefined,
    modificacionConTraza: boolean,
  ) {
    const { estado, ...resto } = data;
    const { solicitud, oportunidadId: _o, proyectoId, ...restoCab } = resto;
    const tocaContenido = Object.values(restoCab).some((v) => v !== undefined);

    if (estado !== undefined) {
      if (estado === "aceptada") throw new BadRequestException("Use POST /cotizaciones/:id/aceptar (exige documento de aceptación).");
      if (estado === "anulada") throw new BadRequestException("Use POST /cotizaciones/:id/anular (exige motivo).");
      if (estado === ESTADO_REABIERTA || actual.estado === ESTADO_REABIERTA)
        throw new BadRequestException("La reapertura la autoriza el Jefe DCO y se cierra registrando el valor final (POST /cotizaciones/:id/reapertura…).");
      validarTransicion("cotizacion", actual.estado, estado);
    }
    if (solicitud && cambiaSolicitud(solicitud, await leerDatosSolicitud(this.prisma, id))) {
      if (actual.estado !== ESTADO_ABIERTA) throw new ConflictException("Solo se corrigen los datos de la solicitud de una cotización Abierta.");
      await guardarDatosSolicitud(this.prisma, id, solicitud);
    }
    // Lote 3: el proyecto se cambia mientras la cotización está Abierta o Reabierta (no invalida la firma:
    // no se imprime en la cotización). Si ya tiene OT (Reabierta), la OT lo sigue.
    if (proyectoId !== undefined) {
      const proyActual = await proyectoDeCotizacion(this.prisma, id);
      if ((proyectoId ?? null) !== proyActual) {
        if (actual.estado !== ESTADO_ABIERTA && actual.estado !== ESTADO_REABIERTA)
          throw new ConflictException("Solo se cambia el proyecto de una cotización Abierta o Reabierta.");
        if (proyectoId) await exigirProyectoDelCliente(this.prisma, actual.tenantId, actual.clienteId, proyectoId, proyActual);
        await fijarProyectoCotizacion(this.prisma, actual.tenantId, id, proyectoId);
      }
    }
    if (!tocaContenido) {
      return this.prisma.cotizacion.update({ where: { id }, data: { ...(estado ? { estado } : {}) } });
    }
    const noEditable = motivoNoEditable((actual as any).firmaEstado ?? null);
    if (noEditable && actual.estado === ESTADO_ABIERTA && !modificacionConTraza) throw new ConflictException(noEditable);
    // COM-02: una cotización Reabierta (autorizada por el Jefe DCO) se corrige hasta registrar el valor final.
    const reabierta = actual.estado === ESTADO_REABIERTA;
    if (actual.estado === "aceptada")
      throw new ConflictException(
        `La cotización ${actual.codigo} ya está Aceptada: para cambiarla, solicite la reapertura al Jefe DCO (COM-02) desde su ficha.`,
      );
    if (actual.estado !== ESTADO_ABIERTA && !reabierta) {
      throw new ConflictException(
        `Solo se puede editar una cotización Abierta (esta está '${actual.estado}'${["borrador", "enviada", "rechazada", "expirada"].includes(actual.estado) ? ", histórica de solo lectura" : ""}).`,
      );
    }
    this.validarCondiciones(resto.condicionesAdicionales);
    // Frente f5: un medio NUEVO tiene que estar activo; el ya guardado se conserva aunque se haya desactivado.
    if (resto.medioEnvio && resto.medioEnvio !== (actual as any).medioEnvio) await exigirMedioEnvioActivo(this.prisma, actual.tenantId, resto.medioEnvio);

    const moneda = resto.moneda ?? (actual.moneda as "CLP" | "USD");
    const dolarActual = actual.dolarValor !== null && actual.dolarValor !== undefined ? Number(actual.dolarValor) : null;
    let dolar = moneda === "USD" ? (resto.dolarValor !== undefined && resto.dolarValor !== null ? Number(resto.dolarValor) : dolarActual) : null;
    if (moneda === "USD" && !(dolar && dolar > 0))
      throw new BadRequestException("Cotización en USD: indique el valor del dólar del día (dolarValor).");
    // El dólar queda CONGELADO al emitir: cambiarlo después exige motivo.
    const cambiaDolar = moneda === "USD" && dolarActual !== null && dolar !== dolarActual;
    if (cambiaDolar && !resto.dolarMotivo?.trim())
      throw new BadRequestException("El valor del dólar quedó congelado al emitir: indique el motivo del cambio (dolarMotivo).");
    if (moneda === "CLP") dolar = null;
    // COM-38: dólar observado (solo en pesos). Si cambia, las líneas en USD se vuelven a convertir.
    const obsActual = (actual as any).dolarObservado != null ? Number((actual as any).dolarObservado) : null;
    const dolarObs =
      moneda !== "CLP" ? null : resto.dolarObservado !== undefined ? (Number(resto.dolarObservado) > 0 ? Number(resto.dolarObservado) : null) : obsActual;
    const dolarObsFecha = dolarObs
      ? isoFecha(soloFecha(resto.dolarObservadoFecha ?? (actual as any).dolarObservadoFecha ?? actual.fechaEmision ?? hoyEnChile()))
      : null;
    const cambiaObs = dolarObs !== obsActual;

    const centroCostoId = resto.centroCostoId !== undefined ? resto.centroCostoId : actual.centroCostoId;
    // Reunión 2: el tipo de cliente se elige en cada cotización (cambiarlo recalcula validez y precios).
    const tipoElegido =
      resto.tipoClienteCodigo !== undefined
        ? await this.tipoClienteElegido(actual.tenantId, actual.clienteId, resto.tipoClienteCodigo)
        : (actual as any).tipoClienteCodigo ?? null;
    const validez = await this.calcularValidezPara(actual.tenantId, actual.clienteId, centroCostoId, actual.fechaEmision, tipoElegido);
    await this.exigirCentroCosto(actual.tenantId, resto.centroCostoEmisorId);
    const precot = esPrecotizacion(actual as any);
    if (precot && resto.muestras?.length) throw new BadRequestException("La pre-cotización no lleva muestras: solo valores referenciales.");
    const nm = resto.muestras !== undefined ? normalizarMuestras(resto.muestras) : { muestras: (actual as any).muestras ?? [] };
    if ((nm as any).error) throw new BadRequestException((nm as any).error);
    const guardarS1 = async () => {
      await guardarExtras(this.prisma, id, { centroCostoEmisorId: resto.centroCostoEmisorId, conCobro: resto.conCobro });
      if (resto.muestras !== undefined) {
        await guardarMuestras(this.prisma, actual.tenantId, id, nm.muestras);
        await this.prisma.$executeRawUnsafe(`UPDATE linea_cotizacion SET muestra_n = NULL WHERE cotizacion_id = $1::uuid AND muestra_n > $2::int`, id, nm.muestras.length);
      }
    };
    // COM-02 · Reabierta: ya fue aceptada; su validez no se vuelve a calcular.
    const conservarValidez = reabierta
      ? {}
      : { validaHasta: soloFecha(validez.validaHasta), expiraAt: soloFecha(validez.validaHasta), validezDias: validez.dias, tipoClienteCodigo: validez.tipoClienteCodigo };

    const upd: Record<string, any> = {
      centroCostoId,
      formato: resto.formato ?? undefined,
      formaPago: resto.formaPago !== undefined ? resto.formaPago : undefined,
      medioEnvio: resto.medioEnvio !== undefined ? resto.medioEnvio : undefined,
      referencia: resto.referencia !== undefined ? resto.referencia : undefined,
      descripcionTecnica: resto.descripcionTecnica !== undefined ? resto.descripcionTecnica : undefined,
      condicionesAdicionales: resto.condicionesAdicionales !== undefined ? resto.condicionesAdicionales : undefined,
      plazoEntregaDias: resto.plazoEntregaDias !== undefined ? resto.plazoEntregaDias : undefined,
      observacionesInternas: resto.observacionesInternas !== undefined ? resto.observacionesInternas : undefined,
      notas: resto.notas !== undefined ? resto.notas : undefined,
      moneda,
      dolarValor: dolar,
      dolarFecha: moneda === "USD" ? (resto.dolarFecha ? soloFecha(resto.dolarFecha) : actual.dolarFecha ?? actual.fechaEmision) : null,
      dolarObservado: dolarObs,
      dolarObservadoFecha: dolarObsFecha ? soloFecha(dolarObsFecha) : null,
      ...(cambiaDolar ? { dolarMotivo: resto.dolarMotivo } : {}),
      ...conservarValidez,
      ...(estado ? { estado } : {}),
      updatedAt: new Date(),
    };

    if (resto.lineas && precot) {
      const lineas = this.lineasReferenciales(resto.lineas, moneda);
      const tot = this.totales(lineas, Number(resto.gastosAdminPct ?? actual.gastosAdminPct ?? 0), Number(resto.ivaPct ?? actual.ivaPct ?? 0), moneda);
      const r = await this.prisma.$transaction(async (tx) => {
        await tx.lineaCotizacion.deleteMany({ where: { cotizacionId: id } });
        return tx.cotizacion.update({ where: { id }, data: { ...upd, ...tot, lineas: { create: lineas } }, include: { lineas: true, cliente: true } });
      });
      await guardarS1();
      return r;
    }
    if (resto.lineas) {
      const em = validarLineasMuestras(resto.lineas, nm.muestras.length);
      if (em) throw new BadRequestException(em);
      // Sin líneas se puede guardar (cotización compartida); la firma las exige (faltantesParaFirma).
      // Las líneas ya cotizadas conservan su precio aunque la ficha cambie (precio-ficha.ts).
      // Frente f6: si cambia la moneda, los precios guardados (en la moneda anterior) no se conservan: se recalculan.
      const mismaMoneda = monedaDe(actual.moneda) === moneda;
      const existentes: Existentes = {
        // COM-38: si cambia el dólar observado, las líneas convertidas desde USD no conservan su precio.
        ensayos: new Map(
          mismaMoneda
            ? actual.lineas
                .filter((x: any) => x.catEnsayoId && !(cambiaObs && x.precioUsd != null))
                .map((x: any) => [x.catEnsayoId, Number(x.precioUnitario)])
            : [],
        ),
        libres: new Set(actual.lineas.filter((x: any) => !x.catEnsayoId).map((x: any) => claveLibre(x.tipo, x.descripcion, Number(x.precioUnitario)))),
      };
      const origenes = new Map<string, string | null>(actual.lineas.filter((x: any) => x.catEnsayoId).map((x: any) => [x.catEnsayoId, x.precioOrigen ?? null]));
      const { lineas, manuales } = separarManuales(
        await this.resolverLineas(actual.tenantId, resto.lineas, moneda, dolar, existentes, {
          regla: validez.reglaPrecio,
          fecha: isoFecha(soloFecha(actual.fechaEmision ?? hoyEnChile())),
          clienteId: actual.clienteId,
          origenes,
          dolarObservado: dolarObs,
          dolarObservadoFecha: dolarObsFecha,
        }),
      );
      const tot = this.totales(lineas, Number(resto.gastosAdminPct ?? actual.gastosAdminPct ?? 0), Number(resto.ivaPct ?? actual.ivaPct ?? 0), moneda);
      const r = await this.prisma.$transaction(async (tx) => {
        await tx.lineaCotizacion.deleteMany({ where: { cotizacionId: id } });
        return tx.cotizacion.update({
          where: { id },
          data: { ...upd, ...tot, lineas: { create: lineas } },
          include: { lineas: true, cliente: true },
        });
      });
      await this.hitoPrecioManual(actual.tenantId, id, usuarioId, manuales, moneda);
      await guardarS1();
      await guardarMuestraDeLineas(this.prisma, id, resto.lineas.map((l, i) => ({ orden: i + 1, muestraN: l.muestraN ?? null })));
      const despues = lineas.map((l: any, i: number) => ({ ...l, muestraN: resto.lineas![i]?.muestraN ?? null }));
      // Reabierta (COM-02): el V°B° es el de la versión aceptada y no se repite (esRefirmaReapertura).
      if (!reabierta && lineasCambiaron(actual.lineas as any[], despues)) await this.invalidarVbPorCambio(actual.tenantId, id, usuarioId);
      return r;
    }
    const r = await this.prisma.cotizacion.update({ where: { id }, data: upd, include: { lineas: true, cliente: true } });
    await guardarS1();
    return r;
  }

  /**
   * Cotización compartida (sesiones 27-10 y 06-11): el laboratorio agrega los
   * ensayos que propone al responder la solicitud. Se suman a los que ya tiene
   * (un ensayo repetido no se duplica), con el precio de la lista o de la ficha
   * como cualquier línea, y se recalculan los totales. Solo mientras la
   * cotización está Abierta y no enviada a firma.
   */
  async agregarLineas(id: string, nuevas: LineaEntrada[], tenantId: string, usuarioId?: string, unidad?: string | null) {
    const actual = await this.detalle(id, tenantId);
    if (actual.estado !== ESTADO_ABIERTA) throw new ConflictException(`La cotización ${actual.codigo} ya no está Abierta (${actual.estado}).`);
    const noEditable = motivoNoEditable((actual as any).firmaEstado ?? null);
    if (noEditable) throw new ConflictException(noEditable);
    if (esPrecotizacion(actual as any)) throw new ConflictException("La pre-cotización no lleva ensayos: solo valores referenciales.");
    // Reunión 5: el mismo ensayo puede ir en varias muestras, no dos veces en la misma.
    const ya = new Set(actual.lineas.filter((l: any) => l.catEnsayoId).map((l: any) => claveEnsayoMuestra(l.catEnsayoId, l.muestraN)));
    const pedidas = nuevas.filter((l) => !l.catEnsayoId || !ya.has(claveEnsayoMuestra(l.catEnsayoId, l.muestraN)));
    const em = validarLineasMuestras(pedidas, ((actual as any).muestras ?? []).length);
    if (em) throw new BadRequestException(em);
    if (!pedidas.length) return { agregadas: 0, omitidas: nuevas.length, cotizacion: actual };
    const moneda = actual.moneda as "CLP" | "USD";
    const dolar = moneda === "USD" && actual.dolarValor != null ? Number(actual.dolarValor) : null;
    const validez = await this.calcularValidezPara(actual.tenantId, actual.clienteId, actual.centroCostoId, actual.fechaEmision);
    const { lineas, manuales } = separarManuales(
      await this.resolverLineas(actual.tenantId, pedidas, moneda, dolar, undefined, {
        regla: validez.reglaPrecio,
        fecha: isoFecha(soloFecha(actual.fechaEmision ?? hoyEnChile())),
        clienteId: actual.clienteId,
        // COM-38: el dólar observado de la cotización convierte los ensayos en USD.
        dolarObservado: moneda === "CLP" && (actual as any).dolarObservado != null ? Number((actual as any).dolarObservado) : null,
        dolarObservadoFecha: (actual as any).dolarObservadoFecha ? isoFecha(soloFecha((actual as any).dolarObservadoFecha)) : null,
      }),
    );
    const base = actual.lineas.length ? Math.max(...actual.lineas.map((l: any) => Number(l.orden ?? 0))) : 0;
    const conOrden = lineas.map((l: any, i: number) => ({ ...l, orden: base + i + 1 }));
    const todas = [...actual.lineas.map((l: any) => ({ subtotal: Number(l.subtotal) })), ...conOrden.map((l: any) => ({ subtotal: Number(l.subtotal) }))];
    const tot = this.totales(todas, Number(actual.gastosAdminPct ?? 0), Number(actual.ivaPct ?? 0), moneda);
    const r = await this.prisma.cotizacion.update({
      where: { id },
      data: { ...tot, updatedAt: new Date(), lineas: { create: conOrden } },
      include: { lineas: true, cliente: true },
    });
    await this.hitoPrecioManual(actual.tenantId, id, usuarioId, manuales, moneda);
    await guardarMuestraDeLineas(this.prisma, id, pedidas.map((l, i) => ({ orden: base + i + 1, muestraN: l.muestraN ?? null })).filter((x) => x.muestraN != null));
    await this.hito(actual.tenantId, id, "ensayos_laboratorio", usuarioId, null, {
      unidad: unidad ?? null,
      ensayos: conOrden.length,
    });
    return { agregadas: conOrden.length, omitidas: nuevas.length - pedidas.length, cotizacion: r };
  }

  /**
   * Contrato 4.1.4 · escribe en la cotización los valores del costeo que eligió el
   * ejecutivo (usar-costeo.ts decide y valida; circuito.service.ts deja la traza).
   */
  async aplicarCosteo(
    actual: any,
    v: { nueva: any | null; cambio: { id: string; precioUnitario: number; subtotal: number; precioOrigen: string } | null; plazoEntregaDias?: number | null },
  ) {
    const subtotales = actual.lineas.map((l: any) => ({ subtotal: v.cambio?.id === l.id ? v.cambio!.subtotal : Number(l.subtotal) }));
    if (v.nueva) subtotales.push({ subtotal: Number(v.nueva.subtotal) });
    const tot = this.totales(subtotales, Number(actual.gastosAdminPct ?? 0), Number(actual.ivaPct ?? 0), actual.moneda);
    return this.prisma.$transaction(async (tx) => {
      if (v.cambio) {
        const { id, ...datos } = v.cambio;
        await tx.lineaCotizacion.update({ where: { id }, data: datos });
      }
      return tx.cotizacion.update({
        where: { id: actual.id },
        data: {
          ...(v.nueva || v.cambio ? tot : {}),
          ...(v.plazoEntregaDias !== undefined ? { plazoEntregaDias: v.plazoEntregaDias } : {}),
          ...(v.nueva ? { lineas: { create: [v.nueva] } } : {}),
          updatedAt: new Date(),
        },
      });
    });
  }

  /**
   * Anular (R1): Abierta → Anulada con motivo. Se conserva `DELETE /:id` como
   * alias (sin motivo) por compatibilidad. No hay borrado físico.
   */
  async anular(id: string, tenantId?: string, motivo?: string, usuarioId?: string) {
    const actual = await this.detalle(id, tenantId);
    validarTransicion("cotizacion", actual.estado, "anulada");
    if (actual.ot)
      throw new ConflictException(`La cotización ya generó la OT ${actual.ot.codigo}: anule primero la OT.`);
    const r = await this.prisma.cotizacion.update({
      where: { id },
      data: {
        estado: "anulada",
        anulacionMotivo: motivo ?? null,
        anuladaAt: new Date(),
        updatedAt: new Date(),
      },
    });
    // Recorrido 30 (fallo 44): la anulación queda en la Bitácora con su motivo.
    await this.hito(actual.tenantId, id, "anulada", usuarioId, motivo?.trim() || null, { estadoAnterior: actual.estado });
    avisarGestor("cotizacion", id);
    return r;
  }

  async cambiarEstado(id: string, nuevoEstado: string, tenantId?: string) {
    const actual = await this.detalle(id, tenantId); // valida pertenencia al tenant
    validarTransicion("cotizacion", actual.estado, nuevoEstado);
    return this.prisma.cotizacion.update({
      where: { id },
      data: { estado: nuevoEstado },
    });
  }

  /**
   * Registrar la aceptación (RF-B04.1 · flujo F03 · SVT6). En UNA transacción:
   *   1. Valida la transición → 'aceptada' y el documento de aceptación.
   *   2. Marca la cotización aceptada con su documento (tipo/número/fecha/adjunto)
   *      y si lleva cobro.
   *   3. CREA la OT asociada (idempotente: si ya existe, se devuelve la misma).
   *      Hereda cliente/planta/tenant/centro de costo, `origen_trabajo`
   *      (COTIZACION, o DISPOSICION si se aceptó por disposición del Director),
   *      `con_cobro` y `opi_pendiente` (SVT7).
   *   4. Fija el LABORATORIO RESPONSABLE de la OT (unidad_principal): el
   *      indicado en `unidadPrincipalId` o el deducido del centro de costo y de
   *      los ensayos de la cotización. Si no se puede deducir, 400 pidiendo
   *      elegirlo (sin él ningún laboratorio vería la OT).
   *
   * Compatibilidad: una cotización HISTÓRICA en estado 'enviada' se puede
   * aceptar sin documento (comportamiento previo). Una 'abierta' exige `tipo`.
   */
  async aceptar(id: string, tenantId?: string, doc: AceptacionEntrada = {}, usuarioId?: string) {
    const cot = await this.detalle(id, tenantId); // si venció, detalle ya la pasó a 'expirada'
    // Reunión 10: la pre-cotización no se acepta ni genera OT.
    if (esPrecotizacion(cot as any)) throw new ConflictException(MOTIVO_PRECOT_NO_ACEPTA);
    await this.exigirClienteNoBloqueado(cot.tenantId, cot.clienteId, "aceptar");
    const vigencia = puedeRegistrarAceptacion(cot, hoyEnChile());
    if (!vigencia.ok) throw new ConflictException(vigencia.mensaje);
    validarTransicion("cotizacion", cot.estado, "aceptada");
    // Circuito R1: la aceptación exige la cotización firmada por el Jefe DCO (configurable).
    const noAceptable = motivoNoAceptable(
      { codigo: cot.codigo, estado: cot.estado, circuito: (cot as any).circuito ?? null, firmaEstado: (cot as any).firmaEstado ?? null, lineas: cot.lineas.length },
      await leerConfigCircuito(this.prisma, cot.tenantId),
    );
    if (noAceptable) throw new ConflictException(noAceptable);
    if (cot.estado === ESTADO_ABIERTA && !doc.tipo)
      throw new BadRequestException(`Indique el documento de aceptación (tipo: ${TIPOS_ACEPTACION.join(", ")}).`);
    // Reuniones 2 y 3: número cuando el documento lo tiene y comprobante adjunto (configurable).
    const exigeComprobante = cot.estado === ESTADO_ABIERTA && sino((await valoresCategoria(this.prisma, cot.tenantId, "aceptacion_comprobante")).exige, true);
    const tieneComprobante = Boolean(doc.adjuntoId) || ((cot as any).adjuntos ?? []).some((a: any) => a.clase === "aceptacion");
    const errDoc = errorDocumentoAceptacion({ tipo: doc.tipo, numero: doc.numero, tieneComprobante, exigeComprobante });
    if (errDoc) throw new BadRequestException(errDoc);

    // EP-00 4.2 (BL-150): la O/C se compara con el total cotizado; si difiere hay que registrar la discrepancia.
    const tolerancia = entero((await valoresCategoria(this.prisma, cot.tenantId, "aceptacion_oc")).tolerancia, 0);
    const oc = revisarOc({ tipo: doc.tipo, montoOc: doc.montoOc, totalCotizado: Number(cot.total ?? 0), tolerancia, discrepancia: doc.discrepancia });
    if (oc.error) throw new ConflictException(oc.error);
    // EP-00 4.1 (BL-209): el documento de aceptación es un archivo adjunto de la cotización.
    let adjuntoNombre: string | null = null;
    if (doc.adjuntoId) {
      const a = await this.prisma.$queryRawUnsafe<{ nombre: string }[]>(
        `SELECT nombre FROM registro_adjunto WHERE id = $1::uuid AND entidad = 'cotizacion' AND entidad_id = $2::uuid AND clase = 'aceptacion' AND deleted_at IS NULL`,
        doc.adjuntoId,
        id,
      );
      if (!a[0]) throw new BadRequestException("El adjunto indicado no es un documento de aceptación de esta cotización.");
      adjuntoNombre = a[0].nombre;
    }

    // Reunión 1: la cotización ya dice si la OT es con costo (factura) o sin costo (valorización estadística).
    const conCobro = doc.conCobro ?? (cot as any).conCobro ?? true;
    const tenantIdOt = cot.tenantId ?? tenantId ?? DEV_TENANT;
    const fechaDoc = doc.tipo ? soloFecha(doc.fecha ?? new Date()) : null;
    const origen = origenDesdeAceptacion(doc.tipo);
    const opiNumero = doc.tipo === "OPI_RESOLUCION" ? doc.numero?.trim() ?? null : null;
    const opiPendiente = calcularOpiPendiente({ origen, aceptacionTipo: doc.tipo, conCobro, opiNumero });

    // Laboratorio responsable: se resuelve ANTES de tocar nada (si falta, no se
    // acepta a medias). Una OT ya generada (reintento) conserva el suyo.
    const otPrevia = await this.prisma.ordenTrabajo.findFirst({
      where: { cotizacionId: id, tenantId: tenantIdOt },
      select: { id: true, unidadPrincipal: true },
    });
    const unidad =
      otPrevia?.unidadPrincipal && !doc.unidadPrincipalId
        ? null
        : await this.labs.resolverParaAlta(tenantIdOt, doc.unidadPrincipalId, { cotizacionId: id });

    // Valor inicial de la OT (EP-00 4.2: VALORINICIAL = total de la cotización) y
    // horas hombre de las respuestas de costeo del laboratorio (recorrido MP-02, D02-09).
    const costeos = await this.prisma.$queryRawUnsafe<{ horas: number | null; costo: number | null }[]>(
      `SELECT horas_hombre::float8 AS horas, costo_directo::float8 AS costo FROM solicitud_costeo
        WHERE cotizacion_id = $1::uuid AND deleted_at IS NULL AND respondida_at IS NOT NULL`,
      id,
    ).catch(() => []);
    // Frente f6: el costo estimado de la OT va en CLP (una cotización en USD, con su dólar del día).
    const inicial = valorInicialOt(Number(cot.total ?? 0), costeos, { moneda: cot.moneda, dolar: cot.dolarValor != null ? Number(cot.dolarValor) : null });

    const { cotizacion, ot } = await this.prisma.$transaction(async (tx) => {
      const existente = await tx.ordenTrabajo.findFirst({
        where: { cotizacionId: id, tenantId: tenantIdOt },
        include: { cliente: true },
      });

      const cotizacion = await tx.cotizacion.update({
        where: { id },
        data: {
          estado: "aceptada",
          ...(doc.tipo
            ? {
                aceptacionTipo: doc.tipo,
                aceptacionNumero: doc.numero?.trim() || null,
                aceptacionFecha: fechaDoc,
                aceptacionAdjunto: adjuntoNombre ?? (doc.adjunto?.trim() || null),
              }
            : {}),
          conCobro,
          aceptadaAt: new Date(),
          aceptadaPor: usuarioId ?? null,
          updatedAt: new Date(),
        },
        include: { cliente: true, lineas: true },
      });

      if (existente) {
        // OT de un intento anterior sin laboratorio: se completa ahora.
        if (!existente.unidadPrincipal && unidad)
          await this.labs.fijar(tx, { tenantId: tenantIdOt, otId: existente.id, unidad, usuarioId, origen: "aceptacion_cotizacion" });
        return { cotizacion, ot: existente };
      }

      const ot = await tx.ordenTrabajo.create({
        data: {
          tenantId: tenantIdOt,
          codigo: await generarCodigoOt(tx, tenantIdOt),
          clienteId: cot.clienteId,
          plantaId: cot.plantaId ?? null,
          cotizacionId: cot.id,
          cotizacionNumero: cot.codigo,
          centroCostoId: cot.centroCostoId ?? null,
          prioridad: "normal",
          estado: "recepcionada", // estado inicial real (default del modelo)
          fechaRecepcion: new Date(),
          origenTrabajo: origen,
          conCobro,
          opiPendiente,
          costoEstimado: inicial.costoEstimado,
          horasHombre: inicial.horasHombre,
          ...(doc.tipo === "OC" ? { ocNumero: doc.numero?.trim() ?? null } : {}),
          ...(opiNumero ? { opiNumero, opiFecha: fechaDoc, opiRegistradaAt: new Date() } : {}),
          ...(doc.tipo === "DISPOSICION_DIRECTOR"
            ? { disposicionRef: doc.numero?.trim() || "Disposición del Director", disposicionFecha: fechaDoc }
            : {}),
          notas: `Generada automáticamente al aceptar la cotización ${cot.codigo}.`,
        },
        include: { cliente: true },
      });
      if (unidad)
        await this.labs.fijar(tx, {
          tenantId: tenantIdOt,
          otId: ot.id,
          unidad,
          usuarioId,
          origen: doc.unidadPrincipalId ? "aceptacion_indicado" : "aceptacion_deducido",
        });
      // Recorrido 30 (fallo 17): la OT deja en su Historial el documento de aceptación
      // (tipo, número, fecha y archivo, que sigue adjunto a la cotización) y la discrepancia de la O/C.
      if (doc.tipo)
        await this.labs.anotar(tx, {
          tenantId: tenantIdOt,
          otId: ot.id,
          tipo: "aceptacion_cotizacion",
          usuarioId: usuarioId ?? null,
          detalle: {
            cotizacion: cot.codigo,
            cotizacionId: cot.id,
            tipoDocumento: doc.tipo,
            numero: doc.numero?.trim() || null,
            fecha: fechaDoc ? isoFecha(fechaDoc) : null,
            adjunto: adjuntoNombre,
            montoOc: oc.aplica ? doc.montoOc ?? null : null,
            discrepancia: oc.hayDiscrepancia ? doc.discrepancia?.trim() || null : null,
          },
        });

      return { cotizacion, ot };
    });
    // EP-00 5.1 (BL-159): la OT hereda moneda, forma de pago, referencia, descripción técnica, valor y paridad.
    await heredarDeCotizacion(this.prisma, tenantIdOt, ot.id, id);
    // B-086: la bitácora deja la aceptación y la OT generada (con su enlace).
    await this.hito(cot.tenantId, id, "aceptada", usuarioId, null, {
      tipoDocumento: doc.tipo ?? null,
      numero: doc.numero?.trim() || null,
      otId: ot.id,
      otCodigo: ot.codigo,
    });
    if (oc.aplica)
      await this.hito(cot.tenantId, id, oc.hayDiscrepancia ? "discrepancia_oc" : "oc_conforme", usuarioId, doc.discrepancia?.trim() || null, {
        numero: doc.numero?.trim() ?? null,
        montoOc: doc.montoOc,
        total: Number(cot.total ?? 0),
        diferencia: oc.diferencia,
      });
    // CRM (EP-00 0.3): la oportunidad de la cotización queda «ganada» con su OT.
    await ganarOportunidadDeCotizacion(this.prisma, id, ot.id).catch(() => undefined);
    // Etapa «OT creada» (§4.5.4): correo automático al cliente si está activo.
    emitirEvento("ot.creada", { otId: ot.id, tenantId: tenantIdOt, usuarioId: usuarioId ?? null });

    const extra = ot.opiPendiente ? " Queda con OPI PENDIENTE (disposición del Director con cobro)." : "";
    const otFinal = await this.prisma.ordenTrabajo.findUnique({
      where: { id: ot.id },
      include: { cliente: true, unidad: { select: { id: true, codigo: true, nombre: true, tipo: true } } },
    });
    const lab = otFinal?.unidad ? ` Laboratorio responsable: ${otFinal.unidad.codigo} · ${otFinal.unidad.nombre}.` : "";
    return {
      ok: true,
      cotizacion,
      ot: otFinal ?? ot,
      mensaje: `Cotización aceptada. Orden de trabajo ${ot.codigo} creada.${lab}${extra}`,
    };
  }

  // --------------------------------------------------------------------------
  // COM-02 · Reabrir cotización (reapertura.ts)
  // --------------------------------------------------------------------------

  /** Reaperturas de la cotización (versiones), la última primero. */
  async reaperturas(cotizacionId: string) {
    return this.prisma.$queryRawUnsafe<any[]>(
      `SELECT r.id, r.version, r.estado, r.motivo, r.solicitada_at AS "solicitadaAt", us.nombre_completo AS "solicitadaPor",
              r.resuelta_at AS "resueltaAt", ur.nombre_completo AS "resueltaPor", r.comentario_resolucion AS "comentarioResolucion",
              r.moneda, r.total_anterior::float8 AS "totalAnterior", r.total_final::float8 AS "totalFinal",
              r.cerrada_at AS "cerradaAt", uc.nombre_completo AS "cerradaPor", r.ot_codigo AS "otCodigo", r.factura_numero AS "facturaNumero"
         FROM cotizacion_reapertura r
         LEFT JOIN usuario us ON us.id = r.solicitada_por
         LEFT JOIN usuario ur ON ur.id = r.resuelta_por
         LEFT JOIN usuario uc ON uc.id = r.cerrada_por
        WHERE r.cotizacion_id = $1::uuid
        ORDER BY r.version DESC`,
      cotizacionId,
    );
  }

  private async reaperturaViva(cotizacionId: string): Promise<{ id: string; estado: string; version: number } | null> {
    const f = await this.prisma.$queryRawUnsafe<{ id: string; estado: string; version: number }[]>(
      `SELECT id, estado, version FROM cotizacion_reapertura
        WHERE cotizacion_id = $1::uuid AND estado = ANY($2::text[]) ORDER BY version DESC LIMIT 1`,
      cotizacionId,
      REAPERTURA_VIVA,
    );
    return f[0] ?? null;
  }

  /** 1 · El Ejecutivo pide reabrir una cotización Aceptada, con motivo obligatorio. */
  async solicitarReapertura(id: string, motivo: string, tenantId?: string, usuarioId?: string) {
    const cot = await this.detalle(id, tenantId);
    const viva = await this.reaperturaViva(id);
    const err = errorSolicitarReapertura(cot, viva, motivo);
    if (err) throw new ConflictException(err);
    const versiones = await this.prisma.$queryRawUnsafe<{ version: number }[]>(
      `SELECT version FROM cotizacion_reapertura WHERE cotizacion_id = $1::uuid`,
      id,
    );
    const version = siguienteVersionReapertura(versiones.map((v) => Number(v.version)));
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO cotizacion_reapertura (tenant_id, cotizacion_id, version, estado, motivo, solicitada_por, moneda, total_anterior)
       VALUES ($1::uuid, $2::uuid, $3::int, 'solicitada', $4, $5::uuid, $6, $7::numeric)`,
      cot.tenantId,
      id,
      version,
      motivo.trim(),
      usuarioId ?? null,
      cot.moneda,
      Number(cot.total ?? 0),
    );
    await this.hito(cot.tenantId, id, "reapertura_solicitada", usuarioId, motivo.trim(), { version });
    return { ok: true, mensaje: `Reapertura de la cotización ${cot.codigo} solicitada: espera la autorización del Jefe DCO (o su subrogante).` };
  }

  /** 2 · El Jefe DCO (o su subrogante) autoriza o rechaza la reapertura. */
  async resolverReapertura(id: string, autorizar: boolean, comentario: string | null | undefined, tenantId?: string, usuarioId?: string) {
    const cot = await this.detalle(id, tenantId);
    const viva = await this.reaperturaViva(id);
    const err = errorResolverReapertura(viva, autorizar, comentario);
    if (err) throw new ConflictException(err);
    const obs = comentario?.trim() || null;
    // Autorizar y rechazar a la vez (dos jefaturas, doble clic): solo gana la
    // primera; la fila se cambia con WHERE estado = 'solicitada' … RETURNING.
    const yaResuelta = () =>
      new ConflictException("La solicitud de reapertura ya fue resuelta por otra persona: recargue la cotización.");
    if (!autorizar) {
      await this.prisma.$transaction(async (tx) => {
        const f = (await tx.$queryRawUnsafe(
          `UPDATE cotizacion_reapertura SET estado = 'rechazada', resuelta_por = $2::uuid, resuelta_at = now(), comentario_resolucion = $3
            WHERE id = $1::uuid AND estado = 'solicitada' RETURNING id`,
          viva!.id,
          usuarioId ?? null,
          obs,
        )) as unknown[];
        if (!f.length) throw yaResuelta();
      });
      await this.hito(cot.tenantId, id, "reapertura_rechazada", usuarioId, obs, { version: viva!.version });
      return { ok: true, mensaje: `Reapertura rechazada: la cotización ${cot.codigo} sigue Aceptada.` };
    }
    // Se guarda la versión vigente (cotizado) antes de permitir cambios.
    const foto = fotoCotizacion(cot);
    await this.prisma.$transaction(async (tx) => {
      const f = (await tx.$queryRawUnsafe(
        `UPDATE cotizacion_reapertura SET estado = 'autorizada', resuelta_por = $2::uuid, resuelta_at = now(),
                comentario_resolucion = $3, version_anterior = $4::jsonb
          WHERE id = $1::uuid AND estado = 'solicitada' RETURNING id`,
        viva!.id,
        usuarioId ?? null,
        obs,
        JSON.stringify(foto),
      )) as unknown[];
      if (!f.length) throw yaResuelta();
      validarTransicion("cotizacion", cot.estado, ESTADO_REABIERTA);
      const c = await tx.cotizacion.updateMany({ where: { id, estado: cot.estado }, data: { estado: ESTADO_REABIERTA, updatedAt: new Date() } });
      if (c.count !== 1) throw new ConflictException(`La cotización ${cot.codigo} cambió de estado mientras se autorizaba: recárguela.`);
    });
    await this.hito(cot.tenantId, id, "reapertura_autorizada", usuarioId, obs, { version: viva!.version, totalAnterior: foto.total });
    return { ok: true, mensaje: `Cotización ${cot.codigo} reabierta: corrija sus líneas y registre el valor final.` };
  }

  /**
   * 3 · Valor final: la cotización vuelve a Aceptada con el valor corregido; la
   * OT conserva su número y toma el valor final; la factura pendiente (borrador)
   * se rehace con las líneas finales. Una factura ya emitida no se toca: se avisa.
   */
  async cerrarReapertura(id: string, tenantId?: string, usuarioId?: string) {
    const cot = await this.detalle(id, tenantId);
    const viva = await this.reaperturaViva(id);
    const err = errorCerrarReapertura({ estado: cot.estado, lineas: cot.lineas.length }, viva);
    if (err) throw new ConflictException(err);
    const total = Number(cot.total ?? 0);
    const ot = cot.ot;
    const r = await this.prisma.$transaction(async (tx) => {
      // Dos «registrar valor final» simultáneos: solo el primero cierra la versión.
      const cerrada = (await tx.$queryRawUnsafe(
        `UPDATE cotizacion_reapertura SET estado = 'cerrada', cerrada_por = $2::uuid, cerrada_at = now()
          WHERE id = $1::uuid AND estado = 'autorizada' RETURNING id`,
        viva!.id,
        usuarioId ?? null,
      )) as unknown[];
      if (!cerrada.length) throw new ConflictException("El valor final de esta reapertura ya fue registrado: recargue la cotización.");
      validarTransicion("cotizacion", cot.estado, "aceptada");
      const c = await tx.cotizacion.updateMany({ where: { id, estado: ESTADO_REABIERTA }, data: { estado: "aceptada", updatedAt: new Date() } });
      if (c.count !== 1) throw new ConflictException(`La cotización ${cot.codigo} ya no está reabierta: recárguela.`);
      // La versión firmada anterior queda en el historial; la nueva vuelve a firma
      // del Jefe DCO (matriz COTIZACION) antes de enviarse al cliente.
      const [fa] = (await tx.$queryRawUnsafe(
        `SELECT c.circuito, c.firma_estado AS "firmaEstado", c.firmada_at AS "firmadaAt", u.nombre_completo AS "firmadaPor"
           FROM cotizacion c LEFT JOIN usuario u ON u.id = c.firmada_por WHERE c.id = $1::uuid`,
        id,
      )) as { circuito: string | null; firmaEstado: string | null; firmadaAt: Date | null; firmadaPor: string | null }[];
      const refirmar = requiereNuevaFirma(fa?.circuito ?? null, fa?.firmaEstado ?? null);
      const firmaAnterior = fa?.firmaEstado === "firmada" ? { firmadaPor: fa.firmadaPor, firmadaAt: fa.firmadaAt } : null;
      if (refirmar)
        await tx.$executeRawUnsafe(
          `UPDATE cotizacion SET firma_estado = 'pendiente', firma_solicitada_por = $2::uuid, firma_solicitada_at = now(),
                  firma_devuelta_motivo = NULL, updated_at = now() WHERE id = $1::uuid`,
          id,
          usuarioId ?? null,
        );
      let facturaNumero: string | null = null;
      let facturaEmitida: string | null = null;
      let complementaria: string | null = null;
      let diferencia: (ReturnType<typeof diferenciaReapertura> & { facturaEmitidaId: string }) | null = null;
      if (ot) {
        // La OT conserva su número y toma el valor final (EP-00 4.2: valor inicial → valor final).
        await tx.$executeRawUnsafe(
          `INSERT INTO ot_encargo (ot_id, tenant_id, moneda, valor_final, valor_final_at, valor_final_motivo)
           VALUES ($1::uuid, $2::uuid, $3, $4::numeric, now(), $5)
           ON CONFLICT (ot_id) DO UPDATE SET valor_final = EXCLUDED.valor_final, valor_final_at = now(),
             valor_final_motivo = CASE WHEN ot_encargo.moneda IS NOT NULL AND ot_encargo.moneda <> EXCLUDED.moneda
                                       THEN left(EXCLUDED.valor_final_motivo || ' (moneda ' || ot_encargo.moneda || ' → ' || EXCLUDED.moneda || ')', 300)
                                       ELSE EXCLUDED.valor_final_motivo END,
             moneda = EXCLUDED.moneda`,
          ot.id,
          cot.tenantId,
          cot.moneda,
          total,
          `Reapertura v${viva!.version} de la cotización ${cot.codigo}`,
        );
        const facturas = await tx.factura.findMany({
          where: { otId: ot.id, deletedAt: null, NOT: { estado: "anulada" } },
          select: { id: true, numero: true, estado: true, ivaPct: true, total: true, notasCredito: { select: { monto: true } } },
        });
        const emitidas = facturas.filter((f) => !facturaTomaValorFinal(f.estado));
        // COM-14 (recorrido v6): con una factura ya emitida, la diferencia no se deja como un aviso.
        // A favor del IDIC nace (o se ajusta) una factura complementaria «Pendiente de facturar» por
        // la diferencia; a favor del cliente se indica la nota de crédito y su monto.
        if (emitidas.length) {
          facturaEmitida = emitidas.map((f) => f.numero).join(", ");
          const d = diferenciaReapertura(
            total,
            emitidas.map((f) => ({ total: Number(f.total), notasCredito: f.notasCredito.reduce((a, n) => a + Number(n.monto), 0) })),
            cot.moneda,
          );
          diferencia = { ...d, facturaEmitidaId: emitidas[0].id };
          const pendiente = facturas.find((f) => facturaTomaValorFinal(f.estado)) ?? null;
          if (d.accion === "complementaria") {
            const ivaPct = cot.ivaPct != null ? Number(cot.ivaPct) : Number(emitidas[0].ivaPct);
            const neto = netoDeDiferencia(d.diferencia, ivaPct, cot.moneda);
            const lineas = [{
              descripcion: `Diferencia por la reapertura v${viva!.version} de la cotización ${cot.codigo} (ya facturado ${facturaEmitida})`.slice(0, 500),
              cantidad: 1,
              precioUnitario: neto,
              subtotal: neto,
            }];
            const t = totalesFactura(lineas, ivaPct, cot.moneda);
            const datos = {
              moneda: cot.moneda,
              ivaPct,
              neto: t.neto,
              ivaMonto: t.ivaMonto,
              total: t.total,
              observaciones: `Factura complementaria: diferencia entre el valor final de la cotización ${cot.codigo} (reapertura v${viva!.version}) y lo ya facturado en ${facturaEmitida}.`,
            };
            if (pendiente) {
              await tx.lineaFactura.deleteMany({ where: { facturaId: pendiente.id } });
              await tx.factura.update({ where: { id: pendiente.id }, data: { ...datos, lineas: { create: lineas } } });
              facturaNumero = pendiente.numero;
            } else {
              let numero = `PEND-${ot.codigo}-R${viva!.version}`.slice(0, 30);
              for (let i = 2; await tx.factura.findFirst({ where: { tenantId: cot.tenantId, numero }, select: { id: true } }); i++)
                numero = `PEND-${ot.codigo}-R${viva!.version}-${i}`.slice(0, 30);
              const nueva = await tx.factura.create({
                data: {
                  tenantId: cot.tenantId,
                  numero,
                  clienteId: cot.clienteId,
                  otId: ot.id,
                  cotizacionId: cot.id,
                  centroCostoId: (cot as any).centroCostoId ?? null,
                  estado: "pendiente",
                  origen: "reapertura",
                  creadaPor: usuarioId ?? null,
                  ...datos,
                  lineas: { create: lineas },
                },
                select: { id: true, numero: true },
              });
              facturaNumero = nueva.numero;
            }
            complementaria = facturaNumero;
          } else if (pendiente) {
            // Ya no hay nada que cobrar de más: la complementaria de una reapertura anterior se anula.
            await tx.factura.update({
              where: { id: pendiente.id },
              data: { estado: "anulada", observaciones: `Anulada: el valor final de la reapertura v${viva!.version} ya no deja diferencia por cobrar.` },
            });
          }
        }
        for (const f of emitidas.length ? [] : facturas) {
          if (!facturaTomaValorFinal(f.estado)) continue;
          const lineas = lineasDesdeCotizacion(cot as any);
          // Igual que el borrador del cierre: IVA de la cotización (crearBorradorDesdeOt).
          const ivaPct = cot.ivaPct != null ? Number(cot.ivaPct) : Number(f.ivaPct);
          const t = totalesFactura(lineas, ivaPct, cot.moneda);
          await tx.lineaFactura.deleteMany({ where: { facturaId: f.id } });
          await tx.factura.update({
            where: { id: f.id },
            data: {
              moneda: cot.moneda,
              ivaPct,
              neto: t.neto,
              ivaMonto: t.ivaMonto,
              total: t.total,
              lineas: { create: lineas },
              observaciones: `Valor final de la cotización ${cot.codigo} (reapertura v${viva!.version}).`,
            },
          });
          facturaNumero = f.numero;
        }
        await this.labs.anotar(tx, {
          tenantId: cot.tenantId,
          otId: ot.id,
          tipo: "valor_final",
          usuarioId: usuarioId ?? null,
          detalle: { cotizacion: cot.codigo, version: viva!.version, moneda: cot.moneda, valorFinal: total },
        });
      }
      await tx.$executeRawUnsafe(
        `UPDATE cotizacion_reapertura SET total_final = $2::numeric,
                version_final = $3::jsonb, ot_codigo = $4, factura_numero = $5,
                version_anterior = CASE WHEN $6::jsonb IS NULL THEN version_anterior
                                        ELSE COALESCE(version_anterior, '{}'::jsonb) || jsonb_build_object('firma', $6::jsonb) END
          WHERE id = $1::uuid`,
        viva!.id,
        total,
        JSON.stringify(fotoCotizacion(cot)),
        ot?.codigo ?? null,
        facturaNumero,
        firmaAnterior ? JSON.stringify(firmaAnterior) : null,
      );
      return { facturaNumero, facturaEmitida, complementaria, diferencia, refirmar, firmaAnterior };
    });
    await this.hito(cot.tenantId, id, "reapertura_cerrada", usuarioId, null, {
      version: viva!.version,
      totalFinal: total,
      otCodigo: ot?.codigo ?? null,
      facturaNumero: r.facturaNumero,
      firmaAnterior: r.firmaAnterior,
      nuevaFirma: r.refirmar,
    });
    const partes = [`Valor final registrado: la cotización ${cot.codigo} vuelve a Aceptada (versión ${viva!.version}).`];
    if (r.refirmar)
      partes.push(`La versión ${viva!.version} queda pendiente de firma del Jefe DCO (la firma anterior se conserva en el historial); no se envía al cliente hasta firmarla.`);
    if (ot) partes.push(`La OT ${ot.codigo} conserva su número y toma el valor final.`);
    const fmt = (v: number) => `${cot.moneda === "CLP" || !cot.moneda ? "$" : cot.moneda} ${Math.abs(v).toLocaleString("es-CL", { maximumFractionDigits: 2 })}`;
    if (r.complementaria && r.diferencia)
      partes.push(
        `La factura ${r.facturaEmitida} ya estaba emitida por ${fmt(r.diferencia.facturado)}: la diferencia de ${fmt(r.diferencia.diferencia)} queda en la factura complementaria ${r.complementaria}, en Facturación › Facturas › «Pendiente de facturar», para que Facturación la emita con su folio.`,
      );
    else if (r.facturaNumero) partes.push(`La factura pendiente ${r.facturaNumero} se actualizó con el valor final.`);
    if (r.diferencia?.accion === "nota_credito")
      partes.push(
        `La factura ${r.facturaEmitida} ya estaba emitida por ${fmt(r.diferencia.facturado)}, ${fmt(r.diferencia.diferencia)} más que el valor final: Facturación debe registrar una nota de crédito por esa diferencia en Facturación › Notas de crédito.`,
      );
    if (r.diferencia?.accion === "ninguna") partes.push(`La factura ${r.facturaEmitida} ya cubre el valor final: no hay diferencia que corregir.`);
    return {
      ok: true,
      mensaje: partes.join(" "),
      ...(r.diferencia ? { diferencia: { accion: r.diferencia.accion, monto: r.diferencia.diferencia, facturaComplementaria: r.complementaria, facturaEmitidaId: r.diferencia.facturaEmitidaId } } : {}),
    };
  }

  /** Hito de la cotización (bitácora `cotizacion_evento`). */
  /** Precio manual de ensayos sin precio (precio-ficha.ts): queda en la bitácora con quién y por qué. */
  private async hitoPrecioManual(tenantId: string, cotizacionId: string, usuarioId: string | undefined, manuales: LineaManual[], moneda: string) {
    if (!manuales.length) return;
    await this.hito(tenantId, cotizacionId, "precio_manual", usuarioId, manuales.map((m) => `${m.ensayoCodigo}: ${m.motivo}`).join(" · ").slice(0, 1000), {
      moneda,
      lineas: manuales,
    });
  }

  /**
   * F025 · Las líneas cambiaron después del V°B° del costeo: las solicitudes con
   * V°B° vuelven a «respondida» y se pide de nuevo el V°B° (del laboratorio y,
   * si corresponde, del departamento) antes de enviar a firma.
   */
  private async invalidarVbPorCambio(tenantId: string, cotizacionId: string, usuarioId: string | undefined) {
    const cfg = await leerConfigCircuito(this.prisma, tenantId);
    const sols = await this.prisma.$queryRawUnsafe<{ id: string; estado: string; unidad: string | null }[]>(
      `SELECT s.id, s.estado, u.codigo AS unidad FROM solicitud_costeo s LEFT JOIN unidad u ON u.id = s.unidad_id
        WHERE s.cotizacion_id = $1::uuid AND s.tenant_id = $2::uuid AND s.deleted_at IS NULL`,
      cotizacionId,
      tenantId,
    );
    const afectadas = sols.filter((s) => estadoTrasCambioLineas(s.estado, cfg.niveles));
    if (!afectadas.length) return;
    await this.prisma.$executeRawUnsafe(
      `UPDATE solicitud_costeo SET estado = 'respondido', vb_lab_por = NULL, vb_lab_at = NULL, vb_lab_comentario = NULL,
              vb_depto_por = NULL, vb_depto_at = NULL, vb_depto_comentario = NULL, updated_at = now()
        WHERE id = ANY($1::uuid[])`,
      afectadas.map((s) => s.id),
    );
    await this.hito(tenantId, cotizacionId, "vb_invalidado", usuarioId, null, {
      unidades: afectadas.map((s) => s.unidad).filter(Boolean),
    });
  }

  private async hito(tenantId: string, cotizacionId: string, accion: string, usuarioId: string | undefined, comentario: string | null, detalle: object) {
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO cotizacion_evento (tenant_id, cotizacion_id, accion, comentario, detalle, usuario_id)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::uuid)`,
      tenantId,
      cotizacionId,
      accion,
      comentario,
      JSON.stringify(detalle),
      usuarioId ?? null,
    );
  }

  /**
   * «Anular orden del cliente» (EP-00 4.2): la O/C no corresponde a la
   * cotización. Queda el hito con el motivo; la cotización sigue Abierta para
   * recibir otra orden o anularse.
   */
  async anularOrdenCliente(id: string, tenantId: string | undefined, d: { numero: string; montoOc?: number; motivo: string }, usuarioId?: string) {
    const cot = await this.detalle(id, tenantId);
    if (cot.estado !== ESTADO_ABIERTA) throw new ConflictException(`La cotización ${cot.codigo} no está Abierta (está '${cot.estado}').`);
    await this.hito(cot.tenantId, id, "orden_cliente_anulada", usuarioId, d.motivo.trim(), {
      numero: d.numero.trim(),
      montoOc: d.montoOc ?? null,
      total: Number(cot.total ?? 0),
    });
    return { ok: true, mensaje: `Orden del cliente ${d.numero.trim()} anulada. La cotización ${cot.codigo} sigue Abierta.` };
  }

  /** Tope de un adjunto de la cotización en MB (parámetro cotizacion_adjuntos.max_mb; def. 15, máx. 25). */
  async maxMbAdjuntos(tenantId: string): Promise<number> {
    const techo = MAX_BYTES_ADJUNTO_AMPLIADO / (1024 * 1024);
    return entero((await valoresCategoria(this.prisma, tenantId, "cotizacion_adjuntos")).max_mb, MAX_MB_ADJUNTO_DEF, 1, techo);
  }

  /**
   * Adjunto de la cotización (EP-00 1.1 y 4.1; quinto envío 21-11-2026):
   * «solicitud» (oficio o correo del cliente), «antecedente» (correos, fotos,
   * E.T. y otros respaldos, desde la creación y en la edición, en cualquier
   * estado) o «aceptacion» (OPI, O/C…). Acepta PDF, imágenes, correos y Office.
   */
  async adjuntar(id: string, tenantId: string | undefined, clase: string, archivo: ArchivoAdjunto | undefined, usuarioId?: string) {
    const cot = await this.detalle(id, tenantId);
    if (!(CLASES_ADJUNTO_COTIZACION as readonly string[]).includes(clase))
      throw new BadRequestException("Clase de adjunto: «solicitud», «antecedente» o «aceptacion».");
    const maxBytes = (await this.maxMbAdjuntos(cot.tenantId)) * 1024 * 1024;
    const adj = await guardarAdjunto(this.prisma, {
      tenantId: cot.tenantId,
      entidad: "cotizacion",
      entidadId: id,
      clase,
      archivo,
      usuarioId: usuarioId ?? null,
      opciones: { ampliado: true, maxBytes },
    });
    // La aceptación u OC del cliente queda también en el gestor documental.
    if (clase === "aceptacion") avisarGestor("registro_adjunto", adj?.id);
    return adj;
  }

  async adjuntos(id: string, tenantId: string) {
    return listarAdjuntos(this.prisma, tenantId, "cotizacion", [id]);
  }

  async adjunto(id: string, tenantId: string, adjuntoId: string) {
    const a = await leerAdjunto(this.prisma, tenantId, ["cotizacion"], adjuntoId);
    if (a.entidadId !== id) throw new NotFoundException("Adjunto no encontrado.");
    return a;
  }

  /**
   * Reunión 10 · nueva versión de una pre-cotización: copia la cabecera y los
   * valores referenciales con el número siguiente (PC-AAAA-NNNN-vN) y la fecha de
   * hoy; la versión anterior queda anulada con la referencia a la nueva.
   */
  async nuevaVersion(id: string, tenantId: string | undefined, usuarioId?: string) {
    const actual: any = await this.detalle(id, tenantId);
    const motivo = motivoNoNuevaVersion(actual);
    if (motivo) throw new ConflictException(motivo);
    const fechaEmision = soloFecha(hoyEnChile());
    const validez = await this.calcularValidezPara(actual.tenantId, actual.clienteId, actual.centroCostoId, fechaEmision, actual.tipoClienteCodigo ?? null);
    const version = siguienteVersion(actual.precotVersion);
    const anio = Number(/^PC-(\d{4})-/.exec(actual.codigo)?.[1]) || fechaEmision.getUTCFullYear();
    const serie = actual.precotSerie ?? 1;
    const lineas = actual.lineas.map((l: any) => ({
      tipo: l.tipo, descripcion: l.descripcion, categoria: l.categoria, cantidad: l.cantidad, diasOHoras: l.diasOHoras,
      precioUnitario: l.precioUnitario, descuentoPct: 0, subtotal: l.subtotal, tramo: l.tramo, orden: l.orden, precioOrigen: l.precioOrigen,
    }));
    const nueva = await this.prisma.$transaction(async (tx) => {
      const n = await tx.cotizacion.create({
        data: {
          tenantId: actual.tenantId,
          codigo: codigoPrecotizacion(anio, serie, version),
          clienteId: actual.clienteId,
          plantaId: actual.plantaId,
          centroCostoId: actual.centroCostoId,
          formato: actual.formato,
          formaPago: actual.formaPago,
          medioEnvio: actual.medioEnvio,
          moneda: actual.moneda,
          dolarValor: actual.dolarValor,
          dolarFecha: actual.dolarFecha,
          referencia: actual.referencia,
          descripcionTecnica: actual.descripcionTecnica,
          condicionesAdicionales: actual.condicionesAdicionales,
          plazoEntregaDias: actual.plazoEntregaDias,
          observacionesInternas: actual.observacionesInternas,
          fechaEmision,
          validaHasta: soloFecha(validez.validaHasta),
          expiraAt: soloFecha(validez.validaHasta),
          validezDias: validez.dias,
          tipoClienteCodigo: validez.tipoClienteCodigo,
          ejecutivoId: usuarioId ? (await tx.usuario.findFirst({ where: { id: usuarioId }, select: { id: true } }))?.id ?? null : null,
          subtotal: actual.subtotal, descuentoPct: 0, descuentoMonto: 0, gastosAdminPct: actual.gastosAdminPct, gastosAdminMonto: actual.gastosAdminMonto,
          neto: actual.neto, ivaPct: actual.ivaPct, ivaMonto: actual.ivaMonto, total: actual.total,
          estado: ESTADO_ABIERTA,
          lineas: { create: lineas },
        },
      });
      await guardarExtras(tx, n.id, { tipoDocumento: TIPO_PRECOTIZACION, precotSerie: serie, precotVersion: version, reemplazaId: id, centroCostoEmisorId: actual.centroCostoEmisorId ?? null, conCobro: actual.conCobro });
      await tx.$executeRawUnsafe(
        `UPDATE cotizacion SET estado = 'anulada', anulada_at = now(), updated_at = now(), reemplazada_por_id = $2::uuid,
                anulacion_motivo = $3 WHERE id = $1::uuid`,
        id,
        n.id,
        `Reemplazada por la versión ${version} (${n.codigo}).`,
      );
      return n;
    });
    await copiarProyectoCotizacion(this.prisma, id, nueva.id);
    await this.hito(actual.tenantId, id, "precot_reemplazada", usuarioId, null, { nuevaId: nueva.id, nuevaCodigo: nueva.codigo });
    await this.hito(actual.tenantId, nueva.id, "precot_version", usuarioId, null, { anteriorId: id, anteriorCodigo: actual.codigo, version });
    return { ok: true, id: nueva.id, codigo: nueva.codigo, mensaje: `Versión ${version} emitida: ${nueva.codigo}. La ${actual.codigo} queda reemplazada.` };
  }

  /**
   * Reunión 10 · «Emitir cotización formal» desde una pre-cotización: nueva
   * cotización Abierta con la misma cabecera y SIN ensayos (el laboratorio los
   * agrega al responder, como en la cotización compartida).
   */
  async convertirPrecotizacion(id: string, tenantId: string | undefined, usuarioId?: string) {
    const p: any = await this.detalle(id, tenantId);
    const motivo = motivoNoConvertir(p);
    if (motivo) throw new ConflictException(motivo);
    const previa = await this.prisma
      .$queryRawUnsafe<{ codigo: string }[]>(`SELECT codigo FROM cotizacion WHERE precotizacion_id = $1::uuid AND estado <> 'anulada' LIMIT 1`, id)
      .catch(() => []);
    if (previa[0]) throw new ConflictException(`Desde esta pre-cotización ya se emitió la cotización ${previa[0].codigo}.`);
    const c = await this.crear(
      {
        clienteId: p.clienteId,
        plantaId: p.plantaId ?? undefined,
        centroCostoId: p.centroCostoId ?? null,
        centroCostoEmisorId: p.centroCostoEmisorId ?? null,
        tipoClienteCodigo: p.tipoClienteCodigo ?? null,
        formato: p.formato === "PERSONALIZADO" ? "PERSONALIZADO" : "NORMAL",
        formaPago: p.formaPago,
        medioEnvio: p.medioEnvio,
        moneda: p.moneda === "USD" ? "USD" : "CLP",
        dolarValor: p.dolarValor != null ? Number(p.dolarValor) : null,
        referencia: p.referencia ?? `Pre-cotización ${p.codigo}`,
        descripcionTecnica: p.descripcionTecnica,
        condicionesAdicionales: p.condicionesAdicionales,
        plazoEntregaDias: p.plazoEntregaDias,
        observacionesInternas: [p.observacionesInternas, `Emitida desde la pre-cotización ${p.codigo}.`].filter(Boolean).join("\n"),
        conCobro: p.conCobro,
        lineas: [],
      },
      p.tenantId,
      usuarioId,
    );
    await guardarExtras(this.prisma, c.id, { precotizacionId: id });
    await copiarProyectoCotizacion(this.prisma, id, c.id);
    await this.hito(p.tenantId, id, "precot_convertida", usuarioId, null, { cotizacionId: c.id, cotizacionCodigo: c.codigo });
    await this.hito(p.tenantId, c.id, "desde_precotizacion", usuarioId, null, { precotizacionId: id, precotizacionCodigo: p.codigo });
    return { ok: true, id: c.id, codigo: c.codigo, mensaje: `Cotización ${c.codigo} emitida desde ${p.codigo}. El laboratorio agrega los ensayos al responder.` };
  }

  /**
   * Reunión 1 · excepción del aviso «Cotizaciones aceptadas sin OT»: Comercial
   * indica por qué una aceptada no tendrá OT en el LIMS (o lo quita con null).
   */
  async marcarSinOt(id: string, tenantId: string | undefined, motivo: string | null, usuarioId?: string) {
    const cot: any = await this.detalle(id, tenantId);
    if (cot.estado !== "aceptada") throw new ConflictException(`La cotización ${cot.codigo} no está Aceptada.`);
    if (cot.ot) throw new ConflictException(`La cotización ${cot.codigo} ya tiene la OT ${cot.ot.codigo}.`);
    await this.prisma.$executeRawUnsafe(
      `UPDATE cotizacion SET sin_ot_motivo = $2, sin_ot_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END,
              sin_ot_por = CASE WHEN $2::text IS NULL THEN NULL ELSE $3::uuid END, updated_at = now() WHERE id = $1::uuid`,
      id,
      motivo,
      usuarioId ?? null,
    );
    await this.hito(cot.tenantId, id, motivo ? "sin_ot_excepcion" : "sin_ot_excepcion_quitada", usuarioId, motivo, {});
    return { ok: true, mensaje: motivo ? `La cotización ${cot.codigo} queda como excepción: no aparecerá en «aceptadas sin OT».` : `La cotización ${cot.codigo} vuelve al aviso «aceptadas sin OT».` };
  }

  /** Rechazo: solo cotizaciones históricas ('enviada'); las nuevas se anulan. */
  async rechazar(id: string, motivo: string, tenantId?: string) {
    const actual = await this.detalle(id, tenantId); // valida pertenencia al tenant
    validarTransicion("cotizacion", actual.estado, "rechazada");
    return this.prisma.cotizacion.update({
      where: { id },
      data: { estado: "rechazada", notas: motivo },
    });
  }

}
