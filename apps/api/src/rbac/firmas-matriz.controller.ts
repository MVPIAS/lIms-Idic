import {
  BadRequestException,
  Body,
  ForbiddenException,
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
import { RequiereAlgunPermiso } from "../auth/permisos.decorator";
import { Delegacion, PERMISO_FIRMAS_DEPTO, PERMISO_FIRMAS_TOTAL, motivoReglaFirmaNoPermitida } from "./admin-delegada";
import { DelegacionService } from "./delegacion.service";
import { claveFirmas, compararVersiones, exigirMotivoCircuito, versionVigente, versionarCircuito, versionesCircuito, type PasoFoto } from "../common/circuito-version";
import { AlcanceService } from "./alcance.service";
import { ReglaFirma, ResolucionFirmas, resolverFirmas, type JefeUnidad, type TenenciaRol } from "./firmas-resolver";
import { TEXTO_AVISO_SIN_FIRMANTE, pasosOpcionalesSinFirmante, pasosSinFirmante, type EntradaSinFirmante } from "./firmas-sin-firmante";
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

/**
 * ¿Puede esta persona firmar (figurar como responsable de un paso)? Activa, no
 * borrada y que no sea un usuario plantilla (align_usuarios_plantilla_1012.sql).
 */
export function puedeFirmar(u: { estado?: string | null; deletedAt?: Date | null; esPlantilla?: boolean | null }): boolean {
  return !u.deletedAt && u.estado === "activo" && !u.esPlantilla;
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
    const [reglas, { jefes, tenencias }] = await Promise.all([
      opts.reglasFijas
        ? Promise.resolve(opts.reglasFijas as any[])
        : this.prisma.flujoFirma.findMany({
            where: { tipoDocumento, activo: true, ...(tenantId ? { tenantId } : {}) },
            include: { rol: { select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true, aliasDe: true } } },
          }),
      this.firmantes(tenantId),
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
      jefes,
      tenencias,
    });
  }

  /** Jefaturas (titular / subrogante) y roles vigentes de las personas ACTIVAS: quienes pueden firmar. */
  private async firmantes(tenantId?: string): Promise<{ jefes: JefeUnidad[]; tenencias: TenenciaRol[] }> {
    const [jefes, tenencias] = await Promise.all([
      this.prisma.unidadJefe.findMany({
        where: tenantId ? { tenantId } : {},
        select: { unidadId: true, usuarioId: true, rol: true, usuario: { select: { nombreCompleto: true, estado: true, deletedAt: true, esPlantilla: true } } },
      }),
      this.prisma.usuarioRol.findMany({
        // Un usuario plantilla (perfil de ejemplo) nunca firma: estado 'plantilla' y, además, esPlantilla.
        where: { usuario: { deletedAt: null, estado: "activo", esPlantilla: false, ...(tenantId ? { tenantId } : {}) } },
        select: {
          usuarioId: true,
          unidadId: true,
          vigenteDesde: true,
          vigenteHasta: true,
          usuario: { select: { nombreCompleto: true, estado: true, esPlantilla: true } },
          rol: { select: { codigo: true, aliasDe: true } },
        },
      }),
    ]);
    return {
      jefes: jefes
        .filter((j) => puedeFirmar(j.usuario))
        .map((j) => ({ unidadId: j.unidadId, usuarioId: j.usuarioId, nombre: j.usuario.nombreCompleto, rol: j.rol })),
      tenencias: tenencias.filter((t) => puedeFirmar({ ...t.usuario, deletedAt: null })).map((t) => ({
        usuarioId: t.usuarioId,
        nombre: t.usuario.nombreCompleto,
        rolCodigo: t.rol.codigo,
        aliasDe: t.rol.aliasDe,
        unidadId: t.unidadId,
        vigenteDesde: t.vigenteDesde,
        vigenteHasta: t.vigenteHasta,
      })),
    };
  }

  /**
   * Pasos de firma que hoy nadie activo puede firmar, por tipo de documento y
   * unidad (firmas-sin-firmante.ts). `unidades`: solo las de la rama de la
   * administración delegada (null = todas). Solo lee.
   */
  async sinFirmante(tenantId: string | undefined, unidades: Set<string> | null = null) {
    const entrada = await this.entradaSinFirmante(tenantId);
    const filtrar = <T extends { unidad: { id: string } | null }>(l: T[]) => (unidades ? l.filter((x) => x.unidad && unidades.has(x.unidad.id)) : l);
    const visibles = filtrar(pasosSinFirmante(entrada));
    // Pasos que el circuito salta (p. ej. la revisión de la cotización sin Jefe de
    // Ventas): no detienen el documento, van aparte y no cuentan en el total.
    const opcionales = filtrar(pasosOpcionalesSinFirmante(entrada));
    return { aviso: TEXTO_AVISO_SIN_FIRMANTE, data: visibles, opcionales, meta: { total: visibles.length } };
  }

  /**
   * Datos con que se calcula el aviso: matriz activa, árbol, firmantes de hoy y
   * unidades que ya emitieron cada tipo. También los usa la planilla Excel de
   * firmantes (planillas-admin), para que sus filas sean los mismos pasos.
   */
  async entradaSinFirmante(tenantId: string | undefined): Promise<EntradaSinFirmante> {
    const arbol = await this.alcance.arbol(tenantId);
    const [reglas, { jefes, tenencias }, emitidas] = await Promise.all([
      this.prisma.flujoFirma.findMany({
        where: { activo: true, ...(tenantId ? { tenantId } : {}) },
        include: { rol: { select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true, aliasDe: true } } },
      }),
      this.firmantes(tenantId),
      this.prisma.$queryRawUnsafe<{ tipo_documento: string; unidad_id: string }[]>(
        `SELECT DISTINCT tipo_documento, unidad_id::text AS unidad_id FROM certificado
          WHERE deleted_at IS NULL AND tipo_documento IS NOT NULL AND unidad_id IS NOT NULL AND ($1::uuid IS NULL OR tenant_id = $1::uuid)`,
        tenantId ?? null,
      ).catch(() => []),
    ]);
    const idsAlt = [...new Set(reglas.map((r) => r.rolAlternativoId).filter((x): x is string => !!x))];
    const rolesAlt = idsAlt.length
      ? await this.prisma.rol.findMany({ where: { id: { in: idsAlt } }, select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true, aliasDe: true } })
      : [];
    return {
      arbol,
      reglas: reglas.map((r) => ({ ...r, rol: r.rol, rolAlternativo: rolesAlt.find((x) => x.id === r.rolAlternativoId) ?? null })) as ReglaFirma[],
      jefes,
      tenencias,
      emisoras: emitidas.map((e) => ({ tipoDocumento: e.tipo_documento, unidadId: e.unidad_id })),
    };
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
 * Administración delegada (admin.firmas.departamento, jefe de departamento):
 * ve la regla general (solo lectura) y edita las excepciones de las unidades de
 * su departamento (admin-delegada.ts › motivoReglaFirmaNoPermitida).
 */
@ApiTags("firmas-matriz")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("firmas-matriz")
export class FirmasMatrizController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: FirmasMatrizService,
    private readonly deleg: DelegacionService,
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

  /**
   * Aviso de la matriz: pasos de firma que hoy no tienen ninguna persona activa
   * que pueda firmarlos, por unidad y tipo de documento. Solo lectura. La
   * administración delegada ve solo los de las unidades de su departamento.
   */
  @Get("sin-firmante")
  @RequiereAlgunPermiso(PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
  async sinFirmante(@Req() req: any) {
    const d = await this.deleg.firmas(req);
    return this.svc.sinFirmante(tenantDe(req), d.modo === "departamento" ? new Set(d.unidades) : null);
  }

  @Get()
  @RequiereAlgunPermiso(PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
  async list(
    @Req() req: any,
    @Query("tipoDocumento") tipoDocumento?: string,
    @Query("unidadId") unidadId?: string,
  ) {
    const tenantId = tenantDe(req);
    const d = await this.deleg.firmas(req);
    const where: any = { ...(tenantId ? { tenantId } : {}) };
    if (tipoDocumento) where.tipoDocumento = tipoDocumento;
    // unidadId=null|defecto → solo reglas por defecto
    if (unidadId === "null" || unidadId === "defecto") where.unidadId = null;
    else if (unidadId) {
      if (d.modo === "departamento" && !d.unidades.has(unidadId)) throw new ForbiddenException("La unidad no pertenece a su departamento.");
      where.unidadId = unidadId;
    } else if (d.modo === "departamento") {
      // Delegada: la regla general (para leer y copiar) y las excepciones de su rama.
      where.OR = [{ unidadId: null }, { unidadId: { in: [...d.unidades] } }];
    }
    const filas = await this.prisma.flujoFirma.findMany({
      where,
      include: INCLUDE_REGLA,
      orderBy: [{ tipoDocumento: "asc" }, { unidadId: { sort: "asc", nulls: "first" } }, { orden: "asc" }],
    });
    const data = (await this.conAlternativo(filas)).map((r) => ({
      ...r,
      editable: d.modo === "total" || motivoReglaFirmaNoPermitida(d, { unidadId: r.unidadId }) === null,
    }));
    return { data, meta: { total: data.length, delegacion: d.modo } };
  }

  /** Historial de versiones de una cadena (tipo de documento y unidad; sin unidad = regla general). */
  @Get("versiones")
  @RequiereAlgunPermiso(PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
  async versiones(@Query("tipoDocumento") tipoDocumento: string, @Query("unidadId") unidadId: string | undefined, @Req() req: any) {
    await this.exigirLectura(req, unidadId);
    return { data: await versionesCircuito(this.prisma, this.tenant(req), "FIRMAS", this.clave(tipoDocumento, unidadId)) };
  }

  @Get("versiones/comparar")
  @RequiereAlgunPermiso(PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
  async comparar(
    @Query("tipoDocumento") tipoDocumento: string,
    @Query("unidadId") unidadId: string | undefined,
    @Query("a", ParseIntPipe) a: number,
    @Query("b", ParseIntPipe) b: number,
    @Req() req: any,
  ) {
    await this.exigirLectura(req, unidadId);
    return compararVersiones(this.prisma, this.tenant(req), "FIRMAS", this.clave(tipoDocumento, unidadId), a, b);
  }

  /**
   * Aplica varios cambios de la matriz en una sola transacción y con un solo
   * motivo: deja UNA versión por cadena modificada (contrato §4.5.2).
   */
  @Post("cambios")
  @RequiereAlgunPermiso(PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
  async cambios(@Body() body: unknown, @Req() req: any) {
    const dto = CambiosBody.parse(body);
    if (!dto.crear.length && !dto.actualizar.length && !dto.eliminar.length) throw new BadRequestException("No hay cambios que aplicar.");
    const r = await this.aplicar(req, dto.motivo, dto);
    return { ok: true, versiones: r.versiones, data: await this.conAlternativo(r.reglas) };
  }

  @Post()
  @RequiereAlgunPermiso(PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
  async crear(@Body() body: unknown, @Req() req: any) {
    const r = await this.aplicar(req, (body as any)?.motivo, { crear: [ReglaCreate.parse(body)], actualizar: [], eliminar: [] });
    return (await this.conAlternativo(r.reglas))[0];
  }

  @Patch(":id")
  @RequiereAlgunPermiso(PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const r = await this.aplicar(req, (body as any)?.motivo, { crear: [], actualizar: [{ id, datos: ReglaUpdate.parse(body) }], eliminar: [] });
    return (await this.conAlternativo(r.reglas))[0];
  }

  @Delete(":id")
  @RequiereAlgunPermiso(PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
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

  /** Delegada: el historial de la regla general se puede leer; el de una excepción, solo si es de su rama. */
  private async exigirLectura(req: any, unidadId: string | undefined) {
    const d = await this.deleg.firmas(req);
    if (d.modo === "departamento" && unidadId && !d.unidades.has(unidadId)) throw new ForbiddenException("La unidad no pertenece a su departamento.");
  }

  /** Delegada: cada regla tocada (antes y después del cambio) tiene que ser una excepción de su rama. */
  private async exigirCambiosDelegados(
    d: Delegacion,
    tenantId: string,
    actuales: Map<string, { tipoDocumento: string; unidadId: string | null; unidadDestinoId: string | null }>,
    cambios: { crear: ReglaCreateDto[]; actualizar: { id: string; datos: ReglaUpdateDto }[]; eliminar: string[] },
  ) {
    if (d.modo === "total") return;
    const generales = await this.prisma.flujoFirma.findMany({
      where: { tenantId, unidadId: null, unidadDestinoId: { not: null } },
      select: { tipoDocumento: true, unidadDestinoId: true },
    });
    const destinos = (tipo: string) => new Set(generales.filter((g) => g.tipoDocumento === tipo).map((g) => g.unidadDestinoId as string));
    const revisar = (r: { tipoDocumento: string; unidadId: string | null; unidadDestinoId: string | null }) => {
      const motivo = motivoReglaFirmaNoPermitida(d, r, destinos(r.tipoDocumento));
      if (motivo) throw new ForbiddenException(motivo);
    };
    for (const a of actuales.values()) revisar({ ...a, unidadDestinoId: null });
    for (const c of cambios.crear) revisar({ tipoDocumento: c.tipoDocumento, unidadId: c.unidadId ?? null, unidadDestinoId: c.unidadDestinoId ?? null });
    for (const { id, datos } of cambios.actualizar) {
      const a = actuales.get(id)!;
      revisar({
        tipoDocumento: datos.tipoDocumento ?? a.tipoDocumento,
        unidadId: datos.unidadId !== undefined ? datos.unidadId ?? null : a.unidadId,
        // Solo se valida el destino si el cambio lo toca (un FIJA heredado de la copia se conserva).
        unidadDestinoId: datos.unidadDestinoId !== undefined ? datos.unidadDestinoId ?? null : null,
      });
    }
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
    const delegacion = await this.deleg.firmas(req);
    await this.exigirCambiosDelegados(delegacion, tenantId, actuales, d);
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
    const res = await this.prisma.$transaction(async (tx) => {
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
    await this.deleg.auditar(req, delegacion, "cambiar_matriz_firmas", "flujo_firma", null, {
      motivo,
      creadas: res.reglas.filter((r: any) => d.crear.length && !actuales.has(r.id)).map((r: any) => r.id),
      actualizadas: d.actualizar.map((x) => x.id),
      eliminadas: d.eliminar,
      versiones: res.versiones,
    });
    return res;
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
