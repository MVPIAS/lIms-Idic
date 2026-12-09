import { Injectable, Optional, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { getJwtSecret } from "../common/jwt-secret";
import { TokenIntegracionService } from "../integracion/token-integracion.service";
import { TIPO_TOKEN_INTEGRACION } from "../integracion/token-integracion.reglas";
import { PermisosPuntualesService } from "../rbac/permisos-puntuales.service";
import { permisosEnVivo } from "../rbac/permisos-puntuales";
import { SesionVigenteService } from "./sesion-vigente";

export interface JwtPayload {
  sub: string;
  username: string;
  tenantId: string;
  roles?: string[];
  permisos?: string[];
  /** Permisos que el token lleva SOLO por un permiso puntual (se recalculan en vivo). */
  pp?: string[];
  unidades?: string[];
  unidadGlobal?: boolean;
  /** Perfil de bandeja calculado por AlcanceService (informativo). */
  perfil?: string;
  /** Unidad del perfil activo elegido en ESTA sesión (F028). Sin claim = todos sus perfiles. */
  pu?: string;
  /** true = contraseña temporal pendiente de cambio (PermisoGuard bloquea casi todo). */
  cambioClave?: boolean;
  /** true = administrador que debe activar el 2FA obligatorio (SAST-36). */
  alta2fa?: boolean;
  // Tipo de token: "refresh" solo debe servir para renovar en /auth/refresh,
  // nunca como bearer de API. Los access token no llevan `type` (o "access").
  type?: string;
  /** Token de integración: id de la fila en token_integracion. */
  jti?: string;
  /** Versión de token del usuario al emitirlo (usuario.token_version). */
  tv?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, "jwt") {
  constructor(
    private readonly integracion: TokenIntegracionService,
    @Optional() private readonly puntuales?: PermisosPuntualesService,
    @Optional() private readonly sesiones?: SesionVigenteService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(),
      // Se acota la verificación a HS256. Sin esto, la librería aceptaría
      // cualquier algoritmo declarado en el token (vector alg=none / confusión).
      algorithms: ["HS256"],
      // El request llega a validate() para los tokens de integración (cabecera y IP).
      passReqToCallback: true,
    });
  }

  // Lo que devuelve queda en req.user (lo usa PermisoGuard).
  async validate(req: any, payload: JwtPayload) {
    // Un refresh token (larga duración, 7d) NO puede usarse como credencial de
    // API: solo vale en POST /auth/refresh. Si se presenta como Bearer, se rechaza.
    if (payload.type === "refresh") {
      throw new UnauthorizedException("Token de refresco no válido como credencial de acceso");
    }
    // Token de integración (contrato §4.7.4): además de la firma, se exige que
    // siga vigente en token_integracion (no revocado, no vencido, mismo hash).
    // Actúa con los permisos y el alcance del rol de su cuenta de servicio.
    if (payload.type === TIPO_TOKEN_INTEGRACION) {
      return this.integracion.validar(req, payload);
    }
    // SAST-34: usuario inactivo o borrado, o token anterior a un logout / cambio
    // de contraseña o de roles (tokenVersion distinta) → 401. Caché de 30 s.
    if (this.sesiones && !(await this.sesiones.vigente(payload.sub, payload.tv))) {
      throw new UnauthorizedException("Sesión no vigente");
    }
    return {
      sub: payload.sub,
      username: payload.username,
      tenantId: payload.tenantId,
      roles: payload.roles ?? [],
      // Permisos puntuales en vivo: un NEGAR o el cierre de un CONCEDER vale
      // desde la siguiente petición, sin esperar a que venza el token (8 h).
      permisos: this.puntuales
        ? permisosEnVivo(payload.permisos ?? [], payload.pp, await this.puntuales.de(payload.sub))
        : payload.permisos ?? [],
      unidades: payload.unidades ?? [],
      // SAST-34: sin claim → NO global (falla cerrado). Todos los tokens que
      // emite AuthService (ingreso y renovación) llevan el claim.
      unidadGlobal: payload.unidadGlobal ?? false,
      perfil: payload.perfil,
      perfilUnidad: typeof payload.pu === "string" ? payload.pu : null,
      cambioClave: payload.cambioClave === true,
      alta2fa: payload.alta2fa === true,
    };
  }
}
