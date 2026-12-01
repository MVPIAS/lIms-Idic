"use client";

/**
 * Historial de versiones de un circuito (matriz de firmas o pasos por método):
 * número, fecha, autor, motivo y lo que cambió, con comparación entre dos
 * versiones. `ruta` = «/firmas-matriz/versiones?…» o «/pasos-metodo/versiones?…».
 */
import { useEffect, useState } from "react";
import { llamar } from "@/lib/laboratorio";
import { fechaHora } from "@/lib/format";

interface Diferencia { tipo: "agregado" | "quitado" | "cambiado"; orden: number; paso: string; cambios: { etiqueta: string; antes: string | null; despues: string | null }[] }
interface Version { id: string; numero: number; motivo: string | null; origen: string; fecha: string; autor: string | null; instantanea: Record<string, any>[]; cambios: Diferencia[] }

const TEXTO = { agregado: "Se agrega", quitado: "Se quita", cambiado: "Cambia" } as const;

function Diferencias({ lista, vacio }: { lista: Diferencia[]; vacio: string }) {
  if (!lista.length) return <span style={{ color: "var(--muted)" }}>{vacio}</span>;
  return (
    <ul style={{ margin: 0, paddingLeft: 16 }}>
      {lista.map((d, i) => (
        <li key={i}>
          {TEXTO[d.tipo]} el paso {d.orden} «{d.paso}»
          {d.cambios.length > 0 && <>: {d.cambios.map((c) => `${c.etiqueta}: ${c.antes ?? "—"} → ${c.despues ?? "—"}`).join("; ")}</>}
        </li>
      ))}
    </ul>
  );
}

export default function HistorialCircuito({ ruta, recarga }: { ruta: string; recarga?: unknown }) {
  const [abierto, setAbierto] = useState(false);
  const [filas, setFilas] = useState<Version[] | null>(null);
  const [error, setError] = useState("");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [comp, setComp] = useState<{ a: number; b: number; diferencias: Diferencia[] } | null>(null);

  useEffect(() => {
    let vivo = true;
    setComp(null);
    llamar("GET", ruta)
      .then((r: any) => {
        if (!vivo) return;
        const d: Version[] = r?.data ?? [];
        setFilas(d);
        setA(String(d[1]?.numero ?? ""));
        setB(String(d[0]?.numero ?? ""));
        setError("");
      })
      .catch((e: any) => { if (vivo) { setError(e.message); setFilas([]); } });
    return () => { vivo = false; };
  }, [ruta, recarga]);

  async function comparar() {
    const [base, q] = ruta.split("?");
    try {
      setComp(await llamar("GET", `${base}/comparar?${q}&a=${a}&b=${b}`));
      setError("");
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <div style={{ marginTop: 10 }}>
      <button type="button" className="btn outline sm" aria-expanded={abierto} onClick={() => setAbierto((x) => !x)}>
        {abierto ? "Ocultar versiones" : `Versiones${filas?.length ? ` (vigente: ${filas[0].numero})` : ""}`}
      </button>
      {abierto && (
        <>
          {error && <div className="alert warn" role="alert" style={{ marginTop: 8 }}>{error}</div>}
          {filas && filas.length === 0 && !error && <p className="subtitle" style={{ margin: "8px 0 0" }}>Sin versiones registradas.</p>}
          {filas && filas.length > 0 && (
            <table className="data" style={{ marginTop: 8 }}>
              <thead><tr><th className="num">Versión</th><th>Fecha</th><th>Autor</th><th>Motivo</th><th>Qué cambió</th></tr></thead>
              <tbody>
                {filas.map((v) => (
                  <tr key={v.id}>
                    <td className="num">{v.numero}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{fechaHora(v.fecha)}</td>
                    <td>{v.autor ?? (v.origen === "instalacion" ? "Instalación" : "—")}</td>
                    <td>{v.motivo ?? "—"}</td>
                    <td style={{ fontSize: 11.5 }}><Diferencias lista={v.cambios} vacio={v.numero === 1 ? `Primera versión (${v.instantanea.length} paso(s))` : "—"} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {filas && filas.length > 1 && (
            <div className="toolbar" style={{ marginTop: 8 }}>
              <span style={{ fontSize: 12 }}>Comparar la versión</span>
              <select aria-label="Versión de partida" style={{ width: "auto" }} value={a} onChange={(e) => setA(e.target.value)}>{filas.map((v) => <option key={v.id} value={v.numero}>{v.numero}</option>)}</select>
              <span style={{ fontSize: 12 }}>con la</span>
              <select aria-label="Versión con que se compara" style={{ width: "auto" }} value={b} onChange={(e) => setB(e.target.value)}>{filas.map((v) => <option key={v.id} value={v.numero}>{v.numero}</option>)}</select>
              <button type="button" className="btn outline sm" disabled={!a || !b || a === b} onClick={comparar}>Comparar</button>
            </div>
          )}
          {comp && (
            <div className="alert info" style={{ fontSize: 12 }}>
              <b>De la versión {comp.a} a la {comp.b}:</b> <Diferencias lista={comp.diferencias} vacio="sin diferencias." />
            </div>
          )}
        </>
      )}
    </div>
  );
}
