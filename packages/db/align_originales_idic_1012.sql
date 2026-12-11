-- =============================================================================
-- LIMS IDIC · Formatos originales del IDIC en las plantillas (séptimo envío) · Aiuken
-- =============================================================================
-- El IDIC envió el 09-12-2026 los formatos vigentes de sus informes y
-- certificados (IDIC-PG09 Rev07 y sus anexos, LEM-PG01, LVM-PG01). Este fichero
-- da a las plantillas existentes una VERSIÓN NUEVA con el formato original y
-- crea las plantillas que faltaban:
--
--   PL-04 / PL-18  Informe de ensayo IDIC-PG09-Anexo02-02 Rev05 (IFINN, IFSL,
--                  IFTUV, PLAPI e IBC01 «Reporte»), con las reglas del instructivo
--                  Anexo 02-03 Rev04: «Por orden del Director» solo a clientes
--                  externos, logo del INN con más de la mitad de los ensayos
--                  acreditados y los no acreditados nombrados en las notas.
--   PL-05          IVC IDIC-PG09-Anexo01 Rev02 en todas las plantillas IVC.
--   PL-06          Informe técnico IDIC-PG09-Anexo07-01 Rev02 en las plantillas
--                  I.TECNICO genéricas.
--   PL-07          Certificado de control BPCH con el formato de los
--                  certificados que hoy emiten las sucursales (decisión 1):
--                  tabla «Pruebas físicas, ensayos o inspecciones · Parámetro de
--                  control · Nº de fallas · Condición» ({{tabla_control}}).
--   PL-08          Reporte de incumplimiento IDIC-PG09-Anexo06-02 Rev01, con una
--                  sola firma, la del Jefe de Sucursal o Delegación (decisión 2).
--   PL-09          Informe de inspección Anexo 04-02 Rev01 (SCCII) y del
--                  Organismo de Inspección Anexo 04-01 (ASTEC).
--   PL-10          Plantillas nuevas: Informe de rechazo del proceso de
--                  certificación (06-01), Informe de incumplimiento de armas
--                  (06-03), Certificado de aceptación cualitativa y Resumen de
--                  novedades del LVM, Boletín de ensayos, Certificado de medición
--                  (sin incertidumbre, decisión 3) e Informe técnico del LEM.
--   03-02 / 03-03  Reconocimiento de cuño (RECUN) y certificado de arma (CERTARMA).
--
-- Cómo cambia una plantilla: la versión VIGENTE pasa a RETIRADA y se crea una
-- versión nueva VIGENTE (origen «script», aprobada al aplicar) con la marca
-- [orig-idic-1012] en el motivo. Los documentos ya emitidos conservan la
-- versión con que se emitieron (certificado.plantilla_version_id). Si la
-- plantilla ya tiene una versión con la marca, no se toca: el fichero se puede
-- aplicar varias veces y no pisa lo que se edite después en pantalla. Volver
-- al formato anterior: Plantillas › Versiones › restaurar la versión previa.
--
-- Los formatos no llevan datos reales: solo estructura, títulos, códigos y
-- revisión, con variables. General: se aplica en demo, sin-demo y producción.
-- =============================================================================

BEGIN;

-- Todas las plantillas con su versión VIGENTE antes de crear las nuevas.
SELECT plantilla_sincronizar_versiones();

-- ------------------------------------------------------------- funciones ---
CREATE OR REPLACE FUNCTION fn_plantilla_version_original(
  p_repid text, p_tipo text, p_nombre_like text, p_cuerpo text, p_config jsonb, p_motivo text
) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  marca CONSTANT text := '[orig-idic-1012]';
  n integer := 0;
  r record;
  nueva uuid;
BEGIN
  FOR r IN
    SELECT p.id, p.tenant_id, p.config_informe, v.id AS vigente_id
      FROM plantilla_informe p
      LEFT JOIN plantilla_informe_version v ON v.plantilla_id = p.id AND v.estado = 'VIGENTE'
     WHERE p.repid = p_repid AND p.tipo = p_tipo AND p.deleted_at IS NULL
       AND (p_nombre_like IS NULL OR p.nombre ILIKE p_nombre_like)
       AND NOT EXISTS (SELECT 1 FROM plantilla_informe_version x WHERE x.plantilla_id = p.id AND x.motivo LIKE '%' || marca || '%')
  LOOP
    IF r.vigente_id IS NOT NULL THEN
      UPDATE plantilla_informe_version SET estado = 'RETIRADA', retirado_en = now() WHERE id = r.vigente_id;
    END IF;
    INSERT INTO plantilla_informe_version
      (tenant_id, plantilla_id, numero, cuerpo_html, config_informe, estado, motivo, origen, basada_en_id, aprobado_en)
    VALUES (r.tenant_id, r.id,
            (SELECT COALESCE(MAX(numero), 0) + 1 FROM plantilla_informe_version WHERE plantilla_id = r.id),
            p_cuerpo,
            CASE WHEN p_config IS NULL THEN r.config_informe ELSE COALESCE(r.config_informe, '{}'::jsonb) || p_config END,
            'VIGENTE', p_motivo || ' ' || marca, 'script', r.vigente_id, now())
    RETURNING id INTO nueva;
    -- Espejo de la vigente (lo que comprueba plantilla_sincronizar_versiones).
    UPDATE plantilla_informe p
       SET cuerpo_html = v.cuerpo_html, config_informe = v.config_informe
      FROM plantilla_informe_version v
     WHERE v.id = nueva AND p.id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION fn_plantilla_version_original(text, text, text, text, jsonb, text) IS
  'Séptimo envío IDIC (10-12-2026): nueva versión VIGENTE con el formato original en las plantillas que coinciden (REPID, tipo y nombre). Idempotente por la marca [orig-idic-1012].';

CREATE OR REPLACE FUNCTION fn_plantilla_crear_original(
  p_repid text, p_nombre text, p_tipo text, p_tipo_documento text, p_cuerpo text, p_config jsonb, p_motivo text
) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  n integer := 0;
  t record;
  pid uuid;
BEGIN
  FOR t IN
    SELECT tn.id FROM tenant tn
     WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = tn.id AND p.repid = p_repid AND p.deleted_at IS NULL)
  LOOP
    INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html, config_informe, tipo_documento)
    VALUES (t.id, p_repid, p_nombre, p_tipo, 'individual', 'v1', TRUE, p_cuerpo, p_config, p_tipo_documento)
    RETURNING id INTO pid;
    INSERT INTO plantilla_informe_version
      (tenant_id, plantilla_id, numero, cuerpo_html, config_informe, estado, motivo, origen, aprobado_en)
    VALUES (t.id, pid, 1, p_cuerpo, p_config, 'VIGENTE', p_motivo || ' [orig-idic-1012]', 'script', now());
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION fn_plantilla_crear_original(text, text, text, text, text, jsonb, text) IS
  'Séptimo envío IDIC (10-12-2026): crea por tenant una plantilla que no existía, con su versión 1 VIGENTE. No toca las que ya existen.';

-- -------------------------------------------------------------- formatos ---
CREATE TEMP TABLE _orig (clave text PRIMARY KEY, cuerpo text NOT NULL, config jsonb) ON COMMIT DROP;

-- Informe de ensayo · IDIC-PG09-Anexo02-02 Rev05 (instructivo Anexo 02-03 Rev04).
INSERT INTO _orig VALUES ('PG09-0202', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; {{departamento.nombre}} &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>O/T N.º {{ot.codigo}}</b>
    <span>IDIC-PG09-Anexo02-02 Rev05</span>
  </div>
</div>
{{#si informe.logo_inn}}<p class="linea-acred">Laboratorio de ensayo acreditado por el INN &middot; {{informe.acreditacion_numero}}</p>{{/si}}

<h1>INFORME DE ENSAYOS N.º {{certificado.numero}}</h1>

<h2>1. Antecedentes</h2>
<table class="meta">
  <tr><th>Cliente</th><td colspan="3">{{cliente.razonSocial}}</td></tr>
  <tr><th>Atención</th><td>{{ot.solicitante}}</td><th>Contacto</th><td>{{antecedentes.contacto}}</td></tr>
  <tr><th>Dirección</th><td colspan="3">{{cliente.direccion}}</td></tr>
  <tr><th>Fecha O/T</th><td>{{ot.fechaRecepcion}}</td><th>Fecha y hora de muestreo</th><td>{{antecedentes.muestreo}}</td></tr>
  <tr><th>Fecha de recepción del ítem</th><td>{{antecedentes.recepcion}}</td><th>Fecha y hora del análisis</th><td>{{antecedentes.analisis}}</td></tr>
  <tr><th>Fecha de emisión del informe</th><td colspan="3">{{fecha}}</td></tr>
</table>

<h2>2. Identificación de la muestra</h2>
{{identificacion_muestras}}

<h2>3. Identificación de normas, métodos y/o especificaciones técnicas</h2>
<h3>3.1. Normas y métodos</h3>
{{tabla_metodos}}
<h3>3.2. Especificaciones técnicas</h3>
{{#si ot.descripcionTrabajo}}<p>{{ot.descripcionTrabajo}}</p>{{/si}}
{{#no ot.descripcionTrabajo}}<p>No aplica.</p>{{/no}}

<h2>4. Resultados</h2>
{{tabla_resultados}}

<h2>5. Conclusiones y/u observaciones</h2>
{{conclusion_texto}}

<h2>6. Notas aclaratorias</h2>
<ul class="notas">
  <li>Los resultados de este informe solo son válidos para las muestras ensayadas, tal como se recibieron en el laboratorio.</li>
  <li>Este informe no puede reproducirse en forma parcial sin la autorización escrita del laboratorio.</li>
  <li>La decisión sobre la conformidad del producto corresponde al cliente; el laboratorio informa el resultado frente al requisito cuando este se indica.</li>
  {{#si informe.hay_no_acreditados}}<li>Ensayos no acreditados por el INN (*): {{informe.no_acreditados}}.</li>{{/si}}
  <li>Las muestras ensayadas se eliminan una vez emitido el informe; las contramuestras quedan en custodia del laboratorio durante el plazo que fija su procedimiento.</li>
</ul>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe de Laboratorio</div>
  <div class="firma"><span class="linea"></span>{{#si informe.por_orden_director}}Por orden del Director del IDIC &middot; {{/si}}Jefe {{departamento.nombre}}</div>
</div>

<p class="nota">Avenida Pedro Montt 2136, Santiago &middot; comercial@idic.cl</p>
$c$, '{"etiquetas": {"ensayo": "Ensayos", "requisito": "Requisito", "resultado": "Resultado", "veredicto": "Condición"}, "agrupacion": "muestra", "referencias": false, "columnaMetodo": false, "columnaUnidad": true, "anexoFotografico": false}');

-- IVC · IDIC-PG09-Anexo01 Rev02.
INSERT INTO _orig VALUES ('PG09-01', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; CGGERM Y CIMI &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>{{departamento.nombre}} &middot; {{seccion.nombre}} &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>{{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo01 Rev02</span>
  </div>
</div>

<h1>INFORME DE VERIFICACIÓN DE CALIDAD</h1>
{{portada}}

<div class="firmas">
  <div class="firma"><span class="linea"></span>Aprobación técnica &middot; Jefe de Sección</div>
  <div class="firma"><span class="linea"></span>Oficialización &middot; Jefe de Departamento</div>
</div>

<h2>Índice</h2>
<p>I. Antecedentes &middot; II. Material &middot; III. Trabajos efectuados &middot; IV. Resultados &middot; V. Conclusión</p>

<h2>I. Antecedentes</h2>
<table class="meta">
  <tr><th>Solicitante</th><td colspan="3">{{cliente.razonSocial}}</td></tr>
  <tr><th>Atención</th><td>{{ot.solicitante}}</td><th>O/T</th><td>{{ot.codigo}} &middot; {{ot.fechaRecepcion}}</td></tr>
</table>
{{#si ot.descripcionTrabajo}}<p>{{ot.descripcionTrabajo}}</p>{{/si}}

<h2>II. Material</h2>
{{tabla_muestras}}
{{identificacion_muestras}}

<h2>III. Trabajos efectuados</h2>
<p>Plan de muestreo, normas, métodos y especificaciones técnicas aplicadas:</p>
{{tabla_metodos}}

<h2>IV. Resultados</h2>
{{tabla_resultados}}
{{#si aql.hay}}
<h3>Inspección por atributos (AQL)</h3>
{{tabla_aql}}
{{/si}}
{{producto_terminado}}
{{referencias}}
<p class="nota">(1) Característica de calidad verificada. (2) Requisito de la especificación técnica. (3) Resultado obtenido. (4) Condición: correspondencia entre el requisito y el resultado, «Cumple» o «No cumple».</p>

<h2>V. Conclusión</h2>
{{conclusion_texto}}
<p class="nota">Los resultados de este informe solo son válidos para las muestras entregadas al laboratorio.</p>

{{anexo_fotografico}}
$c$, NULL);

-- Informe técnico · IDIC-PG09-Anexo07-01 Rev02.
INSERT INTO _orig VALUES ('PG09-0701', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; CGGERM Y CIMI &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>{{departamento.nombre}} &middot; {{seccion.nombre}} &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>{{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo07-01 Rev02</span>
  </div>
</div>

<h1>INFORME TÉCNICO N.º {{certificado.numero}}</h1>

<table class="meta">
  <tr><th>Título</th><td colspan="3">{{ot.descripcionTrabajo}}</td></tr>
  <tr><th>Propósito</th><td colspan="3">Informar los trabajos efectuados y sus resultados conforme a la orden de trabajo {{ot.codigo}}.</td></tr>
  <tr><th>Organismo solicitante</th><td colspan="3">{{cliente.razonSocial}}</td></tr>
  <tr><th>Material</th><td>{{n_muestras}} muestra(s)</td><th>Documento del solicitante</th><td>O/T {{ot.codigo}} &middot; {{ot.fechaRecepcion}}</td></tr>
  <tr><th>Fecha del trabajo</th><td>{{antecedentes.analisis}}</td><th>Lugar</th><td>{{unidad.nombre}} &middot; IDIC</td></tr>
  <tr><th>Fecha de elaboración</th><td colspan="3">{{fecha}}</td></tr>
</table>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Elaborado por</div>
  <div class="firma"><span class="linea"></span>Aprobación técnica</div>
  <div class="firma"><span class="linea"></span>Oficialización &middot; {{#si informe.por_orden_director}}Por orden del Director del IDIC &middot; {{/si}}Jefe de Departamento</div>
</div>

<h2>Resumen ejecutivo</h2>
{{conclusion_texto}}

<h2>I. Antecedentes</h2>
{{#si ot.notas}}<p>{{ot.notas}}</p>{{/si}}
{{#no ot.notas}}<p>No aplica.</p>{{/no}}

<h2>II. Identificación del material</h2>
{{tabla_muestras}}
{{identificacion_muestras}}

<h2>III. Metodología</h2>
{{tabla_metodos}}

<h2>IV. Trabajos efectuados</h2>
{{#si ot.descripcionTrabajo}}<p>{{ot.descripcionTrabajo}}</p>{{/si}}
{{#no ot.descripcionTrabajo}}<p>No aplica.</p>{{/no}}

<h2>V. Resultados</h2>
{{tabla_resultados}}

<h2>VI. Análisis de resultados</h2>
{{referencias}}
<p>Los resultados se analizan frente a los requisitos indicados en la tabla de resultados.</p>

<h2>VII. Conclusiones</h2>
{{conclusion_texto}}

<h2>VIII. Proposiciones</h2>
<p>No aplica.</p>

{{anexo_fotografico}}

<h3>Distribución</h3>
<p>1. {{cliente.razonSocial}} &middot; 2. {{unidad.nombre}} (archivo)</p>
$c$, NULL);

-- Certificado de control BPCH · formato de los certificados que emiten hoy las sucursales.
INSERT INTO _orig VALUES ('BPCH-CC', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Banco de Pruebas de Chile &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>Certificado N.º {{certificado.numero}}</b>
    <span>Fecha de emisión {{fecha}}</span>
  </div>
</div>

<h1>CERTIFICADO DE CONTROL</h1>

<table class="meta">
  <tr><th>Fecha de inspección</th><td>{{bpch.fecha_inspeccion}}</td><th>Tipo de actividad</th><td>{{bpch.origen}}</td></tr>
  <tr><th>Certificado N.º</th><td>{{certificado.numero}}</td><th>Resolución N.º</th><td>{{ot.numeroLey}}</td></tr>
  <tr><th>Empresa</th><td>{{bpch.empresa}}</td><th>RUT</th><td>{{bpch.rut}}</td></tr>
  <tr><th>Planta / lugar de inspección</th><td>{{bpch.lugar_inspeccion}}</td><th>Orden de trabajo</th><td>{{ot.codigo}}</td></tr>
  <tr><th>Elemento</th><td>{{bpch.elemento_generico}}</td><th>Tipo</th><td>{{bpch.elemento_especifico}}</td></tr>
  <tr><th>Clase / División UN</th><td>{{bpch.clase_un}}</td><th>Código Nacional de Control</th><td>{{bpch.cnc_dgmn}}</td></tr>
  <tr><th>Cantidad</th><td>{{bpch.tamano_lote_muestra}}</td><th>Lotes o producción inspeccionados</th><td>{{bpch.lote}}</td></tr>
</table>

{{tabla_control}}

<table class="meta">
  <tr><th>Condición final del elemento inspeccionado</th><td colspan="3"><b>{{bpch.condicion_final}}</b></td></tr>
  <tr><th>Fecha de vencimiento del producto</th><td>{{bpch.vencimiento_producto}}</td><th>Vigencia del certificado</th><td>{{bpch.vigencia_informe}}</td></tr>
  {{#si bpch.observaciones}}<tr><th>Observaciones</th><td colspan="3">{{bpch.observaciones}}</td></tr>{{/si}}
</table>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe de Sucursal &middot; Banco de Pruebas de Chile</div>
</div>

<ol class="notas">
  <li>En plantas fijas e internaciones, este certificado acredita la situación final del elemento inspeccionado.</li>
  <li>En las líneas de producción móviles (in situ), la condición se complementa con lo indicado en «Observaciones».</li>
  <li>Este certificado puede fotocopiarse solo si se reproduce íntegro.</li>
</ol>
$c$, NULL);

-- Reporte de incumplimiento · IDIC-PG09-Anexo06-02 Rev01 (una firma: Jefe de Sucursal o Delegación).
INSERT INTO _orig VALUES ('PG09-0602', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Banco de Pruebas de Chile &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>N.º {{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo06-02 Rev01</span>
  </div>
</div>

<h1>REPORTE DE INCUMPLIMIENTO</h1>

<table class="meta">
  <tr><th>DEL</th><td colspan="3">Subdirector del Banco de Pruebas de Chile</td></tr>
  <tr><th>AL</th><td colspan="3">Departamento Control de Armas y Explosivos &middot; Dirección General de Movilización Nacional</td></tr>
  <tr><th>C/I</th><td colspan="3">Autoridad Fiscalizadora (copia digital) &middot; SDBPCH Sección Control de Calidad &middot; {{unidad.nombre}} (copia digital)</td></tr>
  <tr><th>N.º SDBPCH</th><td>{{certificado.numero}}</td><th>Fecha</th><td>{{bpch.fecha_inspeccion}}</td></tr>
  <tr><th>Referencia</th><td colspan="3">{{bpch.documento}}</td></tr>
</table>

<p>En conformidad a lo dispuesto en el documento de referencia, se informa a US. (UD.) que el o los productos siguientes <b>NO CUMPLEN</b> con los requisitos de inspección. Los antecedentes del incumplimiento son los que se indican a continuación.</p>

<table class="meta">
  <tr><th>Área</th><td colspan="3">{{bpch.origen}}</td></tr>
  <tr><th>1. Dispuesto por</th><td colspan="3">{{bpch.procedimiento}}</td></tr>
  <tr><th>2. Empresa</th><td>{{bpch.empresa}}</td><th>RUT</th><td>{{bpch.rut}}</td></tr>
  <tr><th>3. LFF / LFM</th><td colspan="3">{{bpch.lugar_inspeccion}}</td></tr>
  <tr><th>4. N.º OT / fecha</th><td colspan="3">{{ot.codigo}} &middot; {{bpch.fecha_inspeccion}}</td></tr>
  <tr><th>5. Motivo del incumplimiento</th><td colspan="3">{{bpch.motivo}}</td></tr>
  <tr><th>6. Disposición legal</th><td colspan="3">Ley N.º 17.798.</td></tr>
</table>

<h2>7. Resumen del incumplimiento</h2>
<table class="rep">
  <thead><tr><th>Producto</th><th>Lote</th><th>Cantidad</th><th>Informe de inspección</th></tr></thead>
  <tbody><tr><td>{{bpch.elemento_especifico}}</td><td>{{bpch.lote}}</td><td>{{bpch.tamano_lote_muestra}}</td><td>{{bpch.informe_inspeccion}}</td></tr></tbody>
</table>
{{tabla_inspeccion}}
{{#si bpch.observaciones}}<p>{{bpch.observaciones}}</p>{{/si}}

<ul class="notas">
  <li>NOTA 1: Se adjuntan a la Casa Matriz del Banco de Pruebas de Chile los certificados de control, planillas de inspección y análisis, formularios, evidencia objetiva y otros antecedentes que justifican el incumplimiento.</li>
  <li>NOTA 2: La Sección Certificación de la Conformidad del Banco de Pruebas de Chile remitirá copia informativa a la empresa solo cuando el incumplimiento afecte la seguridad de los productos.</li>
</ul>

<p>Saluda a US. (UD.).</p>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe de la Sucursal o Delegación &middot; Banco de Pruebas de Chile</div>
</div>
$c$, NULL);

-- Informe de inspección · IDIC-PG09-Anexo04-02 Rev01 (sucursales y delegaciones).
INSERT INTO _orig VALUES ('PG09-0402', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Banco de Pruebas de Chile &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>N.º {{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo04-02 Rev01</span>
  </div>
</div>

<h1>INFORME DE INSPECCIÓN N.º {{certificado.numero}}</h1>

<table class="meta">
  <tr><th>Empresa</th><td>{{bpch.empresa}}</td><th>RUT</th><td>{{bpch.rut}}</td></tr>
  <tr><th>Dirección</th><td>{{bpch.direccion}}</td><th>Comuna</th><td>{{bpch.comuna}}</td></tr>
  <tr><th>Contacto</th><td colspan="3">{{bpch.contacto}}</td></tr>
  <tr><th>Origen del trabajo</th><td>{{bpch.origen}}</td><th>Esquema</th><td>{{bpch.esquema}}</td></tr>
  <tr><th>Documento</th><td>{{bpch.documento}}</td><th>Procedimiento de control</th><td>{{bpch.procedimiento}}</td></tr>
  <tr><th>Elemento genérico</th><td>{{bpch.elemento_generico}}</td><th>Elemento específico</th><td>{{bpch.elemento_especifico}}</td></tr>
  <tr><th>CNC-DGMN</th><td>{{bpch.cnc_dgmn}}</td><th>Clase / División UN &middot; N.º UN</th><td>{{bpch.clase_un}}</td></tr>
  <tr><th>Lugar de inspección</th><td>{{bpch.lugar_inspeccion}}</td><th>Fecha de inspección</th><td>{{bpch.fecha_inspeccion}}</td></tr>
  <tr><th>Orden de trabajo</th><td>{{ot.codigo}}</td><th>Inspectores</th><td>{{bpch.inspectores}}</td></tr>
  <tr><th>Identificación del lote</th><td>{{bpch.lote}}</td><th>Tamaño lote / muestra</th><td>{{bpch.tamano_lote_muestra}}</td></tr>
</table>

<h2>Resultados de la inspección</h2>
{{tabla_inspeccion}}

<table class="meta">
  <tr><th>Observaciones</th><td colspan="3">{{bpch.observaciones}}</td></tr>
  <tr><th>Vencimiento del producto</th><td>{{bpch.vencimiento_producto}}</td><th>Vigencia del informe</th><td>{{bpch.vigencia_informe}}</td></tr>
  <tr><th>Condición</th><td colspan="3"><b>{{bpch.condicion_final}}</b></td></tr>
</table>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe de Sucursal o Delegación &middot; Banco de Pruebas de Chile</div>
</div>

<h3>Distribución</h3>
<p>1. BPCH SCC &middot; 2. BPCH {{unidad.nombre}} (archivo)</p>
$c$, NULL);

-- Informe de inspección del Organismo de Inspección · IDIC-PG09-Anexo04-01 Rev00.
INSERT INTO _orig VALUES ('PG09-0401', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Banco de Pruebas de Chile &middot; Organismo de Inspección</span>
  </div>
  <div class="doc">
    <b>N.º {{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo04-01 Rev00</span>
  </div>
</div>

<h1>INFORME DE INSPECCIÓN N.º {{certificado.numero}}</h1>

<h2>1. Antecedentes</h2>
<table class="meta">
  <tr><th>Cliente</th><td>{{bpch.empresa}}</td><th>RUT</th><td>{{bpch.rut}}</td></tr>
  <tr><th>Dirección</th><td colspan="3">{{bpch.direccion}}</td></tr>
  <tr><th>Contacto</th><td colspan="3">{{bpch.contacto}}</td></tr>
  <tr><th>Lugar de inspección</th><td>{{bpch.lugar_inspeccion}}</td><th>Origen</th><td>{{bpch.origen}}</td></tr>
  <tr><th>Esquema</th><td>{{bpch.esquema}}</td><th>Documento</th><td>{{bpch.documento}}</td></tr>
  <tr><th>CNC-DGMN</th><td>{{bpch.cnc_dgmn}}</td><th>Organismo de inspección</th><td>{{bpch.organismo}}</td></tr>
  <tr><th>Fecha de inspección</th><td>{{bpch.fecha_inspeccion}}</td><th>Procedimiento</th><td>{{bpch.procedimiento}}</td></tr>
</table>

<h2>2. Identificación</h2>
<table class="meta">
  <tr><th>Elemento genérico</th><td>{{bpch.elemento_generico}}</td><th>Elemento específico</th><td>{{bpch.elemento_especifico}}</td></tr>
  <tr><th>Clase / División UN &middot; N.º UN</th><td>{{bpch.clase_un}}</td><th>Lote</th><td>{{bpch.lote}}</td></tr>
</table>

<h2>3. Normas</h2>
{{tabla_metodos}}

<h2>4. Resultados</h2>
{{tabla_inspeccion}}

<table class="meta">
  <tr><th>Observaciones</th><td colspan="3">{{bpch.observaciones}}</td></tr>
  <tr><th>Condición</th><td><b>{{bpch.condicion_final}}</b></td><th>Vigencia del informe</th><td>{{bpch.vigencia_informe}}</td></tr>
</table>

<div class="firmas">
  <div class="firma"><span class="linea"></span>{{#si informe.por_orden_director}}Por orden del Director del IDIC &middot; {{/si}}Jefe del Organismo de Inspección</div>
</div>

<h3>Distribución</h3>
<p>1. {{bpch.empresa}} &middot; 2. BPCH SCC (archivo)</p>
$c$, NULL);

-- Certificado de control · reconocimiento de cuño · IDIC-PG09-Anexo03-02 (Delegación N.º 11).
INSERT INTO _orig VALUES ('PG09-0302', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Banco de Pruebas de Chile &middot; Delegación N.º 11</span>
  </div>
  <div class="doc">
    <b>BPCH. DELEG. 11 N.º {{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo03-02</span>
  </div>
</div>

<h1>CERTIFICADO DE CONTROL &middot; RECONOCIMIENTO DE CUÑO</h1>

<table class="meta">
  <tr><th>Empresa</th><td>{{cliente.razonSocial}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Resolución</th><td>{{ot.numeroLey}}</td><th>Orden de trabajo</th><td>{{ot.codigo}}</td></tr>
  <tr><th>Fecha de emisión</th><td>{{fecha}}</td><th>Norma aplicada</th><td>Prescripciones C.I.P.</td></tr>
</table>

<h2>Identificación de la muestra</h2>
{{identificacion_muestras}}

<p>El Banco de Pruebas de Chile certifica que el material individualizado fue sometido a los controles que se indican, con los resultados siguientes.</p>

<h2>Resultados</h2>
<p>A) Inspección ocular &middot; B) Control dimensional &middot; C) Reconocimiento del cuño</p>
{{tabla_resultados}}

<h2>Conclusión</h2>
{{conclusion_texto}}

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe Delegación N.º 11 &middot; Banco de Pruebas de Chile</div>
  <div class="firma"><span class="linea"></span>Revisor e Inspector</div>
</div>
$c$, NULL);

-- Certificado de control de armas de fuego · IDIC-PG09-Anexo03-03 Rev02 (Delegación N.º 11).
INSERT INTO _orig VALUES ('PG09-0303', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Banco de Pruebas de Chile &middot; Delegación N.º 11</span>
  </div>
  <div class="doc">
    <b>Certificado N.º {{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo03-03 Rev02</span>
  </div>
</div>

<h1>CERTIFICADO DE CONTROL DE ARMAS DE FUEGO</h1>
<p>Ley N.º 17.798 sobre Control de Armas.</p>

<table class="meta">
  <tr><th>Nombre</th><td>{{arma.importador}}</td><th>Resolución DGMN</th><td>{{arma.resolucion}}</td></tr>
  <tr><th>Tipo de arma</th><td>{{arma.tipo}}</td><th>Clase</th><td>{{arma.clase}}</td></tr>
  <tr><th>Marca &middot; procedencia</th><td>{{arma.marca}} &middot; {{arma.pais}}</td><th>Modelo</th><td>{{arma.modelo}}</td></tr>
  <tr><th>N.º de serie</th><td>{{arma.serie}}</td><th>Calibre</th><td>{{arma.calibre}}</td></tr>
  <tr><th>Accesorios</th><td>{{arma.accesorios}}</td><th>Orden de trabajo</th><td>{{ot.codigo}} &middot; muestra {{arma.muestra}}</td></tr>
</table>

<h2>Asistencia técnica y reconocimiento de cuño</h2>
{{tabla_resultados}}
<table class="meta">
  <tr><th>Resultado</th><td><b>{{arma.resultado}}</b></td><th>Acuñación BPCH</th><td>{{arma.acunacion}}</td></tr>
  <tr><th>Fecha de inspección y emisión</th><td>{{arma.vigente_desde}}</td><th>Vigente hasta</th><td><b>{{arma.vigente_hasta}}</b></td></tr>
</table>

{{ibis_arma}}

<ol class="notas">
  <li>El presente certificado no acredita el dominio del arma, cuya inscripción es necesaria y obligatoria, ni autoriza su porte.</li>
  <li>El presente certificado acredita el estado del arma al momento de la inspección.</li>
  <li>Al transferir el arma, debe actualizarse el presente certificado.</li>
</ol>

{{qr_verificacion}}
<p>Verifique la autenticidad y la vigencia de este certificado con el código <b>{{certificado.codigo_verificacion}}</b> en {{arma.url_verificacion}}. La página pública no muestra datos personales.</p>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe Delegación N.º 11 &middot; Banco de Pruebas de Chile</div>
</div>
$c$, NULL);

-- Informe de rechazo del proceso de certificación · IDIC-PG09-Anexo06-01 Rev00 (nueva).
INSERT INTO _orig VALUES ('PG09-0601', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>{{departamento.nombre}} &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>IDIC {{departamento.codigo}} {{unidad.codigo}} N.º {{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo06-01 Rev00</span>
  </div>
</div>

<p>Santiago, {{fecha}}</p>
<p>Señor<br>{{ot.solicitante}}<br>{{cliente.razonSocial}}<br>Presente</p>
<p>De nuestra consideración:</p>
<p>De acuerdo con los antecedentes evaluados, informamos a usted el rechazo del proceso de certificación realizado. En los puntos siguientes se detalla la información generada por el proceso.</p>

<h2>1. Identificación</h2>
<table class="meta">
  <tr><th>a) Solicitante</th><td colspan="3">{{cliente.razonSocial}}</td></tr>
  <tr><th>b) O/T o Resolución</th><td colspan="3">{{ot.codigo}}{{#si ot.numeroLey}} &middot; {{ot.numeroLey}}{{/si}}</td></tr>
  <tr><th>c) Datos del producto</th><td colspan="3">{{bpch.elemento_generico}} &middot; {{bpch.elemento_especifico}} &middot; lote {{bpch.lote}}</td></tr>
  <tr><th>d) Alcance</th><td colspan="3">{{#si ot.descripcionTrabajo}}{{ot.descripcionTrabajo}}{{/si}}{{#no ot.descripcionTrabajo}}No aplica.{{/no}}</td></tr>
  <tr><th>e) Esquema aplicado</th><td colspan="3">{{bpch.esquema}}</td></tr>
  <tr><th>f) Documentos normativos</th><td colspan="3">{{bpch.documento}}</td></tr>
  <tr><th>g) Planta</th><td colspan="3">{{bpch.lugar_inspeccion}}</td></tr>
  <tr><th>h) Tipo de certificación</th><td colspan="3">{{bpch.procedimiento}}</td></tr>
  <tr><th>i) Fecha de evaluación</th><td colspan="3">{{bpch.fecha_inspeccion}}</td></tr>
</table>

<h2>2. Resolución</h2>
{{#si ot.numeroLey}}<p>{{ot.numeroLey}}</p>{{/si}}
{{#no ot.numeroLey}}<p>No aplica: OT directa, sin resolución de la DGMN.</p>{{/no}}

<h2>3. Antecedentes de la decisión</h2>
<h3>a) Resultados de ensayos y evaluaciones</h3>
{{tabla_resultados}}
<h3>b) Observaciones</h3>
{{#si bpch.observaciones}}<p>{{bpch.observaciones}}</p>{{/si}}
{{#no bpch.observaciones}}<p>No aplica.</p>{{/no}}
<h3>c) Incumplimiento</h3>
{{#si bpch.motivo}}<p>{{bpch.motivo}}</p>{{/si}}
{{#no bpch.motivo}}<p>No aplica.</p>{{/no}}

<h2>4. Decisión</h2>
{{conclusion_texto}}
<h3>Acciones y plazos</h3>
<p>Antes de la cancelación definitiva, usted dispone del plazo que fija el procedimiento, en días hábiles desde la recepción de esta comunicación, para presentar una apelación con los antecedentes que la sustenten. Revisados esos antecedentes, el Director del IDIC adoptará una decisión inapelable.</p>

<p>Sin otro particular, saluda atentamente a usted.</p>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Por orden del Director del IDIC</div>
</div>

<h3>Distribución</h3>
<p>1. {{cliente.razonSocial}} &middot; 2. {{unidad.nombre}} (archivo)</p>
$c$, '{"agrupacion": "muestra", "referencias": false, "anexoFotografico": false}');

-- Informe de incumplimiento de armas · IDIC-PG09-Anexo06-03 Rev00 (nueva, Delegación N.º 11).
INSERT INTO _orig VALUES ('PG09-0603', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Banco de Pruebas de Chile &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>N.º {{certificado.numero}}</b>
    <span>IDIC-PG09-Anexo06-03 Rev00</span>
  </div>
</div>

<h1>INFORME DE INCUMPLIMIENTO &middot; RES. {{ot.numeroLey}} &middot; OT {{ot.codigo}}</h1>

<h2>Antecedentes del producto</h2>
<table class="meta">
  <tr><th>Importador</th><td colspan="3">{{cliente.razonSocial}}</td></tr>
  <tr><th>C.I. / RUT</th><td>{{cliente.rut}}</td><th>Dirección</th><td>{{cliente.direccion}}</td></tr>
  <tr><th>Cantidad</th><td colspan="3">{{n_muestras}}</td></tr>
</table>
{{identificacion_muestras}}

<h2>Inspección técnica</h2>
<table class="meta">
  <tr><th>Área</th><td colspan="3">Internaciones</td></tr>
  <tr><th>Dispuesto por</th><td colspan="3">{{ot.numeroLey}}</td></tr>
  <tr><th>Empresa</th><td colspan="3">{{cliente.razonSocial}}</td></tr>
  <tr><th>LFF / LFM</th><td colspan="3">No aplica</td></tr>
  <tr><th>N.º OT / fecha</th><td colspan="3">{{ot.codigo}} &middot; {{ot.fechaRecepcion}}</td></tr>
  <tr><th>Disposición legal</th><td colspan="3">Ley N.º 17.798.</td></tr>
</table>

<h2>Resumen del incumplimiento</h2>
{{tabla_resultados}}
{{conclusion_texto}}

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe de la Sucursal o Delegación &middot; Banco de Pruebas de Chile</div>
</div>
$c$, '{"agrupacion": "muestra", "referencias": false, "anexoFotografico": false}');

-- Certificado de aceptación cualitativa · LVM-PG01-IT02-Anexo03 Rev03 (nueva).
INSERT INTO _orig VALUES ('LVM-0203', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>{{departamento.nombre}} &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>N.º {{certificado.numero}}</b>
    <span>LVM-PG01-IT02-Anexo03 Rev03</span>
  </div>
</div>

<p>{{unidad.nombre}}, {{fecha}}</p>

<h1>CERTIFICADO DE ACEPTACIÓN CUALITATIVA</h1>

<p>El Jefe de la Comisión Inspectora del IDIC certifica que el material que se detalla a continuación ha sido inspeccionado conforme a las especificaciones del contrato {{ot.ocNumero}}, orden de trabajo {{ot.codigo}}.</p>
{{#si ot.descripcionTrabajo}}<p>{{ot.descripcionTrabajo}}</p>{{/si}}

{{identificacion_muestras}}

<p>Se extiende el presente certificado, de acuerdo con el contrato indicado, para los fines de embarque y despacho del material requerido por {{cliente.razonSocial}}. No acredita la aceptación cuantitativa del material.</p>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe de Comisión IDIC</div>
</div>

<h3>Distribución</h3>
<p>1. {{cliente.razonSocial}} &middot; 2. Comisión IDIC</p>
$c$, NULL);

-- Resumen de novedades por vehículo · LVM-PG01-IT02-Anexo07 Rev00 (nueva).
INSERT INTO _orig VALUES ('LVM-0207', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; {{departamento.nombre}} &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>O/T {{ot.codigo}}</b>
    <span>LVM-PG01-IT02-Anexo07 Rev00</span>
  </div>
</div>

<h1>RESUMEN DE NOVEDADES</h1>

<table class="meta">
  <tr><th>Orden de trabajo</th><td>{{ot.codigo}}</td><th>Fecha de la O/T</th><td>{{ot.fechaRecepcion}}</td></tr>
  <tr><th>Cliente</th><td>{{cliente.razonSocial}}</td><th>Fecha del resumen</th><td>{{fecha}}</td></tr>
</table>

<h2>Identificación de los vehículos</h2>
{{identificacion_muestras}}

<h2>a. Inspección visual &middot; b. Funcionamiento dinámico &middot; c. Equipos</h2>
{{tabla_resultados}}

<h2>Observaciones</h2>
{{conclusion_texto}}

<div class="firmas">
  <div class="firma"><span class="linea"></span>Analista Vehículos Militares</div>
</div>
$c$, '{"agrupacion": "muestra", "referencias": false, "anexoFotografico": false}');

-- Boletín de ensayos · LEM-PG01-IT03-Anexo02 Rev00 (nueva).
INSERT INTO _orig VALUES ('LEM-0302', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Departamento Sistemas de Armas &middot; {{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>O/T {{ot.codigo}}</b>
    <span>LEM-PG01-IT03-Anexo02 Rev00</span>
  </div>
</div>

<h1>BOLETÍN DE ENSAYOS N.º {{certificado.numero}}</h1>

<h2>I. Generalidades</h2>
<table class="meta">
  <tr><th>Orden de trabajo N.º</th><td>{{ot.codigo}}</td><th>Fecha de recepción de la muestra</th><td>{{antecedentes.recepcion}}</td></tr>
  <tr><th>Fecha de emisión del boletín</th><td colspan="3">{{fecha}}</td></tr>
</table>
{{identificacion_muestras}}

<h2>II. Identificación del cliente</h2>
<table class="meta">
  <tr><th>Nombre</th><td>{{cliente.razonSocial}}</td><th>Solicitante</th><td>{{ot.solicitante}}</td></tr>
  <tr><th>Dirección</th><td colspan="3">{{cliente.direccion}}</td></tr>
</table>

<h2>III. Condiciones de ensayo</h2>
<table class="meta">
  <tr><th>Fecha de ensayo</th><td>{{antecedentes.analisis}}</td><th>Temperatura / HR media</th><td>{{antecedentes.condiciones}}</td></tr>
</table>
{{tabla_metodos}}

<h2>IV. Trabajo efectuado</h2>
{{#si ot.descripcionTrabajo}}<p>{{ot.descripcionTrabajo}}</p>{{/si}}
{{#no ot.descripcionTrabajo}}<p>No aplica.</p>{{/no}}

<h2>V. Resultado</h2>
{{tabla_resultados}}

<h2>VI. Conclusión</h2>
{{conclusion_texto}}

<ul class="notas">
  <li>Los resultados solo son válidos para las muestras ensayadas.</li>
  <li>Este boletín no puede reproducirse en forma parcial sin la autorización escrita del laboratorio.</li>
</ul>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe Laboratorio Ensayos Mecánicos</div>
  <div class="firma"><span class="linea"></span>Analista &middot; Laboratorio Ensayos Mecánicos</div>
</div>
$c$, '{"agrupacion": "muestra", "referencias": false, "columnaUnidad": true, "anexoFotografico": false}');

-- Certificado de medición · LEM-PG01-IT03-Anexo05 Rev00, sin incertidumbre (decisión 3, nueva).
INSERT INTO _orig VALUES ('LEM-0305', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>{{unidad.nombre}}</span>
  </div>
  <div class="doc">
    <b>O/T {{ot.codigo}}</b>
    <span>LEM-PG01-IT03-Anexo05 Rev00</span>
  </div>
</div>

<h1>CERTIFICADO DE MEDICIÓN N.º {{certificado.numero}}</h1>
<p>Orden de trabajo N.º {{ot.codigo}} &middot; {{ot.fechaRecepcion}}</p>

<h2>Identificación del sistema de medición</h2>
{{identificacion_muestras}}

<h2>Identificación del cliente</h2>
<table class="meta">
  <tr><th>Nombre</th><td>{{cliente.razonSocial}}</td><th>Solicitante</th><td>{{ot.solicitante}}</td></tr>
  <tr><th>Dirección</th><td colspan="3">{{cliente.direccion}}</td></tr>
</table>

<h2>Condición de la medición</h2>
<table class="meta">
  <tr><th>Fecha de la medición</th><td>{{antecedentes.analisis}}</td><th>Temperatura / HR</th><td>{{antecedentes.condiciones}}</td></tr>
</table>
{{tabla_metodos}}

<h2>Resultados de la medición</h2>
{{tabla_resultados}}
{{conclusion_texto}}

<p class="nota">La evaluación de los resultados entregados en el presente certificado es de exclusiva responsabilidad del cliente.</p>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Jefe Laboratorio Ensayos Mecánicos</div>
  <div class="firma"><span class="linea"></span>Analista &middot; Laboratorio Ensayos Mecánicos</div>
</div>

<p class="nota">Av. Pedro Montt N.º 2136, Santiago &middot; comercial@idic.cl</p>
$c$, '{"etiquetas": {"ensayo": "Identificación cota", "minimo": "Valor mínimo", "maximo": "Valor máximo", "resultado": "Valor medio"}, "agrupacion": "muestra", "referencias": false, "columnaUnidad": true, "anexoFotografico": false, "modalidadPorDefecto": "solo_resultados"}');

-- Informe técnico · LEM-PG01-IT03-Anexo04 Rev01 (nueva).
INSERT INTO _orig VALUES ('LEM-0304', $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>EJÉRCITO DE CHILE &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Departamento Sistemas de Armas &middot; Comité de Planificación de Calidad</span>
  </div>
  <div class="doc">
    <b>{{certificado.numero}}</b>
    <span>LEM-PG01-IT03-Anexo04 Rev01</span>
  </div>
</div>

<h1>INFORME TÉCNICO N.º {{certificado.numero}}</h1>

<table class="meta">
  <tr><th>Propósito del documento</th><td colspan="3">{{ot.descripcionTrabajo}}</td></tr>
  <tr><th>N.º O/T LIMS</th><td>{{ot.codigo}}</td><th>Fecha de O/T</th><td>{{ot.fechaRecepcion}}</td></tr>
  <tr><th>N.º orden de adquisición</th><td colspan="3">{{ot.ocNumero}}</td></tr>
  <tr><th>Proveedor</th><td colspan="3">{{cliente.razonSocial}} &middot; {{cliente.direccion}}</td></tr>
  <tr><th>Fecha del documento</th><td>{{fecha}}</td><th>Unidad IDIC</th><td>{{unidad.nombre}}</td></tr>
</table>
{{identificacion_muestras}}

<div class="firmas">
  <div class="firma"><span class="linea"></span>Aprobación técnica &middot; Jefe Sección Ensayos Mecánicos</div>
  <div class="firma"><span class="linea"></span>Oficialización &middot; Jefe Depto. Sistemas de Armas</div>
</div>

<h2>I. Antecedentes</h2>
{{#si ot.notas}}<p>{{ot.notas}}</p>{{/si}}
{{#no ot.notas}}<p>No aplica.</p>{{/no}}
<h2>II. Material</h2>
{{tabla_muestras}}
<h2>III. Introducción</h2>
{{tabla_metodos}}
<h2>IV. Trabajos efectuados</h2>
{{#si ot.descripcionTrabajo}}<p>{{ot.descripcionTrabajo}}</p>{{/si}}
{{#no ot.descripcionTrabajo}}<p>No aplica.</p>{{/no}}
<h2>V. Resultados</h2>
{{tabla_resultados}}
<h2>VI. Discusión</h2>
{{referencias}}
<p>No aplica.</p>
<h2>VII. Conclusión</h2>
{{conclusion_texto}}
{{anexo_fotografico}}
$c$, NULL);

-- ------------------------------------------- versiones en las existentes ---
-- PL-04 · informe de ensayo Anexo 02-02 Rev05 (LAM, LEM y planillas).
SELECT fn_plantilla_version_original(r, 'I.ENSAYO', NULL, o.cuerpo, o.config, 'IDIC-PG09-Anexo02-02 Rev05 (séptimo envío IDIC 09-12-2026).')
  FROM unnest(ARRAY['IFINN', 'IFSL', 'IFTUV']) r, _orig o WHERE o.clave = 'PG09-0202';
SELECT fn_plantilla_version_original('PLAPI', t, NULL, o.cuerpo, o.config, 'IDIC-PG09-Anexo02-02 Rev05 (séptimo envío IDIC 09-12-2026).')
  FROM unnest(ARRAY['PLANILLA', 'CERTIFICADO']) t, _orig o WHERE o.clave = 'PG09-0202';
-- PL-18 · IBC01 «Reporte»: el formato del informe de Alimentos (PG09A2-ALI) con el Anexo 02-02 Rev05.
SELECT fn_plantilla_version_original('IBC01', 'PLANILLA', 'Reporte', o.cuerpo,
       '{"etiquetas": {"ensayo": "Ensayos", "resultado": "Resultado"}, "agrupacion": "muestra", "referencias": false, "columnaMetodo": false, "columnaUnidad": true, "anexoFotografico": false, "modalidadPorDefecto": "solo_resultados"}'::jsonb,
       'IDIC-PG09-Anexo02-02 Rev05, formato del informe de Alimentos (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'PG09-0202';

-- PL-05 · IVC Anexo 01 Rev02 en todas las plantillas IVC.
SELECT fn_plantilla_version_original(r, 'IVC', NULL, o.cuerpo, NULL, 'IDIC-PG09-Anexo01 Rev02 (séptimo envío IDIC 09-12-2026).')
  FROM unnest(ARRAY['IVCOR', 'IVC01', 'YVC01', 'cecin', 'ceci2', 'AQL1', 'AQL2', 'cycpo', 'IVCTX', 'IVCTO', 'IVC2O', 'TXFAO']) r, _orig o
 WHERE o.clave = 'PG09-01';

-- PL-06 · informe técnico Anexo 07-01 Rev02 en las I.TECNICO genéricas.
SELECT fn_plantilla_version_original(r, 'I.TECNICO', NULL, o.cuerpo, NULL, 'IDIC-PG09-Anexo07-01 Rev02 (séptimo envío IDIC 09-12-2026).')
  FROM unnest(ARRAY['DAL01', 'ESC', 'Inf3', 'InfT1', 'InfT2', 'dal1e', 'dal2e', 'i2bas', 'inbas']) r, _orig o
 WHERE o.clave = 'PG09-0701';

-- PL-07 · certificados de control BPCH (formato de los certificados reales, decisión 1).
SELECT fn_plantilla_version_original(r, 'CERTIFICADO', NULL, o.cuerpo, NULL, 'Certificado de control BPCH con el formato de los certificados emitidos por las sucursales (séptimo envío IDIC 09-12-2026, decisión 1).')
  FROM unnest(ARRAY['inbas', 'i2bas', 'STGO1', 'ret2', 'RET2', 'SSTG2', 'SSTG3', 'SSTG4', 'VEL2', 'cervt']) r, _orig o
 WHERE o.clave = 'BPCH-CC';

-- PL-08 · reporte de incumplimiento Anexo 06-02 Rev01 (una firma, decisión 2).
SELECT fn_plantilla_version_original(r, 'I.TECNICO', NULL, o.cuerpo, NULL, 'IDIC-PG09-Anexo06-02 Rev01, firma del Jefe de Sucursal o Delegación (séptimo envío IDIC 09-12-2026, decisión 2).')
  FROM unnest(ARRAY['SCCID', 'SCCIN']) r, _orig o WHERE o.clave = 'PG09-0602';

-- PL-09 · informes de inspección Anexo 04-02 Rev01 (SCCII) y 04-01 Rev00 (ASTEC).
SELECT fn_plantilla_version_original('SCCII', 'I.TECNICO', NULL, o.cuerpo, NULL, 'IDIC-PG09-Anexo04-02 Rev01 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'PG09-0402';
SELECT fn_plantilla_version_original('ASTEC', 'I.TECNICO', NULL, o.cuerpo, NULL, 'IDIC-PG09-Anexo04-01 Rev00 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'PG09-0401';

-- Delegación N.º 11 · reconocimiento de cuño (03-02) y certificado de arma (03-03 Rev02).
SELECT fn_plantilla_version_original('RECUN', 'CERTIFICADO', NULL, o.cuerpo, NULL, 'IDIC-PG09-Anexo03-02 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'PG09-0302';
SELECT fn_plantilla_version_original('CERTARMA', 'CERTIFICADO', NULL, o.cuerpo, NULL, 'IDIC-PG09-Anexo03-03 Rev02 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'PG09-0303';

-- ------------------------------------------------ documentos del sistema ---
-- Oficio con el formato de los oficios del IDIC (PG09 Rev07: oficio conductor a Ejército y FF.AA.).
SELECT fn_plantilla_version_original('SIS-OFICIO', 'DOCUMENTO_SISTEMA', NULL, $c$
<p class="nota">PÚBLICO</p>
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>EJÉRCITO DE CHILE</b><span>CGGERM Y CIMI &middot; Instituto de Investigaciones y Control</span></div>
  <div class="doc"><b>IDIC {{unidad.codigo}} N.º {{oficio.numero}}</b><span>{{unidad.nombre}}</span></div>
</div>
<table class="meta"><tbody>
<tr><th>OBJ.</th><td>{{oficio.materia}}</td></tr>
{{#si oficio.referencias}}<tr><th>REF.</th><td>{{oficio.referencias}}</td></tr>{{/si}}
</tbody></table>
<p>SANTIAGO, {{oficio.fecha}}</p>
<p><b>DEL DIRECTOR DEL INSTITUTO DE INVESTIGACIONES Y CONTROL</b></p>
<p><b>AL {{oficio.destinatario}}</b></p>
{{#si oficio.con_cuerpo}}{{cuerpo_parrafos}}{{/si}}{{#no oficio.con_cuerpo}}<p>Remito a usted lo indicado en la referencia, para su conocimiento y fines que estime pertinentes.</p>{{/no}}
<p>Saluda a US.,</p>
{{#si oficio.con_distribucion}}<h3>DISTRIBUCIÓN</h3><table><thead><tr><th>Destinatario</th><th class="num">Ejemplares</th></tr></thead><tbody>{{filas_distribucion}}</tbody></table>{{/si}}
{{#si despacho.numero}}<p>Despachado por Oficina de partes: N.º {{despacho.numero}} del {{despacho.fecha}}.</p>{{/si}}
$c$, NULL, 'Formato de los oficios del IDIC: «DEL DIRECTOR … AL …», OBJ., REF. y DISTRIBUCIÓN (séptimo envío IDIC 09-12-2026).');

-- Acta de entrega de novedades del LVM (LVM-PG01-IT02 FORM02 Rev02 y Anexo07).
SELECT fn_plantilla_version_original('SIS-SVM-ACTA', 'DOCUMENTO_SISTEMA', NULL, $c$
<div class="membrete"><div class="escudo">IDIC</div><div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
<span>Ejército de Chile &middot; Departamento Sistemas de Armas &middot; Laboratorio Vehículos Militares</span></div>
<div class="doc"><b>O/T {{ot.codigo}}</b><span>LVM-PG01-IT02-FORM02 Rev02</span></div></div>
<h1>ACTA DE ENTREGA DE OBSERVACIONES</h1>
<p>En Santiago, a {{acta.fecha}}, se procedió a realizar la entrega de las observaciones de los vehículos inspeccionados de la orden de trabajo {{ot.codigo}} ({{ot.cliente}}), según la hoja de control del protocolo {{acta.hcp}}.</p>
<table class="meta"><tr><th>Tamaño del lote</th><td>{{lote.tamano}}</td><th>Vehículos inspeccionados</th><td>{{lote.inspeccionados}} de {{lote.muestra}}</td></tr></table>
<h2>Observaciones por vehículo</h2>
<table class="rep"><thead><tr><th>Vehículo (N.º chasis / matrícula)</th><th>Ítem</th><th>Clase</th><th>Descripción</th><th>Acción del proveedor</th></tr></thead><tbody>{{filas_novedades}}</tbody></table>
<h2>Evaluación del lote por clase de defecto</h2><ul>{{clases_lote}}</ul>
<p><b>Veredicto del lote: {{lote.veredicto}}.</b></p>
<p>PARA CONSTANCIA FIRMAN:</p>
<div class="firmas"><div class="firma"><span class="linea"></span>Representante de la empresa</div><div class="firma"><span class="linea"></span>Jefe de Comisión IDIC</div></div>
<h3>Distribución</h3><p>1. {{ot.cliente}} &middot; 2. Comisión IDIC</p>
$c$, NULL, 'LVM-PG01-IT02-FORM02 Rev02, acta de entrega de observaciones (séptimo envío IDIC 09-12-2026).');

-- Informe técnico de instrumento no calibrable (IDIC-PG09-Anexo07-01 Rev02).
SELECT fn_plantilla_version_original('SIS-MET-INF-NOCAL', 'DOCUMENTO_SISTEMA', NULL, $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>EJÉRCITO DE CHILE &middot; CGGERM Y CIMI &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Departamento Sistemas de Armas &middot; {{laboratorio.nombre}}</span></div>
  <div class="doc"><b>{{informe.numero}}</b><span>IDIC-PG09-Anexo07-01 Rev02</span></div>
</div>
<h1 class="compacta">INFORME TÉCNICO N.º {{informe.numero}}</h1>
<table class="meta compacta"><tbody>
<tr><th>Título</th><td>Instrumento no calibrable</td></tr>
<tr><th>Organismo solicitante</th><td>{{ot.cliente}} &middot; {{ot.solicitante}}</td></tr>
<tr><th>Material</th><td>{{instrumento.descripcion}} &middot; {{instrumento.marca_modelo}} &middot; serie {{instrumento.serie}}</td></tr>
<tr><th>Identificación especial</th><td>{{instrumento.id_especial}} &middot; capacidad {{instrumento.capacidad}} &middot; etiqueta {{instrumento.etiqueta}}</td></tr>
<tr><th>Documento del solicitante</th><td>O/T {{ot.codigo}} &middot; {{ot.fecha}}</td></tr>
<tr><th>Fecha del trabajo</th><td>{{instrumento.recepcion}}</td></tr>
<tr><th>Lugar</th><td>{{laboratorio.nombre}} ({{laboratorio.codigo}}) &middot; IDIC</td></tr>
<tr><th>Fecha de elaboración</th><td>{{informe.fecha_emision}}</td></tr>
</tbody></table>
<h2 class="compacta">I. Antecedentes · motivo por el que no se calibra</h2>{{motivo_parrafos}}
<h2 class="compacta">IV. Trabajos efectuados · hallazgos</h2>{{hallazgos_parrafos}}
<h2 class="compacta">VIII. Proposiciones</h2>{{recomendacion_parrafos}}
<div class="pie-hoja">
<table class="firmas-cert compacta"><tbody><tr>
<td><b>{{firmas.elabora_nombre}}</b><br>Elaborado por (metrólogo)<br>{{firmas.elabora_estado}}</td>
<td><b>{{firmas.emite_nombre}}</b><br>{{firmas.emite_cargo}} (aprobación técnica)<br>{{firmas.emite_estado}}</td>
</tr></tbody></table>
<p class="fin"><b>Fin del informe técnico</b></p>
</div>
$c$, NULL, 'IDIC-PG09-Anexo07-01 Rev02 (séptimo envío IDIC 09-12-2026).');

-- Informe técnico de Producción Nacional (IDIC-PG09-Anexo07-01 Rev02).
SELECT fn_plantilla_version_original('SIS-PN-INF-TEC', 'DOCUMENTO_SISTEMA', NULL, $c$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>EJÉRCITO DE CHILE &middot; CGGERM Y CIMI &middot; INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Banco de Pruebas de Chile &middot; Producción Nacional</span></div>
  <div class="doc"><b>{{doc.numero}}</b><span>IDIC-PG09-Anexo07-01 Rev02</span></div>
</div>
<h1>INFORME TÉCNICO N.º {{doc.numero}}</h1>
<table class="meta">
  <tr><th>Título</th><td colspan="3">Correlación de la relación de ventas con las actividades ejecutadas</td></tr>
  <tr><th>Fabricante</th><td>{{i.fabricante}}</td><th>RUT</th><td>{{i.rut}}</td></tr>
  <tr><th>RAF DGMN</th><td>{{i.raf}}</td><th>Línea</th><td>{{i.linea}}</td></tr>
  <tr><th>O/C operativa</th><td>{{i.oc}}</td><th>Año</th><td>{{i.anio}}</td></tr>
  <tr><th>Período</th><td>{{i.periodo}}</td><th>Relación de ventas</th><td>{{i.relacionVentas}}</td></tr>
  <tr><th>Fecha de elaboración</th><td>{{doc.fecha}}</td><th>Elaborado por</th><td>{{i.elaboro}}</td></tr>
</table>
<h2>Resumen ejecutivo</h2>
<p><b>{{i.conclusion}}</b></p>
<h2>V. Resultados</h2>
{{tabla_correlacion}}
<h2>VII. Conclusiones</h2>
<p><b>{{i.conclusion}}</b></p>
{{#si i.observaciones}}<p>{{i.observaciones}}</p>{{/si}}
{{#si i.requerimientoSucursal}}
<h2>Requerimiento técnico</h2>
<table class="meta">
  <tr><th>Solicitud a la Sucursal</th><td>{{i.requerimientoSucursal}}</td></tr>
  <tr><th>Respuesta de la Sucursal</th><td>{{i.respuestaSucursal}}</td></tr>
  <tr><th>¿Responde al requerimiento?</th><td>{{i.responde}}</td></tr>
</table>
{{/si}}
{{#si i.solicitudDgmn}}
<table class="meta">
  <tr><th>Solicitud a la DGMN</th><td>{{i.solicitudDgmn}}</td></tr>
  <tr><th>Respuesta de la DGMN</th><td>{{i.respuestaDgmn}}</td></tr>
</table>
{{/si}}
<h2>VIII. Proposiciones</h2>
{{#si i.propuestaTecnica}}<p>{{i.propuestaTecnica}}</p>{{/si}}
{{#no i.propuestaTecnica}}<p>No aplica.</p>{{/no}}
<h3>Distribución</h3>
<p>1. Departamento Comercial (DCO) &middot; 2. BPCH Producción Nacional (archivo)</p>
$c$, NULL, 'IDIC-PG09-Anexo07-01 Rev02 (séptimo envío IDIC 09-12-2026).');

-- ------------------------------------------------------ plantillas nuevas ---
-- PL-10 · los documentos que el LIMS no tenía.
SELECT fn_plantilla_crear_original('BPCH-RECH', 'BPCH · Informe de rechazo del proceso de certificación (IDIC-PG09-Anexo06-01)', 'OTRO', 'INFORME_RECHAZO', o.cuerpo, o.config, 'Plantilla nueva: IDIC-PG09-Anexo06-01 Rev00 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'PG09-0601';
SELECT fn_plantilla_crear_original('D11-INCARM', 'D11 · Informe de incumplimiento de armas (IDIC-PG09-Anexo06-03)', 'OTRO', 'INFORME_INCUMPLIMIENTO_ARMA', o.cuerpo, o.config, 'Plantilla nueva: IDIC-PG09-Anexo06-03 Rev00 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'PG09-0603';
SELECT fn_plantilla_crear_original('LVM-ACQ', 'LVM · Certificado de aceptación cualitativa (LVM-PG01-IT02-Anexo03)', 'CERTIFICADO', NULL, o.cuerpo, o.config, 'Plantilla nueva: LVM-PG01-IT02-Anexo03 Rev03 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'LVM-0203';
SELECT fn_plantilla_crear_original('LVM-RNOV', 'LVM · Resumen de novedades por vehículo (LVM-PG01-IT02-Anexo07)', 'I.TECNICO', NULL, o.cuerpo, o.config, 'Plantilla nueva: LVM-PG01-IT02-Anexo07 Rev00 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'LVM-0207';
SELECT fn_plantilla_crear_original('LEM-BOL', 'LEM · Boletín de ensayos (LEM-PG01-IT03-Anexo02)', 'BOLETIN', NULL, o.cuerpo, o.config, 'Plantilla nueva: LEM-PG01-IT03-Anexo02 Rev00 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'LEM-0302';
SELECT fn_plantilla_crear_original('LEM-CMED', 'LEM · Certificado de medición (LEM-PG01-IT03-Anexo05)', 'CERTIFICADO', NULL, o.cuerpo, o.config, 'Plantilla nueva: LEM-PG01-IT03-Anexo05 Rev00, sin incertidumbre (séptimo envío IDIC 09-12-2026, decisión 3).')
  FROM _orig o WHERE o.clave = 'LEM-0305';
SELECT fn_plantilla_crear_original('LEM-IT04', 'LEM · Informe técnico (LEM-PG01-IT03-Anexo04)', 'I.TECNICO', NULL, o.cuerpo, o.config, 'Plantilla nueva: LEM-PG01-IT03-Anexo04 Rev01 (séptimo envío IDIC 09-12-2026).')
  FROM _orig o WHERE o.clave = 'LEM-0304';

COMMIT;
