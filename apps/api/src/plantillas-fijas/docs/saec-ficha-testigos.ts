/**
 * Plantilla de la «Ficha de biblioteca de testigos» (SAEC) · SIS-SAEC-FICHA-TEST.
 *
 * La plantilla es UNA ficha (la tarjeta de cada evidencia: vaina o proyectil
 * de prueba). El código dibuja la plantilla una vez por evidencia y las pone en
 * la página imprimible (saec/ibis-testigos.ts › paginaFichasHtml, cuya hoja de
 * estilo sigue en el código). El código de barras es un bloque generado.
 */
import { svgCode128 } from "../../common/code128";
import { NOMBRE_TESTIGO, fichaEvidencia, paginaFichasHtml, textoHit, type FichaEvidencia } from "../../saec/ibis-testigos";
import type { ContextoFijo, DefinicionFija, VariableFija } from "../motor-fijo";

export const CUERPO_SAEC_FICHA_TESTIGOS = `<div class="ficha">
  <div class="cab"><b>{{ficha.codigo}}</b><span>{{ficha.tipo}} · IDIC</span></div>
  {{codigo_barras}}
  <table>
    <tr><th>Arma · serie</th><td>{{ficha.serie}}</td></tr>
    <tr><th>Marca / modelo</th><td>{{ficha.marca_modelo}}</td></tr>
    <tr><th>Calibre</th><td>{{ficha.calibre}}</td></tr>
    <tr><th>OT</th><td>{{ficha.ot}}</td></tr>
    <tr><th>Fecha de disparo</th><td>{{ficha.fecha_disparo}}</td></tr>
    <tr><th>Nº IBIS</th><td>{{ficha.numero_ibis}}</td></tr>
    <tr><th>Resultado IBIS</th><td>{{ficha.resultado_ibis}}</td></tr>
    <tr class="ubic"><th>Ubicación</th><td>{{ficha.ubicacion}}</td></tr>
  </table>
</div>`;

export const VARIABLES_SAEC_FICHA_TESTIGOS: VariableFija[] = [
  { clave: "ficha.codigo", descripcion: "Código de la evidencia" },
  { clave: "ficha.tipo", descripcion: "Vaina o Proyectil" },
  { clave: "ficha.serie", descripcion: "Serie del arma («—» si falta)" },
  { clave: "ficha.marca_modelo", descripcion: "Marca y modelo del arma («—» si faltan)" },
  { clave: "ficha.calibre", descripcion: "Calibre («—» si falta)" },
  { clave: "ficha.ot", descripcion: "Código de la OT («—» si falta)" },
  { clave: "ficha.fecha_disparo", descripcion: "Fecha y hora de disparo («—» si falta)" },
  { clave: "ficha.numero_ibis", descripcion: "Nº de evidencia ESI y UUID IBIS («—» si faltan)" },
  { clave: "ficha.resultado_ibis", descripcion: "Resultado IBIS (Pendiente, Sin hit, Con hit…)" },
  { clave: "ficha.ubicacion", descripcion: "Ubicación en la biblioteca («Sin ubicación asignada» si falta)" },
  { clave: "codigo_barras", descripcion: "Código de barras Code 128 de la evidencia (imagen)", bloque: true },
];

export function contextoSaecFichaTestigos(f: FichaEvidencia): ContextoFijo {
  const v = (x: string | null | undefined) => (x && String(x).trim() ? String(x) : "—");
  return {
    datos: {
      ficha: {
        codigo: f.codigo,
        tipo: NOMBRE_TESTIGO[f.tipo] ?? f.tipo,
        serie: v(f.serie),
        marca_modelo: v([f.marca, f.modelo].filter(Boolean).join(" ") || null),
        calibre: v(f.calibre),
        ot: v(f.ot),
        fecha_disparo: v(f.fechaDisparo),
        numero_ibis: v([f.exhibit, f.uuidIbis].filter(Boolean).join(" · ") || null),
        resultado_ibis: v(textoHit(f.hitCount)),
        ubicacion: f.ubicacion?.trim() || "Sin ubicación asignada",
      },
    },
    bloques: { codigo_barras: svgCode128(f.codigoBarras || f.codigo) },
  };
}

export const SAEC_FICHA_EJEMPLO: FichaEvidencia = {
  codigo: "EV-PRUEBA-2",
  codigoBarras: "EVPRUEBA2",
  tipo: "vainilla",
  exhibit: "ESI-PRUEBA",
  uuidIbis: "uuid-PRUEBA",
  serie: "SERIE-PRUEBA",
  marca: "Marca PRUEBA",
  modelo: "Modelo PRUEBA",
  calibre: "9 mm",
  ot: "OT-PRUEBA-1",
  fechaDisparo: "01-12-2026 10:00",
  ubicacion: "Cajón PRUEBA",
  hitCount: 0,
};

/** Página de fichas de la vista previa (la hoja de estilo de la biblioteca). */
export function paginaFichasPrevia(ficha: string): string {
  return paginaFichasHtml("Fichas de evidencias", [ficha], "vista previa");
}

export const DEF_SAEC_FICHA_TESTIGOS: DefinicionFija = {
  clave: "SIS-SAEC-FICHA-TEST",
  nombre: "Ficha de biblioteca de testigos (2 evidencias por arma)",
  proceso: "SAEC / D11 · evidencias",
  unidad: "SAEC",
  entidad: "evidencia",
  estado: "convertido",
  motivo: "La plantilla es la ficha de una evidencia; la hoja que acomoda varias fichas por página sigue en el código.",
  variables: VARIABLES_SAEC_FICHA_TESTIGOS,
  cuerpoInicial: CUERPO_SAEC_FICHA_TESTIGOS,
  ejemplo: () => contextoSaecFichaTestigos(SAEC_FICHA_EJEMPLO),
  prueba: () => ({ fijo: fichaEvidencia(SAEC_FICHA_EJEMPLO), ctx: contextoSaecFichaTestigos(SAEC_FICHA_EJEMPLO) }),
};
