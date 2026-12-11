"use client";

/**
 * Planilla Excel de administración (usuarios y roles · firmantes por proceso).
 * API: /planillas-admin/{usuarios|firmantes}/{descargar|vista-previa|aplicar}.
 *
 *   1. «Descargar planilla»: Excel con lo que hoy tiene el LIMS, listas
 *      desplegables e instrucciones.
 *   2. «Subir planilla rellenada»: vista previa fila a fila (qué se hará y los
 *      errores con su causa). Nada se graba todavía.
 *   3. «Aplicar» con motivo obligatorio: graba y deja la auditoría. En la de
 *      usuarios, las contraseñas temporales de las cuentas nuevas llegan UNA
 *      sola vez, en un Excel que se descarga en ese momento.
 *
 * Reglas en el servidor: apps/api/src/planillas-admin/.
 */
import { useId, useRef, useState, type ReactNode } from "react";
import { errorMensajeDe } from "@/lib/apiError";
import { toast } from "@/components/ui/feedback";

const API = process.env.NEXT_PUBLIC_API_URL || "/api";
const token = () => (typeof window !== "undefined" ? localStorage.getItem("lims_token") : null);
const auth = (): Record<string, string> => (token() ? { Authorization: `Bearer ${token()}` } : {});

type EstadoFila = "listo" | "sin_cambios" | "error" | "omitida";
interface FilaVista {
  filaExcel: number;
  etiqueta: string;
  estado: EstadoFila;
  errores: string[];
  cambios: string[];
  avisos: string[];
  enAviso?: boolean;
  conFirmanteDespues?: boolean;
}
interface Vista {
  archivo: string;
  filas: FilaVista[];
  resumen: Record<EstadoFila, number>;
  pendientes?: string[];
}
interface Aplicado {
  aplicadas: number;
  conError: number;
  resultados: { filaExcel: number; etiqueta: string; estado: "aplicado" | "error"; mensaje: string | null; cambios: string[] }[];
  credenciales?: { nombre: string; cantidad: number; base64: string } | null;
  sinFirmante?: number;
  versiones?: { clave: string; numero: number | null }[];
}

const ESTADO: Record<EstadoFila, { texto: string; pill: string }> = {
  listo: { texto: "Se aplicará", pill: "green" },
  sin_cambios: { texto: "Sin cambios", pill: "gray" },
  error: { texto: "Con errores", pill: "red" },
  omitida: { texto: "No se toca", pill: "amber" },
};

function descargarBlob(blob: Blob, nombre: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function blobDeBase64(b64: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export default function PlanillaAdminExcel({
  tipo,
  titulo,
  explicacion,
  onAplicado,
}: {
  tipo: "usuarios" | "firmantes";
  titulo: string;
  explicacion: ReactNode;
  onAplicado?: () => void;
}) {
  const idArchivo = useId();
  const idMotivo = useId();
  const input = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [aplicado, setAplicado] = useState<Aplicado | null>(null);
  const [motivo, setMotivo] = useState("");
  const [verTodas, setVerTodas] = useState(false);
  const [ocupado, setOcupado] = useState<"" | "descargando" | "leyendo" | "aplicando">("");
  // Claves temporales: solo en memoria de esta pantalla, hasta cerrarla.
  const [claves, setClaves] = useState<{ nombre: string; cantidad: number; blob: Blob } | null>(null);
  const ruta = `/planillas-admin/${tipo}`;

  async function descargar() {
    setOcupado("descargando");
    try {
      const r = await fetch(`${API}${ruta}/descargar`, { headers: auth() });
      if (!r.ok) throw new Error(errorMensajeDe(await r.json().catch(() => null), r.status));
      const nombre = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? `planilla_${tipo}.xlsx`;
      descargarBlob(await r.blob(), nombre);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado("");
    }
  }

  async function enviar<T>(accion: "vista-previa" | "aplicar", f: File, extra: Record<string, string> = {}): Promise<T> {
    const fd = new FormData();
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    fd.append("archivo", f, f.name);
    const r = await fetch(`${API}${ruta}/${accion}`, { method: "POST", headers: auth(), body: fd });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(errorMensajeDe(j, r.status));
    return j as T;
  }

  async function leer(f: File | null) {
    if (!f) return;
    setArchivo(f);
    setVista(null);
    setAplicado(null);
    setOcupado("leyendo");
    try {
      setVista(await enviar<Vista>("vista-previa", f));
    } catch (e: any) {
      toast.error(e.message);
      setArchivo(null);
    } finally {
      setOcupado("");
      if (input.current) input.current.value = "";
    }
  }

  async function aplicar() {
    if (!vista || !archivo) return;
    if (motivo.trim().length < 5) {
      toast.error("Escriba el motivo del cambio (mínimo 5 caracteres): queda en la auditoría.");
      return;
    }
    setOcupado("aplicando");
    try {
      const r = await enviar<Aplicado>("aplicar", archivo, { motivo: motivo.trim() });
      setAplicado(r);
      setVista(null);
      if (r.credenciales) {
        const c = { nombre: r.credenciales.nombre, cantidad: r.credenciales.cantidad, blob: blobDeBase64(r.credenciales.base64) };
        setClaves(c);
        descargarBlob(c.blob, c.nombre);
      }
      if (r.conError) toast.error(`Se aplicaron ${r.aplicadas} fila(s); ${r.conError} no se pudieron aplicar (vea el detalle).`);
      else toast.ok(`Se aplicaron ${r.aplicadas} fila(s) de la planilla.`);
      onAplicado?.();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado("");
    }
  }

  function cerrar() {
    setVista(null);
    setAplicado(null);
    setArchivo(null);
    setMotivo("");
    setClaves(null);
  }

  const filas = vista ? (verTodas ? vista.filas : vista.filas.filter((f) => f.estado !== "sin_cambios")) : [];

  return (
    <section className="card" aria-label={titulo} style={{ marginBottom: 12 }}>
      <h2 style={{ marginBottom: 6 }}>{titulo}</h2>
      <div className="text-[12.5px]" style={{ marginBottom: 10 }}>{explicacion}</div>
      <div className="flex gap-2 flex-wrap items-center">
        <button type="button" className="btn outline sm" onClick={descargar} disabled={!!ocupado}>
          {ocupado === "descargando" ? "Descargando…" : "Descargar planilla"}
        </button>
        <label htmlFor={idArchivo} className={`btn outline sm${ocupado ? " disabled" : ""}`} style={{ cursor: ocupado ? "not-allowed" : "pointer", margin: 0 }}>
          {ocupado === "leyendo" ? "Leyendo planilla…" : "Subir planilla rellenada"}
        </label>
        <input id={idArchivo} ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          disabled={!!ocupado} onChange={(e) => leer(e.target.files?.[0] ?? null)}
          style={{ position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" }} aria-label="Elegir la planilla Excel rellenada" />
        {(vista || aplicado) && <button type="button" className="btn sm" onClick={cerrar} style={{ marginLeft: "auto" }}>Cerrar</button>}
      </div>

      {vista && (
        <div aria-live="polite" style={{ marginTop: 12 }}>
          <div className="flex gap-2 flex-wrap items-center" style={{ marginBottom: 8 }}>
            <b>Vista previa · {archivo?.name ?? vista.archivo}</b>
            <span className="pill green">Se aplicarán: {vista.resumen.listo}</span>
            <span className={`pill ${vista.resumen.error ? "red" : "gray"}`}>Con errores: {vista.resumen.error}</span>
            {vista.resumen.omitida > 0 && <span className="pill amber">No se tocan: {vista.resumen.omitida}</span>}
            <span className="pill gray">Sin cambios: {vista.resumen.sin_cambios}</span>
          </div>
          {vista.resumen.sin_cambios > 0 && (
            <label style={{ display: "inline-flex", gap: 6, fontSize: 12.5, marginBottom: 8 }}>
              <input type="checkbox" checked={verTodas} onChange={(e) => setVerTodas(e.target.checked)} /> Mostrar también las filas sin cambios
            </label>
          )}
          {filas.length === 0 ? (
            <p className="text-[12.5px]" style={{ margin: 0 }}>La planilla es igual a lo que ya tiene el LIMS: no hay nada que aplicar.</p>
          ) : (
            <div style={{ overflowX: "auto", maxHeight: 440, overflowY: "auto" }}>
              <table className="data">
                <caption style={{ textAlign: "left", fontSize: 12.5, color: "var(--muted)", paddingBottom: 6 }}>
                  Qué se hará en cada fila de la planilla y, si no se puede, por qué.
                </caption>
                <thead>
                  <tr><th scope="col">Fila Excel</th><th scope="col">{tipo === "usuarios" ? "Persona" : "Paso"}</th><th scope="col">Estado</th><th scope="col">Qué se hará o error</th></tr>
                </thead>
                <tbody>
                  {filas.map((f) => (
                    <tr key={f.filaExcel}>
                      <td className="num">{f.filaExcel}</td>
                      <td style={{ maxWidth: 320 }}>
                        {f.etiqueta}
                        {f.enAviso && <div><span className="pill amber" title="Hoy está en el aviso «Pasos de firma sin firmante»">Hoy sin firmante</span></div>}
                      </td>
                      <td><span className={`pill ${ESTADO[f.estado].pill}`}>{ESTADO[f.estado].texto}</span></td>
                      <td>
                        {f.errores.length > 0 && (
                          <ul style={{ margin: 0, paddingLeft: 16, color: "var(--red, #b42318)", fontSize: 12.5 }}>{f.errores.map((e, i) => <li key={i}>{e}</li>)}</ul>
                        )}
                        {f.errores.length === 0 && f.cambios.length > 0 && (
                          <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12.5 }}>{f.cambios.map((c, i) => <li key={i}>{c}</li>)}</ul>
                        )}
                        {f.avisos.length > 0 && (
                          <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12, color: "var(--muted)" }}>{f.avisos.map((c, i) => <li key={i}>{c}</li>)}</ul>
                        )}
                        {f.estado === "sin_cambios" && !f.avisos.length && <span style={{ color: "var(--muted)", fontSize: 12.5 }}>Igual a lo que ya tiene el LIMS.</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {vista.pendientes && (
            <div className={`alert ${vista.pendientes.length ? "warn" : "info"}`} role="status" style={{ marginTop: 10, fontSize: 12.5 }}>
              {vista.pendientes.length ? (
                <>
                  <b>Después de aplicar, {vista.pendientes.length} paso(s) seguirán sin firmante</b> (los documentos se detendrán en ellos):
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18, maxHeight: 160, overflowY: "auto" }}>{vista.pendientes.map((p, i) => <li key={i}>{p}</li>)}</ul>
                </>
              ) : (
                <b>Después de aplicar, todos los pasos de firma tendrán al menos una persona que pueda firmarlos.</b>
              )}
            </div>
          )}
          {vista.resumen.listo > 0 && (
            <div style={{ marginTop: 12 }}>
              <label htmlFor={idMotivo} className="text-[12.5px] font-semibold">Motivo del cambio (queda en la auditoría)</label>
              <textarea id={idMotivo} value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} maxLength={500}
                placeholder="Ej.: Carga inicial de usuarios entregada por el IDIC el 11-12-2026" style={{ width: "100%", marginTop: 4 }} />
              <div className="flex gap-2 items-center flex-wrap" style={{ marginTop: 8 }}>
                <span className="text-[12px]" style={{ color: "var(--muted)" }}>
                  {vista.resumen.error > 0 ? "Las filas con errores no se aplican: corríjalas en el Excel y vuelva a subirlo. " : ""}
                  {tipo === "usuarios" ? "Las contraseñas temporales se descargarán una sola vez al aplicar." : ""}
                </span>
                <button type="button" className="btn sm" onClick={cerrar} style={{ marginLeft: "auto" }}>Cancelar</button>
                <button type="button" className="btn primary sm" onClick={aplicar} disabled={!!ocupado || motivo.trim().length < 5}>
                  {ocupado === "aplicando" ? "Aplicando…" : `Aplicar ${vista.resumen.listo} fila(s)`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {aplicado && (
        <div aria-live="polite" style={{ marginTop: 12 }}>
          <div className="flex gap-2 flex-wrap items-center" style={{ marginBottom: 8 }}>
            <b>Resultado</b>
            <span className="pill green">Aplicadas: {aplicado.aplicadas}</span>
            <span className={`pill ${aplicado.conError ? "red" : "gray"}`}>No aplicadas: {aplicado.conError}</span>
            {aplicado.sinFirmante !== undefined && (
              <span className={`pill ${aplicado.sinFirmante ? "amber" : "green"}`}>Pasos sin firmante ahora: {aplicado.sinFirmante}</span>
            )}
            {!!aplicado.versiones?.length && <span className="pill gray">Versiones nuevas de la matriz: {aplicado.versiones.length}</span>}
          </div>
          {claves && (
            <div className="alert warn" role="status" style={{ marginBottom: 10, fontSize: 12.5 }}>
              <b>Se crearon {claves.cantidad} cuenta(s).</b> El Excel con sus contraseñas temporales ({claves.nombre}) ya se descargó. El LIMS no lo guarda:
              entréguelo por un medio seguro y luego elimínelo. Al cerrar este panel ya no se podrá volver a descargar.{" "}
              <button type="button" className="btn outline sm" onClick={() => descargarBlob(claves.blob, claves.nombre)}>Descargar de nuevo</button>
            </div>
          )}
          <div style={{ overflowX: "auto", maxHeight: 420, overflowY: "auto" }}>
            <table className="data">
              <caption style={{ textAlign: "left", fontSize: 12.5, color: "var(--muted)", paddingBottom: 6 }}>
                Cada fila se aplicó por separado. La carga quedó en la auditoría con el archivo y el motivo.
              </caption>
              <thead><tr><th scope="col">Fila Excel</th><th scope="col">Registro</th><th scope="col">Resultado</th></tr></thead>
              <tbody>
                {aplicado.resultados.map((r) => (
                  <tr key={r.filaExcel}>
                    <td className="num">{r.filaExcel}</td>
                    <td>{r.etiqueta}</td>
                    <td>
                      {r.estado === "aplicado"
                        ? <span className="pill green">Aplicada</span>
                        : <><span className="pill red">No aplicada</span> <span style={{ fontSize: 12.5 }}>{r.mensaje}</span></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
