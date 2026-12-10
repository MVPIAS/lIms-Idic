/**
 * Documentos del sistema con plantilla editable · acceso a la BD y registro de
 * fuentes para la vista previa. Reglas puras: motor-fijo.ts. DDL:
 * packages/db/align_plantillas_fijas_1012.sql.
 *
 *  · `cuerpoFijo(db, …)`: cuerpo del documento con la versión vigente (o la
 *    anterior si falla, o el formato fijo) y, si se indica el registro de
 *    origen, deja anotada en `plantilla_uso` la versión con que se emitió.
 *    Es una función (recibe el cliente de BD) para que la usen también las
 *    reglas y fuentes que no son servicios de Nest (gestor documental).
 *  · `PlantillasFijasService`: cada módulo registra aquí, al arrancar, cómo
 *    listar sus registros y armar el contexto de uno, para la vista previa de
 *    un borrador con un registro real en «Versiones de plantillas».
 */
import { Global, Injectable, Module, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { PrismaService } from "../common/prisma.service";
import { generarPdf } from "../plantilla-render/pdf.renderer";
import { documentoCompleto, type Sello } from "../plantilla-render/plantilla-defecto";
import { fechaChile } from "../common/fecha-chile";
import { DEFINICIONES_FIJAS, definicionFija } from "./catalogo";
import { previaCuerpoFijo, type ContextoFijo, type DefinicionFija } from "./motor-fijo";
import { cuerpoFijo, type UsoPlantilla } from "./version-fija";

export { cuerpoFijo, registrarUsoPlantilla, versionUsada, versionesFijas, type UsoPlantilla } from "./version-fija";

/* ------------------------------------------------------------ vista previa --- */

export interface RegistroPrevia {
  id: string;
  etiqueta: string;
  /** Unidad del registro: la lista se filtra por el alcance de quien la pide. */
  unidadId?: string | null;
}

export interface ContextoPrevia {
  ctx: ContextoFijo;
  formatoFijo: () => string;
  titulo: string;
  /** Documento completo a partir del cuerpo; por defecto, el de los informes con marca de borrador. */
  envolver?: (cuerpo: string, formato: "html" | "pdf") => Promise<{ html?: string; pdf?: Buffer }>;
}

/** Lo que cada módulo registra para la vista previa de su documento. */
export interface FuentePrevia {
  clave: string;
  /** Registros recientes para elegir (máximo ~60). */
  registros(req: any, tenantId: string): Promise<RegistroPrevia[]>;
  /** Contexto de un registro; respeta el alcance de `req` como la emisión real. */
  contexto(req: any, tenantId: string, registroId: string): Promise<ContextoPrevia>;
}

@Injectable()
export class PlantillasFijasService {
  private readonly fuentes = new Map<string, FuentePrevia>();

  constructor(private readonly prisma: PrismaService) {}

  registrar(f: FuentePrevia) {
    if (!definicionFija(f.clave)) throw new Error(`Documento del sistema desconocido: ${f.clave}`);
    this.fuentes.set(f.clave, f);
  }

  definicion(clave: string): DefinicionFija {
    const d = definicionFija(clave);
    if (!d) throw new NotFoundException(`La plantilla ${clave} no es un documento del sistema.`);
    return d;
  }

  definiciones() {
    return DEFINICIONES_FIJAS;
  }

  tieneFuente(clave: string) {
    return this.fuentes.has(clave);
  }

  async registros(req: any, tenantId: string, clave: string): Promise<RegistroPrevia[]> {
    const f = this.fuentes.get(clave);
    if (!f) return [];
    return f.registros(req, tenantId);
  }

  /** Cuerpo del documento elegido (vigente o fijo) para cualquier emisión con este servicio. */
  cuerpo(tenantId: string | null | undefined, def: DefinicionFija, ctx: ContextoFijo | (() => ContextoFijo), formatoFijo: () => string, uso?: UsoPlantilla | null) {
    return cuerpoFijo(this.prisma, tenantId, def, ctx, formatoFijo, uso);
  }

  /**
   * Vista previa de una versión con un registro real (o, sin registro, con el
   * ejemplo PRUEBA del documento): HTML o PDF con la marca de borrador.
   */
  async previa(
    req: any,
    tenantId: string,
    clave: string,
    version: { numero: number; cuerpoHtml: string | null },
    registroId: string | null,
    formato: "html" | "pdf",
  ): Promise<{ html?: string; pdf?: Buffer; avisos: string[] }> {
    const def = this.definicion(clave);
    const fuente = this.fuentes.get(clave);
    let c: ContextoPrevia;
    if (registroId && fuente) c = await fuente.contexto(req, tenantId, registroId);
    else
      c = {
        ctx: def.ejemplo(),
        formatoFijo: () => "<p>(Sin registro: el formato fijo necesita un registro real para dibujarse.)</p>",
        titulo: `${def.nombre} · ejemplo PRUEBA`,
      };
    const r = previaCuerpoFijo(def, c.ctx, version, c.formatoFijo);
    if (!registroId) r.avisos.unshift("Vista previa con datos de ejemplo PRUEBA (no se eligió un registro).");
    const titulo = `Vista previa · ${c.titulo} · plantilla v${version.numero}`;
    if (c.envolver) {
      const x = await c.envolver(r.cuerpo, formato);
      return { ...x, avisos: r.avisos };
    }
    const sello: Sello = {
      numero: `BORRADOR-v${version.numero}`,
      codigoVerificacion: "SIN EMITIR",
      hash: createHash("sha256").update(r.cuerpo, "utf8").digest("hex"),
      fecha: fechaChile(new Date()),
      urlVerificacion: "el IDIC",
      borrador: true,
    };
    if (formato === "pdf") return { pdf: await generarPdf(r.cuerpo, sello, titulo), avisos: r.avisos };
    return { html: documentoCompleto(r.cuerpo, sello, titulo), avisos: r.avisos };
  }
}

@Global()
@Module({
  providers: [PlantillasFijasService],
  exports: [PlantillasFijasService],
})
export class PlantillasFijasModule {}
