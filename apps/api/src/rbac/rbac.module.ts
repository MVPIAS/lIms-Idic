import { Controller, Delete, Get, Module, NotFoundException, Param, ParseUUIDPipe, Query, Req, UseGuards, Injectable } from "@nestjs/common";
import { DelegacionService } from "./delegacion.service";
import { BandejaMetrologiaDocumentos } from "./bandeja-metrologia-documentos";
import { ClientesBuscadorController } from "./clientes-buscador.controller";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { BaseCrudService } from "../common/base-crud.service";
import { BaseCrudController } from "../common/base-crud.controller";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequiereAlgunPermiso, RequierePermiso } from "../auth/permisos.decorator";
import { FirmasGestionService, PERMISOS_GESTION_FIRMAS } from "./firmas-gestion";
import { UnidadesController } from "./unidades.controller";
import { UsuariosController } from "./usuarios.controller";
import { CopiarAccesosController } from "./copiar-accesos.controller";
import { PersonasController } from "./usuarios-personas.controller";
import { RolesController } from "./roles.controller";
import { FirmasMatrizController, FirmasMatrizService } from "./firmas-matriz.controller";
import { MeController } from "./me.controller";
import { BandejaService } from "./bandeja.service";

/* ===================== PERMISOS ===================== */
@Injectable()
export class PermisoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, { model: "permiso", search: ["codigo", "modulo", "accion"], tenant: false, softDelete: false, orderBy: { codigo: "asc" } });
  }
}
const PermisoCreate = z.object({
  codigo: z.string().min(1).max(80),
  modulo: z.string().min(1).max(40),
  accion: z.string().min(1).max(40),
  descripcion: z.string().optional(),
});
// Ejemplo de RBAC por ruta: gestionar permisos exige 'admin.usuarios'.
// (mismo patrón aplicable a cualquier controlador: @UseGuards(AuthGuard('jwt'), PermisoGuard) + @RequierePermiso)
@ApiTags("permisos") @ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@RequierePermiso("admin.usuarios")
@Controller("permisos")
export class PermisoController extends BaseCrudController {
  protected createSchema = PermisoCreate;
  protected updateSchema = PermisoCreate.partial();
  constructor(protected svc: PermisoService, private readonly prisma: PrismaService) { super(); }

  /**
   * Matriz rol × permiso para la pantalla de roles. Declarada en ESTA clase para
   * que se registre antes que la ruta heredada GET /permisos/:id (ParseUUIDPipe).
   */
  @Get("matriz")
  @RequierePermiso("admin.roles")
  async matriz(@Req() req: any) {
    const tenantId: string | undefined = req?.user?.tenantId;
    const [permisos, roles, rp] = await Promise.all([
      this.prisma.permiso.findMany({ orderBy: [{ modulo: "asc" }, { codigo: "asc" }] }),
      this.prisma.rol.findMany({
        where: tenantId ? { tenantId } : {},
        select: { id: true, codigo: true, nombre: true, nivel: true },
        orderBy: [{ orden: "asc" }, { codigo: "asc" }],
      }),
      this.prisma.rolPermiso.findMany({
        where: tenantId ? { rol: { tenantId } } : {},
        select: { rolId: true, permiso: { select: { codigo: true } } },
      }),
    ]);
    const porModulo = new Map<string, { id: string; codigo: string; accion: string; descripcion: string | null }[]>();
    for (const p of permisos) {
      const l = porModulo.get(p.modulo) ?? [];
      l.push({ id: p.id, codigo: p.codigo, accion: p.accion, descripcion: p.descripcion ?? null });
      porModulo.set(p.modulo, l);
    }
    const asignaciones: Record<string, string[]> = {};
    for (const r of roles) asignaciones[r.id] = [];
    for (const x of rp) (asignaciones[x.rolId] ??= []).push(x.permiso.codigo);
    for (const k of Object.keys(asignaciones)) asignaciones[k].sort();
    return {
      modulos: [...porModulo.entries()].map(([modulo, permisos]) => ({ modulo, permisos })),
      roles: roles.map((r) => ({ id: r.id, codigo: r.codigo, nombre: r.nombre, nivel: r.nivel ?? null })),
      asignaciones,
    };
  }
}

/* ===================== FIRMAS (imagen + HASH por usuario) ===================== */
/**
 * Listado de firmas registradas (pantalla «Firmas»). Ya NO es un CRUD genérico
 * (pentest SAST-09): con `firma.registrar` cualquiera podía reasignarse por
 * PATCH la firma del Director o borrar la de otra persona.
 *   · GET  /firmas        · las firmas que quien pregunta puede gestionar
 *                            (la suya; su departamento con admin.firmas.departamento;
 *                            todas con admin.usuarios o admin.firmas).
 *   · GET  /firmas/:id    · ídem, una.
 *   · DELETE /firmas/:id  · retira la imagen (la fila y su historial quedan).
 * No hay POST ni PATCH: la imagen se carga en /mi-firma (la propia) o en
 * /mi-firma/usuario/:id (la de otra persona, con los permisos de arriba), y el
 * titular (usuario_id) de una firma no cambia nunca.
 * La imagen no sale nunca en el listado: solo si existe.
 */
@ApiTags("firmas") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("firmas")
export class FirmaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gestion: FirmasGestionService,
  ) {}

  private sinImagen(f: any) {
    const { imagenData, ...resto } = f;
    return { ...resto, tieneImagen: !!imagenData };
  }

  @Get()
  @RequiereAlgunPermiso("firma.registrar", ...PERMISOS_GESTION_FIRMAS)
  async listar(@Query("page") page = "1", @Query("limit") limit = "20", @Req() req: any) {
    const ids = await this.gestion.gestionables(req);
    const where = ids ? { usuarioId: { in: [...ids] } } : {};
    const p = Math.max(1, parseInt(page) || 1);
    const l = Math.min(500, Math.max(1, parseInt(limit) || 20));
    const [total, filas] = await Promise.all([
      this.prisma.firma.count({ where }),
      this.prisma.firma.findMany({ where, orderBy: { registradaAt: "desc" }, skip: (p - 1) * l, take: l }),
    ]);
    return { data: filas.map((f) => this.sinImagen(f)), meta: { page: p, limit: l, total, totalPages: Math.max(1, Math.ceil(total / l)) } };
  }

  @Get(":id")
  @RequiereAlgunPermiso("firma.registrar", ...PERMISOS_GESTION_FIRMAS)
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const f = await this.prisma.firma.findUnique({ where: { id } });
    if (!f) throw new NotFoundException("Firma no encontrada");
    await this.gestion.exigirGestion(req, f.usuarioId);
    return this.sinImagen(f);
  }

  /** Retira la imagen de firma (borrado lógico: la fila y el titular quedan). */
  @Delete(":id")
  @RequiereAlgunPermiso("firma.registrar", ...PERMISOS_GESTION_FIRMAS)
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const f = await this.prisma.firma.findUnique({ where: { id } });
    if (!f) throw new NotFoundException("Firma no encontrada");
    await this.gestion.exigirGestion(req, f.usuarioId);
    const r = await this.prisma.firma.update({ where: { id }, data: { imagenData: null, imagenMime: null, hashSha256: null } });
    await this.gestion.auditar(req, "firma.retirar_imagen", f.usuarioId, { hashAnterior: f.hashSha256 ?? null });
    return this.sinImagen(r);
  }
}

/*
 * USUARIOS · ROLES · UNIDADES · MATRIZ DE FIRMAS · /me
 * Controladores en archivos propios (usuarios/roles/unidades/firmas-matriz/me
 * .controller.ts). Todos usan el PrismaService compartido (antes cada uno
 * instanciaba su propio PrismaClient = un pool de conexiones por controlador).
 * AlcanceService llega por AlcanceModule (@Global, importado en AppModule).
 * Contrato: docs/ADMIN_ROLES.md.
 */
@Module({
  controllers: [
    PermisoController,
    FirmaController,
    // «Copiar accesos de…» (rutas /usuarios/copiar-accesos/… y /usuarios/:id/copiar-accesos…).
    CopiarAccesosController,
    UsuariosController,
    PersonasController,
    RolesController,
    UnidadesController,
    FirmasMatrizController,
    MeController,
    // B-014: buscador acotado de clientes (D11, Jefe de Sucursal).
    ClientesBuscadorController,
  ],
  // BandejaMetrologiaDocumentos: tarjetas de informes técnicos y servicios externos (B-017).
  providers: [PermisoService, FirmasGestionService, FirmasMatrizService, BandejaService, BandejaMetrologiaDocumentos, DelegacionService],
  // FirmasGestionService: /mi-firma (PlantillaRenderModule) decide con ella quién carga la firma de otra persona.
  exports: [FirmasMatrizService, FirmasGestionService],
})
export class RbacModule {}
