/**
 * Repositorio de plantillas (pantalla «Plantillas de informe», recurso /plantillas).
 *
 * Una plantilla no se borra: tiene versiones aprobadas y documentos emitidos
 * que la citan (certificado.plantilla_id, plantilla_uso), y su historial es
 * evidencia del control documental. «Eliminar» la DESACTIVA: deja de
 * ofrecerse al emitir y en la plantilla sugerida, se ve con el filtro
 * «inactivas» y quien tiene plantilla.gestionar la reactiva. Cada cambio queda
 * en audit_log con la acción «desactivar» / «reactivar». No hay permiso de
 * superadministración para el borrado físico, así que no existe.
 *
 * Tipos: desde esta pantalla se crean plantillas de informe y certificado. La
 * de la cotización (DCO-FORM04) y las de los documentos del sistema (SIS-…)
 * las crea el SQL de alineación; aquí se pueden renombrar, pero su tipo y su
 * REPID no cambian (el código las busca por ellos).
 */
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { PermisoGuard } from "../auth/permiso.guard";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { BaseCrudService } from "../common/base-crud.service";
import { BaseCrudController } from "../common/base-crud.controller";
import { separarVaciados } from "../common/vaciados";
import { RequierePermiso, RequierePermisoCrud } from "../auth/permisos.decorator";
import { TIPOS_DOCUMENTO } from "../rbac/rbac.constants";

/** Tipos que se crean desde la pantalla. */
export const TIPOS_PLANTILLA_PANTALLA = ["CERTIFICADO", "I.ENSAYO", "I.TECNICO", "IVC", "PLANILLA", "BOLETIN", "OTRO"] as const;
/** Tipos con plantilla propia que crea el SQL y que el código busca por REPID. */
export const TIPOS_PLANTILLA_SISTEMA = ["COTIZACION", "DOCUMENTO_SISTEMA"] as const;

export const PlantillaCreate = z.object({
  repid: z.string().min(1).max(20),
  nombre: z.string().min(1).max(160),
  tipo: z.enum(TIPOS_PLANTILLA_PANTALLA),
  emision: z.enum(["conjunto", "individual"]).default("conjunto"),
  archivoRef: z.string().max(200).optional(),
  /** Tipo de documento de la matriz (firmas y numeración) que emite la plantilla; vacío = automático (B-022). */
  tipoDocumento: z.preprocess((v) => (v === "" ? null : v), z.enum(TIPOS_DOCUMENTO).nullable().optional()),
  version: z.string().max(10).default("v1"),
});
/** Edición: sin `activo` (se desactiva y reactiva con sus rutas, que dejan auditoría). */
export const PlantillaUpdate = PlantillaCreate.partial();

const MotivoSchema = z.object({ motivo: z.string().trim().max(500).optional() }).strict();
const ESTADOS = ["activas", "inactivas", "todas"] as const;
export type EstadoListado = (typeof ESTADOS)[number];

export function whereEstado(estado: string | undefined): { activo?: boolean } {
  const e = (ESTADOS as readonly string[]).includes(estado ?? "") ? (estado as EstadoListado) : "activas";
  return e === "todas" ? {} : { activo: e === "activas" };
}

/**
 * Cambios de tipo y REPID permitidos al editar. Devuelve el mensaje del
 * rechazo o null. Reenviar el mismo tipo (el formulario manda todos los
 * campos) no es un cambio.
 */
export function motivoEdicionNoPermitida(actual: { tipo: string; repid: string }, cambio: { tipo?: string; repid?: string }): string | null {
  const sistema = (TIPOS_PLANTILLA_SISTEMA as readonly string[]).includes(actual.tipo);
  const cambiaTipo = cambio.tipo !== undefined && cambio.tipo !== actual.tipo;
  const cambiaRepid = cambio.repid !== undefined && cambio.repid !== actual.repid;
  if (sistema && (cambiaTipo || cambiaRepid))
    return actual.tipo === "COTIZACION"
      ? "La plantilla de la cotización conserva su tipo y su REPID: el sistema la busca por ellos. Su diseño se cambia en «Versiones de plantillas»."
      : "Las plantillas de los documentos del sistema conservan su tipo y su REPID: el sistema las busca por ellos. Su formato se cambia en «Versiones de plantillas».";
  if (cambiaTipo && !(TIPOS_PLANTILLA_PANTALLA as readonly string[]).includes(cambio.tipo!))
    return `Tipo no admitido. Valores: ${TIPOS_PLANTILLA_PANTALLA.join(", ")}.`;
  return null;
}

@Injectable()
export class PlantillaInformeService extends BaseCrudService {
  constructor(private readonly db: PrismaService) {
    super(db, { model: "plantillaInforme", search: ["repid", "nombre", "tipo"], softDelete: true });
  }

  async actualizarSeguro(id: string, body: Record<string, unknown>, tenantId?: string) {
    const actual = (await this.detalle(id, tenantId)) as { tipo: string; repid: string };
    const no = motivoEdicionNoPermitida(actual, body as { tipo?: string; repid?: string });
    if (no) throw new BadRequestException(no);
    // El mismo tipo de una plantilla del sistema no pasa la validación de la pantalla: se quita.
    const { tipo, activo: _activo, ...resto } = body as any;
    const cuerpo = tipo !== undefined && tipo !== actual.tipo ? { ...resto, tipo } : resto;
    const { cuerpo: limpio, vaciados } = separarVaciados(PlantillaUpdate, (c) => this.admiteNulo(c), cuerpo);
    const datos = PlantillaUpdate.parse(limpio);
    return this.actualizar(id, { ...datos, ...vaciados }, tenantId);
  }

  /** Desactiva (o reactiva) y lo deja en audit_log. */
  async cambiarActivo(id: string, activo: boolean, req: any, motivo?: string) {
    const tenantId = req?.user?.tenantId;
    const p = (await this.detalle(id, tenantId)) as { id: string; repid: string; nombre: string; activo: boolean; tenantId: string };
    if (p.activo === activo)
      throw new ConflictException(activo ? "La plantilla ya está activa." : "La plantilla ya está desactivada.");
    await this.db.plantillaInforme.update({ where: { id }, data: { activo } });
    await this.db
      .$executeRawUnsafe(
        `INSERT INTO audit_log (tenant_id, usuario_id, username, accion, entidad_tipo, entidad_id, entidad_codigo, motivo, metadata)
         VALUES ($1::uuid, $2::uuid, $3, $4, 'plantilla_informe', $5::uuid, $6, $7, $8::jsonb)`,
        p.tenantId,
        /^[0-9a-f-]{36}$/i.test(String(req?.user?.sub ?? "")) ? req.user.sub : null,
        req?.user?.username ?? null,
        activo ? "reactivar" : "desactivar",
        id,
        p.repid,
        motivo || (activo ? "Plantilla reactivada." : "Plantilla desactivada: ya no se ofrece al emitir."),
        JSON.stringify({ nombre: p.nombre, activo }),
      )
      .catch(() => undefined);
    return {
      id,
      activo,
      mensaje: activo
        ? `Plantilla ${p.repid} reactivada: vuelve a ofrecerse al emitir.`
        : `Plantilla ${p.repid} desactivada. No se borra: conserva sus versiones y los documentos emitidos con ella, y se puede reactivar (filtro «Inactivas»).`,
    };
  }
}

@ApiTags("plantillas")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("plantillas")
@RequierePermisoCrud({
  ver: "plantilla.ver",
  crear: "plantilla.gestionar",
  editar: "plantilla.gestionar",
  eliminar: "plantilla.gestionar",
})
export class PlantillaInformeController extends BaseCrudController {
  protected createSchema = PlantillaCreate;
  protected updateSchema = PlantillaUpdate;
  constructor(protected svc: PlantillaInformeService) {
    super();
  }

  /** ?estado=activas (por defecto) | inactivas | todas. Los selectores de emisión piden las activas. */
  @Get()
  override listar(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
    @Req() req?: any,
    @Query("estado") estado?: string,
  ) {
    return this.svc.listar({ page: parseInt(page), limit: parseInt(limit), search, where: whereEstado(estado) }, req?.user?.tenantId);
  }

  @Patch(":id")
  override actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.actualizarSeguro(id, (body ?? {}) as Record<string, unknown>, req?.user?.tenantId);
  }

  /** «Eliminar» de la pantalla: desactiva. Nunca borra la plantilla ni su historial. */
  @Delete(":id")
  override eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    if (req) req.auditAccion = "desactivar"; // audit.interceptor: no registrar «eliminar»
    return this.svc.cambiarActivo(id, false, req);
  }

  @Post(":id/desactivar")
  @RequierePermiso("plantilla.gestionar")
  desactivar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.cambiarActivo(id, false, req, MotivoSchema.parse(body ?? {}).motivo);
  }

  @Post(":id/reactivar")
  @RequierePermiso("plantilla.gestionar")
  reactivar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.cambiarActivo(id, true, req, MotivoSchema.parse(body ?? {}).motivo);
  }
}
