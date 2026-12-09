import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

/**
 * Cifrado de secretos guardados en la base (pentest SAST-37 y SAST-36): la
 * contraseña SMTP de Configuración › Correo y el secreto TOTP del 2FA.
 *
 *  · AES-256-GCM (cifrado autenticado), IV aleatorio de 12 bytes por valor.
 *  · La clave se deriva con HKDF-SHA256 de la variable de entorno dedicada
 *    CLAVE_CIFRADO_SECRETOS (al menos 32 caracteres; p. ej. `openssl rand -hex 32`).
 *    No se reutiliza JWT_SECRET: rotar la firma de sesiones no debe dejar
 *    ilegibles los secretos guardados.
 *  · Formato guardado: «enc:v1:<base64(iv | tag | cifrado)>». Un valor sin ese
 *    prefijo es un dato antiguo en claro: se lee tal cual y quien lo lee lo
 *    vuelve a guardar cifrado (migración al leer).
 *
 * Si la variable falta o es corta, no se puede cifrar: quien guarda un secreto
 * nuevo lo rechaza con un mensaje claro (ClaveCifradoAusente).
 */
export const VARIABLE_CLAVE_CIFRADO = "CLAVE_CIFRADO_SECRETOS";
export const LARGO_MINIMO_CLAVE_CIFRADO = 32;
const PREFIJO = "enc:v1:";
const LARGO_IV = 12;
const LARGO_ETIQUETA = 16;

export class ClaveCifradoAusente extends Error {
  constructor() {
    super(
      `Falta la variable de entorno ${VARIABLE_CLAVE_CIFRADO} (al menos ${LARGO_MINIMO_CLAVE_CIFRADO} caracteres) en el servidor: no se pueden guardar secretos cifrados.`,
    );
  }
}

function clave(entorno: NodeJS.ProcessEnv = process.env): Buffer | null {
  const base = entorno[VARIABLE_CLAVE_CIFRADO] ?? "";
  if (base.length < LARGO_MINIMO_CLAVE_CIFRADO) return null;
  return Buffer.from(hkdfSync("sha256", base, "lims-idic", "secretos-v1", 32));
}

/** ¿Hay una clave de cifrado válida configurada? */
export const hayClaveCifrado = (entorno: NodeJS.ProcessEnv = process.env) => clave(entorno) !== null;

/** ¿El valor guardado ya está cifrado con este esquema? */
export const estaCifrado = (v: string | null | undefined): boolean => typeof v === "string" && v.startsWith(PREFIJO);

/** Cifra un secreto. Lanza ClaveCifradoAusente si no hay clave. */
export function cifrarSecreto(texto: string, entorno: NodeJS.ProcessEnv = process.env): string {
  const k = clave(entorno);
  if (!k) throw new ClaveCifradoAusente();
  const iv = randomBytes(LARGO_IV);
  const c = createCipheriv("aes-256-gcm", k, iv, { authTagLength: LARGO_ETIQUETA });
  const cifrado = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return PREFIJO + Buffer.concat([iv, c.getAuthTag(), cifrado]).toString("base64");
}

/**
 * Descifra un secreto guardado. Un valor sin prefijo (dato antiguo en claro) se
 * devuelve tal cual. Lanza ClaveCifradoAusente si está cifrado y no hay clave,
 * y un Error si la clave no corresponde o el valor fue alterado.
 */
export function descifrarSecreto(valor: string, entorno: NodeJS.ProcessEnv = process.env): string {
  if (!estaCifrado(valor)) return valor;
  const k = clave(entorno);
  if (!k) throw new ClaveCifradoAusente();
  const b = Buffer.from(valor.slice(PREFIJO.length), "base64");
  // IV de 12 bytes + etiqueta de 16: un valor más corto está truncado o alterado.
  // authTagLength fija la etiqueta en 16 bytes: sin él, GCM aceptaría una
  // etiqueta recortada (más fácil de falsificar) (pentest pasada 2, semgrep
  // gcm-no-tag-length).
  if (b.length < LARGO_IV + LARGO_ETIQUETA) throw new Error("Secreto cifrado incompleto o alterado.");
  const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, LARGO_IV), { authTagLength: LARGO_ETIQUETA });
  d.setAuthTag(b.subarray(LARGO_IV, LARGO_IV + LARGO_ETIQUETA));
  return Buffer.concat([d.update(b.subarray(LARGO_IV + LARGO_ETIQUETA)), d.final()]).toString("utf8");
}

/**
 * Lectura con migración: devuelve el secreto en claro y, si estaba guardado en
 * claro y hay clave, el valor cifrado con el que reemplazarlo (si no, null).
 */
export function leerSecreto(
  valor: string | null | undefined,
  entorno: NodeJS.ProcessEnv = process.env,
): { texto: string | null; migrar: string | null } {
  if (!valor) return { texto: null, migrar: null };
  if (estaCifrado(valor)) return { texto: descifrarSecreto(valor, entorno), migrar: null };
  return { texto: valor, migrar: hayClaveCifrado(entorno) ? cifrarSecreto(valor, entorno) : null };
}
