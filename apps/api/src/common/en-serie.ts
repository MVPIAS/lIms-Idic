/**
 * Ejecuta en serie las tareas que comparten una clave (p. ej. el id de una OT)
 * dentro de este proceso de la API. Sirve para que un doble clic o dos
 * pestañas no emitan dos veces el mismo certificado ni registren más armas de
 * las que cuenta el acta: la segunda petición espera a que termine la primera
 * y vuelve a leer el estado antes de actuar.
 *
 * La instalación del IDIC corre una sola instancia de la API (on-premise); si
 * algún día corren varias, esto debe pasar a un bloqueo en la base
 * (pg_advisory_xact_lock) dentro de la transacción.
 */
const colas = new Map<string, Promise<void>>();

export async function enSerie<T>(clave: string, tarea: () => Promise<T>): Promise<T> {
  const previa = colas.get(clave) ?? Promise.resolve();
  let liberar!: () => void;
  const propia = new Promise<void>((r) => (liberar = r));
  const cola = previa.then(() => propia);
  colas.set(clave, cola);
  await previa;
  try {
    return await tarea();
  } finally {
    liberar();
    if (colas.get(clave) === cola) colas.delete(clave);
  }
}

/** Para las pruebas: cuántas claves tienen tareas en curso o en espera. */
export function clavesEnSerie(): number {
  return colas.size;
}
