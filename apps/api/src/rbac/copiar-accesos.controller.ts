import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/prisma.service";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequiereAlgunPermiso } from "../auth/permisos.decorator";
import { Delegacion, PERMISO_ADMIN_DEPTO, PERMISO_ADMIN_TOTAL, motivoPersonaNoPermitida } from "./admin-delegada";
import { AlcanceService } from "./alcance.service";
import { DelegacionService, type RolConPermisos } from "./delegacion.service";
import { PermisosPuntualesService } from "./permisos-puntuales.service";
import {
  type AsignacionCopia,
  type EntradaPlan,
  type PlanCopia,
  type PuntualCopia,
  type UnidadRef,
  planificarCopia,
} from "./copiar-accesos";

/**
 * «Copiar accesos de…» en la ficha de la persona (Administración › Usuarios).
 * Lo usa Administración (admin.usuarios) y el jefe de departamento en su rama
 * (admin.usuarios.departamento). Reglas en copiar-accesos.ts.
 *
 *   GET  /usuarios/copiar-accesos/origenes?q=          plantillas + personas que puede ver
 *   POST /usuarios/:id/copiar-accesos/vista-previa      qué se copia y qué no (no cambia nada)
 *   POST /usuarios/:id/copiar-accesos                   aplica la copia (motivo obligatorio)
 */
const CopiaBase = z.object({
  origenId: z.string().uuid("Elija de quién copiar los accesos."),
  /** Unidad de la persona (p. ej. su laboratorio): re-mapea las filas del mismo tipo de unidad. */
  unidadDestinoId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable().optional()),
  /** Re-mapeo por fila: clave («rol:<id>» / «perm:<id>») → unidad (null = sin unidad). */
  mapeo: z.record(z.string().max(60), z.string().uuid().nullable()).optional(),
  /** Filas que no se copian. */
  omitir: z.array(z.string().max(60)).max(500).optional(),
  /** Cierra los roles y permisos puntuales vigentes de la persona que no estén en la copia. */
  reemplazar: z.boolean().optional().default(false),
});
const CopiaConfirmar = CopiaBase.extend({
  motivo: z.string().trim().min(5, "Indique el motivo (mínimo 5 caracteres).").max(500),
});

function tenantDe(req: any): string | undefined {
  return req?.user?.tenantId;
}

@ApiTags("usuarios")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("usuarios")
// Ojo: @RequiereAlgunPermiso solo se lee en el MÉTODO (PermisoGuard); por eso va en cada ruta.
export class CopiarAccesosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly deleg: DelegacionService,
    private readonly alcance: AlcanceService,
    private readonly puntuales: PermisosPuntualesService,
  ) {}

  /**
   * De quién se puede copiar: todas las plantillas (perfiles genéricos) y las
   * personas que quien administra puede ver (Administración: todas; jefe de
   * departamento: las que tienen roles en su rama).
   */
  @Get("copiar-accesos/origenes")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async origenes(@Req() req: any, @Query("q") q?: string) {
    const tenantId = tenantDe(req);
    const d = await this.deleg.usuarios(req);
    const t = (q ?? "").trim();
    const texto = t ? { OR: [{ username: { contains: t, mode: "insensitive" as const } }, { nombreCompleto: { contains: t, mode: "insensitive" as const } }] } : {};
    const ahora = new Date();
    const sel = {
      id: true,
      username: true,
      nombreCompleto: true,
      cargo: true,
      estado: true,
      esPlantilla: true,
      usuarioRoles: {
        where: { OR: [{ vigenteHasta: null }, { vigenteHasta: { gt: ahora } }], vigenteDesde: { lte: ahora } },
        select: { unidadId: true, rol: { select: { codigo: true, nombre: true } }, unidad: { select: { codigo: true } } },
      },
    } satisfies Prisma.UsuarioSelect;
    const plantillas = await this.prisma.usuario.findMany({
      where: { deletedAt: null, esPlantilla: true, ...(tenantId ? { tenantId } : {}), ...texto },
      select: sel,
      orderBy: { username: "asc" },
    });
    const personas =
      t.length >= 2
        ? await this.prisma.usuario.findMany({
            where: {
              deletedAt: null,
              esPlantilla: false,
              NOT: { estado: "servicio" },
              ...(tenantId ? { tenantId } : {}),
              ...texto,
              ...(d.modo === "departamento" ? { usuarioRoles: { some: { unidadId: { in: [...d.unidades] } } } } : {}),
            },
            select: sel,
            orderBy: { nombreCompleto: "asc" },
            take: 20,
          })
        : [];
    const dto = (u: any) => ({
      id: u.id,
      username: u.username,
      nombre: u.nombreCompleto,
      cargo: u.cargo ?? null,
      esPlantilla: !!u.esPlantilla,
      activo: u.estado === "activo",
      // Delegada: de una persona real solo se muestran los roles de su rama.
      roles: u.usuarioRoles
        .filter((a: any) => u.esPlantilla || d.modo === "total" || (a.unidadId && d.unidades.has(a.unidadId)))
        .map((a: any) => `${a.rol.nombre} · ${a.unidad?.codigo ?? "IDIC"}`),
    });
    return { data: { plantillas: plantillas.map(dto), personas: personas.map(dto) } };
  }

  /** Vista previa: qué se copia (con la unidad de destino), qué no, y qué se cerraría con «reemplazar». No cambia nada. */
  @Post(":id/copiar-accesos/vista-previa")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async vistaPrevia(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const dto = CopiaBase.parse(body ?? {});
    const { plan, origen, destino } = await this.planificar(req, id, dto);
    return { data: { origen: this.persona(origen), destino: this.persona(destino), ...plan } };
  }

  /**
   * Aplica la copia en una transacción: crea (o reabre) las asignaciones y los
   * permisos puntuales, y con «reemplazar» cierra lo demás. Si queda alguna
   * fila no permitida sin omitir, responde 403 y no cambia nada.
   */
  @Post(":id/copiar-accesos")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async copiar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const dto = CopiaConfirmar.parse(body ?? {});
    const { plan, origen, destino, d } = await this.planificar(req, id, dto);
    if (plan.bloqueos.length) {
      throw new ForbiddenException(
        `No puede copiar todo: ${plan.bloqueos.slice(0, 5).join(" · ")}${plan.bloqueos.length > 5 ? ` (y ${plan.bloqueos.length - 5} más)` : ""}. Omita esas filas en la vista previa.`,
      );
    }
    if (!plan.cambios) throw new BadRequestException("No hay nada que copiar: la persona ya tiene esos accesos.");
    const actor: string | null = req?.user?.sub ?? null;
    const motivoPuntual = `Copiado de ${origen.username}: ${dto.motivo}`.slice(0, 500);
    const crearRoles = plan.roles.filter((f) => f.accion === "crear" || f.accion === "reabrir");
    const crearPermisos = plan.permisos.filter((f) => f.accion === "crear");
    const cierres = plan.cierres.filter((c) => !c.conserva);
    try {
      await this.prisma.$transaction(async (tx) => {
        for (const f of crearRoles) {
          if (f.accion === "reabrir" && f.reabreId) {
            await tx.$executeRawUnsafe(
              `UPDATE usuario_rol SET vigente_desde = now(), vigente_hasta = $2, asignado_por = $3::uuid WHERE id = $1::uuid`,
              f.reabreId, f.vigenteHasta ? new Date(f.vigenteHasta) : null, actor);
          } else {
            await tx.$executeRawUnsafe(
              `INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, vigente_desde, vigente_hasta, asignado_por)
               VALUES ($1::uuid, $2::uuid, $3::uuid, now(), $4, $5::uuid)`,
              id, f.rol.id, f.unidadDestino?.id ?? null, f.vigenteHasta ? new Date(f.vigenteHasta) : null, actor);
          }
        }
        for (const f of crearPermisos) {
          await tx.$executeRawUnsafe(
            `INSERT INTO usuario_permiso (usuario_id, permiso_id, unidad_id, efecto, motivo, vigente_desde, vigente_hasta, asignado_por)
             VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, now(), $6, $7::uuid)`,
            id, f.permisoId, f.unidadDestino?.id ?? null, f.efecto, motivoPuntual, f.vigenteHasta ? new Date(f.vigenteHasta) : null, actor);
        }
        for (const c of cierres) {
          if (c.tipo === "rol") {
            await tx.$executeRawUnsafe(`UPDATE usuario_rol SET vigente_hasta = GREATEST(now(), vigente_desde) WHERE id = $1::uuid AND usuario_id = $2::uuid`, c.id, id);
          } else {
            await tx.$executeRawUnsafe(
              `UPDATE usuario_permiso SET vigente_hasta = GREATEST(now(), vigente_desde), cerrado_por = $3::uuid WHERE id = $1::uuid AND usuario_id = $2::uuid`,
              c.id, id, actor);
          }
        }
        // Si se le quitó algo, sus sesiones abiertas dejan de renovar con los permisos viejos.
        if (cierres.length) await tx.usuario.update({ where: { id }, data: { tokenVersion: { increment: 1 } } });
      });
    } catch (e: any) {
      if (e?.code === "P2002" || e?.code === "P2010" || /unique|duplicate/i.test(String(e?.message ?? ""))) {
        throw new ConflictException("Los accesos de la persona cambiaron mientras tanto. Vuelva a ver la vista previa.");
      }
      throw e;
    }
    this.puntuales.invalidar(id);
    await this.deleg.auditar(req, d, "copiar_accesos", "usuario", id, {
      destino: destino.username,
      origen: origen.username,
      origenEsPlantilla: !!origen.esPlantilla,
      motivo: dto.motivo,
      reemplazar: !!dto.reemplazar,
      unidadDestinoId: dto.unidadDestinoId ?? null,
      roles: crearRoles.map((f) => ({ rol: f.rol.codigo, unidad: f.unidadDestino?.codigo ?? null, desde: f.unidadOrigen?.codigo ?? null, accion: f.accion })),
      permisos: crearPermisos.map((f) => ({ permiso: f.permiso, efecto: f.efecto, unidad: f.unidadDestino?.codigo ?? null })),
      cerrados: cierres.map((c) => ({ tipo: c.tipo, id: c.id, texto: c.texto })),
      omitidas: [...plan.roles, ...plan.permisos].filter((f) => f.accion === "omitida").map((f) => f.clave),
    });
    return {
      data: {
        roles: crearRoles.length,
        permisos: crearPermisos.length,
        cerrados: cierres.length,
        texto: [
          crearRoles.length ? `${crearRoles.length} rol(es): ${crearRoles.map((f) => `${f.rol.nombre} · ${f.unidadDestino?.codigo ?? "IDIC"}`).join(", ")}` : null,
          crearPermisos.length ? `${crearPermisos.length} permiso(s) puntual(es)` : null,
          cierres.length ? `${cierres.length} acceso(s) cerrado(s)` : null,
        ].filter(Boolean).join(" · "),
      },
    };
  }

  /* ------------------------------------------------------- ayudantes --- */

  private persona(u: any) {
    return { id: u.id, username: u.username, nombre: u.nombreCompleto, esPlantilla: !!u.esPlantilla, activo: u.estado === "activo" };
  }

  private async planificar(req: any, destinoId: string, dto: z.infer<typeof CopiaBase>) {
    const tenantId = tenantDe(req);
    const d = await this.deleg.usuarios(req);
    const actorId: string | null = req?.user?.sub ?? null;
    if (actorId && actorId === destinoId) throw new ForbiddenException("No puede copiarse accesos a sí mismo: lo hace otro administrador.");
    if (dto.origenId === destinoId) throw new BadRequestException("Elija otra persona o una plantilla como origen.");

    const [destino, origen] = await Promise.all([this.cargar(destinoId, tenantId), this.cargar(dto.origenId, tenantId)]);
    if (destino.esPlantilla) throw new BadRequestException("No se copian accesos a una plantilla: las plantillas se ajustan en Roles y alcance.");
    if (destino.estado === "servicio" || origen.estado === "servicio") throw new BadRequestException("Las cuentas de servicio de la API no copian ni reciben accesos.");
    // Delegada: una persona real como origen tiene que estar en su rama (las plantillas son de todos).
    if (d.modo === "departamento" && !origen.esPlantilla) {
      const motivo = motivoPersonaNoPermitida({ ...d, actorId: null }, origen.id, origen.usuarioRoles.map((a: any) => a.unidadId ?? null));
      if (motivo) throw new NotFoundException(`usuario ${origen.id} no encontrado`);
    }

    const [roles, unidades, puntOrigen, puntDestino, jefaturas] = await Promise.all([
      this.deleg.roles(tenantId),
      this.prisma.unidad.findMany({ where: tenantId ? { tenantId } : {}, select: { id: true, codigo: true, nombre: true, tipo: true, activa: true } }),
      this.puntualesDe(origen.id),
      this.puntualesDe(destino.id),
      this.prisma.unidadJefe.count({ where: { usuarioId: origen.id } }),
    ]);
    const rolPorId = new Map<string, RolConPermisos & { activo?: boolean | null }>(roles.map((r) => [r.id, r]));
    const activos = new Map((await this.prisma.rol.findMany({ where: tenantId ? { tenantId } : {}, select: { id: true, activo: true } })).map((r) => [r.id, r.activo]));
    const mapaUnidades = new Map<string, UnidadRef>(unidades.map((u) => [u.id, u]));
    for (const u of [dto.unidadDestinoId, ...Object.values(dto.mapeo ?? {})]) {
      if (u && !mapaUnidades.has(u)) throw new BadRequestException("Una de las unidades elegidas no existe.");
    }
    const asignaciones = (u: any): AsignacionCopia[] =>
      u.usuarioRoles.map((a: any) => {
        const r = rolPorId.get(a.rolId);
        return {
          id: a.id,
          rol: { ...(r ?? { id: a.rolId, codigo: a.rol.codigo, nombre: a.rol.nombre }), activo: activos.get(a.rolId) ?? true },
          unidadId: a.unidadId ?? null,
          vigenteDesde: a.vigenteDesde,
          vigenteHasta: a.vigenteHasta ?? null,
          reemplazoDe: a.reemplazoDe ?? null,
          origen: a.origen ?? null,
        };
      });
    // Delegada y origen real: solo las filas de su rama (las demás no se le muestran).
    const enRama = (unidadId: string | null) => d.modo === "total" || origen.esPlantilla || (!!unidadId && d.unidades.has(unidadId));

    const base: Omit<EntradaPlan, "actorTieneEnUnidad"> = {
      delegacion: d,
      actorEsSuperadmin: (req?.user?.roles ?? []).includes("SUPERADMIN"),
      destinoId: destino.id,
      origen: {
        asignaciones: asignaciones(origen).filter((a) => enRama(a.unidadId)),
        puntuales: puntOrigen.filter((p) => enRama(p.unidadId)),
        jefaturas,
        esPlantilla: !!origen.esPlantilla,
      },
      destino: { asignaciones: asignaciones(destino), puntuales: puntDestino },
      unidades: mapaUnidades,
      unidadDestinoId: dto.unidadDestinoId ?? null,
      mapeo: dto.mapeo ?? {},
      omitir: new Set(dto.omitir ?? []),
      reemplazar: !!dto.reemplazar,
    };
    // Delegada: ¿tiene quien administra cada permiso puntual en la unidad de destino?
    // Primera pasada para saber qué pares (permiso, unidad) preguntar; luego la definitiva.
    let plan: PlanCopia;
    if (d.modo === "departamento" && base.origen.puntuales.length) {
      const pares = new Map<string, { permiso: string; unidadId: string | null }>();
      planificarCopia({ ...base, actorTieneEnUnidad: (permiso, unidadId) => (pares.set(`${permiso}|${unidadId ?? ""}`, { permiso, unidadId }), false) });
      const propios: string[] = req?.user?.permisos ?? [];
      const tiene = new Map<string, boolean>();
      for (const [k, p] of pares) tiene.set(k, propios.includes(p.permiso) && (await this.alcance.puedeVerUnidad(req, p.unidadId, p.permiso)));
      plan = planificarCopia({ ...base, actorTieneEnUnidad: (permiso, unidadId) => !!tiene.get(`${permiso}|${unidadId ?? ""}`) });
    } else {
      plan = planificarCopia(base);
    }
    return { plan, origen, destino, d };
  }

  private async cargar(id: string, tenantId?: string) {
    const u = await this.prisma.usuario.findFirst({
      where: { id, deletedAt: null, ...(tenantId ? { tenantId } : {}) },
      select: {
        id: true,
        username: true,
        nombreCompleto: true,
        estado: true,
        esPlantilla: true,
        tenantId: true,
        usuarioRoles: { include: { rol: { select: { codigo: true, nombre: true } } } },
      },
    });
    if (!u) throw new NotFoundException(`usuario ${id} no encontrado`);
    // reemplazo_de y origen no están en el modelo Prisma de usuario_rol: se leen aparte.
    const extra = u.usuarioRoles.length
      ? await this.prisma.$queryRawUnsafe<{ id: string; reemplazoDe: string | null; origen: string | null }[]>(
          `SELECT id::text AS id, reemplazo_de::text AS "reemplazoDe", origen FROM usuario_rol WHERE usuario_id = $1::uuid`, id)
      : [];
    const porId = new Map(extra.map((x) => [x.id, x]));
    return { ...u, usuarioRoles: u.usuarioRoles.map((a: any) => ({ ...a, ...(porId.get(a.id) ?? {}) })) };
  }

  private async puntualesDe(usuarioId: string): Promise<PuntualCopia[]> {
    return this.prisma.$queryRawUnsafe<PuntualCopia[]>(
      `SELECT up.id::text AS id, p.id::text AS "permisoId", p.codigo AS permiso, up.efecto, up.unidad_id::text AS "unidadId",
              up.vigente_desde AS "vigenteDesde", up.vigente_hasta AS "vigenteHasta", up.motivo
         FROM usuario_permiso up JOIN permiso p ON p.id = up.permiso_id
        WHERE up.usuario_id = $1::uuid`,
      usuarioId,
    );
  }
}
