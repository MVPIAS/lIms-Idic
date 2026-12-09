import DOMPurify from "dompurify";

/**
 * HTML saneado con DOMPurify antes de pintarlo con dangerouslySetInnerHTML
 * (pentest SAST-21): quita scripts, manejadores on*, javascript: y similares,
 * aunque el HTML venga de una plantilla del administrador o del servidor.
 * DOMPurify necesita el DOM del navegador: en el render del servidor devuelve
 * vacío (estos cuerpos solo se cargan en el cliente, tras pedirlos a la API).
 */
export function htmlSeguro(html: string | null | undefined): string {
  if (!html || typeof window === "undefined") return "";
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}
