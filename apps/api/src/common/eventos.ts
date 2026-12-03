/**
 * Eventos de negocio del LIMS (en el mismo proceso). Los módulos que ya hacen
 * su trabajo (aprobar un resultado, oficializar un documento) solo avisan de que
 * ocurrió; quien quiera reaccionar (p. ej. los avisos internos y por correo,
 * frente r4c) se suscribe. Un oyente que falla no afecta a quien emitió: el
 * evento se emite DESPUÉS de confirmar la transacción.
 */
import { EventEmitter } from "node:events";

export interface EventosLims {
  /** Un resultado pasó a «aprobado» (laboratorio.module › transitar). */
  "resultado.aprobado": { resultadoId: string; usuarioId: string | null };
  /** Un informe o certificado quedó oficial con la última firma (firma-documento.service). */
  "documento.oficial": { certificadoId: string; tenantId: string; usuarioId: string | null };
  /**
   * Captura en advertencia o con re-análisis automático (calidad/reanalisis.ts) o
   * re-análisis pedido por el revisor (calidad.service.ts) · contrato §4.2.6.
   */
  "resultado.alerta": {
    resultadoId: string;
    tenantId: string;
    usuarioId: string | null;
    tipo: "advertencia" | "reanalisis";
    /** Quién abrió el re-análisis: la captura (automático) o el revisor/jefatura (manual). */
    origen?: "automatico" | "manual";
    motivo: string;
    correo: boolean;
  };
  /** Se creó una OT (a mano en ot.controller o al aceptar la cotización). */
  "ot.creada": { otId: string; tenantId: string; usuarioId: string | null };
  /** Se registraron muestras recibidas en una OT (flujo-real › registrar). */
  "muestras.registradas": { otId: string; tenantId: string; usuarioId: string | null; muestraIds: string[] };
  /**
   * Un documento se emitió, se reemitió, se anuló o se subió un adjunto con
   * estructura: el registro documental lo lleva al gestor (documentos/registro-documental.service).
   * `entidad` es la tabla de origen (certificado, met_calibracion, oficio, cotizacion…).
   */
  "documento.registrar": { entidad: string; id: string };
}

/** Atajo: avisa al gestor documental de que un documento cambió (tras confirmar la transacción). */
export function avisarGestor(entidad: string, id: string | null | undefined): void {
  if (id) emitirEvento("documento.registrar", { entidad, id });
}

const bus = new EventEmitter();
bus.setMaxListeners(50);

export function emitirEvento<K extends keyof EventosLims>(nombre: K, datos: EventosLims[K]): void {
  // Asíncrono: el oyente nunca alarga ni rompe la petición que lo originó.
  setImmediate(() => {
    try {
      bus.emit(nombre, datos);
    } catch {
      /* un oyente que falla no se propaga */
    }
  });
}

export function alEvento<K extends keyof EventosLims>(nombre: K, oyente: (datos: EventosLims[K]) => unknown): () => void {
  const envuelto = (d: EventosLims[K]) => {
    Promise.resolve()
      .then(() => oyente(d))
      .catch(() => undefined);
  };
  bus.on(nombre, envuelto);
  return () => bus.off(nombre, envuelto);
}
