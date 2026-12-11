import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Module, NotFoundException, OnModuleInit,
  Param, ParseUUIDPipe, Post, Put, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors,
} from "@nestjs/common";
import { errorEntregaSinFea, feaPublica, pdfFeaParaCliente } from "../fea/fea.datos";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { AuthGuard } from "@nestjs/passport";
import { ApiTags, ApiBearerAuth } from "@nestjs/swagger";
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso } from "../auth/permisos.decorator";
import { Public } from "../auth/public.decorator";
import { AmbitoUnidad } from "../rbac/ambito-unidad.guard";
import { AlcanceService } from "../rbac/alcance.service";
import { ancestroDeTipo, descendientes, resolverAmbito } from "../rbac/alcance";
import { definicionAmbito } from "../rbac/rbac.constants";
import { RbacModule } from "../rbac/rbac.module";
import { registrarFuenteBandeja, type ItemBandeja } from "../rbac/bandeja.service";
import { FirmasMatrizService } from "../rbac/firmas-matriz.controller";
import { documentoCompleto, type Sello } from "../plantilla-render/plantilla-defecto";
import { generarPdf } from "../plantilla-render/pdf.renderer";
import { calcularCalibracion, type Componente, type Divisores, type Punto } from "./metrologia.calc";
import {
  REGISTRO_MOTORES, calcularConMotor, motorDeProceso, motivoOpciones, opcionesPorDefecto, PROCESOS_POR_PUNTOS, type ResumenMotor,
} from "./motores";
import { CASOS_REFERENCIA, esClaveExcel, verificarParidad } from "./motores/paridad";
import { CASOS_LNF, verificarParidadLNF } from "./motores/paridad-lnf";
import { balancePorPunto } from "./motores/balance";
import {
  condicionesAlMotor, condicionesCorregidas, condicionesDeAuxiliares, errorNormalizado, leerValoresPatron, puntosFueraDeRango, valoresPatronAlMotor,
  type Auxiliar, type CondicionesHoja, type ConfigFicha, type PatronRango, type ValoresPatron,
} from "./ficha.reglas";
import { actualizarEquipoDueno, actualizarPatronLnf, destinatariosDe, enviarCertificado, leerConfigFicha } from "./ficha.datos";
import { ConfiguracionModule, MailService } from "../configuracion/configuracion.module";
import { CASOS_1510, verificarParidad1510 } from "./motores/paridad-1510";
import { armarCertificado, datosCertificado, type ContextoCertificado, type FirmaCert } from "./metrologia.certificado";
import { certificadoHtmlVigente } from "./certificado-plantilla";
import { PlantillasFijasService } from "../plantillas-fijas/plantillas-fijas.service";
import { DEF_MET_CERTIFICADO, contextoCertificadoLmt } from "../plantillas-fijas/docs/met-certificado";
import { DEF_MET_CERTIFICADO_LNF, contextoCertificadoLnf } from "../plantillas-fijas/docs/met-certificado-lnf";
import { formatoDe } from "./certificado/formato-it";
import {
  avisosPresentacion, formatosDe, leerPresentacion, MODOS_ESQUEMA, resumenCambios, validarPresentacion, type Presentacion,
} from "./certificado/presentacion";
import { CLAVE_LOGO, claveValida, clavesEsquema, esquemaEfectivo, imagenCert, MAX_IMAGEN_BYTES, revisarImagen, type FilaImagen } from "./certificado/imagenes";
import {
  ESTADO_TRAS, accionesDisponibles, clavePaso, codigoCalibracion, estadoDe, fechaCalibracion, motivoNoEnviable, motivoRechazo, ordenElabora,
  pasoPendiente, pasosSinResponsable,
  plantillaVacia, puedeFirmarPaso, motivoAutoRevision, motivoReemisionSinRevisor, motivoFechaFutura, motivoReemplazado, type AccionCal, type ContextoCal, type FirmaHecha, type PasoFirmaCal,
} from "./metrologia.flujo";
import { calibracionesDeOt, instrumentosDeOt } from "./metrologia-ot.datos";
import {
  correlativoDe, formatearNumero, formatoValido, instrumentoDesdeOt, motivoCalibrar, pasosFicha, siguienteCorrelativo,
} from "./metrologia-ot.reglas";
import { MetrologiaOtController, MetrologiaOtService } from "./metrologia-ot.controller";
import { MetrologiaDocumentosController, MetrologiaDocumentosService } from "./metrologia-documentos.controller";
import { urlVerificacionBase } from "../common/url-verificacion";
import {
  avisosFechas, cmcPara, codigoVerificacionValido, convertir, estadoPatron, motivoHabilitacion, motivoNoEmiteMetrologo, nuevoCodigoVerificacion, numeroCertificado,
  revisarPatrones, uCertificada, normalizarLaboratorios, coeficientesSmpEditados, type FilaCmc, type Firmante,
} from "./metrologia.reglas";
import { ZONA_CHILE, SQL_ZONA, hoyChile, diaChile } from "../common/fecha-chile";
import { esModalidadReemision, motivoNoReemite, numeroModificado } from "../common/leyenda-reemision";
import { avisosCotizadoLnf, validarAmbienteLnf } from "./hoja-lnf.reglas";
import { avisarGestor } from "../common/eventos";

// ---------------------------------------------------------------------------
// Módulo Metrología (Sección SAM: LMT, LMTE, LNF). Cada proceso se calcula con
// su motor (14 validados contra los Excel del LMT + ITM03 e ITV05 desde los casos
// del 15-10, ISO 376 del LNF, formulario por puntos). Circuito según la matriz de
// firmas: borrador → en revisión → (jefe del laboratorio) en firma → (jefe de
// departamento) emitida; reemisión con reemplazo. Ver docs/FLUJO_METROLOGIA.md.
// Todo por SQL crudo (las tablas met_* no están en Prisma).
// ---------------------------------------------------------------------------
const prisma = new PrismaClient();

/** Laboratorios de la Sección Metrología a los que puede pertenecer una calibración. */
const LABS_SAM = ["LMT", "LMTE", "LNF", "LCAD"];
const TIPO_DOC = "CERTIFICADO_CALIBRACION";
/** Entradas que salen de un maestro (C5: CMC versionada) o son constantes del método: no se escriben en el formulario. */
const CAMPOS_MAESTRO: Record<string, string[]> = { ITM02: ["mcm"], ITV05: ["cmcTabla", "tan", "uEqW", "uEqA"], ITM03: ["rho0", "rhoAl"] };
/** Motores cuya U certificada es la ASIGNADA por clase (OIML R111), no la calculada. */
const U_ASIGNADA = new Set(["ITM01", "ITM03"]);
const URL_VERIFICACION = () => urlVerificacionBase();

const PuntoSchema = z.object({
  nominal: z.coerce.number(),
  correccion: z.coerce.number().default(0),
  uPatron: z.coerce.number().default(0),
  deriva: z.coerce.number().default(0),
  lecturas: z.array(z.coerce.number()).default([]),
});
const texto = z.union([z.string(), z.number()]).transform((x) => String(x).slice(0, 300)).nullish();
const fechaTexto = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha AAAA-MM-DD").nullish().or(z.literal(""));
/** Datos del instrumento, del cliente y de la OT que se imprimen en el certificado (lo desconocido se descarta). */
const InstrumentoSchema = z.object({
  item: texto, marca: texto, modelo: texto, serie: texto, idEspecial: texto, cap: texto, res: texto, rango: texto, unidad: texto, clase: texto,
  cliente: texto, solicitante: texto, contacto: texto, direccion: texto, ot: texto,
  fechaOt: fechaTexto, fechaRecepcion: fechaTexto,
  lugar: z.enum(["instalaciones", "cliente"]).nullish().or(z.literal("")),
  desviacion: texto,
}).strip();
/** Mensajes de las lecturas de los equipos auxiliares (frases completas: la pantalla las muestra tal cual). */
const RANGO_TEMP = "La temperatura del termohigrómetro debe estar entre −50 y 150 °C.";
const RANGO_HUM = "La humedad del termohigrómetro debe estar entre 0 y 100 %HR.";
const RANGO_PRES = "La presión del barómetro debe estar entre 300 y 1200 hPa (escríbala en hPa, no en kPa).";
const CrearSchema = z.object({
  procesoCodigo: z.string().min(2),
  /** Ítem (instrumento) de la OT del que nace la calibración: obligatorio al crear (EP-04 P3.1). */
  otInstrumentoId: z.string().uuid().nullish(),
  patronId: z.string().uuid().nullish(),
  /** Patrones usados (máximo 3) del maestro: se bloquea si alguno está vencido a la fecha de calibración. */
  patronIds: z.array(z.string().uuid()).max(3, "Se pueden elegir hasta 3 patrones.").default([]),
  /** Laboratorio (LMT, LMTE, LNF, LCAD): obligatorio solo en procesos sin laboratorio fijo (PTS01). */
  laboratorio: z.string().max(10).nullish(),
  /** Fecha de calibración AAAA-MM-DD (por defecto, hoy). */
  fecha: z.string().max(10).nullish(),
  instrumento: InstrumentoSchema.default({}),
  /** Obsoleto: el patrón sale del maestro (patronIds); se ignora para no imprimir patrones sin control de vigencia. */
  patronSnap: z.record(z.any()).optional(),
  ambiente: z.record(z.union([z.string(), z.number()]).transform((x) => String(x).slice(0, 40))).default({}),
  cond: z.record(z.coerce.number()).default({}),
  intervaloMeses: z.coerce.number().int().min(0).max(120, "El intervalo de calibración no puede superar 120 meses.").default(12),
  /**
   * Termohigrómetro y barómetro del maestro con sus lecturas (EP-04 P3.4): el servidor corrige
   * con el error de su certificado (se resta) y deja las condiciones corregidas en el certificado.
   */
  auxiliares: z.object({
    termohigrometroId: z.string().uuid().nullish(),
    barometroId: z.string().uuid().nullish(),
    lecturas: z.object({
      temp: z.array(z.coerce.number().min(-50, RANGO_TEMP).max(150, RANGO_TEMP).nullable()).max(10).default([]),
      hum: z.array(z.coerce.number().min(0, RANGO_HUM).max(100, RANGO_HUM).nullable()).max(10).default([]),
      pres: z.array(z.coerce.number().min(300, RANGO_PRES).max(1200, RANGO_PRES).nullable()).max(10).default([]),
    }).default({}),
  }).nullish(),
  puntos: z.array(PuntoSchema).default([]),
  /** B-043: motivo por el que se cambian los valores del patrón que vienen del maestro (corrección, U, deriva). */
  motivoValoresPatron: z.string().trim().max(500).nullish(),
  /** Datos de entrada del motor de la IT y correcciones aplicadas (hallazgos). */
  motor: z.object({ datos: z.record(z.any()), opciones: z.record(z.boolean()).default({}) }).optional(),
  /** Comentarios internos de la hoja de control (R9, LNF): no se imprimen en el certificado. */
  comentarios: z.string().trim().max(4000, "Los comentarios de la hoja admiten hasta 4.000 caracteres.").nullish(),
});
type CrearDto = z.infer<typeof CrearSchema>;
const CalcularSchema = z.object({ datos: z.record(z.any()), opciones: z.record(z.boolean()).default({}) });
const MotivoSchema = z.object({ motivo: z.string().trim().min(5, "Indique el motivo (mínimo 5 caracteres)").max(2000) });
/** Reemisión: «reemplazo» (número nuevo, por defecto) o «modificacion» (mismo número con versión, solo con la OT abierta). */
const ReemisionSchema = MotivoSchema.extend({ modalidad: z.enum(["reemplazo", "modificacion"]).default("reemplazo") });
/** Presentación del certificado (respuesta del LMT del 21-10): solo se cambia lo que se envía. */
const PresentacionSchema = z.object({
  acreditado: z.boolean().nullable().optional(),
  acreditadoMotivo: z.string().max(500).nullable().optional(),
  reemplaza: z.string().max(40).nullable().optional(),
  reemplazaMotivo: z.string().max(500).nullable().optional(),
  observaciones: z.string().max(4000).nullable().optional(),
  campos: z.record(z.string().max(200)).optional(),
  esquemaModo: z.enum(MODOS_ESQUEMA as [string, ...string[]]).optional(),
  esquemaPie: z.string().max(300).nullable().optional(),
  /** Formato del certificado del proceso (ITT01: «astm», termómetros de fabricación ASTM). */
  formato: z.string().max(20).optional(),
}).strict();
type ArchivoSubido = { buffer: Buffer; originalname?: string; mimetype?: string; size?: number };

/** Quita los valores del Excel (x_, y_, z_, w_, x, xT) y las entradas que vienen de un maestro. */
function soloEntradas(v: any, it?: string): any {
  const quitar = new Set(it ? CAMPOS_MAESTRO[it] ?? [] : []);
  const rec = (x: any): any => {
    if (Array.isArray(x)) return x.map(rec);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).filter(([k]) => !esClaveExcel(k) && !quitar.has(k)).map(([k, y]) => [k, rec(y)]));
    return x;
  };
  return rec(v);
}

/** Calcula con el motor y rechaza datos incompletos (con el motivo si el motor lo da). */
function ejecutarMotor(it: string, datos: Record<string, any>, opciones: Record<string, boolean>) {
  // Hoja del LNF (R9): condiciones ambientales con el dato y su unidad antes de calcular.
  if (it === "LCPNF-IT01") {
    const amb = validarAmbienteLnf(datos ?? {});
    if (amb.errores.length) throw new BadRequestException(amb.errores.join(" "));
  }
  let out: ReturnType<typeof calcularConMotor>;
  try {
    out = calcularConMotor(it, datos, opciones);
  } catch (e: any) {
    const motivo = typeof e?.message === "string" && /^[A-ZÁÉÍÓÚ]/.test(e.message) && !/undefined|null|NaN|reading/.test(e.message) ? `: ${e.message}` : ": faltan entradas o alguna no es válida";
    throw new BadRequestException(`Datos incompletos para ${it}${motivo}`);
  }
  const malos = out.resumen.puntos.filter((p) => !Number.isFinite(p.U));
  if (!out.resumen.puntos.length || malos.length)
    throw new BadRequestException(`Datos incompletos para ${it}: revise las lecturas (${malos.length} punto(s) sin resultado)`);
  return out;
}

/** Avisos de la hoja del LNF: ISO 376 fuera de 18–28 °C y diferencias con lo cotizado en el ítem (R9). */
function avisosHojaLnf(proceso: string, item: { sentido?: string | null; puntos?: string | null; numero?: number | null } | null, d: CrearDto): string[] {
  const datos = d.motor?.datos;
  if (motorDeProceso(proceso)?.it !== "LCPNF-IT01" || !datos) return [];
  return [...validarAmbienteLnf(datos).avisos, ...(item ? avisosCotizadoLnf(item, datos as any) : [])];
}

function tenantId(req: any): string {
  const id = req?.user?.tenantId;
  if (!id) throw new NotFoundException("Tenant no resuelto");
  return id;
}
const permisosDe = (req: any): string[] => req?.user?.permisos ?? [];
const esSuperadmin = (req: any) => (req?.user?.roles ?? []).includes("SUPERADMIN");
const tiene = (req: any, p: string) => esSuperadmin(req) || permisosDe(req).includes(p);
const fechaIso = (d: any): string => (d instanceof Date ? diaChile(d) ?? "" : String(d ?? "").slice(0, 10));

async function cargarDivisores(): Promise<Divisores> {
  const rows = await prisma.$queryRawUnsafe<any[]>(`SELECT codigo, divisor FROM met_distribucion`);
  return Object.fromEntries(rows.map((r) => [r.codigo, Number(r.divisor)]));
}
async function cargarProceso(codigo: string) {
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT p.id, p.codigo, p.nombre, p.metodo, p.norma, p.laboratorio, p.acreditacion, p.prefijo_certificado,
            m.codigo AS mag, m.nombre AS mag_nombre, m.unidad, m.decimales
       FROM met_proceso p JOIN met_magnitud m ON m.id = p.magnitud_id WHERE p.codigo = $1 AND p.activo`, codigo);
  if (!rows.length) throw new NotFoundException(`Proceso ${codigo} no encontrado`);
  const p = rows[0];
  const comps = await prisma.$queryRawUnsafe<any[]>(
    `SELECT c.simbolo, c.nombre, c.distribucion, c.fuente, c.orden
       FROM met_componente c JOIN met_proceso pr ON pr.magnitud_id = c.magnitud_id
      WHERE pr.codigo = $1 ORDER BY c.orden`, codigo);
  return { ...p, componentes: comps as Componente[] };
}
/** CMC del maestro (C5) de un proceso; todas sus versiones activas (la vigencia se filtra por fecha). */
async function cargarCmc(proceso: string): Promise<FilaCmc[]> {
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT proceso_codigo, acreditacion, version, vigente_desde, vigente_hasta, rango_min, rango_max, incluye_min, unidad_rango,
            resolucion, tipo, a, b, unidad_cmc, variante
       FROM met_cmc WHERE proceso_codigo = $1 AND activo ORDER BY rango_min`, proceso);
  return rows.map((r) => ({ ...r, vigente_desde: fechaIso(r.vigente_desde), vigente_hasta: r.vigente_hasta ? fechaIso(r.vigente_hasta) : null }));
}
const vigenteEn = (f: FilaCmc, fecha: string) => String(f.vigente_desde) <= fecha && (!f.vigente_hasta || String(f.vigente_hasta) >= fecha);

/**
 * Entradas del motor que vienen del maestro de CMC (C5) en vez de constantes:
 * ITM02 → tabla [desde g, hasta g, CMC mg]; ITV05 → tabla [desde mL, hasta mL, a].
 */
function inyectarCmc(it: string, datos: any, filas: FilaCmc[], fecha: string): any {
  const vig = filas.filter((f) => vigenteEn(f, fecha));
  if (it === "ITM02") {
    const t = vig.filter((f) => f.unidad_rango === "g" && f.unidad_cmc === "mg" && f.tipo === "valor").map((f) => [f.rango_min, f.rango_max, f.a]);
    return t.length ? { ...datos, mcm: t } : datos;
  }
  if (it === "ITV05") {
    const t = vig.filter((f) => f.tipo === "raiz").map((f) => [f.rango_min, f.rango_max, f.a]);
    return t.length ? { ...datos, cmcTabla: t } : datos;
  }
  return datos;
}

/**
 * U certificada por punto (C5 y C12): máx(U del motor, CMC del maestro) con dos cifras
 * significativas; en masas patrón, la U asignada por clase. Marca «*» los puntos fuera
 * del alcance acreditado cuando el proceso tiene CMC en el maestro.
 */
function aplicarCmc(resumen: ResumenMotor, filas: FilaCmc[], p: { proceso: string; motor: string; fecha: string; unidad: string; unidadU: string; resolucion: number | null; acreditado: boolean }) {
  if (p.motor === "LCPNF-IT01") return resumen;
  const vig = filas.filter((f) => vigenteEn(f, p.fecha));
  const versiones = new Set<string>();
  const puntos = resumen.puntos.map((x) => {
    const unidad = x.unidad || p.unidad;
    const evaluable = vig.some((f) => convertir(x.nominal, unidad, f.unidad_rango) != null);
    const c = evaluable ? cmcPara(vig, { proceso: p.proceso, fecha: p.fecha, nominal: x.nominal, unidad, unidadU: p.unidadU, resolucion: p.resolucion }) : null;
    if (c) versiones.add(c.fila.version);
    const base = x.Ucert ?? x.U;
    const uCertificado = U_ASIGNADA.has(p.motor) ? (c ? Math.max(base as number, c.cmc) : base) : uCertificada(base, c?.cmc ?? null);
    return { ...x, cmc: c?.cmc ?? null, uCertificado, fueraAlcance: p.acreditado && evaluable && !c };
  });
  const us = puntos.map((x) => x.uCertificado).filter((u): u is number => u != null && Number.isFinite(u));
  return { ...resumen, puntos, uCert: us.length ? Math.max(...us) : resumen.uCert, cmc: [...versiones] } as ResumenMotor;
}

/** Nombre del departamento que firma (parámetro; si no, el del organigrama). */
async function nombreDepartamento(alcance: AlcanceService, t: string, unidadId: string | null): Promise<{ nombre: string; origen: string }> {
  const p = await prisma.$queryRawUnsafe<any[]>(
    `SELECT etiqueta FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = 'certificado_calibracion' AND codigo = 'nombre_departamento' AND activo LIMIT 1`, t);
  if (p[0]?.etiqueta?.trim()) return { nombre: p[0].etiqueta.trim(), origen: "parametro" };
  const arbol = await alcance.arbol(t);
  const base = unidadId ?? arbol.porCodigo.get("SAM")?.id ?? null;
  const d = base ? ancestroDeTipo(arbol, base, "DEPARTAMENTO") : null;
  return { nombre: d?.nombre ?? "Departamento", origen: "organigrama" };
}


async function registroFirmas(t: string): Promise<(Firmante & { id: string })[]> {
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT id, iniciales, funcion, magnitudes, laboratorios, usuario_id, activo FROM met_firmante WHERE tenant_id = $1::uuid`, t);
  return rows.map((r) => ({ id: r.id, iniciales: r.iniciales, funcion: r.funcion, magnitudes: r.magnitudes ?? [], laboratorios: r.laboratorios ?? [], usuarioId: r.usuario_id, activo: r.activo }));
}

/** Datos de quien firma (nombre, grado y cargo) para el certificado. */
async function firmanteDe(usuarioId: string): Promise<{ nombre: string; grado: string | null; cargo: string | null }> {
  const r = await prisma.$queryRawUnsafe<any[]>(
    `SELECT u.nombre_completo, COALESCE(NULLIF(u.grado, ''), g.nombre) AS grado, u.cargo
       FROM usuario u LEFT JOIN grado_militar g ON g.id = u.grado_id WHERE u.id = $1::uuid`, usuarioId);
  return { nombre: r[0]?.nombre_completo ?? "—", grado: r[0]?.grado ?? null, cargo: r[0]?.cargo ?? null };
}

interface Circuito {
  pasos: PasoFirmaCal[] | null; firmas: any[]; actual: PasoFirmaCal | null; ultimo: boolean; jefes: PasoFirmaCal[]; elabora: PasoFirmaCal | null;
  /** Motivo si la matriz no se pudo resolver o no devolvió pasos (entonces nadie firma ni se envía). */
  errorMatriz: string | null;
}

// ===========================================================================
/**
 * Errores del certificado de un auxiliar (temp/hum/pres → {error, U}): se guardan solo las
 * magnitudes con algún valor; si no queda ninguna, NULL (el formulario envía todas, vacías incluidas).
 */
export function correccionesLimpias(c: Record<string, { error?: number | null; U?: number | null } | null | undefined> | null): string | null {
  if (!c) return null;
  const out: Record<string, { error: number | null; U: number | null }> = {};
  for (const [k, v] of Object.entries(c)) {
    if (!v) continue;
    const error = v.error ?? null, U = v.U ?? null;
    if (error != null || U != null) out[k] = { error, U };
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

@ApiTags("metrología")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@AmbitoUnidad("SAM")
@Controller("metrologia")
export class MetrologiaController implements OnModuleInit {
  constructor(
    private readonly alcance: AlcanceService,
    private readonly matriz: FirmasMatrizService,
    private readonly mail: MailService,
    private readonly fijas: PlantillasFijasService,
  ) {}

  /**
   * Vista previa de las plantillas SIS-MET-CERT (LMT) y SIS-MET-CERT-LNF con una
   * calibración real («Versiones de plantillas»): las del alcance de quien la
   * pide, con el mismo contexto que el borrador del certificado.
   */
  private registrarFuentesPlantillas() {
    const registros = (lnf: boolean) => async (req: any, t: string) => {
      const filas = await prisma.$queryRawUnsafe<any[]>(
        `SELECT c.id::text AS id, c.codigo, c.numero_certificado, c.estado, c.unidad_id::text AS unidad_id, m.nombre AS magnitud, o.codigo AS ot
           FROM met_calibracion c JOIN met_proceso pr ON pr.id = c.proceso_id JOIN met_magnitud m ON m.id = pr.magnitud_id
           LEFT JOIN orden_trabajo o ON o.id = c.ot_id
          WHERE c.tenant_id = $1::uuid AND c.deleted_at IS NULL AND (COALESCE(c.motor, '') = 'LCPNF-IT01') = $2
          ORDER BY c.created_at DESC LIMIT 60`, t, lnf);
      const visibles = await this.alcance.filtroUnidades(req, "metrologia.ver");
      return filas
        .filter((f) => visibles === null || !f.unidad_id || visibles.includes(f.unidad_id))
        .map((f) => ({ id: f.id, unidadId: f.unidad_id, etiqueta: `${f.numero_certificado ?? f.codigo} · ${f.magnitud ?? ""}${f.ot ? ` · OT ${f.ot}` : ""} · ${f.estado}` }));
    };
    const contexto = (lnf: boolean) => async (req: any, t: string, id: string) => {
      const cal = await this.cargar(id, req);
      const ctx = await this.contextoCertificado(t, cal, await this.circuito(t, cal));
      const numero = cal.numero_certificado ?? `BORRADOR ${cal.codigo}`;
      return {
        ctx: lnf ? contextoCertificadoLnf(cal, ctx) : contextoCertificadoLmt(cal, ctx),
        formatoFijo: () => armarCertificado(cal, ctx).html,
        titulo: `Certificado de Calibración ${numero}`,
      };
    };
    this.fijas.registrar({ clave: DEF_MET_CERTIFICADO.clave, registros: registros(false), contexto: contexto(false) });
    this.fijas.registrar({ clave: DEF_MET_CERTIFICADO_LNF.clave, registros: registros(true), contexto: contexto(true) });
  }

  /** Las tarjetas de Metrología se suman a «Mi bandeja» (GET /me/bandeja) de cualquier perfil. */
  onModuleInit() {
    registrarFuenteBandeja((req) => this.bandejaMetrologia(req));
    this.registrarFuentesPlantillas();
  }

  /**
   * «Mi bandeja» de Metrología (EP-04 PX.3, BL-156): lo que le toca al usuario según la
   * matriz de firmas y su alcance: borradores por enviar y devueltas (metrólogo), por revisar
   * (Jefe del laboratorio o subrogante), por firmar y emitir (Jefe de Departamento o
   * metrólogo habilitado), certificados por entregar e instrumentos asignados por calibrar.
   * Solo tarjetas con algo pendiente, salvo las del metrólogo, que siempre se ven.
   */
  async bandejaMetrologia(req: any): Promise<ItemBandeja[]> {
    const t = req?.user?.tenantId, yo = req?.user?.sub;
    if (!t || !yo || !tiene(req, "metrologia.ver")) return [];
    const filtro = await this.alcance.filtroUnidades(req, "metrologia.ver");
    const arbol = await this.alcance.arbol(t);
    const enSam = [...(resolverAmbito(arbol, definicionAmbito("SAM"))?.unidades ?? [])];
    const unidades = filtro === null ? null : filtro.filter((u) => enSam.includes(u));
    if (unidades && !unidades.length) return [];
    const cals = await prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id, c.codigo, c.estado, c.created_by, c.devuelto_motivo, c.unidad_id, c.ot_id, c.entregado_at,
              (c.resumen IS NOT NULL OR c.u_max IS NOT NULL) AS calculada, m.codigo AS magnitud, un.codigo AS laboratorio,
              EXISTS (SELECT 1 FROM met_calibracion x WHERE x.reemplaza_id = c.id AND x.deleted_at IS NULL AND x.estado <> 'reemplazada') AS reemision_en_curso
         FROM met_calibracion c JOIN met_proceso pr ON pr.id = c.proceso_id JOIN met_magnitud m ON m.id = pr.magnitud_id
         LEFT JOIN unidad un ON un.id = c.unidad_id
        WHERE c.tenant_id = $1::uuid AND c.deleted_at IS NULL
          AND (c.estado IN ('borrador', 'calculada', 'en_revision', 'en_firma') OR (c.estado = 'emitida' AND c.entregado_at IS NULL AND c.ot_id IS NOT NULL))
          AND ($2::uuid[] IS NULL OR c.unidad_id = ANY($2::uuid[]))
        ORDER BY c.created_at DESC LIMIT 500`, t, unidades);
    const ctxs = cals.length ? await this.contextos(req, cals) : [];
    const acc = (i: number) => accionesDisponibles(ctxs[i].ctx);
    const contar = (f: (c: any, i: number) => boolean) => cals.reduce((n, c, i) => n + (f(c, i) ? 1 : 0), 0);
    const porCalibrar = await prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM met_ot_instrumento i JOIN orden_trabajo o ON o.id = i.ot_id
        WHERE i.tenant_id = $1::uuid AND i.metrologo_id = $2::uuid AND i.estado IN ('por_recibir', 'recibido') AND o.estado NOT IN ('cerrada', 'anulada')
          AND NOT EXISTS (SELECT 1 FROM met_calibracion c WHERE c.ot_instrumento_id = i.id AND c.deleted_at IS NULL AND c.estado <> 'reemplazada')`, t, yo);
    const item = (clave: string, titulo: string, descripcion: string, cantidad: number, ruta: string, sev: "warn" | "alta" = "warn"): ItemBandeja =>
      ({ clave, titulo, descripcion, cantidad, ruta, severidad: cantidad > 0 ? sev : "info" });
    const metrologo = tiene(req, "metrologia.crear");
    const entrega = tiene(req, "certificado.entregar") || metrologo;
    const tarjetas = [
      item("met_por_calibrar", "Instrumentos por calibrar", "Instrumentos de OT asignados a usted, por recibir o recibidos sin calibración", porCalibrar[0]?.n ?? 0, "/metrologia/nueva"),
      item("met_por_enviar", "Calibraciones por enviar", "Borradores suyos calculados: fírmelos y envíelos a revisión", contar((c, i) => acc(i).includes("ENVIAR") && !c.devuelto_motivo), "/metrologia?pendiente=enviar"),
      item("met_devueltas", "Calibraciones devueltas", "Devueltas por el revisor: corrija la toma de datos y vuelva a enviarlas", contar((c) => c.created_by === yo && ["borrador", "calculada"].includes(c.estado) && !!c.devuelto_motivo), "/metrologia?pendiente=devueltas", "alta"),
      item("met_por_revisar", "Calibraciones por revisar", "Revisión técnica que le asigna la matriz de firmas (Jefe del laboratorio o subrogante)", contar((_c, i) => acc(i).includes("FIRMAR")), "/metrologia?pendiente=revisar"),
      item("met_por_emitir", "Certificados por firmar y emitir", "Certificados con la revisión técnica aprobada que esperan su firma", contar((_c, i) => acc(i).includes("EMITIR")), "/metrologia?pendiente=emitir"),
      item("met_por_entregar", "Certificados por entregar", "Certificados emitidos sin entrega registrada", entrega ? contar((c) => c.estado === "emitida" && !c.entregado_at && !!c.ot_id) : 0, "/metrologia?pendiente=entregar"),
    ];
    const delMetrologo = new Set(["met_por_calibrar", "met_por_enviar", "met_devueltas"]);
    return tarjetas.filter((x) => x.cantidad > 0 || (metrologo && delMetrologo.has(x.clave)));
  }

  /** La bandeja de Metrología del usuario (las mismas tarjetas que suma «Mi bandeja»). */
  @Get("bandeja")
  @RequierePermiso("metrologia.ver")
  async miBandeja(@Req() req: any) {
    return { data: await this.bandejaMetrologia(req) };
  }

  /** Códigos de laboratorio de la sección visibles para el usuario (null = todos). */
  private async labsVisibles(req: any): Promise<Set<string> | null> {
    const filtro = await this.alcance.filtroUnidades(req);
    if (filtro === null) return null;
    const arbol = await this.alcance.arbol(req.user?.tenantId);
    const visibles = new Set(filtro);
    return new Set(LABS_SAM.filter((c) => {
      const n = arbol.porCodigo.get(c);
      return n && descendientes(arbol, n.id, true).some((id) => visibles.has(id));
    }));
  }

  /** Procesos con su magnitud, laboratorio, acreditación, motor y componentes (solo los de los laboratorios del usuario). */
  @Get("procesos")
  @RequierePermiso("metrologia.ver")
  async procesos(@Req() req: any) {
    const procs = await prisma.$queryRawUnsafe<any[]>(
      `SELECT p.codigo, p.nombre, p.metodo, p.norma, p.revision, p.laboratorio, p.acreditacion, p.prefijo_certificado,
              m.codigo AS magnitud, m.nombre AS magnitud_nombre, m.unidad, m.decimales
         FROM met_proceso p JOIN met_magnitud m ON m.id = p.magnitud_id WHERE p.activo ORDER BY p.laboratorio NULLS LAST, m.codigo, p.codigo`);
    const comps = await prisma.$queryRawUnsafe<any[]>(
      `SELECT m.codigo AS magnitud, c.simbolo, c.nombre, c.distribucion, c.fuente, c.orden
         FROM met_componente c JOIN met_magnitud m ON m.id = c.magnitud_id ORDER BY m.codigo, c.orden`);
    const byMag: Record<string, any[]> = {};
    comps.forEach((c) => { (byMag[c.magnitud] ??= []).push(c); });
    const labs = await this.labsVisibles(req);
    return {
      data: procs
        .filter((p) => !labs || !p.laboratorio || labs.has(p.laboratorio))
        .map((p) => ({ ...p, motor: motorDeProceso(p.codigo)?.it ?? null, componentes: byMag[p.magnitud] ?? [] })),
      laboratorios: labs ? LABS_SAM.filter((c) => labs.has(c)) : LABS_SAM,
    };
  }

  /** Configuración editable: magnitudes, distribuciones, componentes, OIML, patrones. */
  @Get("config")
  @RequierePermiso("metrologia.ver")
  async config(@Req() req: any) {
    const t = tenantId(req);
    const [magnitudes, distribuciones, componentes, oiml] = await Promise.all([
      prisma.$queryRawUnsafe<any[]>(`SELECT id, codigo, nombre, unidad, decimales FROM met_magnitud ORDER BY codigo`),
      prisma.$queryRawUnsafe<any[]>(`SELECT codigo, divisor, uso FROM met_distribucion ORDER BY divisor`),
      prisma.$queryRawUnsafe<any[]>(
        `SELECT c.id, m.codigo AS magnitud, c.simbolo, c.nombre, c.distribucion, c.fuente, c.orden
           FROM met_componente c JOIN met_magnitud m ON m.id = c.magnitud_id ORDER BY m.codigo, c.orden`),
      prisma.$queryRawUnsafe<any[]>(`SELECT nominal, clase, mpe_mg FROM met_tolerancia_oiml ORDER BY mpe_mg`),
    ]);
    const patrones = (await this.patrones(req, undefined)).data;
    void t;
    return { magnitudes, distribuciones, componentes, oiml, patrones };
  }

  /** Editar la distribución de un componente (config del balance GUM). */
  @Put("componentes/:id")
  @RequierePermiso("metrologia.config")
  async editarComponente(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    const d = z.object({ distribucion: z.string().min(1) }).parse(body);
    const dist = await prisma.$queryRawUnsafe<any[]>(`SELECT 1 FROM met_distribucion WHERE codigo = $1`, d.distribucion);
    if (!dist.length) throw new BadRequestException("Distribución no válida");
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `UPDATE met_componente SET distribucion = $2 WHERE id = $1::uuid RETURNING *`, id, d.distribucion);
    if (!rows.length) throw new NotFoundException("Componente no encontrado");
    return rows[0];
  }

  /** Motores: IT, unidades, correcciones (con la decisión del laboratorio), casos de referencia y si está validado. */
  @Get("motores")
  @RequierePermiso("metrologia.ver")
  motores() {
    const casos = [...CASOS_REFERENCIA, ...CASOS_LNF, ...CASOS_1510];
    return {
      data: Object.values(REGISTRO_MOTORES).map(({ calcular, resumen, ...m }) => ({
        ...m, validado: m.validado !== false, opcionesPorDefecto: opcionesPorDefecto(REGISTRO_MOTORES[m.it]),
        casos: casos.filter((c) => c.it === m.it).map((c) => ({ caso: c.caso, instrumento: c.instrumento })),
      })),
      procesosPorPuntos: PROCESOS_POR_PUNTOS,
    };
  }

  /** Evidencia de validación: recalcula los casos reales (16 + 2 del LMT, 1 del LNF) y los compara con las planillas. */
  @Get("motores/paridad")
  @RequierePermiso("metrologia.ver")
  paridad() {
    const lmt = verificarParidad(), lnf = verificarParidadLNF(), l1510 = verificarParidad1510();
    return {
      casos: [...lmt.casos, ...l1510.casos.map(({ fallos, ...c }) => c), ...lnf.casos],
      identicos: lmt.identicos + lnf.identicos + l1510.identicos, comparados: lmt.comparados + lnf.comparados + l1510.comparados,
    };
  }

  /** Datos de entrada de un caso de referencia (sin los valores de la planilla), para formación. */
  @Get("motores/:it/ejemplo")
  @RequierePermiso("metrologia.ver")
  ejemplo(@Param("it") it: string, @Query("caso") caso?: string) {
    const m = motorDeProceso(it);
    if (!m) throw new NotFoundException(`No hay motor para ${it}`);
    const c = [...CASOS_REFERENCIA, ...CASOS_LNF, ...CASOS_1510].find((x) => x.it === m.it && (!caso || x.caso === caso));
    if (!c) throw new NotFoundException(`No hay caso de referencia para ${m.it}`);
    return { data: { caso: c.caso, instrumento: c.instrumento, datos: soloEntradas(c.datos, m.it), control: (c as any).control ?? null } };
  }

  /** Formulario vacío del motor: la estructura de su planilla sin ningún valor. */
  @Get("motores/:it/plantilla")
  @RequierePermiso("metrologia.ver")
  plantilla(@Param("it") it: string) {
    const m = motorDeProceso(it);
    if (!m) throw new NotFoundException(`No hay motor para ${it}`);
    const c = [...CASOS_REFERENCIA, ...CASOS_LNF, ...CASOS_1510].find((x) => x.it === m.it);
    return { data: { datos: c ? plantillaVacia(soloEntradas(c.datos, m.it)) : null, opciones: opcionesPorDefecto(m) } };
  }

  /** Vista previa: calcula sin guardar (el mismo motor, CMC del maestro y reglas que el guardado). */
  @Post("motores/:it/calcular")
  @RequierePermiso("metrologia.ver")
  async calcular(@Param("it") it: string, @Body() body: unknown, @Query("fecha") fecha?: string) {
    const m = motorDeProceso(it);
    if (!m) throw new NotFoundException(`No hay motor para ${it}`);
    const d = CalcularSchema.parse(body);
    const mot = motivoOpciones(m, d.opciones);
    if (mot) throw new BadRequestException(mot);
    const f = fechaCalibracion(fecha);
    const filas = await cargarCmc(it);
    const out = ejecutarMotor(it, inyectarCmc(m.it, d.datos, filas, f), d.opciones);
    const proc = await prisma.$queryRawUnsafe<any[]>(`SELECT acreditacion FROM met_proceso WHERE codigo = $1`, it);
    const resumen = aplicarCmc(out.resumen, filas, { proceso: it, motor: m.it, fecha: f, unidad: m.unidad, unidadU: m.unidadU, resolucion: numero(d.datos.res), acreditado: !!proc[0]?.acreditacion });
    return { data: { ...out, resumen } };
  }

  // ----- Maestros: patrones, CMC, registro de firmas, numeración, parámetros -----
  /** Patrones y equipos auxiliares con su estado a la fecha (por defecto, hoy). */
  @Get("patrones")
  @RequierePermiso("metrologia.ver")
  async patrones(@Req() req: any, @Query("fecha") fecha?: string) {
    const f = fechaCalibracion(fecha);
    const data = await prisma.$queryRawUnsafe<any[]>(
      `SELECT p.id, p.codigo, p.tipo, p.nombre, p.marca, p.modelo, p.serie, p.rango, p.clase, p.norma_referencia, p.puesta_marcha,
              p.emisor, p.n_certificado, p.ultima_calibracion, p.intervalo_meses, p.vence, p.trazabilidad, p.u_expandida, p.deriva,
              p.laboratorio, p.fuente, p.observacion, p.activo, m.codigo AS magnitud,
              -- F051/F053: un auxiliar puede ser de varios laboratorios (LMT, LMTE, LNF).
              COALESCE(p.laboratorios, CASE WHEN p.laboratorio IS NULL THEN '{}'::varchar[] ELSE ARRAY[p.laboratorio] END) AS laboratorios,
              p.rango_min, p.rango_max, p.unidad_rango, p.correcciones, p.coeficientes, p.valores_certificado
         FROM met_patron p LEFT JOIN met_magnitud m ON m.id = p.magnitud_id
        WHERE p.tenant_id = $1::uuid AND p.deleted_at IS NULL ORDER BY m.codigo, p.codigo`, tenantId(req));
    return { data: data.map((p) => ({ ...p, estado: estadoPatron(p.vence, f) })), fecha: f };
  }

  @Post("patrones")
  @RequierePermiso("metrologia.config")
  async crearPatron(@Body() body: unknown, @Req() req: any) {
    const d = PatronSchema.extend({ codigo: z.string().trim().min(2).max(40), nombre: z.string().trim().min(2).max(160), magnitud: z.string().max(20) }).parse(body);
    const t = tenantId(req);
    const dup = await prisma.$queryRawUnsafe<any[]>(`SELECT 1 FROM met_patron WHERE tenant_id = $1::uuid AND codigo = $2 AND deleted_at IS NULL`, t, d.codigo);
    if (dup.length) throw new ConflictException(`Ya existe un patrón con el código ${d.codigo}`);
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `INSERT INTO met_patron (tenant_id, magnitud_id, codigo, nombre, tipo, marca, modelo, serie, rango, clase, emisor, n_certificado,
                               ultima_calibracion, intervalo_meses, vence, trazabilidad, u_expandida, deriva, laboratorio, activo, fuente)
       SELECT $1::uuid, m.id, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $14, $15::date, $16, $17, $18, $19, COALESCE($20, TRUE), 'Registro manual'
         FROM met_magnitud m WHERE m.codigo = $2 RETURNING id`,
      t, d.magnitud, d.codigo, d.nombre, d.tipo ?? "patron", d.marca ?? null, d.modelo ?? null, d.serie ?? null, d.rango ?? null, d.clase ?? null,
      d.emisor ?? null, d.n_certificado ?? null, d.ultima_calibracion || null, d.intervalo_meses ?? null, d.vence || null, d.trazabilidad ?? null,
      d.u_expandida ?? null, d.deriva ?? null, d.laboratorio ?? "LMT", d.activo ?? null);
    if (!rows.length) throw new BadRequestException(`Magnitud desconocida: ${d.magnitud}`);
    const labs = d.laboratorios != null ? normalizarLaboratorios(d.laboratorios) : normalizarLaboratorios([d.laboratorio ?? "LMT"]);
    await prisma.$executeRawUnsafe(`UPDATE met_patron SET laboratorios = $2::varchar[], laboratorio = $3 WHERE id = $1::uuid`, rows[0].id, labs, labs[0] ?? null);
    return { data: { id: rows[0].id } };
  }

  /** Actualiza un patrón (nuevo certificado, fechas, vencimiento, baja). */
  @Put("patrones/:id")
  @RequierePermiso("metrologia.config")
  async editarPatron(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const d = PatronSchema.parse(body);
    const campos: [string, any, string?][] = [
      ["nombre", d.nombre], ["tipo", d.tipo], ["marca", d.marca], ["modelo", d.modelo], ["serie", d.serie], ["rango", d.rango], ["clase", d.clase],
      ["emisor", d.emisor], ["n_certificado", d.n_certificado], ["ultima_calibracion", d.ultima_calibracion === "" ? null : d.ultima_calibracion, "date"],
      ["intervalo_meses", d.intervalo_meses], ["vence", d.vence === "" ? null : d.vence, "date"], ["trazabilidad", d.trazabilidad],
      ["u_expandida", d.u_expandida], ["deriva", d.deriva], ["activo", d.activo], ["observacion", d.observacion],
      ["rango_min", d.rango_min], ["rango_max", d.rango_max], ["unidad_rango", d.unidad_rango],
      ["correcciones", d.correcciones === undefined ? undefined : correccionesLimpias(d.correcciones), "jsonb"],
      ["valores_certificado", d.valores_certificado === undefined ? undefined : d.valores_certificado === null ? null : JSON.stringify(d.valores_certificado), "jsonb"],
    ];
    const set: string[] = [], vals: any[] = [id, tenantId(req)];
    for (const [c, val, tipo] of campos) {
      if (val === undefined) continue;
      vals.push(val);
      set.push(`${c} = $${vals.length}${tipo ? "::" + tipo : ""}`);
    }
    // F051/F053: laboratorios del equipo (vacío = común); el primero queda en la columna antigua.
    if (d.laboratorios !== undefined) {
      const labs = normalizarLaboratorios(d.laboratorios ?? []);
      vals.push(labs); set.push(`laboratorios = $${vals.length}::varchar[]`);
      vals.push(labs[0] ?? null); set.push(`laboratorio = $${vals.length}`);
    }
    // F051: coeficientes a, b, c del certificado (columna SMP del LNF); conserva t, u, v y la clase.
    if (d.smp !== undefined) {
      const k = coeficientesSmpEditados(d.smp);
      if (k && "error" in k) throw new BadRequestException(k.error);
      if (k) { vals.push(JSON.stringify(k)); set.push(`coeficientes = COALESCE(coeficientes, '{}'::jsonb) || $${vals.length}::jsonb`); }
      else set.push(`coeficientes = NULLIF(COALESCE(coeficientes, '{}'::jsonb) - 'a' - 'b' - 'c', '{}'::jsonb)`);
    }
    if (!set.length) throw new BadRequestException("No hay cambios");
    if (d.rango_min != null && d.rango_max != null && d.rango_min > d.rango_max) throw new BadRequestException("El mínimo del rango calibrado no puede ser mayor que el máximo.");
    if ((d.rango_min != null || d.rango_max != null) && !d.unidad_rango) throw new BadRequestException("Indique la unidad del rango calibrado (p. ej. MPa, kN, mm).");
    let n: number;
    try {
      n = await prisma.$executeRawUnsafe(`UPDATE met_patron SET ${set.join(", ")} WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL`, ...vals);
    } catch (e: any) {
      if (/met_patron_rango_check/.test(String(e?.message ?? ""))) throw new BadRequestException("El mínimo del rango calibrado no puede ser mayor que el máximo.");
      throw e;
    }
    if (!n) throw new NotFoundException("Patrón no encontrado");
    return { data: { id } };
  }

  /** Capacidades de medición y calibración (CMC) vigentes por proceso, con su versión del alcance. */
  @Get("cmc")
  @RequierePermiso("metrologia.ver")
  async cmc(@Query("proceso") proceso?: string) {
    const data = await prisma.$queryRawUnsafe<any[]>(
      `SELECT clave, acreditacion, version, vigente_desde, vigente_hasta, proceso_codigo, servicio, variante, rango_min, rango_max, incluye_min,
              unidad_rango, resolucion, tipo, a, b, unidad_cmc, patron, activo
         FROM met_cmc WHERE ($1::text IS NULL OR proceso_codigo = $1) ORDER BY proceso_codigo, servicio, rango_min, resolucion NULLS FIRST`, proceso ?? null);
    return { data };
  }

  /** Registro de firmas autorizadas por magnitud (LMT-PG01 Anexo 11), con el usuario vinculado. */
  @Get("firmantes")
  @RequierePermiso("metrologia.ver")
  async firmantes(@Req() req: any) {
    const data = await prisma.$queryRawUnsafe<any[]>(
      `SELECT f.id, f.iniciales, f.funcion, f.cargo, f.magnitudes, f.laboratorios, f.usuario_id, f.documento, f.activo,
              u.nombre_completo AS usuario_nombre, u.username
         FROM met_firmante f LEFT JOIN usuario u ON u.id = f.usuario_id
        WHERE f.tenant_id = $1::uuid ORDER BY f.funcion DESC, f.iniciales`, tenantId(req));
    return { data };
  }

  /** Usuarios de la Sección Metrología que se pueden vincular al registro de firmas. */
  @Get("firmantes/candidatos")
  @RequierePermiso("metrologia.config")
  async candidatos(@Req() req: any) {
    const t = tenantId(req);
    const arbol = await this.alcance.arbol(t);
    const sam = arbol.porCodigo.get("SAM");
    const ids = [...(resolverAmbito(arbol, definicionAmbito("SAM"))?.unidades ?? [])];
    const dsa = sam ? ancestroDeTipo(arbol, sam.id, "DEPARTAMENTO") : null;
    const sem = arbol.porCodigo.get("SEM");
    const unidades = [...ids, ...(dsa ? [dsa.id] : []), ...(sem ? [sem.id] : [])];
    const data = await prisma.$queryRawUnsafe<any[]>(
      `SELECT DISTINCT u.id, u.nombre_completo AS nombre, u.username
         FROM usuario u JOIN usuario_rol ur ON ur.usuario_id = u.id
        WHERE u.tenant_id = $1::uuid AND u.deleted_at IS NULL AND u.estado = 'activo' AND ur.unidad_id = ANY($2::uuid[])
        ORDER BY 2`, t, unidades);
    return { data };
  }

  @Put("firmantes/:id")
  @RequierePermiso("metrologia.config")
  async editarFirmante(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const d = z.object({
      usuarioId: z.string().uuid().nullable().optional(),
      magnitudes: z.array(z.string().max(20)).max(12).optional(),
      activo: z.boolean().optional(),
    }).parse(body);
    const t = tenantId(req);
    if (d.usuarioId) {
      const u = await prisma.$queryRawUnsafe<any[]>(`SELECT 1 FROM usuario WHERE id = $1::uuid AND tenant_id = $2::uuid AND deleted_at IS NULL AND estado = 'activo'`, d.usuarioId, t);
      if (!u.length) throw new BadRequestException("El usuario no existe o no está activo");
    }
    if (d.magnitudes) {
      const m = await prisma.$queryRawUnsafe<any[]>(`SELECT codigo FROM met_magnitud WHERE codigo = ANY($1::text[])`, d.magnitudes);
      if (m.length !== new Set(d.magnitudes).size) throw new BadRequestException("Hay magnitudes desconocidas");
    }
    const n = await prisma.$executeRawUnsafe(
      `UPDATE met_firmante SET usuario_id = CASE WHEN $3 THEN $4::uuid ELSE usuario_id END,
              magnitudes = COALESCE($5::text[], magnitudes), activo = COALESCE($6, activo), updated_at = now()
        WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id, t, d.usuarioId !== undefined, d.usuarioId ?? null, d.magnitudes ?? null, d.activo ?? null);
    if (!n) throw new NotFoundException("Registro no encontrado");
    return { data: { id } };
  }

  /** Numeración de certificados por magnitud (último número emitido de cada prefijo). */
  @Get("numeracion")
  @RequierePermiso("metrologia.ver")
  async numeracion(@Req() req: any) {
    const t = tenantId(req);
    const data = await prisma.$queryRawUnsafe<any[]>(
      `SELECT n.prefijo, n.ultimo, n.relleno, n.formato, n.anual, n.anio, n.updated_at,
              COALESCE((SELECT array_agg(p.codigo ORDER BY p.codigo) FROM met_proceso p WHERE p.prefijo_certificado = n.prefijo AND p.activo), '{}') AS procesos
         FROM met_numeracion n WHERE n.tenant_id = $1::uuid ORDER BY n.prefijo`, t);
    const anio = Number(hoyChile().slice(0, 4));
    return {
      data: data.map((n) => {
        const sig = siguienteCorrelativo({ ultimo: Number(n.ultimo), anual: n.anual, anio: n.anio }, anio);
        return { ...n, proximo: formatearNumero(n.formato, n.prefijo, sig.n, Number(n.relleno), sig.anio ?? anio) };
      }),
    };
  }

  /** Mayor correlativo ya emitido en el LIMS con ese prefijo y formato (en los anuales, del año en curso). */
  private async maxEmitido(t: string, prefijo: string, formato: string, anio: number | null): Promise<number> {
    const nums = await prisma.$queryRawUnsafe<{ n: string }[]>(
      `SELECT numero_certificado AS n FROM met_calibracion WHERE tenant_id = $1::uuid AND numero_certificado LIKE $2 AND deleted_at IS NULL`,
      t, `${prefijo}%`);
    return nums.reduce((m, x) => Math.max(m, correlativoDe(x.n, formato, prefijo, anio) ?? 0), 0);
  }

  /**
   * Configura un prefijo (puesta en marcha): último número, ceros, formato y reinicio anual.
   * El último número no puede quedar por debajo de lo ya emitido en el LIMS.
   */
  @Put("numeracion/:prefijo")
  @RequierePermiso("metrologia.config")
  async fijarNumeracion(@Param("prefijo") prefijo: string, @Body() body: unknown, @Req() req: any) {
    const d = NumeracionSchema.partial({ formato: true, relleno: true, anual: true }).parse(body);
    const t = tenantId(req);
    if (!/^[A-Z]{1,6}$/.test(prefijo)) throw new BadRequestException("Prefijo no válido");
    const act = await prisma.$queryRawUnsafe<any[]>(`SELECT formato, relleno, anual, anio FROM met_numeracion WHERE tenant_id = $1::uuid AND prefijo = $2`, t, prefijo);
    if (!act.length) throw new NotFoundException(`Prefijo ${prefijo} no configurado`);
    const formato = d.formato ?? act[0].formato;
    if (!formatoValido(formato)) throw new BadRequestException("Formato no válido: debe llevar {N} y solo {P}, {N}, {AA}, {AAAA}, letras, números y . / - _");
    const anual = d.anual ?? act[0].anual;
    const anio = anual ? (act[0].anio ?? Number(hoyChile().slice(0, 4))) : null;
    const max = await this.maxEmitido(t, prefijo, formato, anio);
    if (d.ultimo < max) throw new ConflictException(`Ya se emitió el ${formatearNumero(formato, prefijo, max, d.relleno ?? act[0].relleno, anio)} en el LIMS: el último número no puede ser menor`);
    await prisma.$executeRawUnsafe(
      `UPDATE met_numeracion SET ultimo = $3, formato = $4, relleno = $5, anual = $6, anio = $7, updated_at = now() WHERE tenant_id = $1::uuid AND prefijo = $2`,
      t, prefijo, d.ultimo, formato, d.relleno ?? act[0].relleno, anual, anio);
    return { data: { prefijo, ultimo: d.ultimo, formato, anual } };
  }

  /** Nuevo prefijo de numeración (p. ej. HT- cuando exista el proceso de termohigrómetros). */
  @Post("numeracion")
  @RequierePermiso("metrologia.config")
  async crearNumeracion(@Body() body: unknown, @Req() req: any) {
    const d = NumeracionSchema.extend({ prefijo: z.string().regex(/^[A-Z]{1,6}$/, "Prefijo: 1 a 6 letras mayúsculas") }).parse(body);
    if (!formatoValido(d.formato)) throw new BadRequestException("Formato no válido: debe llevar {N} y solo {P}, {N}, {AA}, {AAAA}, letras, números y . / - _");
    const n = await prisma.$executeRawUnsafe(
      `INSERT INTO met_numeracion (tenant_id, prefijo, ultimo, relleno, formato, anual, anio) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (tenant_id, prefijo) DO NOTHING`,
      tenantId(req), d.prefijo, d.ultimo, d.relleno, d.formato, d.anual, d.anual ? Number(hoyChile().slice(0, 4)) : null);
    if (!n) throw new ConflictException(`El prefijo ${d.prefijo} ya existe`);
    return { data: { prefijo: d.prefijo } };
  }

  /** Prefijo del certificado de un proceso (null = sin prefijo: sale con el código interno CAL-). */
  @Put("procesos/:codigo/prefijo")
  @RequierePermiso("metrologia.config")
  async prefijoProceso(@Param("codigo") codigo: string, @Body() body: unknown, @Req() req: any) {
    const d = z.object({ prefijo: z.string().regex(/^[A-Z]{1,6}$/).nullable() }).parse(body);
    if (d.prefijo) {
      const ex = await prisma.$queryRawUnsafe<any[]>(`SELECT 1 FROM met_numeracion WHERE tenant_id = $1::uuid AND prefijo = $2`, tenantId(req), d.prefijo);
      if (!ex.length) throw new BadRequestException(`El prefijo ${d.prefijo} no está configurado en la numeración`);
    }
    const n = await prisma.$executeRawUnsafe(`UPDATE met_proceso SET prefijo_certificado = $2 WHERE codigo = $1`, codigo, d.prefijo);
    if (!n) throw new NotFoundException(`Proceso ${codigo} no encontrado`);
    return { data: { codigo, prefijo: d.prefijo } };
  }

  /**
   * Instrumentos de las OT de los laboratorios del usuario que esperan su calibración
   * (por recibir, o recibidos y calibrables sin calibración): entrada a «Calibrar».
   */
  @Get("instrumentos")
  @RequierePermiso("metrologia.ver")
  async instrumentosPendientes(@Req() req: any) {
    const t = tenantId(req);
    const filtro = await this.alcance.filtroUnidades(req);
    const params: any[] = [t];
    let where = `i.tenant_id = $1::uuid AND o.estado NOT IN ('cerrada', 'anulada')
                 AND (i.estado = 'por_recibir' OR (i.estado = 'recibido' AND NOT EXISTS (
                      SELECT 1 FROM met_calibracion c WHERE c.ot_instrumento_id = i.id AND c.deleted_at IS NULL AND c.estado <> 'reemplazada')))`;
    if (filtro) { params.push(filtro); where += ` AND o.unidad_principal = ANY($${params.length}::uuid[])`; }
    const data = await prisma.$queryRawUnsafe<any[]>(
      `SELECT i.id, i.ot_id, o.codigo AS ot_codigo, i.numero, i.descripcion, i.marca, i.modelo, i.serie, i.estado, i.proceso_codigo,
              i.metrologo_id, um.nombre_completo AS metrologo_nombre, to_char(i.fecha_prevista, 'YYYY-MM-DD') AS fecha_prevista,
              i.recibido_at, u.codigo AS laboratorio, to_char(o.fecha_compromiso, 'YYYY-MM-DD') AS termino_previsto
         FROM met_ot_instrumento i JOIN orden_trabajo o ON o.id = i.ot_id
         LEFT JOIN unidad u ON u.id = o.unidad_principal
         LEFT JOIN usuario um ON um.id = i.metrologo_id
        WHERE ${where}
        ORDER BY (i.metrologo_id = $${params.length + 1}::uuid) DESC NULLS LAST, i.fecha_prevista NULLS LAST, o.codigo, i.numero
        LIMIT 300`, ...params, req.user?.sub ?? null);
    return { data: data.map((x) => ({ ...x, mio: !!x.metrologo_id && x.metrologo_id === req.user?.sub })) };
  }

  /**
   * Calibración anterior emitida del mismo instrumento (serie o identificación) y proceso, y el
   * error normalizado por punto frente a ella (P5.3, informativo: no bloquea el envío).
   */
  @Get("calibraciones/:id/anterior")
  @RequierePermiso("metrologia.ver")
  async anterior(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const t = tenantId(req);
    const cal = await this.cargar(id, req);
    const cfg = await leerConfigFicha(prisma, t);
    const serie = String(cal.instrumento?.serie ?? "").trim(), idEsp = String(cal.instrumento?.idEspecial ?? "").trim();
    const sinDato = (s: string) => !s || /^(s\/s|no tiene|--|-)$/i.test(s);
    if (sinDato(serie) && sinDato(idEsp))
      return { data: null, filas: [], criterio: cfg.criterioEn, motivo: "El instrumento no tiene número de serie ni identificación para buscar su calibración anterior." };
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id, c.numero_certificado, c.emitido_at, c.fecha_calibracion, c.resumen, c.unidad_id
         FROM met_calibracion c
        WHERE c.tenant_id = $1::uuid AND c.deleted_at IS NULL AND c.id <> $2::uuid AND c.proceso_id = $3::uuid
          AND c.estado IN ('emitida', 'reemplazada') AND c.created_at < $4
          AND c.id IS DISTINCT FROM $7::uuid
          AND (($5 <> '' AND c.instrumento->>'serie' = $5) OR ($6 <> '' AND c.instrumento->>'idEspecial' = $6))
        ORDER BY c.emitido_at DESC NULLS LAST LIMIT 1`,
      t, id, cal.proceso_id, cal.created_at, sinDato(serie) ? "" : serie, sinDato(idEsp) ? "" : idEsp, cal.reemplaza_id ?? null);
    if (!rows.length) return { data: null, filas: [], criterio: cfg.criterioEn, motivo: "Sin calibración anterior en el LIMS." };
    const { resumen, unidad_id, ...ant } = rows[0];
    // La anterior puede ser de otro laboratorio de la sección: solo se usan sus números si el usuario la ve.
    const visible = !unidad_id || (await this.alcance.puedeVerUnidad(req, unidad_id, "metrologia.ver"));
    const filas = visible ? errorNormalizado(cal.resumen?.puntos ?? [], resumen?.puntos ?? [], cfg.criterioEn) : [];
    return { data: ant, filas, criterio: cfg.criterioEn, motivo: visible ? null : "La calibración anterior es de un laboratorio fuera de su alcance." };
  }

  /** Parámetros del certificado: nombre del departamento (y de dónde sale). */
  @Get("parametros")
  @RequierePermiso("metrologia.ver")
  async parametros(@Req() req: any) {
    const d = await nombreDepartamento(this.alcance, tenantId(req), null);
    return { data: { nombreDepartamento: d.nombre, origen: d.origen } };
  }

  // ----- Calibraciones -------------------------------------------------------
  @Get("calibraciones")
  @RequierePermiso("metrologia.ver")
  async listar(@Req() req: any, @Query("limit") limit?: string, @Query("estado") estado?: string) {
    const t = tenantId(req);
    const l = Math.min(500, Math.max(1, parseInt(limit ?? "100") || 100));
    const filtro = await this.alcance.filtroUnidades(req);
    const params: any[] = [t, l];
    let where = `c.tenant_id = $1::uuid AND c.deleted_at IS NULL`;
    if (filtro) { params.push(filtro); where += ` AND c.unidad_id = ANY($${params.length}::uuid[])`; }
    if (estado) {
      const e = estado === "borrador" ? ["borrador", "calculada"] : estado === "en_revision" ? ["en_revision", "en_firma"] : [estado];
      params.push(e); where += ` AND c.estado = ANY($${params.length}::text[])`;
    }
    const data = await prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id, c.codigo, c.numero_certificado, c.estado, c.u_max, c.u_cert, c.motor, c.created_at, c.emitido_at, c.fecha_calibracion,
              c.created_by, c.devuelto_motivo, c.unidad_id, (c.resumen IS NOT NULL OR c.u_max IS NOT NULL) AS calculada,
              c.ot_id, o.codigo AS ot_codigo, it.numero AS instrumento_numero, c.entregado_at,
              CASE WHEN o.id IS NULL THEN NULL
                   ELSE COALESCE(o.origen_trabajo, CASE WHEN o.cotizacion_id IS NOT NULL THEN 'COTIZACION' ELSE 'DIRECTA' END) END AS origen, um.nombre_completo AS metrologo_nombre,
              to_char(o.fecha_compromiso, 'YYYY-MM-DD') AS termino_previsto,
              pr.codigo AS proceso, pr.nombre AS proceso_nombre, m.codigo AS magnitud, m.unidad, un.codigo AS laboratorio,
              c.instrumento->>'item' AS instrumento, c.instrumento->>'cliente' AS cliente,
              ua.nombre_completo AS autor_nombre, r.numero_certificado AS reemplaza_numero,
              EXISTS (SELECT 1 FROM met_calibracion x WHERE x.reemplaza_id = c.id AND x.deleted_at IS NULL AND x.estado <> 'reemplazada') AS reemision_en_curso
         FROM met_calibracion c
         JOIN met_proceso pr ON pr.id = c.proceso_id
         JOIN met_magnitud m ON m.id = pr.magnitud_id
         LEFT JOIN unidad un ON un.id = c.unidad_id
         LEFT JOIN usuario ua ON ua.id = c.created_by
         LEFT JOIN met_calibracion r ON r.id = c.reemplaza_id
         LEFT JOIN orden_trabajo o ON o.id = c.ot_id
         LEFT JOIN met_ot_instrumento it ON it.id = c.ot_instrumento_id
         LEFT JOIN usuario um ON um.id = it.metrologo_id
        WHERE ${where}
        ORDER BY c.created_at DESC LIMIT $2`, ...params);
    const ctxs = await this.contextos(req, data);
    return {
      data: data.map(({ created_by, calculada, unidad_id, ...c }, i) => ({
        ...c,
        estado: estadoDe(c.estado),
        // En fuerza y par la incertidumbre es relativa (%), no en la unidad de la magnitud.
        unidad_u: c.motor === "PUNTOS" ? "" : (c.motor && REGISTRO_MOTORES[c.motor]?.unidadU) || c.unidad,
        es_mio: created_by === req.user?.sub,
        paso_pendiente: ctxs[i].pendiente,
        acciones: accionesDisponibles(ctxs[i].ctx),
      })),
    };
  }

  private async cargar(id: string, req: any) {
    const t = tenantId(req);
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT c.*, pr.codigo AS proceso, pr.nombre AS proceso_nombre, pr.metodo, pr.norma, pr.revision, pr.acreditacion, pr.prefijo_certificado,
              m.codigo AS magnitud, m.nombre AS magnitud_nombre, m.unidad, m.decimales, un.codigo AS laboratorio, un.nombre AS laboratorio_nombre,
              ua.nombre_completo AS autor_nombre, ue.nombre_completo AS emisor_nombre, r.numero_certificado AS reemplaza_numero,
              r.emitido_at AS reemplaza_emitido_at,
              (SELECT x.numero_certificado FROM met_calibracion x WHERE x.reemplaza_id = c.id AND x.deleted_at IS NULL ORDER BY x.created_at DESC LIMIT 1) AS reemplazada_por,
              EXISTS (SELECT 1 FROM met_calibracion x WHERE x.reemplaza_id = c.id AND x.deleted_at IS NULL AND x.estado <> 'reemplazada') AS reemision_en_curso,
              o.codigo AS ot_codigo, o.estado AS ot_estado,
              CASE WHEN o.id IS NULL THEN NULL
                   ELSE COALESCE(o.origen_trabajo, CASE WHEN o.cotizacion_id IS NOT NULL THEN 'COTIZACION' ELSE 'DIRECTA' END) END AS origen, it.numero AS instrumento_numero, it.estado AS instrumento_estado,
              it.recibido_at AS instrumento_recibido_at, it.etiqueta AS instrumento_etiqueta, it.ubicacion AS instrumento_ubicacion,
              it.accesorios AS instrumento_accesorios, it.sentido AS instrumento_sentido,
              it.metrologo_id AS instrumento_metrologo_id, ue2.nombre_completo AS entregado_por_nombre,
              -- Fechas de control de la hoja (EP-04 P3.5): solicitud, O/C, término previsto y real.
              to_char(COALESCE(sol.created_at, cot.fecha_emision, cot.created_at) AT TIME ZONE ${SQL_ZONA}, 'YYYY-MM-DD') AS fecha_solicitud,
              COALESCE(NULLIF(o.oc_numero, ''), CASE WHEN cot.aceptacion_tipo = 'OC' THEN NULLIF(cot.aceptacion_numero, '') END) AS oc_numero,
              to_char(cot.aceptacion_fecha, 'YYYY-MM-DD') AS oc_fecha,
              to_char(o.fecha_compromiso, 'YYYY-MM-DD') AS termino_previsto, o.fecha_cierre AS termino_real
         FROM met_calibracion c JOIN met_proceso pr ON pr.id = c.proceso_id JOIN met_magnitud m ON m.id = pr.magnitud_id
         LEFT JOIN orden_trabajo o ON o.id = c.ot_id
         LEFT JOIN cotizacion cot ON cot.id = o.cotizacion_id
         LEFT JOIN solicitud sol ON sol.id = cot.solicitud_id
         LEFT JOIN met_ot_instrumento it ON it.id = c.ot_instrumento_id
         LEFT JOIN usuario ue2 ON ue2.id = c.entregado_por
         LEFT JOIN unidad un ON un.id = c.unidad_id
         LEFT JOIN usuario ua ON ua.id = c.created_by
         LEFT JOIN usuario ue ON ue.id = c.emitido_by
         LEFT JOIN met_calibracion r ON r.id = c.reemplaza_id
        WHERE c.id = $1::uuid AND c.tenant_id = $2::uuid AND c.deleted_at IS NULL LIMIT 1`, id, t);
    if (!rows.length) throw new NotFoundException("Calibración no encontrada");
    const cal = rows[0];
    if (cal.unidad_id) await this.alcance.exigirUnidad(req, cal.unidad_id, "la calibración");
    return cal;
  }

  @Get("calibraciones/:id")
  @RequierePermiso("metrologia.ver")
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const { __ctx, __esquema, ...d } = await this.detalleCtx(id, req);
    return d;
  }

  /** Detalle con el contexto de reglas (para exigir cada acción con su motivo exacto). */
  private async detalleCtx(id: string, req: any) {
    const cal = await this.cargar(id, req);
    const [puntos, eventos, correo] = await Promise.all([
      prisma.$queryRawUnsafe<any[]>(`SELECT * FROM met_calibracion_punto WHERE calibracion_id = $1::uuid ORDER BY orden`, id),
      prisma.$queryRawUnsafe<any[]>(
        `SELECT e.accion, e.estado_desde, e.estado_hasta, e.comentario, e.created_at, u.nombre_completo AS usuario
           FROM met_calibracion_evento e LEFT JOIN usuario u ON u.id = e.usuario_id
          WHERE e.calibracion_id = $1::uuid ORDER BY e.created_at`, id),
      // B-081: correo que se propone en «Enviar por correo»: el contacto principal del cliente de la OT o el de su ficha.
      cal.ot_id
        ? prisma.$queryRawUnsafe<{ email: string | null }[]>(
            `SELECT COALESCE(
                      (SELECT ct.email FROM contacto ct WHERE ct.cliente_id = o.cliente_id AND ct.deleted_at IS NULL AND ct.principal
                          AND COALESCE(ct.email, '') <> '' ORDER BY ct.created_at LIMIT 1),
                      NULLIF(cl.contacto_email, ''), NULLIF(cl.email, '')) AS email
               FROM orden_trabajo o LEFT JOIN cliente cl ON cl.id = o.cliente_id WHERE o.id = $1::uuid`, cal.ot_id).catch(() => [])
        : Promise.resolve([] as { email: string | null }[]),
    ]);
    const calculada = cal.resumen != null || cal.u_max != null;
    const [cx] = await this.contextos(req, [{ ...cal, calculada }]);
    const { documento_html, esquema_datos, ...resto } = cal;
    return {
      ...resto, estado: estadoDe(cal.estado), calculada, puntos, eventos, es_mio: cal.created_by === req.user?.sub,
      // Barra de 6 pasos de la ficha (maqueta de Metrología), deducida del estado.
      barra: pasosFicha({
        estado: cal.estado, calculada, entregado: !!cal.entregado_at, devuelta: estadoDe(cal.estado) === "borrador" && !!cal.devuelto_motivo,
        recibido: !cal.ot_instrumento_id || !!cal.instrumento_recibido_at,
      }),
      firmas: cx.firmas, paso_pendiente: cx.pendiente, pasos_sin_responsable: cx.sinResponsable,
      avisos: avisosFechas({ fechaOt: cal.instrumento?.fechaOt, fechaRecepcion: cal.instrumento?.fechaRecepcion, fechaCalibracion: fechaIso(cal.fecha_calibracion) }),
      // Pestaña 4: desglose uᵢ por punto del motor (vista del cálculo guardado, no recalcula).
      balance: balancePorPunto(cal.motor, cal.resultado, cal.datos, cal.opciones),
      acciones: accionesDisponibles(cx.ctx), __ctx: cx.ctx,
      correo_propuesto: correo[0]?.email ?? null,
      // La imagen del esquema no viaja en el detalle (puede pesar 2 MB): solo si existe.
      esquema_propio: !!esquema_datos, __esquema: esquema_datos as string | null,
    };
  }

  /** Circuito de firma de la calibración: pasos de la matriz, quién firmó y quién debe firmar. */
  @Get("calibraciones/:id/circuito")
  @RequierePermiso("metrologia.ver")
  async circuitoDe(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const cal = await this.cargar(id, req);
    const c = await this.circuito(tenantId(req), cal);
    return {
      data: {
        pasos: (c.pasos ?? []).map((p) => ({
          ...p,
          firma: c.firmas.find((f) => clavePaso(f) === clavePaso(p)) ?? null,
          pendiente: !!c.actual && clavePaso(c.actual) === clavePaso(p),
        })),
        sinMatriz: !c.pasos, sinResponsable: c.pasos ? pasosSinResponsable(c.pasos) : [], errorMatriz: c.errorMatriz,
      },
    };
  }

  /** Guarda una calibración nueva como BORRADOR, calculada en el servidor. */
  @Post("calibraciones")
  @RequierePermiso("metrologia.crear")
  async crear(@Body() body: unknown, @Req() req: any) {
    const t = tenantId(req);
    const d = CrearSchema.parse(body);
    // EP-04 P3.1: no hay calibración suelta. Nace del ítem RECIBIDO de una OT y hereda
    // la OT, el cliente, las fechas, el instrumento y el proceso (IT) del ítem.
    if (!d.otInstrumentoId)
      throw new BadRequestException("La calibración se abre desde el instrumento recibido de una OT (OT › Instrumentos › Calibrar): indique otInstrumentoId.");
    const origen = await this.origenOt(req, t, d.otInstrumentoId);
    const noCalibra = motivoCalibrar({ ...origen.item, otEstado: origen.ot.estado }, await calibracionesDeOt(prisma, origen.ot.id));
    if (noCalibra) throw new ConflictException(noCalibra);
    if (origen.item.procesoCodigo && origen.item.procesoCodigo !== d.procesoCodigo)
      throw new BadRequestException(`El proceso viene del ítem de la OT (${origen.item.procesoCodigo}); solo la jefatura lo cambia en el ítem antes de recibirlo.`);
    const proc = await cargarProceso(d.procesoCodigo);
    if (proc.laboratorio && proc.laboratorio !== origen.ot.laboratorio)
      throw new BadRequestException(`El proceso ${proc.codigo} es del ${proc.laboratorio}; la OT ${origen.ot.codigo} es del ${origen.ot.laboratorio}.`);
    const unidadId = await this.unidadDeCalibracion(req, t, proc, origen.ot.laboratorio);
    const fecha = fechaCalibracion(d.fecha);
    const futura = motivoFechaFutura(fecha);
    if (futura) throw new BadRequestException(futura);
    const pat = await this.patronesDe(t, d, fecha);
    // B-027: las condiciones de la hoja de control (auxiliares del maestro) alimentan al motor.
    const amb = await this.ambienteDe(t, d, fecha);
    const calc = await this.calcularDto(proc, d, fecha, condicionesDeAuxiliares(amb.auxiliares), pat.valores);
    const instrumento = instrumentoDesdeOt(d.instrumento, origen.item, origen.ot);
    const rango = this.controlRango(proc, calc, pat.rangos, await leerConfigFicha(prisma, t));

    for (let intento = 0; ; intento++) {
      const codigo = await this.siguienteCodigo(t, fecha);
      try {
        const id = await prisma.$transaction(async (tx) => {
          // Un ítem, una calibración vigente: se bloquea el ítem y se vuelve a comprobar (doble clic).
          await tx.$queryRawUnsafe(`SELECT 1 FROM met_ot_instrumento WHERE id = $1::uuid FOR UPDATE`, d.otInstrumentoId);
          const item = (await instrumentosDeOt(tx, origen.ot.id)).find((x) => x.id === d.otInstrumentoId)!;
          const motivo = motivoCalibrar({ ...item, otEstado: origen.ot.estado }, await calibracionesDeOt(tx, origen.ot.id));
          if (motivo) throw new ConflictException(motivo);
          if (!item.procesoCodigo)
            await tx.$executeRawUnsafe(`UPDATE met_ot_instrumento SET proceso_codigo = $2, updated_at = now() WHERE id = $1::uuid`, item.id, proc.codigo);
          const cal = await tx.$queryRawUnsafe<any[]>(
            `INSERT INTO met_calibracion
               (tenant_id, codigo, proceso_id, patron_id, unidad_id, fecha_calibracion, instrumento, patron_snap, ambiente, cond,
                u_max, u_cert, conforme, intervalo_meses, estado, created_by, motor, datos, opciones, resultado, resumen, patrones,
                ot_id, ot_instrumento_id)
             VALUES ($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::date,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,
                     $11,$12,$13,$14,'borrador',$15::uuid,$16,$17::jsonb,$18::jsonb,$19::jsonb,$20::jsonb,$21::jsonb,$22::uuid,$23::uuid)
             RETURNING id`,
            t, codigo, proc.id, pat.patronId, unidadId, fecha, JSON.stringify(instrumento), "{}",
            JSON.stringify(amb.ambiente), JSON.stringify(calc.cond), calc.uMax, calc.uCert, calc.conforme, d.intervaloMeses,
            req?.user?.sub ?? null, calc.motor, calc.datos, calc.opciones, calc.resultado, calc.resumen, JSON.stringify(pat.snapshot),
            origen.ot.id, d.otInstrumentoId);
          if (amb.auxiliares) await tx.$executeRawUnsafe(`UPDATE met_calibracion SET auxiliares = $2::jsonb WHERE id = $1::uuid`, cal[0].id, JSON.stringify(amb.auxiliares));
          if (d.comentarios) await tx.$executeRawUnsafe(`UPDATE met_calibracion SET comentarios_hoja = $2 WHERE id = $1::uuid`, cal[0].id, d.comentarios);
          await this.guardarPuntos(tx, cal[0].id, calc.puntos);
          await this.evento(tx, cal[0].id, "CREADA", null, "borrador", req, d.motivoValoresPatron ? `Valores del patrón cambiados respecto del maestro: ${d.motivoValoresPatron}` : null);
          return cal[0].id as string;
        });
        return {
          data: {
            id, codigo, estado: "borrador", fecha, motor: calc.motor, resumen: calc.resumenObj, uMax: calc.uMax, conforme: calc.conforme, puntos: calc.puntosGum,
            avisos: [...avisosFechas({ ...instrumento, fechaCalibracion: fecha }), ...pat.avisos, ...amb.avisos, ...rango.avisos, ...avisosHojaLnf(proc.codigo, origen.item, d)],
          },
        };
      } catch (e: any) {
        // Dos guardados simultáneos pueden tomar el mismo correlativo: se reintenta con el siguiente.
        if (intento < 4 && /unique|duplicate|23505/i.test(String(e?.message ?? e?.code ?? ""))) continue;
        throw e;
      }
    }
  }

  /** Corrige un borrador propio (por ejemplo, tras una devolución): recalcula y reemplaza los puntos. */
  @Put("calibraciones/:id")
  @RequierePermiso("metrologia.crear")
  async editar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const t = tenantId(req);
    const cal = await this.detalleCtx(id, req);
    this.exigir("EDITAR", cal);
    const d = CrearSchema.parse(body);
    if (d.procesoCodigo !== cal.proceso) throw new BadRequestException("No se puede cambiar el proceso de una calibración guardada");
    const proc = await cargarProceso(d.procesoCodigo);
    const fecha = d.fecha ? fechaCalibracion(d.fecha) : fechaIso(cal.fecha_calibracion);
    const futura = motivoFechaFutura(fecha);
    if (futura) throw new BadRequestException(futura);
    const pat = await this.patronesDe(t, d, fecha);
    const amb = await this.ambienteDe(t, d, fecha);
    const calc = await this.calcularDto(proc, d, fecha, condicionesDeAuxiliares(amb.auxiliares), pat.valores);
    const rango = this.controlRango(proc, calc, pat.rangos, await leerConfigFicha(prisma, t));
    // Calibración ligada a la OT: la OT y la recepción siguen mandando sobre lo escrito.
    const origenEd = cal.ot_instrumento_id ? await this.origenOt(req, t, cal.ot_instrumento_id) : null;
    const instrumento = origenEd ? instrumentoDesdeOt(d.instrumento, origenEd.item, origenEd.ot) : d.instrumento;
    await prisma.$transaction(async (tx) => {
      const n = await tx.$executeRawUnsafe(
        `UPDATE met_calibracion SET patron_id = $2::uuid, instrumento = $3::jsonb, patron_snap = $4::jsonb, ambiente = $5::jsonb,
                cond = $6::jsonb, u_max = $7, u_cert = $8, conforme = $9, intervalo_meses = $10, motor = $11, datos = $12::jsonb,
                opciones = $13::jsonb, resultado = $14::jsonb, resumen = $15::jsonb, fecha_calibracion = $16::date, patrones = $17::jsonb,
                auxiliares = $18::jsonb, estado = 'borrador', updated_at = now()
          WHERE id = $1::uuid AND estado IN ('borrador', 'calculada')`,
        id, pat.patronId, JSON.stringify(instrumento), "{}", JSON.stringify(amb.ambiente),
        JSON.stringify(calc.cond), calc.uMax, calc.uCert, calc.conforme, d.intervaloMeses, calc.motor, calc.datos, calc.opciones,
        calc.resultado, calc.resumen, fecha, JSON.stringify(pat.snapshot), amb.auxiliares ? JSON.stringify(amb.auxiliares) : null);
      if (!n) throw new ForbiddenException("La calibración cambió de estado mientras tanto; recargue la lista");
      if (d.comentarios !== undefined) await tx.$executeRawUnsafe(`UPDATE met_calibracion SET comentarios_hoja = $2 WHERE id = $1::uuid`, id, d.comentarios || null);
      await tx.$executeRawUnsafe(`DELETE FROM met_calibracion_punto WHERE calibracion_id = $1::uuid`, id);
      await this.guardarPuntos(tx, id, calc.puntos);
      await this.evento(tx, id, "EDITADA", "borrador", "borrador", req, d.motivoValoresPatron ? `Valores del patrón cambiados respecto del maestro: ${d.motivoValoresPatron}` : null);
    });
    return {
      data: {
        id, codigo: cal.codigo, estado: "borrador", resumen: calc.resumenObj, uMax: calc.uMax, conforme: calc.conforme,
        avisos: [...avisosFechas({ ...instrumento, fechaCalibracion: fecha }), ...pat.avisos, ...amb.avisos, ...rango.avisos, ...(origenEd ? avisosHojaLnf(proc.codigo, origenEd.item, d) : [])],
      },
    };
  }

  /** El metrólogo firma lo elaborado (ELABORA) y lo envía al jefe del laboratorio. */
  @Post("calibraciones/:id/enviar")
  @RequierePermiso("metrologia.crear")
  async enviar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const t = tenantId(req);
    const cal = await this.detalleCtx(id, req);
    this.exigir("ENVIAR", cal);
    const futura = motivoFechaFutura(cal.fecha_calibracion ? fechaIso(cal.fecha_calibracion) : null);
    if (futura) throw new ConflictException(`${futura} Corríjala en la hoja de control antes de enviar.`);
    const c = await this.circuito(t, cal);
    const noEnviable = motivoNoEnviable(c.pasos, c.errorMatriz);
    if (noEnviable) throw new ConflictException(noEnviable);
    const sinRevisor = cal.reemplaza_id || cal.reemplaza_numero ? motivoReemisionSinRevisor(c.pasos, req.user.sub) : null;
    if (sinRevisor) throw new ConflictException(sinRevisor);
    const yo = await firmanteDe(req.user.sub);
    const versionFirmas = cal.unidad_id ? await this.versionMatriz(t, cal.unidad_id) : null;
    await this.transicion(id, "ENVIAR", cal.estado, req, null, `enviado_at = now(), enviado_by = $4::uuid, devuelto_motivo = NULL`, [], async (tx) => {
      await tx.$executeRawUnsafe(`DELETE FROM met_calibracion_firma WHERE calibracion_id = $1::uuid`, id);
      await tx.$executeRawUnsafe(`UPDATE met_calibracion SET firmas_version_id = $2::uuid WHERE id = $1::uuid`, id, versionFirmas);
      await tx.$executeRawUnsafe(
        `INSERT INTO met_calibracion_firma (calibracion_id, orden, accion, rol_codigo, rol_nombre, unidad_codigo, usuario_id, nombre, grado, cargo, via)
         VALUES ($1::uuid, $2, 'ELABORA', $3, $4, $5, $6::uuid, $7, $8, $9, 'registro')`,
        id, ordenElabora(c.elabora), c.elabora?.rol.codigo ?? "METROLOGO", c.elabora?.rol.nombre ?? "Metrólogo", cal.laboratorio ?? null,
        req.user.sub, yo.nombre, yo.grado, yo.cargo ?? "Metrólogo");
    });
    return { data: { id, codigo: cal.codigo, estado: ESTADO_TRAS.ENVIAR } };
  }

  /** Un responsable del paso pendiente devuelve la calibración al metrólogo (motivo obligatorio). */
  @Post("calibraciones/:id/devolver")
  @RequierePermiso("metrologia.ver")
  async devolver(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { motivo } = MotivoSchema.parse(body ?? {});
    const cal = await this.detalleCtx(id, req);
    this.exigir("DEVOLVER", cal);
    await this.transicion(id, "DEVOLVER", cal.estado, req, motivo, `devuelto_at = now(), devuelto_by = $4::uuid, devuelto_motivo = $5`, [motivo], async (tx) => {
      await tx.$executeRawUnsafe(`DELETE FROM met_calibracion_firma WHERE calibracion_id = $1::uuid`, id);
    });
    return { data: { id, codigo: cal.codigo, estado: ESTADO_TRAS.DEVOLVER } };
  }

  /**
   * Firma el paso pendiente de la matriz. Si es el último, EMITE: número del certificado por
   * magnitud (C3), código de verificación (C7), documento sellado con SHA-256 y, si reemite
   * otro, deja el anterior «reemplazado». La autorización es la matriz (como en los informes).
   */
  @Post("calibraciones/:id/firmar")
  @RequierePermiso("metrologia.ver")
  async firmar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    try {
      return await this.firmarPaso(id, req);
    } catch (e: any) {
      // Dos firmas simultáneas del mismo paso: la segunda choca con UNIQUE (calibracion_id, orden).
      if (/unique|duplicate|23505/i.test(String(e?.message ?? e?.code ?? ""))) throw new ConflictException("El paso ya fue firmado por otra persona; recargue la lista");
      throw e;
    }
  }

  private async firmarPaso(id: string, req: any) {
    const t = tenantId(req);
    const cal = await this.detalleCtx(id, req);
    if (cal.estado === "emitida") return { data: { codigo: cal.codigo, numero: cal.numero_certificado, hash: cal.certificado_hash, yaEmitido: true } };
    const ultimo = (cal.acciones as AccionCal[]).includes("EMITIR");
    this.exigir(ultimo ? "EMITIR" : "FIRMAR", cal);
    const c = await this.circuito(t, cal);
    const yo = await firmanteDe(req.user.sub);
    const paso = c.actual;
    const via = paso?.responsables.find((r) => r.usuarioId === req.user.sub)?.via ?? "permiso";
    // Firma como responsable alternativo (metrólogo habilitado que emite): queda con su rol, no con el del jefe.
    const rolFirma = via === "alternativo" && paso?.alternativo ? paso.alternativo.rol : paso?.rol;
    const registrarFirma = async (tx: any) => {
      await tx.$executeRawUnsafe(
        `INSERT INTO met_calibracion_firma (calibracion_id, orden, accion, rol_codigo, rol_nombre, unidad_codigo, usuario_id, nombre, grado, cargo, via)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::uuid, $8, $9, $10, $11)`,
        id, paso?.orden ?? 99, paso?.accion ?? "FIRMA", rolFirma?.codigo ?? "JEFE_LAB", rolFirma?.nombre ?? "Jefe de laboratorio",
        paso?.unidad?.codigo ?? cal.laboratorio ?? null, req.user.sub, yo.nombre, yo.grado, yo.cargo, via);
    };
    if (!ultimo) {
      await this.transicion(id, "FIRMAR", cal.estado, req, paso?.descripcion ?? null, `devuelto_motivo = NULL, enviado_by = COALESCE(enviado_by, $4::uuid)`, [], registrarFirma);
      return { data: { id, codigo: cal.codigo, estado: ESTADO_TRAS.FIRMAR } };
    }
    // Emisión: número, código de verificación y documento sellado, en una transacción.
    const ctxBase = await this.contextoCertificado(t, { ...cal, esquema_datos: cal.__esquema }, c);
    const resultado = await prisma.$transaction(async (tx) => {
      await registrarFirma(tx);
      let numero = cal.codigo as string;
      // Certificado modificado (R9): conserva el número del que reemplaza con la versión siguiente (X-V2).
      const modifica = cal.reemplaza_numero && cal.reemision_modalidad === "modificacion";
      if (modifica) numero = numeroModificado(String(cal.reemplaza_numero));
      else if (cal.prefijo_certificado) {
        // Correlativo atómico por prefijo (fila bloqueada); formato y reinicio anual configurables (LCPNF-NNN.AA).
        const r = await tx.$queryRawUnsafe<any[]>(
          `SELECT ultimo, relleno, formato, anual, anio FROM met_numeracion WHERE tenant_id = $1::uuid AND prefijo = $2 FOR UPDATE`,
          t, cal.prefijo_certificado);
        if (r.length) {
          const anioActual = Number(hoyChile().slice(0, 4));
          const sig = siguienteCorrelativo({ ultimo: Number(r[0].ultimo), anual: r[0].anual, anio: r[0].anio }, anioActual);
          await tx.$executeRawUnsafe(
            `UPDATE met_numeracion SET ultimo = $3, anio = $4, updated_at = now() WHERE tenant_id = $1::uuid AND prefijo = $2`,
            t, cal.prefijo_certificado, sig.n, sig.anio);
          numero = r[0].formato && r[0].formato !== "{P}-{N}"
            ? formatearNumero(r[0].formato, cal.prefijo_certificado, sig.n, Number(r[0].relleno), sig.anio ?? anioActual)
            : numeroCertificado(cal.prefijo_certificado, sig.n, Number(r[0].relleno));
        }
      }
      const codigoVer = nuevoCodigoVerificacion();
      const emitidoAt = new Date();
      const firmaEmisor: FirmaCert = { accion: paso?.accion ?? "FIRMA", rol: paso?.rol.nombre ?? "Jefe", nombre: yo.nombre, grado: yo.grado, cargo: yo.cargo, fecha: emitidoAt, pendiente: false, via };
      const ctx: ContextoCertificado = { ...ctxBase, jefeDepto: c.jefes.length > 1 ? firmaEmisor : ctxBase.jefeDepto, jefeLab: c.jefes.length > 1 ? ctxBase.jefeLab : firmaEmisor };
      const html = await certificadoHtmlVigente(tx, t, { ...cal, numero_certificado: numero, emitido_at: emitidoAt }, ctx, { entidadId: id, usuarioId: req.user.sub });
      const hash = createHash("sha256").update(html, "utf8").digest("hex");
      const n = await tx.$executeRawUnsafe(
        `UPDATE met_calibracion SET estado = 'emitida', updated_at = now(), emitido_at = $3, emitido_by = $4::uuid, numero_certificado = $5,
                codigo_verificacion = $6, documento_html = $7, certificado_hash = $8
          WHERE id = $1::uuid AND estado = ANY($2::text[])`,
        id, [cal.estado], emitidoAt, req.user.sub, numero, codigoVer, html, hash);
      if (!n) throw new ForbiddenException("La calibración cambió de estado mientras tanto; recargue la lista");
      await this.evento(tx, id, "EMITIDA", cal.estado, "emitida", req, numero);
      if (cal.reemplaza_id) {
        await tx.$executeRawUnsafe(`UPDATE met_calibracion SET estado = 'reemplazada', reemplazada_at = now(), updated_at = now() WHERE id = $1::uuid AND estado = 'emitida'`, cal.reemplaza_id);
        await this.evento(tx, cal.reemplaza_id, "REEMPLAZADA", "emitida", "reemplazada", req, `Reemplazado por el certificado N° ${numero}`);
      }
      // En la misma transacción: el maestro de patrones (LNF, P8.5) y el equipo del laboratorio dueño (P8.4).
      const cfgTx = await leerConfigFicha(tx, t);
      const patron = await actualizarPatronLnf(tx, id, req.user.sub);
      const equipo = cfgTx.actualizarEquipo === "emitir" ? await actualizarEquipoDueno(tx, id, req.user.sub, "emitir") : null;
      return { numero, codigoVer, hash, patron, equipo, notificar: cfgTx.notificarEmision };
    });
    // Gestor documental: el certificado emitido (y el que reemplaza) quedan con su PDF.
    avisarGestor("met_calibracion", id);
    avisarGestor("met_calibracion", cal.reemplaza_id);
    // Aviso al solicitante (P7.2) fuera de la transacción: si el correo no sale, la emisión queda igual.
    const aviso = resultado.notificar ? await this.avisarEmision(id, req) : null;
    return {
      data: {
        codigo: cal.codigo, estado: "emitida", numero: resultado.numero, hash: resultado.hash, verificacion: resultado.codigoVer,
        patron: resultado.patron, equipo: resultado.equipo, aviso,
      },
    };
  }

  /** Correo con el certificado al contacto de la OT (o al jefe del laboratorio dueño); queda en la bitácora. */
  private async avisarEmision(id: string, req: any): Promise<{ ok: boolean; destinatarios: string[]; motivo: string | null }> {
    try {
      const d = await destinatariosDe(prisma, id);
      // FEA (frente F4): si el certificado de calibración exige la versión firmada, el aviso no adjunta el PDF sin firmar.
      const sinFea = await errorEntregaSinFea(prisma, {
        tenantId: tenantId(req), origen: "metrologia", documentoId: id, tipoDocumento: "CERTIFICADO_CALIBRACION", numero: "el certificado",
      });
      if (sinFea) {
        const motivo = "se exige la firma electrónica avanzada antes de enviarlo: envíelo desde la OT cuando el firmante suba la versión firmada";
        await prisma.$executeRawUnsafe(
          `INSERT INTO met_calibracion_evento (calibracion_id, accion, estado_desde, estado_hasta, usuario_id, comentario)
           VALUES ($1::uuid, 'NOTIFICADA', 'emitida', 'emitida', $2::uuid, $3)`, id, req.user?.sub ?? null, `Sin aviso por correo: ${motivo}.`);
        return { ok: false, destinatarios: [], motivo };
      }
      if (!d.destinatarios.length) {
        await prisma.$executeRawUnsafe(
          `INSERT INTO met_calibracion_evento (calibracion_id, accion, estado_desde, estado_hasta, usuario_id, comentario)
           VALUES ($1::uuid, 'NOTIFICADA', 'emitida', 'emitida', $2::uuid, $3)`, id, req.user?.sub ?? null, `Sin aviso por correo: ${d.motivo}.`);
        return { ok: false, destinatarios: [], motivo: d.motivo };
      }
      const r = await enviarCertificado(prisma, this.mail, id, d.destinatarios, { usuarioId: req.user?.sub ?? null, motivo: "aviso" });
      return { ok: r.ok, destinatarios: r.destinatarios, motivo: r.error };
    } catch (e: any) {
      return { ok: false, destinatarios: [], motivo: String(e?.message ?? e).slice(0, 200) };
    }
  }

  /** Alias del paso final (compatibilidad con la pantalla anterior): firma el paso pendiente. */
  @Post("calibraciones/:id/emitir")
  @RequierePermiso("metrologia.ver")
  emitir(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.firmar(id, req);
  }

  /**
   * MET-02: descarta el borrador de una reemisión que no se va a enviar (p. ej. creado por
   * quien no puede enviarlo). Solo borrador de reemisión, por su autor o quien emite; queda
   * anotado en la calibración original y el certificado vigente no cambia.
   */
  @Post("calibraciones/:id/descartar-reemision")
  @RequierePermiso("metrologia.crear")
  async descartarReemision(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { motivo } = MotivoSchema.parse(body ?? {});
    const cal = await this.detalleCtx(id, req);
    if (estadoDe(cal.estado) !== "borrador" || !cal.reemplaza_id)
      throw new ConflictException("Solo se descarta el borrador de una reemisión (modificación o reemplazo) que no se ha enviado.");
    if (!(cal.es_mio || tiene(req, "metrologia.emitir")))
      throw new ForbiddenException("Solo quien elaboró la reemisión o quien emite certificados puede descartarla.");
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`UPDATE met_calibracion SET deleted_at = now() WHERE id = $1::uuid AND deleted_at IS NULL`, id);
      await this.evento(tx, id, "DESCARTE", "borrador", "borrador", req, `Reemisión descartada: ${motivo}`);
      await this.evento(tx, cal.reemplaza_id, "REEMISION", "emitida", "emitida", req, `Reemisión ${cal.codigo} descartada: ${motivo}`);
    });
    return { ok: true, original: cal.reemplaza_id };
  }

  /** Reemite un certificado emitido: crea un borrador nuevo que, al emitirse, lo reemplaza (C3). */
  @Post("calibraciones/:id/reemitir")
  // MET-02: la elabora quien firma «Elabora» en la matriz (metrólogo) o quien emite; lo decide motivoRechazo.
  @RequierePermiso("metrologia.crear")
  async reemitir(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { motivo, modalidad } = ReemisionSchema.parse(body ?? {});
    const t = tenantId(req);
    const cal = await this.detalleCtx(id, req);
    if (cal.estado === "emitida" && cal.reemision_en_curso) throw new ConflictException("Ya hay una reemisión en curso de este certificado");
    this.exigir("REEMITIR", cal);
    // Modificación (mismo número, versión siguiente) solo con la OT abierta; si no, reemplazo con número nuevo.
    const noPuede = motivoNoReemite({ modalidad, otCerrada: ["cerrada", "anulada"].includes(String(cal.ot_estado ?? "")), estadoDocumento: cal.estado });
    if (noPuede) throw new ConflictException(noPuede);
    const fecha = fechaIso(cal.fecha_calibracion);
    for (let intento = 0; ; intento++) {
      const codigo = await this.siguienteCodigo(t, fecha);
      try {
        const nuevo = await prisma.$transaction(async (tx) => {
          // Se bloquea la fila de la calibración ORIGINAL: un SELECT … FOR UPDATE sobre las
          // reemisiones no bloquea nada si aún no hay ninguna, y dos peticiones simultáneas
          // crearían dos borradores que reemplazarían al mismo certificado (revisión r3, hallazgo 6).
          const original = await tx.$queryRawUnsafe<{ estado: string }[]>(
            `SELECT estado FROM met_calibracion WHERE id = $1::uuid FOR UPDATE`, id);
          if (original[0]?.estado !== "emitida") throw new ConflictException("Solo se reemite un certificado emitido");
          const curso = await tx.$queryRawUnsafe<any[]>(
            `SELECT 1 FROM met_calibracion WHERE reemplaza_id = $1::uuid AND deleted_at IS NULL AND estado <> 'reemplazada' FOR UPDATE`, id);
          if (curso.length) throw new ConflictException("Ya hay una reemisión en curso de este certificado");
          const r = await tx.$queryRawUnsafe<any[]>(
            `INSERT INTO met_calibracion
               (tenant_id, codigo, proceso_id, patron_id, unidad_id, fecha_calibracion, instrumento, patron_snap, ambiente, cond, u_max, u_cert, conforme,
                intervalo_meses, estado, created_by, motor, datos, opciones, resultado, resumen, patrones, reemplaza_id, motivo_reemision,
                ot_id, ot_instrumento_id, presentacion, esquema_mime, esquema_datos, esquema_hash, esquema_nombre, reemision_modalidad, comentarios_hoja)
             SELECT tenant_id, $2, proceso_id, patron_id, unidad_id, fecha_calibracion, instrumento, patron_snap, ambiente, cond, u_max, u_cert, conforme,
                    intervalo_meses, 'borrador', $3::uuid, motor, datos, opciones, resultado, resumen, patrones, id, $4,
                    ot_id, ot_instrumento_id, presentacion - 'reemplaza' - 'reemplazaMotivo', esquema_mime, esquema_datos, esquema_hash, esquema_nombre, $5, comentarios_hoja
               FROM met_calibracion WHERE id = $1::uuid RETURNING id`,
            id, codigo, req.user.sub, motivo, modalidad);
          const nid = r[0].id as string;
          await tx.$executeRawUnsafe(
            `INSERT INTO met_calibracion_punto (calibracion_id, orden, nominal, correccion, u_patron, deriva, lecturas, media, repetibilidad, referencia, error, uc, u_exp, en_norm, dentro, componentes)
             SELECT $2::uuid, orden, nominal, correccion, u_patron, deriva, lecturas, media, repetibilidad, referencia, error, uc, u_exp, en_norm, dentro, componentes
               FROM met_calibracion_punto WHERE calibracion_id = $1::uuid`, id, nid);
          const que = modalidad === "modificacion" ? "Modifica" : "Reemplaza";
          await this.evento(tx, nid, "REEMISION", null, "borrador", req, `${que} el certificado N° ${cal.numero_certificado ?? cal.codigo}: ${motivo}`);
          await this.evento(tx, id, "REEMISION", "emitida", "emitida", req, `${modalidad === "modificacion" ? "Modificación" : "Reemplazo"} en curso (${codigo}): ${motivo}`);
          return nid;
        });
        return { data: { id: nuevo, codigo, estado: "borrador", reemplaza: cal.numero_certificado ?? cal.codigo, modalidad } };
      } catch (e: any) {
        if (intento < 4 && /unique|duplicate|23505/i.test(String(e?.message ?? e?.code ?? ""))) continue;
        throw e;
      }
    }
  }

  /**
   * Certificado en pantalla. Por defecto, el cuerpo HTML (el sellado si está emitido); con
   * ?completo=1, el documento completo con estilos, sello y pie: lo mismo que el PDF.
   */
  @Get("calibraciones/:id/html")
  @RequierePermiso("metrologia.ver")
  async html(@Param("id", ParseUUIDPipe) id: string, @Req() req: any, @Query("completo") completo?: string) {
    const doc = await this.documento(id, req);
    if (completo === "1" || completo === "true") return { data: { html: documentoCompleto(doc.cuerpo, doc.sello, doc.titulo), sellado: !doc.sello.borrador } };
    return { data: { html: doc.cuerpo, sellado: !doc.sello.borrador } };
  }

  /** PDF del certificado: el documento sellado si está emitido; si no, BORRADOR con las firmas pendientes. */
  @Get("calibraciones/:id/pdf")
  @RequierePermiso("metrologia.ver")
  async pdf(@Param("id", ParseUUIDPipe) id: string, @Req() req: any, @Res() res: Response) {
    const doc = await this.documento(id, req);
    // FEA (frente F4): el certificado emitido con versión firmada con firma electrónica avanzada se descarga con ella.
    if (!doc.sello.borrador && !doc.sello.estadoDocumento) {
      const fea = await pdfFeaParaCliente(prisma, "metrologia", id, doc.sello.numero);
      if (fea) {
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `inline; filename="${fea.nombre}"`);
        res.end(fea.buffer);
        return;
      }
    }
    // El PDF dibuja el cuerpo sellado (el mismo sobre el que se calculó el SHA-256) y lo
    // incrusta; número, código de verificación y hash van en el pie de cada hoja.
    const buf = await generarPdf(doc.cuerpo, doc.sello, doc.titulo);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${doc.sello.numero.replace(/[^A-Za-z0-9._-]/g, "_")}.pdf"`);
    res.end(buf);
  }

  /** Cuerpo, sello y título del certificado (el sellado si está emitido o reemplazado). */
  private async documento(id: string, req: any): Promise<{ cuerpo: string; sello: Sello; titulo: string }> {
    const t = tenantId(req);
    const cal = await this.cargar(id, req);
    const sellado = (cal.estado === "emitida" || cal.estado === "reemplazada") && cal.documento_html;
    let cuerpo: string;
    if (sellado) cuerpo = cal.documento_html;
    else {
      const c = await this.circuito(t, cal);
      cuerpo = await certificadoHtmlVigente(prisma, t, cal, await this.contextoCertificado(t, cal, c));
    }
    const hash = sellado ? cal.certificado_hash : createHash("sha256").update(cuerpo, "utf8").digest("hex");
    const numero = cal.numero_certificado ?? `BORRADOR ${cal.codigo}`;
    const sello: Sello = {
      numero,
      codigoVerificacion: cal.codigo_verificacion ?? "SIN EMITIR",
      hash,
      fecha: new Date(cal.emitido_at ?? Date.now()).toLocaleDateString("es-CL", { timeZone: ZONA_CHILE }),
      urlVerificacion: cal.codigo_verificacion ? `${URL_VERIFICACION()}/${cal.codigo_verificacion}` : URL_VERIFICACION(),
      borrador: !sellado,
      ...(cal.estado === "reemplazada" ? { estadoDocumento: "anulado", motivoEstado: `Reemplazado por el certificado N° ${cal.reemplazada_por ?? ""}` } : {}),
    };
    return { cuerpo, sello, titulo: `Certificado de Calibración ${numero}` };
  }

  // ----- Presentación del certificado (respuesta del LMT del 21-10-2026) -------
  /**
   * Lo que el metrólogo decide sobre el documento: acreditación (logo y línea), «reemplaza
   * al certificado N°» a mano, observaciones, condiciones de la IT y esquema; con los
   * textos automáticos, las frases habituales del libro y las hojas que tendrá.
   */
  @Get("calibraciones/:id/certificado")
  @RequierePermiso("metrologia.ver")
  async presentacionDe(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const t = tenantId(req);
    const cal = await this.detalleCtx(id, req);
    const d = datosCertificado(cal);
    const fmt = formatoDe(cal.proceso);
    const conImagen = { ...cal, esquema_datos: cal.__esquema };
    const ctx = await this.contextoCertificado(t, conImagen, await this.circuito(t, conImagen));
    const defecto = await prisma.$queryRawUnsafe<{ clave: string; titulo: string | null }[]>(
      `SELECT clave, titulo FROM met_imagen WHERE tenant_id = $1::uuid AND clave = ANY($2::text[])`, t, [CLAVE_LOGO, ...clavesEsquema(String(cal.proceso))]);
    return {
      data: {
        presentacion: d.presentacion,
        editable: (cal.acciones as AccionCal[]).includes("EDITAR"),
        acreditacionProceso: cal.acreditacion ?? null,
        acreditado: d.acred.acreditado,
        logoConfigurado: defecto.some((x) => x.clave === CLAVE_LOGO),
        reemision: cal.reemplaza_numero ?? null,
        reemisionModalidad: cal.reemplaza_numero ? (cal.reemision_modalidad ?? "reemplazo") : null,
        automaticas: d.automaticas,
        observaciones: d.observaciones,
        campos: fmt.campos,
        frases: fmt.frases,
        formatos: formatosDe(String(cal.proceso)),
        esquema: {
          modo: d.presentacion.esquemaModo,
          propio: cal.esquema_propio,
          defecto: defecto.find((x) => x.clave !== CLAVE_LOGO)?.titulo ?? null,
          imprime: ctx.esquema ? ctx.esquema.titulo : null,
        },
        hojas: armarCertificado(conImagen, ctx).hojas,
        avisos: avisosPresentacion(d.presentacion, { fueraAlcance: d.res.fueraAlcance, acreditado: d.acred.acreditado }),
      },
    };
  }

  /** Guarda la presentación del certificado (solo el autor, en borrador). Cada cambio queda en la bitácora con su motivo. */
  @Put("calibraciones/:id/certificado")
  @RequierePermiso("metrologia.crear")
  async guardarPresentacion(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const cal = await this.detalleCtx(id, req);
    this.exigir("EDITAR", cal);
    const pedido = PresentacionSchema.parse(body ?? {});
    const antes = leerPresentacion(cal.presentacion);
    const nueva: Presentacion = { ...antes, ...(pedido as Partial<Presentacion>), campos: pedido.campos ?? antes.campos };
    if (nueva.esquemaModo === "propio" && !cal.esquema_propio) throw new BadRequestException("Suba primero la imagen del esquema de esta calibración.");
    const v = validarPresentacion(nueva, {
      proceso: cal.proceso, acreditacionProceso: cal.acreditacion ?? null, reemisionDe: cal.reemplaza_numero ?? null, numeroPropio: cal.numero_certificado ?? null,
    });
    if ("error" in v) throw new BadRequestException(v.error);
    const cambios = resumenCambios(antes, v.ok);
    if (!cambios) return { data: { id, presentacion: antes, cambios: null } };
    await prisma.$transaction(async (tx) => {
      const n = await tx.$executeRawUnsafe(
        `UPDATE met_calibracion SET presentacion = $2::jsonb, updated_at = now() WHERE id = $1::uuid AND estado IN ('borrador', 'calculada')`,
        id, JSON.stringify(v.ok));
      if (!n) throw new ForbiddenException("La calibración cambió de estado mientras tanto; recargue la ficha");
      await this.evento(tx, id, "CERTIFICADO", "borrador", "borrador", req, cambios);
    });
    return { data: { id, presentacion: v.ok, cambios } };
  }

  /** Sube el esquema o imagen propia de la calibración (PNG o JPEG, máx. 2 MB) y la deja como la que se imprime. */
  @Put("calibraciones/:id/esquema")
  @RequierePermiso("metrologia.crear")
  @UseInterceptors(FileInterceptor("archivo", { limits: { fileSize: MAX_IMAGEN_BYTES, files: 1, fields: 4 } }))
  async subirEsquema(@Param("id", ParseUUIDPipe) id: string, @UploadedFile() archivo: ArchivoSubido | undefined, @Body() body: any, @Req() req: any) {
    const cal = await this.detalleCtx(id, req);
    this.exigir("EDITAR", cal);
    const r = revisarImagen(archivo?.buffer);
    if ("error" in r) throw new BadRequestException(r.error);
    const pie = typeof body?.pie === "string" ? body.pie.trim().slice(0, 300) || null : null;
    const p = { ...leerPresentacion(cal.presentacion), esquemaModo: "propio" as const, ...(pie != null ? { esquemaPie: pie } : {}) };
    const nombre = (archivo!.originalname ?? "esquema").replace(/[^\p{L}\p{N} ._-]/gu, "_").slice(0, 200);
    const hash = createHash("sha256").update(archivo!.buffer).digest("hex");
    await prisma.$transaction(async (tx) => {
      const n = await tx.$executeRawUnsafe(
        `UPDATE met_calibracion SET esquema_mime = $2, esquema_datos = $3, esquema_hash = $4, esquema_nombre = $5, presentacion = $6::jsonb, updated_at = now()
          WHERE id = $1::uuid AND estado IN ('borrador', 'calculada')`,
        id, r.mime, archivo!.buffer.toString("base64"), hash, nombre, JSON.stringify(p));
      if (!n) throw new ForbiddenException("La calibración cambió de estado mientras tanto; recargue la ficha");
      await this.evento(tx, id, "CERTIFICADO", "borrador", "borrador", req, `Esquema propio: ${nombre} (${(archivo!.buffer.length / 1024).toFixed(0)} KB)`);
    });
    return { data: { id, mime: r.mime, bytes: archivo!.buffer.length, hash } };
  }

  /** Esquema que se imprimirá (propio o del proceso), para verlo en la ficha. */
  @Get("calibraciones/:id/esquema")
  @RequierePermiso("metrologia.ver")
  async verEsquema(@Param("id", ParseUUIDPipe) id: string, @Req() req: any, @Res() res: Response) {
    const cal = await this.cargar(id, req);
    const img = await this.imagenesCertificado(tenantId(req), cal);
    if (!img.esquema) throw new NotFoundException("La calibración no lleva esquema");
    const [cab, b64] = img.esquema.src.split(",");
    res.setHeader("Content-Type", cab.slice(5, cab.indexOf(";")));
    res.setHeader("Cache-Control", "private, no-store");
    res.end(Buffer.from(b64, "base64"));
  }

  // ----- Imágenes de configuración: logo de acreditación y esquemas por proceso -----
  @Get("imagenes")
  @RequierePermiso("metrologia.ver")
  async imagenes(@Req() req: any) {
    const data = await prisma.$queryRawUnsafe<any[]>(
      `SELECT i.clave, i.titulo, i.mime, i.bytes, i.nombre, i.updated_at, u.nombre_completo AS actualizado_por
         FROM met_imagen i LEFT JOIN usuario u ON u.id = i.actualizado_por
        WHERE i.tenant_id = $1::uuid ORDER BY i.clave`, tenantId(req));
    return { data };
  }

  @Get("imagenes/:clave")
  @RequierePermiso("metrologia.ver")
  async imagen(@Param("clave") clave: string, @Req() req: any, @Res() res: Response) {
    if (!claveValida(clave)) throw new BadRequestException("Clave de imagen no válida");
    const f = await prisma.$queryRawUnsafe<any[]>(`SELECT mime, datos FROM met_imagen WHERE tenant_id = $1::uuid AND clave = $2`, tenantId(req), clave);
    if (!f.length) throw new NotFoundException("Imagen no configurada");
    res.setHeader("Content-Type", f[0].mime);
    res.setHeader("Cache-Control", "private, no-store");
    res.end(Buffer.from(f[0].datos, "base64"));
  }

  /** Carga o reemplaza el logo de acreditación (`logo_acreditacion`) o el esquema por defecto de un proceso (`esquema:ITT02`). */
  @Put("imagenes/:clave")
  @RequierePermiso("metrologia.config")
  @UseInterceptors(FileInterceptor("archivo", { limits: { fileSize: MAX_IMAGEN_BYTES, files: 1, fields: 4 } }))
  async subirImagen(@Param("clave") clave: string, @UploadedFile() archivo: ArchivoSubido | undefined, @Body() body: any, @Req() req: any) {
    const t = tenantId(req);
    if (!claveValida(clave)) throw new BadRequestException("Clave de imagen no válida: logo_acreditacion o esquema:<proceso>");
    if (clave.startsWith("esquema:")) {
      const ex = await prisma.$queryRawUnsafe<any[]>(`SELECT 1 FROM met_proceso WHERE codigo = $1`, clave.slice(8));
      if (!ex.length) throw new BadRequestException(`No existe el proceso ${clave.slice(8)}`);
    }
    const r = revisarImagen(archivo?.buffer);
    if ("error" in r) throw new BadRequestException(r.error);
    const titulo = typeof body?.titulo === "string" ? body.titulo.trim().slice(0, 200) || null : null;
    const nombre = (archivo!.originalname ?? clave).replace(/[^\p{L}\p{N} ._-]/gu, "_").slice(0, 200);
    const hash = createHash("sha256").update(archivo!.buffer).digest("hex");
    await prisma.$executeRawUnsafe(
      `INSERT INTO met_imagen (tenant_id, clave, titulo, mime, bytes, datos, hash_sha256, nombre, actualizado_por, updated_at)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::uuid, now())
       ON CONFLICT (tenant_id, clave) DO UPDATE SET titulo = COALESCE(EXCLUDED.titulo, met_imagen.titulo), mime = EXCLUDED.mime, bytes = EXCLUDED.bytes,
         datos = EXCLUDED.datos, hash_sha256 = EXCLUDED.hash_sha256, nombre = EXCLUDED.nombre, actualizado_por = EXCLUDED.actualizado_por, updated_at = now()`,
      t, clave, titulo, r.mime, archivo!.buffer.length, archivo!.buffer.toString("base64"), hash, nombre, req.user?.sub ?? null);
    return { data: { clave, mime: r.mime, bytes: archivo!.buffer.length, hash } };
  }

  @Delete("imagenes/:clave")
  @RequierePermiso("metrologia.config")
  async quitarImagen(@Param("clave") clave: string, @Req() req: any) {
    if (!claveValida(clave)) throw new BadRequestException("Clave de imagen no válida");
    const n = await prisma.$executeRawUnsafe(`DELETE FROM met_imagen WHERE tenant_id = $1::uuid AND clave = $2`, tenantId(req), clave);
    if (!n) throw new NotFoundException("Imagen no configurada");
    return { data: { clave, quitada: true } };
  }

  // ---- helpers --------------------------------------------------------------
  /**
   * Ítem de la OT del que nace (o al que pertenece) la calibración, con los datos de la OT
   * que se imprimen. Exige el alcance de `metrologia.crear` sobre el laboratorio de la OT.
   */
  private async origenOt(req: any, t: string, itemId: string) {
    const f = await prisma.$queryRawUnsafe<any[]>(
      `SELECT i.ot_id, o.codigo, o.estado, o.unidad_principal, u.codigo AS laboratorio, c.razon_social AS cliente, c.direccion AS cliente_direccion,
              cc.nombre AS lab_solicitante, NULLIF(trim(o.solicitante), '') AS solicitante,
              NULLIF(concat_ws(' · ', NULLIF(COALESCE(ct.telefono, c.contacto_telefono), ''), NULLIF(COALESCE(ct.email::text, c.contacto_email::text), '')), '') AS contacto,
              to_char(COALESCE(o.fecha_recepcion, o.created_at) AT TIME ZONE ${SQL_ZONA}, 'YYYY-MM-DD') AS fecha_ot
         FROM met_ot_instrumento i JOIN orden_trabajo o ON o.id = i.ot_id
         LEFT JOIN unidad u ON u.id = o.unidad_principal
         LEFT JOIN cliente c ON c.id = o.cliente_id
         LEFT JOIN centro_costo cc ON cc.id = o.lab_solicitante_cc_id
         LEFT JOIN cotizacion cz ON cz.id = o.cotizacion_id
         LEFT JOIN contacto ct ON ct.id = cz.solicitante_contacto_id
        WHERE i.id = $1::uuid AND i.tenant_id = $2::uuid`, itemId, t);
    if (!f.length) throw new NotFoundException("Instrumento de OT no encontrado");
    await this.alcance.exigirUnidad(req, f[0].unidad_principal, `la OT ${f[0].codigo}`, "metrologia.crear");
    const item = (await instrumentosDeOt(prisma, f[0].ot_id)).find((x) => x.id === itemId)!;
    return {
      item,
      ot: {
        id: f[0].ot_id as string, codigo: f[0].codigo as string, estado: f[0].estado as string, laboratorio: f[0].laboratorio as string | null,
        fechaOt: f[0].fecha_ot as string | null, cliente: f[0].cliente, clienteDireccion: f[0].cliente_direccion, labSolicitante: f[0].lab_solicitante,
        solicitante: f[0].solicitante as string | null, contacto: f[0].contacto as string | null,
      },
    };
  }

  /** Pasos de la matriz para la unidad de la calibración y las firmas ya hechas. */
  private async circuito(t: string, cal: any, cache?: Map<string, PasoFirmaCal[] | null>): Promise<Circuito> {
    let pasos: PasoFirmaCal[] | null = null;
    let errorMatriz: string | null = null;
    // En circuito: sigue con la versión de la matriz con que se envió (contrato §4.5.2).
    const versionId: string | null = !["en_revision", "en_firma"].includes(estadoDe(cal.estado)) ? null
      : cal.__firmasVersion !== undefined ? cal.__firmasVersion
      : (await prisma.$queryRawUnsafe<{ v: string | null }[]>(`SELECT firmas_version_id AS v FROM met_calibracion WHERE id = $1::uuid`, cal.id))[0]?.v ?? null;
    if (cal.unidad_id) {
      const clave = `${cal.unidad_id}|${versionId ?? ""}`;
      if (cache?.has(clave)) pasos = cache.get(clave)!;
      else {
        try {
          const r = await this.matriz.resolver(TIPO_DOC, cal.unidad_id, t, versionId ? { reglasFijas: await this.matriz.reglasDeVersion(versionId) } : {});
          pasos = r.origen === "SIN_REGLAS" || !r.pasos.length ? null : (r.pasos as any[]).map((p) => ({
            orden: p.orden, accion: p.accion, obligatorio: p.obligatorio, descripcion: p.descripcion,
            rol: { codigo: p.rol.codigo, nombre: p.rol.nombre }, unidad: p.unidad ? { codigo: p.unidad.codigo } : null,
            responsables: (p.responsables ?? []).map((x: any) => ({ usuarioId: x.usuarioId, nombre: x.nombre, via: x.via })),
            alternativo: p.alternativo ? { rol: { codigo: p.alternativo.rol.codigo, nombre: p.alternativo.rol.nombre } } : null,
          }));
        } catch (e: any) {
          // Si la matriz no se puede resolver, nadie firma (no se cae al modo sin matriz) y no se envía.
          pasos = [];
          errorMatriz = String(e?.message ?? e).slice(0, 200);
        }
        cache?.set(clave, pasos);
      }
    }
    const firmas = cal.__firmas ?? await prisma.$queryRawUnsafe<any[]>(
      `SELECT orden, accion, rol_codigo, rol_nombre, unidad_codigo, usuario_id, nombre, grado, cargo, via, firmado_at
         FROM met_calibracion_firma WHERE calibracion_id = $1::uuid ORDER BY orden`, cal.id);
    const hechas: FirmaHecha[] = firmas.map((f: any) => ({ orden: f.orden, usuarioId: f.usuario_id, accion: f.accion }));
    const p = pasos ? pasoPendiente(pasos, hechas) : { elabora: null, jefes: [], actual: null, ultimo: true };
    if (pasos && !pasos.length && !errorMatriz) errorMatriz = "la matriz no devolvió pasos";
    return { pasos, firmas, actual: p.actual, ultimo: p.ultimo, jefes: p.jefes, elabora: p.elabora, errorMatriz };
  }

  /** Versión vigente de la cadena de la matriz que aplica a la unidad (null si no hay). */
  private async versionMatriz(t: string, unidadId: string): Promise<string | null> {
    const r = await this.matriz.resolver(TIPO_DOC, unidadId, t).catch(() => null);
    return r ? this.matriz.versionVigente(TIPO_DOC, r.unidadRegla?.id ?? null, t) : null;
  }

  /** Contexto de reglas de varias calibraciones (matriz por unidad en caché, firmas y registro en una consulta). */
  private async contextos(req: any, cals: any[]) {
    const t = tenantId(req), yo = req.user?.sub;
    const cache = new Map<string, PasoFirmaCal[] | null>();
    // El registro de firmas: para enviar (borrador) y para emitir como metrólogo (en circuito).
    const registro = cals.some((c) => ["borrador", "en_revision", "en_firma"].includes(estadoDe(c.estado))) ? await registroFirmas(t) : [];
    const ids = cals.map((c) => c.id);
    const firmas = ids.length ? await prisma.$queryRawUnsafe<any[]>(
      `SELECT calibracion_id, orden, accion, rol_codigo, rol_nombre, unidad_codigo, usuario_id, nombre, grado, cargo, via, firmado_at
         FROM met_calibracion_firma WHERE calibracion_id = ANY($1::uuid[]) ORDER BY orden`, ids) : [];
    const versiones = new Map<string, string | null>(
      (ids.length ? await prisma.$queryRawUnsafe<{ id: string; v: string | null }[]>(`SELECT id, firmas_version_id AS v FROM met_calibracion WHERE id = ANY($1::uuid[])`, ids) : []).map((x) => [x.id, x.v]),
    );
    const out = [];
    for (const cal of cals) {
      const e = estadoDe(cal.estado);
      const propias = firmas.filter((f) => f.calibracion_id === cal.id).map(({ calibracion_id, ...f }) => f);
      const c = await this.circuito(t, { ...cal, __firmas: propias, __firmasVersion: versiones.get(cal.id) ?? null }, cache);
      const enCircuito = e === "en_revision" || e === "en_firma";
      const hechas: FirmaHecha[] = propias.map((f: any) => ({ orden: f.orden, usuarioId: f.usuario_id, accion: f.accion }));
      // ¿El usuario es responsable del paso pendiente solo como alternativo (metrólogo que emite)?
      const mias = c.actual?.responsables.filter((r) => r.usuarioId === yo) ?? [];
      const esAlternativo = mias.length > 0 && mias.every((r) => r.via === "alternativo");
      const habAlt = esAlternativo ? motivoNoEmiteMetrologo(registro, yo, cal.laboratorio ?? null, cal.magnitud) : null;
      const ctx: ContextoCal = {
        estado: cal.estado,
        esAutor: !!cal.created_by && cal.created_by === yo,
        puedeCrear: tiene(req, "metrologia.crear"),
        puedeEmitir: tiene(req, "metrologia.emitir"),
        calculada: !!cal.calculada,
        responsablePaso: !enCircuito ? false : c.pasos ? puedeFirmarPaso(c.actual, yo, hechas, habAlt) : tiene(req, "metrologia.emitir"),
        motivoPaso: enCircuito && esAlternativo && habAlt ? habAlt : null,
        autoRevision: enCircuito ? motivoAutoRevision({ esReemision: !!(cal.reemplaza_id || cal.reemplaza_numero), usuarioId: yo, firmas: hechas }) : null,
        ultimoPaso: c.pasos ? c.ultimo : true,
        habilitacion: e === "borrador" && yo ? motivoHabilitacion(registro, yo, cal.laboratorio ?? null, cal.magnitud) : null,
        reemisionEnCurso: !!cal.reemision_en_curso,
        elaboraPaso: !!c.pasos?.some((p) => p.accion === "ELABORA" && p.responsables.some((r) => r.usuarioId === yo)),
        tienePatron: cal.patrones === undefined ? undefined : Array.isArray(cal.patrones) && cal.patrones.length > 0,
      };
      out.push({
        ctx, firmas: propias,
        sinResponsable: c.pasos && e !== "emitida" ? pasosSinResponsable(c.pasos) : [],
        pendiente: enCircuito && c.actual ? { orden: c.actual.orden, descripcion: c.actual.descripcion ?? c.actual.rol.nombre, rol: c.actual.rol.nombre, responsables: c.actual.responsables.map((r) => r.nombre), emite: c.ultimo } : null,
      });
    }
    return out;
  }

  /** Firmas por papel para imprimir en el certificado (hechas o pendientes con sus responsables). */
  private async contextoCertificado(t: string, cal: any, c: Circuito): Promise<ContextoCertificado> {
    const dep = await nombreDepartamento(this.alcance, t, cal.unidad_id ?? null);
    // Firma de un paso por (orden, acción): la del metrólogo nunca se toma por la de un jefe.
    const hecha = (orden: number | undefined, accion?: string): FirmaCert | null => {
      const f = c.firmas.find((x: any) => (orden == null || x.orden === orden) && (accion == null || x.accion === accion));
      return f ? { accion: f.accion, rol: f.rol_nombre ?? "", nombre: f.nombre, grado: f.grado, cargo: f.cargo, fecha: f.firmado_at, pendiente: false, via: f.via } : null;
    };
    const pendiente = (p: PasoFirmaCal | undefined): FirmaCert | null =>
      p ? { accion: p.accion, rol: p.rol.nombre, nombre: p.responsables.map((r) => r.nombre).join(" / ") || "Sin responsable", pendiente: true } : null;
    const jl = c.jefes[0], jd = c.jefes.length > 1 ? c.jefes[c.jefes.length - 1] : undefined;
    const img = await this.imagenesCertificado(t, cal);
    return {
      ...img,
      departamento: dep.nombre,
      metrologo: hecha(undefined, "ELABORA") ?? { accion: "ELABORA", rol: "Metrólogo", nombre: cal.autor_nombre ?? "", pendiente: true, cargo: "Metrólogo" },
      jefeLab: (jl && hecha(jl.orden, jl.accion)) ?? pendiente(jl) ?? (cal.emisor_nombre ? { accion: "FIRMA", rol: "Jefe", nombre: cal.emisor_nombre, fecha: cal.emitido_at, pendiente: false } : null),
      jefeDepto: (jd && hecha(jd.orden, jd.accion)) ?? pendiente(jd),
      reemplazaNumero: cal.reemplaza_numero ?? null,
      // Sesión LNF 03-11 (R9): certificado modificado (mismo número, versión) o de reemplazo (número nuevo).
      reemision: cal.reemplaza_numero
        ? {
            modalidad: esModalidadReemision(cal.reemision_modalidad) ? cal.reemision_modalidad : "reemplazo",
            numeroAnterior: cal.reemplaza_numero, fechaAnterior: cal.reemplaza_emitido_at ? fechaIso(cal.reemplaza_emitido_at) : null,
            motivo: cal.motivo_reemision ?? null,
          }
        : null,
    };
  }

  /** Logo de acreditación y esquema (el propio, el del proceso o ninguno) que se imprimen. */
  private async imagenesCertificado(t: string, cal: any): Promise<Pick<ContextoCertificado, "logo" | "esquema">> {
    const claves = [CLAVE_LOGO, ...clavesEsquema(String(cal.proceso ?? ""))];
    const filas = await prisma.$queryRawUnsafe<FilaImagen[]>(
      `SELECT clave, titulo, mime, datos FROM met_imagen WHERE tenant_id = $1::uuid AND clave = ANY($2::text[])`, t, claves);
    const logo = filas.find((f) => f.clave === CLAVE_LOGO);
    const defecto = clavesEsquema(String(cal.proceso ?? "")).map((k) => filas.find((f) => f.clave === k)).find(Boolean) ?? null;
    const p = leerPresentacion(cal.presentacion);
    const esquema = esquemaEfectivo(p, { mime: cal.esquema_mime ?? null, datos: cal.esquema_datos ?? null }, defecto);
    return { logo: logo ? imagenCert(logo.mime, logo.datos) : null, esquema };
  }

  private exigir(accion: AccionCal, cal: any) {
    if (!(cal.acciones as AccionCal[]).includes(accion)) {
      const motivo = cal.__ctx ? motivoRechazo(accion, cal.__ctx) : null;
      throw new ForbiddenException(motivo ?? this.motivoDesde(accion, cal));
    }
  }
  /** Mensaje cuando la acción no figura entre las disponibles (se recalcula sin contexto completo). */
  private motivoDesde(accion: AccionCal, cal: any): string {
    const e = estadoDe(cal.estado);
    if (accion === "ENVIAR" && e === "borrador" && cal.es_mio && cal.calculada)
      return "No figura en el registro de firmas autorizadas del laboratorio para esta magnitud (LMT-PG01 Anexo 11): no puede firmarla como metrólogo.";
    if ((accion === "FIRMAR" || accion === "EMITIR" || accion === "DEVOLVER") && (e === "en_revision" || e === "en_firma"))
      return cal.paso_pendiente
        ? `No le corresponde firmar: el paso pendiente es «${cal.paso_pendiente.descripcion}» (${cal.paso_pendiente.responsables.join(" / ") || "sin responsable"})`
        : "No le corresponde firmar el paso pendiente según la matriz de firmas";
    return motivoRechazo(accion, { estado: cal.estado, esAutor: !!cal.es_mio, puedeCrear: false, puedeEmitir: false, calculada: !!cal.calculada }) ?? "Acción no permitida";
  }

  /**
   * Cambia el estado solo si sigue siendo el leído (evita dobles clics y carreras), ejecuta
   * `extra` en la misma transacción y deja el evento. En `set`: $4 = usuario actual, $5… = `extras`.
   */
  private async transicion(id: string, accion: Exclude<AccionCal, "REEMITIR" | "EDITAR">, desde: string, req: any, comentario: string | null, set: string, extras: unknown[], extra?: (tx: any) => Promise<void>) {
    const hasta = ESTADO_TRAS[accion];
    const desdeDb = desde === "borrador" ? ["borrador", "calculada"] : [desde];
    await prisma.$transaction(async (tx) => {
      const n = await tx.$executeRawUnsafe(
        `UPDATE met_calibracion SET estado = $2, updated_at = now()${set ? ", " + set : ""}
          WHERE id = $1::uuid AND estado = ANY($3::text[])`,
        id, hasta, desdeDb, req.user?.sub ?? null, ...extras);
      if (!n) throw new ForbiddenException("La calibración cambió de estado mientras tanto; recargue la lista");
      if (extra) await extra(tx);
      const acc = { ENVIAR: "ENVIADA", DEVOLVER: "DEVUELTA", FIRMAR: "FIRMADA", EMITIR: "EMITIDA" }[accion];
      await this.evento(tx, id, acc, desde, hasta, req, comentario);
    });
  }

  private async evento(tx: any, id: string, accion: string, desde: string | null, hasta: string, req: any, comentario: string | null) {
    await tx.$executeRawUnsafe(
      `INSERT INTO met_calibracion_evento (calibracion_id, accion, estado_desde, estado_hasta, usuario_id, comentario)
       VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6)`, id, accion, desde, hasta, req.user?.sub ?? null, comentario);
  }

  /** Laboratorio de la calibración: el del proceso o, si el proceso no lo fija, el indicado; dentro del alcance del usuario. */
  private async unidadDeCalibracion(req: any, t: string, proc: any, laboratorio?: string | null): Promise<string | null> {
    const codigo = proc.laboratorio ?? laboratorio ?? null;
    if (!codigo) throw new BadRequestException(`Indique el laboratorio que realiza la calibración (${LABS_SAM.join(", ")})`);
    if (!LABS_SAM.includes(codigo)) throw new BadRequestException(`Laboratorio no válido: ${codigo}`);
    const u = await prisma.$queryRawUnsafe<any[]>(`SELECT id FROM unidad WHERE tenant_id = $1::uuid AND codigo = $2 LIMIT 1`, t, codigo);
    if (!u.length) return null; // instalación sin ese laboratorio en el organigrama: queda el control por permiso
    await this.alcance.exigirUnidad(req, u[0].id, `el proceso ${proc.codigo}`);
    return u[0].id;
  }

  /** Patrones del maestro usados en la calibración: bloqueo si vencidos a la fecha, aviso si vencen pronto. */
  private async patronesDe(t: string, d: CrearDto, fecha: string) {
    const ids = d.patronIds.length ? d.patronIds : d.patronId ? [d.patronId] : [];
    if (!ids.length) return { patronId: null, snapshot: [], avisos: [] as string[], rangos: [] as PatronRango[], valores: {} as ValoresPatron };
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT p.id, p.codigo, p.nombre, p.rango, p.marca, p.modelo, p.serie, p.clase, p.n_certificado, p.vence, p.emisor, p.trazabilidad, p.activo,
              p.tipo, p.rango_min, p.rango_max, p.unidad_rango, m.codigo AS magnitud, p.valores_certificado
         FROM met_patron p LEFT JOIN met_magnitud m ON m.id = p.magnitud_id
        WHERE p.tenant_id = $1::uuid AND p.deleted_at IS NULL AND p.id = ANY($2::uuid[])`, t, ids);
    const r = revisarPatrones(rows.map((x) => ({ ...x, vence: x.vence ? fechaIso(x.vence) : null })), ids, fecha);
    if (r.errores.length) throw new BadRequestException(r.errores.join(" "));
    const snapshot = ids.map((id) => rows.find((x) => x.id === id)).map((x) => ({
      id: x.id, codigo: x.codigo, nombre: x.rango ? `${x.nombre} (${x.rango})` : x.nombre, marca: x.marca, modelo: x.modelo, serie: x.serie, clase: x.clase,
      n_certificado: x.n_certificado, vence: x.vence ? fechaIso(x.vence) : null, emisor: x.emisor, trazabilidad: x.trazabilidad,
    }));
    const rangos: PatronRango[] = rows.map((x) => ({
      id: x.id, codigo: x.codigo, magnitud: x.magnitud ?? null, tipo: x.tipo ?? null,
      rangoMin: x.rango_min == null ? null : Number(x.rango_min), rangoMax: x.rango_max == null ? null : Number(x.rango_max), unidadRango: x.unidad_rango ?? null,
    }));
    // B-043: valores del certificado de los patrones elegidos (no auxiliares), para el motor.
    const valores: ValoresPatron = Object.assign({}, ...rows.filter((x) => x.tipo !== "auxiliar").map((x) => leerValoresPatron(x.valores_certificado)));
    return { patronId: ids[0], snapshot, avisos: r.avisos, rangos, valores };
  }

  /**
   * EP-04 P4.2 (R15 P6): ningún punto medido fuera del rango calibrado de los patrones elegidos.
   * Según el parámetro, bloquea el guardado (400 con los puntos) o solo avisa.
   */
  private controlRango(proc: any, calc: { resumenObj: ResumenMotor | null; puntosGum?: any[]; motor: string | null }, rangos: PatronRango[], cfg: ConfigFicha) {
    const motor = calc.motor ? REGISTRO_MOTORES[calc.motor] : null;
    const puntos = calc.resumenObj?.puntos?.length
      ? calc.resumenObj.puntos.map((p) => ({ nominal: p.nominal, unidad: p.unidad ?? null }))
      : (calc.puntosGum ?? []).map((p: any) => ({ nominal: p.nominal, unidad: null }));
    const r = puntosFueraDeRango(puntos, motor?.unidad || proc.unidad || "", proc.mag, rangos);
    if (!r.fuera.length) return { avisos: [] as string[] };
    if (cfg.fueraRango === "bloquear")
      throw new BadRequestException(`No se acepta extrapolar un patrón fuera de su rango calibrado (R15 P6). ${r.fuera.map((f) => f.motivo).join(" ")}`);
    return { avisos: r.fuera.map((f) => f.motivo) };
  }

  /**
   * Condiciones ambientales (EP-04 P3.4): con termohigrómetro y barómetro del maestro, el
   * valor que se informa es el promedio de las lecturas menos el error de su certificado
   * (R15 T1), con la U del certificado. Sin auxiliares, quedan las condiciones escritas.
   */
  private async ambienteDe(t: string, d: CrearDto, fecha: string): Promise<{ ambiente: Record<string, string>; auxiliares: any | null; avisos: string[] }> {
    const a = d.auxiliares;
    if (!a || (!a.termohigrometroId && !a.barometroId)) return { ambiente: d.ambiente, auxiliares: null, avisos: [] };
    const ids = [a.termohigrometroId, a.barometroId].filter((x): x is string => !!x);
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT id, codigo, nombre, serie, n_certificado, vence, correcciones, activo, tipo
         FROM met_patron WHERE tenant_id = $1::uuid AND deleted_at IS NULL AND id = ANY($2::uuid[])`, t, ids);
    const rev = revisarPatrones(rows.map((x) => ({ ...x, vence: x.vence ? fechaIso(x.vence) : null })), ids, fecha);
    if (rev.errores.length) throw new BadRequestException(rev.errores.join(" "));
    const aux = (id?: string | null): (Auxiliar & Record<string, any>) | null => {
      const x = id ? rows.find((r) => r.id === id) : null;
      return x ? { id: x.id, codigo: x.codigo, nombre: x.nombre, serie: x.serie, n_certificado: x.n_certificado, vence: x.vence ? fechaIso(x.vence) : null, correcciones: x.correcciones ?? null } : null;
    };
    const th = aux(a.termohigrometroId), ba = aux(a.barometroId);
    const c = condicionesCorregidas(a.lecturas, th, ba);
    const txt = (x: number | null | undefined) => (x == null ? "" : String(x).replace(".", ","));
    const ambiente: Record<string, string> = { ...d.ambiente };
    if (c.temp) { ambiente.temp = txt(c.temp.corregido); ambiente.tempU = txt(c.temp.U); }
    if (c.hum) { ambiente.hum = txt(c.hum.corregido); ambiente.humU = txt(c.hum.U); }
    if (c.pres) { ambiente.pres = txt(c.pres.corregido); ambiente.presU = txt(c.pres.U); }
    return {
      ambiente,
      auxiliares: { termohigrometro: th, barometro: ba, lecturas: a.lecturas, corregidas: { temp: c.temp, hum: c.hum, pres: c.pres } },
      avisos: [...rev.avisos, ...c.avisos],
    };
  }

  /** Calcula en el servidor según el tipo de proceso y deja todo listo para persistir. */
  private async calcularDto(proc: any, d: CrearDto, fecha: string, hoja: CondicionesHoja | null = null, valores: ValoresPatron = {}) {
    const motor = motorDeProceso(proc.codigo);
    if (motor) {
      if (!d.motor) throw new BadRequestException(`${proc.codigo} se calcula con su motor: envíe los datos del motor`);
      const { opciones } = d.motor;
      const vp = valoresPatronAlMotor(condicionesAlMotor(d.motor.datos, hoja).datos, valores, d.motivoValoresPatron);
      if (vp.error) throw new BadRequestException(vp.error);
      const datos = vp.datos;
      const mot = motivoOpciones(motor, opciones);
      if (mot) throw new BadRequestException(mot);
      const filas = await cargarCmc(proc.codigo);
      const { resultado, resumen: base } = ejecutarMotor(proc.codigo, inyectarCmc(motor.it, datos, filas, fecha), opciones);
      const resumen = aplicarCmc(base, filas, {
        proceso: proc.codigo, motor: motor.it, fecha, unidad: motor.unidad, unidadU: motor.unidadU, resolucion: numero(datos.res), acreditado: !!proc.acreditacion,
      });
      return {
        motor: motor.it, cond: {}, datos: JSON.stringify(soloEntradas(datos, motor.it)), opciones: JSON.stringify(opciones),
        resultado: JSON.stringify(resultado), resumen: JSON.stringify(resumen), resumenObj: resumen,
        uMax: resumen.uMax, uCert: resumen.uCert, conforme: resumen.conforme, puntosGum: undefined,
        puntos: resumen.puntos.map((p) => ({ nominal: p.nominal, error: p.error, uc: p.uc, u_exp: p.U, dentro: p.conforme })),
      };
    }
    if (!d.puntos.length) throw new BadRequestException("Debe registrar al menos un punto de calibración");
    const divs = await cargarDivisores();
    const puntos: Punto[] = d.puntos.map((p) => ({ nominal: p.nominal, correccion: p.correccion, uPatron: p.uPatron, deriva: p.deriva, lecturas: p.lecturas }));
    const calc = calcularCalibracion(proc.componentes, divs, d.cond, puntos);
    return {
      motor: null, cond: d.cond, datos: null, opciones: null, resultado: null, resumen: null, resumenObj: null,
      uMax: calc.uMax, uCert: null, conforme: null, puntosGum: calc.puntos,
      puntos: calc.puntos.map((p) => ({
        nominal: p.nominal, correccion: p.correccion, u_patron: p.uPatron, deriva: p.deriva, lecturas: p.lecturas, media: p.media,
        repetibilidad: p.repetibilidad, referencia: p.referencia, error: p.error, uc: p.uc, u_exp: p.uExp, en_norm: p.en, dentro: null,
        componentes: p.componentes,
      })),
    };
  }

  private async guardarPuntos(tx: any, calId: string, puntos: any[]) {
    let orden = 0;
    for (const p of puntos) {
      await tx.$executeRawUnsafe(
        `INSERT INTO met_calibracion_punto
           (calibracion_id, orden, nominal, correccion, u_patron, deriva, lecturas, media, repetibilidad,
            referencia, error, uc, u_exp, en_norm, dentro, componentes)
         VALUES ($1::uuid,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb)`,
        calId, orden++, p.nominal ?? null, p.correccion ?? null, p.u_patron ?? null, p.deriva ?? null, JSON.stringify(p.lecturas ?? []),
        p.media ?? null, p.repetibilidad ?? null, p.referencia ?? null, p.error ?? null, p.uc ?? null, p.u_exp ?? null,
        p.en_norm ?? null, p.dentro ?? null, JSON.stringify(p.componentes ?? []));
    }
  }

  /** Siguiente código interno del año de la fecha de calibración (CAL-AAAA-NNNN). */
  private async siguienteCodigo(t: string, fecha: string): Promise<string> {
    const prefijo = codigoCalibracion(fecha, 0).replace(/0+$/, "");
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT COALESCE(MAX(NULLIF(regexp_replace(codigo,'^.*-',''),'')::int),0)+1 AS n
         FROM met_calibracion WHERE tenant_id = $1::uuid AND codigo LIKE $2`, t, prefijo + "%");
    return codigoCalibracion(fecha, Number(rows[0]?.n ?? 1));
  }
}

const numero = (x: any): number | null => {
  const n = typeof x === "number" ? x : parseFloat(String(x ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const NumeracionSchema = z.object({
  ultimo: z.coerce.number().int().min(0).max(9_999_999),
  relleno: z.coerce.number().int().min(0).max(8).default(0),
  formato: z.string().trim().max(40).default("{P}-{N}"),
  anual: z.boolean().default(false),
});

const CorreccionSchema = z.object({ error: z.coerce.number().finite().nullable(), U: z.coerce.number().min(0).finite().nullable() }).nullish();

const PatronSchema = z.object({
  nombre: z.string().trim().min(2).max(160).optional(),
  tipo: z.enum(["patron", "auxiliar"]).optional(),
  marca: z.string().max(80).nullish(), modelo: z.string().max(80).nullish(), serie: z.string().max(80).nullish(),
  rango: z.string().max(80).nullish(), clase: z.string().max(40).nullish(), emisor: z.string().max(120).nullish(),
  n_certificado: z.string().max(60).nullish(), trazabilidad: z.string().max(120).nullish(), observacion: z.string().max(500).nullish(),
  ultima_calibracion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")),
  vence: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")),
  intervalo_meses: z.coerce.number().int().min(1).max(240).nullish(),
  u_expandida: z.coerce.number().nullish(), deriva: z.coerce.number().nullish(),
  laboratorio: z.string().max(10).nullish(),
  /** F051/F053: laboratorios que usan el equipo (un auxiliar puede compartirse entre LMT, LMTE y LNF). */
  laboratorios: z.array(z.string().trim().max(10)).max(10).nullish(),
  /** F051: coeficientes S = a·F + b·F² + c·F³ del certificado (columna SMP de la hoja del LNF). */
  smp: z.object({ a: z.coerce.number().finite().nullish(), b: z.coerce.number().finite().nullish(), c: z.coerce.number().finite().nullish() }).nullish(),
  activo: z.boolean().optional(),
  /** Rango calibrado numérico (EP-04 P4.2): solo con él se controla que ningún punto quede fuera. */
  rango_min: z.coerce.number().finite().nullish(),
  rango_max: z.coerce.number().finite().nullish(),
  unidad_rango: z.string().trim().max(20).nullish(),
  /** Errores del certificado del equipo auxiliar (EP-04 P3.4): se restan de la lectura. */
  correcciones: z.object({ temp: CorreccionSchema, hum: CorreccionSchema, pres: CorreccionSchema }).partial().nullish(),
  /** B-043: corrección, U y deriva de cada pieza del patrón ({"20 mg E2": {c, U, d}}); los usa el motor. */
  valores_certificado: z.record(z.string().trim().min(1).max(40), z.object({ c: z.coerce.number(), U: z.coerce.number().min(0), d: z.coerce.number().default(0) })).nullish(),
});

/**
 * Verificación pública del certificado de calibración (C7). Controlador aparte y
 * `@Public()`: quien recibe el certificado en papel no tiene usuario en el LIMS. Solo
 * devuelve lo que ya está impreso (número, fecha, proceso, estado y hash): sin cliente
 * ni resultados. El limitador global de peticiones sigue aplicando.
 */
@ApiTags("metrología")
@Controller("metrologia")
export class VerificacionMetrologiaController {
  @Get("verificar/:codigo")
  @Public()
  async verificar(@Param("codigo") codigo: string) {
    const c = String(codigo ?? "").trim().toUpperCase();
    if (!codigoVerificacionValido(c)) return { valido: false, motivo: "Código con formato no válido" };
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id, c.numero_certificado, c.estado, c.emitido_at, c.documento_html, c.certificado_hash, pr.nombre AS proceso
         FROM met_calibracion c JOIN met_proceso pr ON pr.id = c.proceso_id
        WHERE c.codigo_verificacion = $1 AND c.deleted_at IS NULL LIMIT 1`, c);
    if (!rows.length) return { valido: false, motivo: "No existe un certificado de calibración con ese código" };
    const r = rows[0];
    const integro = !!r.documento_html && createHash("sha256").update(r.documento_html, "utf8").digest("hex") === r.certificado_hash;
    const base = {
      numero: r.numero_certificado, proceso: r.proceso, estado: r.estado, hash: r.certificado_hash,
      fecha: r.emitido_at ? new Date(r.emitido_at).toLocaleDateString("es-CL", { timeZone: ZONA_CHILE }) : null,
    };
    if (r.estado === "reemplazada") {
      // F054: la cadena de reemplazos emitidos (M-3951 → M-3951-V2 → M-3952), sin borradores.
      const cadena = await prisma.$queryRawUnsafe<{ numero: string | null; estado: string | null }[]>(
        `WITH RECURSIVE sig AS (
           SELECT x.id, x.numero_certificado, x.estado, 1 AS n FROM met_calibracion x
            WHERE x.reemplaza_id = $1::uuid AND x.deleted_at IS NULL AND x.estado IN ('emitida', 'reemplazada')
           UNION ALL
           SELECT y.id, y.numero_certificado, y.estado, sig.n + 1 FROM met_calibracion y JOIN sig ON y.reemplaza_id = sig.id
            WHERE y.deleted_at IS NULL AND y.estado IN ('emitida', 'reemplazada') AND sig.n < 20)
         SELECT numero_certificado AS numero, estado FROM sig ORDER BY n`, r.id);
      return { ...base, valido: false, motivo: motivoReemplazado(cadena) };
    }
    if (r.estado !== "emitida") return { ...base, valido: false, motivo: "El certificado no está emitido" };
    // FEA (frente F4): quién lo firmó con firma electrónica avanzada y cuándo, si hay versión firmada.
    const fea = await feaPublica(prisma, "metrologia", r.id);
    return { ...base, ...fea, valido: integro, ...(integro ? {} : { motivo: "El sello de integridad del documento no coincide" }) };
  }
}

@Module({
  imports: [RbacModule, ConfiguracionModule],
  controllers: [MetrologiaController, VerificacionMetrologiaController, MetrologiaOtController, MetrologiaDocumentosController],
  providers: [MetrologiaOtService, MetrologiaDocumentosService],
})
export class MetrologiaModule {}
