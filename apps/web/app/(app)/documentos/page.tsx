"use client";

// ===========================================================================
// Documentos · Buscador de lo EMITIDO por el LIMS (contrato §4.6.1, §4.6.2).
// Todo lo que el LIMS emite (informes, certificados, cotizaciones, oficios,
// documentos de cobro, BPCH, SAEC, metrología) y los adjuntos estructurados
// (OC del cliente, certificados de proveedor, especificaciones, documentos de
// la OT) quedan en el gestor documental con su PDF congelado y sus versiones.
// Esta pantalla los busca con GET /documentos/buscar y los descarga; el árbol
// de carpetas, las versiones y los permisos están en /documentos/gestor.
// ===========================================================================

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { llamar, qs } from "@/lib/laboratorio";
import { descargarAdjunto } from "@/lib/d11";
import { fechaHora } from "@/lib/format";
import { origenDoc, estadoOrigenAnulado, tiposAgrupados, type TipoDocumental } from "@/lib/documentos";
import { toast } from "@/components/ui/feedback";

interface Documento {
  id: string;
  codigo: string;
  titulo: string;
  archivo: string | null;
  versionPublicada: number | null;
  origen: "MANUAL" | "SISTEMA" | "ADJUNTO";
  tipo: string | null;
  tipoNombre: string | null;
  numeroOficial: string | null;
  fechaEmision: string | null;
  estadoOrigen: string | null;
  unidad: string | null;
  otCodigo: string | null;
  cliente: string | null;
  proyectoCodigo: string | null;
  creadoEn: string;
}

const POR_PAGINA = 50;

export default function DocumentosPage() {
  const [tipos, setTipos] = useState<TipoDocumental[]>([]);
  const [q, setQ] = useState("");
  const [origen, setOrigen] = useState("SISTEMA");
  const [tipo, setTipo] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [otCodigo, setOtCodigo] = useState("");
  const [pagina, setPagina] = useState(1);

  const [data, setData] = useState<Documento[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    llamar<TipoDocumental[]>("GET", "/documentos/tipos").then((r) => setTipos(Array.isArray(r) ? r : [])).catch(() => setTipos([]));
  }, []);

  // El selector de tipo muestra solo los tipos del origen elegido.
  const tiposVisibles = origen ? tipos.filter((t) => t.origen === origen) : tipos;
  useEffect(() => {
    if (tipo && !tiposVisibles.some((t) => t.codigo === tipo)) setTipo("");
  }, [origen]); // eslint-disable-line react-hooks/exhaustive-deps

  const buscar = useCallback(async () => {
    setLoading(true);
    try {
      const r = await llamar<{ data: Documento[]; meta: { total: number } }>(
        "GET",
        `/documentos/buscar${qs({
          q: q.trim() || null,
          origen: origen || null,
          tipo: tipo || null,
          desde: desde || null,
          hasta: hasta || null,
          otCodigo: otCodigo.trim() || null,
          orden: "fecha",
          page: pagina,
          limit: POR_PAGINA,
        })}`,
      );
      setData(r.data ?? []);
      setTotal(r.meta?.total ?? 0);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [q, origen, tipo, desde, hasta, otCodigo, pagina]);

  useEffect(() => {
    const t = setTimeout(buscar, 300);
    return () => clearTimeout(t);
  }, [buscar]);
  useEffect(() => setPagina(1), [q, origen, tipo, desde, hasta, otCodigo]);

  const hayFiltros = !!(q || tipo || desde || hasta || otCodigo || origen !== "SISTEMA");
  const limpiar = () => {
    setQ("");
    setOrigen("SISTEMA");
    setTipo("");
    setDesde("");
    setHasta("");
    setOtCodigo("");
  };
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const primero = (pagina - 1) * POR_PAGINA + 1;

  const descargar = (d: Documento) =>
    descargarAdjunto(`/documentos/archivos/${d.id}/descargar`, d.archivo ?? `${d.codigo}.pdf`).catch((x) => toast.error(x.message));

  return (
    <div>
      <h1 className="page">Buscador de documentos emitidos</h1>
      <p className="subtitle">
        Informes, certificados, cotizaciones, oficios, documentos de cobro y demás documentos que emite el LIMS, más los adjuntos de
        cada módulo (OC del cliente, certificados de proveedores, especificaciones, documentos de la OT). Cada uno queda en PDF con sus
        versiones. Se muestran los de los laboratorios de su alcance. Los procedimientos, instructivos y otros documentos subidos a mano
        están en el{" "}
        <Link href={"/documentos/gestor" as any} style={{ color: "var(--accent)" }}>gestor documental</Link>.
      </p>

      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div className="field" style={{ margin: 0, flex: "1 1 240px", minWidth: 200 }}>
            <label htmlFor="b-q">Buscar</label>
            <input id="b-q" type="text" placeholder="Título, código, Nº oficial, OT, cliente o proyecto" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="b-origen">Origen</label>
            <select id="b-origen" value={origen} onChange={(e) => setOrigen(e.target.value)}>
              <option value="SISTEMA">Emitidos por el LIMS</option>
              <option value="ADJUNTO">Adjuntos</option>
              <option value="">Todos (incluye los subidos a mano)</option>
            </select>
          </div>
          <div className="field" style={{ margin: 0, minWidth: 180 }}>
            <label htmlFor="b-tipo">Tipo</label>
            <select id="b-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="">Todos</option>
              {tiposAgrupados(tiposVisibles).map(([g, lista]) => (
                <optgroup key={g} label={g}>
                  {lista.map((t) => <option key={t.codigo} value={t.codigo}>{t.nombre}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="b-desde">Desde</label>
            <input id="b-desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="b-hasta">Hasta</label>
            <input id="b-hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </div>
          <div className="field" style={{ margin: 0, width: 150 }}>
            <label htmlFor="b-ot">OT</label>
            <input id="b-ot" value={otCodigo} onChange={(e) => setOtCodigo(e.target.value)} placeholder="Código exacto" />
          </div>
          {hayFiltros && (
            <button type="button" className="btn outline sm" onClick={limpiar}>
              Limpiar
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert warn" role="alert">{error}</div>}

      <div className="card card--table" style={{ marginBottom: 12, overflowX: "auto" }}>
        <table className="data">
          <thead>
            <tr>
              <th>Tipo</th><th>Código</th><th>Título</th><th>Nº oficial</th><th>Emisión</th><th>Unidad</th><th>OT</th><th>Cliente</th><th />
            </tr>
          </thead>
          <tbody>
            {data.map((d) => {
              const o = origenDoc(d.origen);
              return (
                <tr key={d.id}>
                  <td style={{ fontSize: 12 }}>
                    {d.tipoNombre ?? d.tipo ?? "—"}
                    {origen === "" && <div><span className={`pill ${o.pill}`} style={{ fontSize: 10 }}>{o.texto}</span></div>}
                  </td>
                  <td className="codigo">{d.codigo}</td>
                  <td>
                    {d.titulo}
                    {estadoOrigenAnulado(d.estadoOrigen) && <span className="pill amber" style={{ marginLeft: 6 }} title="Estado en el módulo que lo emitió">{d.estadoOrigen}</span>}
                  </td>
                  <td style={{ fontSize: 12 }}>{d.numeroOficial ?? "—"}</td>
                  <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>{fechaHora(d.fechaEmision ?? d.creadoEn)}</td>
                  <td style={{ fontSize: 12 }}>{d.unidad ?? "—"}</td>
                  <td>{d.otCodigo ? <span className="codigo">{d.otCodigo}</span> : "—"}</td>
                  <td style={{ fontSize: 12 }}>{d.cliente ?? "—"}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {d.versionPublicada ? (
                      <button type="button" className="btn primary sm" onClick={() => descargar(d)}>Descargar</button>
                    ) : (
                      <span className="pill amber" title="Aún no tiene una versión publicada">Sin publicar</span>
                    )}{" "}
                    <Link className="btn ghost sm" href={`/documentos/gestor?doc=${d.id}` as any}>Ver en el gestor</Link>
                  </td>
                </tr>
              );
            })}
            {!data.length && (
              <tr>
                <td colSpan={9} style={{ textAlign: "center", color: "var(--muted)", padding: 18 }}>
                  {loading ? "Cargando…" : hayFiltros ? "No hay documentos que coincidan con los filtros." : "No hay documentos emitidos."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {total > 0 && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "flex-end", fontSize: 12.5 }}>
          <span className="subtitle" style={{ margin: 0 }}>
            {primero}–{primero + data.length - 1} de {total} documento{total === 1 ? "" : "s"}
          </span>
          <button type="button" className="btn sm" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Anterior</button>
          <span>Página {pagina} de {paginas}</span>
          <button type="button" className="btn sm" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
        </div>
      )}
    </div>
  );
}
