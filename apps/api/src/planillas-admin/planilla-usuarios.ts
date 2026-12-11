/**
 * PLANILLA EXCEL DE USUARIOS (Administración › Usuarios) · reglas PURAS.
 *
 * Una fila por persona: usuario, nombre, correo, cargo, unidad principal,
 * estado, hasta 4 pares «rol + unidad» y, si se quiere, «Copiar accesos de»
 * (un usuario plantilla). La planilla dice cómo debe quedar cada persona; el
 * análisis compara con lo que hoy tiene el LIMS y devuelve, por fila, qué se
 * hará (crear, cambiar datos, agregar o quitar roles, desactivar) o por qué no.
 *
 * Reglas (las mismas del alta y de la asignación en pantalla, usuarios.controller.ts):
 *   · nunca se borra a nadie: «Inactivo» desactiva la cuenta (reversible);
 *   · los usuarios plantilla y los de sistema (Super Administrador, cuentas de
 *     servicio) no van en la planilla y una fila que los nombre no se aplica;
 *   · rol activo; rol de todo el IDIC sin unidad; rol acotado con una unidad
 *     existente y activa; nadie recibe Super Administrador por planilla;
 *   · correo con formato válido y sin repetir (ni en la planilla ni en el LIMS);
 *   · quitar un rol lo CIERRA (vigencia = ahora; queda en el historial) y solo
 *     se quitan los roles que venían en la fila al descargar: los demás (más de
 *     4, reemplazos temporales, los puestos por el Active Directory) no se tocan;
 *   · «Copiar accesos de» usa copiar-accesos.ts: los roles de la plantilla se
 *     llevan a la unidad principal cuando es del mismo tipo.
 * Probado en planilla-usuarios.spec.ts.
 */
import { alcanceDe } from "../rbac/alcance";
import { codigoCanonico } from "../rbac/rbac.constants";
import { planificarCopia, type AsignacionCopia, type UnidadRef as UnidadCopia } from "../rbac/copiar-accesos";
import {
  SEP,
  buscarOpcion,
  resumenAdmin,
  sinTildes,
  type ColumnaAdmin,
  type DefinicionLibroAdmin,
  type FilaLeidaAdmin,
  type FilaPlanAdmin,
} from "./libro-admin";

export const TIPO_PLANILLA_USUARIOS = "usuarios-roles";
export const VERSION_PLANILLA_USUARIOS = 1;
export const HOJA_USUARIOS = "Usuarios";
export const MAX_PARES = 4;
export const FILAS_NUEVAS_USUARIOS = 200;
export const NOMBRE_PLANILLA_USUARIOS = "planilla de usuarios";

export interface RolInfo {
  id: string;
  codigo: string;
  nombre: string;
  alcance: string | null;
  aliasDe: string | null;
  nivel: string | null;
  activo: boolean;
}
export interface UnidadInfo {
  id: string;
  codigo: string;
  nombre: string;
  tipo: string | null;
  activa: boolean;
}
export interface AsignacionInfo {
  id: string;
  rolId: string;
  unidadId: string | null;
  vigenteDesde: Date | string | null;
  vigenteHasta: Date | string | null;
  /** Recibida por un reemplazo temporal (usuario_rol.reemplazo_de). */
  reemplazoDe?: string | null;
  /** 'AD' = la puso el Active Directory. */
  origen?: string | null;
}
export interface UsuarioInfo {
  id: string;
  username: string;
  nombre: string;
  email: string | null;
  cargo: string | null;
  estado: string;
  esPlantilla: boolean;
  /** Super Administrador o cuenta de servicio: no se gestiona con la planilla. */
  sistema: boolean;
  unidadPrincipalId: string | null;
  asignaciones: AsignacionInfo[];
}
export interface DatosUsuarios {
  roles: RolInfo[];
  unidades: UnidadInfo[];
  usuarios: UsuarioInfo[];
  /** Quien sube la planilla (no puede desactivarse a sí mismo). */
  actorId: string | null;
  ahora?: Date;
}

export type AccionUsuario =
  | {
      t: "crear";
      username: string;
      nombre: string;
      email: string | null;
      cargo: string | null;
      estado: "activo" | "inactivo";
      unidadPrincipalId: string | null;
    }
  | {
      t: "datos";
      usuarioId: string;
      username: string;
      campos: { nombreCompleto?: string; email?: string | null; cargo?: string | null; unidadPrincipalId?: string | null };
    }
  | { t: "estado"; usuarioId: string; username: string; estado: "activo" | "inactivo" }
  | { t: "agregar_rol"; usuarioId: string | null; username: string; rolId: string; unidadId: string | null; reabreId: string | null }
  | { t: "quitar_rol"; usuarioId: string; username: string; asignacionId: string; rolId: string; unidadId: string | null };

export type FilaPlanUsuario = FilaPlanAdmin<AccionUsuario> & { username: string };

/* ------------------------------------------------------------ textos --- */

export const ESTADOS_PLANILLA = ["Activo", "Inactivo"];
const textoUnidad = (u: UnidadInfo) => `${u.codigo}${SEP}${u.nombre}`;
const textoPlantilla = (u: UsuarioInfo) => `${u.username}${SEP}${u.nombre}`;
const esSuperadmin = (r: { codigo: string; aliasDe?: string | null }) => codigoCanonico(r.codigo, r.aliasDe) === "SUPERADMIN";
const fecha = (v: Date | string | null | undefined) => (v ? (v instanceof Date ? v : new Date(v)) : null);
/** No cerrada (vigente o programada): la persona «tiene» ese rol. */
const abierta = (a: AsignacionInfo, ahora: Date) => {
  const h = fecha(a.vigenteHasta);
  return !h || h.getTime() > ahora.getTime();
};
const clave = (rolId: string, unidadId: string | null) => `${rolId}|${unidadId ?? ""}`;
/** Asignaciones que la planilla gestiona: abiertas, manuales y sin reemplazo. */
const gestionables = (u: UsuarioInfo, ahora: Date) => u.asignaciones.filter((a) => abierta(a, ahora) && !a.reemplazoDe && a.origen !== "AD");

/** Nombre visible del rol en las listas (el código si hay dos con el mismo nombre). */
export function textosRoles(roles: RolInfo[]): Map<string, string> {
  const n = new Map<string, number>();
  for (const r of roles) n.set(sinTildes(r.nombre), (n.get(sinTildes(r.nombre)) ?? 0) + 1);
  return new Map(roles.map((r) => [r.id, (n.get(sinTildes(r.nombre)) ?? 0) > 1 ? `${r.nombre} (${r.codigo})` : r.nombre]));
}

export function columnasUsuarios(): ColumnaAdmin[] {
  const pares: ColumnaAdmin[] = [];
  for (let i = 1; i <= MAX_PARES; i++) {
    pares.push(
      { clave: `rol${i}`, titulo: `Rol ${i}`, editable: true, ancho: 30, lista: "roles", ayuda: "Rol del LIMS. Vacío = sin rol en este par." },
      {
        clave: `unidad${i}`,
        titulo: `Unidad del rol ${i}`,
        editable: true,
        ancho: 30,
        lista: "unidades",
        ayuda: "Unidad donde vale el rol. Déjela vacía si el rol es de todo el IDIC (Director, Recepción, Facturación…).",
      },
    );
  }
  return [
    {
      clave: "usuario",
      titulo: "Usuario",
      editable: true,
      soloNuevas: true,
      ancho: 22,
      ayuda: "Nombre de usuario para entrar al LIMS (letras, números, punto, guion). En las personas que ya existen no se cambia.",
    },
    { clave: "nombre", titulo: "Nombre completo", editable: true, ancho: 32, ayuda: "Nombre y apellidos. Obligatorio." },
    { clave: "correo", titulo: "Correo", editable: true, ancho: 30, ayuda: "Correo institucional. No puede repetirse entre personas." },
    { clave: "cargo", titulo: "Cargo", editable: true, ancho: 26, ayuda: "Cargo o función (texto libre)." },
    { clave: "unidad_principal", titulo: "Unidad principal", editable: true, ancho: 30, lista: "unidades", ayuda: "Unidad a la que pertenece la persona." },
    {
      clave: "estado",
      titulo: "Estado",
      editable: true,
      ancho: 11,
      opciones: ESTADOS_PLANILLA,
      ayuda: "Activo o Inactivo. Inactivo desactiva la cuenta (no se borra y se puede reactivar). Vacío en una fila nueva = Activo.",
    },
    ...pares,
    {
      clave: "copiar_de",
      titulo: "Copiar accesos de",
      editable: true,
      ancho: 32,
      lista: "plantillas",
      ayuda: "Opcional. Usuario plantilla cuyos roles se suman a la persona, llevados a su unidad principal cuando es del mismo tipo.",
    },
    { clave: "otros", titulo: "Otros roles (no se tocan)", editable: false, ancho: 40, ayuda: "Roles que la planilla no cambia: más de 4, reemplazos temporales o puestos por el Active Directory." },
  ];
}

/* ----------------------------------------------------------- generar --- */

export function definicionUsuarios(d: DatosUsuarios): DefinicionLibroAdmin {
  const ahora = d.ahora ?? new Date();
  const roles = new Map(d.roles.map((r) => [r.id, r]));
  const unidades = new Map(d.unidades.map((u) => [u.id, u]));
  const nombreRol = textosRoles(d.roles);
  const verUnidad = (id: string | null) => (id ? (unidades.get(id) ? textoUnidad(unidades.get(id)!) : "") : "");
  const personas = d.usuarios.filter((u) => !u.esPlantilla && !u.sistema).sort((a, b) => a.username.localeCompare(b.username, "es"));
  const filas = personas.map((u) => {
    const propias = gestionables(u, ahora).filter((a) => roles.has(a.rolId));
    const pares = propias.slice(0, MAX_PARES);
    const otras = [
      ...propias.slice(MAX_PARES),
      ...u.asignaciones.filter((a) => abierta(a, ahora) && (a.reemplazoDe || a.origen === "AD") && roles.has(a.rolId)),
    ];
    const valores: Record<string, string> = {
      usuario: u.username,
      nombre: u.nombre,
      correo: u.email ?? "",
      cargo: u.cargo ?? "",
      unidad_principal: verUnidad(u.unidadPrincipalId),
      estado: u.estado === "activo" ? "Activo" : u.estado === "bloqueado" ? "Bloqueado" : "Inactivo",
      copiar_de: "",
      otros: otras
        .map((a) => `${nombreRol.get(a.rolId)}${a.unidadId ? ` · ${unidades.get(a.unidadId)?.codigo ?? "?"}` : ""}${a.reemplazoDe ? " (reemplazo)" : a.origen === "AD" ? " (dominio)" : ""}`)
        .join("; "),
    };
    pares.forEach((a, i) => {
      valores[`rol${i + 1}`] = nombreRol.get(a.rolId) ?? "";
      valores[`unidad${i + 1}`] = verUnidad(a.unidadId);
    });
    return { id: u.id, base: pares.map((a) => clave(a.rolId, a.unidadId)).join(";"), valores };
  });
  const rolesLista = d.roles.filter((r) => r.activo && !esSuperadmin(r)).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  const unidadesLista = d.unidades.filter((u) => u.activa).sort((a, b) => a.codigo.localeCompare(b.codigo, "es"));
  const plantillas = d.usuarios.filter((u) => u.esPlantilla).sort((a, b) => a.username.localeCompare(b.username, "es"));
  return {
    tipo: TIPO_PLANILLA_USUARIOS,
    version: VERSION_PLANILLA_USUARIOS,
    titulo: "LIMS IDIC · Planilla de usuarios y roles",
    hojaDatos: HOJA_USUARIOS,
    nombreArchivo: "Planilla_usuarios_LIMS",
    columnas: columnasUsuarios(),
    filas,
    filasNuevas: FILAS_NUEVAS_USUARIOS,
    listas: [
      { nombre: "roles", titulo: "Roles", valores: rolesLista.map((r) => nombreRol.get(r.id)!) },
      { nombre: "roles_alcance", titulo: "¿Lleva unidad?", valores: rolesLista.map((r) => (alcanceDeRol(r) === "GLOBAL" ? "No: todo el IDIC" : "Sí")) },
      { nombre: "unidades", titulo: "Unidades", valores: unidadesLista.map(textoUnidad) },
      { nombre: "plantillas", titulo: "Usuarios plantilla", valores: plantillas.map(textoPlantilla) },
    ],
    instrucciones: [
      "Una fila por persona. Las personas que ya tienen cuenta vienen cargadas; para agregar a alguien, escriba en una fila vacía del final.",
      "Escriba solo en las celdas amarillas. Las columnas grises y las ocultas no se modifican: si se alteran, la fila se rechaza.",
      `Cada persona puede tener hasta ${MAX_PARES} pares «Rol + Unidad». Los roles y las unidades se eligen de las listas (hoja ${"Listas"}). Si un rol es de todo el IDIC, deje su unidad vacía.`,
      "Para quitar un rol, borre el rol y su unidad. El rol queda cerrado en el historial de la persona; no se borra.",
      "Para dar de baja a una persona, ponga su estado en Inactivo. Nunca se borra una cuenta: se desactiva y puede reactivarse.",
      "«Copiar accesos de» suma los roles de un usuario plantilla (perfil de ejemplo), llevados a la unidad principal de la persona cuando es del mismo tipo.",
      "Las cuentas nuevas reciben una contraseña temporal que el LIMS muestra una sola vez al aplicar la planilla, en un Excel aparte. La persona debe cambiarla en su primer ingreso.",
      "Al subir la planilla verá una vista previa con lo que se hará en cada fila y los errores con su causa. Nada se graba hasta que confirme, con un motivo.",
      "No incluya contraseñas en esta planilla.",
    ],
  };
}

function alcanceDeRol(r: RolInfo) {
  return alcanceDe({ rolCodigo: r.codigo, aliasDe: r.aliasDe, alcance: r.alcance, unidadId: null });
}

/* ----------------------------------------------------------- analizar --- */

const RE_USUARIO = /^[a-zA-Z0-9._-]+$/;
const RE_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function analizarUsuarios(leidas: FilaLeidaAdmin[], d: DatosUsuarios): { filas: FilaPlanUsuario[]; resumen: ReturnType<typeof resumenAdmin> } {
  const ahora = d.ahora ?? new Date();
  const roles = new Map(d.roles.map((r) => [r.id, r]));
  const unidades = new Map(d.unidades.map((u) => [u.id, u]));
  const nombreRol = textosRoles(d.roles);
  const porId = new Map(d.usuarios.map((u) => [u.id, u]));
  const porUsuario = new Map(d.usuarios.map((u) => [u.username.toLowerCase(), u]));
  const correoDe = new Map(d.usuarios.filter((u) => u.email).map((u) => [u.email!.toLowerCase(), u]));
  const opcionesRol = d.roles.map((r) => ({ valor: r, textos: [nombreRol.get(r.id)!, r.nombre, r.codigo] }));
  const opcionesUnidad = d.unidades.map((u) => ({ valor: u, textos: [textoUnidad(u), u.codigo, u.nombre] }));
  const opcionesPlantilla = d.usuarios.filter((u) => u.esPlantilla).map((u) => ({ valor: u, textos: [textoPlantilla(u), u.username, u.nombre] }));
  const unidadesCopia = new Map<string, UnidadCopia>(d.unidades.map((u) => [u.id, { id: u.id, codigo: u.codigo, nombre: u.nombre, tipo: u.tipo, activa: u.activa }]));
  const verPar = (rolId: string, unidadId: string | null) => `${nombreRol.get(rolId) ?? "?"} · ${unidadId ? unidades.get(unidadId)?.codigo ?? "?" : "todo el IDIC"}`;
  const aCopia = (a: AsignacionInfo): AsignacionCopia | null => {
    const r = roles.get(a.rolId);
    return r ? { id: a.id, rol: r, unidadId: a.unidadId, vigenteDesde: a.vigenteDesde, vigenteHasta: a.vigenteHasta, reemplazoDe: a.reemplazoDe ?? null, origen: a.origen ?? null } : null;
  };

  const vistosUsuario = new Map<string, number>();
  const vistosCorreo = new Map<string, number>();
  const out: FilaPlanUsuario[] = [];

  for (const l of leidas) {
    const c = l.celdas;
    const escrito = (k: string) => (c[k] ?? "").trim();
    const username = escrito("usuario");
    const errores: string[] = [];
    const avisos: string[] = [];
    const fila = (estado: FilaPlanUsuario["estado"], extra: Partial<FilaPlanUsuario> = {}): FilaPlanUsuario => ({
      filaExcel: l.filaExcel,
      etiqueta: [username || "(sin usuario)", escrito("nombre")].filter(Boolean).join(" · "),
      username,
      estado,
      errores,
      cambios: [],
      avisos,
      acciones: [],
      ...extra,
    });

    let u: UsuarioInfo | undefined;
    if (l.id) {
      u = porId.get(l.id);
      if (!u) {
        errores.push("Esta persona ya no existe en el LIMS. Descargue una planilla nueva.");
        out.push(fila("error"));
        continue;
      }
      if (username && username.toLowerCase() !== u.username.toLowerCase()) {
        errores.push(`El usuario de una cuenta existente no se cambia (era «${u.username}»). Para otra persona use una fila nueva.`);
        out.push(fila("error"));
        continue;
      }
    } else if (username) {
      // Fila agregada para alguien que ya tiene cuenta (p. ej. la misma planilla subida dos veces): se compara con su cuenta.
      u = porUsuario.get(username.toLowerCase());
    }
    const nombreUsuario = u?.username ?? username;
    const etiquetaFila = () => [nombreUsuario || "(sin usuario)", escrito("nombre") || u?.nombre].filter(Boolean).join(" · ");

    if (u?.esPlantilla) {
      out.push(fila("omitida", { etiqueta: etiquetaFila(), username: nombreUsuario, avisos: ["Es un usuario plantilla (perfil de ejemplo): se ajusta en su ficha, no con la planilla."] }));
      continue;
    }
    if (u?.sistema) {
      out.push(fila("omitida", { etiqueta: etiquetaFila(), username: nombreUsuario, avisos: ["Es un usuario de sistema (Super Administrador o cuenta de servicio): no se gestiona con la planilla."] }));
      continue;
    }

    // Usuario
    if (!u) {
      if (!username) errores.push("Falta el usuario (columna «Usuario»).");
      else if (username.length < 3 || username.length > 60) errores.push("El usuario debe tener entre 3 y 60 caracteres.");
      else if (!RE_USUARIO.test(username)) errores.push("El usuario solo admite letras sin tildes, números, punto, guion y guion bajo.");
      else if (/^plantilla\./i.test(username)) errores.push("Los usuarios «plantilla.…» están reservados para los perfiles de ejemplo.");
    }
    const llave = nombreUsuario.toLowerCase();
    if (llave) {
      if (vistosUsuario.has(llave)) errores.push(`La persona «${nombreUsuario}» está repetida (también en la fila ${vistosUsuario.get(llave)}).`);
      else vistosUsuario.set(llave, l.filaExcel);
    }

    // Datos
    const nombre = escrito("nombre");
    if (nombre.length < 2) errores.push("Falta el nombre completo.");
    else if (nombre.length > 200) errores.push("El nombre completo admite como máximo 200 caracteres.");
    const correo = escrito("correo");
    if (correo) {
      if (!RE_CORREO.test(correo) || correo.length > 200) errores.push(`El correo «${correo}» no tiene un formato válido.`);
      else {
        const k = correo.toLowerCase();
        const otro = correoDe.get(k);
        if (vistosCorreo.has(k)) errores.push(`Correo repetido: «${correo}» ya está en la fila ${vistosCorreo.get(k)}.`);
        else if (otro && otro.id !== u?.id) errores.push(`Correo repetido: «${correo}» ya lo usa ${otro.username}.`);
        vistosCorreo.set(k, l.filaExcel);
      }
    }
    const cargo = escrito("cargo");
    if (cargo.length > 200) errores.push("El cargo admite como máximo 200 caracteres.");
    let unidadPrincipal: UnidadInfo | null = null;
    if (escrito("unidad_principal")) {
      unidadPrincipal = buscarOpcion(escrito("unidad_principal"), opcionesUnidad);
      if (!unidadPrincipal) errores.push(`La unidad principal «${escrito("unidad_principal")}» no existe. Elíjala de la lista.`);
      else if (!unidadPrincipal.activa && unidadPrincipal.id !== u?.unidadPrincipalId) errores.push(`La unidad ${unidadPrincipal.codigo} está inactiva.`);
    }
    const estadoTxt = sinTildes(escrito("estado"));
    let estado: "activo" | "inactivo" | null = null;
    if (estadoTxt === "activo" || estadoTxt === "activa") estado = "activo";
    else if (estadoTxt === "inactivo" || estadoTxt === "inactiva") estado = "inactivo";
    else if (estadoTxt === "bloqueado" || estadoTxt === "bloqueada") {
      if (u?.estado !== "bloqueado") errores.push("«Bloqueado» no se elige en la planilla: use Activo o Inactivo.");
    } else if (estadoTxt) errores.push(`Estado «${escrito("estado")}» no válido: use Activo o Inactivo.`);

    // Roles
    const deseados = new Map<string, { rolId: string; unidadId: string | null; origen: string }>();
    for (let i = 1; i <= MAX_PARES; i++) {
      const rt = escrito(`rol${i}`);
      const ut = escrito(`unidad${i}`);
      if (!rt && !ut) continue;
      if (!rt) {
        errores.push(`Par ${i}: hay unidad («${ut}») pero falta el rol.`);
        continue;
      }
      const rol = buscarOpcion(rt, opcionesRol);
      if (!rol) {
        errores.push(`Rol ${i}: «${rt}» no existe. Elíjalo de la lista.`);
        continue;
      }
      if (esSuperadmin(rol)) {
        errores.push(`Rol ${i}: ${rol.nombre} no se asigna por planilla; lo da otro Super Administrador en la ficha.`);
        continue;
      }
      const yaLoTiene = !!u && gestionables(u, ahora).some((a) => a.rolId === rol.id);
      if (!rol.activo && !yaLoTiene) {
        errores.push(`Rol ${i}: ${rol.nombre} está desactivado y no se puede asignar.`);
        continue;
      }
      const alcance = alcanceDeRol(rol);
      let unidad: UnidadInfo | null = null;
      if (ut) {
        unidad = buscarOpcion(ut, opcionesUnidad);
        if (!unidad) {
          errores.push(`Unidad del rol ${i}: «${ut}» no existe. Elíjala de la lista.`);
          continue;
        }
      }
      // Un par que la persona ya tiene tal cual se respeta aunque hoy no siga la
      // regla de alcance (datos cargados antes): no se toca y solo se avisa.
      const yaTieneElPar = !!u && gestionables(u, ahora).some((a) => a.rolId === rol.id && (a.unidadId ?? null) === (unidad?.id ?? null));
      if (yaTieneElPar && ((alcance === "GLOBAL" && unidad) || (alcance !== "GLOBAL" && !unidad) || (unidad && !unidad.activa))) {
        avisos.push(`Par ${i} (${verPar(rol.id, unidad?.id ?? null)}): ya lo tiene así y se mantiene, aunque ${alcance === "GLOBAL" && unidad ? `${rol.nombre} vale en todo el IDIC y no necesita unidad` : unidad && !unidad.activa ? `la unidad ${unidad.codigo} está inactiva` : `${rol.nombre} debería llevar unidad`}.`);
        deseados.set(clave(rol.id, unidad?.id ?? null), { rolId: rol.id, unidadId: unidad?.id ?? null, origen: "planilla" });
        continue;
      }
      if (alcance === "GLOBAL" && unidad) {
        errores.push(`Unidad del rol ${i}: no corresponde. ${rol.nombre} vale en todo el IDIC; deje la unidad vacía.`);
        continue;
      }
      if (alcance !== "GLOBAL" && !unidad) {
        errores.push(`Unidad del rol ${i}: ${rol.nombre} vale en una unidad; indique cuál.`);
        continue;
      }
      if (unidad && !unidad.activa) {
        errores.push(`Unidad del rol ${i}: ${unidad.codigo} está inactiva.`);
        continue;
      }
      const k = clave(rol.id, unidad?.id ?? null);
      if (deseados.has(k)) avisos.push(`El par ${i} (${verPar(rol.id, unidad?.id ?? null)}) está repetido en la fila: se toma una vez.`);
      deseados.set(k, { rolId: rol.id, unidadId: unidad?.id ?? null, origen: "planilla" });
    }

    // Copiar accesos de
    const copiarTxt = escrito("copiar_de");
    if (copiarTxt) {
      const p = buscarOpcion(copiarTxt, opcionesPlantilla);
      if (!p) errores.push(`«Copiar accesos de»: «${copiarTxt}» no es un usuario plantilla. Elíjalo de la lista.`);
      else {
        const plan = planificarCopia({
          delegacion: { modo: "total", actorId: d.actorId },
          actorEsSuperadmin: false,
          destinoId: u?.id ?? "(nueva)",
          origen: { asignaciones: p.asignaciones.map(aCopia).filter((x): x is AsignacionCopia => !!x), puntuales: [], jefaturas: 0, esPlantilla: true },
          destino: { asignaciones: (u?.asignaciones ?? []).map(aCopia).filter((x): x is AsignacionCopia => !!x), puntuales: [] },
          unidades: unidadesCopia,
          unidadDestinoId: unidadPrincipal?.id ?? u?.unidadPrincipalId ?? null,
          ahora,
        });
        for (const b of plan.bloqueos) errores.push(`«Copiar accesos de» ${p.username}: ${b}`);
        for (const f of plan.roles)
          if (f.accion === "crear" || f.accion === "reabrir" || f.accion === "ya_tiene" || f.accion === "duplicada") {
            const k = clave(f.rol.id, f.unidadDestino?.id ?? null);
            if (!deseados.has(k)) deseados.set(k, { rolId: f.rol.id, unidadId: f.unidadDestino?.id ?? null, origen: p.username });
          }
        if (!plan.roles.length) avisos.push(`El usuario plantilla ${p.username} no tiene roles vigentes que copiar.`);
      }
    }

    if (errores.length) {
      out.push(fila("error", { etiqueta: etiquetaFila(), username: nombreUsuario }));
      continue;
    }

    const acciones: AccionUsuario[] = [];
    const cambios: string[] = [];
    if (!u) {
      acciones.push({ t: "crear", username, nombre, email: correo || null, cargo: cargo || null, estado: estado ?? "activo", unidadPrincipalId: unidadPrincipal?.id ?? null });
      cambios.push(`Crear la cuenta «${username}» con contraseña temporal (debe cambiarla en su primer ingreso)${estado === "inactivo" ? ", inactiva" : ""}.`);
      for (const x of deseados.values()) {
        acciones.push({ t: "agregar_rol", usuarioId: null, username, rolId: x.rolId, unidadId: x.unidadId, reabreId: null });
        cambios.push(`Dar el rol ${verPar(x.rolId, x.unidadId)}${x.origen !== "planilla" ? ` (copiado de ${x.origen})` : ""}.`);
      }
    } else {
      const campos: Extract<AccionUsuario, { t: "datos" }>["campos"] = {};
      const igual = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();
      if (!igual(nombre, u.nombre)) {
        campos.nombreCompleto = nombre;
        cambios.push(`Nombre: ${u.nombre} → ${nombre}.`);
      }
      if ((correo || "").toLowerCase() !== (u.email ?? "").toLowerCase()) {
        campos.email = correo || null;
        cambios.push(`Correo: ${u.email || "—"} → ${correo || "—"}.`);
      }
      if (!igual(cargo, u.cargo)) {
        campos.cargo = cargo || null;
        cambios.push(`Cargo: ${u.cargo || "—"} → ${cargo || "—"}.`);
      }
      if ((unidadPrincipal?.id ?? null) !== (u.unidadPrincipalId ?? null)) {
        campos.unidadPrincipalId = unidadPrincipal?.id ?? null;
        cambios.push(`Unidad principal: ${u.unidadPrincipalId ? unidades.get(u.unidadPrincipalId)?.codigo ?? "?" : "—"} → ${unidadPrincipal?.codigo ?? "—"}.`);
      }
      if (Object.keys(campos).length) acciones.push({ t: "datos", usuarioId: u.id, username: u.username, campos });

      if (estado === "inactivo" && u.estado !== "inactivo") {
        if (u.id === d.actorId) {
          errores.push("No puede desactivar su propia cuenta.");
          out.push(fila("error", { etiqueta: etiquetaFila(), username: nombreUsuario }));
          continue;
        }
        acciones.push({ t: "estado", usuarioId: u.id, username: u.username, estado: "inactivo" });
        cambios.push("Desactivar la cuenta (no se borra; se puede reactivar). Se cierran sus sesiones abiertas.");
      } else if (estado === "activo" && u.estado === "inactivo") {
        acciones.push({ t: "estado", usuarioId: u.id, username: u.username, estado: "activo" });
        cambios.push("Reactivar la cuenta.");
      } else if (estado === "activo" && u.estado === "bloqueado") {
        avisos.push("La cuenta está bloqueada: se desbloquea en su ficha (Administración › Usuarios), no con la planilla.");
      }

      const tiene = gestionables(u, ahora);
      const tieneClaves = new Set(tiene.map((a) => clave(a.rolId, a.unidadId)));
      for (const [k, x] of deseados) {
        if (tieneClaves.has(k)) continue;
        // Una asignación cerrada con el mismo rol y unidad se reabre (índice único usuario+rol+unidad).
        const cerrada = u.asignaciones.find((a) => clave(a.rolId, a.unidadId) === k && !abierta(a, ahora));
        const deOtroOrigen = u.asignaciones.find((a) => clave(a.rolId, a.unidadId) === k && abierta(a, ahora));
        if (deOtroOrigen) continue; // reemplazo temporal o del dominio: ya lo tiene
        acciones.push({ t: "agregar_rol", usuarioId: u.id, username: u.username, rolId: x.rolId, unidadId: x.unidadId, reabreId: cerrada?.id ?? null });
        cambios.push(`Dar el rol ${verPar(x.rolId, x.unidadId)}${x.origen !== "planilla" ? ` (copiado de ${x.origen})` : ""}.`);
      }
      const base = new Set(l.base ? l.base.split(";").filter(Boolean) : []);
      for (const a of tiene) {
        const k = clave(a.rolId, a.unidadId);
        if (!base.has(k) || deseados.has(k)) continue;
        acciones.push({ t: "quitar_rol", usuarioId: u.id, username: u.username, asignacionId: a.id, rolId: a.rolId, unidadId: a.unidadId });
        cambios.push(`Quitar el rol ${verPar(a.rolId, a.unidadId)} (se cierra hoy y queda en el historial).`);
      }
    }
    out.push(fila(acciones.length ? "listo" : "sin_cambios", { etiqueta: etiquetaFila(), username: nombreUsuario, acciones, cambios }));
  }
  return { filas: out, resumen: resumenAdmin(out) };
}
