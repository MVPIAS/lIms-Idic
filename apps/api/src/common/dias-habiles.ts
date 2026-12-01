/**
 * Días hábiles = lunes a viernes que no sean feriado. Los feriados se mantienen
 * en Administración › Parámetros del sistema › «Feriados» (tabla `feriado`);
 * las cuentas reciben el conjunto de fechas AAAA-MM-DD (`feriadosDe`) y son
 * puras. La misma cuenta en la base: fn_plazo_habil (align_cierre_contrato.sql).
 * Fechas en texto AAAA-MM-DD, sin horas ni zona. Probado en dias-habiles.spec.ts.
 */

export type Feriados = ReadonlySet<string>;
const SIN_FERIADOS: Feriados = new Set();

const diaSemana = (d: Date) => d.getUTCDay(); // 0 domingo … 6 sábado
const esHabil = (d: Date, feriados: Feriados) => diaSemana(d) !== 0 && diaSemana(d) !== 6 && !feriados.has(d.toISOString().slice(0, 10));

/** Suma días hábiles (lunes a viernes, sin feriados) a una fecha AAAA-MM-DD. */
export function sumarDiasHabiles(desde: string, dias: number, feriados: Feriados = SIN_FERIADOS): string {
  const d = new Date(`${desde}T12:00:00Z`);
  let n = 0;
  while (n < dias) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (esHabil(d, feriados)) n++;
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Días hábiles transcurridos DESPUÉS de `desde` hasta `hasta` inclusive (0 si
 * `hasta` ≤ `desde`). Es la inversa de sumarDiasHabiles:
 * diasHabilesEntre(a, sumarDiasHabiles(a, n)) === n.
 */
export function diasHabilesEntre(desde: string, hasta: string, feriados: Feriados = SIN_FERIADOS): number {
  if (hasta <= desde) return 0;
  const d = new Date(`${desde}T12:00:00Z`);
  const fin = new Date(`${hasta}T12:00:00Z`).getTime();
  let n = 0;
  while (d.getTime() < fin) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (esHabil(d, feriados)) n++;
  }
  return n;
}

type Db = { $queryRawUnsafe<T = unknown>(sql: string, ...args: any[]): PromiseLike<T> };

/** Feriados activos del instituto (AAAA-MM-DD). */
export async function feriadosDe(db: Db, tenantId: string): Promise<Feriados> {
  const filas = await db.$queryRawUnsafe<{ fecha: string }[]>(
    `SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha FROM feriado WHERE tenant_id = $1::uuid AND activo`,
    tenantId,
  );
  return new Set(filas.map((f) => f.fecha));
}
