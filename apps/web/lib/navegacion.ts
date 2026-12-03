/**
 * navegacion.ts · mapa único del menú lateral (lo usan Sidebar y Topbar).
 *
 * Cada ítem declara el permiso que lo habilita (`perm`; con array basta UNO).
 * Si el usuario no lo tiene (y no es SUPERADMIN) el ítem no se muestra.
 * La seguridad real la impone el backend (PermisoGuard → 403).
 *
 * Rutas legacy duplicadas del catálogo (/metodos, /analitos, /gran-grupos,
 * /grupos) ya no aparecen: redirigen a su equivalente v2 (next.config.js).
 */
/**
 * Diseñador de flujos (contratos 4.1.5, 4.3.1, 4.5.1): siempre en
 * «Administración» para quien diseña (flujo.editar: Administración y Gestión de
 * Calidad). Ya no depende de NEXT_PUBLIC_MOTOR_FLUJOS_VISIBLE (lib/motorFlujos.ts).
 */

export type Perm = string | string[];
export interface ItemNav {
  href: string;
  label: string;
  icon: string;
  perm?: Perm;
  /**
   * Rama del organigrama a la que pertenece el módulo (con array basta UNA).
   * Si el usuario no trabaja en ella —ni la tiene bajo su mando— el ítem no se
   * muestra. El backend lo impone con @AmbitoUnidad.
   */
  ambito?: string | string[];
  /** palabras extra para el buscador del menú. */
  claves?: string;
}
export interface SeccionNav {
  id: string;
  title: string;
  icon: string;
  items: ItemNav[];
}

const ADMIN_ANY = ["admin.usuarios", "admin.estructura", "admin.roles", "admin.firmas", "admin.usuarios.departamento", "admin.firmas.departamento"];

export const NAV: SeccionNav[] = [
  {
    id: "inicio",
    title: "Inicio",
    icon: "⌂",
    items: [
      { href: "/inicio", label: "Mi bandeja", icon: "📥", claves: "pendientes tareas inicio home" },
      { href: "/dashboard", label: "Panel de indicadores", icon: "📊", claves: "kpi resumen dashboard" },
      { href: "/perfil", label: "Mi perfil · contraseña y 2FA", icon: "🔐", claves: "contraseña clave seguridad cambiar" },
      { href: "/firmas", label: "Mi firma", icon: "🖋", claves: "imagen firma firmas registradas" },
    ],
  },
  {
    id: "comercial",
    title: "Comercial",
    icon: "💼",
    items: [
      { href: "/clientes", label: "Clientes", icon: "🏢", perm: "cliente.ver" },
      { href: "/contactos", label: "Contactos", icon: "👤", perm: "cliente.ver" },
      { href: "/crm", label: "Oportunidades (CRM)", icon: "🎯", perm: "cotizacion.ver", claves: "crm pipeline" },
      { href: "/cotizaciones", label: "Cotizaciones", icon: "💲", perm: "cotizacion.ver" },
      { href: "/cotizaciones/nueva", label: "Nueva cotización", icon: "＋", perm: "cotizacion.crear", claves: "costeo" },
      // Sesiones de preproducción (frente S1): avisos de Comercial y validez por tipo de cliente y laboratorio.
      { href: "/cotizaciones/avisos", label: "Avisos comerciales", icon: "🔔", perm: "cotizacion.ver", claves: "facturar opi pendiente aceptadas sin ot" },
      { href: "/cotizaciones/validez", label: "Validez de cotizaciones", icon: "📅", perm: "cotizacion.ver", claves: "validez dias tipo de cliente laboratorio" },
      // Quinto envío IDIC (lote 3): proyecto del cliente (PROY/correlativo/año) en la cotización.
      { href: "/proyectos", label: "Proyectos", icon: "📁", perm: ["cotizacion.ver", "proyecto.gestionar"], claves: "proyecto proy ejercito cliente consolidado" },
      { href: "/seguimiento", label: "Seguimiento y envío", icon: "📮", perm: ["ot.seguimiento", "certificado.despachar", "certificado.entregar"], claves: "despacho recepcion dco plazo cliente envio guia entrega atraso" },
      { href: "/encuestas", label: "Encuestas de satisfacción", icon: "☺", perm: "encuesta.ver", claves: "postventa satisfaccion cliente" },
      // EP-00 9.2 (frente r4d): reclamos de clientes.
      { href: "/reclamos", label: "Reclamos", icon: "📣", perm: ["reclamo.ver", "reclamo.gestionar"], claves: "postventa reclamo cliente queja" },
      // Misma pantalla que «BPCH · Certificación › Internaciones» (puerta única): Comercial registra la resolución y la tasa.
      // En Comercial solo para quien trabaja en el Depto. Comercial; el BPCH la tiene en su sección.
      { href: "/bpch/internaciones", label: "Internaciones", icon: "🛃", perm: "bpch.internacion.ver", ambito: "DCO", claves: "aduana importacion sdbpch resolucion dgmn tasa" },
      // EP-06 6.23 (frente r4d): informe mensual de la tasa 1,5 %.
      { href: "/bpch/tasa-mensual", label: "Tasa 1,5 % mensual", icon: "🧮", perm: "bpch.tasa.gestionar", ambito: "DCO", claves: "tasa internacion informe mensual difusion" },
      // Frente f6: las listas de precio se leen con su permiso propio (Calidad las mantiene sin ver cotizaciones).
      { href: "/listas-precio", label: "Listas de precio", icon: "≣", perm: "lista_precio.ver" },
      { href: "/lista-precio-items", label: "Ítems de lista", icon: "🏷", perm: "lista_precio.ver" },
      { href: "/centros-costo", label: "Centros de costo", icon: "🏦", perm: "factura.ver" },
      { href: "/facturas", label: "Facturas", icon: "📄", perm: "factura.ver" },
      { href: "/pagos", label: "Pagos", icon: "💵", perm: "factura.ver" },
      { href: "/notas-credito", label: "Notas de crédito", icon: "🧾", perm: "factura.ver" },
      { href: "/proveedores", label: "Proveedores", icon: "🚚", perm: "proveedor.ver" },
      { href: "/ordenes-compra", label: "Órdenes de compra", icon: "🛒", perm: "compra.ver", claves: "oc abastecimiento" },
      { href: "/viaticos", label: "Viáticos", icon: "✈", perm: "factura.ver" },
    ],
  },
  {
    id: "laboratorio",
    title: "Laboratorio",
    icon: "🧪",
    items: [
      { href: "/ot", label: "Órdenes de trabajo", icon: "🗂", perm: "ot.ver", claves: "ot expediente" },
      { href: "/ot/nueva", label: "Registrar OT", icon: "＋", perm: "ot.crear" },
      { href: "/ordenes-internas", label: "Órdenes internas", icon: "🔀", perm: "ot.ver", claves: "derivacion muestreo otro laboratorio" },
      { href: "/cotizaciones/por-responder", label: "Cotizaciones por responder", icon: "💲", perm: "cotizacion.costear", claves: "costeo form05 form06 programa de trabajo fechas vb" },
      { href: "/muestras", label: "Muestras recibidas", icon: "🧫", perm: "muestra.ver", claves: "muestras recibidas por ot recepcion sello condicion ubicacion" },
      { href: "/especificaciones", label: "Especificaciones técnicas (E.T.)", icon: "📘", perm: "et.ver", claves: "eett et cliente requisito punto licitacion contrato rsa norma version" },
      { href: "/recepcion", label: "Bandeja de entrada del laboratorio", icon: "📬", perm: "muestra.crear", claves: "recepcion recepcionar muestras por recibir ot interna bpch" },
      { href: "/captura-ot", label: "Captura y revisión por OT", icon: "📈", perm: ["resultado.crear", "resultado.revisar", "resultado.aprobar"], claves: "revisar aprobar devolver especificación" },
      { href: "/instrumentos", label: "Datos de instrumentos", icon: "📟", perm: ["instrumento.importar", "instrumento.configurar"], claves: "csv txt xml importar archivo equipo lector carpeta automatica adquisicion" },
      { href: "/preparacion-trabajo", label: "Preparación del trabajo por aprobar", icon: "📝", perm: "ot.preparacion.aprobar", claves: "planilla de trabajo paquete tecnico proyecto de parrafo plan de inspeccion aprobar dsa" },
      { href: "/informes", label: "Emitir informe", icon: "🖨", perm: "certificado.emitir" },
      { href: "/informes/por-firmar", label: "Documentos por firmar", icon: "✒", perm: "documento.firmar", claves: "firma firmar oficializar revisar informe" },
      { href: "/informes/firma-fea", label: "Pendientes de firma FEA", icon: "🔏", perm: ["documento.firmar", "documento.fea.gestionar"], claves: "fea firmagob firma electronica avanzada pdf firmado certificado token" },
      { href: "/certificados", label: "Informes y certificados", icon: "📜", perm: "ot.ver", claves: "entrega anular reemitir" },
      { href: "/oficios", label: "Oficios conductores", icon: "✉", perm: "oficio.ver", claves: "oficio conductor vb despacho oficina de partes ivc informe tecnico rechazo ffaa" },
      { href: "/custodia", label: "Cadena de custodia", icon: "🔗", perm: "muestra.ver" },
      { href: "/equipos", label: "Equipos y calibración", icon: "⚙", perm: "equipo.ver" },
      { href: "/mantencion", label: "Mantención y gestión de equipos", icon: "🛠", perm: "equipo.ver", claves: "mantenimiento preventivo plan frecuencia calendario reporte cumplimiento correctiva costos" },
      { href: "/consumibles", label: "Consumibles · kardex", icon: "🧴", perm: "consumible.gestionar", claves: "stock reactivos lotes" },
      { href: "/consumibles/bodegas", label: "Bodegas e inventario valorizado", icon: "🏬", perm: "consumible.gestionar", claves: "bodega central sub-bodega traspaso inventario valorizado lote abastecimiento" },
      // Frente f1 · IDIC-PG06-IT02-FORM01: laboratorio crea, jefatura da V°B°, Abastecimiento (SAB) recibe y anota la O/C.
      { href: "/solicitudes-adquisicion", label: "Solicitudes de adquisición", icon: "🛒", perm: "adquisicion.ver", claves: "compra pedido sab abastecimiento orden de compra oc vb jefatura form01 pg06 reactivos insumos" },
      { href: "/municion", label: "Munición de prueba", icon: "🎯", perm: "municion.solicitar", ambito: "DSA", claves: "lrb lam d11 cartuchos orden interna balistica" },
      { href: "/qc", label: "Control de calidad (QC)", icon: "✔", perm: "resultado.ver" },
      // Recepción y Muestreo (alicuota.gestionar, sin resultado.ver) entran solo a la pestaña Alícuotas.
      { href: "/calidad", label: "Calidad: re-análisis, ISO 17025, POE y alícuotas", icon: "🏅", perm: ["resultado.ver", "alicuota.gestionar"], claves: "reanalisis advertencia acreditacion iso 17025 inn alcance poe sop procedimiento metodo alicuota submuestra porcion" },
      { href: "/no-conformidades", label: "No conformidades", icon: "⚠", perm: "nc.ver", claves: "nc accion correctiva capa calidad reclamo pnc tnc pg12" },
      // EP-05 8.2 (frente r4d): apelaciones de Informes de Rechazo.
      { href: "/apelaciones", label: "Apelaciones", icon: "⚖", perm: "apelacion.ver", claves: "apelacion rechazo lrb director" },
      { href: "/spc", label: "Control estadístico (SPC)", icon: "📉", perm: "resultado.ver" },
    ],
  },
  {
    id: "metrologia",
    title: "Metrología · LMT",
    icon: "⚖",
    items: [
      { href: "/metrologia", label: "Calibraciones", icon: "⚖", perm: "metrologia.ver", ambito: "SAM" },
      { href: "/metrologia/nueva", label: "Por calibrar", icon: "＋", perm: "metrologia.crear", ambito: "SAM" },
      { href: "/metrologia/config", label: "Configuración LMT", icon: "🎛", perm: "metrologia.config", ambito: "SAM" },
    ],
  },
  {
    // Frente BPCH G1 · Internación, Reinspección y Codificación Única (procesos sobre la OT).
    // BPCH_CERT = rama BPCH sin la Delegación Nº 11; BPCH_ASIGNADO = lo mismo más
    // las unidades con trabajo asignado (la D11 ve «Internaciones» si inspecciona alguna).
    id: "bpch",
    title: "BPCH · Certificación",
    icon: "✹",
    items: [
      { href: "/bpch/internaciones", label: "Internaciones", icon: "🛃", perm: "bpch.internacion.ver", ambito: ["BPCH_ASIGNADO", "DCO"], claves: "resolucion dgmn tasa importacion" },
      { href: "/bpch/requerimientos", label: "Requerimientos (OT sin cotización)", icon: "✎", perm: "bpch.requerimiento.ver", ambito: "BPCH_ASIGNADO", claves: "requerimiento oficio rpi ot sin cotizacion sucursal escalon" },
      { href: "/bpch/reinspecciones", label: "Reinspecciones", icon: "↻", perm: "bpch.reinspeccion.ver", ambito: "BPCH_ASIGNADO", claves: "traspaso vencimiento rechazo" },
      { href: "/bpch/codificacion", label: "Codificación Única", icon: "🗂", perm: "bpch.codificacion.ver", ambito: ["BPCH_CERT", "DCO"], claves: "cnc dgmn listado explosivos receso" },
      { href: "/bpch/produccion-nacional", label: "Producción Nacional", icon: "🏭", perm: "bpch.pn.ver", ambito: ["BPCH_CERT", "DCO"], claves: "raf fabricante o/c operativa programa inspecciones fiscalizacion" },
      { href: "/bpch/prototipos", label: "Prototipos", icon: "◇", perm: "bpch.prototipo.ver", ambito: "BPCH_ASIGNADO", claves: "aprobacion de tipo elemento nuevo" },
      { href: "/bpch/clasificaciones", label: "Clasificación de sustancias", icon: "⚛", perm: "bpch.clasificacion.ver", ambito: "BPCH_ASIGNADO", claves: "onu koenen tpt division explosiva" },
    ],
  },
  {
    id: "saec",
    title: "BPCH · SAEC",
    icon: "🛡",
    items: [
      { href: "/saec/ot", label: "Certificación de armas", icon: "🎯", perm: "arma.ver", ambito: "D11", claves: "d11 internacion resolucion acta acunacion certificado por arma entrega" },
      { href: "/saec/catalogos", label: "Catálogo de armas", icon: "🗂", perm: "arma.ver", ambito: "D11", claves: "marca modelo calibre cip pais" },
      { href: "/saec", label: "Evidencias", icon: "🧷", perm: "evidencia.ver", ambito: "D11" },
      { href: "/saec/donde-esta", label: "¿Dónde está la evidencia?", icon: "📍", perm: "evidencia.ver", ambito: "D11", claves: "buscar ubicacion estante caja serie hit ibis vaina proyectil prestamo fiscalia" },
      { href: "/saec/casos", label: "Casos", icon: "🗂", perm: "caso.ver", ambito: "D11", claves: "causa fiscalia ruc" },
      { href: "/saec/municion", label: "Munición de prueba", icon: "🧰", perm: "arma.ver", ambito: "D11", claves: "lotes inventario cartuchos lrb lam entrega" },
      { href: "/saec/armas", label: "Armas", icon: "🔫", perm: "arma.ver", ambito: "D11" },
      { href: "/saec/ibis", label: "IBIS · armas importadas", icon: "📥", perm: "ibis.ver", ambito: "D11" },
      { href: "/saec/verificar", label: "Verificar certificado", icon: "🔎" },
    ],
  },
  {
    id: "reportes",
    title: "Reportes y comunicación",
    icon: "📊",
    items: [
      // Zona de informes: reportes fijos (reemplazan a los Crystal Reports del sistema anterior) + documentos por OT.
      { href: "/zona-informes", label: "Zona de informes", icon: "🗂", perm: ["reporte.ver", "reporte.comercial.ver", "encuesta.ver"], claves: "informes crystal infgest listado gestion facturacion deudores tasa ot sin facturar tiempos certificados boletines encuestas satisfaccion trimestral" },
      { href: "/reportes", label: "Reportes · exportar", icon: "📊", perm: ["reporte.ver", "reporte.comercial.ver"], claves: "csv excel xlsx tabla dinamica grafico plantilla" },
      // Brecha §4.7.5: enlace a Metabase (bi.<dominio>), que se abre en otra pestaña.
      { href: "/bi", label: "Análisis e inteligencia de negocio (Metabase)", icon: "📈", perm: "reporte.ver", claves: "metabase bi tableros dashboard analisis inteligencia de negocio graficos" },
      { href: "/agenda", label: "Agenda de recursos y eventos", icon: "📅", perm: "agenda.ver", claves: "calendario reserva vehiculo sala reunion salida terreno disponibilidad costos recurrente" },
      { href: "/documentos/gestor", label: "Gestor documental", icon: "📂", perm: "documento.ver", claves: "carpetas versiones procedimientos instructivos archivos subir" },
      { href: "/documentos", label: "Buscador de documentos emitidos", icon: "🗄", perm: "ot.ver" },
      { href: "/auditoria", label: "Auditoría (bitácora)", icon: "🧾", perm: "audit.ver", claves: "audit log trazabilidad cambios quien" },
      { href: "/mensajeria/bandeja", label: "Mensajes internos", icon: "💬", perm: "mensaje.usar", claves: "bandeja mensaje interno adjunto urgente responder" },
      // Con correo.enviar o cotizacion.ver (API: mensajeria/alcance-correo.ts); cada correo según el alcance.
      { href: "/mensajeria", label: "Mensajería · correo", icon: "📧", perm: ["correo.enviar", "cotizacion.ver"], claves: "correo historial buscar remitente adjuntos urgencia" },
      { href: "/mensajeria/plantillas", label: "Plantillas de correo", icon: "✉", perm: "cotizacion.ver", claves: "plantilla etapa automatico aviso" },
    ],
  },
  {
    id: "maestras",
    title: "Tablas maestras",
    icon: "🗃",
    items: [
      { href: "/catalogo", label: "Índice del catálogo", icon: "🧭", perm: "catalogo.gestionar" },
      { href: "/catalogo/gran-grupos", label: "Grandes grupos", icon: "🗃", perm: "catalogo.gestionar" },
      { href: "/catalogo/grupos", label: "Grupos", icon: "📁", perm: "catalogo.gestionar" },
      { href: "/catalogo/subgrupos", label: "Subgrupos", icon: "🗂", perm: "catalogo.gestionar" },
      { href: "/catalogo/familias", label: "Familias · laboratorios", icon: "🏛", perm: "catalogo.gestionar" },
      { href: "/catalogo/elementos", label: "Elementos", icon: "🧱", perm: "catalogo.gestionar" },
      { href: "/catalogo/ensayos", label: "Ensayos · precios", icon: "🧪", perm: "catalogo.gestionar" },
      { href: "/catalogo/metodos", label: "Métodos", icon: "🔬", perm: "catalogo.gestionar" },
      { href: "/catalogo/analitos", label: "Analitos", icon: "⚗", perm: "catalogo.gestionar" },
      { href: "/catalogo/especificaciones", label: "Especificaciones", icon: "📐", perm: "catalogo.gestionar", claves: "limites minimo maximo" },
      { href: "/catalogo/paneles", label: "Paneles de ensayo", icon: "🧩", perm: "catalogo.gestionar", claves: "elemento metodo" },
      { href: "/catalogo/formulas", label: "Fórmulas de cálculo", icon: "𝑓", perm: "catalogo.gestionar" },
      { href: "/catalogo/pasos", label: "Pasos por método", icon: "🪜", perm: "catalogo.gestionar" },
      // Frente f5: tarifas del Sistema Comercial antiguo (se leen con tarifa.ver; se mantienen con catalogo.gestionar global).
      { href: "/catalogo/tarifas-hh", label: "Tarifas · horas hombre (HH)", icon: "⏱", perm: "tarifa.ver", claves: "tarifa hh hora hombre categoria valor hora costeo" },
      { href: "/catalogo/perfiles-hh", label: "Tarifas · perfiles HH", icon: "👷", perm: "tarifa.ver", claves: "tarifa hh perfil civil militar ajuste" },
      { href: "/catalogo/tarifas-hm", label: "Tarifas · horas máquina (HM)", icon: "⚙", perm: "tarifa.ver", claves: "tarifa hm hora maquina equipo eq valor hora" },
      { href: "/catalogo/servicios-primarios", label: "Tarifas · servicios primarios", icon: "🏷", perm: "tarifa.ver", claves: "tarifa servicio primario lps precio" },
    ],
  },
  {
    id: "configuracion",
    title: "Configuración del laboratorio",
    icon: "🛠",
    items: [
      { href: "/plantillas", label: "Plantillas de informe", icon: "📄", perm: "plantilla.ver" },
      // Formato de las plantillas sin pasar por «Emitir informe» (Gestión de Calidad: plantilla.gestionar).
      { href: "/plantillas/formato", label: "Plantillas de documentos", icon: "📐", perm: "plantilla.gestionar", claves: "formato informe columnas portada anexo numeracion" },
      // Repositorio con versiones: borrador, aprobación, historial, comparar, duplicar.
      { href: "/plantillas/versiones", label: "Versiones de plantillas", icon: "🗂", perm: ["plantilla.gestionar", "plantilla.aprobar"], claves: "version borrador aprobar historial membrete cuerpo html duplicar" },
      { href: "/qc/cepas", label: "Cepas de referencia", icon: "🧫", perm: "resultado.ver", claves: "atcc cepa qc microbiologia control positivo" },
      { href: "/formatos-informe", label: "Formatos de informe", icon: "🧾", perm: "catalogo.gestionar", claves: "veredicto occ oi dgmn" },
      { href: "/tipos-muestra", label: "Tipos de muestra", icon: "🌡", perm: "muestra.ver" },
      { href: "/limites", label: "Límites (clásico)", icon: "📏", perm: "metodo.ver" },
    ],
  },
  {
    id: "admin",
    title: "Administración",
    icon: "🔧",
    items: [
      { href: "/admin", label: "Panel de administración", icon: "🔧", perm: ADMIN_ANY },
      { href: "/admin/estructura", label: "Estructura (unidades)", icon: "🏛", perm: ["admin.estructura", "admin.usuarios"], claves: "organigrama departamentos laboratorios" },
      { href: "/admin/usuarios", label: "Usuarios", icon: "👥", perm: ["admin.usuarios", "admin.usuarios.departamento"] },
      { href: "/admin/roles", label: "Roles y permisos", icon: "🔑", perm: ["admin.roles", "admin.usuarios"] },
      { href: "/admin/firmas", label: "Matriz de firmas", icon: "✒", perm: ["admin.firmas", "admin.usuarios", "admin.firmas.departamento"] },
      // Módulo de diseño y simulación; los circuitos operativos son la Matriz de firmas y los pasos por método.
      { href: "/flujos", label: "Diseñador de flujos", icon: "⛓", perm: "flujo.editar", claves: "flujo bpm proceso etapas transiciones sla plazo simular workflow" },
      { href: "/admin/numeracion", label: "Numeración de documentos", icon: "№", perm: "documento.numeracion", claves: "correlativo numero informe certificado" },
      { href: "/admin/integracion", label: "API e integración", icon: "🔌", perm: ["integracion.tokens", "integracion.documentacion"], claves: "api rest swagger openapi token integracion servicio" },
      { href: "/admin/respaldos", label: "Respaldos", icon: "💾", perm: "admin.respaldos", claves: "backup copia de seguridad pg_dump restaurar respaldo" },
      { href: "/catalogo/parametros", label: "Parámetros del sistema", icon: "🎛", perm: "catalogo.gestionar", claves: "listas combos feriados dias habiles" },
      { href: "/config-correo", label: "Correo saliente", icon: "✉", perm: "admin.usuarios", claves: "smtp" },
      { href: "/usuarios", label: "Usuarios (vista clásica)", icon: "👤", perm: "admin.usuarios" },
      { href: "/permisos", label: "Catálogo de permisos", icon: "📋", perm: "admin.usuarios" },
    ],
  },
];

/** Lo que el menú necesita de GET /me/alcance para decidir los ámbitos. */
export interface AlcanceMenu {
  ambitos?: Record<string, boolean>;
  permisosPorAmbito?: Record<string, string[]>;
  /** Rutas ocultas por el parámetro «menu · ocultos» (módulos heredados que el IDIC no usa; R1, R10). */
  menuOculto?: string[];
}

/**
 * ¿El ítem cabe en el ámbito del usuario? Alcance por asignación: el permiso
 * del ítem tiene que valer DENTRO de la rama (`permisosPorAmbito`); no basta
 * con tenerlo por otro rol ni con ser «global» (SAEC solo admite el global de
 * Dirección, Subdirección, Superadministración y Lector/Auditor).
 * Mientras no llega /me/alcance no se oculta nada por este motivo (el backend
 * responde 403 igualmente). Es la misma regla que aplica @AmbitoUnidad.
 */
export function itemEnAmbito(i: ItemNav, alcance: AlcanceMenu | null | undefined): boolean {
  if (alcance?.menuOculto?.includes(i.href.toLowerCase())) return false;
  if (!i.ambito || !alcance?.ambitos) return true;
  const porAmbito = alcance.permisosPorAmbito;
  const perms = i.perm ? ([] as string[]).concat(i.perm) : [];
  return ([] as string[]).concat(i.ambito).some((c) => {
    if (alcance.ambitos?.[c] === false) return false;
    const validos = porAmbito?.[c];
    if (!validos || perms.length === 0) return true;
    return perms.some((p) => validos.includes(p));
  });
}

/** Busca el ítem de menú que mejor corresponde a una ruta (prefijo más largo). */
export function itemDeRuta(pathname: string): { seccion: SeccionNav; item: ItemNav } | null {
  let mejor: { seccion: SeccionNav; item: ItemNav } | null = null;
  for (const s of NAV) {
    for (const i of s.items) {
      if (pathname === i.href || pathname.startsWith(i.href + "/")) {
        if (!mejor || i.href.length > mejor.item.href.length) mejor = { seccion: s, item: i };
      }
    }
  }
  return mejor;
}

/** Normaliza texto para buscar sin tildes ni mayúsculas. */
export function normalizar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
