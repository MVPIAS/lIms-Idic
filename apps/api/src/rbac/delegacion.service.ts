import { ForbiddenException, Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service";
import { AlcanceService } from "./alcance.service";
import {
  Delegacion,
  PERMISO_ADMIN_DEPTO,
  PERMISO_ADMIN_TOTAL,
  PERMISO_FIRMAS_DEPTO,
  PERMISO_FIRMAS_TOTAL,
  RolDelegable,
  motivoRolNoDelegable,
} from "./admin-delegada";

export interface RolConPermisos extends RolDelegable {
  id: string;
  nombre: string;
  nivel: string | null;
  alcance: string | null;
}

/**
 * Resuelve, para la persona del request, si administra TODO (Administración) o
 * solo su departamento (admin.*.departamento), y con qué rama de unidades. La
 * rama sale del alcance POR ASIGNACIÓN del permiso delegado: la unidad del rol
 * JEFE_DEPTO con su descendencia (alcance DESCENDENCIA), más las jefaturas que
 * tenga en ella. Un permiso delegado dado de forma puntual con unidad suma esa unidad.
 */
@Injectable()
export class DelegacionService {
  private readonly log = new Logger(DelegacionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
  ) {}

  private async resolver(req: any, total: string, depto: string): Promise<Delegacion> {
    const u = req?.user ?? {};
    const actorId: string | null = u.sub ?? null;
    const permisos: string[] = u.permisos ?? [];
    if ((u.roles ?? []).includes("SUPERADMIN") || permisos.includes(total)) return { modo: "total", actorId };
    if (!permisos.includes(depto)) throw new ForbiddenException(`Permiso insuficiente. Requiere: ${total} o ${depto}`);
    const a = await this.alcance.alcancePermisos(req, [depto]);
    let ids = a.unidadIds;
    // Delegación global (solo posible por un permiso puntual sin unidad, que da Administración).
    if (a.esGlobal) ids = [...(await this.alcance.arbol(u.tenantId)).porId.keys()];
    return { modo: "departamento", actorId, unidades: new Set(ids) };
  }

  /** Administración de personas: admin.usuarios (todo) o admin.usuarios.departamento (su rama). */
  usuarios(req: any): Promise<Delegacion> {
    return this.resolver(req, PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO);
  }

  /** Matriz de firmas: admin.firmas (todo) o admin.firmas.departamento (excepciones de su rama). */
  firmas(req: any): Promise<Delegacion> {
    return this.resolver(req, PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO);
  }

  /** Roles del tenant con sus permisos (para decidir cuáles son delegables). */
  async roles(tenantId?: string): Promise<RolConPermisos[]> {
    const filas = await this.prisma.rol.findMany({
      where: tenantId ? { tenantId } : {},
      select: {
        id: true,
        codigo: true,
        nombre: true,
        nivel: true,
        alcance: true,
        aliasDe: true,
        rolPermisos: { select: { permiso: { select: { codigo: true } } } },
      },
      orderBy: [{ orden: "asc" }, { codigo: "asc" }],
    });
    return filas.map((r: any) => ({
      id: r.id,
      codigo: r.codigo,
      nombre: r.nombre,
      nivel: r.nivel ?? null,
      alcance: r.alcance ?? null,
      aliasDe: r.aliasDe ?? null,
      permisos: (r.rolPermisos ?? []).map((x: any) => x.permiso.codigo),
    }));
  }

  /** Rol por id con sus permisos, o null. */
  async rol(rolId: string, tenantId?: string): Promise<RolConPermisos | null> {
    return (await this.roles(tenantId)).find((r) => r.id === rolId) ?? null;
  }

  /** Roles que puede asignar quien administra con esta delegación. */
  async rolesAsignables(d: Delegacion, tenantId?: string): Promise<RolConPermisos[]> {
    const todos = await this.roles(tenantId);
    return d.modo === "total" ? todos : todos.filter((r) => motivoRolNoDelegable(r) === null);
  }

  /**
   * Fila explícita en la bitácora (además de la que deja AuditInterceptor): quién,
   * cuándo, qué, con qué delegación y el antes/después que el interceptor no conoce.
   */
  async auditar(req: any, d: Delegacion | null, accion: string, entidadTipo: string, entidadId: string | null, diff: Record<string, unknown>) {
    const u = req?.user;
    if (!u?.tenantId) return;
    try {
      await this.prisma.auditLog.create({
        data: {
          tenantId: u.tenantId,
          usuarioId: u.sub ?? null,
          username: u.username ?? null,
          accion: accion.slice(0, 60),
          entidadTipo: entidadTipo.slice(0, 60),
          entidadId,
          diff: diff as any,
          metadata: {
            origen: "rbac",
            delegacion: d ? d.modo : null,
            ...(d && d.modo === "departamento" ? { unidadesDelegadas: d.unidades.size } : {}),
            ruta: req?.route?.path ? `${req.method} ${req.route.path}` : null,
          },
        },
      });
    } catch (e) {
      this.log.error(`No se pudo escribir audit_log (${accion}): ${e instanceof Error ? e.message : e}`);
    }
  }
}
