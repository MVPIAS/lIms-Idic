-- =============================================================================
-- LIMS IDIC · Documentos del sistema y correos con plantilla editable · Aiuken
-- =============================================================================
-- Hasta ahora 24 documentos (Metrología, SAEC/D11, oficio, documento de cobro,
-- tasa 1,5 %, listados BPCH, encuestas, solicitud de adquisición…) tenían el
-- formato escrito en el código, y las 8 plantillas de correo de Mensajería se
-- editaban sin historial. Este fichero:
--
--   · plantilla_uso: versión de plantilla con que se emitió cada documento del
--     sistema (los informes y certificados de OT la guardan en
--     certificado.plantilla_version_id; estos documentos no viven en esa tabla).
--   · Crea, por tenant, una plantilla de tipo DOCUMENTO_SISTEMA por documento
--     (REPID SIS-…) con su versión 1 VIGENTE (origen «inicial»): el formato que
--     tenía el código, escrito con variables. Rendida da el mismo documento.
--     Los documentos que siguen con el formato del código no tienen plantilla.
--   · correo_plantilla_version: versiones del asunto y del cuerpo de cada
--     plantilla de correo, con el mismo ciclo que las de documentos (borrador →
--     aprobación por otra persona → vigente; la anterior queda retirada). Las
--     existentes pasan a ser su versión 1 VIGENTE tal como están hoy.
--   · correo_enviado.plantilla_version_id: versión del correo con que salió
--     cada envío desde ahora (un disparador la toma de la vigente).
--
-- Aditivo e idempotente: no pisa plantillas ni versiones existentes, no cambia
-- documentos ya emitidos ni correos ya enviados. Se puede aplicar en
-- producción con datos reales. Permisos: redacta plantilla.gestionar, aprueba
-- plantilla.aprobar (ya existen).
-- Generado desde apps/api/src/plantillas-fijas (no editar a mano).
-- =============================================================================

BEGIN;

-- ------------------------------------------------ versión usada por documento ---
CREATE TABLE IF NOT EXISTS plantilla_uso (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES tenant(id),
  plantilla_version_id UUID NOT NULL REFERENCES plantilla_informe_version(id),
  entidad              VARCHAR(40)  NOT NULL,          -- tabla u objeto de origen (factura, oficio, met_calibracion…)
  entidad_id           VARCHAR(200) NOT NULL,          -- id del registro o clave compuesta (p. ej. FORM06:2026-11)
  emitido_por          UUID REFERENCES usuario(id),
  emitido_en           TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_uso           TIMESTAMPTZ NOT NULL DEFAULT now(),
  veces                INT NOT NULL DEFAULT 1,
  CONSTRAINT ux_plantilla_uso UNIQUE (plantilla_version_id, entidad, entidad_id)
);
CREATE INDEX IF NOT EXISTS idx_plantilla_uso_entidad ON plantilla_uso(tenant_id, entidad, entidad_id);
COMMENT ON TABLE plantilla_uso IS
  'Versión de plantilla con que se emitió cada documento del sistema (tipo DOCUMENTO_SISTEMA). Una fila por versión y registro.';

-- --------------------------------------------- plantillas de los documentos ---
-- 22 documentos con plantilla.
-- Siguen con el formato del código (sin plantilla):
--   · SIS-TASA-MENSUAL · Informe mensual de la tasa 1,5 %: Sale solo como tabla en pantalla y como Excel / CSV (una fila por tasa con su reparto); no tiene documento HTML ni PDF que dibuje el motor de plantillas. Cambiar sus columnas exige desarrollo.
--   · SIS-FORM05 · Formulario de costeo FORM05 y programa de trabajo FORM06: No tiene documento imprimible: el FORM05 y el FORM06 son formularios en pantalla del circuito de la cotización (respuesta del laboratorio) y el costeo lo calcula el código. El PDF de la cotización no los incluye porque el costeo es interno. Si el IDIC pide imprimirlos, primero hay que crear ese documento.

-- SIS-MET-CERT · Certificado de calibración (N hojas) (Metrología · calibración · LMT)
-- Solo presentación: El cálculo y las hojas de resultados (tablas propias de cada IT, paginadas según su alto, con observaciones y «Fin del certificado») siguen en el código y entran como el bloque {{hojas_resultados}}; la hoja 1 completa es editable.
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-MET-CERT', 'Certificado de calibración (N hojas)', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL, IDIC</b><span>Ejército de Chile · Laboratorio de Metrología</span></div>
  <div class="doc">{{logo_acreditacion}}<b>{{certificado.numero}}</b><span>{{#si certificado.acreditado}}Acreditación {{certificado.codigo_acreditacion}}{{/si}}</span></div>
</div>
<h1 class="compacta">{{certificado.titulo}}</h1>
<p class="paginacion">Página 1 de {{certificado.hojas}}</p>
<p class="linea-acred"><b>{{certificado.linea_acreditacion}}</b></p>
{{#si certificado.leyenda_reemplazo}}<p class="reemplaza"><b>{{certificado.leyenda_reemplazo}}</b></p>{{/si}}
<table class="meta compacta"><tbody>
  <tr><th>Orden de trabajo número</th><td>{{ot.numero}}</td><th>Fecha</th><td>{{ot.fecha}}</td><th>Fecha de emisión del certificado</th><td>{{certificado.fecha_emision}}</td></tr>
</tbody></table>
<h2 class="compacta">Identificación del instrumento calibrado</h2>
{{tabla_instrumento}}
<h2 class="compacta">Identificación del cliente</h2>
{{tabla_cliente}}
<h2 class="compacta">Condiciones de calibración</h2>
<table class="meta compacta"><tbody>
  <tr><th>Lugar de la calibración</th><td>{{calibracion.lugar}}</td></tr>
</tbody></table>
{{tabla_condiciones}}
<p class="nota legal">Los valores indicados corresponden a la temperatura y humedad relativa durante la calibración. Además, se indica los valores de incertidumbre del instrumento con que fue medido.{{#si calibracion.equivalencias_si}} {{calibracion.equivalencias_si}}{{/si}}</p>
{{tabla_metodo}}
<h2 class="compacta">Identificación del patrón</h2>
{{tabla_patrones}}
<h2 class="compacta">Resultados de la calibración</h2>
<p><b>Síntesis de la calibración:</b> {{#si calibracion.sintesis}}{{calibracion.sintesis}}{{/si}}{{#no calibracion.sintesis}}los resultados se presentan en la tabla de resultados.{{/no}}</p>
<div class="pie-hoja">
{{firmas_hoja1}}
<p class="nota legal">Los patrones utilizados en la calibración cuentan con trazabilidad a patrones nacionales y/o internacionales, los que a su vez están referidos a patrones primarios de acuerdo al Sistema Internacional de Unidades (SI).</p>
<p class="nota legal">El laboratorio de Calibración posee la competencia técnica y cumple con las exigencias de la norma NCh-ISO 17025 «Requisitos generales para la competencia de los Laboratorios de Ensayos y Calibración».</p>
<p class="nota legal">Los resultados de la calibración están referidos solo al ítem calibrado, al momento y condiciones en las cuales fueron efectuadas las mediciones.</p>
<p class="nota legal">Este Certificado de Calibración no puede ser reproducido total o parcialmente, excepto con el permiso del laboratorio emisor.</p>
<p class="nota legal">El laboratorio no asume responsabilidades por los daños posteriores a la calibración, ocasionados por el mal empleo del instrumento.</p>
</div>
{{hojas_resultados}}$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-MET-CERT' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-MET-CERT-LNF · Certificado de calibración del LNF (Metrología · calibración · LNF)
-- Solo presentación: Las hojas 3 a 6/7 y el anexo (tablas del motor ISO 376: deformaciones, interpolación, clasificación, incertidumbres y conversión a tonf) siguen en el código y entran como {{hojas_resultados}}; las hojas 1 y 2 son editables.
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-MET-CERT-LNF', 'Certificado de calibración del LNF', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$<!-- paginacion-propia -->

<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>LABORATORIO CUSTODIO DE PATRONES NACIONALES · MAGNITUD FUERZA</b><span>Instituto de Investigaciones y Control · Ejército de Chile</span></div>
  <div class="doc"><b>{{certificado.numero}}</b><span>{{certificado.marca_o_laboratorio}}</span></div>
</div>
<p class="linea-acred"><b>Página 1 de {{certificado.paginas}} <i>(Page 1 of {{certificado.paginas}})</i></b></p>
<h1 class="compacta">CERTIFICADO DE CALIBRACIÓN N° {{certificado.numero}} <i>(CALIBRATION CERTIFICATE)</i></h1>
{{#si certificado.leyenda_reemplazo}}<p class="reemplaza"><b>{{certificado.leyenda_reemplazo}}</b></p>{{/si}}
{{#si certificado.acreditacion}}<p class="linea-acred">Acreditado como laboratorio de calibración: {{certificado.acreditacion}} <i>(Accredited calibration laboratory: {{certificado.acreditacion}})</i></p>{{/si}}
<table class="meta compacta"><tbody>
<tr><th>Marca de calibración <i>(Calibration mark)</i></th><td>{{certificado.marca}}</td></tr>
<tr><th>Objeto <i>(Object)</i></th><td>{{instrumento.item}}</td></tr>
<tr><th>Fabricante <i>(Manufacturer)</i></th><td>{{instrumento.marca}}</td></tr>
<tr><th>Tipo <i>(Type)</i></th><td>{{instrumento.modelo}}</td></tr>
<tr><th>Número de serie <i>(Serial number)</i></th><td>{{instrumento.serie}}</td></tr>
<tr><th>Cliente <i>(Customer)</i></th><td>{{cliente.nombre}}</td></tr>
<tr><th>Número de orden <i>(Order No.)</i></th><td>{{cliente.orden}}</td></tr>
<tr><th>Número de páginas del certificado <i>(Number of pages of the certificate)</i></th><td>{{certificado.paginas}} páginas <i>({{certificado.paginas}} pages)</i></td></tr>
<tr><th>Fecha de calibración <i>(Date of calibration)</i></th><td>{{calibracion.fecha}}</td></tr>
</tbody></table>
<p class="nota legal">Este certificado de calibración documenta la trazabilidad metrológica a los patrones nacionales, que realizan las unidades de medida de acuerdo con el Sistema Internacional de Unidades (SI).</p><p class="nota legal"><i>This calibration certificate documents the metrological traceability to national standards, which realize the units of measurement according to the International System of Units (SI).</i></p>
{{#si certificado.acreditacion}}<p class="nota legal">La entidad de acreditación es firmante de los acuerdos multilaterales de la European co-operation for Accreditation (EA) y de la International Laboratory Accreditation Cooperation (ILAC) para el reconocimiento mutuo de los certificados de calibración.</p><p class="nota legal"><i>The accreditation body is signatory to the multilateral agreements of the European co-operation for Accreditation (EA) and of the International Laboratory Accreditation Cooperation (ILAC) for the mutual recognition of calibration certificates.</i></p>{{/si}}
<p class="nota legal">El usuario está obligado a recalibrar el instrumento a intervalos apropiados.</p><p class="nota legal"><i>The user is obliged to recalibrate the object at appropriate intervals.</i></p>
<div class="pie-hoja">
<p class="nota legal">Este certificado de calibración sólo puede ser difundido completamente y sin modificaciones. Los extractos o modificaciones requieren la autorización {{#si certificado.acreditacion}}de la entidad de acreditación y {{/si}}del laboratorio de calibración. Los certificados de calibración sin firma no son válidos.</p><p class="nota legal"><i>This calibration certificate may not be reproduced other than in full except with the permission of {{#si certificado.acreditacion}}both the accreditation body and {{/si}}the issuing laboratory. Calibration certificates without signature are not valid.</i></p>
<table class="meta compacta"><tbody><tr><th>Fecha de emisión <i>(Date)</i></th><td>{{certificado.fecha_emision}}</td></tr></tbody></table>
{{firmas}}
<p class="nota legal">Av. Pedro Montt N° 2136, Santiago, Región Metropolitana · Chile.</p>
</div>
<div class="salto-pagina"></div>

<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>LABORATORIO CUSTODIO DE PATRONES NACIONALES · MAGNITUD FUERZA</b><span>Instituto de Investigaciones y Control · Ejército de Chile</span></div>
  <div class="doc"><b>{{certificado.numero}}</b><span>{{certificado.marca_o_laboratorio}}</span></div>
</div>
<p class="linea-acred"><b>Página 2 de {{certificado.paginas}} <i>(Page 2 of {{certificado.paginas}})</i></b></p>
<h2 class="compacta">Identificación del sistema de medición calibrado <i>(Measurement system identification)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Instrumento <i>(Object)</i></th><td>{{instrumento.item}}</td></tr>
<tr><th>Marca <i>(Brand)</i></th><td>{{instrumento.marca}}</td></tr>
<tr><th>Modelo <i>(Model)</i></th><td>{{instrumento.modelo}}</td></tr>
<tr><th>Número de serie <i>(Serial number)</i></th><td>{{instrumento.serie}}</td></tr>
<tr><th>Identificación especial <i>(Special Id.)</i></th><td>{{instrumento.id_especial}}</td></tr>
<tr><th>Capacidad nominal <i>(Capacity)</i></th><td>{{instrumento.capacidad}}</td></tr>
<tr><th>Marca amplificador <i>(Amplifier)</i></th><td>{{amplificador.marca}}</td></tr>
<tr><th>Modelo amplificador <i>(Model)</i></th><td>{{amplificador.modelo}}</td></tr>
<tr><th>Número de serie <i>(Serial number)</i></th><td>{{amplificador.serie}}</td></tr>
<tr><th>Resolución <i>(Resolution)</i></th><td>{{instrumento.resolucion}}</td></tr>
<tr><th>Señal de cero <i>(Zero signal)</i></th><td>{{instrumento.senal_cero}}</td></tr>
<tr><th>Marca cable <i>(Cable brand)</i></th><td>{{cable.marca}}</td></tr>
<tr><th>Modelo <i>(Model)</i></th><td>{{cable.modelo}}</td></tr>
<tr><th>Largo <i>(Length)</i></th><td>{{cable.largo}}</td></tr>
</tbody></table>
<h2 class="compacta">Identificación del cliente <i>(Customer identification)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Nombre <i>(Name)</i></th><td>{{cliente.nombre}}</td></tr>
<tr><th>Solicitante <i>(Applicant)</i></th><td>{{cliente.solicitante}}</td></tr>
<tr><th>Dirección <i>(Address)</i></th><td>{{cliente.direccion}}</td></tr>
</tbody></table>
<h2 class="compacta">Condiciones de calibración <i>(Calibration environment)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Fecha de calibración <i>(Date)</i></th><td>{{calibracion.fecha}}</td></tr>
<tr><th>Tª media de calibración <i>(Mean T)</i></th><td>{{calibracion.temperatura}}</td></tr>
<tr><th>HRA media de calibración <i>(Mean RAH)</i></th><td>{{calibracion.humedad}}</td></tr>
<tr><th>Método de calibración <i>(Procedure)</i></th><td>{{calibracion.metodo}}</td></tr>
<tr><th>Documento o norma <i>(Standard)</i></th><td>{{#si calibracion.norma}}Basado en <i>(Based in)</i> {{calibracion.norma}}{{/si}}{{#no calibracion.norma}}-.-{{/no}}</td></tr>
</tbody></table>
<h2 class="compacta">Patrón nacional <i>(National standard)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Patrón <i>(Standard)</i></th><td>{{patron.nombre}}</td></tr>
<tr><th>Marca <i>(Brand)</i></th><td>{{patron.marca}}</td></tr>
<tr><th>Modelo <i>(Model)</i></th><td>{{patron.modelo}}</td></tr>
<tr><th>Número de serie <i>(Serial number)</i></th><td>{{patron.serie}}</td></tr>
<tr><th>Certificado <i>(Certificate number)</i></th><td>{{patron.certificado}}</td></tr>
<tr><th>Fecha de recalibración <i>(Date)</i></th><td>{{patron.recalibracion}}</td></tr>
<tr><th>Trazabilidad <i>(Traceability)</i></th><td>{{patron.trazabilidad}}</td></tr>
</tbody></table>
<h2 class="compacta">Resultados de la calibración <i>(Calibration results)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Síntesis de la calibración <i>(Summary)</i></th><td>Calibración efectuada en {{calibracion.sentido}}. Los resultados se presentan en las tablas adjuntas. La incertidumbre declarada es la incertidumbre expandida y se obtiene multiplicando la incertidumbre estándar por el factor de cobertura k = {{calibracion.k}}, de acuerdo con la guía EURAMET cg-4 «Uncertainty of Force Measurements». El valor del mensurando queda dentro del rango asignado de valores con una probabilidad del 95 %.</td></tr>
<tr><th>Rango calibrado <i>(Calibrated range)</i></th><td>({{calibracion.f_min}} a {{calibracion.f_max}}) kN</td></tr>
<tr><th>Accesorios usados en la calibración <i>(Calibration accessories)</i></th><td>{{accesorios}}</td></tr>
</tbody></table>
{{hojas_resultados}}$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-MET-CERT-LNF' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-MET-INF-NOCAL · Informe técnico de instrumento no calibrado (Metrología · calibración · LMT / LNF)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-MET-INF-NOCAL', 'Informe técnico de instrumento no calibrado', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL, IDIC</b><span>Ejército de Chile · Laboratorio de Metrología</span></div>
  <div class="doc"><b>{{informe.numero}}</b><span>Informe técnico</span></div>
</div>
<h1 class="compacta">INFORME TÉCNICO N° {{informe.numero}}</h1>
<p class="linea-acred"><b>Instrumento no calibrable · {{laboratorio.nombre}}</b></p>
<table class="meta compacta"><tbody>
<tr><th>Orden de trabajo</th><td>{{ot.codigo}}</td></tr><tr><th>Fecha de la OT</th><td>{{ot.fecha}}</td></tr><tr><th>Cliente</th><td>{{ot.cliente}}</td></tr><tr><th>Solicitante</th><td>{{ot.solicitante}}</td></tr>
<tr><th>Instrumento</th><td>{{instrumento.descripcion}}</td></tr><tr><th>Marca y modelo</th><td>{{instrumento.marca_modelo}}</td></tr><tr><th>Número de serie</th><td>{{instrumento.serie}}</td></tr>
<tr><th>Identificación especial</th><td>{{instrumento.id_especial}}</td></tr><tr><th>Capacidad</th><td>{{instrumento.capacidad}}</td></tr><tr><th>Etiqueta de custodia</th><td>{{instrumento.etiqueta}}</td></tr>
<tr><th>Recepción</th><td>{{instrumento.recepcion}}</td></tr><tr><th>Fecha de emisión</th><td>{{informe.fecha_emision}}</td></tr>
</tbody></table>
<h2 class="compacta">Motivo por el que no se calibra</h2>{{motivo_parrafos}}
<h2 class="compacta">Hallazgos</h2>{{hallazgos_parrafos}}
<h2 class="compacta">Recomendación</h2>{{recomendacion_parrafos}}
<div class="pie-hoja">
<table class="firmas-cert compacta"><tbody><tr>
<td><b>{{firmas.elabora_nombre}}</b><br>Metrólogo (elabora)<br>{{firmas.elabora_estado}}</td>
<td><b>{{firmas.emite_nombre}}</b><br>{{firmas.emite_cargo}} (emite)<br>{{firmas.emite_estado}}</td>
</tr></tbody></table>
<p class="fin"><b>Fin del informe técnico</b></p>
</div>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-MET-INF-NOCAL' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-SAEC-CERT · Certificado de evidencia y peritaje (SAEC / D11 · evidencias · SAEC)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-SAEC-CERT', 'Certificado de evidencia y peritaje', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Sistema de Armas, Evidencias y Certificados (SAEC)</span>
  </div>
  <div class="doc">
    <b>{{certificado.codigo}}</b>
    <span>Certificado de peritaje &middot; RF-K07</span>
  </div>
</div>

<h1>CERTIFICADO DE EVIDENCIA Y PERITAJE</h1>

<table class="meta">
  <tr><th>N.º de elemento (NUE)</th><td>{{evidencia.codigo}}</td><th>Fecha de emisión</th><td>{{fecha}}</td></tr>
  <tr><th>Tipo de elemento</th><td>{{evidencia.tipo}}</td><th>Estado actual</th><td>{{evidencia.estado}}</td></tr>
  <tr><th>Caso</th><td>{{caso.numero}}</td><th>Agencia de origen</th><td>{{caso.agencia}}</td></tr>
</table>

<h2>Identificación del elemento</h2>
<table class="meta">
  <tr><th>Descripción</th><td>{{evidencia.descripcion}}</td><th>N.º de evidencia (ESI)</th><td>{{evidencia.exhibitNumber}}</td></tr>
  <tr><th>Categoría</th><td>{{evidencia.categoria}}</td><th>Calibre</th><td>{{evidencia.calibre}}</td></tr>
  <tr><th>Código de barras</th><td>{{evidencia.codigoBarras}}</td><th>Ubicación actual</th><td>{{evidencia.ubicacion}}</td></tr>
  <tr><th>Procedencia</th><td>{{evidencia.procedencia}}</td><th>Organismo solicitante</th><td>{{evidencia.organismoSolicitante}}</td></tr>
</table>

{{#si arma.presente}}
<h2>Ficha registral del arma (DGMN)</h2>
<table class="meta">
  <tr><th>Serie</th><td>{{arma.serie}}</td><th>Tipo</th><td>{{arma.tipo}}</td></tr>
  <tr><th>Marca</th><td>{{arma.marca}}</td><th>Modelo</th><td>{{arma.modelo}}</td></tr>
  <tr><th>Calibre</th><td>{{arma.calibre}}</td><th>Estado registral</th><td>{{arma.estadoRegistral}}</td></tr>
  <tr><th>Inscripción DGMN</th><td>{{arma.inscripcionDgmn}}</td><th>Propietario registrado</th><td>{{arma.propietario}}</td></tr>
</table>
{{/si}}
{{#si arma.serieBorrada}}
<p class="nota">La serie de esta arma figura como BORRADA o adulterada. El número consignado, si lo hay,
procede de la restauración pericial del troquelado.</p>
{{/si}}

<h2>Resultado del peritaje balístico</h2>
{{tabla_peritajes}}

<h2>Coincidencias IBIS</h2>
{{tabla_hits}}

<h2>Cadena de custodia</h2>
{{tabla_custodia}}

<p class="nota">Este certificado acredita la trazabilidad del elemento identificado y el resultado del
peritaje registrado en el SAEC a la fecha de emisión. Los resultados se refieren exclusivamente al
elemento descrito. El documento no podrá ser reproducido parcialmente sin autorización escrita del
Instituto. Su autenticidad e integridad se comprueban en la dirección indicada al pie mediante el
código de verificación y el sello SHA-256.</p>

<div class="firmas">
  <div class="firma"><span class="linea"></span>Perito balístico responsable</div>
  <div class="firma"><span class="linea"></span>Jefe del Departamento de Balística</div>
</div>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-SAEC-CERT' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-SAEC-ACTA-SAL · Acta de salida de evidencia (SAEC / D11 · evidencias · SAEC)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-SAEC-ACTA-SAL', 'Acta de salida de evidencia', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta {{acta.codigo}}</title>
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
<h1>ACTA DE SALIDA DE EVIDENCIA · {{acta.codigo}}</h1>
<div class="sub">Instituto de Investigaciones y Control · Delegación Nº 11 · Banco de evidencias (SAEC)</div>
<table>
<tr><th>Evidencia</th><td>{{acta.evidencia}}</td></tr>
<tr><th>Tipo y descripción</th><td>{{acta.tipo_descripcion}}</td></tr>
<tr><th>Oficio de ingreso · RUC</th><td>{{acta.oficio_ruc}}</td></tr>
<tr><th>Organismo solicitante</th><td>{{acta.organismo_solicitante}}</td></tr>
<tr><th>Solicitante · documento</th><td>{{acta.solicitante}}</td></tr>
<tr><th>Motivo</th><td>{{acta.motivo}}</td></tr>
<tr><th>Plazo de devolución</th><td>{{acta.plazo_devolucion}}</td></tr>
<tr><th>Fecha y hora de salida</th><td>{{acta.fecha_salida}}</td></tr>
<tr><th>Entrega (custodio)</th><td>{{acta.entregado_por}}</td></tr>
<tr><th>Recibe</th><td>{{acta.receptor}}</td></tr>
{{#si acta.devuelto}}<tr><th>Reingreso</th><td>{{acta.reingreso}}</td></tr>{{/si}}
</table>
<div class="firmas"><div>Entrega · {{acta.firma_entrega}}</div><div>Recibe · {{acta.firma_recibe}}</div></div>
</body></html>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-SAEC-ACTA-SAL' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-SAEC-FICHA-TEST · Ficha de biblioteca de testigos (2 evidencias por arma) (SAEC / D11 · evidencias · SAEC)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-SAEC-FICHA-TEST', 'Ficha de biblioteca de testigos (2 evidencias por arma)', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$<div class="ficha">
  <div class="cab"><b>{{ficha.codigo}}</b><span>{{ficha.tipo}} · IDIC</span></div>
  {{codigo_barras}}
  <table>
    <tr><th>Arma · serie</th><td>{{ficha.serie}}</td></tr>
    <tr><th>Marca / modelo</th><td>{{ficha.marca_modelo}}</td></tr>
    <tr><th>Calibre</th><td>{{ficha.calibre}}</td></tr>
    <tr><th>OT</th><td>{{ficha.ot}}</td></tr>
    <tr><th>Fecha de disparo</th><td>{{ficha.fecha_disparo}}</td></tr>
    <tr><th>Nº IBIS</th><td>{{ficha.numero_ibis}}</td></tr>
    <tr><th>Resultado IBIS</th><td>{{ficha.resultado_ibis}}</td></tr>
    <tr class="ubic"><th>Ubicación</th><td>{{ficha.ubicacion}}</td></tr>
  </table>
</div>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-SAEC-FICHA-TEST' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-D11-GUIA · Guía de entrega de armas (SAEC / D11 · armas · D11)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-D11-GUIA', 'Guía de entrega de armas', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Guía {{guia.numero}}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:4px 6px;text-align:left}
  th{background:#eef2f6} .meta td{border:none;padding:2px 8px 2px 0}
  .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:28mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px}
  .barra{margin-bottom:10px;font-size:12px;color:#444} @media print{.barra{display:none} body{margin:12mm}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P (dos copias: una para el importador y otra para el expediente).</div>
<h1>GUÍA DE ENTREGA DE ARMAS Nº {{guia.numero}}</h1>
<div class="sub">Instituto de Investigaciones y Control · Banco de Pruebas de Chile · Delegación Nº 11</div>
<table class="meta">
  <tr><td><b>OT</b></td><td>{{ot.codigo}}</td><td><b>Resolución DGMN</b></td><td>{{ot.resolucion}}</td></tr>
  <tr><td><b>Importador</b></td><td>{{ot.importador}}</td><td><b>Fecha de entrega</b></td><td>{{guia.fecha}}</td></tr>
  <tr><td><b>Recibe</b></td><td>{{guia.receptor}}{{#si guia.receptor_documento}} · {{guia.receptor_documento}}{{/si}}</td>
      <td><b>Registró</b></td><td>{{guia.registrada_por}} · {{guia.registrada_en}}</td></tr>
</table>
<table><thead><tr><th>#</th><th>Código</th><th>Tipo</th><th>Marca</th><th>Modelo</th><th>Calibre</th><th>Nº de serie</th><th>Certificado</th></tr></thead>
<tbody>{{filas_armas}}</tbody></table>
<p>Total de armas entregadas: <b>{{guia.total_armas}}</b>.{{#si guia.observaciones}} Observaciones: {{guia.observaciones}}{{/si}}</p>
<div class="firmas"><div>Entrega · Delegación Nº 11</div><div>Recibe · {{guia.receptor}}</div></div>
</body></html>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-D11-GUIA' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-D11-ACTA-MUN · Acta de munición de prueba (SAEC / D11 · armas · D11)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-D11-ACTA-MUN', 'Acta de munición de prueba', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta {{acta.codigo}}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:18mm;color:#111;font-size:12px}
  h1{font-size:16px;margin:0 0 4px} .sub{color:#444;margin-bottom:12px}
  table{border-collapse:collapse;width:100%;margin-top:10px} th,td{border:1px solid #999;padding:5px 7px;text-align:left}
  th{background:#eef2f6;width:34%} .firmas{display:grid;grid-template-columns:1fr 1fr;gap:30mm;margin-top:28mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:4px} .barra{margin-bottom:10px;color:#444} @media print{.barra{display:none}}
</style></head><body>
<div class="barra">Imprima con Ctrl + P: una copia para el laboratorio y otra para la D11.</div>
<h1>ACTA DE MUNICIÓN DE PRUEBA · {{acta.codigo}}</h1>
<div class="sub">Instituto de Investigaciones y Control · Delegación Nº 11 → {{laboratorio.nombre}}</div>
<table>
<tr><th>Laboratorio solicitante</th><td>{{laboratorio.codigo_nombre}}</td></tr>
<tr><th>OT · ítem HCP</th><td>{{acta.ot_item}}</td></tr>
<tr><th>Norma · nivel</th><td>{{acta.norma_nivel}}</td></tr>
<tr><th>Calibre</th><td>{{acta.calibre}}</td></tr>
<tr><th>Masa de bala (g) · velocidad (m/s)</th><td>{{acta.masa_velocidad}}</td></tr>
<tr><th>Cartuchos pedidos</th><td>{{acta.pedidos}}</td></tr>
<tr><th>Lote de origen</th><td>{{acta.lote}}</td></tr>
<tr><th>Entregados</th><td>{{acta.entregados}}</td></tr>
<tr><th>Usados</th><td>{{acta.usados}}</td></tr>
<tr><th>Devueltos</th><td>{{acta.devueltos}}</td></tr>
<tr><th>Entregó · fecha</th><td>{{acta.entrego}}</td></tr>
<tr><th>Cerró · fecha</th><td>{{acta.cerro}}</td></tr>
</table>
<div class="firmas"><div>Entrega · Delegación Nº 11</div><div>Recibe · {{laboratorio.codigo}}</div></div>
</body></html>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-D11-ACTA-MUN' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-D11-ETIQ · Etiquetas de evidencia de la OT (SAEC / D11 · armas · D11)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-D11-ETIQ', 'Etiquetas de evidencia de la OT', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$<div class="etiqueta">
  <div class="cab"><b>{{ot.codigo}}</b><span>BPCH · Delegación Nº 11</span></div>
  {{codigo_barras}}
  <div class="txt">{{arma.tipo}} {{arma.marca}} {{arma.modelo}}</div>
  <div class="txt">Serie {{arma.serie}} · {{arma.calibre}}</div>
</div>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-D11-ETIQ' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-OFICIO · Oficio conductor (Transversal · oficios · Todas)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-OFICIO', 'Oficio conductor', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<h3>Instituto de Investigaciones y Control del Ejército de Chile</h3>
<p>{{unidad.nombre}} ({{unidad.codigo}})</p>
<h1>OFICIO {{oficio.numero}}</h1>
<p>Santiago, {{oficio.fecha}}</p>
<table><tbody>
<tr><th>OBJ.</th><td>{{oficio.materia}}</td></tr>
{{#si oficio.referencias}}<tr><th>REF.</th><td>{{oficio.referencias}}</td></tr>{{/si}}
<tr><th>A</th><td>{{oficio.destinatario}}</td></tr>
</tbody></table>
{{#si oficio.con_cuerpo}}{{cuerpo_parrafos}}{{/si}}{{#no oficio.con_cuerpo}}<p>Remito a usted lo indicado en la referencia, para su conocimiento y fines que estime pertinentes.</p>{{/no}}
{{#si oficio.con_distribucion}}<h3>Distribución</h3><table><thead><tr><th>Destinatario</th><th class="num">Ejemplares</th></tr></thead><tbody>{{filas_distribucion}}</tbody></table>{{/si}}
{{#si despacho.numero}}<p>Despachado por Oficina de partes: Nº {{despacho.numero}} del {{despacho.fecha}}.</p>{{/si}}$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-OFICIO' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-COBRO · Documento de cobro (no tributario) (Facturación · DCO)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-COBRO', 'Documento de cobro (no tributario)', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>{{emisor.nombre_membrete}}</b>
    <span>RUT {{emisor.rut}} &middot; {{emisor.giro}}</span>
  </div>
  <div class="doc">
    <b>{{factura.numero}}</b>
    <span>Documento de cobro</span>
  </div>
</div>

<h1>DOCUMENTO DE COBRO</h1>
<h2>No es un documento tributario electrónico</h2>
<p>Este documento informa el cobro de los servicios. La factura electrónica (DTE) la emite el sistema de facturación del IDIC{{#si factura.pendiente}}; el número de este documento es provisional hasta que se emita{{/si}}.</p>

<table class="meta">
  <tr><th>N° interno</th><td>{{factura.numero}}</td><th>Estado</th><td>{{factura.estado}}</td></tr>
  <tr><th>Fecha</th><td>{{factura.fecha}}</td><th>Forma de pago</th><td>{{factura.forma_pago}}</td></tr>
  <tr><th>Tipo sugerido</th><td>{{factura.tipo_sugerido}}</td><th>Centro de costo</th><td>{{factura.centro_costo}}</td></tr>
</table>

<h2>Emisor</h2>
<table class="meta">
  <tr><th>Razón social</th><td>{{emisor.razon_social}}</td><th>RUT</th><td>{{emisor.rut}}</td></tr>
  <tr><th>Dirección</th><td>{{emisor.direccion}}</td><th>Comuna · ciudad</th><td>{{emisor.comuna_ciudad}}</td></tr>
</table>

<h2>Cliente</h2>
<table class="meta">
  <tr><th>Razón social</th><td>{{cliente.razon_social}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Giro</th><td>{{cliente.giro}}</td><th>Contacto</th><td>{{cliente.contacto}}</td></tr>
  <tr><th>Dirección</th><td>{{cliente.direccion}}</td><th>Comuna · ciudad</th><td>{{cliente.comuna_ciudad}}</td></tr>
</table>

<h2>Detalle</h2>
<table class="rep">
  <thead><tr><th>#</th><th>Código</th><th>Descripción</th><th class="num">Cantidad</th><th class="num">P. unitario</th><th class="num">Monto</th></tr></thead>
  <tbody>{{filas_detalle}}</tbody>
</table>

<h2>Totales</h2>
<table class="meta">
  <tr><th>{{totales.etiqueta_neto}}</th><td>{{totales.neto}}</td><th>{{totales.etiqueta_iva}}</th><td>{{totales.iva}}</td></tr>
  <tr><th>TOTAL</th><td>{{totales.total}}</td><th>Saldo por pagar</th><td>{{totales.saldo}}</td></tr>
</table>

{{#si factura.con_referencias}}<h2>Referencias</h2><table class="meta">{{filas_referencias}}</table>{{/si}}

<p class="nota">{{leyenda}}. Generado por el LIMS IDIC. Montos en {{moneda_texto}}.</p>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-COBRO' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-TASA-CB · Comunicación breve (CB) de la tasa 1,5 % (BPCH · internación (tasa 1,5 %) · SDBPCH / Sucursales)
-- Solo presentación: El cálculo de la tasa, sus filas condicionales y el reparto por centro de costo siguen en el código (bloques filas_calculo, filas_certificados y filas_reparto); la plantilla da forma al resto.
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-TASA-CB', 'Comunicación breve (CB) de la tasa 1,5 %', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Banco de Pruebas de Chile &middot; Departamento Comercial</span>
  </div>
  <div class="doc">
    <b>{{ot.codigo}}</b>
    <span>Comunicación Breve</span>
  </div>
</div>

<h1>COMUNICACIÓN BREVE</h1>

<table class="meta">
  <tr><th>Nº control DTCG</th><td>{{ot.codigo}}</td><th>Fecha</th><td>{{documento.fecha}}</td></tr>
</table>
<p>Adjunto se remite cálculo de tasa {{tasa.porcentaje}} para efectos de facturación correspondiente a O/T Nº {{ot.codigo}}.</p>

<table class="meta">
  <tr><th>Empresa</th><td>{{cliente.razon_social}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Dirección</th><td>{{cliente.direccion}}</td><th>Comuna</th><td>{{cliente.comuna}}</td></tr>
  <tr><th>Teléfono</th><td>{{cliente.telefono}}</td><th>Correo</th><td>{{cliente.email}}</td></tr>
  <tr><th>Resolución</th><td>{{internacion.resolucion_numero}}</td><th>Internación</th><td>{{internacion.numero}}</td></tr>
  <tr><th>Agencia de aduana</th><td>{{calculo.agencia_aduana}}</td><th>Declaración de Ingreso</th><td>{{calculo.din_numero}}</td></tr>
  <tr><th>Monto CIF</th><td>{{calculo.cif_usd}}</td><th>Tipo de cambio US$</th><td>{{calculo.tipo_cambio}}</td></tr>
</table>

<h2>Cálculo de la tasa (en pesos)</h2>
<table class="rep">
  <thead><tr><th>Letra</th><th>Concepto</th><th>Detalle</th><th class="num">Monto</th></tr></thead>
  <tbody>{{filas_calculo}}</tbody>
</table>
<p>Fecha de recepción de documentos SDBPCH: {{calculo.fecha_recepcion_sdbpch}}.</p>

<h2>Certificados de control asociados a la resolución</h2>
<table class="rep">
  <thead><tr><th>Nº certificado</th><th>Condición</th></tr></thead>
  <tbody>{{filas_certificados}}</tbody>
</table>
<p>Total de certificados: {{certificados.total}}.</p>

<h2>Cargar a centro de costo</h2>
<table class="rep">
  <thead><tr><th>Centro de costo</th><th class="num">%</th><th class="num">Monto</th></tr></thead>
  <tbody>{{filas_reparto}}<tr><td><b>Total</b></td><td></td><td class="num"><b>{{reparto.total}}</b></td></tr></tbody>
</table>

<p>Saluda a Ud.</p>
<div class="firmas"><div class="firma"><span class="linea"></span>{{firma.cargo}}</div></div>
<p class="nota">Copia Depto. Comercial.</p>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-TASA-CB' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-TASA-CARTA · Carta al cliente de la tasa 1,5 % (BPCH · internación (tasa 1,5 %) · SDBPCH / Sucursales)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-TASA-CARTA', 'Carta al cliente de la tasa 1,5 %', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Banco de Pruebas de Chile &middot; Departamento Comercial</span>
  </div>
  <div class="doc">
    <b>{{ot.codigo}}</b>
    <span>Carta al cliente · tasa de internación</span>
  </div>
</div>

<h1>DEPARTAMENTO COMERCIAL</h1>

<table class="meta">
  <tr><th>Empresa</th><td>{{cliente.razon_social}}</td><th>RUT</th><td>{{cliente.rut}}</td></tr>
  <tr><th>Planta</th><td>{{cliente.planta}}</td><th>Correo</th><td>{{cliente.email}}</td></tr>
  <tr><th>De</th><td>Banco de Pruebas de Chile</td><th>Fecha</th><td>{{documento.fecha}}</td></tr>
  <tr><th>IDIC.BPCH.DTCG Nº</th><td>{{ot.codigo}}</td><th>Referencia</th><td>{{textos.referencia}}</td></tr>
</table>

{{parrafos_numerados}}

<table class="meta">
  <tr><th>Nº doc./resolución</th><td>{{internacion.resolucion_numero}}</td></tr>
  <tr><th>Fecha documento</th><td>{{internacion.resolucion_fecha}}</td></tr>
  <tr><th>Monto a cancelar</th><td><b>{{tasa.monto}}</b></td></tr>
</table>

<p>Saluda a Ud.</p>
<div class="firmas"><div class="firma"><span class="linea"></span>{{firma.cargo}}</div></div>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-TASA-CARTA' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-SAC-CLASIF · Clasificación de sustancia (SAC-PG01-FORM12 / IT21-23) (BPCH · clasificación · SAC)
-- Solo presentación: La evaluación de las pruebas IT21, IT22 e IT23 y su indicador sigue en el código (bloque tabla_pruebas); la plantilla da forma al resto del documento.
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-SAC-CLASIF', 'Clasificación de sustancia (SAC-PG01-FORM12 / IT21-23)', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Banco de Pruebas de Chile</span>
  </div>
  <div class="doc">
    <b>{{doc.numero}}</b>
    <span>Clasificación {{c.codigo}} &middot; versión {{c.version}}</span>
  </div>
</div>

<h1>CLASIFICACIÓN DE SUSTANCIA · SERIES DE PRUEBA ONU</h1>

<table class="meta">
  <tr><th>Sustancia / producto</th><td colspan="3">{{c.sustancia}}</td></tr>
  <tr><th>Fabricante / origen</th><td>{{c.fabricante}}</td><th>RUT</th><td>{{c.rut}}</td></tr>
  <tr><th>OT de las pruebas</th><td>{{c.ot}}</td><th>Muestra</th><td>{{c.muestra}}</td></tr>
  <tr><th>Fecha de emisión</th><td colspan="3">{{doc.fecha}}</td></tr>
</table>

{{#si c.descripcion}}
<h2>Antecedentes</h2>
<p>{{c.descripcion}}</p>
{{/si}}

<h2>Pruebas (registro SAC-PG01-FORM12)</h2>
{{tabla_pruebas}}

<h2>Clasificación</h2>
<table class="meta">
  <tr><th>¿Es explosiva (Clase 1)?</th><td>{{c.explosivaTexto}}</td><th>Clase / División</th><td>{{c.claseDivision}}</td></tr>
  <tr><th>Grupo de compatibilidad</th><td>{{c.grupoCompatibilidad}}</td><th>Nº ONU</th><td>{{c.numeroOnu}}</td></tr>
  <tr><th>Designación oficial de transporte</th><td colspan="3">{{c.nombreEnvio}}</td></tr>
</table>
{{#si c.justificacion}}
<p><b>Justificación:</b> {{c.justificacion}}</p>
{{/si}}

<h2>Responsables</h2>
<table class="meta">
  <tr><th>Clasificó</th><td>{{c.clasificadoPor}}</td><th>Fecha</th><td>{{c.clasificadoAt}}</td></tr>
  <tr><th>Aprobó</th><td>{{c.aprobadoPor}}</td><th>Fecha</th><td>{{c.aprobadoAt}}</td></tr>
</table>

<p class="nota">Criterios: SAC-PG01-IT21 (positivo si el tubo se fragmenta completamente o la placa testigo resulta perforada),
SAC-PG01-IT22 Koenen (positivo si el diámetro límite es igual o superior a 1,0 mm en Serie 1 o 2,0 mm en Serie 2),
SAC-PG01-IT23 TPT (positivo si la presión máxima alcanza 2.070 kPa). Manual de Pruebas y Criterios de las Naciones Unidas.</p>
$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-SAC-CLASIF' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-PN-INF-TEC · Informe técnico de producción nacional (BPCH · producción nacional · SDBPCH)
-- Solo presentación: La correlación de la relación de ventas con las planillas y su desviación siguen en el código (bloque tabla_correlacion); la plantilla da forma al resto del informe.
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-PN-INF-TEC', 'Informe técnico de producción nacional', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org">
    <b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
    <span>Ejército de Chile &middot; Banco de Pruebas de Chile &middot; Producción Nacional</span>
  </div>
  <div class="doc">
    <b>{{doc.numero}}</b>
    <span>Informe técnico a DCO</span>
  </div>
</div>

<h1>INFORME TÉCNICO · PRODUCCIÓN NACIONAL</h1>

<table class="meta">
  <tr><th>Fabricante</th><td>{{i.fabricante}}</td><th>RUT</th><td>{{i.rut}}</td></tr>
  <tr><th>RAF DGMN</th><td>{{i.raf}}</td><th>Línea</th><td>{{i.linea}}</td></tr>
  <tr><th>O/C operativa</th><td>{{i.oc}}</td><th>Año</th><td>{{i.anio}}</td></tr>
  <tr><th>Período</th><td>{{i.periodo}}</td><th>Relación de ventas</th><td>{{i.relacionVentas}}</td></tr>
  <tr><th>Fecha de emisión</th><td colspan="3">{{doc.fecha}}</td></tr>
</table>

<h2>Correlación relación de ventas ↔ planillas de actividades ejecutadas</h2>
{{tabla_correlacion}}

<h2>Conclusión</h2>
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

{{#si i.propuestaTecnica}}
<h2>Propuesta técnica</h2>
<p>{{i.propuestaTecnica}}</p>
{{/si}}

<table class="meta">
  <tr><th>Elaboró</th><td>{{i.elaboro}}</td><th>Destino</th><td>Departamento Comercial (DCO)</td></tr>
</table>
$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-PN-INF-TEC' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-BPCH-LISTADO · Listados oficiales (Explosivos, Sustancias químicas, En receso) (BPCH · codificación · SDBPCH)
-- Solo presentación: La plantilla es la hoja de cada fabricante (membrete DGMN, título, totales, firma y nota); la agrupación por grupo y familia con sus tablas sigue en el código (bloque grupos). El Excel y el CSV del listado no cambian.
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-BPCH-LISTADO', 'Listados oficiales (Explosivos, Sustancias químicas, En receso)', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf${{#si listado.vacio}}<h1>{{listado.titulo}}</h1><p>No hay productos en este listado para el fabricante indicado.</p>{{/si}}{{#no listado.vacio}}<div class="membrete">
  <div class="escudo">DGMN</div>
  <div class="org">
    <b>REPÚBLICA DE CHILE · MINISTERIO DE DEFENSA NACIONAL</b>
    <span>Dirección General de Movilización Nacional</span>
  </div>
  <div class="doc"><b>Fecha de edición: {{listado.fecha_edicion}}</b><span>Banco de Pruebas de Chile</span></div>
</div>
<h1>{{listado.titulo}}</h1>
<table class="meta">
  <tr><th>Fabricante</th><td>{{fabricante.nombre}}</td><th>R.U.T.</th><td>{{fabricante.rut}}</td></tr>
  <tr><th>Total de elementos del listado</th><td>{{fabricante.total}}</td><th>Total del documento</th><td>{{listado.total}}</td></tr>
</table>
{{grupos}}
<div class="firmas">
  <div class="firma"><span class="linea"></span>{{firma.subdirector}}</div>
</div>
<p class="nota">{{listado.nota_remision}}</p>{{/no}}$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-BPCH-LISTADO' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-ENC-CARTA · Cartas de remisión de encuesta (FORM06, FORM07, FORM08) (Comercial · encuestas · DCO)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-ENC-CARTA', 'Cartas de remisión de encuesta (FORM06, FORM07, FORM08)', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile &middot; Departamento Comercial</span></div>
  <div class="doc"><b>{{carta.formulario}}</b><span>Revisión {{carta.revision}}</span></div>
</div>
<p>Santiago, {{carta.fecha}}</p>
<p><b>Sres.</b></p>
<p>{{#si carta.es_form06}}Sección Planificación, Estudios y Control Comercial, se informa a UD detalle de encuestas remitidas con fecha {{carta.fecha}}, correspondiente al período {{periodo.texto}}, para su conocimiento y seguimiento.{{/si}}{{#si carta.es_form07}}Sección Planificación, Estudios y Control Comercial, se informa a UD detalle de encuestas realizadas con fecha {{carta.fecha}}, correspondientes al período {{periodo.texto}}, para su conocimiento.{{/si}}{{#si carta.es_form08}}Sección Planificación, Estudios y Control Comercial, se informa a UD detalle de encuestas remitidas al cliente Ejército, correspondiente al {{periodo.texto_trimestral}}, para su conocimiento y seguimiento.{{/si}}</p>
<table class="rep">
  <thead><tr>{{encabezado_tabla}}</tr></thead>
  <tbody>{{filas_encuestas}}</tbody>
</table>
<p class="nota">Total: {{carta.total}} encuesta(s).</p>
<div class="firmas"><div class="firma">{{remitente.nombre}}{{#si remitente.cargo}} · {{remitente.cargo}}{{/si}}</div></div>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-ENC-CARTA' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-ENC-INF-TRIM · Informe trimestral de encuestas (Anexos 01–06) (Comercial · encuestas · DCO)
-- Solo presentación: La plantilla es el cuerpo de un anexo y se repite por formulario de encuesta; los promedios, índices y conteos siguen en el código. La planilla Excel de análisis sigue con el formato del código.
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-ENC-INF-TRIM', 'Informe trimestral de encuestas (Anexos 01–06)', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile &middot; Departamento Comercial</span></div>
  <div class="doc"><b>{{anexo.codigo}}</b><span>Revisión {{anexo.revision}}</span></div>
</div>
<table class="meta">
  <tr><th>Instrucción de Trabajo</th><td>{{anexo.instruccion}}</td><th>Fecha de emisión</th><td>{{anexo.emision}}</td></tr>
  <tr><th>Anexo Nº</th><td>{{anexo.numero}}</td><th>Revisión Nº</th><td>{{anexo.revision}}</td></tr>
  <tr><th>Formulario de encuesta</th><td colspan="3">{{formulario.codigo}}{{#si formulario.revision}} · Revisión {{formulario.revision}}{{/si}} · {{formulario.nombre}}</td></tr>
</table>
<h1>{{anexo.titulo}}</h1>
<p>En conformidad a lo estipulado en el IDIC-PG02-Anexo02 «Objetivos de la Calidad y sus indicadores», adjunto se remite cuadro informe de {{anexo.objeto}}, correspondiente al {{periodo.texto}}.</p>
<table class="rep">
  <thead><tr><th>TRIMESTRES · AÑO {{periodo.anio}}</th><th class="num">{{periodo.trimestre}} TRIMESTRE</th></tr></thead>
  <tbody>
    <tr><td>TOTAL Nº DE ENCUESTAS CONTESTADAS</td><td class="num">{{resumen.contestadas}}</td></tr>
    <tr><td>TOTAL Nº DE ENCUESTAS CON ÍNDICE DE SATISFACCIÓN AL CLIENTE SOBRE EL {{resumen.umbral}} %</td><td class="num">{{resumen.sobre_umbral}}</td></tr>
    <tr><td>PORCENTAJE DE ENCUESTAS CON ÍNDICE DE SATISFACCIÓN AL CLIENTE SOBRE {{resumen.umbral}} %</td><td class="num">{{resumen.porcentaje_sobre_umbral}}</td></tr>
  </tbody>
</table>
<table class="rep">
  <thead><tr><th>ÍTEMES</th><th class="num">EVALUACIÓN PROMEDIO</th><th class="num">ÍNDICE SATISFACCIÓN PROMEDIO</th></tr></thead>
  <tbody>{{filas_items}}</tbody>
</table>
<table class="rep">
  <thead><tr><th>{{seccion.agrupacion}}</th><th class="num">EVALUACIÓN PROMEDIO</th><th class="num">ÍNDICE SATISFACCIÓN PROMEDIO</th></tr></thead>
  <tbody>{{filas_grupos}}</tbody>
</table>
{{preguntas_abiertas}}
{{#si seccion.con_observaciones}}<h2>Observaciones señaladas por los encuestados</h2><ul>{{lista_observaciones}}</ul>{{/si}}
<h2>Control de aplicación de las encuestas</h2>
<table class="rep compacta">
  <thead><tr><th>Encuestas del trimestre</th><th class="num">Contestadas</th><th class="num">Pendientes</th><th class="num">Sin respuesta</th><th class="num">Tasa de respuesta</th></tr></thead>
  <tbody><tr><td class="num">{{aplicacion.total}}</td><td class="num">{{aplicacion.contestadas}}</td><td class="num">{{aplicacion.pendientes}}</td><td class="num">{{aplicacion.sin_respuesta}}</td><td class="num">{{aplicacion.tasa_respuesta}}</td></tr></tbody>
</table>
{{#si aplicacion.grupos_sin_contestar}}<p class="nota">Sin ninguna encuesta contestada en el trimestre (la instrucción pide al menos una por laboratorio): {{aplicacion.grupos_sin_contestar}}.</p>{{/si}}
<p>Saluda a UD.</p>
<div class="firmas"><div class="firma">Jefe Departamento Comercial</div></div>
{{#si seccion.con_distribucion}}<p><b>DISTRIBUCIÓN:</b></p><ol>{{lista_distribucion}}</ol>{{/si}}$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-ENC-INF-TRIM' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-FICHA-ENSAYO · Ficha de ensayo (Comercial · sesiones · DCO)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-FICHA-ENSAYO', 'Ficha de ensayo', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile &middot; Ficha de ensayo</span></div>
  <div class="doc"><b>{{ensayo.codigo}}</b><span>Ficha de ensayo</span></div>
</div>
<h1>FICHA DE ENSAYO</h1>
<table class="meta">
  <tr><th>Ensayo</th><td colspan="3">{{ensayo.codigo}} · {{ensayo.nombre}}</td></tr>
  <tr><th>Laboratorio</th><td>{{ensayo.laboratorio}}</td><th>Versión de la ficha</th><td>{{ficha.version}}</td></tr>
  <tr><th>Precio de la ficha</th><td>{{ensayo.precio}}</td><th>Lista de precios vigente</th><td>{{ensayo.precio_lista}}</td></tr>
  {{#si ficha.actualizada}}<tr><th>Actualizada</th><td colspan="3">{{ficha.actualizada}}</td></tr>{{/si}}
</table>
{{tablas_recursos}}
<h2>Costo directo y estructura del precio</h2>
{{#si precio.con_estructura}}<table class="meta">
  <tr><th>Costo directo</th><td>{{precio.costo_directo}}</td><th>Costo indirecto ({{precio.ci_pct}} %)</th><td>{{precio.costo_indirecto}}</td></tr>
  <tr><th>Costo total (Ejército)</th><td>{{precio.costo_total}}</td><th>Recargo ({{precio.recargo_pct}} %)</th><td>{{precio.recargo}}</td></tr>
  <tr><th>Neto particular</th><td>{{precio.neto}}</td><th>IVA ({{precio.iva_pct}} %)</th><td>{{precio.iva}}</td></tr>
</table>{{/si}}{{#si precio.sin_desglose}}<p>La ficha aún no tiene el desglose de recursos. El precio vigente sale de la lista de precios.</p>{{/si}}{{#si precio.incompleto}}<p>Costo directo incompleto ({{precio.costo_directo}} con los valores registrados): faltan valores unitarios. El precio vigente sale de la lista de precios.</p>{{/si}}
{{#si ficha.con_observaciones}}<h2>Observaciones</h2>{{parrafos_observaciones}}{{/si}}
<p class="nota">Documento interno generado por el sistema LIMS IDIC. Importe = cantidad × horas × valor unitario; valores en pesos chilenos (CLP), netos.</p>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-FICHA-ENSAYO' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-MUE-FICHA · Formulario de selección y extracción de muestras (Muestreo · Sección Muestreo)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-MUE-FICHA', 'Formulario de selección y extracción de muestras', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Formulario de muestreo {{formulario.numero}}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;font-size:11pt;margin:16mm;color:#111}
  h1{font-size:14pt;margin:0 0 4mm} table{border-collapse:collapse;width:100%;margin-bottom:5mm}
  th,td{border:1px solid #999;padding:3px 6px;text-align:left;vertical-align:top} th{width:34%;background:#f2f2f2}
  .fotos{display:grid;grid-template-columns:1fr 1fr;gap:4mm} .fotos figure{margin:0} .fotos img{width:100%;border:1px solid #ccc}
  figcaption{font-size:9pt;color:#444} .firmas{display:grid;grid-template-columns:1fr 1fr;gap:20mm;margin-top:20mm;text-align:center}
  .firmas div{border-top:1px solid #333;padding-top:3px}
</style></head><body>
<h1>Selección y extracción de muestras</h1>
<table>
<tr><th>OT</th><td>{{ot.codigo}}</td></tr>
<tr><th>Nº de formulario</th><td>{{formulario.numero}}</td></tr>
<tr><th>Lugar de muestreo</th><td>{{formulario.lugar}}</td></tr>
<tr><th>Fecha de la toma</th><td>{{formulario.fecha_toma}}</td></tr>
<tr><th>Hora de inicio · término</th><td>{{formulario.horas}}</td></tr>
<tr><th>Responsable</th><td>{{formulario.responsable}}</td></tr>
<tr><th>Solicitado por</th><td>{{formulario.solicitado_por}}</td></tr>
<tr><th>Producto</th><td>{{formulario.producto}}</td></tr>
<tr><th>Especificación técnica</th><td>{{formulario.especificacion_tecnica}}</td></tr>
<tr><th>Protocolo o norma</th><td>{{formulario.protocolo_norma}}</td></tr>
<tr><th>Proveedor</th><td>{{formulario.proveedor}}</td></tr>
<tr><th>Guía de despacho</th><td>{{formulario.guia_despacho}}</td></tr>
<tr><th>Nº de lote</th><td>{{formulario.lote}}</td></tr>
<tr><th>Fecha de fabricación</th><td>{{formulario.fecha_fabricacion}}</td></tr>
<tr><th>Tamaño del lote</th><td>{{formulario.tamano_lote}}</td></tr>
<tr><th>Tamaño de la muestra</th><td>{{formulario.tamano_muestra}}</td></tr>
<tr><th>Norma del muestreo</th><td>{{formulario.norma_muestreo}}</td></tr>
<tr><th>Plan de muestreo</th><td>{{formulario.plan}}</td></tr>
<tr><th>Muestras de la selección al azar</th><td>{{formulario.cantidad_aleatoria}}</td></tr>
<tr><th>Cantidad y envase</th><td>{{formulario.cantidad_envase}}</td></tr>
<tr><th>Sellos</th><td>{{formulario.sellos}}</td></tr>
<tr><th>Detalle de las muestras</th><td>{{formulario.detalle_muestras}}</td></tr>
<tr><th>Observaciones</th><td>{{formulario.observaciones}}</td></tr>
</table>
{{#si formulario.con_unidades}}<h2 style="font-size:12pt">Unidades seleccionadas</h2><table><tr><th>Posición</th><td><b>Identificación</b></td></tr>{{filas_unidades}}</table>{{/si}}
{{#si formulario.con_fotos}}<h2 style="font-size:12pt">Registro fotográfico</h2><div class="fotos">{{fotos}}</div>{{/si}}
<div class="firmas"><div>Inspector / muestreador</div><div>Proveedor</div></div>
</body></html>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-MUE-FICHA' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-SVM-ACTA · Resumen y acta de entrega de novedades (SVM · vehículos · SVM / LVM)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-SVM-ACTA', 'Resumen y acta de entrega de novedades', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete"><div class="escudo">IDIC</div><div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b>
<span>Ejército de Chile &middot; Departamento Sistemas de Armas &middot; Sección Vehículos Militares</span></div>
<div class="doc"><b>Acta de novedades · OT {{ot.codigo}}</b><span>LVM-PG01-P02-IT02</span></div></div>
<h1>RESUMEN / ACTA DE ENTREGA DE NOVEDADES</h1>
<table class="meta"><tr><th>Orden de Trabajo</th><td>{{ot.codigo}}</td><th>Fecha</th><td>{{acta.fecha}}</td></tr>
<tr><th>Cliente</th><td>{{ot.cliente}}</td><th>HCP</th><td>{{acta.hcp}}</td></tr>
<tr><th>Tamaño del lote</th><td>{{lote.tamano}}</td><th>Vehículos inspeccionados</th><td>{{lote.inspeccionados}} de {{lote.muestra}}</td></tr></table>
<h2>Novedades por vehículo</h2>
<table class="rep"><thead><tr><th>Vehículo</th><th>Ítem</th><th>Clase</th><th>Descripción</th><th>Acción del proveedor</th></tr></thead><tbody>{{filas_novedades}}</tbody></table>
<h2>Evaluación del lote por clase de defecto</h2><ul>{{clases_lote}}</ul>
<p><b>Veredicto del lote: {{lote.veredicto}}.</b> Regla por confirmar con el IDIC (AQL y Ac/Re por clase, EP-05 P15).</p>
<div class="firmas"><div class="firma"><span class="linea"></span>Analista SVM</div><div class="firma"><span class="linea"></span>Analista SVM</div><div class="firma"><span class="linea"></span>Jefe de Comisión Inspectora</div></div>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-SVM-ACTA' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- SIS-ADQ-SOLICITUD · Solicitud de adquisición (IDIC-PG06-IT02-FORM01 Rev02) (Adquisiciones · Todas)
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, 'SIS-ADQ-SOLICITUD', 'Solicitud de adquisición (IDIC-PG06-IT02-FORM01 Rev02)', 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, $cuerpo_pf$
<div class="membrete"><div class="escudo">IDIC</div><div class="org"><b>INSTITUTO DE INVESTIGACIONES Y CONTROL</b><span>Ejército de Chile</span></div>
<div class="doc"><b>IDIC-PG06-IT02-FORM01</b><span>Revisión 02 · Emisión 02/01/2026</span></div></div>
<h1>SOLICITUD DE ADQUISICIÓN DE BIENES Y/O SERVICIOS</h1>
<table class="meta"><tr><th>USO EXCLUSIVO SAB · Nº (registro interno Sección Abastecimiento)</th><td>{{sab.numero}}</td>
<th>Fecha</th><td>{{sab.fecha}}</td></tr></table>
<h2>Datos del solicitante</h2>
<table class="meta"><tr><th>Nombre y centro de costo del solicitante</th><td>{{solicitud.centro_costo}}</td>
<th>Fecha (D/M/A)</th><td>{{solicitud.fecha}}</td></tr>
<tr><th>Nº registro (interno centro de costo solicitante)</th><td>{{solicitud.numero}}</td>
<th>Nombre del usuario solicitante</th><td>{{solicitud.solicitante}}</td></tr>
<tr><th>Compra con delegación de atribuciones</th><td>{{solicitud.delegacion}}</td>
<th>OT relacionada</th><td>{{solicitud.ot}}</td></tr></table>
<table class="rep"><thead><tr><th class="num">ID</th><th class="num">Cantidad a adquirir</th>
<th>Características detalladas del bien o servicio requerido (cantidad de unidades, envases, unidad de medida)</th>
<th>Uso y aprobación exclusiva del Depto. de Finanzas (clasificación · Subt. · Ítem · Asig. · Denominación)</th>
<th class="num">Valor unitario</th><th class="num">Valor total</th></tr></thead><tbody>{{filas_items}}
<tr><td></td><td></td><td></td><td></td><th class="num">SUB-TOTAL</th><td class="num">{{totales.subtotal}}</td></tr>
<tr><td></td><td></td><td></td><td></td><th class="num">19% IVA</th><td class="num">{{totales.iva}}</td></tr>
<tr><td></td><td></td><td></td><td></td><th class="num">TOTAL (valor referencial)</th><td class="num">{{totales.total}}</td></tr>
</tbody></table>
<p class="nota">(Indicar valor de referencia final, impuestos incluidos, del bien a adquirir.){{#si totales.sin_valor}} Hay ítems sin valor estimado.{{/si}}</p>
<h2>Objetivo de la adquisición</h2>
<p>{{solicitud.objetivo}}</p>
<table class="meta"><tr><th>Nº registro (interno Sección Finanzas) · Firma y timbre Jefe de Presupuesto</th><td></td></tr>
<tr><th>Monto asignado al ítem · Gastado incluyendo esta adquisición · Saldo disponible</th><td></td></tr></table>
{{#si oc.numero}}<h2>Orden de compra (registrada por SAB)</h2><table class="meta"><tr><th>Nº O/C</th><td>{{oc.numero}}</td><th>Fecha</th><td>{{oc.fecha}}</td></tr><tr><th>Proveedor</th><td>{{oc.proveedor}}</td><th>Estado</th><td>{{oc.estado}}</td></tr></table>{{/si}}
<div class="firmas"><div class="firma"><span class="linea"></span>{{firmas.vb}}</div><div class="firma"><span class="linea"></span>Responsable cuenta centralizada</div><div class="firma"><span class="linea"></span>{{firmas.sab}}</div></div>
<div class="firmas"><div class="firma"><span class="linea"></span>Jefe Departamento Finanzas</div><div class="firma"><span class="linea"></span>Subdirector del IDIC</div><div class="firma"><span class="linea"></span>V°B° Director del IDIC</div></div>
<p class="nota">Nota 1) Todas las solicitudes superiores a 800 UTM que se tramiten por Licitación Pública o superiores a 300 UTM que se tramiten por trato directo deben incluir el oficio conductor por «Solicitud de Delegación» y la proposición de oficio por «Delegación de Atribuciones», con su «Certificado de Fondos» del Departamento de Finanzas.</p>
<p class="nota">Nota 2) Este documento lo realiza directamente el usuario solicitante con visación del Asesor Jurídico y debe incluir en su distribución al Departamento de Finanzas y a la Sección de Abastecimiento.</p>
<p class="nota">El V°B° de la jefatura y la recepción en Abastecimiento quedan registrados en el LIMS. Las firmas de Finanzas y Dirección y la emisión de la O/C siguen en los sistemas de SAB y Finanzas.</p>$cuerpo_pf$
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = 'SIS-ADQ-SOLICITUD' AND p.tipo = 'DOCUMENTO_SISTEMA');

-- Versión 1 VIGENTE de cada plantilla del sistema que aún no tiene versiones.
INSERT INTO plantilla_informe_version
  (tenant_id, plantilla_id, numero, cuerpo_html, config_informe, estado, motivo, origen, creado_en, aprobado_en)
SELECT p.tenant_id, p.id, 1, p.cuerpo_html, p.config_informe, 'VIGENTE',
       'Formato que tenía el documento en el sistema, pasado a plantilla sin cambios.', 'inicial', now(), now()
  FROM plantilla_informe p
 WHERE p.tipo = 'DOCUMENTO_SISTEMA'
   AND NOT EXISTS (SELECT 1 FROM plantilla_informe_version v WHERE v.plantilla_id = p.id);

-- ------------------------------------------------- versiones de los correos ---
CREATE TABLE IF NOT EXISTS correo_plantilla_version (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenant(id),
  correo_plantilla_id UUID NOT NULL REFERENCES correo_plantilla(id) ON DELETE CASCADE,
  numero              INT  NOT NULL,
  asunto              VARCHAR(300) NOT NULL,
  cuerpo              TEXT NOT NULL,
  estado              VARCHAR(12) NOT NULL DEFAULT 'BORRADOR',
  motivo              TEXT,
  origen              VARCHAR(20) NOT NULL DEFAULT 'pantalla',   -- migracion | pantalla | restaurada
  basada_en_id        UUID REFERENCES correo_plantilla_version(id),
  creado_por          UUID REFERENCES usuario(id),
  creado_en           TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_por     UUID REFERENCES usuario(id),
  actualizado_en      TIMESTAMPTZ,
  editores            UUID[] NOT NULL DEFAULT '{}',
  aprobado_por        UUID REFERENCES usuario(id),
  aprobado_en         TIMESTAMPTZ,
  retirado_en         TIMESTAMPTZ,
  CONSTRAINT ck_cpv_estado CHECK (estado IN ('BORRADOR', 'VIGENTE', 'RETIRADA')),
  CONSTRAINT ux_cpv_numero UNIQUE (correo_plantilla_id, numero)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cpv_vigente  ON correo_plantilla_version(correo_plantilla_id) WHERE estado = 'VIGENTE';
CREATE UNIQUE INDEX IF NOT EXISTS ux_cpv_borrador ON correo_plantilla_version(correo_plantilla_id) WHERE estado = 'BORRADOR';
CREATE INDEX IF NOT EXISTS idx_cpv_tenant ON correo_plantilla_version(tenant_id);
COMMENT ON TABLE correo_plantilla_version IS
  'Versiones del asunto y el cuerpo de cada plantilla de correo. Una VIGENTE (espejo en correo_plantilla) y como mucho un BORRADOR.';

-- Cada plantilla de correo sin versiones: su texto actual es la versión 1 VIGENTE.
INSERT INTO correo_plantilla_version
  (tenant_id, correo_plantilla_id, numero, asunto, cuerpo, estado, motivo, origen, creado_por, creado_en, aprobado_en)
SELECT c.tenant_id, c.id, 1, c.asunto, c.cuerpo, 'VIGENTE',
       'Versión inicial: el texto que tenía la plantilla al empezar el versionado.', 'migracion',
       c.actualizado_por, COALESCE(c.actualizado_en, c.created_at, now()), COALESCE(c.actualizado_en, c.created_at, now())
  FROM correo_plantilla c
 WHERE NOT EXISTS (SELECT 1 FROM correo_plantilla_version v WHERE v.correo_plantilla_id = c.id);

-- Versión con que salió cada correo desde ahora (los ya enviados quedan sin versión).
ALTER TABLE correo_enviado ADD COLUMN IF NOT EXISTS plantilla_version_id UUID REFERENCES correo_plantilla_version(id);
CREATE INDEX IF NOT EXISTS idx_correo_enviado_plantilla_version ON correo_enviado(plantilla_version_id) WHERE plantilla_version_id IS NOT NULL;
COMMENT ON COLUMN correo_enviado.plantilla_version_id IS
  'Versión de la plantilla de correo vigente al enviar. NULL en los correos anteriores al versionado o sin plantilla.';

CREATE OR REPLACE FUNCTION correo_enviado_version_plantilla() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.plantilla_version_id IS NULL AND NEW.plantilla IS NOT NULL THEN
    SELECT v.id INTO NEW.plantilla_version_id
      FROM correo_plantilla c
      JOIN correo_plantilla_version v ON v.correo_plantilla_id = c.id AND v.estado = 'VIGENTE'
     WHERE c.tenant_id = NEW.tenant_id
       AND (c.clave = NEW.plantilla OR (NEW.tipo = 'aviso' AND c.clave = 'aviso_interno' AND NEW.plantilla LIKE 'aviso\_%'))
     ORDER BY (c.clave = NEW.plantilla) DESC
     LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_correo_enviado_version_plantilla ON correo_enviado;
CREATE TRIGGER trg_correo_enviado_version_plantilla BEFORE INSERT ON correo_enviado
  FOR EACH ROW EXECUTE FUNCTION correo_enviado_version_plantilla();

COMMIT;

-- Verificación:
-- SELECT p.repid, p.nombre, v.numero, v.estado, v.origen FROM plantilla_informe p
--   JOIN plantilla_informe_version v ON v.plantilla_id = p.id WHERE p.tipo = 'DOCUMENTO_SISTEMA' ORDER BY p.repid, v.numero;
-- SELECT c.clave, v.numero, v.estado FROM correo_plantilla c JOIN correo_plantilla_version v ON v.correo_plantilla_id = c.id ORDER BY 1, 2;
