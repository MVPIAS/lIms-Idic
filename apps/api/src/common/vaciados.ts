/**
 * Vaciar un campo en una edición (contrato §4.3.3): la pantalla envía `null` en
 * los campos que el usuario dejó vacíos. Los esquemas de alta declaran esos campos
 * `optional()` (sin `nullable()`), así que el PATCH los rechazaría; aquí se separan
 * los que la base admite vacíos y el resto se deja a la validación del esquema.
 */
import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { ZodEffects, ZodObject, ZodTypeAny } from "zod";

/** Campos del esquema (por dentro de refinamientos y transformaciones); null si no es un objeto. */
function camposDe(schema: ZodTypeAny | undefined): Record<string, ZodTypeAny> | null {
  let s: any = schema;
  while (s instanceof ZodEffects) s = s.innerType();
  return s instanceof ZodObject ? s.shape : null;
}

/** ¿La columna admite NULL? (según el modelo de datos). */
export function admiteNulo(modelo: string, campo: string): boolean {
  const m = Prisma.dmmf.datamodel.models.find((x) => x.name.toLowerCase() === modelo.toLowerCase());
  const f = m?.fields.find((x) => x.name === campo);
  return !!f && f.kind !== "object" && !f.isRequired;
}

/**
 * Separa del cuerpo los campos vaciados: `cuerpo` (lo que valida el esquema) y
 * `vaciados` ({campo: null}). Un campo que no puede quedar vacío se rechaza con su nombre.
 */
export function separarVaciados(
  schema: ZodTypeAny | undefined,
  esVaciable: (campo: string) => boolean,
  body: unknown,
): { cuerpo: unknown; vaciados: Record<string, null> } {
  const campos = camposDe(schema);
  if (!campos || !body || typeof body !== "object" || Array.isArray(body)) return { cuerpo: body, vaciados: {} };
  const cuerpo: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  const vaciados: Record<string, null> = {};
  for (const [campo, valor] of Object.entries(cuerpo)) {
    if (valor !== null || !campos[campo]) continue;
    if (campos[campo].safeParse(null).success) continue; // el esquema ya lo contempla
    if (!esVaciable(campo)) throw new BadRequestException(`El campo «${campo}» es obligatorio: no se puede dejar vacío.`);
    delete cuerpo[campo];
    vaciados[campo] = null;
  }
  return { cuerpo, vaciados };
}
