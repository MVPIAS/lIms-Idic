import { Injectable, Optional } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service";

/**
 * Pentest SAST-34 · el access token (8 h) deja de valer cuando el usuario se
 * desactiva, se borra o cambia su tokenVersion (logout, cambio de contraseña,
 * cambio de roles, retiro del rol ADMIN por el directorio), sin esperar a que
 * venza. Para no consultar la base en cada petición, el estado de cada usuario
 * se guarda en memoria 30 s: ese es el retardo máximo de la revocación.
 */
export const CACHE_SESION_MS = 30_000;

export interface EstadoUsuario {
  tokenVersion: number;
  activo: boolean;
}

/** ¿Sigue vigente un token con versión `tv` para este estado de usuario? */
export function sesionVigente(estado: EstadoUsuario | null, tv: number | undefined): boolean {
  return !!estado && estado.activo && estado.tokenVersion === (tv ?? 0);
}

@Injectable()
export class SesionVigenteService {
  private readonly cache = new Map<string, { estado: EstadoUsuario | null; hasta: number }>();

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  /** Estado del usuario (null si no existe), leído de la base como mucho cada 30 s. */
  async estado(usuarioId: string, ahora = Date.now()): Promise<EstadoUsuario | null> {
    const c = this.cache.get(usuarioId);
    if (c && c.hasta > ahora) return c.estado;
    if (!this.prisma) return null;
    const u = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { tokenVersion: true, estado: true, deletedAt: true },
    });
    const estado = u ? { tokenVersion: u.tokenVersion ?? 0, activo: u.estado === "activo" && !u.deletedAt } : null;
    this.cache.set(usuarioId, { estado, hasta: ahora + CACHE_SESION_MS });
    // Tope de memoria: si la tabla crece mucho se vacía (se recarga sola).
    if (this.cache.size > 10_000) this.cache.clear();
    return estado;
  }

  /** Olvida el estado guardado (tras un cambio hecho en este mismo proceso). */
  invalidar(usuarioId?: string) {
    if (usuarioId) this.cache.delete(usuarioId);
    else this.cache.clear();
  }

  async vigente(usuarioId: string, tv: number | undefined, ahora = Date.now()): Promise<boolean> {
    let e = await this.estado(usuarioId, ahora);
    // Token MÁS NUEVO que lo guardado (nuevo ingreso tras un logout o un cambio
    // de contraseña): la caché está atrasada, se relee una vez.
    if (e && (tv ?? 0) > e.tokenVersion) {
      this.invalidar(usuarioId);
      e = await this.estado(usuarioId, ahora);
    }
    return sesionVigente(e, tv);
  }
}
