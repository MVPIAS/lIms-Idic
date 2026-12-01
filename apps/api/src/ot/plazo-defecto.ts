/**
 * Fecha de compromiso por defecto de TODA OT al nacer (B-010, recorrido MP-10
 * D10-02): día de ingreso de la OT en Chile (hoy, si no se indicó otro) + el plazo
 * configurado en «Parámetros del sistema».
 *
 *   ot_plazo_laboratorio.<LAB>  · plazo del laboratorio responsable (manda)
 *   ot_plazo.<origen>_dias      · plazo del origen (internacion, produccion_nacional,
 *                                 prototipo, reinspeccion, cotizacion, institucional…)
 *   ot_plazo.defecto_dias       · el resto
 *
 * La OT que nace de una cotización NO se toca: toma el plazo de la cotización
 * en días hábiles (disparador fn_ot_fecha_compromiso) y, si la cotización no lo trae, queda en
 * la tarjeta «OT sin plazo · Asignar plazo» para que Comercial lo fije.
 *
 * Los días son HÁBILES (lunes a viernes, sin los feriados de «Parámetros del sistema»;
 * contrato §4.5.2) salvo que ot_plazo.tipo_dias diga «corrido». Los valores por defecto
 * (10 días) están POR CONFIRMAR con el IDIC (carta de consultas MET-09, plazo estándar). La jefatura sigue pudiendo fijar
 * otra fecha a mano; una OT que ya trae fecha (p. ej. desde la cotización) no
 * se toca. Reglas puras en `diasPorDefecto`, probadas en plazo-defecto.spec.ts.
 */
import { feriadosDe, type Feriados } from "../common/dias-habiles";
import { fechaCompromisoDesdePlazo, fechaCompromisoHabil } from "./plazos";

/** Cualquier cliente que ejecute SQL crudo (servicio, transacción o el cliente del SAEC). */
type Db = {
  $queryRawUnsafe<T = unknown>(sql: string, ...valores: any[]): PromiseLike<T>;
  $executeRawUnsafe(sql: string, ...valores: any[]): PromiseLike<number>;
};

/** Código del parámetro de plazo de un origen de OT («PRODUCCION_NACIONAL» → «produccion_nacional_dias»). */
export const codigoPlazoOrigen = (origen: string | null | undefined) => (origen ? `${origen.trim().toLowerCase()}_dias` : "");

const diasValidos = (v: string | null | undefined): number | null => {
  const n = Math.trunc(Number(String(v ?? "").trim()));
  return Number.isFinite(n) && n > 0 && n <= 365 ? n : null;
};

/** Días de plazo: laboratorio > origen > defecto. null = sin plazo configurado. */
export function diasPorDefecto(
  plazos: { codigo: string; valor: string | null }[],
  porLaboratorio: { codigo: string; valor: string | null }[],
  origen: string | null | undefined,
  laboratorio: string | null | undefined,
): number | null {
  const lab = laboratorio ? porLaboratorio.find((p) => p.codigo.toUpperCase() === laboratorio.toUpperCase()) : undefined;
  const deLab = diasValidos(lab?.valor);
  if (deLab) return deLab;
  const cod = codigoPlazoOrigen(origen);
  const deOrigen = cod ? diasValidos(plazos.find((p) => p.codigo === cod)?.valor) : null;
  if (deOrigen) return deOrigen;
  return diasValidos(plazos.find((p) => p.codigo === "defecto_dias")?.valor);
}

/** ¿Los plazos por defecto se cuentan en días corridos? Solo si el parámetro lo dice. */
export const plazoEnCorridos = (plazos: { codigo: string; valor: string | null }[]): boolean =>
  plazos.find((p) => p.codigo === "tipo_dias")?.valor?.trim().toLowerCase() === "corrido";

/** Fecha de compromiso por defecto: recepción + días, en días hábiles o corridos. */
export function fechaPorDefecto(recepcion: Date | string | null, dias: number | null, corridos: boolean, feriados: Feriados, ahora: Date = new Date()): string | null {
  return corridos ? fechaCompromisoDesdePlazo(recepcion, dias, ahora) : fechaCompromisoHabil(recepcion, dias, feriados, ahora);
}

/**
 * Fija la fecha de compromiso por defecto de la OT recién creada si aún no la
 * tiene. Se llama dentro de la transacción que la crea. Devuelve la fecha o null.
 */
export async function fijarPlazoPorDefecto(db: Db, tenantId: string, otId: string, ahora: Date = new Date()): Promise<string | null> {
  const [ot] = await db.$queryRawUnsafe<{ fecha: Date | null; recepcion: Date | null; origen: string | null; lab: string | null }[]>(
    `SELECT o.fecha_compromiso AS fecha, o.fecha_recepcion AS recepcion, o.origen_trabajo AS origen, u.codigo AS lab
       FROM orden_trabajo o LEFT JOIN unidad u ON u.id = o.unidad_principal
      WHERE o.id = $1::uuid`,
    otId,
  );
  if (!ot || ot.fecha) return null;
  const params = await db.$queryRawUnsafe<{ categoria: string; codigo: string; valor: string | null }[]>(
    `SELECT categoria, codigo, valor FROM parametro_sistema
      WHERE tenant_id = $1::uuid AND categoria IN ('ot_plazo', 'ot_plazo_laboratorio') AND activo`,
    tenantId,
  );
  const generales = params.filter((p) => p.categoria === "ot_plazo");
  const dias = diasPorDefecto(
    generales,
    params.filter((p) => p.categoria === "ot_plazo_laboratorio"),
    ot.origen,
    ot.lab,
  );
  // Los días corren desde la fecha de ingreso de la OT (día de Chile). Si el ingreso es
  // hoy coincide con «hoy + plazo»; si se registró con un ingreso anterior, el plazo
  // cuenta desde ese día (B-030 guarda el ingreso a las 12:00 de Chile de ese día, así
  // que su día de Chile es siempre el elegido en el calendario).
  const corridos = plazoEnCorridos(generales);
  const f = dias ? fechaPorDefecto(ot.recepcion ?? null, dias, corridos, corridos ? new Set() : await feriadosDe(db, tenantId), ahora) : null;
  if (!f) return null;
  await db.$executeRawUnsafe(`UPDATE orden_trabajo SET fecha_compromiso = $2::date, fecha_compromiso_origen = 'plazo_defecto', fecha_compromiso_at = now()
      WHERE id = $1::uuid AND fecha_compromiso IS NULL`, otId, f);
  return f;
}
