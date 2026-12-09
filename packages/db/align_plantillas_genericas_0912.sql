-- =============================================================================
-- LIMS IDIC · Diseño genérico para las plantillas de informe sin cuerpo (4.8.2) · Aiuken
-- =============================================================================
-- De las plantillas de informe sembradas desde el sistema actual, las de tipo
-- BOLETIN, IVC, PLANILLA y OTRO llegaban sin cuerpo: al emitir, el motor usaba el
-- cuerpo por defecto de su tipo y avisaba «no tiene cuerpo cargado».
--
-- Este fichero les da un diseño propio por tipo, con la estructura de las
-- plantillas completas:
--   · membrete institucional con número del documento, código y versión;
--   · datos de la OT, del cliente y de la muestra;
--   · tabla de resultados del motor (método, unidad, especificación y
--     condición cuando la OT se informa con cumplimiento);
--   · observaciones de la OT, si las hay;
--   · bloque de firmas (al emitir lo sustituyen las firmas del circuito de la
--     Matriz de firmas del tipo de documento);
--   · pie con el código, nombre y versión de la plantilla.
-- Solo usa variables y bloques que el motor resuelve (plantilla-render:
-- datosPlantilla y bloques de render). No incluye textos normativos propios del
-- IDIC: cada laboratorio puede ajustar el texto desde «Plantillas de informe»,
-- que guarda la versión anterior.
--
-- Idempotente: solo rellena donde el cuerpo está vacío; no pisa lo que ya
-- existe. align_cierre_permisos.sql (plantilla_sincronizar_versiones) registra
-- el cuerpo nuevo como versión vigente de cada plantilla.
-- =============================================================================

-- ------------------------------------------------------------------ BOLETIN ---
UPDATE plantilla_informe SET cuerpo_html = $cuerpo$<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Laboratorio de Ensayo y Calibración</span>
  </div>
  <div class="doc">
    <b>{{certificado.numero}}</b>
    <span>{{plantilla.repid}} &middot; {{plantilla.version}}</span>
  </div>
</div>

<h1>BOLETÍN DE ANÁLISIS</h1>
<p class="linea-acred">{{plantilla.nombre}}</p>

<h2>1. Antecedentes</h2>
<table class="meta">
  <tr><th>Cliente</th><td>{{cliente.razonSocial}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Atención</th><td>{{ot.solicitante}}</td><th>Orden de Trabajo</th><td>{{ot.codigo}}</td></tr>
  <tr><th>Fecha de recepción</th><td>{{ot.fechaRecepcion}}</td><th>Fecha de emisión</th><td>{{fecha}}</td></tr>
  <tr><th>Laboratorio</th><td>{{unidad.nombre}}</td><th>N.º de muestras</th><td>{{n_muestras}}</td></tr>
</table>
{{#si ot.descripcionTrabajo}}<p>{{ot.descripcionTrabajo}}</p>{{/si}}

<h2>2. Identificación de la muestra</h2>
{{tabla_muestras}}

<h2>3. Resultados</h2>
<p>Modalidad del informe: {{informe.modalidad_texto}}.</p>
{{tabla_resultados}}
{{#si veredicto_ot}}<p><b>Resultado global:</b> {{veredicto_ot}}</p>{{/si}}

{{#si ot.notas}}
<h2>4. Observaciones</h2>
<p>{{ot.notas}}</p>
{{/si}}

<p class="nota">Los resultados se refieren únicamente a las muestras ensayadas. Este documento no podrá ser
reproducido parcialmente sin la autorización escrita del Instituto.</p>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe de Laboratorio</div>
  <div class="firma"><span class="linea"></span>Jefe de Departamento</div>
</div>

<p class="nota">Formato {{plantilla.repid}} &middot; {{plantilla.nombre}} &middot; {{plantilla.version}}</p>$cuerpo$
 WHERE tipo = 'BOLETIN' AND coalesce(btrim(cuerpo_html), '') = '';

-- ---------------------------------------------------------------------- IVC ---
-- Informe de Verificación de Calidad: portada (OT, contrato, proveedor, ítem…),
-- resultados por secciones, inspección por atributos si la hay, referencias,
-- anexo fotográfico y conclusión (formato del tipo IVC en config-informe).
UPDATE plantilla_informe SET cuerpo_html = $cuerpo$<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Laboratorio de Ensayo y Calibración</span>
  </div>
  <div class="doc">
    <b>{{certificado.numero}}</b>
    <span>{{plantilla.repid}} &middot; {{plantilla.version}}</span>
  </div>
</div>

<h1>INFORME DE VERIFICACIÓN DE CALIDAD</h1>
<p class="linea-acred">{{plantilla.nombre}}</p>
{{portada}}

<table class="meta">
  <tr><th>Cliente</th><td>{{cliente.razonSocial}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Orden de Trabajo</th><td>{{ot.codigo}}</td><th>Fecha de emisión</th><td>{{fecha}}</td></tr>
</table>

<h2>Muestras verificadas</h2>
{{tabla_muestras}}

<h2>Resultados</h2>
{{tabla_resultados}}

{{#si aql.hay}}
<h2>Inspección por atributos (AQL)</h2>
{{tabla_aql}}
{{/si}}

{{referencias}}

{{anexo_fotografico}}

{{conclusion}}

{{#si ot.notas}}
<h2>Observaciones</h2>
<p>{{ot.notas}}</p>
{{/si}}

<div class="firmas">
  <div class="firma"><span class="linea"></span>Aprobación técnica</div>
  <div class="firma"><span class="linea"></span>Oficialización</div>
</div>

<p class="nota">Formato {{plantilla.repid}} &middot; {{plantilla.nombre}} &middot; {{plantilla.version}}</p>$cuerpo$
 WHERE tipo = 'IVC' AND coalesce(btrim(cuerpo_html), '') = '';

-- ----------------------------------------------------------------- PLANILLA ---
-- Planilla de respaldo o de resultados: documento de trabajo del laboratorio.
UPDATE plantilla_informe SET cuerpo_html = $cuerpo$<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Laboratorio de Ensayo y Calibración</span>
  </div>
  <div class="doc">
    <b>{{certificado.numero}}</b>
    <span>{{plantilla.repid}} &middot; {{plantilla.version}}</span>
  </div>
</div>

<h1>PLANILLA DE RESULTADOS</h1>
<p class="linea-acred">{{plantilla.nombre}}</p>

<table class="meta">
  <tr><th>Orden de Trabajo</th><td>{{ot.codigo}}</td><th>Fecha</th><td>{{fecha}}</td></tr>
  <tr><th>Cliente</th><td>{{cliente.razonSocial}}</td><th>Fecha de recepción</th><td>{{ot.fechaRecepcion}}</td></tr>
  <tr><th>Laboratorio</th><td>{{unidad.nombre}}</td><th>N.º de resultados</th><td>{{n_resultados}}</td></tr>
</table>

<h2>Muestras</h2>
{{tabla_muestras}}

<h2>Resultados</h2>
{{tabla_resultados}}

{{#si ot.notas}}
<h2>Observaciones</h2>
<p>{{ot.notas}}</p>
{{/si}}

<div class="firmas">
  <div class="firma"><span class="linea"></span>Analista responsable</div>
  <div class="firma"><span class="linea"></span>Revisado por</div>
</div>

<p class="nota">Formato {{plantilla.repid}} &middot; {{plantilla.nombre}} &middot; {{plantilla.version}}</p>$cuerpo$
 WHERE tipo = 'PLANILLA' AND coalesce(btrim(cuerpo_html), '') = '';

-- --------------------------------------------------------- OTRO y restantes ---
-- Informe de ensayo general. Cubre también cualquier otro tipo que quede sin
-- cuerpo (los de COTIZACION tienen su propio diseño y no se tocan).
UPDATE plantilla_informe SET cuerpo_html = $cuerpo$<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Laboratorio de Ensayo y Calibración</span>
  </div>
  <div class="doc">
    <b>{{certificado.numero}}</b>
    <span>{{plantilla.repid}} &middot; {{plantilla.version}}</span>
  </div>
</div>

<h1>INFORME DE ENSAYO</h1>
<p class="linea-acred">{{plantilla.nombre}}</p>

<h2>1. Antecedentes</h2>
<table class="meta">
  <tr><th>Cliente</th><td>{{cliente.razonSocial}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Atención</th><td>{{ot.solicitante}}</td><th>Orden de Trabajo</th><td>{{ot.codigo}}</td></tr>
  <tr><th>Fecha de recepción</th><td>{{ot.fechaRecepcion}}</td><th>Fecha de emisión</th><td>{{fecha}}</td></tr>
  <tr><th>Laboratorio</th><td>{{unidad.nombre}}</td><th>N.º de muestras</th><td>{{n_muestras}}</td></tr>
</table>
{{#si ot.descripcionTrabajo}}<p>{{ot.descripcionTrabajo}}</p>{{/si}}

<h2>2. Muestras sometidas a ensayo</h2>
{{tabla_muestras}}

<h2>3. Resultados</h2>
{{tabla_resultados}}
{{#si veredicto_ot}}<p><b>Resultado global:</b> {{veredicto_ot}}</p>{{/si}}

{{#si ot.notas}}
<h2>4. Observaciones</h2>
<p>{{ot.notas}}</p>
{{/si}}

<p class="nota">Los resultados se refieren únicamente a las muestras ensayadas y a las condiciones descritas.</p>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe de Laboratorio</div>
  <div class="firma"><span class="linea"></span>Jefe de Departamento</div>
</div>

<p class="nota">Formato {{plantilla.repid}} &middot; {{plantilla.nombre}} &middot; {{plantilla.version}}</p>$cuerpo$
 WHERE tipo NOT IN ('BOLETIN', 'IVC', 'PLANILLA', 'COTIZACION') AND coalesce(btrim(cuerpo_html), '') = '';

-- --------------------------------------------------------------- comprobación ---
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM plantilla_informe
   WHERE tipo <> 'COTIZACION' AND coalesce(btrim(cuerpo_html), '') = '';
  RAISE NOTICE 'Plantillas de informe sin cuerpo tras align_plantillas_genericas_0912: %', n;
END $$;
