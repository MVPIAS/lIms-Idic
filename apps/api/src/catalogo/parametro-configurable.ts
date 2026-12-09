/**
 * Parámetros de la entrega R1 que se editan desde «Parámetros del sistema» ·
 * reglas PURAS (sin BD), probadas en parametro-configurable.spec.ts.
 *
 * Cada parámetro tiene un TIPO y el valor se valida según él antes de guardarse
 * en `parametro_sistema` con la forma que leen sus lectores (circuito-config.ts,
 * numeracion-cotizacion.ts, recepcion.service.ts, metrologia-ot.datos.ts, metrologia/ficha.reglas.ts,
 * equipo-captura.ts, veredicto.ts (criterioIndeterminado), alcance-resultado.ts
 * (configSegregacion), ot-desde-proceso.service.ts (plazo de la internación) y la
 * función fn_encuesta_al_cerrar_ot). Igual que los
 * porcentajes de la tasa (parametro-porcentaje.ts): todo cambio exige motivo y
 * queda en `parametro_sistema_historial` (quién, cuándo, antes, después y por qué).
 *
 * Tipos:
 *   entero      número entero entre `min` y `max` (dígitos, meses, inicio…)
 *   porcentaje  0–100 con coma decimal (se guarda con punto)
 *   sino        Sí / No (se guarda «si» / «no»)
 *   opcion      una de `opciones`
 *   multiple    varias de `opciones` (se guarda separadas por coma)
 *   formato     plantilla de número con {AAAA} y {N}
 *   obligatorio Sí / No guardado en la columna `activo` (producto obligatorio por laboratorio)
 *   campo       definición JSON de un campo propio de la recepción
 *               {tipo, obligatorio, opciones, ayuda} + `activo`
 *   variante    formulario de captura especializado de un método o laboratorio
 *               (valor = variante; `activo` = si rige) — frente r2a
 *   tabla       filas JSON con columnas tipadas (tabla de amenazas del LRB,
 *               HCP por tipo de vehículo, planes n, c, m, M, rangos sensoriales)
 *   campo_prep  campo de la preparación de muestras de un laboratorio
 *               {tipo, obligatorio, bloquea, unidad, opciones, ayuda} + `activo`
 *   texto       texto libre de hasta `largo` caracteres; `rut` = RUT chileno con
 *               dígito verificador; `requerido` = no se deja vacío (emisor de la
 *               factura, frente nuevo-f2)
 */
import { formatearNumeroCotizacion, configNumeracion } from "../cotizacion/numeracion-cotizacion";
import { CLASES_CUSTODIA, TIPOS_CAMPO, leerCampo, type TipoCampo } from "../recepcion/reglas-recepcion";
import { leerPorcentaje, valorGuardado } from "./parametro-porcentaje";
import { AQLS, ETIQUETA_NIVEL, NIVELES, textoAql } from "../muestreo/nch44";
import { DIFUSION_TASA } from "../common/parametros-r4d";
import { OPCIONES_VARIANTE, esVariante } from "../formularios/variantes";
// NCh 44 de los formularios especializados (frente r2a): AQL como texto con coma.
import { jsonCampoPrep, normalizarCampoPrep } from "../formularios/preparacion";
import { OPCIONES_MENU_OCULTO } from "../rbac/menu-oculto";
import { CATEGORIA_FEA, TIPOS_FEA, codigoParametroFea } from "../fea/fea.reglas";
import { validaRut } from "../common/rut.validator";

/** Columnas de AQL de la tabla 2-A como opciones (se guarda con punto, se muestra con coma). */
const OPCIONES_AQL: Opcion[] = AQLS.map((a) => ({ valor: String(a), etiqueta: String(a).replace(".", ",") }));
/*
 * Las dos familias de parámetros AQL («Muestreo del lote» e «Inspección por
 * atributos») toman sus opciones de la MISMA tabla (`muestreo/nch44.ts`). Se
 * guardan con la escritura que ya tenían («2.5» en el muestreo, «2,5» en la
 * inspección) para no cambiar lo configurado ni lo que leen sus pantallas.
 */
const AQLS_FORM: string[] = AQLS.map(textoAql);
const NIVELES_FORM = NIVELES;

export type TipoValor = "entero" | "porcentaje" | "sino" | "opcion" | "multiple" | "formato" | "obligatorio" | "campo" | "variante" | "tabla" | "campo_prep" | "texto";

/** Columna de un parámetro de tipo «tabla» (tabla de amenazas, HCP, planes RSA…). */
export interface ColumnaTabla {
  clave: string;
  etiqueta: string;
  tipo: "texto" | "numero" | "entero" | "opcion" | "sino";
  opciones?: Opcion[];
  obligatoria?: boolean;
  min?: number;
  max?: number;
  /** Largo máximo del texto. */
  largo?: number;
}

export type AltaPatron = "laboratorio" | "campo" | "metodo" | "plantilla";

export interface Opcion {
  valor: string;
  etiqueta: string;
}

export interface DefValor {
  tipo: TipoValor;
  /** Nombre que se muestra (la etiqueta de la fila puede traer pistas técnicas). */
  nombre: string;
  ayuda?: string;
  min?: number;
  max?: number;
  /** Unidad del número («meses», «dígitos»). */
  unidad?: string;
  opciones?: Opcion[];
  /** Valor que rige si la fila falta o no se entiende (lo que hacen los lectores). */
  porDefecto?: string;
  /**
   * Opciones que se leen de la base al servir la pantalla y al validar (no fijas):
   * «laboratorios» = las unidades que reciben muestras (código · nombre).
   */
  opcionesDe?: "laboratorios";
  /** Tipo «tabla»: columnas y máximo de filas. */
  columnas?: ColumnaTabla[];
  maxFilas?: number;
  /** Tipo «texto»: largo máximo, si no puede quedar vacío y si es un RUT. */
  largo?: number;
  requerido?: boolean;
  rut?: boolean;
}

export interface GrupoConfig {
  categoria: string;
  titulo: string;
  /** Dónde surte efecto (pantalla o paso). */
  donde: string;
  /** Pregunta abierta al IDIC, si la hay. */
  porConfirmar?: string;
  /** Códigos fijos. */
  codigos?: Record<string, DefValor>;
  /** Cualquier código de la categoría (uno por laboratorio o por campo), con alta desde la pantalla. */
  patron?: DefValor & { alta: AltaPatron };
}

const SI_NO: Opcion[] = [
  { valor: "si", etiqueta: "Sí" },
  { valor: "no", etiqueta: "No" },
];

/** Orígenes de OT (reglas-ot.ts ORIGENES_OT + los de BPCH). */
export const ORIGENES_OT_ENCUESTA: Opcion[] = [
  { valor: "COTIZACION", etiqueta: "Cotización" },
  { valor: "DISPOSICION", etiqueta: "Disposición del Director (por su intermedio, el Jefe del Departamento productivo)" },
  { valor: "INTERLABORATORIO", etiqueta: "Interlaboratorio" },
  { valor: "OT_INTERNA", etiqueta: "OT interna" },
  { valor: "INTERNACION", etiqueta: "Internación (BPCH)" },
  { valor: "REINSPECCION", etiqueta: "Reinspección (BPCH)" },
  { valor: "PRODUCCION_NACIONAL", etiqueta: "Producción Nacional (BPCH)" },
  { valor: "PROTOTIPO", etiqueta: "Prototipo (BPCH)" },
  { valor: "REQUERIMIENTO_BPCH", etiqueta: "Requerimiento (BPCH, sin cotización)" },
];

const TIPO_CAMPO_ETIQUETA: Record<TipoCampo, string> = {
  texto: "Texto",
  numero: "Número",
  entero: "Número entero",
  fecha: "Fecha",
  lista: "Lista de opciones",
  casilla: "Casilla (sí / no)",
};
export const OPCIONES_TIPO_CAMPO: Opcion[] = TIPOS_CAMPO.map((t) => ({ valor: t, etiqueta: TIPO_CAMPO_ETIQUETA[t] }));

/** Métodos del catálogo de la D11 (DTCG-PG03) que puede cargar cada camino del arma. */
export const METODOS_D11: Opcion[] = [
  { valor: "1292", etiqueta: "1292 · Clasificación de armas (IT05)" },
  { valor: "1291", etiqueta: "1291 · Reconocimiento de cuño (IT01)" },
  { valor: "1213", etiqueta: "1213 · Inspección ocular antes y después del disparo (IT02)" },
  { valor: "1202", etiqueta: "1202 · Tensión del disparador (IT03)" },
  { valor: "1203", etiqueta: "1203 · Prueba de funcionamiento (IT04)" },
  { valor: "3500", etiqueta: "3500 · Evidencia balística · IBIS (IT12)" },
  { valor: "2755", etiqueta: "2755 · Acuñación de armas (IT08)" },
  { valor: "3454", etiqueta: "3454 · Remarca de armas (IT09)" },
  { valor: "2322", etiqueta: "2322 · Inspección ocular de accesorios (IT10)" },
  { valor: "3706", etiqueta: "3706 · Inspección ocular de máquinas recargadoras (IT12)" },
  { valor: "3455", etiqueta: "3455 · Emisión de certificado (IT11)" },
];

/** Registro de los parámetros R1 editables, en el orden de la pantalla. */
export const GRUPOS_CONFIG: GrupoConfig[] = [
  {
    categoria: "numeracion_cotizacion",
    titulo: "Numeración de la cotización",
    donde: "Comercial › Cotizaciones: el número se asigna al crear la cotización. Las ya numeradas no cambian.",
    porConfirmar: "Formato confirmado por el IDIC (17-11-2026, COM-11): año vigente + correlativo que reinicia cada año.",
    codigos: {
      formato: {
        tipo: "formato",
        nombre: "Formato del número",
        ayuda: "{AAAA} = año de emisión, {N} = correlativo. Ejemplo: {AAAA}-{N} → 2026-14324.",
        porDefecto: "{AAAA}-{N}",
      },
      digitos: { tipo: "entero", nombre: "Dígitos mínimos del correlativo", min: 1, max: 10, unidad: "dígitos", ayuda: "Se rellena con ceros a la izquierda.", porDefecto: "5" },
      reinicio: {
        tipo: "opcion",
        nombre: "Reinicio del correlativo",
        opciones: [
          { valor: "global", etiqueta: "Nunca (correlativo continuo)" },
          { valor: "anual", etiqueta: "Cada año vuelve a 1" },
        ],
        // COM-11 (IDIC, 17-11-2026): «Año vigente + correlativo (reinicia todos los años)».
        porDefecto: "anual",
      },
      inicio: {
        tipo: "entero",
        nombre: "Último número ya usado",
        min: 0,
        max: 999_999_999,
        ayuda: "El siguiente número será este + 1 (sirve para continuar la numeración del Sistema Comercial). Bajarlo no reutiliza números ya emitidos. Con reinicio anual solo rige en el «Año del último número usado».",
        porDefecto: "0",
      },
      inicio_anio: {
        tipo: "entero",
        nombre: "Año del último número usado",
        min: 0,
        max: 2100,
        unidad: "año",
        ayuda: "Solo con reinicio anual: el «Último número ya usado» rige únicamente en este año; los demás años empiezan en 1. 0 = el año en curso (se fija solo al numerar la primera cotización).",
        porDefecto: "0",
      },
    },
  },
  {
    // Quinto envío IDIC (lote 3): código del proyecto de cliente (proyecto/numeracion-proyecto.ts).
    categoria: "numeracion_proyecto",
    titulo: "Numeración de proyectos",
    donde: "Comercial › Proyectos: el código se asigna al crear el proyecto. Los ya numerados no cambian.",
    porConfirmar: "Valores provisionales (correo del IDIC del 20-11-2026: «PROY/correlativo/año»): cantidad de dígitos y si el correlativo reinicia cada año.",
    codigos: {
      formato: {
        tipo: "formato",
        nombre: "Formato del código de proyecto",
        ayuda: "{N} = correlativo, {AAAA} = año de creación. Ejemplo: PROY/{N}/{AAAA} → PROY/001/2026.",
        porDefecto: "PROY/{N}/{AAAA}",
      },
      digitos: { tipo: "entero", nombre: "Dígitos mínimos del correlativo del proyecto", min: 1, max: 10, unidad: "dígitos", ayuda: "Se rellena con ceros a la izquierda (3 → 001).", porDefecto: "3" },
      reinicio: {
        tipo: "opcion",
        nombre: "Reinicio del correlativo del proyecto",
        opciones: [
          { valor: "global", etiqueta: "Nunca (correlativo continuo)" },
          { valor: "anual", etiqueta: "Cada año vuelve a 1" },
        ],
        porDefecto: "anual",
      },
    },
  },
  {
    categoria: "circuito_cotizacion",
    titulo: "Circuito de la cotización",
    donde: "Comercial › Cotización: costeo con el laboratorio, V°B°, firma del Jefe DCO y registro de la aceptación.",
    porConfirmar: "Niveles de V°B° y si la firma y la consulta al laboratorio son obligatorias (EP-00 §10 P2); qué precio de la lista toma un cliente Ejército (EP-00 §10 P1). La fórmula CI 20 % · recargo 30 % · IVA 19 % viene de la lista oficial 2026.",
    codigos: {
      vb_niveles: {
        tipo: "opcion",
        nombre: "V°B° que exige la respuesta del laboratorio",
        opciones: [
          { valor: "lab_depto", etiqueta: "Laboratorio y departamento" },
          { valor: "lab", etiqueta: "Solo el laboratorio" },
          { valor: "ninguno", etiqueta: "Ninguno" },
        ],
        // COM-09 (IDIC 17-11-2026): V°B° del Jefe de Laboratorio.
        porDefecto: "lab",
      },
      exigir_consulta_laboratorio: {
        tipo: "sino",
        nombre: "Exigir al menos una consulta al laboratorio antes de firmar",
        opciones: SI_NO,
        // COM-09: el V°B° del laboratorio es requisito para emitir; el analista estima.
        porDefecto: "si",
      },
      exigir_firma_para_aceptar: {
        tipo: "sino",
        nombre: "Exigir la firma del Jefe DCO antes de registrar la aceptación",
        opciones: SI_NO,
        ayuda: "Con «No», la cotización se puede aceptar sin firmar.",
        porDefecto: "si",
      },
      cfa_pct: {
        tipo: "porcentaje",
        nombre: "Costo indirecto (CI) sobre el costo directo",
        min: 0,
        max: 100,
        ayuda: "FORM05 y lista de precios: CT = CD + CI. Lista oficial IDIC 2026: 20 %.",
        porDefecto: "20",
      },
      margen_particular_pct: {
        tipo: "porcentaje",
        nombre: "Recargo del precio particular sobre el costo total",
        min: 0,
        max: 100,
        ayuda: "Neto (precio particular sin IVA) = CT + recargo. Lista oficial IDIC 2026: 30 %.",
        porDefecto: "30",
      },
      iva_pct: { tipo: "porcentaje", nombre: "IVA sobre el neto", min: 0, max: 100, ayuda: "Precio particular con IVA = neto + IVA.", porDefecto: "19" },
      precio_ejercito: {
        tipo: "opcion",
        nombre: "Precio de la lista que toma un cliente Ejército",
        opciones: [
          { valor: "ficha", etiqueta: "No usa la lista: ficha de costos del catálogo" },
          { valor: "costo_directo", etiqueta: "Costo directo de la lista vigente (política de precios DCO-PG01-P05-IT05)" },
          { valor: "costo_total", etiqueta: "Costo total (CD + CI) de la lista vigente" },
          { valor: "neto", etiqueta: "Neto de la lista vigente (igual que un particular)" },
        ],
        ayuda: "Un cliente particular toma siempre el neto de la lista de precios vigente. La política de precios (DCO-PG01-P05-IT05) fija para el Ejército y las FF.AA. el costo directo, sin las horas hombre militares; en el formulario de costeo esas horas no se suman al precio Ejército.",
        // COM-36 (IDIC 17-11-2026): costo directo para todas las FF.AA. y de Orden.
        porDefecto: "costo_directo",
      },
      tipos_precio_institucional: {
        tipo: "multiple",
        nombre: "Tipos de cliente con precio institucional",
        opciones: [
          { valor: "ley_17798", etiqueta: "Ley 17.798" },
          { valor: "ejercito", etiqueta: "Ejército" },
          { valor: "carabineros", etiqueta: "Carabineros" },
          { valor: "fuerza_aerea", etiqueta: "Fuerza Aérea" },
          { valor: "armada", etiqueta: "Armada" },
          { valor: "pdi", etiqueta: "PDI" },
          { valor: "gendarmeria", etiqueta: "Gendarmería" },
          { valor: "dgmn", etiqueta: "DGMN" },
          { valor: "particulares", etiqueta: "Particulares" },
          { valor: "prov_ejercito", etiqueta: "Particular proveedor Ejército" },
          { valor: "prov_carabineros", etiqueta: "Particular proveedor Carabineros" },
          { valor: "prov_fuerza_aerea", etiqueta: "Particular proveedor Fuerza Aérea" },
          { valor: "prov_armada", etiqueta: "Particular proveedor Armada" },
          { valor: "interlaboratorio", etiqueta: "Interlaboratorio" },
          { valor: "interno", etiqueta: "Interno" },
        ],
        ayuda:
          "El tipo de cliente se elige en cada cotización. Los tipos marcados toman el precio del parámetro anterior (costo directo) en vez del neto particular; la validez se configura aparte. Los tipos cuya regla es «Ejército» lo toman siempre.",
        // Checklist Comercial SVT 30 (IDIC 24-11-2026).
        porDefecto: "ejercito,carabineros,fuerza_aerea,armada,pdi,gendarmeria",
      },
    },
  },
  {
    // Cuarto envío del IDIC (18-11-2026): pie de la cotización particular del sistema comercial.
    categoria: "cotizacion_documento",
    titulo: "Documento de la cotización",
    donde:
      "Pie del documento de la cotización (vista previa, PDF y envío al cliente), en la plantilla «Cotización» (variables {{idic.horario_atencion}} e {{idic.telefono_reclamos}}). Si un texto queda vacío, su línea no se imprime.",
    porConfirmar: "Horario de atención a clientes y teléfono de reclamos y sugerencias vigentes del Departamento Comercial.",
    codigos: {
      horario_atencion: {
        tipo: "texto",
        nombre: "Horario de atención a clientes",
        largo: 200,
        ayuda: "Se imprime como «Horario de atención a clientes: …». Ej.: «Lunes a jueves de 09:00 a 13:00 y de 14:30 a 16:30 h; viernes de 09:00 a 13:00 h».",
      },
      telefono_reclamos: {
        tipo: "texto",
        nombre: "Teléfono de reclamos y sugerencias",
        largo: 120,
        ayuda: "Se imprime como «Reclamos y sugerencias: …». Puede llevar más de un número.",
      },
    },
  },
  {
    categoria: "encuesta",
    titulo: "Encuestas de satisfacción",
    donde: "Al cerrar o finalizar una OT nace su encuesta pendiente (Comercial › Encuestas), salvo para estos orígenes.",
    codigos: {
      excluir_origenes: {
        tipo: "multiple",
        nombre: "Orígenes de OT que NO generan encuesta",
        opciones: ORIGENES_OT_ENCUESTA,
        ayuda: "Marque los orígenes sin cliente externo. Sin ninguno marcado, toda OT cerrada genera encuesta.",
        porDefecto: "OT_INTERNA,INTERLABORATORIO",
      },
    },
  },
  {
    categoria: "metrologia",
    titulo: "Metrología · cierre de la OT de calibración",
    donde: "OT de Metrología › Cerrar OT y la lista «OT por cerrar».",
    codigos: {
      cierre_exige_devolucion: {
        tipo: "sino",
        nombre: "El cierre exige registrar la devolución de cada instrumento",
        opciones: SI_NO,
        porDefecto: "si",
      },
    },
  },
  {
    categoria: "metrologia_ficha",
    titulo: "Metrología · ficha de calibración y certificado",
    donde:
      "Metrología › Ficha de calibración (error normalizado, patrones), emisión y entrega del certificado; OT de calibración › Cerrar técnicamente.",
    porConfirmar: "Criterio de Eₙ, aviso al solicitante, equipo del laboratorio dueño e informe técnico o servicio externo del no calibrable (EP-04 §10 P5, P6, P9 y P13).",
    codigos: {
      criterio_en: {
        tipo: "opcion",
        nombre: "Criterio del error normalizado (informativo)",
        opciones: [
          { valor: "<=1", etiqueta: "Eₙ ≤ 1 (como P-808 y L-4359)" },
          { valor: "<1", etiqueta: "Eₙ < 1 (como M-3889)" },
        ],
        porDefecto: "<=1",
      },
      patron_fuera_rango: {
        tipo: "opcion",
        nombre: "Punto medido con un patrón fuera de su rango calibrado",
        opciones: [
          { valor: "bloquear", etiqueta: "Bloquear el guardado (no se acepta extrapolar, R15 P6)" },
          { valor: "avisar", etiqueta: "Solo avisar" },
        ],
        ayuda: "Solo se controla con los patrones que tienen su rango numérico en el maestro.",
        porDefecto: "bloquear",
      },
      notificar_emision: {
        tipo: "sino",
        nombre: "Al emitir, enviar el certificado por correo al contacto de la OT",
        opciones: SI_NO,
        ayuda: "En OT interna, al jefe del laboratorio dueño. Si el correo no sale, la emisión no se detiene y queda en la bitácora de Mensajería.",
        porDefecto: "si",
      },
      actualizar_equipo: {
        tipo: "opcion",
        nombre: "Actualizar el equipo del laboratorio dueño (OT interna)",
        opciones: [
          { valor: "emitir", etiqueta: "Al emitir el certificado" },
          { valor: "entregar", etiqueta: "Al registrar la entrega del certificado" },
          { valor: "no", etiqueta: "No actualizar (lo hace el laboratorio dueño)" },
        ],
        porDefecto: "emitir",
      },
      no_apto_exige_documento: {
        tipo: "sino",
        nombre: "El cierre de la OT (técnico y final) exige el informe técnico emitido o el servicio externo validado del ítem no calibrable",
        opciones: SI_NO,
        porDefecto: "no",
      },
    },
  },
  {
    categoria: "recepcion_producto_obligatorio",
    titulo: "Recepción · producto obligatorio por laboratorio",
    donde: "OT › Muestras › Recepción: el laboratorio marcado no puede dar la muestra por recibida sin elegir el producto (matriz).",
    patron: {
      tipo: "obligatorio",
      nombre: "Producto obligatorio al recepcionar",
      opciones: SI_NO,
      alta: "laboratorio",
      porDefecto: "no",
    },
  },
  {
    categoria: "numeracion_muestra",
    titulo: "Recepción · Nº de muestra interno",
    donde: "OT › Muestras › «Asignar número».",
    codigos: {
      inicio: {
        tipo: "entero",
        nombre: "Primer Nº de muestra interno",
        min: 1,
        max: 999_999_999,
        ayuda: "Si se continúa la numeración del LIMS antiguo, ponga aquí el siguiente número. No reutiliza números ya asignados.",
        porDefecto: "1",
      },
    },
  },
  {
    categoria: "retencion_muestra",
    titulo: "Recepción · plazos de retención",
    donde: "Muestras › Custodia: antes de cumplirse el plazo no se puede registrar la destrucción. Vale para las muestras que se reciban desde el cambio.",
    codigos: {
      testigo: { tipo: "entero", nombre: "Muestra testigo · tiempo en bodega antes de destruirla", min: 1, max: 600, unidad: "meses", porDefecto: "1" },
      contramuestra: { tipo: "entero", nombre: "Contramuestra · tiempo de retención", min: 1, max: 600, unidad: "meses", porDefecto: "12" },
    },
  },
  {
    categoria: "recepcion_destino_no_usado",
    titulo: "Recepción · destinos de la muestra que no usa el laboratorio",
    donde: "OT › Muestras › Recepción: el destino marcado no se ofrece ni se acepta en la recepción de ese laboratorio (p. ej. la Sección Alimentos no usa contramuestras).",
    patron: {
      tipo: "multiple",
      nombre: "Destinos que no usa",
      opciones: [
        { valor: "TESTIGO", etiqueta: "Testigo" },
        { valor: "CUSTODIA", etiqueta: "En custodia" },
        { valor: "CONTRAMUESTRA", etiqueta: "Contramuestra" },
      ],
      alta: "laboratorio",
      ayuda: "«Análisis» siempre se ofrece. Sin ninguno marcado, el laboratorio puede usar todos los destinos.",
      porDefecto: "",
    },
  },
  {
    categoria: "recepcion_campo",
    titulo: "Recepción · campos propios de cada laboratorio",
    donde: "OT › Muestras › Recepción: campos adicionales que pide cada laboratorio (lote, fabricante, verificaciones…).",
    patron: { tipo: "campo", nombre: "Campo de recepción", alta: "campo" },
  },
  {
    categoria: "captura_equipo",
    titulo: "Captura · equipo usado",
    donde: "Captura y revisión por OT: cuándo es obligatorio indicar el equipo (contrato §4.4.2).",
    codigos: {
      obligatorio: {
        tipo: "opcion",
        nombre: "Equipo obligatorio al capturar",
        opciones: [
          { valor: "metodo", etiqueta: "Solo en los métodos marcados «exige equipo»" },
          { valor: "numerico", etiqueta: "En todo ensayo numérico y en los métodos marcados" },
          { valor: "siempre", etiqueta: "En todo ensayo" },
        ],
        porDefecto: "metodo",
      },
    },
  },
  // --- Reglas del recorrido MP-02 / MP-06 (frente r1g), editables desde r1h ---
  {
    categoria: "captura_ld",
    titulo: "Captura · resultado bajo el límite de detección («< LD»)",
    donde:
      "Captura y revisión por OT: veredicto de un «< 10» que no se puede decidir contra el requisito (p. ej. «< 10» frente a Máx 5). Vale para lo que se capture desde el cambio.",
    porConfirmar: "Criterio cuando el límite es menor que el LD (EP-02 §10.2).",
    codigos: {
      indeterminado: {
        tipo: "opcion",
        nombre: "Veredicto de un «< LD» que no se puede decidir",
        opciones: [
          { valor: "pendiente", etiqueta: "Pendiente: lo decide el revisor (bloquea la aprobación hasta entonces)" },
          { valor: "no_cumple", etiqueta: "No cumple" },
          { valor: "cumple", etiqueta: "Cumple" },
        ],
        porDefecto: "pendiente",
      },
    },
  },
  // --- Dictamen «advertencia» y re-análisis automático (bloque A, contrato §4.2.6 / §4.3.9) ---
  {
    categoria: "resultados",
    titulo: "Captura · advertencia y re-análisis automático",
    donde:
      "Captura por OT: un resultado que cumple pero queda cerca de un límite se marca «advertencia»; un No cumple (y, si se elige, una advertencia) abre un re-análisis que impide revisar y aprobar hasta repetir la determinación o descartarlo: bandeja en Laboratorio › «Calidad: re-análisis, ISO 17025, POE y alícuotas» › pestaña «Re-análisis». El margen de cada método se ajusta en la pestaña «Método: POE, advertencia y consumibles» de esa misma pantalla.",
    porConfirmar: "Margen de advertencia por laboratorio y si el No cumple se re-analiza siempre (EP-02).",
    codigos: {
      advertencia_margen_pct: { tipo: "porcentaje", nombre: "Margen de advertencia (% del intervalo Mín–Máx o del límite único)", min: 0, max: 50, ayuda: "0 = sin advertencias.", porDefecto: "10" },
      reanalisis_automatico: {
        tipo: "opcion",
        nombre: "Re-análisis automático al capturar",
        opciones: [
          { valor: "no", etiqueta: "No: el revisor lo pide si hace falta" },
          { valor: "no_cumple", etiqueta: "Cuando el resultado No cumple (una vez por ensayo)" },
          { valor: "no_cumple_y_advertencia", etiqueta: "Cuando No cumple o queda en advertencia (una vez por ensayo)" },
        ],
        porDefecto: "no_cumple",
      },
      advertencia_correo: { tipo: "sino", nombre: "Avisar por correo al laboratorio las advertencias y los re-análisis", opciones: SI_NO, porDefecto: "si" },
    },
  },
  // --- Descuento automático de consumibles (bloque A, contrato §4.4.5) ---
  {
    categoria: "consumibles",
    titulo: "Captura · descuento automático de consumibles",
    donde:
      "Captura por OT: la primera captura de un ensayo (y la repetición de un re-análisis) descuenta del stock, por FIFO de caducidad, lo que su método consume por determinación (Laboratorio › «Calidad: re-análisis, ISO 17025, POE y alícuotas» › pestaña «Método: POE, advertencia y consumibles» › «Consumibles por determinación»). Queda en el kardex como consumo automático.",
    porConfirmar: "Consumo de reactivos por determinación de cada método (lo informa cada laboratorio).",
    codigos: {
      descuento_automatico: { tipo: "sino", nombre: "Descontar el consumo del método al capturar", opciones: SI_NO, porDefecto: "si" },
      sin_stock: {
        tipo: "opcion",
        nombre: "Si no hay stock vigente suficiente",
        opciones: [
          { valor: "avisar", etiqueta: "Avisar: se captura y la respuesta indica el faltante" },
          { valor: "impedir", etiqueta: "Impedir la captura hasta registrar la entrada del lote" },
        ],
        porDefecto: "avisar",
      },
      // S4 · bodegas (R1, R5): de qué bodega sale el consumo de un ensayo.
      bodega_consumo: {
        tipo: "opcion",
        nombre: "Bodega de la que se descuenta el consumo de un ensayo",
        opciones: [
          { valor: "laboratorio_primero", etiqueta: "Primero la sub-bodega del laboratorio y luego la bodega central" },
          { valor: "solo_laboratorio", etiqueta: "Solo la sub-bodega del laboratorio" },
          { valor: "todas", etiqueta: "Cualquier bodega (sin preferencia)" },
        ],
        porDefecto: "laboratorio_primero",
      },
    },
  },
  // --- Semáforo del costo real de la OT (frente S4 · reuniones R2, R9 y R10) ---
  {
    categoria: "costo_real",
    titulo: "Costo real de la OT · semáforo de lo cotizado frente a lo real",
    donde:
      "OT › Costos reales (planilla de cada laboratorio y total de la OT) y Zona de informes › «Costo cotizado frente a costo real por OT»: verde bajo el umbral amarillo, amarillo entre ambos y rojo desde el umbral rojo.",
    porConfirmar: "Umbrales del semáforo (los valores 10 % y 20 % son de ejemplo): los fija SPC.",
    codigos: {
      semaforo_amarillo_pct: { tipo: "porcentaje", nombre: "Amarillo desde esta desviación del costo real sobre el estimado", unidad: "%", porDefecto: "10" },
      semaforo_rojo_pct: { tipo: "porcentaje", nombre: "Rojo desde esta desviación del costo real sobre el estimado", unidad: "%", porDefecto: "20" },
    },
  },
  // --- Reglas de aceptación del método en la captura (frente ALI-D4) ---
  {
    categoria: "captura_reglas",
    titulo: "Captura · reglas de aceptación del método",
    donde:
      "Captura por OT: qué pasa al guardar si no se cumple una regla de aceptación del método (p. ej. diferencia entre duplicados de proteína ≤ 0,38 %, peso constante de la materia grasa ≤ 0,001 g).",
    porConfirmar: "Si el LIMS debe impedir guardar o solo avisar (EP-02 §10, pregunta 21; carta SAL-17).",
    codigos: {
      modo: {
        tipo: "opcion",
        nombre: "Regla de aceptación no cumplida",
        opciones: [
          { valor: "avisar", etiqueta: "Avisar antes de guardar: el analista confirma y los avisos quedan en el resultado" },
          { valor: "impedir", etiqueta: "Impedir guardar: hay que repetir la determinación" },
        ],
        porDefecto: "avisar",
      },
    },
  },
  // --- QC obligatorio en la ejecución del análisis (contrato §4.2.4 / §4.3.8; qc/qc-ejecucion.ts) ---
  {
    categoria: "qc",
    titulo: "Control de calidad · qué bloquea el QC exigido por el método",
    donde:
      "Captura y revisión por OT y Emitir informe: un método marcado «QC requerido» necesita su control de calidad aprobado en la OT (menú Control de calidad (QC)).",
    codigos: {
      bloqueo: {
        tipo: "opcion",
        nombre: "Sin el QC exigido aprobado",
        opciones: [
          { valor: "ejecucion", etiqueta: "Bloquear la captura y la aprobación de resultados del método (y la emisión del informe)" },
          { valor: "informe", etiqueta: "Bloquear solo la emisión del informe" },
        ],
        porDefecto: "ejecucion",
      },
    },
  },
  // --- Control de versiones de los métodos (contrato §4.3.3; catalogo/metodo-version.ts) ---
  {
    categoria: "metodo_version",
    titulo: "Métodos · motivo del cambio",
    donde:
      "Tablas maestras › Métodos y «Tipos y criterios…» del QC: cada cambio de un método crea una revisión numerada en su «Historial de versiones».",
    codigos: {
      motivo: {
        tipo: "opcion",
        nombre: "Motivo al modificar un método",
        opciones: [
          { valor: "obligatorio", etiqueta: "Obligatorio (mínimo 5 caracteres)" },
          { valor: "opcional", etiqueta: "Opcional" },
        ],
        porDefecto: "obligatorio",
      },
    },
  },
  {
    categoria: "segregacion_resultado",
    titulo: "Revisión y aprobación de resultados",
    donde: "Captura y revisión por OT: quien revisó un resultado no lo aprueba (también en «Aprobar todo lo revisado»).",
    porConfirmar: "Laboratorios de dos personas donde la misma persona revisa y aprueba (no hay casos documentados para resultados).",
    codigos: {
      revisor_aprobador: {
        tipo: "opcion",
        nombre: "Revisión y aprobación de un resultado",
        opciones: [
          { valor: "distintas", etiqueta: "Por personas distintas" },
          { valor: "misma_persona", etiqueta: "La misma persona puede revisar y aprobar" },
        ],
        porDefecto: "distintas",
      },
      excepciones: {
        tipo: "multiple",
        nombre: "Laboratorios donde la misma persona puede revisar y aprobar",
        opcionesDe: "laboratorios",
        ayuda: "Solo cuenta con «Por personas distintas». Ninguno marcado = la regla vale en todos los laboratorios.",
        porDefecto: "",
      },
      revision: {
        tipo: "opcion",
        nombre: "Revisión previa a la aprobación",
        opciones: [
          { valor: "obligatoria", etiqueta: "Obligatoria: capturar → revisar → aprobar" },
          { valor: "opcional", etiqueta: "Opcional: la jefatura aprueba directo lo capturado" },
        ],
        ayuda:
          "Sesiones de oct-nov 2026: la mayoría de los laboratorios no tiene revisor; el jefe aprueba. Quien captura nunca aprueba su propio resultado.",
        porDefecto: "obligatoria",
      },
      sin_revision_labs: {
        tipo: "multiple",
        nombre: "Laboratorios que aprueban sin revisión",
        opcionesDe: "laboratorios",
        ayuda: "Solo cuenta con «Opcional». Ninguno marcado = todos los laboratorios aprueban sin revisión.",
        porDefecto: "",
      },
    },
  },
  {
    categoria: "ot_plazo",
    titulo: "Plazo de la OT (fecha de compromiso al nacer)",
    donde:
      "Toda OT nace con fecha de compromiso = hoy en Chile + el plazo (en días hábiles, sin los feriados, salvo que se cambie abajo): el del laboratorio responsable (tabla siguiente), si no el de su origen y si no el plazo por defecto. La OT de una cotización usa el plazo de la cotización (si no lo trae, Comercial lo fija desde «OT sin plazo»). Las OT ya generadas no cambian; la jefatura puede fijar otra fecha.",
    porConfirmar: "Plazo estándar de la OT por origen y laboratorio (carta de consultas MET-09; EP-06 para la internación).",
    codigos: {
      tipo_dias: {
        tipo: "opcion",
        nombre: "Cómo se cuentan los plazos por defecto (los de esta tabla y los del laboratorio)",
        opciones: [
          { valor: "habil", etiqueta: "Días hábiles: lunes a viernes, sin los feriados de esta página" },
          { valor: "corrido", etiqueta: "Días corridos" },
        ],
        ayuda: "El plazo de la cotización va siempre en días hábiles. Las OT ya creadas conservan su fecha.",
        porDefecto: "habil",
      },
      defecto_dias: { tipo: "entero", nombre: "Plazo por defecto (OT directa, institucional y el resto)", min: 1, max: 365, unidad: "días", porDefecto: "10" },
      internacion_dias: {
        tipo: "entero",
        nombre: "Plazo de la OT de internación",
        min: 1,
        max: 365,
        unidad: "días",
        porDefecto: "10",
      },
      produccion_nacional_dias: { tipo: "entero", nombre: "Plazo de la OT de Producción Nacional", min: 1, max: 365, unidad: "días", porDefecto: "10" },
      prototipo_dias: { tipo: "entero", nombre: "Plazo de la OT de prototipo", min: 1, max: 365, unidad: "días", porDefecto: "10" },
      reinspeccion_dias: { tipo: "entero", nombre: "Plazo de la OT de reinspección", min: 1, max: 365, unidad: "días", porDefecto: "10" },
    },
  },
  {
    categoria: "ot_plazo_laboratorio",
    titulo: "Plazo de la OT por laboratorio",
    donde: "Manda sobre el plazo del origen y el por defecto para las OT de ese laboratorio responsable.",
    porConfirmar: "Plazo estándar por laboratorio (MET-09).",
    patron: { tipo: "entero", nombre: "Plazo de la OT del laboratorio", min: 1, max: 365, unidad: "días", alta: "laboratorio", porDefecto: "10" },
  },
  // --- Cierre de la OT (lote 4 del quinto envío, 21-11-2026) ---
  {
    categoria: "ot_cierre",
    titulo: "Cierre de la OT",
    donde:
      "OT › Informe y cierre: «Cerrar por incumplimiento» (los ensayos pendientes quedan «No ejecutado» con motivo y no se cobran), planilla de costos cerrada para cerrar, los tres cierres con fecha real (analista, jefe de laboratorio y jefe de departamento) y el aviso de OT terminada sin cerrar (Mi bandeja).",
    porConfirmar:
      "Valores provisionales: laboratorios con cierre por incumplimiento (BPCH, §2 del análisis del 21-11), laboratorios que exigen la planilla de costos cerrada (LQC) y si el cierre final exige los tres cierres (COORD-02). Plazo de cierre: 10 días de IDIC-PG03, contados como hábiles (lunes a viernes, sin feriados).",
    codigos: {
      incumplimiento_labs: {
        tipo: "texto",
        nombre: "Laboratorios con «Cerrar por incumplimiento» (códigos separados por coma; TODOS = todos)",
        largo: 400,
        ayuda: "Código de la unidad responsable de la OT (BPCH, SCC, sucursales…). La autoriza el Jefe de Laboratorio (permiso ot.cerrar_incumplimiento).",
        porDefecto: "BPCH,SCC,SSTGO,SANTOF,SSEREN,SCALAM,SCOPIAP,SIQUIQU",
      },
      planilla_costos_labs: {
        tipo: "multiple",
        nombre: "Laboratorios cuyo cierre exige la planilla de costos reales cerrada",
        opcionesDe: "laboratorios",
        ayuda: "La planilla del laboratorio responsable de la OT («Resultados» › «Planilla de costos reales» de la OT).",
        porDefecto: "LQC",
      },
      exige_tres_cierres: {
        tipo: "sino",
        nombre: "El cierre final exige los cierres del analista, del jefe de laboratorio y del jefe de departamento",
        opciones: SI_NO,
        porDefecto: "no",
      },
      dias_cierre: {
        tipo: "entero",
        nombre: "Plazo para cerrar la OT terminada (aviso en Mi bandeja)",
        min: 1,
        max: 60,
        unidad: "días hábiles",
        ayuda: "Desde la entrega del último documento oficial o la recepción en el DCO. Lunes a viernes, sin los feriados de esta página.",
        porDefecto: "10",
      },
    },
  },
  // --- Avisos y oficio conductor (frente r4c, T20 y T03) ---
  {
    categoria: "avisos",
    titulo: "Avisos internos y por correo",
    donde:
      "Mi bandeja › Avisos y correo: OT vencidas y por vencer, resultados No cumple o Contaminado, documentos oficiales, despachos y oficios. Sin correo configurado el aviso queda en la bandeja y en la bitácora de Mensajería.",
    porConfirmar: "Aviso al cliente de un No cumple (EP-00 P9, EP-02 P7 / DQO-07). «Por vencer»: 3 días, confirmado por el IDIC (COM-23, 17-11-2026).",
    codigos: {
      dias_por_vencer: {
        tipo: "entero",
        nombre: "Días antes del compromiso en que se avisa «por vencer»",
        min: 1,
        max: 30,
        unidad: "días",
        ayuda: "Rige el semáforo de la OT, Mi bandeja y los avisos. El plazo se mide con la recepción en el DCO (COM-23).",
        porDefecto: "3",
      },
      revision_automatica: { tipo: "sino", nombre: "Revisar los plazos cada hora y avisar al laboratorio y al ejecutivo", opciones: SI_NO, porDefecto: "si" },
      enviar_correo: { tipo: "sino", nombre: "Enviar también por correo los avisos", opciones: SI_NO, porDefecto: "si" },
      no_cumple_al_cliente: {
        tipo: "sino",
        nombre: "Avisar al cliente por correo un resultado No cumple o Contaminado al aprobarlo",
        opciones: SI_NO,
        ayuda: "Al Jefe de Laboratorio y al ejecutivo se les avisa siempre (contrato §4.2.6).",
        porDefecto: "no",
      },
      documento_listo: { tipo: "sino", nombre: "Avisar a Comercial cuando un documento queda oficial", opciones: SI_NO, porDefecto: "si" },
    },
  },
  // --- COM-05 · Mora de clientes (respuesta IDIC 17-11-2026) ---
  {
    categoria: "mora_cliente",
    titulo: "Bloqueo de clientes por mora",
    donde:
      "Revisión diaria y al cotizar o abrir una OT: días desde el vencimiento de la factura (su fecha de vencimiento o la emisión + los días de crédito del cliente). Aviso a Comercial y Finanzas, bloqueo del cliente (sin cotizaciones ni OT nuevas) y alerta para derivar al Consejo de Defensa del Estado. La excepción la autoriza el Jefe DCO en la ficha del cliente.",
    codigos: {
      activo: { tipo: "sino", nombre: "Aplicar el bloqueo automático por mora", opciones: SI_NO, porDefecto: "si" },
      dias_aviso: { tipo: "entero", nombre: "Días de mora para avisar", min: 1, max: 3650, unidad: "días", porDefecto: "30" },
      dias_bloqueo: { tipo: "entero", nombre: "Días de mora para bloquear al cliente", min: 1, max: 3650, unidad: "días", porDefecto: "60" },
      dias_cde: { tipo: "entero", nombre: "Días de mora para alertar «derivar al CDE»", min: 1, max: 3650, unidad: "días", porDefecto: "90" },
    },
  },
  // --- Sesión (contrato §4.7.6) ---
  {
    categoria: "sesion",
    titulo: "Sesión de los usuarios",
    donde:
      "Todas las pantallas: tras estos minutos sin actividad (ratón, teclado, toque) la sesión se cierra sola; un minuto antes aparece el aviso «Seguir conectado». Rige desde la próxima pantalla que abra cada usuario.",
    codigos: {
      inactividad_minutos: {
        tipo: "entero",
        nombre: "Minutos sin actividad hasta cerrar la sesión",
        min: 2,
        max: 480,
        unidad: "minutos",
        ayuda: "Contrato §4.7.6: desconexión por inactividad. Por defecto 20 minutos.",
        porDefecto: "20",
      },
      // Pentest SAST-36 (auth/dos-factores.ts). Requiere CLAVE_CIFRADO_SECRETOS en el servidor.
      "2fa_obligatorio_admin": {
        tipo: "sino",
        nombre: "Exigir la verificación en dos pasos (2FA) a Superadministración y Administración",
        opciones: SI_NO,
        ayuda:
          "Con «Sí», un usuario con rol SUPERADMIN o ADMIN sin 2FA solo puede activarlo (Mi perfil › Seguridad) antes de usar el sistema. Rige desde su próximo ingreso. Por defecto «No».",
        porDefecto: "no",
      },
    },
  },
  // --- Menú: módulos heredados ocultos (R1, R10; F077: antes solo por SQL) ---
  {
    categoria: "menu",
    titulo: "Menú lateral",
    donde: "Menú de todos los usuarios: los módulos marcados no se muestran (módulos heredados que el IDIC no usa). Solo ordena el menú; los permisos siguen rigiendo. Rige al volver a ingresar.",
    codigos: {
      ocultos: {
        tipo: "multiple",
        nombre: "Módulos que no se muestran en el menú",
        ayuda: "Marque los módulos que el IDIC no usa. Por defecto, ninguno.",
        opciones: OPCIONES_MENU_OCULTO,
        porDefecto: "",
      },
    },
  },
  // --- Respaldos programados (contrato §4.8.4, brechas tanda 6) ---
  {
    categoria: "respaldos",
    titulo: "Respaldos de la base de datos",
    donde:
      "Administración › Respaldos: el servicio de respaldo lee estos valores cada minuto (no hay que reiniciarlo). Cambiar la hora a una que ya pasó hoy hace un respaldo enseguida.",
    codigos: {
      hora: { tipo: "entero", nombre: "Hora del respaldo diario (hora de Chile)", min: 0, max: 23, unidad: "h", ayuda: "Por defecto a las 2 de la madrugada, cuando nadie trabaja en el LIMS.", porDefecto: "2" },
      retencion_diarios: { tipo: "entero", nombre: "Respaldos diarios que se conservan", min: 1, max: 365, unidad: "respaldos", porDefecto: "14" },
      retencion_semanales: {
        tipo: "entero",
        nombre: "Respaldos semanales (del domingo) que se conservan",
        min: 0,
        max: 104,
        unidad: "respaldos",
        ayuda: "El del domingo se guarda además como semanal sin ocupar espacio extra. 0 = sin semanales.",
        porDefecto: "8",
      },
      horas_alerta: {
        tipo: "entero",
        nombre: "Horas sin un respaldo correcto para dar el estado en rojo y avisar",
        min: 1,
        max: 168,
        unidad: "horas",
        ayuda: "Por defecto 26 horas: un día más un margen para el respaldo de la madrugada.",
        porDefecto: "26",
      },
      avisar_fallo: { tipo: "sino", nombre: "Avisar a los administradores si un respaldo falla o se atrasa", opciones: SI_NO, porDefecto: "si" },
    },
  },
  {
    categoria: "integracion",
    titulo: "API e integración con otros sistemas",
    donde:
      "Peticiones hechas con un token de integración (Administración › API e integración). Las escrituras se registran siempre en la bitácora; este parámetro decide si también las consultas.",
    codigos: {
      auditar_lecturas: {
        tipo: "sino",
        nombre: "Registrar también las consultas (GET) de las integraciones",
        opciones: SI_NO,
        ayuda: "Contrato §4.7.4: trazabilidad de los accesos externos. Con «No» solo quedan en la bitácora las escrituras y el último uso del token.",
        porDefecto: "si",
      },
    },
  },
  // --- Integración con el software de armas del BPCH (24-11-2026) ---
  {
    categoria: "integracion_armas",
    titulo: "Integración con el software de armas del BPCH",
    donde:
      "Envío de la OT al software de certificación de armas del BPCH y recepción de sus estados (visación, firma FEA, finalización). El token y la clave de firma NO se guardan aquí: van en las variables BPCH_ARMAS_TOKEN y BPCH_ARMAS_HMAC_SECRET del servidor. La guía está en Administración › Integraciones, pestaña «Documentos de integraciones».",
    porConfirmar:
      "Dirección del servidor del BPCH, modo de retorno de estados, RUT con o sin dígito verificador, qué OT se envían y si el LIMS cierra la OT al finalizar en el BPCH (reunión con el BPCH, 24-11-2026).",
    codigos: {
      activa: { tipo: "sino", nombre: "Integración activa", opciones: SI_NO, ayuda: "Con «No» no se envía nada ni se consulta; los avisos que lleguen se rechazan.", porDefecto: "no" },
      url_base: {
        tipo: "texto",
        nombre: "Dirección base del software de armas (p. ej. https://armas.idic.local)",
        largo: 300,
        ayuda: "Sin barra final. El LIMS añade /api/v1/integracion/lims/ordenes-trabajo.",
        porDefecto: "",
      },
      modo_retorno: {
        tipo: "opcion",
        nombre: "Cómo llegan los estados del BPCH",
        opciones: [
          { valor: "webhook", etiqueta: "Aviso firmado del BPCH (webhook con HMAC)" },
          { valor: "post", etiqueta: "El BPCH llama al LIMS con un token de integración" },
          { valor: "pull", etiqueta: "El LIMS consulta el estado cada cierto tiempo" },
        ],
        porDefecto: "webhook",
      },
      enviar_automatico: {
        tipo: "sino",
        nombre: "Enviar la OT al BPCH automáticamente",
        opciones: SI_NO,
        ayuda: "Con «No» se envía desde la ficha de la OT (botón «Enviar al software de armas»).",
        porDefecto: "no",
      },
      unidades: {
        tipo: "texto",
        nombre: "Unidades responsables cuyas OT se envían (códigos separados por coma)",
        largo: 200,
        porDefecto: "D11,BPCH",
      },
      max_intentos: {
        tipo: "entero",
        nombre: "Intentos de envío antes de dejarlo en error",
        min: 1,
        max: 30,
        unidad: "intentos",
        ayuda: "Esperas entre intentos: 1 min, 5 min, 15 min, 1 h y luego cada 6 h; nunca más de 48 h desde el primer intento. 12 intentos cubren las 48 h.",
        porDefecto: "12",
      },
      modo_adjunto: {
        tipo: "opcion",
        nombre: "Cómo viaja la resolución en el envío de la OT",
        opciones: [
          { valor: "base64", etiqueta: "Dentro del mensaje (PDF en base64)" },
          { valor: "url", etiqueta: "Enlace firmado para que el BPCH la descargue" },
        ],
        ayuda: "Acordado con el BPCH el 24-11-2026: la resolución va dentro del mensaje.",
        porDefecto: "base64",
      },
      intervalo_pull_min: { tipo: "entero", nombre: "Minutos entre consultas de estado (modo consulta)", min: 1, max: 1440, unidad: "min", porDefecto: "15" },
      rut_con_dv: {
        tipo: "sino",
        nombre: "Enviar el RUT con dígito verificador",
        opciones: SI_NO,
        ayuda: "El documento del BPCH pide el RUT «sin puntos ni guión» y su ejemplo va sin dígito verificador. Por confirmar.",
        porDefecto: "no",
      },
      vigencia_enlace_horas: {
        tipo: "entero",
        nombre: "Horas de validez del enlace con que el BPCH descarga los adjuntos",
        min: 1,
        max: 720,
        unidad: "horas",
        porDefecto: "72",
      },
      cerrar_ot_al_finalizar: {
        tipo: "sino",
        nombre: "Cerrar la OT del LIMS cuando el BPCH la finaliza (estado 8)",
        opciones: SI_NO,
        ayuda: "Por confirmar con el IDIC. Con «No» solo se avisa a la D11 y a Comercial.",
        porDefecto: "no",
      },
      hosts_permitidos: {
        tipo: "texto",
        nombre: "Servidores permitidos en los enlaces que manda el BPCH (separados por coma)",
        largo: 400,
        ayuda: "Solo se guardan y se abren enlaces http/https a estos servidores (p. ej. armas.idic.local). Vacío = el servidor de la dirección base.",
        porDefecto: "",
      },
      ruta_enlaces_ot: {
        tipo: "texto",
        nombre: "Ruta del BPCH que entrega los enlaces de una OT (con {ot} o {bpch_id})",
        largo: 300,
        ayuda: "Por confirmar con el BPCH. Ej.: /api/v1/integracion/lims/ordenes-trabajo/{ot}/enlaces. Vacío = no se piden; solo se guardan los que lleguen en los avisos.",
        porDefecto: "",
      },
      guardar_acta_pdf: {
        tipo: "sino",
        nombre: "Guardar el acta de cierre en PDF cuando el aviso de finalización la trae en base64",
        opciones: SI_NO,
        ayuda: "Los certificados por arma NO se guardan nunca: quedan en el BPCH y la OT muestra su enlace.",
        porDefecto: "si",
      },
    },
  },
  {
    categoria: "oficio_conductor",
    titulo: "Oficio conductor exigido para entregar",
    donde: "Registrar la entrega o el despacho al cliente de un documento: estos tipos, en estos departamentos, necesitan un oficio conductor firmado.",
    porConfirmar: "Tipos y departamentos que salen con oficio (EP-05 7.2; LEM «¿se requiere oficio?»).",
    codigos: {
      exige_tipos: {
        tipo: "multiple",
        nombre: "Documentos que salen con oficio conductor",
        opciones: [
          { valor: "IVC", etiqueta: "IVC" },
          { valor: "INFORME_TECNICO", etiqueta: "Informe Técnico" },
          { valor: "INFORME_RECHAZO", etiqueta: "Informe de Ensayo de Rechazo" },
          { valor: "INFORME_ENSAYO", etiqueta: "Informe de Ensayo" },
          { valor: "CERTIFICADO_RESISTENCIA_BALISTICA", etiqueta: "Certificado de Resistencia Balística" },
        ],
        porDefecto: "IVC,INFORME_TECNICO,INFORME_RECHAZO",
      },
      exige_departamentos: {
        tipo: "multiple",
        nombre: "Departamentos donde rige",
        opciones: [
          { valor: "DSA", etiqueta: "Sistemas de Armas (DSA)" },
          { valor: "DQO", etiqueta: "Químico (DQO)" },
          { valor: "BPCH", etiqueta: "Banco de Pruebas (BPCH)" },
        ],
        porDefecto: "DSA",
      },
    },
  },
  // --- Comercial, cobro y OT (frente r4d) ---
  {
    categoria: "aceptacion_oc",
    titulo: "Aceptación por orden de compra · discrepancias",
    donde: "Registrar aceptación de la cotización con O/C: compara el monto de la O/C con el total cotizado (EP-00 4.2).",
    porConfirmar: "Margen que el DCO acepta sin registrar discrepancia (EP-00 4.2; no consta en DCO-PG01-P01).",
    codigos: {
      tolerancia: { tipo: "entero", nombre: "Diferencia que no se considera discrepancia", min: 0, max: 100000000, unidad: "CLP", ayuda: "0 = cualquier diferencia exige registrar la discrepancia o anular la orden del cliente.", porDefecto: "0" },
    },
  },
  {
    categoria: "cotizacion_lrb",
    titulo: "Cotización del LRB · unidades de reposición",
    donde: "Nueva cotización del LRB: el lote cotizado suma estas unidades de reposición (EP-05 0.2).",
    porConfirmar: "Regla de +4 unidades de reposición del LRB (EP-05 0.2, LRB R02).",
    codigos: {
      reposicion: { tipo: "entero", nombre: "Unidades de reposición que se suman al lote", min: 0, max: 50, unidad: "unidades", porDefecto: "4" },
    },
  },
  // --- Comercial · sesiones de preproducción (frente S1, reuniones 1 y 2) ---
  {
    categoria: "aceptacion_comprobante",
    titulo: "Aceptación de la cotización · comprobante",
    donde: "Registrar aceptación: OPI, resolución, oficio, O/C, correo o pago adelantado con su comprobante adjunto (reuniones 2 y 3).",
    codigos: {
      exige: { tipo: "sino", nombre: "Exigir el comprobante adjunto (salvo la disposición del Director)", opciones: SI_NO, porDefecto: "si" },
    },
  },
  {
    categoria: "ot_disposicion",
    titulo: "OT sin OC/OPI · plazo para regularizar",
    donde: "OT sin OC/OPI con cobro: la dispone el Director (por su intermedio, el Jefe del Departamento productivo). La OC/OPI se regulariza en este plazo; después aparece como «OPI vencida» en Mi bandeja (reunión 2; respuesta SVT del 21-11-2026).",
    codigos: {
      meses_opi: { tipo: "entero", nombre: "Meses para regularizar la OC/OPI", min: 1, max: 24, unidad: "meses", porDefecto: "2" },
    },
  },
  {
    categoria: "cotizacion_adjuntos",
    titulo: "Adjuntos de la cotización · tamaño",
    donde: "Correos (.msg, .eml), fotos, PDF de la E.T. y documentos Office que se adjuntan a la cotización desde su creación y en la edición (quinto envío, 21-11-2026).",
    codigos: {
      max_mb: { tipo: "entero", nombre: "Tamaño máximo de cada adjunto", min: 1, max: 25, unidad: "MB", porDefecto: "15" },
    },
  },
  {
    categoria: "cotizacion_vencidas",
    titulo: "Cotizaciones vencidas · anulación",
    donde: "Una cotización Vencida sin OT pasa sola a Anulada estos días después de su vencimiento (reunión 2).",
    porConfirmar: "Qué hacer con las vencidas: se planteó anularlas (reunión 2). 0 = no se anulan.",
    codigos: {
      anular_dias: { tipo: "entero", nombre: "Días tras el vencimiento para anularla (0 = no se anula)", min: 0, max: 3650, unidad: "días", porDefecto: "0" },
    },
  },
  {
    categoria: "cliente_moroso",
    titulo: "Clientes morosos · propuesta de bloqueo",
    donde:
      "Solo la lista Comercial › Clientes › Morosos (facturas impagas vencidas que proponen el bloqueo al Jefe DCO, reunión 2). NO cambia el bloqueo automático por mora (COM-05): ese usa los días de «Bloqueo de clientes por mora».",
    porConfirmar: "Días de gracia tras el vencimiento antes de proponer el bloqueo en la lista de morosos.",
    codigos: {
      dias_gracia: { tipo: "entero", nombre: "Días de gracia tras el vencimiento de la factura", min: 0, max: 3650, unidad: "días", porDefecto: "0" },
    },
  },
  {
    categoria: "ot_institucional",
    titulo: "OT institucional sin cobro",
    donde: "Registrar OT con origen «Institucional sin cobro» (EP-01/02 0.5).",
    porConfirmar: "Quién abre la OT institucional y con qué documento (EP-01 §10 P17).",
    codigos: {
      exige_oficio: { tipo: "sino", nombre: "Exigir el Nº y la fecha del oficio", opciones: SI_NO, porDefecto: "si" },
    },
  },
  {
    categoria: "tasa_informe",
    titulo: "Informe mensual de la tasa 1,5 %",
    donde: "Internaciones › Tasa 1,5 % mensual › «Emitir informe mensual → difusión» (EP-06 6.23).",
    porConfirmar: "Destinatarios de la difusión del informe mensual (EP-06 6.23).",
    codigos: {
      difusion: { tipo: "multiple", nombre: "Destinatarios de la difusión", opciones: DIFUSION_TASA, porDefecto: "DIRECCION,SUBDIRECCION,BPCH,CONTRALORIA,DFZ" },
    },
  },
  // --- Cuarto envío IDIC (17-11-2026, COM-03): carta al cliente de la tasa 1,5 % ---
  {
    categoria: "tasa_carta",
    titulo: "Carta al cliente de la tasa 1,5 % (internaciones)",
    donde:
      "Internaciones › ficha › Tasa de internación › «Carta al cliente (PDF)»: textos de la carta con que el Departamento Comercial avisa que los certificados están disponibles y cómo pagar. Un párrafo vacío no se imprime.",
    porConfirmar: "Datos de pago del IDIC (cuenta corriente, correo y teléfono para informar transferencias y depósitos): los completa el IDIC en los párrafos 2 y 3.",
    codigos: {
      referencia: { tipo: "texto", nombre: "Referencia legal", largo: 120, porDefecto: "Ley 17.798 «Control de armas»" },
      parrafo_1: {
        tipo: "texto",
        nombre: "Párrafo 1 · certificados disponibles",
        largo: 1000,
        porDefecto:
          "En conformidad a lo dispuesto en el cuerpo legal citado en «Referencia» y efectuada la inspección al producto individualizado en la Resolución que se señala, se informa a usted que el (los) certificado(s) correspondiente(s) se encuentra(n) a su disposición para ser retirado(s) en nuestras oficinas.",
      },
      parrafo_2: {
        tipo: "texto",
        nombre: "Párrafo 2 · formas de pago",
        largo: 1000,
        ayuda: "Agregue aquí los datos de la cuenta para transferencias y el correo donde se informa el pago. Hasta 1.000 caracteres.",
        porDefecto: "El pago puede ser realizado en efectivo o con cheque nominativo y cruzado a nombre del «Instituto de Investigaciones y Control del Ejército».",
      },
      parrafo_3: {
        tipo: "texto",
        nombre: "Párrafo 3 · depósitos directos",
        largo: 1000,
        ayuda: "P. ej. a qué correo remitir el comprobante de depósito y a qué teléfono confirmar su recepción. Vacío = no se imprime.",
        porDefecto: "",
      },
      parrafo_4: {
        tipo: "texto",
        nombre: "Párrafo 4 · plazo de retiro",
        largo: 1000,
        porDefecto:
          "En caso que los certificados no sean pagados y retirados en el plazo de 15 días, contados a partir de la fecha de la presente carta, estos serán remitidos a vuestra empresa mediante correo certificado, junto con la factura correspondiente para su pago.",
      },
      firma_cargo: { tipo: "texto", nombre: "Cargo de quien firma la carta y la Comunicación Breve", largo: 120, requerido: true, porDefecto: "Jefe Departamento Comercial" },
    },
  },
  // --- Muestreo y veredicto del lote (frente r2b, T13 y T11) ---
  {
    categoria: "muestreo_plan",
    titulo: "Muestreo · plan NCh 44 con que se abre cada lote",
    donde:
      "OT › Muestreo › «Plan de muestreo del lote»: nivel de inspección y AQL por clase con que se propone el plan. Quien muestrea los cambia en cada lote; los planes ya registrados no cambian.",
    porConfirmar: "Nivel de inspección y AQL por laboratorio y por clase de defecto (EP-05 §10 P6 y P15; EP-03 §0.4 y §3.7).",
    codigos: {
      nivel: {
        tipo: "opcion",
        nombre: "Nivel de inspección",
        opciones: NIVELES.map((n) => ({ valor: n, etiqueta: ETIQUETA_NIVEL[n] })),
        porDefecto: "II",
      },
      aql_critico: {
        tipo: "opcion",
        nombre: "AQL de los defectos críticos",
        opciones: [{ valor: "ninguno", etiqueta: "Sin AQL: un defecto crítico rechaza el lote" }, ...OPCIONES_AQL],
        porDefecto: "ninguno",
      },
      aql_mayor: {
        tipo: "opcion",
        nombre: "AQL de los defectos mayores",
        opciones: [{ valor: "ninguno", etiqueta: "Sin AQL" }, ...OPCIONES_AQL],
        porDefecto: "2.5",
      },
      aql_menor: {
        tipo: "opcion",
        nombre: "AQL de los defectos menores",
        opciones: [{ valor: "ninguno", etiqueta: "Sin AQL" }, ...OPCIONES_AQL],
        porDefecto: "4",
      },
    },
  },
  {
    categoria: "veredicto_lote",
    titulo: "Veredicto del lote por clase de defecto",
    donde:
      "OT › Muestreo › «Conclusión del lote»: cómo cuentan las no conformidades de una clase que no tiene Ac/Re en el plan. Con Ac/Re rige el plan (acepta con defectuosas ≤ Ac, rechaza con ≥ Re).",
    porConfirmar: "Regla del lote y quién clasifica mayor/menor (EP-05 §10 P15 y P19; carta LEM-01 y SVM-02).",
    codigos: {
      regla_sin_plan: {
        tipo: "opcion",
        nombre: "Clase sin Ac/Re en el plan",
        opciones: [
          { valor: "cualquier_nc", etiqueta: "Una unidad no conforme de cualquier clase rechaza el lote" },
          { valor: "critica_o_mayor", etiqueta: "Rechaza una no conformidad crítica o mayor; las menores se informan" },
        ],
        porDefecto: "cualquier_nc",
      },
    },
  },
  // --- Formularios especializados, preparación y trabajo DSA (frente r2a) ---
  {
    categoria: "captura_variante_metodo",
    titulo: "Captura · formulario especializado por método",
    donde:
      "Captura y revisión por OT: el ensayo de este método se registra en su formulario (disparos del LRB, HCP del SVM, AQL, microbiología, sensorial) y su veredicto pasa al resultado. Sin fila, captura estándar.",
    porConfirmar: "Microbiología y sensorial quedan inactivas hasta que el IDIC decida si quiere las etapas o solo el resultado (EP-02 P1).",
    patron: { tipo: "variante", nombre: "Formulario de captura", opciones: OPCIONES_VARIANTE, alta: "metodo", porDefecto: "estandar" },
  },
  {
    categoria: "captura_variante_laboratorio",
    titulo: "Captura · formulario especializado por laboratorio",
    donde: "Para los métodos de un laboratorio que no tengan su propia fila arriba (manda el método).",
    patron: { tipo: "variante", nombre: "Formulario de captura del laboratorio", opciones: OPCIONES_VARIANTE, alta: "laboratorio", porDefecto: "estandar" },
  },
  {
    categoria: "lrb",
    titulo: "LRB · registro de disparos",
    donde: "Registro de disparos, CRB e Informe de Ensayo de Rechazo del Laboratorio de Resistencia Balística (EP-05 4.1, 5.3, 7.1).",
    porConfirmar: "Tabla de amenazas de cascos y probetas (la que entregó el IDIC el 24-11-2026 repite la de chalecos) y disparos con trauma (P5). Chalecos: tabla oficial NIJ 0101.04 del LRB. La velocidad es requisito del ensayo: se informan V1 y V2 y ninguna manda.",
    codigos: {
      amenazas: {
        tipo: "tabla",
        nombre: "Tabla de amenazas por norma y nivel",
        ayuda: "Chalecos: tabla oficial del LRB (NIJ 0101.04, 24-11-2026). Cascos y probetas: valores de los informes reales a la espera de su tabla. La «clave» identifica la fila en los registros: no la cambie si ya se usó.",
        maxFilas: 60,
        columnas: [
          { clave: "clave", etiqueta: "Clave", tipo: "texto", obligatoria: true, largo: 40 },
          { clave: "norma", etiqueta: "Norma", tipo: "texto", obligatoria: true, largo: 40 },
          { clave: "nivel", etiqueta: "Nivel", tipo: "texto", obligatoria: true, largo: 10 },
          { clave: "elemento", etiqueta: "Elemento", tipo: "opcion", obligatoria: true, opciones: [{ valor: "chaleco", etiqueta: "Chaleco" }, { valor: "casco", etiqueta: "Casco" }, { valor: "probeta", etiqueta: "Probeta" }] },
          { clave: "municion", etiqueta: "Munición", tipo: "texto", obligatoria: true, largo: 60 },
          { clave: "masa_g", etiqueta: "Masa (g)", tipo: "numero", min: 0, max: 100 },
          { clave: "v_min", etiqueta: "V mín. (m/s)", tipo: "numero", obligatoria: true, min: 0, max: 3000 },
          { clave: "v_max", etiqueta: "V máx. (m/s)", tipo: "numero", obligatoria: true, min: 0, max: 3000 },
          { clave: "disparos", etiqueta: "Disparos", tipo: "entero", obligatoria: true, min: 1, max: 20 },
          { clave: "trauma_max", etiqueta: "Trauma máx. (mm)", tipo: "numero", min: 0, max: 200 },
          { clave: "disparos_trauma", etiqueta: "Trauma en disparos 1 a", tipo: "entero", min: 0, max: 20 },
          { clave: "testigo", etiqueta: "Testigo", tipo: "sino" },
          { clave: "criterio", etiqueta: "Criterio", tipo: "texto", largo: 160 },
        ],
      },
      plazo_apelacion: { tipo: "entero", nombre: "Plazo de apelación del Informe de Rechazo", min: 1, max: 60, unidad: "días hábiles", porDefecto: "5" },
    },
  },
  {
    categoria: "inspeccion_aql",
    titulo: "Inspección por atributos · nivel y AQL (NCh 44)",
    donde:
      "Inspección por atributos del IVC (EP-03 3.7) y regla del lote de la HCP del SVM por clase de defecto (EP-05 5.3). La tabla de la norma (letras, n, Ac/Re) está en el sistema.",
    porConfirmar: "Nivel y AQL que aplica el IDIC (EP-03 P5) y AQL por clase A/B/C del SVM (EP-05 P15).",
    codigos: {
      nivel: { tipo: "opcion", nombre: "Nivel de inspección", opciones: NIVELES_FORM.map((n) => ({ valor: n, etiqueta: n })), porDefecto: "II" },
      aql_inspeccion: { tipo: "opcion", nombre: "AQL por defecto de una inspección del IVC", opciones: AQLS_FORM.map((a) => ({ valor: a, etiqueta: a })), porDefecto: "2,5" },
      aql_clase_a: { tipo: "opcion", nombre: "AQL clase A (crítico)", opciones: [{ valor: "0", etiqueta: "Una N/C rechaza (Ac 0 / Re 1)" }, ...AQLS_FORM.map((a) => ({ valor: a, etiqueta: a }))], porDefecto: "0" },
      aql_clase_b: { tipo: "opcion", nombre: "AQL clase B (mayor)", opciones: [{ valor: "0", etiqueta: "Una N/C rechaza (Ac 0 / Re 1)" }, ...AQLS_FORM.map((a) => ({ valor: a, etiqueta: a }))], porDefecto: "2,5" },
      aql_clase_c: { tipo: "opcion", nombre: "AQL clase C (menor)", opciones: [{ valor: "0", etiqueta: "Una N/C rechaza (Ac 0 / Re 1)" }, ...AQLS_FORM.map((a) => ({ valor: a, etiqueta: a }))], porDefecto: "6,5" },
    },
  },
  {
    categoria: "hcp_plantilla",
    titulo: "SVM · Hoja de Control de Pruebas por tipo de vehículo",
    donde:
      "HCP por vehículo (EP-05 4.6): ítems agrupados con su clase A/B/C; «Método» lleva el veredicto de esos ítems al ensayo del catálogo; Mín/Máx hacen cuantitativo un ítem (giro, frenado, pendientes).",
    porConfirmar: "HCP de los otros tipos de vehículo (EP-05 P16): se recibió solo la del VLCB.",
    patron: {
      tipo: "tabla",
      nombre: "Ítems de la HCP",
      alta: "plantilla",
      maxFilas: 600,
      columnas: [
        { clave: "item", etiqueta: "Ítem", tipo: "texto", obligatoria: true, largo: 12 },
        { clave: "grupo", etiqueta: "Grupo", tipo: "texto", obligatoria: true, largo: 80 },
        { clave: "subgrupo", etiqueta: "Subgrupo", tipo: "texto", largo: 80 },
        { clave: "requisito", etiqueta: "Requisito", tipo: "texto", obligatoria: true, largo: 700 },
        { clave: "cantidad", etiqueta: "Cantidad", tipo: "texto", largo: 10 },
        { clave: "clase", etiqueta: "Clase", tipo: "opcion", obligatoria: true, opciones: [{ valor: "A", etiqueta: "A" }, { valor: "B", etiqueta: "B" }, { valor: "C", etiqueta: "C" }] },
        { clave: "metodo", etiqueta: "Método", tipo: "texto", largo: 30 },
        { clave: "min", etiqueta: "Mín.", tipo: "numero" },
        { clave: "max", etiqueta: "Máx.", tipo: "numero" },
        { clave: "unidad", etiqueta: "Unidad", tipo: "texto", largo: 12 },
      ],
    },
  },
  {
    categoria: "preparacion_campo",
    titulo: "Preparación y acondicionamiento de muestras · campos por laboratorio",
    donde:
      "OT › Preparación: lo que registra cada laboratorio al preparar la muestra (EP-01/02/03 3.1, EP-05 3.3). «Bloquea»: una casilla sin marcar, una fecha vencida o un equipo no apto detienen la captura de esa muestra.",
    patron: { tipo: "campo_prep", nombre: "Campo de preparación", alta: "campo" },
  },
  {
    categoria: "preparacion_obligatoria",
    titulo: "Preparación de muestras · obligatoria antes de capturar",
    donde: "Captura y revisión por OT: el laboratorio marcado no captura una muestra sin registrar antes su preparación.",
    patron: { tipo: "obligatorio", nombre: "Preparación obligatoria antes de capturar", opciones: SI_NO, alta: "laboratorio", porDefecto: "no" },
  },
  {
    categoria: "preparacion_trabajo",
    titulo: "DSA · aprobación de la documentación del trabajo",
    donde:
      "OT › Preparación (EP-05 2.2–2.3): qué laboratorios aprueban la documentación antes de ejecutar. El LEM la aprueba solo en terreno (Jefe de Sección valida, Jefe DSA aprueba).",
    codigos: {
      exige_aprobacion: {
        tipo: "multiple",
        nombre: "Laboratorios cuya documentación se aprueba antes de ejecutar",
        opciones: [
          { valor: "LRB", etiqueta: "LRB · Planilla de trabajo" },
          { valor: "LAM", etiqueta: "LAM · Plan de trabajo" },
          { valor: "SEO", etiqueta: "SEO · Plan de inspección" },
          { valor: "SVM", etiqueta: "SVM · Paquete técnico" },
        ],
        porDefecto: "LRB,SVM",
      },
      bloquea_captura: { tipo: "sino", nombre: "La captura espera la aprobación", opciones: SI_NO, porDefecto: "si" },
    },
  },
  {
    categoria: "micro",
    titulo: "LMB · microbiología",
    donde: "Formulario «Siembra, incubación y lectura» (EP-02 3.4): lecturas programadas desde el inicio de la incubación, con aviso de pendiente y vencida.",
    porConfirmar: "Temperaturas, tiempos y medios por ensayo (EP-02 P3).",
    codigos: {
      lecturas_h: {
        tipo: "multiple",
        nombre: "Lecturas programadas (horas desde el inicio de la incubación)",
        opciones: ["12", "24", "48", "72", "96", "120", "168"].map((h) => ({ valor: h, etiqueta: `${h} h` })),
        porDefecto: "24,48,72",
      },
    },
  },
  {
    categoria: "rsa_criterios",
    titulo: "LMB · planes n, c, m, M del RSA",
    donde:
      "Formulario de microbiología: plan de 2 o 3 clases por método (código del catálogo) y, si se indica, por producto. Sin plan, rige el Máx del ensayo («según RSA vigente»).",
    porConfirmar: "n, c, m, M por producto y artículo del RSA (EP-02 P2).",
    codigos: {
      tabla: {
        tipo: "tabla",
        nombre: "Planes por ensayo y producto",
        maxFilas: 200,
        columnas: [
          { clave: "metodo", etiqueta: "Método", tipo: "texto", obligatoria: true, largo: 30 },
          { clave: "producto", etiqueta: "Producto", tipo: "texto", largo: 120 },
          { clave: "n", etiqueta: "n", tipo: "entero", obligatoria: true, min: 1, max: 60 },
          { clave: "c", etiqueta: "c", tipo: "entero", obligatoria: true, min: 0, max: 60 },
          { clave: "m", etiqueta: "m", tipo: "numero", obligatoria: true, min: 0 },
          { clave: "M", etiqueta: "M", tipo: "numero", min: 0 },
          { clave: "articulo", etiqueta: "Artículo RSA", tipo: "texto", largo: 60 },
        ],
      },
    },
  },
  {
    categoria: "sensorial",
    titulo: "LES · panel sensorial",
    donde: "Formulario «Panel sensorial» (EP-02 3.6–3.8): jueces mínimos, nivel α del estadístico y rangos por atributo.",
    porConfirmar: "Nº de jueces, α y rangos vigentes por atributo (EP-02 P4: el Listado LES y el LIMS antiguo difieren).",
    codigos: {
      alfa: { tipo: "opcion", nombre: "Nivel de significancia α", opciones: [{ valor: "0,05", etiqueta: "0,05" }, { valor: "0,01", etiqueta: "0,01" }, { valor: "0,001", etiqueta: "0,001" }], porDefecto: "0,05" },
      jueces_min: { tipo: "entero", nombre: "Jueces válidos mínimos", min: 1, max: 60, unidad: "jueces", porDefecto: "6" },
      rangos: {
        tipo: "tabla",
        nombre: "Rangos por atributo",
        maxFilas: 60,
        columnas: [
          { clave: "prueba", etiqueta: "Prueba", tipo: "texto", obligatoria: true, largo: 40 },
          { clave: "atributo", etiqueta: "Atributo", tipo: "texto", obligatoria: true, largo: 40 },
          { clave: "min", etiqueta: "Mín.", tipo: "numero", obligatoria: true, min: 0, max: 10 },
          { clave: "max", etiqueta: "Máx.", tipo: "numero", obligatoria: true, min: 0, max: 10 },
        ],
      },
    },
  },
  // --- BPCH · prototipos (frente r4b, EP-08 8.11) ---
  {
    categoria: "bpch_prototipo",
    titulo: "BPCH · Prototipos · parametrización del elemento",
    donde: "BPCH › Prototipos: si la OT de evaluación exige el panel del elemento validado por la jefatura (paso 4).",
    porConfirmar: "Quién es el «Analista Experto BPCH» y la «Sección Gestión y Control» y si el elemento entra al catálogo antes del dictamen (EP-08 P4).",
    codigos: {
      exige_parametrizacion: {
        tipo: "sino",
        nombre: "La OT de evaluación exige la parametrización validada",
        opciones: SI_NO,
        ayuda: "Con «sí», no se genera la OT del prototipo sin el panel (Mín/Nom/Máx, fórmula) validado.",
        porDefecto: "no",
      },
    },
  },
  // --- Delegación Nº 11 · certificación de armas (frente r4b, EP-11) ---
  {
    categoria: "d11",
    titulo: "Delegación Nº 11 · camino del arma, acuñación y vigencia del certificado",
    donde:
      "BPCH · SAEC › Certificación de armas: ensayos que carga cada camino al clasificar el arma, si el arma con cuño CIP se acuña y vigencia del certificado por arma. Rige para lo que se clasifique o emita desde el cambio.",
    porConfirmar: "Ensayos de cada camino y si un arma con cuño CIP se dispara y se acuña (EP-11 P1, P4); vigencia al vencer (P11).",
    codigos: {
      metodos_registro: { tipo: "multiple", nombre: "Ensayos al registrar el arma (clasificación)", opciones: METODOS_D11, porDefecto: "1292" },
      metodos_cip: { tipo: "multiple", nombre: "Ensayos del camino «Con cuño CIP · reconocimiento»", opciones: METODOS_D11, porDefecto: "1291,3500" },
      metodos_completa: { tipo: "multiple", nombre: "Ensayos del camino «Sin cuño CIP · prueba completa»", opciones: METODOS_D11, porDefecto: "1213,1202,1203,3500" },
      metodos_accesorio: { tipo: "multiple", nombre: "Ensayos de un accesorio (directo al certificado)", opciones: METODOS_D11, porDefecto: "2322" },
      metodos_maquina: { tipo: "multiple", nombre: "Ensayos de una máquina recargadora (directo al certificado)", opciones: METODOS_D11, porDefecto: "3706" },
      metodos_fuego: {
        tipo: "multiple",
        nombre: "Ensayos con fuego real (IT04) que gastan munición de prueba",
        opciones: METODOS_D11,
        ayuda: "Al guardar estos ensayos el armero indica el lote y los cartuchos usados; se descuentan del inventario de munición de prueba (EP-11 11.17).",
        porDefecto: "1203",
      },
      acunacion_cip: {
        tipo: "sino",
        nombre: "Un arma con cuño CIP también se acuña con el cuño BPCH",
        opciones: SI_NO,
        ayuda: "El Bizagi de la D11 no acuña las armas con cuño CIP; el LIMS actual sí. Por defecto se sigue el Bizagi.",
        porDefecto: "no",
      },
      vigencia_anios: { tipo: "entero", nombre: "Vigencia del certificado por arma", min: 1, max: 10, unidad: "años", porDefecto: "4" },
    },
  },
  // --- Firma electrónica avanzada del Estado en el PDF final (frente F4, docs/FLUJO_FEA_DOCUMENTOS.md) ---
  {
    categoria: CATEGORIA_FEA,
    titulo: "Firma electrónica avanzada (FEA) · exigirla antes de entregar al cliente",
    donde:
      "Ficha del documento emitido (Informes, Certificados, Documentos por firmar, D11 y Metrología): con «sí», el documento de ese tipo no se registra como entregado ni se envía por correo hasta que el firmante sube la versión firmada con FirmaGob. Con «no», la FEA es opcional.",
    porConfirmar: "Qué documentos que van al cliente deben llevar la FEA del Estado antes de entregarse (y desde qué fecha).",
    codigos: Object.fromEntries(
      TIPOS_FEA.map((t) => [
        codigoParametroFea(t.tipo),
        {
          tipo: "sino" as const,
          nombre: `${t.nombre}: exige FEA antes de entregar`,
          opciones: SI_NO,
          ayuda: "El PDF se firma fuera del LIMS (FirmaGob o token) y se sube en la ficha del documento con «Subir versión firmada con FEA».",
          porDefecto: "no",
        },
      ]),
    ),
  },
  {
    categoria: "bpch_resolucion",
    titulo: "BPCH y Delegación Nº 11 · vigencia de la resolución",
    donde: "OT del BPCH y la D11: la fecha de compromiso no puede pasar el último día de vigencia de la resolución y ninguna queda sin plazo (sesión R3).",
    codigos: {
      vigencia_dias: { tipo: "entero", nombre: "Días de vigencia de la resolución", min: 1, max: 730, unidad: "días", porDefecto: "180" },
    },
  },
  {
    categoria: "bpch_lugar_inspeccion",
    titulo: "BPCH · plantas y lugares de inspección",
    donde: "OT › Cabecera de inspección: el lugar se elige de esta tabla y trae su dirección y comuna; «En terreno» deja escribirlo.",
    porConfirmar: "Tabla real de plantas y lugares con su dirección (acuerdo 3 de la sesión R3). Las filas «PRUEBA» son de ejemplo.",
    codigos: {
      tabla: {
        tipo: "tabla",
        nombre: "Plantas y lugares de inspección",
        maxFilas: 500,
        columnas: [
          { clave: "lugar", etiqueta: "Planta o lugar", tipo: "texto", obligatoria: true, largo: 240 },
          { clave: "direccion", etiqueta: "Dirección", tipo: "texto", obligatoria: true, largo: 240 },
          { clave: "comuna", etiqueta: "Comuna", tipo: "texto", largo: 120 },
          { clave: "sucursal", etiqueta: "Sucursal (código)", tipo: "texto", largo: 20 },
        ],
      },
    },
  },
  {
    categoria: "terreno",
    titulo: "Trabajo en terreno sin recepción",
    donde: "OT › Terreno: los laboratorios marcados abren su OT en terreno (apertura, asignación, pruebas, lista de chequeo, IVC y cierre · sesión R10).",
    codigos: {
      laboratorios: {
        tipo: "multiple",
        nombre: "Laboratorios que trabajan en terreno",
        opcionesDe: "laboratorios",
        porDefecto: "SVM,LAM,SEO",
      },
    },
  },
  {
    categoria: "terreno_protocolo",
    titulo: "Trabajo en terreno · protocolo de recepción cualitativa por laboratorio",
    donde: "OT › Terreno › Pruebas: sistemas y pruebas que se proponen (formato de control de prueba). Se pueden agregar otras en la OT.",
    porConfirmar: "Protocolos reales de Vehículos, Armamento y Telecomunicaciones (acuerdo 3 de la sesión R10). Las filas «PRUEBA» son de ejemplo.",
    patron: {
      tipo: "tabla",
      nombre: "Pruebas del protocolo",
      alta: "laboratorio",
      maxFilas: 300,
      columnas: [
        { clave: "sistema", etiqueta: "Sistema", tipo: "texto", obligatoria: true, largo: 120 },
        { clave: "prueba", etiqueta: "Prueba", tipo: "texto", obligatoria: true, largo: 300 },
        { clave: "requisito", etiqueta: "Requisito", tipo: "texto", largo: 500 },
      ],
    },
  },
  {
    categoria: "emisor_facturacion",
    titulo: "Emisor de la factura (exportación para facturación)",
    donde:
      "Facturas › «Exportar para facturación (JSON)» y «Descargar documento de cobro (PDF)»: datos del IDIC como emisor del documento tributario que emite su sistema de facturación.",
    porConfirmar: "Datos tributarios reales del IDIC (RUT, razón social, giro, Acteco, dirección y sucursal SII). Los valores «PRUEBA» son de ejemplo.",
    codigos: {
      rut: { tipo: "texto", nombre: "RUT del emisor", rut: true, requerido: true, largo: 12, ayuda: "Con dígito verificador, p. ej. 12.345.678-5." },
      razon_social: { tipo: "texto", nombre: "Razón social", requerido: true, largo: 100 },
      giro: { tipo: "texto", nombre: "Giro", requerido: true, largo: 80 },
      acteco: { tipo: "texto", nombre: "Código de actividad económica (Acteco)", largo: 6, ayuda: "Código del SII de 6 dígitos." },
      direccion: { tipo: "texto", nombre: "Dirección", requerido: true, largo: 70 },
      comuna: { tipo: "texto", nombre: "Comuna", requerido: true, largo: 20 },
      ciudad: { tipo: "texto", nombre: "Ciudad", requerido: true, largo: 20 },
      codigo_sucursal_sii: { tipo: "texto", nombre: "Código de sucursal ante el SII (si corresponde)", largo: 9 },
      correo: { tipo: "texto", nombre: "Correo de facturación", largo: 80 },
      telefono: { tipo: "texto", nombre: "Teléfono de facturación", largo: 20 },
    },
  },
];

export const CATEGORIAS_CONFIGURABLES = GRUPOS_CONFIG.map((g) => g.categoria);

/* ------------------------------------------------- listas (combos) --- */

/**
 * Listas de opciones de «Parámetros del sistema» (tabla de arriba de la
 * pantalla): se agregan, editan (etiqueta, orden) y desactivan sin motivo.
 * Distintas de los parámetros de la operación (GRUPOS_CONFIG), cuyo valor se
 * cambia con motivo.
 *
 *   alta = false      el sistema interpreta sus códigos (estados, orígenes,
 *                     carriles): no se agregan opciones, solo se renombran,
 *                     reordenan o desactivan.
 *   noDesactivables   códigos que no se desactivan, con el porqué.
 */
export interface ListaParametro {
  categoria: string;
  nombre: string;
  alta?: boolean;
  noDesactivables?: Record<string, string>;
}

export const LISTAS_PARAMETROS: ListaParametro[] = [
  { categoria: "tipo_cliente", nombre: "Tipo de cliente" },
  { categoria: "forma_pago", nombre: "Forma de pago" },
  { categoria: "medio_pago", nombre: "Medio de pago" },
  { categoria: "prioridad", nombre: "Prioridad" },
  { categoria: "tipo_linea_costeo", nombre: "Tipo de línea de costeo" },
  { categoria: "tipo_inspeccion", nombre: "Tipo de inspección" },
  { categoria: "toma_muestra", nombre: "Toma de muestra (recepción)" },
  { categoria: "ubicacion_almacenamiento", nombre: "Ubicación de almacenamiento (recepción)" },
  { categoria: "unidad_tamano_lote", nombre: "Unidad del tamaño del lote" },
  { categoria: "unidad_tamano_muestra", nombre: "Unidad del tamaño de la muestra" },
  { categoria: "cargo_costo", nombre: "Cargo de costo (planillas de la OT)" },
  {
    categoria: "medio_envio",
    nombre: "Medio de envío",
    noDesactivables: { correo: "«Correo electrónico» no se desactiva: es el medio con el que el LIMS envía los PDF a los clientes." },
  },
  { categoria: "moneda", nombre: "Moneda" },
  { categoria: "formato_cotizacion", nombre: "Formato de cotización" },
  { categoria: "aceptacion_tipo", nombre: "Tipo de aceptación de la cotización" },
  { categoria: "validez_cotizacion", nombre: "Validez de la cotización" },
  { categoria: "estado_cotizacion", nombre: "Estado de la cotización", alta: false },
  { categoria: "origen_trabajo", nombre: "Origen del trabajo", alta: false },
  { categoria: "tipo_trabajo", nombre: "Tipo de trabajo", alta: false },
  { categoria: "carril_dsa", nombre: "Carril de la internación (DSA)", alta: false },
  { categoria: "lugar_ejecucion", nombre: "Lugar de ejecución" },
  { categoria: "nivel_tecnologico", nombre: "Nivel tecnológico" },
  { categoria: "clasificacion_vehiculo", nombre: "Clasificación del vehículo" },
  { categoria: "producto_lab", nombre: "Producto por laboratorio" },
  { categoria: "bpch_motivo_reinspeccion", nombre: "Motivo de reinspección (BPCH)" },
  // COM-03 (cuarto envío IDIC): la agencia de aduana del cálculo de la tasa 1,5 % se elige de esta lista (o se escribe).
  { categoria: "agencia_aduana", nombre: "Agencia de aduana (tasa de internación)" },
  { categoria: "clase_division_onu", nombre: "Clase / división ONU" },
  { categoria: "grupo_compatibilidad_onu", nombre: "Grupo de compatibilidad ONU" },
  { categoria: "certificado_calibracion", nombre: "Certificado de calibración (Metrología)", alta: false },
];

export const listaDe = (categoria: string) => LISTAS_PARAMETROS.find((l) => l.categoria === categoria) ?? null;

/** Mensaje si la categoría no admite opciones nuevas desde la tabla de listas; null si se puede. */
export function errorAltaLista(categoria: string): string | null {
  const l = listaDe(categoria);
  if (!l) return "Elija una de las listas de «Categoría»: los parámetros de la operación se cambian, con motivo, en su recuadro.";
  if (l.alta === false) return `En «${l.nombre}» no se agregan opciones: el sistema usa sus códigos. Cambie la etiqueta o el orden de las existentes.`;
  return null;
}

/** Mensaje si (categoría, código) no se puede desactivar; null si se puede. */
export function errorDesactivarLista(categoria: string, codigo: string): string | null {
  return listaDe(categoria)?.noDesactivables?.[codigo] ?? null;
}

export const grupoDe = (categoria: string) => GRUPOS_CONFIG.find((g) => g.categoria === categoria) ?? null;

/** Definición del valor de (categoría, código), o null si no es un parámetro configurable. */
export function defConfigurable(categoria: string, codigo: string): DefValor | null {
  const g = grupoDe(categoria);
  if (!g) return null;
  if (g.codigos) return g.codigos[codigo] ?? null;
  if (g.patron) return codigoValido(g.patron.alta, codigo) ? g.patron : null;
  return null;
}

/**
 * Completa las opciones que se leen de la base (`opcionesDe`). Sin lista (o sin
 * opciones dinámicas) devuelve la definición tal cual.
 */
export function conOpciones(def: DefValor, laboratorios: { codigo: string; nombre: string }[]): DefValor {
  if (def.opcionesDe !== "laboratorios") return def;
  return { ...def, opciones: laboratorios.map((l) => ({ valor: l.codigo.toUpperCase(), etiqueta: `${l.codigo} · ${l.nombre}` })) };
}

/** Código válido de un parámetro por patrón: «LME» o «LME.lote». */
export function codigoValido(alta: AltaPatron, codigo: string): boolean {
  if (alta === "laboratorio") return /^[A-Z][A-Z0-9]{1,11}$/.test(codigo);
  if (alta === "metodo") return /^[0-9A-Z][0-9A-Z._-]{0,29}$/.test(codigo);
  if (alta === "plantilla") return /^[A-Z][A-Z0-9_]{1,19}$/.test(codigo);
  return /^[A-Z][A-Z0-9]{1,11}\.[a-z][a-z0-9_]{0,39}$/.test(codigo);
}

/** Laboratorio de un código por patrón («LME.lote» → «LME»). */
export const laboratorioDe = (codigo: string) => codigo.split(".")[0];

/* ------------------------------------------------------------- lectura --- */

export interface Fila {
  codigo: string;
  valor: string | null;
  activo: boolean;
}

export interface DefCampo {
  tipo: TipoCampo;
  obligatorio: boolean;
  opciones: Opcion[];
  ayuda: string;
  activo: boolean;
}

const siNoDe = (v: string | null | undefined, def: boolean): boolean => {
  const t = String(v ?? "").trim().toLowerCase();
  if (["si", "sí", "true", "1", "s"].includes(t)) return true;
  if (["no", "false", "0", "n"].includes(t)) return false;
  return def;
};

function campoDe(valor: string | null, activo: boolean): DefCampo {
  let d: any = {};
  try {
    d = valor ? JSON.parse(valor) : {};
  } catch {
    d = {};
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) d = {};
  return {
    tipo: (TIPOS_CAMPO as readonly string[]).includes(d.tipo) ? d.tipo : "texto",
    obligatorio: d.obligatorio === true,
    opciones: Array.isArray(d.opciones)
      ? d.opciones
          .map((o: any) =>
            typeof o === "string" ? { valor: o.trim(), etiqueta: o.trim() } : { valor: String(o?.valor ?? "").trim(), etiqueta: String(o?.etiqueta ?? o?.valor ?? "").trim() },
          )
          .filter((o: Opcion) => o.valor)
      : [],
    ayuda: typeof d.ayuda === "string" ? d.ayuda : "",
    activo,
  };
}

/**
 * Fila que rige cuando la instalación no tiene la del parámetro (F076): el valor
 * por defecto de su definición, activa. La pantalla la muestra como cualquier
 * otra (marcada «falta») y el primer cambio la crea; nunca se cae por no tenerla.
 */
export function filaPorDefecto(categoria: string, codigo: string, def: DefValor) {
  return { id: null, categoria, codigo, etiqueta: def.nombre, valor: def.porDefecto ?? null, activo: true, updatedAt: null };
}

/** Parámetros fijos (no por patrón) con valor por defecto: los que siembra align_fx5_a.sql. */
export function parametrosFijos(): { categoria: string; codigo: string; def: DefValor }[] {
  return GRUPOS_CONFIG.flatMap((g) => Object.entries(g.codigos ?? {}).map(([codigo, def]) => ({ categoria: g.categoria, codigo, def })));
}

/** Valor tipado para el formulario de la pantalla (lo que rige hoy). */
export function valorFormulario(def: DefValor, f: Fila): unknown {
  const v = f.valor;
  switch (def.tipo) {
    case "entero": {
      const n = Number(String(v ?? "").trim());
      return Number.isSafeInteger(n) ? n : null;
    }
    case "porcentaje": {
      const n = Number(String(v ?? "").replace(",", "."));
      return Number.isFinite(n) ? n : null;
    }
    case "sino":
      return siNoDe(v, siNoDe(def.porDefecto, true));
    case "opcion": {
      const t = String(v ?? "").trim().toLowerCase();
      return def.opciones?.some((o) => o.valor === t) ? t : def.porDefecto ?? null;
    }
    case "multiple": {
      const marcados = String(v ?? "").toUpperCase().replace(/\s/g, "").split(",").filter(Boolean);
      return (def.opciones ?? []).filter((o) => marcados.includes(o.valor)).map((o) => o.valor);
    }
    case "formato":
    case "texto":
      return String(v ?? "");
    case "obligatorio":
      return f.activo;
    case "campo":
      return campoDe(v, f.activo);
    case "variante":
      return { variante: esVariante(String(v ?? "").trim()) ? String(v).trim() : def.porDefecto ?? "estandar", activo: f.activo };
    case "tabla":
      return filasTabla(v);
    case "campo_prep": {
      let d: any = {};
      try {
        d = v ? JSON.parse(v) : {};
      } catch {
        d = {};
      }
      if (!d || typeof d !== "object" || Array.isArray(d)) d = {};
      return {
        tipo: typeof d.tipo === "string" ? d.tipo : "texto",
        obligatorio: d.obligatorio === true,
        bloquea: d.bloquea === true,
        unidad: typeof d.unidad === "string" ? d.unidad : "",
        opciones: Array.isArray(d.opciones) ? d.opciones : [],
        ayuda: typeof d.ayuda === "string" ? d.ayuda : "",
        activo: f.activo,
      };
    }
  }
}

/** Filas de un parámetro de tipo tabla (JSON); [] si no se entiende. */
export function filasTabla(v: string | null | undefined): Record<string, unknown>[] {
  try {
    const f = JSON.parse(v ?? "[]");
    return Array.isArray(f) ? f.filter((x) => x && typeof x === "object" && !Array.isArray(x)) : [];
  } catch {
    return [];
  }
}

/**
 * Valida y normaliza las filas de una tabla según sus columnas: texto (largo),
 * número con coma decimal, entero, opción y sí/no. Reglas de cada tabla
 * (claves únicas, V máx. ≥ V mín., c < n, M ≥ m…) en `reglasTabla`.
 */
export function normalizarTabla(def: DefValor, entrada: unknown, categoria = ""): { errores: string[]; filas?: Record<string, unknown>[] } {
  if (!Array.isArray(entrada)) return { errores: ["Las filas de la tabla van como una lista."] };
  const cols = def.columnas ?? [];
  const max = def.maxFilas ?? 200;
  if (entrada.length > max) return { errores: [`La tabla admite como máximo ${max} filas.`] };
  const e: string[] = [];
  const filas = entrada.map((x, i) => {
    const o = (x && typeof x === "object" && !Array.isArray(x) ? x : {}) as Record<string, unknown>;
    const fila: Record<string, unknown> = {};
    for (const c of cols) {
      const v = o[c.clave];
      const donde = `Fila ${i + 1} · ${c.etiqueta}`;
      const vacio = v === undefined || v === null || (typeof v === "string" && v.trim() === "");
      if (vacio) {
        if (c.obligatoria) e.push(`${donde}: es obligatorio.`);
        fila[c.clave] = c.tipo === "sino" ? false : null;
        continue;
      }
      switch (c.tipo) {
        case "texto": {
          const t = String(v).trim();
          if (t.length > (c.largo ?? 200)) e.push(`${donde}: máximo ${c.largo ?? 200} caracteres.`);
          fila[c.clave] = t;
          break;
        }
        case "numero":
        case "entero": {
          const t = typeof v === "number" ? String(v) : String(v).trim().replace(",", ".");
          const n = Number(t);
          if (!/^-?\d+(\.\d+)?$/.test(t) || !Number.isFinite(n)) e.push(`${donde}: escriba un número${c.tipo === "entero" ? " entero" : " (coma decimal)"}.`);
          else if (c.tipo === "entero" && !Number.isInteger(n)) e.push(`${donde}: escriba un número entero.`);
          else if ((c.min != null && n < c.min) || (c.max != null && n > c.max)) e.push(`${donde}: debe estar entre ${c.min ?? "—"} y ${c.max ?? "—"}.`);
          fila[c.clave] = n;
          break;
        }
        case "opcion": {
          const t = String(v).trim();
          if (!c.opciones?.some((op) => op.valor === t)) e.push(`${donde}: elija una de las opciones (${(c.opciones ?? []).map((op) => op.etiqueta).join(", ")}).`);
          fila[c.clave] = t;
          break;
        }
        case "sino":
          fila[c.clave] = v === true || v === "si" || v === "sí" || v === "Sí";
          break;
      }
    }
    return fila;
  });
  if (e.length) return { errores: e.slice(0, 20).concat(e.length > 20 ? [`… y ${e.length - 20} errores más.`] : []) };
  const reglas = reglasTabla(categoria, filas);
  if (reglas.length) return { errores: reglas };
  return { errores: [], filas };
}

/** Reglas propias de cada tabla configurable. */
function reglasTabla(categoria: string, filas: Record<string, unknown>[]): string[] {
  const e: string[] = [];
  const repetidas = (clave: string) => {
    const vistos = new Set<string>();
    for (const f of filas) {
      const k = String(f[clave] ?? "").toUpperCase();
      if (vistos.has(k)) e.push(`«${f[clave]}» está repetido en la columna ${clave}.`);
      vistos.add(k);
    }
  };
  if (categoria === "lrb") {
    if (!filas.length) e.push("La tabla de amenazas necesita al menos una fila.");
    repetidas("clave");
    filas.forEach((f, i) => {
      if (Number(f.v_max) < Number(f.v_min)) e.push(`Fila ${i + 1}: la velocidad máxima es menor que la mínima.`);
    });
  }
  if (categoria === "hcp_plantilla") {
    if (!filas.length) e.push("La HCP necesita al menos un ítem.");
    repetidas("item");
    filas.forEach((f, i) => {
      if (f.min != null && f.max != null && Number(f.max) < Number(f.min)) e.push(`Fila ${i + 1}: Máx. menor que Mín.`);
    });
  }
  if (categoria === "rsa_criterios")
    filas.forEach((f, i) => {
      if (Number(f.c) >= Number(f.n)) e.push(`Fila ${i + 1}: c debe ser menor que n.`);
      if (f.M != null && Number(f.M) < Number(f.m)) e.push(`Fila ${i + 1}: M debe ser mayor o igual que m.`);
    });
  if (categoria === "sensorial")
    filas.forEach((f, i) => {
      if (Number(f.max) < Number(f.min)) e.push(`Fila ${i + 1}: Máx. menor que Mín.`);
    });
  return e;
}

/* ---------------------------------------------------------- validación --- */

export interface ValorNormalizado {
  /** Nuevo `valor` de la fila (undefined = no cambia). */
  valor?: string | null;
  /** Nuevo `activo` de la fila. */
  activo: boolean;
  /** Representación para el historial. */
  historial: string;
}

const texto = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const esSiNo = (v: unknown): boolean | null => (typeof v === "boolean" ? v : v === "si" || v === "sí" ? true : v === "no" ? false : null);

/** Valida un formato de número: solo {AAAA} y {N} (este una vez), letras, dígitos y - _ / . espacio. */
export function erroresFormato(formato: string): string[] {
  const e: string[] = [];
  if (!formato) return ["Escriba el formato del número (debe contener {N})."];
  if (formato.length > 40) e.push("El formato admite como máximo 40 caracteres.");
  if ((formato.match(/\{N\}/g) ?? []).length !== 1) e.push("El formato debe contener {N} (el correlativo) exactamente una vez.");
  const resto = formato.replace(/\{AAAA\}|\{N\}/g, "");
  if (/[{}]/.test(resto)) e.push("Solo se admiten las marcas {AAAA} y {N}.");
  else if (!/^[A-Za-z0-9\-_/. ]*$/.test(resto)) e.push("Use solo letras, dígitos, guion, guion bajo, barra, punto o espacio además de {AAAA} y {N}.");
  return e;
}

/** Ejemplo de número con un formato (para la pantalla). */
export function ejemploFormato(formato: string, digitos: number, anio: number, n: number): string {
  return formatearNumeroCotizacion(configNumeracion({ formato, digitos: String(digitos) }), anio, n);
}

/** Normaliza y valida la definición de un campo de recepción. */
export function normalizarCampo(codigo: string, etiqueta: string, entrada: unknown): { errores: string[]; def?: Omit<DefCampo, "activo">; activo: boolean } {
  const e: string[] = [];
  const d = (entrada && typeof entrada === "object" && !Array.isArray(entrada) ? entrada : {}) as Record<string, unknown>;
  const tipo = texto(d.tipo) as TipoCampo;
  if (!(TIPOS_CAMPO as readonly string[]).includes(tipo)) e.push(`Elija el tipo del campo (${TIPOS_CAMPO.join(", ")}).`);
  const obligatorio = esSiNo(d.obligatorio ?? false);
  if (obligatorio === null) e.push("«Obligatorio» debe ser sí o no.");
  const activo = esSiNo(d.activo ?? true);
  if (activo === null) e.push("«Activo» debe ser sí o no.");
  const ayuda = texto(d.ayuda);
  if (ayuda.length > 300) e.push("La ayuda admite como máximo 300 caracteres.");
  let opciones: Opcion[] = [];
  if (tipo === "lista") {
    if (!Array.isArray(d.opciones)) e.push("Indique las opciones de la lista.");
    else {
      opciones = d.opciones.map((o: any) => ({ valor: texto(o?.valor), etiqueta: texto(o?.etiqueta) || texto(o?.valor) }));
      if (!opciones.length) e.push("Una lista necesita al menos una opción.");
      if (opciones.length > 30) e.push("Como máximo 30 opciones.");
      if (opciones.some((o) => !o.valor)) e.push("Cada opción necesita su valor.");
      if (opciones.some((o) => o.valor.length > 60 || o.etiqueta.length > 120)) e.push("El valor de una opción admite 60 caracteres y su texto 120.");
      if (new Set(opciones.map((o) => o.valor)).size !== opciones.length) e.push("Hay opciones con el mismo valor.");
    }
  }
  const campo = codigo.split(".")[1] ?? "";
  if (campo === "clase_custodia" && (tipo !== "lista" || opciones.some((o) => !(CLASES_CUSTODIA as readonly string[]).includes(o.valor))))
    e.push(`El destino de la muestra (clase_custodia) es una lista cuyos valores solo pueden ser: ${CLASES_CUSTODIA.join(", ")}.`);
  if (e.length) return { errores: e, activo: activo ?? true };
  const def = { tipo, obligatorio: obligatorio!, opciones, ayuda };
  // La recepción debe entender lo que se guarda (mismo lector que usa al recibir).
  const json = jsonCampo(def);
  if (!leerCampo({ codigo, etiqueta, valor: json, activo: true }, laboratorioDe(codigo)))
    return { errores: ["La recepción no podría usar esta definición: revise el tipo y las opciones."], activo: activo! };
  return { errores: [], def, activo: activo! };
}

/** JSON con que se guarda un campo (sin claves vacías). */
export function jsonCampo(def: Omit<DefCampo, "activo">): string {
  const o: Record<string, unknown> = { tipo: def.tipo };
  if (def.obligatorio) o.obligatorio = true;
  if (def.tipo === "lista") o.opciones = def.opciones;
  if (def.ayuda) o.ayuda = def.ayuda;
  return JSON.stringify(o);
}

/**
 * Valida el nuevo valor según el tipo y devuelve cómo se guarda. Lista de
 * errores vacía = válido. `fila` es la fila actual (código, etiqueta).
 */
export function normalizarValor(
  def: DefValor,
  fila: { codigo: string; etiqueta: string },
  entrada: unknown,
  /** Categoría del parámetro (reglas propias de cada tabla). */
  categoria = "",
): { errores: string[]; valor?: ValorNormalizado } {
  switch (def.tipo) {
    case "entero": {
      const t = typeof entrada === "number" ? String(entrada) : texto(entrada);
      const n = Number(t);
      if (!/^-?\d+$/.test(t) || !Number.isSafeInteger(n)) return { errores: ["Escriba un número entero, sin decimales."] };
      if ((def.min != null && n < def.min) || (def.max != null && n > def.max))
        return { errores: [`El valor debe estar entre ${def.min ?? "—"} y ${(def.unidad === "año" ? def.max : def.max?.toLocaleString("es-CL")) ?? "—"}${def.unidad && def.unidad !== "año" ? ` ${def.unidad}` : ""}.`] };
      return { errores: [], valor: { valor: String(n), activo: true, historial: String(n) } };
    }
    case "porcentaje": {
      const n = leerPorcentaje(entrada);
      if (!Number.isFinite(n)) return { errores: ["Escriba el porcentaje como número, con coma decimal (p. ej. 12,5)."] };
      if (n < (def.min ?? 0) || n > (def.max ?? 100)) return { errores: [`El porcentaje debe estar entre ${def.min ?? 0} y ${def.max ?? 100}.`] };
      if (Math.abs(n * 10000 - Math.round(n * 10000)) > 1e-6) return { errores: ["Como máximo 4 decimales."] };
      const g = valorGuardado(n);
      return { errores: [], valor: { valor: g, activo: true, historial: g } };
    }
    case "sino": {
      const b = esSiNo(entrada);
      if (b === null) return { errores: ["Elija Sí o No."] };
      const g = b ? "si" : "no";
      return { errores: [], valor: { valor: g, activo: true, historial: g } };
    }
    case "opcion": {
      const t = texto(entrada);
      if (!def.opciones?.some((o) => o.valor === t)) return { errores: [`Elija una de las opciones: ${(def.opciones ?? []).map((o) => o.etiqueta).join(" · ")}.`] };
      return { errores: [], valor: { valor: t, activo: true, historial: t } };
    }
    case "multiple": {
      if (!Array.isArray(entrada) || entrada.some((x) => typeof x !== "string")) return { errores: ["Marque las opciones como una lista."] };
      const validas = new Set((def.opciones ?? []).map((o) => o.valor));
      const malas = entrada.filter((x) => !validas.has(x));
      if (malas.length) return { errores: [`Opciones desconocidas: ${malas.join(", ")}.`] };
      const g = (def.opciones ?? []).filter((o) => entrada.includes(o.valor)).map((o) => o.valor).join(",");
      return { errores: [], valor: { valor: g, activo: true, historial: g } };
    }
    case "formato": {
      const t = texto(entrada);
      const e = erroresFormato(t);
      if (e.length) return { errores: e };
      return { errores: [], valor: { valor: t, activo: true, historial: t } };
    }
    case "texto": {
      const t = texto(entrada);
      if (!t && def.requerido) return { errores: [`Escriba ${def.nombre.toLowerCase()}: no puede quedar vacío.`] };
      if (t.length > (def.largo ?? 200)) return { errores: [`Máximo ${def.largo ?? 200} caracteres (tiene ${t.length}).`] };
      if (t && def.rut && !validaRut(t)) return { errores: ["El RUT no es válido: revise los dígitos y el dígito verificador (p. ej. 12.345.678-5)."] };
      return { errores: [], valor: { valor: t, activo: true, historial: t || "(vacío)" } };
    }
    case "obligatorio": {
      const b = esSiNo(entrada);
      if (b === null) return { errores: ["Elija Sí o No."] };
      return { errores: [], valor: { activo: b, historial: b ? "si" : "no" } };
    }
    case "campo": {
      const r = normalizarCampo(fila.codigo, fila.etiqueta, entrada);
      if (r.errores.length || !r.def) return { errores: r.errores };
      const json = jsonCampo(r.def);
      return { errores: [], valor: { valor: json, activo: r.activo, historial: historialCampo(json, r.activo) } };
    }
    case "variante": {
      const d = (entrada && typeof entrada === "object" && !Array.isArray(entrada) ? entrada : { variante: entrada }) as Record<string, unknown>;
      const v = texto(d.variante);
      if (!esVariante(v)) return { errores: [`Elija el formulario: ${(def.opciones ?? []).map((o) => o.etiqueta).join(" · ")}.`] };
      const activo = esSiNo(d.activo ?? true);
      if (activo === null) return { errores: ["«Activo» es sí o no."] };
      return { errores: [], valor: { valor: v, activo, historial: historialVariante(v, activo) } };
    }
    case "tabla": {
      const r = normalizarTabla(def, entrada, categoria);
      if (r.errores.length || !r.filas) return { errores: r.errores };
      const json = JSON.stringify(r.filas);
      return { errores: [], valor: { valor: json, activo: true, historial: json } };
    }
    case "campo_prep": {
      const r = normalizarCampoPrep(entrada);
      if (r.errores.length || !r.def) return { errores: r.errores };
      const json = jsonCampoPrep(r.def);
      return { errores: [], valor: { valor: json, activo: r.activo, historial: historialCampo(json, r.activo) } };
    }
  }
}

/** Representación de un campo en el historial: su JSON con «activo». */
export function historialCampo(valor: string | null, activo: boolean): string {
  let d: Record<string, unknown> = {};
  try {
    d = valor ? JSON.parse(valor) : {};
  } catch {
    d = {};
  }
  return JSON.stringify({ ...d, activo });
}

/** Representación actual de una fila para el historial (para comparar y registrar «antes»). */
export function historialDeFila(def: DefValor, f: Fila): string {
  if (def.tipo === "obligatorio") return f.activo ? "si" : "no";
  if (def.tipo === "campo" || def.tipo === "campo_prep") return historialCampo(f.valor, f.activo);
  if (def.tipo === "variante") return historialVariante(f.valor ?? "", f.activo);
  return f.valor ?? "";
}

/** Representación de una variante en el historial: «lrb_disparos · activa». */
export function historialVariante(valor: string, activo: boolean): string {
  return `${valor} · ${activo ? "activa" : "inactiva"}`;
}

/** Errores del motivo (mismo criterio que los porcentajes de la tasa). */
export function erroresMotivo(motivo: unknown): string[] {
  const m = typeof motivo === "string" ? motivo.trim() : "";
  if (m.length < 5) return ["Indique el motivo del cambio (mínimo 5 caracteres)."];
  if (m.length > 500) return ["El motivo admite como máximo 500 caracteres."];
  return [];
}

/* ------------------------------------------------------- texto legible --- */

/** Texto legible de un valor guardado (tabla y historial). */
export function textoValor(def: DefValor, guardado: string | null | undefined): string {
  const v = guardado ?? "";
  switch (def.tipo) {
    case "entero":
      // Un año no lleva separador de miles.
      if (def.unidad === "año") return v === "" ? "—" : String(Number(v));
      return v === "" ? "—" : `${Number(v).toLocaleString("es-CL")}${def.unidad && def.unidad !== "dígitos" ? ` ${def.unidad}` : ""}`;
    case "porcentaje": {
      const n = Number(v.replace(",", "."));
      return v === "" || !Number.isFinite(n) ? "—" : `${n.toLocaleString("es-CL", { maximumFractionDigits: 4 })} %`;
    }
    case "sino":
    case "obligatorio":
      return siNoDe(v, false) ? "Sí" : "No";
    case "opcion":
      return def.opciones?.find((o) => o.valor === v.trim())?.etiqueta ?? (v || "—");
    case "multiple": {
      const marcados = v.toUpperCase().replace(/\s/g, "").split(",").filter(Boolean);
      return marcados.length ? marcados.map((m) => def.opciones?.find((o) => o.valor === m)?.etiqueta ?? m).join(", ") : "Ninguno";
    }
    case "formato":
    case "texto":
      return v || "—";
    case "variante": {
      const [valor, estado] = v.split(" · ");
      const etq = def.opciones?.find((o) => o.valor === valor.trim())?.etiqueta ?? (valor || "—");
      return estado ? `${etq}${estado.trim() === "inactiva" ? " (inactiva)" : ""}` : etq;
    }
    case "tabla": {
      const n = filasTabla(v).length;
      return n === 1 ? "1 fila" : `${n.toLocaleString("es-CL")} filas`;
    }
    case "campo_prep":
    case "campo": {
      let d: any = {};
      try {
        d = v ? JSON.parse(v) : {};
      } catch {
        return v || "—";
      }
      const tipo = d?.tipo === "equipo" ? "Equipo del laboratorio" : TIPO_CAMPO_ETIQUETA[d?.tipo as TipoCampo] ?? "Texto";
      const partes = [tipo + (d?.unidad ? ` (${d.unidad})` : "") + (d?.tipo === "lista" && Array.isArray(d?.opciones) ? `: ${d.opciones.map((o: any) => o?.etiqueta ?? o?.valor ?? o).join(" / ")}` : "")];
      partes.push(d?.obligatorio ? "obligatorio" : "opcional");
      if (d?.bloquea) partes.push("bloquea la captura");
      if (d?.activo === false) partes.push("inactivo");
      return partes.join(" · ");
    }
  }
}
