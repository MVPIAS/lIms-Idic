"use client";

/**
 * Control de Calidad por OT · LIMS IDIC · contrato 4.2.3 / 4.2.4 / 4.3.7 / 4.3.8
 *
 * Se elige una Orden de Trabajo; el sistema lista los MÉTODOS de sus muestras
 * que EXIGEN control de calidad (cat_metodo.qc_requerido) y sus controles ya
 * registrados. El usuario registra blancos, estándares, curvas de calibración y
 * duplicados con su valor esperado/obtenido y criterio; el SERVIDOR evalúa el
 * resultado (aprobado/rechazado) — no se calcula nada en el navegador. El estado
 * global "QC aprobado / pendiente" indica qué métodos faltan por aprobar; hasta
 * que no falte ninguno, la emisión del informe queda BLOQUEADA en el backend.
 *
 * Contrato backend (apps/api/src/qc/qc.module.ts):
 *   GET   /api/qc/ot/:otId                 -> { estado:{aprobado,faltantes[]}, metodos[], controles[] }
 *   POST  /api/qc/ot/:otId/control  body   -> control con resultado evaluado
 *   PATCH /api/qc/control/:id       body    -> aprobación/rechazo manual
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMensaje } from "@/lib/apiError";
import { esNumero } from "@/lib/validate";
import DataTable, { type DataColumn } from "@/components/DataTable";
import { toast, confirmar } from "@/components/ui/feedback";
import { usePermisos } from "@/lib/permisos";
import Modal from "@/components/documentos/Modal";
import { llamar } from "@/lib/laboratorio";

const API = process.env.NEXT_PUBLIC_API_URL || "/api";
const auth = () => ({
  Authorization: `Bearer ${localStorage.getItem("lims_token")}`,
  "Content-Type": "application/json",
});

type Ot = { id: string; codigo: string; cliente?: { razonSocial?: string } };
type Metodo = { id: string; codigo: string; nombre: string; aprobado: boolean; tiposExigidos?: string[]; tiposFaltantes?: string[]; criterios?: Record<string, string> };
type Tipo = "blanco" | "estandar" | "curva" | "duplicado" | "mrc" | "patron" | "positivo" | "negativo";
type Cepa = { id: string; numero: number | null; codigo: string; organismo: string; activo: boolean };
/** QC microbiológico (EP-02 ALI-D6): lectura (+)/(−), lote del medio y cepa ATCC. */
const esMicro = (t: string, cualitativo: string) => t === "positivo" || t === "negativo" || (t === "blanco" && cualitativo !== "");
type ResultadoQc = "aprobado" | "rechazado" | "pendiente" | string;

type Control = {
  id: string;
  tipo: Tipo | string;
  valorEsperado?: string | number | null;
  valorObtenido?: string | number | null;
  criterio?: string | null;
  resultado: ResultadoQc;
  rCuadrado?: string | number | null;
  recuperacionPct?: string | number | null;
  cvPct?: string | number | null;
  aprobadoPor?: string | null;
  /** Evaluación automática contra el criterio (al registrar). */
  evaluacion?: ResultadoQc | null;
  /** Quien registró el control: no puede aprobarlo (segregación de funciones). */
  registradoPor?: string | null;
  observaciones?: string | null;
  resultadoCualitativo?: string | null;
  loteMedio?: string | null;
  cepaCodigo?: string | null;
  cepaOrganismo?: string | null;
  catMetodo?: { id: string; codigo?: string; nombre?: string } | null;
};

type Estado = { aprobado: boolean; faltantes: { id: string; codigo: string; nombre: string }[] };

const RESULTADO_PILL: Record<string, { texto: string; pill: string }> = {
  aprobado: { texto: "Aprobado", pill: "green" },
  rechazado: { texto: "Rechazado", pill: "red" },
  pendiente: { texto: "Pendiente", pill: "gray" },
};

const TIPO_LABEL: Record<Tipo, string> = {
  blanco: "Blanco",
  estandar: "Estándar",
  curva: "Curva de calibración",
  duplicado: "Duplicado",
  mrc: "Material de referencia certificado (MRC)",
  patron: "Patrón de verificación",
  positivo: "Control positivo (microbiología)",
  negativo: "Control negativo (microbiología)",
};

/** Pista del criterio esperado según el tipo (solo ayuda de UI). */
const CRITERIO_HINT: Record<Tipo, string> = {
  blanco: "LD (máx.), p. ej. 0.5",
  estandar: "rango %recup., p. ej. 80-120",
  curva: "umbral R², p. ej. 0.995",
  duplicado: "umbral %CV, p. ej. 10",
  mrc: "rango %recup., p. ej. 90-110",
  patron: "rango % del valor, p. ej. 95-105",
  positivo: "debe crecer (+)",
  negativo: "no debe crecer (−)",
};

function fmt(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  return Number.isFinite(n) ? String(Math.round(n * 10000) / 10000) : String(v);
}

const mono = { fontFamily: "'JetBrains Mono', monospace" } as const;

/** Métrica derivada del control según su tipo (R², %recup., %CV). */
function metricaDe(c: Control): string {
  // QC microbiológico: lectura, lote del medio y cepa.
  if (c.resultadoCualitativo)
    return `(${c.resultadoCualitativo === "+" ? "+" : "−"}) · lote ${c.loteMedio ?? "—"}${c.cepaCodigo ? ` · ${c.cepaOrganismo ?? ""} ${c.cepaCodigo}` : ""}`;
  return c.tipo === "curva"
    ? `R² ${fmt(c.rCuadrado)}`
    : c.tipo === "estandar" || c.tipo === "mrc" || c.tipo === "patron"
      ? `${fmt(c.recuperacionPct)}%`
      : c.tipo === "duplicado"
        ? `CV ${fmt(c.cvPct)}%`
        : "—";
}

const CONTROL_COLUMNS: DataColumn[] = [
  {
    key: "metodo",
    label: "Método",
    render: (c: Control) => c.catMetodo?.codigo ?? c.catMetodo?.nombre ?? "—",
    value: (c: Control) => c.catMetodo?.codigo ?? c.catMetodo?.nombre ?? "",
  },
  {
    key: "tipo",
    label: "Tipo",
    render: (c: Control) => TIPO_LABEL[c.tipo as Tipo] ?? c.tipo,
    value: (c: Control) => TIPO_LABEL[c.tipo as Tipo] ?? String(c.tipo ?? ""),
  },
  {
    key: "esperado",
    label: "Esperado",
    num: true,
    render: (c: Control) => <span style={mono}>{fmt(c.valorEsperado)}</span>,
    value: (c: Control) => c.valorEsperado ?? "",
  },
  {
    key: "obtenido",
    label: "Obtenido",
    num: true,
    render: (c: Control) => <span style={mono}>{fmt(c.valorObtenido)}</span>,
    value: (c: Control) => c.valorObtenido ?? "",
  },
  {
    key: "criterio",
    label: "Criterio",
    render: (c: Control) => <span style={mono}>{c.criterio ?? "—"}</span>,
    value: (c: Control) => c.criterio ?? "",
  },
  {
    key: "metrica",
    label: "Métrica",
    render: (c: Control) => <span style={mono}>{metricaDe(c)}</span>,
    value: (c: Control) => metricaDe(c),
  },
  {
    key: "resultado",
    label: "Resultado",
    render: (c: Control) => {
      const rp = RESULTADO_PILL[c.resultado] ?? { texto: c.resultado, pill: "gray" };
      return (
        <span>
          <span className={`pill ${rp.pill}`}>{rp.texto}</span>
          {c.resultado === "pendiente" && c.evaluacion === "aprobado" && (
            <small style={{ display: "block", color: "var(--muted)" }}>Cumple el criterio · falta que lo apruebe otra persona</small>
          )}
        </span>
      );
    },
    value: (c: Control) => c.resultado ?? "",
  },
  {
    key: "aprobado",
    label: "Aprobó",
    render: (c: Control) => (
      <span style={{ fontSize: 12, color: "var(--muted)" }}>{c.aprobadoPor ?? "—"}</span>
    ),
    value: (c: Control) => c.aprobadoPor ?? "",
  },
];

export default function QcPage() {
  const { puede, usuario } = usePermisos();
  const [ots, setOts] = useState<Ot[]>([]);
  const [otId, setOtId] = useState("");
  const [metodos, setMetodos] = useState<Metodo[]>([]);
  const [controles, setControles] = useState<Control[]>([]);
  const [estado, setEstado] = useState<Estado | null>(null);
  // Qué bloquea el QC pendiente (parámetro qc.bloqueo): captura y aprobación + informe, o solo el informe.
  const [modoBloqueo, setModoBloqueo] = useState<"ejecucion" | "informe">("ejecucion");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");

  // Formulario de nuevo control.
  const [fMetodo, setFMetodo] = useState("");
  const [fTipo, setFTipo] = useState<Tipo>("estandar");
  const [fEsperado, setFEsperado] = useState("");
  const [fObtenido, setFObtenido] = useState("");
  const [fCriterio, setFCriterio] = useState("");
  const [fObs, setFObs] = useState("");
  const [fRef, setFRef] = useState("");
  const [fCual, setFCual] = useState("");
  const [fLote, setFLote] = useState("");
  const [fCepa, setFCepa] = useState("");
  const [cepas, setCepas] = useState<Cepa[]>([]);
  const [configurando, setConfigurando] = useState<Metodo | null>(null);
  const [saving, setSaving] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API}/ot?limit=200&derivadas=1`, { headers: auth() });
        if (!r.ok) throw new Error(await errorMensaje(r));
        const j = await r.json();
        setOts(Array.isArray(j) ? j : j.data ?? []);
        const rc = await fetch(`${API}/qc/cepas`, { headers: auth() });
        if (rc.ok) setCepas(await rc.json());
        // Enlace «Registrar control →» desde la captura: /qc?otId=… abre esa OT.
        const desde = new URLSearchParams(window.location.search).get("otId");
        if (desde) onSelectOt(desde);
      } catch (e: any) {
        setError(e.message);
      }
    })();
  }, []);

  const cargar = useCallback(async (id: string) => {
    if (!id) {
      setMetodos([]);
      setControles([]);
      setEstado(null);
      return;
    }
    setError("");
    setOk("");
    setLoading(true);
    try {
      const r = await fetch(`${API}/qc/ot/${id}`, { headers: auth() });
      if (!r.ok) throw new Error(await errorMensaje(r));
      const j = await r.json();
      setMetodos(j.metodos ?? []);
      setControles(j.controles ?? []);
      setEstado(j.estado ?? null);
      setModoBloqueo(j.modoBloqueo === "informe" ? "informe" : "ejecucion");
      setFMetodo((prev) => prev || (j.metodos?.[0]?.id ?? ""));
    } catch (e: any) {
      setError(e.message);
      setMetodos([]);
      setControles([]);
      setEstado(null);
    } finally {
      setLoading(false);
    }
  }, []);

  function onSelectOt(id: string) {
    setOtId(id);
    setFMetodo("");
    cargar(id);
  }

  async function registrar() {
    // Validación de campos antes de enviar (el servidor evalúa; aquí garantizamos números).
    const v: Record<string, string> = {};
    if (!fMetodo) v.metodo = "Elija el método al que pertenece el control.";
    const micro = esMicro(fTipo, fCual);
    if (micro) {
      if (!fCual) v.cual = "Indique si el control creció (+) o no (−).";
      if (!fLote.trim()) v.lote = "Indique el lote del medio de cultivo.";
      if (fTipo === "positivo" && !fCepa) v.cepa = "Elija la cepa de referencia ATCC.";
    } else if (fObtenido.trim() === "" || !esNumero(fObtenido)) {
      v.obtenido = fTipo === "curva" ? "Indique el R² obtenido (número)." : "Indique el valor obtenido (número).";
    }
    if (!micro && (fTipo === "estandar" || fTipo === "duplicado" || fTipo === "mrc" || fTipo === "patron") && (fEsperado.trim() === "" || !esNumero(fEsperado))) {
      v.esperado = "Indique el valor esperado (número).";
    }
    if (fEsperado.trim() !== "" && !esNumero(fEsperado)) v.esperado = "El valor esperado debe ser numérico.";
    setErrs(v);
    if (Object.keys(v).length) {
      setError("");
      return;
    }
    setError("");
    setOk("");
    setSaving(true);
    try {
      const body: any = { catMetodoId: fMetodo, tipo: fTipo };
      const esp = Number(fEsperado.replace(",", "."));
      const obt = Number(fObtenido.replace(",", "."));
      if (fEsperado.trim() !== "" && Number.isFinite(esp)) body.valorEsperado = esp;
      if (fObtenido.trim() !== "" && Number.isFinite(obt)) body.valorObtenido = obt;
      if (fCriterio.trim() !== "") body.criterio = fCriterio.trim();
      if (fObs.trim() !== "") body.observaciones = fObs.trim();
      if ((fTipo === "mrc" || fTipo === "patron") && fRef.trim() !== "") body.mrcReferencia = fRef.trim();
      if (micro) {
        body.resultadoCualitativo = fCual;
        body.loteMedio = fLote.trim();
        if (fTipo === "positivo") body.cepaId = fCepa;
        delete body.valorEsperado;
        delete body.valorObtenido;
      }

      const r = await fetch(`${API}/qc/ot/${otId}/control`, {
        method: "POST",
        headers: auth(),
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(await errorMensaje(r));
      const c: Control = await r.json();
      setOk(
        c.resultado === "pendiente" && c.evaluacion === "aprobado"
          ? "Control registrado: cumple el criterio. Debe aprobarlo otra persona (revisor o jefatura)."
          : `Control registrado: ${RESULTADO_PILL[c.resultado]?.texto ?? c.resultado}.`,
      );
      setFEsperado("");
      setFObtenido("");
      setFCriterio("");
      setFObs("");
      await cargar(otId);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function revisar(id: string, resultado: "aprobado" | "rechazado", eraRechazado = false) {
    setError("");
    setOk("");
    // Aprobar un control rechazado (no cumplió su criterio) exige escribir por qué se acepta.
    let observaciones: string | undefined;
    if (resultado === "aprobado" && eraRechazado) {
      const t = window.prompt("El control está rechazado: ¿por qué se acepta? (mínimo 5 caracteres; queda en el control)");
      if (t === null) return;
      if (t.trim().length < 5) { setError("Indique por qué se acepta el control rechazado (mínimo 5 caracteres)."); return; }
      observaciones = t.trim();
    }
    try {
      const r = await fetch(`${API}/qc/control/${id}`, {
        method: "PATCH",
        headers: auth(),
        body: JSON.stringify({ resultado, ...(observaciones ? { observaciones } : {}) }),
      });
      if (!r.ok) throw new Error(await errorMensaje(r));
      await cargar(otId);
    } catch (e: any) {
      setError(e.message);
    }
  }

  /** DELETE /qc/control/:id: retira (soft delete) un control NO aprobado registrado por error. */
  async function eliminarControl(c: Control) {
    const si = await confirmar({
      titulo: "¿Eliminar este control?",
      mensaje: "Úsalo solo para controles registrados por error. El control deja de contar para el estado de QC de la OT (queda en el historial del sistema).",
      peligro: true,
    });
    if (!si) return;
    try {
      const r = await fetch(`${API}/qc/control/${c.id}`, { method: "DELETE", headers: auth() });
      if (!r.ok) throw new Error(await errorMensaje(r));
      toast.ok("Control eliminado.");
      await cargar(otId);
    } catch (e: any) {
      toast.error(`No se pudo eliminar: ${e.message}`);
    }
  }

  const otSel = useMemo(() => ots.find((o) => o.id === otId), [ots, otId]);

  return (
    <div>
      <h1 className="page">Control de Calidad</h1>
      <p className="subtitle">
        Elija una Orden de Trabajo y registre blancos, estándares, curvas de calibración y duplicados
        de los métodos que exigen QC. El servidor evalúa cada control (aprobado / rechazado). Mientras un
        método que requiere QC no tenga su control aprobado en la OT no se capturan ni aprueban sus
        resultados (según «Parámetros del sistema») y no se emite el informe. — contrato 4.2.3 / 4.2.4 / 4.3.7 / 4.3.8.
      </p>
      {error && <div className="alert warn">{error}</div>}
      {ok && <div className="alert">{ok}</div>}

      <div className="card">
        <div className="field">
          <label htmlFor="qc-ot">Orden de Trabajo</label>
          <select id="qc-ot" value={otId} onChange={(e) => onSelectOt(e.target.value)}>
            <option value="">— seleccionar —</option>
            {ots.map((o) => (
              <option key={o.id} value={o.id}>
                {o.codigo}
                {o.cliente?.razonSocial ? ` · ${o.cliente.razonSocial}` : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      {otId && estado && (
        <div
          className="alert"
          style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}
        >
          {/* Sin métodos que exijan QC no hay nada «aprobado»: se dice que no se exige. */}
          {(!estado.aprobado || metodos.length > 0) && (
            <span className={`pill ${estado.aprobado ? "green" : "gray"}`}>
              {estado.aprobado ? "QC aprobado" : "QC pendiente"}
            </span>
          )}
          {estado.aprobado && metodos.length === 0 && !loading ? (
            <span>Esta OT no tiene métodos que exijan control de calidad.</span>
          ) : estado.aprobado ? (
            <span>
              La OT {otSel?.codigo} tiene aprobado el control de calidad de todos los métodos que lo
              exigen: {modoBloqueo === "ejecucion" ? "la captura, la aprobación de resultados y " : ""}la emisión de informe no está bloqueada por QC.
            </span>
          ) : estado.faltantes.length ? (
            <span>
              Falta aprobar QC de: {estado.faltantes.map((m) => `${m.codigo} · ${m.nombre}`).join("; ")}.
              {modoBloqueo === "ejecucion"
                ? " La captura, la revisión y la aprobación de sus resultados y la emisión del informe están BLOQUEADAS hasta aprobarlos."
                : " La emisión del informe está BLOQUEADA hasta aprobarlos."}
            </span>
          ) : (
            <span>Esta OT no tiene métodos que exijan control de calidad.</span>
          )}
        </div>
      )}

      {otId && (
        <div className="card">
          <h2>Métodos que requieren QC</h2>
          {loading ? (
            <p className="subtitle">Cargando…</p>
          ) : metodos.length === 0 ? (
            <p className="subtitle">
              Esta OT no tiene métodos que exijan control de calidad. Para exigirlo, la jefatura marca
              el método como «QC requerido» en el catálogo.
            </p>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Método</th>
                  <th>Exige</th>
                  <th>Estado QC</th>
                  {puede("catalogo.gestionar") && <th aria-label="Configurar" />}
                </tr>
              </thead>
              <tbody>
                {metodos.map((m) => (
                  <tr key={m.id}>
                    <td style={{ fontFamily: "'JetBrains Mono', monospace" }}>{m.codigo}</td>
                    <td>{m.nombre}</td>
                    <td style={{ fontSize: 12 }}>
                      {(m.tiposExigidos ?? []).length ? m.tiposExigidos!.map((t) => TIPO_LABEL[t as Tipo] ?? t).join(", ") : "Un control aprobado de cualquier tipo"}
                    </td>
                    <td>
                      <span className={`pill ${m.aprobado ? "green" : "gray"}`}>
                        {m.aprobado ? "Aprobado" : "Pendiente"}
                      </span>
                      {!m.aprobado && (m.tiposFaltantes ?? []).length > 0 && (
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>Falta: {m.tiposFaltantes!.map((t) => TIPO_LABEL[t as Tipo] ?? t).join(", ")}</div>
                      )}
                    </td>
                    {puede("catalogo.gestionar") && (
                      <td><button className="btn outline sm" onClick={() => setConfigurando(m)}>Tipos y criterios…</button></td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {otId && metodos.length > 0 && (
        <div className="card">
          <h2>Registrar control</h2>
          <div className="form-grid cols-2">
            <div className="field">
              <label htmlFor="qc-metodo">Método</label>
              <select id="qc-metodo" value={fMetodo} onChange={(e) => { setFMetodo(e.target.value); setFCriterio(""); }}>
                <option value="">— seleccionar —</option>
                {metodos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.codigo} · {m.nombre}
                  </option>
                ))}
              </select>
              {errs.metodo && <small style={{ color: "var(--red)", fontSize: 11 }}>{errs.metodo}</small>}
            </div>
            <div className="field">
              <label htmlFor="qc-tipo">Tipo de control</label>
              <select id="qc-tipo" value={fTipo} onChange={(e) => { setFTipo(e.target.value as Tipo); /* el criterio es de cada tipo: no se arrastra */ setFCriterio(""); }}>
                {(Object.keys(TIPO_LABEL) as Tipo[]).map((t) => (
                  <option key={t} value={t}>
                    {TIPO_LABEL[t]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="qc-esperado">Valor esperado</label>
              <input id="qc-esperado"
                inputMode="decimal"
                value={fEsperado}
                onChange={(e) => setFEsperado(e.target.value)}
                placeholder={fTipo === "curva" ? "(no aplica)" : "esperado"}
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              />
              {errs.esperado && <small style={{ color: "var(--red)", fontSize: 11 }}>{errs.esperado}</small>}
            </div>
            <div className="field">
              <label htmlFor="qc-obtenido">{fTipo === "curva" ? "R² obtenido" : "Valor obtenido"}</label>
              <input id="qc-obtenido"
                inputMode="decimal"
                value={fObtenido}
                onChange={(e) => setFObtenido(e.target.value)}
                placeholder={fTipo === "curva" ? "p. ej. 0.998" : "obtenido"}
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              />
              {errs.obtenido && <small style={{ color: "var(--red)", fontSize: 11 }}>{errs.obtenido}</small>}
            </div>
            <div className="field">
              <label>Criterio</label>
              <input
                value={fCriterio}
                onChange={(e) => setFCriterio(e.target.value)}
                placeholder={CRITERIO_HINT[fTipo]}
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              />
            </div>
            <div className="field">
              <label>Observaciones</label>
              <input value={fObs} onChange={(e) => setFObs(e.target.value)} placeholder="opcional" />
            </div>
            {(fTipo === "positivo" || fTipo === "negativo" || fTipo === "blanco") && (
              <div className="field">
                <label htmlFor="qc-cual">Resultado (+)/(−){fTipo === "blanco" ? " (blanco de medio)" : ""}</label>
                <select id="qc-cual" value={fCual} onChange={(e) => setFCual(e.target.value)}>
                  <option value="">{fTipo === "blanco" ? "— numérico (LD) —" : "— elija —"}</option>
                  <option value="+">(+) crece</option>
                  <option value="-">(−) no crece</option>
                </select>
                {errs.cual && <small style={{ color: "var(--red)", fontSize: 11 }}>{errs.cual}</small>}
              </div>
            )}
            {esMicro(fTipo, fCual) && (
              <div className="field">
                <label htmlFor="qc-lote">Lote del medio de cultivo</label>
                <input id="qc-lote" value={fLote} maxLength={80} onChange={(e) => setFLote(e.target.value)} />
                {errs.lote && <small style={{ color: "var(--red)", fontSize: 11 }}>{errs.lote}</small>}
              </div>
            )}
            {fTipo === "positivo" && (
              <div className="field">
                <label htmlFor="qc-cepa">Cepa de referencia</label>
                <select id="qc-cepa" value={fCepa} onChange={(e) => setFCepa(e.target.value)}>
                  <option value="">— elija —</option>
                  {cepas.map((c) => <option key={c.id} value={c.id}>{c.numero ? `${c.numero}. ` : ""}{c.organismo} {c.codigo}</option>)}
                </select>
                {errs.cepa && <small style={{ color: "var(--red)", fontSize: 11 }}>{errs.cepa}</small>}
              </div>
            )}
            {(fTipo === "mrc" || fTipo === "patron") && (
              <div className="field">
                <label htmlFor="qc-ref">{fTipo === "mrc" ? "MRC usado (identificación, lote, certificado)" : "Patrón usado"}</label>
                <input id="qc-ref" value={fRef} maxLength={160} onChange={(e) => setFRef(e.target.value)} />
              </div>
            )}
            {fMetodo && (() => {
              const m = metodos.find((x) => x.id === fMetodo);
              const c = m?.criterios?.[fTipo];
              return c ? <p style={{ gridColumn: "1 / -1", margin: 0, fontSize: 12, color: "var(--muted)" }}>Criterio del método para este tipo: <b>{c}</b> (se aplica si deja «Criterio» vacío).</p> : null;
            })()}
          </div>
          <div style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={registrar} disabled={saving}>
              {saving ? "Registrando…" : "Registrar y evaluar"}
            </button>
          </div>
        </div>
      )}

      {configurando && (
        <ConfigQcMetodo metodo={configurando} onCerrar={() => setConfigurando(null)} onGuardado={async () => { setConfigurando(null); await cargar(otId); }} />
      )}

      {otId && (
        <div className="card">
          <h2>Controles registrados</h2>
          <DataTable
            columns={CONTROL_COLUMNS}
            rows={controles}
            searchKeys={["metodo", "tipo", "resultado"]}
            acciones={(c: Control) => (
              <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                {c.resultado !== "aprobado" && puede("resultado.revisar") && (
                  <button className="btn sm" onClick={() => revisar(c.id, "aprobado", c.resultado === "rechazado")}
                    disabled={!!c.registradoPor && c.registradoPor === usuario.id}
                    title={c.registradoPor && c.registradoPor === usuario.id ? "Lo registró usted: debe aprobarlo otra persona" : "Aprobar el control"}>
                    Aprobar
                  </button>
                )}
                {c.resultado !== "rechazado" && (
                  <button className="btn sm" onClick={() => revisar(c.id, "rechazado")}>
                    Rechazar
                  </button>
                )}
                {c.resultado !== "aprobado" && (
                  <button className="btn ghost-danger sm" onClick={() => eliminarControl(c)}>
                    Eliminar
                  </button>
                )}
              </div>
            )}
            vacio={<>Aún no hay controles registrados para esta OT.</>}
          />
        </div>
      )}
    </div>
  );
}

/**
 * QC del método (contrato §4.2.3, EP-01 3.5): tipos de control exigidos y su
 * criterio de aceptación. Los criterios por ensayo los entrega el IDIC; vacío
 * = criterio general del sistema.
 */
function ConfigQcMetodo({ metodo, onCerrar, onGuardado }: { metodo: Metodo; onCerrar: () => void; onGuardado: () => void }) {
  const [cfg, setCfg] = useState<{ qcRequerido: boolean; qcTipos: string[]; qcCriterios: Record<string, string>; criteriosPorDefecto: Record<string, string> } | null>(null);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  // Cambiar el QC del método crea una revisión en su «Historial de versiones» (contrato §4.3.3).
  const [motivo, setMotivo] = useState("");
  useEffect(() => {
    llamar<any>("GET", `/qc/metodos/${metodo.id}`)
      .then((c) => setCfg({ qcRequerido: !!c.qcRequerido, qcTipos: c.qcTipos ?? [], qcCriterios: c.qcCriterios ?? {}, criteriosPorDefecto: c.criteriosPorDefecto ?? {} }))
      .catch((e) => setError(e.message));
  }, [metodo.id]);
  async function guardar() {
    if (!cfg) return;
    setOcupado(true);
    setError("");
    try {
      await llamar("PUT", `/qc/metodos/${metodo.id}`, { qcRequerido: cfg.qcRequerido, qcTipos: cfg.qcTipos, qcCriterios: cfg.qcCriterios, ...(motivo.trim() ? { motivo: motivo.trim() } : {}) });
      toast.ok("QC del método guardado.");
      onGuardado();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Modal titulo={`QC del método ${metodo.codigo}`} onCerrar={onCerrar} ancho={620}
      acciones={<>
        <button className="btn outline sm" onClick={onCerrar}>Cancelar</button>
        <button className="btn primary sm" disabled={!cfg || ocupado} onClick={guardar}>{ocupado ? "Guardando…" : "Guardar QC del método"}</button>
      </>}>
      {error && <div className="alert warn" role="alert">{error}</div>}
      {!cfg ? <p>Cargando…</p> : (
        <>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontWeight: 600, margin: "4px 0 10px" }}>
            <input type="checkbox" style={{ width: "auto" }} checked={cfg.qcRequerido} onChange={(e) => setCfg({ ...cfg, qcRequerido: e.target.checked })} />
            QC requerido: exige control de calidad aprobado en la OT antes de capturar y aprobar resultados y de emitir el informe
          </label>
          <table className="data">
            <thead><tr><th>Exigir</th><th>Tipo de control</th><th>Criterio de aceptación</th></tr></thead>
            <tbody>
              {(Object.keys(TIPO_LABEL) as Tipo[]).map((t) => (
                <tr key={t}>
                  <td><input type="checkbox" aria-label={`Exigir ${TIPO_LABEL[t]}`} style={{ width: "auto" }} disabled={!cfg.qcRequerido}
                    checked={cfg.qcTipos.includes(t)} onChange={(e) => setCfg({ ...cfg, qcTipos: e.target.checked ? [...cfg.qcTipos, t] : cfg.qcTipos.filter((x) => x !== t) })} /></td>
                  <td>{TIPO_LABEL[t]}</td>
                  <td><input aria-label={`Criterio de ${TIPO_LABEL[t]}`} value={cfg.qcCriterios[t] ?? ""} maxLength={40}
                    placeholder={cfg.criteriosPorDefecto[t] ? `por defecto ${cfg.criteriosPorDefecto[t]}` : CRITERIO_HINT[t]}
                    onChange={(e) => setCfg({ ...cfg, qcCriterios: { ...cfg.qcCriterios, [t]: e.target.value } })} style={{ fontFamily: "'JetBrains Mono', monospace" }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ fontSize: 12, color: "var(--muted)", margin: "8px 0 0" }}>
            Sin tipos marcados basta un control aprobado de cualquier tipo. Los criterios por ensayo están por confirmar con el IDIC: vacío = criterio general.
          </p>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="qc-motivo">Motivo del cambio (queda en el historial de versiones del método)</label>
            <input id="qc-motivo" value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} placeholder="p. ej. Se exige curva de calibración según POE rev. 3" />
          </div>
        </>
      )}
    </Modal>
  );
}
