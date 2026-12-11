/**
 * Planillas de captura en Excel · API.
 *
 *   Resultados de una OT (todos los laboratorios e inspecciones BPCH):
 *     GET  /planillas-captura/resultados-ot/:otId/descargar     → .xlsx
 *     POST /planillas-captura/resultados-ot/:otId/vista-previa  (archivo) → errores y cambios por fila
 *     POST /planillas-captura/resultados-ot/:otId/aplicar       (archivo [, confirmarAvisos]) → graba fila a fila
 *   Puntos de calibración (formulario por puntos de Metrología):
 *     POST /planillas-captura/metrologia-puntos/descargar       { datos, magnitud, contextoId } → .xlsx
 *     POST /planillas-captura/metrologia-puntos/leer            (archivo, datos, magnitud, contextoId) → vista previa + puntos
 *
 * Grabar usa EXACTAMENTE el servicio de la pantalla (PuenteAnalisisService.capturarValor:
 * alcance por laboratorio, estados, QC, equipo, reglas de aceptación, consumos,
 * traza del ensayo). La vista previa no graba nada. Cada subida que graba queda
 * en audit_log con el archivo, su huella SHA-256 y el resultado por fila.
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  Injectable,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { AuthGuard } from "@nestjs/passport";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { PrismaService } from "../common/prisma.service";
import { DEV_TENANT } from "../common/base-crud.service";
import { MAX_BYTES_ARCHIVO } from "../common/tabla-archivo";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso } from "../auth/permisos.decorator";
import { SinAlcanceDeEscritura } from "../rbac/alcance-catalogo.guard";
import { AmbitoUnidad } from "../rbac/ambito-unidad.guard";
import { CapturarValorBody, FlujoRealModule, PuenteAnalisisService } from "../flujo-real/flujo-real.module";
import { ReglasCapturaService } from "../formularios/reglas-captura.service";
import {
  analizarPlanilla,
  generarPlanilla,
  leerPlanilla,
  nombreArchivoPlanilla,
  PlanillaError,
  type AnalisisPlanilla,
  type DefinicionPlanilla,
} from "./planilla-captura";
import { leerReglas } from "../laboratorio/reglas-aceptacion";
import { definicionResultadosOt, entradaDeFila, metaDe, validadorResultados, type EquipoPlanilla, type ResultadoDeOt } from "./resultados-ot";
import { aplicarPuntos, datosPuntosDe, definicionPuntos } from "./metrologia-puntos";

const tenantDe = (req: any): string => req?.user?.tenantId ?? DEV_TENANT;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const SUBIDA = FileInterceptor("archivo", { limits: { fileSize: MAX_BYTES_ARCHIVO, files: 1, fields: 6 } });

/** Secreto de la firma de las planillas (mismo origen que el JWT; nunca sale del servidor). */
const secreto = () => process.env.PLANILLA_SECRET || process.env.JWT_SECRET || "lims-planilla";

type Archivo = { originalname?: string; buffer?: Buffer; size?: number } | undefined;

function exigirArchivo(a: Archivo): { nombre: string; buffer: Buffer } {
  if (!a?.buffer?.length) throw new BadRequestException("Adjunte la planilla Excel (.xlsx) descargada desde el LIMS.");
  const nombre = String(a.originalname ?? "planilla.xlsx").replace(/[^\p{L}\p{N} ._()-]+/gu, "_").slice(0, 120);
  return { nombre, buffer: a.buffer };
}

/** Mensaje legible de un error del servicio de captura (400/409…). */
function mensajeDe(e: unknown): string {
  if (e instanceof HttpException) {
    const r: any = e.getResponse();
    const m = typeof r === "string" ? r : r?.message;
    return Array.isArray(m) ? m.join(" ") : String(m ?? e.message);
  }
  if (e && typeof e === "object" && "issues" in (e as any)) return ((e as any).issues ?? []).map((i: any) => i.message).join(" ");
  return e instanceof Error ? e.message : String(e);
}

@Injectable()
export class PlanillaCapturaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly puente: PuenteAnalisisService,
    private readonly reglasCaptura: ReglasCapturaService,
  ) {}

  /* --------------------------------------------------- resultados OT --- */

  /** Definición ACTUAL de la planilla de la OT (lo que ve el usuario en la captura). */
  private async definicionOt(otId: string, req: any) {
    const tenantId = tenantDe(req);
    const datos: any = await this.puente.resultadosDeOt(otId, tenantId, req);
    const equipos: EquipoPlanilla[] = await this.puente
      .equiposDeOt(otId, tenantId, req)
      .then((x: any) => (x?.equipos ?? []).map((e: any) => ({ id: e.id, codigo: e.codigo, nombre: e.nombre, unidadId: e.unidadId ?? null, apto: !!e.apto })))
      .catch(() => [] as EquipoPlanilla[]);
    const resultados: ResultadoDeOt[] = datos.resultados ?? [];
    // QA-01: métodos que exigen duplicado (reglas de captura «duplicados»): la planilla lleva la columna X′.
    if (resultados.length) {
      const reglas = await this.prisma.$queryRawUnsafe<{ id: string; reglas: unknown }[]>(
        `SELECT r.id, m.reglas_captura AS reglas FROM resultado r JOIN cat_metodo m ON m.id = r.cat_metodo_id WHERE r.id = ANY($1::uuid[])`,
        resultados.map((r) => r.id),
      ).catch(() => [] as { id: string; reglas: unknown }[]);
      const conDuplicado = new Set(reglas.filter((x) => leerReglas(x.reglas).some((g) => g.tipo === "duplicados")).map((x) => x.id));
      for (const r of resultados) r.duplicado = conDuplicado.has(r.id);
    }
    // Formulario especializado, preparación de la muestra o trabajo del DSA pendiente: lo dice el mismo servicio que bloquea la captura.
    const especiales = new Map<string, string | null>();
    for (const r of resultados) {
      if (r.estado === "revisado_n1" || r.estado === "aprobado" || r.estado === "no_ejecutado" || (r.puedo && !r.puedo.capturar)) continue;
      try {
        await this.reglasCaptura.exigirCapturable(r.id, tenantId, null);
      } catch (e) {
        especiales.set(r.id, `${mensajeDe(e)} (se captura en su formulario en pantalla)`);
      }
    }
    const def = definicionResultadosOt({ ot: datos.ot, resultados }, equipos, especiales);
    const meta = new Map(resultados.map((r) => [r.id, metaDe(r)]));
    return { def, meta, equipos, ot: datos.ot as { id: string; codigo: string } };
  }

  async descargarOt(otId: string, req: any) {
    const { def } = await this.definicionOt(otId, req);
    const usuario = req?.user?.username ?? null;
    return { nombre: nombreArchivoPlanilla(def.nombreArchivo), buffer: generarPlanilla(def, secreto(), { usuario }) };
  }

  private analizar(def: DefinicionPlanilla, buffer: Buffer, validar?: Parameters<typeof analizarPlanilla>[3]): AnalisisPlanilla {
    try {
      return analizarPlanilla(def, leerPlanilla(buffer), secreto(), validar);
    } catch (e) {
      if (e instanceof PlanillaError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  async vistaPreviaOt(otId: string, archivo: Archivo, req: any) {
    const a = exigirArchivo(archivo);
    const { def, meta, equipos } = await this.definicionOt(otId, req);
    const analisis = this.analizar(def, a.buffer, validadorResultados(meta, equipos));
    return { archivo: a.nombre, ...analisis };
  }

  /**
   * Graba las filas «listas» con el servicio de la captura en pantalla, una a
   * una (cada una con sus reglas; un error en una fila no detiene las demás).
   */
  async aplicarOt(otId: string, archivo: Archivo, opciones: { confirmarAvisos?: boolean }, req: any) {
    const a = exigirArchivo(archivo);
    const { def, meta, equipos, ot } = await this.definicionOt(otId, req);
    const analisis = this.analizar(def, a.buffer, validadorResultados(meta, equipos));
    const porId = new Map(def.filas.map((f) => [f.id, f]));
    const tenantId = tenantDe(req);
    const resultados: { filaExcel: number; id: string; etiqueta: string; estado: "grabado" | "error"; mensaje: string | null; veredicto?: string | null }[] = [];
    for (const f of analisis.filas.filter((x) => x.estado === "listo")) {
      const fila = porId.get(f.id)!;
      try {
        const entrada = CapturarValorBody.parse(
          entradaDeFila(fila, f.valores, meta.get(f.id)!, equipos, { archivo: a.nombre, confirmarAvisos: !!opciones.confirmarAvisos }),
        );
        const r: any = await this.puente.capturarValor(f.id, entrada, tenantId, req);
        resultados.push({ filaExcel: f.filaExcel, id: f.id, etiqueta: f.etiqueta, estado: "grabado", mensaje: null, veredicto: r?.veredicto ?? null });
      } catch (e) {
        resultados.push({ filaExcel: f.filaExcel, id: f.id, etiqueta: f.etiqueta, estado: "error", mensaje: mensajeDe(e) });
      }
    }
    const grabadas = resultados.filter((r) => r.estado === "grabado").length;
    await this.auditar(req, "planilla_excel_subida", "orden_trabajo", otId, {
      tipo: def.tipo,
      ot: ot.codigo,
      archivo: a.nombre,
      sha256: createHash("sha256").update(a.buffer).digest("hex"),
      bytes: a.buffer.length,
      resumen: analisis.resumen,
      grabadas,
      conError: resultados.length - grabadas,
      filas: resultados.map((r) => ({ fila: r.filaExcel, resultadoId: r.id, estado: r.estado, mensaje: r.mensaje })),
      rechazadas: analisis.filas.filter((x) => x.estado === "error" || x.estado === "bloqueada").map((x) => ({ fila: x.filaExcel, id: x.id || null, motivo: x.errores[0] ?? null })),
    });
    return { archivo: a.nombre, grabadas, conError: resultados.length - grabadas, resultados, analisis };
  }

  /* ----------------------------------------------- metrología: puntos --- */

  private defPuntos(body: any) {
    const datos = datosPuntosDe(typeof body?.datos === "string" ? JSON.parse(body.datos || "{}") : body?.datos);
    const magnitud = String(body?.magnitud ?? "magnitud").replace(/[|]/g, " ").slice(0, 60) || "magnitud";
    const contextoId = String(body?.contextoId ?? "nueva").replace(/[|]/g, " ").slice(0, 60) || "nueva";
    return { datos, def: definicionPuntos(datos, { contextoId, magnitud }) };
  }

  descargarPuntos(body: any, req: any) {
    const { def } = this.defPuntos(body);
    return { nombre: nombreArchivoPlanilla(def.nombreArchivo), buffer: generarPlanilla(def, secreto(), { usuario: req?.user?.username ?? null }) };
  }

  leerPuntos(archivo: Archivo, body: any) {
    const a = exigirArchivo(archivo);
    let base;
    try {
      base = this.defPuntos(body);
    } catch {
      throw new BadRequestException("Datos del formulario no válidos.");
    }
    const analisis = this.analizar(base.def, a.buffer);
    const listos = analisis.filas.filter((f) => f.estado === "listo");
    return { archivo: a.nombre, ...analisis, datos: analisis.resumen.error ? null : aplicarPuntos(base.datos, listos) };
  }

  /* ---------------------------------------------------------- auditoría --- */

  private async auditar(req: any, accion: string, entidad: string, id: string, detalle: unknown) {
    await this.prisma
      .$executeRawUnsafe(
        `INSERT INTO audit_log (tenant_id, usuario_id, username, accion, entidad_tipo, entidad_id, diff, motivo)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7::jsonb, $8)`,
        tenantDe(req),
        req?.user?.sub ?? null,
        req?.user?.username ?? null,
        accion,
        entidad,
        id,
        JSON.stringify(detalle),
        `Planilla Excel ${(detalle as any)?.archivo ?? ""}`.trim(),
      )
      .catch(() => undefined);
  }
}

function enviarXlsx(res: any, x: { nombre: string; buffer: Buffer }) {
  res.setHeader("Content-Type", XLSX);
  res.setHeader("Content-Disposition", `attachment; filename="${x.nombre}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(x.buffer);
}

@ApiTags("planillas-captura")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("planillas-captura/resultados-ot")
export class PlanillaResultadosOtController {
  constructor(private readonly svc: PlanillaCapturaService) {}

  @Get(":otId/descargar")
  @RequierePermiso("resultado.crear")
  @ApiOperation({ summary: "Planilla Excel para capturar los resultados de la OT (columnas fijas bloqueadas, firma de la OT)" })
  async descargar(@Param("otId", ParseUUIDPipe) otId: string, @Req() req: any, @Res() res: any) {
    enviarXlsx(res, await this.svc.descargarOt(otId, req));
  }

  @Post(":otId/vista-previa")
  @SinAlcanceDeEscritura() // no escribe: lee y valida la planilla
  @RequierePermiso("resultado.crear")
  @UseInterceptors(SUBIDA)
  @ApiOperation({ summary: "Vista previa de la planilla subida: errores por fila y cambios (no graba)" })
  vistaPrevia(@Param("otId", ParseUUIDPipe) otId: string, @UploadedFile() archivo: any, @Req() req: any) {
    return this.svc.vistaPreviaOt(otId, archivo, req);
  }

  @Post(":otId/aplicar")
  @RequierePermiso("resultado.crear")
  @UseInterceptors(SUBIDA)
  @ApiOperation({ summary: "Graba las filas válidas de la planilla con el servicio de la captura en pantalla" })
  aplicar(@Param("otId", ParseUUIDPipe) otId: string, @UploadedFile() archivo: any, @Body() body: any, @Req() req: any) {
    const confirmarAvisos = body?.confirmarAvisos === true || body?.confirmarAvisos === "true" || body?.confirmarAvisos === "1";
    return this.svc.aplicarOt(otId, archivo, { confirmarAvisos }, req);
  }
}

@ApiTags("planillas-captura")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@AmbitoUnidad("SAM")
@Controller("planillas-captura/metrologia-puntos")
export class PlanillaPuntosController {
  constructor(private readonly svc: PlanillaCapturaService) {}

  @Post("descargar")
  @SinAlcanceDeEscritura()
  @RequierePermiso("metrologia.ver")
  @ApiOperation({ summary: "Planilla Excel de los puntos de calibración del formulario (con lo ya escrito)" })
  descargar(@Body() body: any, @Req() req: any, @Res() res: any) {
    enviarXlsx(res, this.svc.descargarPuntos(body, req));
  }

  @Post("leer")
  @SinAlcanceDeEscritura()
  @RequierePermiso("metrologia.ver")
  @UseInterceptors(SUBIDA)
  @ApiOperation({ summary: "Lee la planilla de puntos: vista previa y puntos para cargar en el formulario (no graba)" })
  leer(@UploadedFile() archivo: any, @Body() body: any) {
    return this.svc.leerPuntos(archivo, body);
  }
}

@Module({
  imports: [FlujoRealModule],
  controllers: [PlanillaResultadosOtController, PlanillaPuntosController],
  providers: [PlanillaCapturaService],
})
export class PlanillaCapturaModule {}
