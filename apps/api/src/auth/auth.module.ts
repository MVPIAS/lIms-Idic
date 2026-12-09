import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";

import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtStrategy } from "./jwt.strategy";
import { DirectorioService } from "./directorio";
import { SesionVigenteService } from "./sesion-vigente";
import { getJwtSecret } from "../common/jwt-secret";
// Tokens de integración (§4.7.4): JwtStrategy los valida contra token_integracion.
import { IntegracionModule } from "../integracion/integracion.module";

@Module({
  imports: [
    PassportModule,
    IntegracionModule,
    JwtModule.register({
      secret: getJwtSecret(),
      // Se fija explícitamente el algoritmo de firma (HS256, simétrico). Evita
      // que un cambio de configuración o un token manipulado use otro algoritmo
      // (p. ej. alg=none o confusión HS/RS). La verificación fija el mismo
      // algoritmo en JwtStrategy (`algorithms: ["HS256"]`).
      signOptions: { expiresIn: process.env.JWT_EXPIRES_IN ?? "8h", algorithm: "HS256" },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, DirectorioService, SesionVigenteService],
  exports: [AuthService],
})
export class AuthModule {}
