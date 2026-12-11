import {
  Body, Controller, Get, Module, Param, Patch, Post, Put, Query, Req, UseGuards, Injectable, ParseUUIDPipe,
  ConflictException, ForbiddenException, Delete, BadRequestException, NotFoundException,
} from "@nestjs/common";
import { elegirPrecio, itemsListaVigente } from "../lista-precio/precio-lista";
import { leerConfigCircuito } from "../cotizacion/circuito-config";
import { reglaDeTipoCliente } from "../cotizacion/validez";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CuerpoZod } from "../integracion/cuerpo-zod";
import { z } from "zod";
import { CANTIDAD_MAXIMA_LINEA, MENSAJE_MONTO_MAXIMO, MONTO_MAXIMO, lineaDentroDeRango, totalDentroDeRango } from "../common/monto-maximo";
import { PrismaService } from "../common/prisma.service";
import { BaseCrudService, DEV_TENANT } from "../common/base-crud.service";
import { BaseCrudController } from "../common/base-crud.controller";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso, RequierePermisoCrud } from "../auth/permisos.decorator";
import {
  ESTADOS_FACTURA,
  borradorSinImporte,
  esNumeroBorrador,
  estadoPorPagos,
  lineasDesdeCotizacion,
  lineasDesdeOt,
  lineasNoEjecutados,
  type EnsayoNoEjecutado,
  numeroBorrador,
  TIPOS_DOCUMENTO,
  nombreDocumento,
  type TipoDocumento,
  totales,
  validarNotaCredito,
  validarPago,
} from "./reglas-factura";
import { SQL_ZONA, hoyChile, hoyFechaChile } from "../common/fecha-chile";
import { DocumentoCobroFuentePrevia, ExportacionFacturaController, ExportacionFacturaService } from "./exportacion-factura.controller";
import { avisarGestor } from "../common/eventos";
import { AlcanceFacturaService } from "./alcance-factura";

/* ===================== FACTURAS ===================== */
@Injectable()
export class FacturaService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, {
      model: "factura",
      search: ["numero"],
      include: { lineas: true, pagos: true, notasCredito: true },
    });
  }
  /** Crea la factura con sus líneas, calculando neto/IVA/total. */
  async crearConLineas(dto: any, tenantId: string = DEV_TENANT) {
    tenantId = tenantId ?? DEV_TENANT;
    const lineas = (dto.lineas ?? []).map((l: any) => ({
      descripcion: l.descripcion,
      cantidad: l.cantidad ?? 1,
      precioUnitario: l.precioUnitario,
      subtotal: (l.cantidad ?? 1) * l.precioUnitario,
    }));
    const neto = lineas.reduce((a: number, l: any) => a + Number(l.subtotal), 0);
    const ivaPct = dto.ivaPct ?? 19;
    const ivaMonto = Math.round((neto * ivaPct) / 100);
    return this.prisma.factura.create({
      data: {
        tenantId,
        numero: dto.numero,
        clienteId: dto.clienteId,
        otId: dto.otId ?? null,
        neto,
        ivaMonto,
        ivaPct,
        total: neto + ivaMonto,
        estado: dto.estado ?? "emitida",
        origen: dto.origen ?? "sistema",
        tipoDocumento: dto.tipoDocumento ?? "factura",
        ...(dto.fechaEmision ? { fechaEmision: new Date(`${dto.fechaEmision}T00:00:00Z`) } : {}),
        lineas: { create: lineas },
      },
      include: { lineas: true },
    });
  }
  /** Saldo pendiente = total − pagos + notas de crédito. */
  async saldo(id: string, tenantId?: string) {
    const f = await this.detalle(id, tenantId); // scope por tenant (404 si es de otro)
    const pagado = f.pagos.reduce((a: number, p: any) => a + Number(p.monto), 0);
    const nc = f.notasCredito.reduce((a: number, n: any) => a + Number(n.monto), 0);
    // Una factura anulada no se cobra: su saldo es cero (recorrido 30, fallo 50).
    return { total: Number(f.total), pagado, notasCredito: nc, saldo: f.estado === "anulada" ? 0 : Number(f.total) - pagado - nc, estado: f.estado };
  }
  /**
   * ¿Otro documento del tenant ya usa ese número? COM-30: la numeración es por
   * tipo de documento (una boleta y una factura pueden tener el mismo folio).
   */
  async numeroOcupado(numero: string, exceptoId: string, tenantId?: string, tipoDocumento?: string) {
    const tipo = tipoDocumento ?? (await this.prisma.factura.findFirst({ where: { id: exceptoId }, select: { tipoDocumento: true } }))?.tipoDocumento ?? "factura";
    const otra = await this.prisma.factura.findFirst({
      where: { tenantId: tenantId ?? DEV_TENANT, numero, tipoDocumento: tipo, NOT: { id: exceptoId } },
      select: { id: true },
    });
    return !!otra;
  }

  /**
   * Listado para Finanzas con filtro por estado (?estado=pendiente = «Pendiente
   * de facturar», ?estado=por_cobrar = emitidas y con pago parcial) y, por fila,
   * cliente, OT, lo pagado y el saldo.
   */
  async listarFinanzas(q: { page?: number; limit?: number; search?: string; estado?: string }, tenantId?: string, alcanceWhere: Record<string, unknown> = {}) {
    // alcanceWhere: facturas de las unidades de quien consulta (SAST-11; {} = global).
    const where: any = { ...alcanceWhere };
    if (q.estado) where.estado = q.estado === "por_cobrar" ? { in: ["emitida", "parcial"] } : q.estado;
    const r = await this.listar({ page: q.page, limit: q.limit, search: q.search, where }, tenantId);
    const clienteIds = [...new Set(r.data.map((f: any) => f.clienteId).filter(Boolean))] as string[];
    const otIds = [...new Set(r.data.map((f: any) => f.otId).filter(Boolean))] as string[];
    const [clientes, ots] = await Promise.all([
      clienteIds.length
        ? this.prisma.cliente.findMany({ where: { id: { in: clienteIds } }, select: { id: true, razonSocial: true, rut: true } })
        : Promise.resolve([] as { id: string; razonSocial: string; rut: string | null }[]),
      otIds.length
        ? this.prisma.ordenTrabajo.findMany({ where: { id: { in: otIds } }, select: { id: true, codigo: true } })
        : Promise.resolve([] as { id: string; codigo: string }[]),
    ]);
    const cli = new Map<string, any>(clientes.map((c) => [c.id, c]));
    const otm = new Map<string, any>(ots.map((o) => [o.id, o]));
    return {
      ...r,
      data: r.data.map((f: any) => {
        const pagado = (f.pagos ?? []).reduce((a: number, p: any) => a + Number(p.monto), 0);
        const nc = (f.notasCredito ?? []).reduce((a: number, x: any) => a + Number(x.monto), 0);
        return {
          ...f,
          cliente: cli.get(f.clienteId) ?? null,
          ot: f.otId ? otm.get(f.otId) ?? null : null,
          pagado,
          saldo: f.estado === "anulada" ? 0 : Number(f.total) - pagado - nc,
        };
      }),
    };
  }

  /**
   * Factura en BORRADOR («pendiente») al cerrar una OT con cobro. Va dentro de
   * la transacción del cierre (`tx`). Importes, moneda, IVA y centro de costo
   * salen de la cotización ACEPTADA de la OT; si la OT no tiene cotización (o
   * no está aceptada) el borrador nace sin líneas y Finanzas las completa antes
   * de emitir. Idempotente: si ya existe la factura del cierre de esa OT, la devuelve.
   */
  async crearBorradorDesdeOt(
    tx: any,
    ot: { id: string; codigo: string; tenantId: string; clienteId: string; cotizacionId: string | null; centroCostoId: string | null },
    usuarioId: string | null,
  ) {
    // Una sola factura por OT: la del cierre o la de la tasa de internación que
    // BPCH ya remitió a facturación (bpch/internacion).
    const existente = await tx.factura.findFirst({
      where: { otId: ot.id, origen: { in: ["cierre_ot", "tasa_internacion"] }, deletedAt: null, NOT: { estado: "anulada" } },
      include: { lineas: true },
    });
    if (existente) return existente;

    const cot = ot.cotizacionId
      ? await tx.cotizacion.findFirst({ where: { id: ot.cotizacionId, tenantId: ot.tenantId }, include: { lineas: true } })
      : null;
    const aceptada = cot && cot.estado === "aceptada" ? cot : null;
    const moneda = aceptada?.moneda ?? "CLP";
    const ivaPct = aceptada ? Number(aceptada.ivaPct) : 19;
    // Lote 4: los ensayos «No ejecutado» (cierre por incumplimiento) no se cobran.
    const noEjecutados = aceptada ? await this.ensayosNoEjecutados(tx, ot.id) : [];
    const descuentos = aceptada ? lineasNoEjecutados(aceptada, noEjecutados) : [];
    const lineas = aceptada ? [...lineasDesdeCotizacion(aceptada), ...descuentos] : await this.lineasSinCotizacion(tx, ot);
    const t = totales(lineas, ivaPct, moneda);
    const conLineas = !lineas.length
      ? "complete las líneas antes de emitir"
      : borradorSinImporte(lineas)
        ? "sus ensayos no tienen precio en la lista de precios vigente ni en la ficha: valorice las líneas antes de emitir"
        : "revise las líneas (ensayos de la OT valorizados con la lista de precios vigente o la ficha) antes de emitir";
    const obs = aceptada
      ? `Generada al cerrar la OT ${ot.codigo} con los importes de la cotización ${aceptada.codigo}.` +
        (descuentos.length
          ? ` Se descuentan ${descuentos.length} ensayo(s) «No ejecutado» por el cierre por incumplimiento.`
          : noEjecutados.length
            ? " La OT tiene ensayos «No ejecutado» sin línea propia en la cotización: revise el importe antes de emitir."
            : "")
      : cot
        ? `Generada al cerrar la OT ${ot.codigo}. La cotización ${cot.codigo} no está aceptada (${cot.estado}): ${conLineas}.`
        : `Generada al cerrar la OT ${ot.codigo}, que no tiene cotización: ${conLineas}.`;
    // El número provisional puede estar tomado por un borrador anterior ya anulado (refacturación).
    let numero = numeroBorrador(ot.codigo);
    for (let i = 2; await tx.factura.findFirst({ where: { tenantId: ot.tenantId, numero }, select: { id: true } }); i++)
      numero = `${numeroBorrador(ot.codigo).slice(0, 26)}-${i}`;
    return tx.factura.create({
      data: {
        tenantId: ot.tenantId,
        numero,
        clienteId: ot.clienteId,
        otId: ot.id,
        cotizacionId: cot?.id ?? null,
        centroCostoId: ot.centroCostoId ?? aceptada?.centroCostoId ?? null,
        moneda,
        ivaPct,
        neto: t.neto,
        ivaMonto: t.ivaMonto,
        total: t.total,
        estado: "pendiente",
        origen: "cierre_ot",
        observaciones: obs,
        creadaPor: usuarioId,
        lineas: { create: lineas },
      },
      include: { lineas: true },
    });
  }

  /**
   * Lote 4 · Ensayos del catálogo que quedaron «No ejecutado» en TODAS sus filas
   * de una muestra (cierre por incumplimiento), con el Nº de muestras.
   */
  async ensayosNoEjecutados(tx: any, otId: string): Promise<EnsayoNoEjecutado[]> {
    return tx.$queryRawUnsafe(
      `SELECT x.codigo, x.nombre, COUNT(*)::int AS muestras
         FROM (SELECT ce.codigo, ce.nombre, r.muestra_id
                 FROM resultado r
                 JOIN cat_metodo m ON m.id = r.cat_metodo_id
                 JOIN cat_ensayo ce ON ce.id = m.ensayo_id
                WHERE r.ot_id = $1::uuid AND r.deleted_at IS NULL
                GROUP BY ce.codigo, ce.nombre, r.muestra_id
               HAVING bool_and(r.estado = 'no_ejecutado')) x
        GROUP BY x.codigo, x.nombre
        ORDER BY x.codigo`,
      otId,
    );
  }

  /**
   * B-040 · Líneas de una OT sin cotización aceptada: los ensayos del catálogo
   * hechos en la OT, valorizados como en la cotización (lista de precios
   * vigente a la fecha de la OT según el tipo de cliente, o la ficha), o el
   * valor estimado de la OT si ninguno tiene precio.
   */
  async lineasSinCotizacion(tx: any, ot: { id: string; codigo: string; tenantId: string; clienteId?: string }) {
    const ensayos: { id: string; codigo: string; nombre: string; precio: unknown; cantidad: number }[] = await tx.$queryRawUnsafe(
      `SELECT ce.id::text AS id, ce.codigo, ce.nombre, ce.precio, COUNT(DISTINCT r.muestra_id)::int AS cantidad
         FROM resultado r
         JOIN cat_metodo m ON m.id = r.cat_metodo_id
         JOIN cat_ensayo ce ON ce.id = m.ensayo_id
        WHERE r.ot_id = $1::uuid AND r.deleted_at IS NULL
          -- Lote 4: lo «No ejecutado» (cierre por incumplimiento) no se cobra.
          AND r.estado <> 'no_ejecutado'
        GROUP BY ce.id, ce.codigo, ce.nombre, ce.precio
        ORDER BY ce.codigo`,
      ot.id,
    );
    const [o] = await tx.$queryRawUnsafe(
      `SELECT to_char(COALESCE(o.fecha_recepcion, o.created_at) AT TIME ZONE ${SQL_ZONA}, 'YYYY-MM-DD') AS fecha,
              -- Frente f6: el borrador va en CLP; el valor inicial del encargo solo si está en CLP.
              COALESCE(NULLIF(o.costo_estimado, 0), NULLIF(CASE WHEN COALESCE(upper(e.moneda), 'CLP') = 'CLP' THEN e.valor_inicial END, 0))::float8 AS estimado,
              cl.tipo AS "tipoCliente", ps.valor AS "reglaParam"
         FROM orden_trabajo o
         LEFT JOIN ot_encargo e ON e.ot_id = o.id
         LEFT JOIN cliente cl ON cl.id = o.cliente_id
         LEFT JOIN parametro_sistema ps ON ps.tenant_id = o.tenant_id AND ps.categoria = 'tipo_cliente' AND ps.codigo = cl.tipo
        WHERE o.id = $1::uuid`,
      ot.id,
    );
    // Frente f6: el borrador sin cotización va en CLP: solo listas en CLP (una lista en USD no se toma como pesos).
    const lista = await itemsListaVigente(tx, ot.tenantId, ensayos.map((e) => e.id), o?.fecha ?? hoyChile(), { soloMoneda: "CLP" });
    const cfg = ensayos.length ? await leerConfigCircuito(tx, ot.tenantId) : null;
    const regla = reglaDeTipoCliente(o?.tipoCliente, o?.reglaParam);
    return lineasDesdeOt(
      ensayos.map((e) => ({
        codigo: e.codigo,
        nombre: e.nombre,
        cantidad: e.cantidad,
        precio: elegirPrecio(lista.get(e.id), e.precio != null ? Number(e.precio) : null, regla, cfg!.precioEjercito)?.precio ?? null,
      })),
      o?.estimado ?? null,
      ot.codigo,
    );
  }

  /**
   * Refacturación (recorrido 30, fallo 50): Finanzas genera de nuevo la factura
   * pendiente de una OT CERRADA con cobro que se quedó sin factura viva (la
   * anterior se anuló). Mismas líneas que al cerrar la OT.
   */
  async refacturarOt(otId: string, tenantId: string | undefined, usuarioId: string | null) {
    const ot = await this.prisma.ordenTrabajo.findFirst({
      where: { id: otId, ...(tenantId ? { tenantId } : {}) },
      select: { id: true, codigo: true, tenantId: true, clienteId: true, cotizacionId: true, centroCostoId: true, estado: true, conCobro: true },
    });
    if (!ot) throw new NotFoundException("OT no encontrada.");
    if (ot.estado !== "cerrada" || !ot.conCobro)
      throw new ConflictException(`La OT ${ot.codigo} no es una OT cerrada con cobro: su factura nace al cerrarla.`);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT id FROM orden_trabajo WHERE id = $1::uuid FOR UPDATE`, ot.id);
      const viva = await tx.factura.findFirst({ where: { otId: ot.id, deletedAt: null, NOT: { estado: "anulada" } }, select: { numero: true, estado: true } });
      if (viva) throw new ConflictException(`La OT ${ot.codigo} ya tiene la factura ${viva.numero} (${viva.estado}).`);
      // Con una factura anulada con importes, la nueva copia sus líneas (Finanzas las corrige
      // antes de emitir); si no, se arma como al cerrar la OT.
      const anulada = await tx.factura.findFirst({
        where: { otId: ot.id, deletedAt: null, estado: "anulada", total: { gt: 0 } },
        orderBy: { updatedAt: "desc" },
        include: { lineas: true },
      });
      if (!anulada) return this.crearBorradorDesdeOt(tx, ot, usuarioId);
      let numero = numeroBorrador(ot.codigo);
      for (let i = 2; await tx.factura.findFirst({ where: { tenantId: ot.tenantId, numero }, select: { id: true } }); i++)
        numero = `${numeroBorrador(ot.codigo).slice(0, 26)}-${i}`;
      const nueva = await tx.factura.create({
        data: {
          tenantId: ot.tenantId,
          numero,
          clienteId: anulada.clienteId,
          otId: ot.id,
          cotizacionId: anulada.cotizacionId ?? null,
          centroCostoId: anulada.centroCostoId ?? null,
          moneda: anulada.moneda,
          ivaPct: anulada.ivaPct,
          exentaIva: anulada.exentaIva,
          neto: anulada.neto,
          ivaMonto: anulada.ivaMonto,
          total: anulada.total,
          estado: "pendiente",
          origen: anulada.origen,
          observaciones: `Refacturación de la OT ${ot.codigo}: reemplaza a la factura anulada ${anulada.numero}. Revise las líneas antes de emitir.`,
          creadaPor: usuarioId,
          lineas: {
            create: anulada.lineas.map((l: any) => ({ descripcion: l.descripcion, cantidad: l.cantidad, precioUnitario: l.precioUnitario, subtotal: l.subtotal })),
          },
        },
        include: { lineas: true },
      });
      // La tasa de internación remitida queda apuntando a la nueva factura (Tasa 1,5 % mensual).
      await tx.$executeRawUnsafe(`UPDATE calculo_tasa_internacion SET factura_id = $2::uuid WHERE factura_id = $1::uuid`, anulada.id, nueva.id);
      await tx.$executeRawUnsafe(`UPDATE bpch_internacion SET factura_id = $2::uuid, updated_at = now() WHERE factura_id = $1::uuid`, anulada.id, nueva.id);
      return nueva;
    });
  }

  /** Finanzas revisa el borrador y lo EMITE con el folio real. */
  async emitir(id: string, dto: { numero: string; fechaEmision?: Date; tipoDocumento?: TipoDocumento }, tenantId: string | undefined, usuarioId: string | null) {
    const f = await this.detalle(id, tenantId);
    if (f.estado !== "pendiente")
      throw new ConflictException(`La factura ${f.numero} no está pendiente de emitir (estado: ${f.estado}).`);
    if (esNumeroBorrador(dto.numero))
      throw new BadRequestException(`Indique el folio real de la ${nombreDocumento(dto.tipoDocumento)} (no el provisional PEND-).`);
    if (!f.lineas.length || Number(f.total) <= 0)
      throw new ConflictException("La factura no tiene importes: complete las líneas antes de emitirla.");
    // COM-30: el tipo de documento (factura o boleta) se elige al emitir; el folio es correlativo por tipo.
    const tipo = dto.tipoDocumento ?? ((f as any).tipoDocumento as TipoDocumento) ?? "factura";
    if (await this.numeroOcupado(dto.numero, id, tenantId, tipo))
      throw new ConflictException(`Ya existe otra ${nombreDocumento(tipo)} con el número ${dto.numero}`);
    const emitida = await this.prisma.factura.update({
      where: { id },
      data: {
        numero: dto.numero,
        tipoDocumento: tipo,
        fechaEmision: dto.fechaEmision ?? hoyFechaChile(),
        estado: "emitida",
        emitidaPor: usuarioId,
        emitidaAt: new Date(),
      },
      include: { lineas: true, pagos: true, notasCredito: true },
    });
    avisarGestor("factura", id); // gestor documental: documento de cobro emitido
    return emitida;
  }

  /** Corrige las líneas de un borrador (solo «pendiente»): recalcula neto, IVA y total. */
  async reemplazarLineas(
    id: string,
    dto: { lineas: { descripcion: string; cantidad: number; precioUnitario: number }[]; ivaPct?: number; observaciones?: string },
    tenantId?: string,
  ) {
    const f = await this.detalle(id, tenantId);
    if (f.estado !== "pendiente")
      throw new ConflictException(`Solo se corrigen las líneas de una factura pendiente de emitir (estado: ${f.estado}).`);
    const lineas = dto.lineas.map((l) => ({
      descripcion: l.descripcion,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      subtotal: l.cantidad * l.precioUnitario,
    }));
    const ivaPct = dto.ivaPct ?? Number(f.ivaPct ?? 19);
    const t = totales(lineas, ivaPct, f.moneda);
    return this.prisma.$transaction(async (tx) => {
      await tx.lineaFactura.deleteMany({ where: { facturaId: id } });
      return tx.factura.update({
        where: { id },
        data: {
          ivaPct,
          neto: t.neto,
          ivaMonto: t.ivaMonto,
          total: t.total,
          ...(dto.observaciones !== undefined ? { observaciones: dto.observaciones } : {}),
          lineas: { create: lineas },
        },
        include: { lineas: true, pagos: true, notasCredito: true },
      });
    });
  }

  /** Recalcula el estado de una factura emitida según sus pagos y notas de crédito. */
  async recalcularEstado(facturaId: string, tx: any = this.prisma) {
    const f = await tx.factura.findUnique({ where: { id: facturaId }, include: { pagos: true, notasCredito: true } });
    if (!f || !["emitida", "parcial", "pagada"].includes(f.estado)) return f;
    const pagado = f.pagos.reduce((a: number, p: any) => a + Number(p.monto), 0);
    const nc = f.notasCredito.reduce((a: number, x: any) => a + Number(x.monto), 0);
    const estado = estadoPorPagos(Number(f.total), pagado, nc);
    if (estado !== f.estado) await tx.factura.update({ where: { id: facturaId }, data: { estado } });
    return { ...f, estado };
  }
}
const LineaFacturaDto = z
  .object({
    descripcion: z.string().min(1),
    cantidad: z.number().positive().max(CANTIDAD_MAXIMA_LINEA).default(1),
    precioUnitario: z.number().nonnegative().max(MONTO_MAXIMO, MENSAJE_MONTO_MAXIMO),
  })
  .refine(lineaDentroDeRango, { message: MENSAJE_MONTO_MAXIMO, path: ["precioUnitario"] });
const FacturaCreate = z.object({
  numero: z.string().min(1).max(30),
  clienteId: z.string().uuid(),
  otId: z.string().uuid().optional(),
  ivaPct: z.number().min(0).max(100).default(19),
  // Una factura manual nace emitida (o pendiente, como borrador). Los estados
  // parcial/pagada los fija el registro de pagos, no el alta.
  estado: z.enum(["pendiente", "emitida"]).default("emitida"),
  origen: z.string().max(20).optional(),
  // COM-30: factura o boleta (asistencia técnica de la Delegación 11).
  tipoDocumento: z.enum(TIPOS_DOCUMENTO).default("factura"),
  // COM-06 (recorrido v6): fecha de emisión real de una factura emitida antes (p. ej. deudas que se
  // traspasan). Sin ella, la del día. La mora se cuenta desde esta fecha.
  fechaEmision: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha de emisión va como AAAA-MM-DD")
    .refine((f) => !Number.isNaN(Date.parse(`${f}T00:00:00Z`)), "La fecha de emisión no es válida")
    .refine((f) => f <= hoyChile(), "La fecha de emisión no puede ser posterior a hoy")
    .optional(),
  lineas: z.array(LineaFacturaDto).min(1).refine(totalDentroDeRango, { message: MENSAJE_MONTO_MAXIMO }),
});
const FacturaEmitir = z.object({
  numero: z.string().trim().min(1, "Indique el folio del documento").max(30),
  fechaEmision: z.coerce.date().optional(),
  // COM-30: tipo de documento tributario elegible al emitir.
  tipoDocumento: z.enum(TIPOS_DOCUMENTO).optional(),
});
/** Las líneas de ajuste (descuento) pueden ser negativas. */
const FacturaLineas = z.object({
  lineas: z
    .array(
      z
        .object({
          descripcion: z.string().trim().min(1),
          cantidad: z.number().positive().max(CANTIDAD_MAXIMA_LINEA),
          precioUnitario: z.number().min(-MONTO_MAXIMO, MENSAJE_MONTO_MAXIMO).max(MONTO_MAXIMO, MENSAJE_MONTO_MAXIMO),
        })
        .refine(lineaDentroDeRango, { message: MENSAJE_MONTO_MAXIMO, path: ["precioUnitario"] }),
    )
    .min(1, "La factura necesita al menos una línea")
    .refine(totalDentroDeRango, { message: MENSAJE_MONTO_MAXIMO }),
  ivaPct: z.number().min(0).max(100).optional(),
  observaciones: z.string().max(2000).optional(),
});
/**
 * PATCH /facturas/:id · datos SEGUROS del documento (nunca montos: neto/IVA/total
 * se derivan de las líneas al emitir).
 *   - `estado` → solo «anulada» (acto de cobranza: `factura.cobrar`). Emitir va
 *     por POST /facturas/:id/emitir; parcial/pagada los calcula el registro de pagos.
 *   - `numero`, `fechaEmision`, `origen` → corrección del documento emitido:
 *     exige ADEMÁS `factura.emitir` (quien cobra no reescribe el folio).
 */
const FacturaUpdate = z
  .object({
    estado: z.enum(["anulada"]).optional(),
    numero: z.string().trim().min(1).max(30).optional(),
    fechaEmision: z.coerce.date().optional(),
    origen: z.string().max(20).optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: "Nada que actualizar: indique estado, número, fecha u origen",
  });

/** ¿El usuario del request tiene el permiso? (SUPERADMIN siempre). */
function tienePermiso(req: any, codigo: string): boolean {
  const u = req?.user ?? {};
  return (u.roles ?? []).includes("SUPERADMIN") || (u.permisos ?? []).includes(codigo);
}

/**
 * `editar` usa `factura.cobrar`: el PATCH de estado (anular) es un acto de
 * cobranza. Ver FacturaUpdate para los campos del documento.
 *
 * NOTA: el escalamiento de cobranza (aviso_1 → aviso_2 → aviso_3 → prejudicial
 * → cde, schema.sql:981, RF-B06.3 / flujo F18) sigue fuera del producto.
 */
@ApiTags("facturas") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("facturas")
@RequierePermisoCrud({
  ver: "factura.ver",
  crear: "factura.emitir",
  editar: "factura.cobrar",
  eliminar: "factura.emitir",
})
export class FacturaController extends BaseCrudController {
  protected updateSchema = FacturaUpdate;
  constructor(
    protected svc: FacturaService,
    private readonly alcanceFactura: AlcanceFacturaService,
  ) { super(); }

  /** Listado con filtro por estado (?estado=pendiente | por_cobrar | emitida | parcial | pagada | anulada). */
  @Get()
  @RequierePermiso("factura.ver")
  listar(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
    @Req() req?: any,
    @Query("estado") estado?: string,
  ) {
    const e = estado && ([...ESTADOS_FACTURA, "por_cobrar"] as string[]).includes(estado) ? estado : undefined;
    return this.alcanceFactura
      .whereFactura(req)
      .then((w) => this.svc.listarFinanzas({ page: parseInt(page), limit: parseInt(limit), search, estado: e }, req?.user?.tenantId, w));
  }

  /** Detalle: solo si la factura está en el alcance de quien consulta (SAST-11). */
  @Get(":id")
  @RequierePermiso("factura.ver")
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    await this.alcanceFactura.exigir(req, id);
    return this.svc.detalle(id, req?.user?.tenantId);
  }

  @Delete(":id")
  @RequierePermiso("factura.emitir")
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    await this.alcanceFactura.exigir(req, id);
    return this.svc.eliminar(id, req?.user?.tenantId);
  }

  @Patch(":id")
  @CuerpoZod(FacturaUpdate)
  @RequierePermiso("factura.cobrar")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const dto = FacturaUpdate.parse(body);
    await this.alcanceFactura.exigir(req, id);
    const tocaDocumento = dto.numero !== undefined || dto.fechaEmision !== undefined || dto.origen !== undefined;
    if (tocaDocumento && !tienePermiso(req, "factura.emitir")) {
      throw new ForbiddenException("Corregir número, fecha u origen de una factura requiere factura.emitir");
    }
    const tenantId = req?.user?.tenantId;
    if (dto.numero !== undefined) {
      // UNIQUE(tenant_id, numero): se responde 409 legible en vez de un 500 de Prisma.
      if (await this.svc.numeroOcupado(dto.numero, id, tenantId)) {
        throw new ConflictException(`Ya existe otro documento del mismo tipo con el número ${dto.numero}`);
      }
    }
    if (dto.estado === "anulada") {
      const s = await this.svc.saldo(id, tenantId);
      if (s.pagado > 0)
        throw new ConflictException("La factura tiene pagos registrados: no se anula. Emita una nota de crédito.");
    }
    const r = await this.svc.actualizar(id, dto, tenantId);
    if (dto.estado === "anulada" || tocaDocumento) avisarGestor("factura", id);
    return r;
  }

  @Post()
  @CuerpoZod(FacturaCreate)
  @RequierePermiso("factura.emitir")
  crear(@Body() body: unknown, @Req() req: any) {
    return this.svc.crearConLineas(FacturaCreate.parse(body), req?.user?.tenantId);
  }
  @Get(":id/saldo")
  @RequierePermiso("factura.ver")
  async saldo(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    await this.alcanceFactura.exigir(req, id);
    return this.svc.saldo(id, req?.user?.tenantId);
  }

  /** Refacturación: nueva factura pendiente de una OT cerrada con cobro cuya factura se anuló. */
  @Post("desde-ot/:otId")
  @RequierePermiso("factura.emitir")
  refacturar(@Param("otId", ParseUUIDPipe) otId: string, @Req() req: any) {
    return this.svc.refacturarOt(otId, req?.user?.tenantId, req?.user?.sub ?? null);
  }

  /** Finanzas emite el borrador «Pendiente de facturar» con el folio real. */
  @Post(":id/emitir")
  @CuerpoZod(FacturaEmitir)
  @RequierePermiso("factura.emitir")
  async emitir(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    await this.alcanceFactura.exigir(req, id);
    return this.svc.emitir(id, FacturaEmitir.parse(body ?? {}), req?.user?.tenantId, req?.user?.sub ?? null);
  }

  /** Corrige las líneas de un borrador antes de emitirlo. */
  @Put(":id/lineas")
  @CuerpoZod(FacturaLineas)
  @RequierePermiso("factura.emitir")
  async lineas(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    await this.alcanceFactura.exigir(req, id);
    return this.svc.reemplazarLineas(id, FacturaLineas.parse(body ?? {}), req?.user?.tenantId);
  }
}

/* ===================== PAGOS ===================== */
@Injectable()
export class PagoService extends BaseCrudService {
  constructor(
    prisma: PrismaService,
    private readonly facturas: FacturaService,
  ) {
    super(prisma, { model: "pago", search: ["referencia"], include: { factura: true }, tenant: false, softDelete: false, orderBy: { fecha: "desc" } });
  }

  /** `pago` no tiene tenant_id: se acota por el tenant de su factura. */
  async listar(q: { page?: number; limit?: number; search?: string; where?: any } = {}, tenantId?: string) {
    return super.listar({ ...q, where: { ...(q.where ?? {}), ...(tenantId ? { factura: { tenantId } } : {}) } });
  }
  async detalle(id: string, tenantId?: string) {
    const p = await super.detalle(id);
    if (tenantId && p.factura?.tenantId !== tenantId) throw new NotFoundException(`pago ${id} no encontrado`);
    return p;
  }

  /**
   * Registra un pago: la factura debe estar emitida (o con pago parcial) y el
   * monto no puede superar el saldo. Actualiza el estado (parcial / pagada).
   */
  async registrar(
    dto: { facturaId: string; monto: number; medio: string; referencia?: string; numeroBoletin?: string; fecha?: Date },
    tenantId?: string,
  ) {
    const s = await this.facturas.saldo(dto.facturaId, tenantId); // 404 si es de otro tenant
    const motivo = validarPago(s.estado, s.saldo, dto.monto);
    if (motivo) throw new ConflictException(motivo);
    // Medio de pago de la lista (Catálogo › Parámetros · medio_pago; D02-13).
    if (tenantId) {
      const medios = await this.prisma.$queryRawUnsafe<{ codigo: string }[]>(
        `SELECT codigo FROM parametro_sistema WHERE tenant_id = $1::uuid AND categoria = 'medio_pago' AND activo`,
        tenantId,
      );
      if (medios.length && !medios.some((m) => m.codigo === dto.medio))
        throw new BadRequestException(`Medio de pago no válido: elija uno de la lista (${medios.map((m) => m.codigo).join(", ")}).`);
    }
    return this.prisma.$transaction(async (tx) => {
      const pago = await tx.pago.create({
        data: {
          facturaId: dto.facturaId,
          monto: dto.monto,
          medio: dto.medio,
          referencia: dto.referencia ?? null,
          numeroBoletin: dto.numeroBoletin?.trim() || null,
          ...(dto.fecha ? { fecha: dto.fecha } : {}),
        },
      });
      const factura = await this.facturas.recalcularEstado(dto.facturaId, tx);
      return { ...pago, factura: factura ? { id: factura.id, numero: factura.numero, estado: factura.estado } : null };
    });
  }

  /** Borrar un pago (corrección) recalcula el estado de la factura. */
  async eliminar(id: string, tenantId?: string) {
    const p = await this.detalle(id, tenantId);
    return this.prisma.$transaction(async (tx) => {
      await tx.pago.delete({ where: { id } });
      await this.facturas.recalcularEstado(p.facturaId, tx);
      return { ok: true, id };
    });
  }
}
const PagoCreate = z.object({
  facturaId: z.string().uuid(),
  monto: z.number().positive().max(MONTO_MAXIMO, MENSAJE_MONTO_MAXIMO),
  /** Obligatorio, de la lista medio_pago (EP-00 8.4). */
  medio: z.string().trim().min(1, "Indique el medio de pago.").max(40),
  referencia: z.string().max(80).optional(),
  /** Nº del boletín de ingreso de Tesorería (EP-00 8.4). */
  numeroBoletin: z.string().trim().max(40).optional(),
  fecha: z.coerce.date().optional(),
});
@ApiTags("pagos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("pagos")
@RequierePermisoCrud({
  ver: "factura.ver",
  crear: "factura.cobrar",
  editar: "factura.cobrar",
  eliminar: "factura.cobrar",
})
export class PagoController extends BaseCrudController {
  protected createSchema = PagoCreate;
  protected updateSchema = PagoCreate.partial();
  constructor(
    protected svc: PagoService,
    private readonly alcanceFactura: AlcanceFacturaService,
  ) { super(); }

  /** Pagos de las facturas del alcance de quien consulta (SAST-11). */
  @Get()
  @RequierePermiso("factura.ver")
  async listar(@Query("page") page = "1", @Query("limit") limit = "20", @Query("search") search?: string, @Req() req?: any) {
    const where = await this.alcanceFactura.wherePorFactura(req);
    return this.svc.listar({ page: parseInt(page), limit: parseInt(limit), search, where }, req?.user?.tenantId);
  }

  @Get(":id")
  @RequierePermiso("factura.ver")
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const p: any = await this.svc.detalle(id, req?.user?.tenantId);
    await this.alcanceFactura.exigir(req, p.facturaId);
    return p;
  }

  @Post()
  @CuerpoZod(PagoCreate)
  @RequierePermiso("factura.cobrar")
  async crear(@Body() body: unknown, @Req() req: any) {
    const dto = PagoCreate.parse(body);
    await this.alcanceFactura.exigir(req, dto.facturaId);
    return this.svc.registrar(dto, req?.user?.tenantId);
  }

  /** Un pago no se edita (cambiaría el saldo sin rastro): se elimina y se registra de nuevo. */
  @Patch(":id")
  @RequierePermiso("factura.cobrar")
  actualizar(): never {
    throw new BadRequestException("Un pago no se modifica: elimínelo y regístrelo de nuevo.");
  }

  @Delete(":id")
  @RequierePermiso("factura.cobrar")
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    const p: any = await this.svc.detalle(id, req?.user?.tenantId);
    await this.alcanceFactura.exigir(req, p.facturaId);
    return this.svc.eliminar(id, req?.user?.tenantId);
  }
}

/* ===================== NOTAS DE CRÉDITO ===================== */
@Injectable()
export class NotaCreditoService extends BaseCrudService {
  constructor(prisma: PrismaService, private readonly facturas: FacturaService) {
    super(prisma, { model: "notaCredito", search: ["numero"], include: { factura: true }, tenant: false, softDelete: false, orderBy: { fecha: "desc" } });
  }

  /**
   * Alta de nota de crédito: la factura debe estar emitida (o con pagos) y la
   * nota no puede superar el saldo. Recalcula el estado de la factura en la
   * misma transacción (una factura saldada solo con notas queda «pagada»).
   */
  async crear(data: any, tenantId?: string) {
    const s = await this.facturas.saldo(data.facturaId, tenantId); // 404 si es de otro tenant
    const motivo = validarNotaCredito(s.estado, s.saldo, Number(data.monto));
    if (motivo) throw new ConflictException(motivo);
    return this.prisma.$transaction(async (tx) => {
      const nc = await tx.notaCredito.create({ data: { facturaId: data.facturaId, numero: data.numero, monto: data.monto, motivo: data.motivo ?? null } });
      await this.facturas.recalcularEstado(data.facturaId, tx);
      return nc;
    });
  }

  /** Editar el monto o la factura revalida el saldo y recalcula ambas facturas. */
  async actualizar(id: string, data: any, tenantId?: string) {
    const actual: any = await this.detalle(id, tenantId);
    const facturaId = data.facturaId ?? actual.facturaId;
    const monto = data.monto !== undefined ? Number(data.monto) : Number(actual.monto);
    const s = await this.facturas.saldo(facturaId, tenantId);
    // El saldo ya descuenta la propia nota si sigue en la misma factura.
    const saldoSinEsta = s.saldo + (facturaId === actual.facturaId ? Number(actual.monto) : 0);
    const motivo = validarNotaCredito(s.estado, saldoSinEsta, monto);
    if (motivo) throw new ConflictException(motivo);
    return this.prisma.$transaction(async (tx) => {
      const { tenantId: _t, ...rest } = data ?? {};
      const nc = await tx.notaCredito.update({ where: { id }, data: rest });
      await this.facturas.recalcularEstado(facturaId, tx);
      if (facturaId !== actual.facturaId) await this.facturas.recalcularEstado(actual.facturaId, tx);
      return nc;
    });
  }

  /** Eliminar una nota de crédito (corrección) recalcula el estado de su factura. */
  async eliminar(id: string, tenantId?: string) {
    const actual: any = await this.detalle(id, tenantId);
    return this.prisma.$transaction(async (tx) => {
      await tx.notaCredito.delete({ where: { id } });
      await this.facturas.recalcularEstado(actual.facturaId, tx);
      return { ok: true, id };
    });
  }
}
const NotaCreditoCreate = z.object({
  facturaId: z.string().uuid(),
  numero: z.string().min(1).max(30),
  monto: z.number().positive().max(MONTO_MAXIMO, MENSAJE_MONTO_MAXIMO),
  motivo: z.string().optional(),
});
/**
 * OJO con `nc.gestionar`: NO es "nota de crédito". Está asignado a DIRECTOR,
 * JEFE_LAB y CALIDAD (perfiles de calidad, no de finanzas), luego es
 * "No Conformidad" (17025). Por eso la nota de crédito se protege con
 * `factura.emitir` y no con `nc.gestionar`. Hoy `nc.gestionar` no protege ningún
 * controlador porque el módulo de No Conformidades no existe: anotado.
 */
@ApiTags("notas-credito") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("notas-credito")
@RequierePermisoCrud({
  ver: "factura.ver",
  crear: "factura.emitir",
  editar: "factura.emitir",
  eliminar: "factura.emitir",
})
export class NotaCreditoController extends BaseCrudController {
  protected createSchema = NotaCreditoCreate;
  protected updateSchema = NotaCreditoCreate.partial();
  constructor(
    protected svc: NotaCreditoService,
    private readonly alcanceFactura: AlcanceFacturaService,
  ) { super(); }

  /** Notas de crédito de las facturas del alcance de quien consulta (SAST-11). */
  @Get()
  @RequierePermiso("factura.ver")
  async listar(@Query("page") page = "1", @Query("limit") limit = "20", @Query("search") search?: string, @Req() req?: any) {
    const where = await this.alcanceFactura.wherePorFactura(req);
    return this.svc.listar({ page: parseInt(page), limit: parseInt(limit), search, where }, req?.user?.tenantId);
  }

  private async deMiAlcance(id: string, req: any) {
    const nc: any = await this.svc.detalle(id, req?.user?.tenantId);
    await this.alcanceFactura.exigir(req, nc.facturaId);
    return nc;
  }

  @Get(":id")
  @RequierePermiso("factura.ver")
  detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.deMiAlcance(id, req);
  }

  @Post()
  @RequierePermiso("factura.emitir")
  async crear(@Body() body: unknown, @Req() req: any) {
    const dto = NotaCreditoCreate.parse(body);
    await this.alcanceFactura.exigir(req, dto.facturaId);
    return this.svc.crear(dto, req?.user?.tenantId);
  }

  @Patch(":id")
  @RequierePermiso("factura.emitir")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    await this.deMiAlcance(id, req);
    const dto = NotaCreditoCreate.partial().parse(body);
    if (dto.facturaId) await this.alcanceFactura.exigir(req, dto.facturaId);
    return this.svc.actualizar(id, dto, req?.user?.tenantId);
  }

  @Delete(":id")
  @RequierePermiso("factura.emitir")
  async eliminar(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    await this.deMiAlcance(id, req);
    return this.svc.eliminar(id, req?.user?.tenantId);
  }
}

@Module({
  // ExportacionFacturaController va primero: «/facturas/exportacion» antes que «/facturas/:id».
  controllers: [ExportacionFacturaController, FacturaController, PagoController, NotaCreditoController],
  providers: [FacturaService, PagoService, NotaCreditoService, ExportacionFacturaService, AlcanceFacturaService, DocumentoCobroFuentePrevia],
  // El cierre de la OT (ot/ot-cierre.controller.ts) crea el borrador de factura.
  exports: [FacturaService],
})
export class FacturacionModule {}
