import {
  Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards, ParseUUIDPipe,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiTags, ApiBearerAuth } from "@nestjs/swagger";
import { CuerpoZod } from "../integracion/cuerpo-zod";
import { z } from "zod";
import { admiteNulo, separarVaciados } from "../common/vaciados";

import { ClienteService } from "./cliente.service";
import { validaRut } from "../common/rut.validator";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso } from "../auth/permisos.decorator";

/** Texto opcional: "" (campo vacío del formulario) se trata como «no informado». */
const opcional = (max?: number) =>
  z.preprocess((v) => (v === "" ? undefined : v), (max ? z.string().max(max) : z.string()).optional());

/**
 * `tipo` es un código de la lista parametrizable `parametro_sistema` /
 * tipo_cliente (Ley 17.798, Ejército, …). Aquí solo se valida la forma; que sea
 * un valor vigente lo comprueba el servicio contra la lista (tipo-cliente.ts).
 */
const CrearClienteSchema = z.object({
  rut: z.string().refine((r) => validaRut(r), {
    message: "RUT chileno inválido (no pasa módulo 11)",
  }),
  razonSocial: z.string().trim().min(1, "Indique la razón social.").max(200),
  nombreFantasia: opcional(200),
  giro: opcional(200),
  tipo: z.string({ required_error: "Indique el tipo de cliente." }).trim().min(1, "Indique el tipo de cliente.").max(30),
  direccion: opcional(),
  // Comuna del receptor de la factura electrónica (exportación para facturación).
  comuna: opcional(80),
  ciudad: opcional(80),
  region: opcional(80),
  telefono: opcional(40),
  email: z.preprocess((v) => (v === "" ? undefined : v), z.string().email("Correo no válido").optional()),
  diasCredito: z.number().int().positive().default(30),
  // EP-00 0.1 (recorrido MP-02, D02-16): forma de pago habitual y contacto principal.
  formaPagoHabitual: opcional(30),
  contactoNombre: opcional(160),
  contactoCargo: opcional(120),
  contactoEmail: z.preprocess((v) => (v === "" ? undefined : v), z.string().email("Correo del contacto no válido").max(160).optional()),
  contactoTelefono: opcional(40),
  // BPCH-19 (respuesta IDIC 17-11-2026): código de empresa que va en el 2.º tramo
  // del número del Informe de Inspección BPCH (3000/<empresa>/OT/muestra). "" = quitarlo.
  codigoEmpresa: z.preprocess(
    (v) => (typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : v),
    z.string().max(20, "Código de empresa: máximo 20 caracteres.").regex(/^[A-Za-z0-9-]+$/, "El código de empresa solo admite letras, dígitos y guion (sin «/»).").nullable().optional(),
  ),
  // Contrato 4.1.1/4.1.3: condiciones especiales. "" (campo vacío) = quitarlas.
  listaPrecioId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid("Elija una lista de precios de la lista.").nullable().optional()),
  descuentoEspecialPct: z.preprocess(
    (v) => (v === "" || v === null ? null : typeof v === "string" ? Number(v.replace(",", ".")) : v),
    z
      .number({ invalid_type_error: "El descuento especial debe ser un número." })
      .min(0, "El descuento especial no puede ser negativo.")
      .lt(100, "El descuento especial debe ser menor que 100 %.")
      .nullable()
      .optional(),
  ),
  condicionesEspeciales: z.preprocess((v) => (v === "" ? null : v), z.string().max(2000, "Condiciones especiales: máximo 2000 caracteres.").nullable().optional()),
});
/** Planta del cliente (EP-00 0.1: «Planta(s) [nombre, dirección]»). */
const PlantaSchema = z.object({
  codigo: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().max(20).regex(/^[A-Za-z0-9_-]+$/, "El código solo admite letras, dígitos, - y _.").optional()),
  nombre: z.string({ required_error: "Indique el nombre de la planta." }).trim().min(1, "Indique el nombre de la planta.").max(200),
  direccion: opcional(300),
  ciudad: opcional(80),
  region: opcional(80),
  telefono: opcional(40),
});
const PlantaActualizarSchema = PlantaSchema.omit({ codigo: true }).partial().extend({ activa: z.boolean().optional() });
const TipoSchema = z.object({ tipo: CrearClienteSchema.shape.tipo });
const ActualizarClienteSchema = CrearClienteSchema.partial().extend({
  // En la edición diasCredito no debe volver al valor por defecto si no viene.
  diasCredito: z.number().int().positive().optional(),
});

const MotivoBloqueoSchema = z.object({
  motivo: z.string().trim().min(5, "Indique el motivo (mínimo 5 caracteres).").max(1000),
});

@ApiTags("clientes")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("clientes")
export class ClienteController {
  constructor(private readonly svc: ClienteService) {}

  @Get()
  @RequierePermiso("cliente.ver")
  async listar(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
    @Query("tipo") tipo?: string,
    @Req() req?: any,
  ) {
    return this.svc.listar({
      page: parseInt(page),
      limit: parseInt(limit),
      search,
      tipo,
      tenantId: req?.user?.tenantId,
    });
  }

  /**
   * Reunión 2 · clientes con facturas impagas vencidas (propuesta de bloqueo para
   * el Jefe DCO) y los ya bloqueados. ?todos=1 incluye a los que no deben nada.
   */
  @Get("morosos")
  @RequierePermiso("cliente.ver")
  morosos(@Query("todos") todos: string | undefined, @Req() req: any) {
    return this.svc.morosos(req?.user?.tenantId, todos === "1");
  }

  @Get(":id")
  @RequierePermiso("cliente.ver")
  async detalle(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.detalle(id, req?.user?.tenantId);
  }

  @Post()
  @CuerpoZod(CrearClienteSchema)
  @RequierePermiso("cliente.crear")
  async crear(@Body() body: unknown, @Req() req: any) {
    const data = CrearClienteSchema.parse(body);
    return this.svc.crear(data, req?.user?.tenantId);
  }

  @Patch(":id")
  @CuerpoZod(ActualizarClienteSchema)
  @RequierePermiso("cliente.editar")
  async actualizar(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    // Los datos vaciados en la ficha llegan como null y se guardan vacíos.
    const { cuerpo, vaciados } = separarVaciados(ActualizarClienteSchema, (c) => admiteNulo("cliente", c), body);
    const data = { ...ActualizarClienteSchema.parse(cuerpo), ...vaciados };
    return this.svc.actualizar(id, data, req?.user?.tenantId);
  }

  /**
   * Reclasificar SOLO el tipo de cliente desde la cotización (Comercial R2: si el
   * cliente tiene un tipo antiguo, la pantalla de cotización permite corregirlo).
   * Exige `cotizacion.crear` y no `cliente.editar`: es parte de cotizar y no da
   * acceso al resto de la ficha. El nuevo tipo debe estar vigente.
   */
  @Patch(":id/tipo")
  @CuerpoZod(TipoSchema)
  @RequierePermiso("cotizacion.crear")
  async cambiarTipo(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { tipo } = TipoSchema.parse(body ?? {});
    return this.svc.actualizar(id, { tipo }, req?.user?.tenantId);
  }

  /**
   * Reunión 2 · bloqueo de clientes con facturas impagas: atribución del Jefe del
   * Departamento Comercial (permiso `cliente.bloquear` + jefatura del DCO). Un
   * cliente bloqueado no recibe cotizaciones ni se le registra la aceptación.
   */
  @Post(":id/bloquear")
  @RequierePermiso("cliente.bloquear")
  async bloquear(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { motivo } = MotivoBloqueoSchema.parse(body ?? {});
    return this.svc.bloquear(id, motivo, req?.user?.tenantId, req);
  }

  /**
   * Desbloqueo / excepción (reunión 2 y COM-05): lo autoriza el Jefe DCO o su
   * subrogante con motivo; la excepción cubre las facturas vencidas de ese momento.
   */
  @Post(":id/desbloquear")
  @RequierePermiso("cliente.bloquear")
  async desbloquear(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    const { motivo } = MotivoBloqueoSchema.parse(body ?? {});
    return this.svc.desbloquear(id, motivo, req?.user?.tenantId, req);
  }

  /** Historial de bloqueos y desbloqueos del cliente. */
  @Get(":id/bloqueos")
  @RequierePermiso("cliente.ver")
  bloqueos(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.historialBloqueos(id, req?.user?.tenantId);
  }

  /** COM-05 · Mora del cliente: facturas vencidas por tramo (30 aviso · 60 bloqueo · 90 CDE) y excepciones. */
  @Get(":id/mora")
  @RequierePermiso("cliente.ver")
  async mora(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.mora(id, req?.user?.tenantId);
  }

  @Get(":id/contactos")
  @RequierePermiso("cliente.ver")
  async contactos(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.contactos(id, req?.user?.tenantId);
  }

  /* --- Plantas del cliente (EP-00 0.1, BL-172) --- */

  @Get(":id/plantas")
  @RequierePermiso("cliente.ver")
  async plantas(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.plantas(id, req?.user?.tenantId);
  }

  @Post(":id/plantas")
  @CuerpoZod(PlantaSchema)
  @RequierePermiso("cliente.editar")
  async crearPlanta(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.crearPlanta(id, PlantaSchema.parse(body ?? {}), req?.user?.tenantId);
  }

  @Patch(":id/plantas/:plantaId")
  @CuerpoZod(PlantaActualizarSchema)
  @RequierePermiso("cliente.editar")
  async actualizarPlanta(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("plantaId", ParseUUIDPipe) plantaId: string,
    @Body() body: unknown,
    @Req() req: any,
  ) {
    return this.svc.actualizarPlanta(id, plantaId, PlantaActualizarSchema.parse(body ?? {}), req?.user?.tenantId);
  }
}
