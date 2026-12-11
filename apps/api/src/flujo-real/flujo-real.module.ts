import { Prisma } from "@prisma/client";
import { puedeExcepcionBateria } from "../bpch/comun/bateria";
import { emitirEvento } from "../common/eventos";
import { nombreItemInspeccion } from "../especificacion-tecnica/reglas-et";
import {
  BadRequestException,
  Body,
  ConflictException,
  ForbiddenException,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Patch,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CuerpoZod } from "../integracion/cuerpo-zod";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { BaseCrudService, DEV_TENANT } from "../common/base-crud.service";
import { BaseCrudController } from "../common/base-crud.controller";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso, RequierePermisoCrud } from "../auth/permisos.decorator";
import { OrdenInternaConsultaController, OrdenInternaController, OrdenInternaService } from "./orden-interna";
import { OiPendientesController, OiPendientesService } from "./oi-pendientes";
import { revisarBateria } from "../bpch/comun/bateria";
import { otEsBpch } from "../bpch/cabecera/cabecera-ot";
import { AlcanceService } from "../rbac/alcance.service";
import { PlantillaRenderModule } from "../plantilla-render/plantilla-render.module";
import { LaboratorioOtService } from "../ot/laboratorio-ot.service";
import { motivoNoCapturable } from "../laboratorio/flujo-resultado";
import { bloqueosQcDeOt, exigirQcParaEjecutar } from "../qc/qc-ejecucion";
import { conNombres, recalcularVeredictoMuestra } from "../laboratorio/laboratorio.module";
import { traducirFormula } from "../laboratorio/formula-legado";
import { EVALUACIONES, evaluacionDe, planEdicion, sinCondicion, tipoDatoDe, veredictoMuestra, type Especificacion, type TipoDato } from "../laboratorio/especificacion";
import { calcularCaptura, CapturaError, variablesDeCaptura } from "../laboratorio/captura-estandar";
import { condicionesSegunMetodo, explicacionFactor, leerReglasResultado } from "../laboratorio/reglas-resultado";
import { evaluarReglas, leerReglas, modoReglas, textoRegla, type AvisoAceptacion, type ModoReglas } from "../laboratorio/reglas-aceptacion";
import { pasosDeEnsayosIniciados, type PasoDeVersion } from "../common/circuito-version";
import { leerCondicion2, leerPlanClases } from "../laboratorio/requisito-compuesto";
import { aplicarEtAMuestra } from "../especificacion-tecnica/aplicar-et";
import { erroresAsignacion } from "../especificacion-tecnica/reglas-et";
import { descontarPorCaptura, faltantesDeCaptura, leerConfigConsumo } from "../consumibles/consumo-automatico";
import { advertenciaDeCaptura, calidadDeResultados, cerrarReanalisisAutomatico, leerConfigResultados, reanalisisAbierto, trasCaptura } from "../calidad/reanalisis";
import { criterioIndeterminado, leerCensurado, veredictoCensurado, veredictoNumerico, type CriterioIndeterminado } from "../laboratorio/veredicto";
import { erroresAgregarMetodos, erroresRegistro, muestrasPropuestas, proponerDesdeCotizacion, puedeAgregarMetodos, siguientesCodigos, type MetodoCatalogo } from "./registro-muestras";
import { leerMuestraDeLineas, leerMuestras } from "../cotizacion/cotizacion-s1";
import { enlaceOrdenesInternas, erroresRecepcion, normalizarRecepcion, recepcionIncompleta, selloRecepcion, type RecepcionNormalizada } from "./recepcion-muestra";
import { aplicarFactor, erroresFactor, expresionConFactor, factorDe } from "../laboratorio/factor";
import { planAjusteFactor } from "../laboratorio/ajuste-factor";
import { conTraza, exigeMotivoCorreccion, teniaValor } from "../laboratorio/traza";
import { RecepcionModule } from "../recepcion/recepcion.module";
import { EquiposModule, EquiposService } from "../equipos/equipos.module";
import { condicionesEnsayo, equipoObligatorio, equipoUsable, modoEquipo, type ModoEquipo } from "../laboratorio/equipo-captura";
import { RecepcionService, type ConfigRecepcionLab } from "../recepcion/recepcion.service";
import { AlcanceResultadoService } from "../rbac/alcance-resultado.service";
import { apruebaSinRevision, decidirAccionResultado, motivoMismoRevisor, type AccionResultado } from "../rbac/alcance-resultado";
import { retenerHasta, type RecepcionLabNormalizada } from "../recepcion/reglas-recepcion";
import { ReglasCapturaService } from "../formularios/reglas-captura.service";
import type { Variante } from "../formularios/variantes";

/**
 * Valor que escribe un formulario especializado (frente r2a): el dato primario
 * vive en su registro y aquí llega ya decidido (texto, número y veredicto).
 */
export interface OpcionesCapturaVariante {
  variante: Variante;
  registro: { valorTexto: string; valorNumerico?: number | null; veredicto: "cumple" | "no_cumple" | "pendiente" | "informativo"; observacion: string | null };
}

/**
 * =============================================================================
 * FLUJO REAL · API sobre las estructuras del ANALISIS_FLUJO_REAL (D1/D2/D4/D5).
 *
 * DDL fuente: packages/db/align_flujo_real.sql (ya aplicado). Modelos Prisma:
 * SolicitudCosteo, OrdenInterna, FormatoInforme, DecisionConformidad y las
 * columnas nuevas de OrdenTrabajo (faseRegistro/estadoOt/…) y Cotizacion
 * (viaCosteo/utilidadPct/…). NO se toca la app viva.
 *
 * Rutas:
 *   solicitud-costeo/…            · CRUD costeo por laboratorio (D2)
 *   ordenes-internas/…           · CRUD órdenes internas + correlativo OI (D4)
 *   formatos-informe/…           · CRUD formatos + /sugerir (D5)
 *   flujo/ot/:id/…               · acciones de la OT dual (D1) + decisión (D5)
 *   costeo/cotizaciones/:id/consolidar · consolida el camino (b) del costeo (D2)
 *
 * Permisos RBAC reales (seed_rbac.sql / align_rbac.sql):
 *   · cotizacion.ver / cotizacion.crear  → costeo (no existe cotizacion.gestionar;
 *     cotizacion.crear es el permiso de escritura real del dominio cotización).
 *   · muestra.ver / catalogo.gestionar   → formatos de informe.
 *   · ot.crear                           → acciones de ciclo de vida de la OT.
 *   · certificado.emitir                 → decisión/atestación de conformidad.
 * =============================================================================
 */

/** Cliente con el que se escribe: el servicio o la transacción en curso. */
type Db = PrismaService | Prisma.TransactionClient;

/** Permisos RBAC reales usados por este módulo. */
const PERM = {
  costeoVer: "cotizacion.ver",
  costeoGestionar: "cotizacion.crear",
  formatoVer: "muestra.ver",
  formatoGestionar: "catalogo.gestionar",
  otGestionar: "ot.crear",
  decisionEmitir: "certificado.emitir",
} as const;

/** Exige al menos uno de los permisos (SUPERADMIN pasa siempre, como en PermisoGuard). */
function exigirAlguno(req: any, permisos: string[]) {
  const roles: string[] = req?.user?.roles ?? [];
  if (roles.includes("SUPERADMIN")) return;
  const tiene: string[] = req?.user?.permisos ?? [];
  if (!permisos.some((p) => tiene.includes(p)))
    throw new ForbiddenException(`Permiso insuficiente. Requiere uno de: ${permisos.join(", ")}`);
}

/** Extrae el tenant del usuario autenticado; en dev cae al tenant por defecto. */
function tenantDe(req: any): string {
  return req?.user?.tenantId ?? DEV_TENANT;
}

/* ============================ D2 · SOLICITUD DE COSTEO ============================ */

@Injectable()
export class SolicitudCosteoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "solicitudCosteo",
      search: ["glosa", "estado"],
      orderBy: { createdAt: "desc" },
      tenant: true,
      softDelete: true,
    });
  }
}
const SolicitudCosteoCreate = z.object({
  cotizacionId: z.string().uuid(),
  familiaId: z.string().uuid().optional(),
  catElementoId: z.string().uuid().optional(),
  catEnsayoId: z.string().uuid().optional(),
  glosa: z.string().optional(),
  horasHombre: z.number().nonnegative().default(0),
  costoDirecto: z.number().nonnegative().default(0),
  estado: z.enum(["solicitado", "estimado", "consolidado"]).default("solicitado"),
});
@ApiTags("solicitud-costeo")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("solicitud-costeo")
@RequierePermisoCrud({
  ver: PERM.costeoVer,
  crear: PERM.costeoGestionar,
  editar: PERM.costeoGestionar,
  eliminar: PERM.costeoGestionar,
})
export class SolicitudCosteoController extends BaseCrudController {
  protected createSchema = SolicitudCosteoCreate;
  protected updateSchema = SolicitudCosteoCreate.partial();
  constructor(protected svc: SolicitudCosteoService) {
    super();
  }
}

/* ============================ D4 · ORDEN INTERNA ============================ */
// Servicio y controladores en ./orden-interna.ts (reglas en ./orden-interna.reglas.ts).
export { OrdenInternaController, OrdenInternaConsultaController, OrdenInternaService };

/* ============================ D5 · FORMATOS DE INFORME ============================ */

@Injectable()
export class FormatoInformeService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "formatoInforme",
      search: ["codigo", "descripcion"],
      orderBy: { codigo: "asc" },
      tenant: true,
      softDelete: true,
    });
  }

  /**
   * Devuelve el/los formato(s) que casan con veredicto × organismo × destino.
   * Filtra solo por los campos presentes: si `destino` viene vacío se ignora
   * (no exige destino NULL), de modo que casa cualquier formato de ese
   * veredicto/organismo. Devuelve un ARRAY.
   */
  async sugerir(
    tenantId: string,
    veredicto?: string,
    organismo?: string,
    destino?: string,
  ) {
    return this.prisma.formatoInforme.findMany({
      where: {
        tenantId,
        deletedAt: null,
        activo: true,
        ...(veredicto ? { veredicto } : {}),
        ...(organismo ? { organismo } : {}),
        ...(destino ? { destino } : {}),
      },
      orderBy: { codigo: "asc" },
    });
  }
}

const FormatoInformeCreate = z.object({
  codigo: z.string().min(1).max(20),
  descripcion: z.string().min(1).max(200),
  veredicto: z.enum(["cumple", "no_cumple", "inspeccion"]).optional(),
  organismo: z.enum(["OCC", "OI"]).optional(),
  destino: z.enum(["cliente", "DGMN"]).optional(),
  activo: z.boolean().default(true),
});

/**
 * `formatos-informe/sugerir` va en un controlador PROPIO declarado ANTES del
 * CRUD en el array de controllers, para que su ruta estática se registre antes
 * que el `@Get(":id")` heredado del BaseCrudController (si no, ParseUUIDPipe
 * intentaría parsear "sugerir" como UUID y respondería 400).
 */
@ApiTags("formatos-informe")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("formatos-informe")
export class FormatoInformeSugerirController {
  constructor(private readonly svc: FormatoInformeService) {}

  @Get("sugerir")
  @RequierePermiso(PERM.formatoVer)
  @ApiOperation({ summary: "Formatos que casan con veredicto/organismo/destino (array)" })
  sugerir(
    @Query("veredicto") veredicto: string | undefined,
    @Query("organismo") organismo: string | undefined,
    @Query("destino") destino: string | undefined,
    @Req() req: any,
  ) {
    return this.svc.sugerir(tenantDe(req), veredicto, organismo, destino);
  }
}

@ApiTags("formatos-informe")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("formatos-informe")
@RequierePermisoCrud({
  ver: PERM.formatoVer,
  crear: PERM.formatoGestionar,
  editar: PERM.formatoGestionar,
  eliminar: PERM.formatoGestionar,
})
export class FormatoInformeController extends BaseCrudController {
  protected createSchema = FormatoInformeCreate;
  protected updateSchema = FormatoInformeCreate.partial();
  constructor(protected svc: FormatoInformeService) {
    super();
  }
}

/* ============================ D1 · ACCIONES DE LA OT DUAL ============================ */

/**
 * Máquina de estados REAL de la OT (columna estado_ot), independiente del
 * `estado` legacy (que valida common/estados.ts). Vocabulario del align:
 *   en_espera → registrado → activo → (cumple | no_cumple) → cerrada
 */
const TRANSICIONES_ESTADO_OT: Record<string, readonly string[]> = {
  en_espera: ["registrado"],
  registrado: ["activo"],
  activo: ["cumple", "no_cumple"],
  cumple: ["cerrada"],
  no_cumple: ["cerrada"],
  cerrada: [],
};
const ESTADOS_OT = Object.keys(TRANSICIONES_ESTADO_OT);

const RegistrarDefinitivoBody = z.object({
  catElementoId: z.string().uuid().optional(),
  elementoGenerico: z.string().max(240).optional(),
});
const TransicionBody = z.object({
  estadoOt: z.enum(["en_espera", "registrado", "activo", "cumple", "no_cumple", "cerrada"]),
});
const DecisionBody = z.object({
  veredicto: z.enum(["cumple", "no_cumple", "inspeccion"]),
  organismo: z.enum(["OCC", "OI"]),
  destino: z.enum(["cliente", "DGMN"]).optional(),
  atestadoPor: z.string().max(120).optional(),
  observaciones: z.string().optional(),
});

@Injectable()
export class FlujoOtService {
  constructor(private readonly prisma: PrismaService) {}

  private async otDelTenant(id: string, tenantId: string) {
    const ot = await this.prisma.ordenTrabajo.findFirst({ where: { id, tenantId } });
    if (!ot) throw new NotFoundException(`Orden de trabajo ${id} no encontrada`);
    return ot;
  }

  /** Genérico/En Espera → Definitivo/Registrado (registro técnico). */
  async registrarDefinitivo(
    id: string,
    body: z.infer<typeof RegistrarDefinitivoBody>,
    tenantId: string,
  ) {
    const ot = await this.otDelTenant(id, tenantId);
    if (ot.estadoOt !== "en_espera") {
      throw new ConflictException(
        `La OT no está 'en_espera' (estado actual: '${ot.estadoOt}'); no se puede registrar como definitiva.`,
      );
    }
    return this.prisma.ordenTrabajo.update({
      where: { id },
      data: {
        faseRegistro: "definitivo",
        estadoOt: "registrado",
        registradoAt: new Date(),
        ...(body.catElementoId !== undefined ? { catElementoId: body.catElementoId } : {}),
        ...(body.elementoGenerico !== undefined ? { elementoGenerico: body.elementoGenerico } : {}),
      },
    });
  }

  /** Transición validada contra la máquina real de estado_ot. */
  async transicion(id: string, nuevo: string, tenantId: string) {
    const ot = await this.otDelTenant(id, tenantId);
    if (!ESTADOS_OT.includes(nuevo)) {
      throw new ConflictException(
        `Estado '${nuevo}' no válido. Estados: ${ESTADOS_OT.join(", ")}.`,
      );
    }
    const actual = ot.estadoOt;
    if (actual === nuevo) return ot; // no-op
    const permitidos = TRANSICIONES_ESTADO_OT[actual] ?? [];
    if (!permitidos.includes(nuevo)) {
      throw new ConflictException(
        `Transición inválida de estado_ot: '${actual}' → '${nuevo}'. ` +
          (permitidos.length
            ? `Desde '${actual}' solo se permite: ${permitidos.join(", ")}.`
            : `'${actual}' es un estado final.`),
      );
    }
    return this.prisma.ordenTrabajo.update({
      where: { id },
      data: {
        estadoOt: nuevo,
        ...(nuevo === "registrado" ? { registradoAt: new Date() } : {}),
        ...(nuevo === "cerrada" ? { fechaCierre: new Date() } : {}),
      },
    });
  }

  /** Decisión/Atestación de conformidad (D5): elige el formato que casa. */
  async decision(id: string, body: z.infer<typeof DecisionBody>, tenantId: string) {
    await this.otDelTenant(id, tenantId);
    // Resuelve el formato por veredicto × organismo × destino (si se indica).
    const formato = await this.prisma.formatoInforme.findFirst({
      where: {
        tenantId,
        deletedAt: null,
        activo: true,
        veredicto: body.veredicto,
        organismo: body.organismo,
        ...(body.destino ? { destino: body.destino } : {}),
      },
      orderBy: { codigo: "asc" },
    });
    const decision = await this.prisma.decisionConformidad.create({
      data: {
        tenantId,
        otId: id,
        veredicto: body.veredicto,
        organismo: body.organismo,
        destino: body.destino ?? null,
        formatoId: formato?.id ?? null,
        atestadoPor: body.atestadoPor ?? null,
        atestadoAt: new Date(),
        observaciones: body.observaciones ?? null,
      },
    });
    return { ...decision, formato };
  }
}

@ApiTags("flujo-ot")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("flujo/ot")
export class FlujoOtController {
  constructor(private readonly svc: FlujoOtService) {}

  @Patch(":id/registrar-definitivo")
  @RequierePermiso(PERM.otGestionar)
  @ApiOperation({ summary: "OT Genérico/En Espera → Definitivo/Registrado" })
  registrarDefinitivo(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: any,
  ) {
    return this.svc.registrarDefinitivo(id, RegistrarDefinitivoBody.parse(body), tenantDe(req));
  }

  @Patch(":id/transicion")
  @RequierePermiso(PERM.otGestionar)
  @ApiOperation({ summary: "Transición de estado_ot (máquina real, rechaza saltos)" })
  transicion(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { estadoOt } = TransicionBody.parse(body);
    return this.svc.transicion(id, estadoOt, tenantDe(req));
  }

  @Post(":id/decision")
  @RequierePermiso(PERM.decisionEmitir)
  @ApiOperation({ summary: "Decisión/Atestación de conformidad (elige formato)" })
  decision(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.decision(id, DecisionBody.parse(body), tenantDe(req));
  }
}

/* ============================ D2 · CONSOLIDACIÓN DE COSTEO ============================ */

@Injectable()
export class CosteoService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Consolida el camino (b): Σ costoDirecto de las solicitud_costeo → costos
   * directos; %Admin (gastosAdminPct) → subtotal admin; %Utilidad (utilidadPct)
   * → utilidadMonto; escribe total y via_costeo='estimacion' en la cotización.
   */
  async consolidar(cotizacionId: string, tenantId: string) {
    const cot = await this.prisma.cotizacion.findFirst({
      where: { id: cotizacionId, tenantId },
    });
    if (!cot) throw new NotFoundException(`Cotización ${cotizacionId} no encontrada`);

    const solicitudes = await this.prisma.solicitudCosteo.findMany({
      where: { cotizacionId, tenantId, deletedAt: null },
      select: { costoDirecto: true },
    });

    const costosDirectos = solicitudes.reduce((s, r) => s + Number(r.costoDirecto), 0);
    const adminPct = Number(cot.gastosAdminPct);
    const utilidadPct = Number(cot.utilidadPct);
    const admin = costosDirectos * (adminPct / 100);
    const subtotalAdmin = costosDirectos + admin;
    const utilidad = subtotalAdmin * (utilidadPct / 100);
    const total = subtotalAdmin + utilidad;

    const round2 = (n: number) => Math.round(n * 100) / 100;

    await this.prisma.$transaction([
      this.prisma.cotizacion.update({
        where: { id: cotizacionId },
        data: {
          viaCosteo: "estimacion",
          costosDirectosTotal: round2(costosDirectos),
          gastosAdminMonto: round2(admin),
          utilidadMonto: round2(utilidad),
          total: round2(total),
        },
      }),
      this.prisma.solicitudCosteo.updateMany({
        where: { cotizacionId, tenantId, deletedAt: null },
        data: { estado: "consolidado" },
      }),
    ]);

    return {
      costosDirectos: round2(costosDirectos),
      admin: round2(admin),
      utilidad: round2(utilidad),
      total: round2(total),
    };
  }
}

@ApiTags("costeo")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("costeo/cotizaciones")
export class CosteoController {
  constructor(private readonly svc: CosteoService) {}

  @Post(":id/consolidar")
  @RequierePermiso(PERM.costeoGestionar)
  @ApiOperation({ summary: "Consolida costeo (b): ΣcostoDirecto + %Admin + %Utilidad" })
  consolidar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.consolidar(id, tenantDe(req));
  }
}

/* ============================ PUENTE · CATÁLOGO v2 -> FLUJO OPERATIVO ============================ */

/**
 * Puente entre el catálogo v2 (cascada: cat_metodo -> cat_analito ->
 * cat_especificacion) y la captura operativa (`resultado`). Materializa los
 * MÉTODOS elegidos del panel de una muestra como filas `resultado` por analizar
 * —una por cada analito del método— arrastrando ESPECIFICACIÓN (Mín/Nominal/Máx)
 * y FÓRMULA como copia congelada del catálogo, y habilita captura -> veredicto.
 *
 * Columnas físicas: packages/db/align_puente_catalogo.sql (resultado.cat_*,
 * limite_*, formula; muestra.cat_elemento_id). Los resultados del puente dejan
 * `analito_id` (legacy) en NULL y usan `cat_analito_id`.
 */
const GenerarAnalisisBody = z.object({
  muestraId: z.string().uuid(),
  metodoIds: z.array(z.string().uuid()).min(1),
});
/**
 * Captura estándar de un ensayo (ver laboratorio/captura-estandar.ts): valor
 * directo, réplicas o lecturas con los campos del método; en atributos,
 * Cumple / No cumple con observación.
 */
const celda = z.union([z.number().finite(), z.string().max(40), z.null()]);
export const CapturarValorBody = z
  .object({
    valor: z.union([z.number().finite(), z.string().max(120)]).optional(),
    replicas: z.array(z.number().finite()).max(100).optional(),
    replicasTexto: z.string().max(4000).optional(),
    lecturas: z.array(z.record(z.string().regex(/^[Cc]\d{1,2}$/), celda)).max(100).optional(),
    variables: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.number().finite()).optional(),
    atributo: z.enum(["cumple", "no_cumple"]).optional(),
    observacion: z.string().max(2000).optional(),
    /** Valor de la segunda condición del requisito («X kgf con Y mm»), si el ensayo la tiene. */
    valorCondicion2: z.union([z.number().finite(), z.string().max(40), z.null()]).optional(),
    /** Motivo de la corrección (obligatorio al cambiar un valor ya capturado). */
    motivo: z.string().trim().max(1000).optional(),
    /**
     * Equipo usado y condiciones del ensayo (laboratorio/equipo-captura.ts):
     * equipo apto del laboratorio (obligatorio según el método o el parámetro
     * captura_equipo.obligatorio), fecha y hora del ensayo, T, HR e incertidumbre.
     */
    equipoId: z.string().uuid().nullable().optional(),
    fechaEnsayo: z.string().max(40).nullable().optional(),
    temperatura: z.number().finite().nullable().optional(),
    humedad: z.number().finite().nullable().optional(),
    incertidumbre: z.string().max(60).nullable().optional(),
    /**
     * Reglas de aceptación del método no cumplidas (duplicados, peso constante):
     * con el parámetro captura_reglas.modo = avisar, la primera vez se responde
     * 409 con los avisos y el analista confirma reenviando con `true`.
     */
    confirmarAvisos: z.boolean().optional(),
    /**
     * «Solo el valor final» en un método con lecturas y fórmula: el valor (o sus
     * réplicas) ya viene calculado; no se evalúan las reglas de aceptación.
     */
    valorFinal: z.boolean().optional(),
  });

/** Factor de la fórmula del ensayo en esta OT (resultado.factor). valor NULL = quitarlo. */
const FactorBody = z.object({
  valor: z.number().finite().nullable(),
  operacion: z.enum(["multiplicar", "dividir"]).nullable().optional(),
  descripcion: z.string().trim().max(120).nullable().optional(),
  motivo: z.string().trim().min(5, "Indique el motivo del ajuste del factor (mínimo 5 caracteres).").max(1000),
  /** Aplicar a todos los ensayos de la OT con el mismo método (que aún se puedan corregir). */
  todoElMetodo: z.boolean().optional(),
});

/** Especificación de la orden (lo que el catálogo no trae, o lo que cambia la jefatura). */
const texto120 = z.string().max(120).nullable().optional();
const EspecificacionBody = z.object({
  limiteInf: texto120,
  nominal: texto120,
  limiteSup: texto120,
  unidad: z.string().max(30).nullable().optional(),
  requisito: z.string().max(2000).nullable().optional(),
  tipoDato: z.enum(["numerico", "atributo"]).optional(),
  formula: z.string().max(500).nullable().optional(),
  /** Con condición, requisito sin condición o solo resultado (jefatura). */
  evaluacion: z.enum(EVALUACIONES).optional(),
  /** Motivo (obligatorio cuando la jefatura cambia lo que vino del catálogo o la fórmula). */
  motivo: z.string().trim().max(1000).optional(),
});

/** Parsea un texto de límite a número; NULL si no es numérico ('cumple', ''…). */
function aNumero(v?: string | null): number | null {
  if (v == null) return null;
  const s = String(v).trim().replace(",", ".");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Lee el valor capturado: número (admite coma decimal chilena «12,4») o texto
 * cualitativo («Cumple», «Ausente»). Un texto que PARECE número pero no se
 * entiende («1.234,5», «12,4,5») se rechaza en vez de guardarse como texto y
 * quedar «pendiente» sin aviso.
 */
export function leerValorCaptura(valor: number | string): number | string {
  if (typeof valor === "number") return valor;
  const s = valor.trim();
  if (/^[+-]?(\d+([.,]\d+)?|[.,]\d+)$/.test(s)) return Number(s.replace(",", "."));
  if (/^[\d\s.,+-]+$/.test(s))
    throw new BadRequestException(
      `No se entiende «${s}» como número: use un solo separador decimal (coma o punto) y sin separador de miles.`,
    );
  return s;
}

/**
 * Referencia CUALITATIVA normalizada de un límite/nominal: devuelve el texto en
 * minúsculas y sin espacios sobrantes SOLO si NO es numérico (p.ej. 'Cumple',
 * 'Declarado', 'Ausente'). Si es numérico o vacío, devuelve NULL (no sirve como
 * referencia cualitativa). */
function refCualitativa(v?: string | null): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === "") return null;
  if (aNumero(s) != null) return null; // es numérico -> no es referencia textual
  return s.toLowerCase();
}

/**
 * Analitos que la E.T. de la muestra (o, si no tiene, la de su OT) pide de cada
 * método: Map<método, Set<analito>>. Un punto sin analito no restringe su método.
 */
async function analitosDelPlanEt(db: Db, muestraId: string): Promise<Map<string, Set<string>>> {
  const filas = await db.$queryRawUnsafe<{ metodo: string; analito: string | null }[]>(
    `SELECT p.cat_metodo_id::text AS metodo, p.cat_analito_id::text AS analito
       FROM muestra m
       LEFT JOIN orden_trabajo o ON o.id = m.ot_id
       JOIN especificacion_tecnica_punto p ON p.et_id = COALESCE(m.et_id, o.et_id)
      WHERE m.id = $1::uuid AND p.cat_metodo_id IS NOT NULL`,
    muestraId,
  );
  const plan = new Map<string, Set<string>>();
  const libres = new Set<string>();
  for (const f of filas) {
    if (!f.analito) libres.add(f.metodo);
    else (plan.get(f.metodo) ?? plan.set(f.metodo, new Set()).get(f.metodo)!).add(f.analito);
  }
  for (const m of libres) plan.delete(m);
  return plan;
}

/** B-005: deja solo los analitos que el plan de la E.T. pide (los métodos fuera del plan, completos). */
export function filtrarAnalitosPorPlan<T extends { id: string; metodoId: string }>(analitos: T[], plan: Map<string, Set<string>>): T[] {
  return analitos.filter((a) => !plan.has(a.metodoId) || plan.get(a.metodoId)!.has(a.id));
}

@Injectable()
export class PuenteAnalisisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
    private readonly labs: LaboratorioOtService,
    private readonly equipos: EquiposService,
    private readonly alcanceResultado: AlcanceResultadoService,
    private readonly reglasCaptura: ReglasCapturaService,
  ) {}

  /** Veredicto de un «< LD» indeterminado (parámetro captura_ld.indeterminado; por defecto pendiente). */
  private async criterioLd(tenantId: string): Promise<CriterioIndeterminado> {
    const f = await this.prisma.$queryRawUnsafe<{ valor: string | null }[]>(
      `SELECT valor FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = 'captura_ld' AND codigo = 'indeterminado' AND activo`,
      tenantId,
    );
    return criterioIndeterminado(f[0]?.valor);
  }

  /** ¿Avisar o impedir si no se cumplen las reglas de aceptación del método? (captura_reglas.modo; SAL-17). */
  private async modoReglas(tenantId: string): Promise<ModoReglas> {
    const f = await this.prisma.$queryRawUnsafe<{ valor: string | null }[]>(
      `SELECT valor FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = 'captura_reglas' AND codigo = 'modo' AND activo`,
      tenantId,
    );
    return modoReglas(f[0]?.valor);
  }

  /** Decimales del resultado y condiciones ambientales del método (R7, R8). */
  private async reglasResultadoDe(catMetodoId: string | null) {
    if (!catMetodoId) return leerReglasResultado(null);
    const [m] = await this.prisma.$queryRawUnsafe<{ decimales_resultado: number | null; condiciones_ambientales: string | null }[]>(
      `SELECT decimales_resultado, condiciones_ambientales FROM cat_metodo WHERE id = $1::uuid`,
      catMetodoId,
    );
    return leerReglasResultado(m);
  }

  /** Reglas de aceptación y valores por defecto de las lecturas del método (ALI-D4). */
  private async capturaDelMetodo(catMetodoId: string | null, resultadoId?: string) {
    if (!catMetodoId) return { reglas: [], camposDefecto: null as Record<string, number> | null };
    const [m] = await this.prisma.$queryRawUnsafe<{ reglas_captura: unknown }[]>(
      `SELECT reglas_captura FROM cat_metodo WHERE id = $1::uuid`,
      catMetodoId,
    );
    const iniciado = resultadoId ? (await pasosDeEnsayosIniciados(this.prisma, [resultadoId])).get(resultadoId) : undefined;
    const pasos = iniciado?.pasos ?? await this.prisma.$queryRawUnsafe<{ valor_defecto: string | number | null }[]>(
      `SELECT valor_defecto FROM paso_metodo WHERE cat_metodo_id = $1::uuid AND activo AND deleted_at IS NULL ORDER BY orden, created_at`,
      catMetodoId,
    );
    const camposDefecto: Record<string, number> = {};
    pasos.forEach((p, i) => {
      if (p.valor_defecto != null && Number.isFinite(Number(p.valor_defecto))) camposDefecto[`C${i + 1}`] = Number(p.valor_defecto);
    });
    return { reglas: leerReglas(m?.reglas_captura), camposDefecto: Object.keys(camposDefecto).length ? camposDefecto : null };
  }

  /** Modo de obligatoriedad del equipo en la captura (parámetro captura_equipo.obligatorio). */
  private async modoEquipo(tenantId: string): Promise<ModoEquipo> {
    const f = await this.prisma.$queryRawUnsafe<{ valor: string | null }[]>(
      `SELECT valor FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = 'captura_equipo' AND codigo = 'obligatorio' AND activo`,
      tenantId,
    );
    return modoEquipo(f[0]?.valor);
  }

  /**
   * Equipos que se pueden elegir al capturar en la OT: los del laboratorio de la
   * OT, los de los laboratorios de quien captura y el equipamiento común, con su
   * aptitud (calibración vigente y operativo). Los no aptos se listan para
   * explicar por qué no se pueden usar.
   */
  async equiposDeOt(otId: string, tenantId: string, req: any) {
    // El laboratorio de destino de una orden interna también captura en la OT (con sus equipos).
    const ot = await this.prisma.ordenTrabajo.findFirst({ where: { id: otId, tenantId } });
    if (!ot) throw new NotFoundException(`Orden de trabajo ${otId} no encontrada`);
    const vista = await this.alcanceResultado.alcanceEnOt(req, ot, "resultado.crear");
    const delUsuario = await this.alcance.filtroUnidades(req, "resultado.crear");
    // Laboratorios dueños de los ensayos que el usuario trabaja en esta OT (D02-28): cada
    // ensayo ofrece los equipos de SU laboratorio y los comunes (equipoUsable).
    const duenos = await this.alcanceResultado.labsDeOt(otId, tenantId);
    const labs = new Set<string>();
    // Solo los laboratorios donde el usuario captura (resultado.crear): el responsable de la OT
    // ve los derivados en solo lectura y no recibe los equipos del destino.
    for (const d of duenos.values())
      if (d.unidadId && (vista.todo || vista.labs.has(d.unidadId)) && (delUsuario === null || delUsuario.includes(d.unidadId))) labs.add(d.unidadId);
    if (!labs.size && ot.unidadPrincipal) labs.add(ot.unidadPrincipal);
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.id, e.codigo, e.nombre, e.modelo, e.serie, e.estado, e.unidad_id AS "unidadId", u.codigo AS "unidadCodigo",
              to_char(e.proxima_calibracion, 'YYYY-MM-DD') AS "proximaCalibracion",
              (e.estado = 'operativo' AND e.proxima_calibracion IS NOT NULL AND e.proxima_calibracion >= CURRENT_DATE) AS apto,
              (e.proxima_calibracion IS NOT NULL AND e.proxima_calibracion < CURRENT_DATE) AS vencida
         FROM equipo e LEFT JOIN unidad u ON u.id = e.unidad_id
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL
          AND (e.unidad_id IS NULL OR e.unidad_id = ANY($2::uuid[]) OR ($3::boolean AND ($4::uuid[] IS NULL OR e.unidad_id = ANY($4::uuid[]))))
        ORDER BY (e.unidad_id = ANY($2::uuid[])) DESC NULLS LAST, e.codigo
        LIMIT 300`,
      tenantId,
      [...labs],
      // Sin laboratorio dueño (OT sin laboratorio): los equipos de quien captura.
      !ot.unidadPrincipal,
      delUsuario,
    );
    const motivo = (e: any) =>
      e.apto
        ? null
        : e.estado === "en_calibracion"
          ? "En calibración"
          : e.estado === "fuera_servicio"
            ? "Fuera de servicio"
            : e.estado !== "operativo"
              ? `No operativo (${e.estado})`
              : e.vencida
                ? `Calibración vencida el ${String(e.proximaCalibracion).split("-").reverse().join("-")}`
                : "Sin calibración registrada";
    return {
      otId,
      modo: await this.modoEquipo(tenantId),
      // Cada equipo lleva su unidad: la pantalla ofrece en cada ensayo los de su laboratorio (laboratorioId) y los comunes.
      equipos: filas.map((e) => ({ ...e, apto: !!e.apto, vencida: !!e.vencida, motivo: motivo(e) })),
    };
  }

  /**
   * OT del tenant y dentro del alcance del usuario (404 / 403). Se lee con `db`:
   * dentro de la transacción que crea la OT con sus muestras (B-001) la OT aún
   * no es visible fuera de ella.
   */
  private async otEnAlcance(otId: string, tenantId: string, req: any, db: Db = this.prisma) {
    const ot = await db.ordenTrabajo.findFirst({ where: { id: otId, tenantId } });
    if (!ot) throw new NotFoundException(`Orden de trabajo ${otId} no encontrada`);
    await this.alcance.exigirUnidad(req, ot.unidadPrincipal, `la OT ${ot.codigo}`);
    return ot;
  }

  private async muestraDeOt(otId: string, muestraId: string, tenantId: string, db: Db = this.prisma) {
    const muestra = await db.muestra.findFirst({
      where: { id: muestraId, tenantId, deletedAt: null },
    });
    if (!muestra) throw new NotFoundException(`Muestra ${muestraId} no encontrada`);
    if (muestra.otId !== otId)
      throw new ConflictException(
        `La muestra ${muestraId} no pertenece a la OT ${otId} (pertenece a ${muestra.otId ?? "ninguna"}).`,
      );
    return muestra;
  }

  /**
   * Genera los resultados por analizar de una muestra a partir de los métodos
   * (cat_metodo) elegidos del panel. Idempotente: no duplica un resultado ya
   * existente para el par (muestra, cat_analito). Devuelve nº creados/omitidos.
   */
  async generarAnalisis(
    otId: string,
    body: z.infer<typeof GenerarAnalisisBody>,
    tenantId: string,
    req?: any,
    /** Transacción en curso (registro de muestras o de lotes BPCH): todo o nada. */
    db: Db = this.prisma,
    /**
     * `sinAlcanceOt`: quien llama ya comprobó otro alcance (el laboratorio de
     * destino de una orden interna, que no tiene la OT de origen en su alcance).
     */
    opts: { sinAlcanceOt?: boolean } = {},
  ) {
    // La OT debe existir en el tenant y estar en el alcance del usuario.
    const ot = opts.sinAlcanceOt
      ? await db.ordenTrabajo.findFirst({ where: { id: otId, tenantId } }).then((o) => {
          if (!o) throw new NotFoundException(`Orden de trabajo ${otId} no encontrada`);
          return o;
        })
      : await this.otEnAlcance(otId, tenantId, req, db);
    const muestra = await this.muestraDeOt(otId, body.muestraId, tenantId, db);

    // Una OT que aún no tiene laboratorio (p. ej. creada antes de esta
    // versión) lo toma de los métodos pedidos, si todos apuntan al mismo.
    if (!ot.unidadPrincipal) {
      const d = await this.labs.deducir(tenantId, { catMetodoIds: body.metodoIds });
      if (d.unidad)
        await this.labs.fijar(db as PrismaService, {
          tenantId,
          otId,
          unidad: d.unidad,
          usuarioId: req?.user?.sub,
          origen: "metodos_de_la_muestra",
        });
    }

    // Analitos de los métodos pedidos (validando que son del tenant).
    const todosAnalitos = await db.catAnalito.findMany({
      where: {
        tenantId,
        deletedAt: null,
        activo: true,
        metodoId: { in: body.metodoIds },
      },
    });
    // B-005 (EP-03 1.3): si la E.T. que rige la muestra (o la OT) nombra analitos
    // concretos de un método, solo se generan esos; el resto del método no aplica.
    const delPlan = await analitosDelPlanEt(db, muestra.id);
    const analitos = filtrarAnalitosPorPlan(todosAnalitos, delPlan);

    // Resultados del puente ya existentes para esta muestra (idempotencia).
    const yaExisten = await db.resultado.findMany({
      where: { muestraId: muestra.id, deletedAt: null, catAnalitoId: { not: null } },
      select: { catAnalitoId: true },
    });
    const existentes = new Set(yaExisten.map((r) => r.catAnalitoId));

    // Factor por defecto de cada método: se copia al ensayo (ajustable en la OT).
    const metodosFactor = await db.catMetodo.findMany({
      where: { id: { in: body.metodoIds }, tenantId },
      select: { id: true, factorValor: true, factorOperacion: true, factorDescripcion: true },
    });
    const factorMetodo = new Map(metodosFactor.map((m) => [m.id, factorDe(m.factorValor, m.factorOperacion, m.factorDescripcion)]));

    let creados = 0;
    let omitidos = 0;
    for (const a of analitos) {
      if (existentes.has(a.id)) {
        omitidos++;
        continue;
      }
      // Especificación: preferimos la 'estandar'; si no, cualquiera; si no hay,
      // caemos a los rangos del propio analito (cat_analito.rango_*).
      const espec =
        (await db.catEspecificacion.findFirst({
          where: { analitoId: a.id, tenantId, deletedAt: null, activo: true, ambito: "estandar" },
        })) ??
        (await db.catEspecificacion.findFirst({
          where: { analitoId: a.id, tenantId, deletedAt: null, activo: true },
          orderBy: { createdAt: "asc" },
        }));

      const primero = (...vs: (string | null | undefined)[]) => {
        for (const v of vs) if (v != null && String(v).trim() !== "") return String(v).trim();
        return null;
      };
      const limiteInf = primero(espec?.limiteInf, a.rangoMin);
      const nominal = primero(espec?.nominal, a.rangoNominal);
      const limiteSup = primero(espec?.limiteSup, a.rangoMax);
      const unidad = primero(espec?.unidad, a.unidad);
      // Requisito de texto («Tafetán», «Grado 4/5 mín.») + su norma («Nch 1597»).
      const requisito = primero(espec?.requisitos)
        ? `${espec!.requisitos!.trim()}${primero(espec?.texto) ? ` (${espec!.texto!.trim()})` : ""}`
        : null;
      const tipoDato = tipoDatoDe({ limiteInf, nominal, limiteSup, requisito });
      // Con condición (null), requisito sin condición o solo resultado: lo fija el catálogo.
      const evaluacion = espec?.evaluacion && sinCondicion(espec.evaluacion) ? espec.evaluacion : null;
      // La fórmula se guarda ya en la sintaxis del motor (traducida del LIMS
      // antiguo cuando se puede); la original queda en la copia del catálogo.
      const trad = traducirFormula(a.formula);
      const factor = factorMetodo.get(a.metodoId) ?? null;

      await conTraza(db, { usuarioId: req?.user?.sub, origen: "registro" }, (tx) => tx.resultado.create({
        data: {
          ...(factor
            ? { factorValor: factor.valor, factorOperacion: factor.operacion, factorDescripcion: factor.descripcion ?? null, factorOrigen: "metodo" }
            : {}),
          otId,
          muestraId: muestra.id,
          analitoId: null, // resultado del PUENTE: usa cat_analito_id
          catMetodoId: a.metodoId,
          catAnalitoId: a.id,
          unidad,
          formula: trad.expr,
          limiteInf,
          nominal,
          limiteSup,
          requisito,
          tipoDato,
          evaluacion,
          especOrigen: "catalogo",
          especCatalogo: {
            limiteInf, nominal, limiteSup, unidad, requisito, tipoDato, evaluacion,
            formula: trad.expr,
            ...(a.formula && !trad.expr ? { formulaLegado: a.formula, formulaMotivo: trad.motivo ?? null } : {}),
          },
          veredicto: "pendiente",
          // Pedido pero aún sin valor: no cuenta como «por revisar».
          estado: "pendiente",
        },
      }));
      existentes.add(a.id);
      creados++;
    }

    // La E.T. del cliente que rige la muestra (o la OT) manda sobre el catálogo en
    // los ensayos recién generados (EP-03 0.5, EP-05 5.1): especificacion-tecnica/aplicar-et.ts.
    const et = creados ? await aplicarEtAMuestra(db, tenantId, muestra.id, { soloNuevos: true, usuarioId: req?.user?.sub ?? null }) : null;

    await recalcularVeredictoMuestra(db as PrismaService, muestra.id);
    return {
      otId,
      muestraId: muestra.id,
      especificacionTecnica: et,
      metodosSolicitados: body.metodoIds.length,
      analitosEncontrados: analitos.length,
      creados,
      omitidos,
    };
  }

  /**
   * Captura el valor de un resultado del puente y calcula el veredicto.
   * Reglas (aditivas, compatibles con el comportamiento anterior):
   *   NUMÉRICO (valor numérico + al menos una cota numérica):
   *     · [inf, sup]  -> cumple si inf <= valor <= sup (doble cota, como antes).
   *     · solo inf    -> cumple si valor >= inf; si no, no_cumple.
   *     · solo sup    -> cumple si valor <= sup; si no, no_cumple.
   *     (con tolerancia TOL_NUMERICA para evitar falsos no_cumple por redondeo).
   *   CUALITATIVO (la referencia nominal/límite es texto no numérico y el valor
   *     también es texto, p.ej. 'Cumple', 'Declarado', 'Ausente'):
   *     · cumple si el valor coincide (case-insensitive, trim) con la referencia
   *       esperada (nominal > limite_inf > limite_sup); si no, no_cumple.
   *   PENDIENTE (revisión manual): cuando no hay forma de decidir —ni cota
   *     numérica comparable ni referencia textual comparable—.
   */
  /**
   * Resultado del puente, del tenant y del alcance del usuario para la acción.
   * El dueño de cada ensayo lo da lims_lab_de_resultado (rbac/alcance-resultado.ts):
   * un ensayo derivado por orden interna lo capturan solo el laboratorio de
   * DESTINO y solo mientras la orden está recibida (EP-01 0.6/2.2, EP-02 2.2);
   * el responsable de la OT lo ve en solo lectura (recorrido MP-02, D02-02/D02-04).
   */
  private async resultadoEnAlcance(id: string, tenantId: string, req: any, permiso = "resultado.crear") {
    const resultado = await this.prisma.resultado.findFirst({
      where: { id, deletedAt: null, muestra: { tenantId } },
      include: { muestra: { select: { tenantId: true, otId: true } } },
    });
    if (!resultado) throw new NotFoundException(`Resultado ${id} no encontrado`);
    const otId = resultado.otId ?? resultado.muestra.otId;
    const ot = otId ? await this.prisma.ordenTrabajo.findFirst({ where: { id: otId }, select: { codigo: true } }) : null;
    const lab = await this.alcanceResultado.exigir(req, id, "capturar", permiso, ot ? `el resultado de la OT ${ot.codigo}` : "el resultado");
    return { resultado, otId, lab };
  }

  /**
   * Formulario de captura estándar (laboratorio/captura-estandar.ts): valor,
   * réplicas o lecturas con los campos del método (fórmula), o Cumple / No
   * cumple en los atributos. Lo revisado o aprobado no se sobrescribe. Deja al
   * usuario como analista (segregación) y recalcula el veredicto de la muestra.
   */
  async capturarValor(
    id: string,
    entrada: z.infer<typeof CapturarValorBody>,
    tenantId: string,
    req?: any,
    variante?: OpcionesCapturaVariante,
    /** F045: captura que no es una determinación repetible (p. ej. IT05 del arma): sin re-análisis automático. */
    opciones?: { sinReanalisis?: boolean },
  ) {
    // El laboratorio de destino de una orden interna recibida captura sus ensayos derivados.
    const { resultado, otId, lab } = await this.resultadoEnAlcance(id, tenantId, req);

    const bloqueo = motivoNoCapturable(resultado.estado);
    if (bloqueo) throw new ConflictException(bloqueo);
    // QC exigido por el método aprobado y vigente en la OT (contrato §4.2.4 / §4.3.8; parámetro qc.bloqueo).
    await exigirQcParaEjecutar(this.prisma as any, tenantId, id, "captura");
    // Formulario especializado del ensayo, preparación de la muestra y documentación
    // del trabajo del DSA (formularios/reglas-captura.service.ts): 409 con el motivo.
    await this.reglasCaptura.exigirCapturable(id, tenantId, variante?.variante ?? null);

    const tipoDato: TipoDato =
      (resultado.tipoDato as TipoDato) ??
      tipoDatoDe({ limiteInf: resultado.limiteInf, nominal: resultado.nominal, limiteSup: resultado.limiteSup, requisito: resultado.requisito });
    // Corregir un valor ya capturado (aún sin revisar) exige motivo: queda en el historial.
    const corrige = teniaValor(resultado);
    // Re-análisis abierto (contrato §4.2.6): esta captura es la repetición y su motivo por defecto.
    const reanalisis = await reanalisisAbierto(this.prisma as any, id);
    const motivo = entrada.motivo?.trim() || (reanalisis && corrige ? `Re-análisis: ${reanalisis.motivo}`.slice(0, 500) : null);
    if (exigeMotivoCorreccion(resultado.estado, corrige) && (!motivo || motivo.length < 5))
      throw new BadRequestException(
        "Este ensayo ya tiene un valor capturado: indique el motivo de la corrección (mínimo 5 caracteres). Queda en el historial del resultado.",
      );

    // Equipo usado (contrato §4.4.2) y condiciones del ensayo.
    const otDelResultado = otId
      ? await this.prisma.ordenTrabajo.findFirst({ where: { id: otId }, select: { unidadPrincipal: true } })
      : null;
    const metodoExige = resultado.catMetodoId
      ? (await this.prisma.catMetodo.findFirst({ where: { id: resultado.catMetodoId }, select: { equipoRequerido: true } }))?.equipoRequerido ?? false
      : false;
    const equipoId = entrada.equipoId === undefined ? resultado.equipoId ?? null : entrada.equipoId;
    // El formulario especializado registra el equipo en su propio registro (preparación / acondicionamiento).
    if (!variante && equipoObligatorio(await this.modoEquipo(tenantId), metodoExige, tipoDato) && !equipoId)
      throw new BadRequestException(
        "Indique el equipo con que se ejecutó el ensayo: es obligatorio para este método (contrato §4.4.2). Los equipos con la calibración vencida no se pueden usar.",
      );
    if (entrada.equipoId) {
      const eq = await this.equipos.cargarEquipo(entrada.equipoId, tenantId);
      const delUsuario = await this.alcance.filtroUnidades(req, "resultado.crear");
      // Equipo del laboratorio dueño del ensayo (el destino, si se derivó) o común (D02-28).
      if (!equipoUsable(eq.unidad_id ?? null, lab.unidadId ?? otDelResultado?.unidadPrincipal ?? null, delUsuario))
        throw new BadRequestException(
          `El equipo ${eq.codigo} no es del laboratorio de este ensayo${lab.unidadCodigo ? ` (${lab.unidadCodigo})` : ""}: elija uno de ese laboratorio o un equipo común.`,
        );
      // Bloqueo: calibración vencida, sin calibración, en calibración o fuera de servicio (409).
      await this.equipos.verificarApto(entrada.equipoId, tenantId);
    }
    // Reglas del método (R7, R8): decimales del resultado y condiciones ambientales.
    const reglasRes = await this.reglasResultadoDe(resultado.catMetodoId ?? null);
    const ambiente = variante
      ? { temperatura: entrada.temperatura, humedad: entrada.humedad, error: null }
      : condicionesSegunMetodo(reglasRes.condiciones, { temperatura: entrada.temperatura ?? null, humedad: entrada.humedad ?? null });
    if (ambiente.error) throw new BadRequestException(ambiente.error);
    const cond = condicionesEnsayo(
      { fechaEnsayo: entrada.fechaEnsayo, temperatura: ambiente.temperatura ?? undefined, humedad: ambiente.humedad ?? undefined, incertidumbre: entrada.incertidumbre },
      new Date(),
    );
    if (cond.errores.length) throw new BadRequestException(cond.errores.join(" "));

    let calc;
    const metodoCaptura = variante ? null : await this.capturaDelMetodo(resultado.catMetodoId ?? null, resultado.id);
    if (variante) {
      // Valor ya decidido por el formulario especializado (su dato primario queda en su registro).
      const r = variante.registro;
      calc = {
        valorNumerico: r.valorNumerico ?? null, valorTexto: r.valorTexto, replicas: [] as number[], promedio: null, desviacion: null, cv: null,
        resultadoFinal: r.valorNumerico ?? null, formulaAplicada: null, lecturas: null, observacion: r.observacion, veredicto: r.veredicto,
        valorSinFactor: null, factorAplicado: false,
        // La segunda condición de la E.T. (frente r2b) no la evalúa el formulario: se vacía.
        valorCondicion2: null, explicacion: null,
      };
    } else try {
      calc = calcularCaptura(
        {
          criterioLd: await this.criterioLd(tenantId),
          tipoDato, limiteInf: resultado.limiteInf, nominal: resultado.nominal, limiteSup: resultado.limiteSup, formula: resultado.formula,
          evaluacion: resultado.evaluacion,
          factor: factorDe(resultado.factorValor, resultado.factorOperacion, resultado.factorDescripcion),
          // Requisito compuesto desde la E.T. (plan de clases, segunda condición).
          planClases: leerPlanClases(resultado.planClases),
          condicion2: leerCondicion2(resultado.condicion2),
          camposDefecto: metodoCaptura?.camposDefecto ?? null,
          decimales: reglasRes.decimales,
        },
        entrada,
      );
    } catch (e) {
      if (e instanceof CapturaError) throw new BadRequestException(e.message);
      throw e;
    }

    // Reglas de aceptación del método (EP-02 3.2/3.9, ALI-D4): sobre las
    // determinaciones calculadas (lecturas o réplicas). Un valor final único no
    // se evalúa: el analista puede seguir ingresando solo el resultado. Tampoco
    // «Solo el valor final» de un método con lecturas (valorFinal), aunque traiga réplicas.
    let avisos: AvisoAceptacion[] = [];
    const soloValorFinal = !!entrada.valorFinal && !entrada.lecturas?.length;
    if (metodoCaptura?.reglas.length && tipoDato !== "atributo" && calc.replicas.length && !soloValorFinal) {
      avisos = evaluarReglas(metodoCaptura.reglas, calc.replicas, calc.lecturas);
      if (avisos.length) {
        const modo = await this.modoReglas(tenantId);
        const lista = avisos.map((a) => a.texto).join(" ");
        if (modo === "impedir")
          throw new BadRequestException(`No se cumplen las reglas de aceptación del método: ${lista} Repita la determinación.`);
        if (!entrada.confirmarAvisos)
          throw new ConflictException({
            statusCode: 409,
            error: "Reglas de aceptación",
            codigo: "AVISOS_ACEPTACION",
            message: `No se cumplen las reglas de aceptación del método: ${lista} Confirme para guardar de todos modos.`,
            avisos,
          });
      }
    }

    // Dictamen «advertencia»: cumple, pero cerca de un límite (contrato §4.2.6 / §4.3.9).
    const cfgResultados = await leerConfigResultados(this.prisma as any, tenantId);
    const advertencia = await advertenciaDeCaptura(
      this.prisma as any,
      cfgResultados,
      { catMetodoId: resultado.catMetodoId ?? null, limiteInf: resultado.limiteInf ?? null, limiteSup: resultado.limiteSup ?? null, tipoDato },
      calc,
    );

    // Consumibles del método (contrato §4.4.5): la primera captura (o la repetición de un
    // re-análisis) descuenta su consumo; con «impedir», sin stock no se captura.
    const cfgConsumo = await leerConfigConsumo(this.prisma as any, tenantId);
    const consume = cfgConsumo.automatico && (!corrige || !!reanalisis);
    const determinaciones = Math.max(1, calc.replicas.length || (Array.isArray(calc.lecturas) ? calc.lecturas.length : 0));
    if (consume && cfgConsumo.sinStock === "impedir") {
      const faltan = await faltantesDeCaptura(this.prisma as any, { tenantId, catMetodoId: resultado.catMetodoId ?? null, determinaciones, muestraId: resultado.muestraId ?? null });
      if (faltan.length)
        throw new ConflictException({
          statusCode: 409,
          error: "Stock insuficiente",
          codigo: "SIN_STOCK",
          message: `No hay stock vigente para este ensayo: ${faltan.map((f) => `${f.consumible} (necesita ${f.necesario}${f.unidad ? ` ${f.unidad}` : ""}, hay ${f.disponible})`).join("; ")}. Registre la entrada del lote en Consumibles.`,
          faltantes: faltan,
        });
    }

    const actualizado = await conTraza(
      this.prisma,
      { usuarioId: req?.user?.sub, motivo: motivo ?? (resultado.estado === "devuelto" ? resultado.motivoDevolucion : null), origen: corrige ? "correccion" : "captura" },
      async (tx) => {
      await tx.$executeRawUnsafe(
        `UPDATE resultado SET avisos_aceptacion = $2::jsonb, advertencia = $3, advertencia_motivo = $4 WHERE id = $1::uuid`,
        id,
        avisos.length ? JSON.stringify(avisos) : null,
        !!advertencia,
        advertencia,
      );
      return tx.resultado.update({
      where: { id },
      data: {
        valorSinFactor: calc.valorSinFactor,
        // Lo de ESTA captura: variables y lecturas que no vengan se vacían (no quedan las de una captura anterior).
        variables: variablesDeCaptura(entrada.variables) ?? Prisma.DbNull,
        valorNumerico: calc.valorNumerico,
        valorTexto: calc.valorTexto,
        replicas: calc.replicas,
        promedio: calc.promedio,
        desviacion: calc.desviacion,
        cv: calc.cv,
        resultadoFinal: calc.resultadoFinal,
        formulaAplicada: calc.formulaAplicada,
        lecturas: calc.lecturas ?? Prisma.DbNull,
        observacion: calc.observacion,
        veredicto: calc.veredicto,
        tipoDato,
        // Quien captura queda como analista (segregación: no podrá revisarlo).
        analistaId: req?.user?.sub ?? resultado.analistaId ?? null,
        estado: "capturado",
        // Valor nuevo sin revisar: no arrastra la revisión, devolución o reapertura anterior.
        revisadoPor: null,
        revisadoAt: null,
        fecha: new Date(),
        otId: otId ?? null,
        equipoId,
        fechaEnsayo: cond.valor.fechaEnsayo,
        temperatura: cond.valor.temperatura,
        humedad: cond.valor.humedad,
        incertidumbre: cond.valor.incertidumbre,
        valorCondicion2: calc.valorCondicion2,
      },
      include: { catAnalito: true, catMetodo: true },
    });
      });
    const veredictoDeLaMuestra = await recalcularVeredictoMuestra(this.prisma, resultado.muestraId);
    const re = await trasCaptura(this.prisma as any, {
      tenantId,
      resultadoId: id,
      otId: otId ?? null,
      usuarioId: req?.user?.sub ?? null,
      cfg: cfgResultados,
      veredicto: calc.veredicto,
      advertencia,
      valor: { numerico: calc.resultadoFinal ?? calc.valorNumerico, texto: calc.valorTexto },
      abierto: reanalisis,
      sinReanalisis: !!opciones?.sinReanalisis,
    });
    const consumos = consume
      ? await descontarPorCaptura(this.prisma as any, {
          tenantId,
          resultadoId: id,
          catMetodoId: resultado.catMetodoId ?? null,
          muestraId: resultado.muestraId,
          determinaciones,
          usuarioId: req?.user?.sub ?? null,
          referencia: `${actualizado.catMetodo?.codigo ?? "ensayo"} · resultado ${id.slice(0, 8)}`,
          repeticion: !!reanalisis,
        })
      : null;
    return {
      ...actualizado,
      veredictoMuestra: veredictoDeLaMuestra,
      explicacion: calc.explicacion,
      avisosAceptacion: avisos.length ? avisos : null,
      consumos: consumos && (consumos.descontados.length || consumos.faltantes.length) ? consumos : null,
      advertencia: !!advertencia,
      advertenciaMotivo: advertencia,
      reanalisis: re.reanalisis,
    };
  }

  /**
   * Ajusta el factor de la fórmula del ensayo en esta OT (permiso
   * resultado.factor; motivo obligatorio). Si el ensayo ya tiene un valor
   * calculado, se recalcula desde el valor sin factor y se vuelve a evaluar el
   * veredicto. Con `todoElMetodo`, a todos los ensayos de la OT con el mismo
   * método que aún se pueden corregir. Lo revisado o aprobado no se toca.
   */
  async ajustarFactor(id: string, body: z.infer<typeof FactorBody>, tenantId: string, req: any) {
    const { resultado, otId, lab } = await this.resultadoEnAlcance(id, tenantId, req, "resultado.factor");
    const operacion = body.valor == null ? null : body.operacion ?? null;
    const errores = erroresFactor({ valor: body.valor, operacion });
    if (errores.length) throw new BadRequestException(errores.join(" "));
    const nuevo = body.valor == null ? null : factorDe(body.valor, operacion, body.descripcion ?? null);

    // «Todo el método»: solo los ensayos del mismo laboratorio dueño (un derivado es del destino).
    const delMetodo =
      body.todoElMetodo && resultado.catMetodoId && otId
        ? await this.prisma.resultado.findMany({ where: { otId, catMetodoId: resultado.catMetodoId, deletedAt: null } })
        : [resultado];
    const duenos = delMetodo.length > 1 ? await this.alcanceResultado.labs(delMetodo.map((r) => r.id)) : null;
    const objetivo = duenos ? delMetodo.filter((r) => r.id === id || duenos.get(r.id)?.unidadId === lab.unidadId) : delMetodo;
    const bloqueo = motivoNoCapturable(resultado.estado);
    if (bloqueo) throw new ConflictException(bloqueo.replace("corregirlo", "cambiar su factor"));

    const ahora = new Date();
    const hechos: string[] = [];
    const omitidos: { id: string; motivo: string }[] = [];
    await conTraza(this.prisma, { usuarioId: req?.user?.sub, motivo: body.motivo, origen: "factor" }, async (tx) => {
      for (const r of objetivo) {
        const b = motivoNoCapturable(r.estado);
        if (b) { omitidos.push({ id: r.id, motivo: b }); continue; }
        // Nunca queda un factor que no se aplicó: se recalcula desde las lecturas o
        // réplicas guardadas; un valor ingresado directo no lleva factor (omitido).
        const plan = planAjusteFactor(r, nuevo);
        if (plan.accion === "omitir") { omitidos.push({ id: r.id, motivo: plan.motivo }); continue; }
        const data: Record<string, unknown> = {
          factorValor: nuevo?.valor ?? null,
          factorOperacion: nuevo?.operacion ?? null,
          factorDescripcion: nuevo ? body.descripcion ?? r.factorDescripcion ?? null : null,
          factorOrigen: "orden",
          factorEditadoPor: req?.user?.sub ?? null,
          factorEditadoAt: ahora,
          factorMotivo: body.motivo,
          ...(plan.accion === "recalcular" ? plan.datos : {}),
        };
        await tx.resultado.update({ where: { id: r.id }, data });
        hechos.push(r.id);
      }
    });
    const muestras = [...new Set(objetivo.filter((r) => hechos.includes(r.id)).map((r) => r.muestraId))];
    for (const m of muestras) await recalcularVeredictoMuestra(this.prisma, m);
    const actualizado = await this.prisma.resultado.findFirst({ where: { id }, include: { catAnalito: true, catMetodo: true } });
    return { ...actualizado, actualizados: hechos.length, omitidos };
  }

  /**
   * Especificación de la ORDEN: completa lo que el catálogo no trae (Mín / Nom
   * / Máx, unidad, requisito, tipo de dato) o, si es la jefatura, cambia lo que
   * vino del catálogo y la fórmula. Se guarda en el resultado de esta OT —el
   * catálogo no se toca— marcado como «especificación de la orden», con quién
   * y cuándo. Si el ensayo ya tiene valor, se recalcula su veredicto.
   */
  async editarEspecificacion(id: string, pedido: z.infer<typeof EspecificacionBody>, tenantId: string, req: any) {
    const { resultado } = await this.resultadoEnAlcance(id, tenantId, req);
    const bloqueo = motivoNoCapturable(resultado.estado);
    if (bloqueo) throw new ConflictException(bloqueo.replace("corregirlo", "cambiar su especificación"));

    const actual: Especificacion = {
      limiteInf: resultado.limiteInf, nominal: resultado.nominal, limiteSup: resultado.limiteSup,
      unidad: resultado.unidad, requisito: resultado.requisito, formula: resultado.formula,
      tipoDato: resultado.tipoDato ?? tipoDatoDe({ ...resultado }),
      evaluacion: evaluacionDe(resultado.evaluacion),
    };
    const catalogo = (resultado.especCatalogo ?? {}) as Especificacion;
    const plan = planEdicion(actual, catalogo, pedido as Especificacion);
    if (!plan.campos.length) return resultado;

    const roles: string[] = req?.user?.roles ?? [];
    const permisos: string[] = req?.user?.permisos ?? [];
    if (plan.requiereJefatura && !roles.includes("SUPERADMIN") && !permisos.includes("resultado.aprobar"))
      throw new ForbiddenException(
        "Cambiar un valor que vino del catálogo, el tipo de dato o la fórmula lo hace la jefatura del laboratorio. Usted puede completar los campos que el catálogo dejó vacíos.",
      );
    const motivo = pedido.motivo?.trim() || null;
    if (plan.requiereJefatura && (!motivo || motivo.length < 5))
      throw new BadRequestException(
        "Indique el motivo del cambio (mínimo 5 caracteres): se cambia lo que vino del catálogo o la fórmula, y queda en el historial del resultado.",
      );
    if (plan.cambios.formula) {
      const t = traducirFormula(plan.cambios.formula);
      if (t.origen !== "motor")
        throw new BadRequestException(
          "Fórmula no válida. Use los campos del método (C1, C2…), las réplicas (RN, PROMEDIO, DE, CV, N), números y funciones (RAIZ, PROMEDIO, ABS…). Ejemplo: (C1 - C2) / C3 * 100.",
        );
    }
    const nueva = { ...actual, ...plan.cambios };

    // Veredicto con la nueva especificación (si ya hay valor numérico).
    let veredicto = resultado.veredicto;
    const conValor = resultado.estado !== "pendiente" || resultado.valorNumerico != null || !!resultado.valorTexto;
    if (sinCondicion(nueva.evaluacion)) veredicto = conValor ? "informativo" : resultado.veredicto;
    // Vuelve a tener condición: un atributo lo decide de nuevo el analista o el revisor.
    else if (sinCondicion(actual.evaluacion) && nueva.tipoDato === "atributo" && conValor) veredicto = "pendiente";
    else if (nueva.tipoDato === "atributo" && actual.tipoDato !== "atributo" && resultado.estado !== "pendiente") veredicto = "pendiente";
    else if (nueva.tipoDato !== "atributo" && resultado.valorNumerico != null) {
      const n = (v?: string | null) => (v != null && /^\s*[+-]?(\d+([.,]\d+)?|[.,]\d+)\s*$/.test(v) ? Number(v.replace(",", ".")) : null);
      veredicto = veredictoNumerico(Number(resultado.valorNumerico), n(nueva.limiteInf), n(nueva.limiteSup));
    } else if (nueva.tipoDato !== "atributo" && leerCensurado(resultado.valorTexto)) {
      // «< 10» con la nueva especificación (D02-03).
      const n = (v?: string | null) => (v != null && /^\s*[+-]?(\d+([.,]\d+)?|[.,]\d+)\s*$/.test(v) ? Number(v.replace(",", ".")) : null);
      const inf = n(nueva.limiteInf), sup = n(nueva.limiteSup);
      if (inf != null || sup != null) veredicto = veredictoCensurado(leerCensurado(resultado.valorTexto)!, inf, sup, await this.criterioLd(tenantId));
    }

    const actualizado = await conTraza(this.prisma, { usuarioId: req?.user?.sub, motivo, origen: "especificacion" }, (tx) => tx.resultado.update({
      where: { id },
      data: {
        ...("limiteInf" in plan.cambios ? { limiteInf: plan.cambios.limiteInf } : {}),
        ...("nominal" in plan.cambios ? { nominal: plan.cambios.nominal } : {}),
        ...("limiteSup" in plan.cambios ? { limiteSup: plan.cambios.limiteSup } : {}),
        ...("unidad" in plan.cambios ? { unidad: plan.cambios.unidad } : {}),
        ...("requisito" in plan.cambios ? { requisito: plan.cambios.requisito } : {}),
        ...("tipoDato" in plan.cambios ? { tipoDato: plan.cambios.tipoDato } : {}),
        ...("formula" in plan.cambios ? { formula: plan.cambios.formula } : {}),
        ...("evaluacion" in plan.cambios ? { evaluacion: plan.cambios.evaluacion === "con_condicion" ? null : plan.cambios.evaluacion } : {}),
        // Copia del catálogo: se fija la primera vez (resultados anteriores a esta versión).
        ...(resultado.especCatalogo ? {} : { especCatalogo: actual as any }),
        especOrigen: "orden",
        especEditadaPor: req?.user?.sub ?? null,
        especEditadaAt: new Date(),
        veredicto,
      },
      include: { catAnalito: true, catMetodo: true },
    }));
    // El re-análisis automático lo abrió un «No cumple» que, con la especificación
    // de la orden, ya no lo es (p. ej. tensión del disparador con rango 0–0): queda
    // sin efecto y no bloquea la revisión.
    if (resultado.veredicto === "no_cumple" && veredicto !== "no_cumple")
      await cerrarReanalisisAutomatico(this.prisma as any, {
        resultadoId: id,
        usuarioId: req?.user?.sub ?? null,
        motivo: `Sin efecto: con la especificación de la orden el veredicto pasó a «${veredicto === "cumple" ? "Cumple" : veredicto === "informativo" ? "Informativo" : "Pendiente"}».`,
      });
    const veredictoDeLaMuestra = await recalcularVeredictoMuestra(this.prisma, resultado.muestraId);
    return { ...actualizado, camposEditados: plan.campos, veredictoMuestra: veredictoDeLaMuestra };
  }

  /**
   * Resultados de todas las muestras de una OT, con analito/método/
   * especificación/valor/veredicto, más un resumen (cumple/no_cumple/pendiente)
   * para el expediente/informe.
   */
  async resultadosDeOt(otId: string, tenantId: string, req?: any) {
    const ot = await this.prisma.ordenTrabajo.findFirst({ where: { id: otId, tenantId } });
    if (!ot) throw new NotFoundException(`Orden de trabajo ${otId} no encontrada`);
    // Quien ve el laboratorio responsable ve todos los ensayos (los derivados a otro
    // laboratorio, en solo lectura); el laboratorio de destino de una orden interna
    // ve solo los que se le derivaron (recorrido MP-02, D02-02 y D02-04).
    const vista = await this.alcanceResultado.alcanceEnOt(req, ot, "resultado.ver");
    const duenos = await this.alcanceResultado.labsDeOt(otId, tenantId);
    const [veCapturar, veRevisar, veAprobar, veReabrir] = await Promise.all(
      ["resultado.crear", "resultado.revisar", "resultado.aprobar", "resultado.reabrir"].map((p) => this.alcanceResultado.veUnidad(req, p)),
    );
    // Revisión ≠ aprobación según la configuración (Parámetros de la operación): la
    // pantalla dice por qué no se aprueba lo que revisó uno mismo (D06-20).
    const segregacion = await this.alcanceResultado.segregacion(tenantId);
    const yo: string | null = req?.user?.sub ?? null;

    const muestras = await this.prisma.muestra.findMany({
      where: { otId, tenantId, deletedAt: null },
      select: { id: true, codigo: true, nombre: true },
      orderBy: { codigo: "asc" },
    });
    const muestraIds = muestras.map((m) => m.id);

    const todos = muestraIds.length
      ? await this.prisma.resultado.findMany({
          where: { muestraId: { in: muestraIds }, deletedAt: null },
          include: {
            muestra: { select: { id: true, codigo: true, nombre: true } },
            catAnalito: { select: { id: true, codigo: true, nombre: true, unidad: true } },
            catMetodo: { select: { id: true, codigo: true, nombre: true, norma: true, equipoRequerido: true } },
            analito: { select: { id: true, codigo: true, nombre: true } },
          },
          orderBy: [{ muestraId: "asc" }, { fecha: "asc" }],
        })
      : [];
    const resultados = vista.todo ? todos : todos.filter((r) => vista.labs.has(duenos.get(r.id)?.unidadId ?? ""));
    // Equipo usado de cada ensayo (código y nombre) y si la captura lo exige.
    const modo = await this.modoEquipo(tenantId);
    const equipoIds = [...new Set(resultados.map((r) => r.equipoId).filter((x): x is string => !!x))];
    const equipos = equipoIds.length
      ? await this.prisma.$queryRawUnsafe<{ id: string; codigo: string; nombre: string }[]>(
          `SELECT id, codigo, nombre FROM equipo WHERE id = ANY($1::uuid[])`,
          equipoIds,
        )
      : [];
    const equipoDe = new Map(equipos.map((e) => [e.id, e]));

    // Veredictos: cumple / no_cumple / informativo / pendiente (sin valor o sin
    // decidir). Estados: el ciclo de revisión (pendiente → … → aprobado).
    const resumen = { total: resultados.length, cumple: 0, no_cumple: 0, informativo: 0, pendiente: 0 };
    const porEstado: Record<string, number> = {};
    for (const r of resultados) {
      if (r.veredicto === "cumple") resumen.cumple++;
      else if (r.veredicto === "no_cumple") resumen.no_cumple++;
      else if (r.veredicto === "informativo") resumen.informativo++;
      else resumen.pendiente++;
      porEstado[r.estado] = (porEstado[r.estado] ?? 0) + 1;
    }

    // Campos de captura de cada método (paso_metodo): son las variables C1..Cn
    // de las fórmulas por lectura, con su nombre y unidad.
    const metodoIds = [...new Set(resultados.map((r) => r.catMetodoId).filter((x): x is string => Boolean(x)))];
    const pasos = metodoIds.length
      ? await this.prisma.$queryRawUnsafe<{
          cat_metodo_id: string; nombre: string; unidad: string | null; tipo_dato: string;
          valor_defecto: string | number | null; simbolo: string | null; por_confirmar: boolean | null; instruccion: string | null;
        }[]>(
          `SELECT cat_metodo_id, nombre, unidad, tipo_dato, valor_defecto, simbolo, por_confirmar, instruccion FROM paso_metodo
            WHERE cat_metodo_id = ANY($1::uuid[]) AND activo AND deleted_at IS NULL
            ORDER BY cat_metodo_id, orden, created_at`,
          metodoIds,
        )
      : [];
    type CampoCaptura = { nombre: string; unidad: string | null; valorDefecto: number | null; simbolo: string | null; porConfirmar: boolean; instruccion: string | null };
    const camposPorMetodo: Record<string, CampoCaptura[]> = {};
    const campoCaptura = (p: PasoDeVersion): CampoCaptura => ({
      nombre: p.nombre,
      unidad: p.unidad,
      valorDefecto: p.valor_defecto != null && Number.isFinite(Number(p.valor_defecto)) ? Number(p.valor_defecto) : null,
      simbolo: p.simbolo ?? null,
      porConfirmar: !!p.por_confirmar,
      instruccion: p.instruccion ?? null,
    });
    for (const p of pasos) (camposPorMetodo[p.cat_metodo_id] ??= []).push(campoCaptura(p));
    // Reglas de aceptación y nota de la captura del método (ALI-D4) y avisos aceptados al guardar.
    const metodosCaptura = metodoIds.length
      ? await this.prisma.$queryRawUnsafe<{ id: string; reglas_captura: unknown; nota_captura: string | null; decimales_resultado: number | null; condiciones_ambientales: string | null }[]>(
          `SELECT id, reglas_captura, nota_captura, decimales_resultado, condiciones_ambientales FROM cat_metodo WHERE id = ANY($1::uuid[])`,
          metodoIds,
        )
      : [];
    const capturaMetodo = new Map(
      metodosCaptura.map((m) => [m.id, { reglas: leerReglas(m.reglas_captura), nota: m.nota_captura ?? null, resultado: leerReglasResultado(m) }]),
    );
    const idsResultado = resultados.map((r) => r.id);
    // Ensayos capturados con una versión anterior de los pasos del método: conservan los suyos (§4.5.2).
    const iniciados = new Map(
      [...(await pasosDeEnsayosIniciados(this.prisma, idsResultado))].map(([rid, v]) => [rid, { numero: v.numero, campos: v.pasos.map(campoCaptura) }]),
    );
    const avisosFilas = idsResultado.length
      ? await this.prisma.$queryRawUnsafe<{ id: string; avisos_aceptacion: unknown }[]>(
          `SELECT id, avisos_aceptacion FROM resultado WHERE id = ANY($1::uuid[]) AND avisos_aceptacion IS NOT NULL`,
          idsResultado,
        )
      : [];
    const avisosDe = new Map(avisosFilas.map((a) => [a.id, a.avisos_aceptacion]));
    // Advertencia, re-análisis, POE y acreditación ISO/IEC 17025 de cada ensayo (bloque A, calidad).
    const calidadDe = await calidadDeResultados(this.prisma as any, tenantId, idsResultado, metodoIds);
    // Métodos cuyo QC exigido aún no está aprobado en la OT: no se capturan ni aprueban (contrato §4.2.4).
    const qcBloqueos = await bloqueosQcDeOt(this.prisma as any, tenantId, otId, metodoIds);

    // Veredicto de cada muestra (lote) y de la OT, con la misma regla.
    const porMuestra = muestras.map((m) => ({
      ...m,
      veredicto: veredictoMuestra(resultados.filter((r) => r.muestraId === m.id).map((r) => r.veredicto)),
    }));

    const conNombre = await conNombres(this.prisma, resultados);
    // B-033: ítems del checklist de inspección sin ensayo del catálogo: se nombran con su punto de la E.T.
    const puntoIds = [...new Set(resultados.filter((r) => !r.catMetodoId && !r.catAnalitoId && !r.analitoId && r.etPuntoId).map((r) => r.etPuntoId!))];
    const nombrePunto = new Map<string, string>(
      puntoIds.length
        ? (await this.prisma.$queryRawUnsafe<{ id: string; punto: string; caracteristica: string; requisito: string | null }[]>(
            `SELECT id, punto, caracteristica, requisito FROM especificacion_tecnica_punto WHERE id = ANY($1::uuid[])`,
            puntoIds,
          )).map((p) => [p.id, nombreItemInspeccion(p)])
        : [],
    );
    return {
      otId,
      ot: { id: ot.id, codigo: ot.codigo, estado: ot.estado, unidadPrincipal: ot.unidadPrincipal },
      // El usuario ve solo los ensayos derivados a su laboratorio (no toda la OT).
      vistaParcial: !vista.todo,
      muestras: muestraIds.length,
      veredictoOt: veredictoMuestra(porMuestra.filter((m) => resultados.some((r) => r.muestraId === m.id)).map((m) => m.veredicto)),
      veredictosMuestra: porMuestra,
      camposPorMetodo,
      resumen,
      porEstado,
      resultados: conNombre.map((r) => {
        const t = traducirFormula(r.formula);
        const cat = (r.especCatalogo ?? {}) as Record<string, any>;
        const tipo = r.tipoDato ?? tipoDatoDe({ ...r });
        const dueno = duenos.get(r.id);
        const puede = (ve: (u: string | null) => boolean, accion: AccionResultado) =>
          !!dueno && decidirAccionResultado(dueno, accion, ve).permitido;
        return {
          ...r,
          ...(r.etPuntoId && nombrePunto.has(r.etPuntoId) ? { analitoNombre: nombrePunto.get(r.etPuntoId), inspeccionEt: true } : {}),
          // Laboratorio dueño del ensayo y lo que el usuario puede hacer con él (la pantalla no adivina).
          laboratorio: dueno?.unidadCodigo ?? null,
          laboratorioId: dueno?.unidadId ?? null,
          derivado: dueno?.derivado ?? false,
          ordenInterna: dueno?.derivado ? { id: dueno.ordenInternaId, numero: dueno.oiNumero, estado: dueno.oiEstado } : null,
          // Motivo por el que el usuario no aprueba este ensayo aunque tenga el permiso (lo revisó él).
          bloqueoAprobar: motivoMismoRevisor({ revisadoPor: r.revisadoPor ?? null }, yo, segregacion, dueno?.unidadCodigo ?? null),
          // Revisión previa opcional en su laboratorio: la jefatura aprueba directo lo capturado.
          apruebaSinRevision: apruebaSinRevision(segregacion, dueno?.unidadCodigo ?? null),
          puedo: {
            capturar: puede(veCapturar, "capturar"),
            revisar: puede(veRevisar, "revisar"),
            aprobar: puede(veAprobar, "aprobar"),
            reabrir: puede(veReabrir, "reabrir"),
          },
          tipoDato: tipo,
          equipo: r.equipoId ? equipoDe.get(r.equipoId) ?? null : null,
          equipoRequerido: equipoObligatorio(modo, !!r.catMetodo?.equipoRequerido, tipo),
          formulaAplicable: t.expr,
          nCampos: t.nCampos,
          formulaLegado: cat.formulaLegado ?? null,
          formulaMotivo: cat.formulaMotivo ?? (r.formula && !t.expr ? t.motivo ?? null : null),
          campos: iniciados.get(r.id)?.campos ?? (r.catMetodoId ? camposPorMetodo[r.catMetodoId] ?? [] : []),
          // Versión (anterior a la vigente) de los pasos del método con que se inició; null = la vigente.
          pasosVersion: iniciados.get(r.id)?.numero ?? null,
          reglasAceptacion: r.catMetodoId
            ? (capturaMetodo.get(r.catMetodoId)?.reglas ?? []).map((g) => ({ ...g, texto: textoRegla(g) }))
            : [],
          notaCaptura: r.catMetodoId ? capturaMetodo.get(r.catMetodoId)?.nota ?? null : null,
          // R7/R8: decimales del resultado, condiciones ambientales y explicación del factor.
          decimalesResultado: r.catMetodoId ? capturaMetodo.get(r.catMetodoId)?.resultado.decimales ?? null : null,
          condicionesAmbientales: r.catMetodoId ? capturaMetodo.get(r.catMetodoId)?.resultado.condiciones ?? "opcional" : "opcional",
          explicacionFactor: explicacionFactor(factorDe(r.factorValor, r.factorOperacion, r.factorDescripcion), r.factorOrigen ?? null),
          avisosAceptacion: avisosDe.get(r.id) ?? null,
          // Por qué no se puede capturar ni aprobar este ensayo todavía (QC del método pendiente); null = nada.
          // De un derivado solo lo ve quien lo trabaja: el laboratorio de origen no registra ese QC.
          qcBloqueo: r.catMetodoId && qcBloqueos.has(r.catMetodoId) &&
            (!dueno?.derivado || puede(veCapturar, "capturar") || puede(veRevisar, "revisar") || puede(veAprobar, "aprobar"))
            ? (({ codigo, nombre, faltan, mensaje }) => ({ codigo, nombre, faltan, mensaje }))(qcBloqueos.get(r.catMetodoId)!)
            : null,
          ...calidadDe.fila(r.id, r.catMetodoId ?? null),
        };
      }),
    };
  }
}

@ApiTags("flujo-puente")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("flujo/ot")
export class PuenteOtController {
  constructor(private readonly svc: PuenteAnalisisService) {}

  /**
   * Registrar los análisis pedidos de una muestra es parte del registro de la
   * OT (lo hace quien registra las muestras) o de la captura: basta
   * `muestra.crear` O `resultado.crear`. Por eso no lleva @RequierePermiso
   * (que exige TODOS los listados) y se comprueba aquí.
   */
  @Post(":id/generar-analisis")
  @ApiOperation({ summary: "Materializa los métodos del panel (cat_metodo) como resultados por analizar" })
  generarAnalisis(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    exigirAlguno(req, ["muestra.crear", "resultado.crear"]);
    return this.svc.generarAnalisis(id, GenerarAnalisisBody.parse(body), tenantDe(req), req);
  }

  @Get(":id/resultados")
  @RequierePermiso("resultado.ver")
  @ApiOperation({ summary: "Resultados de las muestras de la OT + resumen de veredictos y estados" })
  resultados(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.resultadosDeOt(id, tenantDe(req), req);
  }

  /** Equipos que se pueden usar al capturar en la OT, con su aptitud (calibración). */
  @Get(":id/equipos")
  @RequierePermiso("resultado.crear")
  @ApiOperation({ summary: "Equipos del laboratorio para la captura de la OT, con su estado de calibración" })
  equipos(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.equiposDeOt(id, tenantDe(req), req);
  }
}

@ApiTags("flujo-puente")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("flujo/resultado")
export class PuenteResultadoController {
  constructor(private readonly svc: PuenteAnalisisService) {}

  /**
   * Especificación de la orden: rellenar lo vacío lo hace quien captura;
   * cambiar lo del catálogo, el tipo o la fórmula, la jefatura
   * (resultado.aprobar, se comprueba en el servicio).
   */
  @Patch(":id/especificacion")
  @CuerpoZod(EspecificacionBody)
  @RequierePermiso("resultado.crear")
  @ApiOperation({ summary: "Especificación de la orden (Mín/Nom/Máx, unidad, requisito, tipo, fórmula) de un ensayo" })
  especificacion(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.editarEspecificacion(id, EspecificacionBody.parse(body ?? {}), tenantDe(req), req);
  }

  /**
   * Factor de la fórmula del ensayo en esta OT. Por defecto lo ajusta la
   * jefatura (resultado.factor); el IDIC puede dar el permiso al analista.
   */
  @Patch(":id/factor")
  @CuerpoZod(FactorBody)
  @RequierePermiso("resultado.factor")
  @ApiOperation({ summary: "Ajusta el factor (multiplicar/dividir) de la fórmula de un ensayo en la OT, con motivo" })
  factor(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.ajustarFactor(id, FactorBody.parse(body ?? {}), tenantDe(req), req);
  }

  @Post(":id/valor")
  @CuerpoZod(CapturarValorBody)
  @RequierePermiso("resultado.crear")
  @ApiOperation({ summary: "Captura el valor de un resultado del puente y calcula su veredicto" })
  capturarValor(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.capturarValor(id, CapturarValorBody.parse(body ?? {}), tenantDe(req), req);
  }
}

/* ============================ REGISTRO DE MUESTRAS DESDE EL EXPEDIENTE ============================ */

/**
 * Cuerpo de POST /flujo/ot/:id/muestras: las muestras recibidas y los métodos
 * (cat_metodo) que se les aplican. Cada muestra puede llevar sus métodos.
 */
/** Recepción e identificación de la muestra (recepcion-muestra.ts). */
const RecepcionBody = z.object({
  tomaMuestra: z.string().trim().max(60).nullable().optional(),
  condicionRecepcion: z.enum(["cumple", "no_cumple"]).nullable().optional(),
  condicionObservacion: z.string().max(2000).nullable().optional(),
  /** Uno o varios Nº de sello («15572, 15573»). */
  selloNumero: z.string().max(200).nullable().optional(),
  identificacionCliente: z.string().max(300).nullable().optional(),
  requiereOtrosLabs: z.boolean().optional(),
  otrosLabs: z.array(z.string().uuid()).max(20).optional(),
  otrosLabsDetalle: z.string().max(2000).nullable().optional(),
  /** Entrega R1 (recepcion/reglas-recepcion.ts): producto, cliente, sellos, destino, ubicación y campos del laboratorio. */
  catElementoId: z.string().uuid().nullable().optional(),
  clienteId: z.string().uuid().nullable().optional(),
  sellosVerificados: z.boolean().nullable().optional(),
  claseCustodia: z.string().max(20).nullable().optional(),
  ubicacion: z.string().max(120).nullable().optional(),
  datos: z
    .record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), z.union([z.string().max(300), z.number().finite(), z.boolean(), z.null()]))
    .refine((d) => Object.keys(d).length <= 40, "Demasiados campos de recepción.")
    .optional(),
  /** Alimentos (EP-02 1.1-1.2): temperatura de llegada (°C), toma de muestra en hora de Chile y Nº de formulario de muestreo. */
  temperaturaRecepcion: z.number().finite().nullable().optional(),
  fechaTomaMuestra: z.string().max(25).nullable().optional(),
  formularioMuestreo: z.string().max(120).nullable().optional(),
});

export const RegistrarMuestrasBody = z.object({
  muestras: z
    .array(
      z.object({
        nombre: z.string().trim().max(200),
        metodoIds: z.array(z.string().uuid()).max(200),
        catElementoId: z.string().uuid().optional(),
        /** Datos de recepción (la pantalla los envía siempre; la API los admite opcionales). */
        recepcion: RecepcionBody.optional(),
        /** E.T. del cliente propia de esta muestra (si no, rige la de la OT). */
        etId: z.string().uuid().nullable().optional(),
        /** Muestreo de la OT del que sale la muestra (sus sellos se verifican al recibirla). */
        muestreoId: z.string().uuid().nullable().optional(),
        /** R4 (BPCH): motivo de la excepción si se quita un ensayo de la batería fija del elemento. */
        excepcionBateria: z.string().trim().max(1000).nullable().optional(),
      }),
    )
    .min(1, "Indique al menos una muestra.")
    .max(50, "Registre como máximo 50 muestras de una vez."),
});

/**
 * La E.T. elegida para una muestra debe ser elegible para la OT (vigente, del
 * cliente o reutilizable, del laboratorio) y el muestreo, de la misma OT y no
 * anulado (especificacion-tecnica/reglas-et.ts · erroresAsignacion).
 */
async function erroresEtYMuestreo(
  db: Db,
  tenantId: string,
  ot: { id: string; clienteId: string; unidadPrincipal: string | null },
  muestras: { etId?: string | null; muestreoId?: string | null }[],
): Promise<string[]> {
  const errores: string[] = [];
  const etIds = [...new Set(muestras.map((m) => m.etId).filter((x): x is string => !!x))];
  const muIds = [...new Set(muestras.map((m) => m.muestreoId).filter((x): x is string => !!x))];
  if (etIds.length) {
    const ets = await db.$queryRawUnsafe<any[]>(
      `SELECT id, codigo, version, estado, reutilizable, cliente_id AS "clienteId", laboratorios
         FROM especificacion_tecnica WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[])`,
      tenantId,
      etIds,
    );
    for (const id of etIds) {
      const et = ets.find((e) => e.id === id);
      if (!et) errores.push("La E.T. indicada para una muestra no existe.");
      else errores.push(...erroresAsignacion({ ...et, laboratorios: et.laboratorios ?? [] }, { clienteId: ot.clienteId, unidadId: ot.unidadPrincipal }));
    }
  }
  if (muIds.length) {
    const mus = await db.$queryRawUnsafe<{ id: string; estado: string }[]>(
      `SELECT id, estado FROM ot_muestreo WHERE ot_id = $1::uuid AND id = ANY($2::uuid[])`,
      ot.id,
      muIds,
    );
    for (const id of muIds) {
      const mu = mus.find((x) => x.id === id);
      if (!mu) errores.push("El muestreo indicado no es de esta OT.");
      else if (mu.estado === "anulado") errores.push("El muestreo indicado está anulado.");
    }
  }
  return errores;
}

/**
 * Registro de las muestras recibidas de una OT ya creada (p. ej. la que nace
 * al aceptar una cotización) con sus ensayos por analizar. Lo hace quien
 * registra muestras (`muestra.crear`: Recepción, Planificación, jefaturas…)
 * desde el expediente de la OT. Reglas: registro-muestras.ts.
 */
@Injectable()
export class RegistroMuestrasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
    private readonly puente: PuenteAnalisisService,
    private readonly labs: LaboratorioOtService,
    private readonly recepcion: RecepcionService,
    private readonly alcanceResultado: AlcanceResultadoService,
  ) {}

  private async otEnAlcance(otId: string, tenantId: string, req: any, db: Db = this.prisma, alcanceVerificado = false) {
    const ot = await db.ordenTrabajo.findFirst({ where: { id: otId, tenantId } });
    if (!ot) throw new NotFoundException(`Orden de trabajo ${otId} no encontrada`);
    if (!alcanceVerificado) await this.alcance.exigirUnidad(req, ot.unidadPrincipal, `la OT ${ot.codigo}`);
    return ot;
  }

  /** Opciones vigentes de «Toma de muestra» (Catálogo › Parámetros, categoría toma_muestra). */
  private opcionesToma(tenantId: string) {
    return this.prisma.$queryRawUnsafe<{ codigo: string; etiqueta: string }[]>(
      `SELECT codigo, etiqueta FROM parametro_sistema
        WHERE tenant_id = $1::uuid AND categoria = 'toma_muestra' AND activo
        ORDER BY orden, etiqueta`,
      tenantId,
    );
  }

  /** Normaliza y valida la recepción; los laboratorios deben existir y ser operativos. */
  private async validarRecepcion(
    tenantId: string,
    r: z.infer<typeof RecepcionBody>,
    labPrincipal: string | null,
    prefijo: string,
    opciones: string[],
    cfg: ConfigRecepcionLab,
    /** Producto ya conocido (de la muestra o de la OT) cuando la recepción no lo trae. */
    productoPrevio: string | null = null,
    /** Cuándo se recibió la muestra (corrección) o ahora (registro). */
    recepcionAt: Date = new Date(),
    /** Destino ya guardado en la muestra (corrección): si no cambia, se acepta. */
    destinoGuardado: string | null = null,
  ) {
    const n = normalizarRecepcion(r);
    const errores = erroresRecepcion(n, opciones, labPrincipal, prefijo, recepcionAt);
    for (const u of n.otrosLabs) {
      try {
        await this.labs.validarUnidad(tenantId, u);
      } catch (e: any) {
        errores.push(`${prefijo}${e?.message ?? "laboratorio no válido"}`);
      }
    }
    // Campos propios del laboratorio (Catálogo › Parámetros · recepcion_campo).
    const lab = this.recepcion.validarCampos(cfg, { claseCustodia: n.claseCustodia, ubicacion: n.ubicacion, datos: n.datos }, prefijo, destinoGuardado);
    errores.push(...lab.errores);
    // Producto (matriz): obligatorio donde el laboratorio lo exige; si se indica, debe existir.
    const producto = n.catElementoId ?? productoPrevio;
    if (cfg.productoObligatorio && !producto)
      errores.push(`${prefijo}indique el producto (matriz): es obligatorio en la recepción del ${cfg.laboratorio?.codigo ?? "laboratorio"}.`);
    if (n.catElementoId && !(await this.recepcion.productoValido(tenantId, n.catElementoId)))
      errores.push(`${prefijo}el producto indicado no existe en el catálogo o está inactivo.`);
    if (n.clienteId && !(await this.recepcion.clienteValido(tenantId, n.clienteId)))
      errores.push(`${prefijo}el cliente indicado no existe en el maestro de clientes.`);
    return { n, errores, lab: lab.valor };
  }

  /**
   * Campos de la recepción. `previo` = quién/cuándo ya registrado: si la muestra
   * ya tenía recepción, se conserva y la corrección queda aparte
   * (recepcion_corregida_por/_at); ver selloRecepcion.
   */
  private datosRecepcion(
    n: RecepcionNormalizada,
    usuarioId: string | null,
    previo: { recepcionadaAt: Date | null; recepcionadaPor: string | null; recepcionCorregidaAt: Date | null; recepcionCorregidaPor: string | null } | null = null,
    lab: RecepcionLabNormalizada | null = null,
    cfg: ConfigRecepcionLab | null = null,
  ) {
    const sello = selloRecepcion(previo, usuarioId, new Date());
    const retener = cfg && lab ? retenerHasta(lab.claseCustodia, sello.recepcionadaAt, cfg.plazos) : null;
    return {
      tomaMuestra: n.tomaMuestra,
      condicionRecepcion: n.condicionRecepcion,
      condicionObservacion: n.condicionObservacion,
      selloNumero: n.selloNumero,
      identificacionCliente: n.identificacionCliente,
      requiereOtrosLabs: n.requiereOtrosLabs,
      otrosLabs: n.otrosLabs,
      otrosLabsDetalle: n.otrosLabsDetalle,
      sellosVerificados: n.sellosVerificados,
      temperaturaRecepcion: n.temperaturaRecepcion,
      fechaTomaMuestra: n.fechaTomaMuestra,
      formularioMuestreo: n.formularioMuestreo,
      ...(n.catElementoId ? { catElementoId: n.catElementoId } : {}),
      ...(n.clienteId ? { clienteId: n.clienteId } : {}),
      ...(lab
        ? {
            claseCustodia: lab.claseCustodia,
            ubicacion: lab.ubicacion,
            datosRecepcion: lab.datos as Prisma.InputJsonValue,
            retenerHasta: retener ? new Date(`${retener}T00:00:00Z`) : null,
          }
        : {}),
      ...sello,
    };
  }

  /** Métodos del catálogo con su nº de analitos activos. */
  private async metodos(tenantId: string, where: { ids?: string[]; ensayoIds?: string[] }): Promise<MetodoCatalogo[]> {
    if (!where.ids?.length && !where.ensayoIds?.length) return [];
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT m.id, m.codigo, m.nombre, m.norma, m.ensayo_id AS "ensayoId",
              (SELECT count(*) FROM cat_analito a WHERE a.metodo_id = m.id AND a.deleted_at IS NULL AND a.activo)::int AS analitos
         FROM cat_metodo m
        WHERE m.tenant_id = $1::uuid AND m.deleted_at IS NULL AND m.activo
          AND (m.id = ANY($2::uuid[]) OR m.ensayo_id = ANY($3::uuid[]))
        ORDER BY m.codigo`,
      tenantId,
      where.ids ?? [],
      where.ensayoIds ?? [],
    );
    return filas.map((f) => ({ ...f, analitos: Number(f.analitos) }));
  }

  /**
   * Lo que falta de la recepción del laboratorio en una muestra ya registrada
   * (producto obligatorio y campos propios obligatorios). Solo para avisar: una
   * muestra registrada sin recepción no se bloquea (se completa con «Recepción…»).
   */
  private faltantesLab(cfg: ConfigRecepcionLab, m: any): string[] {
    if (!m.tomaMuestra && !m.condicionRecepcion) return [];
    const f: string[] = [];
    if (cfg.productoObligatorio && !m.catElementoId) f.push("producto (matriz)");
    const datos = (m.datos ?? {}) as Record<string, unknown>;
    for (const c of cfg.campos) {
      if (!c.obligatorio) continue;
      const v = c.codigo === "clase_custodia" ? m.claseCustodia : c.codigo === "ubicacion" ? m.ubicacion : datos[c.codigo];
      if (c.tipo === "casilla" ? v !== true : v === null || v === undefined || v === "") f.push(c.etiqueta);
    }
    return f;
  }

  /**
   * Lo que necesita la pantalla: la OT, sus muestras (con cuántos ensayos
   * tiene cada una) y la propuesta de métodos desde la cotización aceptada.
   */
  async propuesta(otId: string, tenantId: string, req: any) {
    // Lectura: el laboratorio que participa en la OT ve sus muestras (B-002, EP-02 3.1).
    const ot = await this.prisma.ordenTrabajo.findFirst({ where: { id: otId, tenantId } });
    if (!ot) throw new NotFoundException(`Orden de trabajo ${otId} no encontrada`);
    await this.alcanceResultado.alcanceEnOt(req, ot, "muestra.ver");
    const muestras = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT m.id, m.codigo, m.nombre, m.estado, m.veredicto,
              m.toma_muestra AS "tomaMuestra", m.condicion_recepcion AS "condicionRecepcion",
              m.condicion_observacion AS "condicionObservacion", m.sello_numero AS "selloNumero",
              m.identificacion_cliente AS "identificacionCliente", m.requiere_otros_labs AS "requiereOtrosLabs",
              m.otros_labs AS "otrosLabs", m.otros_labs_detalle AS "otrosLabsDetalle",
              m.recepcionada_at AS "recepcionadaAt", u.nombre_completo AS "recepcionadaPorNombre",
              m.recepcion_corregida_at AS "recepcionCorregidaAt", uc.nombre_completo AS "recepcionCorregidaPorNombre",
              m.numero_interno::text AS "numeroInterno", m.numero_interno_at AS "numeroInternoAt",
              m.cat_elemento_id AS "catElementoId", el.nombre AS "productoNombre", el.codigo AS "productoCodigo",
              m.cliente_id AS "clienteId", cl.razon_social AS "clienteNombre",
              m.sellos_verificados AS "sellosVerificados", m.clase_custodia AS "claseCustodia",
              to_char(m.retener_hasta, 'YYYY-MM-DD') AS "retenerHasta", m.ubicacion, m.datos_recepcion AS "datos",
              m.temperatura_recepcion::float8 AS "temperaturaRecepcion", m.fecha_toma_muestra AS "fechaTomaMuestra",
              m.formulario_muestreo AS "formularioMuestreo",
              (SELECT count(*) FROM ot_foto f WHERE f.muestra_id = m.id AND f.tipo = 'recepcion' AND f.deleted_at IS NULL)::int AS "fotosRecepcion",
              (SELECT count(*) FROM resultado r WHERE r.muestra_id = m.id AND r.deleted_at IS NULL)::int AS ensayos,
              COALESCE((SELECT array_agg(DISTINCT cm.codigo) FROM resultado r JOIN cat_metodo cm ON cm.id = r.cat_metodo_id
                         WHERE r.muestra_id = m.id AND r.deleted_at IS NULL), '{}') AS metodos,
              -- Norma de cada ensayo pedido, tomada del método del catálogo (EP-02 0.7).
              COALESCE((SELECT json_agg(json_build_object('codigo', x.codigo, 'norma', x.norma) ORDER BY x.codigo)
                          FROM (SELECT DISTINCT cm.codigo, NULLIF(trim(cm.norma), '') AS norma
                                  FROM resultado r JOIN cat_metodo cm ON cm.id = r.cat_metodo_id
                                 WHERE r.muestra_id = m.id AND r.deleted_at IS NULL) x), '[]'::json) AS "metodosNorma"
         FROM muestra m
         LEFT JOIN usuario u ON u.id = m.recepcionada_por
         LEFT JOIN usuario uc ON uc.id = m.recepcion_corregida_por
         LEFT JOIN cat_elemento el ON el.id = m.cat_elemento_id
         LEFT JOIN cliente cl ON cl.id = m.cliente_id
        WHERE m.ot_id = $1::uuid AND m.deleted_at IS NULL
        ORDER BY m.created_at, m.codigo`,
      otId,
    );
    // Órdenes internas de la OT: se enlazan con los «otros laboratorios» de cada
    // muestra. Su destino es un laboratorio del catálogo (cat_familia); se pasa a
    // la unidad del organigrama por el código CODSUCDEL.
    const ordenes = await this.prisma.$queryRawUnsafe<{ id: string; numero: string; destinoLab: string | null; estado: string }[]>(
      `SELECT oi.id, oi.numero, oi.estado, u.id AS "destinoLab"
         FROM orden_interna oi
         LEFT JOIN cat_familia f ON f.id = oi.destino_lab
         LEFT JOIN unidad u ON u.tenant_id = oi.tenant_id AND u.codsucdel = f.codsucdel
        WHERE oi.ot_id = $1::uuid AND oi.tenant_id = $2::uuid AND oi.deleted_at IS NULL AND oi.estado <> 'anulada'
        ORDER BY oi.created_at`,
      otId,
      tenantId,
    );
    const labIds = [...new Set(muestras.flatMap((m) => (m.otrosLabs ?? []) as string[]))];
    const labs = labIds.length
      ? await this.prisma.unidad.findMany({ where: { id: { in: labIds } }, select: { id: true, codigo: true, nombre: true } })
      : [];
    const cot = ot.cotizacionId
      ? await this.prisma.cotizacion.findFirst({
          where: { id: ot.cotizacionId, tenantId },
          select: { id: true, codigo: true, estado: true, referencia: true, lineas: { orderBy: { orden: "asc" } } },
        })
      : null;
    const lineas = cot?.lineas ?? [];
    const ensayoIds = [...new Set(lineas.map((l) => l.catEnsayoId).filter((x): x is string => !!x))];
    const ensayos = ensayoIds.length
      ? await this.prisma.catEnsayo.findMany({ where: { id: { in: ensayoIds } }, select: { id: true, nombre: true } })
      : [];
    const nombreEnsayo = new Map(ensayos.map((e) => [e.id, e.nombre]));
    const metodos = await this.metodos(tenantId, { ensayoIds });
    const cfg = await this.recepcion.configDeUnidad(tenantId, ot.unidadPrincipal);
    const cliente = ot.clienteId
      ? await this.prisma.cliente.findFirst({ where: { id: ot.clienteId }, select: { id: true, razonSocial: true } })
      : null;
    const porEnsayo = new Map<string, MetodoCatalogo[]>();
    for (const m of metodos) if (m.ensayoId) (porEnsayo.get(m.ensayoId) ?? porEnsayo.set(m.ensayoId, []).get(m.ensayoId)!).push(m);
    const panelOt = cot ? null : await this.panelDeOt(tenantId, ot);
    // F026/F062: cotización por muestra → cada línea con su muestra y las muestras con su producto.
    const muestraDeLinea = cot ? await leerMuestraDeLineas(this.prisma as any, cot.id) : new Map<string, number | null>();
    const muestrasCot = cot ? await leerMuestras(this.prisma as any, cot.id) : [];
    const elementos = muestrasCot.some((m) => m.catElementoId)
      ? await this.prisma.$queryRawUnsafe<{ id: string; nombre: string }[]>(
          `SELECT id::text AS id, nombre FROM cat_elemento WHERE id = ANY($1::uuid[])`,
          muestrasCot.map((m) => m.catElementoId).filter((x): x is string => !!x),
        )
      : [];
    const lineasPropuestas = proponerDesdeCotizacion(
      lineas.map((l) => ({
        id: l.id,
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        catEnsayoId: l.catEnsayoId,
        ensayoCodigo: l.ensayoCodigo,
        ensayoNombre: l.catEnsayoId ? nombreEnsayo.get(l.catEnsayoId) ?? null : null,
        tipo: l.tipo ?? null,
        muestraN: muestraDeLinea.get(l.id) ?? null,
      })),
      porEnsayo,
    );
    // F006: si la OT viene del programa de Producción Nacional y su producto no tiene
    // elemento del catálogo, se dice dónde corregirlo (en vez de «no viene de una cotización»).
    const prodPn = !cot && !ot.catElementoId ? await this.productoDeProgramaPn(ot.id) : null;
    const pn = !panelOt && prodPn && !prodPn.catElementoId ? prodPn : null;
    return {
      // B-008: la OT que nace de un programa (producto), de un prototipo (panel
      // parametrizado) o de un registro con elemento trae su panel a la recepción.
      panelOt,
      avisoPanel: pn
        ? `El producto «${pn.producto}» de la O/C operativa ${pn.oc} no está asociado a un elemento del catálogo, así que la OT no trae su batería de ensayos: asócielo en Producción Nacional › O/C › Productos (las OT ya generadas lo toman al recargar).`
        : null,
      ot: {
        id: ot.id, codigo: ot.codigo, estado: ot.estado, unidadPrincipal: ot.unidadPrincipal, clienteId: ot.clienteId,
        clienteNombre: cliente?.razonSocial ?? null, catElementoId: ot.catElementoId ?? prodPn?.catElementoId ?? null,
      },
      configRecepcion: cfg,
      cotizacion: cot ? { id: cot.id, codigo: cot.codigo, estado: cot.estado, referencia: cot.referencia } : null,
      muestras: muestras.map((m) => ({
        ...m,
        ensayos: Number(m.ensayos),
        recepcionIncompleta: recepcionIncompleta(m) || this.faltantesLab(cfg, m).length > 0,
        faltantesRecepcion: this.faltantesLab(cfg, m),
        otrosLabsEnlace: enlaceOrdenesInternas(m.otrosLabs ?? [], ordenes).map((e) => ({
          ...e,
          unidad: labs.find((l) => l.id === e.unidadId) ?? null,
        })),
      })),
      opcionesToma: await this.opcionesToma(tenantId),
      // R3: ubicaciones de almacenamiento de la lista (Catálogo › Parámetros · ubicacion_almacenamiento).
      ubicaciones: await this.prisma.$queryRawUnsafe<{ codigo: string; etiqueta: string }[]>(
        `SELECT codigo, etiqueta FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = 'ubicacion_almacenamiento' AND activo ORDER BY orden, etiqueta`,
        tenantId,
      ),
      lineas: lineasPropuestas,
      muestrasCotizacion: muestrasPropuestas(
        muestrasCot.map((m) => ({ ...m, productoNombre: elementos.find((e) => e.id === m.catElementoId)?.nombre ?? null })),
        lineasPropuestas,
      ),
    };
  }

  /**
   * Panel que la OT ya trae (B-008, recorrido MP-07 D07-06, MP-08 D08-02,
   * MP-05 D05-09): el panel parametrizado del prototipo de la OT (EP-08 8.11,
   * «el panel es el que carga la OT») o el panel del producto (elemento) de la
   * OT. La recepción lo propone marcado; null si la OT no trae ninguno.
   */
  async panelDeOt(tenantId: string, ot: { id: string; catElementoId?: string | null }) {
    const proto = await this.prisma.$queryRawUnsafe<{ codigo: string; elemento: string; estado: string; metodos: string[] }[]>(
      `SELECT p.codigo, p.elemento, p.param_estado AS estado,
              COALESCE(array_agg(DISTINCT pp.cat_metodo_id::text) FILTER (WHERE pp.cat_metodo_id IS NOT NULL), '{}') AS metodos
         FROM bpch_prototipo p LEFT JOIN bpch_prototipo_parametro pp ON pp.prototipo_id = p.id
        WHERE p.tenant_id = $1::uuid AND p.ot_id = $2::uuid
        GROUP BY p.codigo, p.elemento, p.param_estado`,
      tenantId,
      ot.id,
    );
    if (proto[0]?.metodos?.length)
      return {
        origen: "prototipo" as const,
        nombre: `Prototipo ${proto[0].codigo} · ${proto[0].elemento}`,
        parametrizacion: proto[0].estado,
        metodos: await this.metodos(tenantId, { ids: proto[0].metodos }),
      };
    // F006: la OT del programa de Producción Nacional toma el elemento del producto de
    // la O/C aunque se haya asociado después de generar la OT.
    const elementoId = ot.catElementoId ?? (await this.productoDeProgramaPn(ot.id))?.catElementoId ?? null;
    if (!elementoId) return null;
    const el = await this.prisma.$queryRawUnsafe<{ nombre: string; metodos: string[] }[]>(
      `SELECT e.nombre, COALESCE(array_agg(p.metodo_id::text) FILTER (WHERE p.metodo_id IS NOT NULL), '{}') AS metodos
         FROM cat_elemento e
         LEFT JOIN cat_panel p ON p.elemento_id = e.id AND p.deleted_at IS NULL AND p.activo
        WHERE e.id = $1::uuid AND e.tenant_id = $2::uuid
        GROUP BY e.nombre`,
      elementoId,
      tenantId,
    );
    if (!el[0]) return null;
    return { origen: "producto" as const, nombre: el[0].nombre, parametrizacion: null, metodos: await this.metodos(tenantId, { ids: el[0].metodos }) };
  }

  /** Producto de la O/C operativa de Producción Nacional del que nació la OT (o null si no es de ese programa). */
  private async productoDeProgramaPn(otId: string): Promise<{ producto: string; oc: string; catElementoId: string | null } | null> {
    const [f] = await this.prisma.$queryRawUnsafe<{ producto: string; oc: string; catElementoId: string | null }[]>(
      `SELECT p.producto, o.numero AS oc, p.cat_elemento_id AS "catElementoId"
         FROM bpch_pn_inspeccion i
         JOIN bpch_oc_producto p ON p.id = i.oc_producto_id
         JOIN bpch_oc_operativa o ON o.id = p.oc_id
        WHERE i.ot_id = $1::uuid
        LIMIT 1`,
      otId,
    );
    return f ?? null;
  }

  /**
   * Prototipo con parametrización validada (EP-08 8.11): sus Mín/Nom/Máx, unidad
   * y fórmula se aplican a los ensayos recién generados del mismo método (y del
   * mismo ensayo cuando el método tiene varios), como especificación de la orden.
   */
  private async aplicarParametrizacionPrototipo(db: Db, tenantId: string, otId: string, muestraIds: string[], usuarioId: string | null) {
    const filas = await db.$queryRawUnsafe<any[]>(
      `SELECT pp.cat_metodo_id AS "metodoId", pp.ensayo, pp.minimo::text AS minimo, pp.nominal::text AS nominal, pp.maximo::text AS maximo,
              pp.unidad, pp.formula, p.codigo
         FROM bpch_prototipo p JOIN bpch_prototipo_parametro pp ON pp.prototipo_id = p.id
        WHERE p.id = (
          -- El prototipo de la propia OT o, en la reinspección de un producto inscrito desde un
          -- prototipo (sin elemento del catálogo), el que dio de alta el producto.
          SELECT x.id FROM bpch_prototipo x
           WHERE x.tenant_id = $1::uuid AND x.param_estado = 'validada'
             AND (x.ot_id = $2::uuid OR x.ot_id IN (
               SELECT ri.origen_ot_id FROM bpch_reinspeccion ri WHERE ri.ot_id = $2::uuid AND ri.cat_elemento_id IS NULL
               UNION SELECT h.ot_id FROM bpch_reinspeccion ri JOIN bpch_codificacion_historial h ON h.codificacion_id = ri.codificacion_id
                      WHERE ri.ot_id = $2::uuid AND ri.cat_elemento_id IS NULL AND h.ot_id IS NOT NULL AND h.ot_id <> $2::uuid))
             AND EXISTS (SELECT 1 FROM bpch_prototipo_parametro y WHERE y.prototipo_id = x.id)
           ORDER BY (x.ot_id = $2::uuid) DESC, x.created_at DESC LIMIT 1)`,
      tenantId,
      otId,
    );
    if (!filas.length || !muestraIds.length) return 0;
    const res = await db.$queryRawUnsafe<any[]>(
      `SELECT r.id, r.cat_metodo_id AS "metodoId", COALESCE(an.nombre, an.codigo, '') AS analito
         FROM resultado r LEFT JOIN cat_analito an ON an.id = r.cat_analito_id
        WHERE r.muestra_id = ANY($1::uuid[]) AND r.deleted_at IS NULL AND r.estado = 'pendiente'`,
      muestraIds,
    );
    const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const txt = (v: string | null) => (v == null ? null : String(Number(v)));
    let n = 0;
    for (const r of res) {
      const del = filas.filter((f) => f.metodoId === r.metodoId);
      const par = del.length === 1 ? del[0] : del.find((f) => norm(f.ensayo ?? "") === norm(r.analito));
      if (!par) continue;
      await db.$executeRawUnsafe(
        `UPDATE resultado SET limite_inf = $2, nominal = $3, limite_sup = $4, unidad = COALESCE($5, unidad), formula = COALESCE($6, formula),
                espec_catalogo = COALESCE(espec_catalogo, jsonb_build_object('limiteInf', limite_inf, 'nominal', nominal, 'limiteSup', limite_sup, 'unidad', unidad, 'formula', formula)),
                espec_origen = 'orden', espec_editada_por = $7::uuid, espec_editada_at = now()
          WHERE id = $1::uuid`,
        r.id,
        txt(par.minimo),
        txt(par.nominal),
        txt(par.maximo),
        par.unidad ?? null,
        par.formula ?? null,
        usuarioId,
      );
      n++;
    }
    return n;
  }

  /**
   * Crea las muestras y genera sus ensayos por analizar (puente catálogo →
   * resultado). Todo o nada: dentro de `db` si viene de otra operación (lotes
   * BPCH) o en una transacción propia; si una muestra falla, no queda ninguna.
   */
  async registrar(
    otId: string,
    body: z.infer<typeof RegistrarMuestrasBody>,
    tenantId: string,
    req: any,
    db?: Db,
    /**
     * fx5-c · F002: el expediente BPCH que llama ya verificó el alcance con su
     * regla (la SCC gestiona los expedientes de todas las sucursales), así que
     * no se exige además la unidad de la OT.
     * fx5-c · F013: «Registrar OT» crea las muestras dentro de su transacción y
     * pide validar la batería fija igual que la recepción.
     */
    opciones?: { alcanceVerificado?: boolean; validarBateria?: boolean },
  ) {
    // Desde otra operación (lotes de la internación, reinspección…) la batería la revisa esa operación.
    if (db) return this.registrarEn(db, otId, body, tenantId, req, !!opciones?.validarBateria, !!opciones?.alcanceVerificado);
    return this.prisma.$transaction((tx) => this.registrarEn(tx, otId, body, tenantId, req, true), { maxWait: 15_000, timeout: 120_000 });
  }

  private async registrarEn(db: Db, otId: string, body: z.infer<typeof RegistrarMuestrasBody>, tenantId: string, req: any, validarBateria: boolean, alcanceVerificado = false) {
    const ot = await this.otEnAlcance(otId, tenantId, req, db, alcanceVerificado);
    const ids = [...new Set(body.muestras.flatMap((m) => m.metodoIds))];
    const catalogo = new Map((await this.metodos(tenantId, { ids })).map((m) => [m.id, m]));
    // Recepción de cada muestra (si se envía): toma de muestra, condición, sello,
    // producto, destino y campos propios del laboratorio de la OT.
    const opciones = (await this.opcionesToma(tenantId)).map((o) => o.codigo);
    const cfg = await this.recepcion.configDeUnidad(tenantId, ot.unidadPrincipal, db);
    const recepciones: (RecepcionNormalizada | null)[] = [];
    const labs: (RecepcionLabNormalizada | null)[] = [];
    const errores: string[] = [];
    for (let i = 0; i < body.muestras.length; i++) {
      const r = body.muestras[i].recepcion;
      if (!r) {
        recepciones.push(null);
        labs.push(null);
        continue;
      }
      const prefijo = body.muestras.length > 1 ? `Muestra ${i + 1}: ` : "";
      const previo = body.muestras[i].catElementoId ?? ot.catElementoId ?? null;
      const v = await this.validarRecepcion(tenantId, r, ot.unidadPrincipal, prefijo, opciones, cfg, previo);
      errores.push(...v.errores);
      recepciones.push(v.n);
      labs.push(v.lab);
    }
    // Métodos (un testigo / custodia / contramuestra puede ir sin ensayos: B-013).
    errores.unshift(
      ...erroresRegistro(ot.estado, body.muestras.map((m, i) => ({ ...m, claseCustodia: labs[i]?.claseCustodia ?? null })), catalogo),
    );
    // E.T. propia de la muestra y muestreo de origen (align_r2b_*.sql).
    errores.push(...(await erroresEtYMuestreo(db, tenantId, ot, body.muestras)));
    // R4: en las OT del BPCH la batería de ensayos del elemento (cat_panel) es fija; quitar uno es una excepción controlada.
    const excepcionesBateria: { muestra: string; faltan: string[]; motivo: string }[] = [];
    if (validarBateria && (await otEsBpch(db, ot.unidadPrincipal))) {
      const permitido = await puedeExcepcionBateria(this.alcance, req, ot.unidadPrincipal);
      for (const [i, m] of body.muestras.entries()) {
        const elemento = m.catElementoId ?? ot.catElementoId ?? null;
        if (!elemento || !m.metodoIds.length) continue;
        const bateria = await db.$queryRawUnsafe<{ id: string; codigo: string; nombre: string }[]>(
          `SELECT cm.id, cm.codigo, cm.nombre FROM cat_panel p JOIN cat_metodo cm ON cm.id = p.metodo_id AND cm.deleted_at IS NULL AND cm.activo
            WHERE p.tenant_id = $1::uuid AND p.elemento_id = $2::uuid AND p.deleted_at IS NULL AND p.activo`,
          tenantId,
          elemento,
        );
        const r = revisarBateria(bateria, m.metodoIds, m.excepcionBateria ? { motivo: m.excepcionBateria, permitido } : null, `La muestra ${i + 1}`);
        if (r.error) errores.push(r.error);
        else if (r.excepcion) excepcionesBateria.push({ muestra: m.nombre, faltan: r.faltan.map((x) => x.codigo || x.nombre), motivo: m.excepcionBateria!.trim() });
      }
    }
    if (errores.length) throw new BadRequestException(errores.join(" "));
    for (const x of excepcionesBateria)
      await db.$executeRawUnsafe(
        `INSERT INTO ot_historial (tenant_id, ot_id, tipo, detalle, usuario_id) VALUES ($1::uuid, $2::uuid, 'bpch_bateria_excepcion', $3::jsonb, $4::uuid)`,
        tenantId,
        otId,
        JSON.stringify(x),
        req?.user?.sub ?? null,
      );

    const existentes = await db.muestra.findMany({
      where: { tenantId, codigo: { startsWith: ot.codigo } },
      select: { codigo: true },
    });
    const codigos = siguientesCodigos(ot.codigo, existentes.map((e) => e.codigo), body.muestras.length);

    const creadas: { id: string; codigo: string; nombre: string; ensayos: number; metodos: string[] }[] = [];
    for (let i = 0; i < body.muestras.length; i++) {
      const m = body.muestras[i];
      const muestra = await db.muestra.create({
        data: {
          tenantId,
          otId,
          codigo: codigos[i],
          nombre: m.nombre.trim(),
          clienteId: ot.clienteId,
          estado: "recibida",
          catElementoId: m.catElementoId ?? ot.catElementoId ?? null,
          ...(recepciones[i] ? this.datosRecepcion(recepciones[i]!, req?.user?.sub ?? null, null, labs[i], cfg) : {}),
        },
      });
      if (m.etId || m.muestreoId)
        await db.$executeRawUnsafe(
          `UPDATE muestra SET et_id = $2::uuid, muestreo_id = $3::uuid WHERE id = $1::uuid`,
          muestra.id,
          m.etId ?? null,
          m.muestreoId ?? null,
        );
      const g = m.metodoIds.length
        ? await this.puente.generarAnalisis(otId, { muestraId: muestra.id, metodoIds: m.metodoIds }, tenantId, req, db, {
            // F002: si quien llama ya verificó el alcance (expediente BPCH de la SCC), no se vuelve a exigir la unidad de la OT.
            sinAlcanceOt: alcanceVerificado,
          })
        : { creados: 0 };
      creadas.push({
        id: muestra.id,
        codigo: muestra.codigo,
        nombre: muestra.nombre ?? "",
        ensayos: g.creados,
        metodos: m.metodoIds.map((id) => catalogo.get(id)?.codigo ?? id),
      });
    }

    // B-008: la parametrización validada del prototipo rige sus ensayos (EP-08 8.11).
    await this.aplicarParametrizacionPrototipo(db, tenantId, otId, creadas.map((c) => c.id), req?.user?.sub ?? null);

    // La OT recibe sus muestras: si aún no tenía fecha de recepción, es hoy.
    if (!ot.fechaRecepcion)
      await db.ordenTrabajo.update({ where: { id: otId }, data: { fechaRecepcion: new Date() } });

    await db.$executeRawUnsafe(
      `INSERT INTO ot_historial (tenant_id, ot_id, tipo, detalle, usuario_id)
       VALUES ($1::uuid, $2::uuid, 'registro_muestras', $3::jsonb, $4::uuid)`,
      tenantId,
      otId,
      JSON.stringify({ muestras: creadas.map((c) => ({ codigo: c.codigo, nombre: c.nombre, ensayos: c.ensayos, metodos: c.metodos })) }),
      req?.user?.sub ?? null,
    );
    return { otId, muestras: creadas, ensayos: creadas.reduce((s, c) => s + c.ensayos, 0) };
  }

  /**
   * F064 · Agrega métodos a una muestra ya recepcionada (p. ej. el segundo método
   * de un ensayo cotizado que se omitió al recepcionar). Recepción o la jefatura,
   * con motivo; queda en el historial de la OT.
   */
  async agregarMetodos(muestraId: string, body: { metodoIds: string[]; motivo: string }, tenantId: string, req: any) {
    if (!puedeAgregarMetodos({ roles: req?.user?.roles, permisos: req?.user?.permisos }))
      throw new ForbiddenException("Agregan métodos a una muestra recepcionada Recepción o la jefatura del laboratorio.");
    const m = await this.prisma.muestra.findFirst({ where: { id: muestraId, tenantId, deletedAt: null } });
    if (!m || !m.otId) throw new NotFoundException(`Muestra ${muestraId} no encontrada`);
    const ot = await this.otEnAlcance(m.otId, tenantId, req);
    const ids = [...new Set(body.metodoIds)];
    const catalogo = new Map((await this.metodos(tenantId, { ids })).map((x) => [x.id, x]));
    const ya = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT DISTINCT cat_metodo_id::text AS id FROM resultado WHERE muestra_id = $1::uuid AND deleted_at IS NULL AND cat_metodo_id IS NOT NULL`,
      muestraId,
    );
    const errores = erroresAgregarMetodos(ot.estado, ids, ya.map((x) => x.id), catalogo, body.motivo);
    if (errores.length) throw new BadRequestException(errores.join(" "));
    return this.prisma.$transaction(
      async (tx) => {
        const g = await this.puente.generarAnalisis(ot.id, { muestraId, metodoIds: ids }, tenantId, req, tx as any);
        await tx.$executeRawUnsafe(
          `INSERT INTO ot_historial (tenant_id, ot_id, tipo, detalle, usuario_id)
           VALUES ($1::uuid, $2::uuid, 'metodos_agregados', $3::jsonb, $4::uuid)`,
          tenantId,
          ot.id,
          JSON.stringify({
            muestra: m.codigo,
            ensayos: ids.map((id) => `${catalogo.get(id)?.codigo ?? id} · ${catalogo.get(id)?.nombre ?? ""}`.trim()),
            motivo: body.motivo.trim(),
            creados: g.creados,
          }),
          req?.user?.sub ?? null,
        );
        return { muestraId, creados: g.creados };
      },
      { maxWait: 15_000, timeout: 60_000 },
    );
  }

  /**
   * Completa o corrige la recepción de una muestra ya registrada (toma de
   * muestra, condición, sello, identificación del cliente, otros laboratorios).
   * Queda en el historial de la OT con lo anterior y lo nuevo.
   */
  async actualizarRecepcion(muestraId: string, body: z.infer<typeof RecepcionBody>, tenantId: string, req: any) {
    const m = await this.prisma.muestra.findFirst({ where: { id: muestraId, tenantId, deletedAt: null } });
    if (!m || !m.otId) throw new NotFoundException(`Muestra ${muestraId} no encontrada`);
    const ot = await this.otEnAlcance(m.otId, tenantId, req);
    if (["cerrada", "anulada"].includes(ot.estado))
      throw new ConflictException(`La OT está ${ot.estado}: no se modifica la recepción de sus muestras.`);
    const opciones = (await this.opcionesToma(tenantId)).map((o) => o.codigo);
    const cfg = await this.recepcion.configDeUnidad(tenantId, ot.unidadPrincipal);
    const { n, errores, lab } = await this.validarRecepcion(
      tenantId, body, ot.unidadPrincipal, "", opciones, cfg, m.catElementoId ?? ot.catElementoId ?? null,
      m.recepcionadaAt ?? new Date(),
      m.claseCustodia ?? null,
    );
    if (errores.length) throw new BadRequestException(errores.join(" "));
    // El historial guarda la recepción anterior COMPLETA, con quién y cuándo se
    // recibió y la corrección previa si la hubo.
    const anterior = {
      tomaMuestra: m.tomaMuestra,
      condicionRecepcion: m.condicionRecepcion,
      condicionObservacion: m.condicionObservacion,
      selloNumero: m.selloNumero,
      identificacionCliente: m.identificacionCliente,
      requiereOtrosLabs: m.requiereOtrosLabs,
      otrosLabs: m.otrosLabs,
      otrosLabsDetalle: m.otrosLabsDetalle,
      catElementoId: m.catElementoId,
      clienteId: m.clienteId,
      sellosVerificados: m.sellosVerificados,
      claseCustodia: m.claseCustodia,
      ubicacion: m.ubicacion,
      datos: m.datosRecepcion,
      temperaturaRecepcion: m.temperaturaRecepcion,
      fechaTomaMuestra: m.fechaTomaMuestra,
      formularioMuestreo: m.formularioMuestreo,
      recepcionadaAt: m.recepcionadaAt,
      recepcionadaPor: m.recepcionadaPor,
      recepcionCorregidaAt: m.recepcionCorregidaAt,
      recepcionCorregidaPor: m.recepcionCorregidaPor,
    };
    const datos = this.datosRecepcion(n, req?.user?.sub ?? null, m, lab, cfg);
    const actualizada = await this.prisma.$transaction(async (tx) => {
      const u = await tx.muestra.update({ where: { id: muestraId }, data: datos });
      await tx.$executeRawUnsafe(
        `INSERT INTO ot_historial (tenant_id, ot_id, tipo, detalle, usuario_id)
         VALUES ($1::uuid, $2::uuid, 'recepcion_muestra', $3::jsonb, $4::uuid)`,
        tenantId,
        ot.id,
        JSON.stringify({ muestra: m.codigo, anterior, nuevo: { ...n, ...datos } }),
        req?.user?.sub ?? null,
      );
      return u;
    });
    return actualizada;
  }
}

@ApiTags("flujo-puente")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("flujo/ot")
export class RegistroMuestrasController {
  constructor(private readonly svc: RegistroMuestrasService, private readonly equipos: EquiposService) {}

  @Get(":id/registro-muestras")
  @RequierePermiso("muestra.ver")
  @ApiOperation({ summary: "Muestras de la OT y métodos propuestos desde la cotización aceptada" })
  propuesta(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.propuesta(id, tenantDe(req), req);
  }

  @Post(":id/muestras")
  @RequierePermiso("muestra.crear")
  @ApiOperation({ summary: "Registra las muestras recibidas de la OT y genera sus ensayos por analizar" })
  async registrar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const r = await this.svc.registrar(id, RegistrarMuestrasBody.parse(body ?? {}), tenantDe(req), req);
    // §4.2.1: la recepción abre la cadena de custodia de cada muestra.
    await this.equipos.eslabonesRecepcion(tenantDe(req), req?.user?.sub ?? null, r.muestras.map((m) => m.id));
    // Etapa «muestras recibidas» (§4.5.4): correo automático al cliente si está activo.
    emitirEvento("muestras.registradas", { otId: id, tenantId: tenantDe(req), usuarioId: req?.user?.sub ?? null, muestraIds: r.muestras.map((m) => m.id) });
    return r;
  }
}

@ApiTags("flujo-puente")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("flujo/muestras")
export class RecepcionMuestraController {
  constructor(private readonly svc: RegistroMuestrasService, private readonly equipos: EquiposService) {}

  @Patch(":id/recepcion")
  @RequierePermiso("muestra.crear")
  @ApiOperation({ summary: "Completa o corrige la recepción de una muestra (toma, condición, sello, identificación, otros laboratorios)" })
  async recepcion(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const r = await this.svc.actualizarRecepcion(id, RecepcionBody.parse(body ?? {}), tenantDe(req), req);
    await this.equipos.eslabonesRecepcion(tenantDe(req), req?.user?.sub ?? null, [id]);
    return r;
  }

  @Post(":id/metodos")
  @RequierePermiso("muestra.crear")
  @ApiOperation({ summary: "Agrega métodos a una muestra ya recepcionada (Recepción o jefatura, con motivo; queda en el historial)" })
  agregarMetodos(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const d = z
      .object({ metodoIds: z.array(z.string().uuid()).min(1, "Elija al menos un método.").max(50), motivo: z.string().trim().min(5, "Indique el motivo.").max(500) })
      .strict()
      .parse(body ?? {});
    return this.svc.agregarMetodos(id, d, tenantDe(req), req);
  }
}

/* ============================ MÓDULO ============================ */

@Module({
  // Numeración del informe de respuesta de una orden interna (RESPUESTA_OI); recepción y equipo en la captura.
  imports: [PlantillaRenderModule, RecepcionModule, EquiposModule],
  controllers: [
    SolicitudCosteoController,
    // Las rutas estáticas de órdenes internas (destinos, ot/:otId) van ANTES que el CRUD.
    OrdenInternaConsultaController,
    // R3: lo que pasa a otro laboratorio sin orden interna (antes del CRUD).
    OiPendientesController,
    OrdenInternaController,
    // El controlador de /sugerir va ANTES que el CRUD para ganar a `@Get(":id")`.
    FormatoInformeSugerirController,
    FormatoInformeController,
    FlujoOtController,
    CosteoController,
    PuenteOtController,
    PuenteResultadoController,
    RegistroMuestrasController,
    RecepcionMuestraController,
  ],
  providers: [
    SolicitudCosteoService,
    OrdenInternaService,
    OiPendientesService,
    FormatoInformeService,
    FlujoOtService,
    CosteoService,
    PuenteAnalisisService,
    RegistroMuestrasService,
  ],
  // BPCH (internación / reinspección) registra cada lote como muestra de la OT
  // con el mismo servicio que la pestaña «Muestras» del expediente.
  // Especificaciones técnicas (desglose en componentes) genera ensayos con el mismo puente.
  // Los formularios especializados (frente r2a) escriben su valor con el puente.
  exports: [RegistroMuestrasService, PuenteAnalisisService],
})
export class FlujoRealModule {}
