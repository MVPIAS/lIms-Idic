"use client";

/**
 * Adjuntar un documento a la OT desde su Carpeta de Trabajo (§4.6.1/§4.6.2).
 * Misma ficha que el gestor documental (archivo, tipo, título, muestra,
 * descripción); la OT ya va puesta. El documento queda publicado en
 * «Documentos del sistema / Unidad / Año / Documentos adjuntos a las OT» y lo
 * ve todo el que ve la OT; quien lo subió puede luego editarlo o subir otra
 * versión desde el gestor.
 */
import { useEffect, useMemo, useState } from "react";
import { llamar } from "@/lib/laboratorio";
import { toast } from "@/components/ui/feedback";
import { subirFormulario } from "@/lib/d11";
import { ACEPTA_GESTOR, tiposAgrupados, type TipoDocumental } from "@/lib/documentos";

export default function AdjuntarDocumentoOt({ otId, onListo }: { otId: string; onListo: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [tipos, setTipos] = useState<TipoDocumental[]>([]);
  const [muestras, setMuestras] = useState<{ id: string; codigo: string }[]>([]);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [tipo, setTipo] = useState("");
  const [titulo, setTitulo] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [muestraId, setMuestraId] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [clave, setClave] = useState(0); // reinicia el <input type="file">

  useEffect(() => {
    if (!abierto) return;
    llamar<TipoDocumental[]>("GET", "/documentos/tipos").then((r) => setTipos(Array.isArray(r) ? r : [])).catch(() => setTipos([]));
    llamar<any>("GET", `/muestras?otId=${otId}&limit=200`).then((r) => setMuestras(r?.data ?? [])).catch(() => setMuestras([]));
  }, [abierto, otId]);
  const manuales = useMemo(() => tipos.filter((t) => t.origen === "MANUAL" && t.codigo !== "OTRO"), [tipos]);

  if (!abierto)
    return (
      <button type="button" className="btn primary sm" onClick={() => setAbierto(true)}>
        Adjuntar documento a la OT
      </button>
    );

  return (
    <form
      className="card"
      style={{ marginBottom: 12 }}
      aria-label="Adjuntar documento a la OT"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!archivo) return toast.error("Elija el archivo.");
        setOcupado(true);
        try {
          const f = new FormData();
          if (titulo.trim()) f.append("titulo", titulo.trim());
          if (descripcion.trim()) f.append("descripcion", descripcion.trim());
          if (tipo) f.append("tipo", tipo);
          if (muestraId) f.append("muestraId", muestraId);
          f.append("publicar", "true");
          f.append("archivo", archivo, archivo.name);
          const d = await subirFormulario<{ codigo: string }>(`/documentos/ot/${otId}`, f);
          toast.ok(`Documento ${d.codigo} adjuntado a la OT.`);
          setArchivo(null); setTitulo(""); setDescripcion(""); setTipo(""); setMuestraId(""); setClave((n) => n + 1);
          setAbierto(false);
          onListo();
        } catch (x: any) {
          toast.error(x.message);
        } finally {
          setOcupado(false);
        }
      }}
    >
      <h3 style={{ marginTop: 0, fontSize: 13 }}>Adjuntar documento a la OT</h3>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="ad-ot-archivo">Archivo (PDF, Word, Excel, PowerPoint, imagen o texto; máx. 20 MB)</label>
          <input key={clave} id="ad-ot-archivo" type="file" accept={ACEPTA_GESTOR} required onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
        </div>
        <div className="field">
          <label htmlFor="ad-ot-tipo">Tipo de documento</label>
          <select id="ad-ot-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
            <option value="">Otro (sin clasificar)</option>
            {tiposAgrupados(manuales).map(([g, lista]) => (
              <optgroup key={g} label={g}>
                {lista.map((t) => <option key={t.codigo} value={t.codigo}>{t.nombre}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ad-ot-titulo">Título (si se deja vacío, el nombre del archivo)</label>
          <input id="ad-ot-titulo" maxLength={200} value={titulo} onChange={(e) => setTitulo(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="ad-ot-muestra">Muestra (opcional)</label>
          <select id="ad-ot-muestra" value={muestraId} onChange={(e) => setMuestraId(e.target.value)}>
            <option value="">Toda la OT</option>
            {muestras.map((m) => <option key={m.id} value={m.id}>{m.codigo}</option>)}
          </select>
        </div>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="ad-ot-desc">Descripción</label>
          <input id="ad-ot-desc" maxLength={2000} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
        </div>
      </div>
      <p className="subtitle" style={{ margin: "0 0 10px", fontSize: 12 }}>
        Queda guardado en el gestor documental, vinculado a esta OT, y lo ve todo el que ve la OT.
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn primary sm" disabled={ocupado}>{ocupado ? "Subiendo…" : "Adjuntar"}</button>
        <button type="button" className="btn sm" onClick={() => setAbierto(false)}>Cancelar</button>
      </div>
    </form>
  );
}
