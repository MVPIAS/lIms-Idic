import { createHash } from "crypto";
import { erroresFactorMetodo } from "../laboratorio/factor";
import { erroresReglas, leerReglas, type ReglaAceptacion } from "../laboratorio/reglas-aceptacion";
import { erroresReglasResultado, leerReglasResultado } from "../laboratorio/reglas-resultado";
import { hoyEnChile, isoFecha, soloFecha } from "../cotizacion/validez";
import { itemsListaVigente, precioPanel } from "../lista-precio/precio-lista";
import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  BadRequestException,
  Post,
  Query,
  Req,
  UseGuards,
  Injectable,
} from "@nestjs/common";
import { conVersionMetodo, insertarVersionMetodo, motivoMetodo, revisionesActuales, versionesDeMetodo } from "./metodo-version";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { BaseCrudService, DEV_TENANT } from "../common/base-crud.service";
import { BaseCrudController } from "../common/base-crud.controller";
import { separarVaciados } from "../common/vaciados";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso, RequierePermisoCrud } from "../auth/permisos.decorator";
import { RecursoDeLaboratorio } from "../rbac/alcance-catalogo.guard";
import { AlcanceService } from "../rbac/alcance.service";
import { marcarEnAlcance } from "./en-alcance";

/**
 * =============================================================================
 * CATÁLOGO v2 · API sobre las tablas cat_* (cascada real StarLIMS).
 *
 * DDL fuente: packages/db/catalogo_v2.sql (10 tablas cat_*, ya creadas y
 * cargadas con datos maestros reales). Modelos Prisma añadidos al final de
 * packages/db/prisma/schema.prisma (CatGranGrupo … CatPanel).
 *
 * NO se toca la app viva (gran_grupo/grupo/metodo siguen usándose por
 * catalogo.module.ts y laboratorio.module.ts). Todo aquí vive bajo el prefijo
 * de ruta `cat/…` (CRUD por entidad) y `cascada/…` (lecturas encadenadas para
 * los selectores en cascada del front).
 *
 * Todas las entidades: tenant:true (columna tenant_id), softDelete:true
 * (columna deleted_at). Permisos: se LEE con `muestra.ver` (todos los roles
 * operativos) y se GESTIONA con `catalogo.gestionar`, igual que el resto del
 * catálogo (grupos, familias, tipos de muestra, analitos).
 *
 * Alcance de las escrituras (AlcanceCatalogoGuard): una jefatura solo cambia
 * los ensayos (y su precio), métodos, analitos, especificaciones y paneles de
 * SU laboratorio (@RecursoDeLaboratorio); las tablas comunes (grandes grupos,
 * grupos, subgrupos, familias, elementos) las mantienen Calidad y
 * Administración, que tienen el permiso con alcance global.
 * =============================================================================
 */

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Los límites y rangos del catálogo se guardan como texto («0,5», «Ausencia»): un número también vale. */
const textoLimite = z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(z.string().max(120));

/** Permisos comunes de todo el catálogo v2. */
const PERMISOS_CATALOGO = {
  ver: "muestra.ver",
  crear: "catalogo.gestionar",
  editar: "catalogo.gestionar",
  eliminar: "catalogo.gestionar",
} as const;

/* ============================ EJE PRODUCTO (5 niveles) ============================ */

/* --------- Nivel 1 · Gran Grupo --------- */
@Injectable()
export class CatGranGrupoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catGranGrupo",
      search: ["codigo", "nombre"],
      include: { grupos: true },
      orderBy: { codigo: "asc" },
      tenant: true,
      softDelete: true,
    });
  }
}
const CatGranGrupoCreate = z.object({
  codigo: z.string().min(1).max(20),
  nombre: z.string().min(1).max(160),
  activo: z.boolean().default(true),
});
@ApiTags("cat-gran-grupos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/gran-grupos")
@RequierePermisoCrud(PERMISOS_CATALOGO)
export class CatGranGrupoController extends BaseCrudController {
  protected createSchema = CatGranGrupoCreate;
  protected updateSchema = CatGranGrupoCreate.partial();
  constructor(protected svc: CatGranGrupoService) { super(); }
}

/* --------- Nivel 2 · Grupo --------- */
@Injectable()
export class CatGrupoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catGrupo",
      search: ["cgrupo", "nombre"],
      include: { granGrupo: true },
      orderBy: { nombre: "asc" },
      tenant: true,
      softDelete: true,
    });
  }
}
const CatGrupoCreate = z.object({
  granGrupoId: z.string().uuid(),
  cgrupo: z.string().min(1).max(20),
  nombre: z.string().min(1).max(200),
  activo: z.boolean().default(true),
});
@ApiTags("cat-grupos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/grupos")
@RequierePermisoCrud(PERMISOS_CATALOGO)
export class CatGrupoController extends BaseCrudController {
  protected createSchema = CatGrupoCreate;
  protected updateSchema = CatGrupoCreate.partial();
  constructor(protected svc: CatGrupoService) { super(); }
}

/* --------- Nivel 3 · SubGrupo --------- */
@Injectable()
export class CatSubgrupoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catSubgrupo",
      search: ["cntlroom", "nombre"],
      include: { grupo: true },
      orderBy: { nombre: "asc" },
      tenant: true,
      softDelete: true,
    });
  }
}
const CatSubgrupoCreate = z.object({
  grupoId: z.string().uuid(),
  cntlroom: z.string().min(1).max(30),
  nombre: z.string().min(1).max(240),
  activo: z.boolean().default(true),
});
@ApiTags("cat-subgrupos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/subgrupos")
@RequierePermisoCrud(PERMISOS_CATALOGO)
export class CatSubgrupoController extends BaseCrudController {
  protected createSchema = CatSubgrupoCreate;
  protected updateSchema = CatSubgrupoCreate.partial();
  constructor(protected svc: CatSubgrupoService) { super(); }
}

/* --------- Nivel 4 · Familia (= laboratorio, dimensión lateral) --------- */
@Injectable()
export class CatFamiliaService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catFamilia",
      search: ["codsucdel", "nombre", "laboratorio"],
      orderBy: { nombre: "asc" },
      tenant: true,
      softDelete: true,
    });
  }
}
const CatFamiliaCreate = z.object({
  codsucdel: z.string().min(1).max(30),
  nombre: z.string().min(1).max(200),
  laboratorio: z.string().max(200).optional(),
  departamento: z.string().max(200).optional(),
  subdireccion: z.string().max(200).optional(),
  activo: z.boolean().default(true),
});
@ApiTags("cat-familias") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/familias")
@RequierePermisoCrud(PERMISOS_CATALOGO)
export class CatFamiliaController extends BaseCrudController {
  protected createSchema = CatFamiliaCreate;
  protected updateSchema = CatFamiliaCreate.partial();
  constructor(protected svc: CatFamiliaService) { super(); }
}

/* --------- Nivel 5 · Elemento (hoja) --------- */
@Injectable()
export class CatElementoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catElemento",
      search: ["codigo", "nombre", "servgrp"],
      include: { subgrupo: true, familia: true },
      orderBy: { codigo: "asc" },
      tenant: true,
      softDelete: true,
    });
  }
}
const CatElementoCreate = z.object({
  subgrupoId: z.string().uuid(),
  familiaId: z.string().uuid().optional(),
  codigo: z.string().min(1).max(30),
  nombre: z.string().min(1).max(240),
  servgrp: z.string().max(240).optional(),
  activo: z.boolean().default(true),
});
@ApiTags("cat-elementos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/elementos")
@RequierePermisoCrud(PERMISOS_CATALOGO)
export class CatElementoController extends BaseCrudController {
  protected createSchema = CatElementoCreate;
  protected updateSchema = CatElementoCreate.partial();
  constructor(protected svc: CatElementoService) { super(); }

  /** Listado con búsqueda y filtro por subgrupo (selector de elemento de los paneles). */
  @Get()
  listar(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
    @Req() req?: any,
    @Query("subgrupoId") subgrupoId?: string,
  ) {
    const where = UUID.test(subgrupoId ?? "") ? { subgrupoId } : {};
    return this.svc.listar({ page: parseInt(page), limit: parseInt(limit), search, where }, req?.user?.tenantId);
  }
}

/* ============================ EJE ANÁLISIS (4 niveles) ============================ */

/* --------- Nivel 1 · Ensayo (lleva el PRECIO) --------- */
@Injectable()
export class CatEnsayoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catEnsayo",
      search: ["codigo", "nombre", "agrupado"],
      include: { familia: true },
      orderBy: { codigo: "asc" },
      tenant: true,
      softDelete: true,
    });
  }

  /**
   * Recorrido 30 (fallo 16): el texto también encuentra el ensayo por el código
   * EN de la lista de precios («EN235» → 133 · Nitrato %), no solo por el código
   * del catálogo o el nombre, como promete «Buscar ensayo (código EN / nombre)».
   */
  override async listar(q: { page?: number; limit?: number; search?: string; where?: any } = {}, tenantId?: string) {
    const texto = q.search?.trim();
    if (!texto) return super.listar(q, tenantId);
    const porLista = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT DISTINCT li.cat_ensayo_id::text AS id
         FROM lista_precio_item li
         JOIN lista_precio lp ON lp.id = COALESCE(li.lista_precio_id, li.lista_id)
        WHERE li.cat_ensayo_id IS NOT NULL AND lp.deleted_at IS NULL
          AND lp.tenant_id = COALESCE($1::uuid, lp.tenant_id)
          AND li.codigo ILIKE '%' || $2 || '%'
        LIMIT 200`,
      tenantId ?? null,
      texto,
    );
    if (!porLista.length) return super.listar(q, tenantId);
    const ids = porLista.map((r) => r.id);
    // Mismo filtro de texto que la base (código, nombre, agrupado) O el código de la lista.
    const or = [{ codigo: { contains: texto, mode: "insensitive" } }, { nombre: { contains: texto, mode: "insensitive" } }, { agrupado: { contains: texto, mode: "insensitive" } }, { id: { in: ids } }];
    const where = { ...(q.where ?? {}), AND: [...(q.where?.AND ?? []), { OR: or }] };
    return super.listar({ ...q, search: undefined, where }, tenantId);
  }
}
const CatEnsayoCreate = z.object({
  codigo: z.string().min(1).max(30),
  nombre: z.string().min(1).max(240),
  precio: z.coerce.number().nonnegative().default(0),
  familiaId: z.string().uuid().optional(),
  agrupado: z.string().max(30).optional(),
  objetivo: z.string().optional(),
  instruccionTrabajo: z.string().optional(),
  activo: z.boolean().default(true),
});
@ApiTags("cat-ensayos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/ensayos")
@RequierePermisoCrud(PERMISOS_CATALOGO)
@RecursoDeLaboratorio("cat_ensayo")
export class CatEnsayoController extends BaseCrudController {
  protected createSchema = CatEnsayoCreate;
  protected updateSchema = CatEnsayoCreate.partial();
  constructor(protected svc: CatEnsayoService) { super(); }
}

/* --------- Nivel 2 · Método --------- */
@Injectable()
export class CatMetodoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catMetodo",
      search: ["codigo", "nombre", "norma"],
      // B-091: el laboratorio (familia del ensayo) distingue métodos con el mismo nombre en los buscadores.
      include: { ensayo: { include: { familia: { select: { codsucdel: true, nombre: true, laboratorio: true } } } } },
      orderBy: { codigo: "asc" },
      tenant: true,
      softDelete: true,
    });
  }
}
const CatMetodoBase = z.object({
  ensayoId: z.string().uuid().optional(),
  codigo: z.string().min(1).max(30),
  nombre: z.string().min(1).max(240),
  norma: z.string().max(240).optional(),
  instrumento: z.string().max(160).optional(),
  version: z.string().max(30).optional(),
  servgrp: z.string().max(240).optional(),
  activo: z.boolean().default(true),
  // Factor por defecto de la fórmula (align_quimicos_recepcion_calculo.sql): se copia
  // a los ensayos de cada OT y la jefatura lo ajusta por OT. Ambos o ninguno.
  factorValor: z.number().positive().max(1e9).nullable().optional(),
  factorOperacion: z.enum(["multiplicar", "dividir"]).nullable().optional(),
  factorDescripcion: z.string().max(120).nullable().optional(),
  // El método exige informar el equipo usado al capturar (contrato §4.4.2;
  // align_recepcion_custodia_equipo_lme.sql). Con calibración vencida se bloquea.
  equipoRequerido: z.boolean().optional(),
  // Contrato §4.2.3 (frente r4d, BL-167): el método exige control de calidad aprobado antes de emitir.
  qcRequerido: z.boolean().optional(),
});
/** El factor y su operación van juntos (ambos o ninguno): 400 con el motivo, no el 500 del CHECK de la base. */
const factorCompleto = (d: { factorValor?: number | null; factorOperacion?: string | null }, ctx: z.RefinementCtx) => {
  const e = erroresFactorMetodo(d);
  if (e) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["factorOperacion"], message: e });
};
const lecturaRegla = z.string().trim().toUpperCase().regex(/^C\d{1,2}$/, "La lectura se escribe como C1, C2…");
const textoOpcional = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v || null);
const CAMPOS_REGLA = {
  max: z.number({ invalid_type_error: "Indique la diferencia máxima." }).min(0, "La diferencia máxima no puede ser negativa.").max(1e9),
  unidad: textoOpcional(20),
  texto: textoOpcional(200),
  fuente: textoOpcional(120),
  porConfirmar: z.boolean().optional().default(false),
};
/** Reglas del resultado del método (R7, R8). */
const ReglasResultadoBody = z.object({
  decimales: z.number().int().min(0).max(6).nullable().optional(),
  condiciones: z.enum(["no_aplica", "opcional", "obligatoria"]).default("opcional"),
  /** Reglas de repetibilidad (reglas-aceptacion.ts). Sin enviar = no cambian. */
  reglas: z
    .array(
      z.discriminatedUnion("tipo", [
        z.object({ tipo: z.literal("duplicados"), modo: z.enum(["absoluto", "relativo"]), ...CAMPOS_REGLA }),
        z.object({ tipo: z.literal("diferencia_campos"), campoA: lecturaRegla, campoB: lecturaRegla, ...CAMPOS_REGLA }),
      ]),
    )
    .max(20)
    .optional(),
  motivoCambio: z.string().max(500).nullable().optional(),
});
export const CatMetodoCreate = CatMetodoBase.superRefine(factorCompleto);
export const CatMetodoUpdate = CatMetodoBase.partial().superRefine(factorCompleto);
@ApiTags("cat-metodos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/metodos")
@RequierePermisoCrud(PERMISOS_CATALOGO)
@RecursoDeLaboratorio("cat_metodo")
export class CatMetodoController extends BaseCrudController {
  protected createSchema = CatMetodoCreate;
  protected updateSchema = CatMetodoUpdate;
  constructor(protected svc: CatMetodoService, private readonly prisma: PrismaService, private readonly alcance: AlcanceService) { super(); }

  /**
   * Métodos (de esta página) que el usuario puede modificar: con catalogo.gestionar
   * global, todos; acotado, los de un ensayo de su laboratorio (misma regla que
   * AlcanceCatalogoGuard). null = todos.
   */
  private async idsEnAlcance(req: any, ids: string[]): Promise<Set<string> | null> {
    const a = await this.alcance.alcancePermisos(req, ["catalogo.gestionar"]);
    if (a.esGlobal) return null;
    if (!ids.length || !a.unidadIds.length) return new Set();
    const filas = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT DISTINCT m.id::text AS id
         FROM cat_metodo m
         JOIN cat_ensayo e ON e.id = m.ensayo_id
         JOIN cat_familia f ON f.id = e.familia_id
         JOIN unidad u ON u.tenant_id = f.tenant_id
                      AND f.codsucdel = ANY(string_to_array(regexp_replace(COALESCE(u.codsucdel, ''), '[\\s,;]', '/', 'g'), '/'))
        WHERE m.id = ANY($1::uuid[]) AND u.id = ANY($2::uuid[])`,
      ids,
      a.unidadIds,
    );
    return new Set(filas.map((f) => f.id));
  }

  /** Listado con la revisión vigente de cada método (columna «Rev.», contrato §4.3.3). */
  @Get()
  async listar(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
    @Req() req?: any,
    @Query("ensayoId") ensayoId?: string,
  ) {
    const where = UUID.test(ensayoId ?? "") ? { ensayoId } : {};
    const r: any = await this.svc.listar({ page: parseInt(page), limit: parseInt(limit), search, where }, req?.user?.tenantId);
    const revs = await revisionesActuales(this.prisma as any, (r?.data ?? []).map((m: any) => m.id));
    // F061: cada fila dice si el usuario puede modificarla (la pantalla no ofrece Editar en los ajenos).
    const enAlcance = req?.user?.sub ? await this.idsEnAlcance(req, (r?.data ?? []).map((m: any) => m.id)).catch(() => null) : null;
    const data = marcarEnAlcance((r?.data ?? []).map((m: any) => ({ ...m, revision: revs.get(m.id) ?? null })), enAlcance);
    return { ...r, data };
  }

  /** Alta: nace la revisión 1 del método (quién y cuándo). */
  @Post()
  async crear(@Body() body: unknown, @Req() req: any) {
    const datos = this.createSchema.parse(body) as Record<string, unknown>;
    const { tenantId: _t, ...rest } = datos;
    const tenantId = req?.user?.tenantId ?? DEV_TENANT;
    return this.prisma.$transaction(async (tx) => {
      const creado = await tx.catMetodo.create({ data: { ...(rest as any), tenantId } });
      const revision = await insertarVersionMetodo(tx as any, {
        metodoId: creado.id,
        origen: "alta",
        motivo: motivoMetodo((body as any)?.motivoCambio) ?? "Alta del método.",
        cambios: [],
        usuarioId: req?.user?.sub,
      });
      return { ...creado, revision };
    });
  }

  /**
   * Edición con control de cambios: si cambia algo, pide el motivo (parámetro
   * metodo_version.motivo) y crea la revisión siguiente con lo que cambió.
   */
  @Patch(":id")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { cuerpo, vaciados } = separarVaciados(this.updateSchema, (c) => this.svc.admiteNulo(c), body);
    const datos = { ...(this.updateSchema.parse(cuerpo) as object), ...vaciados };
    const tenantId = req?.user?.tenantId;
    await this.svc.detalle(id, tenantId); // existencia + tenant (404)
    const { tenantId: _t, ...rest } = datos as Record<string, unknown>;
    const r = await conVersionMetodo(
      this.prisma as any,
      { tenantId, metodoId: id, usuarioId: req?.user?.sub, motivo: (body as any)?.motivoCambio, origen: "edicion" },
      (tx) => tx.catMetodo.update({ where: { id }, data: rest }),
    );
    return { ...(r.valor as any), revision: r.revision, cambios: r.cambios };
  }

  /**
   * Reglas del resultado del método (R7 LPN, R8 LME): decimales del resultado final
   * (redondeo; 0 = entero) y si las condiciones ambientales no aplican, son opcionales
   * u obligatorias en la captura. Columnas fuera de Prisma (align_sesiones_s2.sql).
   */
  @Get(":id/reglas-resultado")
  async reglasResultado(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    await this.svc.detalle(id, req?.user?.tenantId);
    const [m] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT decimales_resultado, condiciones_ambientales, reglas_captura FROM cat_metodo WHERE id = $1::uuid`, id);
    return { data: { ...leerReglasResultado(m), reglas: leerReglas(m?.reglas_captura) } };
  }

  @Put(":id/reglas-resultado")
  @RequierePermiso("catalogo.gestionar")
  async guardarReglasResultado(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const d = ReglasResultadoBody.parse(body ?? {});
    const errores = [...erroresReglasResultado(d), ...(d.reglas ? erroresReglas(d.reglas as ReglaAceptacion[]) : [])];
    if (errores.length) throw new BadRequestException(errores.join(" "));
    await this.svc.detalle(id, req?.user?.tenantId);
    // Cambiar el redondeo, las condiciones o la repetibilidad es un cambio del método: deja revisión con su motivo (§4.3.3).
    const { revision } = await conVersionMetodo(
      this.prisma as any,
      { tenantId: req?.user?.tenantId, metodoId: id, usuarioId: req?.user?.sub, motivo: d.motivoCambio, origen: "resultado" },
      (tx) =>
        tx.$executeRawUnsafe(
          `UPDATE cat_metodo SET decimales_resultado = $2, condiciones_ambientales = $3,
                  reglas_captura = CASE WHEN $4::jsonb IS NULL THEN reglas_captura ELSE $4::jsonb END
            WHERE id = $1::uuid`,
          id, d.decimales ?? null, d.condiciones, d.reglas ? JSON.stringify(d.reglas) : null),
    );
    return { revision, data: leerReglasResultado({ decimales_resultado: d.decimales ?? null, condiciones_ambientales: d.condiciones }) };
  }

  /** «Historial de versiones» del método: revisiones con fecha, responsable, motivo y cambios. */
  @Get(":id/versiones")
  @ApiOperation({ summary: "Historial de versiones del método (contrato §4.3.3)" })
  async versiones(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const m: any = await this.svc.detalle(id, req?.user?.tenantId);
    return { metodo: { id: m.id, codigo: m.codigo, nombre: m.nombre }, versiones: await versionesDeMetodo(this.prisma as any, id) };
  }
}

/* --------- Nivel 3 · Analito --------- */
@Injectable()
export class CatAnalitoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catAnalito",
      search: ["codigo", "nombre", "unidad", "metodo.codigo", "metodo.nombre"],
      include: { metodo: true },
      orderBy: [{ codigo: "asc" }, { id: "asc" }],
      tenant: true,
      softDelete: true,
    });
  }
}
const CatAnalitoCreate = z.object({
  metodoId: z.string().uuid(),
  codigo: z.string().min(1).max(120),
  nombre: z.string().min(1).max(240),
  unidad: z.string().max(60).optional(),
  formula: z.string().optional(),
  rangoMin: textoLimite.optional(),
  rangoNominal: textoLimite.optional(),
  rangoMax: textoLimite.optional(),
  activo: z.boolean().default(true),
});
@ApiTags("cat-analitos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/analitos")
@RequierePermisoCrud(PERMISOS_CATALOGO)
@RecursoDeLaboratorio("cat_analito")
export class CatAnalitoController extends BaseCrudController {
  protected createSchema = CatAnalitoCreate;
  protected updateSchema = CatAnalitoCreate.partial();
  constructor(protected svc: CatAnalitoService, private readonly prisma: PrismaService) { super(); }

  /** Editar un analito: si cambia su fórmula, el método deja una revisión con el motivo (contrato §4.3.3). */
  @Patch(":id")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { cuerpo, vaciados } = separarVaciados(this.updateSchema, (c) => this.svc.admiteNulo(c), body);
    const { tenantId: _t, ...datos } = { ...(this.updateSchema.parse(cuerpo) as Record<string, unknown>), ...vaciados } as Record<string, unknown>;
    const tenantId = req?.user?.tenantId;
    const actual: any = await this.svc.detalle(id, tenantId);
    const r = await conVersionMetodo(
      this.prisma as any,
      { tenantId, metodoId: actual.metodoId, usuarioId: req?.user?.sub, motivo: (body as any)?.motivoCambio, origen: "formula" },
      (tx) => tx.catAnalito.update({ where: { id }, data: datos }),
    );
    return { ...(r.valor as any), revision: r.revision };
  }
}

/* --------- Nivel 4 · Especificación --------- */
@Injectable()
export class CatEspecificacionService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catEspecificacion",
      // La especificación se busca por su analito y su método, no solo por el texto propio.
      search: ["analito.codigo", "analito.nombre", "analito.metodo.codigo", "analito.metodo.nombre", "ambito", "requisitos", "texto"],
      include: { analito: { include: { metodo: { select: { id: true, codigo: true, nombre: true } } } } },
      orderBy: [{ ambito: "asc" }, { id: "asc" }],
      tenant: true,
      softDelete: true,
    });
  }

  /** Alta: sin clave de contenido (la pantalla no la conoce) se calcula de lo que se guarda. */
  override async crear(data: any, tenantId?: string) {
    const dedupeKey = data?.dedupeKey ?? claveEspecificacion(data ?? {});
    const repetida = await this.d.findFirst({
      where: { analitoId: data?.analitoId, dedupeKey, ...this.tenantWhere(tenantId) },
      select: { id: true, deletedAt: true },
    });
    if (repetida && !repetida.deletedAt) throw new BadRequestException("Ese analito ya tiene una especificación igual (mismo ámbito, límites y textos).");
    // La misma especificación se había eliminado: se recupera en vez de chocar con su clave única.
    if (repetida) return this.d.update({ where: { id: repetida.id }, data: { deletedAt: null, activo: data?.activo ?? true } });
    return super.crear({ ...data, dedupeKey }, tenantId);
  }
}
/** Clave de contenido de una especificación (md5): mismo analito + mismo contenido = la misma. */
export function claveEspecificacion(d: Record<string, unknown>): string {
  const partes = ["ambito", "limiteInf", "nominal", "limiteSup", "requisitos", "texto", "unidad", "evaluacion"].map((k) => String(d[k] ?? "").trim());
  return createHash("md5").update(partes.join("|")).digest("hex");
}
const CatEspecificacionCreate = z.object({
  analitoId: z.string().uuid(),
  ambito: z.string().min(1).max(16).default("estandar"),
  limiteInf: textoLimite.optional(),
  nominal: textoLimite.optional(),
  limiteSup: textoLimite.optional(),
  requisitos: z.string().optional(),
  texto: z.string().optional(),
  unidad: z.string().max(60).optional(),
  /** con_condicion | sin_condicion | solo_resultado (laboratorio/especificacion.ts). */
  evaluacion: z.enum(["con_condicion", "sin_condicion", "solo_resultado"]).nullable().optional(),
  // Identifica el contenido (no repetir la misma especificación); si no viene, la calcula la API.
  dedupeKey: z.string().min(1).max(40).optional(),
  activo: z.boolean().optional(),
});
@ApiTags("cat-especificaciones") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/especificaciones")
@RequierePermisoCrud(PERMISOS_CATALOGO)
@RecursoDeLaboratorio("cat_especificacion")
export class CatEspecificacionController extends BaseCrudController {
  protected createSchema = CatEspecificacionCreate;
  protected updateSchema = CatEspecificacionCreate.partial();
  constructor(protected svc: CatEspecificacionService) { super(); }
}

/* ============================ BISAGRA · Panel ============================ */
/**
 * Búsqueda y filtros por columna de «Paneles de ensayo» en SQL: cada relación se
 * resuelve primero en su maestra (subconsulta), sin unir las decenas de miles de
 * filas del panel con las tres tablas. `desde` = primer parámetro libre.
 */
export function filtrosPanel(q: Record<string, string | undefined>, desde = 2): { sql: string; args: unknown[] } {
  const args: unknown[] = [];
  const param = (v: unknown) => { args.push(v); return `$${desde + args.length - 1}`; };
  const maestra = { elemento: "cat_elemento", metodo: "cat_metodo", ensayo: "cat_ensayo" } as const;
  const enMaestra = (rel: keyof typeof maestra, p: string) =>
    `p.${rel}_id IN (SELECT x.id FROM ${maestra[rel]} x WHERE x.codigo ILIKE '%' || ${p} || '%' OR x.nombre ILIKE '%' || ${p} || '%')`;
  const cond: string[] = [];
  for (const rel of ["elemento", "metodo", "ensayo"] as const) {
    const t = q[rel]?.trim();
    if (t) cond.push(enMaestra(rel, param(t)));
  }
  const tipo = q.inspecTipo?.trim();
  if (tipo) cond.push(`p.inspec_tipo ILIKE '%' || ${param(tipo)} || '%'`);
  const orden = q.orden?.trim();
  if (orden) cond.push(/^\d{1,9}$/.test(orden) ? `p.orden = ${param(Number(orden))}::int` : "FALSE");
  const activo = q.activo?.trim().toLowerCase();
  if (activo) cond.push("inactivo".startsWith(activo) ? "NOT p.activo" : "activo".startsWith(activo) ? "p.activo" : "FALSE");
  const texto = q.search?.trim();
  if (texto) {
    const p = param(texto);
    cond.push(`(${enMaestra("elemento", p)} OR ${enMaestra("metodo", p)} OR ${enMaestra("ensayo", p)} OR p.inspec_tipo ILIKE '%' || ${p} || '%')`);
  }
  return { sql: cond.map((c) => ` AND ${c}`).join(""), args };
}

@Injectable()
export class CatPanelService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "catPanel",
      include: { elemento: true, metodo: true, ensayo: true },
      // El id desempata: sin él, con miles de filas del mismo orden, las páginas se repetían.
      orderBy: [{ orden: "asc" }, { id: "asc" }],
      tenant: true,
      softDelete: true,
    });
  }

  /** Sin filtros, el listado normal (índice por orden); con ellos, los ids por SQL y luego sus fichas. */
  async buscar(q: Record<string, string | undefined>, page: number, limit: number, tenantId?: string) {
    const tid = tenantId ?? DEV_TENANT;
    const f = filtrosPanel(q);
    if (!f.sql) return this.listar({ page, limit }, tid);
    const n = Math.min(100, Math.max(1, limit || 20));
    const pag = Math.max(1, page || 1);
    const donde = `FROM cat_panel p WHERE p.tenant_id = $1::uuid AND p.deleted_at IS NULL${f.sql}`;
    const [[t], ids] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n ${donde}`, tid, ...f.args),
      this.prisma.$queryRawUnsafe<{ id: string }[]>(
        `SELECT p.id ${donde} ORDER BY p.orden, p.id LIMIT ${n} OFFSET ${(pag - 1) * n}`,
        tid,
        ...f.args,
      ),
    ]);
    const filas: any[] = await this.d.findMany({ where: { id: { in: ids.map((x) => x.id) } }, include: this.o.include });
    const porId = new Map(filas.map((x) => [x.id, x]));
    const total = t?.n ?? 0;
    return { data: ids.map((x) => porId.get(x.id)).filter(Boolean), meta: { page: pag, limit: n, total, totalPages: Math.ceil(total / n) } };
  }
}
const CatPanelCreate = z.object({
  elementoId: z.string().uuid(),
  metodoId: z.string().uuid(),
  ensayoId: z.string().uuid().optional(),
  inspecTipo: z.string().max(30).optional(),
  orden: z.number().int().optional(),
  activo: z.boolean().default(true),
});
@ApiTags("cat-paneles") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cat/paneles")
@RequierePermisoCrud(PERMISOS_CATALOGO)
@RecursoDeLaboratorio("cat_panel")
export class CatPanelController extends BaseCrudController {
  protected createSchema = CatPanelCreate;
  protected updateSchema = CatPanelCreate.partial();
  constructor(protected svc: CatPanelService) { super(); }

  /** Listado con búsqueda y filtros por columna en el servidor (el panel tiene decenas de miles de filas). */
  @Get()
  listar(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
    @Req() req?: any,
    @Query() q: Record<string, string> = {},
  ) {
    return this.svc.buscar({ ...q, search }, parseInt(page), parseInt(limit), req?.user?.tenantId);
  }
}

/* =============================================================================
 * CASCADA · lecturas encadenadas para los selectores en cascada del front.
 *
 * Devuelve ARRAYS PLANOS (sin paginar), con un cap sensato (take) en los
 * endpoints potencialmente grandes (elementos, ensayos). Todo filtra por el
 * tenant del JWT (req.user.tenantId, con fallback DEV_TENANT en dev) y por
 * deletedAt: null. Se lee con `muestra.ver` a nivel de clase.
 * ============================================================================= */

/** Extrae el tenant del usuario autenticado; en dev cae al tenant por defecto. */
function tenantDe(req: any): string {
  return req?.user?.tenantId ?? DEV_TENANT;
}

@Injectable()
export class CascadaService {
  constructor(private readonly prisma: PrismaService) {}

  granGrupos(tenantId: string) {
    return this.prisma.catGranGrupo.findMany({
      where: { tenantId, deletedAt: null },
      select: { id: true, codigo: true, nombre: true },
      orderBy: { codigo: "asc" },
    });
  }

  grupos(tenantId: string, granGrupoId?: string) {
    return this.prisma.catGrupo.findMany({
      where: { tenantId, deletedAt: null, ...(granGrupoId ? { granGrupoId } : {}) },
      select: { id: true, cgrupo: true, nombre: true },
      orderBy: { nombre: "asc" },
    });
  }

  subgrupos(tenantId: string, grupoId?: string) {
    return this.prisma.catSubgrupo.findMany({
      where: { tenantId, deletedAt: null, ...(grupoId ? { grupoId } : {}) },
      select: { id: true, cntlroom: true, nombre: true },
      orderBy: { nombre: "asc" },
    });
  }

  familias(tenantId: string) {
    return this.prisma.catFamilia.findMany({
      where: { tenantId, deletedAt: null },
      select: { id: true, codsucdel: true, nombre: true, laboratorio: true },
      orderBy: { nombre: "asc" },
    });
  }

  async elementos(tenantId: string, subgrupoId?: string, familiaId?: string, q?: string) {
    const rows = await this.prisma.catElemento.findMany({
      where: {
        tenantId,
        deletedAt: null,
        ...(subgrupoId ? { subgrupoId } : {}),
        ...(familiaId ? { familiaId } : {}),
        ...(q
          ? {
              OR: [
                { codigo: { contains: q, mode: "insensitive" } },
                { nombre: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        codigo: true,
        nombre: true,
        familiaId: true,
        familia: { select: { nombre: true } },
      },
      orderBy: { codigo: "asc" },
      take: 200,
    });
    return rows.map((r) => ({
      id: r.id,
      codigo: r.codigo,
      nombre: r.nombre,
      familiaId: r.familiaId,
      familiaNombre: r.familia?.nombre ?? null,
    }));
  }

  /**
   * Panel de un elemento: qué métodos (+ su ensayo y precio) aplican.
   * D01-23: el precio es el de la ficha del ensayo (cat_ensayo.precio) o, si la
   * ficha está en 0, el neto del ítem enlazado en la lista de precios vigente.
   */
  async panelDeElemento(tenantId: string, elementoId: string) {
    const rows = await this.prisma.catPanel.findMany({
      where: { tenantId, deletedAt: null, elementoId },
      select: {
        metodo: { select: { id: true, codigo: true, nombre: true } },
        ensayo: { select: { id: true, codigo: true, nombre: true, precio: true } },
      },
      orderBy: { orden: "asc" },
    });
    const ensayoIds = [...new Set(rows.map((r) => r.ensayo?.id).filter((x): x is string => !!x))];
    // Frente f6: el total estimado de la OT va en CLP: solo listas en CLP.
    const lista = await itemsListaVigente(this.prisma, tenantId, ensayoIds, isoFecha(soloFecha(hoyEnChile())), { soloMoneda: "CLP" });
    return rows.map((r) => ({
      metodoId: r.metodo?.id ?? null,
      metodoCodigo: r.metodo?.codigo ?? null,
      metodoNombre: r.metodo?.nombre ?? null,
      ensayoId: r.ensayo?.id ?? null,
      ensayoCodigo: r.ensayo?.codigo ?? null,
      ensayoNombre: r.ensayo?.nombre ?? null,
      precio: precioPanel(r.ensayo?.precio ?? null, r.ensayo ? lista.get(r.ensayo.id) : undefined),
    }));
  }

  ensayos(tenantId: string, q?: string) {
    return this.prisma.catEnsayo.findMany({
      where: {
        tenantId,
        deletedAt: null,
        ...(q
          ? {
              OR: [
                { codigo: { contains: q, mode: "insensitive" } },
                { nombre: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      select: { id: true, codigo: true, nombre: true, precio: true },
      orderBy: { codigo: "asc" },
      take: 200,
    });
  }

  metodosDeEnsayo(tenantId: string, ensayoId: string) {
    return this.prisma.catMetodo.findMany({
      where: { tenantId, deletedAt: null, ensayoId },
      select: { id: true, codigo: true, nombre: true, norma: true },
      orderBy: { codigo: "asc" },
    });
  }

  analitosDeMetodo(tenantId: string, metodoId: string) {
    return this.prisma.catAnalito.findMany({
      where: { tenantId, deletedAt: null, metodoId },
      select: { id: true, codigo: true, nombre: true, unidad: true, formula: true },
      orderBy: { codigo: "asc" },
    });
  }

  async especificacionesDeAnalito(tenantId: string, analitoId: string) {
    const rows = await this.prisma.catEspecificacion.findMany({
      where: { tenantId, deletedAt: null, analitoId },
      select: {
        id: true,
        ambito: true,
        limiteInf: true,
        nominal: true,
        limiteSup: true,
        unidad: true,
        requisitos: true,
      },
      orderBy: { ambito: "asc" },
    });
    return rows.map((r) => ({
      id: r.id,
      ambito: r.ambito,
      limiteInf: r.limiteInf,
      nominal: r.nominal,
      limiteSup: r.limiteSup,
      unidad: r.unidad,
      requisitos: r.requisitos,
    }));
  }
}

@ApiTags("cascada") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("cascada")
@RequierePermiso("muestra.ver")
export class CascadaController {
  constructor(private readonly svc: CascadaService) {}

  @Get("gran-grupos")
  @ApiOperation({ summary: "Gran grupos (raíz del eje producto)" })
  granGrupos(@Req() req: any) {
    return this.svc.granGrupos(tenantDe(req));
  }

  @Get("grupos")
  @ApiOperation({ summary: "Grupos de un gran grupo" })
  grupos(@Query("granGrupoId") granGrupoId: string | undefined, @Req() req: any) {
    return this.svc.grupos(tenantDe(req), granGrupoId);
  }

  @Get("subgrupos")
  @ApiOperation({ summary: "Subgrupos de un grupo" })
  subgrupos(@Query("grupoId") grupoId: string | undefined, @Req() req: any) {
    return this.svc.subgrupos(tenantDe(req), grupoId);
  }

  @Get("familias")
  @ApiOperation({ summary: "Familias (= laboratorios), dimensión lateral" })
  familias(@Req() req: any) {
    return this.svc.familias(tenantDe(req));
  }

  @Get("elementos")
  @ApiOperation({ summary: "Elementos (hoja) filtrados por subgrupo/familia/texto (take 200)" })
  elementos(
    @Query("subgrupoId") subgrupoId: string | undefined,
    @Query("familiaId") familiaId: string | undefined,
    @Query("q") q: string | undefined,
    @Req() req: any,
  ) {
    return this.svc.elementos(tenantDe(req), subgrupoId, familiaId, q);
  }

  @Get("elementos/:id/panel")
  @ApiOperation({ summary: "Panel del elemento: métodos + ensayo + precio que aplican" })
  panel(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.panelDeElemento(tenantDe(req), id);
  }

  @Get("ensayos")
  @ApiOperation({ summary: "Ensayos filtrados por texto (take 200)" })
  ensayos(@Query("q") q: string | undefined, @Req() req: any) {
    return this.svc.ensayos(tenantDe(req), q);
  }

  @Get("ensayos/:id/metodos")
  @ApiOperation({ summary: "Métodos de un ensayo" })
  metodos(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.metodosDeEnsayo(tenantDe(req), id);
  }

  @Get("metodos/:id/analitos")
  @ApiOperation({ summary: "Analitos de un método" })
  analitos(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.analitosDeMetodo(tenantDe(req), id);
  }

  @Get("analitos/:id/especificaciones")
  @ApiOperation({ summary: "Especificaciones (límites) de un analito" })
  especificaciones(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.especificacionesDeAnalito(tenantDe(req), id);
  }
}

@Module({
  controllers: [
    CatGranGrupoController,
    CatGrupoController,
    CatSubgrupoController,
    CatFamiliaController,
    CatElementoController,
    CatEnsayoController,
    CatMetodoController,
    CatAnalitoController,
    CatEspecificacionController,
    CatPanelController,
    CascadaController,
  ],
  providers: [
    CatGranGrupoService,
    CatGrupoService,
    CatSubgrupoService,
    CatFamiliaService,
    CatElementoService,
    CatEnsayoService,
    CatMetodoService,
    CatAnalitoService,
    CatEspecificacionService,
    CatPanelService,
    CascadaService,
  ],
})
export class CatalogoV2Module {}
