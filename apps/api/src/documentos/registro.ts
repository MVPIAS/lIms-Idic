/**
 * Registro documental · reglas puras (probadas en registro.spec.ts).
 *
 * Cada documento que el LIMS emite y cada adjunto con estructura queda en el
 * gestor como un documento con versiones (revisión del gestor 02-12-2026). Aquí
 * se decide qué hacer al registrar, en qué carpeta del sistema cae y con qué
 * nombre de archivo, sin tocar la base.
 */

import { anioChile } from "../common/fecha-chile";

export type OrigenDocumento = "MANUAL" | "SISTEMA" | "ADJUNTO";

/** Lo que una fuente entrega para registrar un documento. */
export interface DocumentoARegistrar {
  tenantId: string;
  /** Tabla de origen (certificado, met_calibracion, oficio, cotizacion…). */
  entidad: string;
  entidadId: string;
  /** Código de doc_tipo_documental. */
  tipo: string;
  origen: Exclude<OrigenDocumento, "MANUAL">;
  titulo: string;
  numeroOficial?: string | null;
  /** Unidad emisora: define la carpeta y quién lo ve. */
  unidadId?: string | null;
  otId?: string | null;
  muestraId?: string | null;
  clienteId?: string | null;
  proyectoId?: string | null;
  analisisId?: string | null;
  fechaEmision?: Date | string | null;
  estadoOrigen?: string | null;
  /** Huella del origen (hash sellado, versión…): si no cambia, no se vuelve a dibujar. */
  huellaOrigen?: string | null;
  /** Grupo de la carpeta («Informes y certificados», «Cotizaciones»…). */
  grupo: string;
  archivo: { nombre: string; mime: string; datos: Buffer };
  usuarioId?: string | null;
  comentario?: string | null;
}

export type AccionRegistro = "creado" | "nueva_version" | "sin_cambios";

/**
 * Qué hacer con un documento ya registrado según la huella del archivo nuevo.
 *   · sin documento previo → crearlo con la versión 1 publicada;
 *   · mismo SHA-256 que la versión publicada → no se crea versión (solo se
 *     actualizan los metadatos: estado en el origen, huella…);
 *   · otro contenido → versión nueva publicada y la anterior REEMPLAZADA.
 */
export function accionRegistro(previo: { hashPublicado: string | null } | null, hashNuevo: string): AccionRegistro {
  if (!previo) return "creado";
  return previo.hashPublicado === hashNuevo ? "sin_cambios" : "nueva_version";
}

/** Año de emisión en Chile (la carpeta del año la decide la fecha de emisión, no la de registro). */
export function anioEmision(fecha: Date | string | null | undefined, ahora = new Date()): number {
  const d = fecha ? new Date(fecha) : ahora;
  const v = Number.isNaN(d.getTime()) ? ahora : d;
  return anioChile(v);
}

export interface TramoCarpeta {
  clave: string;
  nombre: string;
  unidadId: string | null;
  descripcion?: string;
}

/**
 * Ruta de carpetas del sistema: «Documentos del sistema / Unidad / Año / Grupo».
 * Sin unidad (p. ej. las especificaciones técnicas, que usan varios
 * laboratorios), el documento cae en «Documentos comunes»: la carpeta no tiene
 * restricción y, si el documento tiene OT, vale el alcance de la OT.
 */
export function rutaSistema(p: {
  unidad: { id: string; codigo: string; nombre: string } | null;
  anio: number;
  grupo: string;
}): TramoCarpeta[] {
  const u = p.unidad;
  const claveU = u ? `sis:u:${u.id}` : "sis:u:-";
  const grupo = p.grupo.trim() || "Otros";
  return [
    { clave: "sis", nombre: "Documentos del sistema", unidadId: null },
    { clave: claveU, nombre: u ? `${u.codigo} · ${u.nombre}`.slice(0, 120) : "Documentos comunes", unidadId: u?.id ?? null },
    { clave: `${claveU}:${p.anio}`, nombre: String(p.anio), unidadId: null },
    { clave: `${claveU}:${p.anio}:${claveGrupo(grupo)}`, nombre: grupo.slice(0, 120), unidadId: null },
  ];
}

export function claveGrupo(grupo: string): string {
  return grupo
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

/** Nombre de archivo para un PDF emitido: «<número> <tipo>.pdf», sin caracteres raros. */
export function nombreArchivoEmitido(numero: string | null | undefined, rotulo: string, extension = "pdf"): string {
  const base = [numero, rotulo].filter((x) => x && String(x).trim()).join(" ") || "documento";
  const limpio = base.normalize("NFC").replace(/[^\p{L}\p{N} ._-]/gu, "_").replace(/\s+/g, " ").trim().slice(0, 180);
  return `${limpio || "documento"}.${extension}`;
}

/** ¿Un documento del gestor es de solo lectura? Los del sistema y los adjuntos se cambian en su módulo. */
export function esDeSoloLectura(origen: string | null | undefined): boolean {
  return !!origen && origen !== "MANUAL";
}

/** Estados del origen que significan que el documento ya no vale (se muestran como anulados). */
export function estadoAnulado(estado: string | null | undefined): boolean {
  return /^(anulad|revocad|rechazad|dad[oa] de baja|eliminad)/i.test(String(estado ?? "").trim());
}
