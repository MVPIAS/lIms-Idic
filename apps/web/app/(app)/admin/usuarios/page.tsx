"use client";

/**
 * /admin/usuarios · Personas con acceso al LIMS.
 * Tabla con filtros (unidad en árbol, rol, estado) y panel lateral por persona:
 * Datos · Roles y alcance (asignaciones rol+unidad, subrogancias con fecha) · Permisos
 * puntuales · Acciones (activar/desactivar, restablecer contraseña).
 *
 * Usuarios plantilla (perfiles de ejemplo, align_usuarios_plantilla_1012.sql):
 * no son personas ni inician sesión; salen solo con el filtro «Plantillas» y con
 * la insignia «Plantilla». Sirven de origen en la pestaña «Copiar accesos».
 *
 * Administración delegada (admin.usuarios.departamento, jefe de departamento):
 * la misma pantalla, acotada a las personas de su departamento, con solo los
 * roles que puede asignar y sin alta de cuentas, datos, contraseñas ni bloqueos.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import DataTable, { type DataColumn } from "@/components/DataTable";
import {
  ALCANCE, NIVELES_ROL, NIVEL_ROL, adminApi, descendientes, fechaCorta, metaTipo, rolesAsignables, textoAlcance, vigente,
  type Asignacion, type Delegacion, type OrigenCopia, type PermisoCatalogo, type PermisoPuntual, type PlanCopia, type Rol, type Unidad, type Usuario,
} from "@/lib/admin";
import PlanillaAdminExcel from "@/components/admin/PlanillaAdminExcel";
import {
  AdminGuard, CabeceraAdmin, Campo, Drawer, EstadoError, EstadoVacio, IconoUnidad, SkeletonLineas,
  copiar, useCarga, useConfirm, useToast,
} from "@/components/admin/ui";
import { SelectorUnidad, iniciales } from "@/components/admin/Selectores";

export default function UsuariosAdminPage() {
  return (
    <AdminGuard permiso={["admin.usuarios", "admin.usuarios.departamento"]}>
      <Usuarios />
    </AdminGuard>
  );
}

function Usuarios() {
  const usuarios = useCarga(() => adminApi.usuarios());
  // Qué administra quien entra: todo (Administración) o su departamento (delegada).
  const acceso = useCarga(async () => {
    const deleg: Delegacion | null = await adminApi.delegacion().catch(() => null);
    const delegada = deleg?.usuarios?.modo === "departamento";
    // El jefe de departamento no tiene admin.roles: los roles que puede asignar vienen con la delegación.
    const roles: Rol[] = delegada
      ? (deleg!.roles.filter((r) => r.asignable) as unknown as Rol[])
      : await adminApi.roles();
    return { deleg, delegada, roles };
  });
  const roles = { data: acceso.data?.roles ?? null, error: acceso.error };
  const unidadesTodas = useCarga(() => adminApi.unidades());
  const delegada = !!acceso.data?.delegada;
  const rama = acceso.data?.deleg?.usuarios?.unidades ?? null;
  const unidades = useMemo(() => {
    if (!delegada || !rama) return unidadesTodas;
    const ids = new Set(rama.map((u) => u.id));
    return { ...unidadesTodas, data: (unidadesTodas.data ?? []).filter((u) => ids.has(u.id)) };
  }, [delegada, rama, unidadesTodas]);
  const [externo, setExterno] = useState<Usuario | null>(null);

  const [fUnidad, setFUnidad] = useState<string | null>(null);
  const [conDependientes, setConDependientes] = useState(true);
  const [fRol, setFRol] = useState("");
  const [fEstado, setFEstado] = useState<"todos" | "activos" | "inactivos" | "bloqueados" | "plantillas">("activos");
  const [fSinRol, setFSinRol] = useState(false);
  // Fichas creadas por el Active Directory que esperan su perfil.
  const [fSinPerfil, setFSinPerfil] = useState(false);
  const [selId, setSelId] = useState<string | null>(null);
  const [creando, setCreando] = useState(false);
  const [tabInicial, setTabInicial] = useState<Tab>("datos");
  const [verPlanilla, setVerPlanilla] = useState(false);

  // ?unidad=<id> (enlace desde Estructura) · ?sinRol=1 y ?estado=bloqueado (tarjetas de Mi bandeja:
  // bloqueadas por el administrador o por intentos fallidos).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("unidad")) setFUnidad(p.get("unidad"));
    if (p.get("sinRol") === "1") { setFSinRol(true); setFEstado("todos"); }
    if (p.get("sinPerfil") === "1") setFSinPerfil(true);
    if (p.get("estado") === "bloqueado") setFEstado("bloqueados");
    else if (p.get("estado") === "plantillas") setFEstado("plantillas");
    else if (p.get("estado") === "inactivos") setFEstado("inactivos");
  }, []);

  const listaRoles: Rol[] = roles.data ?? [];
  const listaUnidades: Unidad[] = unidades.data ?? [];
  const rolPorId = useMemo(() => new Map(listaRoles.map((r) => [r.id, r])), [listaRoles]);

  const filtrados = useMemo(() => {
    // Las plantillas no son personas: solo salen con el filtro «Plantillas» (y no cuentan en los demás).
    let out = (usuarios.data ?? []).filter((u) => (fEstado === "plantillas") === !!u.esPlantilla);
    if (fEstado === "bloqueados") out = out.filter((u) => u.bloqueado);
    else if (fEstado === "activos" || fEstado === "inactivos") out = out.filter((u) => u.activo === (fEstado === "activos"));
    if (fSinRol) out = out.filter((u) => u.asignaciones.length === 0);
    if (fSinPerfil) out = out.filter((u) => u.origen === "AD" && u.sinPerfil);
    if (fRol) out = out.filter((u) => u.asignaciones.some((a) => a.rol.id === fRol));
    if (fUnidad) {
      const ids = conDependientes ? descendientes(fUnidad, listaUnidades) : new Set<string>();
      ids.add(fUnidad);
      out = out.filter((u) => u.asignaciones.some((a) => a.unidad && ids.has(a.unidad.id)));
    }
    return out;
  }, [usuarios.data, fEstado, fRol, fSinRol, fSinPerfil, fUnidad, conDependientes, listaUnidades]);
  const nSinPerfil = useMemo(() => (usuarios.data ?? []).filter((u) => u.origen === "AD" && u.sinPerfil && u.activo && !u.esPlantilla).length, [usuarios.data]);
  const nPlantillas = useMemo(() => (usuarios.data ?? []).filter((u) => u.esPlantilla).length, [usuarios.data]);

  const sel = selId ? (usuarios.data ?? []).find((u) => u.id === selId) ?? (externo?.id === selId ? externo : null) : null;

  const columnas: DataColumn[] = [
    {
      key: "nombre", label: "Nombre",
      render: (u: Usuario) => (
        <div className="flex items-center gap-2">
          <span className={`inline-flex w-7 h-7 rounded-full text-white text-[10px] font-bold items-center justify-center shrink-0 ${u.activo ? "bg-[var(--accent)]" : "bg-slate-400"}`}>{iniciales(u.nombre)}</span>
          <div className="min-w-0">
            <div className="font-semibold truncate">{u.nombre}</div>
            {u.email && <div className="text-[11px] text-[var(--muted)] truncate">{u.email}</div>}
          </div>
        </div>
      ),
    },
    {
      key: "username", label: "Usuario",
      render: (u: Usuario) => (
        <span className="inline-flex items-center gap-1">
          <span className="codigo">{u.username}</span>
          {u.esPlantilla && <span className="pill purple" title="Perfil de ejemplo para «Copiar accesos de…». No es una persona y no inicia sesión.">Plantilla</span>}
          {u.origen === "AD" && !u.esPlantilla && <span className="pill gray" title="Entra con su cuenta del dominio (Active Directory)">Dominio</span>}
        </span>
      ),
    },
    { key: "cargo", label: "Cargo", value: (u: Usuario) => u.cargo ?? "", render: (u: Usuario) => u.cargo || <span className="text-[var(--muted)]">—</span> },
    {
      key: "roles", label: "Roles · Unidad", sortable: false,
      value: (u: Usuario) => u.asignaciones.map((a) => `${a.rol.nombre} ${a.rol.codigo} ${a.unidad?.codigo ?? "IDIC"}`).join(" "),
      render: (u: Usuario) => (
        <div className="flex flex-wrap gap-1">
          {u.origen === "AD" && u.sinPerfil
            ? <span className="pill amber" title={u.departamento ? `Departamento en el directorio: ${u.departamento}` : undefined}>Sin perfil asignado</span>
            : u.asignaciones.length === 0 && <span className="pill amber">Sin rol</span>}
          {u.asignaciones.map((a) => <ChipAsignacion key={a.id} a={a} />)}
        </div>
      ),
    },
    {
      key: "activo", label: "Estado", value: (u: Usuario) => (u.esPlantilla ? "Plantilla" : u.bloqueado ? "Bloqueado" : u.activo ? "Activo" : "Inactivo"),
      render: (u: Usuario) => u.esPlantilla
        ? <span className="pill purple" title="No inicia sesión: sirve para copiar sus accesos a una persona">Plantilla</span>
        : u.bloqueado
        ? <span className="pill red" title={u.motivoBloqueo ?? undefined}>Bloqueado</span>
        : <span className={`pill ${u.activo ? "green" : "gray"}`}>{u.activo ? "Activo" : "Inactivo"}</span>,
    },
  ];

  const recargarTodo = async () => { await usuarios.recargar(true); };

  return (
    <div>
      <CabeceraAdmin icono="👥" titulo={delegada ? "Usuarios de mi departamento" : "Usuarios"}
        subtitulo={delegada
          ? <>Personas con roles en {rama?.length ? rama.filter((u) => u.tipo === "DEPARTAMENTO").map((u) => u.codigo).join(", ") || rama[0].codigo : "su departamento"} y sus unidades. Puede asignar y cerrar roles de su departamento, fijar vigencias, subrogancias y permisos puntuales. Las cuentas nuevas, los datos personales y las contraseñas los gestiona Administración.</>
          : "Cada persona puede tener varios roles, cada uno en una unidad (p. ej. «Analista · LCC»). El rol define qué puede hacer; la unidad, qué ve."}
        acciones={delegada
          ? <BuscarPersona onElegir={(u) => { setExterno(u); setCreando(false); setTabInicial("roles"); setSelId(u.id); }} />
          : <>
              <button className="btn outline sm" onClick={() => setVerPlanilla((v) => !v)} aria-expanded={verPlanilla}>📊 Planilla Excel de usuarios</button>
              <button className="btn primary sm" onClick={() => { setCreando(true); setSelId(null); }} disabled={!!usuarios.error}>＋ Nuevo usuario</button>
            </>} />

      {verPlanilla && !delegada && (
        <PlanillaAdminExcel tipo="usuarios" titulo="📊 Planilla Excel de usuarios"
          onAplicado={recargarTodo}
          explicacion={<>Descargue la planilla con las personas actuales, complétela (datos, estado y hasta 4 roles con su unidad por persona; las personas nuevas van en las filas vacías del final) y súbala. Verá qué se hará en cada fila antes de aplicar. Nadie se borra: <b>Inactivo</b> desactiva la cuenta. Los usuarios plantilla y los de sistema no van en la planilla.</>} />
      )}

      {usuarios.error ? <EstadoError error={usuarios.error} onReintentar={() => usuarios.recargar()} recurso="la lista de usuarios (/usuarios)" /> : (
        <>
          <div className="card" style={{ padding: 12 }}>
            <div className="grid gap-3 md:grid-cols-[minmax(220px,1.4fr)_minmax(180px,1fr)_minmax(140px,.6fr)] items-end">
              <Campo label="Unidad">
                <SelectorUnidad unidades={listaUnidades} value={fUnidad} onChange={setFUnidad} nulo="Todas las unidades"
                  disabled={!!unidades.error} ariaLabel="Filtrar por unidad" />
              </Campo>
              <Campo label="Rol">
                <select value={fRol} onChange={(e) => setFRol(e.target.value)} aria-label="Filtrar por rol">
                  <option value="">Todos los roles</option>
                  {NIVELES_ROL.map((n) => {
                    const rs = listaRoles.filter((r) => r.nivel === n.value && ((r as any).activo !== false || r.id === fRol)); // TR-02: solo roles vigentes
                    return rs.length ? (
                      <optgroup key={n.value} label={n.grupo}>
                        {rs.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
                      </optgroup>
                    ) : null;
                  })}
                </select>
              </Campo>
              <Campo label="Estado">
                <select value={fEstado} onChange={(e) => setFEstado(e.target.value as any)} aria-label="Filtrar por estado">
                  <option value="activos">Activos</option>
                  <option value="inactivos">Inactivos</option>
                  <option value="bloqueados">Bloqueados</option>
                  <option value="todos">Todos</option>
                  <option value="plantillas">Plantillas{nPlantillas ? ` (${nPlantillas})` : ""}</option>
                </select>
              </Campo>
            </div>
            <div className="flex gap-3 items-center mt-2 flex-wrap text-[12px]">
              {fUnidad && (
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={conDependientes} onChange={(e) => setConDependientes(e.target.checked)} />
                  Incluir unidades dependientes
                </label>
              )}
              {fSinRol && (
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={fSinRol} onChange={(e) => setFSinRol(e.target.checked)} />
                  Solo personas sin rol
                </label>
              )}
              {(fSinPerfil || nSinPerfil > 0) && (
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={fSinPerfil} onChange={(e) => setFSinPerfil(e.target.checked)} />
                  Solo cuentas del dominio sin perfil asignado{nSinPerfil > 0 ? ` (${nSinPerfil})` : ""}
                </label>
              )}
              {(fUnidad || fRol || fSinRol || fSinPerfil || fEstado !== "activos") && (
                <button className="text-[var(--accent)] font-semibold" onClick={() => { setFUnidad(null); setFRol(""); setFSinRol(false); setFSinPerfil(false); setFEstado("activos"); }}>Limpiar filtros</button>
              )}
              {fEstado === "plantillas" && (
                <span className="text-[var(--muted)]">
                  Perfiles de ejemplo (no son personas, no inician sesión ni firman). Para dar sus accesos a alguien, abra la ficha de la persona › «Copiar accesos».
                </span>
              )}
              {unidades.error ? <span className="text-[var(--amber)]">No se pudo cargar la estructura para filtrar por unidad.</span> : null}
            </div>
          </div>

          {usuarios.cargando ? <div className="card"><SkeletonLineas n={8} /></div> : (
            <DataTable
              columns={columnas}
              rows={filtrados}
              onRowClick={(u) => { setCreando(false); setTabInicial("datos"); setSelId(u.id); }}
              searchKeys={["nombre", "username", "cargo", "roles"]}
              vacio={(usuarios.data ?? []).length === 0
                ? <EstadoVacio icono="👥" titulo="Aún no hay usuarios" texto="Crea el primero con «Nuevo usuario»." />
                : <EstadoVacio icono="🔎" titulo="Nadie coincide con los filtros" texto="Prueba con otra unidad, rol o estado." />}
            />
          )}
        </>
      )}

      <Drawer abierto={creando || !!sel} onClose={() => { setCreando(false); setSelId(null); }}
        titulo={creando ? "Nuevo usuario" : sel?.nombre ?? ""}
        subtitulo={creando ? "Complete los datos básicos; luego podrá asignarle roles." : sel ? <><span className="codigo">{sel.username}</span>{sel.cargo ? ` · ${sel.cargo}` : ""}</> : null}>
        {(creando || sel) && (
          <PanelUsuario key={creando ? "nuevo" : sel!.id} usuario={creando ? null : sel} roles={listaRoles} rolPorId={rolPorId}
            unidades={listaUnidades} onCambio={recargarTodo} tabInicial={tabInicial} delegada={delegada}
            onCreado={async (id) => { await recargarTodo(); setCreando(false); setTabInicial("roles"); setSelId(id); }} />
        )}
      </Drawer>
    </div>
  );
}

function ChipAsignacion({ a }: { a: Asignacion }) {
  const v = vigente(a);
  const temporal = !!a.vigenteHasta /* el backend siempre fija vigenteDesde (alta); temporal = con fecha de término */;
  const m = a.unidad ? metaTipo(a.unidad.tipo) : null;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-[1px] text-[11px] font-semibold border ${
      v === "vencida" ? "bg-slate-100 text-slate-400 border-slate-200 line-through" : temporal ? "bg-[#fff0d4] text-[#7a4b00] border-[#f3d9a6]" : "bg-[#e3edff] text-[#1c4ba6] border-[#c9dafc]"}`}
      title={temporal ? `Temporal ${fechaCorta(a.vigenteDesde)} → ${fechaCorta(a.vigenteHasta)}` : undefined}>
      {temporal && <span aria-hidden>⏳</span>}
      {a.rol.nombre} · {a.unidad ? <><span style={{ color: m?.color }}>{m?.icono}</span>{a.unidad.codigo}</> : "IDIC"}
    </span>
  );
}

type Tab = "datos" | "roles" | "copiar" | "reemplazos" | "puntuales" | "acciones";

function PanelUsuario({ usuario, roles, rolPorId, unidades, onCambio, onCreado, tabInicial = "datos", delegada = false }: {
  usuario: Usuario | null; roles: Rol[]; rolPorId: Map<string, Rol>; unidades: Unidad[];
  onCambio: () => Promise<void>; onCreado: (id: string) => Promise<void>; tabInicial?: Tab;
  /** Administración delegada: sin pestaña Acciones y con Datos de solo lectura. */
  delegada?: boolean;
}) {
  const [tab, setTab] = useState<Tab>(tabInicial);
  const creando = !usuario;
  const plantilla = !!usuario?.esPlantilla;
  const pestanas = ([
    ["datos", "Datos"], ["roles", `Roles y alcance (${usuario?.asignaciones.length ?? 0})`], ["copiar", "Copiar accesos"], ["reemplazos", "Reemplazos"],
    ["puntuales", "Permisos puntuales"], ["acciones", "Acciones"],
  ] as [Tab, string][])
    .filter(([k]) => !(delegada && k === "acciones"))
    // Una plantilla no copia ni recibe accesos copiados, no reemplaza a nadie y no tiene cuenta que gestionar.
    .filter(([k]) => !(plantilla && (k === "copiar" || k === "reemplazos" || k === "acciones")));
  return (
    <div>
      {!creando && (
        <div className="tabs mb-3" role="tablist">
          {pestanas.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      )}
      {(creando || tab === "datos") && (delegada && usuario ? <DatosSoloLectura usuario={usuario} /> : <TabDatos usuario={usuario} onCambio={onCambio} onCreado={onCreado} />)}
      {plantilla && (
        <div className="card text-[12px]" style={{ background: "#f4efff", borderColor: "#dccff7", padding: 10 }}>
          <b>Usuario plantilla.</b> Es un perfil de ejemplo, no una persona: no tiene contraseña, no inicia sesión, no firma y no aparece en
          bandejas ni en la asignación de OT. Para dar estos accesos a alguien, abra la ficha de la persona › «Copiar accesos».
          {delegada ? " Sus roles los ajusta Administración." : ""}
        </div>
      )}
      {!creando && tab === "copiar" && usuario && <TabCopiar usuario={usuario} unidades={unidades} onCambio={onCambio} />}
      {!creando && tab === "roles" && <TabRoles usuario={usuario} roles={roles} rolPorId={rolPorId} unidades={unidades} onCambio={onCambio} delegada={delegada} />}
      {!creando && tab === "reemplazos" && <TabReemplazos usuario={usuario} onCambio={onCambio} />}
      {!creando && tab === "puntuales" && <TabPuntuales usuario={usuario} unidades={unidades} delegada={delegada} />}
      {!creando && !delegada && tab === "acciones" && <TabAcciones usuario={usuario} onCambio={onCambio} />}
    </div>
  );
}

/** Datos de la persona para el jefe de departamento: los cambia Administración. */
function DatosSoloLectura({ usuario }: { usuario: Usuario }) {
  return (
    <div className="card">
      <div className="grid gap-2 sm:grid-cols-2 text-[13px]">
        <div><div className="text-[11px] text-[var(--muted)]">Nombre completo</div>{usuario.nombre}</div>
        <div><div className="text-[11px] text-[var(--muted)]">Usuario</div><span className="codigo">{usuario.username}</span></div>
        <div><div className="text-[11px] text-[var(--muted)]">Correo</div>{usuario.email || "—"}</div>
        <div><div className="text-[11px] text-[var(--muted)]">Cargo / grado</div>{usuario.cargo || "—"}</div>
      </div>
      <p className="text-[11.5px] text-[var(--muted)] mt-3" style={{ marginBottom: 0 }}>
        Los datos personales, la contraseña y el estado de la cuenta los cambia Administración.
        {usuario.otrasAsignaciones ? ` Esta persona tiene además ${usuario.otrasAsignaciones} rol(es) fuera de su departamento, que no se muestran aquí.` : ""}
      </p>
    </div>
  );
}

/**
 * Jefe de departamento: busca a una persona que aún no tiene roles en su
 * departamento (p. ej. recién creada por Administración) para darle el primero.
 */
function BuscarPersona({ onElegir }: { onElegir: (u: Usuario) => void }) {
  const toast = useToast();
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ id: string; username: string; nombre: string; cargo: string | null }[]>([]);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (t.current) clearTimeout(t.current);
    if (q.trim().length < 2) { setRes([]); return; }
    t.current = setTimeout(() => { adminApi.candidatos(q.trim()).then(setRes).catch((e) => toast.error(e)); }, 250);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!abierto) return <button className="btn primary sm" onClick={() => setAbierto(true)}>＋ Dar un rol a otra persona</button>;
  return (
    <div className="relative">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre o usuario (mín. 2 letras)" aria-label="Buscar persona"
        style={{ minWidth: 260 }} onKeyDown={(e) => { if (e.key === "Escape") setAbierto(false); }} />
      {res.length > 0 && (
        <div className="absolute right-0 z-20 mt-1 w-[320px] max-h-[260px] overflow-auto rounded-md border border-[var(--line)] bg-white shadow-lg">
          {res.map((u) => (
            <button key={u.id} className="block w-full text-left px-3 py-2 text-[12.5px] hover:bg-slate-50"
              onClick={() => { setAbierto(false); setQ(""); onElegir({ id: u.id, username: u.username, nombre: u.nombre, cargo: u.cargo, activo: true, asignaciones: [] }); }}>
              <b>{u.nombre}</b> <span className="codigo">{u.username}</span>{u.cargo ? <span className="text-[var(--muted)]"> · {u.cargo}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TabDatos({ usuario, onCambio, onCreado }: { usuario: Usuario | null; onCambio: () => Promise<void>; onCreado: (id: string) => Promise<void> }) {
  const toast = useToast();
  const inicial = { username: usuario?.username ?? "", nombre: usuario?.nombre ?? "", email: usuario?.email ?? "", cargo: usuario?.cargo ?? "" };
  const [f, setF] = useState(inicial);
  const [err, setErr] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [clave, setClave] = useState<{ id: string; pass: string } | null>(null);
  const sucio = JSON.stringify(f) !== JSON.stringify(inicial);

  function validar() {
    const e: Record<string, string> = {};
    if (!f.username.trim()) e.username = "Obligatorio";
    else if (!/^[a-zA-Z0-9._-]{3,40}$/.test(f.username.trim())) e.username = "Solo letras, números, punto, guion; 3 a 40 caracteres";
    if (!f.nombre.trim()) e.nombre = "Obligatorio";
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) e.email = "Correo no válido";
    setErr(e);
    return Object.keys(e).length === 0;
  }
  async function guardar() {
    if (!validar()) return;
    setGuardando(true);
    const datos = { username: f.username.trim(), nombre: f.nombre.trim(), email: f.email.trim() || null, cargo: f.cargo.trim() || null };
    try {
      if (!usuario) {
        const nuevo = await adminApi.crearUsuario(datos);
        toast.ok(`Usuario ${datos.username} creado.`);
        if (nuevo?.passwordTemporal) setClave({ id: nuevo.id, pass: nuevo.passwordTemporal });
        else if (nuevo?.id) await onCreado(nuevo.id);
      } else {
        await adminApi.actualizarUsuario(usuario.id, datos);
        toast.ok("Datos guardados.");
        await onCambio();
      }
    } catch (e) { toast.error(e); } finally { setGuardando(false); }
  }

  if (clave) {
    return (
      <div className="card">
        <ClaveTemporal pass={clave.pass} />
        <button className="btn primary sm mt-3" onClick={() => onCreado(clave.id)}>Continuar: asignar roles →</button>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo label="Nombre completo" req className="sm:col-span-2">
          <input value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} maxLength={150} />
          {err.nombre && <small className="text-[11px] text-[var(--red)]">{err.nombre}</small>}
        </Campo>
        <Campo label="Usuario (para ingresar)" req>
          <input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} maxLength={40} autoComplete="off" />
          {err.username && <small className="text-[11px] text-[var(--red)]">{err.username}</small>}
        </Campo>
        <Campo label="Correo">
          <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} maxLength={150} />
          {err.email && <small className="text-[11px] text-[var(--red)]">{err.email}</small>}
        </Campo>
        <Campo label="Cargo / grado" className="sm:col-span-2">
          <input value={f.cargo} onChange={(e) => setF({ ...f, cargo: e.target.value })} maxLength={100} placeholder="p. ej. Jefe de Laboratorio" />
        </Campo>
      </div>
      {!usuario && (
        <p className="text-[11.5px] text-[var(--muted)] mt-3">
          🔐 No hace falta inventar una contraseña: el sistema genera una temporal, que se mostrará una sola vez para
          entregársela a la persona. Deberá cambiarla en su primer ingreso.
        </p>
      )}
      <div className="flex gap-2 mt-4">
        <button className="btn primary sm" disabled={guardando || (!!usuario && !sucio)} onClick={guardar}>
          {guardando ? "Guardando…" : usuario ? "Guardar cambios" : "Crear usuario"}
        </button>
        {usuario && sucio && <button className="btn outline sm" onClick={() => { setF(inicial); setErr({}); }}>Descartar</button>}
      </div>
    </div>
  );
}

function TabRoles({ usuario, roles, rolPorId, unidades, onCambio, delegada = false }: {
  usuario: Usuario; roles: Rol[]; rolPorId: Map<string, Rol>; unidades: Unidad[]; onCambio: () => Promise<void>; delegada?: boolean;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [rolId, setRolId] = useState("");
  const [unidadId, setUnidadId] = useState<string | null>(null);
  const [temporal, setTemporal] = useState(false);
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [abierto, setAbierto] = useState(usuario.asignaciones.length === 0);

  const rol = rolId ? rolPorId.get(rolId) : undefined;
  const esGlobal = rol?.alcance === "GLOBAL";
  const unidadSel = unidadId ? unidades.find((u) => u.id === unidadId) ?? null : null;

  async function agregar() {
    if (!rol) { toast.error("Elija un rol."); return; }
    if (!esGlobal && !unidadId) { toast.error(`El rol «${rol.nombre}» se ejerce en una unidad: elige cuál.`); return; }
    if (temporal && desde && hasta && hasta < desde) { toast.error("La fecha «hasta» no puede ser anterior a «desde»."); return; }
    if (temporal && !hasta) { toast.error("Para una asignación temporal indica al menos la fecha de término."); return; }
    setGuardando(true);
    try {
      await adminApi.agregarAsignacion(usuario.id, {
        rolId: rol.id, unidadId: esGlobal ? null : unidadId,
        vigenteDesde: temporal && desde ? desde : null, vigenteHasta: temporal && hasta ? hasta : null,
      });
      toast.ok(`Rol «${rol.nombre}» asignado${!esGlobal && unidadSel ? ` en ${unidadSel.codigo}` : ""}.`);
      setRolId(""); setUnidadId(null); setTemporal(false); setDesde(""); setHasta(""); setAbierto(false);
      await onCambio();
    } catch (e) { toast.error(e); } finally { setGuardando(false); }
  }
  async function quitar(a: Asignacion) {
    const ok = await confirmar({
      titulo: delegada ? "¿Cerrar esta asignación?" : "¿Quitar esta asignación?", peligro: true, confirmar: delegada ? "Cerrar" : "Quitar",
      mensaje: <><b>{usuario.nombre}</b> dejará de ser <b>{a.rol.nombre}</b>{a.unidad ? <> en <b>{a.unidad.codigo}</b></> : null}.
        Perderá de inmediato los permisos y la visibilidad que le daba.{delegada ? " La asignación queda en el historial con fecha de término de hoy." : ""}</>,
    });
    if (!ok) return;
    try { await adminApi.quitarAsignacion(usuario.id, a.id); toast.ok(delegada ? "Asignación cerrada." : "Asignación quitada."); await onCambio(); }
    catch (e) { toast.error(e); }
  }
  const [editVig, setEditVig] = useState<string | null>(null);
  const [nuevoHasta, setNuevoHasta] = useState("");
  async function guardarVigencia(a: Asignacion) {
    try {
      await adminApi.vigenciaAsignacion(usuario.id, a.id, { vigenteHasta: nuevoHasta || null });
      toast.ok(nuevoHasta ? `Vigencia hasta el ${fechaCorta(nuevoHasta)}.` : "Asignación sin fecha de término.");
      setEditVig(null); await onCambio();
    } catch (e) { toast.error(e); }
  }

  return (
    <div>
      {usuario.asignaciones.length === 0 ? (
        <div className="card"><EstadoVacio icono="🪪" titulo="Sin roles asignados"
          texto="Mientras no tenga un rol, esta persona puede ingresar pero no verá ni podrá hacer nada." /></div>
      ) : (
        <div className="flex flex-col gap-2 mb-3">
          {usuario.asignaciones.map((a) => {
            const r = rolPorId.get(a.rol.id);
            const v = vigente(a);
            const temporal = !!a.vigenteHasta /* el backend siempre fija vigenteDesde (alta); temporal = con fecha de término */;
            const nivel = NIVEL_ROL[a.rol.nivel];
            return (
              <div key={a.id} className="card flex gap-3 items-start" style={{ marginBottom: 0, padding: 12, opacity: v === "vencida" ? 0.6 : 1 }}>
                {a.unidad ? <IconoUnidad tipo={a.unidad.tipo} size={34} /> : <span className="inline-flex w-[34px] h-[34px] rounded-full items-center justify-center bg-[#e3edff] text-lg" aria-hidden>🌐</span>}
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-[13.5px] flex items-center gap-2 flex-wrap">
                    {a.rol.nombre}
                    <span className={`pill ${nivel?.color ?? "gray"}`}>{nivel?.label ?? a.rol.nivel}</span>
                    {temporal && <span className={`pill ${v === "vigente" ? "amber" : v === "futura" ? "blue" : "gray"}`}>
                      ⏳ {v === "vigente" ? "Temporal" : v === "futura" ? "Programada" : "Vencida"}</span>}
                  </div>
                  <div className="text-[12px] text-[var(--muted)]">
                    {a.unidad ? <><span className="codigo">{a.unidad.codigo}</span> · {a.unidad.nombre}</> : "Todo el IDIC"}
                  </div>
                  <div className="text-[12.5px] mt-1 text-[var(--primary)]">
                    👁 {textoAlcance(r?.alcance, a.unidad, unidades)}
                  </div>
                  {temporal && (
                    <div className="text-[11.5px] text-[var(--muted)] mt-1">
                      Vigencia: {a.vigenteDesde ? `desde ${fechaCorta(a.vigenteDesde)}` : "desde ya"} {a.vigenteHasta ? `hasta ${fechaCorta(a.vigenteHasta)}` : "sin término"}
                    </div>
                  )}
                </div>
                {a.editable === false ? (
                  <span className="pill gray" title="Este rol lo asigna Administración">Solo Administración</span>
                ) : (
                  <div className="flex flex-col gap-1 items-end">
                    {(!delegada || v !== "vencida") && (
                      <button className="btn outline sm" style={{ color: "var(--red)" }} onClick={() => quitar(a)} aria-label={`${delegada ? "Cerrar" : "Quitar"} ${a.rol.nombre}`}>{delegada ? "Cerrar" : "Quitar"}</button>
                    )}
                    {v !== "vencida" && (editVig === a.id ? (
                      <div className="flex gap-1 items-center">
                        <input type="date" value={nuevoHasta} onChange={(e) => setNuevoHasta(e.target.value)} aria-label="Fecha de término" />
                        <button className="btn primary sm" onClick={() => guardarVigencia(a)}>Guardar</button>
                        <button className="btn outline sm" onClick={() => setEditVig(null)}>✕</button>
                      </div>
                    ) : (
                      <button className="btn outline sm" onClick={() => { setEditVig(a.id); setNuevoHasta(a.vigenteHasta ? String(a.vigenteHasta).slice(0, 10) : ""); }}>Vigencia</button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!abierto ? (
        <button className="btn accent sm" onClick={() => setAbierto(true)}>＋ Asignar otro rol</button>
      ) : (
        <div className="card" style={{ borderTop: "3px solid var(--accent)" }}>
          <h2>Asignar rol</h2>
          <div className="grid gap-3">
            <Campo label="Rol" req>
              <select value={rolId} onChange={(e) => setRolId(e.target.value)} aria-label="Rol a asignar">
                <option value="">— elegir rol —</option>
                {NIVELES_ROL.map((n) => {
                  const rs = rolesAsignables(roles).filter((r) => r.nivel === n.value);
                  return rs.length ? (
                    <optgroup key={n.value} label={n.grupo}>
                      {rs.map((r) => <option key={r.id} value={r.id}>{r.nombre} — {ALCANCE[r.alcance]?.label ?? r.alcance}</option>)}
                    </optgroup>
                  ) : null;
                })}
              </select>
            </Campo>
            <Campo label="Unidad donde ejerce el rol" req={!esGlobal}
              ayuda={esGlobal ? "Este rol abarca todo el IDIC: no necesita unidad." : rol ? ALCANCE[rol.alcance]?.ayuda : undefined}>
              <SelectorUnidad unidades={unidades} value={esGlobal ? null : unidadId} onChange={setUnidadId}
                placeholder={esGlobal ? "Todo IDIC" : "— elegir unidad —"} disabled={!rol || esGlobal} ariaLabel="Unidad de la asignación" />
            </Campo>
            <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer">
              <input type="checkbox" checked={temporal} onChange={(e) => setTemporal(e.target.checked)} />
              Es temporal (subrogancia, reemplazo por vacaciones…)
            </label>
            {temporal && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Campo label="Desde"><input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></Campo>
                <Campo label="Hasta" req><input type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} /></Campo>
              </div>
            )}
            {rol && (esGlobal || unidadSel) && (
              <div className="alert info" style={{ marginBottom: 0 }}>
                Con esta asignación, <b>{usuario.nombre}</b> será <b>{rol.nombre}</b>: «{textoAlcance(rol.alcance, unidadSel, unidades)}»
                {temporal && hasta ? ` hasta el ${fechaCorta(hasta)}` : ""}.
              </div>
            )}
          </div>
          <div className="flex gap-2 mt-3">
            <button className="btn primary sm" disabled={guardando || !rolId} onClick={agregar}>{guardando ? "Asignando…" : "Asignar"}</button>
            {usuario.asignaciones.length > 0 && <button className="btn outline sm" onClick={() => setAbierto(false)}>Cancelar</button>}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * «Copiar accesos de…»: da a la persona los roles vigentes (con su unidad) y los
 * permisos puntuales vigentes de un usuario plantilla o de otra persona. Primero
 * se ve la vista previa; cada fila se puede llevar a otra unidad u omitir. Lo
 * que el administrador no puede dar sale como «No permitido» y no se copia.
 */
const TEXTO_ACCION: Record<string, [string, string]> = {
  crear: ["Se copia", "green"],
  reabrir: ["Se reabre", "green"],
  ya_tiene: ["Ya lo tiene", "gray"],
  duplicada: ["Repetida", "gray"],
  no_permitido: ["No permitido", "red"],
  omitida: ["No se copia", "gray"],
};

function TabCopiar({ usuario, unidades, onCambio }: { usuario: Usuario; unidades: Unidad[]; onCambio: () => Promise<void> }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [q, setQ] = useState("");
  const [origenes, setOrigenes] = useState<{ plantillas: OrigenCopia[]; personas: OrigenCopia[] } | null>(null);
  const [origen, setOrigen] = useState<OrigenCopia | null>(null);
  const [unidadDestinoId, setUnidadDestinoId] = useState<string | null>(null);
  const [mapeo, setMapeo] = useState<Record<string, string | null>>({});
  const [omitir, setOmitir] = useState<Set<string>>(new Set());
  const [reemplazar, setReemplazar] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [plan, setPlan] = useState<PlanCopia | null>(null);
  const [cargando, setCargando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  // Al cambiar de origen o de unidad, las filas no permitidas se omiten solas (se pueden volver a marcar).
  const autoOmitir = useRef(true);
  // Solo vale la última vista previa pedida (las respuestas pueden llegar desordenadas).
  const seq = useRef(0);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reiniciar = () => { autoOmitir.current = true; setOmitir(new Set()); setMapeo({}); };
  const elegirOrigen = (o: OrigenCopia | null) => { reiniciar(); setOrigen(o); };
  const elegirUnidad = (v: string | null) => { reiniciar(); setUnidadDestinoId(v); };

  useEffect(() => {
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => { adminApi.origenesCopia(q.trim()).then(setOrigenes).catch((e) => toast.error(e)); }, 250);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  async function previsualizar(o = omitir) {
    if (!origen) { setPlan(null); return; }
    const n = ++seq.current;
    setCargando(true);
    try {
      const p = await adminApi.vistaPreviaCopia(usuario.id, { origenId: origen.id, unidadDestinoId, mapeo, omitir: [...o], reemplazar });
      if (n !== seq.current) return;
      if (autoOmitir.current) {
        autoOmitir.current = false;
        const bloqueadas = [...p.roles, ...p.permisos].filter((f) => f.accion === "no_permitido").map((f) => f.clave);
        if (bloqueadas.length) {
          const nuevo = new Set([...o, ...bloqueadas]);
          setOmitir(nuevo);
          return await previsualizar(nuevo);
        }
      }
      setPlan(p);
    } catch (e) { if (n === seq.current) { toast.error(e); setPlan(null); } } finally { if (n === seq.current) setCargando(false); }
  }
  useEffect(() => { previsualizar(); }, [origen?.id, unidadDestinoId, mapeo, omitir, reemplazar]); // eslint-disable-line react-hooks/exhaustive-deps

  const alternar = (clave: string) => setOmitir((s) => { const n = new Set(s); if (n.has(clave)) n.delete(clave); else n.add(clave); return n; });
  const falta = !origen ? "Elija de quién copiar." : !plan ? "" : plan.bloqueos.length ? "Hay filas no permitidas marcadas: desmárquelas." : !plan.cambios ? "No hay nada que copiar." : motivo.trim().length < 5 ? "Escriba el motivo (al menos 5 caracteres)." : "";

  async function copiar() {
    if (!origen || !plan) return;
    const ok = await confirmar({
      titulo: `¿Copiar accesos a ${usuario.nombre}?`, confirmar: "Copiar",
      mensaje: <>
        Desde <b>{origen.nombre}</b>: {plan.roles.filter((f) => f.accion === "crear" || f.accion === "reabrir").map((f) => `${f.rol.nombre} · ${f.unidadDestino?.codigo ?? "IDIC"}`).join(", ") || "sin roles nuevos"}
        {plan.permisos.some((f) => f.accion === "crear") ? ` y ${plan.permisos.filter((f) => f.accion === "crear").length} permiso(s) puntual(es)` : ""}.
        {reemplazar && plan.cierres.some((c) => !c.conserva) ? ` Además se cierran ${plan.cierres.filter((c) => !c.conserva).length} acceso(s) que ya tenía.` : ""}
        {" "}Queda en la bitácora con el motivo.
      </>,
    });
    if (!ok) return;
    setOcupado(true);
    try {
      const r = await adminApi.copiarAccesos(usuario.id, { origenId: origen.id, unidadDestinoId, mapeo, omitir: [...omitir], reemplazar, motivo: motivo.trim() });
      toast.ok(`Accesos copiados: ${r.texto}. Valen desde el próximo ingreso de la persona.`);
      setMotivo("");
      await onCambio();
      await previsualizar();
    } catch (e) { toast.error(e); } finally { setOcupado(false); }
  }

  const selectorFila = (clave: string, actual: string | null, global = false) =>
    global ? <span className="text-[var(--muted)]">Todo el IDIC</span> : (
      <SelectorUnidad unidades={unidades} value={actual} compacto ariaLabel="Unidad de destino de la fila"
        onChange={(v) => setMapeo((m) => ({ ...m, [clave]: v }))} />
    );

  const listaOrigenes = [...(origenes?.plantillas ?? []), ...(origenes?.personas ?? []).filter((p) => p.id !== usuario.id)];
  return (
    <div className="flex flex-col gap-3">
      <div className="card" style={{ marginBottom: 0 }}>
        <p className="text-[12px] text-[var(--muted)]" style={{ marginTop: 0 }}>
          Da a <b>{usuario.nombre}</b> los roles vigentes (con su unidad) y los permisos puntuales vigentes de una <b>plantilla</b> o de otra persona.
          No quita nada de lo que ya tiene, salvo que marque «Reemplazar». Solo se copia lo que usted puede asignar.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo label="Copiar de" req className="sm:col-span-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar plantilla o persona (p. ej. jefe.laboratorio)" aria-label="Buscar origen" />
            <select size={6} value={origen?.id ?? ""} style={{ marginTop: 4 }} aria-label="Origen de los accesos"
              onChange={(e) => elegirOrigen(listaOrigenes.find((o) => o.id === e.target.value) ?? null)}>
              {(origenes?.plantillas ?? []).length > 0 && (
                <optgroup label="Plantillas por perfil">
                  {origenes!.plantillas.map((o) => <option key={o.id} value={o.id}>{o.nombre} — {o.roles.join(", ") || "sin roles"}</option>)}
                </optgroup>
              )}
              {(origenes?.personas ?? []).filter((p) => p.id !== usuario.id).length > 0 && (
                <optgroup label="Personas">
                  {origenes!.personas.filter((p) => p.id !== usuario.id).map((o) => <option key={o.id} value={o.id}>{o.nombre} ({o.username}) — {o.roles.join(", ") || "sin roles vigentes"}</option>)}
                </optgroup>
              )}
            </select>
            <small className="text-[11px] text-[var(--muted)]">Escriba 2 letras o más para buscar también entre las personas.</small>
          </Campo>
          <Campo label="Unidad de la persona (opcional)" ayuda="Lleva a esta unidad las filas cuya unidad es del mismo tipo (laboratorio → laboratorio, sucursal → sucursal). Cada fila se puede cambiar abajo.">
            <SelectorUnidad unidades={unidades} value={unidadDestinoId} onChange={elegirUnidad} nulo="Mantener las unidades del origen" ariaLabel="Unidad de la persona" />
          </Campo>
          <Campo label="Lo que ya tiene">
            <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer">
              <input type="checkbox" checked={reemplazar} onChange={(e) => setReemplazar(e.target.checked)} />
              Reemplazar: cerrar sus roles y permisos puntuales vigentes que no estén en la copia
            </label>
          </Campo>
        </div>
      </div>

      {origen && (
        <div className="card" style={{ marginBottom: 0 }}>
          <h2>Vista previa {cargando && <span className="text-[11px] text-[var(--muted)]">· actualizando…</span>}</h2>
          {!plan ? <SkeletonLineas n={3} /> : (
            <>
              <table className="data">
                <thead><tr><th></th><th>Rol</th><th>Unidad en el origen</th><th>Unidad para {usuario.nombre}</th><th>Resultado</th></tr></thead>
                <tbody>
                  {plan.roles.length === 0 && <tr><td colSpan={5} className="text-[var(--muted)]">El origen no tiene roles vigentes que se puedan copiar.</td></tr>}
                  {plan.roles.map((f) => {
                    const [txt, color] = TEXTO_ACCION[f.accion] ?? [f.accion, "gray"];
                    return (
                      <tr key={f.clave} style={{ opacity: f.accion === "omitida" ? 0.55 : 1 }}>
                        <td><input type="checkbox" checked={!omitir.has(f.clave)} onChange={() => alternar(f.clave)} aria-label={`Copiar ${f.rol.nombre}`} /></td>
                        <td>{f.rol.nombre}{f.nota ? <div className="text-[11px] text-[var(--muted)]">{f.nota}</div> : null}</td>
                        <td>{f.unidadOrigen?.codigo ?? "Todo el IDIC"}</td>
                        <td style={{ minWidth: 180 }}>{selectorFila(f.clave, f.unidadDestino?.id ?? null, f.rol.alcance === "GLOBAL")}
                          {f.remapeada && <div className="text-[11px] text-[var(--accent)]">re-mapeada</div>}</td>
                        <td><span className={`pill ${color}`}>{txt}</span>{f.motivo ? <div className="text-[11px] text-[var(--muted)]">{f.motivo}</div> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {plan.permisos.length > 0 && (
                <>
                  <h4 style={{ fontSize: 13, marginTop: 14 }}>Permisos puntuales vigentes</h4>
                  <table className="data">
                    <thead><tr><th></th><th>Permiso</th><th>Unidad en el origen</th><th>Unidad para {usuario.nombre}</th><th>Resultado</th></tr></thead>
                    <tbody>
                      {plan.permisos.map((f) => {
                        const [txt, color] = TEXTO_ACCION[f.accion] ?? [f.accion, "gray"];
                        return (
                          <tr key={f.clave} style={{ opacity: f.accion === "omitida" ? 0.55 : 1 }}>
                            <td><input type="checkbox" checked={!omitir.has(f.clave)} onChange={() => alternar(f.clave)} aria-label={`Copiar ${f.permiso}`} /></td>
                            <td><span className={`pill ${f.efecto === "CONCEDER" ? "green" : "red"}`}>{f.efecto === "CONCEDER" ? "Da" : "Quita"}</span> <span className="codigo">{f.permiso}</span></td>
                            <td>{f.unidadOrigen?.codigo ?? "Todo el IDIC"}</td>
                            <td style={{ minWidth: 180 }}>{f.unidadOrigen ? selectorFila(f.clave, f.unidadDestino?.id ?? null) : "Todo el IDIC"}</td>
                            <td><span className={`pill ${color}`}>{txt}</span>{f.motivo ? <div className="text-[11px] text-[var(--muted)]">{f.motivo}</div> : null}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              )}
              {reemplazar && (
                <>
                  <h4 style={{ fontSize: 13, marginTop: 14 }}>Lo que ya tiene y no está en la copia</h4>
                  {plan.cierres.length === 0 ? <p className="text-[12px] text-[var(--muted)]">Nada que cerrar.</p> : (
                    <ul className="text-[12px]" style={{ margin: 0 }}>
                      {plan.cierres.map((c) => (
                        <li key={c.id}>{c.texto} — {c.conserva ? <span className="text-[var(--muted)]">se conserva: {c.conserva}</span> : <b>se cierra hoy (queda en el historial)</b>}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              <h4 style={{ fontSize: 13, marginTop: 14 }}>No se copia</h4>
              <ul className="text-[12px] text-[var(--muted)]" style={{ margin: 0 }}>
                {plan.noSeCopia.map((x) => <li key={x}>{x}</li>)}
              </ul>
              <div className="grid gap-3 sm:grid-cols-2 mt-3">
                <Campo label="Motivo" req className="sm:col-span-2">
                  <input value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} placeholder="p. ej. ingreso como jefe del LMB, resolución interna 12/2026" />
                </Campo>
              </div>
              <div className="flex gap-2 mt-3 items-center">
                <button className="btn primary sm" disabled={ocupado || cargando || !!falta} onClick={copiar}>Copiar accesos</button>
                {falta && <small className="text-[11px] text-[var(--muted)]">{falta}</small>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Reemplazos temporales (R8): la persona recibe por un tiempo los roles vigentes de otra
 * (y su jefatura, si dirige una unidad). Al vencer, dejan de valer solos.
 */
function TabReemplazos({ usuario, onCambio }: { usuario: Usuario; onCambio: () => Promise<void> }) {
  const toast = useToast();
  const [lista, setLista] = useState<any[] | null>(null);
  const [personas, setPersonas] = useState<Usuario[]>([]);
  const [f, setF] = useState({ reemplazadoId: "", desde: "", hasta: "", motivo: "" });
  const [ocupado, setOcupado] = useState(false);
  const cargar = async () => {
    try { setLista(await adminApi.reemplazos(usuario.id)); } catch (e) { toast.error(e); }
  };
  useEffect(() => { cargar(); adminApi.usuarios({ activo: true }).then(setPersonas).catch(() => setPersonas([])); }, [usuario.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function crear() {
    setOcupado(true);
    try {
      const r = await adminApi.reemplazar(usuario.id, { reemplazadoId: f.reemplazadoId, desde: f.desde || null, hasta: f.hasta, motivo: f.motivo.trim() });
      // Nombre del rol y unidad («Jefe de Departamento · DQO»), no el código interno (F092).
      toast.ok(`Reemplazo registrado: ${r.data.texto || `${r.data.roles.length} rol(es)`}. La persona debe volver a ingresar para usarlo.`);
      setF({ reemplazadoId: "", desde: "", hasta: "", motivo: "" });
      await cargar();
      await onCambio();
    } catch (e) { toast.error(e); } finally { setOcupado(false); }
  }
  async function terminar(reemplazadoId: string) {
    setOcupado(true);
    try { await adminApi.terminarReemplazo(usuario.id, reemplazadoId); toast.ok("Reemplazo terminado."); await cargar(); await onCambio(); }
    catch (e) { toast.error(e); } finally { setOcupado(false); }
  }
  const vigentes = new Set((lista ?? []).filter((x) => x.vigente).map((x) => x.reemplazadoId));
  return (
    <div className="card">
      <p className="text-[12px] text-[var(--muted)]" style={{ marginTop: 0 }}>
        Mientras dure el reemplazo, <b>{usuario.nombre}</b> tendrá los roles vigentes de la persona reemplazada (y su jefatura, si dirige una unidad), con firma
        en la matriz de firmas. Al vencer la fecha de término, los permisos dejan de valer solos.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo label="Reemplaza a" req className="sm:col-span-2">
          <select value={f.reemplazadoId} onChange={(e) => setF({ ...f, reemplazadoId: e.target.value })}>
            <option value="">Elija la persona…</option>
            {personas.filter((p) => p.id !== usuario.id).map((p) => <option key={p.id} value={p.id}>{p.nombre} ({p.username})</option>)}
          </select>
        </Campo>
        <Campo label="Desde (vacío = ahora)"><input type="date" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} /></Campo>
        <Campo label="Hasta" req><input type="date" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} /></Campo>
        <Campo label="Motivo" req className="sm:col-span-2"><input value={f.motivo} maxLength={500} onChange={(e) => setF({ ...f, motivo: e.target.value })} placeholder="p. ej. feriado legal del jefe de laboratorio" /></Campo>
      </div>
      <div className="flex gap-2 mt-3">
        <button className="btn primary sm" disabled={ocupado || !f.reemplazadoId || !f.hasta || f.motivo.trim().length < 5} onClick={crear}>Registrar reemplazo</button>
      </div>
      <h4 style={{ fontSize: 13, marginTop: 16 }}>Reemplazos registrados</h4>
      {!lista ? <SkeletonLineas n={2} /> : !lista.length ? <p className="text-[12px] text-[var(--muted)]">Sin reemplazos.</p> : (
        <table className="data">
          <thead><tr><th>Reemplaza a</th><th>Rol</th><th>Vigencia</th><th>Motivo</th><th></th></tr></thead>
          <tbody>
            {lista.map((x) => (
              <tr key={x.id}>
                <td>{x.reemplazado ?? "—"}</td>
                <td>{x.rolNombre}{x.unidadCodigo ? ` · ${x.unidadCodigo}` : ""}</td>
                <td>{fechaCorta(x.desde)} → {fechaCorta(x.hasta)} {x.vigente ? <span className="pill green">vigente</span> : <span className="pill gray">terminado</span>}</td>
                <td>{x.motivo}</td>
                <td>{x.vigente && vigentes.has(x.reemplazadoId) && <button className="btn outline sm" disabled={ocupado} onClick={() => terminar(x.reemplazadoId)}>Terminar ahora</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * Permisos puntuales (IDIC 02-12-2026: «agregar o quitar permisos»): un permiso
 * suelto que se da (CONCEDER) o se quita (NEGAR) a la persona, con motivo y vigencia.
 * NEGAR gana a sus roles. Con unidad vale solo en esa unidad; sin unidad, en todo el IDIC.
 */
function TabPuntuales({ usuario, unidades, delegada }: { usuario: Usuario; unidades: Unidad[]; delegada: boolean }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [lista, setLista] = useState<PermisoPuntual[] | null>(null);
  const [catalogo, setCatalogo] = useState<PermisoCatalogo[]>([]);
  const [buscar, setBuscar] = useState("");
  const vacio = { permisoId: "", unidadId: null as string | null, efecto: "CONCEDER" as "CONCEDER" | "NEGAR", motivo: "", desde: "", hasta: "" };
  const [f, setF] = useState(vacio);
  const [ocupado, setOcupado] = useState(false);
  const cargar = async () => { try { setLista(await adminApi.puntuales(usuario.id)); } catch (e) { toast.error(e); setLista([]); } };
  useEffect(() => { cargar(); adminApi.catalogoPuntuales().then(setCatalogo).catch(() => setCatalogo([])); }, [usuario.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtrados = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    const l = t ? catalogo.filter((p) => p.codigo.toLowerCase().includes(t) || (p.descripcion ?? "").toLowerCase().includes(t)) : catalogo;
    return l.slice(0, 200);
  }, [buscar, catalogo]);
  const elegido = catalogo.find((p) => p.id === f.permisoId);
  // La lista filtrada siempre deja un permiso elegido: si el buscador oculta el
  // elegido, se toma el primero visible (antes el navegador lo resaltaba sin
  // elegirlo y «Dar permiso» quedaba apagado sin explicación).
  useEffect(() => {
    if (!filtrados.some((p) => p.id === f.permisoId)) setF((x) => ({ ...x, permisoId: filtrados[0]?.id ?? "" }));
  }, [filtrados, f.permisoId]);
  const falta = !f.permisoId ? "Elija el permiso." : delegada && !f.unidadId ? "Elija la unidad donde vale." : f.motivo.trim().length < 5 ? "Escriba el motivo (al menos 5 caracteres)." : "";

  async function crear() {
    if (!f.permisoId) { toast.error("Elija el permiso."); return; }
    if (delegada && !f.unidadId) { toast.error("Elija la unidad de su departamento donde vale."); return; }
    if (f.motivo.trim().length < 5) { toast.error("Indique el motivo (mínimo 5 caracteres)."); return; }
    if (f.desde && f.hasta && f.hasta <= f.desde) { toast.error("La fecha «hasta» debe ser posterior a «desde»."); return; }
    setOcupado(true);
    try {
      await adminApi.crearPuntual(usuario.id, {
        permisoId: f.permisoId, unidadId: f.unidadId, efecto: f.efecto, motivo: f.motivo.trim(),
        vigenteDesde: f.desde || null, vigenteHasta: f.hasta || null,
      });
      toast.ok(`${f.efecto === "CONCEDER" ? "Permiso dado" : "Permiso quitado"}: ${elegido?.codigo ?? ""}. Vale desde la siguiente acción de la persona.`);
      setF(vacio); setBuscar("");
      await cargar();
    } catch (e) { toast.error(e); } finally { setOcupado(false); }
  }
  async function cerrar(p: PermisoPuntual) {
    const ok = await confirmar({
      titulo: "¿Cerrar este permiso puntual?", confirmar: "Cerrar",
      mensaje: <>Deja de valer ahora: «{p.efecto === "CONCEDER" ? "da" : "quita"} {p.permiso}{p.unidadCodigo ? ` en ${p.unidadCodigo}` : " en todo el IDIC"}». Queda en el historial.</>,
    });
    if (!ok) return;
    setOcupado(true);
    try { await adminApi.cerrarPuntual(usuario.id, p.id); toast.ok("Permiso puntual cerrado."); await cargar(); }
    catch (e) { toast.error(e); } finally { setOcupado(false); }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="card" style={{ marginBottom: 0 }}>
        <p className="text-[12px] text-[var(--muted)]" style={{ marginTop: 0 }}>
          Accesos extra o restricciones de <b>{usuario.nombre}</b>, aparte de sus roles. <b>Dar</b> suma un permiso; <b>quitar</b> lo
          anula aunque un rol lo dé (quitar gana siempre). Con unidad vale solo en esa unidad{delegada ? "" : "; sin unidad, en todo el IDIC"}.
          {delegada ? " Solo puede dar o quitar permisos que usted mismo tiene, en unidades de su departamento." : ""}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo label="Permiso" req className="sm:col-span-2">
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar por código o descripción (p. ej. resultado.aprobar)" aria-label="Buscar permiso" />
            <select size={6} value={f.permisoId} onChange={(e) => setF({ ...f, permisoId: e.target.value })} aria-label="Permiso" style={{ marginTop: 4 }}>
              {filtrados.map((p) => <option key={p.id} value={p.id}>{p.codigo}{p.descripcion ? ` — ${p.descripcion}` : ""}</option>)}
            </select>
            {catalogo.length === 0 && <small className="text-[11px] text-[var(--muted)]">No hay permisos que pueda dar o quitar.</small>}
          </Campo>
          <Campo label="Efecto" req>
            <select value={f.efecto} onChange={(e) => setF({ ...f, efecto: e.target.value as "CONCEDER" | "NEGAR" })}>
              <option value="CONCEDER">Dar el permiso</option>
              <option value="NEGAR">Quitar el permiso</option>
            </select>
          </Campo>
          <Campo label="Unidad donde vale" req={delegada}>
            <SelectorUnidad unidades={unidades} value={f.unidadId} onChange={(v) => setF({ ...f, unidadId: v })}
              nulo={delegada ? undefined : "Todo el IDIC"} placeholder="— elegir unidad —" ariaLabel="Unidad del permiso puntual" />
          </Campo>
          <Campo label="Desde (vacío = ahora)"><input type="date" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} /></Campo>
          <Campo label="Hasta (vacío = sin término)"><input type="date" value={f.hasta} min={f.desde || undefined} onChange={(e) => setF({ ...f, hasta: e.target.value })} /></Campo>
          <Campo label="Motivo" req className="sm:col-span-2">
            <input value={f.motivo} maxLength={500} onChange={(e) => setF({ ...f, motivo: e.target.value })} placeholder="p. ej. aprueba resultados del LQC durante la auditoría" />
          </Campo>
        </div>
        <div className="flex gap-2 mt-3">
          <button className="btn primary sm" disabled={ocupado || !!falta} onClick={crear}>
            {f.efecto === "CONCEDER" ? "Dar permiso" : "Quitar permiso"}
          </button>
          {falta && <small className="text-[11px] text-[var(--muted)] self-center">{falta}</small>}
        </div>
      </div>
      <div className="card" style={{ marginBottom: 0 }}>
        <h2>Permisos puntuales registrados</h2>
        {!lista ? <SkeletonLineas n={2} /> : !lista.length ? <p className="text-[12px] text-[var(--muted)]">Sin permisos puntuales.</p> : (
          <table className="data">
            <thead><tr><th>Efecto</th><th>Permiso</th><th>Unidad</th><th>Vigencia</th><th>Motivo</th><th></th></tr></thead>
            <tbody>
              {lista.map((p) => (
                <tr key={p.id} style={{ opacity: p.vigente ? 1 : 0.6 }}>
                  <td><span className={`pill ${p.efecto === "CONCEDER" ? "green" : "red"}`}>{p.efecto === "CONCEDER" ? "Da" : "Quita"}</span></td>
                  <td><span className="codigo">{p.permiso}</span>{p.permisoDescripcion ? <div className="text-[11px] text-[var(--muted)]">{p.permisoDescripcion}</div> : null}</td>
                  <td>{p.unidadCodigo ?? "Todo el IDIC"}</td>
                  <td>{fechaCorta(p.vigenteDesde)} → {p.vigenteHasta ? fechaCorta(p.vigenteHasta) : "sin término"} {p.vigente ? <span className="pill green">vigente</span> : <span className="pill gray">no vigente</span>}</td>
                  <td>{p.motivo}<div className="text-[11px] text-[var(--muted)]">{p.asignadoPor ? `por ${p.asignadoPor}` : ""}{p.cerradoPor ? ` · cerrado por ${p.cerradoPor}` : ""}</div></td>
                  <td>{p.editable && (p.vigente || !p.vigenteHasta || new Date(p.vigenteHasta) > new Date()) && (
                    <button className="btn outline sm" disabled={ocupado} onClick={() => cerrar(p)}>Cerrar</button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function TabAcciones({ usuario, onCambio }: { usuario: Usuario; onCambio: () => Promise<void> }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [clave, setClave] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function cambiarEstado() {
    const activar = !usuario.activo;
    const ok = await confirmar({
      titulo: activar ? `¿Reactivar a ${usuario.nombre}?` : `¿Desactivar a ${usuario.nombre}?`,
      peligro: !activar, confirmar: activar ? "Reactivar" : "Desactivar",
      mensaje: activar
        ? "Podrá volver a ingresar con sus roles actuales."
        : "No podrá ingresar al LIMS. Su historial (firmas, resultados, auditoría) se conserva y puede reactivarse después.",
    });
    if (!ok) return;
    setOcupado(true);
    try {
      if (activar) await adminApi.actualizarUsuario(usuario.id, { activo: true });
      else await adminApi.desactivarUsuario(usuario.id);
      toast.ok(activar ? "Usuario reactivado." : "Usuario desactivado.");
      await onCambio();
    } catch (e) { toast.error(e); } finally { setOcupado(false); }
  }
  async function desbloquear() {
    setOcupado(true);
    try {
      await adminApi.desbloquearUsuario(usuario.id);
      toast.ok("Cuenta desbloqueada: ya puede volver a ingresar.");
      await onCambio();
    } catch (e) { toast.error(e); } finally { setOcupado(false); }
  }
  async function restablecer() {
    const ok = await confirmar({
      titulo: "¿Restablecer la contraseña?", confirmar: "Generar contraseña temporal",
      mensaje: <>Se generará una contraseña temporal para <b>{usuario.nombre}</b>. La actual dejará de funcionar y deberá
        cambiarla al ingresar.</>,
    });
    if (!ok) return;
    setOcupado(true);
    try {
      const r = await adminApi.resetPassword(usuario.id);
      setClave(r?.passwordTemporal ?? null);
      toast.ok("Contraseña temporal generada.");
    } catch (e) { toast.error(e); } finally { setOcupado(false); }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="card" style={{ marginBottom: 0 }}>
        <h2>Estado de la cuenta</h2>
        <div className="flex items-center gap-3 flex-wrap">
          <span className={`pill ${usuario.activo ? "green" : "gray"}`}>{usuario.activo ? "Activo" : "Inactivo"}</span>
          <span className="text-[12px] text-[var(--muted)] flex-1">
            {usuario.activo ? "Puede ingresar y trabajar según sus roles." : "No puede ingresar. Sus registros históricos se conservan."}
          </span>
          <button className={`btn sm ${usuario.activo ? "outline" : "success"}`} style={usuario.activo ? { color: "var(--red)" } : undefined}
            disabled={ocupado} onClick={cambiarEstado}>{usuario.activo ? "Desactivar" : "Reactivar"}</button>
        </div>
      </div>
      {usuario.bloqueado && (
        <div className="card" style={{ marginBottom: 0 }}>
          <h2>Cuenta bloqueada</h2>
          <div className="flex items-center gap-3 flex-wrap">
            <span className="pill red">Bloqueada</span>
            <span className="text-[12px] text-[var(--muted)] flex-1">
              {usuario.motivoBloqueo ?? "La cuenta está bloqueada."} Desbloquéela si la persona confirma que fue ella; si no
              recuerda la contraseña, restablézcala (también la desbloquea).
            </span>
            <button className="btn sm success" disabled={ocupado} onClick={desbloquear}>Desbloquear</button>
          </div>
        </div>
      )}
      <div className="card" style={{ marginBottom: 0 }}>
        <h2>Contraseña</h2>
        {usuario.origen === "AD" ? (
          <p className="text-[12px] text-[var(--muted)]">
            Entra con su cuenta del dominio. El LIMS no guarda esa contraseña: si la olvidó o la cuenta está bloqueada en el
            dominio, lo resuelve TI en el Active Directory.
          </p>
        ) : (<>
        {usuario.debeCambiarPassword && (
          <div className="alert info" style={{ marginBottom: 8 }}>
            Tiene una contraseña temporal: en su próximo ingreso deberá elegir una propia antes de usar el sistema.
          </div>
        )}
        <p className="text-[12px] text-[var(--muted)] mb-3">Si la persona olvidó su contraseña, genera una temporal y entrégasela por un canal seguro.</p>
        {clave ? <ClaveTemporal pass={clave} /> : (
          <button className="btn primary sm" disabled={ocupado || !usuario.activo} onClick={restablecer}>🔑 Restablecer contraseña</button>
        )}
        {!usuario.activo && !clave && <div className="text-[11.5px] text-[var(--muted)] mt-2">Reactiva la cuenta para poder restablecer su contraseña.</div>}
        </>)}
      </div>
    </div>
  );
}

function ClaveTemporal({ pass }: { pass: string }) {
  const toast = useToast();
  const [visto, setVisto] = useState(true);
  return (
    <div className="rounded-lg border-2 border-dashed border-[var(--amber)] bg-[#fff6e8] p-3">
      <div className="text-[12px] font-semibold text-[#7a4b00] mb-2">⚠️ Contraseña temporal — se muestra solo esta vez</div>
      <div className="flex gap-2 items-center flex-wrap">
        <code className="font-mono text-[16px] font-bold bg-white border border-[var(--line)] rounded px-3 py-1 tracking-wider select-all">
          {visto ? pass : "•".repeat(pass.length)}
        </code>
        <button className="btn outline sm" onClick={() => setVisto((v) => !v)}>{visto ? "Ocultar" : "Mostrar"}</button>
        <button className="btn accent sm" onClick={async () => (await copiar(pass)) ? toast.ok("Copiada al portapapeles.") : toast.error("No se pudo copiar; cópiala a mano.")}>📋 Copiar</button>
      </div>
      <div className="text-[11.5px] text-[#7a4b00] mt-2">Entrégala por un canal seguro. Al cerrar este panel no podrá volver a verse.</div>
    </div>
  );
}
