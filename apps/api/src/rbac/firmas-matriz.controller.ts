import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso } from "../auth/permisos.decorator";
import { claveFirmas, compararVersiones, exigirMotivoCircuito, versionVigente, versionarCircuito, versionesCircuito, type PasoFoto } from "../common/circuito-version";
import { AlcanceService } from "./alcance.service";
import { ReglaFirma, ResolucionFirmas, resolverFirmas } from "./firmas-resolver";
import { ACCIONES_FIRMA, NIVELES_UNIDAD_FIRMA, TIPOS_DOCUMENTO } from "./rbac.constants";

const ReglaBase = z.object({
  tipoDocumento: z.enum(TIPOS_DOCUMENTO),
  unidadId: z.string().uuid().nullable().optional(),
  orden: z.number().int().min(1).max(99),
  accion: z.enum(ACCIONES_FIRMA),
  rolId: z.string().uuid(),
  nivelUnidad: z.enum(NIVELES_UNIDAD_FIRMA).default("MISMA"),
  unidadDestinoId: z.string().uuid().nullable().optional(),
  obligatorio: z.boolean().default(true),
  activo: z.boolean().default(true),
  descripcion: z.string().max(500).nullable().optional(),
  /** Responsable alternativo del paso: otro rol que también puede firmarlo (null = sin alternativo). */
  rolAlternativoId: z.string().uuid().nullable().optional(),
  nivelUnidadAlternativo: z.enum(NIVELES_UNIDAD_FIRMA).exclude(["FIJA"]).nullable().optional(),
});
const ReglaCreate = ReglaBase.refine((d) => d.nivelUnidad !== "FIJA" || !!d.unidadDestinoId, {
  message: "nivelUnidad FIJA requiere unidadDestinoId",
});
const ReglaUpdate = ReglaBase.partial().extend({
  nivelUnidad: z.enum(NIVELES_UNIDAD_FIRMA).optional(),
  obligatorio: z.boolean().optional(),
  activo: z.boolean().optional(),
});

type ReglaCreateDto = z.infer<typeof ReglaCreate>;
type ReglaUpdateDto = z.infer<typeof ReglaUpdate>;
const CambiosBody = z.object({
  motivo: z.string(),
  crear: z.array(ReglaCreate).max(99).default([]),
  actualizar: z.array(z.object({ id: z.string().uuid(), datos: ReglaUpdate })).max(99).default([]),
  eliminar: z.array(z.string().uuid()).max(99).default([]),
});

const INCLUDE_REGLA = {
  rol: { select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true } },
  unidad: { select: { id: true, codigo: true, nombre: true, tipo: true } },
  unidadDestino: { select: { id: true, codigo: true, nombre: true, tipo: true } },
} as const;

function tenantDe(req: any): string | undefined {
  return req?.user?.tenantId;
}

/** Carga los datos y aplica el resolver puro (firmas-resolver.ts). */
@Injectable()
export class FirmasMatrizService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
  ) {}

  async resolver(
    tipoDocumento: string,
    unidadId: string | null,
    tenantId?: string,
    opts: { otInterna?: boolean; reglasFijas?: ReglaFirma[] } = {},
  ): Promise<ResolucionFirmas> {
    const arbol = await this.alcance.arbol(tenantId);
    if (unidadId && !arbol.porId.has(unidadId)) throw new NotFoundException(`unidad ${unidadId} no encontrada`);
    // `reglasFijas`: circuitos que no viven en la matriz editable (p. ej. el V°B°
    // del laboratorio y del departamento a la respuesta de costeo de una
    // cotización) resuelven a sus responsables con la misma lógica.
    const [reglas, jefes, tenencias] = await Promise.all([
      opts.reglasFijas
        ? Promise.resolve(opts.reglasFijas as any[])
        : this.prisma.flujoFirma.findMany({
            where: { tipoDocumento, activo: true, ...(tenantId ? { tenantId } : {}) },
            include: { rol: { select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true, aliasDe: true } } },
          }),
      this.prisma.unidadJefe.findMany({
        where: tenantId ? { tenantId } : {},
        select: { unidadId: true, usuarioId: true, rol: true, usuario: { select: { nombreCompleto: true, estado: true, deletedAt: true } } },
      }),
      this.prisma.usuarioRol.findMany({
        where: { usuario: { deletedAt: null, estado: "activo", ...(tenantId ? { tenantId } : {}) } },
        select: {
          usuarioId: true,
          unidadId: true,
          vigenteDesde: true,
          vigenteHasta: true,
          usuario: { select: { nombreCompleto: true } },
          rol: { select: { codigo: true, aliasDe: true } },
        },
      }),
    ]);
    const idsAlt = [...new Set(reglas.map((r) => r.rolAlternativoId).filter((x): x is string => !!x))];
    const rolesAlt = idsAlt.length
      ? await this.prisma.rol.findMany({
          where: { id: { in: idsAlt } },
          select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true, aliasDe: true },
        })
      : [];
    return resolverFirmas({
      tipoDocumento,
      unidadId,
      otInterna: opts.otInterna,
      arbol,
      reglas: reglas.map((r) => ({ ...r, rol: r.rol, rolAlternativo: rolesAlt.find((x) => x.id === r.rolAlternativoId) ?? null })),
      jefes: jefes
        .filter((j) => !j.usuario.deletedAt && j.usuario.estado === "activo")
        .map((j) => ({ unidadId: j.unidadId, usuarioId: j.usuarioId, nombre: j.usuario.nombreCompleto, rol: j.rol })),
      tenencias: tenencias.map((t) => ({
        usuarioId: t.usuarioId,
        nombre: t.usuario.nombreCompleto,
        rolCodigo: t.rol.codigo,
        aliasDe: t.rol.aliasDe,
        unidadId: t.unidadId,
        vigenteDesde: t.vigenteDesde,
        vigenteHasta: t.vigenteHasta,
      })),
    });
  }

  /** Versión vigente de la cadena que aplica (tipo de documento y unidad de la regla; null = general). */
  versionVigente(tipoDocumento: string, unidadReglaId: string | null, tenantId: string): Promise<string | null> {
    return versionVigente(this.prisma, tenantId, "FIRMAS", claveFirmas(tipoDocumento, unidadReglaId));
  }

  /** Reglas de una versión guardada, para resolver un circuito ya iniciado (opción `reglasFijas`). */
  async reglasDeVersion(versionId: string): Promise<ReglaFirma[]> {
    const [v] = await this.prisma.$queryRawUnsafe<{ clave: string; instantanea: PasoFoto[] }[]>(
      `SELECT clave, instantanea FROM circuito_version WHERE id = $1::uuid AND tipo = 'FIRMAS'`,
      versionId,
    );
    if (!v) return [];
    const [tipoDocumento, unidad] = v.clave.split("|");
    const ids = [...new Set(v.instantanea.map((p) => String(p.rolId)))];
    const roles = await this.prisma.rol.findMany({ where: { id: { in: ids } }, select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true, aliasDe: true } });
    return v.instantanea.map((p, i) => ({
      id: `${versionId}:${i + 1}`,
      tipoDocumento,
      unidadId: unidad === "GENERAL" ? null : unidad,
      orden: Number(p.orden),
      accion: String(p.accion),
      rolId: String(p.rolId),
      nivelUnidad: String(p.nivelUnidad),
      unidadDestinoId: (p.unidadDestinoId as string) ?? null,
      obligatorio: p.obligatorio !== false,
      activo: p.activo !== false,
      descripcion: (p.descripcion as string) ?? null,
      rol: roles.find((r) => r.id === p.rolId) ?? { id: String(p.rolId), codigo: String(p.rol), nombre: String(p.rolNombre ?? p.rol) },
      rolAlternativoId: (p.rolAlternativoId as string) ?? null,
      nivelUnidadAlternativo: (p.nivelUnidadAlternativo as string) ?? null,
    })) as ReglaFirma[];
  }
}

/**
 * Matriz de firmas: quién revisa/aprueba/firma/oficializa cada tipo de
 * documento, con reglas por defecto y overrides por unidad.
 * CRUD: admin.firmas · resolver: cualquier autenticado.
 */
@ApiTags("firmas-matriz")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("firmas-matriz")
export class FirmasMatrizController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: FirmasMatrizService,
  ) {}

  /** Pasos efectivos para un documento emitido por una unidad. */
  @Get("resolver")
  async resolver(
    @Query("tipoDocumento") tipoDocumento: string,
    @Query("unidadId") unidadId: string,
    @Query("otInterna") otInterna: string | undefined,
    @Req() req: any,
  ) {
    const tipo = z.enum(TIPOS_DOCUMENTO).safeParse(tipoDocumento);
    if (!tipo.success) throw new BadRequestException(`tipoDocumento inválido. Valores: ${TIPOS_DOCUMENTO.join(", ")}`);
    if (unidadId && !z.string().uuid().safeParse(unidadId).success) throw new BadRequestException("unidadId debe ser uuid");
    // ?otInterna=1: la resolución para una OT interna (sin oficialización).
    const interna = otInterna === "1" || otInterna === "true";
    return this.svc.resolver(tipo.data, unidadId || null, tenantDe(req), { otInterna: interna });
  }

  @Get()
  @RequierePermiso("admin.firmas")
  async list(
    @Req() req: any,
    @Query("tipoDocumento") tipoDocumento?: string,
    @Query("unidadId") unidadId?: string,
  ) {
    const tenantId = tenantDe(req);
    const where: any = { ...(tenantId ? { tenantId } : {}) };
    if (tipoDocumento) where.tipoDocumento = tipoDocumento;
    // unidadId=null|defecto → solo reglas por defecto
    if (unidadId === "null" || unidadId === "defecto") where.unidadId = null;
    else if (unidadId) where.unidadId = unidadId;
    const filas = await this.prisma.flujoFirma.findMany({
      where,
      include: INCLUDE_REGLA,
      orderBy: [{ tipoDocumento: "asc" }, { unidadId: { sort: "asc", nulls: "first" } }, { orden: "asc" }],
    });
    const data = await this.conAlternativo(filas);
    return { data, meta: { total: data.length } };
  }

  /** Historial de versiones de una cadena (tipo de documento y unidad; sin unidad = regla general). */
  @Get("versiones")
  @RequierePermiso("admin.firmas")
  async versiones(@Query("tipoDocumento") tipoDocumento: string, @Query("unidadId") unidadId: string | undefined, @Req() req: any) {
    return { data: await versionesCircuito(this.prisma, this.tenant(req), "FIRMAS", this.clave(tipoDocumento, unidadId)) };
  }

  @Get("versiones/comparar")
  @RequierePermiso("admin.firmas")
  async comparar(
    @Query("tipoDocumento") tipoDocumento: string,
    @Query("unidadId") unidadId: string | undefined,
    @Query("a", ParseIntPipe) a: number,
    @Query("b", ParseIntPipe) b: number,
    @Req() req: any,
  ) {
    return compararVersiones(this.prisma, this.tenant(req), "FIRMAS", this.clave(tipoDocumento, unidadId), a, b);
  }

  /**
   * Aplica varios cambios de la matriz en una sola transacción y con un solo
   * motivo: deja UNA versión por cadena modificada (contrato §4.5.2).
   */
  @Post("cambios")
  @RequierePermiso("admin.firmas")
  async cambios(@Body() body: unknown, @Req() req: any) {
    const dto = CambiosBody.parse(body);
    if (!dto.crear.length && !dto.actualizar.length && !dto.eliminar.length) throw new BadRequestException("No hay cambios que aplicar.");
    const r = await this.aplicar(req, dto.motivo, dto);
    return { ok: true, versiones: r.versiones, data: await this.conAlternativo(r.reglas) };
  }

  @Post()
  @RequierePermiso("admin.firmas")
  async crear(@Body() body: unknown, @Req() req: any) {
    const r = await this.aplicar(req, (body as any)?.motivo, { crear: [ReglaCreate.parse(body)], actualizar: [], eliminar: [] });
    return (await this.conAlternativo(r.reglas))[0];
  }

  @Patch(":id")
  @RequierePermiso("admin.firmas")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const r = await this.aplicar(req, (body as any)?.motivo, { crear: [], actualizar: [{ id, datos: ReglaUpdate.parse(body) }], eliminar: [] });
    return (await this.conAlternativo(r.reglas))[0];
  }

  @Delete(":id")
  @RequierePermiso("admin.firmas")
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    await this.aplicar(req, (body as any)?.motivo, { crear: [], actualizar: [], eliminar: [id] });
    return { ok: true, id };
  }

  /** Añade a cada regla su rol alternativo ({ id, codigo, nombre } o null). */
  private async conAlternativo<T extends { rolAlternativoId?: string | null }>(reglas: T[]) {
    const ids = [...new Set(reglas.map((r) => r.rolAlternativoId).filter((x): x is string => !!x))];
    const roles = ids.length ? await this.prisma.rol.findMany({ where: { id: { in: ids } }, select: { id: true, codigo: true, nombre: true } }) : [];
    return reglas.map((r) => ({ ...r, rolAlternativo: roles.find((x) => x.id === r.rolAlternativoId) ?? null }));
  }

  private tenant(req: any): string {
    const t = tenantDe(req);
    if (!t) throw new BadRequestException("No hay tenant");
    return t;
  }

  private clave(tipoDocumento: string, unidadId: string | undefined): string {
    const tipo = z.enum(TIPOS_DOCUMENTO).safeParse(tipoDocumento);
    if (!tipo.success) throw new BadRequestException(`tipoDocumento inválido. Valores: ${TIPOS_DOCUMENTO.join(", ")}`);
    if (unidadId && !z.string().uuid().safeParse(unidadId).success) throw new BadRequestException("unidadId debe ser uuid");
    return claveFirmas(tipo.data, unidadId || null);
  }

  private async aplicar(req: any, motivoTxt: unknown, d: { crear: ReglaCreateDto[]; actualizar: { id: string; datos: ReglaUpdateDto }[]; eliminar: string[] }) {
    const motivo = exigirMotivoCircuito(motivoTxt);
    const tenantId = tenantDe(req) ?? (await this.prisma.tenant.findFirst())?.id;
    if (!tenantId) throw new BadRequestException("No hay tenant");
    const actuales = new Map<string, Awaited<ReturnType<FirmasMatrizController["cargar"]>>>();
    for (const id of [...d.actualizar.map((x) => x.id), ...d.eliminar]) actuales.set(id, await this.cargar(id, tenantId));
    for (const dto of [...d.crear, ...d.actualizar.map((x) => x.datos)]) {
      await this.validarRefs(dto, tenantId);
      if (dto.rolAlternativoId && !(await this.prisma.rol.findFirst({ where: { id: dto.rolAlternativoId, tenantId } })))
        throw new BadRequestException("rolAlternativoId no existe");
    }
    for (const { id, datos } of d.actualizar) {
      const actual = actuales.get(id)!;
      const destino = datos.unidadDestinoId !== undefined ? datos.unidadDestinoId : actual.unidadDestinoId;
      if ((datos.nivelUnidad ?? actual.nivelUnidad) === "FIJA" && !destino) throw new BadRequestException("nivelUnidad FIJA requiere unidadDestinoId");
    }
    return this.prisma.$transaction(async (tx) => {
      const reglas: any[] = [];
      const claves = new Set<string>();
      for (const id of d.eliminar) {
        const a = actuales.get(id)!;
        claves.add(claveFirmas(a.tipoDocumento, a.unidadId));
        await tx.flujoFirma.delete({ where: { id } });
      }
      for (const { id, datos } of d.actualizar) {
        const actual = actuales.get(id)!;
        // Fijar o quitar el alternativo deja constancia de cuándo: reaplicar los SQL ya no lo repone.
        const alt =
          datos.rolAlternativoId !== undefined || datos.nivelUnidadAlternativo !== undefined
            ? {
                alternativoConfiguradoAt: new Date(),
                ...(datos.rolAlternativoId === null ? { nivelUnidadAlternativo: null } : {}),
                ...(datos.rolAlternativoId && !datos.nivelUnidadAlternativo && !actual.nivelUnidadAlternativo ? { nivelUnidadAlternativo: "MISMA" } : {}),
              }
            : {};
        const r = await tx.flujoFirma.update({ where: { id }, data: { ...datos, ...alt, updatedAt: new Date() }, include: INCLUDE_REGLA });
        claves.add(claveFirmas(actual.tipoDocumento, actual.unidadId)).add(claveFirmas(r.tipoDocumento, r.unidadId));
        reglas.push(r);
      }
      for (const dto of d.crear) {
        const r = await tx.flujoFirma.create({
          data: {
            tenantId,
            tipoDocumento: dto.tipoDocumento,
            unidadId: dto.unidadId ?? null,
            orden: dto.orden,
            accion: dto.accion,
            rolId: dto.rolId,
            nivelUnidad: dto.nivelUnidad,
            unidadDestinoId: dto.unidadDestinoId ?? null,
            obligatorio: dto.obligatorio,
            activo: dto.activo,
            descripcion: dto.descripcion ?? null,
            rolAlternativoId: dto.rolAlternativoId ?? null,
            nivelUnidadAlternativo: dto.rolAlternativoId ? dto.nivelUnidadAlternativo ?? "MISMA" : null,
            ...(dto.rolAlternativoId !== undefined ? { alternativoConfiguradoAt: new Date() } : {}),
          },
          include: INCLUDE_REGLA,
        });
        claves.add(claveFirmas(r.tipoDocumento, r.unidadId));
        reglas.push(r);
      }
      const versiones: { clave: string; numero: number | null }[] = [];
      // Orden fijo de las claves: dos cambios a la vez no se bloquean entre sí.
      for (const clave of [...claves].sort())
        versiones.push({ clave, numero: await versionarCircuito(tx, { tenantId, tipo: "FIRMAS", clave, motivo, usuarioId: req?.user?.sub }) });
      return { reglas, versiones };
    });
  }

  private async cargar(id: string, tenantId?: string) {
    const r = await this.prisma.flujoFirma.findFirst({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!r) throw new NotFoundException(`regla ${id} no encontrada`);
    return r;
  }

  private async validarRefs(dto: { rolId?: string; unidadId?: string | null; unidadDestinoId?: string | null }, tenantId: string) {
    if (dto.rolId && !(await this.prisma.rol.findFirst({ where: { id: dto.rolId, tenantId } }))) {
      throw new BadRequestException("rolId no existe");
    }
    for (const u of [dto.unidadId, dto.unidadDestinoId]) {
      if (u && !(await this.prisma.unidad.findFirst({ where: { id: u, tenantId } }))) {
        throw new BadRequestException(`unidad ${u} no existe`);
      }
    }
  }
}
