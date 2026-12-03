/**
 * Ingreso con las cuentas del Active Directory del IDIC (LDAPS).
 *
 * Lo que se acordó con TI del IDIC (Guía para TI: Active Directory, 02-12-2026):
 *   · La persona entra con su usuario del dominio (sAMAccountName, o
 *     userPrincipalName si así se configura) y su contraseña. El LIMS valida
 *     contra el directorio y NO guarda esa contraseña.
 *   · Se consulta por LDAPS a uno o más controladores (LDAP_URL admite varias
 *     direcciones): si el primero no responde se prueba el siguiente.
 *   · Solo entran los miembros del grupo de acceso (LIMS-Usuarios), con la regla
 *     1.2.840.113556.1.4.1941 para aceptar grupos anidados.
 *   · Los miembros del grupo de administradores reciben el rol ADMIN.
 *
 * Este archivo solo habla con el directorio. Qué se hace con el resultado
 * (crear la ficha, roles, bitácora, bloqueo) lo decide AuthService.
 *
 * Para las pruebas la conexión se crea con una fábrica inyectable: los tests
 * unitarios la sustituyen por un cliente simulado.
 */
import { Injectable, Logger } from "@nestjs/common";
import { readFileSync } from "fs";

/** Regla de AD que recorre la pertenencia a grupos anidados (LDAP_MATCHING_RULE_IN_CHAIN). */
export const REGLA_GRUPOS_ANIDADOS = "1.2.840.113556.1.4.1941";

/** Atributos que se leen de la cuenta. */
export const ATRIBUTOS_PERSONA = [
  "sAMAccountName",
  "userPrincipalName",
  "displayName",
  "givenName",
  "sn",
  "mail",
  "title",
  "department",
  "userAccountControl",
];

/** userAccountControl · ACCOUNTDISABLE. */
const UAC_DESHABILITADA = 0x2;

export type AtributoUsuario = "sAMAccountName" | "userPrincipalName";

export interface ConfigDirectorio {
  habilitado: boolean;
  urls: string[];
  bindDn: string;
  bindClave: string;
  base: string;
  /** Filtro de búsqueda con {{username}}. */
  filtro: string;
  atributoUsuario: AtributoUsuario;
  /** DN del grupo de acceso (LIMS-Usuarios); null si el filtro ya lo incluye. */
  grupoDn: string | null;
  /** DN del grupo de administradores (LIMS-Administradores). */
  grupoAdminDn: string | null;
  /** Certificado raíz (PEM) para validar el LDAPS del directorio. */
  ca: Buffer | null;
  rechazarCertificadoInvalido: boolean;
  timeoutMs: number;
  /** Motivo por el que la configuración no sirve (null = válida). */
  error: string | null;
}

/** Lista de servidores: separados por espacios o comas, sin vacíos ni repetidos. */
export function urlsDe(valor: string | undefined): string[] {
  return [...new Set((valor ?? "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
}

/** Escapa un valor para un filtro LDAP (RFC 4515): impide inyectar condiciones. */
export function escaparFiltro(valor: string): string {
  return valor.replace(/[\\*()\0]/g, (c) => "\\" + c.charCodeAt(0).toString(16).padStart(2, "0"));
}

/**
 * Usuario tal como se busca en el directorio. Admite que la persona escriba
 * «DOMINIO\usuario»; con sAMAccountName también «usuario@dominio».
 */
export function normalizarUsuario(entrada: string, atributo: AtributoUsuario): string {
  let u = (entrada ?? "").trim();
  const barra = u.lastIndexOf("\\");
  if (barra >= 0) u = u.slice(barra + 1);
  if (atributo === "sAMAccountName" && u.includes("@")) u = u.slice(0, u.indexOf("@"));
  return u.trim().toLowerCase();
}

/** ¿El filtro ya restringe por pertenencia a un grupo? */
function filtroConGrupo(filtro: string): boolean {
  return /memberOf/i.test(filtro);
}

export function leerConfigDirectorio(env: NodeJS.ProcessEnv = process.env): ConfigDirectorio {
  const atributoUsuario: AtributoUsuario =
    (env.LDAP_USER_ATTRIBUTE ?? "").toLowerCase() === "userprincipalname" ? "userPrincipalName" : "sAMAccountName";
  const filtroBase = `(&(objectCategory=person)(objectClass=user)(${atributoUsuario}={{username}}))`;
  const filtro = (env.LDAP_SEARCH_FILTER || "").trim() || filtroBase;
  const grupoDn = (env.LDAP_GROUP_DN || "").trim() || null;
  const grupoAdminDn = (env.LDAP_ADMIN_GROUP_DN || "").trim() || null;
  const urls = urlsDe(env.LDAP_URL);
  const habilitado = env.LDAP_ENABLED === "true";

  let error: string | null = null;
  let ca: Buffer | null = null;
  const archivoCa = (env.LDAP_TLS_CA_FILE || "").trim();
  if (archivoCa) {
    try {
      ca = readFileSync(archivoCa);
    } catch (e) {
      error = `No se pudo leer el certificado raíz LDAP_TLS_CA_FILE (${archivoCa}): ${e instanceof Error ? e.message : e}`;
    }
  }
  if (!urls.length) error = "Falta LDAP_URL (servidores del directorio).";
  else if (!(env.LDAP_SEARCH_BASE || "").trim()) error = "Falta LDAP_SEARCH_BASE (base de búsqueda de usuarios).";
  else if (!filtro.includes("{{username}}")) error = "LDAP_SEARCH_FILTER debe contener {{username}}.";
  // Sin grupo de acceso entraría cualquier cuenta del dominio: no se permite.
  else if (!grupoDn && !filtroConGrupo(filtro))
    error = "Falta el grupo de acceso: defina LDAP_GROUP_DN (o un LDAP_SEARCH_FILTER con memberOf).";

  const timeout = Number(env.LDAP_TIMEOUT_MS);
  return {
    habilitado,
    urls,
    bindDn: env.LDAP_BIND_DN || "",
    bindClave: env.LDAP_BIND_CREDENTIALS || "",
    base: (env.LDAP_SEARCH_BASE || "").trim(),
    filtro,
    atributoUsuario,
    grupoDn,
    grupoAdminDn,
    ca,
    rechazarCertificadoInvalido: env.LDAP_TLS_REJECT_UNAUTHORIZED !== "false",
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 5000,
    error,
  };
}

/** ¿Está encendido el ingreso por directorio? */
export function directorioHabilitado(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LDAP_ENABLED === "true";
}

// ─── Cliente ────────────────────────────────────────────────────────────────

export interface EntradaDirectorio {
  dn: string;
  atributos: Record<string, string[]>;
}

export interface ClienteDirectorio {
  bind(dn: string, clave: string): Promise<void>;
  buscar(base: string, opciones: { scope: "base" | "sub"; filter: string; attributes: string[] }): Promise<EntradaDirectorio[]>;
  cerrar(): void;
}

export interface OpcionesConexion {
  tls?: { ca?: Buffer[]; rejectUnauthorized: boolean };
  timeoutMs: number;
}

export type FabricaCliente = (url: string, opciones: OpcionesConexion) => Promise<ClienteDirectorio>;

/** Error de bind por credenciales inválidas (LDAP 49): contraseña o cuenta. */
export function esCredencialInvalida(e: unknown): boolean {
  const x = e as { code?: number; name?: string } | null;
  return x?.code === 49 || x?.name === "InvalidCredentialsError";
}

function primero(e: EntradaDirectorio, ...nombres: string[]): string | null {
  for (const n of nombres) {
    const k = Object.keys(e.atributos).find((a) => a.toLowerCase() === n.toLowerCase());
    const v = k ? e.atributos[k]?.[0] : undefined;
    if (v != null && String(v).trim()) return String(v).trim();
  }
  return null;
}

export interface PersonaDirectorio {
  dn: string;
  /** Usuario del LIMS: el atributo de ingreso, en minúsculas. */
  usuario: string;
  nombre: string;
  email: string | null;
  cargo: string | null;
  departamento: string | null;
}

/** Ficha de la persona a partir de su cuenta (displayName o givenName + sn). */
export function personaDe(e: EntradaDirectorio, atributo: AtributoUsuario, usuarioBuscado: string): PersonaDirectorio {
  const usuario = (primero(e, atributo) ?? usuarioBuscado).toLowerCase();
  const nombre =
    primero(e, "displayName") || [primero(e, "givenName"), primero(e, "sn")].filter(Boolean).join(" ").trim();
  return {
    dn: e.dn,
    usuario,
    nombre: (nombre || usuario).slice(0, 200),
    email: primero(e, "mail"),
    cargo: primero(e, "title")?.slice(0, 200) ?? null,
    departamento: primero(e, "department")?.slice(0, 200) ?? null,
  };
}

/** ¿La cuenta está deshabilitada en el dominio (userAccountControl)? */
export function cuentaDeshabilitada(e: EntradaDirectorio): boolean {
  const uac = Number(primero(e, "userAccountControl"));
  return Number.isFinite(uac) && (uac & UAC_DESHABILITADA) !== 0;
}

export type MotivoRechazo =
  | "no-encontrado"
  | "clave"
  | "deshabilitada"
  | "sin-grupo"
  | "no-disponible"
  | "configuracion";

export type ResultadoDirectorio =
  | { ok: true; persona: PersonaDirectorio; esAdmin: boolean; servidor: string }
  | { ok: false; motivo: MotivoRechazo; detalle?: string };

/** Cliente real sobre ldapjs (ya es dependencia de la API). */
export const fabricaLdapjs: FabricaCliente = (url, opciones) =>
  new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const ldap = require("ldapjs");
    const cliente = ldap.createClient({
      url: [url],
      tlsOptions: opciones.tls,
      connectTimeout: opciones.timeoutMs,
      timeout: opciones.timeoutMs,
      reconnect: false,
    });
    let resuelto = false;
    const fallar = (e: unknown) => {
      if (resuelto) return;
      resuelto = true;
      try {
        cliente.destroy();
      } catch {
        /* ya cerrado */
      }
      reject(e instanceof Error ? e : new Error(String(e)));
    };
    // Sin este oyente un error tardío del socket tumbaría el proceso.
    cliente.on("error", fallar);
    cliente.on("connectError", fallar);
    cliente.on("setupError", fallar);
    cliente.on("connectTimeout", () => fallar(new Error(`Sin respuesta de ${url} en ${opciones.timeoutMs} ms`)));
    cliente.on("connect", () => {
      if (resuelto) return;
      resuelto = true;
      resolve({
        bind: (dn, clave) =>
          new Promise<void>((ok, ko) => cliente.bind(dn, clave, (e: unknown) => (e ? ko(e) : ok()))),
        buscar: (base, op) =>
          new Promise<EntradaDirectorio[]>((ok, ko) => {
            cliente.search(base, { scope: op.scope, filter: op.filter, attributes: op.attributes }, (e: unknown, res: any) => {
              if (e) return ko(e);
              const filas: EntradaDirectorio[] = [];
              res.on("searchEntry", (entrada: any) => {
                const pojo = entrada.pojo ?? {};
                const atributos: Record<string, string[]> = {};
                for (const a of pojo.attributes ?? []) atributos[a.type] = (a.values ?? []).map(String);
                filas.push({ dn: String(pojo.objectName ?? entrada.objectName ?? ""), atributos });
              });
              res.on("error", ko);
              res.on("end", (r: any) => (r?.status && r.status !== 0 ? ko(Object.assign(new Error(`Búsqueda LDAP: código ${r.status}`), { code: r.status })) : ok(filas)));
            });
          }),
        cerrar: () => {
          try {
            cliente.unbind(() => cliente.destroy());
          } catch {
            try {
              cliente.destroy();
            } catch {
              /* nada */
            }
          }
        },
      });
    });
  });

/**
 * Valida a una persona contra el directorio. Nunca lanza: devuelve el motivo
 * del rechazo para que AuthService decida el mensaje y la bitácora.
 */
@Injectable()
export class DirectorioService {
  private readonly logger = new Logger("Directorio");
  /** Sustituible en pruebas. */
  fabrica: FabricaCliente = fabricaLdapjs;
  /** Sustituible en pruebas (por defecto, variables de entorno en cada ingreso). */
  leerConfig: () => ConfigDirectorio = () => leerConfigDirectorio();

  private avisado = false;

  async autenticar(usuarioEscrito: string, clave: string): Promise<ResultadoDirectorio> {
    const cfg = this.leerConfig();
    if (cfg.error) {
      if (!this.avisado) this.logger.error(`Ingreso por directorio mal configurado: ${cfg.error}`);
      this.avisado = true;
      return { ok: false, motivo: "configuracion", detalle: cfg.error };
    }
    const usuario = normalizarUsuario(usuarioEscrito, cfg.atributoUsuario);
    // Un bind con contraseña vacía es un «bind anónimo» que el servidor acepta:
    // jamás debe tomarse como contraseña correcta.
    if (!usuario || !clave) return { ok: false, motivo: "clave", detalle: "Usuario o contraseña vacíos" };

    const tls = { ...(cfg.ca ? { ca: [cfg.ca] } : {}), rejectUnauthorized: cfg.rechazarCertificadoInvalido };
    const opciones: OpcionesConexion = { tls, timeoutMs: cfg.timeoutMs };
    const filtro = cfg.filtro.split("{{username}}").join(escaparFiltro(usuario));
    let ultimoError = "";

    for (const url of cfg.urls) {
      let servicio: ClienteDirectorio | null = null;
      try {
        servicio = await this.fabrica(url, opciones);
        try {
          await servicio.bind(cfg.bindDn, cfg.bindClave);
        } catch (e) {
          if (esCredencialInvalida(e)) {
            this.logger.error(`La cuenta de servicio LDAP_BIND_DN fue rechazada por ${url}.`);
            return { ok: false, motivo: "configuracion", detalle: "Cuenta de servicio rechazada por el directorio" };
          }
          throw e;
        }
        const encontrados = await servicio.buscar(cfg.base, { scope: "sub", filter: filtro, attributes: ATRIBUTOS_PERSONA });
        if (encontrados.length !== 1)
          return {
            ok: false,
            motivo: "no-encontrado",
            detalle: encontrados.length ? "Más de una cuenta coincide con el usuario" : "La cuenta no existe en el directorio (o no está en el grupo de acceso)",
          };
        const entrada = encontrados[0];
        if (cuentaDeshabilitada(entrada)) return { ok: false, motivo: "deshabilitada", detalle: "Cuenta deshabilitada en el directorio" };

        // La contraseña se comprueba con un bind de la propia persona, en otra
        // conexión al mismo servidor. El LIMS no la guarda en ninguna parte.
        const propia = await this.fabrica(url, opciones);
        try {
          await propia.bind(entrada.dn, clave);
        } catch (e) {
          if (esCredencialInvalida(e)) return { ok: false, motivo: "clave", detalle: "Contraseña rechazada por el directorio" };
          throw e;
        } finally {
          propia.cerrar();
        }

        if (cfg.grupoDn && !(await this.esMiembro(servicio, entrada.dn, cfg.grupoDn)))
          return { ok: false, motivo: "sin-grupo", detalle: "La cuenta no pertenece al grupo de acceso del LIMS" };
        const esAdmin = cfg.grupoAdminDn ? await this.esMiembro(servicio, entrada.dn, cfg.grupoAdminDn) : false;
        return { ok: true, persona: personaDe(entrada, cfg.atributoUsuario, usuario), esAdmin, servidor: url };
      } catch (e) {
        // Servidor caído, certificado no válido o error del protocolo: se prueba el siguiente.
        ultimoError = `${url}: ${e instanceof Error ? e.message : String(e)}`;
        this.logger.warn(`Directorio no disponible en ${ultimoError}`);
      } finally {
        servicio?.cerrar();
      }
    }
    return { ok: false, motivo: "no-disponible", detalle: ultimoError || "Sin servidores" };
  }

  /** Pertenencia directa o anidada (regla 1.2.840.113556.1.4.1941). */
  private async esMiembro(cliente: ClienteDirectorio, dnPersona: string, dnGrupo: string): Promise<boolean> {
    const filas = await cliente.buscar(dnPersona, {
      scope: "base",
      filter: `(memberOf:${REGLA_GRUPOS_ANIDADOS}:=${escaparFiltro(dnGrupo)})`,
      attributes: ["dn"],
    });
    return filas.length > 0;
  }
}
