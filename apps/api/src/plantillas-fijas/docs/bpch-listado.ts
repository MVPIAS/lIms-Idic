/**
 * Plantilla de los «Listados oficiales» de Codificación Única (Explosivos,
 * Sustancias químicas, En receso) · SIS-BPCH-LISTADO.
 *
 * Una sola plantilla para los tres listados: el título sale de la variable
 * {{listado.titulo}}. La plantilla es la HOJA DE UN FABRICANTE (membrete DGMN,
 * título, totales, firma y nota de remisión) y se dibuja una vez por
 * fabricante; el código las une con un salto de página. La agrupación por
 * grupo y familia y sus tablas siguen en el código (bloque {{grupos}}).
 * El Excel y el CSV del listado no cambian (siguen en el código).
 */
import {
  FIRMA_LISTADO,
  NOTA_REMISION_LISTADO,
  TITULO_LISTADO,
  agruparListado,
  htmlGruposListado,
  htmlListado,
  type ProductoListado,
  type SeccionFabricante,
  type TipoListado,
} from "../../bpch/codificacion/listado-oficial";
import { renderCuerpoFijo, type ContextoFijo, type DefinicionFija, type VariableFija, type VersionFija } from "../motor-fijo";

export const CUERPO_BPCH_LISTADO = `{{#si listado.vacio}}<h1>{{listado.titulo}}</h1><p>No hay productos en este listado para el fabricante indicado.</p>{{/si}}{{#no listado.vacio}}<div class="membrete">
  <div class="escudo">DGMN</div>
  <div class="org">
    <b>REPÚBLICA DE CHILE · MINISTERIO DE DEFENSA NACIONAL</b>
    <span>Dirección General de Movilización Nacional</span>
  </div>
  <div class="doc"><b>Fecha de edición: {{listado.fecha_edicion}}</b><span>Banco de Pruebas de Chile</span></div>
</div>
<h1>{{listado.titulo}}</h1>
<table class="meta">
  <tr><th>Fabricante</th><td>{{fabricante.nombre}}</td><th>R.U.T.</th><td>{{fabricante.rut}}</td></tr>
  <tr><th>Total de elementos del listado</th><td>{{fabricante.total}}</td><th>Total del documento</th><td>{{listado.total}}</td></tr>
</table>
{{grupos}}
<div class="firmas">
  <div class="firma"><span class="linea"></span>{{firma.subdirector}}</div>
</div>
<p class="nota">{{listado.nota_remision}}</p>{{/no}}`;

export const VARIABLES_BPCH_LISTADO: VariableFija[] = [
  { clave: "listado.titulo", descripcion: "Título del listado (Explosivos, Sustancias químicas o En receso)" },
  { clave: "listado.tipo", descripcion: "Tipo: EXPLOSIVOS, SUSTANCIAS_QUIMICAS o EN_RECESO" },
  { clave: "listado.fecha_edicion", descripcion: "Fecha de edición (dd-mm-aaaa)" },
  { clave: "listado.total", descripcion: "Total de elementos del documento (todos los fabricantes)" },
  { clave: "listado.vacio", descripcion: "Verdadero si el listado no tiene productos (para {{#si}} / {{#no}})" },
  { clave: "listado.nota_remision", descripcion: "Nota de remisión a la DGMN por oficio del Director" },
  { clave: "fabricante.nombre", descripcion: "Fabricante de esta hoja" },
  { clave: "fabricante.rut", descripcion: "RUT del fabricante («—» si falta)" },
  { clave: "fabricante.total", descripcion: "Total de elementos del fabricante" },
  { clave: "firma.subdirector", descripcion: "Rótulo de la firma (Subdirector BPCH)" },
  { clave: "grupos", descripcion: "Grupos y familias del fabricante con sus tablas (código, Div. NU, Nº NU, EQ, PTN/PIN o SQN, producto, estado)", bloque: true },
];

/** Contexto de la hoja de un fabricante (o del listado vacío si `s` es null). */
export function contextoHojaListado(s: SeccionFabricante | null, tipo: TipoListado, fechaEdicion: string, total: number, firmas: { subdirector: string }): ContextoFijo {
  return {
    datos: {
      listado: {
        titulo: TITULO_LISTADO[tipo],
        tipo,
        fecha_edicion: fechaEdicion.split("-").reverse().join("-"),
        total: String(total),
        vacio: !s,
        nota_remision: NOTA_REMISION_LISTADO,
      },
      fabricante: { nombre: s?.fabricante ?? "", rut: s ? s.rut ?? "—" : "", total: s ? String(s.total) : "" },
      firma: { subdirector: firmas.subdirector },
    },
    bloques: { grupos: s ? htmlGruposListado(s, tipo) : "" },
  };
}

/** El documento completo con un cuerpo de plantilla: una hoja por fabricante. Lanza si la plantilla falla. */
export function listadoConPlantilla(cuerpo: string, secciones: SeccionFabricante[], tipo: TipoListado, fechaEdicion: string, firmas: { subdirector: string }): string {
  const total = secciones.reduce((s, x) => s + x.total, 0);
  if (!secciones.length) return renderCuerpoFijo(cuerpo, DEF_BPCH_LISTADO, contextoHojaListado(null, tipo, fechaEdicion, 0, firmas));
  return secciones
    .map((s) => renderCuerpoFijo(cuerpo, DEF_BPCH_LISTADO, contextoHojaListado(s, tipo, fechaEdicion, total, firmas)))
    .join(`\n<div class="salto-pagina"></div>\n`);
}

/**
 * Listado con la primera versión que rinda bien en TODAS las hojas (vigente y,
 * si falla, las anteriores); sin ninguna, el formato fijo del código.
 */
export function elegirListado(
  versiones: VersionFija[],
  secciones: SeccionFabricante[],
  tipo: TipoListado,
  fechaEdicion: string,
  firmas: { subdirector: string },
): { cuerpo: string; version: { id: string; numero: number } | null; avisos: string[] } {
  const avisos: string[] = [];
  for (const v of versiones) {
    if (!v.cuerpoHtml?.trim()) return { cuerpo: htmlListado(secciones, tipo, fechaEdicion, firmas), version: { id: v.id, numero: v.numero }, avisos };
    try {
      return { cuerpo: listadoConPlantilla(v.cuerpoHtml, secciones, tipo, fechaEdicion, firmas), version: { id: v.id, numero: v.numero }, avisos };
    } catch (e: any) {
      avisos.push(`La versión ${v.numero} de la plantilla SIS-BPCH-LISTADO no se pudo usar: ${e?.message ?? e}`);
    }
  }
  return { cuerpo: htmlListado(secciones, tipo, fechaEdicion, firmas), version: null, avisos };
}

const producto = (x: Partial<ProductoListado>): ProductoListado => ({
  listado: "EXPLOSIVOS",
  estado: "VIGENTE",
  cnc: "CNC-PRUEBA-1",
  fabricanteNombre: "Fabricante PRUEBA",
  fabricanteRut: "11.111.111-1",
  grupoListado: "Grupo PRUEBA",
  elementoGenerico: "Familia PRUEBA",
  producto: "Producto PRUEBA",
  claseDivisionUn: "1.1D",
  numeroUn: "0081",
  eqDin60: 1,
  ptnPin: "PTN-PRUEBA",
  ...x,
});

/** Productos PRUEBA (un fabricante) para comprobar una versión antes de aprobarla. */
export const LISTADO_EJEMPLO: ProductoListado[] = [producto({}), producto({ cnc: "CNC-PRUEBA-2", producto: "Producto PRUEBA 2", eqDin60: 0.5 })];

const ejemploSeccion = () => agruparListado(LISTADO_EJEMPLO, "EXPLOSIVOS");

export const DEF_BPCH_LISTADO: DefinicionFija = {
  clave: "SIS-BPCH-LISTADO",
  nombre: "Listados oficiales (Explosivos, Sustancias químicas, En receso)",
  proceso: "BPCH · codificación",
  unidad: "SDBPCH",
  entidad: "bpch_listado_emision",
  estado: "presentacion",
  motivo:
    "La plantilla es la hoja de cada fabricante (membrete DGMN, título, totales, firma y nota); la agrupación por grupo y familia con sus tablas sigue en el código (bloque grupos). El Excel y el CSV del listado no cambian.",
  variables: VARIABLES_BPCH_LISTADO,
  cuerpoInicial: CUERPO_BPCH_LISTADO,
  ejemplo: () => {
    const s = ejemploSeccion();
    return contextoHojaListado(s[0], "EXPLOSIVOS", "2026-12-01", s[0].total, { subdirector: FIRMA_LISTADO });
  },
  prueba: () => {
    const s = ejemploSeccion();
    return {
      fijo: htmlListado(s, "EXPLOSIVOS", "2026-12-01", { subdirector: FIRMA_LISTADO }),
      ctx: contextoHojaListado(s[0], "EXPLOSIVOS", "2026-12-01", s[0].total, { subdirector: FIRMA_LISTADO }),
    };
  },
};
