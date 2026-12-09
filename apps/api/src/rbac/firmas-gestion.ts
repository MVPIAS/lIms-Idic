import { ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service";
import { DelegacionService } from "./delegacion.service";
import { motivoPersonaNoPermitida, PERMISO_ADMIN_TOTAL, PERMISO_FIRMAS_DEPTO, PERMISO_FIRMAS_TOTAL } from "./admin-delegada";

/**
 * Quién gestiona la imagen de firma manuscrita de quién (pentest SAST-09).
 *
 * La imagen de firma se estampa en informes y certificados oficiales: cambiar
 * la de otra persona equivale a firmar en su nombre. Por eso:
 *   · cada persona gestiona SOLO la suya (/mi-firma, sobre req.user.sub);
 *   · gestionar la de otra persona exige admin.usuarios o admin.firmas
 *     (Administración, todo el organigrama) o admin.firmas.departamento
 *     (jefe de departamento, solo las personas con roles en su rama);
 *   · `firma.registrar` ya NO da acceso a las firmas ajenas;
 *   · el titular de una firma (usuario_id) no se cambia nunca: no hay PATCH.
 */
export type ModoGestionFirmas = "total" | "departamento" | "propia";

/** Permisos que permiten gestionar firmas de otras personas (en orden de alcance). */
export const PERMISOS_GESTION_FIRMAS = [PERMISO_ADMIN_TOTAL, PERMISO_FIRMAS_TOTAL, PERMISO_FIRMAS_DEPTO] as const;

/** Lógica pura: qué firmas gestiona el usuario del token. */
export function modoGestionFirmas(user: { roles?: string[]; permisos?: string[] } | null | undefined): ModoGestionFirmas {
  const roles = user?.roles ?? [];
  const permisos = user?.permisos ?? [];
  if (roles.includes("SUPERADMIN") || permisos.includes(PERMISO_ADMIN_TOTAL) || permisos.includes(PERMISO_FIRMAS_TOTAL)) return "total";
  if (permisos.includes(PERMISO_FIRMAS_DEPTO)) return "departamento";
  return "propia";
}

@Injectable()
export class FirmasGestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly deleg: DelegacionService,
  ) {}

  private yo(req: any): string | null {
    return req?.user?.sub ?? req?.user?.id ?? null;
  }

  /**
   * Ids de las personas cuyas firmas puede ver y gestionar quien pregunta.
   * null = todas (Administración).
   */
  async gestionables(req: any): Promise<Set<string> | null> {
    const yo = this.yo(req);
    const modo = modoGestionFirmas(req?.user);
    if (modo === "total") return null;
    const ids = new Set<string>(yo ? [yo] : []);
    if (modo === "propia") return ids;
    const d = await this.deleg.firmas(req);
    if (d.modo === "total") return null;
    const filas = await this.prisma.usuarioRol.findMany({
      where: { unidadId: { in: [...d.unidades] } },
      select: { usuarioId: true },
    });
    for (const f of filas) ids.add(f.usuarioId);
    return ids;
  }

  /** Lanza 403 si quien pregunta no puede gestionar la firma de `usuarioId`. */
  async exigirGestion(req: any, usuarioId: string): Promise<void> {
    if (usuarioId && usuarioId === this.yo(req)) return;
    const modo = modoGestionFirmas(req?.user);
    if (modo === "total") return;
    if (modo === "propia") {
      throw new ForbiddenException(
        `Solo puede gestionar su propia firma. La de otra persona exige ${PERMISOS_GESTION_FIRMAS.join(", ")}.`,
      );
    }
    const d = await this.deleg.firmas(req);
    const asignaciones = await this.prisma.usuarioRol.findMany({ where: { usuarioId }, select: { unidadId: true } });
    const motivo = motivoPersonaNoPermitida(d, usuarioId, asignaciones.map((a) => a.unidadId ?? null));
    if (motivo) throw new ForbiddenException(motivo);
  }

  /** Fila explícita en la bitácora con el titular de la firma. */
  auditar(req: any, accion: string, usuarioId: string, diff: Record<string, unknown> = {}) {
    return this.deleg.auditar(req, null, accion, "firma", usuarioId, { titular: usuarioId, ...diff });
  }
}
