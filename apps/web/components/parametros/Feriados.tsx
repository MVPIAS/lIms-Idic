"use client";

/**
 * Feriados (contrato §4.5.2): las cuentas de días hábiles (compromiso de la OT,
 * cierre, apelación y sus avisos) los descuentan. Los cambia quien tiene
 * «catalogo.gestionar» con alcance global; no se borran, se desactivan.
 * API: GET /feriados?anio= · POST /feriados · PATCH /feriados/:id
 */
import { useCallback, useEffect, useState } from "react";
import { llamar } from "@/lib/laboratorio";
import { anioChile, fechaDia } from "@/lib/format";
import { toast } from "@/components/ui/feedback";

interface Feriado { id: string; fecha: string; nombre: string; activo: boolean }
interface Datos { anio: number; anios: number[]; data: Feriado[]; puedeEditar: boolean }

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const diaSemana = (f: string) => DIAS[new Date(`${f}T12:00:00Z`).getUTCDay()];

export default function Feriados() {
  const [anio, setAnio] = useState(anioChile());
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<{ id: string | null; fecha: string; nombre: string; activo: boolean } | null>(null);
  const [errorForm, setErrorForm] = useState("");
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      setDatos(await llamar("GET", `/feriados?anio=${anio}`));
      setError("");
    } catch (e: any) {
      setError(e.message);
    }
  }, [anio]);
  useEffect(() => {
    cargar();
  }, [cargar]);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    if (!form.fecha) return setErrorForm("Indique la fecha.");
    if (form.nombre.trim().length < 3) return setErrorForm("Escriba el nombre del feriado.");
    setGuardando(true);
    setErrorForm("");
    try {
      const cuerpo = { fecha: form.fecha, nombre: form.nombre.trim(), activo: form.activo };
      if (form.id) await llamar("PATCH", `/feriados/${form.id}`, cuerpo);
      else await llamar("POST", "/feriados", cuerpo);
      toast.ok(`Feriado del ${fechaDia(form.fecha)} guardado.`);
      const nuevoAnio = Number(form.fecha.slice(0, 4));
      setForm(null);
      if (nuevoAnio !== anio) setAnio(nuevoAnio);
      else await cargar();
    } catch (err: any) {
      setErrorForm(err.message);
    } finally {
      setGuardando(false);
    }
  }

  if (error) return <div className="alert warn" role="alert">Feriados: {error}</div>;
  if (!datos) return <div className="card" style={{ padding: 14 }}><p className="subtitle" style={{ margin: 0 }}>Cargando feriados…</p></div>;
  const anios = [...new Set([...datos.anios, anioChile(), anioChile() + 1, anio])].sort();

  return (
    <section className="card" style={{ padding: 14 }} aria-labelledby="fer-titulo" id="feriados">
      <h2 id="fer-titulo" style={{ fontSize: 14, margin: "0 0 4px" }}>Feriados</h2>
      <p style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 10px" }}>
        Los plazos en días hábiles (fecha de compromiso de la OT, cierre, apelación y sus avisos) no cuentan los sábados, los domingos ni estos días.
        Un cambio vale para los plazos que se calculen desde ese momento: las OT ya creadas conservan su fecha.
        {datos.puedeEditar ? " Un feriado no se borra: se desactiva." : " Solo los cambia quien administra los parámetros."}
      </p>
      <div className="toolbar">
        <label htmlFor="fer-anio" style={{ fontSize: 12 }}>Año</label>
        <select id="fer-anio" value={anio} style={{ width: "auto" }} onChange={(e) => { setAnio(Number(e.target.value)); setForm(null); }}>
          {anios.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        {datos.puedeEditar && (
          <button type="button" className="btn primary sm" onClick={() => { setForm({ id: null, fecha: "", nombre: "", activo: true }); setErrorForm(""); }}>＋ Nuevo feriado</button>
        )}
      </div>

      {form && (
        <form onSubmit={guardar} className="form-grid cols-2" style={{ marginBottom: 12, border: "1px dashed var(--line)", borderRadius: 8, padding: 10 }}>
          <div className="field">
            <label htmlFor="fer-fecha">Fecha <span className="req">*</span></label>
            <input id="fer-fecha" type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="fer-nombre">Nombre <span className="req">*</span></label>
            <input id="fer-nombre" value={form.nombre} maxLength={120} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
          </div>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5 }}>
            <input type="checkbox" style={{ width: "auto" }} checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> Activo
          </label>
          {errorForm && <div className="alert warn" role="alert" style={{ gridColumn: "1 / -1", margin: 0 }}>{errorForm}</div>}
          <div className="toolbar" style={{ gridColumn: "1 / -1", margin: 0 }}>
            <button type="button" className="btn outline sm" onClick={() => setForm(null)}>Cancelar</button>
            <button type="submit" className="btn primary sm" disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</button>
          </div>
        </form>
      )}

      {datos.data.length === 0 ? (
        <p className="alert warn" style={{ margin: 0 }}>No hay feriados cargados para {anio}: los plazos de ese año solo descuentan sábados y domingos.</p>
      ) : (
        <table className="data">
          <thead><tr><th>Fecha</th><th>Día</th><th>Nombre</th><th>Estado</th>{datos.puedeEditar && <th />}</tr></thead>
          <tbody>
            {datos.data.map((f) => (
              <tr key={f.id}>
                <td>{fechaDia(f.fecha)}</td>
                <td>{diaSemana(f.fecha)}</td>
                <td>{f.nombre}</td>
                <td><span className={`pill ${f.activo ? "green" : "gray"}`}>{f.activo ? "Activo" : "Inactivo"}</span></td>
                {datos.puedeEditar && (
                  <td style={{ textAlign: "right" }}>
                    <button type="button" className="btn outline sm" onClick={() => { setForm({ id: f.id, fecha: f.fecha, nombre: f.nombre, activo: f.activo }); setErrorForm(""); }}>Editar</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
