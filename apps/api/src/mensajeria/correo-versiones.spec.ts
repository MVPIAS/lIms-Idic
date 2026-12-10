import { EJEMPLO_VARIABLES_CORREO, erroresCorreo } from "./correo-versiones.service";
import { ETAPAS_CORREO, componerCorreo } from "./correo-plantillas";
import { motivoNoAprobable } from "../plantilla-render/plantilla-versiones";

describe("versiones de las plantillas de correo", () => {
  it("acepta los marcadores de la etapa y rechaza los ajenos y los scripts", () => {
    expect(erroresCorreo("ot_creada", "OT {{codigo}}", "<p>Hola {{cliente}}, su OT {{codigo}}.</p>")).toEqual([]);
    expect(erroresCorreo("ot_creada", "OT {{total}}", "<p>Hola {{cliente}}, su OT.</p>").join(" ")).toMatch(/no conoce: \{\{total\}\}/);
    expect(erroresCorreo("ot_creada", "OT {{codigo}}", "<p onclick=x>Hola {{cliente}}</p>").join(" ")).toMatch(/scripts/);
    expect(erroresCorreo("inventada", "Asunto", "<p>Cuerpo largo</p>").join(" ")).toMatch(/Etapa desconocida/);
  });

  it("rechaza marcas sin cerrar y condiciones (los correos no las tienen)", () => {
    expect(erroresCorreo("ot_creada", "OT {{codigo", "<p>Hola {{cliente}}, su OT.</p>").join(" ")).toMatch(/sin su cierre/);
    expect(erroresCorreo("ot_creada", "OT {{codigo}}", "<p>{{#si cliente}}Hola{{/si}}</p>").join(" ")).toMatch(/no admiten condiciones/);
  });

  it("todas las etapas tienen valores PRUEBA para la vista previa", () => {
    for (const e of ETAPAS_CORREO) for (const v of e.variables) expect(EJEMPLO_VARIABLES_CORREO[v]).toBeTruthy();
  });

  it("la vista previa compone el correo como el envío real (firma incluida al cliente)", () => {
    const r = componerCorreo({ asunto: "OT {{codigo}}", cuerpo: "<p>Hola {{cliente}}</p>", destino: "cliente" }, { codigo: "OT-PRUEBA", cliente: "<Cliente & Cía>" });
    expect(r.asunto).toBe("OT OT-PRUEBA");
    expect(r.html).toContain("&lt;Cliente &amp; Cía&gt;");
    expect(r.html).toContain("Atentamente");
  });

  it("quien redactó el borrador del correo no lo aprueba (mismo criterio que los documentos)", () => {
    const b = { estado: "BORRADOR", creadoPor: "u1", editores: ["u1", "u2"] };
    expect(motivoNoAprobable(b, "u1")?.codigo).toBe(403);
    expect(motivoNoAprobable(b, "u2")?.codigo).toBe(403);
    expect(motivoNoAprobable(b, "u3")).toBeNull();
  });
});
