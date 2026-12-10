/**
 * Regenera packages/db/align_plantillas_fijas_1012.sql desde el catálogo de
 * documentos del sistema (apps/api/src/plantillas-fijas).
 *
 *   npx ts-node --transpile-only src/cli/generar-sql-plantillas-fijas.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFINICIONES_FIJAS } from "../plantillas-fijas/catalogo";
import { sqlPlantillasFijas } from "../plantillas-fijas/sql-plantillas-fijas";

const destino = join(__dirname, "..", "..", "..", "..", "packages", "db", "align_plantillas_fijas_1012.sql");
writeFileSync(destino, sqlPlantillasFijas(DEFINICIONES_FIJAS), "utf8");
console.log(`Escrito ${destino}`);
