"use client";

/**
 * Pide el motivo de un cambio antes de guardarlo (mínimo 5 caracteres).
 *   const { pedirMotivo, dialogo } = usePedirMotivo();
 *   const motivo = await pedirMotivo("Quitar el paso 2");  // null = canceló
 */
import { useCallback, useState } from "react";

export function usePedirMotivo() {
  const [pend, setPend] = useState<{ titulo: string; resolver: (m: string | null) => void } | null>(null);
  const [texto, setTexto] = useState("");
  const pedirMotivo = useCallback(
    (titulo: string) =>
      new Promise<string | null>((resolver) => {
        setTexto("");
        setPend({ titulo, resolver });
      }),
    [],
  );
  const cerrar = (m: string | null) => {
    pend?.resolver(m);
    setPend(null);
  };
  const valido = texto.trim().length >= 5;
  const dialogo = pend ? (
    <div style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(15,23,42,.4)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="motivo-titulo"
        className="card"
        style={{ width: "100%", maxWidth: 460, margin: 0 }}
        onKeyDown={(e) => { if (e.key === "Escape") cerrar(null); }}
        onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (valido) cerrar(texto.trim()); }}
      >
        <h2 id="motivo-titulo">{pend.titulo}</h2>
        <div className="field">
          <label htmlFor="motivo-texto">Motivo del cambio <span className="req">*</span></label>
          <input id="motivo-texto" autoFocus maxLength={500} value={texto} onChange={(e) => setTexto(e.target.value)} />
          <small style={{ color: "var(--muted)" }}>Mínimo 5 caracteres. Queda en el historial de versiones con su nombre y la fecha.</small>
        </div>
        <div className="toolbar" style={{ justifyContent: "flex-end", margin: "12px 0 0" }}>
          <button type="button" className="btn outline sm" onClick={() => cerrar(null)}>Cancelar</button>
          <button type="submit" className="btn primary sm" disabled={!valido}>Guardar</button>
        </div>
      </form>
    </div>
  ) : null;
  return { pedirMotivo, dialogo };
}
