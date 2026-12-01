/**
 * Reportes de gestión (EP-00 9.4, BL-174, frente r4c) · reglas PURAS de
 * agregación, probadas en gestion.spec.ts. Las filas vienen de SQL ya
 * acotado al alcance (reportes-gestion.controller.ts).
 */
import type { Hoja } from "../common/xlsx-escritura";

/** Nombre legible del estado de la OT (para la tabla y el Excel). */
export const ESTADO_OT: Record<string, string> = {
  recepcionada: "Recepcionada",
  recibida: "Recibida",
  en_analisis: "En análisis",
  validacion: "En validación",
  finalizada: "Finalizada",
  informada: "Informada",
  cerrada: "Cerrada",
  anulada: "Anulada",
};
export const textoEstadoOt = (e: string) => ESTADO_OT[e] ?? (e.charAt(0).toUpperCase() + e.slice(1)).replace(/_/g, " ");

const r1 = (x: number | null) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const pct = (a: number, b: number) => (b > 0 ? r1((a / b) * 100) : null);

export interface FilaPlazo {
  laboratorio: string;
  cerrada: boolean;
  /** Días de ciclo (recepción → cierre); null si falta una fecha. */
  dias: number | null;
  /** true dentro de plazo, false fuera, null sin fecha de compromiso. */
  dentro: boolean | null;
  vencidaAbierta: boolean;
  diasAtraso: number | null;
}

export interface PlazoLaboratorio {
  laboratorio: string;
  cerradas: number;
  conCompromiso: number;
  dentro: number;
  fuera: number;
  pctDentro: number | null;
  cicloPromedio: number | null;
  atrasoPromedio: number | null;
  vencidasAbiertas: number;
}

/** Cumplimiento de plazo y tiempo de ciclo por laboratorio (EP-00 9.4, §5.5). */
export function plazosPorLaboratorio(filas: FilaPlazo[]): PlazoLaboratorio[] {
  const por = new Map<string, FilaPlazo[]>();
  for (const f of filas) por.set(f.laboratorio, [...(por.get(f.laboratorio) ?? []), f]);
  return [...por.entries()]
    .map(([laboratorio, fs]) => {
      const cerradas = fs.filter((f) => f.cerrada);
      const con = cerradas.filter((f) => f.dentro !== null);
      const dentro = con.filter((f) => f.dentro).length;
      const ciclos = cerradas.map((f) => f.dias).filter((d): d is number => d !== null);
      const atrasos = cerradas.map((f) => f.diasAtraso).filter((d): d is number => d !== null && d > 0);
      return {
        laboratorio,
        cerradas: cerradas.length,
        conCompromiso: con.length,
        dentro,
        fuera: con.length - dentro,
        pctDentro: pct(dentro, con.length),
        cicloPromedio: ciclos.length ? r1(ciclos.reduce((a, b) => a + b, 0) / ciclos.length) : null,
        atrasoPromedio: atrasos.length ? r1(atrasos.reduce((a, b) => a + b, 0) / atrasos.length) : null,
        vencidasAbiertas: fs.filter((f) => f.vencidaAbierta).length,
      };
    })
    .sort((a, b) => a.laboratorio.localeCompare(b.laboratorio));
}

/** Cambio de la fecha de compromiso de una OT (historial de la OT). */
export interface CambioPlazo {
  ot: string;
  laboratorio: string;
  /** AAAA-MM-DD */
  fecha: string;
  desde: string;
  hacia: string;
  motivo: string | null;
  usuario: string | null;
}

export interface ModificacionPlazos {
  laboratorio: string;
  /** OT distintas a las que se les cambió el compromiso en el período. */
  ot: number;
  cambios: number;
  postergaciones: number;
  adelantos: number;
  sinMotivo: number;
  /** Promedio de días corridos que se movió cada compromiso (positivo = se postergó). */
  diasPromedio: number | null;
}

/** Días corridos que se movió el compromiso (positivo = se postergó). */
export const diasMovidos = (c: Pick<CambioPlazo, "desde" | "hacia">) =>
  Math.round((Date.parse(`${c.hacia}T00:00:00Z`) - Date.parse(`${c.desde}T00:00:00Z`)) / 86_400_000);

/**
 * Indicador «modificación de plazos» (contrato §4.5.3): OT que cambiaron su
 * compromiso, por laboratorio. La primera fecha fijada no es una modificación.
 */
export function modificacionesPorLaboratorio(cambios: CambioPlazo[]): ModificacionPlazos[] {
  const por = new Map<string, CambioPlazo[]>();
  for (const c of cambios) por.set(c.laboratorio, [...(por.get(c.laboratorio) ?? []), c]);
  return [...por.entries()]
    .map(([laboratorio, cs]) => {
      const dias = cs.map(diasMovidos);
      return {
        laboratorio,
        ot: new Set(cs.map((c) => c.ot)).size,
        cambios: cs.length,
        postergaciones: dias.filter((d) => d > 0).length,
        adelantos: dias.filter((d) => d < 0).length,
        sinMotivo: cs.filter((c) => !c.motivo?.trim()).length,
        diasPromedio: r1(dias.reduce((a, b) => a + b, 0) / dias.length),
      };
    })
    .sort((a, b) => a.laboratorio.localeCompare(b.laboratorio));
}

/** Tabla cruzada laboratorio × estado de las OT. */
export function otPorLaboratorioEstado(filas: { laboratorio: string; estado: string; total: number }[]) {
  const estados = [...new Set(filas.map((f) => f.estado))].sort();
  const labs = [...new Set(filas.map((f) => f.laboratorio))].sort();
  const celda = (l: string, e: string) => filas.find((f) => f.laboratorio === l && f.estado === e)?.total ?? 0;
  return {
    estados,
    filas: labs.map((l) => {
      const por = Object.fromEntries(estados.map((e) => [e, celda(l, e)]));
      return { laboratorio: l, porEstado: por, total: estados.reduce((s, e) => s + por[e], 0) };
    }),
  };
}

export interface ReporteGestion {
  rango: { desde: string | null; hasta: string | null };
  otPorEstado: ReturnType<typeof otPorLaboratorioEstado>;
  plazos: PlazoLaboratorio[];
  plazosModificados: { porLaboratorio: ModificacionPlazos[]; cambios: CambioPlazo[] };
  facturacionCentroCosto: { centroCosto: string; nombre: string | null; facturas: number; neto: number; total: number; pagado: number; saldo: number }[];
  sinCobro: { laboratorio: string; ot: number; costoEstimado: number }[];
  encuestas: { laboratorio: string; registradas: number; pendientes: number; promedio: number | null }[];
  trazabilidad: { cotizacion: string | null; ot: string; laboratorio: string | null; estadoOt: string; factura: string | null; estadoFactura: string | null; total: number | null }[];
}

/** El reporte como libro Excel: una hoja por sección, con encabezados en español. */
export function hojasGestion(r: ReporteGestion): Hoja[] {
  const periodo = `${r.rango.desde ?? "inicio"} a ${r.rango.hasta ?? "hoy"}`;
  return [
    {
      nombre: "OT por laboratorio y estado",
      filas: [["Laboratorio", ...r.otPorEstado.estados.map(textoEstadoOt), "Total"], ...r.otPorEstado.filas.map((f) => [f.laboratorio, ...r.otPorEstado.estados.map((e) => f.porEstado[e]), f.total])],
    },
    {
      nombre: "Plazos por laboratorio",
      filas: [
        ["Laboratorio", "OT cerradas", "Con compromiso", "Dentro de plazo", "Fuera de plazo", "% dentro", "Ciclo promedio (días)", "Atraso promedio (días)", "Vencidas abiertas"],
        ...r.plazos.map((p) => [p.laboratorio, p.cerradas, p.conCompromiso, p.dentro, p.fuera, p.pctDentro, p.cicloPromedio, p.atrasoPromedio, p.vencidasAbiertas]),
      ],
    },
    {
      nombre: "Modificación de plazos",
      filas: [
        ["Laboratorio", "OT con cambio", "Cambios", "Postergaciones", "Adelantos", "Sin motivo", "Días promedio"],
        ...r.plazosModificados.porLaboratorio.map((m) => [m.laboratorio, m.ot, m.cambios, m.postergaciones, m.adelantos, m.sinMotivo, m.diasPromedio]),
      ],
    },
    {
      nombre: "Cambios de compromiso",
      filas: [
        ["OT", "Laboratorio", "Fecha del cambio", "Compromiso anterior", "Compromiso nuevo", "Días", "Motivo", "Quién"],
        ...r.plazosModificados.cambios.map((c) => [c.ot, c.laboratorio, c.fecha, c.desde, c.hacia, diasMovidos(c), c.motivo, c.usuario]),
      ],
    },
    {
      nombre: "Facturación por centro de costo",
      filas: [
        ["Centro de costo", "Nombre", "Facturas", "Neto", "Total", "Pagado", "Saldo"],
        ...r.facturacionCentroCosto.map((f) => [f.centroCosto, f.nombre, f.facturas, f.neto, f.total, f.pagado, f.saldo]),
      ],
    },
    { nombre: "OT sin cobro valorizadas", filas: [["Laboratorio", "OT sin cobro", "Costo estimado"], ...r.sinCobro.map((f) => [f.laboratorio, f.ot, f.costoEstimado])] },
    {
      nombre: "Encuestas por laboratorio",
      filas: [["Laboratorio", "Registradas", "Pendientes", "Promedio (1 a 7)"], ...r.encuestas.map((e) => [e.laboratorio, e.registradas, e.pendientes, e.promedio])],
    },
    {
      nombre: "Cotización-OT-factura",
      filas: [
        ["Cotización", "OT", "Laboratorio", "Estado OT", "Factura", "Estado factura", "Total factura"],
        ...r.trazabilidad.map((t) => [t.cotizacion, t.ot, t.laboratorio, textoEstadoOt(t.estadoOt), t.factura, t.estadoFactura, t.total]),
      ],
    },
    { nombre: "Período", filas: [["Reporte de gestión · LIMS IDIC"], [`Período: ${periodo}`]] },
  ];
}
