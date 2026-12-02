"use client";

/**
 * CrudTable · tabla maestra genérica del catálogo v2 (listar + crear + editar + eliminar).
 *
 * Autocontenida: usa `fetch` directo contra el API con el Bearer de localStorage,
 * sin depender de librerías del repo, para que las 9 maestras del catálogo se
 * gestionen con una sola config declarativa. Selects dependientes (cascada):
 * cuando cambia el campo `dependeDe`, se recargan las opciones y se limpia el valor.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { errorMensaje } from "@/lib/apiError";
import { validarFormulario, propsInput } from "@/lib/validate";
import DataTable, { type DataColumn } from "@/components/DataTable";
import RefField, { etiquetaRef } from "@/components/RefField";
import { agregarVaciados, camposVaciados } from "@/lib/vaciados";
import { usePermisos } from "@/lib/permisos";
import { permisosDe, type PermisosCrud } from "@/lib/permisosRecurso";
import { toast, confirmar } from "@/components/ui/feedback";
import { PageHeader, EmptyState, type Miga } from "@/components/ui/PageHeader";

const API = process.env.NEXT_PUBLIC_API_URL || "/api";

function authHeaders(): Record<string, string> {
  const t = typeof window !== "undefined" ? localStorage.getItem("lims_token") : null;
  return {
    "Content-Type": "application/json",
    ...(t ? { Authorization: `Bearer ${t}` } : {}),
  };
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${API}/${path}`, { ...init, headers: { ...authHeaders(), ...(init.headers ?? {}) } });
  if (!res.ok) {
    // Traduce el error del API a un mensaje legible (incluye los `issues` de
    // validación 400, p. ej. "RUT chileno inválido"), para que ningún 400 deje
    // el formulario en silencio.
    throw new Error(await errorMensaje(res));
  }
  return res.status === 204 ? undefined : res.json();
}

export interface Columna {
  key: string;
  label: string;
  render?: (v: any, row: any) => React.ReactNode;
  num?: boolean;
  /**
   * Edición rápida: doble clic en la celda → Enter guarda (PATCH {key: valor}),
   * Escape cancela. Requiere permiso de editar.
   */
  editable?: boolean | { tipo?: "text" | "number" | "select"; opciones?: string[] };
}

export type TipoCampo =
  | "text" | "number" | "checkbox" | "select" | "textarea"
  | "email" | "telefono" | "rut" | "url" | "entero" | "moneda" | "date";

export interface Campo {
  name: string;
  label: string;
  tipo?: TipoCampo;
  requerido?: boolean;
  /** opciones fijas para un select simple. */
  opciones?: string[];
  /** texto visible de cada opción fija (por defecto, la opción tal cual). */
  etiquetasOpciones?: Record<string, string>;
  /** al editar se muestra sin poder cambiarse y no se envía (p. ej. la categoría de un parámetro). */
  soloLecturaEnEdicion?: boolean;
  /**
   * endpoint (relativo, sin barra inicial) del que cargar opciones de un select.
   * Puede ser una función del formulario actual para cascada (devuelve null si aún no aplica).
   */
  opcionesEndpoint?: string | ((form: Record<string, any>) => string | null);
  /** mapea una fila de opciones a {value,label}. Por defecto id → código · nombre. */
  opcionesMap?: (row: any) => { value: string; label: string };
  /**
   * Referencia a otra maestra (p. ej. "cat/metodos"): campo con búsqueda en el servidor
   * por código o nombre, que muestra siempre el valor actual. El valor guardado es el id.
   */
  refRecurso?: string;
  /** filtros del listado de opciones según el formulario (cascada). */
  refParams?: (form: Record<string, any>) => Record<string, string>;
  /** texto de cada opción; por defecto código · nombre. */
  refLabel?: (row: any) => string;
  /** campo que solo ayuda a elegir otro (p. ej. un filtro): no se guarda. */
  soloFiltro?: boolean;
  /** nombre de otro campo del que depende: al cambiar, recarga opciones y limpia este valor. */
  dependeDe?: string;
  /** ancho: ocupa 2 o 3 columnas del grid. */
  span?: 2 | 3;
}

export interface CrudTableProps {
  titulo: string;
  subtitulo?: string;
  /** recurso CRUD, p. ej. "cat/gran-grupos". */
  endpoint: string;
  columnas: Columna[];
  campos: Campo[];
  /** migas de pan de la cabecera. */
  migas?: Miga[];
  /** permisos por verbo; por defecto los del endpoint (lib/permisosRecurso.ts). */
  permisos?: PermisosCrud;
  /** fuerza mostrar/ocultar acciones (se combina con el permiso). */
  permitirCrear?: boolean;
  permitirEditar?: boolean;
  permitirEliminar?: boolean;
  /** Columnas cuyo filtro lo aplica el servidor sobre TODA la tabla (parámetro = clave de la columna). */
  filtrosServidor?: string[];
  /** Botones o enlaces adicionales en la cabecera, junto a «＋ Nuevo». */
  accionesExtra?: React.ReactNode;
  /**
   * Al EDITAR se pide el motivo del cambio y se envía en el PATCH con este nombre
   * de campo (control de cambios de los métodos, contrato §4.3.3).
   */
  motivoEdicion?: { campo: string; etiqueta: string; placeholder?: string };
  /** Botones adicionales de cada fila (p. ej. «Historial de versiones»), antes de «Editar». */
  accionesFila?: (row: any) => React.ReactNode;
}

/**
 * La API marca `enAlcance: false` en los registros de un laboratorio que el usuario no
 * tiene asignado (p. ej. Métodos, F061): se ven, pero sin «Editar» ni «Eliminar».
 */
const fueraDeAlcance = (row: any) => row?.enAlcance === false;

const mapPorDefecto = (row: any) => {
  const codigo = row.codigo ?? row.cgrupo ?? row.cntlroom ?? row.codsucdel ?? null;
  const nombre = row.nombre ?? row.razonSocial ?? row.descripcion ?? null;
  const label = [codigo, nombre].filter(Boolean).join(" · ") || String(row.id ?? "");
  return { value: String(row.id ?? ""), label };
};

/** Extrae un array plano tanto si el endpoint pagina ({data}) como si no. */
function filasDe(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.data)) return res.data;
  return [];
}

interface SelectFieldProps {
  campo: Campo;
  inputId: string;
  value: string;
  endpoint: string | null;
  onChange: (v: string) => void;
}

/** Select cuyas opciones se cargan de un endpoint (recarga cuando cambia el endpoint = cascada). */
function SelectField({ campo, inputId, value, endpoint, onChange }: SelectFieldProps) {
  const [opciones, setOpciones] = useState<{ value: string; label: string }[]>([]);
  const [error, setError] = useState(false);
  const map = campo.opcionesMap ?? mapPorDefecto;

  useEffect(() => {
    if (!endpoint) {
      setOpciones([]);
      return;
    }
    let vivo = true;
    (async () => {
      try {
        const res = await apiFetch(endpoint);
        if (vivo) {
          setOpciones(filasDe(res).map(map));
          setError(false);
        }
      } catch {
        if (vivo) {
          setOpciones([]);
          setError(true);
        }
      }
    })();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);

  if (error) {
    return (
      <>
        <input id={inputId} type="text" required={campo.requerido} value={value} placeholder="Catálogo no disponible — id"
          onChange={(e) => onChange(e.target.value)} />
        <small style={{ color: "var(--muted)", fontSize: 10, marginTop: 2 }}>No se pudieron cargar las opciones.</small>
      </>
    );
  }

  const disabled = !endpoint;
  return (
    <select id={inputId} required={campo.requerido} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{disabled ? "Selecciona antes el nivel superior…" : "—"}</option>
      {opciones.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

export default function CrudTable({
  titulo, subtitulo, endpoint, columnas, campos, migas, permisos, accionesExtra,
  permitirCrear, permitirEditar, permitirEliminar, motivoEdicion, accionesFila, filtrosServidor,
}: CrudTableProps) {
  const { puede, listo } = usePermisos();
  const perms = permisos ?? permisosDe(endpoint) ?? {};
  const permite = (explicito: boolean | undefined, perm?: string) =>
    (explicito ?? true) && listo && (!perm || puede(perm));
  const puedeCrear = permite(permitirCrear, perms.crear);
  const puedeEditar = permite(permitirEditar, perms.editar);
  const puedeEliminar = permite(permitirEliminar, perms.eliminar);
  // edición rápida en celda
  const [celda, setCelda] = useState<{ id: string; key: string } | null>(null);
  const [valorCelda, setValorCelda] = useState("");
  const [guardandoCelda, setGuardandoCelda] = useState(false);
  const [rows, setRows] = useState<any[]>([]);
  const [meta, setMeta] = useState<{ page: number; totalPages: number; total: number } | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [filtros, setFiltros] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  /** valores con que se abrió la edición: un campo que tenía valor y quedó vacío se guarda vacío. */
  const [original, setOriginal] = useState<Record<string, any>>({});
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [borrandoId, setBorrandoId] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const formId = useId();

  /** última petición de la lista: una respuesta atrasada no pisa a la más reciente. */
  const pedido = useRef(0);
  const cargar = useCallback(async () => {
    const n = ++pedido.current;
    setLoading(true);
    try {
      const p = new URLSearchParams();
      p.set("page", String(page));
      p.set("limit", "50");
      if (search.trim()) p.set("search", search.trim());
      for (const [k, v] of Object.entries(filtros)) if (v.trim()) p.set(k, v.trim());
      const res = await apiFetch(`${endpoint}?${p.toString()}`);
      if (n !== pedido.current) return;
      setRows(filasDe(res));
      setMeta(res?.meta ?? null);
      setError("");
    } catch (e: any) {
      if (n !== pedido.current) return;
      setError(e.message);
      setRows([]);
    } finally {
      if (n === pedido.current) setLoading(false);
    }
  }, [endpoint, page, search, filtros]);

  useEffect(() => {
    // Búsqueda y filtros con un pequeño retardo para no pedir en cada tecla.
    const t = setTimeout(cargar, search || Object.keys(filtros).length ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cargar]);

  /** Valores iniciales al crear: checkbox `activo` marcado por defecto. */
  function inicialCrear(): Record<string, any> {
    const init: Record<string, any> = {};
    for (const c of campos) {
      if (c.tipo === "checkbox") init[c.name] = c.name === "activo";
    }
    return init;
  }

  function abrirCrear() {
    setEditId(null);
    setForm(inicialCrear());
    setShowForm(true);
    setError("");
  }

  function abrirEditar(row: any) {
    const init: Record<string, any> = {};
    for (const c of campos) {
      const v = row[c.name];
      if (c.tipo === "checkbox") init[c.name] = v !== false;
      // Las fechas llegan como ISO completo («2026-01-01T00:00:00.000Z»); el input date pide AAAA-MM-DD.
      else if (c.tipo === "date") init[c.name] = v ? String(v).slice(0, 10) : "";
      else init[c.name] = v ?? "";
    }
    setEditId(String(row.id));
    setForm(init);
    setOriginal(init);
    setErrores({});
    setMotivo("");
    setShowForm(true);
    setError("");
  }

  function cerrarForm() {
    setShowForm(false);
    setEditId(null);
    setForm({});
    setErrores({});
  }

  /** Al cambiar un campo, limpia los que dependen de él (cascada). */
  function cambiar(name: string, value: any) {
    setForm((prev) => {
      const next = { ...prev, [name]: value };
      for (const c of campos) {
        if (c.dependeDe === name) next[c.name] = "";
      }
      return next;
    });
  }

  /** Construye el payload: castea números/booleanos y omite vacíos opcionales. */
  function construirPayload(): Record<string, any> {
    const out: Record<string, any> = {};
    for (const c of campos) {
      const raw = form[c.name];
      if (c.soloFiltro) continue;
      if (c.soloLecturaEnEdicion && editId != null) continue;
      if (c.tipo === "checkbox") {
        out[c.name] = !!raw;
      } else if (c.tipo === "number") {
        if (raw === "" || raw == null) continue;
        const n = Number(raw);
        if (!Number.isNaN(n)) out[c.name] = n;
      } else {
        if (raw === "" || raw == null) continue;
        out[c.name] = raw;
      }
    }
    return out;
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    // Validación de formato/obligatorios antes del backend (checkbox/select no validan formato).
    const errs = validarFormulario(
      campos.map((c) => ({ campo: c.name, tipo: c.tipo as any, requerido: c.requerido })),
      form,
    );
    setErrores(errs);
    if (Object.keys(errs).length > 0) {
      setError(`Revise los campos marcados en rojo: ${campos.filter((c) => errs[c.name]).map((c) => c.label).join(", ")}.`);
      return;
    }
    try {
      const payload = construirPayload();
      if (editId != null) {
        if (motivoEdicion && motivo.trim()) payload[motivoEdicion.campo] = motivo.trim();
        const cuerpo = agregarVaciados(payload, camposVaciados(campos.filter((c) => !c.soloFiltro), original, form));
        await apiFetch(`${endpoint}/${editId}`, { method: "PATCH", body: JSON.stringify(cuerpo) });
      } else {
        await apiFetch(endpoint, { method: "POST", body: JSON.stringify(payload) });
      }
      toast.ok(editId != null ? "Cambios guardados." : "Registro creado.");
      cerrarForm();
      cargar();
    } catch (e: any) {
      setError(e.message);
      toast.error(`No se pudo guardar: ${e.message}`);
    }
  }

  async function eliminar(row: any) {
    const nombre = mapPorDefecto(row).label;
    const ok = await confirmar({
      titulo: "¿Eliminar este registro?",
      mensaje: (
        <>
          {nombre && nombre !== String(row.id) && <><b>{nombre}</b><br /></>}
          Dejará de estar disponible en el catálogo. Si solo quieres dejar de usarlo, edítalo y desmarca «Activo».
        </>
      ),
      peligro: true,
    });
    if (!ok) return;
    setBorrandoId(String(row.id));
    try {
      await apiFetch(`${endpoint}/${row.id}`, { method: "DELETE" });
      if (editId != null && editId === String(row.id)) cerrarForm();
      setError("");
      toast.ok("Registro eliminado.");
      cargar();
    } catch (e: any) {
      toast.error(`No se pudo eliminar: ${e.message}`);
    } finally {
      setBorrandoId(null);
    }
  }

  // --- edición rápida en celda ---------------------------------------------
  const cfgCelda = (c: Columna) =>
    !c.editable ? null : c.editable === true ? { tipo: "text" as const, opciones: undefined } : c.editable;

  async function guardarCelda(row: any, c: Columna) {
    const cfg = cfgCelda(c);
    if (!cfg) return;
    const original = row[c.key] == null ? "" : String(row[c.key]);
    if (valorCelda === original) { setCelda(null); return; }
    let valor: any = valorCelda;
    if (cfg.tipo === "number") {
      const n = Number(valorCelda.replace(",", "."));
      if (valorCelda.trim() === "" || Number.isNaN(n)) { toast.error(`«${c.label}» debe ser un número.`); return; }
      valor = n;
    }
    setGuardandoCelda(true);
    try {
      const upd = await apiFetch(`${endpoint}/${row.id}`, { method: "PATCH", body: JSON.stringify({ [c.key]: valor }) });
      setRows((rs) => rs.map((x) => (String(x.id) === String(row.id) ? { ...x, [c.key]: upd?.[c.key] ?? valor } : x)));
      setCelda(null);
      toast.ok(`«${c.label}» actualizado.`);
    } catch (e: any) {
      toast.error(`No se pudo guardar «${c.label}»: ${e.message}`);
    } finally {
      setGuardandoCelda(false);
    }
  }

  function celdaRender(row: any, c: Columna) {
    const contenido = c.render ? c.render(row[c.key], row) : (row[c.key] ?? "—");
    const cfg = cfgCelda(c);
    if (!cfg || !puedeEditar || fueraDeAlcance(row)) return contenido;
    const enEdicion = celda?.id === String(row.id) && celda.key === c.key;
    if (!enEdicion) {
      return (
        <span className="celda-editable" title="Doble clic para editar"
          onDoubleClick={() => { setCelda({ id: String(row.id), key: c.key }); setValorCelda(row[c.key] == null ? "" : String(row[c.key])); }}>
          {contenido}
        </span>
      );
    }
    const comunes = {
      autoFocus: true,
      disabled: guardandoCelda,
      "aria-label": `Editar ${c.label}`,
      className: "celda-input",
      onBlur: () => { if (!guardandoCelda) setCelda(null); },
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === "Enter") { e.preventDefault(); guardarCelda(row, c); }
        if (e.key === "Escape") { e.preventDefault(); setCelda(null); }
      },
    };
    return cfg.tipo === "select" ? (
      <select {...comunes} value={valorCelda} onChange={(e) => setValorCelda(e.target.value)}>
        <option value="">—</option>
        {(cfg.opciones ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    ) : (
      <input {...comunes} type={cfg.tipo === "number" ? "number" : "text"} step={cfg.tipo === "number" ? "any" : undefined}
        value={valorCelda} onChange={(e) => setValorCelda(e.target.value)} />
    );
  }

  const editando = editId != null;

  return (
    <div>
      <PageHeader
        titulo={titulo}
        subtitulo={subtitulo}
        migas={migas ?? [{ label: "Tablas maestras", href: "/catalogo" }, { label: titulo }]}
        acciones={(puedeCrear || accionesExtra) && (
          <>
            {accionesExtra}
            {puedeCrear && (
              <button className="btn primary sm" onClick={() => (showForm ? cerrarForm() : abrirCrear())}>
                {showForm ? "Cerrar formulario" : "＋ Nuevo"}
              </button>
            )}
          </>
        )}
      />
      {/* Errores de la lista (carga): solo cuando el formulario está cerrado; con
          el formulario abierto, el error se muestra dentro de él (junto al usuario). */}
      {error && !showForm && <div className="alert warn">{error}</div>}

      <div className="toolbar">
        <input
          type="search"
          placeholder="Buscar…"
          aria-label={`Buscar en ${titulo}`}
          style={{ flex: 1 }}
          value={search}
          onChange={(e) => { setPage(1); setSearch(e.target.value); }}
        />
        {puedeEditar && columnas.some((c) => c.editable) && (
          <span className="subtitle" style={{ margin: 0, fontSize: 11 }}>✎ Doble clic en un valor subrayado para editarlo</span>
        )}
      </div>

      {showForm && (
        // noValidate: la validación es la propia (nombra el campo que falta), no la del navegador.
        <form onSubmit={guardar} noValidate className="card">
          {/* Error de guardado (p. ej. 400 de validación: "rut: RUT chileno inválido").
              Se muestra dentro del formulario y NO lo cierra, para que el usuario
              entienda por qué el botón "no hace nada". */}
          {error && <div className="alert warn" style={{ marginBottom: 12 }}>{error}</div>}
          <div className="form-grid">
            {campos.map((c) => {
              const inputId = `${formId}-${c.name}`;
              const tipo = c.tipo ?? "text";
              const spanCls = c.span === 3 ? "span-3" : c.span === 2 ? "span-2" : "";
              // resuelve el endpoint de opciones (soporta cascada por función).
              const ep =
                typeof c.opcionesEndpoint === "function"
                  ? c.opcionesEndpoint(form)
                  : c.opcionesEndpoint ?? null;
              return (
                <div key={c.name} className={`field ${spanCls}`}>
                  {tipo === "checkbox" ? (
                    <label htmlFor={inputId} style={{ flexDirection: "row", alignItems: "center", gap: 6, display: "flex", textTransform: "none" }}>
                      <input id={inputId} type="checkbox" checked={!!form[c.name]} style={{ width: "auto" }}
                        onChange={(e) => cambiar(c.name, e.target.checked)} />
                      {c.label}
                    </label>
                  ) : (
                    <>
                      <label htmlFor={inputId}>{c.label}{c.requerido && <span className="req"> *</span>}</label>
                      {c.soloLecturaEnEdicion && editId != null ? (
                        <input id={inputId} type="text" readOnly disabled
                          value={c.etiquetasOpciones?.[form[c.name]] ?? form[c.name] ?? ""} />
                      ) : c.refRecurso ? (
                        <RefField recurso={c.refRecurso} params={c.refParams?.(form)} etiqueta={c.refLabel ?? etiquetaRef}
                          label={c.label} requerido={c.requerido} inputId={inputId} value={form[c.name] ?? ""}
                          onChange={(v) => cambiar(c.name, v)} />
                      ) : tipo === "select" && (c.opcionesEndpoint || c.opciones) ? (
                        c.opciones ? (
                          <select id={inputId} required={c.requerido} value={form[c.name] ?? ""}
                            onChange={(e) => cambiar(c.name, e.target.value)}>
                            <option value="">—</option>
                            {c.opciones.map((o) => <option key={o} value={o}>{c.etiquetasOpciones?.[o] ?? o}</option>)}
                          </select>
                        ) : (
                          <SelectField campo={c} inputId={inputId} value={form[c.name] ?? ""} endpoint={ep}
                            onChange={(v) => cambiar(c.name, v)} />
                        )
                      ) : tipo === "textarea" ? (
                        <textarea id={inputId} required={c.requerido} rows={3} value={form[c.name] ?? ""}
                          onChange={(e) => cambiar(c.name, e.target.value)} />
                      ) : (
                        <input id={inputId} {...propsInput(tipo as any)}
                          required={c.requerido} aria-invalid={!!errores[c.name]} value={form[c.name] ?? ""}
                          onChange={(e) => cambiar(c.name, e.target.value)} />
                      )}
                      {errores[c.name] && (
                        <span style={{ color: "var(--danger, #c0392b)", fontSize: 11 }}>{errores[c.name]}</span>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {editando && motivoEdicion && (
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor={`${formId}-motivo`}>{motivoEdicion.etiqueta}</label>
              <textarea id={`${formId}-motivo`} rows={2} maxLength={500} value={motivo}
                placeholder={motivoEdicion.placeholder} onChange={(e) => setMotivo(e.target.value)} />
            </div>
          )}
          <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn outline sm" onClick={cerrarForm}>Cancelar</button>
            <button className="btn primary sm">{editando ? "Actualizar" : "Guardar"}</button>
          </div>
        </form>
      )}

      {/* Tabla con orden y filtro por columna (client-side sobre la página actual).
          El buscador de la barra superior busca en servidor (los 3 metadatos
          principales de la maestra); la paginación es de servidor, numerada. */}
      <DataTable
        columns={columnas.map<DataColumn>((c) => ({
          key: c.key,
          label: c.label,
          num: c.num,
          render: (row) => celdaRender(row, c),
          // Una relación (elemento, método…) se ordena y filtra por su texto visible.
          value: (row) => (row[c.key] && typeof row[c.key] === "object" ? etiquetaRef(row[c.key]) : row[c.key]),
          filter: filtrosServidor ? filtrosServidor.includes(c.key) : undefined,
        }))}
        onFiltros={filtrosServidor ? (f) => { setPage(1); setFiltros(f); } : undefined}
        totalServidor={meta?.total}
        rows={rows}
        loading={loading}
        headerSearch={false}
        paginate={false}
        acciones={puedeEditar || puedeEliminar || accionesFila ? (row) => (
          <div style={{ display: "inline-flex", gap: 6, justifyContent: "flex-end" }}>
            {accionesFila?.(row)}
            {puedeEditar && !fueraDeAlcance(row) && <button type="button" className="btn outline sm" onClick={() => abrirEditar(row)}>Editar</button>}
            {puedeEliminar && !fueraDeAlcance(row) && (
              <button type="button" className="btn ghost-danger sm"
                disabled={borrandoId === String(row.id)} onClick={() => eliminar(row)}>
                {borrandoId === String(row.id) ? "Eliminando…" : "Eliminar"}
              </button>
            )}
          </div>
        ) : undefined}
        vacio={search || Object.values(filtros).some((v) => v.trim())
          ? <EmptyState compacto icono="🔍" titulo="Sin resultados" texto={search ? `Nada coincide con «${search}».` : "Nada coincide con los filtros."} />
          : <EmptyState compacto titulo="Aún no hay registros" texto={puedeCrear ? "Usa «＋ Nuevo» para crear el primero." : undefined} />}
      />

      {meta && meta.totalPages > 1 && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 12, fontSize: 12.5, flexWrap: "wrap" }}>
          <button disabled={page <= 1} className="btn outline sm" onClick={() => setPage((p) => Math.max(1, p - 1))}>← Anterior</button>
          {paginasServidor(meta.page, meta.totalPages).map((p, i, arr) => (
            <span key={p} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              {i > 0 && p - arr[i - 1] > 1 && <span style={{ color: "var(--muted)" }}>…</span>}
              <button className={`btn sm ${p === meta.page ? "primary" : "outline"}`} onClick={() => setPage(p)}>{p}</button>
            </span>
          ))}
          <button disabled={page >= meta.totalPages} className="btn outline sm" onClick={() => setPage((p) => p + 1)}>Siguiente →</button>
          <span className="subtitle" style={{ margin: "0 0 0 8px" }}>{meta.total} registros</span>
        </div>
      )}
    </div>
  );
}

/** Ventana de páginas para el paginador de servidor (1 … n-1 [n] n+1 … total). */
function paginasServidor(actual: number, total: number): number[] {
  const out: number[] = [];
  for (let p = 1; p <= total; p++) {
    if (p === 1 || p === total || (p >= actual - 2 && p <= actual + 2)) out.push(p);
  }
  return out;
}

/** Badge activo/inactivo reutilizable por las páginas del catálogo. */
export const activoBadge = (v: any) => (
  <span className={`pill ${v === false ? "gray" : "green"}`}>{v === false ? "inactivo" : "activo"}</span>
);

/** Render de código monoespaciado. */
export const codigoCell = (v: any) => (v ? <span className="codigo">{v}</span> : "—");
