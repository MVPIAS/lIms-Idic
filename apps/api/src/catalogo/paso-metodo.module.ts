import { RecursoDeLaboratorio } from "../rbac/alcance-catalogo.guard";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  Injectable,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { compararVersiones, exigirMotivoCircuito, versionarCircuito, versionesCircuito } from "../common/circuito-version";
import { BaseCrudService } from "../common/base-crud.service";
import { BaseCrudController } from "../common/base-crud.controller";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso, RequierePermisoCrud } from "../auth/permisos.decorator";

/**
 * =============================================================================
 * PASOS / CAMPOS EDITABLES POR ENSAYO (método) · tabla `paso_metodo`.
 *
 * En el manual de StarLIMS, al crear la O/T se baja hasta el ENSAYO y ahí se
 * definen los PASOS/campos que el analista captura (p.ej. "Fuerza", "Area",
 * "Masa Inicial"). Aquí se gestiona esa DEFINICIÓN (no la captura de valores).
 *
 * DDL fuente: packages/db/align_pasos_metodo.sql. Siembra real desde ANALFIELDS
 * (packages/db/seed_pasos_metodo.sql, generado por 07_migracion/build_seed_pasos.py).
 * Modelo Prisma `PasoMetodo` (schema.prisma).
 *
 * Rutas bajo `pasos-metodo`:
 *   GET  /pasos-metodo?catMetodoId=  · lista los pasos de un método, en orden.
 *   GET  /pasos-metodo/:id           · detalle
 *   POST /pasos-metodo               · crear paso
 *   PATCH/pasos-metodo/:id           · editar paso (incl. instruccion libre)
 *   DELETE /pasos-metodo/:id         · eliminar (soft delete)
 *   POST /pasos-metodo/reordenar     · { catMetodoId, pasos: [{ id, orden }], motivo }
 *   GET  /pasos-metodo/versiones?catMetodoId= y /pasos-metodo/versiones/comparar?…&a=&b=
 *
 * Todo cambio pide `motivo` y deja una versión numerada del método (contrato
 * §4.5.2, common/circuito-version.ts): los ensayos ya capturados siguen con la suya.
 *
 * Permisos, igual que el resto del catálogo v2: se LEE con `muestra.ver` (roles
 * operativos, para consultarlos en el wizard de O/T) y se GESTIONA/escribe con
 * `catalogo.gestionar`.
 * =============================================================================
 */

const PERMISOS_PASO = {
  ver: "muestra.ver",
  crear: "catalogo.gestionar",
  editar: "catalogo.gestionar",
  eliminar: "catalogo.gestionar",
} as const;

@Injectable()
export class PasoMetodoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "pasoMetodo",
      search: ["nombre", "instruccion"],
      orderBy: [{ orden: "asc" }, { nombre: "asc" }],
      tenant: true,
      softDelete: true,
    });
  }

  /** Aplica el cambio y deja la versión de los pasos del método en la misma transacción. */
  async conVersion<T>(tenantId: string, catMetodoIds: string[], motivo: string, usuarioId: string | null | undefined, cambio: (tx: any) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const r = await cambio(tx);
      for (const clave of [...new Set(catMetodoIds)].sort()) await versionarCircuito(tx, { tenantId, tipo: "PASOS_METODO", clave, motivo, usuarioId });
      return r;
    });
  }

  versiones(tenantId: string, catMetodoId: string) {
    return versionesCircuito(this.prisma, tenantId, "PASOS_METODO", catMetodoId);
  }

  comparar(tenantId: string, catMetodoId: string, a: number, b: number) {
    return compararVersiones(this.prisma, tenantId, "PASOS_METODO", catMetodoId, a, b);
  }
}

const ReordenarBody = z.object({
  catMetodoId: z.string().uuid(),
  pasos: z.array(z.object({ id: z.string().uuid(), orden: z.number().int().min(0).max(9999) })).min(1).max(200),
});
const uuid = (v: unknown): string => {
  const r = z.string().uuid().safeParse(v);
  if (!r.success) throw new BadRequestException("Indique el método (catMetodoId).");
  return r.data;
};

const PasoMetodoCreate = z.object({
  catMetodoId: z.string().uuid(),
  orden: z.coerce.number().int().default(0),
  nombre: z.string().min(1).max(200),
  tipoDato: z.enum(["numero", "texto", "seleccion"]).default("numero"),
  unidad: z.string().max(40).optional(),
  formato: z.string().max(40).optional(),
  instruccion: z.string().optional(),
  obligatorio: z.boolean().default(true),
  activo: z.boolean().default(true),
});

// Al editar, null vacía el campo (si no, borrar la unidad o la instrucción no quedaba guardado).
const PasoMetodoUpdate = PasoMetodoCreate.partial().extend({
  unidad: z.string().max(40).nullable().optional(),
  formato: z.string().max(40).nullable().optional(),
  instruccion: z.string().nullable().optional(),
});

/** Tenant del usuario autenticado (lo inyecta JwtStrategy en req.user). */
function tenantDe(req: any): string | undefined {
  return req?.user?.tenantId;
}

@ApiTags("pasos-metodo")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("pasos-metodo")
@RequierePermisoCrud(PERMISOS_PASO)
@RecursoDeLaboratorio("paso_metodo")
export class PasoMetodoController extends BaseCrudController {
  protected createSchema = PasoMetodoCreate;
  // En update, catMetodoId no es reasignable desde el form (se omite en la UI),
  // pero se admite parcial por si acaso; BaseCrudService nunca toca el tenant.
  protected updateSchema = PasoMetodoUpdate;
  constructor(protected svc: PasoMetodoService) {
    super();
  }

  /**
   * Sobrescribe el listar heredado para admitir el filtro `?catMetodoId=`
   * (los pasos de un método concreto, ordenados), que es el uso principal:
   * la pantalla de gestión y el wizard de O/T piden los pasos de un método.
   */
  @Get()
  @ApiOperation({ summary: "Lista pasos de un método; filtra por ?catMetodoId= y ?activo=true" })
  override listar(
    @Query("page") page = "1",
    @Query("limit") limit = "100",
    @Query("search") search?: string,
    @Query("catMetodoId") catMetodoId?: string,
    @Query("activo") activo?: string,
    @Req() req?: any,
  ) {
    const where: Record<string, unknown> = {};
    if (catMetodoId) where.catMetodoId = catMetodoId;
    if (activo === "true") where.activo = true;
    return this.svc.listar(
      { page: parseInt(page), limit: parseInt(limit), search, where },
      tenantDe(req),
    );
  }

  @Get("versiones")
  @ApiOperation({ summary: "Versiones de los pasos de un método, con lo que cambió en cada una" })
  async versiones(@Query("catMetodoId") catMetodoId: string, @Req() req: any) {
    return { data: await this.svc.versiones(tenantDe(req) ?? "", uuid(catMetodoId)) };
  }

  @Get("versiones/comparar")
  @ApiOperation({ summary: "Comparación entre dos versiones de los pasos de un método" })
  comparar(@Query("catMetodoId") catMetodoId: string, @Query("a", ParseIntPipe) a: number, @Query("b", ParseIntPipe) b: number, @Req() req: any) {
    return this.svc.comparar(tenantDe(req) ?? "", uuid(catMetodoId), a, b);
  }

  @Post()
  override async crear(@Body() body: unknown, @Req() req: any) {
    const dto = PasoMetodoCreate.parse(body);
    const motivo = exigirMotivoCircuito((body as any)?.motivo);
    const tenantId = tenantDe(req) ?? "";
    return this.svc.conVersion(tenantId, [dto.catMetodoId], motivo, req?.user?.sub, (tx) => tx.pasoMetodo.create({ data: { ...dto, tenantId } }));
  }

  /** Cambia el orden de varios pasos del método a la vez (una sola versión). */
  @Post("reordenar")
  @RequierePermiso("catalogo.gestionar")
  @ApiOperation({ summary: "Reordena los pasos de un método" })
  async reordenar(@Body() body: unknown, @Req() req: any) {
    const dto = ReordenarBody.parse(body);
    const motivo = exigirMotivoCircuito((body as any)?.motivo);
    const tenantId = tenantDe(req) ?? "";
    return this.svc.conVersion(tenantId, [dto.catMetodoId], motivo, req?.user?.sub, async (tx) => {
      for (const p of dto.pasos)
        await tx.pasoMetodo.updateMany({ where: { id: p.id, tenantId, catMetodoId: dto.catMetodoId, deletedAt: null }, data: { orden: p.orden } });
      return { ok: true };
    });
  }

  @Patch(":id")
  override async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const dto = PasoMetodoUpdate.parse(body);
    const motivo = exigirMotivoCircuito((body as any)?.motivo);
    const tenantId = tenantDe(req) ?? "";
    const actual: any = await this.svc.detalle(id, tenantId);
    return this.svc.conVersion(tenantId, [actual.catMetodoId, dto.catMetodoId ?? actual.catMetodoId], motivo, req?.user?.sub, (tx) =>
      tx.pasoMetodo.update({ where: { id }, data: dto }),
    );
  }

  @Delete(":id")
  override async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const motivo = exigirMotivoCircuito(req?.body?.motivo);
    const tenantId = tenantDe(req) ?? "";
    const actual: any = await this.svc.detalle(id, tenantId);
    return this.svc.conVersion(tenantId, [actual.catMetodoId], motivo, req?.user?.sub, (tx) => tx.pasoMetodo.update({ where: { id }, data: { deletedAt: new Date() } }));
  }
}

@Module({
  controllers: [PasoMetodoController],
  providers: [PasoMetodoService],
})
export class PasoMetodoModule {}
