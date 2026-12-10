import { calcularInforme, type FilaEncuesta, type TipoEncuesta } from "../../encuesta/informe-trimestral";
import { cuerpoInformeHtml, seccionHtml } from "../../encuesta/informe-trimestral.documento";
import { normalizarHtml, renderCuerpoFijo } from "../motor-fijo";
import { CUERPO_ENCUESTA_INFORME, DEF_ENCUESTA_INFORME, ENCUESTA_INFORME_EJEMPLO, contextoEncuestaInforme, cuerpoInformeEncuestas, idInformeEncuestas } from "./encuesta-informe";

const tipo: TipoEncuesta = {
  codigo: "FORM04",
  nombre: "PRUEBA <asistencias> & 'otras'",
  formulario: "DCO-PG01-P04-IT05-FORM04",
  formularioRevision: null as any,
  instruccion: "DCO-PG01-P04-IT05",
  anexoNumero: null as any,
  anexoRevision: "01",
  anexoEmision: null as any,
  tituloInforme: `INFORME "PRUEBA"`,
  objetoInforme: "encuestas <PRUEBA>",
  agruparPor: "laboratorio",
  notaMaxima: 7,
  umbralPct: 85,
  distribucion: [],
  orden: 4,
} as TipoEncuesta;
const fila = (valores: number[], comentario: string | null, estado = "registrada"): FilaEncuesta => ({
  id: Math.random().toString(36),
  tipo: "FORM04",
  estado,
  fecha: "2026-08-01",
  grupo: "Lab & PRUEBA",
  referencia: "OT <1>",
  promedio: null,
  respuestas: valores.map((v, i) => ({ codigo: `F04_0${i + 1}`, texto: `Ítem <${i + 1}>`, valor: v, escala: [1, 2, 3, 4, 5, 6, 7] })) as any,
  comentario,
});

const variantes: [string, ReturnType<typeof calcularInforme>][] = [
  ["ejemplo con distribución y observación", ENCUESTA_INFORME_EJEMPLO],
  ["sin encuestas, sin revisión ni distribución", calcularInforme([tipo], [], 2026, 3)],
  ["textos con < > & comillas", calcularInforme([tipo], [fila([7, 5, 6], "Obs <b>&</b> 'x'"), fila([], null, "pendiente")], 2026, 3)],
];

describe("Plantilla SIS-ENC-INF-TRIM · informe trimestral de encuestas", () => {
  it.each(variantes)("la versión inicial da el mismo HTML que el formato fijo, por anexo (%s)", (_n, inf) => {
    for (const s of inf.secciones) {
      const plantilla = renderCuerpoFijo(CUERPO_ENCUESTA_INFORME, DEF_ENCUESTA_INFORME, contextoEncuestaInforme(inf, s));
      expect(normalizarHtml(plantilla)).toBe(normalizarHtml(seccionHtml(inf, s)));
    }
  });

  it("sin versiones guardadas, el informe completo es el formato fijo (varios anexos con salto de página)", async () => {
    const inf = calcularInforme([tipo, { ...tipo, codigo: "FORM05", orden: 5 }], [], 2026, 3);
    const db = { $queryRawUnsafe: async () => [], $executeRawUnsafe: async () => 0 };
    expect(await cuerpoInformeEncuestas(db, "00000000-0000-0000-0000-000000000000", inf)).toBe(cuerpoInformeHtml(inf));
  });

  it("con una versión vigente, cada anexo usa la plantilla y se unen con salto de página", async () => {
    const inf = calcularInforme([tipo, { ...tipo, codigo: "FORM05", orden: 5 }], [], 2026, 3);
    const cuerpo = CUERPO_ENCUESTA_INFORME.replace("Saluda a UD.", "Saluda atentamente PRUEBA.");
    const db = { $queryRawUnsafe: async () => [{ id: "v1", numero: 2, estado: "VIGENTE", cuerpoHtml: cuerpo, cuerpo_html: cuerpo }], $executeRawUnsafe: async () => 0 };
    const html = await cuerpoInformeEncuestas(db, "00000000-0000-0000-0000-000000000000", inf, { entidadId: idInformeEncuestas(inf) });
    expect(html.match(/Saluda atentamente PRUEBA\./g)).toHaveLength(2);
    expect(html.match(/salto-pagina/g)).toHaveLength(1);
  });

  it("un texto cambiado en la plantilla sale en el documento", () => {
    const inf = ENCUESTA_INFORME_EJEMPLO;
    const cuerpo = CUERPO_ENCUESTA_INFORME.replace("Jefe Departamento Comercial", "Jefe PRUEBA");
    const html = renderCuerpoFijo(cuerpo, DEF_ENCUESTA_INFORME, contextoEncuestaInforme(inf, inf.secciones[0]));
    expect(html).toContain("Jefe PRUEBA");
    expect(html).toContain("DESTINO PRUEBA");
  });
});
