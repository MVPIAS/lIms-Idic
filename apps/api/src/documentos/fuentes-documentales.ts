import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import type { FuenteDocumental } from "./registro-documental.service";
import { fuenteSql, huellaFea, unidadCodigo } from "./fuente-sql";
import { nombreArchivoEmitido, type DocumentoARegistrar } from "./registro";
import { firmadoVigente } from "../fea/fea.datos";
import { pdfEmitido } from "../metrologia/ficha.datos";
import { pdfCertificadoSaec } from "../saec/saec-certificado.pdf";
import { generarPdf } from "../plantilla-render/pdf.renderer";
import { pdfDocumentoCobro } from "../facturacion/documento-cobro";
import { ExportacionFacturaService } from "../facturacion/exportacion-factura.controller";
import { ZONA_CHILE } from "../common/fecha-chile";

// ===========================================================================
// Fuentes del registro documental (revisión del gestor 02-12-2026).
//
// Cada fuente dice qué filas de su tabla son documentos emitidos, cuál es su
// «huella» (si cambia, hay versión nueva: reemisión, anulación, firma FEA) y
// cómo se obtiene el archivo final. La huella se define UNA vez como expresión
// SQL sobre el alias `x` y la usan tanto la búsqueda de pendientes como el
// registro, para que no diverjan.
//
// Aquí están las fuentes que se resuelven con funciones puras o con el render
// de informes. Las que necesitan servicios propios de su módulo (oficio,
// cotización, documentos BPCH) se registran desde ese módulo.
// ===========================================================================

type Db = PrismaClient;

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const desdeBase64 = (s: string | null | undefined) => Buffer.from(s ?? "", "base64");
const fechaCl = (v: unknown) => (v ? new Date(v as any).toLocaleDateString("es-CL", { timeZone: ZONA_CHILE }) : "");

/** Archivo final: la copia firmada con FEA vigente si la hay; si no, el PDF del sistema. */
async function conFea(db: Db, origen: "informe" | "metrologia" | "saec", id: string, sistema: () => Promise<Buffer>, numero: string, rotulo: string) {
  const fea = await firmadoVigente(db, origen, id);
  if (fea) return { nombre: nombreArchivoEmitido(numero, `${rotulo} firmado FEA`), mime: "application/pdf", datos: Buffer.from(fea.datos!), fea: true };
  return { nombre: nombreArchivoEmitido(numero, rotulo), mime: "application/pdf", datos: await sistema(), fea: false };
}

const comentarioDe = (estado: string, fea: boolean, anulado: boolean) =>
  anulado ? `Estado en el origen: ${estado}` : fea ? "Copia firmada con firma electrónica avanzada" : "Emisión";

/* ------------------------------------------------------------- informes --- */


/**
 * Informes, certificados, informes técnicos, IVC, boletines y documentos BPCH
 * de producción nacional (todos son filas de `certificado`). `render` es
 * PlantillaRenderService.pdf con { sistema: true }.
 */
export function fuenteCertificado(render: (id: string, tenantId: string) => Promise<Buffer>): FuenteDocumental {
  return fuenteSql({
    entidad: "certificado",
    tipo: "INFORME",
    tabla: "certificado",
    join: "JOIN orden_trabajo o ON o.id = x.ot_id",
    donde: "x.deleted_at IS NULL AND (x.estado IN ('oficial', 'emitido') OR (x.estado = 'anulado' AND x.oficial_at IS NOT NULL)) AND x.documento_html IS NOT NULL",
    huella: `x.estado || ':' || COALESCE(x.hash_sha256, '') || ':' || ${huellaFea("informe")}`,
    orden: "COALESCE(x.oficial_at, x.fecha) DESC NULLS LAST",
    columnas: `COALESCE(x.numero, x.codigo) AS numero, x.tipo_documento, x.estado, COALESCE(x.unidad_id, o.unidad_principal)::text AS unidad_id,
               x.ot_id::text AS ot_id, o.cliente_id::text AS cliente_id, o.proyecto_id::text AS proyecto_id,
               CASE WHEN array_length(x.muestra_ids, 1) = 1 THEN x.muestra_ids[1]::text END AS muestra_id,
               COALESCE(x.oficial_at, x.fecha, x.emitido_at) AS fecha, o.codigo AS ot_codigo`,
    async construir(db, f) {
      const rotulo = rotuloTipo(f.tipo_documento) ?? "Informe";
      const a = await conFea(db, "informe", f.id, () => render(f.id, f.tenant_id), f.numero, rotulo);
      return {
        tenantId: f.tenant_id,
        entidad: "certificado",
        entidadId: f.id,
        tipo: "INFORME",
        origen: "SISTEMA",
        titulo: `${rotulo} ${f.numero} · OT ${f.ot_codigo}`,
        numeroOficial: f.numero,
        unidadId: f.unidad_id,
        otId: f.ot_id,
        muestraId: f.muestra_id,
        clienteId: f.cliente_id,
        proyectoId: f.proyecto_id,
        fechaEmision: f.fecha,
        estadoOrigen: f.estado,
        huellaOrigen: f.huella,
        grupo: "Informes y certificados",
        archivo: a,
        comentario: comentarioDe(f.estado, a.fea, f.estado === "anulado"),
      };
    },
  });
}

/** Rótulo legible del tipo de documento de un certificado. */
export function rotuloTipo(t: string | null | undefined): string | null {
  if (!t) return null;
  const m: Record<string, string> = {
    INFORME_ENSAYO: "Informe de ensayo",
    CERTIFICADO: "Certificado",
    CERTIFICADO_ANALISIS: "Certificado de análisis",
    INFORME_TECNICO: "Informe técnico",
    IVC: "Informe de verificación",
    BOLETIN: "Boletín",
    INFORME_INSPECCION: "Informe de inspección",
    CERTIFICADO_CONFORMIDAD: "Certificado de conformidad",
    INFORME_INCUMPLIMIENTO: "Informe de incumplimiento",
  };
  return m[t] ?? t.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

/* ------------------------------------------------------------ metrología --- */

export const fuenteCalibracion = fuenteSql({
  entidad: "met_calibracion",
  tipo: "CERT_CALIBRACION",
  tabla: "met_calibracion",
  join: "LEFT JOIN orden_trabajo o ON o.id = x.ot_id",
  donde: "x.deleted_at IS NULL AND x.estado IN ('emitida', 'reemplazada') AND x.documento_html IS NOT NULL AND x.numero_certificado IS NOT NULL",
  huella: `x.estado || ':' || COALESCE(x.certificado_hash, '') || ':' || ${huellaFea("metrologia")}`,
  orden: "x.emitido_at DESC NULLS LAST",
  columnas: `x.numero_certificado, x.codigo_verificacion, x.documento_html, x.certificado_hash, x.emitido_at, x.estado,
             COALESCE(x.unidad_id, o.unidad_principal)::text AS unidad_id, x.ot_id::text AS ot_id, o.cliente_id::text AS cliente_id,
             o.proyecto_id::text AS proyecto_id, o.codigo AS ot_codigo`,
  async construir(db, f) {
    const a = await conFea(db, "metrologia", f.id, async () => (await pdfEmitido(f)).buffer, f.numero_certificado, "Certificado de calibración");
    return {
      tenantId: f.tenant_id,
      entidad: "met_calibracion",
      entidadId: f.id,
      tipo: "CERT_CALIBRACION",
      origen: "SISTEMA",
      titulo: `Certificado de calibración ${f.numero_certificado}${f.ot_codigo ? ` · OT ${f.ot_codigo}` : ""}`,
      numeroOficial: f.numero_certificado,
      unidadId: f.unidad_id,
      otId: f.ot_id,
      clienteId: f.cliente_id,
      proyectoId: f.proyecto_id,
      fechaEmision: f.emitido_at,
      estadoOrigen: f.estado,
      huellaOrigen: f.huella,
      grupo: "Informes y certificados",
      archivo: a,
      comentario: f.estado === "reemplazada" ? "Reemplazado por una reemisión" : comentarioDe(f.estado, a.fea, false),
    };
  },
});

export const fuenteInformeTecnicoMet = fuenteSql({
  entidad: "met_informe_tecnico",
  tipo: "INFORME_TECNICO_MET",
  tabla: "met_informe_tecnico",
  join: "JOIN orden_trabajo o ON o.id = x.ot_id",
  donde: "x.estado IN ('emitido', 'anulado') AND x.documento_html IS NOT NULL AND x.numero IS NOT NULL",
  huella: `x.estado || ':' || COALESCE(x.documento_hash, '')`,
  orden: "x.emitido_at DESC NULLS LAST",
  columnas: `x.numero, x.documento_html, x.documento_hash, x.emitido_at, x.estado, o.unidad_principal::text AS unidad_id,
             x.ot_id::text AS ot_id, o.cliente_id::text AS cliente_id, o.proyecto_id::text AS proyecto_id, o.codigo AS ot_codigo`,
  async construir(_db, f) {
    const datos = await generarPdf(
      f.documento_html,
      { numero: f.numero, codigoVerificacion: "—", hash: f.documento_hash ?? sha(f.documento_html), fecha: fechaCl(f.emitido_at), urlVerificacion: "" } as any,
      `Informe técnico ${f.numero}`,
    );
    return {
      tenantId: f.tenant_id,
      entidad: "met_informe_tecnico",
      entidadId: f.id,
      tipo: "INFORME_TECNICO_MET",
      origen: "SISTEMA",
      titulo: `Informe técnico ${f.numero} · OT ${f.ot_codigo}`,
      numeroOficial: f.numero,
      unidadId: f.unidad_id,
      otId: f.ot_id,
      clienteId: f.cliente_id,
      proyectoId: f.proyecto_id,
      fechaEmision: f.emitido_at,
      estadoOrigen: f.estado,
      huellaOrigen: f.huella,
      grupo: "Informes y certificados",
      archivo: { nombre: nombreArchivoEmitido(f.numero, "Informe técnico"), mime: "application/pdf", datos },
      comentario: comentarioDe(f.estado, false, f.estado === "anulado"),
    };
  },
});

/** Certificado del proveedor externo de calibración, una vez validado. */
export const fuenteServicioExterno = fuenteSql({
  entidad: "met_servicio_externo",
  tipo: "CERT_PROVEEDOR_CAL",
  tabla: "met_servicio_externo",
  join: "JOIN orden_trabajo o ON o.id = x.ot_id",
  donde: "x.estado IN ('validado', 'anulado') AND x.certificado_datos IS NOT NULL",
  huella: `x.estado || ':' || COALESCE(x.certificado_hash, md5(x.certificado_datos))`,
  orden: "x.validado_at DESC NULLS LAST",
  columnas: `x.certificado_numero, x.certificado_nombre, x.certificado_mime, x.certificado_datos, x.estado, x.validado_at,
             o.unidad_principal::text AS unidad_id, x.ot_id::text AS ot_id, o.cliente_id::text AS cliente_id,
             o.proyecto_id::text AS proyecto_id, o.codigo AS ot_codigo`,
  async construir(_db, f) {
    return {
      tenantId: f.tenant_id,
      entidad: "met_servicio_externo",
      entidadId: f.id,
      tipo: "CERT_PROVEEDOR_CAL",
      origen: "ADJUNTO",
      titulo: `Certificado de proveedor externo${f.certificado_numero ? ` ${f.certificado_numero}` : ""} · OT ${f.ot_codigo}`,
      numeroOficial: f.certificado_numero,
      unidadId: f.unidad_id,
      otId: f.ot_id,
      clienteId: f.cliente_id,
      proyectoId: f.proyecto_id,
      fechaEmision: f.validado_at,
      estadoOrigen: f.estado,
      huellaOrigen: f.huella,
      grupo: "Adjuntos",
      archivo: { nombre: f.certificado_nombre || nombreArchivoEmitido(f.certificado_numero, "Certificado proveedor"), mime: f.certificado_mime || "application/pdf", datos: desdeBase64(f.certificado_datos) },
      comentario: "Certificado validado del proveedor externo",
    };
  },
});

/* ------------------------------------------------------------------ SAEC --- */

export const fuenteSaec = fuenteSql({
  entidad: "saec_certificado",
  tipo: "CERT_SAEC",
  tabla: "saec_certificado",
  join: "JOIN evidencia e ON e.id = x.evidencia_id LEFT JOIN orden_trabajo o ON o.id = e.ot_id",
  donde: "x.deleted_at IS NULL AND x.documento_html IS NOT NULL",
  huella: `x.estado || ':' || COALESCE(x.hash_documento, '') || ':' || ${huellaFea("saec")}`,
  orden: "x.emitido_at DESC NULLS LAST",
  columnas: `x.codigo, x.codigo_verificacion, x.hash_documento, x.emitido_at, x.documento_html, x.estado, e.codigo AS evidencia_codigo,
             COALESCE(o.unidad_principal, ${unidadCodigo("D11")})::text AS unidad_id, e.ot_id::text AS ot_id,
             e.muestra_id::text AS muestra_id, COALESCE(e.cliente_id, o.cliente_id)::text AS cliente_id, o.codigo AS ot_codigo`,
  async construir(db, f) {
    const a = await conFea(db, "saec", f.id, () => pdfCertificadoSaec(f), f.codigo, "Certificado SAEC");
    return {
      tenantId: f.tenant_id,
      entidad: "saec_certificado",
      entidadId: f.id,
      tipo: "CERT_SAEC",
      origen: "SISTEMA",
      titulo: `Certificado SAEC ${f.codigo} · evidencia ${f.evidencia_codigo}`,
      numeroOficial: f.codigo,
      unidadId: f.unidad_id,
      otId: f.ot_id,
      muestraId: f.muestra_id,
      clienteId: f.cliente_id,
      fechaEmision: f.emitido_at,
      estadoOrigen: f.estado,
      huellaOrigen: f.huella,
      grupo: "Informes y certificados",
      archivo: a,
      comentario: comentarioDe(f.estado, a.fea, f.estado === "anulado"),
    };
  },
});

/* ----------------------------------------------------- documento de cobro --- */

export const fuenteDocumentoCobro = fuenteSql({
  entidad: "factura",
  tipo: "DOC_COBRO",
  tabla: "factura",
  join: "LEFT JOIN orden_trabajo o ON o.id = x.ot_id",
  donde: "x.deleted_at IS NULL AND x.estado IN ('emitida', 'parcial', 'pagada', 'anulada') AND x.emitida_at IS NOT NULL",
  // El PDF se dibuja con los datos vigentes: cuenta como cambio el estado, el
  // número, el DTE y los montos (un pago no cambia el documento).
  huella: `CASE WHEN x.estado = 'anulada' THEN 'anulada' ELSE 'emitida' END || ':' || COALESCE(x.numero, x.codigo, '') || ':' || COALESCE(x.numero_dte::text, '') || ':' || COALESCE(x.total::text, '')`,
  orden: "x.emitida_at DESC NULLS LAST",
  columnas: `COALESCE(x.numero, x.codigo) AS numero, x.estado, x.emitida_at, ${unidadCodigo("DCO")}::text AS unidad_id,
             x.ot_id::text AS ot_id, x.cliente_id::text AS cliente_id, o.proyecto_id::text AS proyecto_id`,
  async construir(db, f) {
    const d: any = await new ExportacionFacturaService(db as any).datos(f.id, f.tenant_id);
    const datos = await pdfDocumentoCobro(d, d.hoy, { db, tenantId: f.tenant_id, facturaId: f.id });
    return {
      tenantId: f.tenant_id,
      entidad: "factura",
      entidadId: f.id,
      tipo: "DOC_COBRO",
      origen: "SISTEMA",
      titulo: `Documento de cobro ${f.numero}`,
      numeroOficial: f.numero,
      unidadId: f.unidad_id,
      otId: f.ot_id,
      clienteId: f.cliente_id,
      proyectoId: f.proyecto_id,
      fechaEmision: f.emitida_at,
      estadoOrigen: f.estado,
      huellaOrigen: f.huella,
      grupo: "Documentos de cobro",
      archivo: { nombre: nombreArchivoEmitido(f.numero, "Documento de cobro"), mime: "application/pdf", datos },
      comentario: f.estado === "anulada" ? "Estado en el origen: anulada" : "Emisión",
    };
  },
});

/* ----------------------------------------------- adjuntos con estructura --- */

/** Aceptación u OC del cliente adjunta a la cotización. */
export const fuenteOcCliente = fuenteSql({
  entidad: "registro_adjunto",
  tipo: "OC_CLIENTE",
  tabla: "registro_adjunto",
  join: "JOIN cotizacion c ON c.id = x.entidad_id",
  donde: "x.entidad = 'cotizacion' AND x.clase = 'aceptacion' AND x.datos IS NOT NULL",
  huella: `CASE WHEN x.deleted_at IS NULL THEN 'vigente' ELSE 'eliminado' END || ':' || COALESCE(x.hash_sha256, md5(x.datos))`,
  orden: "x.created_at DESC",
  columnas: `x.nombre, x.mime, x.datos, x.created_at, x.deleted_at, x.subido_por::text AS subido_por, c.codigo AS cotizacion_codigo,
             c.aceptacion_numero, c.aceptacion_tipo, c.cliente_id::text AS cliente_id, c.ot_id::text AS ot_id, c.proyecto_id::text AS proyecto_id,
             ${unidadCodigo("DCO")}::text AS unidad_id`,
  async construir(_db, f) {
    const rot = f.aceptacion_tipo ? String(f.aceptacion_tipo).toUpperCase() : "OC";
    return {
      tenantId: f.tenant_id,
      entidad: "registro_adjunto",
      entidadId: f.id,
      tipo: "OC_CLIENTE",
      origen: "ADJUNTO",
      titulo: `${rot === "OC" ? "Orden de compra" : `Aceptación (${rot})`}${f.aceptacion_numero ? ` ${f.aceptacion_numero}` : ""} · cotización ${f.cotizacion_codigo}`,
      numeroOficial: f.aceptacion_numero,
      unidadId: f.unidad_id,
      otId: f.ot_id,
      clienteId: f.cliente_id,
      proyectoId: f.proyecto_id,
      fechaEmision: f.created_at,
      estadoOrigen: f.deleted_at ? "eliminado" : "vigente",
      huellaOrigen: f.huella,
      grupo: "Cotizaciones",
      archivo: { nombre: f.nombre || "aceptacion", mime: f.mime || "application/octet-stream", datos: Buffer.from(f.datos) },
      usuarioId: f.subido_por,
      comentario: "Adjunto de la cotización",
    };
  },
});

/** PDF de la especificación técnica (la ET publicada). */
export const fuenteEspecificacion = fuenteSql({
  entidad: "especificacion_tecnica",
  tipo: "ESPECIFICACION_TECNICA",
  tabla: "especificacion_tecnica",
  join: "JOIN especificacion_tecnica_pdf p ON p.et_id = x.id",
  donde: "p.datos IS NOT NULL",
  huella: `COALESCE(x.estado, '') || ':' || COALESCE(p.hash_sha256, md5(p.datos))`,
  orden: "p.subido_at DESC",
  columnas: `x.codigo, x.version, x.nombre AS et_nombre, x.estado, x.cliente_id::text AS cliente_id, p.nombre, p.datos, p.subido_at,
             p.subido_por::text AS subido_por`,
  async construir(_db, f) {
    return {
      tenantId: f.tenant_id,
      entidad: "especificacion_tecnica",
      entidadId: f.id,
      tipo: "ESPECIFICACION_TECNICA",
      origen: "ADJUNTO",
      titulo: `Especificación técnica ${f.codigo}${f.version ? ` v${f.version}` : ""} · ${f.et_nombre ?? ""}`.trim(),
      numeroOficial: f.codigo,
      unidadId: null,
      clienteId: f.cliente_id,
      fechaEmision: f.subido_at,
      estadoOrigen: f.estado,
      huellaOrigen: f.huella,
      grupo: "Especificaciones técnicas",
      archivo: { nombre: f.nombre || nombreArchivoEmitido(f.codigo, "Especificación técnica"), mime: "application/pdf", datos: desdeBase64(f.datos) },
      usuarioId: f.subido_por,
      comentario: "PDF de la especificación técnica",
    };
  },
});

/** Documentos no-informe de la OT (cartas, copias, planillas) con archivo. */
export const fuenteDocumentoOt = fuenteSql({
  entidad: "ot_documento_registro",
  tipo: "DOC_OT",
  tabla: "ot_documento_registro",
  join: "JOIN orden_trabajo o ON o.id = x.ot_id",
  donde: "x.archivo_datos IS NOT NULL",
  huella: `CASE WHEN x.deleted_at IS NULL THEN 'vigente' ELSE 'anulado' END || ':' || COALESCE(x.archivo_hash, md5(x.archivo_datos))`,
  orden: "x.created_at DESC",
  columnas: `x.tipo, x.numero, x.version, x.fecha, x.descripcion, x.archivo_nombre, x.archivo_mime, x.archivo_datos, x.deleted_at,
             x.registrado_por::text AS registrado_por, o.unidad_principal::text AS unidad_id, x.ot_id::text AS ot_id,
             o.cliente_id::text AS cliente_id, o.proyecto_id::text AS proyecto_id, o.codigo AS ot_codigo`,
  async construir(_db, f) {
    return {
      tenantId: f.tenant_id,
      entidad: "ot_documento_registro",
      entidadId: f.id,
      tipo: "DOC_OT",
      origen: "ADJUNTO",
      titulo: `${f.tipo ?? "Documento"} ${f.numero ?? ""}${f.version ? ` v${f.version}` : ""} · OT ${f.ot_codigo}`.replace(/\s+/g, " "),
      numeroOficial: f.numero,
      unidadId: f.unidad_id,
      otId: f.ot_id,
      clienteId: f.cliente_id,
      proyectoId: f.proyecto_id,
      fechaEmision: f.fecha,
      estadoOrigen: f.deleted_at ? "anulado" : "vigente",
      huellaOrigen: f.huella,
      grupo: "Documentos de la OT",
      archivo: { nombre: f.archivo_nombre || "documento", mime: f.archivo_mime || "application/octet-stream", datos: desdeBase64(f.archivo_datos) },
      usuarioId: f.registrado_por,
      comentario: f.descripcion ?? "Documento de la OT",
    };
  },
});
