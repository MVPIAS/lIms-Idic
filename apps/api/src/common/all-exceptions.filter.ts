import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { Response } from "express";

/**
 * Filtro global de último recurso. Garantiza que:
 *  - Las HttpException (400/401/403/404…) se devuelven tal cual.
 *  - Cualquier error NO controlado (incluidos errores de Prisma/DB) se registra
 *    en el log del servidor pero NUNCA expone stack trace ni detalle interno al
 *    cliente en producción: responde un 500 genérico.
 *
 * Se registra DESPUÉS del ZodExceptionFilter (que ya captura ZodError → 400).
 *
 * Errores de cliente que no son HttpException (DAST-67): los de body-parser y
 * Express traen `status`/`statusCode` 4xx (413 cuerpo demasiado grande, 400 JSON
 * mal formado, 415…). Se responden con ese código y un mensaje genérico, sin
 * traza ni detalle interno, en vez de un 500.
 */

/** Mensajes genéricos por código 4xx de errores que no son HttpException. */
const MENSAJE_4XX: Record<number, string> = {
  400: "Solicitud mal formada",
  413: "El cuerpo de la solicitud supera el tamaño permitido",
  415: "Tipo de contenido no admitido",
};

/** ¿BadRequestException creada por Nest a partir de un JSON o una URI mal formados? */
export function esErrorDeParseo(status: number, body: unknown): boolean {
  if (status !== 400 || !body || typeof body !== "object") return false;
  const m = (body as any).message;
  return typeof m === "string" && /(in JSON at position|JSON.*(position|token|input)|^Unexpected (token|end of JSON)|URI malformed)/i.test(m);
}

/** Código 4xx que trae un error de body-parser/Express (status o statusCode), o null. */
export function estadoClienteDe(e: unknown): number | null {
  if (!e || typeof e !== "object") return null;
  const v = (e as any).status ?? (e as any).statusCode;
  return typeof v === "number" && Number.isInteger(v) && v >= 400 && v <= 499 ? v : null;
}
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger("AllExceptionsFilter");
  private readonly isProd = process.env.NODE_ENV === "production";

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      // DAST-67: Nest convierte el SyntaxError de body-parser (JSON mal formado)
      // en BadRequestException con el texto del parser; se responde genérico.
      if (esErrorDeParseo(status, body)) {
        res.status(400).json({ statusCode: 400, message: MENSAJE_4XX[400] });
        return;
      }
      res.status(status).json(typeof body === "string" ? { statusCode: status, message: body } : body);
      return;
    }

    const cliente = estadoClienteDe(exception);
    if (cliente !== null) {
      this.logger.warn(`Solicitud rechazada (${cliente}): ${exception instanceof Error ? exception.message : String(exception)}`);
      res.status(cliente).json({ statusCode: cliente, message: MENSAJE_4XX[cliente] ?? "Solicitud no válida" });
      return;
    }

    // Error no controlado: log completo en servidor, mensaje genérico al cliente.
    this.logger.error(
      exception instanceof Error ? exception.stack ?? exception.message : String(exception),
    );

    const status = HttpStatus.INTERNAL_SERVER_ERROR;
    res.status(status).json({
      statusCode: status,
      error: "Internal Server Error",
      message: this.isProd
        ? "Error interno del servidor"
        : exception instanceof Error
          ? exception.message
          : "Error desconocido",
    });
  }
}
