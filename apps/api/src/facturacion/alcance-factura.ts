import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service";
import { AlcanceService } from "../rbac/alcance.service";

/**
 * Alcance por unidad en facturación (pentest SAST-11).
 *
 * factura.ver no lo tiene solo Finanzas: también el Jefe de Departamento,
 * Comercial y Planificación. Sin filtro, un jefe de departamento veía montos,
 * clientes y RUT de las facturas de otros departamentos. Ahora:
 *   · los perfiles globales (Finanzas, Dirección, Administración…) ven todo;
 *   · el resto ve las facturas cuya unidad está en su alcance para factura.ver.
 * La unidad de una factura es la de su OT (unidad_principal) y, si no tiene
 * OT, la del centro de costo (el de la factura o el de su cotización), la misma
 * regla que la Zona de informes. Una factura sin unidad solo la ven los globales.
 * Pagos y notas de crédito siguen a su factura.
 */
export const PERMISO_VER_FACTURA = "factura.ver";

/** Expresión SQL con la unidad de la factura `alias` (OT; si no, centro de costo). */
export function sqlUnidadFactura(alias = "f"): string {
  return `COALESCE(
    (SELECT o.unidad_principal FROM orden_trabajo o WHERE o.id = ${alias}.ot_id),
    (SELECT cc.unidad_id FROM centro_costo cc
      WHERE cc.id = COALESCE(${alias}.centro_costo_id,
                             (SELECT cot.centro_costo_id FROM cotizacion cot WHERE cot.id = ${alias}.cotizacion_id))))`;
}

@Injectable()
export class AlcanceFacturaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceService,
  ) {}

  /** null = perfil global (sin filtro); si no, las unidades de su alcance para factura.ver. */
  unidades(req: any): Promise<string[] | null> {
    return this.alcance.filtroUnidades(req, PERMISO_VER_FACTURA);
  }

  /** Ids de las facturas visibles; null = todas. */
  async idsVisibles(req: any): Promise<string[] | null> {
    const u = await this.unidades(req);
    if (!u) return null;
    if (!u.length) return [];
    const filas = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT f.id::text AS id FROM factura f
        WHERE f.tenant_id = $1::uuid AND f.deleted_at IS NULL AND ${sqlUnidadFactura("f")} = ANY($2::uuid[])`,
      req?.user?.tenantId ?? null,
      u,
    );
    return filas.map((f) => f.id);
  }

  /** Filtro Prisma sobre `factura` ({} para los globales). */
  async whereFactura(req: any): Promise<Record<string, unknown>> {
    const ids = await this.idsVisibles(req);
    return ids ? { id: { in: ids } } : {};
  }

  /** Filtro Prisma sobre pago / nota de crédito (por su factura). */
  async wherePorFactura(req: any): Promise<Record<string, unknown>> {
    const ids = await this.idsVisibles(req);
    return ids ? { facturaId: { in: ids } } : {};
  }

  /** 404 si la factura queda fuera del alcance (no se revela que existe). */
  async exigir(req: any, facturaId: string | null | undefined): Promise<void> {
    const u = await this.unidades(req);
    if (!u) return;
    const filas = u.length && facturaId
      ? await this.prisma.$queryRawUnsafe<{ id: string }[]>(
          `SELECT f.id::text AS id FROM factura f
            WHERE f.id = $1::uuid AND ${sqlUnidadFactura("f")} = ANY($2::uuid[])`,
          facturaId,
          u,
        )
      : [];
    if (!filas.length) throw new NotFoundException(`factura ${facturaId ?? ""} no encontrada`);
  }
}
