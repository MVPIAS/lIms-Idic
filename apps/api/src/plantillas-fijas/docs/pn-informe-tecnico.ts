/**
 * Plantilla del «Informe técnico de producción nacional» a DCO · SIS-PN-INF-TEC.
 *
 * El informe ya se armaba con el motor de plantillas a partir de un cuerpo
 * fijo en el código (bpch/produccion-nacional/documento-informe-tecnico.ts):
 * ese cuerpo es la versión 1. La correlación relación de ventas ↔ planillas
 * (y su desviación) sigue calculándose en el código: bloque
 * {{tabla_correlacion}}. Se aplica al emitir (el informe queda sellado).
 */
import {
  CUERPO_INFORME_TECNICO_PN,
  contextoInformeTecnico,
  cuerpoInformeTecnico,
  type DatosInformeTecnico,
} from "../../bpch/produccion-nacional/documento-informe-tecnico";
import type { DefinicionFija, VariableFija } from "../motor-fijo";

export const VARIABLES_INFORME_TECNICO_PN: VariableFija[] = [
  { clave: "doc.numero", descripcion: "Nº del informe (ITPN-AAAA-NNNN)" },
  { clave: "doc.fecha", descripcion: "Fecha de emisión (dd-mm-aaaa)" },
  { clave: "i.fabricante", descripcion: "Fabricante" },
  { clave: "i.rut", descripcion: "RUT del fabricante" },
  { clave: "i.raf", descripcion: "Nº RAF DGMN" },
  { clave: "i.linea", descripcion: "Línea: Fija o Móvil (camión fábrica)" },
  { clave: "i.oc", descripcion: "O/C operativa" },
  { clave: "i.anio", descripcion: "Año de la O/C" },
  { clave: "i.periodo", descripcion: "Período «dd-mm-aaaa a dd-mm-aaaa»" },
  { clave: "i.relacionVentas", descripcion: "Referencia y fecha de la relación de ventas" },
  { clave: "i.conclusion", descripcion: "Conclusión: relación de ventas CONFORME o NO CONFORME" },
  { clave: "i.conforme", descripcion: "Verdadero si es conforme (para {{#si}})" },
  { clave: "i.observaciones", descripcion: "Observaciones (vacías si no hay)" },
  { clave: "i.requerimientoSucursal", descripcion: "Solicitud a la Sucursal (vacía si no hubo)" },
  { clave: "i.respuestaSucursal", descripcion: "Respuesta de la Sucursal" },
  { clave: "i.responde", descripcion: "¿Responde al requerimiento?: Sí, No o vacío" },
  { clave: "i.solicitudDgmn", descripcion: "Solicitud a la DGMN (vacía si no hubo)" },
  { clave: "i.respuestaDgmn", descripcion: "Respuesta de la DGMN" },
  { clave: "i.propuestaTecnica", descripcion: "Propuesta técnica (vacía si no hay)" },
  { clave: "i.elaboro", descripcion: "Quién elaboró el informe" },
  { clave: "tabla_correlacion", descripcion: "Tabla producto, unidad, declarado en ventas, inspeccionado y desviación, con su nota", bloque: true },
];

/** Datos PRUEBA para comprobar una versión antes de aprobarla. */
export const INFORME_TECNICO_PN_EJEMPLO: DatosInformeTecnico = {
  numero: "ITPN-PRUEBA-0001",
  fecha: "01-12-2026",
  fabricante: "Fabricante PRUEBA",
  rut: "11.111.111-1",
  raf: "RAF-PRUEBA",
  linea: "Fija",
  oc: "OC-PRUEBA-1",
  anio: 2026,
  periodo: "01-11-2026 a 30-11-2026",
  relacionVentas: "RV-PRUEBA · 30-11-2026",
  conforme: true,
  observaciones: "Observación PRUEBA.",
  requerimientoSucursal: "",
  respuestaSucursal: "",
  responde: null,
  solicitudDgmn: "",
  respuestaDgmn: "",
  propuestaTecnica: "",
  elaboro: "Inspector PRUEBA",
  filas: [{ ocProductoId: "p1", producto: "Producto PRUEBA", unidadMedida: "kg", ventas: 10, inspeccionado: 10, desviacion: 0 }],
};

export const DEF_PN_INFORME_TECNICO: DefinicionFija = {
  clave: "SIS-PN-INF-TEC",
  nombre: "Informe técnico de producción nacional",
  proceso: "BPCH · producción nacional",
  unidad: "SDBPCH",
  entidad: "bpch_pn_correlacion",
  estado: "presentacion",
  motivo: "La correlación de la relación de ventas con las planillas y su desviación siguen en el código (bloque tabla_correlacion); la plantilla da forma al resto del informe.",
  variables: VARIABLES_INFORME_TECNICO_PN,
  cuerpoInicial: CUERPO_INFORME_TECNICO_PN,
  ejemplo: () => contextoInformeTecnico(INFORME_TECNICO_PN_EJEMPLO),
  prueba: () => ({ fijo: cuerpoInformeTecnico(INFORME_TECNICO_PN_EJEMPLO), ctx: contextoInformeTecnico(INFORME_TECNICO_PN_EJEMPLO) }),
};
