/**
 * Cabecera de inspección de una OT del BPCH · reglas PURAS (sin BD), probadas
 * en reglas-cabecera.spec.ts. Contrato: docs/FLUJO_BPCH_CABECERA_OT.md.
 *
 * EP-10 10.3 «Programación de la inspección · SAC-PG01-IT10 · NCh 44»: lugar,
 * dirección y comuna, contacto, fecha, inspectores, procedimiento de control,
 * documento de origen, esquema, elementos, CNC-DGMN, clase y Nº UN, lote,
 * tamaños, vencimiento del producto y vigencia del informe. Se imprime en el
 * Informe de Inspección y en el documento final.
 */
import { UNIDAD_A_KG, errorFormatoCnc, erroresLote, muestraSuperaLote } from "../comun/reglas-bpch";

/** Procedimientos de control que propone la pantalla (lista abierta: el IDIC puede usar otros). */
export const PROCEDIMIENTOS_CONTROL = ["SAC-PG01-P01", "SAC-PG05"] as const;

/** Procesos BPCH cuya cabecera vive en otro expediente (aquí solo se agregan dirección, comuna y contacto). */
export const PROCESOS_CON_EXPEDIENTE = ["INTERNACION", "REINSPECCION"] as const;
/** Campos que se pueden registrar en la OT aunque la cabecera venga de un expediente. */
export const CAMPOS_COMPLEMENTO = ["direccion", "comuna", "contacto"] as const;

/**
 * BPCH-48 (respuesta IDIC 17-11-2026): la inspección EN TERRENO exige dos
 * inspectores (sin ellos no se avanza en la programación); el trabajo
 * administrativo basta con uno. Los inspectores se eligen entre las personas
 * con rol INSPECTOR de la unidad; el texto libre antiguo queda como lectura.
 */
export const MODALIDADES_INSPECCION = ["TERRENO", "ADMINISTRATIVO"] as const;
export type ModalidadInspeccion = (typeof MODALIDADES_INSPECCION)[number];
export const INSPECTORES_MINIMOS: Record<ModalidadInspeccion, number> = { TERRENO: 2, ADMINISTRATIVO: 1 };
export const NOMBRE_MODALIDAD: Record<ModalidadInspeccion, string> = {
  TERRENO: "Inspección en terreno",
  ADMINISTRATIVO: "Trabajo administrativo",
};

/** Errores de modalidad e inspectores (BPCH-48). `disponibles`: ids de inspectores de la unidad, si se quiere comprobar. */
export function erroresInspectores(
  d: { modalidad?: string | null; inspectorIds?: readonly string[] | null },
  disponibles?: ReadonlySet<string>,
): string[] {
  const e: string[] = [];
  const ids = [...(d.inspectorIds ?? [])];
  if (!d.modalidad || !(MODALIDADES_INSPECCION as readonly string[]).includes(d.modalidad)) {
    e.push("Indique si la inspección es en terreno (dos inspectores) o un trabajo administrativo (un inspector).");
    return e;
  }
  if (new Set(ids).size !== ids.length) e.push("Un mismo inspector está elegido dos veces.");
  const min = INSPECTORES_MINIMOS[d.modalidad as ModalidadInspeccion];
  const n = new Set(ids).size;
  if (n < min)
    e.push(
      d.modalidad === "TERRENO"
        ? `La inspección en terreno exige dos inspectores: elegido(s) ${n}. Sin los dos no se puede programar.`
        : "El trabajo administrativo exige al menos un inspector.",
    );
  if (disponibles) {
    const ajenos = ids.filter((i) => !disponibles.has(i));
    if (ajenos.length) e.push("Alguno de los inspectores elegidos no tiene el rol Inspector en la unidad de la OT.");
  }
  return e;
}

/**
 * Personas que se pueden elegir como inspector de una unidad ($1): rol INSPECTOR
 * (o un rol alias de él, COALESCE(alias_de, codigo)) vigente en la unidad o en
 * cualquiera de sus unidades ancestras (p. ej. un inspector asignado al BPCH
 * sirve a sus sucursales). Columnas: id, nombre.
 */
export const SQL_INSPECTORES_UNIDAD = `
  WITH RECURSIVE linaje AS (
    SELECT id, padre_id, 0 AS nivel FROM unidad WHERE id = $1::uuid
    UNION ALL
    SELECT u.id, u.padre_id, l.nivel + 1 FROM unidad u JOIN linaje l ON u.id = l.padre_id WHERE l.nivel < 12
  )
  SELECT DISTINCT u.id, u.nombre_completo AS nombre
    FROM usuario_rol ur
    JOIN linaje l ON l.id = ur.unidad_id
    JOIN usuario u ON u.id = ur.usuario_id AND u.deleted_at IS NULL AND COALESCE(u.estado, 'activo') = 'activo'
    JOIN rol r ON r.id = ur.rol_id
   WHERE COALESCE(r.alias_de, r.codigo) = 'INSPECTOR'
     AND (ur.vigente_desde IS NULL OR ur.vigente_desde <= now())
     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
   ORDER BY 2`;

/** Lo guardado antes de la inspección (para decidir si se exigen modalidad e inspectores). */
export interface PrevioInspeccion {
  /** El registro ya tenía datos de inspección (lugar, fecha o el texto libre de inspectores). */
  registrada?: boolean;
  modalidad?: string | null;
  inspectorIds?: readonly string[] | null;
  inspectores?: string | null;
}

const mismosIds = (a: readonly string[] | null | undefined, b: readonly string[] | null | undefined) => {
  const x = [...new Set(a ?? [])].sort();
  const y = [...new Set(b ?? [])].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** ¿La petición cambia la modalidad o los inspectores respecto de lo guardado? (undefined = no los toca). */
export function cambiaInspeccion(previo: PrevioInspeccion | null, nuevo: { modalidad?: string | null; inspectorIds?: readonly string[] | null }): boolean {
  const cambiaModalidad = nuevo.modalidad !== undefined && (nuevo.modalidad || null) !== (previo?.modalidad || null);
  const cambiaIds = nuevo.inspectorIds !== undefined && !mismosIds(nuevo.inspectorIds, previo?.inspectorIds);
  return cambiaModalidad || cambiaIds;
}

/**
 * BPCH-48 · auditoría 17-11-2026: modalidad e inspectores se exigen en un
 * registro nuevo (sin inspección registrada), en uno que ya los tenía o cuando
 * la petición los cambia. Un registro ANTERIOR a BPCH-48 (con inspección
 * registrada pero sin modalidad ni personas) se puede seguir guardando sin
 * tocarlos, p. ej. para actualizar los lotes de una internación.
 */
export function exigeInspectores(previo: PrevioInspeccion | null, nuevo: { modalidad?: string | null; inspectorIds?: readonly string[] | null }): boolean {
  if (!previo || !previo.registrada) return true;
  if (previo.modalidad || (previo.inspectorIds?.length ?? 0) > 0) return true;
  return cambiaInspeccion(previo, nuevo);
}

export interface CabeceraDto {
  lugarInspeccion?: string | null;
  direccion?: string | null;
  comuna?: string | null;
  contacto?: string | null;
  fechaInspeccion?: string | null;
  /** Texto con las iniciales de los inspectores: se deriva de `inspectorIds` (antes, texto libre). */
  inspectores?: string | null;
  /** BPCH-48: en terreno (2 inspectores) o trabajo administrativo (1). */
  modalidad?: ModalidadInspeccion | null;
  /** BPCH-48: personas con rol INSPECTOR de la unidad. */
  inspectorIds?: string[] | null;
  procedimiento?: string | null;
  documentoOrigen?: string | null;
  fechaDocumento?: string | null;
  esquema?: "LOTES" | "TIPO" | null;
  elementoGenerico?: string | null;
  elementoEspecifico?: string | null;
  cncDgmn?: string | null;
  claseDivisionUn?: string | null;
  numeroUn?: string | null;
  identificacionLote?: string | null;
  tamanoLote?: number | null;
  tamanoMuestra?: number | null;
  /** R3: unidad del tamaño del lote (lista unidad_tamano_lote) y de la muestra (unidad_tamano_muestra). */
  unidadLote?: string | null;
  unidadMuestra?: string | null;
  fechaVencimientoProducto?: string | null;
  vigenciaInforme?: string | null;
  observaciones?: string | null;
}

const vacio = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

/**
 * Errores al guardar la cabecera (lista vacía = válida). El procedimiento de
 * control es obligatorio (EP-10 10.3), y también la modalidad con sus
 * inspectores (BPCH-48: dos en terreno, uno en trabajo administrativo); lugar y fecha lo son antes de emitir
 * (ver faltantesParaEmitirInspeccion). La fecha de inspección futura se admite:
 * se programa la inspección (no futura · POR CONFIRMAR con el IDIC).
 */
export function erroresCabecera(d: CabeceraDto, opts: { soloComplemento?: boolean; exigirInspectores?: boolean } = {}): string[] {
  const e: string[] = [];
  if (opts.soloComplemento) {
    const otros = Object.entries(d).filter(([k, v]) => v !== undefined && !(CAMPOS_COMPLEMENTO as readonly string[]).includes(k));
    if (otros.length)
      e.push("En una internación o una reinspección la cabecera se registra en su expediente; aquí solo dirección, comuna y contacto.");
    return e;
  }
  if (vacio(d.procedimiento)) e.push("Indique el procedimiento de control (p. ej. SAC-PG01-P01).");
  if (opts.exigirInspectores !== false) e.push(...erroresInspectores(d));
  if (!vacio(d.cncDgmn)) {
    const f = errorFormatoCnc(String(d.cncDgmn));
    if (f) e.push(f);
  }
  // F005: lote y muestra se comparan en la misma escala (2 t y 5 kg es válido).
  e.push(...erroresLote({ tamanoLote: d.tamanoLote ?? null, tamanoMuestra: d.tamanoMuestra ?? null, unidadLote: d.unidadLote, unidadMuestra: d.unidadMuestra }, "Lote", ETIQUETA_UNIDAD));
  const fecha = (v: string | null | undefined, n: string) => {
    if (vacio(v)) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || Number.isNaN(new Date(`${v}T12:00:00Z`).getTime())) e.push(`${n}: fecha no válida (AAAA-MM-DD).`);
  };
  fecha(d.fechaInspeccion, "Fecha de inspección");
  fecha(d.fechaDocumento, "Fecha del documento de origen");
  fecha(d.fechaVencimientoProducto, "Vencimiento del producto");
  fecha(d.vigenciaInforme, "Vigencia del informe");
  if (!vacio(d.vigenciaInforme) && !vacio(d.fechaInspeccion) && String(d.vigenciaInforme) < String(d.fechaInspeccion))
    e.push("La vigencia del informe no puede ser anterior a la fecha de inspección.");
  return e;
}

/**
 * Lo que la cabecera debe tener antes de emitir el Informe de Inspección
 * (EP-10 10.11 «cabecera F1 completa»): lugar y fecha de inspección (en
 * Producción Nacional, si no se registraron, los del programa).
 */
export function faltantesParaEmitirInspeccion(
  vista: {
    proceso?: string | null;
    lugar_inspeccion?: string | null;
    fecha_inspeccion?: string | null;
    procedimiento?: string | null;
    inspectores?: string | null;
    tamano_lote_muestra?: string | null;
  } | null,
  opts: { registrada?: boolean } = {},
): string[] {
  if (!vista)
    return ["Registre la cabecera de inspección de la OT (lugar y fecha de inspección): ficha de la OT › «Cabecera» › «Cabecera de inspección»."];
  const f: string[] = [];
  // BPA-08: en una OT directa o de Producción Nacional la cabecera se guarda en
  // la OT; lo precargado del programa no basta (procedimiento, inspectores y tamaños).
  const enLaOt = !(PROCESOS_CON_EXPEDIENTE as readonly string[]).includes(String(vista.proceso ?? ""));
  const dondeCompletar = enLaOt ? "ficha de la OT › «Cabecera de inspección»" : "expediente de la internación o reinspección";
  if (enLaOt && opts.registrada === false)
    f.push(`La cabecera de inspección no está guardada: complétela y pulse «Guardar cabecera» (${dondeCompletar}).`);
  if (vacio(vista.lugar_inspeccion)) f.push("La cabecera de inspección no tiene el lugar de inspección.");
  if (vacio(vista.fecha_inspeccion)) f.push("La cabecera de inspección no tiene la fecha de inspección.");
  if ("procedimiento" in vista && vacio(vista.procedimiento)) f.push(`La cabecera de inspección no tiene el procedimiento de control (${dondeCompletar}).`);
  if ("inspectores" in vista && vacio(vista.inspectores)) f.push(`La cabecera de inspección no tiene los inspectores (${dondeCompletar}).`);
  if ("tamano_lote_muestra" in vista && (vacio(vista.tamano_lote_muestra) || /^[\s—/·-]*$/.test(String(vista.tamano_lote_muestra))))
    f.push(`La cabecera de inspección no tiene el tamaño del lote y de la muestra (${dondeCompletar}).`);
  return f;
}

/** Cambios entre la cabecera guardada y la nueva (para el historial): campo → { antes, despues }. */
export function diferencias(antes: Record<string, unknown> | null, despues: Record<string, unknown>): Record<string, { antes: unknown; despues: unknown }> {
  const d: Record<string, { antes: unknown; despues: unknown }> = {};
  for (const [k, v] of Object.entries(despues)) {
    const a = antes?.[k] ?? null;
    const n = v ?? null;
    if (String(a ?? "") !== String(n ?? "")) d[k] = { antes: a, despues: n };
  }
  return d;
}

/** Iniciales de una persona («Rosa Riquelme» → «R. R.»): en los documentos, los inspectores van por iniciales. */
export function iniciales(nombre: string | null | undefined): string {
  // B-093: solo las palabras del nombre (sin paréntesis, signos, números ni partículas):
  // «Inspector 1 · SCC (prueba)» daba «I. ·. S..»; ahora «I. S.».
  const PARTICULAS = new Set(["de", "del", "la", "las", "los", "y", "e", "da", "van", "von"]);
  return String(nombre ?? "")
    .replace(/\([^)]*\)/g, " ")
    .split(/[^\p{L}'’]+/u)
    .filter((p) => p && /^\p{L}/u.test(p) && !PARTICULAS.has(p.toLowerCase()))
    .slice(0, 3)
    .map((p) => `${p[0].toLocaleUpperCase("es-CL")}.`)
    .join(" ");
}

/**
 * B-019 (recorrido MP-07 D07-08, MP-08 D08-03) · lo que la cabecera de
 * inspección hereda de lo que ya se conoce: la clasificación del producto de
 * Producción Nacional (clase/división y grupo, Nº ONU), la RAF y el lote; o del
 * prototipo (solicitud DGMN, esquema «TIPO», elemento, clasificación). Solo se
 * proponen los campos que la cabecera aún tiene vacíos: lo escrito manda.
 */
export interface FuenteCabecera {
  documentoOrigen?: string | null;
  fechaDocumento?: string | null;
  esquema?: "LOTES" | "TIPO" | null;
  elemento?: string | null;
  cnc?: string | null;
  claseDivision?: string | null;
  grupoCompatibilidad?: string | null;
  numeroOnu?: string | null;
  lote?: string | null;
  lugar?: string | null;
  fechaInspeccion?: string | null;
  tamanoMuestra?: number | null;
  /** D07-12: cantidad programada del lote (Producción Nacional). */
  tamanoLote?: number | string | null;
}

export function heredarCabecera(f: FuenteCabecera | null, actual: CabeceraDto | null): Partial<CabeceraDto> {
  if (!f) return {};
  const clase = `${(f.claseDivision ?? "").trim()}${(f.grupoCompatibilidad ?? "").trim().toUpperCase()}`;
  const onu = (f.numeroOnu ?? "").replace(/^\s*UN\s*/i, "").trim();
  const propuesta: Partial<CabeceraDto> = {
    documentoOrigen: f.documentoOrigen?.trim() || null,
    fechaDocumento: f.fechaDocumento || null,
    esquema: f.esquema ?? null,
    elementoGenerico: f.elemento?.trim() || null,
    cncDgmn: f.cnc?.trim() || null,
    claseDivisionUn: clase || null,
    numeroUn: onu || null,
    identificacionLote: f.lote?.trim() || null,
    lugarInspeccion: f.lugar?.trim() || null,
    fechaInspeccion: f.fechaInspeccion || null,
    tamanoMuestra: f.tamanoMuestra ?? null,
    // D07-12: el tamaño del lote es la cantidad programada (solo si es un entero positivo).
    tamanoLote: Number.isInteger(Number(f.tamanoLote)) && Number(f.tamanoLote) > 0 ? Number(f.tamanoLote) : null,
  };
  const out: Partial<CabeceraDto> = {};
  for (const [k, v] of Object.entries(propuesta) as [keyof CabeceraDto, any][]) {
    if (v === null || v === undefined || v === "") continue;
    if (actual && !vacio(actual[k])) continue;
    (out as any)[k] = v;
  }
  return out;
}

/* ------------------------------------------------------------------------ */
/* R3 · lotes de la inspección: especificación, tamaños con unidad, vigencia  */
/* ------------------------------------------------------------------------ */

export interface LoteCabecera {
  identificacion: string;
  tamanoLote?: number | null;
  unidadLote?: string | null;
  tamanoMuestra?: number | null;
  unidadMuestra?: string | null;
  /** Fecha de vencimiento o de vigencia del lote (AAAA-MM-DD). */
  vencimiento?: string | null;
  especificacion?: string | null;
  observacion?: string | null;
}

/** Etiquetas de las unidades de tamaño para los mensajes (las de las listas unidad_tamano_*). */
export const ETIQUETA_UNIDAD: Record<string, string> = { t: "Toneladas", kg: "Kilos", g: "Gramos", unidades: "Unidades", pares: "Pares" };

/**
 * F005: el plan NCh 44 se calcula con el tamaño del lote en unidades (envases,
 * piezas, pares). Con el lote en masa (kilos, toneladas) no se propone.
 */
export function loteEnUnidades(unidadLote: string | null | undefined): boolean {
  const u = (unidadLote ?? "").trim();
  return !u || !UNIDAD_A_KG[u];
}

/**
 * Errores de los lotes de la cabecera (lista vacía = válidos): identificación
 * única, tamaños positivos con su unidad de la lista, la muestra no mayor que
 * el lote (si son comparables: misma unidad o ambas de masa) y fecha válida.
 */
export function erroresLotesCabecera(lotes: LoteCabecera[], unidades: { lote: string[]; muestra: string[] }): string[] {
  const e: string[] = [];
  const vistos = new Set<string>();
  lotes.forEach((l, i) => {
    const n = `Lote ${i + 1}`;
    const id = (l.identificacion ?? "").trim();
    if (!id) e.push(`${n}: indique la identificación del lote.`);
    else if (vistos.has(id.toUpperCase())) e.push(`${n}: el lote «${id}» está repetido.`);
    vistos.add(id.toUpperCase());
    const tam = (v: number | null | undefined, u: string | null | undefined, lista: string[], que: string) => {
      if (v == null) {
        if (u) e.push(`${n}: indique el tamaño ${que} o quite su unidad.`);
        return;
      }
      if (!Number.isFinite(v) || v <= 0) e.push(`${n}: el tamaño ${que} debe ser mayor que cero.`);
      if (!u) e.push(`${n}: elija la unidad del tamaño ${que}.`);
      else if (!lista.includes(u)) e.push(`${n}: la unidad «${u}» del tamaño ${que} no está en la lista.`);
    };
    tam(l.tamanoLote, l.unidadLote, unidades.lote, "del lote");
    tam(l.tamanoMuestra, l.unidadMuestra, unidades.muestra, "de la muestra");
    if (l.tamanoLote != null && l.tamanoMuestra != null && l.unidadLote && l.unidadMuestra) {
      if (muestraSuperaLote(l.tamanoLote, l.unidadLote, l.tamanoMuestra, l.unidadMuestra)) e.push(`${n}: la muestra no puede ser mayor que el lote.`);
    }
    if (l.vencimiento && (!/^\d{4}-\d{2}-\d{2}$/.test(l.vencimiento) || Number.isNaN(Date.parse(`${l.vencimiento}T12:00:00Z`))))
      e.push(`${n}: la fecha de vencimiento o vigencia no es válida (AAAA-MM-DD).`);
  });
  if (lotes.length > 100) e.push("Registre como máximo 100 lotes.");
  return e;
}

/** Lugar de inspección elegible: planta del cliente o lugar de la tabla del BPCH. */
export interface LugarInspeccion {
  origen: "planta" | "tabla";
  lugar: string;
  direccion: string | null;
  comuna: string | null;
  sucursal?: string | null;
}

/**
 * Lugares que se ofrecen en la cabecera: las plantas del cliente de la OT y los
 * de la tabla del BPCH (si la fila indica sucursal, solo los de la sucursal de
 * la OT), sin repetir el nombre.
 */
export function lugaresDisponibles(plantas: LugarInspeccion[], tabla: LugarInspeccion[], sucursalOt: string | null): LugarInspeccion[] {
  const out: LugarInspeccion[] = [];
  const vistos = new Set<string>();
  const propios = tabla.filter((t) => !t.sucursal || !sucursalOt || t.sucursal.toUpperCase() === sucursalOt.toUpperCase());
  for (const l of [...plantas, ...propios]) {
    const k = l.lugar.trim().toUpperCase();
    if (!k || vistos.has(k)) continue;
    vistos.add(k);
    out.push(l);
  }
  return out;
}

/* fx5-c · F014: lotes de la inspección en el Certificado de control y en el de Conformidad */

export interface LoteImpreso {
  identificacion: string;
  tamanoLote?: number | string | null;
  unidadLote?: string | null;
  tamanoMuestra?: number | string | null;
  unidadMuestra?: string | null;
  /** aaaa-mm-dd */
  vencimiento?: string | null;
}

const cantidadCl = (v: number | string | null | undefined, u: string | null | undefined): string => {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  const t = Number.isFinite(n) ? n.toLocaleString("es-CL", { maximumFractionDigits: 3 }) : String(v);
  return u ? `${t} ${ETIQUETA_UNIDAD[u] ?? u}` : t;
};
const diaCl = (v: string | null | undefined) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? `${v.slice(8, 10)}-${v.slice(5, 7)}-${v.slice(0, 4)}` : "");

/**
 * Campos {{bpch.lote}}, {{bpch.tamano_lote_muestra}} y {{bpch.vencimiento_producto}}
 * de los documentos: con lotes registrados en «Lotes de la inspección», todos,
 * con su unidad y su vencimiento; sin lotes, null (queda la cabecera).
 */
export function camposLotesImpresos(
  lotes: LoteImpreso[],
  vencimientoCabecera = "",
): Record<"lote" | "tamano_lote_muestra" | "vencimiento_producto", string> | null {
  if (!lotes.length) return null;
  const varios = lotes.length > 1;
  const pref = (l: LoteImpreso) => (varios ? `${l.identificacion}: ` : "");
  const venc = lotes.filter((l) => diaCl(l.vencimiento));
  return {
    lote: lotes.map((l) => l.identificacion).join(" · "),
    tamano_lote_muestra: lotes.map((l) => `${pref(l)}${cantidadCl(l.tamanoLote, l.unidadLote)} / ${cantidadCl(l.tamanoMuestra, l.unidadMuestra)}`).join(" · "),
    vencimiento_producto: venc.length ? venc.map((l) => `${pref(l)}${diaCl(l.vencimiento)}`).join(" · ") : vencimientoCabecera,
  };
}

/** Tamaños de la cabecera (sin lotes adicionales) con su unidad: «800 Kilos / 13 Kilos». */
export function tamanoCabeceraImpreso(c: {
  tamanoLote?: number | string | null;
  unidadLote?: string | null;
  tamanoMuestra?: number | string | null;
  unidadMuestra?: string | null;
}): string | null {
  if (!c.unidadLote && !c.unidadMuestra) return null;
  if ((c.tamanoLote ?? "") === "" && (c.tamanoMuestra ?? "") === "") return null;
  return `${cantidadCl(c.tamanoLote, c.unidadLote)} / ${cantidadCl(c.tamanoMuestra, c.unidadMuestra)}`;
}

/**
 * BPA-01 (recorrido v6): Dirección, Comuna y Contacto del Informe de Inspección
 * y del Certificado de Conformidad. Lo registrado en la cabecera de la OT manda;
 * si está vacío, se usan los de la ficha del cliente (como la Comunicación
 * Breve): su dirección y comuna, y el contacto de la ficha o el contacto
 * principal, con su teléfono.
 */
export function complementoDesdeCliente(
  cabecera: { direccion?: string | null; comuna?: string | null; contacto?: string | null },
  cliente: { direccion?: string | null; comuna?: string | null; contactoNombre?: string | null; contactoTelefono?: string | null; telefono?: string | null } | null | undefined,
  contactoPrincipal?: { nombre?: string | null; telefono?: string | null } | null,
): { direccion: string; comuna: string; contacto: string } {
  const t = (v: unknown) => String(v ?? "").trim();
  const nombre = t(cliente?.contactoNombre) || t(contactoPrincipal?.nombre);
  const fono = t(cliente?.contactoNombre) ? t(cliente?.contactoTelefono) || t(cliente?.telefono) : t(contactoPrincipal?.telefono) || t(cliente?.telefono);
  return {
    direccion: t(cabecera.direccion) || t(cliente?.direccion),
    comuna: t(cabecera.comuna) || t(cliente?.comuna),
    contacto: t(cabecera.contacto) || [nombre, nombre ? fono : ""].filter(Boolean).join(" · "),
  };
}

/**
 * BPA-03 · Cabecera impresa de una internación con varios elementos: si todos
 * son del mismo producto, genérico, específico, CNC y clase salen una sola vez
 * (la vista los junta con « / »), y los tamaños llevan separador de miles
 * («1482 / 36 · 900 / 32» → «1.482 / 36 · 900 / 32»).
 */
export const CAMPOS_PRODUCTO_IMPRESOS = ["elemento_generico", "elemento_especifico", "cnc_dgmn", "clase_un"] as const;

export function depurarCabeceraImpresa(datos: Record<string, string>): Record<string, string> {
  const out = { ...datos };
  for (const k of CAMPOS_PRODUCTO_IMPRESOS) {
    const v = out[k];
    if (!v || !v.includes(" / ")) continue;
    const partes = v.split(" / ").map((x) => x.trim());
    if (new Set(partes).size === 1) out[k] = partes[0];
  }
  if (out.tamano_lote_muestra)
    out.tamano_lote_muestra = out.tamano_lote_muestra.replace(/\d+(?:[.,]\d+)?/g, (n) => {
      if (/^\d{1,3}(\.\d{3})+$/.test(n)) return n; // ya con miles
      const [ent, dec] = n.replace(",", ".").split(".");
      return ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (dec ? `,${dec}` : "");
    });
  return out;
}
