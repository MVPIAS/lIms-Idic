/**
 * Vista previa de las plantillas del SAEC y de la D11 con un registro real
 * («Versiones de plantillas»): certificado de evidencia, acta de salida,
 * fichas de la biblioteca de testigos, guía de entrega, etiquetas y acta de
 * munición. Mismo alcance que la emisión: el ámbito D11 (como los
 * controladores del SAEC) o las comprobaciones de la OT D11 / del laboratorio.
 */
import { ForbiddenException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service";
import { AlcanceService } from "../rbac/alcance.service";
import { fmtFechaHora } from "../plantilla-render/html.util";
import { PlantillasFijasService } from "../plantillas-fijas/plantillas-fijas.service";
import { DEF_SAEC_CERTIFICADO, contextoSaecCertificado } from "../plantillas-fijas/docs/saec-certificado";
import { DEF_SAEC_ACTA_SALIDA, contextoSaecActaSalida, htmlActaSalida } from "../plantillas-fijas/docs/saec-acta-salida";
import { DEF_SAEC_FICHA_TESTIGOS, contextoSaecFichaTestigos, paginaFichasPrevia } from "../plantillas-fijas/docs/saec-ficha-testigos";
import { DEF_D11_GUIA_ENTREGA, contextoD11GuiaEntrega, htmlGuiaEntrega } from "../plantillas-fijas/docs/d11-guia-entrega";
import { DEF_D11_ETIQUETAS, contextoD11Etiqueta, htmlEtiquetaArma, paginaEtiquetasHtml } from "../plantillas-fijas/docs/d11-etiquetas";
import { DEF_D11_ACTA_MUNICION, contextoD11ActaMunicion, htmlActaMunicion } from "../plantillas-fijas/docs/d11-acta-municion";
import { cuerpoCertificadoSaec } from "./saec-certificado.plantilla";
import { cargarEvidenciaSaec, cargarExpedienteCertificadoSaec } from "./saec-certificado.datos";
import { fichaEvidencia, type FichaEvidencia } from "./ibis-testigos";
import { D11Service } from "./d11/d11.service";
import { MunicionService } from "./d11/municion.service";

/** Página HTML completa: la vista previa la muestra tal cual (no lleva el sello de los informes). */
const comoPagina = async (html: string) => ({ html });

@Injectable()
export class SaecFuentesPrevia implements OnModuleInit {
  constructor(
    private readonly fijas: PlantillasFijasService,
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
  ) {}

  /** Mismo ámbito que los controladores del SAEC (@AmbitoUnidad("D11")). */
  private async exigirD11(req: any) {
    if ((req?.user?.roles ?? []).includes("SUPERADMIN")) return;
    const r = await this.alcance.entraEnAmbito(req, "D11");
    if (!r?.entra) throw new ForbiddenException("Fuera de su alcance: los documentos del SAEC son de la Delegación Nº 11.");
  }

  onModuleInit() {
    this.fijas.registrar({
      clave: DEF_SAEC_CERTIFICADO.clave,
      registros: async (req, tenantId) => {
        await this.exigirD11(req);
        const f = await this.prisma.$queryRawUnsafe<{ id: string; codigo: string; descripcion: string | null }[]>(
          `SELECT e.id::text, e.codigo, e.descripcion FROM evidencia e
            WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL
              AND EXISTS (SELECT 1 FROM peritaje_balistico p WHERE p.evidencia_id = e.id AND p.deleted_at IS NULL)
            ORDER BY e.created_at DESC LIMIT 60`,
          tenantId,
        );
        return f.map((x) => ({ id: x.id, etiqueta: `${x.codigo}${x.descripcion ? ` · ${x.descripcion}` : ""}` }));
      },
      contexto: async (req, tenantId, id) => {
        await this.exigirD11(req);
        const evidencia = await cargarEvidenciaSaec(this.prisma, tenantId, id);
        if (!evidencia) throw new NotFoundException("Evidencia no encontrada");
        const x = await cargarExpedienteCertificadoSaec(this.prisma, tenantId, id);
        const ctx = {
          certificado: { codigo: "CERT-SAEC-BORRADOR", codigoVerificacion: "SIN EMITIR", fecha: new Date() },
          evidencia,
          caso: evidencia.caso ?? null,
          arma: x.armas[0] ?? null,
          peritajes: x.peritajes,
          movimientos: x.movimientos,
          hits: x.hits,
          emisor: { nombre: req?.user?.nombreCompleto ?? req?.user?.username ?? null, unidad: x.unidadEmisora },
        };
        return { ctx: contextoSaecCertificado(ctx), formatoFijo: () => cuerpoCertificadoSaec(ctx).html, titulo: `Certificado de evidencia ${evidencia.codigo}` };
      },
    });

    this.fijas.registrar({
      clave: DEF_SAEC_ACTA_SALIDA.clave,
      registros: async (req, tenantId) => {
        await this.exigirD11(req);
        const f = await this.prisma.$queryRawUnsafe<{ id: string; codigo: string; evidencia: string }[]>(
          `SELECT p.id::text, p.codigo, e.codigo AS evidencia FROM evidencia_prestamo p JOIN evidencia e ON e.id = p.evidencia_id
            WHERE p.tenant_id = $1::uuid AND p.deleted_at IS NULL AND p.estado IN ('entregado', 'devuelto')
            ORDER BY p.created_at DESC LIMIT 60`,
          tenantId,
        );
        return f.map((x) => ({ id: x.id, etiqueta: `${x.codigo} · ${x.evidencia}` }));
      },
      contexto: async (req, tenantId, id) => {
        await this.exigirD11(req);
        const [p] = await this.prisma.$queryRawUnsafe<any[]>(
          `SELECT p.*, e.codigo AS evidencia_codigo, e.nue, e.tipo AS evidencia_tipo, e.descripcion AS evidencia_descripcion,
                  e.ruc_causa, e.oficio_numero, u.nombre_completo AS entregado_por
             FROM evidencia_prestamo p
             JOIN evidencia e ON e.id = p.evidencia_id
             LEFT JOIN evidencia_movimiento m ON m.id = p.movimiento_salida_id
             LEFT JOIN usuario u ON u.id = m.registrado_por
            WHERE p.id = $1::uuid AND p.tenant_id = $2::uuid AND p.deleted_at IS NULL`,
          id,
          tenantId,
        );
        if (!p) throw new NotFoundException("Solicitud de préstamo no encontrada");
        return { ctx: contextoSaecActaSalida(p), formatoFijo: () => htmlActaSalida(p), titulo: `Acta de salida ${p.codigo}`, envolver: comoPagina };
      },
    });

    this.fijas.registrar({
      clave: DEF_SAEC_FICHA_TESTIGOS.clave,
      registros: async (req, tenantId) => {
        await this.exigirD11(req);
        const f = await this.prisma.$queryRawUnsafe<{ id: string; codigo: string; tipo: string }[]>(
          `SELECT e.id::text, e.codigo, e.tipo FROM evidencia e
            WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL AND e.tipo IN ('vainilla', 'proyectil')
            ORDER BY e.created_at DESC LIMIT 60`,
          tenantId,
        );
        return f.map((x) => ({ id: x.id, etiqueta: `${x.codigo} · ${x.tipo}` }));
      },
      contexto: async (req, tenantId, id) => {
        await this.exigirD11(req);
        const [f] = await this.prisma.$queryRawUnsafe<any[]>(
          `SELECT e.codigo, e.codigo_barras, e.tipo, e.exhibit_number, e.uuid_ibis, e.ubicacion, e.hit_count, e.fecha_disparo,
                  ot.codigo AS ot, COALESCE(a.serie, a2.serie) AS serie, COALESCE(a.marca, a2.marca) AS marca,
                  COALESCE(a.modelo, a2.modelo) AS modelo, COALESCE(a.calibre, a2.calibre, e.calibre_texto) AS calibre
             FROM evidencia e
             LEFT JOIN arma a ON a.id = e.arma_id
             LEFT JOIN arma a2 ON a2.evidencia_id = e.id AND a2.deleted_at IS NULL
             LEFT JOIN orden_trabajo ot ON ot.id = e.ot_id
            WHERE e.tenant_id = $1::uuid AND e.deleted_at IS NULL AND e.id = $2::uuid`,
          tenantId,
          id,
        );
        if (!f) throw new NotFoundException("Evidencia no encontrada");
        const ficha: FichaEvidencia = {
          codigo: f.codigo, codigoBarras: f.codigo_barras, tipo: f.tipo, exhibit: f.exhibit_number, uuidIbis: f.uuid_ibis,
          serie: f.serie, marca: f.marca, modelo: f.modelo, calibre: f.calibre, ot: f.ot,
          fechaDisparo: f.fecha_disparo ? fmtFechaHora(f.fecha_disparo) : null, ubicacion: f.ubicacion, hitCount: Number(f.hit_count ?? 0),
        };
        return {
          ctx: contextoSaecFichaTestigos(ficha),
          formatoFijo: () => fichaEvidencia(ficha),
          titulo: `Ficha ${ficha.codigo}`,
          envolver: async (cuerpo) => ({ html: paginaFichasPrevia(cuerpo) }),
        };
      },
    });
  }
}

@Injectable()
export class D11FuentesPrevia implements OnModuleInit {
  constructor(
    private readonly fijas: PlantillasFijasService,
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
    private readonly d11: D11Service,
    private readonly municion: MunicionService,
  ) {}

  /** Unidades visibles: la lista de registros solo trae los de su alcance. */
  private async visibles(req: any, permiso: string) {
    return this.alcance.filtroUnidades(req, permiso);
  }

  onModuleInit() {
    this.fijas.registrar({
      clave: DEF_D11_GUIA_ENTREGA.clave,
      registros: async (req, tenantId) => {
        const u = await this.visibles(req, "arma.ver");
        const f = await this.prisma.$queryRawUnsafe<{ id: string; numero: string; ot: string; unidad: string }[]>(
          `SELECT en.id::text, en.numero, o.codigo AS ot, o.unidad_principal::text AS unidad
             FROM d11_entrega en JOIN orden_trabajo o ON o.id = en.ot_id
            WHERE en.tenant_id = $1::uuid AND ($2::uuid[] IS NULL OR o.unidad_principal = ANY($2::uuid[]))
            ORDER BY en.created_at DESC LIMIT 60`,
          tenantId,
          u,
        );
        return f.map((x) => ({ id: x.id, etiqueta: `${x.numero} · ${x.ot}`, unidadId: x.unidad }));
      },
      contexto: async (req, _tenantId, id) => {
        const v = await this.d11.datosGuia(req, id);
        return { ctx: contextoD11GuiaEntrega(v), formatoFijo: () => htmlGuiaEntrega(v), titulo: `Guía ${v.en.numero}`, envolver: comoPagina };
      },
    });

    this.fijas.registrar({
      clave: DEF_D11_ETIQUETAS.clave,
      registros: async (req, tenantId) => {
        const u = await this.visibles(req, "arma.ver");
        const f = await this.prisma.$queryRawUnsafe<{ id: string; codigo: string; unidad: string }[]>(
          `SELECT DISTINCT o.id::text, o.codigo, o.unidad_principal::text AS unidad, o.created_at
             FROM d11_arma_ot a JOIN orden_trabajo o ON o.id = a.ot_id
            WHERE o.tenant_id = $1::uuid AND ($2::uuid[] IS NULL OR o.unidad_principal = ANY($2::uuid[]))
            ORDER BY o.created_at DESC LIMIT 60`,
          tenantId,
          u,
        );
        return f.map((x) => ({ id: x.id, etiqueta: `OT ${x.codigo}`, unidadId: x.unidad }));
      },
      contexto: async (req, _tenantId, otId) => {
        const { ot, armas } = await this.d11.datosEtiquetas(req, otId);
        const a = armas[0];
        return {
          ctx: contextoD11Etiqueta(ot.codigo, a),
          formatoFijo: () => htmlEtiquetaArma(ot.codigo, a),
          titulo: `Etiquetas OT ${ot.codigo}`,
          envolver: async (cuerpo) => ({ html: paginaEtiquetasHtml(ot.codigo, [cuerpo], "vista previa") }),
        };
      },
    });

    this.fijas.registrar({
      clave: DEF_D11_ACTA_MUNICION.clave,
      registros: async (req, tenantId) => {
        const u = await this.visibles(req, "municion.solicitar");
        const f = await this.prisma.$queryRawUnsafe<{ id: string; codigo: string; unidad: string; estado: string }[]>(
          `SELECT s.id::text, s.codigo, s.unidad_id::text AS unidad, s.estado FROM d11_municion_solicitud s
            WHERE s.tenant_id = $1::uuid AND s.estado NOT IN ('solicitada', 'anulada')
              AND ($2::uuid[] IS NULL OR s.unidad_id = ANY($2::uuid[]))
            ORDER BY s.created_at DESC LIMIT 60`,
          tenantId,
          u,
        );
        return f.map((x) => ({ id: x.id, etiqueta: `${x.codigo} · ${x.estado}`, unidadId: x.unidad }));
      },
      contexto: async (req, _tenantId, id) => {
        // Como el laboratorio: exige la unidad solicitante en el alcance de quien pide la vista previa.
        const s = await this.municion.datosActa(req, id, false);
        return { ctx: contextoD11ActaMunicion(s), formatoFijo: () => htmlActaMunicion(s), titulo: `Acta de munición ${s.codigo}`, envolver: comoPagina };
      },
    });
  }
}
