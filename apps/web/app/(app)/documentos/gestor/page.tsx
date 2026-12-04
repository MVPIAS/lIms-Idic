"use client";

// ===========================================================================
// Gestor documental (contrato §4.6.1, §4.6.2, §4.6.3): árbol de carpetas a la
// izquierda; a la derecha, los documentos de la carpeta y la ficha del elegido
// con su historial de versiones, publicación, renombrado, traslado, vínculos
// (OT, muestra, cliente) y permisos por usuario. Las reglas viven en el
// servidor (apps/api/src/documentos/gestor.service.ts).
// ===========================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { llamar, qs } from "@/lib/laboratorio";
import { subirFormulario, descargarAdjunto } from "@/lib/d11";
import { fechaHora } from "@/lib/format";
import { leerAcceso } from "@/lib/admin";
import { ACEPTA_GESTOR, origenDoc, estadoOrigenAnulado, tiposAgrupados, type TipoDocumental } from "@/lib/documentos";
import { toast } from "@/components/ui/feedback";

interface Carpeta {
  id: string;
  padreId: string | null;
  nombre: string;
  ruta: string;
  nivel: number;
  unidadId: string | null;
  unidad: string | null;
  unidadHeredada: string | null;
  documentos: number;
  /** Carpetas de «Documentos del sistema»: las llena el LIMS, no se tocan a mano. */
  sistema: boolean;
  /** Quien consulta gestiona documentos en esta carpeta (su unidad está en su permiso). */
  gestionable: boolean;
}
/** Unidades donde la persona gestiona documentos; null = todas (perfil global). */
type GestionaEn = string[] | null;
interface DocFila {
  id: string;
  codigo: string;
  titulo: string;
  carpeta: string | null;
  restringido: boolean;
  versionPublicada: number | null;
  ultimaVersion: number | null;
  archivo: string | null;
  origen: "MANUAL" | "SISTEMA" | "ADJUNTO";
  tipo: string | null;
  tipoNombre: string | null;
  numeroOficial: string | null;
  fechaEmision: string | null;
  estadoOrigen: string | null;
  unidad: string | null;
  otCodigo: string | null;
  muestraCodigo: string | null;
  cliente: string | null;
  proyectoCodigo: string | null;
  actualizadoEn: string | null;
  creadoEn: string;
}
interface Version {
  numero: number;
  archivo: string;
  bytes: number;
  hashSha256: string;
  estado: "BORRADOR" | "PUBLICADA" | "REEMPLAZADA";
  comentario: string | null;
  subidoEn: string;
  subidoPor: string | null;
  publicadoEn: string | null;
  publicadoPor: string | null;
}
interface Ficha {
  id: string;
  codigo: string;
  titulo: string;
  descripcion: string | null;
  carpetaId: string;
  carpeta: string | null;
  restringido: boolean;
  versionPublicada: number | null;
  otCodigo: string | null;
  muestraCodigo: string | null;
  cliente: string | null;
  creadoPor: string | null;
  creadoEn: string;
  origen: "MANUAL" | "SISTEMA" | "ADJUNTO";
  tipo: string | null;
  tipoNombre: string | null;
  entidad: string | null;
  numeroOficial: string | null;
  fechaEmision: string | null;
  estadoOrigen: string | null;
  unidad: string | null;
  proyectoId: string | null;
  proyecto: string | null;
  analisisId: string | null;
  analisis: string | null;
  /** Documentos emitidos por el LIMS y adjuntos: se cambian en su módulo. */
  soloLectura: boolean;
  puedeEditar: boolean;
  /** Mover de carpeta, permisos y eliminar: solo quien gestiona documentos. */
  puedeAdministrar: boolean;
  versiones: Version[];
  accesos: { usuarioId: string; nombre: string; username: string; nivel: "ver" | "editar" }[];
}

const ESTADO_VERSION: Record<string, { texto: string; pill: string }> = {
  BORRADOR: { texto: "Borrador", pill: "amber" },
  PUBLICADA: { texto: "Publicada", pill: "green" },
  REEMPLAZADA: { texto: "Reemplazada", pill: "gray" },
};
const ACEPTA = ACEPTA_GESTOR;
const POR_PAGINA = 50;
const tamano = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);

/** Catálogo de tipos documentales (una sola carga por pantalla). */
function useTipos() {
  const [t, setT] = useState<TipoDocumental[]>([]);
  useEffect(() => {
    llamar<TipoDocumental[]>("GET", "/documentos/tipos").then((r) => setT(Array.isArray(r) ? r : [])).catch(() => setT([]));
  }, []);
  return t;
}

function OpcionesTipo({ tipos }: { tipos: TipoDocumental[] }) {
  return (
    <>
      {tiposAgrupados(tipos).map(([g, lista]) => (
        <optgroup key={g} label={g}>
          {lista.map((t) => <option key={t.codigo} value={t.codigo}>{t.nombre}</option>)}
        </optgroup>
      ))}
    </>
  );
}

export default function GestorDocumentalPage() {
  const tipos = useTipos();
  const [carpetas, setCarpetas] = useState<Carpeta[]>([]);
  const [gestiona, setGestiona] = useState(false);
  const [gestionaRaiz, setGestionaRaiz] = useState(false);
  const [gestionaEn, setGestionaEn] = useState<GestionaEn>([]);
  const [esAdmin, setEsAdmin] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [docs, setDocs] = useState<DocFila[]>([]);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(1);
  const [texto, setTexto] = useState("");
  const [subcarpetas, setSubcarpetas] = useState(true);
  const [tipo, setTipo] = useState("");
  const [origen, setOrigen] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [otCodigo, setOtCodigo] = useState("");
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [panel, setPanel] = useState<"" | "carpeta" | "subir" | "editarCarpeta">("");
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);

  const cargarArbol = useCallback(async () => {
    try {
      const r = await llamar<{ puedeGestionar: boolean; gestionaRaiz: boolean; gestionaEn: GestionaEn; carpetas: Carpeta[] }>("GET", "/documentos/carpetas");
      setCarpetas(r.carpetas);
      setGestiona(r.puedeGestionar);
      setGestionaRaiz(!!r.gestionaRaiz);
      setGestionaEn(r.gestionaEn ?? []);
      setError("");
    } catch (e: any) {
      setError(e.message);
    }
  }, []);
  const cargarDocs = useCallback(async () => {
    setCargando(true);
    try {
      const r = await llamar<{ data: DocFila[]; meta: { page: number; limit: number; total: number } }>(
        "GET",
        `/documentos/buscar${qs({
          carpetaId: sel,
          subcarpetas: sel && subcarpetas ? "true" : null,
          q: texto.trim() || null,
          tipo: tipo || null,
          origen: origen || null,
          desde: desde || null,
          hasta: hasta || null,
          otCodigo: otCodigo.trim() || null,
          page: pagina,
          limit: POR_PAGINA,
        })}`,
      );
      setDocs(r.data ?? []);
      setTotal(r.meta?.total ?? 0);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, [sel, texto, subcarpetas, tipo, origen, desde, hasta, otCodigo, pagina]);
  const abrir = useCallback(async (id: string) => {
    try {
      setFicha(await llamar("GET", `/documentos/archivos/${id}`));
    } catch (e: any) {
      toast.error(e.message);
    }
  }, []);

  useEffect(() => {
    cargarArbol();
    setEsAdmin(leerAcceso().admin);
    // ?doc=<id>: abre la ficha de ese documento (enlace desde el buscador de emitidos).
    const doc = new URLSearchParams(window.location.search).get("doc");
    if (doc) abrir(doc);
  }, [cargarArbol, abrir]);
  useEffect(() => {
    const t = setTimeout(cargarDocs, 250);
    return () => clearTimeout(t);
  }, [cargarDocs]);
  // Cualquier cambio de filtro o carpeta vuelve a la primera página.
  useEffect(() => setPagina(1), [sel, texto, subcarpetas, tipo, origen, desde, hasta, otCodigo]);

  const actual = carpetas.find((c) => c.id === sel) ?? null;
  const refrescar = async (id?: string) => {
    await Promise.all([cargarArbol(), cargarDocs()]);
    if (id) await abrir(id);
  };
  const hayFiltros = !!(texto || tipo || origen || desde || hasta || otCodigo);
  const limpiar = () => {
    setTexto("");
    setTipo("");
    setOrigen("");
    setDesde("");
    setHasta("");
    setOtCodigo("");
  };
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const conCarpeta = !sel || subcarpetas;

  const sincronizar = async () => {
    setSincronizando(true);
    try {
      const r = await llamar<{ resumen: Record<string, { creado: number; nueva_version: number; sin_cambios: number; error: number }> }>("POST", "/documentos/sincronizar");
      const filas = Object.values(r.resumen ?? {});
      if (!filas.length) {
        toast.info("Ya hay una sincronización en curso. Vuelva a intentarlo en unos minutos.");
      } else {
        const suma = (k: "creado" | "nueva_version" | "error") => filas.reduce((a, x) => a + (x[k] ?? 0), 0);
        const msg = `Sincronización terminada: ${suma("creado")} documentos nuevos, ${suma("nueva_version")} versiones nuevas, ${suma("error")} con error.`;
        if (suma("error")) toast.error(msg);
        else toast.ok(msg);
      }
      await refrescar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSincronizando(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page">Gestor documental</h1>
          <p className="subtitle">
            Documentos del sistema de gestión, de los laboratorios y de clientes, en carpetas, con versiones y permisos. Lo que emite el LIMS (informes, certificados,
            cotizaciones, oficios y otros) queda solo en «Documentos del sistema», para consulta y descarga. También se puede buscar en el{" "}
            <Link href={"/documentos" as any} style={{ color: "var(--accent)" }}>buscador de documentos emitidos</Link>.
          </p>
        </div>
        {esAdmin && (
          <button type="button" className="btn ghost sm" onClick={sincronizar} disabled={sincronizando} title="Trae ahora lo emitido que aún no está en el gestor (se hace solo cada pocos minutos)">
            {sincronizando ? "Sincronizando…" : "Sincronizar documentos del sistema"}
          </button>
        )}
      </div>
      {error && <div className="alert warn" role="alert">{error}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(200px, 260px) minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
        <nav className="card" aria-label="Carpetas" style={{ padding: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <strong style={{ fontSize: 13 }}>Carpetas</strong>
            {gestiona && (actual ? !actual.sistema && (actual.gestionable || !(actual.unidad || actual.unidadHeredada)) : gestionaRaiz) && (
              <button type="button" className="btn ghost sm" onClick={() => setPanel("carpeta")} title={actual ? `Nueva subcarpeta en ${actual.nombre}` : "Nueva carpeta raíz"}>
                + Carpeta
              </button>
            )}
          </div>
          <button type="button" onClick={() => { setSel(null); setFicha(null); setPanel(""); }} style={estiloItem(0, sel === null)}>
            Todas las carpetas
          </button>
          {carpetas.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => { setSel(c.id); setFicha(null); setPanel(""); }}
              style={estiloItem(c.nivel + 1, sel === c.id)}
              title={c.sistema ? `${c.ruta} (carpeta del sistema: la llena el LIMS)` : c.ruta}
            >
              <span aria-hidden>{c.sistema ? "🔒" : "📁"}</span> {c.nombre}
              {c.documentos > 0 && <span style={{ color: "var(--muted)", fontSize: 11 }}> ({c.documentos})</span>}
              {c.sistema && c.nivel === 0 && <span className="pill blue" style={{ marginLeft: 4, fontSize: 10 }}>Sistema</span>}
              {!c.sistema && (c.unidad || c.unidadHeredada) && <span className="pill gray" style={{ marginLeft: 4, fontSize: 10 }}>{(c.unidad ?? c.unidadHeredada)!.split(" · ")[0]}</span>}
            </button>
          ))}
          {!carpetas.length && <p className="subtitle" style={{ margin: 0 }}>Sin carpetas.</p>}
        </nav>

        <div>
          <div className="card" style={{ marginBottom: 12 }}>
            <div className="toolbar" style={{ margin: 0, alignItems: "flex-end", flexWrap: "wrap", gap: 8 }}>
              <div className="field" style={{ margin: 0, flex: "1 1 240px" }}>
                <label htmlFor="g-buscar">Buscar</label>
                <input id="g-buscar" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Título, código, Nº oficial, OT, cliente o proyecto" />
              </div>
              <div className="field" style={{ margin: 0, minWidth: 180 }}>
                <label htmlFor="g-tipo">Tipo</label>
                <select id="g-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
                  <option value="">Todos</option>
                  <OpcionesTipo tipos={tipos} />
                </select>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="g-origen">Origen</label>
                <select id="g-origen" value={origen} onChange={(e) => setOrigen(e.target.value)}>
                  <option value="">Todos</option>
                  <option value="MANUAL">Manual</option>
                  <option value="SISTEMA">Emitido por el LIMS</option>
                  <option value="ADJUNTO">Adjunto</option>
                </select>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="g-desde">Desde</label>
                <input id="g-desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="g-hasta">Hasta</label>
                <input id="g-hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
              </div>
              <div className="field" style={{ margin: 0, width: 150 }}>
                <label htmlFor="g-ot">OT</label>
                <input id="g-ot" value={otCodigo} onChange={(e) => setOtCodigo(e.target.value)} placeholder="Código exacto" />
              </div>
              {hayFiltros && <button type="button" className="btn ghost sm" onClick={limpiar}>Limpiar filtros</button>}
            </div>
            <div className="toolbar" style={{ margin: "8px 0 0", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              {sel && (
                <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12.5 }}>
                  <input type="checkbox" checked={subcarpetas} onChange={(e) => setSubcarpetas(e.target.checked)} style={{ width: "auto" }} />
                  Incluir subcarpetas
                </label>
              )}
              {gestiona && actual?.gestionable && (
                <>
                  <button type="button" className="btn sm" onClick={() => setPanel("editarCarpeta")}>Renombrar / mover carpeta</button>
                  <button type="button" className="btn primary sm" onClick={() => setPanel("subir")}>Subir documento</button>
                </>
              )}
            </div>
            {actual && <p className="subtitle" style={{ margin: "8px 0 0" }}>Carpeta: {actual.ruta}{actual.unidad ? ` · restringida a ${actual.unidad}` : actual.unidadHeredada ? ` · restringida a ${actual.unidadHeredada} (heredado)` : ""}</p>}
            {actual?.sistema && (
              <p className="subtitle" style={{ margin: "4px 0 0" }}>Carpeta del sistema: la llena el LIMS con lo que emite. Aquí no se suben documentos ni se cambia la carpeta.</p>
            )}
            {gestiona && !sel && <p className="subtitle" style={{ margin: "8px 0 0" }}>Elija una carpeta para subir documentos.</p>}
            {gestiona && actual && !actual.sistema && !actual.gestionable && (
              <p className="subtitle" style={{ margin: "4px 0 0" }}>
                {actual.unidad || actual.unidadHeredada
                  ? "Usted no gestiona documentos en la unidad de esta carpeta: aquí solo consulta."
                  : "Carpeta común: los documentos los sube un perfil global (Calidad, Dirección o Administración). Usted puede crear aquí la subcarpeta de su unidad."}
              </p>
            )}
          </div>

          {panel === "carpeta" && !actual?.sistema && <NuevaCarpeta padre={actual} gestionaEn={gestionaEn} onListo={async () => { setPanel(""); await cargarArbol(); }} onCancelar={() => setPanel("")} />}
          {panel === "editarCarpeta" && actual && !actual.sistema && (
            <EditarCarpeta carpeta={actual} carpetas={carpetas} gestionaEn={gestionaEn} onListo={async (borrada) => { setPanel(""); if (borrada) setSel(null); await refrescar(); }} onCancelar={() => setPanel("")} />
          )}
          {panel === "subir" && actual && !actual.sistema && <SubirDocumento carpeta={actual} tipos={tipos} onListo={async (id) => { setPanel(""); await refrescar(id); }} onCancelar={() => setPanel("")} />}

          <div className="card card--table" style={{ marginBottom: 12, overflowX: "auto" }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Código</th><th>Título</th><th>Tipo</th><th>Nº oficial</th><th>Emisión</th><th>Unidad</th>
                  {conCarpeta && <th>Carpeta</th>}<th>Versión</th><th>Vínculos</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => {
                  const o = origenDoc(d.origen);
                  return (
                    <tr key={d.id} onClick={() => abrir(d.id)} style={{ cursor: "pointer", background: ficha?.id === d.id ? "rgba(37,99,235,.06)" : undefined }}>
                      <td className="codigo">{d.codigo}</td>
                      <td>
                        <button type="button" className="linklike" onClick={(e) => { e.stopPropagation(); abrir(d.id); }} style={{ background: "none", border: 0, padding: 0, color: "var(--accent)", cursor: "pointer", textAlign: "left" }}>
                          {d.titulo}
                        </button>
                        {d.restringido && <span className="pill red" style={{ marginLeft: 6 }} title="Solo usuarios autorizados">Restringido</span>}
                        {estadoOrigenAnulado(d.estadoOrigen) && <span className="pill amber" style={{ marginLeft: 6 }} title="Estado en el módulo que lo emitió">{d.estadoOrigen}</span>}
                        {d.archivo && <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{d.archivo}</div>}
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {d.tipoNombre ?? d.tipo ?? "—"}
                        <div><span className={`pill ${o.pill}`} style={{ fontSize: 10 }}>{o.texto}</span></div>
                      </td>
                      <td style={{ fontSize: 12 }}>{d.numeroOficial ?? "—"}</td>
                      <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>{fechaHora(d.fechaEmision ?? d.creadoEn)}</td>
                      <td style={{ fontSize: 12 }}>{d.unidad ?? "—"}</td>
                      {conCarpeta && <td style={{ fontSize: 12 }}>{d.carpeta}</td>}
                      <td>
                        {d.versionPublicada ? <span className="pill green">v{d.versionPublicada} publicada</span> : <span className="pill amber">Sin publicar</span>}
                        {d.ultimaVersion && d.ultimaVersion !== d.versionPublicada ? <span className="pill amber" style={{ marginLeft: 4 }}>v{d.ultimaVersion} borrador</span> : null}
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {[d.otCodigo && `OT ${d.otCodigo}`, d.muestraCodigo && `Muestra ${d.muestraCodigo}`, d.cliente, d.proyectoCodigo && `Proyecto ${d.proyectoCodigo}`].filter(Boolean).join(" · ") || "—"}
                      </td>
                    </tr>
                  );
                })}
                {!docs.length && (
                  <tr><td colSpan={conCarpeta ? 9 : 8} style={{ textAlign: "center", color: "var(--muted)", padding: 18 }}>{cargando ? "Cargando…" : hayFiltros ? "No hay documentos que coincidan con los filtros." : "No hay documentos aquí."}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <Paginacion pagina={pagina} paginas={paginas} total={total} mostrados={docs.length} onCambiar={setPagina} />

          {ficha && <FichaDocumento ficha={ficha} carpetas={carpetas} tipos={tipos} onCambio={(f) => { setFicha(f); cargarDocs(); cargarArbol(); }} onBorrado={() => { setFicha(null); refrescar(); }} />}
        </div>
      </div>
    </div>
  );
}

function Paginacion({ pagina, paginas, total, mostrados, onCambiar }: { pagina: number; paginas: number; total: number; mostrados: number; onCambiar: (p: number) => void }) {
  if (!total) return null;
  const desde = (pagina - 1) * POR_PAGINA + 1;
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "flex-end", margin: "-4px 0 12px", fontSize: 12.5 }}>
      <span className="subtitle" style={{ margin: 0 }}>
        {desde}–{desde + mostrados - 1} de {total} documento{total === 1 ? "" : "s"}
      </span>
      <button type="button" className="btn sm" disabled={pagina <= 1} onClick={() => onCambiar(pagina - 1)}>Anterior</button>
      <span>Página {pagina} de {paginas}</span>
      <button type="button" className="btn sm" disabled={pagina >= paginas} onClick={() => onCambiar(pagina + 1)}>Siguiente</button>
    </div>
  );
}

function estiloItem(nivel: number, activo: boolean): React.CSSProperties {
  return {
    display: "block",
    width: "100%",
    textAlign: "left",
    border: 0,
    borderRadius: 6,
    padding: "4px 6px",
    paddingLeft: 6 + nivel * 14,
    fontSize: 12.5,
    cursor: "pointer",
    background: activo ? "rgba(37,99,235,.08)" : "transparent",
    fontWeight: activo ? 600 : 400,
    color: "inherit",
  };
}

/* ---------------------------------------------------------- carpetas --- */

function useUnidades() {
  const [u, setU] = useState<{ id: string; codigo: string; nombre: string }[]>([]);
  useEffect(() => {
    llamar<any>("GET", "/ot/laboratorios")
      .then((r) => setU((Array.isArray(r) ? r : r?.data ?? []).map((x: any) => ({ id: x.id, codigo: x.codigo, nombre: x.nombre }))))
      .catch(() => setU([]));
  }, []);
  return u;
}

function NuevaCarpeta({ padre, gestionaEn, onListo, onCancelar }: { padre: Carpeta | null; gestionaEn: GestionaEn; onListo: () => void; onCancelar: () => void }) {
  const todas = useUnidades();
  const unidades = useMemo(() => (gestionaEn ? todas.filter((u) => gestionaEn.includes(u.id)) : todas), [todas, gestionaEn]);
  // En una carpeta común que la persona no gestiona, la subcarpeta debe ser de una unidad suya.
  const exigeUnidad = !!padre && !padre.gestionable;
  const [nombre, setNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [unidadId, setUnidadId] = useState("");
  useEffect(() => {
    if (exigeUnidad && !unidadId && unidades.length) setUnidadId(unidades[0].id);
  }, [exigeUnidad, unidadId, unidades]);
  const [ocupado, setOcupado] = useState(false);
  return (
    <form
      className="card"
      style={{ marginBottom: 12 }}
      onSubmit={async (e) => {
        e.preventDefault();
        setOcupado(true);
        try {
          await llamar("POST", "/documentos/carpetas", { nombre, descripcion: descripcion || undefined, padreId: padre?.id, unidadId: unidadId || undefined });
          toast.ok("Carpeta creada.");
          onListo();
        } catch (x: any) {
          toast.error(x.message);
        } finally {
          setOcupado(false);
        }
      }}
    >
      <h2 style={{ marginTop: 0 }}>{padre ? `Nueva subcarpeta en «${padre.ruta}»` : "Nueva carpeta raíz"}</h2>
      <div className="form-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        <div className="field"><label htmlFor="nc-nombre">Nombre</label><input id="nc-nombre" required maxLength={120} value={nombre} onChange={(e) => setNombre(e.target.value)} /></div>
        <div className="field">
          <label htmlFor="nc-unidad">{exigeUnidad ? "Unidad de la carpeta" : "Restringir a un laboratorio (opcional)"}</label>
          <select id="nc-unidad" required={exigeUnidad} value={unidadId} onChange={(e) => setUnidadId(e.target.value)}>
            {!exigeUnidad && <option value="">{padre?.unidad || padre?.unidadHeredada ? `Hereda: ${padre.unidad ?? padre.unidadHeredada}` : "Visible para todos"}</option>}
            {unidades.map((u) => <option key={u.id} value={u.id}>{u.codigo} · {u.nombre}</option>)}
          </select>
        </div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="nc-desc">Descripción</label><input id="nc-desc" maxLength={500} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} /></div>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn primary sm" disabled={ocupado}>Crear carpeta</button>
        <button type="button" className="btn sm" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

function EditarCarpeta({ carpeta, carpetas, gestionaEn, onListo, onCancelar }: { carpeta: Carpeta; carpetas: Carpeta[]; gestionaEn: GestionaEn; onListo: (borrada?: boolean) => void; onCancelar: () => void }) {
  const todas = useUnidades();
  const unidades = useMemo(() => (gestionaEn ? todas.filter((u) => gestionaEn.includes(u.id) || u.id === carpeta.unidadId) : todas), [todas, gestionaEn, carpeta.unidadId]);
  const [nombre, setNombre] = useState(carpeta.nombre);
  const [padreId, setPadreId] = useState(carpeta.padreId ?? "");
  const [unidadId, setUnidadId] = useState(carpeta.unidadId ?? "");
  // Destinos: carpetas manuales donde gestiona, o comunes si la carpeta tiene unidad propia.
  const destinos = useMemo(
    () => carpetas.filter((c) => c.id !== carpeta.id && !c.sistema && !c.ruta.startsWith(`${carpeta.ruta} / `) && (c.gestionable || (!!carpeta.unidadId && !c.unidad && !c.unidadHeredada))),
    [carpetas, carpeta],
  );
  return (
    <form
      className="card"
      style={{ marginBottom: 12 }}
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await llamar("PATCH", `/documentos/carpetas/${carpeta.id}`, { nombre, padreId: padreId || null, unidadId: unidadId || null });
          toast.ok("Carpeta actualizada.");
          onListo();
        } catch (x: any) {
          toast.error(x.message);
        }
      }}
    >
      <h2 style={{ marginTop: 0 }}>Carpeta «{carpeta.ruta}»</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        <div className="field"><label htmlFor="ec-nombre">Nombre</label><input id="ec-nombre" required maxLength={120} value={nombre} onChange={(e) => setNombre(e.target.value)} /></div>
        <div className="field">
          <label htmlFor="ec-padre">Ubicación</label>
          <select id="ec-padre" value={padreId} onChange={(e) => setPadreId(e.target.value)}>
            {(gestionaEn === null || !carpeta.padreId) && <option value="">(raíz)</option>}
            {destinos.map((c) => <option key={c.id} value={c.id}>{c.ruta}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ec-unidad">Restringida a</label>
          <select id="ec-unidad" value={unidadId} onChange={(e) => setUnidadId(e.target.value)}>
            {(gestionaEn === null || !!carpeta.unidadHeredada || !carpeta.unidadId) && (
              <option value="">{carpeta.unidadHeredada ? `Hereda: ${carpeta.unidadHeredada}` : "Visible para todos"}</option>
            )}
            {unidades.map((u) => <option key={u.id} value={u.id}>{u.codigo} · {u.nombre}</option>)}
          </select>
        </div>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn primary sm">Guardar</button>
        <button type="button" className="btn sm" onClick={onCancelar}>Cancelar</button>
        <button
          type="button"
          className="btn danger sm"
          style={{ marginLeft: "auto" }}
          onClick={async () => {
            if (!confirm(`¿Eliminar la carpeta «${carpeta.nombre}»? Solo se puede si está vacía.`)) return;
            try {
              await llamar("DELETE", `/documentos/carpetas/${carpeta.id}`);
              toast.ok("Carpeta eliminada.");
              onListo(true);
            } catch (x: any) {
              toast.error(x.message);
            }
          }}
        >
          Eliminar carpeta
        </button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------- documentos --- */

function SubirDocumento({ carpeta, tipos, onListo, onCancelar }: { carpeta: Carpeta; tipos: TipoDocumental[]; onListo: (id: string) => void; onCancelar: () => void }) {
  const manuales = useMemo(() => tipos.filter((t) => t.origen === "MANUAL"), [tipos]);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [tipo, setTipo] = useState("");
  const [proyectoCodigo, setProyectoCodigo] = useState("");
  const [titulo, setTitulo] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [otCodigo, setOtCodigo] = useState("");
  const [muestraCodigo, setMuestraCodigo] = useState("");
  const [publicar, setPublicar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  return (
    <form
      className="card"
      style={{ marginBottom: 12 }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!archivo) return toast.error("Elija el archivo.");
        setOcupado(true);
        try {
          const f = new FormData();
          f.append("carpetaId", carpeta.id);
          if (titulo.trim()) f.append("titulo", titulo.trim());
          if (descripcion.trim()) f.append("descripcion", descripcion.trim());
          if (otCodigo.trim()) f.append("otCodigo", otCodigo.trim());
          if (muestraCodigo.trim()) f.append("muestraCodigo", muestraCodigo.trim());
          if (tipo) f.append("tipo", tipo);
          if (proyectoCodigo.trim()) f.append("proyectoCodigo", proyectoCodigo.trim());
          f.append("publicar", String(publicar));
          f.append("archivo", archivo, archivo.name);
          const d = await subirFormulario<{ id: string; codigo: string }>("/documentos/archivos", f);
          toast.ok(`Documento ${d.codigo} creado${publicar ? " y publicado" : " como borrador"}.`);
          onListo(d.id);
        } catch (x: any) {
          toast.error(x.message);
        } finally {
          setOcupado(false);
        }
      }}
    >
      <h2 style={{ marginTop: 0 }}>Subir documento a «{carpeta.ruta}»</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="sd-archivo">Archivo (PDF, Word, Excel, PowerPoint, imagen o texto; máx. 20 MB)</label>
          <input id="sd-archivo" type="file" accept={ACEPTA} required onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
        </div>
        <div className="field"><label htmlFor="sd-titulo">Título (si se deja vacío, el nombre del archivo)</label><input id="sd-titulo" maxLength={200} value={titulo} onChange={(e) => setTitulo(e.target.value)} /></div>
        <div className="field">
          <label htmlFor="sd-tipo">Tipo de documento</label>
          <select id="sd-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
            <option value="">Otro (sin clasificar)</option>
            <OpcionesTipo tipos={manuales.filter((t) => t.codigo !== "OTRO")} />
          </select>
        </div>
        <div className="field"><label htmlFor="sd-ot">OT vinculada (código, opcional)</label><input id="sd-ot" value={otCodigo} onChange={(e) => setOtCodigo(e.target.value)} placeholder="OT-2026-0001" /></div>
        <div className="field"><label htmlFor="sd-muestra">Muestra vinculada (código, opcional)</label><input id="sd-muestra" value={muestraCodigo} onChange={(e) => setMuestraCodigo(e.target.value)} /></div>
        <div className="field"><label htmlFor="sd-proyecto">Proyecto (código, opcional)</label><input id="sd-proyecto" value={proyectoCodigo} onChange={(e) => setProyectoCodigo(e.target.value)} /></div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="sd-desc">Descripción</label><input id="sd-desc" maxLength={2000} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} /></div>
      </div>
      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12.5, marginBottom: 10 }}>
        <input type="checkbox" checked={publicar} onChange={(e) => setPublicar(e.target.checked)} style={{ width: "auto" }} />
        Publicar ahora (si no, queda como borrador y solo lo ven quienes pueden editarlo; quienes solo consultan no lo ven hasta que se publique)
      </label>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn primary sm" disabled={ocupado}>{ocupado ? "Subiendo…" : "Subir"}</button>
        <button type="button" className="btn sm" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

function FichaDocumento({ ficha, carpetas, tipos, onCambio, onBorrado }: { ficha: Ficha; carpetas: Carpeta[]; tipos: TipoDocumental[]; onCambio: (f: Ficha) => void; onBorrado: () => void }) {
  const o = origenDoc(ficha.origen);
  const editable = !ficha.soloLectura && ficha.puedeEditar;
  const administrable = !ficha.soloLectura && ficha.puedeAdministrar;
  const datos: [string, React.ReactNode][] = [
    ["Tipo", ficha.tipoNombre ?? ficha.tipo ?? "—"],
    ["Origen", <span key="o" className={`pill ${o.pill}`}>{o.texto}</span>],
    ["Nº oficial", ficha.numeroOficial ?? "—"],
    ["Fecha de emisión", ficha.fechaEmision ? fechaHora(ficha.fechaEmision) : "—"],
    ["Unidad", ficha.unidad ?? "—"],
    ["Estado en el origen", ficha.estadoOrigen ? (
      <span key="e" className={estadoOrigenAnulado(ficha.estadoOrigen) ? "pill amber" : undefined}>{ficha.estadoOrigen}</span>
    ) : "—"],
    ["Proyecto", ficha.proyecto ?? "—"],
    ["Análisis", ficha.analisis ?? "—"],
  ];
  const [modo, setModo] = useState<"" | "editar" | "version" | "permisos">("");
  useEffect(() => setModo(""), [ficha.id]);
  const accion = async (fn: () => Promise<Ficha>, ok: string) => {
    try {
      onCambio(await fn());
      toast.ok(ok);
      setModo("");
    } catch (x: any) {
      toast.error(x.message);
    }
  };
  return (
    <section className="card" aria-label={`Documento ${ficha.codigo}`} style={{ overflowX: "auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div className="codigo" style={{ fontSize: 12 }}>{ficha.codigo}</div>
          <h2 style={{ margin: "2px 0 4px" }}>{ficha.titulo}</h2>
          <p className="subtitle" style={{ margin: 0 }}>
            {ficha.carpeta} · {ficha.soloLectura ? "registrado por el sistema" : `creado por ${ficha.creadoPor ?? "—"}`} el {fechaHora(ficha.creadoEn)}
            {ficha.restringido && <> · <span className="pill red">Restringido</span></>}
          </p>
          {ficha.descripcion && <p style={{ margin: "6px 0 0", fontSize: 13 }}>{ficha.descripcion}</p>}
          <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "6px 14px", margin: "10px 0 0", fontSize: 12.5 }}>
            {datos.map(([k, v]) => (
              <div key={k}>
                <dt style={{ color: "var(--muted)", fontSize: 11.5 }}>{k}</dt>
                <dd style={{ margin: 0 }}>{v}</dd>
              </div>
            ))}
          </dl>
          <p style={{ margin: "6px 0 0", fontSize: 12.5 }}>
            Vínculos: {[ficha.otCodigo && `OT ${ficha.otCodigo}`, ficha.muestraCodigo && `muestra ${ficha.muestraCodigo}`, ficha.cliente && `cliente ${ficha.cliente}`].filter(Boolean).join(" · ") || "ninguno"}
          </p>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "flex-start", flexWrap: "wrap" }}>
          {ficha.versionPublicada && (
            <button type="button" className="btn primary sm" onClick={() => descargarAdjunto(`/documentos/archivos/${ficha.id}/descargar`, ficha.versiones.find((v) => v.numero === ficha.versionPublicada)?.archivo ?? ficha.codigo).catch((x) => toast.error(x.message))}>
              Descargar v{ficha.versionPublicada}
            </button>
          )}
          {editable && (
            <>
              <button type="button" className="btn sm" onClick={() => setModo(modo === "version" ? "" : "version")}>Nueva versión</button>
              <button type="button" className="btn sm" onClick={() => setModo(modo === "editar" ? "" : "editar")}>{ficha.puedeAdministrar ? "Renombrar / mover" : "Renombrar"}</button>
            </>
          )}
          {administrable && (
            <>
              <button type="button" className="btn sm" onClick={() => setModo(modo === "permisos" ? "" : "permisos")}>Permisos</button>
              <button
                type="button"
                className="btn danger sm"
                onClick={async () => {
                  if (!confirm(`¿Eliminar el documento ${ficha.codigo}? Queda registrado en la bitácora.`)) return;
                  try {
                    await llamar("DELETE", `/documentos/archivos/${ficha.id}`);
                    toast.ok("Documento eliminado.");
                    onBorrado();
                  } catch (x: any) {
                    toast.error(x.message);
                  }
                }}
              >
                Eliminar
              </button>
            </>
          )}
        </div>
      </div>

      {ficha.soloLectura && (
        <div className="alert info" style={{ marginTop: 10 }}>
          Documento {ficha.origen === "ADJUNTO" ? "adjuntado en su módulo" : "emitido por el LIMS"}: se modifica en su módulo; aquí se consulta y descarga.
          Cada reemisión o copia firmada queda como una versión nueva.
        </div>
      )}

      {editable && modo === "version" && <NuevaVersion ficha={ficha} onListo={(f) => { onCambio(f); setModo(""); }} />}
      {editable && modo === "editar" && <EditarDocumento ficha={ficha} carpetas={carpetas.filter((c) => !c.sistema && (c.gestionable || c.id === ficha.carpetaId))} tipos={tipos} onGuardar={(b) => accion(() => llamar("PATCH", `/documentos/archivos/${ficha.id}`, b), "Documento actualizado.")} />}
      {administrable && modo === "permisos" && <Permisos ficha={ficha} onGuardar={(b) => accion(() => llamar("PUT", `/documentos/archivos/${ficha.id}/accesos`, b), "Permisos guardados.")} />}

      <h3 style={{ fontSize: 13, margin: "14px 0 6px" }}>Historial de versiones</h3>
      <table className="data">
        <thead><tr><th>Versión</th><th>Archivo</th><th>Estado</th><th>Subida</th><th>Publicada</th><th>Comentario</th><th /></tr></thead>
        <tbody>
          {ficha.versiones.map((v) => {
            const e = ESTADO_VERSION[v.estado];
            return (
              <tr key={v.numero}>
                <td>v{v.numero}</td>
                <td style={{ fontSize: 12 }}>{v.archivo}<div style={{ color: "var(--muted)", fontSize: 11 }} title={`SHA-256 ${v.hashSha256}`}>{tamano(v.bytes)} · SHA-256 {v.hashSha256.slice(0, 12)}…</div></td>
                <td><span className={`pill ${e.pill}`}>{e.texto}</span></td>
                <td style={{ fontSize: 12 }}>{fechaHora(v.subidoEn)}<div style={{ color: "var(--muted)" }}>{v.subidoPor ?? ""}</div></td>
                <td style={{ fontSize: 12 }}>{v.publicadoEn ? <>{fechaHora(v.publicadoEn)}<div style={{ color: "var(--muted)" }}>{v.publicadoPor ?? ""}</div></> : "—"}</td>
                <td style={{ fontSize: 12 }}>{v.comentario ?? "—"}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button type="button" className="btn ghost sm" onClick={() => descargarAdjunto(`/documentos/archivos/${ficha.id}/descargar?numero=${v.numero}`, v.archivo).catch((x) => toast.error(x.message))}>Descargar</button>
                  {editable && v.estado !== "PUBLICADA" && (
                    <button type="button" className="btn sm" onClick={() => accion(() => llamar("POST", `/documentos/archivos/${ficha.id}/versiones/${v.numero}/publicar`), `Versión ${v.numero} publicada.`)}>
                      Publicar
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
          {!ficha.versiones.length && <tr><td colSpan={7} style={{ color: "var(--muted)", textAlign: "center" }}>Aún no hay versión publicada.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

function NuevaVersion({ ficha, onListo }: { ficha: Ficha; onListo: (f: Ficha) => void }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [comentario, setComentario] = useState("");
  const [publicar, setPublicar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  return (
    <form
      style={{ borderTop: "1px solid var(--line)", marginTop: 12, paddingTop: 10 }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!archivo) return toast.error("Elija el archivo.");
        setOcupado(true);
        try {
          const f = new FormData();
          if (comentario.trim()) f.append("comentario", comentario.trim());
          f.append("publicar", String(publicar));
          f.append("archivo", archivo, archivo.name);
          onListo(await subirFormulario<Ficha>(`/documentos/archivos/${ficha.id}/versiones`, f));
          toast.ok(publicar ? "Versión subida y publicada." : "Versión subida como borrador.");
        } catch (x: any) {
          toast.error(x.message);
        } finally {
          setOcupado(false);
        }
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        <div className="field"><label htmlFor="nv-archivo">Archivo de la nueva versión</label><input id="nv-archivo" type="file" accept={ACEPTA} required onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} /></div>
        <div className="field"><label htmlFor="nv-coment">Qué cambia</label><input id="nv-coment" maxLength={500} value={comentario} onChange={(e) => setComentario(e.target.value)} /></div>
      </div>
      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12.5, marginBottom: 8 }}>
        <input type="checkbox" checked={publicar} onChange={(e) => setPublicar(e.target.checked)} style={{ width: "auto" }} />
        Publicar al subir (la versión publicada anterior pasa a «Reemplazada»)
      </label>
      <button className="btn primary sm" disabled={ocupado}>{ocupado ? "Subiendo…" : "Subir versión"}</button>
    </form>
  );
}

function EditarDocumento({ ficha, carpetas, tipos, onGuardar }: { ficha: Ficha; carpetas: Carpeta[]; tipos: TipoDocumental[]; onGuardar: (b: any) => void }) {
  const manuales = useMemo(() => tipos.filter((t) => t.origen === "MANUAL"), [tipos]);
  const [tipo, setTipo] = useState(ficha.tipo ?? "OTRO");
  const [proyectoCodigo, setProyectoCodigo] = useState(ficha.proyecto ? ficha.proyecto.split(" · ")[0] : "");
  const [titulo, setTitulo] = useState(ficha.titulo);
  const [descripcion, setDescripcion] = useState(ficha.descripcion ?? "");
  const [carpetaId, setCarpetaId] = useState(ficha.carpetaId);
  const [otCodigo, setOtCodigo] = useState(ficha.otCodigo ?? "");
  const [muestraCodigo, setMuestraCodigo] = useState(ficha.muestraCodigo ?? "");
  return (
    <form
      style={{ borderTop: "1px solid var(--line)", marginTop: 12, paddingTop: 10 }}
      onSubmit={(e) => {
        e.preventDefault();
        const b: Record<string, unknown> = { titulo, descripcion, carpetaId, otCodigo, muestraCodigo, tipo };
        // El proyecto solo se envía si cambió (vacío = quitar el proyecto).
        const proyectoAntes = ficha.proyecto ? ficha.proyecto.split(" · ")[0] : "";
        if (proyectoCodigo.trim() !== proyectoAntes) b.proyectoCodigo = proyectoCodigo.trim();
        onGuardar(b);
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        <div className="field"><label htmlFor="ed-titulo">Título</label><input id="ed-titulo" required maxLength={200} value={titulo} onChange={(e) => setTitulo(e.target.value)} /></div>
        {ficha.puedeAdministrar ? (
          <div className="field">
            <label htmlFor="ed-carpeta">Carpeta</label>
            <select id="ed-carpeta" value={carpetaId} onChange={(e) => setCarpetaId(e.target.value)}>
              {carpetas.map((c) => <option key={c.id} value={c.id}>{c.ruta}</option>)}
            </select>
          </div>
        ) : (
          <div className="field">
            <label>Carpeta</label>
            <div style={{ fontSize: 12.5, padding: "6px 0" }}>{ficha.carpeta} <span style={{ color: "var(--muted)" }}>(moverlo de carpeta lo hace quien gestiona documentos)</span></div>
          </div>
        )}
        <div className="field"><label htmlFor="ed-ot">OT (código; vacío = sin OT)</label><input id="ed-ot" value={otCodigo} onChange={(e) => setOtCodigo(e.target.value)} /></div>
        <div className="field"><label htmlFor="ed-muestra">Muestra (código)</label><input id="ed-muestra" value={muestraCodigo} onChange={(e) => setMuestraCodigo(e.target.value)} /></div>
        <div className="field">
          <label htmlFor="ed-tipo">Tipo de documento</label>
          <select id="ed-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
            {!manuales.some((t) => t.codigo === tipo) && <option value={tipo}>{ficha.tipoNombre ?? tipo}</option>}
            <OpcionesTipo tipos={manuales} />
          </select>
        </div>
        <div className="field"><label htmlFor="ed-proyecto">Proyecto (código; vacío = sin proyecto)</label><input id="ed-proyecto" value={proyectoCodigo} onChange={(e) => setProyectoCodigo(e.target.value)} /></div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="ed-desc">Descripción</label><input id="ed-desc" maxLength={2000} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} /></div>
      </div>
      <button className="btn primary sm">Guardar cambios</button>
    </form>
  );
}

function Permisos({ ficha, onGuardar }: { ficha: Ficha; onGuardar: (b: any) => void }) {
  const [restringido, setRestringido] = useState(ficha.restringido);
  const [lista, setLista] = useState(ficha.accesos);
  const [buscar, setBuscar] = useState("");
  const [opciones, setOpciones] = useState<{ id: string; nombre: string; username: string }[]>([]);
  useEffect(() => {
    if (buscar.trim().length < 2) return setOpciones([]);
    const t = setTimeout(() => llamar<any[]>("GET", `/documentos/usuarios${qs({ q: buscar.trim() })}`).then(setOpciones).catch(() => setOpciones([])), 250);
    return () => clearTimeout(t);
  }, [buscar]);
  return (
    <form
      style={{ borderTop: "1px solid var(--line)", marginTop: 12, paddingTop: 10 }}
      onSubmit={(e) => {
        e.preventDefault();
        // Restringido sin nadie en la lista lo rechaza la API (se muestra su mensaje); si quedó
        // una búsqueda escrita, lo más probable es que faltó pulsar «Agregar».
        if (restringido && !lista.length && buscar.trim()) toast.info("La persona que buscó no se agregó a la lista: falta pulsar «Agregar».");
        onGuardar({ restringido, accesos: lista.map((a) => ({ usuarioId: a.usuarioId, nivel: a.nivel })) });
      }}
    >
      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12.5, marginBottom: 8 }}>
        <input type="checkbox" checked={restringido} onChange={(e) => setRestringido(e.target.checked)} style={{ width: "auto" }} />
        Restringido: solo lo ven las personas de esta lista, quien lo creó y los perfiles globales
      </label>
      <div className="field" style={{ maxWidth: 360 }}>
        <label htmlFor="pe-buscar">Agregar persona (nombre o usuario)</label>
        <input id="pe-buscar" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
      </div>
      {opciones.length > 0 && (
        <ul style={{ margin: "0 0 8px", paddingLeft: 18, fontSize: 12.5 }}>
          {opciones.filter((o) => !lista.some((a) => a.usuarioId === o.id)).map((o) => (
            <li key={o.id}>
              {o.nombre} ({o.username}){" "}
              <button type="button" className="btn ghost sm" onClick={() => { setLista([...lista, { usuarioId: o.id, nombre: o.nombre, username: o.username, nivel: "ver" }]); setBuscar(""); }}>Agregar</button>
            </li>
          ))}
        </ul>
      )}
      <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--muted)" }}>
        «Ver»: consulta y descarga la versión publicada. «Ver y editar»: además sube versiones nuevas, las publica y cambia título,
        descripción y vínculos de este documento, aunque no gestione documentos. Mover de carpeta, cambiar permisos y eliminar
        quedan para quienes gestionan documentos.
      </p>
      <table className="data" style={{ marginBottom: 8 }}>
        <thead><tr><th>Persona</th><th>Permiso</th><th /></tr></thead>
        <tbody>
          {lista.map((a) => (
            <tr key={a.usuarioId}>
              <td>{a.nombre} <span style={{ color: "var(--muted)" }}>({a.username})</span></td>
              <td>
                <select aria-label={`Permiso de ${a.nombre}`} value={a.nivel} onChange={(e) => setLista(lista.map((x) => (x.usuarioId === a.usuarioId ? { ...x, nivel: e.target.value as "ver" | "editar" } : x)))}>
                  <option value="ver">Ver</option>
                  <option value="editar">Ver y editar</option>
                </select>
              </td>
              <td style={{ textAlign: "right" }}><button type="button" className="btn ghost sm" onClick={() => setLista(lista.filter((x) => x.usuarioId !== a.usuarioId))}>Quitar</button></td>
            </tr>
          ))}
          {!lista.length && <tr><td colSpan={3} style={{ color: "var(--muted)", textAlign: "center" }}>Nadie en la lista.</td></tr>}
        </tbody>
      </table>
      <button className="btn primary sm">Guardar permisos</button>
    </form>
  );
}
