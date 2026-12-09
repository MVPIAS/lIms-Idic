import { Controller, Get, HttpCode, Module, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { PrismaClient } from "@prisma/client";
import { Public } from "../auth/public.decorator";
import { RequierePermiso } from "../auth/permisos.decorator";
import { ZONA_CHILE, hoyChile } from "../common/fecha-chile";

/**
 * Respuesta PÚBLICA de /api/health (pentest INF-22/30): solo el estado. Sin
 * versión, zona horaria ni detalle de servicios, que ayudaban a perfilar el
 * servidor. Con la base caída responde 503 y status=degraded, que es lo que
 * miran las sondas de Docker, Caddy y chequeo-salud.sh.
 */
export function saludPublica(bdOk: boolean): { codigo: number; cuerpo: { status: "ok" | "degraded" } } {
  return bdOk ? { codigo: 200, cuerpo: { status: "ok" } } : { codigo: 503, cuerpo: { status: "degraded" } };
}

/** Detalle para administración (con sesión y permiso): base, zona y versión. */
export function saludDetalle(bdOk: boolean, zonaSesion: string | null) {
  return {
    status: bdOk ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    services: { database: bdOk ? "ok" : "down" },
    // Frente f8: zona del IDIC, «hoy» que usa la API y zona de su sesión de base de datos.
    zonaHoraria: { zona: ZONA_CHILE, hoy: hoyChile(), sesionBd: zonaSesion },
    version: "0.1.0",
  };
}

@ApiTags("health")
@Controller("health")
class HealthController {
  private prisma = new PrismaClient();

  private async sondaBd(): Promise<{ ok: boolean; zona: string | null }> {
    try {
      const [r] = await this.prisma.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`;
      return { ok: true, zona: r?.tz ?? null };
    } catch {
      return { ok: false, zona: null };
    }
  }

  // Sonda de vida: debe responder sin token (la usan Caddy/Docker).
  @Public()
  @Get()
  async check(@Res({ passthrough: true }) res: { status: (c: number) => unknown }) {
    const { ok } = await this.sondaBd();
    const r = saludPublica(ok);
    res.status(r.codigo);
    return r.cuerpo;
  }

  // Detalle: solo con sesión y permiso de administración de la plataforma.
  @Get("detalle")
  @HttpCode(200)
  @RequierePermiso("admin.respaldos")
  async detalle() {
    const { ok, zona } = await this.sondaBd();
    return saludDetalle(ok, zona);
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
