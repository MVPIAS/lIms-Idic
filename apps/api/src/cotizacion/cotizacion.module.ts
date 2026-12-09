import { Module, OnModuleInit } from "@nestjs/common";
import { CotizacionController } from "./cotizacion.controller";
import { CotizacionService } from "./cotizacion.service";
import { CosteoService } from "./costeo.service";
import { CircuitoCotizacionController } from "./circuito.controller";
import { CircuitoCotizacionService } from "./circuito.service";
import { RbacModule } from "../rbac/rbac.module";
import { MensajeriaModule } from "../mensajeria/mensajeria.module";
import { registrarFuenteBandeja } from "../rbac/bandeja.service";

@Module({
  // RbacModule: resolver de la matriz de firmas (firma COTIZACION y V°B°).
  // MensajeriaModule: envío de la cotización por correo con su PDF.
  imports: [RbacModule, MensajeriaModule],
  // El circuito va primero: sus rutas fijas no deben caer en GET /cotizaciones/:id.
  controllers: [CircuitoCotizacionController, CotizacionController],
  providers: [CotizacionService, CosteoService, CircuitoCotizacionService],
  exports: [CosteoService],
})
export class CotizacionModule implements OnModuleInit {
  constructor(private readonly circuito: CircuitoCotizacionService) {}

  /**
   * Mi bandeja · «Revisar la cotización»: las cotizaciones en revisión que el
   * paso REVISA de la matriz COTIZACION le asigna al usuario (Jefe de la Sección
   * Ventas, su subrogante o quien tenga el rol asignado). Va por fuente y no por
   * perfil porque el revisor puede ser también Comercial (regla del 09-12-2026).
   */
  onModuleInit() {
    registrarFuenteBandeja(async (req) => {
      const permisos: string[] = req?.user?.permisos ?? [];
      if (!(req?.user?.roles ?? []).includes("SUPERADMIN") && !permisos.includes("cotizacion.revisar")) return [];
      const filas = await this.circuito.porRevisar(req);
      if (!filas.length) return [];
      return [
        {
          clave: "cotizaciones_por_revisar",
          titulo: "Revisar la cotización",
          descripcion: "Cotizaciones enviadas a su revisión (Jefe de la Sección Ventas): apruebe la revisión para que pasen a firma del Jefe DCO, o devuélvalas con observaciones",
          cantidad: filas.length,
          ruta: filas.length === 1 ? `/cotizaciones/${filas[0].id}?tab=documento` : "/cotizaciones?estado=abierta&firma=revision",
          severidad: "warn" as const,
          elementos: filas.slice(0, 5).map((f) => ({
            id: f.id,
            texto: `Revisar la cotización ${f.codigo}`,
            detalle: [f.cliente, f.ejecutivo ? `elaboró ${f.ejecutivo}` : null].filter(Boolean).join(" · "),
            ruta: `/cotizaciones/${f.id}?tab=documento`,
            fecha: f.enviadaAt ? new Date(f.enviadaAt).toISOString().slice(0, 10) : null,
          })),
        },
      ];
    });
  }
}
