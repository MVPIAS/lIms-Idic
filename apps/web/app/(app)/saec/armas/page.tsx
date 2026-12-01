"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { fecha } from "@/lib/format";
import { validarCampo, propsInput } from "@/lib/validate";
import DataTable, { type DataColumn } from "@/components/DataTable";
import { toast, confirmar } from "@/components/ui/feedback";
import { usePermisos } from "@/lib/permisos";

const errStyle = { color: "#c0392b", fontSize: 11, marginTop: 2, display: "block" } as const;

const API = process.env.NEXT_PUBLIC_API_URL || "/api";
const auth = () => ({
  Authorization: `Bearer ${localStorage.getItem("lims_token")}`,
  "Content-Type": "application/json",
});

// Tipo de arma: el valor guardado y su nombre en pantalla (mismos nombres que la Delegación Nº 11).
const TIPOS: { key: string; label: string }[] = [
  { key: "pistola", label: "Pistola" },
  { key: "revolver", label: "Revólver" },
  { key: "fusil", label: "Fusil" },
  { key: "subfusil", label: "Subfusil" },
  { key: "escopeta", label: "Escopeta" },
  { key: "hechiza", label: "Hechiza" },
  { key: "otro", label: "Otro" },
];
const TIPO_LABEL: Record<string, string> = Object.fromEntries(TIPOS.map((t) => [t.key, t.label]));

// Estado registral ante la DGMN.
const REGISTRAL: { key: string; label: string; pill: string }[] = [
  { key: "inscrita", label: "Inscrita", pill: "green" },
  { key: "no_inscrita", label: "No inscrita", pill: "amber" },
  { key: "robada", label: "Robada", pill: "red" },
  { key: "encargo_vigente", label: "Encargo vigente", pill: "red" },
  { key: "decomisada", label: "Decomisada", pill: "blue" },
  { key: "destruida", label: "Destruida", pill: "gray" },
  { key: "en_tramite", label: "En trámite", pill: "teal" },
];
const REG_META = Object.fromEntries(REGISTRAL.map((r) => [r.key, r]));

// Estado operativo del arma en el SAEC: valor guardado y nombre en pantalla.
const ESTADOS: { key: string; label: string }[] = [
  { key: "en_custodia", label: "En custodia" },
  { key: "en_analisis", label: "En análisis" },
  { key: "prestada", label: "Prestada" },
  { key: "devuelta", label: "Devuelta" },
  { key: "destruida", label: "Destruida" },
];

const FORM_VACIO = {
  serie: "",
  serieBorrada: false,
  marca: "",
  modelo: "",
  calibre: "",
  tipo: "pistola",
  estadoRegistral: "no_inscrita",
  inscripcionDgmn: "",
  fechaInscripcionDgmn: "",
  propietarioRegistrado: "",
  rutPropietario: "",
  estado: "en_custodia",
  ubicacion: "",
  evidenciaId: "",
  otId: "",
  observaciones: "",
};

export default function SaecArmasPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [evidencias, setEvidencias] = useState<any[]>([]);
  const [ots, setOts] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [show, setShow] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [f, setF] = useState<any>({ ...FORM_VACIO });
  const [fReg, setFReg] = useState("");
  const [fOt, setFOt] = useState("");
  const [q, setQ] = useState("");
  const { puede } = usePermisos();

  /** DELETE /armas/:id: baja lógica (deleted_at) con registro en auditoría. */
  async function eliminar(r: any) {
    const ident = [r.marca, r.modelo, r.serie_borrada ? "serie limada" : r.serie].filter(Boolean).join(" · ");
    const si = await confirmar({
      titulo: "¿Eliminar este registro de arma?",
      mensaje: <>{ident && <><b>{ident}</b><br /></>}El registro deja de aparecer en las listas. Queda constancia en la auditoría del SAEC.</>,
      peligro: true,
    });
    if (!si) return;
    try {
      const res = await fetch(`${API}/armas/${r.id}`, { method: "DELETE", headers: auth() });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? `Error ${res.status}`);
      toast.ok("Registro de arma eliminado.");
      cargar();
    } catch (e: any) {
      toast.error(`No se pudo eliminar: ${e.message}`);
    }
  }

  async function cargar() {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (fReg) params.set("estadoRegistral", fReg);
      if (fOt) params.set("otId", fOt);
      if (q) params.set("q", q);
      const [a, e, o] = await Promise.all([
        fetch(`${API}/armas?${params}`, { headers: auth() }).then((x) => x.json()),
        fetch(`${API}/evidencias?tipo=arma&limit=200`, { headers: auth() }).then((x) => x.json()),
        fetch(`${API}/ot?limit=200`, { headers: auth() }).then((x) => x.json()).catch(() => []),
      ]);
      setRows(a.data ?? (Array.isArray(a) ? a : []));
      setEvidencias(e.data ?? (Array.isArray(e) ? e : []));
      setOts(Array.isArray(o) ? o : o.data ?? []);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { cargar(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [fReg, fOt]);

  const kpis = useMemo(() => ({
    total: rows.length,
    inscritas: rows.filter((r) => r.estado_registral === "inscrita").length,
    encargo: rows.filter((r) => ["robada", "encargo_vigente"].includes(r.estado_registral)).length,
    sinSerie: rows.filter((r) => r.serie_borrada).length,
  }), [rows]);

  function abrirNueva() {
    setEditId(null);
    setF({ ...FORM_VACIO });
    setShow(true);
    setError("");
  }

  function abrirEditar(r: any) {
    setEditId(r.id);
    setF({
      serie: r.serie ?? "",
      serieBorrada: Boolean(r.serie_borrada),
      marca: r.marca ?? "",
      modelo: r.modelo ?? "",
      calibre: r.calibre ?? "",
      tipo: r.tipo ?? "pistola",
      estadoRegistral: r.estado_registral ?? "no_inscrita",
      inscripcionDgmn: r.inscripcion_dgmn ?? "",
      fechaInscripcionDgmn: r.fecha_inscripcion_dgmn ? String(r.fecha_inscripcion_dgmn).slice(0, 10) : "",
      propietarioRegistrado: r.propietario_registrado ?? "",
      rutPropietario: r.rut_propietario ?? "",
      estado: r.estado ?? "en_custodia",
      ubicacion: r.ubicacion ?? "",
      evidenciaId: r.evidencia_id ?? "",
      otId: r.ot_id ?? "",
      observaciones: r.observaciones ?? "",
    });
    setShow(true);
    setError("");
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    // Serie obligatoria salvo que se marque «serie borrada»; tipo obligatorio; RUT con formato.
    const errs: Record<string, string> = {};
    if (!f.serieBorrada && !String(f.serie ?? "").trim())
      errs.serie = "Ingrese el nº de serie o marque «serie borrada»";
    const eTipo = validarCampo("text", f.tipo, true);
    if (eTipo) errs.tipo = eTipo;
    const eRut = validarCampo("rut", f.rutPropietario, false);
    if (eRut) errs.rutPropietario = eRut;
    setErrores(errs);
    if (Object.keys(errs).length) return;
    const payload = {
      serie: f.serie || null,
      serieBorrada: Boolean(f.serieBorrada),
      marca: f.marca || null,
      modelo: f.modelo || null,
      calibre: f.calibre || null,
      tipo: f.tipo,
      estadoRegistral: f.estadoRegistral,
      inscripcionDgmn: f.inscripcionDgmn || null,
      fechaInscripcionDgmn: f.fechaInscripcionDgmn || null,
      propietarioRegistrado: f.propietarioRegistrado || null,
      rutPropietario: f.rutPropietario || null,
      estado: f.estado,
      ubicacion: f.ubicacion || null,
      evidenciaId: f.evidenciaId || null,
      otId: f.otId || null,
      observaciones: f.observaciones || null,
    };
    try {
      const url = editId ? `${API}/armas/${editId}` : `${API}/armas`;
      const res = await fetch(url, { method: editId ? "PATCH" : "POST", headers: auth(), body: JSON.stringify(payload) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? `Error ${res.status}`);
      setShow(false);
      setEditId(null);
      setF({ ...FORM_VACIO });
      cargar();
    } catch (e: any) {
      setError(Array.isArray(e.message) ? e.message.join(", ") : e.message);
    }
  }

  const columns: DataColumn[] = [
    {
      key: "serie",
      label: "Serie",
      value: (r) => (r.serie_borrada ? "serie limada" : (r.serie ?? "")),
      render: (r) =>
        r.serie_borrada
          ? <span className="pill amber">serie limada</span>
          : <span className="codigo">{r.serie ?? "—"}</span>,
    },
    { key: "tipo", label: "Tipo", value: (r) => TIPO_LABEL[r.tipo] ?? r.tipo ?? "" },
    {
      key: "marca_modelo",
      label: "Marca / modelo",
      value: (r) => [r.marca, r.modelo].filter(Boolean).join(" ") || "",
      render: (r) => [r.marca, r.modelo].filter(Boolean).join(" ") || "—",
    },
    { key: "calibre", label: "Calibre", value: (r) => r.calibre ?? "", render: (r) => r.calibre ?? "—" },
    {
      key: "estado_registral",
      label: "Estado registral",
      value: (r) => REG_META[r.estado_registral]?.label ?? r.estado_registral ?? "",
      render: (r) => <span className={`pill ${REG_META[r.estado_registral]?.pill ?? "gray"}`}>{REG_META[r.estado_registral]?.label ?? r.estado_registral}</span>,
    },
    {
      key: "ot_codigo",
      label: "OT",
      value: (r) => r.ot_codigo ?? "",
      render: (r) => (r.ot_codigo ? <span className="codigo">{r.ot_codigo}</span> : "—"),
    },
    {
      key: "ibis_resultado",
      label: "Resultado IBIS",
      value: (r) => r.ibis_resultado ?? "",
      render: (r) =>
        r.ibis_resultado
          ? <span className={`pill ${r.ibis_resultado === "concluyente" ? "green" : "gray"}`}>{String(r.ibis_resultado).charAt(0).toUpperCase() + String(r.ibis_resultado).slice(1).replace(/_/g, " ")}{Number(r.ibis_hits) > 0 ? ` · ${r.ibis_hits} hit(s)` : ""}</span>
          : <span style={{ color: "var(--muted)" }}>pendiente</span>,
    },
    {
      key: "inscripcion",
      label: "Inscripción DGMN",
      value: (r) => r.inscripcion_dgmn ?? "",
      render: (r) => <>{r.inscripcion_dgmn ?? "—"}{r.fecha_inscripcion_dgmn ? ` · ${fecha(r.fecha_inscripcion_dgmn)}` : ""}</>,
    },
    {
      key: "evidencia",
      label: "Evidencia",
      value: (r) => r.evidencia_codigo ?? "",
      render: (r) => (r.evidencia_codigo ? <Link className="codigo" href={`/saec/evidencias/${r.evidencia_id}`}>{r.evidencia_codigo}</Link> : "—"),
    },
    {
      key: "created_at",
      label: "Alta",
      value: (r) => r.created_at ?? "",
      render: (r) => fecha(r.created_at),
    },
  ];

  return (
    <div>
      <h1 className="page">SAEC · Registro de armas</h1>
      <p className="subtitle">
        Ficha registral de cada arma importada: identificación, estado ante la DGMN e inscripción. Cada arma se asocia a
        su <strong>OT de importación</strong>; al llegar el XML de IBIS, su resultado balístico se adjunta a la OT (match
        por nº de serie) y se refleja aquí en la columna «Resultado IBIS».
      </p>
      {error && <div className="alert warn">{error}</div>}

      <div className="kpis">
        <div className="kpi k-blue"><div className="lab">Armas registradas</div><div className="val">{kpis.total}</div></div>
        <div className="kpi k-green"><div className="lab">Inscritas DGMN</div><div className="val">{kpis.inscritas}</div></div>
        <div className="kpi k-red"><div className="lab">Robadas / encargo</div><div className="val">{kpis.encargo}</div></div>
        <div className="kpi k-amber"><div className="lab">Serie limada</div><div className="val">{kpis.sinSerie}</div></div>
      </div>

      <div className="toolbar" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
        <input
          placeholder="Buscar serie, marca, modelo, inscripción…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") cargar(); }}
          style={{ minWidth: 250 }}
        />
        <select value={fReg} onChange={(e) => setFReg(e.target.value)}>
          <option value="">Todo estado registral</option>
          {REGISTRAL.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <select value={fOt} onChange={(e) => setFOt(e.target.value)}>
          <option value="">Todas las OT</option>
          {ots.map((o) => <option key={o.id} value={o.id}>{o.codigo}</option>)}
        </select>
        <button className="btn sm" onClick={() => cargar()}>Buscar</button>
        <div className="spacer" style={{ flex: 1 }}></div>
        <Link className="btn sm" href="/saec">Evidencias</Link>
        <button className="btn primary sm" onClick={() => (show ? setShow(false) : abrirNueva())}>
          {show ? "Cerrar" : "＋ Nueva arma"}
        </button>
      </div>

      {show && (
        <form onSubmit={guardar} className="card" style={{ marginBottom: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>Nº de serie {!f.serieBorrada && <span className="req">*</span>}</label>
              <input
                value={f.serie}
                disabled={f.serieBorrada}
                placeholder={f.serieBorrada ? "(serie limada)" : ""}
                onChange={(e) => setF({ ...f, serie: e.target.value })}
              />
              {errores.serie && <small style={errStyle}>{errores.serie}</small>}
            </div>
            <div className="field">
              <label>&nbsp;</label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 400 }}>
                <input
                  type="checkbox"
                  checked={f.serieBorrada}
                  onChange={(e) => setF({ ...f, serieBorrada: e.target.checked, serie: e.target.checked ? "" : f.serie })}
                  style={{ width: "auto" }}
                />
                Serie borrada / limada
              </label>
            </div>
            <div className="field">
              <label>Tipo <span className="req">*</span></label>
              <select required value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}>
                {TIPOS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
            <div className="field"><label>Marca</label><input value={f.marca} onChange={(e) => setF({ ...f, marca: e.target.value })} /></div>
            <div className="field"><label>Modelo</label><input value={f.modelo} onChange={(e) => setF({ ...f, modelo: e.target.value })} /></div>
            <div className="field"><label>Calibre</label><input placeholder="9 mm Parabellum" value={f.calibre} onChange={(e) => setF({ ...f, calibre: e.target.value })} /></div>
            <div className="field">
              <label>Estado registral</label>
              <select value={f.estadoRegistral} onChange={(e) => setF({ ...f, estadoRegistral: e.target.value })}>
                {REGISTRAL.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
            </div>
            <div className="field"><label>Nº inscripción DGMN</label><input value={f.inscripcionDgmn} onChange={(e) => setF({ ...f, inscripcionDgmn: e.target.value })} /></div>
            <div className="field"><label>Fecha inscripción DGMN</label><input {...propsInput("date")} value={f.fechaInscripcionDgmn} onChange={(e) => setF({ ...f, fechaInscripcionDgmn: e.target.value })} /></div>
            <div className="field"><label>Propietario registrado</label><input value={f.propietarioRegistrado} onChange={(e) => setF({ ...f, propietarioRegistrado: e.target.value })} /></div>
            <div className="field"><label>RUT propietario</label><input {...propsInput("rut")} value={f.rutPropietario} onChange={(e) => setF({ ...f, rutPropietario: e.target.value })} />{errores.rutPropietario && <small style={errStyle}>{errores.rutPropietario}</small>}</div>
            <div className="field">
              <label>Estado operativo</label>
              <select value={f.estado} onChange={(e) => setF({ ...f, estado: e.target.value })}>
                {ESTADOS.map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Ubicación física</label>
              <input placeholder="Bodega A · Estante 3" value={f.ubicacion} onChange={(e) => setF({ ...f, ubicacion: e.target.value })} />
            </div>
            <div className="field">
              <label>OT de importación</label>
              <select value={f.otId} onChange={(e) => setF({ ...f, otId: e.target.value })}>
                <option value="">— sin OT (registro suelto) —</option>
                {ots.map((o) => <option key={o.id} value={o.id}>{o.codigo} · {o.cliente?.razonSocial ?? o.cliente?.nombre ?? ""}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Evidencia de ingreso</label>
              <select value={f.evidenciaId} onChange={(e) => setF({ ...f, evidenciaId: e.target.value })}>
                <option value="">— sin evidencia asociada —</option>
                {evidencias.map((e) => <option key={e.id} value={e.id}>{e.codigo} · {e.descripcion?.slice(0, 40)}</option>)}
              </select>
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Observaciones</label>
              <textarea rows={2} value={f.observaciones} onChange={(e) => setF({ ...f, observaciones: e.target.value })} />
            </div>
          </div>
          <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
            <button className="btn primary sm">{editId ? "Guardar cambios" : "Registrar arma"}</button>
          </div>
        </form>
      )}

      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        searchKeys={["serie", "marca_modelo", "inscripcion"]}
        acciones={(r) => (
          <div style={{ display: "inline-flex", gap: 6, justifyContent: "flex-end" }}>
            {puede("arma.editar") && <button className="btn outline sm" onClick={() => abrirEditar(r)}>Editar</button>}
            {puede("arma.eliminar") && <button className="btn ghost-danger sm" onClick={() => eliminar(r)}>Eliminar</button>}
          </div>
        )}
        vacio={<>Sin armas registradas.</>}
      />
    </div>
  );
}
