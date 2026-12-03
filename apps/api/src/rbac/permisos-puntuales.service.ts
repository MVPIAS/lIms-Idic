import { Injectable } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service";
import { EfectoPuntual, PermisoPuntual } from "./permisos-puntuales";

/** Lo que se lee por persona se guarda unos segundos: JwtStrategy lo consulta en cada petición. */
const TTL_MS = 15_000;

/**
 * Lectura de los permisos puntuales de una persona (usuario_permiso). Tolera
 * bases sin align_admin_delegada_0212.sql (devuelve []). Quien escribe en la
 * tabla llama a invalidar() para que el cambio valga de inmediato en este proceso.
 */
@Injectable()
export class PermisosPuntualesService {
  private cache = new Map<string, { exp: number; filas: PermisoPuntual[] }>();

  constructor(private readonly prisma: PrismaService) {}

  invalidar(usuarioId?: string) {
    if (usuarioId) this.cache.delete(usuarioId);
    else this.cache.clear();
  }

  /** Puntuales no vencidos (incluye los programados: esVigente los filtra al usarlos). */
  async de(usuarioId: string | null | undefined): Promise<PermisoPuntual[]> {
    if (!usuarioId) return [];
    const c = this.cache.get(usuarioId);
    if (c && c.exp > Date.now()) return c.filas;
    let filas: PermisoPuntual[] = [];
    try {
      const r = await this.prisma.$queryRawUnsafe<
        { permiso: string; efecto: EfectoPuntual; unidad_id: string | null; vigente_desde: Date | null; vigente_hasta: Date | null }[]
      >(
        `SELECT p.codigo AS permiso, up.efecto, up.unidad_id::text AS unidad_id, up.vigente_desde, up.vigente_hasta
           FROM usuario_permiso up JOIN permiso p ON p.id = up.permiso_id
          WHERE up.usuario_id = $1::uuid AND (up.vigente_hasta IS NULL OR up.vigente_hasta > now())`,
        usuarioId,
      );
      filas = (Array.isArray(r) ? r : []).map((x) => ({
        permiso: x.permiso,
        efecto: x.efecto,
        unidadId: x.unidad_id ?? null,
        vigenteDesde: x.vigente_desde,
        vigenteHasta: x.vigente_hasta,
      }));
    } catch {
      filas = [];
    }
    this.cache.set(usuarioId, { exp: Date.now() + TTL_MS, filas });
    return filas;
  }
}
