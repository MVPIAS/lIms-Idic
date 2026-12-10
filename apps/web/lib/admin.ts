/**
 * Cliente tipado del área de ADMINISTRACIÓN (estructura, usuarios, roles,
 * permisos y matriz de firmas) + catálogos de etiquetas y helpers de texto.
 *
 * - Misma base y token que lib/api.ts (NEXT_PUBLIC_API_URL, `lims_token`, 401 → /login).
 * - Tolera listas envueltas en `{ data: [...] }` (convención de otras rutas del API).
 * - Un 404 de "ruta inexistente" (backend aún no desplegado) se marca como
 *   `noDisponible` para que las pantallas muestren «Servicio no disponible aún».
 * - Modo ejemplo (solo para revisión sin backend): NEXT_PUBLIC_ADMIN_MOCK=1, o en
 *   desarrollo `localStorage.lims_admin_mock = "1"`. Usa datos ficticios en memoria.
 */
import { errorMensajeDe } from "./apiError";
import { diaChile, hoyChile } from "./fecha-chile";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";
export const MOCK_ENV = process.env.NEXT_PUBLIC_ADMIN_MOCK === "1";
export const ES_DEV = process.env.NODE_ENV !== "production";
const MOCK_KEY = "lims_admin_mock";

// ───────────────────────────── Tipos del contrato ─────────────────────────────

export type TipoUnidad = "DIRECCION" | "DEPARTAMENTO" | "SECCION" | "LABORATORIO" | "SUCURSAL" | "DELEGACION" | "APOYO";
export type NivelRol = "OPERATIVO" | "JEFATURA" | "DIRECCION" | "SOPORTE" | "SISTEMA";
export type AlcanceRol = "UNIDAD" | "DESCENDENCIA" | "GLOBAL";
export type TipoDocumento =
  | "INFORME_ENSAYO" | "IVC" | "INFORME_TECNICO" | "CERTIFICADO_CALIBRACION" | "INFORME_INSPECCION"
  | "CERTIFICADO_CONFORMIDAD" | "INFORME_INCUMPLIMIENTO" | "COTIZACION" | "OT_DISPOSICION"
  | "SOLICITUD_ADQUISICION" | "OFICIO" | "OFICIO_COTIZACION" | "CERTIFICADO_RESISTENCIA_BALISTICA" | "INFORME_RECHAZO"
  | "CERTIFICADO_ARMA" | "INFORME_INCUMPLIMIENTO_ARMA" | "CERTIFICADO_EVIDENCIA" | "INFORME_PERICIAL" | "NOTA_NO_CONFORMIDAD";
export type AccionFirma = "ELABORA" | "REVISA" | "APRUEBA" | "FIRMA" | "OFICIALIZA" | "VB";
/** «FIJA» = una unidad concreta (unidadDestino), p. ej. la Sección Ventas firma toda cotización. No se ofrece al crear pasos. */
export type NivelUnidad = "MISMA" | "SECCION" | "DEPARTAMENTO" | "DIRECCION" | "CALIDAD" | "COMERCIAL" | "FIJA";

export interface Unidad {
  id: string;
  codigo: string;
  nombre: string;
  tipo: TipoUnidad;
  padreId: string | null;
  sigla?: string | null;
  icono?: string | null;
  color?: string | null;
  codsucdel?: string | null;
  centroCosto?: string | null;
  activo: boolean;
}
export interface JefeUnidad { usuarioId: string; nombre: string; rol: "titular" | "subrogante" }
export interface NodoUnidad extends Unidad { jefes: JefeUnidad[]; hijos: NodoUnidad[]; nUsuarios?: number }

export interface RolRef { id: string; codigo: string; nombre: string; nivel: NivelRol }
export interface UnidadRef { id: string; codigo: string; nombre: string; tipo: TipoUnidad }
export interface Asignacion {
  id: string;
  rol: RolRef;
  unidad: UnidadRef | null;
  vigenteDesde?: string | null;
  vigenteHasta?: string | null;
  /** Administración delegada: false = la ve pero no la puede cerrar (rol no delegable). */
  editable?: boolean;
}
export interface Usuario {
  id: string;
  username: string;
  nombre: string;
  email?: string | null;
  cargo?: string | null;
  activo: boolean;
  /** Bloqueada por el administrador o por intentos fallidos de inicio de sesión. */
  bloqueado?: boolean;
  motivoBloqueo?: string | null;
  asignaciones: Asignacion[];
  /** Administración delegada: asignaciones de la persona fuera de su departamento (no se muestran). */
  otrasAsignaciones?: number;
  /** Contraseña temporal pendiente de cambio (alta o restablecimiento). */
  debeCambiarPassword?: boolean;
  ultimoLoginAt?: string | null;
  /** LOCAL (creada en el LIMS) o AD (creada por su primer ingreso con la cuenta del dominio). */
  origen?: "LOCAL" | "AD";
  /** Atributo «department» del directorio (solo orienta; no da permisos). */
  departamento?: string | null;
  /** Sin roles vigentes: falta asignarle su perfil. */
  sinPerfil?: boolean;
  /** Usuario plantilla: perfil de ejemplo para «Copiar accesos de…». No es una persona ni inicia sesión. */
  esPlantilla?: boolean;
}
export interface Rol {
  id: string;
  codigo: string;
  nombre: string;
  nivel: NivelRol;
  alcance: AlcanceRol;
  descripcion?: string | null;
  esSistema?: boolean;
  /** false = fuera del esquema vigente: no se ofrece para asignar (align_roles_0212.sql). */
  activo?: boolean;
  nPermisos?: number;
  nUsuarios?: number;
}
export interface PermisoItem { id: string; codigo: string; accion: string; descripcion?: string | null }
export interface MatrizPermisos {
  modulos: { modulo: string; permisos: PermisoItem[] }[];
  roles: RolRef[];
  asignaciones: Record<string, string[]>;
}
export interface ReglaFirma {
  id: string;
  tipoDocumento: TipoDocumento;
  unidadId: string | null;
  unidad?: UnidadRef | null;
  orden: number;
  accion: AccionFirma;
  rolId: string;
  rol: { codigo: string; nombre: string };
  nivelUnidad: NivelUnidad;
  /** Solo con nivelUnidad «FIJA»: la unidad que firma siempre. */
  unidadDestinoId?: string | null;
  unidadDestino?: { id: string; codigo: string; nombre: string; tipo?: TipoUnidad } | null;
  obligatorio: boolean;
  activo: boolean;
  /** Responsable alternativo: otro rol que también puede firmar el paso (p. ej. el metrólogo que emite). */
  rolAlternativoId?: string | null;
  rolAlternativo?: { id: string; codigo: string; nombre: string } | null;
  nivelUnidadAlternativo?: NivelUnidad | null;
}
export interface PasoResuelto {
  orden: number;
  accion: AccionFirma;
  rol: { codigo: string; nombre: string };
  nivelUnidad: NivelUnidad;
  unidad: { codigo: string; nombre: string } | null;
  personas: { usuarioId: string; nombre: string; rol?: "titular" | "subrogante" | "alternativo" }[];
  origen: "defecto" | "override";
}
export interface MiAlcance {
  usuario: any;
  roles: any[];
  perfil?: any;
  esGlobal: boolean;
  unidadesVisibles: string[];
}

// ───────────────────────────── Transporte ─────────────────────────────

export class AdminApiError extends Error {
  status: number;
  noDisponible: boolean;
  constructor(message: string, status: number, noDisponible = false) {
    super(message);
    this.status = status;
    this.noDisponible = noDisponible;
  }
}

export function esNoDisponible(e: unknown): boolean {
  return e instanceof AdminApiError && e.noDisponible;
}
export function mensajeError(e: unknown): string {
  if (e instanceof AdminApiError && e.noDisponible) {
    return "Servicio no disponible aún: el backend de Administración todavía no está desplegado.";
  }
  return e instanceof Error ? e.message : String(e);
}

/** ¿Está activo el modo de datos de ejemplo? */
export function mockActivo(): boolean {
  if (MOCK_ENV) return true;
  if (!ES_DEV || typeof window === "undefined") return false;
  try { return localStorage.getItem(MOCK_KEY) === "1"; } catch { return false; }
}
/** Activa/desactiva el modo ejemplo local (solo desarrollo) y recarga. */
export function setMockLocal(on: boolean) {
  if (typeof window === "undefined") return;
  try { on ? localStorage.setItem(MOCK_KEY, "1") : localStorage.removeItem(MOCK_KEY); } catch { /* sin storage */ }
  window.location.reload();
}

function token(): string | null {
  if (typeof window === "undefined") return null;
  try { return localStorage.getItem("lims_token"); } catch { return null; }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (mockActivo()) {
    // carga diferida: los datos de ejemplo no entran al bundle principal
    const { mockRequest } = await import("./adminMock");
    try {
      return (await mockRequest(method, path, body)) as T;
    } catch (e: any) {
      throw new AdminApiError(e?.message ?? "Error", e?.status ?? 500, false);
    }
  }
  let res: Response;
  try {
    const t = token();
    res = await fetch(`${API}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AdminApiError("No se pudo conectar con el servidor. Revisa tu conexión.", 0);
  }
  if (res.status === 401 && typeof window !== "undefined") {
    localStorage.removeItem("lims_token");
    window.location.href = "/login";
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const raw = typeof data?.message === "string" ? data.message : "";
    // 404 de ruta inexistente (Nest: "Cannot GET /…", o respuesta no-JSON del proxy)
    const noDisp = res.status === 404 && (!raw || /^Cannot (GET|POST|PUT|PATCH|DELETE)\b/i.test(raw));
    throw new AdminApiError(errorMensajeDe(data, res.status), res.status, noDisp);
  }
  if (res.status === 204) return undefined as T;
  const txt = await res.text();
  return (txt ? JSON.parse(txt) : undefined) as T;
}

/** Acepta `[...]` o `{ data: [...] }`. */
/**
 * El backend responde el resolver como {tipoDocumento, unidad, origen, unidadRegla, pasos:[{…, responsables:[{usuarioId,nombre,via}]}]};
 * la pantalla trabaja con una lista plana de pasos con `personas`. Acepta también la forma plana (datos de ejemplo).
 */
function adaptarResolver(x: any): PasoResuelto[] {
  if (Array.isArray(x)) return x as PasoResuelto[];
  const origen: PasoResuelto["origen"] = String(x?.origen ?? "").toUpperCase() === "DEFECTO" ? "defecto" : "override";
  return (x?.pasos ?? []).map((p: any) => ({
    orden: p.orden,
    accion: p.accion,
    rol: { codigo: p.rol?.codigo ?? "", nombre: p.rol?.nombre ?? "" },
    nivelUnidad: p.nivelUnidad,
    unidad: p.unidad ? { codigo: p.unidad.codigo, nombre: p.unidad.nombre } : null,
    personas: (p.responsables ?? p.personas ?? []).map((r: any) => ({
      usuarioId: r.usuarioId,
      nombre: r.nombre,
      rol: r.via === "titular" || r.via === "subrogante" || r.via === "alternativo" ? r.via : r.rol,
    })),
    origen,
  }));
}
function lista<T>(x: any): T[] {
  if (Array.isArray(x)) return x as T[];
  if (x && Array.isArray(x.data)) return x.data as T[];
  return [];
}
function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

const get = <T,>(p: string) => request<T>("GET", p);
const post = <T,>(p: string, b: unknown) => request<T>("POST", p, b);
const patch = <T,>(p: string, b: unknown) => request<T>("PATCH", p, b);
const put = <T,>(p: string, b: unknown) => request<T>("PUT", p, b);
const del = <T,>(p: string) => request<T>("DELETE", p);

export type UnidadInput = Partial<Omit<Unidad, "id">>;
export type UsuarioInput = Partial<Pick<Usuario, "username" | "nombre" | "email" | "cargo" | "activo">>;
export type RolInput = Partial<Pick<Rol, "codigo" | "nombre" | "nivel" | "alcance" | "descripcion" | "activo">>;

/** Roles que se pueden asignar hoy (los desactivados solo se ven en Administración › Roles). */
export const rolesAsignables = <T extends { activo?: boolean }>(roles: T[]): T[] => roles.filter((r) => r.activo !== false);
export type ReglaInput = Partial<Pick<ReglaFirma, "tipoDocumento" | "unidadId" | "orden" | "accion" | "rolId" | "nivelUnidad" | "obligatorio" | "activo" | "rolAlternativoId" | "nivelUnidadAlternativo">>;

export const adminApi = {
  // Estructura
  unidades: () => get<any>("/unidades").then((x) => lista<Unidad>(x)),
  arbol: () => get<any>("/unidades/arbol").then((x) => lista<NodoUnidad>(x)),
  crearUnidad: (d: UnidadInput) => post<Unidad>("/unidades", d),
  actualizarUnidad: (id: string, d: UnidadInput) => patch<Unidad>(`/unidades/${id}`, d),
  desactivarUnidad: (id: string) => del<void>(`/unidades/${id}`),
  setJefes: (id: string, d: { titularId?: string | null; subroganteId?: string | null }) => put<void>(`/unidades/${id}/jefes`, d),

  // Usuarios
  usuarios: (f: { q?: string; unidadId?: string; rolId?: string; activo?: boolean } = {}) =>
    get<any>(`/usuarios${qs(f)}`).then((x) => lista<Usuario>(x)),
  usuario: (id: string) => get<Usuario>(`/usuarios/${id}`),
  crearUsuario: (d: UsuarioInput) => post<Usuario & { passwordTemporal?: string }>("/usuarios", d),
  actualizarUsuario: (id: string, d: UsuarioInput) => patch<Usuario>(`/usuarios/${id}`, d),
  /** Reversible: deja la cuenta inactiva (se reactiva con { activo: true }). */
  desactivarUsuario: (id: string) => patch<Usuario>(`/usuarios/${id}`, { activo: false }),
  agregarAsignacion: (id: string, d: { rolId: string; unidadId: string | null; vigenteDesde?: string | null; vigenteHasta?: string | null }) =>
    post<Asignacion>(`/usuarios/${id}/asignaciones`, d),
  quitarAsignacion: (id: string, asignacionId: string) => del<void>(`/usuarios/${id}/asignaciones/${asignacionId}`),
  resetPassword: (id: string) => post<{ passwordTemporal: string }>(`/usuarios/${id}/reset-password`, {}),
  /** Quita el bloqueo por intentos fallidos (o el del administrador). No cambia la contraseña. */
  desbloquearUsuario: (id: string) => post<Usuario>(`/usuarios/${id}/desbloquear`, {}),
  // Reemplazos temporales (R8): roles de otra persona por un tiempo, con motivo.
  reemplazos: (id: string) => get<{ data: any[] }>(`/usuarios/${id}/reemplazos`).then((x) => x.data ?? []),
  reemplazar: (id: string, d: { reemplazadoId: string; desde?: string | null; hasta: string; motivo: string }) =>
    post<{ data: { roles: { rol: string }[]; texto?: string } }>(`/usuarios/${id}/reemplazos`, d),
  terminarReemplazo: (id: string, reemplazadoId: string) => post<any>(`/usuarios/${id}/reemplazos/${reemplazadoId}/terminar`, {}),

  // Roles y permisos
  roles: () => get<any>("/roles").then((x) => lista<Rol>(x)),
  crearRol: (d: RolInput) => post<Rol>("/roles", d),
  actualizarRol: (id: string, d: RolInput) => patch<Rol>(`/roles/${id}`, d),
  permisosRol: (id: string) => get<any>(`/roles/${id}/permisos`).then((x) => lista<any>(x).map((p) => (typeof p === "string" ? p : p.codigo))),
  setPermisosRol: (id: string, codigos: string[]) => put<void>(`/roles/${id}/permisos`, { codigos }),
  matriz: () => get<MatrizPermisos>("/permisos/matriz"),

  // Matriz de firmas
  firmas: (f: { tipoDocumento?: string; unidadId?: string } = {}) => get<any>(`/firmas-matriz${qs(f)}`).then((x) => lista<ReglaFirma>(x)),
  /** Cambios de la matriz en una sola operación con su motivo: deja una versión por cadena. */
  cambiosFirmas: (d: { motivo: string; crear?: ReglaInput[]; actualizar?: { id: string; datos: ReglaInput }[]; eliminar?: string[] }) =>
    post<{ ok: boolean }>("/firmas-matriz/cambios", d),
  /** Pasos de firma que hoy nadie activo puede firmar (aviso de la matriz). Solo lectura. */
  firmasSinFirmante: () => get<{ aviso: string; data: PasoSinFirmante[]; opcionales?: PasoSinFirmante[] }>("/firmas-matriz/sin-firmante"),
  resolverFirmas: (tipoDocumento: string, unidadId: string) =>
    get<any>(`/firmas-matriz/resolver${qs({ tipoDocumento, unidadId })}`).then((x) => adaptarResolver(x)),

  // Alcance propio
  miAlcance: () => get<MiAlcance>("/me/alcance"),

  // Administración delegada por departamento (IDIC 02-12-2026)
  delegacion: () => get<Delegacion>("/usuarios/delegacion"),
  candidatos: (q: string) => get<{ data: { id: string; username: string; nombre: string; cargo: string | null }[] }>(`/usuarios/delegacion/candidatos${qs({ q })}`).then((x) => x.data ?? []),
  vigenciaAsignacion: (id: string, asignacionId: string, d: { vigenteDesde?: string | null; vigenteHasta?: string | null }) =>
    patch<Asignacion>(`/usuarios/${id}/asignaciones/${asignacionId}`, d),

  // Permisos puntuales por persona
  catalogoPuntuales: () => get<{ data: PermisoCatalogo[] }>("/usuarios/permisos-puntuales/catalogo").then((x) => x.data ?? []),
  puntuales: (id: string) => get<{ data: PermisoPuntual[] }>(`/usuarios/${id}/permisos-puntuales`).then((x) => x.data ?? []),
  crearPuntual: (id: string, d: { permisoId: string; unidadId: string | null; efecto: "CONCEDER" | "NEGAR"; motivo: string; vigenteDesde?: string | null; vigenteHasta?: string | null }) =>
    post<{ id: string }>(`/usuarios/${id}/permisos-puntuales`, d),
  cerrarPuntual: (id: string, puntualId: string, motivo?: string) => post<{ ok: boolean }>(`/usuarios/${id}/permisos-puntuales/${puntualId}/cerrar`, { motivo }),

  // «Copiar accesos de…» (plantillas por perfil o persona real)
  origenesCopia: (q = "") => get<{ data: { plantillas: OrigenCopia[]; personas: OrigenCopia[] } }>(`/usuarios/copiar-accesos/origenes${qs({ q })}`).then((x) => x.data),
  vistaPreviaCopia: (id: string, d: PedidoCopia) => post<{ data: PlanCopia }>(`/usuarios/${id}/copiar-accesos/vista-previa`, d).then((x) => x.data),
  copiarAccesos: (id: string, d: PedidoCopia & { motivo: string }) =>
    post<{ data: { roles: number; permisos: number; cerrados: number; texto: string } }>(`/usuarios/${id}/copiar-accesos`, d).then((x) => x.data),
};

/** Origen posible de «Copiar accesos de…». */
export interface OrigenCopia { id: string; username: string; nombre: string; cargo: string | null; esPlantilla: boolean; activo: boolean; roles: string[] }
export interface PedidoCopia {
  origenId: string;
  unidadDestinoId?: string | null;
  mapeo?: Record<string, string | null>;
  omitir?: string[];
  reemplazar?: boolean;
}
export type AccionCopia = "crear" | "reabrir" | "ya_tiene" | "duplicada" | "no_permitido" | "omitida";
export interface FilaCopia {
  clave: string;
  unidadOrigen: UnidadRef | null;
  unidadDestino: UnidadRef | null;
  remapeada: boolean;
  vigenteHasta: string | null;
  accion: AccionCopia;
  motivo: string | null;
}
export interface PlanCopia {
  origen: { id: string; username: string; nombre: string; esPlantilla: boolean };
  destino: { id: string; username: string; nombre: string };
  roles: (FilaCopia & { rol: { id: string; codigo: string; nombre: string; alcance: string }; nota: string | null })[];
  permisos: (FilaCopia & { permisoId: string; permiso: string; efecto: "CONCEDER" | "NEGAR" })[];
  cierres: { tipo: "rol" | "permiso"; id: string; texto: string; conserva: string | null }[];
  noSeCopia: string[];
  bloqueos: string[];
  cambios: number;
}

/** Qué administra quien consulta (GET /usuarios/delegacion). unidades null = todo el IDIC. */
export interface Delegacion {
  usuarios: { modo: "total" | "departamento"; unidades: UnidadRef[] | null } | null;
  firmas: { modo: "total" | "departamento"; unidades: UnidadRef[] | null } | null;
  roles: (RolRef & { alcance: AlcanceRol; asignable: boolean })[];
}
export interface PermisoCatalogo { id: string; codigo: string; modulo: string; accion: string; descripcion: string | null }
export interface PermisoPuntual {
  id: string;
  efecto: "CONCEDER" | "NEGAR";
  motivo: string;
  vigenteDesde: string;
  vigenteHasta: string | null;
  permisoId: string;
  permiso: string;
  permisoDescripcion: string | null;
  unidadId: string | null;
  unidadCodigo: string | null;
  unidadNombre: string | null;
  asignadoPor: string | null;
  cerradoPor: string | null;
  vigente: boolean;
  editable: boolean;
}

// ───────────────────────────── Acceso (JWT) ─────────────────────────────

export interface Acceso { permisos: Set<string>; admin: boolean; roles: string[] }

/** Lee permisos y roles del JWT (claims `permisos` y `roles`). Solo cliente. */
export function leerAcceso(): Acceso {
  try {
    const tok = token();
    if (!tok) return { permisos: new Set(), admin: false, roles: [] };
    const p = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    const roles: string[] = (p.roles ?? []).map((r: any) => (typeof r === "string" ? r : r?.codigo)).filter(Boolean);
    return {
      permisos: new Set<string>(p.permisos ?? []),
      admin: roles.includes("SUPERADMIN") || roles.includes("ADMIN"),
      roles,
    };
  } catch {
    return { permisos: new Set(), admin: false, roles: [] };
  }
}
/** Un permiso, o cualquiera de una lista (p. ej. admin.usuarios o admin.usuarios.departamento). */
export function puede(acceso: Acceso, perm: string | readonly string[]): boolean {
  // Como PermisoGuard en la API: solo SUPERADMIN pasa sin permiso; ADMIN, por sus permisos.
  const lista = typeof perm === "string" ? [perm] : perm;
  return acceso.roles.includes("SUPERADMIN") || lista.some((p) => acceso.permisos.has(p)) || mockActivo();
}

// ───────────────────────────── Catálogos de etiquetas ─────────────────────────────

export const TIPOS_UNIDAD: { value: TipoUnidad; label: string; plural: string; icono: string; color: string; articulo: "el" | "la" }[] = [
  { value: "DIRECCION", label: "Dirección", plural: "direcciones", icono: "🏛", color: "#12343f", articulo: "la" },
  { value: "DEPARTAMENTO", label: "Departamento", plural: "departamentos", icono: "🏢", color: "#2b65d9", articulo: "el" },
  { value: "SECCION", label: "Sección", plural: "secciones", icono: "📂", color: "#7057c8", articulo: "la" },
  { value: "LABORATORIO", label: "Laboratorio", plural: "laboratorios", icono: "🧪", color: "#008c9e", articulo: "el" },
  { value: "SUCURSAL", label: "Sucursal", plural: "sucursales", icono: "📍", color: "#b87300", articulo: "la" },
  { value: "DELEGACION", label: "Delegación", plural: "delegaciones", icono: "🚩", color: "#c43d3d", articulo: "la" },
  { value: "APOYO", label: "Unidad de apoyo", plural: "unidades de apoyo", icono: "🛠", color: "#516071", articulo: "la" },
];
export const TIPO_UNIDAD = Object.fromEntries(TIPOS_UNIDAD.map((t) => [t.value, t])) as Record<TipoUnidad, (typeof TIPOS_UNIDAD)[number]>;
export function metaTipo(tipo: string) {
  return TIPO_UNIDAD[tipo as TipoUnidad] ?? { value: tipo, label: tipo, plural: tipo, icono: "▫", color: "#516071", articulo: "la" as const };
}
/** Tipo sugerido para una unidad hija según el tipo del padre. */
export function tipoHijoSugerido(padre?: TipoUnidad | null): TipoUnidad {
  switch (padre) {
    case null: case undefined: return "DIRECCION";
    case "DIRECCION": return "DEPARTAMENTO";
    case "DEPARTAMENTO": return "SECCION";
    case "SECCION": return "LABORATORIO";
    default: return "LABORATORIO";
  }
}

export const NIVELES_ROL: { value: NivelRol; label: string; grupo: string; color: string }[] = [
  { value: "DIRECCION", label: "Dirección", grupo: "Dirección", color: "violet" },
  { value: "JEFATURA", label: "Jefatura", grupo: "Jefaturas", color: "blue" },
  { value: "OPERATIVO", label: "Operativo", grupo: "Operativos", color: "teal" },
  { value: "SOPORTE", label: "Soporte", grupo: "Soporte", color: "amber" },
  { value: "SISTEMA", label: "Sistema", grupo: "Sistema", color: "gray" },
];
export const NIVEL_ROL = Object.fromEntries(NIVELES_ROL.map((n) => [n.value, n])) as Record<NivelRol, (typeof NIVELES_ROL)[number]>;

export const ALCANCES: { value: AlcanceRol; label: string; ayuda: string }[] = [
  { value: "UNIDAD", label: "Solo su unidad", ayuda: "Ve y gestiona únicamente la unidad asignada (p. ej. un laboratorio)." },
  { value: "DESCENDENCIA", label: "Su unidad y dependientes", ayuda: "Ve la unidad asignada y todo lo que cuelga de ella (secciones, laboratorios…)." },
  { value: "GLOBAL", label: "Todo IDIC", ayuda: "Ve todo el instituto; no requiere unidad." },
];
export const ALCANCE = Object.fromEntries(ALCANCES.map((a) => [a.value, a])) as Record<AlcanceRol, (typeof ALCANCES)[number]>;

export const TIPOS_DOCUMENTO: { value: TipoDocumento; label: string; corto: string }[] = [
  { value: "INFORME_ENSAYO", label: "Informe de ensayo", corto: "Inf. ensayo" },
  { value: "IVC", label: "IVC", corto: "IVC" },
  { value: "INFORME_TECNICO", label: "Informe técnico", corto: "Inf. técnico" },
  { value: "CERTIFICADO_CALIBRACION", label: "Certificado de calibración", corto: "Cert. calibración" },
  { value: "INFORME_INSPECCION", label: "Informe de inspección", corto: "Inf. inspección" },
  { value: "CERTIFICADO_CONFORMIDAD", label: "Certificado de conformidad", corto: "Cert. conformidad" },
  { value: "INFORME_INCUMPLIMIENTO", label: "Informe de incumplimiento", corto: "Inf. incumplimiento" },
  { value: "COTIZACION", label: "Cotización", corto: "Cotización" },
  { value: "OT_DISPOSICION", label: "OT · disposición", corto: "OT disposición" },
  { value: "SOLICITUD_ADQUISICION", label: "Solicitud de adquisición", corto: "Sol. adquisición" },
  { value: "OFICIO", label: "Oficio", corto: "Oficio" },
  { value: "OFICIO_COTIZACION", label: "Oficio conductor de la cotización", corto: "Oficio cotización" },
  { value: "CERTIFICADO_RESISTENCIA_BALISTICA", label: "Certificado de Resistencia Balística (CRB)", corto: "CRB" },
  { value: "INFORME_RECHAZO", label: "Informe de Ensayo de Rechazo", corto: "Inf. rechazo" },
  // Delegación Nº 11 (EP-11 11.42)
  { value: "CERTIFICADO_ARMA", label: "Certificado por arma (D11)", corto: "Cert. arma" },
  { value: "INFORME_INCUMPLIMIENTO_ARMA", label: "Informe de incumplimiento de armas (D11)", corto: "Inf. incump. armas" },
  { value: "CERTIFICADO_EVIDENCIA", label: "Certificado de evidencia (SAEC)", corto: "Cert. evidencia" },
  { value: "INFORME_PERICIAL", label: "Informe técnico pericial (D11)", corto: "Inf. pericial" },
  { value: "NOTA_NO_CONFORMIDAD", label: "Nota de no conformidad (D11)", corto: "Nota NC" },
];
/** Paso de la matriz sin ninguna persona activa que pueda firmarlo (GET /firmas-matriz/sin-firmante). */
export interface PasoSinFirmante {
  tipoDocumento: string;
  unidad: { id: string; codigo: string; nombre: string } | null;
  origen: "UNIDAD" | "DEFECTO";
  unidadRegla: { id: string; codigo: string; nombre: string } | null;
  reglaId: string;
  orden: number;
  accion: string;
  obligatorio: boolean;
  rol: { codigo: string; nombre: string };
  unidadPaso: { id: string; codigo: string; nombre: string } | null;
  motivo: string;
  /** Solo en `opcionales`: por qué el paso no detiene el documento (p. ej. la revisión de la cotización). */
  nota?: string;
}

export const TIPO_DOCUMENTO = Object.fromEntries(TIPOS_DOCUMENTO.map((t) => [t.value, t])) as Record<TipoDocumento, (typeof TIPOS_DOCUMENTO)[number]>;

export const ACCIONES_FIRMA: { value: AccionFirma; label: string; verbo: string; icono: string; color: string }[] = [
  { value: "ELABORA", label: "Elabora", verbo: "lo elabora", icono: "✎", color: "#5b6b73" },
  { value: "REVISA", label: "Revisa", verbo: "lo revisa", icono: "🔍", color: "#2b65d9" },
  { value: "APRUEBA", label: "Aprueba", verbo: "lo aprueba", icono: "✔", color: "#1f8a5b" },
  { value: "FIRMA", label: "Firma", verbo: "lo firma", icono: "✍", color: "#12343f" },
  { value: "OFICIALIZA", label: "Oficializa", verbo: "lo oficializa", icono: "🏛", color: "#7057c8" },
  { value: "VB", label: "V°B°", verbo: "da el V°B°", icono: "☑", color: "#b87300" },
];
export const ACCION_FIRMA = Object.fromEntries(ACCIONES_FIRMA.map((a) => [a.value, a])) as Record<AccionFirma, (typeof ACCIONES_FIRMA)[number]>;

export const NIVELES_UNIDAD: { value: NivelUnidad; label: string; frase: string }[] = [
  { value: "MISMA", label: "Misma unidad", frase: "de la propia unidad" },
  { value: "SECCION", label: "Sección", frase: "de la Sección" },
  { value: "DEPARTAMENTO", label: "Departamento", frase: "del Departamento" },
  { value: "DIRECCION", label: "Dirección", frase: "de la Dirección" },
  { value: "CALIDAD", label: "Gestión de Calidad", frase: "de Gestión de Calidad" },
  { value: "COMERCIAL", label: "Comercial", frase: "del Depto. Comercial" },
];
/** Para mostrar: incluye «FIJA», que no se ofrece en el selector porque exige elegir la unidad concreta. */
export const NIVEL_UNIDAD = Object.fromEntries(
  [...NIVELES_UNIDAD, { value: "FIJA" as NivelUnidad, label: "Unidad fija", frase: "de la unidad designada" }].map((n) => [n.value, n]),
) as Record<NivelUnidad, (typeof NIVELES_UNIDAD)[number]>;

// ───────────────────────────── Helpers de árbol ─────────────────────────────

export function construirArbol<T extends Unidad>(planas: T[]): (T & { hijos: any[] })[] {
  const nodos = new Map<string, T & { hijos: any[] }>();
  planas.forEach((u) => nodos.set(u.id, { ...u, hijos: [] }));
  const raices: (T & { hijos: any[] })[] = [];
  nodos.forEach((n) => {
    if (n.padreId && nodos.has(n.padreId)) nodos.get(n.padreId)!.hijos.push(n);
    else raices.push(n);
  });
  const ordenar = (arr: any[]) => {
    arr.sort((a, b) => ordenTipo(a.tipo) - ordenTipo(b.tipo) || a.codigo.localeCompare(b.codigo, "es"));
    arr.forEach((h) => ordenar(h.hijos));
  };
  ordenar(raices);
  return raices;
}
function ordenTipo(t: string) {
  const i = TIPOS_UNIDAD.findIndex((x) => x.value === t);
  return i < 0 ? 99 : i;
}
/** Aplana un árbol en preorden con profundidad. */
export function aplanar<T extends { hijos: T[] }>(arbol: T[], depth = 0, out: (T & { depth: number })[] = []): (T & { depth: number })[] {
  for (const n of arbol) {
    out.push({ ...n, depth });
    aplanar(n.hijos, depth + 1, out);
  }
  return out;
}
/** Ids de todos los descendientes (sin incluir el propio). */
export function descendientes(id: string, planas: Pick<Unidad, "id" | "padreId">[]): Set<string> {
  const hijosDe = new Map<string, string[]>();
  planas.forEach((u) => { if (u.padreId) hijosDe.set(u.padreId, [...(hijosDe.get(u.padreId) ?? []), u.id]); });
  const out = new Set<string>();
  const pila = [...(hijosDe.get(id) ?? [])];
  while (pila.length) {
    const x = pila.pop()!;
    if (out.has(x)) continue;
    out.add(x);
    pila.push(...(hijosDe.get(x) ?? []));
  }
  return out;
}
/** Ruta desde la raíz hasta la unidad (incluida). */
export function ruta(id: string, porId: Map<string, Unidad>): Unidad[] {
  const out: Unidad[] = [];
  let cur = porId.get(id);
  const vistos = new Set<string>();
  while (cur && !vistos.has(cur.id)) {
    vistos.add(cur.id);
    out.unshift(cur);
    cur = cur.padreId ? porId.get(cur.padreId) : undefined;
  }
  return out;
}

/** «el Depto. Químico», «la Sección Alimentos», «LCC». */
export function nombreConArticulo(u: Pick<Unidad, "nombre" | "tipo" | "codigo">): string {
  const m = metaTipo(u.tipo);
  const nombre = u.nombre.replace(/^Departamento\b/i, "Depto.");
  return `${m.articulo} ${nombre}`;
}

/** Explica en palabras simples qué ve una asignación rol+unidad. */
export function textoAlcance(alcance: AlcanceRol | undefined, unidad: UnidadRef | Unidad | null | undefined, planas: Unidad[]): string {
  if (alcance === "GLOBAL") return "Ve todo IDIC";
  if (!unidad) return alcance ? "Falta indicar la unidad: sin ella no verá registros de laboratorio" : "Ve todo IDIC";
  const sigla = (unidad as Unidad).sigla || unidad.codigo;
  if (alcance === "UNIDAD" || !alcance) return `Ve y gestiona solo ${sigla}`;
  // DESCENDENCIA
  const desc = descendientes(unidad.id, planas);
  const tipos = new Set(planas.filter((u) => desc.has(u.id)).map((u) => u.tipo));
  const plurales = TIPOS_UNIDAD.filter((t) => tipos.has(t.value)).map((t) => t.plural);
  const base = `Ve todo ${nombreConArticulo(unidad)}`;
  if (!plurales.length) return base;
  const lista = plurales.length === 1 ? plurales[0] : `${plurales.slice(0, -1).join(", ")} y ${plurales[plurales.length - 1]}`;
  return `${base} y sus ${lista}`;
}

/** Frase de una cadena de firmas: «lo revisa X, luego lo firma Y y finalmente lo oficializa Z». */
export function fraseCadena(pasos: { accion: AccionFirma; quien: string }[]): string {
  const partes = pasos.map((p) => `${ACCION_FIRMA[p.accion]?.verbo ?? p.accion} ${p.quien}`);
  if (partes.length === 0) return "";
  if (partes.length === 1) return partes[0];
  if (partes.length === 2) return `${partes[0]} y finalmente ${partes[1]}`;
  return `${partes[0]}, luego ${partes.slice(1, -1).join(", luego ")} y finalmente ${partes[partes.length - 1]}`;
}

/** Fecha local: "AAAA-MM-DD" se interpreta como día local (no UTC, que en Chile resta un día). */
/** dd-mm-aaaa del día en Chile (frente f8: sin depender de la zona del equipo). */
export function fechaCorta(iso?: string | null): string {
  if (!iso) return "";
  const d = diaChile(iso);
  return d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : iso;
}
/** ¿La asignación está vigente hoy (día en Chile)? */
export function vigente(a: Pick<Asignacion, "vigenteDesde" | "vigenteHasta">, hoy = new Date()): "vigente" | "futura" | "vencida" {
  const dia = hoyChile(hoy);
  const d = a.vigenteDesde ? diaChile(a.vigenteDesde) : null;
  const h = a.vigenteHasta ? diaChile(a.vigenteHasta) : null;
  if (d && d > dia) return "futura";
  if (h && h < dia) return "vencida";
  return "vigente";
}
