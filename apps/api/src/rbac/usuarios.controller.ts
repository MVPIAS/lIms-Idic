import { cuentaBloqueada, motivoBloqueo } from "../auth/bloqueo";
import {
  BadRequestException,
  Body,
  ForbiddenException,
  ConflictException,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { randomInt } from "crypto";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequiereAlgunPermiso, RequierePermiso } from "../auth/permisos.decorator";
import { alcanceDe } from "./alcance";
import { AlcanceService } from "./alcance.service";
import {
  Delegacion,
  PERMISO_ADMIN_DEPTO,
  PERMISO_ADMIN_TOTAL,
  PERMISO_FIRMAS_DEPTO,
  PERMISO_FIRMAS_TOTAL,
  motivoAsignacionNoPermitida,
  motivoPersonaNoPermitida,
  motivoPuntualNoPermitido,
} from "./admin-delegada";
import { DelegacionService } from "./delegacion.service";
import { PermisosPuntualesService } from "./permisos-puntuales.service";
import { erroresNuevaClave, CLAVE_MAX } from "../auth/clave";
import { erroresReemplazo, filasReemplazo, textoRolesReemplazo } from "./reemplazo";

/**
 * Alta de usuario. Lo usan las dos pantallas:
 *   · Administración › Usuarios: envía `nombre` (alias de nombreCompleto), sin
 *     contraseña → el servidor genera una TEMPORAL, la devuelve UNA vez
 *     (`passwordTemporal`) y marca el cambio obligatorio en el primer ingreso.
 *   · Vista clásica: envía `nombreCompleto` y `password` elegida por el
 *     administrador; también queda con cambio obligatorio.
 */
const UsuarioCreate = z
  .object({
    username: z
      .string()
      .trim()
      .min(3, "El usuario debe tener al menos 3 caracteres.")
      .max(60)
      .regex(/^[a-zA-Z0-9._-]+$/, "El usuario solo admite letras, números, punto, guion y guion bajo.")
      .refine((v) => !esNombrePlantilla(v), "Los nombres «plantilla.…» están reservados para los usuarios plantilla."),
    nombreCompleto: z.string().trim().min(2).max(200).optional(),
    /** Alias de nombreCompleto (pantalla de Administración). */
    nombre: z.string().trim().min(2).max(200).optional(),
    email: z.string().email("Correo no válido").optional().nullable().or(z.literal("")),
    // Las reglas (mínimo, letra y número, sin el usuario) se aplican con
    // erroresNuevaClave, las mismas del cambio de contraseña: ver validarClaveInicial.
    password: z.string().max(CLAVE_MAX).optional().or(z.literal("")),
    grado: z.string().max(80).optional().nullable(),
    cargo: z.string().max(200).optional().nullable(),
    rolId: z.string().uuid().optional().or(z.literal("")),
    // Unidad a la que se acota el rol. Vacío = sin unidad (solo válido para roles GLOBAL).
    unidadId: z.string().uuid().optional().nullable().or(z.literal("")),
  })
  .refine((d) => d.nombreCompleto || d.nombre, { message: "Indique el nombre completo.", path: ["nombre"] });

const UsuarioUpdate = z.object({
  nombreCompleto: z.string().min(2).max(200).optional(),
  /** Alias de nombreCompleto. */
  nombre: z.string().min(2).max(200).optional(),
  email: z.string().email().optional().or(z.literal("")).nullable(),
  grado: z.string().max(80).optional().nullable(),
  cargo: z.string().max(200).optional().nullable(),
  estado: z.enum(["activo", "inactivo", "bloqueado"]).optional(),
  /** true → estado 'activo'; false → 'inactivo'. */
  activo: z.boolean().optional(),
  // LEGACY: si viene rolId se REEMPLAZAN todas las asignaciones por esta.
  rolId: z.string().uuid().optional(),
  unidadId: z.string().uuid().optional().or(z.literal("")),
});

const AsignacionCreate = z.object({
  rolId: z.string().uuid(),
  unidadId: z.string().uuid().nullable().optional(),
  // null o vacío = desde ahora. Sin el nullable, z.coerce convertía null en 01-01-1970.
  vigenteDesde: z.preprocess((v) => (v === null || v === "" ? undefined : v), z.coerce.date().optional()),
  vigenteHasta: z.coerce.date().nullable().optional(),
});

/** Cambio de vigencia de una asignación (alta temporal, prórroga o término anticipado). */
const VigenciaUpdate = z
  .object({
    vigenteDesde: z.preprocess((v) => (v === null || v === "" ? undefined : v), z.coerce.date().optional()),
    vigenteHasta: z.preprocess((v) => (v === "" ? null : v), z.coerce.date().nullable().optional()),
  })
  .refine((d) => d.vigenteDesde !== undefined || d.vigenteHasta !== undefined, { message: "Indique la vigencia a cambiar." });

/** Permiso puntual (usuario_permiso): CONCEDER o NEGAR, con unidad opcional, motivo y vigencia. */
const PuntualCreate = z.object({
  permisoId: z.string().uuid().optional(),
  /** Alternativa a permisoId: el código (p. ej. «resultado.aprobar»). */
  permiso: z.string().trim().max(80).optional(),
  unidadId: z.string().uuid().nullable().optional().or(z.literal("")),
  efecto: z.enum(["CONCEDER", "NEGAR"]),
  motivo: z.string().trim().min(5, "Indique el motivo (mínimo 5 caracteres).").max(500),
  vigenteDesde: z.preprocess((v) => (v === null || v === "" ? undefined : v), z.coerce.date().optional()),
  vigenteHasta: z.preprocess((v) => (v === "" ? null : v), z.coerce.date().nullable().optional()),
});

const PuntualCierre = z.object({ motivo: z.string().trim().max(500).optional() });

/** Reemplazo temporal (R8): quién reemplaza a quién, vigencia y motivo. */
const ReemplazoCreate = z.object({
  reemplazadoId: z.string().uuid(),
  desde: z.preprocess((v) => (v === null || v === "" ? undefined : v), z.coerce.date().optional()),
  hasta: z.coerce.date(),
  motivo: z.string().trim().min(5, "Indique el motivo del reemplazo (mínimo 5 caracteres)").max(500),
});

const SELECT_USUARIO = {
  id: true,
  username: true,
  email: true,
  nombreCompleto: true,
  grado: true,
  cargo: true,
  estado: true,
  intentosFallidos: true,
  totpActivo: true,
  debeCambiarPassword: true,
  ultimoLoginAt: true,
  createdAt: true,
  tenantId: true,
  // align_ad_0212.sql · LOCAL o AD (ficha creada por el ingreso con el Active Directory).
  origen: true,
  departamento: true,
  // align_usuarios_plantilla_1012.sql · perfil de ejemplo para «Copiar accesos de…».
  esPlantilla: true,
} as const;

const INCLUDE_ASIGNACIONES = {
  usuarioRoles: {
    include: {
      rol: { select: { id: true, codigo: true, nombre: true, nivel: true, alcance: true, aliasDe: true } },
      unidad: { select: { id: true, codigo: true, nombre: true, tipo: true } },
    },
    orderBy: { vigenteDesde: "asc" as const },
  },
} as const;

/**
 * `d` (administración delegada): solo las asignaciones de su rama. Las demás
 * (otros departamentos, roles globales) no se muestran ni se pueden tocar.
 */
function aDto(u: any, d?: Delegacion, delegables?: ReadonlySet<string>) {
  const { usuarioRoles: todas = [], ...rest } = u;
  const usuarioRoles = d && d.modo === "departamento" ? todas.filter((ur: any) => ur.unidadId && d.unidades.has(ur.unidadId)) : todas;
  const asignaciones = usuarioRoles.map((ur: any) => ({
    id: ur.id,
    rol: { id: ur.rol.id, codigo: ur.rol.codigo, nombre: ur.rol.nombre, nivel: ur.rol.nivel ?? null },
    unidad: ur.unidad ?? null,
    vigenteDesde: ur.vigenteDesde,
    vigenteHasta: ur.vigenteHasta ?? null,
    // Delegada: ¿la puede cerrar o cambiar quien consulta? (rol delegable; la unidad ya está en su rama)
    ...(d && d.modo === "departamento" ? { editable: !!delegables?.has(ur.rol.id) } : {}),
  }));
  const ahora = Date.now();
  const vigentes = usuarioRoles.filter(
    (ur: any) =>
      (!ur.vigenteDesde || new Date(ur.vigenteDesde).getTime() <= ahora) &&
      (!ur.vigenteHasta || new Date(ur.vigenteHasta).getTime() > ahora),
  );
  return {
    ...rest,
    nombre: rest.nombreCompleto,
    activo: rest.estado === "activo",
    // Ficha creada por el Active Directory que aún no tiene roles vigentes: el
    // administrador debe asignarle su perfil (Administración › Usuarios).
    sinPerfil: vigentes.length === 0,
    // Bloqueada por el administrador o por intentos fallidos (auth/bloqueo.ts).
    bloqueado: cuentaBloqueada(rest),
    motivoBloqueo: motivoBloqueo(rest),
    asignaciones,
    ...(d && d.modo === "departamento" ? { otrasAsignaciones: todas.length - usuarioRoles.length } : {}),
    // Compatibilidad con la pantalla actual de usuarios (lee usuarioRoles[].rol).
    usuarioRoles: usuarioRoles.map((ur: any) => ({
      id: ur.id,
      rolId: ur.rolId,
      unidadId: ur.unidadId,
      vigenteDesde: ur.vigenteDesde,
      vigenteHasta: ur.vigenteHasta,
      rol: { id: ur.rol.id, codigo: ur.rol.codigo, nombre: ur.rol.nombre },
    })),
  };
}

function tenantDe(req: any): string | undefined {
  return req?.user?.tenantId;
}

/** Prefijo reservado a los usuarios plantilla (align_usuarios_plantilla_1012.sql). */
export function esNombrePlantilla(username: string): boolean {
  return /^plantilla\./i.test(username.trim());
}

/**
 * Un usuario plantilla no es una persona: no tiene contraseña, estado ni
 * bloqueo que gestionar (la base lo impide: usuario_plantilla_sin_ingreso), no
 * reemplaza ni es reemplazado, y solo Administración ajusta sus roles (los usan
 * todos los departamentos). Lanza 400/403 con el motivo.
 */
export function exigirNoPlantilla(u: { esPlantilla?: boolean | null }, que: string): void {
  if (u?.esPlantilla) throw new BadRequestException(`Es un usuario plantilla (perfil de ejemplo, no una persona): ${que}.`);
}
function exigirPlantillaSoloAdmin(d: Delegacion, u: { esPlantilla?: boolean | null }): void {
  if (u?.esPlantilla && d.modo !== "total") {
    throw new ForbiddenException("Los usuarios plantilla los ajusta Administración: los usan todos los departamentos.");
  }
}

/**
 * Un rol desactivado (fuera del esquema de roles vigente, align_roles_0212.sql)
 * no se puede asignar: ni en el alta, ni al editar, ni como asignación nueva.
 * Sus asignaciones antiguas quedan en el historial.
 */
export function verificarRolAsignable(rol: { codigo: string; nombre?: string | null; activo?: boolean | null }) {
  if (rol.activo === false) {
    throw new BadRequestException(
      `El rol ${rol.nombre ?? rol.codigo} está desactivado: no se puede asignar. Actívelo en Administración › Roles si de verdad se necesita.`,
    );
  }
}

/**
 * La contraseña inicial que elige el administrador cumple las mismas reglas que
 * el cambio de contraseña (auth/clave.ts). Lanza 400 con el detalle en español.
 */
export function validarClaveInicial(password: string, username: string): void {
  const errores = erroresNuevaClave(password, { username });
  if (errores.length) {
    throw new BadRequestException(`Contraseña inicial no válida: ${errores.join(" ")}`);
  }
}

/**
 * Contraseña temporal legible (sin 0/O/1/l/I), 12 caracteres. Siempre cumple
 * las reglas de auth/clave.ts: lleva letra y número y no contiene el usuario.
 */
export function passwordTemporal(username = ""): string {
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz";
  const alfabeto = letras + "23456789";
  for (;;) {
    let s = "";
    for (let i = 0; i < 12; i++) s += alfabeto[randomInt(alfabeto.length)];
    if (erroresNuevaClave(s, { username }).length === 0) return s;
  }
}

export async function hashArgon2(password: string): Promise<string> {
  try {
    // import diferido: si el binario nativo de argon2 no carga en este entorno,
    // falla SOLO esta operación (500 explícito) y no el arranque de la API.
    const argon2 = await import("argon2");
    return await argon2.hash(password);
  } catch (e: any) {
    throw new InternalServerErrorException(
      `No se pudo generar el hash argon2 de la contraseña en este servidor (${e?.message ?? e}). ` +
        "Revise que el módulo nativo argon2 esté compilado para esta plataforma.",
    );
  }
}

/** Máximo de usuarios por consulta del listado (contrato §4.7.6: ≥ 1000 usuarios). */
const MAX_USUARIOS_LISTA = 5000;

/**
 * Usuarios y sus ASIGNACIONES de rol (rol + unidad + vigencia). Un usuario
 * puede tener varias asignaciones (p. ej. ANALISTA en LQC y REVISOR en LQA).
 * Todo exige admin.usuarios, salvo lo que también puede hacer el jefe de
 * departamento con admin.usuarios.departamento (administración delegada,
 * admin-delegada.ts): ver a las personas de su rama, asignar y cerrar roles
 * delegables en ella, vigencias, subrogancias y permisos puntuales. Crear
 * cuentas, datos personales, contraseñas y bloqueos siguen siendo de Administración.
 */
@ApiTags("usuarios")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("usuarios")
@RequierePermiso("admin.usuarios")
export class UsuariosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly deleg: DelegacionService,
    private readonly alcance: AlcanceService,
    private readonly puntuales: PermisosPuntualesService,
  ) {}

  /** Ids de los roles que puede asignar esta delegación (todos si es total). */
  private async idsDelegables(d: Delegacion, tenantId?: string): Promise<Set<string>> {
    return new Set((await this.deleg.rolesAsignables(d, tenantId)).map((r) => r.id));
  }

  @Get()
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async list(
    @Req() req: any,
    @Query("q") q?: string,
    @Query("unidadId") unidadId?: string,
    @Query("rolId") rolId?: string,
    @Query("activo") activo?: string,
    @Query("limit") limit?: string,
    @Query("plantilla") plantilla?: string,
  ) {
    const tenantId = tenantDe(req);
    // Las cuentas de servicio de los tokens de integración (estado «servicio») se
    // gestionan en Administración › API e integración, no aquí (estado es NOT NULL: basta con NOT).
    const where: any = {
      deletedAt: null,
      NOT: { estado: "servicio" },
      ...(tenantId ? { tenantId } : {}),
    };
    if (q?.trim()) {
      const t = q.trim();
      where.OR = [
        { username: { contains: t, mode: "insensitive" } },
        { nombreCompleto: { contains: t, mode: "insensitive" } },
        { email: { contains: t, mode: "insensitive" } },
        { cargo: { contains: t, mode: "insensitive" } },
      ];
    }
    const d = await this.deleg.usuarios(req);
    const filtros: any[] = [];
    if (unidadId || rolId) {
      filtros.push({ usuarioRoles: { some: { ...(unidadId ? { unidadId } : {}), ...(rolId ? { rolId } : {}) } } });
    }
    // Delegada: solo personas con alguna asignación (vigente o no) en su rama.
    if (d.modo === "departamento") filtros.push({ usuarioRoles: { some: { unidadId: { in: [...d.unidades] } } } });
    if (filtros.length) where.AND = filtros;
    if (activo === "true") where.estado = "activo";
    else if (activo === "false") where.estado = { not: "activo" };
    // Plantillas (perfiles de ejemplo): ?plantilla=solo las lista; ?plantilla=no las excluye.
    // Sin el parámetro vienen todas y la pantalla las separa con el filtro «Plantillas».
    if (plantilla === "solo" || plantilla === "true") where.esPlantilla = true;
    else if (plantilla === "no" || plantilla === "false") where.esPlantilla = false;

    // Contrato §4.7.6 (≥ 1000 usuarios): la pantalla de Administración carga la
    // lista entera y filtra en el navegador; el tope por defecto cubre 5000.
    const pedido = Number.parseInt(limit ?? "", 10);
    const tope = Number.isInteger(pedido) && pedido >= 1 ? Math.min(pedido, MAX_USUARIOS_LISTA) : MAX_USUARIOS_LISTA;
    const data = await this.prisma.usuario.findMany({
      where,
      select: { ...SELECT_USUARIO, ...INCLUDE_ASIGNACIONES },
      orderBy: { username: "asc" },
      take: tope,
    });
    // El total real (no el de la página): Administración avisa si hay más que el tope.
    const total = data.length < tope ? data.length : await this.prisma.usuario.count({ where });
    const delegables = d.modo === "departamento" ? await this.idsDelegables(d, tenantId) : undefined;
    return {
      data: data.map((u) => aDto(u, d, delegables)),
      meta: { page: 1, limit: tope, total, totalPages: Math.max(1, Math.ceil(total / tope)), delegacion: d.modo },
    };
  }

  /**
   * Qué administra quien consulta: personas (total o su rama) y matriz de firmas
   * (total o su rama), con las unidades de la rama y los roles que puede
   * asignar. Lo usa la pantalla para ocultar lo que no puede hacer.
   */
  @Get("delegacion")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO, PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO)
  async delegacion(@Req() req: any) {
    const tenantId = tenantDe(req);
    const [du, df] = await Promise.all([this.deleg.usuarios(req).catch(() => null), this.deleg.firmas(req).catch(() => null)]);
    const arbol = await this.alcance.arbol(tenantId);
    const unidades = (d: Delegacion | null) =>
      d && d.modo === "departamento"
        ? [...d.unidades]
            .map((id) => arbol.porId.get(id))
            .filter((n): n is NonNullable<typeof n> => !!n)
            .map((n) => ({ id: n.id, codigo: n.codigo, nombre: n.nombre, tipo: n.tipo }))
            .sort((a, b) => a.codigo.localeCompare(b.codigo))
        : null;
    const roles = await this.deleg.roles(tenantId);
    const asignables = du ? new Set((await this.deleg.rolesAsignables(du, tenantId)).map((r) => r.id)) : new Set<string>();
    return {
      usuarios: du ? { modo: du.modo, unidades: unidades(du) } : null,
      firmas: df ? { modo: df.modo, unidades: unidades(df) } : null,
      // Todos los roles (la matriz de firmas puede nombrar a cualquiera) con la marca de si los puede asignar.
      roles: roles.map((r) => ({ id: r.id, codigo: r.codigo, nombre: r.nombre, nivel: r.nivel, alcance: r.alcance, asignable: asignables.has(r.id) })),
    };
  }

  /**
   * Personas activas a las que dar un primer rol en su departamento (p. ej. una
   * persona recién creada por Administración). Solo nombre, usuario y cargo.
   */
  @Get("delegacion/candidatos")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async candidatos(@Req() req: any, @Query("q") q?: string) {
    await this.deleg.usuarios(req);
    const t = (q ?? "").trim();
    if (t.length < 2) return { data: [] };
    const tenantId = tenantDe(req);
    const data = await this.prisma.usuario.findMany({
      where: {
        deletedAt: null,
        estado: "activo",
        ...(tenantId ? { tenantId } : {}),
        NOT: { id: req?.user?.sub ?? "00000000-0000-0000-0000-000000000000" },
        OR: [
          { username: { contains: t, mode: "insensitive" } },
          { nombreCompleto: { contains: t, mode: "insensitive" } },
        ],
      },
      select: { id: true, username: true, nombreCompleto: true, cargo: true },
      orderBy: { nombreCompleto: "asc" },
      take: 20,
    });
    return { data: data.map((u) => ({ id: u.id, username: u.username, nombre: u.nombreCompleto, cargo: u.cargo })) };
  }

  /** Catálogo de permisos que quien consulta puede dar o quitar de forma puntual. */
  @Get("permisos-puntuales/catalogo")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async catalogoPuntuales(@Req() req: any) {
    const d = await this.deleg.usuarios(req);
    const todos = await this.prisma.permiso.findMany({ orderBy: [{ modulo: "asc" }, { codigo: "asc" }] });
    const propios = new Set<string>(req?.user?.permisos ?? []);
    const data = d.modo === "total" ? todos : todos.filter((p) => propios.has(p.codigo) && !p.codigo.startsWith("admin."));
    return { data: data.map((p) => ({ id: p.id, codigo: p.codigo, modulo: p.modulo, accion: p.accion, descripcion: p.descripcion ?? null })) };
  }

  @Get(":id")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = tenantDe(req);
    const d = await this.deleg.usuarios(req);
    const u = await this.cargar(id, tenantId);
    this.exigirPersona(d, u, false);
    const jefaturas = await this.prisma.unidadJefe.findMany({
      where: { usuarioId: id },
      select: { rol: true, unidad: { select: { id: true, codigo: true, nombre: true, tipo: true } } },
    });
    const delegables = d.modo === "departamento" ? await this.idsDelegables(d, tenantId) : undefined;
    return {
      ...aDto(u, d, delegables),
      jefaturas: jefaturas
        .filter((j) => d.modo === "total" || (j.unidad && d.unidades.has(j.unidad.id)))
        .map((j) => ({ rol: j.rol, unidad: j.unidad })),
    };
  }

  @Post()
  async crear(@Body() body: unknown, @Req() req: any) {
    const dto = UsuarioCreate.parse(body);
    const tenantId = tenantDe(req) ?? (await this.prisma.tenant.findFirst())?.id;
    if (!tenantId) throw new BadRequestException("No hay tenant");
    const dup = await this.prisma.usuario.findFirst({ where: { tenantId, username: dto.username } });
    if (dup) throw new ConflictException(`Ya existe el usuario ${dto.username}`);
    if (dto.email) {
      const dupMail = await this.prisma.usuario.findFirst({ where: { tenantId, email: dto.email } });
      if (dupMail) throw new ConflictException(`El correo ${dto.email} ya está registrado para ${dupMail.username}`);
    }
    if (dto.password) validarClaveInicial(dto.password, dto.username);
    if (dto.rolId) await this.validarAsignacion(dto.rolId, dto.unidadId || null, tenantId, false);
    // Sin contraseña elegida → temporal generada, que se devuelve UNA sola vez.
    const temporal = dto.password ? null : passwordTemporal(dto.username);
    const passwordHash = await hashArgon2(dto.password || (temporal as string));
    const u = await this.prisma.usuario.create({
      data: {
        tenantId,
        username: dto.username,
        email: dto.email ? dto.email : null,
        nombreCompleto: (dto.nombreCompleto ?? dto.nombre) as string,
        grado: dto.grado ?? null,
        cargo: dto.cargo ?? null,
        passwordHash,
        estado: "activo",
        // «Deberá cambiarla en su primer ingreso»: lo impone PermisoGuard.
        debeCambiarPassword: true,
      },
    });
    if (dto.rolId) {
      await this.prisma.usuarioRol.create({
        data: { usuarioId: u.id, rolId: dto.rolId, unidadId: dto.unidadId ? dto.unidadId : null },
      });
    }
    return { ...aDto(await this.cargar(u.id, tenantId)), ...(temporal ? { passwordTemporal: temporal } : {}) };
  }

  /**
   * Datos básicos. NO toca las asignaciones de rol, salvo que venga el campo
   * legacy `rolId` (entonces reemplaza todas por esa única asignación).
   */
  @Patch(":id")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const dto = UsuarioUpdate.parse(body);
    const tenantId = tenantDe(req);
    const actual = await this.cargar(id, tenantId);
    if (actual.esPlantilla && (dto.estado !== undefined || dto.activo !== undefined)) {
      exigirNoPlantilla(actual, "no se activa, desactiva ni bloquea (nunca inicia sesión)");
    }

    const data: any = {};
    if (dto.nombreCompleto !== undefined) data.nombreCompleto = dto.nombreCompleto;
    if (dto.nombre !== undefined) data.nombreCompleto = dto.nombre;
    if (dto.email !== undefined) data.email = dto.email ? dto.email : null;
    if (dto.grado !== undefined) data.grado = dto.grado;
    if (dto.cargo !== undefined) data.cargo = dto.cargo;
    if (dto.estado !== undefined) data.estado = dto.estado;
    if (dto.activo !== undefined) data.estado = dto.activo ? "activo" : "inactivo";
    if (data.estado && data.estado !== "activo" && req?.user?.sub === id) {
      throw new BadRequestException("No puede desactivar su propia cuenta.");
    }
    if (data.estado === "activo") data.intentosFallidos = 0;
    // Desactivar/bloquear corta las sesiones abiertas (los refresh dejan de renovar).
    if (data.estado && data.estado !== "activo" && actual.estado === "activo") data.tokenVersion = { increment: 1 };
    if (Object.keys(data).length) {
      data.updatedAt = new Date();
      await this.prisma.usuario.update({ where: { id }, data });
    }

    if (dto.rolId) {
      await this.validarAsignacion(dto.rolId, dto.unidadId || null, actual.tenantId, false);
      await this.prisma.$transaction([
        this.prisma.usuarioRol.deleteMany({ where: { usuarioId: id } }),
        this.prisma.usuarioRol.create({
          data: { usuarioId: id, rolId: dto.rolId, unidadId: dto.unidadId ? dto.unidadId : null },
        }),
      ]);
    }
    return aDto(await this.cargar(id, tenantId));
  }

  /**
   * «Desactivar» (REVERSIBLE): estado 'inactivo' e invalida sus sesiones. NO
   * marca deletedAt: el usuario sigue en la lista (filtro «Inactivos») y se
   * reactiva con PATCH { activo: true }. Antes se borraba lógicamente y la
   * persona desaparecía sin poder reactivarse. Su historial se conserva.
   */
  @Delete(":id")
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    if (req?.user?.sub === id) throw new BadRequestException("No puede desactivar su propia cuenta.");
    exigirNoPlantilla(await this.cargar(id, tenantDe(req)), "no se desactiva (nunca inicia sesión); si sobra, quítele los roles");
    const u = await this.prisma.usuario.update({
      where: { id },
      data: { estado: "inactivo", tokenVersion: { increment: 1 }, updatedAt: new Date() },
      select: SELECT_USUARIO,
    });
    return u;
  }

  @Post(":id/asignaciones")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async asignar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const dto = AsignacionCreate.parse(body);
    const d = await this.deleg.usuarios(req);
    const usuario = await this.cargar(id, tenantDe(req));
    exigirPlantillaSoloAdmin(d, usuario);
    const unidadId = dto.unidadId ?? null;
    await this.exigirAsignacion(d, id, dto.rolId, unidadId, usuario.tenantId);
    await this.validarAsignacion(dto.rolId, unidadId, usuario.tenantId);
    if (dto.vigenteDesde && dto.vigenteHasta && dto.vigenteHasta <= dto.vigenteDesde) {
      throw new BadRequestException("vigenteHasta debe ser posterior a vigenteDesde");
    }
    const dup = await this.prisma.usuarioRol.findFirst({ where: { usuarioId: id, rolId: dto.rolId, unidadId } });
    const ahora = new Date();
    let asignacionId: string;
    if (dup) {
      // Una asignación cerrada (vencida) se reabre con la vigencia nueva: el índice
      // único (usuario, rol, unidad) no admite otra fila y el historial queda en la bitácora.
      if (!dup.vigenteHasta || dup.vigenteHasta > ahora) throw new ConflictException("El usuario ya tiene ese rol en esa unidad");
      await this.prisma.usuarioRol.update({
        where: { id: dup.id },
        data: { vigenteDesde: dto.vigenteDesde ?? ahora, vigenteHasta: dto.vigenteHasta ?? null },
      });
      asignacionId = dup.id;
    } else {
      const creada = await this.prisma.usuarioRol.create({
        data: {
          usuarioId: id,
          rolId: dto.rolId,
          unidadId,
          ...(dto.vigenteDesde ? { vigenteDesde: dto.vigenteDesde } : {}),
          vigenteHasta: dto.vigenteHasta ?? null,
        },
      });
      asignacionId = creada.id;
    }
    await this.prisma.$executeRawUnsafe(`UPDATE usuario_rol SET asignado_por = $2::uuid WHERE id = $1::uuid`, asignacionId, req?.user?.sub ?? null).catch(() => 0);
    const a = await this.prisma.usuarioRol.findUniqueOrThrow({ where: { id: asignacionId }, include: INCLUDE_ASIGNACIONES.usuarioRoles.include });
    await this.deleg.auditar(req, d, dup ? "reabrir_asignacion" : "asignar_rol", "usuario_rol", a.id, {
      usuario: usuario.username,
      rol: a.rol.codigo,
      unidad: a.unidad?.codigo ?? null,
      vigenteDesde: a.vigenteDesde,
      vigenteHasta: a.vigenteHasta ?? null,
    });
    return {
      id: a.id,
      rol: { id: a.rol.id, codigo: a.rol.codigo, nombre: a.rol.nombre, nivel: a.rol.nivel ?? null },
      unidad: a.unidad ?? null,
      vigenteDesde: a.vigenteDesde,
      vigenteHasta: a.vigenteHasta ?? null,
    };
  }

  /**
   * Administración borra la asignación (como siempre). El jefe de departamento
   * la CIERRA (vigente_hasta = ahora): deja de valer y queda en el historial.
   */
  @Delete(":id/asignaciones/:asignacionId")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async desasignar(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("asignacionId", ParseUUIDPipe) asignacionId: string,
    @Req() req: any,
  ) {
    const d = await this.deleg.usuarios(req);
    const usuario = await this.cargar(id, tenantDe(req));
    exigirPlantillaSoloAdmin(d, usuario);
    const a = await this.prisma.usuarioRol.findFirst({ where: { id: asignacionId, usuarioId: id }, include: INCLUDE_ASIGNACIONES.usuarioRoles.include });
    if (!a) throw new NotFoundException(`asignación ${asignacionId} no encontrada`);
    await this.exigirAsignacion(d, id, a.rolId, a.unidadId ?? null, usuario.tenantId);
    const antes = { rol: a.rol.codigo, unidad: a.unidad?.codigo ?? null, vigenteDesde: a.vigenteDesde, vigenteHasta: a.vigenteHasta ?? null };
    if (d.modo === "total") {
      await this.prisma.usuarioRol.delete({ where: { id: asignacionId } });
      await this.deleg.auditar(req, d, "quitar_rol", "usuario_rol", asignacionId, { usuario: usuario.username, antes });
      return { ok: true, id: asignacionId };
    }
    const ahora = new Date();
    const hasta = a.vigenteDesde > ahora ? a.vigenteDesde : ahora;
    await this.prisma.usuarioRol.update({ where: { id: asignacionId }, data: { vigenteHasta: hasta } });
    await this.deleg.auditar(req, d, "cerrar_rol", "usuario_rol", asignacionId, { usuario: usuario.username, antes, despues: { vigenteHasta: hasta } });
    return { ok: true, id: asignacionId, cerrada: true, vigenteHasta: hasta };
  }

  /** Cambia la vigencia de una asignación (desde / hasta; hasta vacío = sin término). */
  @Patch(":id/asignaciones/:asignacionId")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async vigencia(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("asignacionId", ParseUUIDPipe) asignacionId: string,
    @Body() body: unknown,
    @Req() req: any,
  ) {
    const dto = VigenciaUpdate.parse(body ?? {});
    const d = await this.deleg.usuarios(req);
    const usuario = await this.cargar(id, tenantDe(req));
    exigirPlantillaSoloAdmin(d, usuario);
    const a = await this.prisma.usuarioRol.findFirst({ where: { id: asignacionId, usuarioId: id }, include: INCLUDE_ASIGNACIONES.usuarioRoles.include });
    if (!a) throw new NotFoundException(`asignación ${asignacionId} no encontrada`);
    await this.exigirAsignacion(d, id, a.rolId, a.unidadId ?? null, usuario.tenantId);
    const desde = dto.vigenteDesde ?? a.vigenteDesde;
    const hasta = dto.vigenteHasta !== undefined ? dto.vigenteHasta : a.vigenteHasta;
    if (hasta && hasta <= desde) throw new BadRequestException("La fecha de término debe ser posterior a la de inicio.");
    const r = await this.prisma.usuarioRol.update({
      where: { id: asignacionId },
      data: { vigenteDesde: desde, vigenteHasta: hasta ?? null },
      include: INCLUDE_ASIGNACIONES.usuarioRoles.include,
    });
    await this.deleg.auditar(req, d, "vigencia_rol", "usuario_rol", asignacionId, {
      usuario: usuario.username,
      rol: a.rol.codigo,
      unidad: a.unidad?.codigo ?? null,
      antes: { vigenteDesde: a.vigenteDesde, vigenteHasta: a.vigenteHasta ?? null },
      despues: { vigenteDesde: r.vigenteDesde, vigenteHasta: r.vigenteHasta ?? null },
    });
    return {
      id: r.id,
      rol: { id: r.rol.id, codigo: r.rol.codigo, nombre: r.rol.nombre, nivel: r.rol.nivel ?? null },
      unidad: r.unidad ?? null,
      vigenteDesde: r.vigenteDesde,
      vigenteHasta: r.vigenteHasta ?? null,
    };
  }

  /**
   * Desbloquea una cuenta bloqueada por intentos fallidos (pone los intentos a 0)
   * o por el administrador (la deja activa). No cambia la contraseña.
   */
  @Post(":id/desbloquear")
  async desbloquear(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const u = await this.cargar(id, tenantDe(req));
    exigirNoPlantilla(u, "no tiene bloqueo que quitar");
    await this.prisma.usuario.update({
      where: { id },
      data: { intentosFallidos: 0, ...(u.estado === "bloqueado" ? { estado: "activo" } : {}), updatedAt: new Date() },
    });
    return aDto(await this.cargar(id, tenantDe(req)));
  }

  /** Genera una contraseña temporal (se devuelve UNA vez) e invalida sesiones. */
  @Post(":id/reset-password")
  async resetPassword(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const actual = await this.cargar(id, tenantDe(req));
    exigirNoPlantilla(actual, "no tiene contraseña ni puede tenerla");
    if (actual.origen === "AD") {
      throw new BadRequestException(
        "Esta persona entra con su cuenta del dominio: la contraseña la cambia TI en el Active Directory, no el LIMS.",
      );
    }
    // Reset del administrador: la temporal también cumple las reglas de clave.ts.
    const passwordTemporal_ = passwordTemporal(actual?.username ?? "");
    const passwordHash = await hashArgon2(passwordTemporal_);
    await this.prisma.usuario.update({
      where: { id },
      data: {
        passwordHash,
        intentosFallidos: 0,
        tokenVersion: { increment: 1 },
        // La temporal solo sirve para entrar y elegir una propia.
        debeCambiarPassword: true,
        updatedAt: new Date(),
      },
    });
    return { passwordTemporal: passwordTemporal_ };
  }

  /**
   * Reemplazos temporales del usuario (R8): asignaciones que recibió por reemplazo,
   * con a quién reemplaza, la vigencia y el motivo.
   */
  @Get(":id/reemplazos")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async reemplazos(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const d = await this.deleg.usuarios(req);
    this.exigirPersona(d, await this.cargar(id, tenantDe(req)), false);
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT ur.id, ur.unidad_id::text AS "unidadId", ur.reemplazo_de AS "reemplazadoId", u.nombre_completo AS reemplazado, ur.motivo_reemplazo AS motivo,
              ur.vigente_desde AS desde, ur.vigente_hasta AS hasta, r.codigo AS "rolCodigo", r.nombre AS "rolNombre",
              un.codigo AS "unidadCodigo", (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now()) AND ur.vigente_desde <= now() AS vigente
         FROM usuario_rol ur JOIN rol r ON r.id = ur.rol_id
         LEFT JOIN unidad un ON un.id = ur.unidad_id
         LEFT JOIN usuario u ON u.id = ur.reemplazo_de
        WHERE ur.usuario_id = $1::uuid AND ur.reemplazo_de IS NOT NULL
        ORDER BY ur.vigente_desde DESC`, id);
    // Delegada: solo los reemplazos en unidades de su rama.
    return { data: d.modo === "total" ? filas : filas.filter((f) => f.unidadId && d.unidades.has(f.unidadId)) };
  }

  /**
   * Da al usuario, por un tiempo, los roles vigentes de la persona a la que reemplaza
   * (y su jefatura, si dirige una unidad). Vencida la fecha, dejan de valer solos.
   */
  @Post(":id/reemplazos")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async reemplazar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const dto = ReemplazoCreate.parse(body ?? {});
    const tenantId = tenantDe(req);
    const d = await this.deleg.usuarios(req);
    if (d.modo === "departamento" && d.actorId === id) throw new ForbiddenException("No puede asignarse un reemplazo a sí mismo: lo hace Administración.");
    const usuario = await this.cargar(id, tenantId);
    const reemplazado = await this.cargar(dto.reemplazadoId, tenantId);
    exigirNoPlantilla(usuario, "no reemplaza a nadie; use «Copiar accesos de…» en la ficha de la persona");
    exigirNoPlantilla(reemplazado, "no se reemplaza; use «Copiar accesos de…» en la ficha de la persona");
    // Delegada: la persona reemplazada tiene que tener roles en su rama.
    if (d.modo === "departamento") this.exigirPersona(d, reemplazado, false);
    const ahora = new Date();
    const desde = dto.desde ?? ahora;
    const errores = erroresReemplazo({ reemplazanteId: id, reemplazadoId: dto.reemplazadoId, desde, hasta: dto.hasta, motivo: dto.motivo }, ahora);
    if (errores.length) throw new BadRequestException(errores.join(" "));
    const jefaturas = await this.prisma.$queryRawUnsafe<{ unidadId: string; unidadTipo: string | null }[]>(
      `SELECT j.unidad_id AS "unidadId", un.tipo AS "unidadTipo" FROM unidad_jefe j JOIN unidad un ON un.id = j.unidad_id
        WHERE j.usuario_id = $1::uuid AND un.activa`, dto.reemplazadoId);
    const roles = await this.prisma.rol.findMany({ where: { tenantId: usuario.tenantId }, select: { id: true, codigo: true, nombre: true, activo: true } });
    const rolesInactivos = new Set(roles.filter((r) => r.activo === false).map((r) => r.id));
    const filasTodas = filasReemplazo({
      asignaciones: reemplazado.usuarioRoles.map((a: any) => ({
        rolId: a.rolId, rolCodigo: a.rol.codigo, unidadId: a.unidadId ?? null, vigenteDesde: a.vigenteDesde, vigenteHasta: a.vigenteHasta,
      })),
      jefaturas,
      rolesPorCodigo: new Map(roles.map((r) => [r.codigo, r.id])),
      yaTiene: usuario.usuarioRoles.map((a: any) => ({ rolId: a.rolId, unidadId: a.unidadId ?? null })),
      ahora,
    }).filter((f) => !rolesInactivos.has(f.rolId));
    // Delegada: solo se traspasan los roles delegables de unidades de su rama.
    const delegables = d.modo === "departamento" ? await this.idsDelegables(d, usuario.tenantId) : null;
    const filas = delegables && d.modo === "departamento"
      ? filasTodas.filter((f) => f.unidadId && d.unidades.has(f.unidadId) && delegables.has(f.rolId))
      : filasTodas;
    if (!filas.length)
      throw new BadRequestException(`${reemplazado.nombreCompleto} no tiene roles vigentes que ${usuario.nombreCompleto} no tenga ya: no hay nada que traspasar.`);
    await this.prisma.$transaction(async (tx) => {
      for (const f of filas)
        await tx.$executeRawUnsafe(
          `INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, vigente_desde, vigente_hasta, asignado_por, reemplazo_de, motivo_reemplazo)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::uuid, $7::uuid, $8)`,
          id, f.rolId, f.unidadId, desde, dto.hasta, req?.user?.sub ?? null, dto.reemplazadoId, dto.motivo);
      // Los permisos del token se recalculan en el próximo ingreso o renovación.
      await tx.usuario.update({ where: { id }, data: { tokenVersion: { increment: 1 } } });
    });
    // Texto legible para el aviso de la pantalla (F092): nombre del rol y sigla de la unidad.
    const idsUnidad = [...new Set(filas.map((f) => f.unidadId).filter((x): x is string => !!x))];
    const unidades = idsUnidad.length
      ? await this.prisma.$queryRawUnsafe<{ id: string; codigo: string }[]>(`SELECT id::text AS id, codigo FROM unidad WHERE id = ANY($1::uuid[])`, idsUnidad)
      : [];
    const texto = textoRolesReemplazo(filas, new Map(roles.map((r) => [r.codigo, r.nombre])), new Map(unidades.map((u) => [u.id, u.codigo])));
    await this.deleg.auditar(req, d, "reemplazo", "usuario", id, {
      reemplazante: usuario.username,
      reemplazado: reemplazado.username,
      roles: filas.map((f) => ({ rol: f.rolCodigo, unidadId: f.unidadId })),
      desde,
      hasta: dto.hasta,
      motivo: dto.motivo,
    });
    return { data: { roles: filas.map((f) => ({ rol: f.rolCodigo, unidadId: f.unidadId, origen: f.origen })), texto, desde, hasta: dto.hasta } };
  }

  /** Termina antes un reemplazo: sus asignaciones vencen ahora (quedan en el historial). */
  @Post(":id/reemplazos/:reemplazadoId/terminar")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async terminarReemplazo(@Param("id", ParseUUIDPipe) id: string, @Param("reemplazadoId", ParseUUIDPipe) reemplazadoId: string, @Req() req: any) {
    const d = await this.deleg.usuarios(req);
    const usuario = await this.cargar(id, tenantDe(req));
    if (d.modo === "departamento" && d.actorId === id) throw new ForbiddenException("No puede terminar su propio reemplazo: lo hace Administración.");
    // Delegada: solo las filas del reemplazo en unidades de su rama.
    const rama = d.modo === "departamento" ? [...d.unidades] : null;
    const n = await this.prisma.$executeRawUnsafe(
      `UPDATE usuario_rol SET vigente_hasta = now() WHERE usuario_id = $1::uuid AND reemplazo_de = $2::uuid AND (vigente_hasta IS NULL OR vigente_hasta > now())
         AND ($3::uuid[] IS NULL OR unidad_id = ANY($3::uuid[]))`,
      id, reemplazadoId, rama);
    if (!n) throw new NotFoundException("No hay un reemplazo vigente de esa persona.");
    await this.prisma.usuario.update({ where: { id }, data: { tokenVersion: { increment: 1 } } });
    await this.deleg.auditar(req, d, "terminar_reemplazo", "usuario", id, { reemplazante: usuario.username, reemplazadoId, terminadas: n });
    return { data: { terminadas: n } };
  }

  /* ------------------------------------------------ permisos puntuales --- */

  /** Permisos puntuales de la persona (vigentes, programados y cerrados). */
  @Get(":id/permisos-puntuales")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async listarPuntuales(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const d = await this.deleg.usuarios(req);
    this.exigirPersona(d, await this.cargar(id, tenantDe(req)), false);
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT up.id, up.efecto, up.motivo, up.vigente_desde AS "vigenteDesde", up.vigente_hasta AS "vigenteHasta", up.created_at AS "creadoEn",
              p.id AS "permisoId", p.codigo AS permiso, p.descripcion AS "permisoDescripcion",
              un.id AS "unidadId", un.codigo AS "unidadCodigo", un.nombre AS "unidadNombre",
              ua.nombre_completo AS "asignadoPor", uc.nombre_completo AS "cerradoPor",
              (up.vigente_desde <= now() AND (up.vigente_hasta IS NULL OR up.vigente_hasta > now())) AS vigente
         FROM usuario_permiso up
         JOIN permiso p ON p.id = up.permiso_id
         LEFT JOIN unidad un ON un.id = up.unidad_id
         LEFT JOIN usuario ua ON ua.id = up.asignado_por
         LEFT JOIN usuario uc ON uc.id = up.cerrado_por
        WHERE up.usuario_id = $1::uuid
        ORDER BY vigente DESC, up.created_at DESC`,
      id,
    );
    return {
      data: filas.map((f) => ({
        ...f,
        // ¿Lo puede cerrar quien consulta? Delegada: solo los de su rama y que no sean de administración.
        editable: d.modo === "total" || (!!f.unidadId && d.unidades.has(f.unidadId) && !String(f.permiso).startsWith("admin.")),
      })),
    };
  }

  @Post(":id/permisos-puntuales")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async crearPuntual(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const dto = PuntualCreate.parse(body ?? {});
    const tenantId = tenantDe(req);
    const d = await this.deleg.usuarios(req);
    const usuario = await this.cargar(id, tenantId);
    exigirPlantillaSoloAdmin(d, usuario);
    if (d.modo === "departamento") this.exigirPersona(d, usuario, true);
    const permiso = dto.permisoId
      ? await this.prisma.permiso.findUnique({ where: { id: dto.permisoId } })
      : dto.permiso
        ? await this.prisma.permiso.findUnique({ where: { codigo: dto.permiso } })
        : null;
    if (!permiso) throw new BadRequestException("Indique un permiso existente.");
    const unidadId = dto.unidadId ? dto.unidadId : null;
    if (unidadId && !(await this.prisma.unidad.findFirst({ where: { id: unidadId, ...(tenantId ? { tenantId } : {}) } }))) {
      throw new BadRequestException("unidadId no existe");
    }
    const desde = dto.vigenteDesde ?? new Date();
    if (dto.vigenteHasta && dto.vigenteHasta <= desde) throw new BadRequestException("La fecha de término debe ser posterior a la de inicio.");
    if (d.modo === "departamento") {
      // Solo puede dar o quitar lo que él mismo tiene en esa unidad (rol o puntual propio).
      const propios: string[] = req?.user?.permisos ?? [];
      const tieneEnUnidad = propios.includes(permiso.codigo) && (await this.alcance.puedeVerUnidad(req, unidadId, permiso.codigo));
      const motivo = motivoPuntualNoPermitido(d, { usuarioId: id, permiso: permiso.codigo, unidadId }, tieneEnUnidad);
      if (motivo) throw new ForbiddenException(motivo);
    }
    const [fila] = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO usuario_permiso (usuario_id, permiso_id, unidad_id, efecto, motivo, vigente_desde, vigente_hasta, asignado_por)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::uuid) RETURNING id`,
      id, permiso.id, unidadId, dto.efecto, dto.motivo, desde, dto.vigenteHasta ?? null, req?.user?.sub ?? null,
    );
    this.puntuales.invalidar(id);
    await this.deleg.auditar(req, d, dto.efecto === "CONCEDER" ? "conceder_permiso" : "negar_permiso", "usuario_permiso", fila.id, {
      usuario: usuario.username,
      permiso: permiso.codigo,
      efecto: dto.efecto,
      unidadId,
      motivo: dto.motivo,
      vigenteDesde: desde,
      vigenteHasta: dto.vigenteHasta ?? null,
    });
    return { id: fila.id, permiso: permiso.codigo, efecto: dto.efecto, unidadId, vigenteDesde: desde, vigenteHasta: dto.vigenteHasta ?? null };
  }

  /** Cierra un permiso puntual (deja de valer ahora; queda en el historial). */
  @Post(":id/permisos-puntuales/:puntualId/cerrar")
  @RequiereAlgunPermiso(PERMISO_ADMIN_TOTAL, PERMISO_ADMIN_DEPTO)
  async cerrarPuntual(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("puntualId", ParseUUIDPipe) puntualId: string,
    @Body() body: unknown,
    @Req() req: any,
  ) {
    const dto = PuntualCierre.parse(body ?? {});
    const d = await this.deleg.usuarios(req);
    const usuario = await this.cargar(id, tenantDe(req));
    const [f] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT up.id, up.unidad_id::text AS "unidadId", up.efecto, up.vigente_desde AS "vigenteDesde", up.vigente_hasta AS "vigenteHasta", p.codigo AS permiso
         FROM usuario_permiso up JOIN permiso p ON p.id = up.permiso_id
        WHERE up.id = $1::uuid AND up.usuario_id = $2::uuid`,
      puntualId, id,
    );
    if (!f) throw new NotFoundException("Permiso puntual no encontrado.");
    if (f.vigenteHasta && new Date(f.vigenteHasta) <= new Date()) throw new ConflictException("Ese permiso puntual ya está cerrado.");
    if (d.modo === "departamento") {
      if (d.actorId === id) throw new ForbiddenException("No puede darse ni quitarse permisos a sí mismo: lo hace Administración.");
      if (!f.unidadId || !d.unidades.has(f.unidadId)) throw new ForbiddenException("Ese permiso puntual no es de una unidad de su departamento.");
      if (String(f.permiso).startsWith("admin.")) throw new ForbiddenException("Los permisos de administración solo los cierra Administración.");
    }
    await this.prisma.$executeRawUnsafe(
      `UPDATE usuario_permiso SET vigente_hasta = GREATEST(now(), vigente_desde), cerrado_por = $2::uuid WHERE id = $1::uuid`,
      puntualId, req?.user?.sub ?? null,
    );
    this.puntuales.invalidar(id);
    await this.deleg.auditar(req, d, "cerrar_permiso", "usuario_permiso", puntualId, {
      usuario: usuario.username,
      permiso: f.permiso,
      efecto: f.efecto,
      unidadId: f.unidadId,
      motivo: dto.motivo ?? null,
    });
    return { ok: true, id: puntualId };
  }

  /* ------------------------------------------------------- ayudantes --- */

  /** Delegada: la persona debe tener roles en su rama (y no ser él mismo si se va a modificar). */
  private exigirPersona(d: Delegacion, u: { id: string; usuarioRoles?: any[] }, mutacion: boolean) {
    if (d.modo === "total") return;
    const unidades = (u.usuarioRoles ?? []).map((a: any) => a.unidadId ?? null);
    const motivo = motivoPersonaNoPermitida(mutacion ? d : { ...d, actorId: null }, u.id, unidades);
    if (motivo) {
      // Fuera de su rama la persona «no existe» para él (no se revela que hay alguien más).
      if (/no tiene roles/.test(motivo)) throw new NotFoundException(`usuario ${u.id} no encontrado`);
      throw new ForbiddenException(motivo);
    }
  }

  /** Delegada: rol delegable, unidad de su rama y no sobre sí mismo. */
  private async exigirAsignacion(d: Delegacion, usuarioId: string, rolId: string, unidadId: string | null, tenantId: string) {
    if (d.modo === "total") return;
    const rol = await this.deleg.rol(rolId, tenantId);
    if (!rol) throw new BadRequestException("rolId no existe");
    const motivo = motivoAsignacionNoPermitida(d, { usuarioId, rol, unidadId });
    if (motivo) throw new ForbiddenException(motivo);
  }

  private async cargar(id: string, tenantId?: string) {
    const u = await this.prisma.usuario.findFirst({
      where: { id, deletedAt: null, ...(tenantId ? { tenantId } : {}) },
      select: { ...SELECT_USUARIO, ...INCLUDE_ASIGNACIONES },
    });
    if (!u) throw new NotFoundException(`usuario ${id} no encontrado`);
    return u;
  }

  /**
   * Roles UNIDAD/DESCENDENCIA exigen unidad; roles GLOBAL no la admiten.
   * `estricto=false` (rutas legacy POST /usuarios y PATCH con rolId): solo valida
   * que rol y unidad existan, para no romper la pantalla actual (una asignación
   * sin unidad de un rol acotado se interpreta como global, igual que antes).
   */
  private async validarAsignacion(rolId: string, unidadId: string | null, tenantId: string, estricto = true) {
    const rol = await this.prisma.rol.findFirst({ where: { id: rolId, tenantId } });
    if (!rol) throw new BadRequestException("rolId no existe");
    verificarRolAsignable(rol);
    const alcance = alcanceDe({ rolCodigo: rol.codigo, aliasDe: rol.aliasDe, alcance: rol.alcance, unidadId });
    if (!estricto) {
      if (unidadId && !(await this.prisma.unidad.findFirst({ where: { id: unidadId, tenantId } }))) {
        throw new BadRequestException("unidadId no existe");
      }
      return;
    }
    if (alcance === "GLOBAL" && unidadId) {
      throw new BadRequestException(`El rol ${rol.codigo} es GLOBAL: no se acota a una unidad (unidadId debe ser null)`);
    }
    if (alcance !== "GLOBAL" && !unidadId) {
      throw new BadRequestException(`El rol ${rol.codigo} tiene alcance ${alcance}: indique unidadId`);
    }
    if (unidadId) {
      const u = await this.prisma.unidad.findFirst({ where: { id: unidadId, tenantId } });
      if (!u) throw new BadRequestException("unidadId no existe");
      if (!u.activa) throw new BadRequestException(`La unidad ${u.codigo} está inactiva`);
    }
  }
}
