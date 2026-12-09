/**
 * Cabeceras que pino-http no debe escribir en el log (SAST-32): el token de
 * acceso (8 h), las cookies y las firmas/claves de las integraciones.
 */
export const CABECERAS_REDACTADAS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  'req.headers["x-bpch-signature"]',
  'req.headers["x-hub-signature-256"]',
  'res.headers["set-cookie"]',
];
