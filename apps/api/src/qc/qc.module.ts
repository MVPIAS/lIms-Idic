import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import { RecursoDeLaboratorio } from "../rbac/alcance-catalogo.guard";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { DEV_TENANT } from "../common/base-crud.service";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso } from "../auth/permisos.decorator";
import { AlcanceService } from "../rbac/alcance.service";
import { leerModoBloqueoQc } from "./qc-ejecucion";
import { conVersionMetodo } from "../catalogo/metodo-version";
import { motivoNoRevisable, resultadoAlRegistrar, CRITERIO_DEFECTO, TIPOS_QC, criterioAplicable, erroresConfigQc, tiposQcFaltantes, evaluarCualitativo, faltantesMicrobiologico, metodosQcAjenos, metodosQcDelAlcance, recortarEstadoQc } from "./reglas-qc";
import { AlcanceResultadoService } from "../rbac/alcance-resultado.service";

/**
 * =============================================================================
 * CONTROL DE CALIDAD (QC) · flujo real · contrato 4.2.3 / 4.2.4 / 4.3.7 / 4.3.8
 * -----------------------------------------------------------------------------
 * Blancos, estándares, curvas de calibración y duplicados registrados contra la
 * ORDEN DE TRABAJO y el método de catálogo v2 (`cat_metodo`) — NO contra el
 * `corrida`/`qc_corrida` legacy. Al registrar un control se EVALÚA de forma
 * automática (aprobado/rechazado) según su tipo; también puede revalidarse a
 * mano (PATCH, con aprobado_por → no repudio).
 *
 * El estado global de una OT (`estadoOt`) lo consume además el GATE de emisión
 * de informe (plantilla-render.service.emitir): una OT no puede emitir mientras
 * un método presente en sus muestras con `qc_requerido=true` no tenga al menos
 * un `qc_control` con resultado 'aprobado'. Con el parámetro qc.bloqueo en
 * «ejecucion» (por defecto) tampoco se capturan, revisan ni aprueban los
 * resultados de ese método (qc-ejecucion.ts).
 *
 * DDL: packages/db/align_qc.sql. Permisos RBAC reales del dominio laboratorio:
 *   · resultado.ver     → lectura del QC.
 *   · resultado.crear   → registrar, rechazar o retirar controles.
 *   · resultado.revisar → APROBAR un control, nunca el que registró uno mismo
 *     (segregación de funciones, como en resultados: reglas-qc.ts). Al
 *     registrar, un control que cumple su criterio queda «pendiente» de esa
 *     aprobación; uno que no lo cumple, «rechazado».
 * Todas las acciones exigen que la OT sea del alcance del usuario.
 * =============================================================================
 */

const PERM = { ver: "resultado.ver", gestionar: "resultado.crear" } as const;

/** Umbrales por defecto cuando el control no aporta `criterio` explícito. */
const R2_UMBRAL_DEFECTO = 0.995; // curva de calibración
const CV_UMBRAL_DEFECTO = 10; // %CV duplicados
const RECUP_MIN_DEFECTO = 80; // %recuperación estándar
const RECUP_MAX_DEFECTO = 120;

function tenantDe(req: any): string {
  return req?.user?.tenantId ?? DEV_TENANT;
}
function usuarioDe(req: any): string | undefined {
  return req?.user?.username ?? req?.user?.sub ?? req?.user?.id ?? undefined;
}

/** Número o null (admite coma decimal). */
function aNumero(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim().replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * Parsea `criterio` a {min,max}. Acepta:
 *   · rango  "80-120" | "80..120" | "80,120" (con signo) → {min,max}
 *   · umbral simple "0.995" | "10"                        → {max}
 * Devuelve null si no hay nada numérico.
 */
function parseCriterio(criterio?: string | null): { min?: number; max?: number } | null {
  if (!criterio) return null;
  const s = String(criterio).trim();
  // Los criterios de QC (LD, %recuperación, R², %CV) son NO negativos, así que un
  // guion "80-120" es SIEMPRE separador de rango, nunca un signo. Por eso NO se
  // admite el menos delante del número: si lo admitiéramos, "80-120" se leería
  // como [80, -120] y el rango saldría invertido.
  const nums = s.match(/\d+(?:[.,]\d+)?/g);
  if (!nums || nums.length === 0) return null;
  if (nums.length >= 2) {
    const a = aNumero(nums[0]);
    const b = aNumero(nums[1]);
    if (a === null || b === null) return null;
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  const only = aNumero(nums[0]);
  return only === null ? null : { max: only };
}

/** Cuerpo de registro de un control (con métricas ya calculadas opcionales). */
const RegistrarControlSchema = z.object({
  catMetodoId: z.string().uuid(),
  tipo: z.enum(TIPOS_QC),
  valorEsperado: z.number().finite().optional(),
  valorObtenido: z.number().finite().optional(),
  criterio: z.string().max(200).optional(),
  rCuadrado: z.number().finite().optional(),
  cvPct: z.number().finite().optional(),
  recuperacionPct: z.number().finite().optional(),
  observaciones: z.string().max(1000).optional(),
  /** MRC o patrón usado (identificación, lote, certificado). */
  mrcReferencia: z.string().trim().max(160).optional(),
  /** QC microbiológico (EP-02 ALI-D6): (+) crece / (−) no crece. */
  resultadoCualitativo: z.enum(["+", "-"]).optional(),
  /** Lote del medio de cultivo. */
  loteMedio: z.string().trim().max(80).optional(),
  /** Cepa de referencia ATCC (catálogo qc_cepa_referencia) del control positivo. */
  cepaId: z.string().uuid().optional(),
});
const CepaSchema = z.object({
  codigo: z.string().trim().min(3).max(40),
  organismo: z.string().trim().min(3).max(120),
  numero: z.number().int().min(1).max(999).nullable().optional(),
  activo: z.boolean().optional(),
}).strict();
type RegistrarControl = z.infer<typeof RegistrarControlSchema>;

// `aprobadoPor` ya no lo elige el cliente (se ignora si llega): es quien hace la acción.
const ConfigQcSchema = z.object({
  qcRequerido: z.boolean(),
  qcTipos: z.array(z.string().max(20)).max(6).optional(),
  qcCriterios: z.record(z.string().max(20), z.string().max(40)).optional(),
  /** Motivo del cambio: queda en el historial de versiones del método (contrato §4.3.3). */
  motivo: z.string().max(500).optional(),
});

const RevisarControlSchema = z.object({
  resultado: z.enum(["aprobado", "rechazado", "pendiente"]),
  observaciones: z.string().max(1000).optional(),
});

/** Resultado de la evaluación automática de un control. */
interface Evaluacion {
  resultado: "aprobado" | "rechazado" | "pendiente";
  rCuadrado: number | null;
  recuperacionPct: number | null;
  cvPct: number | null;
}

@Injectable()
export class QcService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Evalúa un control según su tipo y devuelve el veredicto + métricas derivadas.
   *   blanco    → aprobado si |valor_obtenido| <= criterio(LD).
   *   estandar  → %recuperación = obtenido/esperado*100 dentro del rango criterio
   *               (por defecto 80–120%).
   *   curva     → R² >= umbral criterio (por defecto 0.995).
   *   duplicado → %CV <= umbral criterio (por defecto 10%). Si no se aporta cvPct
   *               y hay esperado+obtenido, se calcula el CV de las dos réplicas.
   * Si faltan datos para decidir, queda 'pendiente' (revisión manual por PATCH).
   */
  evaluar(b: RegistrarControl): Evaluacion {
    const esperado = b.valorEsperado ?? null;
    const obtenido = b.valorObtenido ?? null;
    const crit = parseCriterio(b.criterio);
    let rCuadrado: number | null = b.rCuadrado ?? null;
    let recuperacionPct: number | null = b.recuperacionPct ?? null;
    let cvPct: number | null = b.cvPct ?? null;

    let resultado: Evaluacion["resultado"] = "pendiente";

    // QC microbiológico: lectura (+)/(−) contra lo esperado del tipo.
    if (b.resultadoCualitativo && (b.tipo === "positivo" || b.tipo === "negativo" || b.tipo === "blanco"))
      return { resultado: evaluarCualitativo(b.tipo, b.resultadoCualitativo), rCuadrado: null, recuperacionPct: null, cvPct: null };

    switch (b.tipo) {
      case "blanco": {
        // Límite de detección: el blanco no debe superar el criterio (LD).
        const ld = crit?.max ?? crit?.min ?? null;
        if (obtenido !== null && ld !== null) {
          resultado = Math.abs(obtenido) <= ld ? "aprobado" : "rechazado";
        }
        break;
      }
      case "mrc":
      case "patron":
      case "estandar": {
        if (recuperacionPct === null && esperado !== null && esperado !== 0 && obtenido !== null) {
          recuperacionPct = (obtenido / esperado) * 100;
        }
        if (recuperacionPct !== null) {
          const min = crit?.min ?? RECUP_MIN_DEFECTO;
          const max = crit?.max ?? RECUP_MAX_DEFECTO;
          resultado = recuperacionPct >= min && recuperacionPct <= max ? "aprobado" : "rechazado";
        }
        break;
      }
      case "curva": {
        // El R² puede venir en rCuadrado o, por comodidad, en valorObtenido.
        if (rCuadrado === null && obtenido !== null) rCuadrado = obtenido;
        if (rCuadrado !== null) {
          const umbral = crit?.max ?? crit?.min ?? R2_UMBRAL_DEFECTO;
          resultado = rCuadrado >= umbral ? "aprobado" : "rechazado";
        }
        break;
      }
      case "duplicado": {
        if (cvPct === null && esperado !== null && obtenido !== null) {
          const media = (esperado + obtenido) / 2;
          if (media !== 0) {
            // Desviación estándar muestral de dos réplicas = |a-b|/√2.
            const desv = Math.abs(esperado - obtenido) / Math.SQRT2;
            cvPct = (desv / Math.abs(media)) * 100;
          }
        }
        if (cvPct !== null) {
          const umbral = crit?.max ?? crit?.min ?? CV_UMBRAL_DEFECTO;
          resultado = cvPct <= umbral ? "aprobado" : "rechazado";
        }
        break;
      }
    }

    return { resultado, rCuadrado, recuperacionPct, cvPct };
  }

  private async otDelTenant(otId: string, tenantId: string) {
    const ot = await this.prisma.ordenTrabajo.findFirst({ where: { id: otId, tenantId } });
    if (!ot) throw new NotFoundException(`Orden de trabajo ${otId} no encontrada`);
    return ot;
  }

  /* ------------------------------ cepas de referencia (catálogo administrable) --- */

  async cepas(tenantId: string, todas: boolean) {
    return this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, numero, codigo, organismo, activo FROM qc_cepa_referencia
        WHERE tenant_id = $1::uuid AND deleted_at IS NULL AND ($2::boolean OR activo)
        ORDER BY numero NULLS LAST, codigo`,
      tenantId,
      todas,
    );
  }

  async guardarCepa(tenantId: string, id: string | null, body: unknown) {
    const d = CepaSchema.parse(body ?? {});
    try {
      const f = id
        ? await this.prisma.$queryRawUnsafe<any[]>(
            `UPDATE qc_cepa_referencia SET codigo = $3, organismo = $4, numero = $5, activo = COALESCE($6::boolean, activo)
              WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL RETURNING id, numero, codigo, organismo, activo`,
            id, tenantId, d.codigo, d.organismo, d.numero ?? null, d.activo ?? null,
          )
        : await this.prisma.$queryRawUnsafe<any[]>(
            `INSERT INTO qc_cepa_referencia (tenant_id, codigo, organismo, numero, activo)
             VALUES ($1::uuid, $2, $3, $4, COALESCE($5::boolean, true)) RETURNING id, numero, codigo, organismo, activo`,
            tenantId, d.codigo, d.organismo, d.numero ?? null, d.activo ?? null,
          );
      if (!f[0]) throw new NotFoundException("Cepa no encontrada.");
      return f[0];
    } catch (e: any) {
      // Prisma informa el 23505 con el detalle de la clave, no siempre con el nombre del índice.
      if (/ux_qc_cepa|23505/.test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`)) throw new ConflictException(`Ya existe la cepa ${d.codigo}.`);
      throw e;
    }
  }

  /** OT de un control (para comprobar el alcance por laboratorio). */
  async otDeControl(controlId: string, tenantId: string) {
    const c = await this.prisma.qcControl.findFirst({ where: { id: controlId, tenantId, deletedAt: null }, select: { otId: true } });
    if (!c) throw new NotFoundException(`Control de calidad ${controlId} no encontrado`);
    return this.otDelTenant(c.otId, tenantId);
  }

  /**
   * Registra un control con su evaluación automática. Si cumple su criterio
   * queda «pendiente» de que OTRA persona lo apruebe (reglas-qc.ts).
   */
  async registrar(otId: string, body: RegistrarControl, tenantId: string, usuarioId?: string) {
    await this.otDelTenant(otId, tenantId);
    const metodo = await this.prisma.catMetodo.findFirst({
      where: { id: body.catMetodoId, tenantId, deletedAt: null },
    });
    if (!metodo) throw new NotFoundException(`Método de catálogo ${body.catMetodoId} no encontrado`);

    // Criterio: el del control, el del método para ese tipo (BL-167) o el por defecto.
    const crit = await this.prisma.$queryRawUnsafe<{ qc_criterios: Record<string, string> | null }[]>(
      `SELECT qc_criterios FROM cat_metodo WHERE id = $1::uuid`,
      body.catMetodoId,
    ).catch(() => []);
    const criterio = criterioAplicable(body.tipo, body.criterio, crit[0]?.qc_criterios ?? null);
    if ((body.tipo === "mrc" || body.tipo === "patron") && !(body.valorEsperado != null && body.valorObtenido != null))
      throw new BadRequestException(`Un control con ${body.tipo === "mrc" ? "MRC" : "patrón"} necesita el valor certificado (esperado) y el obtenido.`);
    const faltan = faltantesMicrobiologico(body);
    if (faltan.length) throw new BadRequestException(`El control microbiológico necesita: ${faltan.join(", ")}.`);
    if (body.cepaId) {
      const c = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT 1 FROM qc_cepa_referencia WHERE id = $1::uuid AND tenant_id = $2::uuid AND activo AND deleted_at IS NULL`,
        body.cepaId,
        tenantId,
      );
      if (!c.length) throw new BadRequestException("La cepa de referencia no existe o está inactiva.");
    }
    const ev = this.evaluar({ ...body, criterio: criterio ?? undefined });

    return this.prisma.qcControl.create({
      data: {
        tenantId,
        otId,
        catMetodoId: body.catMetodoId,
        tipo: body.tipo,
        valorEsperado: body.valorEsperado ?? null,
        valorObtenido: body.valorObtenido ?? null,
        criterio: criterio ?? null,
        resultado: resultadoAlRegistrar(ev.resultado),
        evaluacion: ev.resultado,
        registradoPor: usuarioId ?? null,
        rCuadrado: ev.rCuadrado,
        recuperacionPct: ev.recuperacionPct,
        cvPct: ev.cvPct,
        observaciones: body.observaciones ?? null,
      },
      include: { catMetodo: { select: { id: true, codigo: true, nombre: true } } },
    }).then(async (c) => {
      if (body.mrcReferencia)
        await this.prisma.$executeRawUnsafe(`UPDATE qc_control SET mrc_referencia = $2 WHERE id = $1::uuid`, c.id, body.mrcReferencia);
      if (body.resultadoCualitativo || body.loteMedio || body.cepaId)
        await this.prisma.$executeRawUnsafe(
          `UPDATE qc_control SET resultado_cualitativo = $2, lote_medio = $3, cepa_id = $4::uuid WHERE id = $1::uuid`,
          c.id,
          body.resultadoCualitativo ?? null,
          body.loteMedio ?? null,
          body.cepaId ?? null,
        );
      return { ...c, mrcReferencia: body.mrcReferencia ?? null, resultadoCualitativo: body.resultadoCualitativo ?? null, loteMedio: body.loteMedio ?? null, cepaId: body.cepaId ?? null };
    });
  }

  /**
   * Aprobación/rechazo manual (deja aprobado_por/aprobado_at para no repudio).
   * Aprobar exige `resultado.revisar` y no ser quien registró el control.
   */
  async revisar(
    controlId: string,
    body: z.infer<typeof RevisarControlSchema>,
    tenantId: string,
    usuario: { id?: string; nombre?: string; puedeRevisar: boolean },
  ) {
    const control = await this.prisma.qcControl.findFirst({
      where: { id: controlId, tenantId, deletedAt: null },
    });
    if (!control) throw new NotFoundException(`Control de calidad ${controlId} no encontrado`);

    const bloqueo = motivoNoRevisable(
      body.resultado,
      { registradoPor: control.registradoPor ?? null, resultado: control.resultado },
      usuario.id,
      usuario.puedeRevisar,
      body.observaciones,
    );
    if (bloqueo)
      throw bloqueo.codigo === 403
        ? new ForbiddenException(bloqueo.mensaje)
        : bloqueo.codigo === 400
          ? new BadRequestException(bloqueo.mensaje)
          : new ConflictException(bloqueo.mensaje);

    const pendiente = body.resultado === "pendiente";
    return this.prisma.qcControl.update({
      where: { id: controlId },
      data: {
        resultado: body.resultado,
        aprobadoPor: pendiente ? null : usuario.nombre ?? usuario.id ?? null,
        aprobadoPorId: pendiente ? null : usuario.id ?? null,
        aprobadoAt: pendiente ? null : new Date(),
        ...(body.observaciones !== undefined
          ? {
              // La justificación de aprobar un control rechazado se suma a lo ya observado.
              observaciones:
                body.resultado === "aprobado" && control.resultado === "rechazado"
                  ? [control.observaciones, `Aprobado pese al rechazo: ${body.observaciones.trim()}`].filter(Boolean).join(" · ").slice(0, 2000)
                  : body.observaciones,
            }
          : {}),
      },
      include: { catMetodo: { select: { id: true, codigo: true, nombre: true } } },
    });
  }

  /**
   * Retira (soft delete) un control registrado por error. Queda en BD con
   * deleted_at (trazabilidad); deja de contar para el estado de la OT y el gate.
   * Un control APROBADO no se retira directamente: primero debe revisarse a
   * «pendiente» o «rechazado» (así la aprobación firmada no desaparece sin rastro).
   */
  async eliminar(controlId: string, tenantId: string) {
    const control = await this.prisma.qcControl.findFirst({
      where: { id: controlId, tenantId, deletedAt: null },
    });
    if (!control) throw new NotFoundException(`Control de calidad ${controlId} no encontrado`);
    if (control.resultado === "aprobado") {
      throw new ConflictException("No se puede eliminar un control aprobado: cambie antes su resultado.");
    }
    await this.prisma.qcControl.update({ where: { id: controlId }, data: { deletedAt: new Date() } });
    return { ok: true };
  }

  /**
   * Métodos con `qc_requerido=true` presentes en las muestras de la OT (vía los
   * resultados materializados por el puente) y si cada uno tiene ya un control
   * 'aprobado' para esta OT. Base del estado global y del GATE de emisión.
   */
  async metodosQcRequerido(otId: string, tenantId: string) {
    // Métodos con QC exigido presentes en la OT (distinct a través de resultado).
    const resultados = await this.prisma.resultado.findMany({
      where: {
        deletedAt: null,
        catMetodoId: { not: null },
        catMetodo: { qcRequerido: true, deletedAt: null },
        muestra: { otId, tenantId, deletedAt: null },
      },
      select: { catMetodo: { select: { id: true, codigo: true, nombre: true } } },
    });

    const porId = new Map<string, { id: string; codigo: string; nombre: string }>();
    for (const r of resultados) if (r.catMetodo) porId.set(r.catMetodo.id, r.catMetodo);
    const metodoIds = [...porId.keys()];

    // Controles aprobados de esta OT por método y tipo, y tipos exigidos por cada método (BL-167).
    const aprobados = metodoIds.length
      ? await this.prisma.qcControl.findMany({
          where: {
            otId,
            tenantId,
            deletedAt: null,
            resultado: "aprobado",
            catMetodoId: { in: metodoIds },
          },
          select: { catMetodoId: true, tipo: true },
        })
      : [];
    const exigidos = metodoIds.length
      ? await this.prisma.$queryRawUnsafe<{ id: string; qc_tipos: string[] | null; qc_criterios: Record<string, string> | null }[]>(
          `SELECT id, qc_tipos, qc_criterios FROM cat_metodo WHERE id = ANY($1::uuid[])`,
          metodoIds,
        ).catch(() => [])
      : [];
    const cfg = new Map(exigidos.map((x) => [x.id, x]));

    return [...porId.values()].map((m) => {
      const tipos = cfg.get(m.id)?.qc_tipos ?? [];
      const faltan = tiposQcFaltantes(tipos, aprobados.filter((a) => a.catMetodoId === m.id).map((a) => a.tipo));
      return { ...m, aprobado: faltan.length === 0, tiposExigidos: tipos, tiposFaltantes: faltan.filter((t) => t !== "cualquiera"), criterios: cfg.get(m.id)?.qc_criterios ?? {} };
    });
  }

  /** Estado global del QC de la OT: {aprobado, faltantes[]} + métodos + controles. */
  async estadoOt(otId: string, tenantId: string) {
    await this.otDelTenant(otId, tenantId);
    const metodos = await this.metodosQcRequerido(otId, tenantId);
    const faltantes = metodos.filter((m) => !m.aprobado).map(({ id, codigo, nombre }) => ({ id, codigo, nombre }));

    const controles = await this.prisma.qcControl.findMany({
      where: { otId, tenantId, deletedAt: null },
      include: { catMetodo: { select: { id: true, codigo: true, nombre: true } } },
      orderBy: { createdAt: "desc" },
    });

    // Columnas del QC microbiológico (align_qc_microbiologico.sql), fuera del modelo Prisma.
    const extra = controles.length
      ? await this.prisma.$queryRawUnsafe<any[]>(
          `SELECT q.id, q.mrc_referencia AS "mrcReferencia", q.resultado_cualitativo AS "resultadoCualitativo", q.lote_medio AS "loteMedio",
                  q.cepa_id AS "cepaId", c.codigo AS "cepaCodigo", c.organismo AS "cepaOrganismo",
                  COALESCE(u.nombre_completo, q.aprobado_por) AS "aprobadoPor"
             FROM qc_control q LEFT JOIN qc_cepa_referencia c ON c.id = q.cepa_id LEFT JOIN usuario u ON u.id = q.aprobado_por_id WHERE q.id = ANY($1::uuid[])`,
          controles.map((c) => c.id),
        ).catch(() => [])
      : [];
    const porId = new Map(extra.map((x) => [x.id, x]));

    return {
      otId,
      // Qué bloquea el QC pendiente (parámetro qc.bloqueo): captura y aprobación + informe, o solo el informe.
      modoBloqueo: await leerModoBloqueoQc(this.prisma as any, tenantId),
      estado: { aprobado: faltantes.length === 0, faltantes },
      metodos,
      controles: controles.map((c) => ({ ...c, ...(porId.get(c.id) ?? {}) })),
    };
  }

  /**
   * GATE de emisión: lanza si algún método con qc_requerido presente en la OT no
   * tiene control aprobado. Devuelve void si todo el QC exigido está aprobado.
   */
  async verificarGate(otId: string, tenantId: string): Promise<void> {
    const metodos = await this.metodosQcRequerido(otId, tenantId);
    const faltantes = metodos.filter((m) => !m.aprobado);
    if (faltantes.length) {
      const lista = faltantes.map((m) => `${m.codigo} · ${m.nombre}${m.tiposFaltantes.length ? ` (falta: ${m.tiposFaltantes.join(", ")})` : ""}`).join("; ");
      throw new ConflictException(
        `No se puede emitir: control de calidad pendiente para el método ${lista}.`,
      );
    }
  }
}

/** Métodos de la OT cuyo QC trabaja el usuario (null = todos) y los que son solo de otro laboratorio. */
interface AlcanceQcOt {
  permitidos: Set<string> | null;
  ajenos: Set<string>;
}

@ApiTags("qc")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("qc")
export class QcController {
  constructor(
    private readonly svc: QcService,
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
    private readonly alcanceResultado: AlcanceResultadoService,
  ) {}

  /**
   * La OT debe existir y ser del alcance del usuario (404 / 403). Como en la
   * captura, el laboratorio DESTINO de una orden interna recibida también entra,
   * pero solo para los métodos de los ensayos derivados a sus laboratorios
   * (F070: el LMB registra el QC de los derivados de una OT del LQA).
   * Al revés, el laboratorio de ORIGEN no ve ni registra el QC de los métodos que
   * solo tienen ensayos derivados a otro laboratorio.
   * Devuelve los métodos permitidos (null = todos) y los ajenos.
   */
  private async exigirOt(otId: string, req: any, permiso: string): Promise<AlcanceQcOt> {
    const ot = await this.prisma.ordenTrabajo.findFirst({
      where: { id: otId, tenantId: tenantDe(req) },
      select: { id: true, codigo: true, unidadPrincipal: true },
    });
    if (!ot) throw new NotFoundException(`Orden de trabajo ${otId} no encontrada`);
    const vista = await this.alcanceResultado.alcanceEnOt(req, ot, permiso);
    const ensayos = await this.prisma.$queryRawUnsafe<{ metodoId: string | null; unidadId: string | null; derivado: boolean }[]>(
      `SELECT r.cat_metodo_id AS "metodoId", l.unidad_id AS "unidadId", COALESCE(l.derivado, FALSE) AS derivado
         FROM resultado r
         JOIN muestra m ON m.id = r.muestra_id
         JOIN LATERAL lims_lab_de_resultado(r.id) l ON TRUE
        WHERE COALESCE(r.ot_id, m.ot_id) = $1::uuid AND r.deleted_at IS NULL AND m.deleted_at IS NULL`,
      otId,
    );
    return {
      permitidos: metodosQcDelAlcance(vista, ensayos),
      ajenos: metodosQcAjenos(vista, ensayos, await this.alcanceResultado.veUnidad(req, permiso)),
    };
  }

  private exigirMetodo({ permitidos, ajenos }: AlcanceQcOt, metodoId: string | null) {
    if (metodoId && ajenos.has(metodoId))
      throw new ForbiddenException("Fuera de su alcance: los ensayos de este método se derivaron a otro laboratorio, que registra su control de calidad.");
    if (permitidos && !(metodoId && permitidos.has(metodoId)))
      throw new ForbiddenException("Fuera de su alcance: el método no corresponde a los ensayos derivados a su laboratorio.");
  }

  @Get("ot/:otId")
  @RequierePermiso(PERM.ver)
  @ApiOperation({ summary: "Controles de QC de la OT + estado global {aprobado, faltantes}" })
  async estado(@Param("otId", ParseUUIDPipe) otId: string, @Req() req: any) {
    const { permitidos, ajenos } = await this.exigirOt(otId, req, PERM.ver);
    return recortarEstadoQc(await this.svc.estadoOt(otId, tenantDe(req)), permitidos, ajenos);
  }

  @Post("ot/:otId/control")
  @RequierePermiso(PERM.gestionar)
  @ApiOperation({ summary: "Registra un control con evaluación automática (si cumple, queda pendiente de aprobación por otra persona)" })
  async registrar(@Param("otId", ParseUUIDPipe) otId: string, @Body() body: unknown, @Req() req: any) {
    const alcance = await this.exigirOt(otId, req, PERM.gestionar);
    const datos = RegistrarControlSchema.parse(body);
    this.exigirMetodo(alcance, datos.catMetodoId);
    return this.svc.registrar(otId, datos, tenantDe(req), req?.user?.sub);
  }

  /** Alcance sobre el control: su OT (o el destino de la OI, para los métodos derivados). */
  private async exigirControl(id: string, req: any) {
    const c = await this.prisma.qcControl.findFirst({
      where: { id, tenantId: tenantDe(req), deletedAt: null },
      select: { otId: true, catMetodoId: true },
    });
    if (!c) throw new NotFoundException(`Control de calidad ${id} no encontrado`);
    this.exigirMetodo(await this.exigirOt(c.otId, req, PERM.gestionar), c.catMetodoId);
  }

  @Patch("control/:id")
  @RequierePermiso(PERM.gestionar)
  @ApiOperation({ summary: "Aprobación (resultado.revisar, no quien lo registró) o rechazo manual del control" })
  async revisar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    await this.exigirControl(id, req);
    const roles: string[] = req?.user?.roles ?? [];
    const puedeRevisar = roles.includes("SUPERADMIN") || (req?.user?.permisos ?? []).includes("resultado.revisar");
    return this.svc.revisar(id, RevisarControlSchema.parse(body), tenantDe(req), {
      id: req?.user?.sub,
      nombre: usuarioDe(req),
      puedeRevisar,
    });
  }

  /**
   * QC del método (contrato §4.2.3, EP-01 3.5, BL-167): si lo exige, qué tipos
   * de control (blanco, estándar, curva, duplicado, MRC, patrón) y el criterio
   * de aceptación de cada uno. Lo edita quien gestiona el catálogo del
   * laboratorio del método (la guarda de alcance del catálogo lo comprueba).
   */
  @Get("metodos/:id")
  @RequierePermiso(PERM.ver)
  async configMetodo(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const f = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, codigo, nombre, qc_requerido AS "qcRequerido", qc_tipos AS "qcTipos", qc_criterios AS "qcCriterios"
         FROM cat_metodo WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
      id,
      tenantDe(req),
    );
    if (!f[0]) throw new NotFoundException("Método no encontrado.");
    return { ...f[0], tipos: TIPOS_QC, criteriosPorDefecto: CRITERIO_DEFECTO };
  }

  @Put("metodos/:id")
  @RequierePermiso("catalogo.gestionar")
  @RecursoDeLaboratorio("cat_metodo")
  async guardarConfigMetodo(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const d = ConfigQcSchema.parse(body ?? {});
    const e = erroresConfigQc(d);
    if (d.qcTipos?.length && d.qcRequerido === false) e.push("Para exigir tipos de control, marque «QC requerido».");
    if (e.length) throw new BadRequestException(e.join(" "));
    const criterios = Object.fromEntries(Object.entries(d.qcCriterios ?? {}).filter(([, v]) => v && String(v).trim()).map(([k, v]) => [k, String(v).trim().replace(/,/g, ".")]));
    // Cambiar el QC del método crea una revisión en su historial de versiones (con motivo).
    const { valor: n } = await conVersionMetodo(
      this.prisma as any,
      { tenantId: tenantDe(req), metodoId: id, usuarioId: req?.user?.sub, motivo: d.motivo, origen: "qc" },
      (tx) =>
        tx.$executeRawUnsafe(
          `UPDATE cat_metodo SET qc_requerido = $3, qc_tipos = $4::text[], qc_criterios = $5::jsonb
            WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
          id,
          tenantDe(req),
          d.qcRequerido,
          [...new Set(d.qcTipos ?? [])],
          JSON.stringify(criterios),
        ) as Promise<number>,
    );
    if (!n) throw new NotFoundException("Método no encontrado.");
    return this.configMetodo(id, req);
  }

  @Get("cepas")
  @RequierePermiso(PERM.ver)
  @ApiOperation({ summary: "Cepas de referencia ATCC del QC microbiológico (?todas=1 incluye inactivas)" })
  cepas(@Req() req: any) {
    return this.svc.cepas(tenantDe(req), req?.query?.todas === "1");
  }

  /**
   * Las cepas son un catálogo común de todo el IDIC: las mantiene quien tiene
   * catalogo.gestionar con alcance GLOBAL (Calidad, Administración), no las
   * jefaturas de un laboratorio (docs/ADMIN_ROLES.md). La pantalla lo pregunta aquí.
   */
  @Get("cepas/edicion")
  @RequierePermiso(PERM.ver)
  @ApiOperation({ summary: "¿Puede el usuario mantener el catálogo de cepas? (catalogo.gestionar con alcance global)" })
  async edicionCepas(@Req() req: any) {
    return { puedeEditar: await this.mantieneCepas(req) };
  }

  private async mantieneCepas(req: any): Promise<boolean> {
    const u = req?.user ?? {};
    if ((u.roles ?? []).includes("SUPERADMIN")) return true;
    if (!(u.permisos ?? []).includes("catalogo.gestionar")) return false;
    return (await this.alcance.alcancePermisos(req, ["catalogo.gestionar"])).esGlobal;
  }

  private async exigirMantenerCepas(req: any) {
    if (!(await this.mantieneCepas(req)))
      throw new ForbiddenException("Las cepas de referencia son un catálogo común del IDIC: las mantienen Calidad y Administración.");
  }

  @Post("cepas")
  @RequierePermiso("catalogo.gestionar")
  async crearCepa(@Body() body: unknown, @Req() req: any) {
    await this.exigirMantenerCepas(req);
    return this.svc.guardarCepa(tenantDe(req), null, body);
  }

  @Put("cepas/:id")
  @RequierePermiso("catalogo.gestionar")
  async editarCepa(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    await this.exigirMantenerCepas(req);
    return this.svc.guardarCepa(tenantDe(req), id, body);
  }

  @Delete("control/:id")
  @RequierePermiso(PERM.gestionar)
  @ApiOperation({ summary: "Retira (soft delete) un control no aprobado registrado por error" })
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    await this.exigirControl(id, req);
    return this.svc.eliminar(id, tenantDe(req));
  }
}

@Module({
  controllers: [QcController],
  providers: [QcService],
  exports: [QcService],
})
export class QcModule {}
