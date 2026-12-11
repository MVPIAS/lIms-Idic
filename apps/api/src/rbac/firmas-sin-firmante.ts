/**
 * Pasos de la matriz de firmas que hoy NO tienen ninguna persona activa que
 * pueda firmarlos (aviso de Administración › Matriz de firmas, 10-12-2026).
 *
 * Un documento cuyo circuito llega a uno de estos pasos queda detenido hasta
 * que alguien reciba el rol (o la jefatura, titular o subrogante) en la unidad
 * que corresponde. Se calcula con el mismo resolver que usa la emisión
 * (firmas-resolver.ts), así el aviso dice exactamente lo que pasará.
 *
 * Qué unidades se revisan por tipo de documento:
 *   · reglas propias de una unidad (excepción): las unidades que las heredan
 *     (sus descendientes sin reglas propias, p. ej. LMT, LMTE y LCAD bajo SAM)
 *     o, si ninguna las hereda, la propia unidad;
 *   · regla general: las unidades que han emitido ese tipo de documento y no
 *     tienen excepción, y una vez sin unidad los pasos que no dependen de quién
 *     emite (unidad fija, Calidad, Comercial, Dirección).
 * Las unidades inactivas no se revisan. Función PURA: firmas-sin-firmante.spec.ts.
 *
 * Pasos que se SALTAN sin firmante (PASOS_OPCIONALES_SIN_FIRMANTE): el circuito
 * no se detiene en ellos, así que no van en el aviso de bloqueo
 * (pasosSinFirmante) sino aparte, como información (pasosOpcionalesSinFirmante).
 * Hoy solo la revisión de la cotización: sin Jefe de Ventas ni jefatura de la
 * Sección Ventas, la cotización pasa directo a firma del Jefe DCO
 * (cotizacion/circuito-cotizacion.ts › destinoEnvio).
 */
import type { Arbol } from "./alcance";
import { elegirReglas, resolverFirmas, type JefeUnidad, type ReglaFirma, type Responsable, type TenenciaRol, type UnidadRef } from "./firmas-resolver";

export const TEXTO_AVISO_SIN_FIRMANTE =
  "Pasos de firma sin firmante: los documentos quedarán detenidos en este paso hasta asignar el rol a un usuario activo.";

/**
 * Pasos que el circuito SALTA cuando nadie puede firmarlos (no detienen el
 * documento). Debe coincidir con lo que hace el módulo dueño del documento.
 */
export const PASOS_OPCIONALES_SIN_FIRMANTE: { tipoDocumento: string; accion: string; nota: string }[] = [
  {
    tipoDocumento: "COTIZACION",
    accion: "REVISA",
    // circuito-cotizacion.ts › destinoEnvio: sin revisores pasa a 'pendiente' (revision_resultado = 'sin_revisor').
    nota: "Opcional: sin Jefe de Ventas (ni jefatura de la Sección Ventas) la cotización pasa directo a firma del Jefe DCO.",
  },
];

/** Nota del paso si el circuito lo salta sin firmante; null si lo detiene. */
export function notaPasoOpcional(tipoDocumento: string, accion: string): string | null {
  return PASOS_OPCIONALES_SIN_FIRMANTE.find((x) => x.tipoDocumento === tipoDocumento && x.accion === accion)?.nota ?? null;
}

/** Niveles cuyo destino no depende de la unidad que emite. */
const NIVELES_INDEPENDIENTES = new Set(["FIJA", "CALIDAD", "COMERCIAL", "DIRECCION"]);

export interface PasoSinFirmante {
  tipoDocumento: string;
  /** Unidad que emite el documento (null = cualquier unidad con la regla general). */
  unidad: UnidadRef | null;
  /** De dónde sale la regla: excepción de una unidad o regla general. */
  origen: "UNIDAD" | "DEFECTO";
  unidadRegla: UnidadRef | null;
  reglaId: string;
  orden: number;
  accion: string;
  obligatorio: boolean;
  rol: { codigo: string; nombre: string };
  /** Unidad donde se busca a quien firma (null si no se encontró). */
  unidadPaso: UnidadRef | null;
  motivo: string;
  /** Solo en pasosOpcionalesSinFirmante: por qué no detiene el documento. */
  nota?: string;
}

export type EntradaSinFirmante = {
  reglas: ReglaFirma[];
  arbol: Arbol;
  jefes: JefeUnidad[];
  tenencias: TenenciaRol[];
  /** Tipo de documento y unidad de los documentos ya emitidos (para revisar la regla general). */
  emisoras?: { tipoDocumento: string; unidadId: string | null }[];
  ahora?: Date;
};

/** Pasos sin firmante que DETIENEN el documento (el aviso de la matriz). */
export function pasosSinFirmante(p: EntradaSinFirmante): PasoSinFirmante[] {
  return todosSinFirmante(p).filter((x) => !notaPasoOpcional(x.tipoDocumento, x.accion));
}

/** Pasos sin firmante que el circuito salta (no detienen el documento), con su nota. */
export function pasosOpcionalesSinFirmante(p: EntradaSinFirmante): PasoSinFirmante[] {
  return todosSinFirmante(p).flatMap((x) => {
    const nota = notaPasoOpcional(x.tipoDocumento, x.accion);
    return nota ? [{ ...x, nota }] : [];
  });
}

/** Paso revisado con quienes hoy pueden firmarlo (vacío = sin firmante). */
export interface PasoRevisado extends PasoSinFirmante {
  rol: { id: string; codigo: string; nombre: string };
  responsables: Responsable[];
}

/**
 * TODOS los pasos que revisa el aviso (mismas unidades y mismo resolver), con
 * sus firmantes de hoy. Lo usa la planilla Excel de firmantes: una fila por paso.
 */
export function pasosRevisados(p: EntradaSinFirmante): PasoRevisado[] {
  return recorrer(p, true);
}

function todosSinFirmante(p: EntradaSinFirmante): PasoSinFirmante[] {
  return recorrer(p, false).map(({ responsables: _r, ...x }) => ({ ...x, rol: { codigo: x.rol.codigo, nombre: x.rol.nombre } }));
}

function recorrer(p: EntradaSinFirmante, conFirmante: boolean): PasoRevisado[] {
  const activas = p.reglas.filter((r) => r.activo);
  const tipos = [...new Set(activas.map((r) => r.tipoDocumento))].sort();
  const unidades = [...p.arbol.porId.values()].filter((u) => u.activa !== false);
  const out: PasoRevisado[] = [];
  const vistos = new Set<string>();

  /** `pasos`: todos, solo los que no dependen de quién emite o solo los que sí (regla general, sin repetir los fijos). */
  const revisar = (tipo: string, unidadId: string | null, pasos: "todos" | "independientes" | "dependientes" = "todos") => {
    const res = resolverFirmas({ tipoDocumento: tipo, unidadId, reglas: activas, arbol: p.arbol, jefes: p.jefes, tenencias: p.tenencias, ahora: p.ahora });
    if (res.origen === "SIN_REGLAS") return;
    for (const paso of res.pasos) {
      if (paso.responsables.length && !conFirmante) continue;
      const independiente = NIVELES_INDEPENDIENTES.has(paso.nivelUnidad);
      if ((pasos === "independientes" && !independiente) || (pasos === "dependientes" && independiente)) continue;
      const clave = `${tipo}|${unidadId ?? "-"}|${paso.id}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      out.push({
        tipoDocumento: tipo,
        unidad: res.unidad,
        origen: res.origen,
        unidadRegla: res.unidadRegla,
        reglaId: paso.id,
        orden: paso.orden,
        accion: paso.accion,
        obligatorio: paso.obligatorio,
        rol: { id: paso.rol.id, codigo: paso.rol.codigo, nombre: paso.rol.nombre },
        unidadPaso: paso.unidad,
        motivo: paso.responsables.length ? "" : paso.advertencia ?? `Nadie tiene el rol ${paso.rol.codigo}${paso.unidad ? ` en ${paso.unidad.codigo}` : ""}`,
        responsables: paso.responsables,
      });
    }
  };

  for (const tipo of tipos) {
    const delTipo = activas.filter((r) => r.tipoDocumento === tipo);
    // Excepciones por unidad: quienes las heredan o la propia unidad.
    const duenas = [...new Set(delTipo.map((r) => r.unidadId).filter((x): x is string => !!x))];
    for (const duena of duenas) {
      if (!p.arbol.porId.has(duena)) continue;
      const herederas = unidades.filter((u) => u.id !== duena && elegirReglas(activas, p.arbol, tipo, u.id).unidadRegla?.id === duena);
      for (const u of herederas.length ? herederas : [p.arbol.porId.get(duena)!]) revisar(tipo, u.id);
    }
    // Regla general.
    if (delTipo.some((r) => !r.unidadId)) {
      revisar(tipo, null, "independientes");
      const emisoras = [...new Set((p.emisoras ?? []).filter((e) => e.tipoDocumento === tipo && e.unidadId).map((e) => e.unidadId!))];
      for (const u of emisoras) {
        const n = p.arbol.porId.get(u);
        if (!n || n.activa === false) continue;
        if (elegirReglas(activas, p.arbol, tipo, u).origen === "DEFECTO") revisar(tipo, u, "dependientes");
      }
    }
  }
  return out.sort(
    (a, b) =>
      a.tipoDocumento.localeCompare(b.tipoDocumento) ||
      (a.unidad?.codigo ?? "").localeCompare(b.unidad?.codigo ?? "", "es") ||
      a.orden - b.orden,
  );
}
