"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { validarFormulario, propsInput } from "@/lib/validate";
import DataTable, { type DataColumn } from "@/components/DataTable";
import RequierePermiso from "@/components/RequierePermiso";

const errStyle = { color: "#c0392b", fontSize: 11, marginTop: 2, display: "block" } as const;

const API = process.env.NEXT_PUBLIC_API_URL || "/api";
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("lims_token")}`, "Content-Type": "application/json" });

function UsuariosContenido() {
  const [rows, setRows] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [unidades, setUnidades] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [temporal, setTemporal] = useState<{ usuario: string; clave: string } | null>(null);
  const [show, setShow] = useState(false);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [f, setF] = useState<any>({ username: "", nombreCompleto: "", email: "", password: "", grado: "", rolId: "", unidadId: "" });

  async function cargar() {
    try {
      const [u, r, un] = await Promise.all([
        fetch(`${API}/usuarios`, { headers: auth() }).then((x) => x.json()),
        fetch(`${API}/roles`, { headers: auth() }).then((x) => x.json()),
        fetch(`${API}/unidades`, { headers: auth() }).then((x) => x.json()).catch(() => ({ data: [] })),
      ]);
      setRows(u.data ?? []);
      setRoles(r.data ?? []);
      setUnidades(un.data ?? []);
    } catch (e: any) { setError(e.message); }
  }
  useEffect(() => { cargar(); }, []);

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const errs = validarFormulario(
      [
        { campo: "username", requerido: true },
        { campo: "nombreCompleto", requerido: true },
        { campo: "email", tipo: "email" },
        { campo: "rolId", requerido: true },
      ],
      f,
    );
    // Misma regla que el cambio de contraseña (apps/api/src/auth/clave.ts).
    if (f.password) {
      const p = String(f.password);
      const u = String(f.username ?? "").trim().toLowerCase();
      if (p.length < 10) errs.password = "Mínimo 10 caracteres.";
      else if (!/\p{L}/u.test(p) || !/\d/.test(p)) errs.password = "Debe incluir al menos una letra y un número.";
      else if (u.length >= 3 && p.toLowerCase().includes(u)) errs.password = "No puede contener el nombre de usuario.";
    }
    setErrores(errs);
    if (Object.keys(errs).length) return;
    try {
      const res = await fetch(`${API}/usuarios`, { method: "POST", headers: auth(), body: JSON.stringify(f) });
      if (!res.ok) {
        const cuerpo: any = await res.json().catch(() => ({}));
        const detalle = Array.isArray(cuerpo?.issues) && cuerpo.issues.length ? cuerpo.issues.map((i: any) => i.message).join(" ") : cuerpo?.message;
        throw new Error(detalle ?? `Error ${res.status}`);
      }
      const creado = await res.json().catch(() => ({}));
      // Sin contraseña escrita, el servidor genera una temporal y la devuelve una sola vez.
      setTemporal(creado?.passwordTemporal ? { usuario: f.username, clave: creado.passwordTemporal } : null);
      setShow(false);
      setF({ username: "", nombreCompleto: "", email: "", password: "", grado: "", rolId: "", unidadId: "" });
      cargar();
    } catch (e: any) { setError(Array.isArray(e.message) ? e.message.join(", ") : e.message); }
  }

  const columns: DataColumn[] = [
    {
      key: "username",
      label: "Usuario",
      value: (u) => u.username ?? "",
      render: (u) => <span className="codigo">{u.username}</span>,
    },
    {
      key: "nombreCompleto",
      label: "Nombre completo",
      value: (u) => u.nombreCompleto ?? "",
    },
    {
      key: "grado",
      label: "Grado/Cargo",
      value: (u) => u.grado ?? u.cargo ?? "",
      render: (u) => u.grado ?? u.cargo ?? "—",
    },
    {
      key: "roles",
      label: "Roles",
      sortable: false,
      value: (u) => (u.usuarioRoles ?? []).map((ur: any) => ur.rol?.codigo).join(" "),
      render: (u) => (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {(u.usuarioRoles ?? []).map((ur: any) => <span key={ur.rolId} className="tag">{ur.rol?.codigo}</span>)}
          {(!u.usuarioRoles || u.usuarioRoles.length === 0) && <span style={{ color: "var(--muted)", fontSize: 11 }}>sin rol</span>}
        </div>
      ),
    },
    {
      key: "estado",
      label: "Estado",
      value: (u) => u.estado ?? "",
      render: (u) => <span className={`pill ${u.estado === "activo" ? "green" : "gray"}`}>{u.estado}</span>,
    },
  ];

  return (
    <div>
      <h1 className="page">Usuarios y Roles</h1>
      <p className="subtitle">Control de acceso RBAC. Cada usuario recibe un rol que define sus permisos efectivos ({roles.length} roles disponibles).</p>
      <div className="alert info">
        ✨ <b>Nueva administración de usuarios.</b> Ahora puedes asignar varios roles por persona, cada uno en su unidad, con subrogancias y restablecimiento de contraseña.{" "}
        <Link href="/admin/usuarios" style={{ fontWeight: 700, textDecoration: "underline" }}>Ir a Administración › Usuarios →</Link>
      </div>
      {error && <div className="alert warn">{error}</div>}
      {temporal && (
        <div className="alert info">
          Contraseña temporal de <span className="codigo">{temporal.usuario}</span> (se muestra solo esta vez):{" "}
          <b className="codigo" style={{ userSelect: "all" }}>{temporal.clave}</b>. Entréguela por un canal seguro; deberá cambiarla en su primer ingreso.
        </div>
      )}

      <div className="toolbar">
        <div className="spacer"></div>
        <button className="btn primary sm" onClick={() => setShow((s) => !s)}>
          {show ? "Cerrar" : "＋ Nuevo usuario"}
        </button>
      </div>

      {show && (
        <form onSubmit={crear} className="card">
          <div className="form-grid">
            <div className="field"><label>Usuario <span className="req">*</span></label><input required value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />{errores.username && <small style={errStyle}>{errores.username}</small>}</div>
            <div className="field"><label>Nombre completo <span className="req">*</span></label><input required value={f.nombreCompleto} onChange={(e) => setF({ ...f, nombreCompleto: e.target.value })} />{errores.nombreCompleto && <small style={errStyle}>{errores.nombreCompleto}</small>}</div>
            <div className="field"><label>Email</label><input {...propsInput("email")} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />{errores.email && <small style={errStyle}>{errores.email}</small>}</div>
            <div className="field"><label>Contraseña inicial (opcional: si la deja vacía se genera una temporal)</label><small style={{ display: "block", color: "var(--muted)" }}>Mínimo 10 caracteres, con al menos una letra y un número, sin el nombre de usuario.</small><input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />{errores.password && <small style={errStyle}>{errores.password}</small>}</div>
            <div className="field"><label>Grado / Cargo</label><input value={f.grado} onChange={(e) => setF({ ...f, grado: e.target.value })} /></div>
            <div className="field"><label>Rol <span className="req">*</span></label>
              <select required value={f.rolId} onChange={(e) => setF({ ...f, rolId: e.target.value })}>
                <option value="">— seleccione un rol —</option>
                {roles.filter((r) => r.activo !== false).map((r) => <option key={r.id} value={r.id}>{r.codigo} · {r.nombre}</option>)}
              </select>
              {errores.rolId && <small style={errStyle}>{errores.rolId}</small>}
            </div>
            <div className="field"><label>Laboratorio / Unidad (acota el rol)</label>
              <select value={f.unidadId} onChange={(e) => setF({ ...f, unidadId: e.target.value })}>
                <option value="">— global (ve todo) —</option>
                {unidades.map((u) => <option key={u.id} value={u.id}>{u.codigo} · {u.nombre}</option>)}
              </select>
            </div>
          </div>
          <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>
            Si asignas un laboratorio, el usuario solo verá las OT de ese laboratorio. Déjalo en «global» para roles transversales.
          </p>
          <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}><button className="btn primary sm">Guardar usuario</button></div>
        </form>
      )}

      <DataTable
        columns={columns}
        rows={rows}
        searchKeys={["username", "nombreCompleto", "grado"]}
        vacio={<>Sin usuarios</>}
      />
    </div>
  );
}

/** Solo para quien tiene admin.usuarios: sin permiso se muestra «Sin acceso» (y no se piden datos). */
export default function UsuariosPage() {
  return (
    <RequierePermiso perm="admin.usuarios" titulo="la gestión de usuarios">
      <UsuariosContenido />
    </RequierePermiso>
  );
}
