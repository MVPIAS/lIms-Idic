/**
 * Feriados (contrato §4.5.2) · Administración › Parámetros del sistema › «Feriados».
 * Las cuentas de días hábiles (compromiso de la OT, plazo de cierre, apelación y
 * sus avisos) los descuentan: common/dias-habiles.ts y fn_plazo_habil.
 *
 *   GET   /feriados?anio=AAAA · lista del año (cualquier usuario autenticado)
 *   POST  /feriados           · { fecha, nombre, activo? }  · catalogo.gestionar
 *   PATCH /feriados/:id       · { fecha?, nombre?, activo? } · catalogo.gestionar
 *
 * No se borran: se desactivan (dejan de descontarse en las cuentas nuevas). Es
 * una tabla común del instituto: AlcanceCatalogoGuard exige alcance global.
 */
import { BadRequestException, Body, ConflictException, Controller, Get, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso } from "../auth/permisos.decorator";
import { AlcanceService } from "../rbac/alcance.service";
import { anioChile } from "../common/fecha-chile";

/** ¿Es un día real del calendario (AAAA-MM-DD, entre 2020 y 2100)? */
export function esDiaValido(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m || Number(m[1]) < 2020 || Number(m[1]) > 2100) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const FeriadoCreate = z.object({
  fecha: z.string().refine(esDiaValido, "Indique una fecha válida."),
  nombre: z.string().trim().min(3, "Escriba el nombre del feriado.").max(120),
  activo: z.boolean().default(true),
});
export const FeriadoUpdate = z.object({
  fecha: FeriadoCreate.shape.fecha.optional(),
  nombre: FeriadoCreate.shape.nombre.optional(),
  activo: z.boolean().optional(),
});

const COLS = `f.id, to_char(f.fecha, 'YYYY-MM-DD') AS fecha, f.nombre, f.activo, f.updated_at AS "updatedAt"`;
const YA_EXISTE = "Ya hay un feriado en esa fecha: edítelo en su fila.";
const esDuplicado = (e: any) => e?.code === "23505" || /23505|feriado_tenant_fecha/.test(String(e?.message ?? "") + JSON.stringify(e?.meta ?? {}));

@ApiTags("parametros")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("feriados")
export class FeriadoController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
  ) {}

  @Get()
  @ApiOperation({ summary: "Feriados de un año (por defecto, el actual)" })
  async listar(@Req() req: any, @Query("anio") anioTxt?: string) {
    const anio = anioTxt ? Number(anioTxt) : anioChile();
    if (!Number.isInteger(anio) || anio < 2020 || anio > 2100) throw new BadRequestException("Año no válido.");
    const tenantId = req.user.tenantId;
    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT ${COLS} FROM feriado f WHERE f.tenant_id = $1::uuid AND f.fecha >= make_date($2::int, 1, 1) AND f.fecha <= make_date($2::int, 12, 31) ORDER BY f.fecha`,
      tenantId,
      anio,
    );
    const anios = await this.prisma.$queryRawUnsafe<{ a: number }[]>(`SELECT DISTINCT extract(year FROM fecha)::int AS a FROM feriado WHERE tenant_id = $1::uuid ORDER BY 1`, tenantId);
    const permiso = (req.user.roles ?? []).includes("SUPERADMIN") || (req.user.permisos ?? []).includes("catalogo.gestionar");
    const puedeEditar = permiso && (await this.alcance.alcancePermisos(req, ["catalogo.gestionar"])).esGlobal;
    return { anio, anios: anios.map((x) => Number(x.a)), data, puedeEditar };
  }

  @Post()
  @RequierePermiso("catalogo.gestionar")
  @ApiOperation({ summary: "Agrega un feriado" })
  async crear(@Body() body: unknown, @Req() req: any) {
    const d = FeriadoCreate.parse(body);
    try {
      const [f] = await this.prisma.$queryRawUnsafe<any[]>(
        `INSERT INTO feriado AS f (tenant_id, fecha, nombre, activo, actualizado_por) VALUES ($1::uuid, $2::date, $3, $4, $5::uuid) RETURNING ${COLS}`,
        req.user.tenantId,
        d.fecha,
        d.nombre,
        d.activo,
        req.user.sub ?? null,
      );
      return f;
    } catch (e) {
      if (esDuplicado(e)) throw new ConflictException(YA_EXISTE);
      throw e;
    }
  }

  @Patch(":id")
  @RequierePermiso("catalogo.gestionar")
  @ApiOperation({ summary: "Cambia o desactiva un feriado" })
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const d = FeriadoUpdate.parse(body);
    try {
      const [f] = await this.prisma.$queryRawUnsafe<any[]>(
        `UPDATE feriado f SET fecha = COALESCE($3::date, f.fecha), nombre = COALESCE($4, f.nombre), activo = COALESCE($5::boolean, f.activo),
                actualizado_por = $6::uuid, updated_at = now()
          WHERE f.id = $1::uuid AND f.tenant_id = $2::uuid RETURNING ${COLS}`,
        id,
        req.user.tenantId,
        d.fecha ?? null,
        d.nombre ?? null,
        d.activo ?? null,
        req.user.sub ?? null,
      );
      if (!f) throw new NotFoundException("No existe el feriado.");
      return f;
    } catch (e) {
      if (esDuplicado(e)) throw new ConflictException(YA_EXISTE);
      throw e;
    }
  }
}

@Module({ controllers: [FeriadoController] })
export class FeriadoModule {}
