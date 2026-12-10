"use client";

/**
 * Plantillas de correo por etapa de la actividad (contrato §4.5.4).
 *
 * Cada etapa (cotización enviada, OT creada, muestras recibidas, informe
 * oficial, resultado, avisos internos) tiene sus plantillas con marcadores
 * {{variable}}. Quien tiene `correo_plantilla.editar` las renombra, las activa
 * o desactiva y enciende el ENVÍO AUTOMÁTICO en las etapas que tienen
 * disparador (una automática por etapa). El servidor rechaza marcadores que la
 * etapa no conoce (mensajeria/plantillas.service.ts).
 *
 * Asunto y cuerpo tienen VERSIONES (align_plantillas_fijas_1012.sql), con el
 * mismo ciclo que las plantillas de documentos: quien tiene plantilla.gestionar
 * redacta un borrador (la vigente sigue saliendo), otra persona con
 * plantilla.aprobar lo aprueba con un motivo, queda el historial, se compara y
 * se puede volver a una versión anterior. Cada correo enviado guarda la
 * versión con que salió.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { api } from "@/lib/api";
import { usePermisos } from "@/lib/permisos";
import { fechaHora } from "@/lib/format";
import { toast } from "@/components/ui/feedback";
import { htmlSeguro } from "@/lib/html-seguro";

interface Etapa {
  etapa: string;
  nombre: string;
  disparador: string | null;
  destino: "cliente" | "interno";
  variables: string[];
}
interface Plantilla {
  id: string | null;
  clave: string;
  etapa: string;
  nombre: string;
  asunto: string;
  cuerpo: string;
  destino: string;
  automatico: boolean;
  activa: boolean;
  actualizadoEn?: string | null;
  actualizadoPor?: string | null;
  versionVigente?: number | null;
  versionBorrador?: number | null;
}
interface VersionCorreo {
  id: string;
  numero: number;
  estado: "BORRADOR" | "VIGENTE" | "RETIRADA";
  asunto: string;
  cuerpo: string;
  motivo: string | null;
  origen: string;
  creadoEn: string;
  creadoPorNombre: string | null;
  aprobadoPorNombre: string | null;
  aprobadoEn: string | null;
  basadaEnNumero: number | null;
  enviados: number;
}
interface HistorialCorreo {
  plantilla: { id: string; clave: string; etapa: string; nombre: string; etapaNombre: string; variables: string[] };
  vigente: VersionCorreo | null;
  borrador: VersionCorreo | null;
  versiones: VersionCorreo[];
}
type Linea = { tipo: "igual" | "quitada" | "agregada"; texto: string };
const PILL_V: Record<string, string> = { VIGENTE: "teal", BORRADOR: "blue", RETIRADA: "gray" };
const ORIGEN_V: Record<string, string> = { migracion: "Texto inicial", pantalla: "Pantalla", restaurada: "Vuelta a versión anterior" };

/** Vista previa con valores de ejemplo (el envío real escapa los valores en el servidor). */
const EJEMPLO: Record<string, string> = {
  cliente: "Laboratorio PRUEBA S.A.",
  codigo: "OT-2026-0042",
  total: "$ 125.000",
  validez: "30",
  fecha: "02-11-2026",
  laboratorio: "LQA · Laboratorio Químico de Alimentos",
  fecha_compromiso: "16-11-2026",
  cantidad: "3",
  muestras: "M-0101, M-0102, M-0103",
  documento: "IE-LQA-2026-0042",
  veredicto: "Cumple",
  titulo: "OT por vencer · OT-2026-0042",
  mensaje: "La OT OT-2026-0042 vence el 05-11-2026 y aún no está terminada.",
  tipo: "ot_por_vencer",
};
const vistaPrevia = (t: string) => t.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k: string) => EJEMPLO[k] ?? `{{${k}}}`);

export default function PlantillasCorreoPage() {
  const { puede, permisos, roles } = usePermisos();
  const editor = puede("correo_plantilla.editar");
  const redacta = puede("plantilla.gestionar");
  // El servidor exige plantilla.aprobar (no basta ser ADMIN en la web).
  const aprueba = permisos.has("plantilla.aprobar") || roles.includes("SUPERADMIN");
  const [versiones, setVersiones] = useState<Plantilla | null>(null);
  const [etapas, setEtapas] = useState<Etapa[]>([]);
  const [filas, setFilas] = useState<Plantilla[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<Plantilla | null>(null);
  const [nueva, setNueva] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await api.getRaw<{ etapas: Etapa[]; data: Plantilla[] }>("mensajeria/plantillas");
      setEtapas(r.etapas ?? []);
      setFilas(r.data ?? []);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, []);
  useEffect(() => void cargar(), [cargar]);

  const porEtapa = useMemo(() => {
    const m = new Map<string, Plantilla[]>();
    for (const p of filas) m.set(p.etapa, [...(m.get(p.etapa) ?? []), p]);
    return m;
  }, [filas]);

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    setGuardando(true);
    try {
      if (nueva) {
        await api.post("/mensajeria/plantillas", { etapa: nueva, nombre: edit.nombre, asunto: edit.asunto, cuerpo: edit.cuerpo });
        toast.ok("Plantilla creada, desactivada y con su versión 1 en borrador: se activa cuando otra persona la aprueba.");
      } else {
        await api.patch(`/mensajeria/plantillas/${edit.id}`, { nombre: edit.nombre, automatico: edit.automatico, activa: edit.activa });
        toast.ok("Plantilla guardada.");
      }
      setEdit(null);
      setNueva(null);
      await cargar();
    } catch (x: any) {
      toast.error(x.message);
    } finally {
      setGuardando(false);
    }
  };

  const alternar = async (p: Plantilla, campo: "automatico" | "activa") => {
    try {
      await api.patch(`/mensajeria/plantillas/${p.id}`, { [campo]: !p[campo] });
      toast.ok(campo === "automatico" ? (!p.automatico ? "Envío automático encendido." : "Envío automático apagado.") : !p.activa ? "Plantilla activada." : "Plantilla desactivada.");
      await cargar();
    } catch (x: any) {
      toast.error(x.message);
    }
  };

  const etapaEdit = etapas.find((x) => x.etapa === (nueva ?? edit?.etapa));

  return (
    <div>
      <PageHeader
        titulo="Plantillas de correo"
        migas={[{ label: "Reportes y comunicación" }, { label: "Mensajería", href: "/mensajeria" }, { label: "Plantillas" }]}
        subtitulo="Textos de los correos de cada etapa de la actividad. Los marcadores {{cliente}}, {{codigo}}… se reemplazan al enviar. En las etapas con disparador, la plantilla con «envío automático» sale sola al cliente cuando ocurre la etapa."
        acciones={<Link href="/mensajeria" className="btn primary sm">📧 Ir a Mensajería</Link>}
      />
      <div className="alert info">
        Los textos (asunto y cuerpo) tienen versiones: quien gestiona plantillas redacta un borrador y otra persona con permiso de
        aprobar plantillas lo aprueba con un motivo; hasta entonces los correos salen con la versión vigente. Activar, desactivar y
        el envío automático {editor ? "los ajusta usted" : "son de la Dirección, las jefaturas de departamento y la administración"}.
      </div>
      {error && <div className="alert warn">No se pudieron cargar las plantillas: {error}</div>}
      {cargando && <p>Cargando…</p>}

      {edit && etapaEdit && (
        <form className="card" onSubmit={guardar} style={{ marginBottom: 14 }}>
          <h2 style={{ marginTop: 0 }}>{nueva ? "Nueva plantilla" : "Ajustes de la plantilla"} · {etapaEdit.nombre}</h2>
          {!nueva && <p className="subtitle" style={{ marginTop: 0 }}>El asunto y el cuerpo se cambian en «Versiones»: borrador, aprobación por otra persona e historial.</p>}
          <div className="form-grid">
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label htmlFor="pl-nombre">Nombre</label>
              <input id="pl-nombre" required minLength={3} maxLength={120} value={edit.nombre} onChange={(e) => setEdit({ ...edit, nombre: e.target.value })} />
            </div>
            {nueva && <><div className="field" style={{ gridColumn: "1 / -1" }}>
              <label htmlFor="pl-asunto">Asunto</label>
              <input id="pl-asunto" required minLength={3} maxLength={300} value={edit.asunto} onChange={(e) => setEdit({ ...edit, asunto: e.target.value })} />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label htmlFor="pl-cuerpo">Cuerpo (HTML simple: &lt;p&gt;, &lt;b&gt;, &lt;br&gt;)</label>
              <textarea id="pl-cuerpo" required rows={8} value={edit.cuerpo} onChange={(e) => setEdit({ ...edit, cuerpo: e.target.value })} style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 12 }} />
              <small style={{ color: "var(--muted)" }}>Marcadores de esta etapa: {etapaEdit.variables.map((v) => `{{${v}}}`).join(" ")}</small>
            </div></>}
            {!nueva && (
              <div className="field" style={{ display: "flex", gap: 16, alignItems: "center", gridColumn: "1 / -1" }}>
                <label><input type="checkbox" checked={edit.activa} onChange={(e) => setEdit({ ...edit, activa: e.target.checked })} /> Activa</label>
                {etapaEdit.disparador && (
                  <label><input type="checkbox" checked={edit.automatico} onChange={(e) => setEdit({ ...edit, automatico: e.target.checked })} /> Envío automático ({etapaEdit.disparador.toLowerCase()})</label>
                )}
              </div>
            )}
          </div>
          {nueva && <div className="card" style={{ background: "var(--bg)", marginTop: 10 }}>
            <div style={{ fontSize: 11, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".04em" }}>Vista previa con datos de ejemplo</div>
            <p style={{ fontWeight: 600 }}>{vistaPrevia(edit.asunto)}</p>
            {/* Plantilla con valores de ejemplo fijos, saneada con DOMPurify (SAST-21). */}
            <div dangerouslySetInnerHTML={{ __html: htmlSeguro(vistaPrevia(edit.cuerpo)) }} />
          </div>}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
            <button type="button" className="btn outline sm" onClick={() => { setEdit(null); setNueva(null); }}>Cancelar</button>
            <button className="btn primary sm" disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</button>
          </div>
        </form>
      )}

      {versiones?.id && (
        <VersionesCorreo key={versiones.id} id={versiones.id} redacta={redacta} aprueba={aprueba}
          cerrar={() => setVersiones(null)} recargarLista={cargar} />
      )}

      {etapas.map((et) => (
        <section key={et.etapa} className="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0 }}>{et.nombre}</h2>
            <span className={`pill ${et.destino === "cliente" ? "blue" : "gray"}`}>{et.destino === "cliente" ? "Al cliente" : "Interno"}</span>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{et.disparador ? `Automático: ${et.disparador.toLowerCase()}` : "Se envía a mano desde Mensajería"}</span>
            <div style={{ flex: 1 }} />
            {redacta && (
              <button type="button" className="btn outline sm"
                onClick={() => { setNueva(et.etapa); setEdit({ id: null, clave: "", etapa: et.etapa, nombre: "", asunto: "", cuerpo: "", destino: et.destino, automatico: false, activa: true }); }}>
                ＋ Variante
              </button>
            )}
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="data" style={{ marginTop: 8 }}>
              <thead><tr><th>Plantilla</th><th>Asunto</th><th>Estado</th><th>Versión</th><th>Última edición</th><th></th></tr></thead>
              <tbody>
                {(porEtapa.get(et.etapa) ?? []).map((p) => (
                  <tr key={p.clave}>
                    <td><b>{p.nombre}</b><div style={{ fontSize: 11, color: "var(--muted)" }}>{p.clave}</div></td>
                    <td style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11.5 }}>{p.asunto}</td>
                    <td>
                      <span className={`pill ${p.activa ? "green" : "gray"}`}>{p.activa ? "Activa" : "Inactiva"}</span>{" "}
                      {p.automatico && <span className="pill amber">Envío automático</span>}
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {p.versionVigente ? <>v{p.versionVigente}</> : <span style={{ color: "var(--muted)" }}>sin aprobar</span>}
                      {p.versionBorrador ? <> · <span className="pill blue">borrador v{p.versionBorrador}</span></> : null}
                    </td>
                    <td style={{ fontSize: 12 }}>{p.actualizadoEn ? `${fechaHora(p.actualizadoEn)}${p.actualizadoPor ? ` · ${p.actualizadoPor}` : ""}` : "Texto inicial"}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {p.id && (
                        <button type="button" className="btn outline sm" onClick={() => setVersiones(p)}>Versiones</button>
                      )}{" "}
                      {editor && p.id && (
                        <>
                          <button type="button" className="btn outline sm" onClick={() => { setNueva(null); setEdit(p); }}>Ajustes</button>{" "}
                          {et.disparador && (
                            <button type="button" className="btn outline sm" onClick={() => alternar(p, "automatico")}>{p.automatico ? "Apagar automático" : "Envío automático"}</button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {!(porEtapa.get(et.etapa) ?? []).length && <tr><td colSpan={6} style={{ color: "var(--muted)" }}>Sin plantillas en esta etapa.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

/** Versiones del asunto y el cuerpo de una plantilla de correo: borrador, aprobación, historial y comparación. */
function VersionesCorreo({ id, redacta, aprueba, cerrar, recargarLista }: { id: string; redacta: boolean; aprueba: boolean; cerrar: () => void; recargarLista: () => void }) {
  const [hist, setHist] = useState<HistorialCorreo | null>(null);
  const [asunto, setAsunto] = useState("");
  const [cuerpo, setCuerpo] = useState("");
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [ver, setVer] = useState<VersionCorreo | null>(null);
  const [selA, setSelA] = useState("");
  const [comp, setComp] = useState<{ a: number; b: number; asunto: Linea[]; cuerpo: Linea[] } | null>(null);
  const [previa, setPrevia] = useState<{ asunto: string; html: string; avisos: string[] } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const h = await api.getRaw<HistorialCorreo>(`mensajeria/plantillas/${id}/versiones`);
      setHist(h);
      const base = h.borrador ?? h.vigente;
      setAsunto(base?.asunto ?? "");
      setCuerpo(base?.cuerpo ?? "");
      setMotivo(h.borrador?.motivo ?? "");
    } catch (e: any) {
      toast.error(e.message);
    }
  }, [id]);
  useEffect(() => void cargar(), [cargar]);

  async function accion(fn: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    try {
      await fn();
      toast.ok(ok);
      await cargar();
      recargarLista();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(false);
    }
  }
  async function verPrevia() {
    const v = hist?.borrador ?? hist?.vigente;
    if (!v) return;
    try {
      setPrevia(await api.getRaw(`mensajeria/plantillas/versiones/${v.id}/previsualizar`));
    } catch (e: any) {
      toast.error(e.message);
    }
  }
  async function compararCon(b: VersionCorreo) {
    if (!selA) return toast.error("Elija la versión con que comparar.");
    try {
      const r = await api.getRaw<any>(`mensajeria/plantillas/versiones/${b.id}/comparar/${selA}`);
      setComp({ a: r.a.numero, b: r.b.numero, asunto: r.asunto, cuerpo: r.cuerpo });
    } catch (e: any) {
      toast.error(e.message);
    }
  }
  if (!hist) return <section className="card" style={{ marginBottom: 14 }}><p>Cargando versiones…</p></section>;
  const fecha = (x: string | null) => (x ? fechaHora(x) : "—");

  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Versiones · {hist.plantilla.nombre}</h2>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn outline sm" onClick={cerrar}>Cerrar</button>
      </div>
      <p className="subtitle" style={{ marginTop: 4 }}>
        Vigente: {hist.vigente ? <b>v{hist.vigente.numero}</b> : <b>ninguna (la plantilla no se puede activar)</b>}
        {hist.borrador && <> · Borrador: <b>v{hist.borrador.numero}</b> de {hist.borrador.creadoPorNombre ?? "—"}</>}
        {" "}· Etapa: {hist.plantilla.etapaNombre}
      </p>

      <div className="form-grid">
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="cv-asunto">Asunto</label>
          <input id="cv-asunto" value={asunto} onChange={(e) => setAsunto(e.target.value)} maxLength={300} readOnly={!redacta} />
        </div>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="cv-cuerpo">Cuerpo (HTML simple: &lt;p&gt;, &lt;b&gt;, &lt;br&gt;)</label>
          <textarea id="cv-cuerpo" rows={8} value={cuerpo} onChange={(e) => setCuerpo(e.target.value)} readOnly={!redacta}
            style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 12 }} />
          <small style={{ color: "var(--muted)" }}>Marcadores de esta etapa: {hist.plantilla.variables.map((v) => `{{${v}}}`).join(" ")}</small>
        </div>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="cv-motivo">Motivo del cambio (obligatorio para aprobar)</label>
          <input id="cv-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={1000} readOnly={!redacta} />
        </div>
      </div>
      <div className="toolbar" style={{ marginTop: 8, flexWrap: "wrap" }}>
        {redacta && (
          <button className="btn primary sm" disabled={ocupado}
            onClick={() => accion(() => api.post(`/mensajeria/plantillas/${id}/borrador`, { asunto, cuerpo, motivo: motivo || null }), "Borrador guardado. El correo sigue saliendo con la versión vigente hasta que se apruebe.")}>
            Guardar borrador
          </button>
        )}
        <button className="btn outline sm" disabled={ocupado} onClick={verPrevia}>Vista previa</button>
        {hist.borrador && aprueba && (
          <button className="btn primary sm" disabled={ocupado}
            onClick={() => accion(() => api.post(`/mensajeria/plantillas/versiones/${hist.borrador!.id}/aprobar`, motivo ? { motivo } : {}), `Versión ${hist.borrador!.numero} aprobada: los correos salen con ella.`)}>
            Aprobar borrador
          </button>
        )}
        {hist.borrador && redacta && (
          <button className="btn outline sm" disabled={ocupado}
            onClick={() => confirm("¿Descartar el borrador? La versión vigente no cambia.") && accion(() => api.remove("mensajeria/plantillas/versiones", hist.borrador!.id), "Borrador descartado.")}>
            Descartar borrador
          </button>
        )}
      </div>
      <small style={{ color: "var(--muted)", display: "block" }}>
        Al guardar y antes de aprobar, el sistema comprueba el borrador: que cada «{"{{"}» tenga su «{"}}"}» y dentro solo haya un
        marcador (los correos no admiten {"{{#si}}"}); que todos los marcadores sean de esta etapa; que no lleve scripts ni atributos
        de eventos; que asunto y cuerpo no estén vacíos; y que el correo se componga sin errores con los datos PRUEBA. Si algo falla,
        no se aprueba y el mensaje dice qué corregir.
      </small>
      <small style={{ color: "var(--muted)" }}>Quien redacta o modifica un borrador no puede aprobarlo. La vista previa usa el borrador guardado (o la vigente) con datos PRUEBA.</small>

      {previa && (
        <div className="card" style={{ background: "var(--bg)", marginTop: 10 }}>
          <div className="toolbar"><b>Vista previa (datos PRUEBA)</b><div style={{ flex: 1 }} /><button className="btn outline sm" onClick={() => setPrevia(null)}>Cerrar</button></div>
          {previa.avisos.length > 0 && <div className="alert warn">{previa.avisos.join(" ")}</div>}
          <p style={{ fontWeight: 600 }}>{previa.asunto}</p>
          {/* HTML compuesto en el servidor con valores PRUEBA escapados; saneado otra vez con DOMPurify (SAST-21). */}
          <div dangerouslySetInnerHTML={{ __html: htmlSeguro(previa.html) }} />
        </div>
      )}

      <h3 style={{ fontSize: 13, margin: "14px 0 6px" }}>Historial</h3>
      <div className="field" style={{ maxWidth: 320 }}>
        <label htmlFor="cv-comp">Comparar con</label>
        <select id="cv-comp" value={selA} onChange={(e) => setSelA(e.target.value)}>
          <option value="">— versión —</option>
          {hist.versiones.map((v) => <option key={v.id} value={v.id}>v{v.numero} · {v.estado}</option>)}
        </select>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table className="data">
          <thead><tr><th>Versión</th><th>Estado</th><th>Origen</th><th>Motivo</th><th>Redactó</th><th>Aprobó</th><th>Correos enviados</th><th></th></tr></thead>
          <tbody>
            {hist.versiones.map((v) => (
              <tr key={v.id}>
                <td>v{v.numero}{v.basadaEnNumero ? <small style={{ color: "var(--muted)" }}> (desde v{v.basadaEnNumero})</small> : null}</td>
                <td><span className={`pill ${PILL_V[v.estado]}`}>{v.estado}</span></td>
                <td>{ORIGEN_V[v.origen] ?? v.origen}</td>
                <td>{v.motivo ?? "—"}</td>
                <td>{v.creadoPorNombre ?? "—"}<br /><small>{fecha(v.creadoEn)}</small></td>
                <td>{v.aprobadoPorNombre ?? (v.estado === "BORRADOR" ? "Pendiente" : "—")}<br /><small>{fecha(v.aprobadoEn)}</small></td>
                <td>{v.enviados}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="btn link sm" onClick={() => setVer(v)}>Ver</button>
                  <button className="btn link sm" onClick={() => compararCon(v)} disabled={!selA || selA === v.id}>Comparar</button>
                  {redacta && v.estado !== "BORRADOR" && !hist.borrador && (
                    <button className="btn link sm" disabled={ocupado}
                      onClick={() => accion(() => api.post(`/mensajeria/plantillas/versiones/${v.id}/restaurar`, {}), `Borrador creado a partir de la v${v.numero}.`)}>
                      Volver a esta
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {ver && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="toolbar"><b>Versión v{ver.numero} · {ver.estado}</b><div style={{ flex: 1 }} /><button className="btn outline sm" onClick={() => setVer(null)}>Cerrar</button></div>
          <p><b>Asunto:</b> {ver.asunto}</p>
          <pre style={{ maxHeight: 300, overflow: "auto", fontSize: 11, whiteSpace: "pre-wrap" }}>{ver.cuerpo}</pre>
        </div>
      )}
      {comp && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="toolbar"><b>Cambios de v{comp.a} a v{comp.b}</b><div style={{ flex: 1 }} /><button className="btn outline sm" onClick={() => setComp(null)}>Cerrar</button></div>
          <DiffCorreo titulo="Asunto" lineas={comp.asunto} />
          <DiffCorreo titulo="Cuerpo" lineas={comp.cuerpo} />
        </div>
      )}
    </section>
  );
}

function DiffCorreo({ titulo, lineas }: { titulo: string; lineas: Linea[] }) {
  const cambios = lineas.filter((l) => l.tipo !== "igual");
  return (
    <div style={{ marginBottom: 8 }}>
      <b>{titulo}</b> <small style={{ color: "var(--muted)" }}>({cambios.length ? `${cambios.length} líneas cambiadas` : "sin cambios"})</small>
      <pre style={{ maxHeight: 260, overflow: "auto", fontSize: 11, whiteSpace: "pre-wrap" }}>
        {cambios.map((l, i) => (
          <div key={i} style={{ background: l.tipo === "quitada" ? "rgba(220,38,38,.12)" : "rgba(22,163,74,.12)" }}>{l.tipo === "quitada" ? "− " : "+ "}{l.texto}</div>
        ))}
      </pre>
    </div>
  );
}
