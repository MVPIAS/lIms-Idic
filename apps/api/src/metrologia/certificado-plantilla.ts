/**
 * Certificado de calibración con la plantilla del repositorio: SIS-MET-CERT
 * (LMT) o SIS-MET-CERT-LNF (LNF bilingüe), versión vigente; sin ella, el
 * formato fijo de metrologia.certificado.ts / certificado/lnf.ts. El cálculo
 * y las hojas de resultados siguen en el código (bloque {{hojas_resultados}}).
 */
import { cuerpoFijo, type UsoPlantilla } from "../plantillas-fijas/version-fija";
import { DEF_MET_CERTIFICADO, contextoCertificadoLmt } from "../plantillas-fijas/docs/met-certificado";
import { DEF_MET_CERTIFICADO_LNF, contextoCertificadoLnf } from "../plantillas-fijas/docs/met-certificado-lnf";
import { certificadoHtml, esCertificadoLnf, type ContextoCertificado } from "./metrologia.certificado";

export async function certificadoHtmlVigente(
  db: any,
  tenantId: string | null | undefined,
  cal: any,
  ctx: ContextoCertificado,
  uso?: UsoPlantilla | null,
): Promise<string> {
  const lnf = esCertificadoLnf(cal);
  const r = await cuerpoFijo(
    db,
    tenantId,
    lnf ? DEF_MET_CERTIFICADO_LNF : DEF_MET_CERTIFICADO,
    () => (lnf ? contextoCertificadoLnf(cal, ctx) : contextoCertificadoLmt(cal, ctx)),
    () => certificadoHtml(cal, ctx),
    uso,
  );
  return r.cuerpo;
}
