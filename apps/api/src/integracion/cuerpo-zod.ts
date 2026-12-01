/**
 * Cuerpo de las operaciones de escritura en la especificación OpenAPI (contrato
 * §4.7.4), derivado de los esquemas Zod con que la API ya valida: sin copiar
 * campos a mano y sin dependencias.
 *
 *   @CuerpoZod(CrearClienteSchema) en el método del controlador, o los
 *   createSchema / updateSchema de los controladores CRUD.
 *
 * Cubre los tipos de Zod que usa la API; lo que no se puede describir (una
 * transformación, un tipo propio) queda como «cualquier valor».
 */
import { SetMetadata } from "@nestjs/common";
import type { ZodTypeAny } from "zod";

export const CUERPO_ZOD_KEY = "cuerpo_zod";
export const CuerpoZod = (schema: ZodTypeAny) => SetMetadata(CUERPO_ZOD_KEY, schema);

export type EsquemaJson = Record<string, any>;

/** ¿El campo se puede omitir? */
function opcional(s: ZodTypeAny): boolean {
  const d: any = s._def;
  switch (d.typeName) {
    case "ZodOptional":
    case "ZodDefault":
      return true;
    case "ZodEffects":
      return opcional(d.schema);
    case "ZodNullable":
      return opcional(d.innerType);
    default:
      return false;
  }
}

/** Esquema Zod → esquema JSON (OpenAPI 3.0). */
export function esquemaJson(s: ZodTypeAny, prof = 0): EsquemaJson {
  const d: any = s?._def;
  if (!d || prof > 12) return {};
  const base = descripcion(d);
  const sub = (x: ZodTypeAny) => esquemaJson(x, prof + 1);
  switch (d.typeName) {
    case "ZodString":
      return { type: "string", ...texto(d.checks ?? []), ...base };
    case "ZodNumber":
      return { ...numero(d.checks ?? []), ...base };
    case "ZodBoolean":
      return { type: "boolean", ...base };
    case "ZodDate":
      return { type: "string", format: "date-time", ...base };
    case "ZodEnum":
      return { type: "string", enum: [...d.values], ...base };
    case "ZodNativeEnum":
      return { enum: Object.values(d.values), ...base };
    case "ZodLiteral":
      return { enum: [d.value], ...base };
    case "ZodArray": {
      const min = d.minLength?.value ?? d.exactLength?.value;
      const max = d.maxLength?.value ?? d.exactLength?.value;
      return { type: "array", items: sub(d.type), ...(min != null ? { minItems: min } : {}), ...(max != null ? { maxItems: max } : {}), ...base };
    }
    case "ZodObject": {
      const forma: Record<string, ZodTypeAny> = d.shape();
      const requeridos = Object.keys(forma).filter((k) => !opcional(forma[k]));
      return {
        type: "object",
        properties: Object.fromEntries(Object.entries(forma).map(([k, v]) => [k, sub(v)])),
        ...(requeridos.length ? { required: requeridos } : {}),
        ...base,
      };
    }
    case "ZodRecord":
      return { type: "object", additionalProperties: sub(d.valueType), ...base };
    case "ZodOptional":
      return { ...sub(d.innerType), ...base };
    case "ZodNullable":
      return { ...sub(d.innerType), nullable: true, ...base };
    case "ZodDefault": {
      const v = d.defaultValue();
      const simple = v === null || ["string", "number", "boolean"].includes(typeof v);
      return { ...sub(d.innerType), ...(simple ? { default: v } : {}), ...base };
    }
    case "ZodEffects": // refine, preprocess y transform: se describe lo que se valida
      return { ...sub(d.schema), ...base };
    case "ZodPipeline":
      return { ...sub(d.in), ...base };
    case "ZodUnion":
    case "ZodDiscriminatedUnion": {
      const ops = [...(d.options instanceof Map ? d.options.values() : d.options)].map((o: ZodTypeAny) => sub(o));
      return { anyOf: ops, ...base };
    }
    case "ZodIntersection":
      return { allOf: [sub(d.left), sub(d.right)], ...base };
    default:
      return { ...base };
  }
}

const descripcion = (d: any): EsquemaJson => (d.description ? { description: d.description } : {});

function texto(checks: any[]): EsquemaJson {
  const o: EsquemaJson = {};
  for (const c of checks) {
    if (c.kind === "min" && c.value > 0) o.minLength = c.value;
    if (c.kind === "max") o.maxLength = c.value;
    if (c.kind === "length") o.minLength = o.maxLength = c.value;
    if (c.kind === "uuid") o.format = "uuid";
    if (c.kind === "email") o.format = "email";
    if (c.kind === "url") o.format = "uri";
    if (c.kind === "datetime") o.format = "date-time";
    if (c.kind === "regex") o.pattern = c.regex.source;
  }
  return o;
}

function numero(checks: any[]): EsquemaJson {
  const o: EsquemaJson = { type: "number" };
  for (const c of checks) {
    if (c.kind === "int") o.type = "integer";
    if (c.kind === "min") Object.assign(o, { minimum: c.value }, c.inclusive ? {} : { exclusiveMinimum: true });
    if (c.kind === "max") Object.assign(o, { maximum: c.value }, c.inclusive ? {} : { exclusiveMaximum: true });
  }
  return o;
}
