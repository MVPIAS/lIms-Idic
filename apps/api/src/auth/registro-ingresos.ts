/**
 * Bitácora de ingresos (contrato §4.7.1): ingreso correcto, intento fallido,
 * bloqueo por intentos y cierre de sesión quedan en audit_log con la IP. El
 * cierre (POST /auth/logout) lo registra AuditInterceptor, como toda acción de
 * un usuario autenticado. Nunca se guarda la contraseña ni el código 2FA.
 *
 * Para que un ataque no llene la bitácora, los intentos fallidos se registran
 * hasta un tope por IP y otro en total, por minuto; el límite de ingresos por IP
 * (ThrottlerGuard) ya corta antes lo normal. Un bloqueo se registra siempre.
 */
export type EventoIngreso = "ingreso" | "ingreso-fallido" | "bloqueo-intentos";

export interface OrigenIngreso {
  ip?: string | null;
  userAgent?: string | null;
}

/** Largo máximo del usuario intentado que se guarda. */
export const LARGO_USUARIO_INTENTADO = 40;

/** IP admisible en la columna INET (IPv4 mapeada → IPv4); null si no se reconoce. */
export function ipAdmisible(cruda: string | null | undefined): string | null {
  if (!cruda) return null;
  const ip = cruda.startsWith("::ffff:") ? cruda.slice(7) : cruda;
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) return ip.split(".").every((o) => Number(o) <= 255) ? ip : null;
  return ip.includes(":") && /^[0-9a-fA-F:]+$/.test(ip) ? ip : null;
}

/** Usuario intentado: sin caracteres de control y recortado. */
export function usuarioIntentado(v: string): string {
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return t.length > LARGO_USUARIO_INTENTADO ? `${t.slice(0, LARGO_USUARIO_INTENTADO)}…` : t;
}

/** Fila de audit_log del evento (sin tenant). */
export function filaIngreso(d: {
  evento: EventoIngreso;
  username: string;
  usuarioId?: string | null;
  motivo?: string | null;
  origen?: OrigenIngreso;
}) {
  return {
    usuarioId: d.usuarioId ?? null,
    username: usuarioIntentado(d.username),
    ip: ipAdmisible(d.origen?.ip),
    userAgent: d.origen?.userAgent ? String(d.origen.userAgent).slice(0, 500) : null,
    accion: d.evento,
    entidadTipo: "auth",
    motivo: d.motivo ?? null,
    metadata: { ruta: "POST /auth/login" },
  };
}

/** Tope de filas de intentos fallidos por IP y en total, por ventana. */
export class TopeFallidos {
  private porIp = new Map<string, number>();
  private total = 0;
  private inicio = 0;
  constructor(
    private readonly maxIp = 10,
    private readonly maxTotal = 120,
    private readonly ventanaMs = 60_000,
  ) {}

  permite(ip: string | null, ahora = Date.now()): boolean {
    if (ahora - this.inicio >= this.ventanaMs) {
      this.inicio = ahora;
      this.porIp.clear();
      this.total = 0;
    }
    const k = ip ?? "?";
    const n = this.porIp.get(k) ?? 0;
    if (n >= this.maxIp || this.total >= this.maxTotal) return false;
    this.porIp.set(k, n + 1);
    this.total++;
    return true;
  }
}
