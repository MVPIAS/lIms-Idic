import { hayVariosPerfiles, opcionesPerfil } from "../rbac/perfil-activo";
import { esVigente } from "../rbac/alcance";
import { permisosEfectivos, soloPorPuntual } from "../rbac/permisos-puntuales";
import { LOCK_MS, MAX_INTENTOS_FALLIDOS } from "./bloqueo";
import { Injectable, Logger, UnauthorizedException, BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { TopeFallidos, filaIngreso, ipAdmisible, type EventoIngreso, type OrigenIngreso } from "./registro-ingresos";
import { JwtService } from "@nestjs/jwt";
import { PrismaClient } from "@prisma/client";
import { minutosInactividad } from "./sesion";
import * as argon2 from "argon2";
import { authenticator } from "otplib";
import * as QRCode from "qrcode";
import { createHash, timingSafeEqual } from "crypto";
import { AlcanceService } from "../rbac/alcance.service";
import { erroresNuevaClave } from "./clave";
import { PARAMETRO_2FA, ROLES_2FA_OBLIGATORIO, dosFactoresObligatorio, exigeAlta2fa, pasoTotp } from "./dos-factores";
import { ClaveCifradoAusente, cifrarSecreto, hayClaveCifrado, leerSecreto } from "../common/cifrado-secretos";
import { DirectorioService, directorioHabilitado, normalizarUsuario, leerConfigDirectorio, type MotivoRechazo } from "./directorio";

// Ventana de tolerancia ±1 período (30 s) para compensar el desfase de reloj
// entre el servidor y la app autenticadora del usuario.
authenticator.options = { window: 1 };

const TOTP_ISSUER = "LIMS IDIC";

// Bloqueo temporal de cuenta tras N intentos fallidos consecutivos. Complementa
// (no sustituye) al rate-limit por IP del ThrottlerGuard. El bloqueo se auto-
// expira pasada la ventana, evitando un DoS permanente sobre cuentas legítimas.
// Umbral y ventana: auth/bloqueo.ts (compartidos con la bandeja y la lista de usuarios).

// Hash argon2 "señuelo" (de un valor fijo sin uso real). Se verifica contra él
// cuando el usuario NO existe, para que el coste de CPU del login sea el mismo
// exista o no la cuenta y no se pueda enumerar usuarios por diferencia de tiempo.
const DUMMY_ARGON2_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$bVDEyHCefeYR8WDf7p86gw$yf0s5YZ7VZvWIUpUYXcFgjJuUjU3b+HRjR7uOA6usHc";

/**
 * Accesos de prueba por perfil (docs/ACCESOS_DEMO.md). Solo existen cuando el
 * servidor declara ACCESOS_DEMO=true Y una clave compartida ACCESOS_DEMO_CLAVE
 * de al menos 12 caracteres. Sin ambas, los usuarios de prueba (usuario.es_demo)
 * son inertes. Ya no hay clave embebida en el código (pentest SAST-24): si se
 * pide ACCESOS_DEMO=true sin clave válida, quedan apagados y se avisa en el log.
 * La clave solo se muestra en la pantalla de ingreso con ACCESOS_DEMO_MOSTRAR_CLAVE=true.
 */
export const LARGO_MINIMO_CLAVE_DEMO = 12;
let avisoClaveDemo = false;

export function accesosDemo(): { habilitado: boolean; clave: string; mostrarClave: boolean } {
  const pedido = process.env.ACCESOS_DEMO === "true";
  const clave = process.env.ACCESOS_DEMO_CLAVE ?? "";
  const habilitado = pedido && clave.length >= LARGO_MINIMO_CLAVE_DEMO;
  if (pedido && !habilitado && !avisoClaveDemo) {
    avisoClaveDemo = true;
    new Logger("AccesosDemo").warn(
      `ACCESOS_DEMO=true sin ACCESOS_DEMO_CLAVE de al menos ${LARGO_MINIMO_CLAVE_DEMO} caracteres: los accesos de prueba quedan apagados.`,
    );
  }
  return {
    habilitado,
    clave: habilitado ? clave : "",
    mostrarClave: habilitado && process.env.ACCESOS_DEMO_MOSTRAR_CLAVE === "true",
  };
}

/** Comparación en tiempo constante (sobre SHA-256, para igualar longitudes). */
function mismaClave(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export interface AccesoDemo {
  username: string;
  nombre: string;
  cargo: string | null;
  rol: string;
  rolNombre: string;
  unidad: string | null;
  unidadNombre: string | null;
  unidadTipo: string | null;
  /** Departamento (o unidad de apoyo) del que cuelga la unidad; null = sin unidad. */
  grupo: string | null;
  grupoNombre: string | null;
}

/**
 * Único mensaje para cualquier ingreso rechazado antes de validar la
 * contraseña: usuario inexistente, contraseña errónea, cuenta bloqueada por
 * intentos o sin contraseña. Así la respuesta no revela si el usuario existe.
 */
export const MENSAJE_INGRESO_FALLIDO =
  "Usuario o contraseña incorrectos. Tras varios intentos fallidos la cuenta se bloquea unos minutos.";

/** Cuenta del dominio con la contraseña correcta, pero fuera del grupo de acceso del LIMS. */
export const MENSAJE_SIN_ACCESO =
  "Su cuenta no tiene acceso al LIMS. Pida a TI que la agregue al grupo de usuarios del LIMS.";

/** Ningún controlador de dominio respondió (o la configuración del servidor no sirve). */
export const MENSAJE_DIRECTORIO_NO_DISPONIBLE =
  "No se pudo validar su cuenta con el directorio del dominio. Intente en unos minutos; si persiste, avise a TI.";

/** Persona que entró pero aún no tiene roles vigentes. */
export const MENSAJE_SIN_PERFIL =
  "Su cuenta aún no tiene un perfil asignado; el administrador del LIMS debe asignárselo.";

/** Texto de la bitácora para cada rechazo del directorio. */
const MOTIVO_DIRECTORIO: Record<MotivoRechazo, string> = {
  "no-encontrado": "Directorio: la cuenta no existe o no está en el grupo de acceso",
  clave: "Directorio: contraseña incorrecta",
  deshabilitada: "Directorio: cuenta deshabilitada en el dominio",
  "sin-grupo": "Directorio: la cuenta no pertenece al grupo de acceso del LIMS",
  "no-disponible": "Directorio no disponible",
  configuracion: "Directorio mal configurado en el servidor",
};

/** Origen de la ficha: creada en el LIMS o desde el directorio. */
export type OrigenUsuario = "LOCAL" | "AD";

type Traza = { usuario: { id: string; tenantId: string } | null; motivo: string | null; nota?: string | null };

@Injectable()
export class AuthService {
  // En módulo real se inyecta PrismaService; aquí instanciamos para simplicidad
  private prisma = new PrismaClient();

  // AlcanceService (AlcanceModule @Global) calcula unidades visibles y perfil.
  constructor(
    private readonly jwt: JwtService,
    private readonly alcance: AlcanceService,
    private readonly directorio: DirectorioService,
  ) {}

  private readonly logger = new Logger(AuthService.name);
  private readonly topeFallidos = new TopeFallidos();

  /** Escribe el evento en la bitácora. Nunca impide ni demora el ingreso. */
  private async registrarIngreso(
    evento: EventoIngreso,
    username: string,
    usuario: { id: string; tenantId: string } | null,
    motivo: string | null,
    origen?: OrigenIngreso,
  ): Promise<void> {
    try {
      if (evento === "ingreso-fallido" && !this.topeFallidos.permite(ipAdmisible(origen?.ip))) return;
      const tenantId = usuario?.tenantId ?? (await this.prisma.tenant.findFirst({ select: { id: true } }))?.id;
      if (!tenantId) return;
      await this.prisma.auditLog.create({ data: { tenantId, ...filaIngreso({ evento, username, usuarioId: usuario?.id, motivo, origen }) } });
    } catch (e) {
      this.logger.error(`No se pudo registrar «${evento}» en la bitácora: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Suma un intento fallido; si con él la cuenta queda bloqueada, lo deja en la bitácora. */
  private async sumarFallo(usuario: { id: string; tenantId: string; username: string }, origen?: OrigenIngreso) {
    const { intentosFallidos } = await this.prisma.usuario.update({
      where: { id: usuario.id },
      // `updatedAt` marca el instante del último fallo: sobre él se calcula
      // la ventana de bloqueo temporal en el siguiente intento.
      data: { intentosFallidos: { increment: 1 }, updatedAt: new Date() },
      select: { intentosFallidos: true },
    });
    if (intentosFallidos >= MAX_INTENTOS_FALLIDOS)
      void this.registrarIngreso("bloqueo-intentos", usuario.username, usuario, `Cuenta bloqueada por ${intentosFallidos} intentos fallidos`, origen);
  }

  /** Ingreso con su registro en la bitácora (correcto o fallido, con la IP). */
  async login(username: string, password: string, totp?: string, origen?: OrigenIngreso) {
    const traza: Traza = { usuario: null, motivo: null, nota: null };
    try {
      const sesion = await this.autenticar(username, password, totp, traza, origen);
      void this.registrarIngreso("ingreso", username, traza.usuario, traza.nota ?? null, origen);
      return sesion;
    } catch (e) {
      // Contraseña correcta a la espera del código 2FA: aún no es un fallo.
      if (traza.motivo) void this.registrarIngreso("ingreso-fallido", username, traza.usuario, traza.motivo, origen);
      throw e;
    }
  }

  private async autenticar(
    username: string,
    password: string,
    totp: string | undefined,
    traza: Traza,
    origen?: OrigenIngreso,
  ) {
    traza.motivo = "Usuario inexistente o inactivo";
    const ldapEnabled = directorioHabilitado();
    const usuario = await this.prisma.usuario.findFirst({
      where: {
        username,
        deletedAt: null,
        estado: "activo",
        // Un usuario plantilla (perfil de ejemplo para copiar accesos) nunca
        // entra: además de no tener contraseña ni estado 'activo' (restricción
        // usuario_plantilla_sin_ingreso), se excluye aquí de forma explícita.
        esPlantilla: false,
      },
    });

    // Con el directorio encendido, toda cuenta que no sea LOCAL se valida contra
    // el Active Directory. Las cuentas locales (la de emergencia, p. ej. admin)
    // siguen entrando con su contraseña del LIMS aunque el directorio no responda.
    if (ldapEnabled && (!usuario || origenDe(usuario) === "AD")) {
      return this.autenticarDirectorio(username, password, totp, traza, origen);
    }

    if (!usuario) {
      // El usuario no existe: se realiza igualmente una verificación argon2
      // contra un hash señuelo para que el tiempo de respuesta sea equivalente
      // al de una cuenta real con contraseña incorrecta (evita enumeración por
      // temporización). El resultado se descarta.
      await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
      throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
    }

    traza.usuario = { id: usuario.id, tenantId: usuario.tenantId };
    traza.motivo = "Contraseña incorrecta";

    // Cuenta del directorio con el ingreso por directorio apagado: no tiene
    // contraseña en el LIMS y no puede usar ninguna (ni el atajo de desarrollo).
    if (origenDe(usuario) === "AD") {
      await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
      traza.motivo = "Cuenta del directorio con el ingreso por directorio desactivado";
      throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
    }

    await this.rechazarSiBloqueada(usuario, password, traza);

    // Verificación de credenciales:
    //  - Si el usuario tiene passwordHash local -> SIEMPRE se valida con argon2
    //    (esto cubre al admin y a usuarios locales, tanto en pre-prod como prod).
    //  - Las cuentas del directorio (origen AD) se validan en autenticarDirectorio.
    //  - Solo en desarrollo sin hash se admite el atajo password="demo".
    const demo = accesosDemo();
    if (!usuario.passwordHash && demo.habilitado && (await this.esUsuarioDemo(usuario.id))) {
      // Usuario de prueba: sin contraseña propia, entra con la clave compartida
      // del servidor. Fuera de un entorno con ACCESOS_DEMO esta rama no existe.
      if (!mismaClave(password, demo.clave)) {
        await this.sumarFallo(usuario, origen);
        throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
      }
    } else if (usuario.passwordHash) {
      const valid = await argon2.verify(usuario.passwordHash, password);
      if (!valid) {
        await this.sumarFallo(usuario, origen);
        throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
      }
    } else if (ldapEnabled) {
      // Cuenta local sin contraseña con el directorio encendido: no tiene con qué entrar.
      traza.motivo = "Cuenta local sin contraseña";
      throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
    } else if (process.env.NODE_ENV !== "production") {
      if (password !== "demo") throw new UnauthorizedException('En desarrollo: use la contraseña "demo"');
    } else {
      throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
    }

    return this.completarIngreso(usuario, totp, traza);
  }

  /**
   * Bloqueo temporal por fuerza bruta: si se superó el umbral de intentos
   * fallidos y aún estamos dentro de la ventana de bloqueo, se rechaza sin
   * evaluar la contraseña. Pasada la ventana, se permite reintentar.
   */
  private async rechazarSiBloqueada(
    usuario: { intentosFallidos: number; updatedAt: Date | null },
    password: string,
    traza: Traza,
  ): Promise<void> {
    if (usuario.intentosFallidos >= MAX_INTENTOS_FALLIDOS) {
      const ultimoIntento = usuario.updatedAt?.getTime() ?? 0;
      if (Date.now() - ultimoIntento < LOCK_MS) {
        // Mismo mensaje y mismo tiempo que una contraseña incorrecta: un aviso
        // propio de «cuenta bloqueada» confirmaba a un atacante que el usuario
        // existe (hallazgo S8 de las pruebas de seguridad del 24-11-2026).
        await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
        traza.motivo = "Cuenta bloqueada por intentos fallidos";
        throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
      }
    }
  }

  /**
   * Ingreso con la cuenta del Active Directory (LDAP_ENABLED=true). El
   * directorio valida la contraseña y la pertenencia al grupo de acceso; el LIMS
   * crea o actualiza la ficha (sin roles la primera vez) y, para el grupo de
   * administradores, asegura el rol ADMIN. La contraseña no se guarda.
   */
  private async autenticarDirectorio(
    escrito: string,
    password: string,
    totp: string | undefined,
    traza: Traza,
    origen?: OrigenIngreso,
  ) {
    const cfg = leerConfigDirectorio();
    const username = normalizarUsuario(escrito, cfg.atributoUsuario);
    const existente = username
      ? await this.prisma.usuario.findFirst({ where: { username, deletedAt: null } })
      : null;

    if (existente) {
      traza.usuario = { id: existente.id, tenantId: existente.tenantId };
      // Un usuario plantilla no es una persona: aunque el dominio tuviera una
      // cuenta con ese nombre, no entra (ni se convierte en ficha del dominio).
      if (esCuentaPlantilla(existente)) {
        await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
        traza.motivo = "Usuario plantilla: no inicia sesión";
        throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
      }
      // Una cuenta local (p. ej. desactivada) no se convierte en cuenta del directorio.
      if (origenDe(existente) !== "AD") {
        await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
        traza.motivo = "Cuenta local inactiva";
        throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
      }
      await this.rechazarSiBloqueada(existente, password, traza);
    }

    const r = await this.directorio.autenticar(username, password);
    if (!r.ok) {
      traza.motivo = r.detalle && (r.motivo === "no-disponible" || r.motivo === "configuracion")
        ? `${MOTIVO_DIRECTORIO[r.motivo]}: ${r.detalle}`.slice(0, 500)
        : MOTIVO_DIRECTORIO[r.motivo];
      if (r.motivo === "sin-grupo") throw new UnauthorizedException(MENSAJE_SIN_ACCESO);
      if (r.motivo === "no-disponible" || r.motivo === "configuracion")
        throw new ServiceUnavailableException(MENSAJE_DIRECTORIO_NO_DISPONIBLE);
      if (existente) await this.sumarFallo(existente, origen);
      throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
    }

    if (existente && existente.estado !== "activo") {
      // El dominio la acepta, pero el administrador del LIMS la desactivó o bloqueó.
      traza.motivo = `Cuenta ${existente.estado} en el LIMS`;
      throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
    }

    const p = r.persona;
    const notas: string[] = [];
    const tenantId =
      existente?.tenantId ??
      ((await this.prisma.tenant.findFirst({ where: { codigo: "IDIC" }, select: { id: true } })) ??
        (await this.prisma.tenant.findFirst({ select: { id: true } })))?.id;
    if (!tenantId) {
      traza.motivo = "No hay tenant en la base";
      throw new ServiceUnavailableException(MENSAJE_DIRECTORIO_NO_DISPONIBLE);
    }
    // El correo es único por tenant: si ya lo usa otra ficha, no se copia.
    let email = p.email;
    if (email) {
      const otro = await this.prisma.usuario.findFirst({
        where: { tenantId, email, ...(existente ? { NOT: { id: existente.id } } : {}) },
        select: { id: true },
      });
      if (otro) {
        this.logger.warn(`El correo de ${p.usuario} en el directorio ya pertenece a otra ficha del LIMS: no se copia.`);
        email = existente?.email ?? null;
      }
    }
    const datos = { nombreCompleto: p.nombre, email, cargo: p.cargo, departamento: p.departamento };

    const usuario = existente
      ? await this.prisma.usuario.update({ where: { id: existente.id }, data: { ...datos, updatedAt: new Date() } })
      : await this.prisma.usuario.create({
          data: {
            tenantId,
            username: p.usuario,
            ...datos,
            origen: "AD",
            passwordHash: null,
            estado: "activo",
            debeCambiarPassword: false,
          },
        });
    if (!existente) notas.push("Directorio: primera vez, ficha creada sin perfil");
    traza.usuario = { id: usuario.id, tenantId: usuario.tenantId };

    const cambioAdmin = await this.sincronizarAdmin(usuario.id, usuario.tenantId, r.esAdmin);
    if (cambioAdmin) notas.push(cambioAdmin);
    traza.nota = notas.length ? notas.join(" · ") : null;
    traza.motivo = null;

    return this.completarIngreso(usuario, totp, traza);
  }

  /**
   * Rol ADMIN de los miembros del grupo de administradores del directorio. Se
   * asegura en cada ingreso y se quita al salir del grupo, pero SOLO la
   * asignación que puso el directorio (usuario_rol.origen = 'AD'): una que dio a
   * mano el administrador del LIMS no se toca. ADMIN es un rol global: igual que
   * las asignaciones existentes, va sin unidad.
   */
  async sincronizarAdmin(usuarioId: string, tenantId: string, esAdmin: boolean): Promise<string | null> {
    const rol = await this.prisma.rol.findFirst({ where: { tenantId, codigo: "ADMIN" }, select: { id: true } });
    if (!rol) {
      if (esAdmin) this.logger.error("No existe el rol ADMIN: no se pudo dar el rol al grupo de administradores del directorio.");
      return null;
    }
    const actual = await this.prisma.usuarioRol.findFirst({ where: { usuarioId, rolId: rol.id, unidadId: null } });
    const ahora = new Date();
    if (esAdmin) {
      if (!actual) {
        await this.prisma.usuarioRol.create({ data: { usuarioId, rolId: rol.id, unidadId: null, origen: "AD" } });
        return "Directorio: rol ADMIN asignado (grupo de administradores)";
      }
      if (actual.vigenteHasta && actual.vigenteHasta <= ahora) {
        await this.prisma.usuarioRol.update({ where: { id: actual.id }, data: { vigenteHasta: null, origen: "AD" } });
        return "Directorio: rol ADMIN reactivado (grupo de administradores)";
      }
      return null;
    }
    if (actual && actual.origen === "AD") {
      await this.prisma.usuarioRol.delete({ where: { id: actual.id } });
      // Las sesiones abiertas con ADMIN dejan de renovarse.
      await this.prisma.usuario.update({ where: { id: usuarioId }, data: { tokenVersion: { increment: 1 } } });
      return "Directorio: rol ADMIN retirado (ya no está en el grupo de administradores)";
    }
    return null;
  }

  /** Segundo factor, marca del ingreso y emisión de la sesión (local y directorio). */
  private async completarIngreso(
    usuario: Parameters<AuthService["emitirSesion"]>[0] & { totpActivo: boolean; totpSecret: string | null },
    totp: string | undefined,
    traza: Traza,
  ) {
    // Última barrera antes de emitir tokens: un usuario plantilla nunca recibe sesión.
    if (esCuentaPlantilla(usuario as { esPlantilla?: boolean; estado?: string })) {
      traza.motivo = "Usuario plantilla: no inicia sesión";
      throw new UnauthorizedException(MENSAJE_INGRESO_FALLIDO);
    }
    // Segundo factor (TOTP). Solo se exige a usuarios con 2FA activo, por lo que
    // el flujo de quienes no lo tienen (p. ej. el admin actual) no cambia.
    if (usuario.totpActivo) {
      if (!usuario.totpSecret) {
        // Estado inconsistente: activo pero sin secreto. No se puede validar.
        throw new UnauthorizedException("2FA mal configurado; contacte al administrador");
      }
      const secreto = await this.secretoTotp(usuario.id, usuario.totpSecret);
      if (!totp || !(await this.codigoTotpValido(usuario.id, totp, secreto))) {
        // Contraseña correcta pero falta/ falla el segundo factor: el cliente
        // debe reintentar el login incluyendo el campo `totp`.
        traza.motivo = totp ? "Código de verificación (2FA) incorrecto" : null;
        throw new UnauthorizedException({
          statusCode: 401,
          requiere2fa: true,
          message: "Se requiere el código de verificación (2FA)",
        });
      }
    }

    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: {
        ultimoLoginAt: new Date(),
        intentosFallidos: 0,
      },
    });

    return this.emitirSesion(usuario);
  }

  /**
   * JWT de acceso + refresh y datos del usuario. Lo usan el login y el cambio de
   * contraseña (que re-emite la sesión ya sin la marca de cambio pendiente).
   */
  private async emitirSesion(usuario: {
    id: string;
    username: string;
    tenantId: string;
    nombreCompleto: string;
    email: string | null;
    grado: string | null;
    cargo: string | null;
    tokenVersion?: number | null;
    debeCambiarPassword?: boolean | null;
  }, perfilUnidad: string | null = null) {
    // Cargar roles y permisos efectivos del usuario para el RBAC (del perfil de
    // esta sesión, si eligió uno: F028, el perfil viaja en el token y no en la BD).
    const { roles, permisos, soloPuntual, unidades, unidadGlobal, perfil, perfilActivo } = await this.rolesYPermisos(
      usuario.id,
      usuario.tenantId,
      perfilUnidad,
    );
    const cambioClave = usuario.debeCambiarPassword === true;
    const alta2fa = await this.pendienteAlta2fa(usuario.id, usuario.tenantId, roles);

    const payload = {
      sub: usuario.id,
      username: usuario.username,
      tenantId: usuario.tenantId,
      roles,
      permisos,
      // Permisos que vienen solo de un permiso puntual: JwtStrategy los quita en vivo si se cierran.
      ...(soloPuntual.length ? { pp: soloPuntual } : {}),
      // Alcance por laboratorio: los ids de unidad a los que el usuario está
      // acotado. Si `unidadGlobal` es true (rol global o transversal) ve todo.
      unidades,
      unidadGlobal,
      // Perfil de bandeja (DIRECTOR, JEFE_DEPTO, ..., ANALISTA, ADMIN, LECTOR).
      perfil,
      // Perfil activo de esta sesión (jefaturas duales). Solo existe en el token:
      // otro ingreso del mismo usuario no lo ve y vuelve a preguntar.
      ...(perfilActivo ? { pu: perfilActivo } : {}),
      // Contraseña temporal: hasta cambiarla, PermisoGuard solo deja usar las
      // rutas de cambio de contraseña (@PermiteCambioClavePendiente).
      ...(cambioClave ? { cambioClave: true } : {}),
      // 2FA obligatorio sin activar (SAST-36): solo puede activarlo.
      ...(alta2fa ? { alta2fa: true } : {}),
      // Versión de token: se incrementa en cada logout. El refresh token solo
      // renueva si su `tv` coincide con el actual del usuario (invalida sesiones
      // tras logout sin necesidad de blacklist en Redis).
      tv: usuario.tokenVersion ?? 0,
    };

    const accessToken = this.jwt.sign(payload);
    // El refresh token se marca con `type: "refresh"`: JwtStrategy lo rechaza
    // como Bearer de API (solo sirve en /auth/refresh), de modo que este token
    // de larga duración (7d) no otorgue acceso completo a la API.
    const refreshToken = this.jwt.sign(
      { ...payload, type: "refresh" },
      { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? "7d" },
    );

    return {
      accessToken,
      refreshToken,
      // La pantalla de ingreso pide el cambio antes de entrar al sistema.
      debeCambiarPassword: cambioClave,
      // La pantalla lleva a activar el 2FA antes de entrar al sistema (SAST-36).
      ...(alta2fa ? { requiereAlta2fa: true } : {}),
      // Sin roles vigentes: la pantalla de ingreso avisa que falta el perfil.
      sinPerfil: roles.length === 0,
      ...(roles.length === 0 ? { mensajeSinPerfil: MENSAJE_SIN_PERFIL } : {}),
      user: {
        id: usuario.id,
        username: usuario.username,
        nombreCompleto: usuario.nombreCompleto,
        email: usuario.email,
        grado: usuario.grado,
        cargo: usuario.cargo,
      },
    };
  }

  /**
   * Cambio de contraseña por el propio usuario (Mi perfil y primer ingreso).
   * Exige la contraseña actual y las reglas mínimas (auth/clave.ts). Quita la
   * marca de cambio obligatorio, invalida los refresh tokens anteriores
   * (tokenVersion++) y devuelve una sesión nueva.
   */
  async cambiarPassword(usuarioId: string, actual: string, nueva: string, perfilUnidad: string | null = null) {
    const usuario = await this.prisma.usuario.findFirst({ where: { id: usuarioId, deletedAt: null, estado: "activo" } });
    if (!usuario) throw new UnauthorizedException();
    if (origenDe(usuario) === "AD") {
      throw new BadRequestException(
        "Su contraseña es la del dominio: cámbiela como en cualquier otro sistema del IDIC, no en el LIMS.",
      );
    }
    if (!usuario.passwordHash) {
      if (await this.esUsuarioDemo(usuario.id)) {
        throw new BadRequestException("Los usuarios de prueba comparten una contraseña fija y no pueden cambiarla.");
      }
      throw new BadRequestException(
        "Su cuenta no tiene contraseña en el LIMS: pida al administrador que le asigne una.",
      );
    }
    if (!(await argon2.verify(usuario.passwordHash, actual))) {
      await this.sumarFallo(usuario);
      throw new BadRequestException("La contraseña actual no es correcta.");
    }
    const errores = erroresNuevaClave(nueva, { actual, username: usuario.username });
    if (errores.length) throw new BadRequestException({ statusCode: 400, message: errores.join(" "), errores });

    const actualizado = await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: {
        passwordHash: await argon2.hash(nueva),
        debeCambiarPassword: false,
        passwordCambiadaAt: new Date(),
        intentosFallidos: 0,
        tokenVersion: { increment: 1 },
        updatedAt: new Date(),
      },
    });
    return { ok: true, mensaje: "Contraseña actualizada.", ...(await this.emitirSesion(actualizado, perfilUnidad)) };
  }

  /**
   * Perfiles que puede elegir una persona con varias jefaturas o roles en unidades
   * distintas (R1), y el que tiene activo. Con menos de dos, no se ofrece selector.
   */
  async perfiles(usuarioId: string, tenantId?: string, activo: string | null = null) {
    const [arbol, asignaciones, jefaturas] = await Promise.all([
      this.alcance.arbol(tenantId),
      this.alcance.asignacionesDe(usuarioId),
      this.alcance.jefaturasDe(usuarioId),
    ]);
    const ahora = new Date();
    const opciones = opcionesPerfil(
      asignaciones.filter((a) => esVigente(a, ahora)).map((a) => ({ unidadId: a.unidadId, rolCodigo: a.rolCodigo, rolNombre: a.rolNombre })),
      jefaturas,
      (id) => arbol.porId.get(id) ?? null,
    );
    return { opciones: hayVariosPerfiles(opciones) ? opciones : [], activo: opciones.some((o) => o.unidadId === activo) ? activo : null };
  }

  /** Elige el perfil activo de esta sesión (o null = todos) y devuelve una sesión nueva con sus permisos. */
  async elegirPerfil(usuarioId: string, tenantId: string | undefined, unidadId: string | null) {
    const { opciones } = await this.perfiles(usuarioId, tenantId);
    if (unidadId && !opciones.some((o) => o.unidadId === unidadId))
      throw new BadRequestException("Ese perfil no corresponde a sus jefaturas o roles vigentes.");
    // F028: el perfil se guarda solo en el token de esta sesión (claim `pu`), no por
    // usuario: elegirlo aquí no cambia el de otros ingresos del mismo usuario.
    const usuario = await this.prisma.usuario.findFirst({ where: { id: usuarioId, deletedAt: null, estado: "activo" } });
    if (!usuario) throw new UnauthorizedException();
    return { ok: true, perfil: unidadId, ...(await this.emitirSesion(usuario, unidadId)) };
  }

  /** ¿Es un usuario de prueba? Tolera bases sin align_accesos_demo.sql. */
  private async esUsuarioDemo(usuarioId: string): Promise<boolean> {
    try {
      const filas = await this.prisma.$queryRaw<Array<{ es_demo: boolean }>>`
        SELECT es_demo FROM usuario WHERE id = ${usuarioId}::uuid`;
      return filas[0]?.es_demo === true;
    } catch {
      return false;
    }
  }

  /**
   * Lista pública de accesos de prueba para la pantalla de ingreso. Vacía y
   * `habilitado: false` cuando el servidor no los tiene activados. La clave solo
   * se devuelve si además se pidió expresamente mostrarla.
   */
  async accesosDemo(): Promise<{ habilitado: boolean; clave?: string; usuarios: AccesoDemo[] }> {
    const cfg = accesosDemo();
    if (!cfg.habilitado) return { habilitado: false, usuarios: [] };
    let usuarios: AccesoDemo[] = [];
    try {
      usuarios = await this.prisma.$queryRaw<AccesoDemo[]>`
        WITH RECURSIVE sube AS (
          SELECT u.id AS origen, u.id, u.padre_id, u.codigo, u.nombre, u.tipo, 0 AS nivel
            FROM unidad u
          UNION ALL
          SELECT s.origen, p.id, p.padre_id, p.codigo, p.nombre, p.tipo, s.nivel + 1
            FROM sube s JOIN unidad p ON p.id = s.padre_id
           WHERE s.nivel < 8
        ), grupo AS (
          -- El grupo es el ancestro de tipo DEPARTAMENTO o APOYO (o la propia unidad).
          SELECT DISTINCT ON (origen) origen, codigo, nombre
            FROM sube
           WHERE tipo IN ('DEPARTAMENTO', 'APOYO', 'DIRECCION')
           ORDER BY origen, (tipo = 'DIRECCION'), nivel
        )
        SELECT us.username::text       AS username,
               us.nombre_completo      AS nombre,
               us.cargo                AS cargo,
               r.codigo                AS rol,
               r.nombre                AS "rolNombre",
               un.codigo               AS unidad,
               un.nombre               AS "unidadNombre",
               un.tipo                 AS "unidadTipo",
               g.codigo                AS grupo,
               g.nombre                AS "grupoNombre"
          FROM usuario us
          JOIN usuario_rol ur ON ur.usuario_id = us.id
          JOIN rol r          ON r.id = ur.rol_id
          LEFT JOIN unidad un ON un.id = ur.unidad_id
          LEFT JOIN grupo g   ON g.origen = un.id
         WHERE us.es_demo AND us.deleted_at IS NULL AND us.estado = 'activo'
           -- Solo lo que sirve para entrar hoy (misma regla que rolesYPermisos):
           -- asignación vigente, rol del esquema y unidad activa (o sin unidad).
           AND COALESCE(ur.vigente_desde, now()) <= now()
           AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
           AND r.activo
           AND (un.id IS NULL OR un.activa)
         ORDER BY g.codigo NULLS FIRST, un.codigo NULLS FIRST, r.orden NULLS LAST, us.username`;
    } catch {
      usuarios = [];
    }
    return { habilitado: true, ...(cfg.mostrarClave ? { clave: cfg.clave } : {}), usuarios };
  }

  /**
   * Roles (códigos), permisos y alcance por unidad del usuario, para el JWT.
   * Solo cuentan las asignaciones VIGENTES (vigente_desde/hasta). El alcance lo
   * calcula AlcanceService con la misma regla que se aplica en vivo en /ot:
   *   · unidades     = unidades VISIBLES (unidad, o unidad + descendencia para
   *                    roles DESCENDENCIA y jefaturas). Vacío si unidadGlobal.
   *   · unidadGlobal = rol GLOBAL (SUPERADMIN/ADMIN/DIRECTOR/... ) o asignación
   *                    legada sin unidad.
   */
  async rolesYPermisos(
    usuarioId: string,
    tenantId?: string,
    perfilUnidad: string | null = null,
  ): Promise<{
    roles: string[];
    permisos: string[];
    /** Permisos que tiene SOLO por un permiso puntual (claim `pp`, ver permisos-puntuales.ts). */
    soloPuntual: string[];
    unidades: string[];
    unidadGlobal: boolean;
    perfil: string;
    perfilActivo: string | null;
  }> {
    const ctx = await this.alcance.contexto(usuarioId, tenantId, [], perfilUnidad);
    const perfilActivo = ctx.perfilActivo ?? null;
    const vigentes = ctx.asignacionesVigentes;
    const roles = [...new Set(vigentes.map((a) => a.rolCodigo))];
    const rolIds = [...new Set(vigentes.map((a) => a.rolId))];
    // Permisos puntuales (usuario_permiso): + CONCEDER − NEGAR sin unidad.
    const puntuales = ctx.puntuales ?? [];
    if (rolIds.length === 0) {
      // Sin roles: solo los permisos puntuales que tenga. Se mantiene unidadGlobal=true como antes para
      // no alterar el comportamiento de tokens sin RBAC (no tiene permisos igual).
      return {
        roles,
        permisos: permisosEfectivos([], puntuales),
        soloPuntual: soloPorPuntual([], puntuales),
        unidades: ctx.unidadIds,
        unidadGlobal: ctx.esGlobal || ctx.unidadIds.length === 0,
        perfil: ctx.perfil,
        perfilActivo,
      };
    }
    const rp = await this.prisma.rolPermiso.findMany({
      where: { rolId: { in: rolIds } },
      include: { permiso: true },
    });
    const deRoles = [...new Set(rp.map((x) => x.permiso.codigo))];
    return {
      roles,
      permisos: permisosEfectivos(deRoles, puntuales),
      soloPuntual: soloPorPuntual(deRoles, puntuales),
      unidades: ctx.esGlobal ? [] : ctx.unidadIds,
      unidadGlobal: ctx.esGlobal,
      perfil: ctx.perfil,
      perfilActivo,
    };
  }

  async refresh(refreshToken: string) {
    try {
      const payload = this.jwt.verify(refreshToken);
      // Solo un token de tipo refresh puede renovar. Impide encadenar access
      // tokens indefinidamente para mintear nuevos access tokens.
      if (payload.type !== "refresh") {
        throw new UnauthorizedException("Refresh token inválido");
      }
      // Invalidación por logout: si el usuario cerró sesión (tokenVersion++),
      // los refresh tokens previos dejan de renovar. Cierra la ventana de 7d.
      const usuario = await this.prisma.usuario.findFirst({
        where: { id: payload.sub, deletedAt: null, estado: "activo", esPlantilla: false },
        select: { tokenVersion: true, debeCambiarPassword: true },
      });
      if (!usuario || (usuario.tokenVersion ?? 0) !== (payload.tv ?? 0)) {
        throw new UnauthorizedException("Refresh token inválido");
      }
      // F028: el perfil activo de la sesión se conserva al renovar (claim `pu`).
      const { roles, permisos, soloPuntual, unidades, unidadGlobal, perfil, perfilActivo } = await this.rolesYPermisos(
        payload.sub,
        payload.tenantId,
        typeof payload.pu === "string" ? payload.pu : null,
      );
      const accessToken = this.jwt.sign({
        sub: payload.sub,
        username: payload.username,
        tenantId: payload.tenantId,
        roles,
        permisos,
        ...(soloPuntual.length ? { pp: soloPuntual } : {}),
        unidades,
        unidadGlobal,
        perfil,
        ...(perfilActivo ? { pu: perfilActivo } : {}),
        ...(usuario.debeCambiarPassword ? { cambioClave: true } : {}),
        ...((await this.pendienteAlta2fa(payload.sub, payload.tenantId, roles)) ? { alta2fa: true } : {}),
        tv: usuario.tokenVersion ?? 0,
      });
      return { accessToken };
    } catch {
      throw new UnauthorizedException("Refresh token inválido");
    }
  }

  /**
   * Secreto TOTP en claro (SAST-36). Uno antiguo guardado en claro se vuelve a
   * guardar cifrado si hay clave. Si no se puede descifrar, el 2FA queda
   * inutilizable y se responde como «mal configurado» (no se deja pasar).
   */
  private async secretoTotp(usuarioId: string, guardado: string): Promise<string> {
    try {
      const { texto, migrar } = leerSecreto(guardado);
      if (migrar) await this.prisma.usuario.update({ where: { id: usuarioId }, data: { totpSecret: migrar } });
      return texto ?? "";
    } catch (e) {
      this.logger.error(`Secreto 2FA ilegible (${usuarioId}): ${e instanceof Error ? e.message : String(e)}`);
      throw new UnauthorizedException("2FA mal configurado; contacte al administrador");
    }
  }

  /**
   * Código TOTP válido Y no usado antes (SAST-36, pasada 2): además de la
   * verificación de otplib, consume el paso de tiempo del código con un UPDATE
   * condicional, de modo que dos peticiones simultáneas con el mismo código no
   * pasan las dos. Base sin la columna totp_ultimo_paso (instalación sin
   * align_seguridad_0912.sql): se acepta el código y se avisa en el log.
   */
  private async codigoTotpValido(usuarioId: string, codigo: string, secreto: string): Promise<boolean> {
    const delta = authenticator.checkDelta(String(codigo), secreto);
    if (delta === null || delta === undefined) return false;
    const paso = pasoTotp(delta);
    try {
      const n = await this.prisma.$executeRawUnsafe(
        `UPDATE usuario SET totp_ultimo_paso = $2
          WHERE id = $1::uuid AND (totp_ultimo_paso IS NULL OR totp_ultimo_paso < $2)`,
        usuarioId,
        paso,
      );
      if (n !== 1) this.logger.warn(`Código 2FA reutilizado rechazado (${usuarioId})`);
      return n === 1;
    } catch (e) {
      this.logger.warn(`No se pudo registrar el uso del código 2FA (¿falta usuario.totp_ultimo_paso?): ${e instanceof Error ? e.message : String(e)}`);
      return true;
    }
  }

  /** ¿Administrador que debe activar el 2FA obligatorio antes de seguir? (SAST-36) */
  private async pendienteAlta2fa(usuarioId: string, tenantId: string, roles: string[]): Promise<boolean> {
    if (!roles.some((r) => ROLES_2FA_OBLIGATORIO.includes(r))) return false;
    try {
      const filas = await this.prisma.$queryRawUnsafe<{ valor: string | null; activo: boolean }[]>(
        `SELECT valor, activo FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = $2 AND codigo = $3`,
        tenantId,
        PARAMETRO_2FA.categoria,
        PARAMETRO_2FA.codigo,
      );
      if (!dosFactoresObligatorio(filas?.[0])) return false;
      const u = await this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: { totpActivo: true } });
      return exigeAlta2fa({ obligatorio: true, roles, totpActivo: u?.totpActivo === true });
    } catch {
      // Base sin la tabla de parámetros (instalación incompleta): no se exige.
      return false;
    }
  }

  /** Minutos de inactividad hasta el cierre de sesión (Parámetros › Sesión, §4.7.6). */
  async configSesion(tenantId: string) {
    const [fila] = await this.prisma
      .$queryRawUnsafe<{ valor: string | null; activo: boolean }[]>(
        `SELECT valor, activo FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = 'sesion' AND codigo = 'inactividad_minutos'`,
        tenantId,
      )
      .catch(() => []);
    return { inactividadMinutos: minutosInactividad(fila) };
  }

  async getUserDetails(usuarioId: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: {
        id: true,
        username: true,
        email: true,
        nombreCompleto: true,
        grado: true,
        cargo: true,
        estado: true,
        // Nunca se expone `totpSecret`; solo el estado del segundo factor.
        totpActivo: true,
        debeCambiarPassword: true,
        passwordCambiadaAt: true,
        origen: true,
        usuarioRoles: {
          include: { rol: true },
        },
      },
    });
    if (!usuario) throw new UnauthorizedException();
    return usuario;
  }

  // ─── 2FA · TOTP ───────────────────────────────────────────────────────────

  /** Estado del segundo factor del usuario autenticado. */
  async estado2fa(usuarioId: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { totpActivo: true },
    });
    if (!usuario) throw new UnauthorizedException();
    return { activo: usuario.totpActivo };
  }

  /**
   * Genera (o regenera) un secreto TOTP para el usuario y lo persiste SIN
   * activarlo todavía. Devuelve el `otpauthUrl` y un QR en dataURL listo para
   * escanear con Google Authenticator / Aegis / Authy. El secreto no vuelve a
   * exponerse una vez activado el 2FA.
   */
  async setup2fa(usuarioId: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { id: true, username: true, totpActivo: true },
    });
    if (!usuario) throw new UnauthorizedException();
    if (usuario.totpActivo) {
      throw new BadRequestException("El 2FA ya está activo; desactívelo antes de regenerarlo");
    }

    // SAST-36: el secreto se guarda cifrado; sin clave de cifrado no se activa.
    if (!hayClaveCifrado()) {
      throw new BadRequestException(new ClaveCifradoAusente().message + " Pida al administrador del servidor que la defina para poder activar el 2FA.");
    }
    const secret = authenticator.generateSecret();
    const otpauthUrl = authenticator.keyuri(usuario.username, TOTP_ISSUER, secret);
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl);

    // Se guarda el secreto pero totpActivo sigue en false hasta confirmar código.
    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { totpSecret: cifrarSecreto(secret), totpActivo: false },
    });

    return { otpauthUrl, qrDataUrl };
  }

  /**
   * Verifica el primer código TOTP contra el secreto guardado y, si es válido,
   * activa el segundo factor.
   */
  async activar2fa(usuarioId: string, codigo: string, perfilUnidad: string | null = null) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { id: true, totpSecret: true, totpActivo: true },
    });
    if (!usuario) throw new UnauthorizedException();
    if (usuario.totpActivo) throw new BadRequestException("El 2FA ya está activo");
    if (!usuario.totpSecret) {
      throw new BadRequestException("No hay un secreto pendiente; ejecute primero /auth/2fa/setup");
    }
    if (!(await this.codigoTotpValido(usuario.id, codigo, await this.secretoTotp(usuario.id, usuario.totpSecret)))) {
      throw new UnauthorizedException("Código 2FA inválido");
    }

    const actualizado = await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { totpActivo: true },
    });

    // Sesión nueva: si el 2FA era obligatorio (claim alta2fa), deja de serlo.
    return { ok: true, activo: true, ...(await this.emitirSesion(actualizado, perfilUnidad)) };
  }

  /**
   * Verifica un código válido y desactiva el segundo factor, limpiando el
   * secreto para que no quede material sensible en la base.
   */
  async desactivar2fa(usuarioId: string, codigo: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { id: true, totpSecret: true, totpActivo: true },
    });
    if (!usuario) throw new UnauthorizedException();
    if (!usuario.totpActivo || !usuario.totpSecret) {
      throw new BadRequestException("El 2FA no está activo");
    }
    if (!(await this.codigoTotpValido(usuario.id, codigo, await this.secretoTotp(usuario.id, usuario.totpSecret)))) {
      throw new UnauthorizedException("Código 2FA inválido");
    }

    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { totpActivo: false, totpSecret: null },
    });

    return { ok: true, activo: false };
  }

  async logout(usuarioId: string) {
    // Invalida TODOS los refresh tokens previos del usuario incrementando su
    // tokenVersion: cualquier refresh con `tv` anterior deja de renovar. Los
    // access tokens ya emitidos caducan por su expiración corta. Sin Redis.
    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { tokenVersion: { increment: 1 } },
    });
    return { ok: true };
  }
}

/**
 * Usuario plantilla (align_usuarios_plantilla_1012.sql): perfil de ejemplo para
 * «Copiar accesos de…». No es una persona y nunca inicia sesión.
 */
export function esCuentaPlantilla(u: { esPlantilla?: boolean | null; estado?: string | null } | null | undefined): boolean {
  return !!u && (u.esPlantilla === true || u.estado === "plantilla");
}

/** Origen de la ficha (usuario.origen, align_ad_0212.sql): todo lo que no sea AD es local. */
export function origenDe(u: { origen?: string | null } | null | undefined): OrigenUsuario {
  return u?.origen === "AD" ? "AD" : "LOCAL";
}
