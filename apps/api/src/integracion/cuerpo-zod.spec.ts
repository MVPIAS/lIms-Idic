import { z } from "zod";
import { esquemaJson } from "./cuerpo-zod";
import { enriquecerDocumento } from "./openapi";

describe("OpenAPI · cuerpo derivado de Zod (§4.7.4)", () => {
  it("objeto con requeridos, opcionales, nulos, por defecto y refinamientos", () => {
    const s = z
      .object({
        rut: z.string().min(8).max(12),
        correo: z.string().email().nullable().optional(),
        tipo: z.enum(["A", "B"]).default("A"),
        cantidad: z.coerce.number().int().min(1).max(10),
        monto: z.number().positive().optional(),
        clienteId: z.string().uuid(),
        lineas: z.array(z.object({ nombre: z.string() })).min(1),
        extra: z.preprocess((v) => v, z.string().nullable().optional()),
        activo: z.boolean().nullable(),
      })
      .refine(() => true);
    const j = esquemaJson(s);
    expect(j.type).toBe("object");
    expect(j.required).toEqual(["rut", "cantidad", "clienteId", "lineas", "activo"]);
    expect(j.properties.rut).toEqual({ type: "string", minLength: 8, maxLength: 12 });
    expect(j.properties.correo).toEqual({ type: "string", format: "email", nullable: true });
    expect(j.properties.tipo).toEqual({ type: "string", enum: ["A", "B"], default: "A" });
    expect(j.properties.cantidad).toEqual({ type: "integer", minimum: 1, maximum: 10 });
    expect(j.properties.monto).toEqual({ type: "number", minimum: 0, exclusiveMinimum: true });
    expect(j.properties.lineas).toEqual({ type: "array", items: { type: "object", properties: { nombre: { type: "string" } }, required: ["nombre"] }, minItems: 1 });
  });

  it("uniones, registros y lo que no se puede describir", () => {
    expect(esquemaJson(z.union([z.string(), z.number()]))).toEqual({ anyOf: [{ type: "string" }, { type: "number" }] });
    expect(esquemaJson(z.record(z.number()))).toEqual({ type: "object", additionalProperties: { type: "number" } });
    expect(esquemaJson(z.any())).toEqual({});
    expect(esquemaJson(undefined as any)).toEqual({});
  });

  it("el documento lleva el cuerpo en las escrituras y respeta el que ya tenga", () => {
    const doc = {
      paths: {
        "/api/clientes": { post: { operationId: "ClienteController_crear" }, get: { operationId: "ClienteController_listar" } },
        "/api/otra": { post: { operationId: "Otra_crear", requestBody: { content: { "multipart/form-data": {} } } } },
      },
    };
    const r: any = enriquecerDocumento(doc, { cuerpos: { ClienteController_crear: { type: "object" }, ClienteController_listar: { type: "object" }, Otra_crear: { type: "object" } } });
    expect(r.paths["/api/clientes"].post.requestBody).toEqual({ required: true, content: { "application/json": { schema: { type: "object" } } } });
    expect(r.paths["/api/clientes"].get.requestBody).toBeUndefined();
    expect(Object.keys(r.paths["/api/otra"].post.requestBody.content)).toEqual(["multipart/form-data"]);
  });
});
