import { CODIGO_UNIDAD_SAEC } from "../ot/laboratorio-ot";
import { fijarPlazoPorDefecto } from "../ot/plazo-defecto";
import { generarCodigoOt } from "../common/codigo";
import { tipoTestigo, normalizarBusqueda, paginaFichas, type FichaEvidencia } from "./ibis-testigos";
import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Logger,
  Module,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { AuthGuard } from "@nestjs/passport";
import { ApiTags, ApiBearerAuth } from "@nestjs/swagger";
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { nuevoCodigoVerificacion } from "../common/codigo-verificacion";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso, RequierePermisoCrud } from "../auth/permisos.decorator";
import { AmbitoUnidad } from "../rbac/ambito-unidad.guard";
import { Public } from "../auth/public.decorator";
// RF-K07.1 · el certificado SAEC se renderiza y se sella con el MISMO motor,
// el mismo envoltorio imprimible y el mismo generador de PDF/A que los informes.
// Aquí solo vive el cuerpo propio del dominio (saec-certificado.plantilla.ts).
import { documentoCompleto, type Sello } from "../plantilla-render/plantilla-defecto";
import { cuerpoCertificadoSaec, tituloCertificadoSaec } from "./saec-certificado.plantilla";
import { documentoSelladoSaec, pdfCertificadoSaec, selloCertificadoSaec } from "./saec-certificado.pdf";
import { feaPublica, pdfFeaParaCliente } from "../fea/fea.datos";
import { anioChile, hoyChile, SQL_ZONA, diaChile, fechaChile, instanteDeHoraChile, sumarDiasCalendario, ZONA_CHILE } from "../common/fecha-chile";
import { escapeHtml, fmtFechaHora } from "../plantilla-render/html.util";
import { MAX_BYTES_ADJUNTO, cabecerasAdjunto, guardarAdjunto, leerAdjunto, listarAdjuntos, type ArchivoAdjunto } from "../common/adjuntos";
import { fechaEsi } from "./fecha-ibis";
import { avisarGestor } from "../common/eventos";
import {
  NOMBRE_TIPO_PERITAJE,
  RUC_RE,
  TIPOS_PERITAJE,
  erroresIngresoEvidencia,
  erroresSolicitudPrestamo,
  erroresEstadoHit,
  erroresTransicionCaso,
  prestamoVencido,
} from "./reglas-saec";

const SUBIDA_ADJUNTO = FileInterceptor("archivo", { limits: { fileSize: MAX_BYTES_ADJUNTO, files: 1, fields: 2 } });

/**
 * Código de verificación corto e imprimible del certificado SAEC.
 *
 * Alfabeto Crockford base32 sin I/L/O/U — mismo criterio que los informes
 * (`PlantillaRenderService.nuevoCodigoVerificacion`): no se confunde 0/O ni 1/I
 * al teclearlo desde el papel y no forma palabras. 10 símbolos ~= 51 bits: no es
 * adivinable por fuerza bruta contra el endpoint público.
 *
 * Sustituye a `randomBytes(8).toString("hex")`, que daba 16 caracteres
 * hexadecimales donde 0/O y 1/I sí se confunden al copiarlos de un papel — y un
 * código mal tecleado en una fiscalía se lee como "certificado no auténtico".
 * `randomInt` usa el CSPRNG del sistema (no Math.random).
 */
const nuevoCodigoVerificacionSaec = (): string => nuevoCodigoVerificacion(); // generador único: common/codigo-verificacion.ts

// ---------------------------------------------------------------------------
// Módulo SAEC · Armas, Evidencias y Certificados (bloque RF-K del SRS).
//
// Cubre §4.11 y el Anexo C de Requerimientos_LIMS_IDIC_Aiuken.docx:
//   RF-K01 casos · RF-K02 elementos · RF-K03 importación IBIS/Forensic (ESI v3.2)
//   RF-K04 banco de evidencias · RF-K05 cadena de custodia · RF-K06 préstamos
//   RF-K07 certificados verificables · RF-K08 integraciones · RF-K09 auditoría
//
// Las tablas (packages/db/saec.sql) NO están en el schema de Prisma, por lo que
// este módulo usa SQL crudo tipado con parámetros posicionales sobre un
// PrismaClient propio — mismo patrón e idéntico aislamiento por tenant que
// crm.module.ts. Todos los SELECT/UPDATE filtran por tenant_id y deleted_at.
// ---------------------------------------------------------------------------

// --- catálogos de dominio ---------------------------------------------------

const TIPOS_ELEMENTO = ["arma", "vainilla", "proyectil", "explosivo", "otro"] as const; // RF-K02.3
const ESTADOS_EVIDENCIA = [
  "ingresada", "en_analisis", "analizada", "almacenada", "prestada", "devuelta", "destruida",
] as const;
const EVENTOS_CUSTODIA = [
  "entrada", "salida", "cambio_ubicacion", "prestamo", "devolucion", "analisis", "destruccion",
] as const; // RF-K05.1
const TIPOS_ARMA = ["pistola", "revolver", "fusil", "subfusil", "escopeta", "hechiza", "otro"] as const;
const ESTADOS_REGISTRAL = [
  "inscrita", "no_inscrita", "robada", "encargo_vigente", "decomisada", "destruida", "en_tramite",
] as const;
const ESTADOS_CASO = ["abierto", "en_proceso", "cerrado", "archivado"] as const;

const emptyToNull = (v: unknown) => (v === "" ? null : v);
const uuidOpt = z.preprocess(emptyToNull, z.string().uuid().nullable().optional());
const strOpt = (max: number) => z.preprocess(emptyToNull, z.string().max(max).nullable().optional());
const textOpt = z.preprocess(emptyToNull, z.string().nullable().optional());

// ===========================================================================
// Parser XML ESI v3.2 · sin dependencias externas
//
// DECISIÓN (justificada): no se añade `fast-xml-parser` ni ninguna otra
// dependencia a apps/api/package.json. Motivos:
//   1. El despliegue es ON-PREMISE y sin licencias: añadir una dep obliga a un
//      `pnpm install` con red en el entorno del Ejército, que no está garantizado.
//   2. El Anexo C fija una gramática CERRADA y simple (Export → Cases/Exhibits/
//      Hits, sin namespaces ni DTD), que no justifica una librería general.
//   3. Se implementa un tokenizador de descenso recursivo REAL (no regex):
//      respeta anidamiento, atributos, self-closing, comentarios, CDATA,
//      declaración XML y entidades. Un regex no sabe anidar y habría sido frágil
//      sobre un fichero forense que debe ser prueba judicial.
// Si el cliente exige después XSD/namespaces, se sustituye por libxmljs sin
// tocar la capa de ETL: todo pasa por parsearXml() → NodoXml.
// ===========================================================================

interface NodoXml {
  nombre: string;
  attrs: Record<string, string>;
  hijos: NodoXml[];
  texto: string;
}

const ENTIDADES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
};

function decodificar(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, ent: string) => {
    if (ent[0] === "#") {
      const cp = ent[1] === "x" || ent[1] === "X"
        ? parseInt(ent.slice(2), 16)
        : parseInt(ent.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return ENTIDADES[ent] ?? m;
  });
}

/**
 * Tamaño máximo del XML ESI aceptado. Defensa en profundidad contra DoS por
 * payload gigante: aunque el body-parser de la API ya acota el JSON entrante,
 * este límite protege al parser aunque se invoque desde otra ruta o suba el
 * límite global. Un export ESI real de un caso balístico no llega a este orden.
 */
export const MAX_XML_BYTES = 10_000_000; // 10 MB
/**
 * Profundidad máxima de anidamiento de elementos. El parser es de descenso
 * recursivo: sin este tope, un XML con decenas de miles de etiquetas anidadas
 * (`<a><a>…`) desbordaría la pila del proceso (RangeError / DoS). La gramática
 * ESI v3.2 (Export→Cases/Exhibits/Hits→campos) no supera ~6 niveles.
 */
export const MAX_PROFUNDIDAD_XML = 256;

/** Parser de descenso recursivo. Lanza Error con posición si el XML no cierra bien. */
export function parsearXml(xml: string): NodoXml {
  // --- Guardas de seguridad previas al parseo (pentest RF-K03) ---
  // 1) DoS por tamaño: se rechaza antes de recorrer nada.
  if (Buffer.byteLength(xml, "utf8") > MAX_XML_BYTES) {
    throw new Error(`XML demasiado grande (máx. ${MAX_XML_BYTES} bytes)`);
  }
  // 2) XXE / DTD / billion-laughs: la gramática ESI v3.2 es CERRADA y SIN DTD
  //    (ver cabecera del módulo). Este parser nunca resuelve entidades externas
  //    ni personalizadas — `decodificar()` sólo conoce las 5 built-in y refs
  //    numéricas — por lo que no es vulnerable a XXE ni a expansión de entidades.
  //    Aun así se rechaza EXPLÍCITAMENTE cualquier DOCTYPE/ENTITY: deja constancia
  //    de la decisión, da un error claro y blinda el módulo frente a cambios
  //    futuros en la decodificación. Un `<!DOCTYPE>`/`<!ENTITY>` no es parte
  //    legítima de un export ESI.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(xml)) {
    throw new Error("XML con DOCTYPE/ENTITY no permitido (posible XXE)");
  }

  let i = 0;
  const n = xml.length;
  let prof = 0; // profundidad de anidamiento en curso (tope MAX_PROFUNDIDAD_XML)

  const saltarEspacios = () => { while (i < n && /\s/.test(xml[i])) i++; };

  // Descarta prólogo: declaración XML, comentarios, doctype, PIs.
  const saltarProlgo = () => {
    for (;;) {
      saltarEspacios();
      if (xml.startsWith("<?", i)) {
        const fin = xml.indexOf("?>", i);
        if (fin < 0) throw new Error("Declaración XML sin cerrar");
        i = fin + 2;
      } else if (xml.startsWith("<!--", i)) {
        const fin = xml.indexOf("-->", i);
        if (fin < 0) throw new Error("Comentario sin cerrar");
        i = fin + 3;
      } else if (xml.startsWith("<!", i)) {
        const fin = xml.indexOf(">", i);
        if (fin < 0) throw new Error("Declaración <!…> sin cerrar");
        i = fin + 1;
      } else break;
    }
  };

  const leerNombre = (): string => {
    const ini = i;
    while (i < n && /[^\s/>=]/.test(xml[i])) i++;
    if (i === ini) throw new Error(`Nombre de etiqueta vacío en la posición ${ini}`);
    return xml.slice(ini, i);
  };

  const leerAtributos = (): Record<string, string> => {
    const attrs: Record<string, string> = {};
    for (;;) {
      saltarEspacios();
      if (i >= n || xml[i] === ">" || xml[i] === "/") return attrs;
      const nombre = leerNombre();
      saltarEspacios();
      if (xml[i] !== "=") { attrs[nombre] = ""; continue; } // atributo sin valor
      i++; // '='
      saltarEspacios();
      const comilla = xml[i];
      if (comilla !== '"' && comilla !== "'") throw new Error(`Atributo ${nombre} sin comillas`);
      i++;
      const ini = i;
      while (i < n && xml[i] !== comilla) i++;
      if (i >= n) throw new Error(`Atributo ${nombre} sin cerrar`);
      attrs[nombre] = decodificar(xml.slice(ini, i));
      i++; // comilla de cierre
    }
  };

  const leerElemento = (): NodoXml => {
    if (xml[i] !== "<") throw new Error(`Se esperaba '<' en la posición ${i}`);
    // Tope de anidamiento: convierte un XML-bomb por profundidad en un error
    // limpio en vez de un desbordamiento de pila (DoS).
    if (++prof > MAX_PROFUNDIDAD_XML) {
      throw new Error(`XML demasiado anidado (máx. ${MAX_PROFUNDIDAD_XML} niveles)`);
    }
    i++;
    const nombre = leerNombre();
    const attrs = leerAtributos();
    saltarEspacios();
    const nodo: NodoXml = { nombre, attrs, hijos: [], texto: "" };

    if (xml.startsWith("/>", i)) { i += 2; prof--; return nodo; }
    if (xml[i] !== ">") throw new Error(`Etiqueta <${nombre}> mal formada`);
    i++;

    const partesTexto: string[] = [];
    for (;;) {
      if (i >= n) throw new Error(`Etiqueta <${nombre}> sin cerrar`);

      if (xml.startsWith("</", i)) {
        i += 2;
        const cierre = leerNombre();
        saltarEspacios();
        if (xml[i] !== ">") throw new Error(`Cierre </${cierre}> mal formado`);
        i++;
        if (cierre !== nombre) throw new Error(`Se esperaba </${nombre}> y se encontró </${cierre}>`);
        nodo.texto = decodificar(partesTexto.join("")).trim();
        prof--;
        return nodo;
      }
      if (xml.startsWith("<![CDATA[", i)) {
        const fin = xml.indexOf("]]>", i);
        if (fin < 0) throw new Error("CDATA sin cerrar");
        partesTexto.push(xml.slice(i + 9, fin)); // el CDATA no se decodifica
        i = fin + 3;
        continue;
      }
      if (xml.startsWith("<!--", i)) {
        const fin = xml.indexOf("-->", i);
        if (fin < 0) throw new Error("Comentario sin cerrar");
        i = fin + 3;
        continue;
      }
      if (xml[i] === "<") { nodo.hijos.push(leerElemento()); continue; }

      const ini = i;
      while (i < n && xml[i] !== "<") i++;
      partesTexto.push(xml.slice(ini, i));
    }
  };

  saltarProlgo();
  if (i >= n) throw new Error("XML vacío");
  const raiz = leerElemento();
  return raiz;
}

// --- helpers de navegación del árbol ---------------------------------------

/** Todos los descendientes con ese nombre (búsqueda en profundidad). */
export function buscarTodos(nodo: NodoXml, nombre: string): NodoXml[] {
  const out: NodoXml[] = [];
  const pila = [...nodo.hijos];
  while (pila.length) {
    const x = pila.pop()!;
    if (x.nombre === nombre) out.push(x);
    else pila.push(...x.hijos); // no se anidan Case dentro de Case
  }
  return out;
}

/**
 * Elementos VIVOS de un bloque: `<Cases><Case>`, `<Exhibits><Exhibit>`, …
 *
 * No se puede usar buscarTodos() sobre la raíz: los bloques de borrado
 * (<RemovedCases>, <RemovedExhibits>, <RemovedHits>) repiten <Case>/<Exhibit>/
 * <Hit> en su interior, y el ETL los daría de alta justo antes de borrarlos.
 * Se acota la búsqueda al contenedor y, si el fichero no lo trae, se recorre la
 * raíz saltando explícitamente los subárboles Removed*.
 */
export function buscarElementos(raiz: NodoXml, contenedor: string, nombre: string): NodoXml[] {
  const bloques = raiz.hijos.filter((h) => h.nombre === contenedor);
  if (bloques.length) return bloques.flatMap((b) => buscarTodos(b, nombre));
  const sinBorrados: NodoXml = { ...raiz, hijos: raiz.hijos.filter((h) => !h.nombre.startsWith("Removed")) };
  return buscarTodos(sinBorrados, nombre);
}

const hijo = (nodo: NodoXml, nombre: string): NodoXml | undefined =>
  nodo.hijos.find((h) => h.nombre === nombre);

/** Texto de un hijo directo (o del atributo homónimo), o null. */
export function txt(nodo: NodoXml | undefined, nombre: string): string | null {
  if (!nodo) return null;
  const h = hijo(nodo, nombre);
  if (h && h.texto) return h.texto;
  const a = nodo.attrs[nombre];
  return a ? a : null;
}

/**
 * Valor de lista del ESI: "código fijo + texto descriptivo". El Anexo C no fija
 * la serialización exacta, así que se aceptan las dos formas habituales de ESI:
 *   <EventType Code="HOM">Homicidio</EventType>
 *   <EventType><Code>HOM</Code><Text>Homicidio</Text></EventType>
 */
export function codigoTexto(nodo: NodoXml | undefined, nombre: string): { codigo: string | null; texto: string | null } {
  if (!nodo) return { codigo: null, texto: null };
  const h = hijo(nodo, nombre);
  // Sin hijo: la única forma posible es el atributo homónimo, que solo da texto.
  if (!h) return { codigo: null, texto: nodo.attrs[nombre] ?? null };
  const codigo = h.attrs["Code"] ?? h.attrs["code"] ?? txt(h, "Code") ?? txt(h, "code") ?? null;
  const texto = h.texto || txt(h, "Text") || txt(h, "Description") || null;
  return { codigo, texto };
}

function boolEsi(v: string | null): boolean | null {
  if (v == null) return null;
  const s = v.trim().toLowerCase();
  if (["true", "1", "yes", "y", "si", "sí"].includes(s)) return true;
  if (["false", "0", "no", "n"].includes(s)) return false;
  return null;
}

/* ISO-8601/UTC según el Anexo C: fechaEsi (fecha-ibis.ts) interpreta la hora sin zona en hora de Chile (F038). */

function intEsi(v: string | null): number {
  const x = parseInt((v ?? "").trim(), 10);
  return Number.isFinite(x) ? x : 0;
}

// --- schemas Zod ------------------------------------------------------------

const CrearCasoSchema = z.object({
  numeroCaso: z.string().min(1).max(60).optional(),
  agenciaOrigenRef: strOpt(120),
  agenciaOrigenNombre: strOpt(200),
  tipoEventoCodigo: strOpt(40),
  tipoEventoTexto: strOpt(160),
  fechaOcurrencia: textOpt,
  investigadorId: uuidOpt,
  supervisorId: uuidOpt,
  peritoBalisticoId: uuidOpt,
  responsableId: uuidOpt,
  unidadId: uuidOpt,
  estado: z.enum(ESTADOS_CASO).optional(),
  restringido: z.coerce.boolean().optional(),
  altoPerfil: z.coerce.boolean().optional(),
  comentario: textOpt,
  descripcion: textOpt,
});
/** El estado del caso solo cambia por la acción «estado» (transiciones controladas, 11.35). */
const ActualizarCasoSchema = CrearCasoSchema.omit({ estado: true }).partial().strict();
const EstadoCasoSchema = z.object({ estado: z.enum(ESTADOS_CASO), motivo: textOpt });

const CrearEvidenciaSchema = z.object({
  tipo: z.enum(TIPOS_ELEMENTO),
  descripcion: textOpt,
  casoId: uuidOpt,
  exhibitNumber: strOpt(60),
  categoriaCodigo: strOpt(40),
  categoriaTexto: strOpt(160),
  calibreCodigo: strOpt(40),
  calibreTexto: strOpt(160),
  firingPinShape: strOpt(160),
  breechFaceClass: strOpt(160),
  marca: strOpt(120),
  composicion: strOpt(120),
  estado: z.enum(ESTADOS_EVIDENCIA).optional(),
  codigoBarras: strOpt(60),
  ubicacion: strOpt(120),
  soporte: z.enum(["fisica", "digital", "mixta"]).optional(),
  documentoId: uuidOpt,
  otId: uuidOpt,
  muestraId: uuidOpt,
  clienteId: uuidOpt,
  peritoId: uuidOpt,
  procedencia: strOpt(200),
  organismoSolicitante: strOpt(200),
  /** 11.31 · oficio, NUE y RUC de la causa (obligatorios al registrar: reglas-saec.ts). */
  nue: strOpt(60),
  oficioNumero: strOpt(60),
  oficioFecha: z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha del oficio AAAA-MM-DD").nullable().optional()),
  oficioUnidad: strOpt(200),
  rucCausa: strOpt(20),
  /** RF-K02.4 · crea la OT automáticamente (exige clienteId). */
  crearOt: z.coerce.boolean().optional(),
});
const ActualizarEvidenciaSchema = CrearEvidenciaSchema.partial();

const COLS_EVIDENCIA: Record<string, string> = {
  tipo: "tipo", descripcion: "descripcion", casoId: "caso_id", exhibitNumber: "exhibit_number",
  categoriaCodigo: "categoria_codigo", categoriaTexto: "categoria_texto",
  calibreCodigo: "calibre_codigo", calibreTexto: "calibre_texto",
  firingPinShape: "firing_pin_shape", breechFaceClass: "breech_face_class",
  marca: "marca", composicion: "composicion", estado: "estado", codigoBarras: "codigo_barras",
  ubicacion: "ubicacion", soporte: "soporte", documentoId: "documento_id",
  otId: "ot_id", muestraId: "muestra_id", clienteId: "cliente_id", peritoId: "perito_id",
  procedencia: "procedencia", organismoSolicitante: "organismo_solicitante",
  nue: "nue", oficioNumero: "oficio_numero", oficioFecha: "oficio_fecha", oficioUnidad: "oficio_unidad", rucCausa: "ruc_causa",
};
const CAST_EVIDENCIA: Record<string, string> = {
  caso_id: "::uuid", documento_id: "::uuid", ot_id: "::uuid",
  muestra_id: "::uuid", cliente_id: "::uuid", perito_id: "::uuid", oficio_fecha: "::date",
};

const CrearArmaSchema = z.object({
  serie: strOpt(80),
  serieBorrada: z.coerce.boolean().optional(),
  marca: strOpt(120),
  modelo: strOpt(120),
  calibre: strOpt(80),
  tipo: z.enum(TIPOS_ARMA),
  estadoRegistral: z.enum(ESTADOS_REGISTRAL).optional(),
  inscripcionDgmn: strOpt(60),
  fechaInscripcionDgmn: textOpt,
  propietarioRegistrado: strOpt(200),
  rutPropietario: strOpt(20),
  estado: z.enum(["en_custodia", "en_analisis", "prestada", "devuelta", "destruida"]).optional(),
  ubicacion: strOpt(120),
  evidenciaId: uuidOpt,
  otId: uuidOpt,               // OT de importación a la que pertenece el arma
  observaciones: textOpt,
});
const ActualizarArmaSchema = CrearArmaSchema.partial();

const COLS_ARMA: Record<string, string> = {
  serie: "serie", serieBorrada: "serie_borrada", marca: "marca", modelo: "modelo",
  calibre: "calibre", tipo: "tipo", estadoRegistral: "estado_registral",
  inscripcionDgmn: "inscripcion_dgmn", fechaInscripcionDgmn: "fecha_inscripcion_dgmn",
  propietarioRegistrado: "propietario_registrado", rutPropietario: "rut_propietario",
  estado: "estado", ubicacion: "ubicacion", evidenciaId: "evidencia_id",
  otId: "ot_id", observaciones: "observaciones",
};
const CAST_ARMA: Record<string, string> = {
  evidencia_id: "::uuid", ot_id: "::uuid", fecha_inscripcion_dgmn: "::date",
};

const CrearMovimientoSchema = z.object({
  evidenciaId: z.string().uuid(),
  evento: z.enum(EVENTOS_CUSTODIA),
  fecha: textOpt,
  desdeUsuarioId: uuidOpt,
  haciaUsuarioId: uuidOpt,
  desdeOrganismo: strOpt(200),
  haciaOrganismo: strOpt(200),
  ubicacionOrigen: strOpt(120),
  ubicacionDestino: strOpt(120),
  motivo: z.string().min(1),
  selloNumero: strOpt(40),
  selloIntegro: z.preprocess(emptyToNull, z.coerce.boolean().nullable().optional()),
  firmaNombre: strOpt(200),
  /** Texto del acta/firma: se guarda su SHA-256, nunca el original. */
  firmaTexto: textOpt,
  firmaElectronicaId: uuidOpt,
  observaciones: textOpt,
});

const CrearPrestamoSchema = z.object({
  tipo: z.enum(["entrega", "devolucion"]).optional(),
  organismoSolicitante: z.string().min(1).max(200),
  solicitanteNombre: z.string().min(1).max(200),
  solicitanteDocumento: strOpt(40),
  motivo: z.string().min(1),
  fechaDevolucionPrevista: textOpt,
  responsableId: uuidOpt,
});

const PeritajeManualSchema = z.object({
  tipo: z.enum(TIPOS_PERITAJE, { errorMap: () => ({ message: "Indique el tipo de peritaje." }) }),
  resultado: z.enum(["concluyente", "no_concluyente", "sin_coincidencia", "pendiente"]).optional(),
  conclusiones: textOpt,
  peritoId: uuidOpt,
  datos: z.record(z.any()).optional(),
});

const ImportarIbisSchema = z.object({
  // El tope de longitud es defensa en profundidad frente a DoS por payload
  // gigante: da un 400 limpio antes de tocar el parser. (MAX_XML_BYTES cuenta
  // bytes UTF-8; aquí se acota nº de caracteres, cota superior barata.)
  xml: z.string().min(1, "El XML es obligatorio").max(MAX_XML_BYTES, "El XML es demasiado grande"),
  nombreArchivo: strOpt(260),
  /** Reprocesa aunque el hash ya exista (RF-K03.4 lo impide por defecto). */
  forzar: z.coerce.boolean().optional(),
});

const IntegracionSchema = z.object({
  origen: z.enum(["dgmn", "aduanas", "fiscalia", "pdi", "ibis"]),
  direccion: z.enum(["entrada", "notificacion"]).optional(),
  tipo: z.string().min(1).max(60),
  referencia: strOpt(120),
  evidenciaId: uuidOpt,
  armaId: uuidOpt,
  casoId: uuidOpt,
  fechaProgramada: textOpt,
  ubicacion: strOpt(120),
  payload: z.record(z.any()).optional(),
});

// ===========================================================================
// Base común: tenant, paginación, auditoría (RF-K09.2)
// ===========================================================================

/**
 * Superficie SQL cruda común a `PrismaClient` y al cliente de transacción que
 * entrega `$transaction`. Permite que los helpers (siguienteCodigo, auditar)
 * funcionen igual dentro y fuera de una transacción sin recurrir a `any`.
 */
type ClienteSql = {
  $queryRawUnsafe<T = unknown>(sql: string, ...valores: any[]): Promise<T>;
  $executeRawUnsafe(sql: string, ...valores: any[]): Promise<number>;
};

abstract class SaecBase {
  protected prisma = new PrismaClient();

  protected tenantId(req: any): string {
    const id = req?.user?.tenantId;
    if (!id) throw new NotFoundException("Tenant no resuelto en el token");
    return id;
  }

  /** IP normalizada para la columna INET (Express devuelve ::ffff:1.2.3.4). */
  protected ip(req: any): string | null {
    const raw: string | undefined = req?.ip ?? req?.socket?.remoteAddress;
    if (!raw) return null;
    return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
  }

  protected paginacion(page?: string, limit?: string) {
    const p = Math.max(1, parseInt(page ?? "1") || 1);
    const l = Math.min(200, Math.max(1, parseInt(limit ?? "100") || 100));
    return { p, l, offset: (p - 1) * l };
  }

  /** RF-K09.2 · registra usuario, fecha/hora e IP de cada acción. */
  protected async auditar(
    req: any, entidad: string, entidadId: string | null, accion: string, detalle: any = {},
    tx: ClienteSql = this.prisma,
  ) {
    await tx.$executeRawUnsafe(
      `INSERT INTO saec_auditoria (tenant_id, entidad, entidad_id, accion, usuario_id, usuario_nombre, ip_origen, detalle)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5::uuid, $6, $7::inet, $8::jsonb)`,
      this.tenantId(req),
      entidad,
      entidadId,
      accion,
      req?.user?.sub ?? req?.user?.id ?? null,
      req?.user?.nombreCompleto ?? req?.user?.username ?? null,
      this.ip(req),
      JSON.stringify(detalle ?? {}),
    );
  }

  /** Una evidencia no se asocia a un caso cerrado o archivado (11.35). */
  protected async exigirCasoAbierto(tenantId: string, casoId: string | null) {
    if (!casoId) return;
    const [c] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT numero_caso, estado FROM saec_caso WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
      casoId, tenantId,
    );
    if (!c) throw new BadRequestException("El caso indicado no existe.");
    if (c.estado === "cerrado" || c.estado === "archivado")
      throw new BadRequestException(`El caso ${c.numero_caso} está ${c.estado}: reábralo antes de asociarle evidencias.`);
  }

  /** Correlativo por tenant sobre un prefijo tipo EV-2026- (el año es el de emisión en Chile). */
  protected async siguienteCodigo(tabla: string, prefijo: string, tenantId: string, tx: ClienteSql = this.prisma) {
    const rows = await tx.$queryRawUnsafe<any[]>(
      `SELECT COALESCE(MAX(NULLIF(regexp_replace(codigo, '^.*-', ''), '')::int), 0) + 1 AS next
         FROM ${tabla}
        WHERE tenant_id = $1::uuid AND codigo LIKE $2`,
      tenantId,
      `${prefijo}%`,
    );
    return `${prefijo}${String(Number(rows[0]?.next ?? 1)).padStart(4, "0")}`;
  }

  /** PATCH dinámico genérico: solo columnas del mapa (nunca entrada del usuario). */
  protected construirSet(d: Record<string, unknown>, cols: Record<string, string>, casts: Record<string, string>, args: any[]) {
    const sets: string[] = [];
    for (const [key, col] of Object.entries(cols)) {
      if (key in d) {
        args.push(d[key] ?? null);
        sets.push(`${col} = $${args.length}${casts[col] ?? ""}`);
      }
    }
    return sets;
  }
}

// ===========================================================================
// RF-K01 · Casos
// ===========================================================================

@ApiTags("saec · casos")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@RequierePermisoCrud({ ver: "caso.ver", crear: "caso.crear", editar: "caso.editar", eliminar: "caso.eliminar" })
@AmbitoUnidad("D11")
@Controller("saec/casos")
export class SaecCasoController extends SaecBase {
  private async cargarPropio(id: string, tenantId: string) {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.*,
              to_jsonb(ui.*) AS investigador,
              to_jsonb(us.*) AS supervisor,
              to_jsonb(up.*) AS perito_balistico,
              (SELECT COUNT(*)::int FROM evidencia e WHERE e.caso_id = c.id AND e.deleted_at IS NULL) AS total_evidencias
         FROM saec_caso c
         LEFT JOIN usuario ui ON ui.id = c.investigador_id
         LEFT JOIN usuario us ON us.id = c.supervisor_id
         LEFT JOIN usuario up ON up.id = c.perito_balistico_id
        WHERE c.id = $1::uuid AND c.tenant_id = $2::uuid AND c.deleted_at IS NULL
        LIMIT 1`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException("Caso no encontrado");
    return rows[0];
  }

  @Get()
  async listar(
    @Query("page") page?: string, @Query("limit") limit?: string,
    @Query("estado") estado?: string, @Query("q") q?: string, @Req() req?: any,
  ) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);

    const filtros: string[] = [];
    const args: any[] = [tenantId];
    if (estado) { args.push(estado); filtros.push(`AND c.estado = $${args.length}`); }
    if (q) { args.push(`%${q}%`); filtros.push(`AND (c.numero_caso ILIKE $${args.length} OR c.agencia_origen_nombre ILIKE $${args.length})`); }
    const where = filtros.join(" ");

    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.*,
              (SELECT COUNT(*)::int FROM evidencia e WHERE e.caso_id = c.id AND e.deleted_at IS NULL) AS total_evidencias
         FROM saec_caso c
        WHERE c.tenant_id = $1::uuid AND c.deleted_at IS NULL ${where}
        ORDER BY c.created_at DESC
        LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      ...args, l, offset,
    );
    const totalRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM saec_caso c
        WHERE c.tenant_id = $1::uuid AND c.deleted_at IS NULL ${where}`,
      ...args,
    );
    return { data, meta: { page: p, limit: l, total: Number(totalRows[0]?.total ?? 0) } };
  }

  @Get(":id")
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const caso = await this.cargarPropio(id, tenantId);
    const evidencias = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM evidencia WHERE tenant_id = $1::uuid AND caso_id = $2::uuid AND deleted_at IS NULL ORDER BY codigo`,
      tenantId, id,
    );
    const comentarios = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT cc.*, u.nombre_completo AS autor_nombre
         FROM saec_caso_comentario cc
         LEFT JOIN usuario u ON u.id = cc.autor_id
        WHERE cc.tenant_id = $1::uuid AND cc.caso_id = $2::uuid AND cc.deleted_at IS NULL
        ORDER BY cc.created_at DESC`,
      tenantId, id,
    );
    const transiciones = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT t.desde, t.hacia, t.motivo, t.created_at, u.nombre_completo AS usuario_nombre
         FROM saec_caso_transicion t LEFT JOIN usuario u ON u.id = t.usuario_id
        WHERE t.tenant_id = $1::uuid AND t.caso_id = $2::uuid ORDER BY t.created_at DESC`,
      tenantId, id,
    );
    return { ...caso, evidencias, comentarios, transiciones };
  }

  /** 11.35 · cambio de estado controlado (abierto → en proceso → cerrado → archivado; reabrir con motivo). */
  @Post(":id/estado")
  @RequierePermiso("caso.editar")
  async cambiarEstado(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = EstadoCasoSchema.parse(body);
    return this.prisma.$transaction(async (tx: ClienteSql) => {
      const [c] = await tx.$queryRawUnsafe<any[]>(
        `SELECT id, estado FROM saec_caso WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL FOR UPDATE`,
        id, tenantId,
      );
      if (!c) throw new NotFoundException("Caso no encontrado");
      const [n] = await tx.$queryRawUnsafe<any[]>(
        `SELECT COUNT(*)::int AS n FROM evidencia WHERE tenant_id = $1::uuid AND caso_id = $2::uuid AND deleted_at IS NULL AND estado = 'prestada'`,
        tenantId, id,
      );
      const errores = erroresTransicionCaso(c.estado, d.estado, { motivo: (d.motivo as string) ?? null, evidenciasPrestadas: Number(n?.n ?? 0) });
      if (errores.length) throw new BadRequestException(errores.join(" "));
      const rows = await tx.$queryRawUnsafe<any[]>(
        `UPDATE saec_caso SET estado = $3 WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
        id, tenantId, d.estado,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO saec_caso_transicion (tenant_id, caso_id, desde, hacia, motivo, usuario_id)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid)`,
        tenantId, id, c.estado, d.estado, (d.motivo as string) || null, req?.user?.sub ?? null,
      );
      await this.auditar(req, "caso", id, "editar", { estado: { desde: c.estado, hacia: d.estado }, motivo: d.motivo ?? null }, tx);
      return rows[0];
    });
  }

  @Post()
  async crear(@Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = CrearCasoSchema.parse(body);
    if (d.estado && d.estado !== "abierto") throw new BadRequestException("Un caso nuevo nace abierto; después se cambia su estado con la acción «estado».");
    // saec_caso no tiene columna `codigo`: su correlativo va sobre numero_caso.
    const numero = d.numeroCaso ?? (await this.correlativoCaso(tenantId));

    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO saec_caso
         (tenant_id, numero_caso, agencia_origen_ref, agencia_origen_nombre, tipo_evento_codigo,
          tipo_evento_texto, fecha_ocurrencia, investigador_id, supervisor_id, perito_balistico_id,
          responsable_id, unidad_id, estado, restringido, alto_perfil, comentario, origen, created_by, descripcion)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::timestamptz, $8::uuid, $9::uuid, $10::uuid,
               $11::uuid, $12::uuid, $13, $14, $15, $16, 'manual', $17::uuid, $18)
       RETURNING *`,
      tenantId, numero, d.agenciaOrigenRef ?? null, d.agenciaOrigenNombre ?? null,
      d.tipoEventoCodigo ?? null, d.tipoEventoTexto ?? null, d.fechaOcurrencia ?? null,
      d.investigadorId ?? null, d.supervisorId ?? null, d.peritoBalisticoId ?? null,
      d.responsableId ?? null, d.unidadId ?? null, "abierto",
      d.restringido ?? false, d.altoPerfil ?? false, d.comentario ?? null,
      req?.user?.sub ?? null, d.descripcion ?? null,
    );
    await this.auditar(req, "caso", rows[0].id, "crear", { numeroCaso: numero });
    return rows[0];
  }

  /** CASO-<año>-NNNN por tenant. */
  private async correlativoCaso(tenantId: string) {
    const anio = anioChile();
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COALESCE(MAX(split_part(numero_caso, '-', 3)::int), 0) + 1 AS next
         FROM saec_caso WHERE tenant_id = $1::uuid AND numero_caso LIKE $2`,
      tenantId, `CASO-${anio}-%`,
    );
    return `CASO-${anio}-${String(Number(rows[0]?.next ?? 1)).padStart(4, "0")}`;
  }

  @Patch(":id")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    if (body && typeof body === "object" && "estado" in body)
      throw new BadRequestException("El estado del caso se cambia con la acción «Cambiar estado» (POST /saec/casos/:id/estado).");
    const d = ActualizarCasoSchema.parse(body) as Record<string, unknown>;
    await this.cargarPropio(id, tenantId);

    const cols: Record<string, string> = {
      numeroCaso: "numero_caso", agenciaOrigenRef: "agencia_origen_ref",
      agenciaOrigenNombre: "agencia_origen_nombre", tipoEventoCodigo: "tipo_evento_codigo",
      tipoEventoTexto: "tipo_evento_texto", fechaOcurrencia: "fecha_ocurrencia",
      investigadorId: "investigador_id", supervisorId: "supervisor_id",
      peritoBalisticoId: "perito_balistico_id", responsableId: "responsable_id",
      unidadId: "unidad_id", restringido: "restringido",
      altoPerfil: "alto_perfil", comentario: "comentario", descripcion: "descripcion",
    };
    const casts: Record<string, string> = {
      fecha_ocurrencia: "::timestamptz", investigador_id: "::uuid", supervisor_id: "::uuid",
      perito_balistico_id: "::uuid", responsable_id: "::uuid", unidad_id: "::uuid",
    };
    const args: any[] = [id, tenantId];
    const sets = this.construirSet(d, cols, casts, args);
    if (!sets.length) return this.cargarPropio(id, tenantId);

    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE saec_caso SET ${sets.join(", ")}
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL
        RETURNING *`,
      ...args,
    );
    await this.auditar(req, "caso", id, "editar", d);
    return rows[0];
  }

  @Delete(":id")
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    await this.cargarPropio(id, tenantId);
    const usadas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS n FROM evidencia WHERE tenant_id = $1::uuid AND caso_id = $2::uuid AND deleted_at IS NULL`,
      tenantId, id,
    );
    if (Number(usadas[0]?.n ?? 0) > 0) {
      throw new BadRequestException("El caso tiene evidencias asociadas; primero deben darse de baja o reasignarse.");
    }
    await this.prisma.$executeRawUnsafe(
      `UPDATE saec_caso SET deleted_at = now() WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
      id, tenantId,
    );
    await this.auditar(req, "caso", id, "eliminar");
    return { ok: true };
  }

  /** RF-K01.4 · comentarios del caso. */
  @Post(":id/comentarios")
  @RequierePermiso("caso.editar")
  async comentar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const { texto } = z.object({ texto: z.string().min(1) }).parse(body);
    await this.cargarPropio(id, tenantId);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO saec_caso_comentario (tenant_id, caso_id, texto, autor_id)
       VALUES ($1::uuid, $2::uuid, $3, $4::uuid) RETURNING *`,
      tenantId, id, texto, req?.user?.sub ?? null,
    );
    await this.auditar(req, "caso", id, "editar", { comentario: true });
    return rows[0];
  }
}

// ===========================================================================
// RF-K02 / RF-K04 / RF-K09.1 · Evidencias (elementos)
// ===========================================================================

@ApiTags("saec · evidencias")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@RequierePermisoCrud({
  ver: "evidencia.ver", crear: "evidencia.crear",
  editar: "evidencia.editar", eliminar: "evidencia.eliminar",
})
@AmbitoUnidad("D11")
@Controller("evidencias")
export class EvidenciaController extends SaecBase {
  private async cargarPropia(id: string, tenantId: string) {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.*,
              to_jsonb(c.*)  AS caso,
              to_jsonb(cl.*) AS cliente,
              to_jsonb(p.*)  AS perito,
              to_jsonb(ot.*) AS ot
         FROM evidencia e
         LEFT JOIN saec_caso c    ON c.id = e.caso_id
         LEFT JOIN cliente cl     ON cl.id = e.cliente_id
         LEFT JOIN usuario p      ON p.id = e.perito_id
         LEFT JOIN orden_trabajo ot ON ot.id = e.ot_id
        WHERE e.id = $1::uuid AND e.tenant_id = $2::uuid AND e.deleted_at IS NULL
        LIMIT 1`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException("Evidencia no encontrada");
    return rows[0];
  }

  @Get()
  async listar(
    @Query("page") page?: string, @Query("limit") limit?: string,
    @Query("estado") estado?: string, @Query("tipo") tipo?: string,
    @Query("casoId") casoId?: string, @Query("ubicacion") ubicacion?: string,
    @Query("q") q?: string, @Req() req?: any,
  ) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);

    const filtros: string[] = [];
    const args: any[] = [tenantId];
    if (estado) { args.push(estado); filtros.push(`AND e.estado = $${args.length}`); }
    if (tipo) { args.push(tipo); filtros.push(`AND e.tipo = $${args.length}`); }
    if (casoId) { args.push(casoId); filtros.push(`AND e.caso_id = $${args.length}::uuid`); }
    if (ubicacion) { args.push(ubicacion); filtros.push(`AND e.ubicacion = $${args.length}`); }
    if (q) {
      args.push(`%${q}%`);
      filtros.push(`AND (e.codigo ILIKE $${args.length} OR e.descripcion ILIKE $${args.length}
                        OR e.exhibit_number ILIKE $${args.length} OR e.codigo_barras ILIKE $${args.length})`);
    }
    const where = filtros.join(" ");

    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.*, to_jsonb(c.*) AS caso
         FROM evidencia e
         LEFT JOIN saec_caso c ON c.id = e.caso_id
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL ${where}
        ORDER BY e.created_at DESC
        LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      ...args, l, offset,
    );
    const totalRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM evidencia e
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL ${where}`,
      ...args,
    );
    return { data, meta: { page: p, limit: l, total: Number(totalRows[0]?.total ?? 0) } };
  }

  /** RF-K04.2 · inventario de bodega y control de existencias. */
  @Get("inventario")
  async inventario(@Req() req: any) {
    const tenantId = this.tenantId(req);
    const porUbicacion = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COALESCE(e.ubicacion, '(sin ubicación)') AS ubicacion,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE e.estado = 'prestada')::int AS prestadas
         FROM evidencia e
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL
        GROUP BY e.ubicacion
        ORDER BY 1`,
      tenantId,
    );
    const porTipo = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.tipo, COUNT(*)::int AS total
         FROM evidencia e
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL
        GROUP BY e.tipo ORDER BY 2 DESC`,
      tenantId,
    );
    const porEstado = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.estado, COUNT(*)::int AS total
         FROM evidencia e
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL
        GROUP BY e.estado ORDER BY 2 DESC`,
      tenantId,
    );
    return { data: { porUbicacion, porTipo, porEstado } };
  }

  /**
   * «¿Dónde está?» · por serie del arma, código de la evidencia, código de barras
   * o el Nº / UUID que trae un hit de IBIS: cada evidencia con su ubicación
   * (texto), su estado y, si está prestada, a quién y hasta cuándo.
   */
  @Get("donde-esta")
  @RequierePermiso("evidencia.ver")
  async dondeEsta(@Query("q") q: string | undefined, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const { texto, serie } = normalizarBusqueda(q ?? "");
    if (texto.length < 2) throw new BadRequestException("Escriba al menos 2 caracteres: serie del arma, código de evidencia o Nº IBIS.");
    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.id, e.codigo, e.codigo_barras, e.tipo, e.exhibit_number, e.uuid_ibis, e.estado, e.ubicacion, e.hit_count,
              e.fecha_disparo, e.descripcion, ot.codigo AS ot_codigo, ot.id AS ot_id,
              COALESCE(a.serie, a2.serie) AS serie, COALESCE(a.marca, a2.marca) AS marca, COALESCE(a.modelo, a2.modelo) AS modelo,
              COALESCE(a.calibre, a2.calibre, e.calibre_texto) AS calibre,
              (SELECT json_build_object('codigo', p.codigo, 'organismo', p.organismo_solicitante, 'solicitante', p.solicitante_nombre,
                                        'receptor', p.receptor_nombre, 'entregado', p.entregado_at, 'devolucion', p.fecha_devolucion_prevista,
                                        'estado', p.estado)
                 FROM evidencia_prestamo p
                WHERE p.evidencia_id = e.id AND p.deleted_at IS NULL AND p.estado IN ('solicitado', 'aprobado', 'entregado')
                ORDER BY p.created_at DESC LIMIT 1) AS prestamo
         FROM evidencia e
         LEFT JOIN arma a ON a.id = e.arma_id
         LEFT JOIN arma a2 ON a2.evidencia_id = e.id AND a2.deleted_at IS NULL
         LEFT JOIN orden_trabajo ot ON ot.id = e.ot_id
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL
          AND (upper(e.codigo) = upper($2) OR upper(e.codigo_barras) = upper($2) OR upper(e.exhibit_number) = upper($2)
               OR e.uuid_ibis = $2
               OR ($3 <> '' AND (upper(regexp_replace(COALESCE(a.serie, ''), '[^A-Za-z0-9]', '', 'g')) = $3
                                 OR upper(regexp_replace(COALESCE(a2.serie, ''), '[^A-Za-z0-9]', '', 'g')) = $3)))
        ORDER BY e.fecha_disparo NULLS LAST, e.codigo
        LIMIT 50`,
      tenantId, texto, serie,
    );
    await this.auditar(req, "evidencia", null, "ver", { accion: "donde_esta", q: texto, encontradas: data.length });
    return { data, meta: { total: data.length } };
  }

  /** Fichas imprimibles (tipo biblioteca) de una o varias evidencias, o de todas las de una OT. */
  @Get("fichas")
  @RequierePermiso("evidencia.ver")
  @Header("Content-Type", "text/html; charset=utf-8")
  @Header("Cache-Control", "private, no-store")
  async fichas(@Query("ids") ids: string | undefined, @Query("otId") otId: string | undefined, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const lista = (ids ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (lista.some((x) => !UUID_RE.test(x)) || (otId && !UUID_RE.test(otId))) throw new BadRequestException("Identificador no válido.");
    if (!lista.length && !otId) throw new BadRequestException("Indique las evidencias (ids) o la OT (otId).");
    const filas = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.codigo, e.codigo_barras, e.tipo, e.exhibit_number, e.uuid_ibis, e.ubicacion, e.hit_count, e.fecha_disparo,
              ot.codigo AS ot, COALESCE(a.serie, a2.serie) AS serie, COALESCE(a.marca, a2.marca) AS marca,
              COALESCE(a.modelo, a2.modelo) AS modelo, COALESCE(a.calibre, a2.calibre, e.calibre_texto) AS calibre
         FROM evidencia e
         LEFT JOIN arma a ON a.id = e.arma_id
         LEFT JOIN arma a2 ON a2.evidencia_id = e.id AND a2.deleted_at IS NULL
         LEFT JOIN orden_trabajo ot ON ot.id = e.ot_id
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL
          AND (e.id = ANY($2::uuid[]) OR ($3::uuid IS NOT NULL AND e.ot_id = $3::uuid))
        ORDER BY COALESCE(a.serie, a2.serie), e.tipo DESC, e.codigo
        LIMIT 500`,
      tenantId, lista, otId ?? null,
    );
    if (!filas.length) throw new NotFoundException("No hay evidencias para imprimir.");
    const fichas: FichaEvidencia[] = filas.map((f) => ({
      codigo: f.codigo, codigoBarras: f.codigo_barras, tipo: f.tipo, exhibit: f.exhibit_number, uuidIbis: f.uuid_ibis,
      serie: f.serie, marca: f.marca, modelo: f.modelo, calibre: f.calibre, ot: f.ot,
      fechaDisparo: f.fecha_disparo ? fmtFechaHora(f.fecha_disparo) : null, ubicacion: f.ubicacion, hitCount: Number(f.hit_count ?? 0),
    }));
    return paginaFichas("Fichas de evidencias", fichas, fmtFechaHora(new Date()));
  }

  /** RF-K04.4 · escaneo de código de barras para identificación rápida. */
  @Get("barras/:codigo")
  async porCodigoBarras(@Param("codigo") codigo: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT e.*, to_jsonb(c.*) AS caso
         FROM evidencia e
         LEFT JOIN saec_caso c ON c.id = e.caso_id
        WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL
          AND (e.codigo_barras = $2 OR e.codigo = $2)
        LIMIT 1`,
      tenantId, codigo,
    );
    if (!rows.length) throw new NotFoundException("No hay ninguna evidencia con ese código");
    return rows[0];
  }

  /** RF-K09.1 · ficha de solo lectura con el historial completo del proceso. */
  @Get(":id")
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const evidencia = await this.cargarPropia(id, tenantId);

    const [movimientos, peritajes, hits, prestamos, certificados, arma, auditoria] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT m.*, du.nombre_completo AS desde_usuario, hu.nombre_completo AS hacia_usuario
           FROM evidencia_movimiento m
           LEFT JOIN usuario du  ON du.id = m.desde_usuario_id
           LEFT JOIN usuario hu  ON hu.id = m.hacia_usuario_id
          WHERE m.tenant_id = $1::uuid AND m.evidencia_id = $2::uuid
          ORDER BY m.fecha ASC`,
        tenantId, id),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT p.*, u.nombre_completo AS perito_nombre
           FROM peritaje_balistico p
           LEFT JOIN usuario u ON u.id = p.perito_id
          WHERE p.tenant_id = $1::uuid AND p.evidencia_id = $2::uuid AND p.deleted_at IS NULL
          ORDER BY p.fecha_peritaje DESC`,
        tenantId, id),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT h.*, ea.codigo AS evidencia_a_codigo, eb.codigo AS evidencia_b_codigo
           FROM ibis_hit h
           LEFT JOIN evidencia ea ON ea.id = h.evidencia_a_id
           LEFT JOIN evidencia eb ON eb.id = h.evidencia_b_id
          WHERE h.tenant_id = $1::uuid AND h.deleted_at IS NULL
            AND (h.evidencia_a_id = $2::uuid OR h.evidencia_b_id = $2::uuid)
          ORDER BY h.score DESC NULLS LAST`,
        tenantId, id),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM evidencia_prestamo
          WHERE tenant_id = $1::uuid AND evidencia_id = $2::uuid AND deleted_at IS NULL
          ORDER BY created_at DESC`,
        tenantId, id),
      this.prisma.$queryRawUnsafe<any[]>(
        // firmado_fea: ya tiene su versión firmada con FEA (docs/FLUJO_FEA_DOCUMENTOS.md).
        `SELECT c.id, c.codigo, c.codigo_verificacion, c.hash_documento, c.estado, c.emitido_at,
                EXISTS (SELECT 1 FROM documento_fea_archivo x
                         WHERE x.origen = 'saec' AND x.documento_id = c.id AND x.clase = 'firmado' AND x.vigente) AS firmado_fea
           FROM saec_certificado c
          WHERE c.tenant_id = $1::uuid AND c.evidencia_id = $2::uuid AND c.deleted_at IS NULL
          ORDER BY c.emitido_at DESC`,
        tenantId, id),
      this.prisma.$queryRawUnsafe<any[]>(
        // F046: el arma de la evidencia (vínculo inverso) o el arma de la que salió el disparo de prueba (evidencia.arma_id).
        `SELECT * FROM arma
          WHERE tenant_id = $1::uuid AND deleted_at IS NULL
            AND (evidencia_id = $2::uuid OR id = (SELECT arma_id FROM evidencia WHERE id = $2::uuid))
          ORDER BY (evidencia_id = $2::uuid) DESC NULLS LAST
          LIMIT 1`,
        tenantId, id),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT accion, usuario_nombre, ip_origen, created_at, detalle
           FROM saec_auditoria
          WHERE tenant_id = $1::uuid AND entidad = 'evidencia' AND entidad_id = $2::uuid
          ORDER BY created_at DESC LIMIT 100`,
        tenantId, id),
    ]);
    const adjuntos = await listarAdjuntos(this.prisma as any, tenantId, "peritaje", peritajes.map((p: any) => p.id));
    for (const p of peritajes) p.adjuntos = adjuntos.filter((a: any) => a.entidadId === p.id);
    const hoy = hoyChile();
    for (const p of prestamos)
      p.vencido = prestamoVencido({ estado: p.estado, fechaDevolucionPrevista: diaChile(p.fecha_devolucion_prevista) }, hoy);

    return {
      ...evidencia,
      arma: arma[0] ?? null,
      movimientos, peritajes, hits, prestamos, certificados, auditoria,
    };
  }

  @Post()
  async crear(@Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = CrearEvidenciaSchema.parse(body);
    const faltan = erroresIngresoEvidencia(d, hoyChile());
    if (faltan.length) throw new BadRequestException(faltan.join(" "));
    const nueRepetido = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT codigo FROM evidencia WHERE tenant_id = $1::uuid AND upper(nue) = upper($2) AND deleted_at IS NULL LIMIT 1`,
      tenantId, d.nue!.trim(),
    );
    if (nueRepetido[0]) throw new ConflictException(`El NUE ${d.nue} ya está registrado en la evidencia ${nueRepetido[0].codigo}.`);
    await this.exigirCasoAbierto(tenantId, d.casoId ?? null);
    if (d.crearOt && !d.clienteId) {
      throw new BadRequestException("Para crear la OT automáticamente (RF-K02.4) hace falta un clienteId.");
    }

    return this.prisma.$transaction(async (tx: ClienteSql) => {
      const codigo = await this.siguienteCodigo("evidencia", `EV-${anioChile()}-`, tenantId, tx);

      // RF-K02.4 · creación automática de la OT.
      let otId = d.otId ?? null;
      if (d.crearOt && !otId) {
        // Mismo correlativo atómico que el resto de las OT (common/codigo.ts):
        // con MAX()+1 propio, el SAEC y el alta normal se pisaban el código.
        const codOt = await generarCodigoOt(tx, tenantId);
        // `orden_trabajo` viene del modelo Prisma: su id NO tiene DEFAULT
        // gen_random_uuid() y la tabla no tiene columna created_by.
        // Laboratorio responsable: toda OT del SAEC nace en la Delegación Nº 11
        // (unidad D11). Sin él, el personal de la Delegación no la vería.
        const d11 = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT id FROM unidad WHERE tenant_id = $1::uuid AND codigo = $2 AND activa LIMIT 1`,
          tenantId, CODIGO_UNIDAD_SAEC,
        );
        if (!d11[0])
          throw new BadRequestException(
            `No existe la unidad ${CODIGO_UNIDAD_SAEC} (Delegación Nº 11) activa: no se puede crear la OT del SAEC sin laboratorio responsable.`,
          );
        const ot = await tx.$queryRawUnsafe<any[]>(
          `INSERT INTO orden_trabajo (id, tenant_id, codigo, cliente_id, prioridad, fecha_recepcion,
                                      solicitante, origen_trabajo, estado, notas, created_at, updated_at,
                                      unidad_principal, unidad_asignada_por, unidad_asignada_at)
           VALUES (gen_random_uuid(), $1::uuid, $2, $3::uuid, 'normal', now(), $4, 'SAEC', 'recepcionada', $5, now(), now(),
                   $6::uuid, $7::uuid, now())
           RETURNING id`,
          tenantId, codOt, d.clienteId, d.organismoSolicitante ?? null,
          `OT generada automáticamente por el SAEC para la evidencia ${codigo} (RF-K02.4).`,
          d11[0].id, req?.user?.sub ?? null,
        );
        otId = ot[0].id;
        // B-010 (frente c1): la OT del SAEC también nace con su fecha de compromiso.
        await fijarPlazoPorDefecto(tx, tenantId, otId!);
        await tx.$executeRawUnsafe(
          `INSERT INTO ot_historial (tenant_id, ot_id, tipo, detalle, usuario_id)
           VALUES ($1::uuid, $2::uuid, 'laboratorio', $3::jsonb, $4::uuid)`,
          tenantId, otId,
          JSON.stringify({ origen: "saec", hacia: { id: d11[0].id, codigo: CODIGO_UNIDAD_SAEC } }),
          req?.user?.sub ?? null,
        );
      }

      // RF-K02.2 · código de barras único por elemento (por defecto, el NUE).
      const codigoBarras = d.codigoBarras ?? d.nue?.trim() ?? codigo;

      const rows = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO evidencia
           (tenant_id, codigo, caso_id, exhibit_number, tipo, descripcion, categoria_codigo,
            categoria_texto, calibre_codigo, calibre_texto, firing_pin_shape, breech_face_class,
            marca, composicion, estado, codigo_barras, ubicacion, soporte, documento_id,
            ot_id, muestra_id, cliente_id, perito_id, procedencia, organismo_solicitante, created_by,
            nue, oficio_numero, oficio_fecha, oficio_unidad, ruc_causa)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
                 $16, $17, $18, $19::uuid, $20::uuid, $21::uuid, $22::uuid, $23::uuid, $24, $25, $26::uuid,
                 $27, $28, $29::date, $30, $31)
         RETURNING *`,
        tenantId, codigo, d.casoId ?? null, d.exhibitNumber ?? null, d.tipo, d.descripcion ?? null,
        d.categoriaCodigo ?? null, d.categoriaTexto ?? null, d.calibreCodigo ?? null, d.calibreTexto ?? null,
        d.firingPinShape ?? null, d.breechFaceClass ?? null, d.marca ?? null, d.composicion ?? null,
        d.estado ?? "ingresada", codigoBarras, d.ubicacion ?? null, d.soporte ?? "fisica",
        d.documentoId ?? null, otId, d.muestraId ?? null, d.clienteId ?? null, d.peritoId ?? null,
        d.procedencia ?? null, d.organismoSolicitante ?? d.oficioUnidad ?? null, req?.user?.sub ?? null,
        d.nue!.trim(), d.oficioNumero!.trim(), d.oficioFecha ?? null, d.oficioUnidad!.trim(), d.rucCausa?.trim().toUpperCase() ?? null,
      );
      const evidencia = rows[0];

      // RF-K05.1 · el ingreso abre la cadena de custodia.
      await tx.$executeRawUnsafe(
        `INSERT INTO evidencia_movimiento
           (tenant_id, evidencia_id, evento, desde_organismo, hacia_organismo, ubicacion_destino,
            motivo, registrado_por, ip_origen)
         VALUES ($1::uuid, $2::uuid, 'entrada', $3, 'IDIC · Bodega de evidencias', $4, $5, $6::uuid, $7::inet)`,
        tenantId, evidencia.id, d.oficioUnidad ?? d.organismoSolicitante ?? d.procedencia ?? null,
        d.ubicacion ?? null, `Ingreso de la evidencia por oficio Nº ${d.oficioNumero} (NUE ${d.nue}).`,
        req?.user?.sub ?? null, this.ip(req),
      );

      // RF-K02.4 · notificación al perito/analista asignado. El núcleo no tiene
      // tabla de notificaciones, así que se encola como evento de integración
      // (misma tabla que usa RF-K08.3 para notificar a entidades).
      if (d.peritoId) {
        await tx.$executeRawUnsafe(
          `INSERT INTO saec_integracion_evento (tenant_id, origen, direccion, tipo, evidencia_id, caso_id, payload)
           VALUES ($1::uuid, 'ibis', 'notificacion', 'notificacion_perito', $2::uuid, $3::uuid, $4::jsonb)`,
          tenantId, evidencia.id, d.casoId ?? null,
          JSON.stringify({ peritoId: d.peritoId, evidencia: codigo, otId, motivo: "Asignación de elemento (RF-K02.4)" }),
        );
      }

      await this.auditar(req, "evidencia", evidencia.id, "crear", { codigo, tipo: d.tipo, otId }, tx);
      return evidencia;
    });
  }

  @Patch(":id")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = ActualizarEvidenciaSchema.parse(body) as Record<string, unknown>;
    const antes = await this.cargarPropia(id, tenantId);
    if (typeof d.nue === "string" && d.nue.trim()) {
      const otra = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT codigo FROM evidencia WHERE tenant_id = $1::uuid AND upper(nue) = upper($2) AND id <> $3::uuid AND deleted_at IS NULL LIMIT 1`,
        tenantId, d.nue.trim(), id,
      );
      if (otra[0]) throw new ConflictException(`El NUE ${d.nue} ya está registrado en la evidencia ${otra[0].codigo}.`);
    }
    if (typeof d.casoId === "string" && d.casoId !== antes.caso_id) await this.exigirCasoAbierto(tenantId, d.casoId);
    if (typeof d.rucCausa === "string" && d.rucCausa.trim() && !RUC_RE.test(d.rucCausa.trim()))
      throw new BadRequestException("El RUC de la causa tiene la forma NNNNNNNNNN-D.");

    const args: any[] = [id, tenantId];
    const sets = this.construirSet(d, COLS_EVIDENCIA, CAST_EVIDENCIA, args);
    if (!sets.length) return this.cargarPropia(id, tenantId);

    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE evidencia SET ${sets.join(", ")}
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL
        RETURNING *`,
      ...args,
    );

    // RF-K05.1 · un cambio de ubicación por la ficha también deja rastro.
    if ("ubicacion" in d && d.ubicacion !== antes.ubicacion) {
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO evidencia_movimiento
           (tenant_id, evidencia_id, evento, ubicacion_origen, ubicacion_destino, motivo, registrado_por, ip_origen)
         VALUES ($1::uuid, $2::uuid, 'cambio_ubicacion', $3, $4, $5, $6::uuid, $7::inet)`,
        tenantId, id, antes.ubicacion ?? null, (d.ubicacion as string) ?? null,
        "Cambio de ubicación registrado desde la ficha de la evidencia.",
        req?.user?.sub ?? null, this.ip(req),
      );
    }
    await this.auditar(req, "evidencia", id, "editar", d);
    return rows[0];
  }

  @Delete(":id")
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const e = await this.cargarPropia(id, tenantId);
    if (e.estado === "prestada") {
      throw new BadRequestException("No se puede dar de baja una evidencia que está prestada; regístrese primero la devolución.");
    }
    await this.prisma.$executeRawUnsafe(
      `UPDATE evidencia SET deleted_at = now() WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
      id, tenantId,
    );
    await this.auditar(req, "evidencia", id, "eliminar", { codigo: e.codigo });
    return { ok: true };
  }

  /** RF-K03.5 · registro manual de resultados (elementos no balísticos). */
  @Post(":id/peritaje")
  @RequierePermiso("peritaje.registrar")
  async peritajeManual(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = PeritajeManualSchema.parse(body);
    await this.cargarPropia(id, tenantId);

    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO peritaje_balistico
         (tenant_id, evidencia_id, origen, resultado, conclusiones, perito_id, datos)
       VALUES ($1::uuid, $2::uuid, 'manual', $3, $4, $5::uuid, $6::jsonb)
       RETURNING *`,
      tenantId, id, d.resultado ?? "pendiente", d.conclusiones ?? null,
      d.peritoId ?? req?.user?.sub ?? null, JSON.stringify({ ...(d.datos ?? {}), tipo: d.tipo, tipoNombre: NOMBRE_TIPO_PERITAJE[d.tipo] }),
    );
    await this.prisma.$executeRawUnsafe(
      `UPDATE evidencia SET estado = 'analizada'
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND estado IN ('ingresada', 'en_analisis')`,
      id, tenantId,
    );
    await this.auditar(req, "evidencia", id, "editar", { peritajeManual: true, resultado: d.resultado });
    return rows[0];
  }

  /** 11.34 · adjunto del peritaje (PDF, PNG o JPEG). */
  @Post(":id/peritajes/:peritajeId/adjuntos")
  @RequierePermiso("peritaje.registrar")
  @UseInterceptors(SUBIDA_ADJUNTO)
  async adjuntarPeritaje(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("peritajeId", ParseUUIDPipe) peritajeId: string,
    @UploadedFile() archivo: ArchivoAdjunto | undefined,
    @Req() req: any,
  ) {
    const tenantId = this.tenantId(req);
    await this.cargarPropia(id, tenantId);
    const [p] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id FROM peritaje_balistico WHERE id = $1::uuid AND evidencia_id = $2::uuid AND tenant_id = $3::uuid AND deleted_at IS NULL`,
      peritajeId, id, tenantId,
    );
    if (!p) throw new NotFoundException("Peritaje no encontrado en esta evidencia.");
    const a = await guardarAdjunto(this.prisma as any, { tenantId, entidad: "peritaje", entidadId: peritajeId, clase: "peritaje", archivo, usuarioId: req?.user?.sub ?? null });
    await this.auditar(req, "evidencia", id, "editar", { adjuntoPeritaje: a.nombre, hash: a.hash });
    return a;
  }

  @Get(":id/adjuntos/:adjuntoId")
  async descargarAdjunto(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("adjuntoId", ParseUUIDPipe) adjuntoId: string,
    @Req() req: any,
    @Res() res: Response,
  ) {
    const tenantId = this.tenantId(req);
    await this.cargarPropia(id, tenantId);
    const a = await leerAdjunto(this.prisma as any, tenantId, ["peritaje"], adjuntoId);
    const [p] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT 1 FROM peritaje_balistico WHERE id = $1::uuid AND evidencia_id = $2::uuid AND tenant_id = $3::uuid`,
      a.entidadId, id, tenantId,
    );
    if (!p) throw new NotFoundException("Adjunto no encontrado.");
    res.set(cabecerasAdjunto(a));
    res.end(a.datos);
  }

  /** RF-K06.1 · formulario de solicitud de entrega/devolución. */
  @Post(":id/prestamos")
  @RequierePermiso("evidencia.prestar")
  async solicitarPrestamo(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = CrearPrestamoSchema.parse(body);
    const faltan = erroresSolicitudPrestamo(d, hoyChile());
    if (faltan.length) throw new BadRequestException(faltan.join(" "));
    const e = await this.cargarPropia(id, tenantId);
    if (d.tipo !== "devolucion" && e.estado === "prestada") {
      throw new BadRequestException("La evidencia ya está prestada.");
    }

    const codigo = await this.siguienteCodigo("evidencia_prestamo", `PRE-${anioChile()}-`, tenantId);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO evidencia_prestamo
         (tenant_id, evidencia_id, codigo, tipo, organismo_solicitante, solicitante_nombre,
          solicitante_documento, motivo, fecha_devolucion_prevista, responsable_id, estado, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9::date, $10::uuid, 'solicitado', $11::uuid)
       RETURNING *`,
      tenantId, id, codigo, d.tipo ?? "entrega", d.organismoSolicitante, d.solicitanteNombre,
      d.solicitanteDocumento ?? null, d.motivo, d.fechaDevolucionPrevista ?? null,
      d.responsableId ?? null, req?.user?.sub ?? null,
    );

    // RF-K06.2 · notificación al responsable.
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO saec_integracion_evento (tenant_id, origen, direccion, tipo, evidencia_id, referencia, payload)
       VALUES ($1::uuid, $2, 'notificacion', 'notificacion_responsable_prestamo', $3::uuid, $4, $5::jsonb)`,
      tenantId, "fiscalia", id, codigo,
      JSON.stringify({ responsableId: d.responsableId, organismo: d.organismoSolicitante, motivo: d.motivo }),
    );
    await this.auditar(req, "prestamo", rows[0].id, "crear", { codigo, evidenciaId: id });
    return rows[0];
  }

  /**
   * RF-K07.1 / K07.2 · emisión del certificado: RENDERIZA el documento, lo
   * sella con SHA-256, le asigna correlativo y código de verificación.
   *
   * ---------------------------------------------------------------------------
   * QUÉ SE SELLA (anti-repudio)
   * ---------------------------------------------------------------------------
   * `hash_documento = sha256(documento_html)`, donde `documento_html` es el
   * CUERPO renderizado del certificado, guardado tal cual en la fila. Misma
   * semántica exacta que los informes (`PlantillaRenderService.emitir`), para
   * que haya UNA sola definición de "sello" en todo el LIMS.
   *
   * Antes el hash se calculaba sobre `JSON.stringify(contenido)`, lo que era
   * un sello sobre un objeto que NO era el documento: no existía documento que
   * verificar, y el orden de claves de `JSON.stringify` no está garantizado
   * entre versiones de motor, así que el hash ni siquiera era estable por
   * construcción. `contenido` se sigue guardando como snapshot legible por
   * máquina, pero YA NO es lo que se sella.
   *
   * El pie con el hash y el código de verificación NO entra en lo sellado
   * (sería circular: un texto no puede contener su propio hash). Lo añade la
   * capa de presentación (`documentoCompleto` / `generarPdf`).
   *
   * Todo va en UNA transacción: reservar correlativo -> renderizar -> insertar.
   * Un fallo al renderizar no debe dejar un correlativo quemado.
   */
  @Post(":id/certificado")
  @RequierePermiso("saec.certificado.emitir")
  async emitirCertificado(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const evidencia = await this.cargarPropia(id, tenantId);

    // RF-K07.1 · solo se certifica una vez registrados los resultados.
    const peritajes = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT p.*, u.nombre_completo AS perito_nombre
         FROM peritaje_balistico p
         LEFT JOIN usuario u ON u.id = p.perito_id
        WHERE p.tenant_id = $1::uuid AND p.evidencia_id = $2::uuid AND p.deleted_at IS NULL
        ORDER BY p.fecha_peritaje DESC`,
      tenantId, id,
    );
    if (!peritajes.length) {
      throw new BadRequestException(
        "No se puede emitir el certificado: la evidencia no tiene resultados de peritaje registrados (RF-K07.1).",
      );
    }

    // Resto del expediente que va al documento. En paralelo: son lecturas
    // independientes y el certificado las necesita todas.
    const [movimientos, hits, armas] = await Promise.all([
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT m.*, du.nombre_completo AS desde_usuario, hu.nombre_completo AS hacia_usuario
           FROM evidencia_movimiento m
           LEFT JOIN usuario du ON du.id = m.desde_usuario_id
           LEFT JOIN usuario hu ON hu.id = m.hacia_usuario_id
          WHERE m.tenant_id = $1::uuid AND m.evidencia_id = $2::uuid
          ORDER BY m.fecha ASC`,
        tenantId, id),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT h.*, ea.codigo AS evidencia_a_codigo, eb.codigo AS evidencia_b_codigo
           FROM ibis_hit h
           LEFT JOIN evidencia ea ON ea.id = h.evidencia_a_id
           LEFT JOIN evidencia eb ON eb.id = h.evidencia_b_id
          WHERE h.tenant_id = $1::uuid AND h.deleted_at IS NULL
            AND (h.evidencia_a_id = $2::uuid OR h.evidencia_b_id = $2::uuid)
          ORDER BY h.score DESC NULLS LAST`,
        tenantId, id),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM arma
          WHERE tenant_id = $1::uuid AND evidencia_id = $2::uuid AND deleted_at IS NULL
          LIMIT 1`,
        tenantId, id),
    ]);

    const fecha = new Date();
    const codigoVerificacion = nuevoCodigoVerificacionSaec();
    const [uEmisora] = await this.prisma.$queryRawUnsafe<{ nombre: string; padre: string | null }[]>(
      `SELECT u.nombre, p.nombre AS padre FROM unidad u LEFT JOIN unidad p ON p.id = u.padre_id
        WHERE u.tenant_id = $1::uuid AND u.codigo = 'D11' LIMIT 1`,
      tenantId,
    );
    const unidadEmisora = uEmisora ? [uEmisora.nombre, uEmisora.padre].filter(Boolean).join(" · ") : null;

    return this.prisma.$transaction(async (tx: ClienteSql) => {
      const codigo = await this.siguienteCodigo("saec_certificado", `CERT-SAEC-${anioChile()}-`, tenantId, tx);

      // El CUERPO imprime el número de certificado, así que el hash depende de
      // él: no se puede sellar antes de haberlo reservado.
      const { html: documentoHtml, faltantes } = cuerpoCertificadoSaec({
        certificado: { codigo, codigoVerificacion, fecha },
        evidencia,
        caso: evidencia.caso ?? null,
        arma: armas[0] ?? null,
        peritajes,
        movimientos,
        hits,
        emisor: {
          nombre: req?.user?.nombreCompleto ?? req?.user?.username ?? null,
          // Unidad emisora (BL-189): la Delegación Nº 11 del Banco de Pruebas de Chile.
          unidad: unidadEmisora,
        },
      });
      const hash = createHash("sha256").update(documentoHtml, "utf8").digest("hex");

      // Snapshot legible por máquina. Se conserva porque es útil para explotación
      // y para la integración con terceros, pero NO es el sello.
      const contenido = {
        certificado: codigo,
        emitidoAt: fecha.toISOString(),
        evidencia: {
          codigo: evidencia.codigo, tipo: evidencia.tipo, descripcion: evidencia.descripcion,
          exhibitNumber: evidencia.exhibit_number, calibre: evidencia.calibre_texto,
          caso: evidencia.caso?.numero_caso ?? null,
        },
        peritajes: peritajes.map((p) => ({
          origen: p.origen, resultado: p.resultado, conclusiones: p.conclusiones,
          fecha: p.fecha_peritaje, hitCount: p.hit_count,
        })),
        totales: { movimientos: movimientos.length, hits: hits.length },
        emisor: { tenant: tenantId, usuario: req?.user?.username ?? null },
      };

      const rows = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO saec_certificado
           (tenant_id, evidencia_id, codigo, codigo_verificacion, hash_documento, contenido,
            documento_html, emitido_por, emitido_at)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::jsonb, $7, $8::uuid, $9::timestamptz)
         RETURNING *`,
        tenantId, id, codigo, codigoVerificacion, hash, JSON.stringify(contenido),
        documentoHtml, req?.user?.sub ?? null, fecha.toISOString(),
      );

      await this.auditar(
        req, "certificado", rows[0].id, "emitir",
        { codigo, evidenciaId: id, hash, faltantes: faltantes.length ? faltantes : undefined },
        tx,
      );
      avisarGestor("saec_certificado", rows[0].id); // el registro reintenta si llega antes del COMMIT
      return rows[0];
    });
  }
}

// ===========================================================================
// Armas · ficha registral (DGMN)
// ===========================================================================

@ApiTags("saec · armas")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@RequierePermisoCrud({ ver: "arma.ver", crear: "arma.crear", editar: "arma.editar", eliminar: "arma.eliminar" })
@AmbitoUnidad("D11")
@Controller("armas")
export class ArmaController extends SaecBase {
  private async cargarPropia(id: string, tenantId: string) {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT a.*, to_jsonb(e.*) AS evidencia
         FROM arma a
         LEFT JOIN evidencia e ON e.id = a.evidencia_id
        WHERE a.id = $1::uuid AND a.tenant_id = $2::uuid AND a.deleted_at IS NULL
        LIMIT 1`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException("Arma no encontrada");
    return rows[0];
  }

  @Get()
  async listar(
    @Query("page") page?: string, @Query("limit") limit?: string,
    @Query("estadoRegistral") estadoRegistral?: string, @Query("tipo") tipo?: string,
    @Query("q") q?: string, @Query("otId") otId?: string, @Req() req?: any,
  ) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);

    const filtros: string[] = [];
    const args: any[] = [tenantId];
    if (estadoRegistral) { args.push(estadoRegistral); filtros.push(`AND a.estado_registral = $${args.length}`); }
    if (tipo) { args.push(tipo); filtros.push(`AND a.tipo = $${args.length}`); }
    if (otId) { args.push(otId); filtros.push(`AND a.ot_id = $${args.length}::uuid`); }
    if (q) {
      args.push(`%${q}%`);
      filtros.push(`AND (a.serie ILIKE $${args.length} OR a.marca ILIKE $${args.length}
                        OR a.modelo ILIKE $${args.length} OR a.inscripcion_dgmn ILIKE $${args.length})`);
    }
    const where = filtros.join(" ");

    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT a.*, e.codigo AS evidencia_codigo, o.codigo AS ot_codigo,
              ir.resultado AS ibis_resultado, ir.hit_count AS ibis_hits
         FROM arma a
         LEFT JOIN evidencia e ON e.id = a.evidencia_id
         LEFT JOIN orden_trabajo o ON o.id = a.ot_id
         LEFT JOIN LATERAL (
           SELECT resultado, hit_count FROM ibis_resultado
            WHERE arma_id = a.id AND deleted_at IS NULL
            ORDER BY asignado_at DESC NULLS LAST LIMIT 1
         ) ir ON true
        WHERE a.tenant_id = $1::uuid AND a.deleted_at IS NULL ${where}
        ORDER BY a.created_at DESC
        LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      ...args, l, offset,
    );
    const totalRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM arma a
        WHERE a.tenant_id = $1::uuid AND a.deleted_at IS NULL ${where}`,
      ...args,
    );
    return { data, meta: { page: p, limit: l, total: Number(totalRows[0]?.total ?? 0) } };
  }

  @Get(":id")
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const arma = await this.cargarPropia(id, tenantId);
    const consultasDgmn = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM saec_integracion_evento
        WHERE tenant_id = $1::uuid AND arma_id = $2::uuid AND deleted_at IS NULL
        ORDER BY created_at DESC`,
      tenantId, id,
    );
    // Resultados balísticos de IBIS adjuntados a esta arma (RF-K03).
    const resultadosIbis = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, uuid_ibis, exhibit_number, calibre, hit_count, resultado, fecha_prueba, asignado_at, datos
         FROM ibis_resultado
        WHERE tenant_id = $1::uuid AND arma_id = $2::uuid AND deleted_at IS NULL
        ORDER BY asignado_at DESC NULLS LAST`,
      tenantId, id,
    );
    return { ...arma, consultasDgmn, resultadosIbis };
  }

  @Post()
  async crear(@Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = CrearArmaSchema.parse(body);
    if (!d.serie && !d.serieBorrada) {
      throw new BadRequestException("Indique el número de serie o marque la serie como borrada/limada.");
    }
    if (d.evidenciaId) {
      const ev = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT id FROM evidencia WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
        d.evidenciaId, tenantId,
      );
      if (!ev.length) throw new NotFoundException("Evidencia no encontrada");
    }

    if (d.otId) {
      const ot = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT id FROM orden_trabajo WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        d.otId, tenantId,
      );
      if (!ot.length) throw new NotFoundException("Orden de trabajo no encontrada");
    }

    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO arma
         (tenant_id, evidencia_id, ot_id, serie, serie_borrada, marca, modelo, calibre, tipo,
          estado_registral, inscripcion_dgmn, fecha_inscripcion_dgmn, propietario_registrado,
          rut_propietario, estado, ubicacion, observaciones, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12::date, $13, $14, $15, $16, $17, $18::uuid)
       RETURNING *`,
      tenantId, d.evidenciaId ?? null, d.otId ?? null, d.serie ?? null, d.serieBorrada ?? false,
      d.marca ?? null, d.modelo ?? null, d.calibre ?? null, d.tipo,
      d.estadoRegistral ?? "no_inscrita", d.inscripcionDgmn ?? null, d.fechaInscripcionDgmn ?? null,
      d.propietarioRegistrado ?? null, d.rutPropietario ?? null, d.estado ?? "en_custodia",
      d.ubicacion ?? null, d.observaciones ?? null, req?.user?.sub ?? null,
    );
    await this.auditar(req, "arma", rows[0].id, "crear", { serie: d.serie, marca: d.marca });
    return rows[0];
  }

  @Patch(":id")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = ActualizarArmaSchema.parse(body) as Record<string, unknown>;
    await this.cargarPropia(id, tenantId);

    const args: any[] = [id, tenantId];
    const sets = this.construirSet(d, COLS_ARMA, CAST_ARMA, args);
    if (!sets.length) return this.cargarPropia(id, tenantId);

    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE arma SET ${sets.join(", ")}
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL
        RETURNING *`,
      ...args,
    );
    await this.auditar(req, "arma", id, "editar", d);
    return rows[0];
  }

  @Delete(":id")
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    await this.cargarPropia(id, tenantId);
    await this.prisma.$executeRawUnsafe(
      `UPDATE arma SET deleted_at = now() WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
      id, tenantId,
    );
    await this.auditar(req, "arma", id, "eliminar");
    return { ok: true };
  }
}

// ===========================================================================
// RF-K05 · Cadena de custodia
// ===========================================================================

@ApiTags("saec · custodia")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@AmbitoUnidad("D11")
@Controller("custodia-evidencia")
export class CustodiaEvidenciaController extends SaecBase {
  /** RF-K05.1 · trazabilidad completa de una evidencia. */
  @Get()
  @RequierePermiso("evidencia.ver")
  async listar(
    @Query("evidenciaId") evidenciaId?: string,
    @Query("page") page?: string, @Query("limit") limit?: string, @Req() req?: any,
  ) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);

    const args: any[] = [tenantId];
    let filtro = "";
    if (evidenciaId) {
      if (!/^[0-9a-f-]{36}$/i.test(evidenciaId)) throw new BadRequestException("evidenciaId no es un UUID válido");
      // Valida pertenencia: 404 si la evidencia es de otro tenant.
      const ev = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT id FROM evidencia WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
        evidenciaId, tenantId,
      );
      if (!ev.length) throw new NotFoundException("Evidencia no encontrada");
      args.push(evidenciaId);
      filtro = `AND m.evidencia_id = $${args.length}::uuid`;
    }

    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT m.*, e.codigo AS evidencia_codigo,
              du.nombre_completo AS desde_usuario, hu.nombre_completo AS hacia_usuario,
              rp.nombre_completo AS registrado_por_nombre
         FROM evidencia_movimiento m
         JOIN evidencia e       ON e.id = m.evidencia_id
         LEFT JOIN usuario du   ON du.id = m.desde_usuario_id
         LEFT JOIN usuario hu   ON hu.id = m.hacia_usuario_id
         LEFT JOIN usuario rp   ON rp.id = m.registrado_por
        WHERE m.tenant_id = $1::uuid ${filtro}
        ORDER BY m.fecha DESC
        LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      ...args, l, offset,
    );
    const totalRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM evidencia_movimiento m
        WHERE m.tenant_id = $1::uuid ${filtro}`,
      ...args,
    );
    return { data, meta: { page: p, limit: l, total: Number(totalRows[0]?.total ?? 0) } };
  }

  /** RF-K05.1 · registrar un traspaso. El registro es inmutable (RF-K05.2). */
  @Post()
  @RequierePermiso("evidencia.custodiar")
  async registrar(@Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = CrearMovimientoSchema.parse(body);

    const ev = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM evidencia WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
      d.evidenciaId, tenantId,
    );
    if (!ev.length) throw new NotFoundException("Evidencia no encontrada");
    const evidencia = ev[0];

    // La firma del acta se guarda como huella SHA-256, nunca en claro.
    const firmaHash = d.firmaTexto ? createHash("sha256").update(d.firmaTexto).digest("hex") : null;

    return this.prisma.$transaction(async (tx: ClienteSql) => {
      const rows = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO evidencia_movimiento
           (tenant_id, evidencia_id, evento, fecha, desde_usuario_id, hacia_usuario_id,
            desde_organismo, hacia_organismo, ubicacion_origen, ubicacion_destino,
            motivo, sello_numero, sello_integro, firma_nombre, firma_hash, firma_electronica_id,
            observaciones, registrado_por, ip_origen)
         VALUES ($1::uuid, $2::uuid, $3, COALESCE($4::timestamptz, now()), $5::uuid, $6::uuid,
                 $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::uuid, $17, $18::uuid, $19::inet)
         RETURNING *`,
        tenantId, d.evidenciaId, d.evento, d.fecha ?? null,
        d.desdeUsuarioId ?? null, d.haciaUsuarioId ?? null,
        d.desdeOrganismo ?? null, d.haciaOrganismo ?? null,
        d.ubicacionOrigen ?? evidencia.ubicacion ?? null, d.ubicacionDestino ?? null,
        d.motivo, d.selloNumero ?? null, d.selloIntegro ?? null,
        d.firmaNombre ?? null, firmaHash, d.firmaElectronicaId ?? null,
        d.observaciones ?? null, req?.user?.sub ?? null, this.ip(req),
      );

      // RF-K05.1 / K06.3 · el movimiento actualiza ubicación y estado de la evidencia.
      const nuevoEstado =
        d.evento === "prestamo" || d.evento === "salida" ? "prestada"
        : d.evento === "devolucion" ? "almacenada"
        : d.evento === "destruccion" ? "destruida"
        : d.evento === "analisis" ? "en_analisis"
        : null;

      if (d.ubicacionDestino || nuevoEstado) {
        await tx.$executeRawUnsafe(
          `UPDATE evidencia
              SET ubicacion = COALESCE($3, ubicacion),
                  estado    = COALESCE($4, estado)
            WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`,
          d.evidenciaId, tenantId, d.ubicacionDestino ?? null, nuevoEstado,
        );
      }

      await this.auditar(req, "evidencia", d.evidenciaId, "custodiar", { evento: d.evento, motivo: d.motivo }, tx);
      return rows[0];
    });
  }
}

// ===========================================================================
// RF-K06 · Préstamo / devolución
// ===========================================================================

@ApiTags("saec · préstamos")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@AmbitoUnidad("D11")
@Controller("prestamos-evidencia")
export class PrestamoEvidenciaController extends SaecBase {
  private async cargarPropio(id: string, tenantId: string) {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT p.*, e.codigo AS evidencia_codigo, e.estado AS evidencia_estado, e.ubicacion
         FROM evidencia_prestamo p
         JOIN evidencia e ON e.id = p.evidencia_id
        WHERE p.id = $1::uuid AND p.tenant_id = $2::uuid AND p.deleted_at IS NULL
        LIMIT 1`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException("Solicitud de préstamo no encontrada");
    return rows[0];
  }

  @Get()
  @RequierePermiso("evidencia.ver")
  async listar(
    @Query("estado") estado?: string, @Query("evidenciaId") evidenciaId?: string,
    @Query("page") page?: string, @Query("limit") limit?: string, @Req() req?: any, @Query("vencidos") vencidos?: string,
  ) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);
    const filtros: string[] = [];
    const args: any[] = [tenantId];
    if (estado) { args.push(estado); filtros.push(`AND p.estado = $${args.length}`); }
    if (evidenciaId) { args.push(evidenciaId); filtros.push(`AND p.evidencia_id = $${args.length}::uuid`); }
    const where = filtros.join(" ");

    if (vencidos === "1") filtros.push(`AND p.estado = 'entregado' AND p.fecha_devolucion_prevista < (now() AT TIME ZONE ${SQL_ZONA})::date`);
    const where2 = filtros.join(" ");
    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT p.*, e.codigo AS evidencia_codigo, e.tipo AS evidencia_tipo, e.nue AS evidencia_nue,
              (p.estado = 'entregado' AND p.fecha_devolucion_prevista < (now() AT TIME ZONE ${SQL_ZONA})::date) AS vencido
         FROM evidencia_prestamo p
         JOIN evidencia e ON e.id = p.evidencia_id
        WHERE p.tenant_id = $1::uuid AND p.deleted_at IS NULL ${where2}
        ORDER BY p.created_at DESC
        LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      ...args, l, offset,
    );
    const totalRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM evidencia_prestamo p
        WHERE p.tenant_id = $1::uuid AND p.deleted_at IS NULL ${where2}`,
      ...args,
    );
    return { data, meta: { page: p, limit: l, total: Number(totalRows[0]?.total ?? 0) } };
  }

  /** RF-K06.2 · aprobación. */
  @Post(":id/aprobar")
  @RequierePermiso("evidencia.aprobar")
  async aprobar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const p = await this.cargarPropio(id, tenantId);
    if (p.estado !== "solicitado") throw new BadRequestException(`La solicitud ya está en estado '${p.estado}'.`);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE evidencia_prestamo
          SET estado = 'aprobado', resuelto_por = $3::uuid, resuelto_at = now()
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL
        RETURNING *`,
      id, tenantId, req?.user?.sub ?? null,
    );
    await this.auditar(req, "prestamo", id, "aprobar", { codigo: p.codigo });
    return rows[0];
  }

  /** RF-K06.2 · rechazo. */
  @Post(":id/rechazar")
  @RequierePermiso("evidencia.aprobar")
  async rechazar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const { motivoRechazo } = z.object({ motivoRechazo: z.string().min(1) }).parse(body);
    const p = await this.cargarPropio(id, tenantId);
    if (p.estado !== "solicitado") throw new BadRequestException(`La solicitud ya está en estado '${p.estado}'.`);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE evidencia_prestamo
          SET estado = 'rechazado', motivo_rechazo = $3, resuelto_por = $4::uuid, resuelto_at = now()
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL
        RETURNING *`,
      id, tenantId, motivoRechazo, req?.user?.sub ?? null,
    );
    await this.auditar(req, "prestamo", id, "rechazar", { codigo: p.codigo, motivoRechazo });
    return rows[0];
  }

  /** RF-K06.3 · registro de salida + actualización de la ubicación. */
  @Post(":id/entregar")
  @RequierePermiso("evidencia.custodiar")
  async entregar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const { receptorNombre } = z
      .object({ receptorNombre: z.string({ required_error: "Indique quién recibe la evidencia (acta de salida)." }).trim().min(3, "Indique quién recibe la evidencia (acta de salida).").max(200) })
      .parse(body ?? {});
    const p = await this.cargarPropio(id, tenantId);
    if (p.estado !== "aprobado") throw new BadRequestException("Solo se puede entregar una solicitud aprobada.");

    return this.prisma.$transaction(async (tx: ClienteSql) => {
      const mov = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO evidencia_movimiento
           (tenant_id, evidencia_id, evento, desde_organismo, hacia_organismo, ubicacion_origen,
            motivo, firma_nombre, registrado_por, ip_origen)
         VALUES ($1::uuid, $2::uuid, 'prestamo', 'IDIC · Bodega de evidencias', $3, $4, $5, $6, $7::uuid, $8::inet)
         RETURNING id`,
        tenantId, p.evidencia_id, p.organismo_solicitante, p.ubicacion ?? null,
        `Entrega por solicitud ${p.codigo}: ${p.motivo}`, receptorNombre,
        req?.user?.sub ?? null, this.ip(req),
      );
      await tx.$executeRawUnsafe(
        `UPDATE evidencia SET estado = 'prestada', ubicacion = NULL
          WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        p.evidencia_id, tenantId,
      );
      const rows = await tx.$queryRawUnsafe<any[]>(
        `UPDATE evidencia_prestamo SET estado = 'entregado', movimiento_salida_id = $3::uuid, receptor_nombre = $4, entregado_at = now()
          WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
        id, tenantId, mov[0].id, receptorNombre,
      );
      await this.auditar(req, "prestamo", id, "editar", { accion: "entregar", codigo: p.codigo }, tx);
      return rows[0];
    });
  }

  /** RF-K06.3 · registro de entrada + actualización de la ubicación. */
  @Post(":id/devolver")
  @RequierePermiso("evidencia.custodiar")
  async devolver(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const { ubicacionRetorno, observaciones, estadoReingreso } = z.object({
      ubicacionRetorno: z.string({ required_error: "Indique la nueva ubicación de la evidencia." }).trim().min(2, "Indique la nueva ubicación de la evidencia.").max(120),
      estadoReingreso: z.string({ required_error: "Indique el estado en que vuelve la evidencia (sellos, integridad)." }).trim().min(2, "Indique el estado en que vuelve la evidencia (sellos, integridad).").max(200),
      observaciones: textOpt,
    }).parse(body ?? {});
    const p = await this.cargarPropio(id, tenantId);
    if (p.estado !== "entregado") throw new BadRequestException("Solo se puede devolver una evidencia entregada.");

    return this.prisma.$transaction(async (tx: ClienteSql) => {
      const mov = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO evidencia_movimiento
           (tenant_id, evidencia_id, evento, desde_organismo, hacia_organismo, ubicacion_destino,
            motivo, observaciones, registrado_por, ip_origen)
         VALUES ($1::uuid, $2::uuid, 'devolucion', $3, 'IDIC · Bodega de evidencias', $4, $5, $6, $7::uuid, $8::inet)
         RETURNING id`,
        tenantId, p.evidencia_id, p.organismo_solicitante, (ubicacionRetorno as string) ?? null,
        `Devolución de la solicitud ${p.codigo} · estado: ${estadoReingreso}`, (observaciones as string) ?? null,
        req?.user?.sub ?? null, this.ip(req),
      );
      await tx.$executeRawUnsafe(
        `UPDATE evidencia SET estado = 'almacenada', ubicacion = COALESCE($3, ubicacion)
          WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        p.evidencia_id, tenantId, (ubicacionRetorno as string) ?? null,
      );
      const rows = await tx.$queryRawUnsafe<any[]>(
        `UPDATE evidencia_prestamo
            SET estado = 'devuelto', movimiento_retorno_id = $3::uuid, ubicacion_retorno = $4, estado_reingreso = $5, devuelto_at = now()
          WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
        id, tenantId, mov[0].id, ubicacionRetorno, estadoReingreso,
      );
      await this.auditar(req, "prestamo", id, "editar", { accion: "devolver", codigo: p.codigo }, tx);
      return rows[0];
    });
  }
  /** 11.33 · acta de salida de la evidencia (imprimible, para firmar en papel). */
  @Get(":id/acta")
  @RequierePermiso("evidencia.ver")
  @Header("Content-Type", "text/html; charset=utf-8")
  @Header("Cache-Control", "private, no-store")
  async acta(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const [p] = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT p.*, e.codigo AS evidencia_codigo, e.nue, e.tipo AS evidencia_tipo, e.descripcion AS evidencia_descripcion,
              e.ruc_causa, e.oficio_numero, u.nombre_completo AS entregado_por
         FROM evidencia_prestamo p
         JOIN evidencia e ON e.id = p.evidencia_id
         LEFT JOIN evidencia_movimiento m ON m.id = p.movimiento_salida_id
         LEFT JOIN usuario u ON u.id = m.registrado_por
        WHERE p.id = $1::uuid AND p.tenant_id = $2::uuid AND p.deleted_at IS NULL`,
      id, tenantId,
    );
    if (!p) throw new NotFoundException("Solicitud de préstamo no encontrada");
    if (!["entregado", "devuelto"].includes(p.estado)) throw new BadRequestException("El acta de salida existe cuando la evidencia se entregó.");
    const fila = (k: string, v: unknown) => `<tr><th>${k}</th><td>${escapeHtml(v == null || v === "" ? "—" : String(v))}</td></tr>`;
    const plazo = p.fecha_devolucion_prevista ? fechaChile(p.fecha_devolucion_prevista) : "—";
    await this.auditar(req, "prestamo", id, "ver", { acta: true });
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta ${escapeHtml(p.codigo)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:5px 7px;text-align:left;vertical-align:top}
  th{background:#eef2f6;width:32%}
  .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:30mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px}
  .barra{margin-bottom:10px;color:#444} @media print{.barra{display:none} body{margin:12mm}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P: una copia para quien recibe y otra para la cadena de custodia.</div>
<h1>ACTA DE SALIDA DE EVIDENCIA · ${escapeHtml(p.codigo)}</h1>
<div class="sub">Instituto de Investigaciones y Control · Delegación Nº 11 · Banco de evidencias (SAEC)</div>
<table>
${fila("Evidencia", `${p.evidencia_codigo} · NUE ${p.nue ?? "—"}`)}
${fila("Tipo y descripción", `${p.evidencia_tipo}${p.evidencia_descripcion ? ` · ${p.evidencia_descripcion}` : ""}`)}
${fila("Oficio de ingreso · RUC", `${p.oficio_numero ?? "—"} · ${p.ruc_causa ?? "—"}`)}
${fila("Organismo solicitante", p.organismo_solicitante)}
${fila("Solicitante · documento", `${p.solicitante_nombre}${p.solicitante_documento ? ` · ${p.solicitante_documento}` : ""}`)}
${fila("Motivo", p.motivo)}
${fila("Plazo de devolución", plazo)}
${fila("Fecha y hora de salida", p.entregado_at ? fmtFechaHora(p.entregado_at) : "—")}
${fila("Entrega (custodio)", p.entregado_por)}
${fila("Recibe", p.receptor_nombre)}
${p.estado === "devuelto" ? fila("Reingreso", `${p.devuelto_at ? fmtFechaHora(p.devuelto_at) : ""} · ${p.estado_reingreso ?? ""} · ${p.ubicacion_retorno ?? ""}`) : ""}
</table>
<div class="firmas"><div>Entrega · ${escapeHtml(p.entregado_por ?? "Custodio D11")}</div><div>Recibe · ${escapeHtml(p.receptor_nombre ?? "")}</div></div>
</body></html>`;
  }
}

// ===========================================================================
// RF-K03 · Importación IBIS/Forensic · ETL del XML ESI v3.2
// ===========================================================================

@ApiTags("saec · ibis")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@AmbitoUnidad("D11")
@Controller("ibis")
export class IbisController extends SaecBase {
  /** RF-K03.4 · bitácora de importación. */
  @Get("importaciones")
  @RequierePermiso("ibis.ver")
  async listarImportaciones(@Query("page") page?: string, @Query("limit") limit?: string, @Req() req?: any) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);
    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT i.id, i.nombre_archivo, i.hash_sha256, i.tamano_bytes, i.version_esi, i.estado,
              i.casos_creados, i.casos_actualizados, i.evidencias_creadas, i.evidencias_actualizadas,
              i.hits_creados, i.peritajes_creados, i.eliminados, i.errores, i.bitacora,
              -- F042: origen del archivo (manual o carpeta) y armas que trajo, para el «Registro de XML cargados».
              i.origen_barrido, i.resultados_creados,
              i.created_at, u.nombre_completo AS importado_por_nombre
         FROM ibis_importacion i
         LEFT JOIN usuario u ON u.id = i.importado_por
        WHERE i.tenant_id = $1::uuid AND i.deleted_at IS NULL
        ORDER BY i.created_at DESC
        LIMIT $2 OFFSET $3`,
      tenantId, l, offset,
    );
    const totalRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM ibis_importacion WHERE tenant_id = $1::uuid AND deleted_at IS NULL`,
      tenantId,
    );
    return { data, meta: { page: p, limit: l, total: Number(totalRows[0]?.total ?? 0) } };
  }

  @Get("importaciones/:id")
  @RequierePermiso("ibis.ver")
  async detalleImportacion(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM ibis_importacion
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL LIMIT 1`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException("Importación no encontrada");
    return rows[0];
  }

  /** RF-K03.2 · coincidencias (Hits) cruzadas por IBIS. */
  @Get("hits")
  @RequierePermiso("ibis.ver")
  async listarHits(@Query("estado") estado?: string, @Query("limit") limit?: string, @Req() req?: any) {
    const tenantId = this.tenantId(req);
    const { l } = this.paginacion("1", limit);
    const args: any[] = [tenantId];
    let filtro = "";
    if (estado) { args.push(estado); filtro = `AND h.estado = $${args.length}`; }
    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT h.*, ea.codigo AS evidencia_a_codigo, eb.codigo AS evidencia_b_codigo,
              ca.numero_caso AS caso_a_numero, cb.numero_caso AS caso_b_numero
         FROM ibis_hit h
         LEFT JOIN evidencia ea ON ea.id = h.evidencia_a_id
         LEFT JOIN evidencia eb ON eb.id = h.evidencia_b_id
         LEFT JOIN saec_caso ca ON ca.id = h.caso_a_id
         LEFT JOIN saec_caso cb ON cb.id = h.caso_b_id
        WHERE h.tenant_id = $1::uuid AND h.deleted_at IS NULL ${filtro}
        ORDER BY h.created_at DESC
        LIMIT $${args.length + 1}`,
      ...args, l,
    );
    return { data, meta: { total: data.length } };
  }

  /**
   * RF-K03.1–K03.4 · ETL de un XML ESI v3.2 depositado por Forensic.
   *
   * RF-K03.1 dice que Forensic deposita el fichero en una CARPETA FTP. Este
   * endpoint recibe el XML en el body (es lo que consume la pantalla de
   * importación manual y lo que permite reprocesar un fichero). El barrido
   * automático del FTP es un worker programado que debe llamar a este mismo
   * endpoint: no se implementa aquí porque la ruta/credenciales del FTP son un
   * dato pendiente del cliente (ver informe).
   *
   * Toda la carga es atómica: o entra el XML completo o no entra nada.
   */
  @Post("importar")
  @RequierePermiso("ibis.importar")
  async importar(@Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = ImportarIbisSchema.parse(body);
    const xml = d.xml.trim();
    const hash = createHash("sha256").update(xml, "utf8").digest("hex");

    // RF-K03.4 · control de archivos ya procesados: no reprocesar.
    const previa = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, created_at, estado, resultado FROM ibis_importacion
        WHERE tenant_id = $1::uuid AND hash_sha256 = $2 AND deleted_at IS NULL LIMIT 1`,
      tenantId, hash,
    );
    if (previa.length && !d.forzar) {
      return {
        data: {
          duplicado: true,
          importacionId: previa[0].id,
          procesadoAt: previa[0].created_at,
          estado: previa[0].estado,
          mensaje: "Este archivo ya fue procesado (RF-K03.4). Use forzar=true para reprocesarlo.",
          resultado: previa[0].resultado,
        },
      };
    }

    // --- parseo -------------------------------------------------------------
    let raiz: NodoXml;
    try {
      raiz = parsearXml(xml);
    } catch (e: any) {
      // El fallo de parseo también se registra en la bitácora (RF-K03.4).
      const err = [{ tipo: "parseo", mensaje: e?.message ?? String(e) }];
      const rows = await this.prisma.$queryRawUnsafe<any[]>(
        `INSERT INTO ibis_importacion
           (tenant_id, nombre_archivo, hash_sha256, xml_crudo, tamano_bytes, estado, errores, importado_por, ip_origen)
         VALUES ($1::uuid, $2, $3, $4, $5, 'error', $6::jsonb, $7::uuid, $8::inet)
         ON CONFLICT (tenant_id, hash_sha256) DO UPDATE SET estado = 'error', errores = EXCLUDED.errores
         RETURNING id`,
        tenantId, d.nombreArchivo ?? null, hash, xml, Buffer.byteLength(xml, "utf8"),
        JSON.stringify(err), req?.user?.sub ?? null, this.ip(req),
      );
      await this.auditar(req, "ibis", rows[0]?.id ?? null, "importar", { estado: "error", error: e?.message });
      throw new BadRequestException(`XML ESI no válido: ${e?.message ?? e}`);
    }

    if (raiz.nombre !== "Export") {
      throw new BadRequestException(`La raíz del XML ESI debe ser <Export> y es <${raiz.nombre}>.`);
    }

    const bitacora: any[] = [];
    const errores: any[] = [];
    const contadores = {
      casosCreados: 0, casosActualizados: 0,
      evidenciasCreadas: 0, evidenciasActualizadas: 0,
      hitsCreados: 0, peritajesCreados: 0, eliminados: 0,
    };
    const correlaciones: any[] = [];

    const resultado = await this.prisma.$transaction(async (tx: ClienteSql) => {
      // ---------------- Casos (Cases) ----------------
      for (const c of buscarElementos(raiz, "Cases", "Case")) {
        try {
          const uuid = txt(c, "UUID");
          const numero = txt(c, "CaseNumber");
          if (!uuid && !numero) { errores.push({ tipo: "case", mensaje: "Case sin UUID ni CaseNumber" }); continue; }
          const evento = codigoTexto(c, "EventType");

          const existe = await tx.$queryRawUnsafe<any[]>(
            `SELECT id FROM saec_caso
              WHERE tenant_id = $1::uuid AND deleted_at IS NULL
                AND ((uuid_ibis IS NOT NULL AND uuid_ibis = $2) OR numero_caso = $3)
              LIMIT 1`,
            tenantId, uuid, numero,
          );

          const valores = [
            uuid, numero ?? uuid, txt(c, "OriginatingAgencyReference"), txt(c, "OriginatingAgencyName"),
            evento.codigo, evento.texto, fechaEsi(txt(c, "OccurrenceDate")),
            boolEsi(txt(c, "Restricted")) ?? false, boolEsi(txt(c, "HighProfile")) ?? false,
            boolEsi(txt(c, "HitIndicator")) ?? false, txt(c, "Comment"),
          ];

          if (existe.length) {
            await tx.$executeRawUnsafe(
              `UPDATE saec_caso
                  SET uuid_ibis = COALESCE($3, uuid_ibis), numero_caso = COALESCE($4, numero_caso),
                      agencia_origen_ref = COALESCE($5, agencia_origen_ref),
                      agencia_origen_nombre = COALESCE($6, agencia_origen_nombre),
                      tipo_evento_codigo = COALESCE($7, tipo_evento_codigo),
                      tipo_evento_texto = COALESCE($8, tipo_evento_texto),
                      fecha_ocurrencia = COALESCE($9::timestamptz, fecha_ocurrencia),
                      restringido = $10, alto_perfil = $11, hit_indicator = $12,
                      comentario = COALESCE($13, comentario), origen = 'ibis'
                WHERE id = $1::uuid AND tenant_id = $2::uuid`,
              existe[0].id, tenantId, ...valores,
            );
            contadores.casosActualizados++;
            bitacora.push({ entidad: "Case", accion: "actualizado", numero, uuid });
          } else {
            await tx.$executeRawUnsafe(
              `INSERT INTO saec_caso
                 (tenant_id, uuid_ibis, numero_caso, agencia_origen_ref, agencia_origen_nombre,
                  tipo_evento_codigo, tipo_evento_texto, fecha_ocurrencia, restringido, alto_perfil,
                  hit_indicator, comentario, origen, estado)
               VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9, $10, $11, $12, 'ibis', 'abierto')`,
              tenantId, ...valores,
            );
            contadores.casosCreados++;
            bitacora.push({ entidad: "Case", accion: "creado", numero, uuid });
          }
        } catch (e: any) {
          errores.push({ tipo: "case", mensaje: e?.message ?? String(e) });
        }
      }

      // ---------------- Evidencias (Exhibits) ----------------
      for (const x of buscarElementos(raiz, "Exhibits", "Exhibit")) {
        try {
          const uuid = txt(x, "UUID");
          if (!uuid) { errores.push({ tipo: "exhibit", mensaje: "Exhibit sin UUID" }); continue; }
          const parentUuid = txt(x, "ParentUUID");
          const exhibitNumber = txt(x, "ExhibitNumber");
          const tipoEsi = (txt(x, "Type") ?? "").toLowerCase();
          // RF-K02.3 · tipificación a partir del Type del ESI.
          const tipo = tipoEsi.includes("cartridge") ? "vainilla"
            : tipoEsi.includes("bullet") ? "proyectil"
            : tipoEsi.includes("firearm") || tipoEsi.includes("weapon") ? "arma"
            : "otro";

          const categoria = codigoTexto(x, "Category");
          const calibre = codigoTexto(x, "Caliber");
          const fps = codigoTexto(x, "FiringPinShape");
          const bfc = codigoTexto(x, "BreechFaceClassCharacteristics");
          const hitCount = intEsi(txt(x, "HitIndicator") ?? txt(hijo(x, "HitIndicator"), "Count"));

          const casoRows = parentUuid
            ? await tx.$queryRawUnsafe<any[]>(
                `SELECT id FROM saec_caso WHERE tenant_id = $1::uuid AND uuid_ibis = $2 AND deleted_at IS NULL LIMIT 1`,
                tenantId, parentUuid)
            : [];
          const casoId = casoRows[0]?.id ?? null;
          if (parentUuid && !casoId) {
            errores.push({ tipo: "exhibit", uuid, mensaje: `ParentUUID ${parentUuid} sin caso correspondiente` });
          }

          const existe = await tx.$queryRawUnsafe<any[]>(
            `SELECT id, codigo FROM evidencia
              WHERE tenant_id = $1::uuid AND uuid_ibis = $2 AND deleted_at IS NULL LIMIT 1`,
            tenantId, uuid,
          );

          const fpsTexto = [fps.codigo, fps.texto].filter(Boolean).join(" · ") || null;
          const bfcTexto = [bfc.codigo, bfc.texto].filter(Boolean).join(" · ") || null;

          let evidenciaId: string;
          if (existe.length) {
            await tx.$executeRawUnsafe(
              `UPDATE evidencia
                  SET caso_id = COALESCE($3::uuid, caso_id),
                      exhibit_number = COALESCE($4, exhibit_number),
                      tipo = $5,
                      categoria_codigo = COALESCE($6, categoria_codigo),
                      categoria_texto = COALESCE($7, categoria_texto),
                      calibre_codigo = COALESCE($8, calibre_codigo),
                      calibre_texto = COALESCE($9, calibre_texto),
                      firing_pin_shape = COALESCE($10, firing_pin_shape),
                      breech_face_class = COALESCE($11, breech_face_class),
                      marca = COALESCE($12, marca),
                      composicion = COALESCE($13, composicion),
                      hit_count = $14
                WHERE id = $1::uuid AND tenant_id = $2::uuid`,
              existe[0].id, tenantId, casoId, exhibitNumber, tipo,
              categoria.codigo, categoria.texto, calibre.codigo, calibre.texto,
              fpsTexto, bfcTexto, txt(x, "Make"), txt(x, "Composition"), hitCount,
            );
            evidenciaId = existe[0].id;
            contadores.evidenciasActualizadas++;
            bitacora.push({ entidad: "Exhibit", accion: "actualizado", exhibitNumber, uuid });
          } else {
            const codigo = await this.siguienteCodigo("evidencia", `EV-${anioChile()}-`, tenantId, tx);
            const ins = await tx.$queryRawUnsafe<any[]>(
              `INSERT INTO evidencia
                 (tenant_id, codigo, uuid_ibis, caso_id, exhibit_number, tipo, descripcion,
                  categoria_codigo, categoria_texto, calibre_codigo, calibre_texto,
                  firing_pin_shape, breech_face_class, marca, composicion, hit_count,
                  estado, codigo_barras, soporte, procedencia, organismo_solicitante)
               VALUES ($1::uuid, $2, $3, $4::uuid, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                       'analizada', $2, 'fisica', 'Importación IBIS/Forensic (ESI v3.2)', 'IBIS')
               RETURNING id`,
              tenantId, codigo, uuid, casoId, exhibitNumber, tipo,
              `Elemento importado desde IBIS/Forensic (${exhibitNumber ?? uuid}).`,
              categoria.codigo, categoria.texto, calibre.codigo, calibre.texto,
              fpsTexto, bfcTexto, txt(x, "Make"), txt(x, "Composition"), hitCount,
            );
            evidenciaId = ins[0].id;
            contadores.evidenciasCreadas++;
            bitacora.push({ entidad: "Exhibit", accion: "creado", exhibitNumber, uuid, codigo });

            // La evidencia nace en la cadena de custodia (RF-K05.1).
            await tx.$executeRawUnsafe(
              `INSERT INTO evidencia_movimiento (tenant_id, evidencia_id, evento, desde_organismo, hacia_organismo, motivo, registrado_por, ip_origen)
               VALUES ($1::uuid, $2::uuid, 'entrada', 'IBIS/Forensic', 'IDIC · SAEC', $3, $4::uuid, $5::inet)`,
              tenantId, evidenciaId,
              "Alta automática por importación del XML ESI v3.2 de IBIS/Forensic (RF-K03.3).",
              req?.user?.sub ?? null, this.ip(req),
            );
          }

          // RF-K03.3 · carga de los resultados balísticos en la ficha (upsert).
          const peritajeExiste = await tx.$queryRawUnsafe<any[]>(
            `SELECT id FROM peritaje_balistico
              WHERE tenant_id = $1::uuid AND evidencia_id = $2::uuid AND origen = 'ibis' AND deleted_at IS NULL
              LIMIT 1`,
            tenantId, evidenciaId,
          );
          const datosEsi = JSON.stringify({
            uuid, exhibitNumber, type: txt(x, "Type"),
            category: categoria, caliber: calibre, firingPinShape: fps,
            breechFaceClassCharacteristics: bfc,
            make: txt(x, "Make"), composition: txt(x, "Composition"), hitCount,
          });
          if (peritajeExiste.length) {
            await tx.$executeRawUnsafe(
              `UPDATE peritaje_balistico
                  SET calibre_texto = $3, firing_pin_shape = $4, breech_face_class = $5,
                      hit_count = $6, resultado = $7, datos = $8::jsonb, fecha_peritaje = now()
                WHERE id = $1::uuid AND tenant_id = $2::uuid`,
              peritajeExiste[0].id, tenantId, calibre.texto, fpsTexto, bfcTexto,
              hitCount, hitCount > 0 ? "concluyente" : "sin_coincidencia", datosEsi,
            );
          } else {
            await tx.$executeRawUnsafe(
              `INSERT INTO peritaje_balistico
                 (tenant_id, evidencia_id, origen, uuid_ibis, calibre_texto, firing_pin_shape,
                  breech_face_class, hit_count, resultado, datos)
               VALUES ($1::uuid, $2::uuid, 'ibis', $3, $4, $5, $6, $7, $8, $9::jsonb)`,
              tenantId, evidenciaId, uuid, calibre.texto, fpsTexto, bfcTexto,
              hitCount, hitCount > 0 ? "concluyente" : "sin_coincidencia", datosEsi,
            );
            contadores.peritajesCreados++;
          }
        } catch (e: any) {
          errores.push({ tipo: "exhibit", mensaje: e?.message ?? String(e) });
        }
      }

      // ---------------- Coincidencias (Hits) ----------------
      for (const h of buscarElementos(raiz, "Hits", "Hit")) {
        try {
          const uuid = txt(h, "UUID");
          // Los dos extremos del cruce: el ESI los nombra de varias formas según el perfil.
          const uuidA = txt(h, "ExhibitUUID") ?? txt(h, "SourceExhibitUUID") ?? txt(h, "FromExhibitUUID");
          const uuidB = txt(h, "MatchedExhibitUUID") ?? txt(h, "TargetExhibitUUID") ?? txt(h, "ToExhibitUUID");
          if (!uuidA && !uuidB) { errores.push({ tipo: "hit", uuid, mensaje: "Hit sin evidencias correlacionadas" }); continue; }

          const resolver = async (u: string | null) => {
            if (!u) return null;
            const r = await tx.$queryRawUnsafe<any[]>(
              `SELECT id, codigo, caso_id FROM evidencia
                WHERE tenant_id = $1::uuid AND uuid_ibis = $2 AND deleted_at IS NULL LIMIT 1`,
              tenantId, u,
            );
            return r[0] ?? null;
          };
          const a = await resolver(uuidA);
          const b = await resolver(uuidB);
          const score = parseFloat(txt(h, "Score") ?? txt(h, "MatchScore") ?? "");

          const existe = uuid
            ? await tx.$queryRawUnsafe<any[]>(
                `SELECT id FROM ibis_hit WHERE tenant_id = $1::uuid AND uuid_ibis = $2 LIMIT 1`, tenantId, uuid)
            : [];

          if (existe.length) {
            await tx.$executeRawUnsafe(
              `UPDATE ibis_hit
                  SET evidencia_a_id = COALESCE($3::uuid, evidencia_a_id),
                      evidencia_b_id = COALESCE($4::uuid, evidencia_b_id),
                      score = COALESCE($5, score), deleted_at = NULL, datos = $6::jsonb
                WHERE id = $1::uuid AND tenant_id = $2::uuid`,
              existe[0].id, tenantId, a?.id ?? null, b?.id ?? null,
              Number.isFinite(score) ? score : null,
              JSON.stringify({ uuid, uuidA, uuidB, score }),
            );
          } else {
            await tx.$executeRawUnsafe(
              `INSERT INTO ibis_hit
                 (tenant_id, uuid_ibis, evidencia_a_id, evidencia_b_id, uuid_evidencia_a, uuid_evidencia_b,
                  caso_a_id, caso_b_id, score, fecha_hit, datos)
               VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7::uuid, $8::uuid, $9, $10::timestamptz, $11::jsonb)`,
              tenantId, uuid, a?.id ?? null, b?.id ?? null, uuidA, uuidB,
              a?.caso_id ?? null, b?.caso_id ?? null,
              Number.isFinite(score) ? score : null,
              fechaEsi(txt(h, "HitDate") ?? txt(h, "Date")),
              JSON.stringify({ uuid, uuidA, uuidB, score }),
            );
            contadores.hitsCreados++;
          }
          correlaciones.push({
            uuid,
            evidenciaA: a?.codigo ?? uuidA,
            evidenciaB: b?.codigo ?? uuidB,
            score: Number.isFinite(score) ? score : null,
            resueltas: Boolean(a && b),
          });
          bitacora.push({ entidad: "Hit", accion: existe.length ? "actualizado" : "creado", uuid });
        } catch (e: any) {
          errores.push({ tipo: "hit", mensaje: e?.message ?? String(e) });
        }
      }

      // ---------------- Bloques de borrado (Removed*) ----------------
      const borrar = async (bloque: string, tabla: string) => {
        const cont = buscarTodos(raiz, bloque);
        for (const nodo of cont) {
          const uuids = [
            ...(nodo.texto ? [nodo.texto] : []),
            ...buscarTodos(nodo, "UUID").map((u) => u.texto),
            ...nodo.hijos.map((hh) => txt(hh, "UUID")).filter(Boolean) as string[],
          ].filter(Boolean);
          for (const u of new Set(uuids)) {
            const n = await tx.$executeRawUnsafe(
              `UPDATE ${tabla} SET deleted_at = now()
                WHERE tenant_id = $1::uuid AND uuid_ibis = $2 AND deleted_at IS NULL`,
              tenantId, u,
            );
            if (n) { contadores.eliminados += Number(n); bitacora.push({ entidad: bloque, accion: "eliminado", uuid: u }); }
          }
        }
      };
      await borrar("RemovedCases", "saec_caso");
      await borrar("RemovedExhibits", "evidencia");
      await borrar("RemovedHits", "ibis_hit");

      // ---------------- Registro de la importación ----------------
      const estado = errores.length === 0 ? "procesado" : (
        contadores.casosCreados + contadores.evidenciasCreadas + contadores.hitsCreados > 0 ? "parcial" : "error"
      );
      const resumen = { ...contadores, correlaciones, estado, hash };

      const imp = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO ibis_importacion
           (tenant_id, nombre_archivo, hash_sha256, xml_crudo, tamano_bytes, version_esi, estado,
            casos_creados, casos_actualizados, evidencias_creadas, evidencias_actualizadas,
            hits_creados, peritajes_creados, eliminados, errores, bitacora, resultado,
            importado_por, ip_origen)
         VALUES ($1::uuid, $2, $3, $4, $5, '3.2', $6, $7, $8, $9, $10, $11, $12, $13,
                 $14::jsonb, $15::jsonb, $16::jsonb, $17::uuid, $18::inet)
         ON CONFLICT (tenant_id, hash_sha256) DO UPDATE
           SET estado = EXCLUDED.estado, errores = EXCLUDED.errores, bitacora = EXCLUDED.bitacora,
               resultado = EXCLUDED.resultado, casos_creados = EXCLUDED.casos_creados,
               casos_actualizados = EXCLUDED.casos_actualizados,
               evidencias_creadas = EXCLUDED.evidencias_creadas,
               evidencias_actualizadas = EXCLUDED.evidencias_actualizadas,
               hits_creados = EXCLUDED.hits_creados, peritajes_creados = EXCLUDED.peritajes_creados,
               eliminados = EXCLUDED.eliminados
         RETURNING id, created_at`,
        tenantId, d.nombreArchivo ?? null, hash, xml, Buffer.byteLength(xml, "utf8"), estado,
        contadores.casosCreados, contadores.casosActualizados,
        contadores.evidenciasCreadas, contadores.evidenciasActualizadas,
        contadores.hitsCreados, contadores.peritajesCreados, contadores.eliminados,
        JSON.stringify(errores), JSON.stringify(bitacora), JSON.stringify(resumen),
        req?.user?.sub ?? null, this.ip(req),
      );

      // Enlaza los peritajes de esta pasada con la importación que los generó.
      await tx.$executeRawUnsafe(
        `UPDATE peritaje_balistico SET ibis_importacion_id = $1::uuid
          WHERE tenant_id = $2::uuid AND origen = 'ibis' AND ibis_importacion_id IS NULL`,
        imp[0].id, tenantId,
      );
      await tx.$executeRawUnsafe(
        `UPDATE ibis_hit SET ibis_importacion_id = $1::uuid
          WHERE tenant_id = $2::uuid AND ibis_importacion_id IS NULL`,
        imp[0].id, tenantId,
      );

      await this.auditar(req, "ibis", imp[0].id, "importar", { hash, ...contadores, estado }, tx);

      return {
        duplicado: false,
        importacionId: imp[0].id,
        procesadoAt: imp[0].created_at,
        nombreArchivo: d.nombreArchivo ?? null,
        hash,
        versionEsi: "3.2",
        estado,
        ...contadores,
        correlaciones,
        errores,
        bitacora,
      };
    }, { timeout: 120_000 });

    return { data: resultado };
  }

  /** Confirma o descarta una coincidencia balística cruzada por IBIS. */
  @Post("hits/:id/estado")
  @RequierePermiso("peritaje.registrar")
  async cambiarEstadoHit(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const { estado, motivo } = z.object({ estado: z.enum(["sin_confirmar", "confirmado", "descartado"]), motivo: z.string().trim().max(1000).nullish() }).parse(body);
    const [actual] = await this.prisma.$queryRawUnsafe<{ estado: string }[]>(
      `SELECT estado FROM ibis_hit WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`, id, tenantId);
    if (!actual) throw new NotFoundException("Coincidencia no encontrada");
    // B-044: se confirma o descarta desde la ficha de la evidencia, con motivo.
    const errores = erroresEstadoHit(actual.estado, estado, motivo);
    if (errores.length) throw new BadRequestException(errores.join(" "));
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE ibis_hit SET estado = $3, confirmado_por = $4::uuid, estado_motivo = $5, estado_at = now(), updated_at = now()
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL AND estado = $6
        RETURNING *`,
      id, tenantId, estado, req?.user?.sub ?? null, motivo!.trim(), actual.estado,
    );
    if (!rows.length) throw new ConflictException("La coincidencia cambió mientras tanto: recargue la ficha.");
    await this.auditar(req, "ibis", id, "editar", { hitEstado: estado, motivo: motivo!.trim() });
    return rows[0];
  }
}

// ===========================================================================
// RF-K07 · Certificados y verificación pública
// ===========================================================================

@ApiTags("saec · certificados")
@AmbitoUnidad("D11")
@Controller("saec/certificados")
export class SaecCertificadoController extends SaecBase {
  @Get()
  @ApiBearerAuth()
  @UseGuards(AuthGuard("jwt"), PermisoGuard)
  @RequierePermiso("evidencia.ver")
  async listar(@Query("page") page?: string, @Query("limit") limit?: string, @Req() req?: any) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);
    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.*, e.codigo AS evidencia_codigo, u.nombre_completo AS emitido_por_nombre
         FROM saec_certificado c
         JOIN evidencia e   ON e.id = c.evidencia_id
         LEFT JOIN usuario u ON u.id = c.emitido_por
        WHERE c.tenant_id = $1::uuid AND c.deleted_at IS NULL
        ORDER BY c.emitido_at DESC
        LIMIT $2 OFFSET $3`,
      tenantId, l, offset,
    );
    const totalRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM saec_certificado WHERE tenant_id = $1::uuid AND deleted_at IS NULL`,
      tenantId,
    );
    return { data, meta: { page: p, limit: l, total: Number(totalRows[0]?.total ?? 0) } };
  }

  /** Carga un certificado validando tenant (404 en cross-tenant, no 403). */
  private async certificadoDelTenant(id: string, tenantId: string) {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.*, e.codigo AS evidencia_codigo
         FROM saec_certificado c
         JOIN evidencia e ON e.id = c.evidencia_id
        WHERE c.id = $1::uuid AND c.tenant_id = $2::uuid AND c.deleted_at IS NULL
        LIMIT 1`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException("Certificado no encontrado");
    return rows[0];
  }

  /** El sello que va al pie del documento (fuera de lo hasheado). */
  private sello(c: any): Sello {
    return selloCertificadoSaec(c);
  }

  /** Documento sellado (404 si se emitió sin él). Ver saec-certificado.pdf.ts. */
  private documentoSellado(c: any): string {
    return documentoSelladoSaec(c);
  }

  /**
   * RF-K07.1 · PDF/A del certificado, generado desde el HTML SELLADO en la BD.
   *
   * No se re-renderiza a partir de la evidencia: el PDF de hoy y el de dentro de
   * un año son el mismo documento aunque la cadena de custodia haya seguido
   * creciendo o el peritaje se haya reabierto. Es lo que hace que el hash del
   * pie siga cuadrando.
   *
   * `evidencia.ver` y no `saec.certificado.emitir`: descargar un certificado ya
   * emitido es una LECTURA; quien consulta el expediente no tiene por qué poder
   * emitir. Mismo criterio que `informes/:id/pdf`.
   */
  @Get(":id/pdf")
  @ApiBearerAuth()
  @UseGuards(AuthGuard("jwt"), PermisoGuard)
  @RequierePermiso("evidencia.ver")
  async pdf(@Param("id", ParseUUIDPipe) id: string, @Req() req: any, @Res() res: Response) {
    const tenantId = this.tenantId(req);
    const c = await this.certificadoDelTenant(id, tenantId);
    // Firma Electrónica Avanzada (docs/FLUJO_FEA_DOCUMENTOS.md): si ya se subió la
    // versión firmada con FEA, esa es la oficial y es la que se descarga.
    const fea = await pdfFeaParaCliente(this.prisma, "saec", id, c.codigo);
    const buffer = fea ? fea.buffer : await pdfCertificadoSaec(c);
    // RF-K09.2 · quién se descarga el certificado de una evidencia forense es
    // justo lo que una auditoría quiere poder reconstruir.
    await this.auditar(req, "certificado", id, "descargar", { formato: "pdf", codigo: c.codigo, fea: !!fea });
    // Nombre de fichero seguro: saneado a [A-Za-z0-9._-], sin ruta ni comillas,
    // así no puede inyectar CRLF ni cerrar la cabecera.
    const nombre = fea ? fea.nombre : `${String(c.codigo).replace(/[^A-Za-z0-9._-]/g, "_")}.pdf`;
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${nombre}"`,
      "Content-Length": String(buffer.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(buffer);
  }

  /** Mismo documento en HTML imprimible (`@media print` A4). Alternativa al PDF. */
  @Get(":id/html")
  @ApiBearerAuth()
  @UseGuards(AuthGuard("jwt"), PermisoGuard)
  @RequierePermiso("evidencia.ver")
  @Header("Content-Type", "text/html; charset=utf-8")
  @Header("Cache-Control", "private, no-store")
  async html(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const c = await this.certificadoDelTenant(id, tenantId);
    return documentoCompleto(
      this.documentoSellado(c),
      this.sello(c),
      tituloCertificadoSaec(c.codigo, c.evidencia_codigo),
    );
  }

  /**
   * RF-K07.3 · verificación PÚBLICA de la autenticidad de un certificado.
   *
   * Es deliberadamente @Public(): un tercero (fiscal, tribunal) valida el
   * documento sin cuenta en el LIMS. Por eso NO filtra por tenant (el código de
   * verificación es único global y aleatorio) y devuelve el mínimo
   * imprescindible: nunca el contenido íntegro ni datos del caso.
   *
   * INTEGRIDAD: el hash se RECALCULA sobre el documento sellado en lugar de leer
   * la columna `hash_documento`. Así el endpoint detecta también una
   * manipulación del hash directamente en la base de datos: quien altere el
   * documento tendría que alterar además la columna, y aun así no cuadraría con
   * lo que dice el papel. Antes se devolvía la columna tal cual, que es
   * autorreferencial y no prueba nada. Mismo criterio que
   * `PlantillaRenderService.verificar`.
   */
  @Get("verificar/:codigoVerificacion")
  @Public()
  async verificar(@Param("codigoVerificacion") codigo: string) {
    const limpio = (codigo ?? "").trim().toUpperCase();
    // Filtro de forma antes de tocar la BD: el código es corto y de alfabeto
    // conocido, no un UUID ni texto libre.
    if (!/^[0-9A-Z-]{5,24}$/.test(limpio)) {
      return { data: { valido: false, mensaje: "No existe ningún certificado con ese código de verificación." } };
    }
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id, c.codigo, c.codigo_verificacion, c.hash_documento, c.documento_html, c.estado,
              c.emitido_at, c.anulado_at, e.codigo AS evidencia_codigo, t.nombre AS emisor
         FROM saec_certificado c
         JOIN evidencia e ON e.id = c.evidencia_id
         JOIN tenant t    ON t.id = c.tenant_id
        WHERE c.codigo_verificacion = $1 AND c.deleted_at IS NULL
        LIMIT 1`,
      limpio,
    );
    if (!rows.length) {
      return { data: { valido: false, mensaje: "No existe ningún certificado con ese código de verificación." } };
    }
    const c = rows[0];

    if (c.estado !== "emitido") {
      return {
        data: {
          valido: false, estado: c.estado, certificado: c.codigo,
          evidencia: c.evidencia_codigo, emisor: c.emisor,
          emitidoAt: c.emitido_at, anuladoAt: c.anulado_at,
          hashDocumento: c.hash_documento,
          mensaje: "El certificado existe pero está ANULADO.",
        },
      };
    }

    // Sin documento no se puede afirmar integridad. NO se da por válido: un
    // "válido" que no se ha comprobado es peor que un "no comprobable".
    const hashReal = c.documento_html
      ? createHash("sha256").update(c.documento_html, "utf8").digest("hex")
      : null;
    const integro = hashReal !== null && hashReal === c.hash_documento;
    // FEA: si el certificado tiene versión firmada, se informa quién y cuándo (sin datos internos).
    const fea = await feaPublica(this.prisma, "saec", c.id);

    return {
      data: {
        ...fea,
        valido: integro,
        estado: c.estado,
        certificado: c.codigo,
        evidencia: c.evidencia_codigo,
        emisor: c.emisor,
        emitidoAt: c.emitido_at,
        anuladoAt: c.anulado_at,
        hashDocumento: c.hash_documento,
        mensaje: integro
          ? "Certificado auténtico. Compare el HASH con el impreso en el documento en su poder."
          : hashReal === null
            ? "Certificado registrado, pero se emitió sin documento sellado y su integridad NO puede comprobarse."
            : "ALERTA: el sello de integridad del documento no coincide. El certificado puede haber sido manipulado.",
      },
    };
  }

  @Post(":id/anular")
  @ApiBearerAuth()
  @UseGuards(AuthGuard("jwt"), PermisoGuard)
  @RequierePermiso("saec.certificado.emitir")
  async anular(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const { motivo } = z.object({ motivo: z.string().min(1) }).parse(body);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE saec_certificado
          SET estado = 'anulado', anulado_at = now(), motivo_anulacion = $3
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL AND estado = 'emitido'
        RETURNING *`,
      id, tenantId, motivo,
    );
    if (!rows.length) throw new NotFoundException("Certificado no encontrado o ya anulado");
    await this.auditar(req, "certificado", id, "editar", { anulado: true, motivo });
    avisarGestor("saec_certificado", id);
    return rows[0];
  }
}

// ===========================================================================
// RF-K08 · Integraciones externas de entrada + notificaciones
// ===========================================================================

@ApiTags("saec · integraciones")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@AmbitoUnidad("D11")
@Controller("saec/integraciones")
export class SaecIntegracionController extends SaecBase {
  @Get()
  @RequierePermiso("evidencia.ver")
  async listar(
    @Query("origen") origen?: string, @Query("estado") estado?: string,
    @Query("page") page?: string, @Query("limit") limit?: string, @Req() req?: any,
  ) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);
    const filtros: string[] = [];
    const args: any[] = [tenantId];
    if (origen) { args.push(origen); filtros.push(`AND i.origen = $${args.length}`); }
    if (estado) { args.push(estado); filtros.push(`AND i.estado = $${args.length}`); }
    const where = filtros.join(" ");

    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT i.*, e.codigo AS evidencia_codigo, a.serie AS arma_serie, c.numero_caso
         FROM saec_integracion_evento i
         LEFT JOIN evidencia e ON e.id = i.evidencia_id
         LEFT JOIN arma a      ON a.id = i.arma_id
         LEFT JOIN saec_caso c ON c.id = i.caso_id
        WHERE i.tenant_id = $1::uuid AND i.deleted_at IS NULL ${where}
        ORDER BY COALESCE(i.fecha_programada, i.created_at) DESC
        LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      ...args, l, offset,
    );
    const totalRows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM saec_integracion_evento i
        WHERE i.tenant_id = $1::uuid AND i.deleted_at IS NULL ${where}`,
      ...args,
    );
    return { data, meta: { page: p, limit: l, total: Number(totalRows[0]?.total ?? 0) } };
  }

  /**
   * RF-K08.1 / K08.2 / K08.3 · buzón de entrada asíncrono.
   * Registra lo que llega de la DGMN (API/WebService), el calendario de Aduanas
   * y las notificaciones a entidades. La conexión real con cada organismo queda
   * pendiente del contrato de interfaz de cada uno (ver informe): este endpoint
   * es el punto de entrada estable contra el que se programarán esos adaptadores.
   */
  @Post()
  @RequierePermiso("evidencia.editar")
  async registrar(@Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = IntegracionSchema.parse(body);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO saec_integracion_evento
         (tenant_id, origen, direccion, tipo, referencia, evidencia_id, arma_id, caso_id,
          fecha_programada, ubicacion, payload)
       VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7::uuid, $8::uuid, $9::timestamptz, $10, $11::jsonb)
       RETURNING *`,
      tenantId, d.origen, d.direccion ?? "entrada", d.tipo, d.referencia ?? null,
      d.evidenciaId ?? null, d.armaId ?? null, d.casoId ?? null,
      d.fechaProgramada ?? null, d.ubicacion ?? null, JSON.stringify(d.payload ?? {}),
    );
    await this.auditar(req, "evidencia", d.evidenciaId ?? null, "editar", { integracion: d.origen, tipo: d.tipo });
    return rows[0];
  }

  @Post(":id/procesar")
  @RequierePermiso("evidencia.editar")
  async procesar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `UPDATE saec_integracion_evento
          SET estado = 'procesado', procesado_at = now()
        WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL
        RETURNING *`,
      id, tenantId,
    );
    if (!rows.length) throw new NotFoundException("Evento de integración no encontrado");
    return rows[0];
  }
}

// ===========================================================================
// MODELO IDIC · ETL de armas importadas desde IBIS por CARPETA + adjunte a OT
// ---------------------------------------------------------------------------
// A diferencia del CMS criminal (IbisController arriba, que crea Casos/Hits),
// el IDIC NO gestiona casos policiales: controla las ARMAS QUE SE IMPORTAN al
// país. Flujo real (confirmado con la spec ESI y los manuales de Forensic):
//   1) IBIS deja UN XML DIARIO en una CARPETA (FTP/SFTP). Un XML trae MUCHAS
//      armas de distinto origen. No hay subida visual.
//   2) El ETL barre la carpeta y vuelca cada <Exhibit Type="Firearm"> a un POOL
//      (ibis_resultado), identificado por <SerialNumber> y <UUID>. En
//      administración queda el REGISTRO de qué XML se cargaron (ibis_importacion).
//   3) Al hacer la prueba de una OT, el perito adjunta a la OT SÓLO las armas de
//      esa OT: se cruza el pool por número de serie con las armas de la OT.
// ===========================================================================

/** Normaliza un nº de serie para el cruce: mayúsculas, sin separadores. */
function normSerie(s?: string | null): string | null {
  if (!s) return null;
  const n = s.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return n || null;
}

/** Tipo de arma a partir del FirearmType del ESI (Code + texto). */
function tipoFirearm(codigo: string | null, texto: string | null): string {
  const t = `${codigo ?? ""} ${texto ?? ""}`.toLowerCase();
  if (t.includes("pistol")) return "pistola";
  if (t.includes("revolver")) return "revolver";
  if (t.includes("submachine") || t.includes("subfusil")) return "subfusil";
  if (t.includes("rifle") || t.includes("fusil") || t.includes("carbine")) return "fusil";
  if (t.includes("shotgun") || t.includes("escopeta")) return "escopeta";
  return "otro";
}

const ConfigIbisSchema = z.object({
  carpetaEntrada: z.string().min(1).max(500),
  carpetaProcesados: z.string().min(1).max(500),
  carpetaErrores: z.string().min(1).max(500),
  activo: z.boolean().optional(),
});

const AsignarIbisSchema = z.object({
  // Si se omite, se adjuntan TODAS las coincidencias por nº de serie de la OT.
  resultadoIds: z.array(z.string().uuid()).optional(),
});

@ApiTags("saec · ibis etl (armas importadas)")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@AmbitoUnidad("D11")
@Controller("ibis")
export class IbisEtlController extends SaecBase implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("IbisEtl");
  private timerCron?: NodeJS.Timeout;

  // ----- Barrido automático cada 24h (in-process, sin dependencias) ----------
  onModuleInit() {
    if (process.env.IBIS_CRON_HABILITADO !== "true") return;
    this.log.log(`Barrido IBIS programado diario a las ${process.env.IBIS_CRON_HORA ?? "02:00"} (hora de ${ZONA_CHILE}).`);
    this.programarSiguienteBarrido();
  }
  onModuleDestroy() { if (this.timerCron) clearTimeout(this.timerCron); }

  private programarSiguienteBarrido() {
    const [hh, mm] = (process.env.IBIS_CRON_HORA ?? "02:00").split(":").map((n) => parseInt(n, 10));
    // La hora del barrido es hora de Chile (ZONA_HORARIA), sea cual sea la zona del proceso (frente f8).
    const ahora = new Date();
    const h = Number.isFinite(hh) ? hh : 2, mi = Number.isFinite(mm) ? mm : 0;
    const a = (dia: string) => dia.split("-").map(Number) as [number, number, number];
    let prox = instanteDeHoraChile(...a(hoyChile(ahora)), h, mi);
    if (prox <= ahora) prox = instanteDeHoraChile(...a(sumarDiasCalendario(hoyChile(ahora), 1)), h, mi);
    this.timerCron = setTimeout(async () => {
      try { await this.barridoProgramado(); }
      catch (e: any) { this.log.error(`Barrido IBIS falló: ${e?.message ?? e}`); }
      this.programarSiguienteBarrido();
    }, prox.getTime() - ahora.getTime());
    if (typeof this.timerCron.unref === "function") this.timerCron.unref();
  }

  /** Ejecuta el barrido para todos los tenants con carpeta ETL activa. */
  private async barridoProgramado() {
    const configs = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT tenant_id FROM configuracion_ibis WHERE activo = true`,
    );
    for (const c of configs) {
      const ctx = { user: { tenantId: c.tenant_id, sub: null, username: "sistema · barrido IBIS 24h" } };
      try {
        const r = await this.ejecutarBarrido(ctx);
        this.log.log(`Barrido IBIS tenant ${c.tenant_id}: ${r.procesados}/${r.archivos} procesados, ${r.conError} con error.`);
      } catch (e: any) {
        this.log.error(`Barrido IBIS tenant ${c.tenant_id} falló: ${e?.message ?? e}`);
      }
    }
  }

  // ----- Configuración de la carpeta ETL --------------------------------------
  private async cargarConfig(tenantId: string) {
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT * FROM configuracion_ibis WHERE tenant_id = $1::uuid`, tenantId,
    );
    return rows[0] ?? {
      tenant_id: tenantId,
      carpeta_entrada: "/data/ibis/entrada",
      carpeta_procesados: "/data/ibis/procesados",
      carpeta_errores: "/data/ibis/errores",
      activo: true,
    };
  }

  @Get("config")
  @RequierePermiso("ibis.ver")
  async verConfig(@Req() req: any) {
    return this.cargarConfig(this.tenantId(req));
  }

  @Put("config")
  @RequierePermiso("ibis.config")
  async guardarConfig(@Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = ConfigIbisSchema.parse(body);
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO configuracion_ibis
         (tenant_id, carpeta_entrada, carpeta_procesados, carpeta_errores, activo, updated_by)
       VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid)
       ON CONFLICT (tenant_id) DO UPDATE SET
         carpeta_entrada = EXCLUDED.carpeta_entrada,
         carpeta_procesados = EXCLUDED.carpeta_procesados,
         carpeta_errores = EXCLUDED.carpeta_errores,
         activo = EXCLUDED.activo, updated_at = now(), updated_by = EXCLUDED.updated_by
       RETURNING *`,
      tenantId, d.carpetaEntrada, d.carpetaProcesados, d.carpetaErrores, d.activo ?? true,
      req?.user?.sub ?? null,
    );
    await this.auditar(req, "ibis", null, "editar", { config: "carpetas ETL" });
    return rows[0];
  }

  // ----- POOL de resultados importados ---------------------------------------
  @Get("pool")
  @RequierePermiso("ibis.ver")
  async listarPool(
    @Query("estado") estado?: string,
    @Query("serie") serie?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Req() req?: any,
  ) {
    const tenantId = this.tenantId(req);
    const { p, l, offset } = this.paginacion(page, limit);
    const args: any[] = [tenantId];
    let filtro = "";
    if (estado) { args.push(estado); filtro += ` AND r.estado = $${args.length}`; }
    if (serie) { args.push(normSerie(serie)); filtro += ` AND r.serie = $${args.length}`; }
    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT r.*, o.codigo AS ot_codigo, i.nombre_archivo
         FROM ibis_resultado r
         LEFT JOIN orden_trabajo o ON o.id = r.ot_id
         LEFT JOIN ibis_importacion i ON i.id = r.ibis_importacion_id
        WHERE r.tenant_id = $1::uuid AND r.deleted_at IS NULL ${filtro}
        ORDER BY r.created_at DESC
        LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      ...args, l, offset,
    );
    const total = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT COUNT(*)::int AS total FROM ibis_resultado r
        WHERE r.tenant_id = $1::uuid AND r.deleted_at IS NULL ${filtro}`,
      ...args,
    );
    return { data, meta: { page: p, limit: l, total: Number(total[0]?.total ?? 0) } };
  }

  // ----- Barrido de la CARPETA ETL -------------------------------------------
  /** RF-K03 · barre la carpeta configurada e importa en secuencia los XML nuevos. */
  @Post("barrer")
  @RequierePermiso("ibis.barrer")
  async barrer(@Req() req: any) {
    return { data: await this.ejecutarBarrido(req) };
  }

  /** Núcleo del barrido, reutilizable por el endpoint y por el cron (ctx sistema). */
  private async ejecutarBarrido(req: any) {
    const tenantId = this.tenantId(req);
    const cfg = await this.cargarConfig(tenantId);
    let ficheros: string[];
    try {
      ficheros = (await fs.readdir(cfg.carpeta_entrada))
        .filter((f) => f.toLowerCase().endsWith(".xml"))
        .sort(); // los incrementales se consumen en secuencia (nombre = timestamp)
    } catch (e: any) {
      throw new BadRequestException(
        `No se puede leer la carpeta de entrada "${cfg.carpeta_entrada}": ${e?.message ?? e}`,
      );
    }

    const resultados: any[] = [];
    for (const f of ficheros) {
      const ruta = path.join(cfg.carpeta_entrada, f);
      try {
        const xml = await fs.readFile(ruta, "utf8");
        const r = await this.ingestarPool(xml, f, "carpeta", req);
        resultados.push({ archivo: f, ...r });
        await this.moverArchivo(ruta, cfg.carpeta_procesados, f);
      } catch (e: any) {
        resultados.push({ archivo: f, estado: "error", error: e?.message ?? String(e) });
        await this.moverArchivo(ruta, cfg.carpeta_errores, f).catch(() => undefined);
      }
    }

    const resumen = {
      carpeta: cfg.carpeta_entrada,
      archivos: ficheros.length,
      procesados: resultados.filter((r) => r.estado !== "error").length,
      conError: resultados.filter((r) => r.estado === "error").length,
      at: new Date().toISOString(),
    };
    // F042: sin fila de configuración (carpetas por defecto) el UPDATE no dejaba constancia:
    // se crea con las carpetas usadas y se anota el último barrido.
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO configuracion_ibis (tenant_id, carpeta_entrada, carpeta_procesados, carpeta_errores, activo, ultimo_barrido_at, ultimo_barrido_res)
       VALUES ($1::uuid, $3, $4, $5, true, now(), $2::jsonb)
       ON CONFLICT (tenant_id) DO UPDATE SET ultimo_barrido_at = now(), ultimo_barrido_res = EXCLUDED.ultimo_barrido_res`,
      tenantId, JSON.stringify(resumen), cfg.carpeta_entrada, cfg.carpeta_procesados, cfg.carpeta_errores,
    ).catch(() => undefined);
    await this.auditar(req, "ibis", null, "importar", { barrido: resumen });
    return { ...resumen, resultados };
  }

  private async moverArchivo(ruta: string, destDir: string, nombre: string) {
    await fs.mkdir(destDir, { recursive: true });
    const dest = path.join(destDir, `${Date.now()}_${nombre}`);
    try {
      await fs.rename(ruta, dest);
    } catch {
      await fs.copyFile(ruta, dest);
      await fs.unlink(ruta);
    }
  }

  /**
   * Núcleo del ETL: parsea un XML ESI y vuelca SÓLO los exhibits de tipo Firearm
   * al pool `ibis_resultado`. NO crea casos criminales. Registra la importación
   * en `ibis_importacion` (bitácora) con control anti-reproceso por SHA-256.
   */
  private async ingestarPool(
    xml: string, nombreArchivo: string | null, origen: "manual" | "carpeta", req: any, forzar = false,
  ) {
    const tenantId = this.tenantId(req);
    const clean = xml.trim();
    const hash = createHash("sha256").update(clean, "utf8").digest("hex");

    const previa = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT id, estado, created_at FROM ibis_importacion
        WHERE tenant_id = $1::uuid AND hash_sha256 = $2 AND deleted_at IS NULL LIMIT 1`,
      tenantId, hash,
    );
    if (previa.length && !forzar) {
      return {
        duplicado: true, importacionId: previa[0].id, estado: previa[0].estado,
        mensaje: "Archivo ya procesado (anti-reproceso SHA-256).",
      };
    }

    let raiz: NodoXml;
    try {
      raiz = parsearXml(clean);
    } catch (e: any) {
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO ibis_importacion
           (tenant_id, nombre_archivo, hash_sha256, xml_crudo, tamano_bytes, estado, errores, origen_barrido, importado_por, ip_origen)
         VALUES ($1::uuid, $2, $3, $4, $5, 'error', $6::jsonb, $7, $8::uuid, $9::inet)
         ON CONFLICT (tenant_id, hash_sha256) DO UPDATE SET estado = 'error', errores = EXCLUDED.errores`,
        tenantId, nombreArchivo, hash, clean, Buffer.byteLength(clean, "utf8"),
        JSON.stringify([{ tipo: "parseo", mensaje: e?.message ?? String(e) }]), origen,
        req?.user?.sub ?? null, this.ip(req),
      );
      throw new BadRequestException(`XML ESI no válido: ${e?.message ?? e}`);
    }
    if (raiz.nombre !== "Export") {
      throw new BadRequestException(`La raíz del XML ESI debe ser <Export> y es <${raiz.nombre}>.`);
    }

    const errores: any[] = [];
    const bitacora: any[] = [];
    let creados = 0, eliminados = 0;

    const resumen = await this.prisma.$transaction(async (tx: ClienteSql) => {
      const imp = await tx.$queryRawUnsafe<any[]>(
        `INSERT INTO ibis_importacion
           (tenant_id, nombre_archivo, hash_sha256, xml_crudo, tamano_bytes, version_esi, estado, origen_barrido, importado_por, ip_origen)
         VALUES ($1::uuid, $2, $3, $4, $5, '3.2', 'procesado', $6, $7::uuid, $8::inet)
         ON CONFLICT (tenant_id, hash_sha256) DO UPDATE SET estado = 'procesado', nombre_archivo = EXCLUDED.nombre_archivo
         RETURNING id`,
        tenantId, nombreArchivo, hash, clean, Buffer.byteLength(clean, "utf8"), origen,
        req?.user?.sub ?? null, this.ip(req),
      );
      const impId = imp[0].id;

      // Sólo armas: <Exhibit><Type>Firearm</Type>.
      for (const x of buscarElementos(raiz, "Exhibits", "Exhibit")) {
        const tipoEsi = (txt(x, "Type") ?? "").toLowerCase();
        if (!tipoEsi.includes("firearm") && !tipoEsi.includes("weapon")) continue;
        try {
          const uuid = txt(x, "UUID");
          const serieRaw = txt(x, "SerialNumber");
          const make = codigoTexto(x, "Make");
          const cal = codigoTexto(x, "Caliber");
          const ftype = codigoTexto(x, "FirearmType");
          const importer = hijo(x, "Importer");
          const hi = hijo(x, "HitIndicator");
          const hitCount = hi ? intEsi(hi.attrs?.Count ?? hi.texto) : intEsi(txt(x, "HitIndicator"));
          const datos = JSON.stringify({
            uuid, exhibitNumber: txt(x, "ExhibitNumber"), serialNumber: serieRaw,
            make, model: txt(x, "Model"), caliber: cal, firearmType: ftype,
            countryOfOrigin: codigoTexto(x, "CountryOfOrigin"),
            importer: importer ? { state: importer.attrs?.State ?? null, name: importer.attrs?.Name ?? null } : null,
            barrelLength: txt(x, "BarrelLength"), ammunitionCapacity: txt(x, "AmmunitionCapacity"),
            finish: txt(x, "Finish"), registrationDate: txt(x, "RegistrationDate"), hitCount,
          });
          const n = await tx.$executeRawUnsafe(
            `INSERT INTO ibis_resultado
               (tenant_id, ibis_importacion_id, uuid_ibis, exhibit_number, serie, marca, modelo, calibre, tipo,
                hit_count, resultado, fecha_prueba, datos)
             VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz, $13::jsonb)
             ON CONFLICT (ibis_importacion_id, uuid_ibis) WHERE uuid_ibis IS NOT NULL AND deleted_at IS NULL
               DO UPDATE SET serie = EXCLUDED.serie, marca = EXCLUDED.marca, modelo = EXCLUDED.modelo,
                 calibre = EXCLUDED.calibre, tipo = EXCLUDED.tipo, hit_count = EXCLUDED.hit_count,
                 resultado = EXCLUDED.resultado, datos = EXCLUDED.datos`,
            tenantId, impId, uuid, txt(x, "ExhibitNumber"), normSerie(serieRaw),
            make.texto ?? make.codigo, txt(x, "Model"), cal.texto ?? cal.codigo,
            tipoFirearm(ftype.codigo, ftype.texto),
            hitCount, hitCount > 0 ? "concluyente" : "sin_coincidencia",
            fechaEsi(txt(x, "RegistrationDate")), datos,
          );
          creados += Number(n) || 0;
          bitacora.push({ entidad: "Firearm", serie: serieRaw, uuid });
        } catch (e: any) {
          errores.push({ tipo: "firearm", mensaje: e?.message ?? String(e) });
        }
      }

      // Evidencias de prueba (vaina / proyectil) de las armas: <TestFirearmExhibitUUID> = arma.
      let testigos = 0;
      for (const x of buscarElementos(raiz, "Exhibits", "Exhibit")) {
        const tipo = tipoTestigo(txt(x, "Type"));
        const firearm = txt(x, "TestFirearmExhibitUUID");
        const uuid = txt(x, "UUID");
        if (!tipo || !firearm || !uuid) continue;
        try {
          const cal = codigoTexto(x, "Caliber");
          const fps = codigoTexto(x, "FiringPinShape");
          const hi = hijo(x, "HitIndicator");
          const hitCount = hi ? intEsi(hi.attrs?.Count ?? hi.texto) : intEsi(txt(x, "HitIndicator"));
          await tx.$executeRawUnsafe(
            `INSERT INTO ibis_testigo
               (tenant_id, ibis_importacion_id, uuid_ibis, exhibit_number, tipo, firearm_uuid, calibre,
                firing_pin_shape, breech_face_class, hit_count, fecha_disparo, datos)
             VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $12::jsonb)
             ON CONFLICT (tenant_id, uuid_ibis) WHERE deleted_at IS NULL
               DO UPDATE SET hit_count = EXCLUDED.hit_count, ibis_importacion_id = EXCLUDED.ibis_importacion_id,
                 exhibit_number = COALESCE(EXCLUDED.exhibit_number, ibis_testigo.exhibit_number),
                 datos = EXCLUDED.datos, updated_at = now()`,
            tenantId, impId, uuid, txt(x, "ExhibitNumber"), tipo, firearm, cal.texto ?? cal.codigo,
            fps.texto ?? fps.codigo, txt(x, "BreechFaceClassCharacteristics"), hitCount,
            fechaEsi(txt(x, "LastAcquisitionDate") ?? txt(x, "CreationDate")),
            JSON.stringify({ uuid, exhibitNumber: txt(x, "ExhibitNumber"), type: txt(x, "Type"), firearm, caliber: cal, firingPinShape: fps, hitCount }),
          );
          testigos++;
          bitacora.push({ entidad: tipo === "vainilla" ? "Vaina" : "Proyectil", uuid, arma: firearm });
        } catch (e: any) {
          errores.push({ tipo: "testigo", mensaje: e?.message ?? String(e) });
        }
      }

      // Bajas: <RemovedExhibits> → baja lógica del pool por UUID.
      for (const rem of buscarTodos(raiz, "RemovedExhibits")) {
        const uuids = [
          ...(rem.texto ? [rem.texto] : []),
          ...buscarTodos(rem, "UUID").map((u) => u.texto),
        ].filter(Boolean);
        for (const u of new Set(uuids)) {
          const n = await tx.$executeRawUnsafe(
            `UPDATE ibis_resultado SET deleted_at = now()
              WHERE tenant_id = $1::uuid AND uuid_ibis = $2 AND deleted_at IS NULL`,
            tenantId, u,
          );
          eliminados += Number(n) || 0;
          await tx.$executeRawUnsafe(
            `UPDATE ibis_testigo SET deleted_at = now() WHERE tenant_id = $1::uuid AND uuid_ibis = $2 AND deleted_at IS NULL AND evidencia_id IS NULL`,
            tenantId, u,
          );
        }
      }

      // Un arma ya asociada a su OT que IBIS vuelve a enviar (p. ej. con un hit nuevo)
      // actualiza su resultado y no reaparece como pendiente de asignar.
      const actualizadas = await tx.$executeRawUnsafe(
        `UPDATE ibis_resultado a
            SET hit_count = n.hit_count, resultado = n.resultado, datos = n.datos
           FROM ibis_resultado n
          WHERE n.ibis_importacion_id = $2::uuid AND n.estado = 'pool' AND n.deleted_at IS NULL
            AND a.tenant_id = $1::uuid AND a.uuid_ibis = n.uuid_ibis AND a.estado = 'asignado' AND a.deleted_at IS NULL`,
        tenantId, impId,
      );
      if (Number(actualizadas)) {
        await tx.$executeRawUnsafe(
          `UPDATE ibis_resultado n SET deleted_at = now()
            WHERE n.ibis_importacion_id = $2::uuid AND n.estado = 'pool' AND n.deleted_at IS NULL
              AND EXISTS (SELECT 1 FROM ibis_resultado a WHERE a.tenant_id = $1::uuid AND a.uuid_ibis = n.uuid_ibis
                             AND a.estado = 'asignado' AND a.deleted_at IS NULL)`,
          tenantId, impId,
        );
        bitacora.push({ entidad: "Firearm", accion: "actualizada en su OT", cantidad: Number(actualizadas) });
      }
      const evidenciasCreadas = await this.materializarTestigos(tx, tenantId, req);
      bitacora.push({ entidad: "Evidencias", testigos, evidenciasCreadas });
      const estado = errores.length === 0 ? "procesado" : (creados > 0 ? "parcial" : "error");
      await tx.$executeRawUnsafe(
        `UPDATE ibis_importacion
            SET estado = $2, resultados_creados = $3, eliminados = $4,
                errores = $5::jsonb, bitacora = $6::jsonb, resultado = $7::jsonb
          WHERE id = $1::uuid`,
        impId, estado, creados, eliminados,
        JSON.stringify(errores), JSON.stringify(bitacora.slice(0, 500)),
        JSON.stringify({ resultadosCreados: creados, eliminados, estado, hash }),
      );
      return { importacionId: impId, estado, resultadosCreados: creados, eliminados, errores, testigos, evidenciasCreadas };
    }, { timeout: 120_000 });

    await this.auditar(req, "ibis", resumen.importacionId, "importar",
      { hash, resultadosCreados: resumen.resultadosCreados, origen });
    return { duplicado: false, ...resumen };
  }

  /**
   * Reproceso puntual de un XML (pegado o re-subido) sin depender de la carpeta.
   * Es la vía de contingencia/administración: la vía normal es `barrer`.
   */
  @Post("pool/importar")
  @RequierePermiso("ibis.barrer")
  async importarManual(@Body() body: unknown, @Req() req: any) {
    const d = z.object({
      xml: z.string().min(1),
      nombreArchivo: z.string().max(260).nullish(),
      forzar: z.boolean().optional(),
    }).parse(body);
    return { data: await this.ingestarPool(d.xml, d.nombreArchivo ?? null, "manual", req, d.forzar ?? false) };
  }

  // ----- Adjunte a la OT (sólo las armas de esa OT) --------------------------
  private paresSql = `
    SELECT r.id AS resultado_id, r.serie, r.calibre, r.marca, r.modelo, r.tipo,
           r.hit_count, r.resultado, r.uuid_ibis, r.exhibit_number,
           a.id AS arma_id, a.serie AS arma_serie
      FROM ibis_resultado r
      JOIN arma a ON a.tenant_id = r.tenant_id AND a.ot_id = $2::uuid AND a.deleted_at IS NULL
        AND upper(regexp_replace(coalesce(a.serie, ''), '[^A-Za-z0-9]', '', 'g')) = r.serie
     WHERE r.tenant_id = $1::uuid AND r.deleted_at IS NULL AND r.estado = 'pool'`;

  /** Candidatos: resultados del pool cuyo nº de serie coincide con un arma de la OT. */
  @Get("ot/:otId/candidatos")
  @RequierePermiso("ibis.ver")
  async candidatos(@Param("otId", ParseUUIDPipe) otId: string, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const data = await this.prisma.$queryRawUnsafe<any[]>(
      `${this.paresSql} ORDER BY r.created_at DESC`, tenantId, otId,
    );
    return { data, meta: { total: data.length } };
  }

  /** Adjunta a la OT los resultados IBIS de SUS armas (match por nº de serie). */
  @Post("ot/:otId/asignar")
  @RequierePermiso("ibis.asignar")
  async asignar(@Param("otId", ParseUUIDPipe) otId: string, @Body() body: unknown, @Req() req: any) {
    const tenantId = this.tenantId(req);
    const d = AsignarIbisSchema.parse(body ?? {});
    let pares = await this.prisma.$queryRawUnsafe<any[]>(this.paresSql, tenantId, otId);
    if (d.resultadoIds?.length) {
      const set = new Set(d.resultadoIds);
      pares = pares.filter((p) => set.has(p.resultado_id));
    }
    if (!pares.length) {
      throw new BadRequestException(
        "No hay resultados IBIS en el pool que coincidan (por nº de serie) con las armas de esta OT.",
      );
    }
    const asignados = await this.prisma.$transaction(async (tx: ClienteSql) => {
      let n = 0;
      for (const p of pares) {
        const upd = await tx.$executeRawUnsafe(
          `UPDATE ibis_resultado
              SET estado = 'asignado', arma_id = $3::uuid, ot_id = $4::uuid,
                  asignado_por = $5::uuid, asignado_at = now()
            WHERE id = $1::uuid AND tenant_id = $2::uuid AND estado = 'pool'`,
          p.resultado_id, tenantId, p.arma_id, otId, req?.user?.sub ?? null,
        );
        if (!Number(upd)) continue;
        // Enriquecer la ficha del arma con lo que trae IBIS (sin pisar lo ya cargado).
        await tx.$executeRawUnsafe(
          `UPDATE arma
              SET calibre = COALESCE(NULLIF(calibre, ''), $3),
                  marca   = COALESCE(NULLIF(marca, ''),   $4),
                  modelo  = COALESCE(NULLIF(modelo, ''),  $5),
                  estado  = 'en_analisis', updated_at = now()
            WHERE id = $1::uuid AND tenant_id = $2::uuid`,
          p.arma_id, tenantId, p.calibre, p.marca, p.modelo,
        );
        n++;
      }
      const evidencias = await this.materializarTestigos(tx, tenantId, req);
      return { n, evidencias };
    });
    await this.auditar(req, "ibis", otId, "editar", { asignados: asignados.n, evidencias: asignados.evidencias, otId, accion: "adjuntar_ibis" });
    // F039: armas de la OT ya certificadas «Pendiente de IBIS»: el certificado debe reemitirse.
    const porReemitir = await this.prisma.$queryRawUnsafe<{ numero: string }[]>(
      `SELECT DISTINCT COALESCE(c.numero, c.codigo) AS numero
         FROM certificado c
         JOIN d11_certificado_arma ca ON ca.certificado_id = c.id
         JOIN d11_arma_ot ao ON ao.id = ca.arma_ot_id
        WHERE c.ot_id = $1::uuid AND c.tenant_id = $2::uuid AND c.deleted_at IS NULL AND c.tipo_documento = 'CERTIFICADO_ARMA'
          AND c.estado IN ('en_firma', 'oficial', 'emitido') AND c.documento_html LIKE '%Pendiente de IBIS%'
          AND EXISTS (SELECT 1 FROM ibis_resultado ir WHERE ir.arma_id = ao.arma_id AND ir.estado = 'asignado' AND ir.deleted_at IS NULL)`,
      otId, tenantId,
    ).catch(() => [] as { numero: string }[]);
    if (porReemitir.length)
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO ot_historial (tenant_id, ot_id, tipo, detalle, usuario_id) VALUES ($1::uuid, $2::uuid, 'd11_ibis_por_reemitir', $3::jsonb, $4::uuid)`,
        tenantId, otId, JSON.stringify({ certificados: porReemitir.map((p) => p.numero) }), req?.user?.sub ?? null,
      ).catch(() => undefined);
    return { data: { otId, asignados: asignados.n, evidenciasCreadas: asignados.evidencias, certificadosPorReemitir: porReemitir.map((p) => p.numero) } };
  }

  /**
   * Crea en el banco de evidencias la vaina y el proyectil de prueba de cada arma
   * ya asociada a su OT (ibis_resultado «asignado»), ligados al arma y a la OT,
   * con su código y su código de barras. Idempotente: un testigo ya enlazado no
   * se repite. También actualiza el contador de hits de las ya creadas.
   */
  private async materializarTestigos(tx: ClienteSql, tenantId: string, req: any): Promise<number> {
    await tx.$executeRawUnsafe(
      `UPDATE evidencia e SET hit_count = t.hit_count, updated_at = now()
         FROM ibis_testigo t
        WHERE t.tenant_id = $1::uuid AND t.evidencia_id = e.id AND t.deleted_at IS NULL
          AND e.hit_count IS DISTINCT FROM t.hit_count`,
      tenantId,
    );
    const pend = await tx.$queryRawUnsafe<any[]>(
      `SELECT t.id, t.uuid_ibis, t.exhibit_number, t.tipo, t.calibre, t.firing_pin_shape, t.breech_face_class,
              t.hit_count, t.fecha_disparo, r.arma_id, r.ot_id, a.serie, a.marca, a.modelo, a.calibre AS arma_calibre,
              o.cliente_id, o.codigo AS ot_codigo,
              (SELECT e.id FROM evidencia e WHERE e.tenant_id = t.tenant_id AND e.uuid_ibis = t.uuid_ibis) AS existente
         FROM ibis_testigo t
         JOIN ibis_resultado r ON r.tenant_id = t.tenant_id AND r.uuid_ibis = t.firearm_uuid
                              AND r.estado = 'asignado' AND r.deleted_at IS NULL AND r.arma_id IS NOT NULL
         JOIN arma a ON a.id = r.arma_id
         LEFT JOIN orden_trabajo o ON o.id = r.ot_id
        WHERE t.tenant_id = $1::uuid AND t.deleted_at IS NULL AND t.evidencia_id IS NULL
        ORDER BY t.fecha_disparo NULLS LAST, t.exhibit_number`,
      tenantId,
    );
    let n = 0;
    for (const t of pend) {
      let evidenciaId: string = t.existente;
      if (evidenciaId) {
        await tx.$executeRawUnsafe(
          `UPDATE evidencia SET arma_id = COALESCE(arma_id, $3::uuid), ot_id = COALESCE(ot_id, $4::uuid),
                  fecha_disparo = COALESCE(fecha_disparo, $5::timestamptz), updated_at = now()
            WHERE id = $1::uuid AND tenant_id = $2::uuid`,
          evidenciaId, tenantId, t.arma_id, t.ot_id, t.fecha_disparo,
        );
      } else {
        const codigo = await this.siguienteCodigo("evidencia", `EV-${anioChile()}-`, tenantId, tx);
        const nombre = t.tipo === "vainilla" ? "Vaina" : "Proyectil";
        const ins = await tx.$queryRawUnsafe<any[]>(
          `INSERT INTO evidencia
             (tenant_id, codigo, uuid_ibis, exhibit_number, tipo, descripcion, categoria_codigo, categoria_texto,
              calibre_texto, firing_pin_shape, breech_face_class, hit_count, estado, codigo_barras, ot_id, cliente_id,
              procedencia, arma_id, fecha_disparo, created_by)
           VALUES ($1::uuid, $2, $3, $4, $5, $6, 'TST', 'Disparo de prueba', $7, $8, $9, $10, 'ingresada', $2, $11::uuid, $12::uuid,
                   'IBIS · disparo de prueba (internación)', $13::uuid, $14::timestamptz, $15::uuid)
           RETURNING id`,
          tenantId, codigo, t.uuid_ibis, t.exhibit_number, t.tipo,
          `${nombre} de prueba del arma serie ${t.serie ?? "s/n"}${t.marca ? ` · ${t.marca}` : ""}${t.modelo ? ` ${t.modelo}` : ""}`,
          t.calibre ?? t.arma_calibre, t.firing_pin_shape, t.breech_face_class, t.hit_count ?? 0, t.ot_id, t.cliente_id,
          t.arma_id, t.fecha_disparo, req?.user?.sub ?? null,
        );
        evidenciaId = ins[0].id;
        await tx.$executeRawUnsafe(
          `INSERT INTO evidencia_movimiento (tenant_id, evidencia_id, evento, hacia_organismo, motivo, registrado_por, ip_origen)
           VALUES ($1::uuid, $2::uuid, 'entrada', 'IDIC · Banco de evidencias', $3, $4::uuid, $5::inet)`,
          tenantId, evidenciaId, `Ingreso automático desde IBIS (${t.exhibit_number ?? t.uuid_ibis}) · OT ${t.ot_codigo ?? "—"}`,
          req?.user?.sub ?? null, this.ip(req),
        );
        n++;
      }
      await tx.$executeRawUnsafe(`UPDATE ibis_testigo SET evidencia_id = $2::uuid, updated_at = now() WHERE id = $1::uuid`, t.id, evidenciaId);
    }
    return n;
  }
}

@Module({
  controllers: [
    SaecCasoController,
    EvidenciaController,
    ArmaController,
    CustodiaEvidenciaController,
    PrestamoEvidenciaController,
    IbisController,
    IbisEtlController,
    SaecCertificadoController,
    SaecIntegracionController,
  ],
})
export class SaecModule {}
