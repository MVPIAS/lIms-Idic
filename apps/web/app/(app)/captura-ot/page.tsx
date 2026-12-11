"use client";

/**
 * Captura y revisión por OT · LIMS IDIC · RF-D01/D02 + RF-E01
 *
 * Dos formas de entrar:
 *  · Por OT (?otId=…): se elige la orden de trabajo y se ven TODOS sus
 *    ensayos, agrupados por muestra. El analista captura el valor de cada uno
 *    (el servidor calcula el veredicto contra la especificación congelada del
 *    catálogo); el revisor revisa o devuelve; la jefatura aprueba. Se puede
 *    actuar resultado a resultado o sobre la OT completa.
 *  · Bandeja (?estado=capturado | revisado_n1 | devuelto,rechazado …): los
 *    resultados de todas las OT del alcance que esperan una acción. Es lo que
 *    abren las tarjetas de Mi bandeja «Resultados por revisar / por aprobar /
 *    devueltos».
 *
 * En cada resultado se ve quién lo capturó, revisó y aprobó, y cuándo, y el
 * motivo si fue devuelto. Reglas en el servidor (docs/FLUJO_LABORATORIO.md):
 * quien captura no revisa ni aprueba lo suyo; lo revisado o aprobado no se
 * sobrescribe; devolver exige motivo; solo se actúa sobre OT del propio
 * laboratorio (alcance).
 *
 * Corregir un valor ya capturado exige motivo; el factor de la fórmula lo ajusta
 * quien tiene «resultado.factor». Los resultados por réplicas (analito del
 * catálogo antiguo) se corrigen aquí mismo con «Corregir réplicas…», con la
 * misma regla de motivo (antes, en la pantalla suelta /captura, que ahora
 * redirige aquí; ?corregir=<id> abre la OT del resultado con el editor abierto). Todo cambio queda en el historial del ensayo,
 * que se ve en la «Planilla de registros y cálculos» de la OT.
 *
 * API: GET /flujo/ot/:id/resultados · POST /flujo/resultado/:id/valor ·
 *      GET /resultados/bandeja · POST /resultados/:id/{revisar,aprobar,devolver,veredicto,recapturar} ·
 *      POST /resultados/ot/:otId/{revisar,aprobar} ·
 *      /planillas-captura/resultados-ot/:otId/{descargar,vista-previa,aplicar} (planilla Excel)
 */
import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { num, fechaHora } from "@/lib/format";
import { usePermisos } from "@/lib/permisos";
import { recordarOtActiva } from "@/lib/ot-activa";
import { descargarAdjunto } from "@/lib/d11";
import { confirmar, toast } from "@/components/ui/feedback";
import BuscadorOt, { type OtCorta } from "@/components/BuscadorOt";
import { ESTADO_RESULTADO, llamar, qs, veredictoInfo, type Paginado } from "@/lib/laboratorio";
import EditorEnsayo, { avisarCalidad, equiposDelEnsayo, textoFactor, type EnsayoEditable, type EquipoCaptura } from "./_components/EditorEnsayo";
import EditorReplicas from "./_components/EditorReplicas";
import PlanillaExcel from "@/components/planilla/PlanillaExcel";

/** Resultado en una forma común (viene de dos endpoints con forma distinta). */
interface Fila extends EnsayoEditable {
  id: string;
  estado: string;
  veredicto: string | null;
  unidad: string | null;
  limiteInf: string | null;
  nominal: string | null;
  limiteSup: string | null;
  valorNumerico: number | string | null;
  valorTexto: string | null;
  resultadoFinal: number | string | null;
  promedio: number | string | null;
  replicas: number[];
  /** resultado por réplicas (analito del catálogo antiguo): se corrige con «Corregir réplicas…» */
  porReplicas: boolean;
  /** Dictamen «advertencia» (cumple cerca de un límite) y re-análisis (contrato §4.2.6 / §4.3.9). */
  advertencia: boolean;
  advertenciaMotivo: string | null;
  reanalisis: { id: string; motivo: string; origen: string; estado: string } | null;
  /** POE del método y alcance acreditado ISO/IEC 17025 vigente (§4.3.1, §4.3.5). */
  poe: { documentoId: string; codigo: string; titulo: string; version: number | null; archivo?: string | null }[];
  acreditacion: { numero: string; organismo: string } | null;
  /** El laboratorio del ensayo (o todo el IDIC) tiene una acreditación vigente: sin alcance, «No acreditado». */
  laboratorioAcreditado: boolean;
  fecha: string | null;
  analistaId: string | null;
  analistaNombre: string | null;
  revisadoPorNombre: string | null;
  revisadoAt: string | null;
  aprobadoPorNombre: string | null;
  aprobadoAt: string | null;
  motivoDevolucion: string | null;
  asignadoNombre: string | null;
  otId: string | null;
  otCodigo: string | null;
  muestraId: string | null;
  muestraCodigo: string | null;
  muestraNombre: string | null;
  analito: string;
  metodo: string | null;
  revisadoPor: string | null;
  /** Laboratorio dueño del ensayo (el destino si se derivó por orden interna). */
  laboratorio: string | null;
  laboratorioId: string | null;
  derivado: boolean;
  ordenInterna: { id: string | null; numero: string | null; estado: string | null } | null;
  /**
   * Por qué el usuario no aprueba este ensayo aunque tenga el permiso (lo revisó él y la
   * configuración exige personas distintas). Lo dice la API en la vista por OT; undefined en la bandeja.
   */
  bloqueoAprobar?: string | null;
  /** Revisión previa opcional en su laboratorio: se aprueba directo lo capturado. */
  apruebaSinRevision?: boolean;
  /**
   * QC exigido por el método aún no aprobado en la OT (contrato §4.2.4): no se captura,
   * revisa ni aprueba hasta registrarlo y aprobarlo. Lo dice la API en la vista por OT.
   */
  qcBloqueo: { codigo: string; nombre: string; faltan: string[]; mensaje: string } | null;
  /** Lo que el usuario puede hacer con ESTE ensayo según la API (vista por OT); null en la bandeja. */
  puedo: { capturar: boolean; revisar: boolean; aprobar: boolean; reabrir: boolean } | null;
}

function normalizar(r: any, ot?: { id: string; codigo: string } | null): Fila {
  return {
    id: r.id,
    estado: r.estado ?? "capturado",
    veredicto: r.veredicto ?? null,
    unidad: r.unidad ?? r.catAnalito?.unidad ?? null,
    limiteInf: r.limiteInf ?? null,
    nominal: r.nominal ?? null,
    limiteSup: r.limiteSup ?? null,
    valorNumerico: r.valorNumerico ?? null,
    valorTexto: r.valorTexto ?? null,
    resultadoFinal: r.resultadoFinal ?? null,
    promedio: r.promedio ?? null,
    replicas: Array.isArray(r.replicas) ? r.replicas : [],
    porReplicas: Boolean(r.analitoId ?? r.analito?.id),
    fecha: r.fecha ?? null,
    analistaId: r.analistaId ?? null,
    analistaNombre: r.analistaNombre ?? null,
    revisadoPorNombre: r.revisadoPorNombre ?? null,
    revisadoAt: r.revisadoAt ?? null,
    aprobadoPorNombre: r.aprobadoPorNombre ?? null,
    aprobadoAt: r.aprobadoAt ?? null,
    motivoDevolucion: r.motivoDevolucion ?? null,
    asignadoNombre: r.asignadoNombre ?? null,
    otId: r.otId ?? ot?.id ?? null,
    otCodigo: r.otCodigo ?? ot?.codigo ?? null,
    muestraId: r.muestraId ?? r.muestra?.id ?? null,
    muestraCodigo: r.muestraCodigo ?? r.muestra?.codigo ?? null,
    muestraNombre: r.muestraNombre ?? r.muestra?.nombre ?? null,
    analito: r.analitoNombre ?? r.catAnalito?.nombre ?? r.analito?.nombre ?? r.catAnalito?.codigo ?? r.analito?.codigo ?? "—",
    metodo: r.metodoNombre ?? r.catMetodo?.nombre ?? r.catMetodo?.codigo ?? null,
    revisadoPor: r.revisadoPor ?? null,
    laboratorio: r.laboratorio ?? r.unidadCodigo ?? null,
    laboratorioId: r.laboratorioId ?? null,
    derivado: !!r.derivado,
    ordenInterna: r.ordenInterna ?? null,
    puedo: r.puedo ?? null,
    bloqueoAprobar: r.bloqueoAprobar,
    // Revisión previa opcional en su laboratorio (F065): sin copiarlo, «Aprobar» no aparecía.
    apruebaSinRevision: !!r.apruebaSinRevision,
    qcBloqueo: r.qcBloqueo ?? null,
    tipoDato: r.tipoDato === "atributo" ? "atributo" : "numerico",
    requisito: r.requisito ?? null,
    formula: r.formula ?? null,
    formulaAplicable: r.formulaAplicable ?? null,
    // La bandeja no trae los campos del método: si la fórmula los pide, se captura desde la OT.
    nCampos: r.nCampos ?? (/\bC\d+\b/.test(String(r.formula ?? "")) ? 1 : 0),
    campos: r.campos ?? [],
    // Reglas de aceptación y nota de la captura del método (ALI-D4) y avisos aceptados al guardar.
    reglasAceptacion: Array.isArray(r.reglasAceptacion) ? r.reglasAceptacion : [],
    notaCaptura: r.notaCaptura ?? null,
    avisosAceptacion: Array.isArray(r.avisosAceptacion) ? r.avisosAceptacion : null,
    advertencia: !!r.advertencia,
    advertenciaMotivo: r.advertenciaMotivo ?? null,
    reanalisis: r.reanalisis ?? null,
    poe: Array.isArray(r.poe) ? r.poe : [],
    acreditacion: r.acreditacion ?? null,
    laboratorioAcreditado: !!r.laboratorioAcreditado,
    formulaMotivo: r.formulaMotivo ?? null,
    formulaLegado: r.formulaLegado ?? null,
    especOrigen: r.especOrigen ?? "catalogo",
    especCatalogo: r.especCatalogo ?? null,
    especEditadaPorNombre: r.especEditadaPorNombre ?? null,
    especEditadaAt: r.especEditadaAt ?? null,
    observacion: r.observacion ?? null,
    lecturas: Array.isArray(r.lecturas) ? r.lecturas : null,
    factorValor: r.factorValor ?? null,
    factorOperacion: r.factorOperacion ?? null,
    factorDescripcion: r.factorDescripcion ?? null,
    factorOrigen: r.factorOrigen ?? null,
    factorEditadoAt: r.factorEditadoAt ?? null,
    factorMotivo: r.factorMotivo ?? null,
    valorSinFactor: r.valorSinFactor ?? null,
    equipoId: r.equipoId ?? null,
    equipo: r.equipo ?? null,
    equipoRequerido: !!r.equipoRequerido,
    fechaEnsayo: r.fechaEnsayo ?? null,
    temperatura: r.temperatura ?? null,
    humedad: r.humedad ?? null,
    incertidumbre: r.incertidumbre ?? null,
    // Requisito de la E.T. del cliente (punto, segunda condición, plan de clases, clase de defecto).
    especFuente: r.especFuente ?? null,
    condicion2: r.condicion2 ?? null,
    valorCondicion2: r.valorCondicion2 ?? null,
    planClases: r.planClases ?? null,
    claseDefecto: r.claseDefecto ?? null,
  };
}

/** «3 resultados que revisó usted» / «1 que capturó usted y 2 que revisó usted» (D06-20). */
function textoOmitidos(capturados: number, revisados: number): string {
  const parte = (n: number, que: string) => `${n} resultado${n === 1 ? "" : "s"} que ${que} usted`;
  if (capturados && revisados) return `${parte(capturados, "capturó")} y ${parte(revisados, "revisó")}`;
  return capturados ? parte(capturados, "capturó") : parte(revisados, "revisó");
}

/** Corregir un valor ya capturado (aún sin revisar) exige motivo. */
const esCorreccion = (f: Fila) => f.estado === "capturado" && ((f.valorNumerico != null && f.valorNumerico !== "") || !!f.valorTexto);

/** ¿Se captura con un solo campo en la tabla? (numérico, sin campos de fórmula, del puente) */
// Si el método exige el equipo, se captura en el formulario (equipo y condiciones del ensayo).
// Con segunda condición («X kgf con Y mm») o plan de clases (n unidades) se captura en el formulario.
const capturaRapida = (f: Fila) => f.tipoDato === "numerico" && f.nCampos === 0 && !f.porReplicas && !f.equipoRequerido && !f.condicion2 && !f.planClases;

const esNumero = (v: any) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v.replace(",", "."))));

/** Texto legible del límite: "inf – sup", "≥ inf", "≤ sup", "= nominal" o "—". */
function limiteTexto(r: Fila): string {
  // Coma decimal y sin ceros de relleno: «≤ 50» y no «≤ 50,000», que se lee como cincuenta mil.
  const fmt = (v: any) => (esNumero(v) ? valorNum(Number(String(v).replace(",", "."))) : String(v));
  const vacio = (v: any) => v == null || String(v).trim() === "";
  // D11-S12: un ensayo de atributo no muestra límites numéricos, y «0 – 0» es un rango sin dato.
  if (r.tipoDato === "atributo") return "—";
  if (esNumero(r.limiteInf) && esNumero(r.limiteSup) && Number(String(r.limiteInf).replace(",", ".")) === 0 && Number(String(r.limiteSup).replace(",", ".")) === 0) return "—";
  if (!vacio(r.limiteInf) && !vacio(r.limiteSup)) return `${fmt(r.limiteInf)} – ${fmt(r.limiteSup)}`;
  if (!vacio(r.limiteInf)) return `≥ ${fmt(r.limiteInf)}`;
  if (!vacio(r.limiteSup)) return `≤ ${fmt(r.limiteSup)}`;
  if (!vacio(r.nominal)) return `= ${fmt(r.nominal)}`;
  return "—";
}

/** Número tal como se capturó: hasta 4 decimales, sin ceros de relleno (13,3 y no 13,3000; D02-19). */
function valorNum(v: number | string): string {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString("es-CL", { minimumFractionDigits: 0, maximumFractionDigits: 4 }) : String(v);
}

/** Valor registrado, en formato chileno. */
function valorTexto(r: Fila): string {
  if (r.valorNumerico != null && r.valorNumerico !== "") return valorNum(r.valorNumerico);
  if (r.valorTexto) return r.valorTexto;
  if (r.resultadoFinal != null) return valorNum(r.resultadoFinal);
  if (r.promedio != null) return valorNum(r.promedio);
  return "";
}

/** ¿Sin veredicto? («Pendiente» con valor): no se revisa ni se aprueba hasta decidirlo (D02-03). */
const sinVeredicto = (f: Fila) => String(f.veredicto ?? "pendiente").toLowerCase() === "pendiente";

/** Varias réplicas escritas en la fila («1,18 1,17 1,19» o «1,18; 1,17»): se envían como réplicas (D06-14). */
const pareceReplicas = (raw: string) => /^[\d.,+-]+(?:\s*;\s*|\s+)[\d.,+-]+(?:(?:\s*;\s*|\s+)[\d.,+-]+)*$/.test(raw.trim());

/** Borrador inicial del campo de valor (con coma decimal). */
function valorBorrador(r: Fila): string {
  if (r.valorNumerico != null && r.valorNumerico !== "") return String(r.valorNumerico).replace(".", ",");
  return r.valorTexto ?? "";
}

const CAPTURABLES = ["pendiente", "capturado", "devuelto", "rechazado"];
/** Nombre de cada tipo de control de calidad (aviso de QC pendiente). */
const TIPO_QC: Record<string, string> = {
  blanco: "blanco", estandar: "estándar", curva: "curva de calibración", duplicado: "duplicado",
  mrc: "MRC", patron: "patrón de verificación", positivo: "control positivo", negativo: "control negativo",
  cualquiera: "un control de cualquier tipo",
};

/** El buscador también encuentra las OT de otros laboratorios con ensayos derivados a los suyos (D02-25). */
const FILTRO_BUSCADOR = { derivadas: 1 };

/** Vistas de la bandeja (sin OT elegida). */
const BANDEJAS: { k: string; l: string; estado: string; mios?: boolean; asignados?: boolean; derivados?: boolean; perm: string[] }[] = [
  { k: "por_revisar", l: "Por revisar", estado: "capturado", perm: ["resultado.revisar"] },
  { k: "por_aprobar", l: "Por aprobar", estado: "revisado_n1", perm: ["resultado.aprobar"] },
  { k: "devueltos", l: "Mis devueltos", estado: "devuelto,rechazado", mios: true, perm: ["resultado.crear"] },
  { k: "por_capturar", l: "Por capturar (asignados a mí)", estado: "pendiente,devuelto", asignados: true, perm: ["resultado.crear"] },
  // Ensayos que otro laboratorio derivó a los suyos por orden interna recibida (D02-25).
  { k: "derivados", l: "Derivados por capturar", estado: "pendiente,devuelto,rechazado", derivados: true, perm: ["resultado.crear"] },
];

const FILTROS_OT: { k: string; l: string; estados: string[] | null }[] = [
  { k: "todos", l: "Todos", estados: null },
  { k: "pendiente", l: "Por capturar", estados: ["pendiente"] },
  { k: "capturado", l: "Por revisar", estados: ["capturado"] },
  { k: "revisado_n1", l: "Por aprobar", estados: ["revisado_n1"] },
  { k: "devuelto", l: "Devueltos", estados: ["devuelto", "rechazado"] },
  { k: "aprobado", l: "Aprobados", estados: ["aprobado"] },
];

export default function CapturaOtPage() {
  const acceso = usePermisos();
  const yo = acceso.usuario.id;
  const tiene = (p: string) => acceso.roles.includes("SUPERADMIN") || acceso.permisos.has(p);
  /**
   * ¿Puede hacer la acción sobre ESTE ensayo? En la vista por OT lo dice la API
   * (alcance por ensayo: un derivado por orden interna lo trabaja el laboratorio
   * de destino; el responsable lo ve en solo lectura). En la bandeja, el permiso.
   */
  const PERM_ACCION = { capturar: "resultado.crear", revisar: "resultado.revisar", aprobar: "resultado.aprobar", reabrir: "resultado.reabrir" } as const;
  const puede = (f: Fila, a: keyof typeof PERM_ACCION) => tiene(PERM_ACCION[a]) && (f.puedo ? f.puedo[a] : true);

  const [ot, setOt] = useState<OtCorta | null>(null);
  const [vistaBandeja, setVistaBandeja] = useState<{ estado: string; mios: boolean; asignados: boolean; derivados: boolean } | null>(null);
  const [filas, setFilas] = useState<Fila[]>([]);
  // Destino de una orden interna: solo ve los ensayos derivados a su laboratorio, no toda la OT.
  const [vistaParcial, setVistaParcial] = useState(false);
  const [meta, setMeta] = useState<{ total: number; page: number; totalPages: number } | null>(null);
  const [page, setPage] = useState(1);
  const [filtroOt, setFiltroOt] = useState("todos");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Motivo de la corrección de un valor ya capturado (captura rápida).
  const [motivos, setMotivos] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [devolviendo, setDevolviendo] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  // B-005: «Quitar ensayo» que no aplica, con motivo.
  const [quitando, setQuitando] = useState<string | null>(null);
  const [motivoQuitar, setMotivoQuitar] = useState("");
  // Reabrir un resultado aprobado (jefatura): fila abierta y su motivo.
  const [reabriendo, setReabriendo] = useState<string | null>(null);
  const [motivoReabrir, setMotivoReabrir] = useState("");
  // B-032: «Decidir…» pide motivo (queda en la bitácora y en el informe).
  const [decidiendo, setDecidiendo] = useState<{ id: string; veredicto: string } | null>(null);
  const [motivoVeredicto, setMotivoVeredicto] = useState("");
  const [omitidos, setOmitidos] = useState<{ id: string; motivo: string }[]>([]);
  const [abierto, setAbierto] = useState<string | null>(null);
  // Resultado por réplicas con el editor de corrección abierto.
  const [corrigiendo, setCorrigiendo] = useState<string | null>(null);
  const [veredictosMuestra, setVeredictosMuestra] = useState<Record<string, string>>({});
  const [veredictoOt, setVeredictoOt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [inicial, setInicial] = useState(false);
  // Equipos del laboratorio para la captura (contrato §4.4.2), con su aptitud.
  const [equipos, setEquipos] = useState<EquipoCaptura[]>([]);
  // Formularios especializados de la OT (frente r2a): ensayos que se capturan en su propio formulario.
  const [formularios, setFormularios] = useState<{ ensayos: { id: string; formulario: { nombre: string; paso: string; ruta: string } | null }[]; formularios: { variante: string; nombre: string; paso: string; ruta: string; ensayos: number; capturados: number; cerrado: boolean }[] } | null>(null);
  useEffect(() => {
    if (!ot?.id || !tiene("resultado.ver")) { setFormularios(null); return; }
    llamar<any>("GET", `/formularios/ot/${ot.id}`).then(setFormularios).catch(() => setFormularios(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ot?.id]);
  const formDe = (f: { id: string }) => formularios?.ensayos.find((x) => x.id === f.id)?.formulario ?? null;
  useEffect(() => {
    if (!ot?.id || !tiene("resultado.crear")) { setEquipos([]); return; }
    llamar<{ equipos: EquipoCaptura[] }>("GET", `/flujo/ot/${ot.id}/equipos`).then((r) => setEquipos(r.equipos)).catch(() => setEquipos([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ot?.id]);

  // Estado inicial desde la dirección (?otId=…, ?estado=…&mios=1 o ?corregir=<resultado>).
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    const otId = u.get("otId");
    const estado = u.get("estado");
    const corregir = u.get("corregir");
    if (corregir && /^[0-9a-f-]{36}$/i.test(corregir)) {
      // Enlaces antiguos a /captura?corregir=<id>: se abre la OT del resultado con la corrección.
      llamar<any>("GET", `/resultados/${corregir}`)
        .then((r) => {
          const id = r?.otId ?? r?.muestra?.otId;
          if (!id) { setError("Ese resultado no pertenece a una OT: no se puede corregir aquí."); return; }
          setOt({ id, codigo: "" });
          setCorrigiendo(corregir);
        })
        .catch((e) => setError(e.message))
        .finally(() => setInicial(true));
      return;
    }
    if (otId) setOt({ id: otId, codigo: "" });
    else if (estado) setVistaBandeja({ estado, mios: u.get("mios") === "1", asignados: u.get("asignados") === "1", derivados: u.get("derivados") === "1" });
    setInicial(true);
  }, []);

  const cargar = useCallback(async () => {
    setError("");
    if (!ot && !vistaBandeja) { setFilas([]); setMeta(null); return; }
    setLoading(true);
    try {
      if (ot) {
        recordarOtActiva(ot.id);
        const j = await llamar<any>("GET", `/flujo/ot/${ot.id}/resultados`);
        const info = j.ot ?? { id: ot.id, codigo: ot.codigo };
        if (!ot.codigo && info.codigo) setOt((o) => (o ? { ...o, codigo: info.codigo } : o));
        const fs: Fila[] = (j.resultados ?? []).map((r: any) => normalizar(r, info));
        setFilas(fs);
        setVeredictosMuestra(Object.fromEntries((j.veredictosMuestra ?? []).map((m: any) => [m.id, m.veredicto])));
        setVeredictoOt(j.veredictoOt ?? null);
        setVistaParcial(!!j.vistaParcial);
        setMeta(null);
        setDrafts(Object.fromEntries(fs.map((f) => [f.id, valorBorrador(f)])));
        window.history.replaceState(null, "", `/captura-ot?otId=${ot.id}`);
      } else if (vistaBandeja) {
        const r = await llamar<Paginado<any>>(
          "GET",
          `/resultados/bandeja${qs({ estado: vistaBandeja.estado, mios: vistaBandeja.mios, asignados: vistaBandeja.asignados, derivados: vistaBandeja.derivados, page, limit: 50 })}`,
        );
        const fs = r.data.map((x) => normalizar(x));
        setFilas(fs);
        setMeta(r.meta);
        setDrafts(Object.fromEntries(fs.map((f) => [f.id, valorBorrador(f)])));
        window.history.replaceState(null, "", `/captura-ot${qs({ estado: vistaBandeja.estado, mios: vistaBandeja.mios, asignados: vistaBandeja.asignados, derivados: vistaBandeja.derivados })}`);
      }
    } catch (e: any) {
      setError(e.message);
      setFilas([]);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ot?.id, vistaBandeja, page]);

  useEffect(() => {
    if (inicial) cargar();
  }, [inicial, cargar]);

  /** Reemplaza una fila con la respuesta del servidor conservando lo que esta no trae. */
  const actualizarFila = (id: string, r: any) =>
    setFilas((prev) => prev.map((f) => (f.id === id ? { ...f, ...normalizarParcial(r) } : f)));

  async function guardarValor(f: Fila) {
    const raw = (drafts[f.id] ?? "").trim();
    if (!raw) { toast.error("Escriba un valor antes de guardar."); return; }
    const corrige = esCorreccion(f);
    const motivo = (motivos[f.id] ?? "").trim() || (f.reanalisis?.estado === "solicitado" ? `Re-análisis: ${f.reanalisis.motivo}`.slice(0, 1000) : "");
    if (corrige && motivo.length < 5) { toast.error("Este ensayo ya tiene un valor: indique el motivo de la corrección (mínimo 5 caracteres)."); return; }
    setOcupado(f.id);
    try {
      // El servidor decide si es número (admite «12,4») o texto («Ausente»).
      const cuerpo = pareceReplicas(raw) ? { replicasTexto: raw } : { valor: raw };
      const r = await llamar("POST", `/flujo/resultado/${f.id}/valor`, { ...cuerpo, ...(corrige ? { motivo } : {}) });
      avisarCalidad(r);
      setMotivos((m) => ({ ...m, [f.id]: "" }));
      actualizarFila(f.id, { ...r, analistaNombre: acceso.usuario.nombre });
      if (r.veredictoMuestra && f.muestraId) setVeredictosMuestra((m) => ({ ...m, [f.muestraId!]: r.veredictoMuestra }));
      setDrafts((d) => ({ ...d, [f.id]: valorBorrador(normalizar(r)) }));
      toast.ok("Valor guardado.");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  async function accion(f: Fila, que: "revisar" | "aprobar") {
    setOcupado(f.id);
    try {
      const r = await llamar("POST", `/resultados/${f.id}/${que}`);
      actualizarFila(f.id, {
        ...r,
        ...(que === "revisar" ? { revisadoPorNombre: acceso.usuario.nombre } : { aprobadoPorNombre: acceso.usuario.nombre }),
      });
      toast.ok(que === "revisar" ? "Resultado revisado." : "Resultado aprobado.");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  async function quitar(f: Fila) {
    if (motivoQuitar.trim().length < 5) { toast.error("Indique por qué se quita el ensayo (mínimo 5 caracteres)."); return; }
    setOcupado(f.id);
    try {
      await llamar("POST", `/resultados/${f.id}/quitar`, { motivo: motivoQuitar.trim() });
      setFilas((prev) => prev.filter((x) => x.id !== f.id));
      setQuitando(null);
      setMotivoQuitar("");
      toast.ok("Ensayo quitado de la OT. Queda en «Ensayos eliminados» de la planilla de cálculos, con el motivo.");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  async function devolver(f: Fila) {
    if (motivo.trim().length < 5) { toast.error("Indique el motivo de la devolución (mínimo 5 caracteres)."); return; }
    setOcupado(f.id);
    try {
      const r = await llamar("POST", `/resultados/${f.id}/devolver`, { motivo: motivo.trim() });
      actualizarFila(f.id, { ...r, revisadoPorNombre: acceso.usuario.nombre });
      setDevolviendo(null);
      setMotivo("");
      toast.ok("Resultado devuelto al analista con el motivo.");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  /**
   * Reabre un resultado aprobado: vuelve al analista como «devuelto» y se anulan
   * los documentos en firma u oficiales de la OT (se reemiten tras aprobar de nuevo).
   */
  async function reabrir(f: Fila) {
    if (motivoReabrir.trim().length < 5) { toast.error("Indique el motivo de la reapertura (mínimo 5 caracteres)."); return; }
    setOcupado(f.id);
    try {
      const r: any = await llamar("POST", `/resultados/${f.id}/reabrir`, { motivo: motivoReabrir.trim() });
      actualizarFila(f.id, { ...r, revisadoPorNombre: acceso.usuario.nombre, aprobadoPorNombre: null });
      setReabriendo(null);
      setMotivoReabrir("");
      toast.ok(["Resultado reabierto: vuelve al analista para corregirlo.", ...(r.avisos ?? [])].join(" "));
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  async function fijarVeredicto(f: Fila, v: string) {
    if (motivoVeredicto.trim().length < 5) { toast.error("Indique el motivo de la decisión (mínimo 5 caracteres)."); return; }
    setOcupado(f.id);
    try {
      const r = await llamar("POST", `/resultados/${f.id}/veredicto`, { veredicto: v, motivo: motivoVeredicto.trim() });
      actualizarFila(f.id, r);
      setDecidiendo(null);
      setMotivoVeredicto("");
      toast.ok("Veredicto registrado con su motivo: queda en la bitácora y se anota en el informe.");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  /** Re-análisis pedido por el revisor (contrato §4.2.6): bloquea revisar y aprobar hasta repetir. */
  async function pedirReanalisis(f: Fila) {
    const motivo = window.prompt(`Re-análisis de ${f.analito}${f.muestraCodigo ? ` (${f.muestraCodigo})` : ""}: ¿por qué hay que repetir la determinación? (mín. 5 caracteres)`);
    if (motivo == null) return;
    if (motivo.trim().length < 5) return toast.error("Indique el motivo del re-análisis (mínimo 5 caracteres).");
    setOcupado(f.id);
    try {
      await llamar("POST", `/calidad/resultados/${f.id}/reanalisis`, { motivo: motivo.trim() });
      toast.ok("Re-análisis pedido: el analista repite la determinación y captura el nuevo valor.");
      await cargar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  /** La jefatura descarta el re-análisis pendiente (no se repite), con motivo: el ensayo vuelve a poder revisarse. */
  async function descartarReanalisis(f: Fila) {
    const motivo = window.prompt(`Descartar el re-análisis de ${f.analito}${f.muestraCodigo ? ` (${f.muestraCodigo})` : ""}: ¿por qué no se repite la determinación? (mín. 5 caracteres)`);
    if (motivo == null) return;
    if (motivo.trim().length < 5) return toast.error("Indique el motivo del descarte (mínimo 5 caracteres).");
    setOcupado(f.id);
    try {
      await llamar("POST", `/calidad/resultados/${f.id}/reanalisis/descartar`, { motivo: motivo.trim() });
      toast.ok("Re-análisis descartado. El ensayo ya se puede revisar.");
      await cargar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  async function accionOt(que: "revisar" | "aprobar") {
    if (!ot) return;
    const n = que === "revisar" ? porRevisarAjenos : porAprobarAjenos;
    // F011: un No cumple abre un re-análisis; hasta repetir la determinación no se revisa ni se aprueba.
    const etapa = que === "revisar" ? ["capturado"] : ["revisado_n1", "capturado"];
    const conReanalisis = filas.filter((f) => etapa.includes(f.estado) && f.reanalisis?.estado === "solicitado").length;
    const avisoReanalisis = conReanalisis
      ? ` ${conReanalisis} ensayo(s) con re-análisis pendiente (un No cumple abre uno) quedan fuera: repita la determinación y capture el nuevo valor, o que la jefatura descarte el re-análisis con su motivo; después se ${que === "revisar" ? "revisan" : "aprueban"}.`
      : "";
    const ok = await confirmar({
      titulo: que === "revisar" ? `¿Revisar ${n} resultado(s) de la OT ${ot.codigo}?` : `¿Aprobar ${n} resultado(s) de la OT ${ot.codigo}?`,
      mensaje:
        (que === "revisar"
          ? "Quedan revisados con su nombre, fecha y hora. Lo revisado ya no se corrige sin devolverlo."
          : "Quedan aprobados con su nombre, fecha y hora. Lo aprobado solo se corrige reabriéndolo con motivo (anula los informes emitidos).") + avisoReanalisis,
      confirmarTexto: que === "revisar" ? "Revisar" : "Aprobar",
    });
    if (!ok) return;
    setOcupado("__ot");
    setOmitidos([]);
    try {
      const r = await llamar<{ hechos: number; omitidos: { id: string; motivo: string }[]; deOtrosLaboratorios?: number }>("POST", `/resultados/ot/${ot.id}/${que}`);
      setOmitidos(r.omitidos ?? []);
      toast.ok(`${r.hechos} resultado${r.hechos === 1 ? "" : "s"} ${que === "revisar" ? "revisado" : "aprobado"}${r.hechos === 1 ? "" : "s"}.`);
      // F011: lo que quedó fuera se explica (p. ej. el No cumple con re-análisis pendiente), no solo se cuenta.
      if (r.omitidos?.length)
        toast.error(`${r.omitidos.length} sin ${que === "revisar" ? "revisar" : "aprobar"}: ${[...new Set(r.omitidos.map((o) => o.motivo))].join(" ")}`);
      await cargar();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setOcupado(null);
    }
  }

  const conteo = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of filas) c[f.estado] = (c[f.estado] ?? 0) + 1;
    return c;
  }, [filas]);
  const veredictos = useMemo(() => {
    const c = { cumple: 0, no_cumple: 0, informativo: 0, pendiente: 0 };
    for (const f of filas) {
      const v = String(f.veredicto ?? "pendiente").toLowerCase().replace(/\s+/g, "_");
      if (v in c) (c as any)[v]++; else c.pendiente++;
    }
    return c;
  }, [filas]);

  const visibles = useMemo(() => {
    const def = FILTROS_OT.find((x) => x.k === filtroOt);
    return ot && def?.estados ? filas.filter((f) => def.estados!.includes(f.estado)) : filas;
  }, [filas, filtroOt, ot]);

  const todoAprobado = ot != null && filas.length > 0 && filas.every((f) => f.estado === "aprobado");
  const porRevisarAjenos = filas.filter((f) => f.estado === "capturado" && f.analistaId !== yo && puede(f, "revisar") && !sinVeredicto(f)).length;
  // ¿Lo revisó el usuario y la regla «revisión y aprobación por personas distintas» le impide aprobarlo?
  // La API lo dice por ensayo (respeta la configuración); en la bandeja, la regla por defecto.
  const revisadoPorMi = (f: Fila) => (f.bloqueoAprobar !== undefined ? !!f.bloqueoAprobar : f.revisadoPor === yo);
  // Revisión previa opcional en el laboratorio: lo capturado también se aprueba (sesiones oct-nov 2026).
  const enAprobacion = (f: Fila) => f.estado === "revisado_n1" || (f.estado === "capturado" && !!f.apruebaSinRevision);
  const aprobablesEnBloque = filas.filter((f) => enAprobacion(f) && puede(f, "aprobar") && !sinVeredicto(f));
  // Hay capturados que se aprueban sin revisión previa: «Aprobar todo» no es solo «lo revisado».
  const conSinRevision = aprobablesEnBloque.some((f) => f.estado === "capturado");
  const porAprobarAjenos = aprobablesEnBloque.filter((f) => f.analistaId !== yo && !revisadoPorMi(f)).length;
  // Los que «Aprobar todo» deja fuera por la segregación de funciones (D06-20).
  const omitidosCaptura = aprobablesEnBloque.filter((f) => f.analistaId === yo).length;
  const omitidosRevision = aprobablesEnBloque.filter((f) => f.analistaId !== yo && revisadoPorMi(f)).length;
  // Ensayos de otro laboratorio en esta OT (derivados por orden interna): solo lectura.
  const ajenos = ot ? filas.filter((f) => f.derivado && f.puedo && !f.puedo.capturar && !f.puedo.revisar && !f.puedo.aprobar && !f.puedo.reabrir) : [];
  // Métodos con el QC exigido aún sin aprobar en la OT (uno por método, contrato §4.2.4).
  const qcPendientes = ot
    ? [...new Map(filas.filter((f) => f.qcBloqueo && f.estado !== "aprobado").map((f) => [f.qcBloqueo!.codigo, f.qcBloqueo!])).values()]
    : [];
  // El destino de una orden interna solo recibe los ensayos que se le derivaron.
  const soloDerivados = ot != null && filas.length > 0 && filas.every((f) => f.derivado) && ajenos.length === 0;

  // Agrupación por muestra (vista por OT) o por OT + muestra (bandeja).
  const grupos = useMemo(() => {
    const g = new Map<string, { titulo: React.ReactNode; filas: Fila[] }>();
    for (const f of visibles) {
      const k = `${f.otId}|${f.muestraId}`;
      if (!g.has(k))
        g.set(k, {
          titulo: (
            <>
              {!ot && f.otId && (
                <button type="button" className="codigo" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textDecoration: "underline", marginRight: 8 }}
                  onClick={() => { setVistaBandeja(null); setOt({ id: f.otId!, codigo: f.otCodigo ?? "" }); }}>
                  {f.otCodigo}
                </button>
              )}
              <span className="codigo">{f.muestraCodigo}</span> {f.muestraNombre ?? ""}
              {ot && f.muestraId && veredictosMuestra[f.muestraId] && (
                <span className={`pill ${veredictoInfo(veredictosMuestra[f.muestraId]).pill}`} style={{ marginLeft: 8 }} title="Veredicto de la muestra: No cumple si algún ensayo no cumple; Pendiente si falta alguno">
                  Muestra: {veredictoInfo(veredictosMuestra[f.muestraId]).texto}
                </span>
              )}
            </>
          ),
          filas: [],
        });
      g.get(k)!.filas.push(f);
    }
    return [...g.values()];
  }, [visibles, ot, veredictosMuestra]);

  const bandejasVisibles = BANDEJAS.filter((b) => b.perm.some(tiene));

  return (
    <div>
      <h1 className="page">Captura y revisión por OT</h1>
      <p className="subtitle">
        Elija una orden de trabajo para capturar sus ensayos, o abra una bandeja para ver lo que espera su revisión,
        su aprobación o su corrección. Se admite coma decimal (12,4). Quien captura un resultado no puede revisarlo ni aprobarlo.
      </p>
      {error && <div className="alert warn">{error}</div>}

      <div className="card">
        <div className="form-grid cols-2">
          {/* derivadas: también encuentra la OT de origen de las órdenes internas derivadas a su laboratorio (D02-25). */}
          <BuscadorOt valor={ot} filtros={FILTRO_BUSCADOR} onCambio={(o) => { setOt(o); setVistaBandeja(o ? null : vistaBandeja); setFiltroOt("todos"); setOmitidos([]); }} />
          <div className="field">
            <label>Bandejas</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {bandejasVisibles.map((b) => {
                const activa = !ot && vistaBandeja?.estado === b.estado && !!vistaBandeja?.mios === !!b.mios && !!vistaBandeja?.asignados === !!b.asignados
                  && !!vistaBandeja?.derivados === !!b.derivados;
                return (
                  <button key={b.k} className={`btn sm ${activa ? "primary" : "outline"}`}
                    onClick={() => { setOt(null); setPage(1); setVistaBandeja({ estado: b.estado, mios: !!b.mios, asignados: !!b.asignados, derivados: !!b.derivados }); }}>
                    {b.l}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {ot && formularios && formularios.formularios.length > 0 && (
        <div className="card" style={{ borderLeft: "4px solid var(--accent)" }}>
          <h2 style={{ fontSize: 13.5 }}>Formularios especializados de esta OT</h2>
          <p className="subtitle" style={{ margin: "0 0 8px" }}>
            Estos ensayos se registran en su formulario (dato primario por disparo, vehículo, inspección o lectura); su veredicto pasa aquí y sigue la revisión y la aprobación de siempre.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {formularios.formularios.map((x) => (
              <Link key={x.variante} href={x.ruta as any} className="btn primary sm">
                {x.nombre} · {x.capturados}/{x.ensayos} ensayos{x.cerrado ? " ✓" : ""} →
              </Link>
            ))}
          </div>
        </div>
      )}

      {ot && qcPendientes.length > 0 && (
        <div className="alert warn" role="alert" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ flex: 1, minWidth: 260 }}>
            <b>Control de calidad pendiente.</b> No se pueden capturar, revisar ni aprobar los resultados de{" "}
            {qcPendientes.map((q) => `${q.codigo} · ${q.nombre} (falta: ${q.faltan.map((t) => TIPO_QC[t] ?? t).join(", ")})`).join("; ")}{" "}
            hasta que su control de calidad esté registrado y aprobado por otra persona en esta OT.
          </span>
          <Link href={`/qc?otId=${ot.id}` as any} className="btn primary sm">Registrar control de calidad →</Link>
        </div>
      )}

      {ot && filas.length > 0 && (
        <>
          <div className="kpis">
            <div className="kpi k-blue"><div className="lab">Ensayos</div><div className="val">{filas.length}</div></div>
            <div className="kpi"><div className="lab">Por capturar</div><div className="val">{conteo.pendiente ?? 0}</div></div>
            <div className="kpi k-amber"><div className="lab">Por revisar / devueltos</div><div className="val">{(conteo.capturado ?? 0)} / {(conteo.devuelto ?? 0) + (conteo.rechazado ?? 0)}</div></div>
            <div className="kpi k-violet"><div className="lab">Por aprobar</div><div className="val">{conteo.revisado_n1 ?? 0}</div></div>
            <div className="kpi k-green"><div className="lab">Aprobados</div><div className="val">{conteo.aprobado ?? 0}</div></div>
            <div className="kpi k-red"><div className="lab">No cumple</div><div className="val">{veredictos.no_cumple}</div></div>
            {veredictoOt && (
              <div className={`kpi ${veredictoOt === "cumple" ? "k-green" : veredictoOt === "no_cumple" ? "k-red" : "k-amber"}`}>
                <div className="lab">Veredicto de la OT</div><div className="val" style={{ fontSize: 17 }}>{veredictoInfo(veredictoOt).texto}</div>
              </div>
            )}
          </div>

          <div className="card">
            <div className="toolbar" style={{ margin: 0 }}>
              {FILTROS_OT.map((x) => (
                <button key={x.k} className={`btn sm ${filtroOt === x.k ? "primary" : "outline"}`} onClick={() => setFiltroOt(x.k)}>{x.l}</button>
              ))}
              <div className="spacer" />
              {tiene("resultado.revisar") && (
                <button className="btn sm" disabled={!porRevisarAjenos || ocupado === "__ot"} onClick={() => accionOt("revisar")}
                  title="Revisa todos los resultados capturados de la OT, salvo los que capturó usted">
                  Revisar todo lo capturado ({porRevisarAjenos})
                </button>
              )}
              {tiene("resultado.aprobar") && (
                <button className="btn success sm" disabled={!porAprobarAjenos || ocupado === "__ot"} onClick={() => accionOt("aprobar")}
                  aria-describedby={omitidosCaptura + omitidosRevision ? "aprobar-todo-omitidos" : undefined}
                  title={
                    (conSinRevision
                      ? "Aprueba todos los resultados revisados de la OT y los capturados de los laboratorios con revisión previa opcional, "
                      : "Aprueba todos los resultados revisados de la OT, ") +
                    "salvo los que capturó usted y los que revisó usted: la revisión y la aprobación las hacen personas distintas."
                  }>
                  {conSinRevision ? "Aprobar todo" : "Aprobar todo lo revisado"} ({porAprobarAjenos})
                </button>
              )}
              <Link href={`/ot/${ot.id}/calculos` as any} className="btn outline sm" title="Lecturas, fórmula aplicada, factor e historial de cambios de cada ensayo (solo lectura, exportable)">
                Planilla de cálculos
              </Link>
              {/* Captura masiva: planilla Excel con la identificación protegida, vista previa y grabado con las mismas reglas. */}
              {tiene("resultado.crear") && (
                <PlanillaExcel
                  que="resultados"
                  rutaDescarga={`/planillas-captura/resultados-ot/${ot.id}/descargar`}
                  rutaVistaPrevia={`/planillas-captura/resultados-ot/${ot.id}/vista-previa`}
                  rutaAplicar={`/planillas-captura/resultados-ot/${ot.id}/aplicar`}
                  conAvisos
                  onAplicado={() => cargar()}
                />
              )}
              {/* Emitir lo hace quien tiene certificado.emitir (no el analista). */}
              {tiene("certificado.emitir") && (
                <Link href={`/informes?otId=${ot.id}` as any} className={`btn sm ${todoAprobado ? "primary" : "outline"}`}
                  aria-label={`Emitir informe de la OT ${ot.codigo}`.trim()}
                  title={todoAprobado ? "Todos los resultados están aprobados" : "Aún hay resultados sin aprobar"}>
                  Emitir informe
                </Link>
              )}
            </div>
            {tiene("resultado.aprobar") && omitidosCaptura + omitidosRevision > 0 && (
              <p id="aprobar-todo-omitidos" className="subtitle" style={{ margin: "8px 0 0" }}>
                «Aprobar todo» deja fuera {textoOmitidos(omitidosCaptura, omitidosRevision)}: la revisión y la aprobación
                las hacen personas distintas, así que debe aprobarlos otra persona con permiso de aprobación.
              </p>
            )}
            {omitidos.length > 0 && (
              <div className="alert info" style={{ marginTop: 8 }}>
                {omitidos.length} resultado(s) no se procesaron: {[...new Set(omitidos.map((o) => o.motivo))].join(" ")}
              </div>
            )}
            {todoAprobado && (
              <div className="alert success" style={{ marginTop: 8 }}>
                {vistaParcial
                  ? `Todos los ensayos de la OT ${ot.codigo} derivados a su laboratorio están aprobados (el resto de la OT lo ve su laboratorio responsable).`
                  : `Todos los resultados de la OT ${ot.codigo} están aprobados.`}
              </div>
            )}
            {ajenos.length > 0 && (
              <div className="alert info" style={{ marginTop: 8 }}>
                {ajenos.length} ensayo(s) se derivaron a {[...new Set(ajenos.map((f) => f.laboratorio).filter(Boolean))].join(", ")} por orden interna:
                los capturan, revisan y aprueban en ese laboratorio. Usted los ve en solo lectura.
              </div>
            )}
            {soloDerivados && (
              <div className="alert info" style={{ marginTop: 8 }}>
                Usted ve solo los ensayos que las órdenes internas de esta OT derivaron a su laboratorio
                ({[...new Set(filas.map((f) => f.ordenInterna?.numero).filter(Boolean))].join(", ")}). Se capturan, revisan y aprueban mientras la
                orden está recibida; después se cierra en «Órdenes internas» y los resultados vuelven al laboratorio solicitante.
              </div>
            )}
          </div>
        </>
      )}

      {(ot || vistaBandeja) && (
        <div className="card">
          <h2>
            {ot ? "Ensayos de la OT" : `Bandeja · ${BANDEJAS.find((b) => b.estado === vistaBandeja?.estado && !!b.derivados === !!vistaBandeja?.derivados)?.l ?? vistaBandeja?.estado}`}
            {meta && <span className="right">{meta.total} resultado(s)</span>}
          </h2>
          {loading ? (
            <p className="subtitle">Cargando resultados…</p>
          ) : visibles.length === 0 ? (
            <p className="subtitle">
              {ot
                ? filas.length === 0
                  ? "Esta OT no tiene ensayos generados. Se generan al registrar sus muestras con los métodos del panel (Registro de OT)."
                  : "No hay resultados con este filtro."
                : vistaBandeja?.derivados
                  ? "No hay ensayos derivados por capturar: las órdenes internas recibidas por su laboratorio ya tienen sus valores. Las que aún no recibe están en «Órdenes internas»."
                  : "No hay resultados en esta bandeja."}
            </p>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th>Ensayo</th>
                  <th>Límite</th>
                  <th style={{ width: 210 }}>Valor</th>
                  <th>Veredicto</th>
                  <th>Estado</th>
                  <th>Trazabilidad</th>
                  <th style={{ width: 200 }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {grupos.map((g, gi) => (
                  <Fragment key={gi}>
                    <tr><td colSpan={7} style={{ background: "#f6f9fc", fontWeight: 600 }}>{g.titulo}</td></tr>
                    {g.filas.map((f) => {
                      const vd = veredictoInfo(f.veredicto);
                      const est = ESTADO_RESULTADO[f.estado] ?? { texto: f.estado, pill: "gray" };
                      const propio = !!yo && f.analistaId === yo;
                      // Sin el QC del método aprobado en la OT no se captura (contrato §4.2.4): se avisa en la celda.
                      const qcPendiente = !!f.qcBloqueo && CAPTURABLES.includes(f.estado) && puede(f, "capturar");
                      const capturable = CAPTURABLES.includes(f.estado) && puede(f, "capturar") && !f.qcBloqueo;
                      const lectura = !!f.puedo && !f.puedo.capturar && !f.puedo.revisar && !f.puedo.aprobar && !f.puedo.reabrir;
                      const busy = ocupado === f.id;
                      return (
                        <Fragment key={f.id}>
                          <tr>
                            <td>
                              {f.analito}
                              {f.metodo && <div style={{ fontSize: 11, color: "var(--muted)" }}>{f.metodo}</div>}
                              {ot && (f.acreditacion || f.laboratorioAcreditado || f.poe.length > 0) && (
                                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }}>
                                  {f.acreditacion && <span className="pill green" title={`Método en el alcance acreditado ${f.acreditacion.organismo} ${f.acreditacion.numero} (NCh-ISO/IEC 17025)`}>Acreditado {f.acreditacion.numero}</span>}
                                  {!f.acreditacion && f.laboratorioAcreditado && (
                                    <span className="pill gray" title="El laboratorio tiene una acreditación vigente, pero este método no está en su alcance (NCh-ISO/IEC 17025)">No acreditado</span>
                                  )}
                                  {f.poe.map((p) => (
                                    <button key={p.documentoId} type="button" className="pill teal" style={{ border: 0, cursor: "pointer" }} title={`Descargar el POE ${p.codigo} · ${p.titulo}`}
                                      onClick={() => descargarAdjunto(`/documentos/archivos/${p.documentoId}/descargar`, p.archivo || p.codigo).catch((e) => setError(e.message))}>
                                      POE {p.codigo}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {f.asignadoNombre && <div style={{ fontSize: 11, color: "var(--muted)" }}>Asignado a {f.asignadoNombre}</div>}
                              {f.derivado && (
                                <div style={{ marginTop: 2 }}>
                                  <span className="pill teal" title={`Derivado por la orden interna ${f.ordenInterna?.numero ?? ""} (${f.ordenInterna?.estado ?? ""})`}>
                                    {f.laboratorio ?? "Otro laboratorio"} · {f.ordenInterna?.numero ?? "orden interna"}
                                  </span>
                                  {lectura && <span className="pill gray" style={{ marginLeft: 4 }}>solo lectura</span>}
                                </div>
                              )}
                            </td>
                            <td>
                              <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{limiteTexto(f)}{f.unidad ? ` ${f.unidad}` : ""}</span>
                              {f.requisito && <div style={{ fontSize: 11, color: "var(--muted)" }}>{f.requisito}</div>}
                              {f.tipoDato === "atributo" && <div><span className="pill gray">atributo</span></div>}
                              {textoFactor(f.factorOperacion, f.factorValor) && (
                                <div><span className={`pill ${f.factorOrigen === "orden" ? "amber" : "gray"}`} title={f.factorOrigen === "orden" ? `Factor ajustado en la OT${f.factorMotivo ? `: ${f.factorMotivo}` : ""}` : "Factor del método"}>
                                  factor {textoFactor(f.factorOperacion, f.factorValor)}
                                </span></div>
                              )}
                              {f.especOrigen === "et" && (
                                <div><span className="pill teal" title="Requisito de la especificación técnica del cliente elegida para la OT o la muestra">{f.especFuente ?? "E.T. del cliente"}</span></div>
                              )}
                              {f.condicion2 && <div style={{ fontSize: 11, color: "var(--muted)" }}>con {f.condicion2.etiqueta}{f.condicion2.inf != null ? ` ≥ ${String(f.condicion2.inf).replace(".", ",")}` : ""}{f.condicion2.sup != null ? ` ≤ ${String(f.condicion2.sup).replace(".", ",")}` : ""}{f.condicion2.unidad ? ` ${f.condicion2.unidad}` : ""}</div>}
                              {f.planClases && <div style={{ fontSize: 11, color: "var(--muted)" }}>plan n {f.planClases.n} · c {f.planClases.c} · m {String(f.planClases.m).replace(".", ",")}{f.planClases.M != null ? ` · M ${String(f.planClases.M).replace(".", ",")}` : ""}</div>}
                              {f.especOrigen === "orden" && (
                                <div><span className="pill amber" title={`Especificación de la orden${f.especEditadaPorNombre ? ` · ${f.especEditadaPorNombre}` : ""}${f.especEditadaAt ? ` · ${fechaHora(f.especEditadaAt)}` : ""}. Catálogo: ${limiteTexto({ ...f, limiteInf: f.especCatalogo?.limiteInf ?? null, nominal: f.especCatalogo?.nominal ?? null, limiteSup: f.especCatalogo?.limiteSup ?? null } as Fila)}`}>de la orden</span></div>
                              )}
                              {ot && !f.porReplicas && (
                                <button type="button" className="btn outline sm" style={{ marginTop: 4, padding: "1px 6px", fontSize: 11 }}
                                  onClick={() => setAbierto(abierto === f.id ? null : f.id)}>
                                  {abierto === f.id ? "Cerrar" : "Especificación…"}
                                </button>
                              )}
                            </td>
                            <td>
                              {qcPendiente && (
                                <div style={{ marginBottom: 4 }}>
                                  <span className="pill amber" title={f.qcBloqueo!.mensaje}>QC pendiente</span>
                                  <div style={{ fontSize: 11, color: "var(--muted)", maxWidth: 240 }}>
                                    No se puede capturar: falta el control de calidad aprobado del método.{" "}
                                    <Link href={`/qc?otId=${f.otId ?? ot?.id ?? ""}` as any}>Registrar control →</Link>
                                  </div>
                                </div>
                              )}
                              {formDe(f) ? (
                                <div>
                                  {valorTexto(f) && <div style={{ fontFamily: "'JetBrains Mono', monospace" }}>{valorTexto(f)}</div>}
                                  <Link href={formDe(f)!.ruta as any} className={`btn sm ${capturable ? "" : "outline"}`} title={`${formDe(f)!.nombre} (${formDe(f)!.paso})`}>
                                    {capturable ? `Capturar en «${formDe(f)!.nombre}» →` : `Ver «${formDe(f)!.nombre}»`}
                                  </Link>
                                </div>
                              ) : capturable && !capturaRapida(f) && !f.porReplicas ? (
                                <div>
                                  {valorTexto(f) && <div style={{ fontFamily: "'JetBrains Mono', monospace" }}>{valorTexto(f)}</div>}
                                  {ot ? (
                                    <button className="btn sm" onClick={() => setAbierto(abierto === f.id ? null : f.id)}>
                                      {abierto === f.id ? "Cerrar" : f.tipoDato === "atributo" ? "Cumple / No cumple…" : f.nCampos > 0 ? "Capturar lecturas…" : "Capturar con equipo…"}
                                    </button>
                                  ) : (
                                    <button className="btn sm" onClick={() => { setVistaBandeja(null); setOt({ id: f.otId!, codigo: f.otCodigo ?? "" }); }}>Abrir en la OT</button>
                                  )}
                                </div>
                              ) : capturable && !f.porReplicas ? (
                                <>
                                <div style={{ display: "flex", gap: 6 }}>
                                  <input
                                    value={drafts[f.id] ?? ""}
                                    onChange={(e) => setDrafts((d) => ({ ...d, [f.id]: e.target.value }))}
                                    onKeyDown={(e) => { if (e.key === "Enter") guardarValor(f); }}
                                    placeholder="valor"
                                    aria-label={`Valor de ${f.analito}`}
                                    style={{ fontFamily: "'JetBrains Mono', monospace", width: "100%" }}
                                    disabled={busy}
                                  />
                                  <button className="btn sm" onClick={() => guardarValor(f)} disabled={busy}>{busy ? "…" : "Guardar"}</button>
                                </div>
                                {esCorreccion(f) && (drafts[f.id] ?? "").trim() !== valorBorrador(f) && (
                                  <input
                                    value={motivos[f.id] ?? ""}
                                    onChange={(e) => setMotivos((m) => ({ ...m, [f.id]: e.target.value }))}
                                    placeholder="Motivo de la corrección *"
                                    aria-label={`Motivo de la corrección de ${f.analito}`}
                                    maxLength={1000}
                                    style={{ width: "100%", marginTop: 4, fontSize: 12 }}
                                    disabled={busy}
                                  />
                                )}
                                </>
                              ) : (
                                <span style={{ fontFamily: "'JetBrains Mono', monospace" }} title={f.replicas.length ? `Réplicas: ${f.replicas.map((x) => num(x, 4)).join("; ")}` : undefined}>
                                  {valorTexto(f) || "—"}
                                  {f.porReplicas && f.replicas.length > 0 && <small style={{ color: "var(--muted)" }}> ({f.replicas.length} réplicas)</small>}
                                </span>
                              )}
                              {capturable && f.porReplicas && tiene("resultado.crear") && (
                                <div>
                                  {ot ? (
                                    <button type="button" className="btn sm" style={{ marginTop: 4 }} aria-expanded={corrigiendo === f.id}
                                      onClick={() => setCorrigiendo(corrigiendo === f.id ? null : f.id)}>
                                      {corrigiendo === f.id ? "Cerrar" : "Corregir réplicas…"}
                                    </button>
                                  ) : (
                                    <button type="button" className="btn sm" style={{ marginTop: 4 }}
                                      onClick={() => { setVistaBandeja(null); setOt({ id: f.otId!, codigo: f.otCodigo ?? "" }); setCorrigiendo(f.id); }}>
                                      Corregir en la OT
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                            <td>
                              <span className={`pill ${vd.pill}`}>{vd.texto}</span>
                              {f.advertencia && f.veredicto === "cumple" && (
                                <div><span className="pill amber" title={f.advertenciaMotivo ?? "Cumple, cerca de un límite"}>⚠ advertencia</span></div>
                              )}
                              {f.reanalisis?.estado === "solicitado" && (
                                <div style={{ marginTop: 2 }}>
                                  <span className="pill red" title={f.reanalisis.motivo}>Re-análisis pendiente</span>
                                  <div style={{ fontSize: 11, color: "var(--muted)", maxWidth: 220 }}>{f.reanalisis.motivo} Repita la determinación y capture el nuevo valor.</div>
                                  {puede(f, "aprobar") && (
                                    <button className="btn outline sm" style={{ marginTop: 2 }} disabled={busy}
                                      title="No repetir la determinación: descartar el re-análisis con su motivo (queda en la auditoría)"
                                      onClick={() => descartarReanalisis(f)}>Descartar re-análisis…</button>
                                  )}
                                </div>
                              )}
                              {f.reanalisis?.estado === "realizado" && <div><span className="pill gray" title={f.reanalisis.motivo}>re-analizado</span></div>}
                              {((f.estado === "capturado" && puede(f, "revisar")) || (f.estado === "revisado_n1" && puede(f, "aprobar"))) && !propio && sinVeredicto(f) && (valorTexto(f) !== "") && (
                                <select aria-label="Veredicto del revisor" value={decidiendo?.id === f.id ? decidiendo.veredicto : ""} style={{ marginTop: 4, display: "block" }} disabled={busy}
                                  onChange={(e) => { setDecidiendo(e.target.value ? { id: f.id, veredicto: e.target.value } : null); setMotivoVeredicto(""); }}>
                                  <option value="">Decidir…</option>
                                  <option value="cumple">Cumple</option>
                                  <option value="no_cumple">No cumple</option>
                                  <option value="informativo">Informativo</option>
                                </select>
                              )}
                            </td>
                            <td><span className={`pill ${est.pill}`}>{est.texto}</span></td>
                            <td style={{ fontSize: 11.5, color: "var(--muted)", lineHeight: 1.45 }}>
                              {f.analistaNombre ? <div>Capturó <b style={{ color: "var(--ink)" }}>{f.analistaNombre}</b>{f.fecha && f.estado !== "pendiente" ? ` · ${fechaHora(f.fecha)}` : ""}</div> : null}
                              {f.revisadoPorNombre && f.revisadoAt ? (
                                <div>{f.estado === "devuelto" ? "Devolvió" : "Revisó"} <b style={{ color: "var(--ink)" }}>{f.revisadoPorNombre}</b> · {fechaHora(f.revisadoAt)}</div>
                              ) : null}
                              {f.aprobadoPorNombre && f.aprobadoAt ? <div>Aprobó <b style={{ color: "var(--ink)" }}>{f.aprobadoPorNombre}</b> · {fechaHora(f.aprobadoAt)}</div> : null}
                              {f.observacion && <div>Observación: {f.observacion}</div>}
                              {f.motivoDevolucion && ["devuelto", "rechazado"].includes(f.estado) && (
                                <div style={{ color: "#7a4b00" }}>Motivo: {f.motivoDevolucion}</div>
                              )}
                              {!f.analistaNombre && f.estado === "pendiente" ? "—" : null}
                            </td>
                            <td>
                              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                                {puede(f, "revisar") && f.estado === "capturado" && (
                                  <button className="btn sm" disabled={busy || propio || sinVeredicto(f) || f.reanalisis?.estado === "solicitado" || !!f.qcBloqueo} onClick={() => accion(f, "revisar")}
                                    title={propio ? "Lo capturó usted: debe revisarlo otra persona" : f.qcBloqueo ? f.qcBloqueo.mensaje : sinVeredicto(f) ? "Sin veredicto: decídalo con «Decidir…» antes de revisar, o devuélvalo" : "Marcar como revisado"}>Revisar</button>
                                )}
                                {puede(f, "aprobar") && enAprobacion(f) && (
                                  <button className="btn success sm" disabled={busy || propio || revisadoPorMi(f) || sinVeredicto(f) || f.reanalisis?.estado === "solicitado" || !!f.qcBloqueo} onClick={() => accion(f, "aprobar")}
                                    title={propio ? "Lo capturó usted: debe aprobarlo otra persona" : f.qcBloqueo ? f.qcBloqueo.mensaje : revisadoPorMi(f) ? f.bloqueoAprobar ?? "Lo revisó usted: la aprobación la hace otra persona" : sinVeredicto(f) ? "Sin veredicto: decídalo con «Decidir…» antes de aprobar" : "Aprobar el resultado"}>Aprobar</button>
                                )}
                                {puede(f, "revisar") && ["capturado", "revisado_n1"].includes(f.estado) && (
                                  <button className="btn outline sm" disabled={busy} onClick={() => { setDevolviendo(devolviendo === f.id ? null : f.id); setMotivo(""); }}>Devolver</button>
                                )}
                                {puede(f, "revisar") && ["capturado", "revisado_n1"].includes(f.estado) && f.reanalisis?.estado !== "solicitado" && (
                                  <button className="btn outline sm" disabled={busy} title="Pedir que se repita la determinación (re-análisis): no se revisa ni se aprueba hasta repetirla"
                                    onClick={() => pedirReanalisis(f)}>Re-análisis</button>
                                )}
                                {puede(f, "aprobar") && !["aprobado", "no_ejecutado"].includes(f.estado) && (
                                  <button className="btn ghost-danger sm" disabled={busy} title="Quitar un ensayo que no aplica a esta muestra (con motivo)"
                                    onClick={() => { setQuitando(quitando === f.id ? null : f.id); setMotivoQuitar(""); }}>Quitar</button>
                                )}
                                {puede(f, "reabrir") && f.estado === "aprobado" && (
                                  <button className="btn outline sm" disabled={busy} title="Corregir un resultado ya aprobado (anula el informe en firma u oficial)"
                                    onClick={() => { setReabriendo(reabriendo === f.id ? null : f.id); setMotivoReabrir(""); }}>Reabrir</button>
                                )}
                                {/* EP-01/03 4.2, EP-05 6.2 (frente r4d) y Químico R5: la acción abre el registro de TRABAJO no conforme
                                    (IDIC-PG12) con la OT y el ensayo precargados. No es el veredicto del resultado (Cumple / No cumple). */}
                                {tiene("nc.crear") && (f.otId ?? ot?.id) && ["capturado", "revisado_n1", "aprobado", "devuelto"].includes(f.estado) && (
                                  <Link className="btn outline sm"
                                    title="Abre el registro de trabajo no conforme (IDIC-PG12) con este ensayo: un desvío en la ejecución del trabajo. No cambia el veredicto del resultado (Cumple / No cumple)."
                                    href={`/no-conformidades?nueva=1&clase=TNC&otId=${f.otId ?? ot?.id}&resultadoId=${f.id}&titulo=${encodeURIComponent(`TNC · ${f.analito ?? "ensayo"}`)}` as any}>
                                    Trabajo no conforme (PG-12)
                                  </Link>
                                )}
                              </div>
                            </td>
                          </tr>
                          {abierto === f.id && ot && (
                            <tr>
                              <td colSpan={7} style={{ background: "#f8fbfc" }}>
                                <EditorEnsayo
                                  key={`${f.id}-${f.especEditadaAt ?? ""}-${f.fecha ?? ""}-${f.estado}`}
                                  e={f}
                                  puedeCapturar={puede(f, "capturar") && CAPTURABLES.includes(f.estado)}
                                  esJefatura={tiene("resultado.aprobar")}
                                  puedeFactor={tiene("resultado.factor")}
                                  equipos={equiposDelEnsayo(equipos, f.laboratorioId)}
                                  onGuardado={() => cargar()}
                                />
                              </td>
                            </tr>
                          )}
                          {corrigiendo === f.id && ot && f.porReplicas && capturable && tiene("resultado.crear") && (
                            <tr>
                              <td colSpan={7} style={{ background: "#f8fbfc" }}>
                                <EditorReplicas
                                  r={f}
                                  equipos={equiposDelEnsayo(equipos, f.laboratorioId)}
                                  onCerrar={() => setCorrigiendo(null)}
                                  onGuardado={() => { setCorrigiendo(null); cargar(); }}
                                />
                              </td>
                            </tr>
                          )}
                          {decidiendo?.id === f.id && (
                            <tr>
                              <td colSpan={7} style={{ background: "#f5f9ff" }}>
                                <p style={{ margin: "0 0 6px", fontSize: 12 }}>
                                  El sistema no pudo decidir el veredicto. Su decisión (<b>{decidiendo.veredicto === "cumple" ? "Cumple" : decidiendo.veredicto === "no_cumple" ? "No cumple" : "Informativo"}</b>)
                                  queda en la bitácora del resultado y el informe la anota como «Veredicto decidido por el revisor».
                                </p>
                                <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                                  <div className="field" style={{ flex: 1, minWidth: 260 }}>
                                    <label htmlFor={`mv-${f.id}`}>Motivo de la decisión <span className="req">*</span></label>
                                    <input id={`mv-${f.id}`} value={motivoVeredicto} onChange={(e) => setMotivoVeredicto(e.target.value)} maxLength={500} autoFocus
                                      placeholder="Por qué se decide así (p. ej. límite de detección sobre el máximo)" />
                                  </div>
                                  <button className="btn outline sm" onClick={() => { setDecidiendo(null); setMotivoVeredicto(""); }}>Cancelar</button>
                                  <button className="btn sm" disabled={busy || motivoVeredicto.trim().length < 5} onClick={() => fijarVeredicto(f, decidiendo.veredicto)}>Registrar veredicto</button>
                                </div>
                              </td>
                            </tr>
                          )}
                          {reabriendo === f.id && (
                            <tr>
                              <td colSpan={7} style={{ background: "#fff5f5" }}>
                                <p style={{ margin: "0 0 6px", fontSize: 12 }}>
                                  El resultado volverá al analista para corregirlo y repetir revisión y aprobación. Los informes de esta OT
                                  que estén <b>en firma u oficiales se anularán</b>: después de aprobar de nuevo, reemítalos (nueva versión).
                                </p>
                                <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                                  <div className="field" style={{ flex: 1, minWidth: 260 }}>
                                    <label>Motivo de la reapertura <span className="req">*</span></label>
                                    <input value={motivoReabrir} onChange={(e) => setMotivoReabrir(e.target.value)} maxLength={1000} autoFocus
                                      placeholder="Qué valor está mal y por qué" />
                                  </div>
                                  <button className="btn outline sm" onClick={() => setReabriendo(null)}>Cancelar</button>
                                  <button className="btn danger sm" disabled={busy} onClick={() => reabrir(f)}>Reabrir resultado</button>
                                </div>
                              </td>
                            </tr>
                          )}
                          {quitando === f.id && (
                            <tr>
                              <td colSpan={7} style={{ background: "#fff5f5" }}>
                                <p style={{ margin: "0 0 6px", fontSize: 12 }}>
                                  El ensayo <b>{f.analito ?? "—"}</b> sale de la OT: no se capturará, no se aprobará ni irá al informe. Queda en
                                  «Ensayos eliminados» de la planilla de cálculos y en el historial, con lo que tenía y el motivo.
                                </p>
                                <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                                  <div className="field" style={{ flex: 1, minWidth: 260 }}>
                                    <label htmlFor={`quitar-${f.id}`}>Motivo <span className="req">*</span></label>
                                    <input id={`quitar-${f.id}`} value={motivoQuitar} onChange={(e) => setMotivoQuitar(e.target.value)} maxLength={1000} autoFocus
                                      placeholder="Por qué no aplica (p. ej. analito de otra matriz)" />
                                  </div>
                                  <button className="btn outline sm" onClick={() => setQuitando(null)}>Cancelar</button>
                                  <button className="btn danger sm" disabled={busy} onClick={() => quitar(f)}>Quitar ensayo</button>
                                </div>
                              </td>
                            </tr>
                          )}
                          {devolviendo === f.id && (
                            <tr>
                              <td colSpan={7} style={{ background: "#fffaf0" }}>
                                <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                                  <div className="field" style={{ flex: 1, minWidth: 260 }}>
                                    <label>Motivo de la devolución <span className="req">*</span></label>
                                    <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={1000} autoFocus
                                      placeholder="Qué debe corregir el analista" />
                                  </div>
                                  <button className="btn outline sm" onClick={() => setDevolviendo(null)}>Cancelar</button>
                                  <button className="btn sm" style={{ background: "var(--amber, #c98a00)", color: "#fff" }} disabled={busy} onClick={() => devolver(f)}>Devolver al analista</button>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
          {meta && meta.totalPages > 1 && (
            <div className="toolbar" style={{ marginTop: 8 }}>
              <div className="spacer" />
              <button className="btn outline sm" disabled={meta.page <= 1} onClick={() => setPage((n) => n - 1)}>← Anterior</button>
              <span style={{ fontSize: 12 }}>Página {meta.page} de {meta.totalPages}</span>
              <button className="btn outline sm" disabled={meta.page >= meta.totalPages} onClick={() => setPage((n) => n + 1)}>Siguiente →</button>
            </div>
          )}
        </div>
      )}

      {!ot && !vistaBandeja && (
        <div className="card">
          <p className="subtitle" style={{ margin: 0 }}>
            Busque una orden de trabajo arriba o abra una bandeja. Para ver solo las OT asignadas a usted use{" "}
            <Link href={"/ot?mias=1&estado=abiertas" as any} style={{ color: "var(--accent)" }}>Mis OT</Link>.
          </p>
        </div>
      )}
    </div>
  );
}

/** Solo los campos que devuelve el servidor tras una acción (sin pisar muestra/analito). */
function normalizarParcial(r: any): Partial<Fila> {
  const out: Partial<Fila> = {};
  const campos: (keyof Fila)[] = [
    "estado", "veredicto", "valorNumerico", "valorTexto", "resultadoFinal", "promedio", "fecha",
    "analistaId", "revisadoAt", "aprobadoAt", "motivoDevolucion", "avisosAceptacion",
  ];
  for (const c of campos) if (r[c] !== undefined) (out as any)[c] = r[c];
  for (const c of ["analistaNombre", "revisadoPorNombre", "aprobadoPorNombre", "advertencia", "advertenciaMotivo"] as (keyof Fila)[]) if (r[c] !== undefined) (out as any)[c] = r[c];
  // La captura devuelve el re-análisis como texto: «solicitado» (abierto ahora) o «realizado» (esta captura lo cerró).
  if (r.reanalisis === "solicitado") out.reanalisis = { id: "", motivo: r.veredicto === "no_cumple" ? "Resultado No cumple: se repite la determinación." : `Advertencia: ${r.advertenciaMotivo ?? ""}`, origen: "automatico", estado: "solicitado" };
  else if (r.reanalisis === "realizado") out.reanalisis = { id: "", motivo: "Determinación repetida.", origen: "automatico", estado: "realizado" };
  else if (r.reanalisis && typeof r.reanalisis === "object") out.reanalisis = r.reanalisis;
  return out;
}
