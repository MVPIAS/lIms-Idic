-- =============================================================================
-- LIMS IDIC · Gestor documental: documentos del sistema y adjuntos · Aiuken
-- =============================================================================
-- Revisión del gestor del 02-12-2026: hasta ahora el gestor solo guardaba lo que
-- se subía a mano. Desde esta alineación, cada documento que el LIMS emite
-- (informes y certificados, certificados de calibración, oficios, cotizaciones,
-- documentos de cobro, documentos BPCH y SAEC) y cada adjunto con estructura
-- (OC del cliente, certificado del proveedor externo, especificación técnica,
-- documentos no-informe de la OT) queda en el gestor como un documento con su
-- PDF congelado. Una reemisión es una versión nueva; la anterior queda
-- REEMPLAZADA. Contrato §4.6.1, §4.6.2 y §4.6.3.
--
--   · doc_tipo_documental: catálogo de tipos documentales (parametrizable).
--   · doc_documento: origen (MANUAL / SISTEMA / ADJUNTO), tipo, entidad de
--     origen, unidad emisora, número oficial, fecha de emisión, estado en el
--     origen, huella del origen y vínculos a proyecto y análisis.
--   · doc_version.contenido: el archivo en bytea (antes base64 en TEXT, un
--     tercio más pesado). Las versiones existentes se convierten aquí.
--   · doc_carpeta.sistema / clave: carpetas que crea el propio LIMS
--     («Documentos del sistema / Unidad / Año / Grupo»); no se renombran, no se
--     mueven, no se borran y no admiten subidas manuales.
--
-- Aditivo e idempotente.
-- =============================================================================

CREATE TABLE IF NOT EXISTS doc_tipo_documental (
  codigo  VARCHAR(40) PRIMARY KEY,
  nombre  VARCHAR(120) NOT NULL,
  origen  VARCHAR(10)  NOT NULL DEFAULT 'MANUAL',
  grupo   VARCHAR(60),
  orden   INT          NOT NULL DEFAULT 100,
  activo  BOOLEAN      NOT NULL DEFAULT TRUE,
  CONSTRAINT ck_doc_tipo_origen CHECK (origen IN ('MANUAL', 'SISTEMA', 'ADJUNTO'))
);
COMMENT ON TABLE doc_tipo_documental IS 'Gestor documental: tipos documentales. origen SISTEMA/ADJUNTO los registra el LIMS; MANUAL los elige quien sube.';

INSERT INTO doc_tipo_documental (codigo, nombre, origen, grupo, orden) VALUES
  -- Emitidos por el LIMS
  ('INFORME',                'Informe o certificado de laboratorio',        'SISTEMA', 'Informes y certificados', 10),
  ('CERT_CALIBRACION',       'Certificado de calibración',                  'SISTEMA', 'Informes y certificados', 11),
  ('INFORME_TECNICO_MET',    'Informe técnico de metrología',               'SISTEMA', 'Informes y certificados', 12),
  ('CERT_SAEC',              'Certificado de evidencia SAEC',               'SISTEMA', 'Informes y certificados', 13),
  ('BPCH_CLASIFICACION',     'Clasificación BPCH',                          'SISTEMA', 'Documentos BPCH',         20),
  ('BPCH_PN_INFORME',        'Informe de producción nacional BPCH',         'SISTEMA', 'Documentos BPCH',         21),
  ('OFICIO',                 'Oficio',                                      'SISTEMA', 'Oficios',                 30),
  ('COTIZACION',             'Cotización',                                  'SISTEMA', 'Cotizaciones',            40),
  ('DOC_COBRO',              'Documento de cobro',                          'SISTEMA', 'Documentos de cobro',     50),
  -- Adjuntos con estructura
  ('OC_CLIENTE',             'Aceptación u orden de compra del cliente',    'ADJUNTO', 'Cotizaciones',            41),
  ('CERT_PROVEEDOR_CAL',     'Certificado de calibración de proveedor externo', 'ADJUNTO', 'Adjuntos',            60),
  ('ESPECIFICACION_TECNICA', 'Especificación técnica',                      'ADJUNTO', 'Adjuntos',                61),
  ('DOC_OT',                 'Documento de la OT (no informe)',             'ADJUNTO', 'Adjuntos',                62),
  -- Subidos a mano desde la Carpeta de Trabajo de la OT
  ('CARTA_CLIENTE',          'Carta o solicitud del cliente',               'MANUAL',  'Documentos de la OT',     80),
  ('ACTA_RECEPCION',         'Acta o registro de recepción de muestras',    'MANUAL',  'Documentos de la OT',     81),
  ('CADENA_CUSTODIA',        'Cadena de custodia',                          'MANUAL',  'Documentos de la OT',     82),
  ('DOC_TRANSPORTE',         'Guía de despacho o documento de transporte',  'MANUAL',  'Documentos de la OT',     83),
  ('NORMA_CLIENTE',          'Norma o especificación entregada por el cliente', 'MANUAL', 'Documentos de la OT',  84),
  ('REGISTRO_ENSAYO',        'Registro de ensayo u hoja de trabajo',        'MANUAL',  'Documentos de la OT',     85),
  ('EVIDENCIA',              'Evidencia fotográfica o registro de terreno', 'MANUAL',  'Documentos de la OT',     86),
  ('CORRESPONDENCIA',        'Correo o correspondencia',                    'MANUAL',  'Documentos de la OT',     87),
  -- Subidos a mano
  ('PROCEDIMIENTO',          'Procedimiento',                               'MANUAL',  NULL, 100),
  ('INSTRUCTIVO',            'Instructivo',                                 'MANUAL',  NULL, 101),
  ('POE',                    'Procedimiento operativo estándar (POE)',      'MANUAL',  NULL, 102),
  ('REGISTRO',               'Registro',                                    'MANUAL',  NULL, 103),
  ('FORMULARIO',             'Formulario',                                  'MANUAL',  NULL, 104),
  ('CONTRATO',               'Contrato o convenio',                         'MANUAL',  NULL, 105),
  ('RESOLUCION',             'Resolución',                                  'MANUAL',  NULL, 106),
  ('ACREDITACION',           'Documento de acreditación',                   'MANUAL',  NULL, 107),
  ('OTRO',                   'Otro',                                        'MANUAL',  NULL, 199)
ON CONFLICT (codigo) DO NOTHING;

-- ------------------------------------------------------------ doc_documento ---
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS origen          VARCHAR(10) NOT NULL DEFAULT 'MANUAL';
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS tipo_documental VARCHAR(40) REFERENCES doc_tipo_documental(codigo);
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS entidad         VARCHAR(40);
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS entidad_id      UUID;
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS unidad_id       UUID REFERENCES unidad(id);
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS numero_oficial  VARCHAR(80);
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS fecha_emision   TIMESTAMPTZ;
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS estado_origen   VARCHAR(40);
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS huella_origen   VARCHAR(160);
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS proyecto_id     UUID REFERENCES proyecto(id);
ALTER TABLE doc_documento ADD COLUMN IF NOT EXISTS analisis_id     UUID REFERENCES analisis_programado(id);

DO $$ BEGIN
  ALTER TABLE doc_documento ADD CONSTRAINT ck_doc_documento_origen CHECK (origen IN ('MANUAL', 'SISTEMA', 'ADJUNTO'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Un documento por objeto de origen y tipo: registrar dos veces no duplica.
CREATE UNIQUE INDEX IF NOT EXISTS ux_doc_documento_entidad
  ON doc_documento (tenant_id, entidad, entidad_id, tipo_documental)
  WHERE entidad IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_doc_documento_tipo     ON doc_documento (tipo_documental) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_doc_documento_unidad   ON doc_documento (unidad_id) WHERE unidad_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_doc_documento_emision  ON doc_documento (fecha_emision DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_doc_documento_proyecto ON doc_documento (proyecto_id) WHERE proyecto_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_doc_documento_cliente  ON doc_documento (cliente_id) WHERE cliente_id IS NOT NULL;

-- Los documentos manuales existentes: tipo «Otro» hasta que alguien lo cambie.
UPDATE doc_documento SET tipo_documental = 'OTRO' WHERE tipo_documental IS NULL AND origen = 'MANUAL';
-- Proyecto heredado de la OT en los documentos ya vinculados.
UPDATE doc_documento d SET proyecto_id = o.proyecto_id
  FROM orden_trabajo o WHERE o.id = d.ot_id AND d.proyecto_id IS NULL AND o.proyecto_id IS NOT NULL;

COMMENT ON COLUMN doc_documento.origen        IS 'MANUAL (subido en el gestor), SISTEMA (emitido por el LIMS) o ADJUNTO (archivo subido en otra pantalla).';
COMMENT ON COLUMN doc_documento.entidad       IS 'Tabla de origen del documento de sistema o adjunto (certificado, met_calibracion, oficio, cotizacion…).';
COMMENT ON COLUMN doc_documento.huella_origen IS 'Huella del origen al registrar (hash sellado o versión): si cambia, se registra una versión nueva.';
COMMENT ON COLUMN doc_documento.estado_origen IS 'Estado del documento en su módulo (emitido, anulado, reemplazado…), copiado en cada sincronización.';

-- -------------------------------------------------------------- doc_version ---
ALTER TABLE doc_version ADD COLUMN IF NOT EXISTS contenido BYTEA;
ALTER TABLE doc_version ALTER COLUMN datos DROP NOT NULL;
UPDATE doc_version SET contenido = decode(datos, 'base64'), datos = NULL
 WHERE contenido IS NULL AND datos IS NOT NULL;
COMMENT ON COLUMN doc_version.contenido IS 'Archivo de la versión (bytea). datos (base64) queda solo por compatibilidad y vacío.';

-- -------------------------------------------------------------- doc_carpeta ---
ALTER TABLE doc_carpeta ADD COLUMN IF NOT EXISTS sistema BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE doc_carpeta ADD COLUMN IF NOT EXISTS clave   VARCHAR(160);
CREATE UNIQUE INDEX IF NOT EXISTS ux_doc_carpeta_clave ON doc_carpeta (tenant_id, clave) WHERE clave IS NOT NULL;
COMMENT ON COLUMN doc_carpeta.sistema IS 'Carpeta creada por el LIMS para los documentos del sistema: no se edita ni admite subidas manuales.';

-- Raíz de los documentos del sistema (una por tenant).
INSERT INTO doc_carpeta (tenant_id, nombre, descripcion, sistema, clave)
SELECT t.id, 'Documentos del sistema',
       'Documentos que emite el LIMS y adjuntos con estructura, ordenados por unidad, año y tipo. Se llenan solos.',
       TRUE, 'sis'
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM doc_carpeta c WHERE c.tenant_id = t.id AND c.clave = 'sis');
