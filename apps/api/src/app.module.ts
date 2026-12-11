import { PlantillasFijasModule } from "./plantillas-fijas/plantillas-fijas.service";
import { Module } from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ConfigModule } from "@nestjs/config";
import { LoggerModule } from "nestjs-pino";
import { ThrottlerModule } from "@nestjs/throttler";

import { UserThrottlerGuard, throttleDesactivado } from "./common/user-throttler.guard";
import { JwtAuthGuard } from "./auth/jwt-auth.guard";
import { PermisoGuard } from "./auth/permiso.guard";
import { AuditInterceptor } from "./common/audit.interceptor";
import { AuditoriaModule } from "./auditoria/auditoria.module";
import { AuthModule } from "./auth/auth.module";
import { ClienteModule } from "./cliente/cliente.module";
import { CotizacionModule } from "./cotizacion/cotizacion.module";
import { OtModule } from "./ot/ot.module";
import { FlujoModule } from "./flujo/flujo.module";
import { HealthModule } from "./health/health.module";
import { PrismaModule } from "./common/prisma.module";
import { ComercialModule } from "./comercial/comercial.module";
import { ProyectoModule } from "./proyecto/proyecto.module";
import { SesionesS1Module } from "./comercial/sesiones-s1.module";
import { TarifasModule } from "./tarifas/tarifas.module";
import { FacturacionModule } from "./facturacion/facturacion.module";
import { AdquisicionesModule } from "./adquisiciones/adquisiciones.module";
import { LaboratorioModule } from "./laboratorio/laboratorio.module";
import { CatalogoModule } from "./catalogo/catalogo.module";
import { CatalogoV2Module } from "./catalogo/catalogo-v2.module";
import { ParametroModule } from "./catalogo/parametro.module";
import { FlujoRealModule } from "./flujo-real/flujo-real.module";
import { PlanillaCapturaModule } from "./planilla-captura/planilla-captura.module";
import { PlanillasAdminModule } from "./planillas-admin/planillas-admin.module";
import { SpcModule } from "./spc/spc.module";
import { RbacModule } from "./rbac/rbac.module";
import { AlcanceModule } from "./rbac/alcance.service";
import { AlcanceResultadoModule } from "./rbac/alcance-resultado.service";
import { AlcanceCatalogoGuard } from "./rbac/alcance-catalogo.guard";
import { AmbitoUnidadGuard } from "./rbac/ambito-unidad.guard";
import { PlantillaRenderModule } from "./plantilla-render/plantilla-render.module";
import { FeaModule } from "./fea/fea.module";
import { CrmModule } from "./crm/crm.module";
import { EncargoModule } from "./ot/encargo/encargo.module";
import { SaecModule } from "./saec/saec.module";
import { D11Module } from "./saec/d11/d11.module";
import { NotificacionDgmnModule } from "./bpch/notificacion-dgmn/notificacion-dgmn.module";
import { EquiposModule } from "./equipos/equipos.module";
import { ConfiguracionModule } from "./configuracion/configuracion.module";
import { QcModule } from "./qc/qc.module";
import { ConsumiblesModule } from "./consumibles/consumibles.module";
import { MensajeriaModule } from "./mensajeria/mensajeria.module";
import { ReportesModule } from "./reportes/reportes.module";
import { ZonaInformesModule } from "./zona-informes/zona-informes.module";
import { AvisosModule } from "./avisos/avisos.module";
import { SeguimientoModule } from "./seguimiento/seguimiento.module";
import { OficioModule } from "./oficio/oficio.module";
import { SolicitudAdquisicionModule } from "./solicitud-adquisicion/solicitud-adquisicion.module";
import { PasoMetodoModule } from "./catalogo/paso-metodo.module";
import { FeriadoModule } from "./catalogo/feriado.module";
import { DocumentosModule } from "./documentos/documentos.module";
import { AgendaModule } from "./agenda/agenda.module";
import { InstrumentosModule } from "./instrumentos/instrumentos.module";
import { CalidadModule } from "./calidad/calidad.module";
import { MantencionModule } from "./equipos/mantencion.module";
import { MetrologiaModule } from "./metrologia/metrologia.module";
import { InternacionModule } from "./internacion/internacion.module";
import { BpchModule } from "./bpch/bpch.module";
import { BpchProduccionPrototiposClasificacionModule } from "./bpch/produccion-prototipos-clasificacion.module";
import { EncuestaModule } from "./encuesta/encuesta.module";
import { RecepcionModule } from "./recepcion/recepcion.module";
import { EspecificacionTecnicaModule } from "./especificacion-tecnica/et.module";
import { MuestreoModule } from "./muestreo/muestreo.module";
import { TerrenoModule } from "./terreno/terreno.module";
import { FormulariosModule } from "./formularios/formularios.module";
import { ReglasCapturaModule } from "./formularios/reglas-captura.service";
import { IntegracionModule } from "./integracion/integracion.module";
import { IntegracionArmasModule } from "./integracion/armas/integracion-armas.module";
import { SistemaModule } from "./sistema/sistema.module";
import { CABECERAS_REDACTADAS } from "./common/log-redaccion";

/**
 * En desarrollo embellecemos los logs con `pino-pretty`, pero es una
 * devDependency OPCIONAL: si no está instalada (install --prod con NODE_ENV sin
 * fijar, un worktree recién creado, CI, etc.) pino exige el transport y Nest
 * aborta en el InstanceLoader con
 *   "unable to determine transport target for pino-pretty".
 * Por eso comprobamos que el módulo se pueda resolver y, si falta, degradamos a
 * logs JSON en vez de tumbar el arranque. `require.resolve` está disponible
 * porque este paquete compila a CommonJS (tsconfig `module: "commonjs"`).
 */
function prettyTransport() {
  if (process.env.NODE_ENV === "production") return undefined;
  try {
    require.resolve("pino-pretty");
    return { target: "pino-pretty", options: { singleLine: true } };
  } catch {
    return undefined;
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? "info",
        transport: prettyTransport(),
        // SAST-32: nunca al log el JWT, las cookies ni las firmas de integración.
        redact: { paths: CABECERAS_REDACTADAS, censor: "[REDACTADO]" },
      },
    }),
    // Rate limiting global. UN SOLO throttler: en @nestjs/throttler v5 CADA
    // throttler con nombre del array se aplica a TODAS las rutas, así que un
    // segundo throttler "login" (limit 5) capaba todo el API a 5/min. En su lugar
    // definimos solo "default" y el login lo endurece por sobre-escritura con
    // @Throttle en su propia ruta. La clave de cubeta es el USUARIO (sub del JWT),
    // no la IP —ver UserThrottlerGuard—, así que 300/min es por analista; una
    // pantalla puede disparar varias GET en cascada sin agotar el cupo.
    // THROTTLE_DESACTIVADO=true (solo fuera de producción) lo apaga para los guiones de verificación.
    ThrottlerModule.forRoot({
      throttlers: [{ name: "default", ttl: 60_000, limit: 300 }],
      skipIf: () => throttleDesactivado(),
    }),
    PrismaModule,
    // Documentos del sistema con plantilla editable (align_plantillas_fijas_1012.sql) · @Global.
    PlantillasFijasModule,
    // Alcance por unidad (laboratorio) · @Global: AlcanceService inyectable en cualquier módulo.
    AlcanceModule,
    AlcanceResultadoModule,
    AuthModule,
    ClienteModule,
    CotizacionModule,
    OtModule,
    FlujoModule,
    ComercialModule,
    ProyectoModule,
    SesionesS1Module,
    TarifasModule,
    FacturacionModule,
    AdquisicionesModule,
    LaboratorioModule,
    CatalogoModule,
    CatalogoV2Module,
    ParametroModule,
    // Reglas de captura de los formularios especializados (global: las usa el puente de captura).
    ReglasCapturaModule,
    FlujoRealModule,
    // Planillas de captura en Excel (descargar, rellenar y subir con vista previa).
    PlanillaCapturaModule,
    // Planillas Excel de usuarios y de firmantes por proceso (Administración).
    PlanillasAdminModule,
    SpcModule,
    QcModule,
    ConsumiblesModule,
    MensajeriaModule,
    EncuestaModule,
    ReportesModule,
    ZonaInformesModule,
    // Brechas §4.8.4 y §4.7.5: respaldos programados (Administración › Respaldos) y enlace a Metabase.
    SistemaModule,
    AvisosModule,
    SeguimientoModule,
    OficioModule,
    SolicitudAdquisicionModule,
    PasoMetodoModule,
    FeriadoModule,
    DocumentosModule,
    AgendaModule,
    InstrumentosModule,
    CalidadModule,
    MantencionModule,
    MetrologiaModule,
    InternacionModule,
    BpchModule,
    BpchProduccionPrototiposClasificacionModule,
    RecepcionModule,
    EspecificacionTecnicaModule,
    MuestreoModule,
    TerrenoModule,
    FormulariosModule,
    RbacModule,
    PlantillaRenderModule,
    FeaModule,
    CrmModule,
    EncargoModule,
    SaecModule,
    D11Module,
    NotificacionDgmnModule,
    EquiposModule,
    ConfiguracionModule,
    AuditoriaModule,
    // API documentada y tokens de integración (contrato §4.7.4).
    IntegracionModule,
    IntegracionArmasModule,
    HealthModule,
  ],
  providers: [
    // --- Guards globales · EL ORDEN IMPORTA -------------------------------
    // Nest ejecuta los guards globales en el orden en que se declaran aquí, y
    // siempre ANTES de los guards de controlador/ruta.
    //   1. ThrottlerGuard · rate limiting.
    //   2. JwtAuthGuard   · autentica y puebla req.user (salvo rutas @Public()).
    //   3. PermisoGuard   · RBAC; NECESITA req.user, por eso va después del JWT.
    // Invertir 2 y 3 haría que PermisoGuard viese req.user vacío y respondiese
    // 403 a todo el mundo, incluido el SUPERADMIN.
    { provide: APP_GUARD, useClass: UserThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermisoGuard },
    //   4. AmbitoUnidadGuard · módulos que pertenecen a una rama del organigrama
    //      (@AmbitoUnidad). Va después del permiso: primero el rol, luego la unidad.
    { provide: APP_GUARD, useClass: AmbitoUnidadGuard },
    //   5. AlcanceCatalogoGuard · catálogo por laboratorio: las escrituras con
    //      permisos sin dimensión de laboratorio (catalogo.gestionar…) y el
    //      detalle por id exigen que el registro sea de su laboratorio, o que el
    //      permiso le valga con alcance global.
    { provide: APP_GUARD, useClass: AlcanceCatalogoGuard },

    // Bitácora (RF-H04): escribe en audit_log toda mutación exitosa.
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
