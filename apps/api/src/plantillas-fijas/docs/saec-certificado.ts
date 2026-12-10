/**
 * Plantilla del «Certificado de evidencia y peritaje» (SAEC) · SIS-SAEC-CERT.
 *
 * El cuerpo ya se escribía con el motor de plantillas (saec/saec-certificado.plantilla.ts):
 * la versión inicial es ese mismo cuerpo. Las tablas de peritajes, hits IBIS y
 * cadena de custodia siguen generadas por el código (bloques). Lo que se sella
 * (hash) y se guarda en saec_certificado.documento_html es el cuerpo rendido
 * con la versión vigente al emitir; los certificados ya emitidos no cambian.
 */
import {
  CUERPO_CERTIFICADO_SAEC,
  bloquesCertificadoSaec,
  cuerpoCertificadoSaec,
  datosPlantilla,
  type ContextoCertificadoSaec,
} from "../../saec/saec-certificado.plantilla";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export const VARIABLES_SAEC_CERTIFICADO: VariableFija[] = [
  { clave: "certificado.codigo", descripcion: "Número del certificado (CERT-SAEC-aaaa-nnnn)" },
  { clave: "certificado.codigoVerificacion", descripcion: "Código de verificación del certificado" },
  { clave: "fecha", descripcion: "Fecha de emisión (dd-mm-aaaa)" },
  { clave: "fecha_hora", descripcion: "Fecha y hora de emisión" },
  { clave: "evidencia.codigo", descripcion: "N.º de elemento (NUE)" },
  { clave: "evidencia.tipo", descripcion: "Tipo de elemento (Arma de fuego, Vainilla, Proyectil…)" },
  { clave: "evidencia.estado", descripcion: "Estado actual de la evidencia" },
  { clave: "evidencia.descripcion", descripcion: "Descripción de la evidencia" },
  { clave: "evidencia.exhibitNumber", descripcion: "N.º de evidencia ESI (IBIS)" },
  { clave: "evidencia.categoria", descripcion: "Categoría" },
  { clave: "evidencia.calibre", descripcion: "Calibre" },
  { clave: "evidencia.codigoBarras", descripcion: "Código de barras" },
  { clave: "evidencia.ubicacion", descripcion: "Ubicación actual" },
  { clave: "evidencia.procedencia", descripcion: "Procedencia" },
  { clave: "evidencia.organismoSolicitante", descripcion: "Organismo solicitante" },
  { clave: "caso.numero", descripcion: "Número de caso" },
  { clave: "caso.agencia", descripcion: "Agencia de origen" },
  { clave: "caso.tipoEvento", descripcion: "Tipo de evento del caso" },
  { clave: "arma.presente", descripcion: "Verdadero si la evidencia tiene arma asociada (para {{#si}})" },
  { clave: "arma.serie", descripcion: "Serie del arma" },
  { clave: "arma.serieBorrada", descripcion: "Verdadero si la serie figura borrada o adulterada (para {{#si}})" },
  { clave: "arma.tipo", descripcion: "Tipo de arma" },
  { clave: "arma.marca", descripcion: "Marca" },
  { clave: "arma.modelo", descripcion: "Modelo" },
  { clave: "arma.calibre", descripcion: "Calibre del arma" },
  { clave: "arma.estadoRegistral", descripcion: "Estado registral DGMN" },
  { clave: "arma.inscripcionDgmn", descripcion: "Inscripción DGMN" },
  { clave: "arma.propietario", descripcion: "Propietario registrado" },
  { clave: "emisor.nombre", descripcion: "Usuario que emite el certificado" },
  { clave: "emisor.unidad", descripcion: "Unidad emisora (Delegación Nº 11 · Banco de Pruebas de Chile)" },
  { clave: "tabla_peritajes", descripcion: "Tabla de resultados del peritaje balístico", bloque: true },
  { clave: "tabla_hits", descripcion: "Tabla de coincidencias IBIS", bloque: true },
  { clave: "tabla_custodia", descripcion: "Tabla de la cadena de custodia completa", bloque: true },
];

export function contextoSaecCertificado(ctx: ContextoCertificadoSaec): ContextoFijo {
  return { datos: datosPlantilla(ctx), bloques: bloquesCertificadoSaec(ctx) };
}

export const SAEC_CERTIFICADO_EJEMPLO: ContextoCertificadoSaec = {
  certificado: { codigo: "CERT-SAEC-PRUEBA-0001", codigoVerificacion: "PRUEBA0001", fecha: new Date("2026-12-01T15:00:00Z") },
  evidencia: {
    codigo: "EV-PRUEBA-1", tipo: "arma", estado: "en_custodia", descripcion: "Pistola PRUEBA", exhibit_number: "ESI-PRUEBA",
    calibre_texto: "9 mm", codigo_barras: "EVPRUEBA1", ubicacion: "Estante PRUEBA", procedencia: "Fiscalía PRUEBA", organismo_solicitante: "Organismo PRUEBA",
  },
  caso: { numero_caso: "CASO-PRUEBA", agencia_origen_nombre: "Agencia PRUEBA" },
  arma: { serie: "SERIE-PRUEBA", serie_borrada: false, tipo: "pistola", marca: "Marca PRUEBA", modelo: "Modelo PRUEBA", calibre: "9 mm" },
  peritajes: [{ fecha_peritaje: new Date("2026-11-30T12:00:00Z"), origen: "manual", resultado: "concluyente", hit_count: 0, perito_nombre: "Perito PRUEBA", conclusiones: "Conclusión PRUEBA" }],
  movimientos: [{ fecha: new Date("2026-11-29T12:00:00Z"), evento: "entrada", desde_organismo: "Fiscalía PRUEBA", hacia_usuario: "Custodio PRUEBA", motivo: "Ingreso PRUEBA" }],
  hits: [],
  emisor: { nombre: "Usuario PRUEBA", unidad: "Delegación PRUEBA" },
};

export const DEF_SAEC_CERTIFICADO: DefinicionFija = {
  clave: "SIS-SAEC-CERT",
  nombre: "Certificado de evidencia y peritaje",
  proceso: "SAEC / D11 · evidencias",
  unidad: "SAEC",
  entidad: "saec_certificado",
  estado: "convertido",
  variables: VARIABLES_SAEC_CERTIFICADO,
  cuerpoInicial: CUERPO_CERTIFICADO_SAEC,
  ejemplo: () => contextoSaecCertificado(SAEC_CERTIFICADO_EJEMPLO),
  prueba: () => ({ fijo: cuerpoCertificadoSaec(SAEC_CERTIFICADO_EJEMPLO).html, ctx: contextoSaecCertificado(SAEC_CERTIFICADO_EJEMPLO) }),
};

/** Alias del cuerpo inicial (para los specs). */
export const CUERPO_SAEC_CERTIFICADO_ALIAS = CUERPO_CERTIFICADO_SAEC;
