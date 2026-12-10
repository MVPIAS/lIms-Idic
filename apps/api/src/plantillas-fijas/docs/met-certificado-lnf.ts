/**
 * Plantilla del «Certificado de calibración del LNF» (bilingüe) · SIS-MET-CERT-LNF.
 *
 * Solo la PRESENTACIÓN pasa a plantilla: las hojas 1 (portada, trazabilidad,
 * textos legales y firmas) y 2 (sistema de medición, cliente, condiciones,
 * patrón nacional y síntesis) se redactan en pantalla. Las hojas 3 a 6 (o 7
 * con la declaración CIPM MRA) y el anexo en tonf salen del motor ISO 376 en el
 * código (metrologia/certificado/lnf.ts) y entran como {{hojas_resultados}}.
 */
import { MOTOR_LNF } from "../../metrologia/motores";
import { CASOS_LNF } from "../../metrologia/motores/paridad-lnf";
import { armarCertificadoLnf, partesCertificadoLnf } from "../../metrologia/certificado/lnf";
import type { ContextoCertificado } from "../../metrologia/metrologia.certificado";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";
import { CONTEXTO_CERTIFICADO_PRUEBA } from "./met-certificado";

const CABECERA = (n: string) => `
<div class="membrete">
  <div class="escudo">IDIC</div>
  <div class="org"><b>LABORATORIO CUSTODIO DE PATRONES NACIONALES · MAGNITUD FUERZA</b><span>Instituto de Investigaciones y Control · Ejército de Chile</span></div>
  <div class="doc"><b>{{certificado.numero}}</b><span>{{certificado.marca_o_laboratorio}}</span></div>
</div>
<p class="linea-acred"><b>Página ${n} de {{certificado.paginas}} <i>(Page ${n} of {{certificado.paginas}})</i></b></p>`;

export const CUERPO_MET_CERTIFICADO_LNF = `<!-- paginacion-propia -->
${CABECERA("1")}
<h1 class="compacta">CERTIFICADO DE CALIBRACIÓN N° {{certificado.numero}} <i>(CALIBRATION CERTIFICATE)</i></h1>
{{#si certificado.leyenda_reemplazo}}<p class="reemplaza"><b>{{certificado.leyenda_reemplazo}}</b></p>{{/si}}
{{#si certificado.acreditacion}}<p class="linea-acred">Acreditado como laboratorio de calibración: {{certificado.acreditacion}} <i>(Accredited calibration laboratory: {{certificado.acreditacion}})</i></p>{{/si}}
<table class="meta compacta"><tbody>
<tr><th>Marca de calibración <i>(Calibration mark)</i></th><td>{{certificado.marca}}</td></tr>
<tr><th>Objeto <i>(Object)</i></th><td>{{instrumento.item}}</td></tr>
<tr><th>Fabricante <i>(Manufacturer)</i></th><td>{{instrumento.marca}}</td></tr>
<tr><th>Tipo <i>(Type)</i></th><td>{{instrumento.modelo}}</td></tr>
<tr><th>Número de serie <i>(Serial number)</i></th><td>{{instrumento.serie}}</td></tr>
<tr><th>Cliente <i>(Customer)</i></th><td>{{cliente.nombre}}</td></tr>
<tr><th>Número de orden <i>(Order No.)</i></th><td>{{cliente.orden}}</td></tr>
<tr><th>Número de páginas del certificado <i>(Number of pages of the certificate)</i></th><td>{{certificado.paginas}} páginas <i>({{certificado.paginas}} pages)</i></td></tr>
<tr><th>Fecha de calibración <i>(Date of calibration)</i></th><td>{{calibracion.fecha}}</td></tr>
</tbody></table>
<p class="nota legal">Este certificado de calibración documenta la trazabilidad metrológica a los patrones nacionales, que realizan las unidades de medida de acuerdo con el Sistema Internacional de Unidades (SI).</p><p class="nota legal"><i>This calibration certificate documents the metrological traceability to national standards, which realize the units of measurement according to the International System of Units (SI).</i></p>
{{#si certificado.acreditacion}}<p class="nota legal">La entidad de acreditación es firmante de los acuerdos multilaterales de la European co-operation for Accreditation (EA) y de la International Laboratory Accreditation Cooperation (ILAC) para el reconocimiento mutuo de los certificados de calibración.</p><p class="nota legal"><i>The accreditation body is signatory to the multilateral agreements of the European co-operation for Accreditation (EA) and of the International Laboratory Accreditation Cooperation (ILAC) for the mutual recognition of calibration certificates.</i></p>{{/si}}
<p class="nota legal">El usuario está obligado a recalibrar el instrumento a intervalos apropiados.</p><p class="nota legal"><i>The user is obliged to recalibrate the object at appropriate intervals.</i></p>
<div class="pie-hoja">
<p class="nota legal">Este certificado de calibración sólo puede ser difundido completamente y sin modificaciones. Los extractos o modificaciones requieren la autorización {{#si certificado.acreditacion}}de la entidad de acreditación y {{/si}}del laboratorio de calibración. Los certificados de calibración sin firma no son válidos.</p><p class="nota legal"><i>This calibration certificate may not be reproduced other than in full except with the permission of {{#si certificado.acreditacion}}both the accreditation body and {{/si}}the issuing laboratory. Calibration certificates without signature are not valid.</i></p>
<table class="meta compacta"><tbody><tr><th>Fecha de emisión <i>(Date)</i></th><td>{{certificado.fecha_emision}}</td></tr></tbody></table>
{{firmas}}
<p class="nota legal">Av. Pedro Montt N° 2136, Santiago, Región Metropolitana · Chile.</p>
</div>
<div class="salto-pagina"></div>
${CABECERA("2")}
<h2 class="compacta">Identificación del sistema de medición calibrado <i>(Measurement system identification)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Instrumento <i>(Object)</i></th><td>{{instrumento.item}}</td></tr>
<tr><th>Marca <i>(Brand)</i></th><td>{{instrumento.marca}}</td></tr>
<tr><th>Modelo <i>(Model)</i></th><td>{{instrumento.modelo}}</td></tr>
<tr><th>Número de serie <i>(Serial number)</i></th><td>{{instrumento.serie}}</td></tr>
<tr><th>Identificación especial <i>(Special Id.)</i></th><td>{{instrumento.id_especial}}</td></tr>
<tr><th>Capacidad nominal <i>(Capacity)</i></th><td>{{instrumento.capacidad}}</td></tr>
<tr><th>Marca amplificador <i>(Amplifier)</i></th><td>{{amplificador.marca}}</td></tr>
<tr><th>Modelo amplificador <i>(Model)</i></th><td>{{amplificador.modelo}}</td></tr>
<tr><th>Número de serie <i>(Serial number)</i></th><td>{{amplificador.serie}}</td></tr>
<tr><th>Resolución <i>(Resolution)</i></th><td>{{instrumento.resolucion}}</td></tr>
<tr><th>Señal de cero <i>(Zero signal)</i></th><td>{{instrumento.senal_cero}}</td></tr>
<tr><th>Marca cable <i>(Cable brand)</i></th><td>{{cable.marca}}</td></tr>
<tr><th>Modelo <i>(Model)</i></th><td>{{cable.modelo}}</td></tr>
<tr><th>Largo <i>(Length)</i></th><td>{{cable.largo}}</td></tr>
</tbody></table>
<h2 class="compacta">Identificación del cliente <i>(Customer identification)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Nombre <i>(Name)</i></th><td>{{cliente.nombre}}</td></tr>
<tr><th>Solicitante <i>(Applicant)</i></th><td>{{cliente.solicitante}}</td></tr>
<tr><th>Dirección <i>(Address)</i></th><td>{{cliente.direccion}}</td></tr>
</tbody></table>
<h2 class="compacta">Condiciones de calibración <i>(Calibration environment)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Fecha de calibración <i>(Date)</i></th><td>{{calibracion.fecha}}</td></tr>
<tr><th>Tª media de calibración <i>(Mean T)</i></th><td>{{calibracion.temperatura}}</td></tr>
<tr><th>HRA media de calibración <i>(Mean RAH)</i></th><td>{{calibracion.humedad}}</td></tr>
<tr><th>Método de calibración <i>(Procedure)</i></th><td>{{calibracion.metodo}}</td></tr>
<tr><th>Documento o norma <i>(Standard)</i></th><td>{{#si calibracion.norma}}Basado en <i>(Based in)</i> {{calibracion.norma}}{{/si}}{{#no calibracion.norma}}-.-{{/no}}</td></tr>
</tbody></table>
<h2 class="compacta">Patrón nacional <i>(National standard)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Patrón <i>(Standard)</i></th><td>{{patron.nombre}}</td></tr>
<tr><th>Marca <i>(Brand)</i></th><td>{{patron.marca}}</td></tr>
<tr><th>Modelo <i>(Model)</i></th><td>{{patron.modelo}}</td></tr>
<tr><th>Número de serie <i>(Serial number)</i></th><td>{{patron.serie}}</td></tr>
<tr><th>Certificado <i>(Certificate number)</i></th><td>{{patron.certificado}}</td></tr>
<tr><th>Fecha de recalibración <i>(Date)</i></th><td>{{patron.recalibracion}}</td></tr>
<tr><th>Trazabilidad <i>(Traceability)</i></th><td>{{patron.trazabilidad}}</td></tr>
</tbody></table>
<h2 class="compacta">Resultados de la calibración <i>(Calibration results)</i></h2>
<table class="meta compacta"><tbody>
<tr><th>Síntesis de la calibración <i>(Summary)</i></th><td>Calibración efectuada en {{calibracion.sentido}}. Los resultados se presentan en las tablas adjuntas. La incertidumbre declarada es la incertidumbre expandida y se obtiene multiplicando la incertidumbre estándar por el factor de cobertura k = {{calibracion.k}}, de acuerdo con la guía EURAMET cg-4 «Uncertainty of Force Measurements». El valor del mensurando queda dentro del rango asignado de valores con una probabilidad del 95 %.</td></tr>
<tr><th>Rango calibrado <i>(Calibrated range)</i></th><td>({{calibracion.f_min}} a {{calibracion.f_max}}) kN</td></tr>
<tr><th>Accesorios usados en la calibración <i>(Calibration accessories)</i></th><td>{{accesorios}}</td></tr>
</tbody></table>
{{hojas_resultados}}`;

export const VARIABLES_MET_CERTIFICADO_LNF: VariableFija[] = [
  { clave: "certificado.numero", descripcion: "Número del certificado («BORRADOR CAL-…» hasta emitir)" },
  { clave: "certificado.paginas", descripcion: "Hojas del certificado sin el anexo (6, o 7 con la declaración CIPM MRA)" },
  { clave: "certificado.acreditacion", descripcion: "Acreditación del proceso (vacía si no tiene; para {{#si}})" },
  { clave: "certificado.marca", descripcion: "Marca de calibración DAkkS («-.-» si no aplica)" },
  { clave: "certificado.marca_o_laboratorio", descripcion: "Marca DAkkS o «Laboratorio Nacional de Fuerza (LCPN-F)» (membrete)" },
  { clave: "certificado.leyenda_reemplazo", descripcion: "Leyenda de reemisión o de reemplazo (vacía si no aplica)" },
  { clave: "certificado.fecha_emision", descripcion: "Fecha de emisión («Pendiente (se fija al firmar)» antes)" },
  { clave: "instrumento.item", descripcion: "Objeto / instrumento" },
  { clave: "instrumento.marca", descripcion: "Fabricante / marca" },
  { clave: "instrumento.modelo", descripcion: "Tipo / modelo" },
  { clave: "instrumento.serie", descripcion: "Número de serie" },
  { clave: "instrumento.id_especial", descripcion: "Identificación especial" },
  { clave: "instrumento.capacidad", descripcion: "Capacidad nominal" },
  { clave: "instrumento.resolucion", descripcion: "Resolución del indicador con su equivalente en kN" },
  { clave: "instrumento.senal_cero", descripcion: "Señal de cero" },
  { clave: "instrumento.unidad_senal", descripcion: "Unidad de la señal del indicador (mV/V, kN, div…)" },
  { clave: "amplificador.marca", descripcion: "Marca del amplificador" },
  { clave: "amplificador.modelo", descripcion: "Modelo del amplificador" },
  { clave: "amplificador.serie", descripcion: "Serie del amplificador" },
  { clave: "cable.marca", descripcion: "Marca del cable" },
  { clave: "cable.modelo", descripcion: "Modelo del cable" },
  { clave: "cable.largo", descripcion: "Largo del cable" },
  { clave: "cliente.nombre", descripcion: "Cliente" },
  { clave: "cliente.solicitante", descripcion: "Solicitante" },
  { clave: "cliente.direccion", descripcion: "Dirección" },
  { clave: "cliente.orden", descripcion: "Número de orden (OT)" },
  { clave: "calibracion.fecha", descripcion: "Fecha de calibración" },
  { clave: "calibracion.temperatura", descripcion: "Temperatura media con su rango" },
  { clave: "calibracion.humedad", descripcion: "Humedad relativa media con su incertidumbre" },
  { clave: "calibracion.metodo", descripcion: "Método de calibración" },
  { clave: "calibracion.norma", descripcion: "Documento o norma (vacío si no tiene; para {{#si}})" },
  { clave: "calibracion.sentido", descripcion: "Sentido de la calibración (tracción / compresión)" },
  { clave: "calibracion.k", descripcion: "Factor de cobertura k" },
  { clave: "calibracion.f_min", descripcion: "Fuerza mínima calibrada (kN)" },
  { clave: "calibracion.f_max", descripcion: "Fuerza máxima calibrada (kN)" },
  { clave: "patron.nombre", descripcion: "Patrón nacional" },
  { clave: "patron.marca", descripcion: "Marca del patrón" },
  { clave: "patron.modelo", descripcion: "Modelo del patrón" },
  { clave: "patron.serie", descripcion: "Serie del patrón" },
  { clave: "patron.certificado", descripcion: "Certificado del patrón" },
  { clave: "patron.recalibracion", descripcion: "Fecha de recalibración del patrón" },
  { clave: "patron.trazabilidad", descripcion: "Trazabilidad del patrón" },
  { clave: "accesorios", descripcion: "Accesorios usados en la calibración (uno por línea)", bloque: true },
  { clave: "firmas", descripcion: "Firmas: Jefe del Laboratorio Nacional de Fuerza y encargado de la calibración", bloque: true },
  { clave: "hojas_resultados", descripcion: "Hojas 3 a 6/7 y anexo en tonf: tablas del motor ISO 376 (cálculo del código)", bloque: true },
];

export function contextoCertificadoLnf(cal: any, ctx: ContextoCertificado): ContextoFijo {
  const p = partesCertificadoLnf(cal, ctx);
  return { datos: p.datos, bloques: p.bloques };
}

/** Calibración PRUEBA del LNF (primer caso de paridad del motor ISO 376; datos de cliente PRUEBA). */
export function calibracionLnfPrueba(extra: any = {}) {
  const caso = CASOS_LNF[0];
  const resultado = MOTOR_LNF.calcular(caso.datos, {});
  return {
    codigo: "CAL-PRUEBA-LNF", proceso: "LCPNF-IT01", motor: "LCPNF-IT01", resultado, resumen: MOTOR_LNF.resumen(resultado, caso.datos), datos: caso.datos,
    acreditacion: "", fecha_calibracion: "2026-11-24", metodo: "LCPNF-PG01 PRUEBA", norma: "ISO 376",
    instrumento: {
      item: "Transductor PRUEBA", marca: "Marca PRUEBA", modelo: "Modelo PRUEBA", serie: "S-PRUEBA", idEspecial: "ID-PRUEBA", cap: "100 kN",
      cliente: "Cliente PRUEBA", solicitante: "Solicitante PRUEBA", direccion: "Dirección PRUEBA", ot: "OT-PRUEBA-1",
    },
    instrumento_accesorios: [
      { tipo: "Amplificador", marca: "Amp PRUEBA", modelo: "A-1", serie: "AS-1" },
      { tipo: "Cable", marca: "Cable PRUEBA", modelo: "C-1", detalle: "5 m" },
      { tipo: "Adaptador", marca: "PRUEBA", detalle: "M20" },
    ],
    patrones: [{ nombre: "Máquina patrón PRUEBA", marca: "M", modelo: "MP", serie: "P-1", n_certificado: "C-PRUEBA", vence: "2027-05-19", trazabilidad: "PRUEBA" }],
    ...extra,
  };
}

export const DEF_MET_CERTIFICADO_LNF: DefinicionFija = {
  clave: "SIS-MET-CERT-LNF",
  nombre: "Certificado de calibración del LNF",
  proceso: "Metrología · calibración",
  unidad: "LNF",
  entidad: "met_calibracion",
  estado: "presentacion",
  motivo:
    "Las hojas 3 a 6/7 y el anexo (tablas del motor ISO 376: deformaciones, interpolación, clasificación, incertidumbres y conversión a tonf) siguen en el código y entran como {{hojas_resultados}}; las hojas 1 y 2 son editables.",
  variables: VARIABLES_MET_CERTIFICADO_LNF,
  cuerpoInicial: CUERPO_MET_CERTIFICADO_LNF,
  ejemplo: () => contextoCertificadoLnf(calibracionLnfPrueba(), CONTEXTO_CERTIFICADO_PRUEBA),
  prueba: () => {
    const cal = calibracionLnfPrueba();
    return { fijo: armarCertificadoLnf(cal, CONTEXTO_CERTIFICADO_PRUEBA).html, ctx: contextoCertificadoLnf(cal, CONTEXTO_CERTIFICADO_PRUEBA) };
  },
};
