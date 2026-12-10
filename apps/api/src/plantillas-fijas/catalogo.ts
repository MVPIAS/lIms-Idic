/**
 * Catálogo de los documentos del sistema con plantilla editable (los 24 que
 * antes tenían el formato fijo en el código). Cada definición vive en
 * docs/<documento>.ts junto con el contexto que arma su generador.
 *
 * Orden = el del inventario de plantillas (bloque B).
 */
import type { DefinicionFija } from "./motor-fijo";
import { DEF_MET_CERTIFICADO } from "./docs/met-certificado";
import { DEF_MET_CERTIFICADO_LNF } from "./docs/met-certificado-lnf";
import { DEF_MET_INFORME_NO_CALIBRADO } from "./docs/met-informe-no-calibrado";
import { DEF_SAEC_CERTIFICADO } from "./docs/saec-certificado";
import { DEF_SAEC_ACTA_SALIDA } from "./docs/saec-acta-salida";
import { DEF_SAEC_FICHA_TESTIGOS } from "./docs/saec-ficha-testigos";
import { DEF_D11_GUIA_ENTREGA } from "./docs/d11-guia-entrega";
import { DEF_D11_ACTA_MUNICION } from "./docs/d11-acta-municion";
import { DEF_D11_ETIQUETAS } from "./docs/d11-etiquetas";
import { DEF_OFICIO } from "./docs/oficio";
import { DEF_DOCUMENTO_COBRO } from "./docs/documento-cobro";
import { DEF_TASA_CB } from "./docs/tasa-cb";
import { DEF_TASA_CARTA } from "./docs/tasa-carta";
import { DEF_TASA_MENSUAL } from "./docs/tasa-mensual";
import { DEF_SAC_CLASIFICACION } from "./docs/sac-clasificacion";
import { DEF_PN_INFORME_TECNICO } from "./docs/pn-informe-tecnico";
import { DEF_BPCH_LISTADO } from "./docs/bpch-listado";
import { DEF_ENCUESTA_CARTA } from "./docs/encuesta-carta";
import { DEF_ENCUESTA_INFORME } from "./docs/encuesta-informe";
import { DEF_FORM05 } from "./docs/form05";
import { DEF_FICHA_ENSAYO } from "./docs/ficha-ensayo";
import { DEF_MUESTREO_FICHA } from "./docs/muestreo-ficha";
import { DEF_SVM_ACTA } from "./docs/svm-acta";
import { DEF_ADQ_SOLICITUD } from "./docs/adq-solicitud";

export const DEFINICIONES_FIJAS: DefinicionFija[] = [
  DEF_MET_CERTIFICADO,
  DEF_MET_CERTIFICADO_LNF,
  DEF_MET_INFORME_NO_CALIBRADO,
  DEF_SAEC_CERTIFICADO,
  DEF_SAEC_ACTA_SALIDA,
  DEF_SAEC_FICHA_TESTIGOS,
  DEF_D11_GUIA_ENTREGA,
  DEF_D11_ACTA_MUNICION,
  DEF_D11_ETIQUETAS,
  DEF_OFICIO,
  DEF_DOCUMENTO_COBRO,
  DEF_TASA_CB,
  DEF_TASA_CARTA,
  DEF_TASA_MENSUAL,
  DEF_SAC_CLASIFICACION,
  DEF_PN_INFORME_TECNICO,
  DEF_BPCH_LISTADO,
  DEF_ENCUESTA_CARTA,
  DEF_ENCUESTA_INFORME,
  DEF_FORM05,
  DEF_FICHA_ENSAYO,
  DEF_MUESTREO_FICHA,
  DEF_SVM_ACTA,
  DEF_ADQ_SOLICITUD,
];

const POR_CLAVE = new Map(DEFINICIONES_FIJAS.map((d) => [d.clave, d]));

export function definicionFija(clave: string | null | undefined): DefinicionFija | undefined {
  return clave ? POR_CLAVE.get(clave) : undefined;
}

/** Documentos que tienen plantilla en la BD (los no convertidos siguen con el formato del código). */
export const DEFINICIONES_CON_PLANTILLA = (): DefinicionFija[] => DEFINICIONES_FIJAS.filter((d) => d.estado !== "no_convertido");
