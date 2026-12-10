/**
 * Vista previa de las plantillas de los documentos BPCH con un registro real
 * («Versiones de plantillas»): cada módulo registra cómo listar sus registros
 * y armar el contexto de uno, con el mismo alcance que la emisión.
 *
 *   · SIS-TASA-CB / SIS-TASA-CARTA: internaciones con tasa calculada.
 *   · SIS-BPCH-LISTADO: emisiones en PDF del listado (hoja del primer fabricante).
 *   · SIS-SAC-CLASIF: clasificaciones de sustancia.
 *   · SIS-PN-INF-TEC: correlaciones de Producción Nacional.
 */
import { Injectable, OnModuleInit } from "@nestjs/common";
import { PlantillasFijasService } from "../plantillas-fijas/plantillas-fijas.service";
import { DEF_TASA_CB, contextoTasa } from "../plantillas-fijas/docs/tasa-cb";
import { DEF_TASA_CARTA } from "../plantillas-fijas/docs/tasa-carta";
import { DEF_BPCH_LISTADO, contextoHojaListado } from "../plantillas-fijas/docs/bpch-listado";
import { DEF_SAC_CLASIFICACION } from "../plantillas-fijas/docs/sac-clasificacion";
import { DEF_PN_INFORME_TECNICO } from "../plantillas-fijas/docs/pn-informe-tecnico";
import { InternacionBpchService, cuerpoTasaFijo } from "./internacion/internacion-bpch.service";
import { CodificacionService } from "./codificacion/codificacion.service";
import { FIRMA_LISTADO, htmlListado } from "./codificacion/listado-oficial";
import { ClasificacionService } from "./clasificacion/clasificacion.service";
import { contextoClasificacion, cuerpoDocumentoClasificacion } from "./clasificacion/documento-clasificacion";
import { ProduccionNacionalService } from "./produccion-nacional/produccion-nacional.service";
import { contextoInformeTecnico, cuerpoInformeTecnico } from "./produccion-nacional/documento-informe-tecnico";
import { OtDesdeProcesoService } from "./ot-desde-proceso.service";
import { ForbiddenException } from "@nestjs/common";

const tenantDe = (req: any): string => req?.user?.tenantId;

/** Internación (CB y carta de la tasa) y listados oficiales · BpchModule. */
@Injectable()
export class BpchPlantillasFuentes implements OnModuleInit {
  constructor(
    private readonly fijas: PlantillasFijasService,
    private readonly internaciones: InternacionBpchService,
    private readonly codificacion: CodificacionService,
  ) {}

  onModuleInit() {
    for (const [def, tipo] of [
      [DEF_TASA_CB, "comunicacion-breve"],
      [DEF_TASA_CARTA, "carta-cliente"],
    ] as const) {
      this.fijas.registrar({
        clave: def.clave,
        registros: (req) => this.internaciones.internacionesConTasa(req),
        contexto: async (req, _t, id) => {
          // Mismo alcance que la emisión (expediente de la unidad que inspecciona).
          const d = await this.internaciones.datosDocumentoTasaPrevia(req, id);
          return {
            ctx: contextoTasa(d),
            formatoFijo: () => cuerpoTasaFijo(tipo, d),
            titulo: `${tipo === "comunicacion-breve" ? "Comunicación Breve" : "Carta al cliente"} ${d.otCodigo}`,
          };
        },
      });
    }
    this.fijas.registrar({
      clave: DEF_BPCH_LISTADO.clave,
      registros: (_req, tenantId) => this.codificacion.emisionesParaPrevia(tenantId),
      contexto: async (_req, tenantId, id) => {
        const x = await this.codificacion.datosPreviaListado(tenantId, id);
        const total = x.secciones.reduce((s, y) => s + y.total, 0);
        const primera = x.secciones[0] ?? null;
        const firmas = { subdirector: FIRMA_LISTADO };
        return {
          ctx: contextoHojaListado(primera, x.tipo, x.fechaEdicion, total, firmas),
          formatoFijo: () => htmlListado(primera ? [primera] : [], x.tipo, x.fechaEdicion, firmas).replace(/<td>\d+<\/td>(<\/tr>\s*<\/table>)/, `<td>${total}</td>$1`),
          titulo: `Listado ${x.tipo} · ${primera?.fabricante ?? x.fabricante ?? "sin productos"}`,
        };
      },
    });
  }
}

/** Clasificación de sustancia e informe técnico de Producción Nacional · ProduccionPrototiposClasificacionModule. */
@Injectable()
export class BpchPnPlantillasFuentes implements OnModuleInit {
  constructor(
    private readonly fijas: PlantillasFijasService,
    private readonly clasificaciones: ClasificacionService,
    private readonly pn: ProduccionNacionalService,
    private readonly comun: OtDesdeProcesoService,
  ) {}

  /** Alcance de la clasificación como en su controlador (unidad de su OT o de sus prototipos). */
  private async exigirClasificacion(req: any, id: string) {
    const filtro = await this.comun.filtroExpedientes(req);
    if (filtro === null) return;
    const unidades = await this.clasificaciones.unidadesDe(tenantDe(req), id);
    if (!unidades.some((u) => filtro.includes(u))) throw new ForbiddenException("Fuera de su alcance: la clasificación es de una unidad que usted no tiene asignada.");
  }

  onModuleInit() {
    this.fijas.registrar({
      clave: DEF_SAC_CLASIFICACION.clave,
      registros: (_req, tenantId) => this.clasificaciones.paraPreviaPlantilla(tenantId),
      contexto: async (req, tenantId, id) => {
        await this.exigirClasificacion(req, id);
        const d = await this.clasificaciones.datosPreviaPlantilla(tenantId, id);
        return { ctx: contextoClasificacion(d), formatoFijo: () => cuerpoDocumentoClasificacion(d), titulo: `Clasificación ${d.numero}` };
      },
    });
    this.fijas.registrar({
      clave: DEF_PN_INFORME_TECNICO.clave,
      registros: (_req, tenantId) => this.pn.correlacionesParaPrevia(tenantId),
      contexto: async (_req, tenantId, id) => {
        const d = await this.pn.datosPreviaPlantilla(tenantId, id);
        return { ctx: contextoInformeTecnico(d), formatoFijo: () => cuerpoInformeTecnico(d), titulo: `Informe técnico ${d.numero}` };
      },
    });
  }
}
