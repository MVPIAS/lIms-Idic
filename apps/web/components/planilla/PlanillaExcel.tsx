"use client";

/**
 * Planilla Excel de captura · componente reutilizable (API: /planillas-captura/*).
 *
 *   1. «Descargar planilla Excel»: libro con las columnas de identificación
 *      bloqueadas (gris) y las celdas a rellenar en amarillo.
 *   2. «Subir planilla Excel»: el servidor la valida y devuelve la VISTA PREVIA
 *      (errores por fila y lo que va a cambiar). Nada se graba todavía.
 *   3. «Confirmar»: modo «grabar» → el servidor graba con el mismo servicio que
 *      la pantalla y devuelve el resultado por fila; modo «formulario» → los
 *      datos leídos se cargan en el formulario de la pantalla (se guardan con su
 *      botón de siempre).
 *
 * Reglas en el servidor: apps/api/src/planilla-captura/planilla-captura.ts.
 */
import { useId, useRef, useState } from "react";
import { errorMensajeDe } from "@/lib/apiError";
import { toast } from "@/components/ui/feedback";

const API = process.env.NEXT_PUBLIC_API_URL || "/api";
const token = () => (typeof window !== "undefined" ? localStorage.getItem("lims_token") : null);
const auth = (): Record<string, string> => (token() ? { Authorization: `Bearer ${token()}` } : {});

interface Cambio { clave: string; titulo: string; antes: string; despues: string }
interface FilaVista { filaExcel: number; id: string; etiqueta: string; estado: "listo" | "sin_cambios" | "error" | "bloqueada"; errores: string[]; cambios: Cambio[] }
interface Vista {
  archivo: string;
  contextoTexto: string;
  filas: FilaVista[];
  resumen: { listo: number; sin_cambios: number; error: number; bloqueada: number; vacias: number };
  datos?: unknown;
}
interface Aplicado {
  grabadas: number;
  conError: number;
  resultados: { filaExcel: number; id: string; etiqueta: string; estado: "grabado" | "error"; mensaje: string | null; veredicto?: string | null }[];
}

const ESTADO: Record<FilaVista["estado"], { texto: string; pill: string }> = {
  listo: { texto: "Se grabará", pill: "green" },
  sin_cambios: { texto: "Sin cambios", pill: "gray" },
  error: { texto: "Con errores", pill: "red" },
  bloqueada: { texto: "Bloqueada", pill: "amber" },
};

export interface PlanillaExcelProps {
  /** Descarga: ruta GET, o POST con cuerpo JSON (`cuerpoDescarga`). */
  rutaDescarga: string;
  cuerpoDescarga?: () => unknown;
  /** Ruta que lee la planilla y devuelve la vista previa. */
  rutaVistaPrevia: string;
  /** Modo «grabar»: ruta que graba (se vuelve a enviar el mismo archivo). */
  rutaAplicar?: string;
  /** Campos extra del multipart (contexto del formulario). */
  camposSubida?: () => Record<string, string>;
  /** Modo «formulario»: carga los datos leídos en la pantalla. */
  onCargarDatos?: (datos: any) => void;
  /** Tras grabar (para recargar la pantalla). */
  onAplicado?: (r: Aplicado) => void;
  /** Mostrar la casilla para guardar aunque no se cumplan las reglas de aceptación del método (modo avisar). */
  conAvisos?: boolean;
  /** Qué se rellena, para los textos («resultados», «puntos»). */
  que?: string;
  deshabilitado?: boolean;
}

export default function PlanillaExcel({
  rutaDescarga, cuerpoDescarga, rutaVistaPrevia, rutaAplicar, camposSubida, onCargarDatos, onAplicado, conAvisos, que = "datos", deshabilitado,
}: PlanillaExcelProps) {
  const idArchivo = useId();
  const input = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [aplicado, setAplicado] = useState<Aplicado | null>(null);
  const [ocupado, setOcupado] = useState<"" | "descargando" | "leyendo" | "grabando">("");
  const [confirmarAvisos, setConfirmarAvisos] = useState(false);
  const [verTodas, setVerTodas] = useState(false);

  async function descargar() {
    setOcupado("descargando");
    try {
      const cuerpo = cuerpoDescarga?.();
      const r = await fetch(`${API}${rutaDescarga}`, {
        method: cuerpo === undefined ? "GET" : "POST",
        headers: { ...auth(), ...(cuerpo === undefined ? {} : { "Content-Type": "application/json" }) },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      });
      if (!r.ok) throw new Error(errorMensajeDe(await r.json().catch(() => null), r.status));
      const nombre = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "planilla.xlsx";
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = nombre;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado("");
    }
  }

  async function enviar<T>(ruta: string, f: File, extra: Record<string, string> = {}): Promise<T> {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ ...(camposSubida?.() ?? {}), ...extra })) fd.append(k, v);
    fd.append("archivo", f, f.name);
    const r = await fetch(`${API}${ruta}`, { method: "POST", headers: auth(), body: fd });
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
      setVista(await enviar<Vista>(rutaVistaPrevia, f));
    } catch (e: any) {
      toast.error(e.message);
      setArchivo(null);
    } finally {
      setOcupado("");
      if (input.current) input.current.value = "";
    }
  }

  async function confirmar() {
    if (!vista || !archivo) return;
    if (onCargarDatos) {
      onCargarDatos(vista.datos);
      toast.ok(`Se cargaron ${vista.resumen.listo} fila(s) en el formulario. Revise y guarde.`);
      cerrar();
      return;
    }
    if (!rutaAplicar) return;
    setOcupado("grabando");
    try {
      const r = await enviar<Aplicado>(rutaAplicar, archivo, confirmarAvisos ? { confirmarAvisos: "true" } : {});
      setAplicado(r);
      setVista(null);
      if (r.conError) toast.error(`Se grabaron ${r.grabadas} fila(s); ${r.conError} no se pudieron grabar (vea el detalle).`);
      else toast.ok(`Se grabaron ${r.grabadas} fila(s) desde la planilla.`);
      onAplicado?.(r);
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
    setConfirmarAvisos(false);
  }

  const filas = vista ? (verTodas ? vista.filas : vista.filas.filter((f) => f.estado !== "sin_cambios")) : [];
  const verbo = onCargarDatos ? "cargar en el formulario" : "grabar";

  return (
    <div role="group" aria-label={`Planilla Excel de ${que}`} style={{ display: "contents" }}>
      <button type="button" className="btn outline sm" onClick={descargar} disabled={!!ocupado || deshabilitado}
        title={`Descarga un Excel con las columnas de identificación protegidas para rellenar los ${que} y subirlo después`}>
        {ocupado === "descargando" ? "Descargando…" : "Descargar planilla Excel"}
      </button>
      <label htmlFor={idArchivo} className={`btn outline sm${ocupado || deshabilitado ? " disabled" : ""}`} style={{ cursor: ocupado || deshabilitado ? "not-allowed" : "pointer", margin: 0 }}
        title="Sube la planilla rellenada: verá una vista previa antes de grabar">
        {ocupado === "leyendo" ? "Leyendo planilla…" : "Subir planilla Excel"}
      </label>
      <input id={idArchivo} ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        disabled={!!ocupado || deshabilitado} onChange={(e) => leer(e.target.files?.[0] ?? null)}
        style={{ position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" }} aria-label="Elegir la planilla Excel rellenada" />

      {(vista || aplicado) && (
        <section className="card" aria-live="polite" style={{ flexBasis: "100%", width: "100%", marginTop: 10, border: "1px solid var(--line, #ddd)" }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", padding: "10px 14px", borderBottom: "1px solid var(--line-2, #eee)" }}>
            <b style={{ marginRight: 6 }}>{vista ? "Vista previa" : "Resultado de la carga"} · {archivo?.name ?? vista?.archivo}</b>
            {vista && (
              <>
                <span className="pill green">Se {onCargarDatos ? "cargarán" : "grabarán"}: {vista.resumen.listo}</span>
                <span className={`pill ${vista.resumen.error ? "red" : "gray"}`}>Con errores: {vista.resumen.error}</span>
                <span className={`pill ${vista.resumen.bloqueada ? "amber" : "gray"}`}>Bloqueadas: {vista.resumen.bloqueada}</span>
                <span className="pill gray">Sin cambios: {vista.resumen.sin_cambios}</span>
                <span className="pill gray">Vacías (no se tocan): {vista.resumen.vacias}</span>
              </>
            )}
            {aplicado && (
              <>
                <span className="pill green">Grabadas: {aplicado.grabadas}</span>
                <span className={`pill ${aplicado.conError ? "red" : "gray"}`}>No grabadas: {aplicado.conError}</span>
              </>
            )}
            <button type="button" className="btn sm" style={{ marginLeft: "auto" }} onClick={cerrar} aria-label="Cerrar la vista de la planilla">Cerrar</button>
          </div>
          <div className="body" style={{ padding: 14 }}>
            {vista && !vista.filas.length && (
              <p style={{ margin: 0 }}>La planilla no tiene nada escrito en las celdas amarillas: no hay nada que {verbo}.</p>
            )}
            {vista && !!vista.filas.length && (
              <>
                {vista.resumen.sin_cambios > 0 && (
                  <label style={{ display: "inline-flex", gap: 6, fontSize: 12.5, marginBottom: 8 }}>
                    <input type="checkbox" checked={verTodas} onChange={(e) => setVerTodas(e.target.checked)} /> Mostrar también las filas sin cambios
                  </label>
                )}
                <div style={{ overflowX: "auto", maxHeight: 420, overflowY: "auto" }}>
                  <table className="data">
                    <caption style={{ textAlign: "left", fontSize: 12.5, color: "var(--muted)", paddingBottom: 6 }}>
                      Filas de la planilla de {vista.contextoTexto}: qué se va a {verbo} y qué no, con el motivo.
                    </caption>
                    <thead>
                      <tr><th scope="col">Fila Excel</th><th scope="col">Registro</th><th scope="col">Estado</th><th scope="col">Cambios o errores</th></tr>
                    </thead>
                    <tbody>
                      {filas.map((f) => (
                        <tr key={`${f.filaExcel}-${f.id}`}>
                          <td className="num">{f.filaExcel}</td>
                          <td style={{ maxWidth: 320 }}>{f.etiqueta || "—"}</td>
                          <td><span className={`pill ${ESTADO[f.estado].pill}`}>{ESTADO[f.estado].texto}</span></td>
                          <td>
                            {f.errores.length > 0 && (
                              <ul style={{ margin: 0, paddingLeft: 16, color: "var(--red, #b42318)", fontSize: 12.5 }}>
                                {f.errores.map((e, i) => <li key={i}>{e}</li>)}
                              </ul>
                            )}
                            {f.errores.length === 0 && f.cambios.length > 0 && (
                              <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12.5 }}>
                                {f.cambios.map((c) => (
                                  <li key={c.clave}><b>{c.titulo}</b>: {c.antes} → <b>{c.despues}</b></li>
                                ))}
                              </ul>
                            )}
                            {f.estado === "sin_cambios" && <span style={{ color: "var(--muted)", fontSize: 12.5 }}>Igual a lo que ya tiene el LIMS.</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
                  {conAvisos && !onCargarDatos && (
                    <label style={{ display: "inline-flex", gap: 6, fontSize: 12.5 }}>
                      <input type="checkbox" checked={confirmarAvisos} onChange={(e) => setConfirmarAvisos(e.target.checked)} />
                      Grabar aunque no se cumplan las reglas de aceptación del método (queda registrado)
                    </label>
                  )}
                  <span style={{ marginLeft: "auto", fontSize: 12.5, color: "var(--muted)" }}>
                    {vista.resumen.error + vista.resumen.bloqueada > 0 ? "Las filas con errores o bloqueadas no se tocan; corríjalas y vuelva a subir la planilla. " : ""}
                  </span>
                  <button type="button" className="btn sm" onClick={cerrar}>Cancelar</button>
                  <button type="button" className="btn primary sm" onClick={confirmar} disabled={!vista.resumen.listo || !!ocupado}>
                    {ocupado === "grabando" ? "Grabando…" : `Confirmar y ${verbo} ${vista.resumen.listo} fila(s)`}
                  </button>
                </div>
              </>
            )}
            {aplicado && (
              <div style={{ overflowX: "auto", maxHeight: 420, overflowY: "auto" }}>
                <table className="data">
                  <caption style={{ textAlign: "left", fontSize: 12.5, color: "var(--muted)", paddingBottom: 6 }}>
                    Cada fila se grabó con las mismas reglas que la captura en pantalla. La carga quedó en la auditoría.
                  </caption>
                  <thead><tr><th scope="col">Fila Excel</th><th scope="col">Registro</th><th scope="col">Resultado</th></tr></thead>
                  <tbody>
                    {aplicado.resultados.map((r) => (
                      <tr key={`${r.filaExcel}-${r.id}`}>
                        <td className="num">{r.filaExcel}</td>
                        <td>{r.etiqueta}</td>
                        <td>
                          {r.estado === "grabado"
                            ? <span className="pill green">Grabado{r.veredicto ? ` · ${r.veredicto === "cumple" ? "Cumple" : r.veredicto === "no_cumple" ? "No cumple" : r.veredicto === "informativo" ? "Informativo" : r.veredicto === "pendiente" ? "Pendiente" : r.veredicto}` : ""}</span>
                            : <><span className="pill red">No grabado</span> <span style={{ fontSize: 12.5 }}>{r.mensaje}</span></>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
