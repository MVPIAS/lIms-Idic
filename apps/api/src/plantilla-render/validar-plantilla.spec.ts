import { erroresEstructura, erroresInforme, erroresMarcas, rutaConocida } from "./validar-plantilla";
import { BLOQUES_MOTOR } from "./plantilla-versiones";

const OT_PRUEBA = {
  datos: {
    ot: { codigo: "OT-PRUEBA-0001", fecha_compromiso: null, cliente: { razon_social: "Cliente PRUEBA", rut: null } },
    documento: { numero: "PRUEBA" },
    resultados: [],
  } as Record<string, unknown>,
  bloques: ["tabla_resultados", "tabla_muestras"],
};
const validar = (c: string) => erroresInforme(c, OT_PRUEBA, Object.keys(BLOQUES_MOTOR));

describe("validación antes de aprobar · informes y certificados de OT", () => {
  it("acepta una plantilla correcta", () => {
    expect(validar("<h1>Informe {{documento.numero}}</h1><p>{{ot.cliente.razon_social}}</p>{{#si ot.cliente.rut}}RUT {{ot.cliente.rut}}{{/si}}{{tabla_resultados}}")).toEqual([]);
  });

  it("rechaza variables que no existen en los datos de la OT de prueba", () => {
    expect(validar("<p>{{ot.clienet.razon_social}}</p>").join(" ")).toMatch(/«\{\{ot\.clienet\.razon_social\}\}» no existe/);
    expect(validar("{{#si ot.inventada}}x{{/si}}").join(" ")).toMatch(/condición usa la variable «ot\.inventada»/);
  });

  it("da por buena una ruta que en esta OT llega vacía antes del final (otra OT puede tener dato)", () => {
    expect(rutaConocida(OT_PRUEBA.datos, "ot.fecha_compromiso.dia")).toBe(true);
    expect(rutaConocida(OT_PRUEBA.datos, "ot.cliente.rut")).toBe(true);
    expect(rutaConocida(OT_PRUEBA.datos, "ot.nada")).toBe(false);
    // `bpch` llega vacío en una OT que no es de BPCH.
    expect(rutaConocida({ bpch: {} }, "bpch.empresa")).toBe(true);
  });

  it("acepta bloques y datos de otros módulos aunque la OT de prueba no los tenga", () => {
    expect(validar("{{tabla_aql}} {{arma.serie}} {{#si lrb.hay}}x{{/si}} {{conclusion}}")).toEqual([]);
  });

  it("rechaza bloques mal cerrados, anidados o sueltos", () => {
    expect(validar("{{#si ot.codigo}}abierto").join(" ")).toMatch(/Falta cerrar \{\{#si ot\.codigo\}\}/);
    expect(validar("texto {{/si}}").join(" ")).toMatch(/sin su \{\{#si/);
    expect(validar("{{#si ot.codigo}}{{#si documento.numero}}x{{/si}}{{/si}}").join(" ")).toMatch(/dentro de otro/);
    expect(validar("{{#si ot.codigo}}x{{/no}}").join(" ")).toMatch(/se cierra con \{\{\/no\}\}/);
    expect(validar("{{#si tabla_resultados}}x{{/si}}").join(" ")).toMatch(/es un bloque/);
  });

  it("rechaza marcas mal escritas y scripts", () => {
    expect(validar("<p>{{ot.codigo</p>").join(" ")).toMatch(/sin su cierre/);
    expect(validar("<p>{{ot codigo}}</p>").join(" ")).toMatch(/mal escrita/);
    expect(validar("<p onclick=\"x()\">{{ot.codigo}}</p>").join(" ")).toMatch(/scripts/);
  });

  it("sin OT de prueba comprueba solo la estructura", () => {
    expect(erroresEstructura("{{cualquier.cosa}}")).toEqual([]);
    expect(erroresEstructura("{{#si a}}").join(" ")).toMatch(/Falta cerrar/);
  });

  it("los mensajes dicen dónde no existe la variable", () => {
    expect(erroresMarcas("{{x}}", { conocida: () => false, esBloque: () => false, ambito: "en la etapa «OT creada»" })[0]).toBe(
      "La variable «{{x}}» no existe en la etapa «OT creada».",
    );
  });
});
