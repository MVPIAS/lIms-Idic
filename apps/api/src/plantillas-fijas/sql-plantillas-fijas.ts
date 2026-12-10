/**
 * Texto de packages/db/align_plantillas_fijas_1012.sql a partir del catálogo.
 * El SQL se regenera con `npx ts-node --transpile-only src/cli/generar-sql-plantillas-fijas.ts`
 * y sql-plantillas-fijas.spec.ts comprueba que el fichero del repositorio
 * coincide con el catálogo (la versión 1 de cada plantilla es el formato fijo).
 */
import type { DefinicionFija } from "./motor-fijo";

/** Literal SQL entre comillas simples (para nombres cortos). */
function lit(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/** Literal con dólares: el cuerpo no puede contener la etiqueta. */
function dolar(s: string): string {
  const tag = "$cuerpo_pf$";
  if (s.includes(tag)) throw new Error("El cuerpo contiene la etiqueta del literal SQL.");
  return `${tag}${s}${tag}`;
}

const CABECERA = `-- =============================================================================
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
`;

const CORREOS = `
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
       AND (c.clave = NEW.plantilla OR (NEW.tipo = 'aviso' AND c.clave = 'aviso_interno' AND NEW.plantilla LIKE 'aviso\\_%'))
     ORDER BY (c.clave = NEW.plantilla) DESC
     LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_correo_enviado_version_plantilla ON correo_enviado;
CREATE TRIGGER trg_correo_enviado_version_plantilla BEFORE INSERT ON correo_enviado
  FOR EACH ROW EXECUTE FUNCTION correo_enviado_version_plantilla();
`;

const PIE = `
COMMIT;

-- Verificación:
-- SELECT p.repid, p.nombre, v.numero, v.estado, v.origen FROM plantilla_informe p
--   JOIN plantilla_informe_version v ON v.plantilla_id = p.id WHERE p.tipo = 'DOCUMENTO_SISTEMA' ORDER BY p.repid, v.numero;
-- SELECT c.clave, v.numero, v.estado FROM correo_plantilla c JOIN correo_plantilla_version v ON v.correo_plantilla_id = c.id ORDER BY 1, 2;
`;

/** Bloque de una plantilla: la crea por tenant si no existe y le da su versión 1 VIGENTE. */
function bloquePlantilla(d: DefinicionFija): string {
  const cab = `-- ${d.clave} · ${d.nombre} (${d.proceso} · ${d.unidad})${d.estado === "presentacion" ? `\n-- Solo presentación: ${d.motivo ?? "el cálculo sigue en el código"}` : ""}`;
  return `
${cab.split("\n").map((l) => l.replace(/\s+$/, "")).join("\n")}
INSERT INTO plantilla_informe (tenant_id, repid, nombre, tipo, emision, version, activo, cuerpo_html)
SELECT t.id, ${lit(d.clave)}, ${lit(d.nombre.slice(0, 160))}, 'DOCUMENTO_SISTEMA', 'individual', 'v1', TRUE, ${dolar(d.cuerpoInicial)}
  FROM tenant t
 WHERE NOT EXISTS (SELECT 1 FROM plantilla_informe p WHERE p.tenant_id = t.id AND p.repid = ${lit(d.clave)} AND p.tipo = 'DOCUMENTO_SISTEMA');
`;
}

export function sqlPlantillasFijas(defs: DefinicionFija[]): string {
  const con = defs.filter((d) => d.estado !== "no_convertido");
  const sin = defs.filter((d) => d.estado === "no_convertido");
  for (const d of con) if (!d.cuerpoInicial.trim()) throw new Error(`${d.clave} no tiene cuerpo inicial.`);
  const nota = sin.length
    ? `\n-- Siguen con el formato del código (sin plantilla):\n${sin.map((d) => `--   · ${d.clave} · ${d.nombre}: ${d.motivo ?? ""}`).join("\n")}\n`
    : "";
  return (
    CABECERA +
    `
-- --------------------------------------------- plantillas de los documentos ---
-- ${con.length} documentos con plantilla.${nota}` +
    con.map(bloquePlantilla).join("") +
    `
-- Versión 1 VIGENTE de cada plantilla del sistema que aún no tiene versiones.
INSERT INTO plantilla_informe_version
  (tenant_id, plantilla_id, numero, cuerpo_html, config_informe, estado, motivo, origen, creado_en, aprobado_en)
SELECT p.tenant_id, p.id, 1, p.cuerpo_html, p.config_informe, 'VIGENTE',
       'Formato que tenía el documento en el sistema, pasado a plantilla sin cambios.', 'inicial', now(), now()
  FROM plantilla_informe p
 WHERE p.tipo = 'DOCUMENTO_SISTEMA'
   AND NOT EXISTS (SELECT 1 FROM plantilla_informe_version v WHERE v.plantilla_id = p.id);
` +
    CORREOS +
    PIE
  );
}
