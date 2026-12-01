/**
 * Versiones de los circuitos en uso · contrato §4.5.2 («control de versiones»).
 *
 * Cada cambio de la Matriz de firmas (por tipo de documento y unidad) y de los
 * Pasos por método deja una versión numerada con la foto del circuito, la fecha,
 * el autor y el motivo (tabla `circuito_version`, align_cierre_contrato.sql).
 * Si el guardado no cambia nada, no hay versión nueva.
 *
 *   FIRMAS       · clave = <tipo de documento>|<unidad o GENERAL>
 *   PASOS_METODO · clave = id del método
 *
 * Los documentos guardan sus pasos al emitirse; la calibración en firma y el
 * ensayo ya capturado siguen con la versión con que se iniciaron.
 */
import { BadRequestException, NotFoundException } from "@nestjs/common";

type Db = { $queryRawUnsafe<T = unknown>(sql: string, ...args: any[]): PromiseLike<T> };

export type TipoCircuito = "FIRMAS" | "PASOS_METODO";
export type PasoFoto = Record<string, unknown>;

/* ------------------------------------------------------------ reglas puras --- */

export const claveFirmas = (tipoDocumento: string, unidadId: string | null | undefined) => `${tipoDocumento}|${unidadId ?? "GENERAL"}`;

/** Motivo del cambio: obligatorio, de 5 a 500 caracteres. */
export function exigirMotivoCircuito(v: unknown): string {
  const t = typeof v === "string" ? v.trim() : "";
  if (t.length < 5) throw new BadRequestException("Indique el motivo del cambio (mínimo 5 caracteres): queda en el historial de versiones.");
  return t.slice(0, 500);
}

const CAMPOS: Record<TipoCircuito, { campo: string; etiqueta: string }[]> = {
  FIRMAS: [
    { campo: "accion", etiqueta: "Acción" },
    { campo: "rolNombre", etiqueta: "Rol" },
    { campo: "nivelUnidad", etiqueta: "De qué unidad" },
    { campo: "unidadDestino", etiqueta: "Unidad fija" },
    { campo: "obligatorio", etiqueta: "Obligatorio" },
    { campo: "activo", etiqueta: "Activo" },
    { campo: "rolAlternativoNombre", etiqueta: "Responsable alternativo" },
    { campo: "nivelUnidadAlternativo", etiqueta: "Unidad del alternativo" },
    { campo: "descripcion", etiqueta: "Descripción" },
  ],
  PASOS_METODO: [
    { campo: "nombre", etiqueta: "Nombre" },
    { campo: "tipoDato", etiqueta: "Tipo de dato" },
    { campo: "unidad", etiqueta: "Unidad" },
    { campo: "formato", etiqueta: "Formato" },
    { campo: "obligatorio", etiqueta: "Obligatorio" },
    { campo: "activo", etiqueta: "Activo" },
    { campo: "valorDefecto", etiqueta: "Valor por defecto" },
    { campo: "simbolo", etiqueta: "Símbolo" },
    { campo: "instruccion", etiqueta: "Instrucción" },
  ],
};

const legible = (v: unknown): string | null =>
  v === null || v === undefined || v === "" ? null : typeof v === "boolean" ? (v ? "Sí" : "No") : typeof v === "number" ? String(v).replace(".", ",") : String(v);

const nombrePaso = (tipo: TipoCircuito, p: PasoFoto) =>
  tipo === "FIRMAS" ? `${legible(p.accion) ?? "?"} · ${legible(p.rolNombre) ?? legible(p.rol) ?? "?"}` : legible(p.nombre) ?? "?";

export interface DiferenciaPaso {
  tipo: "agregado" | "quitado" | "cambiado";
  orden: number;
  paso: string;
  cambios: { etiqueta: string; antes: string | null; despues: string | null }[];
}

/**
 * Qué cambió entre dos fotos del circuito. Los pasos se comparan por su
 * posición (orden); si varios comparten orden, por su lugar dentro de él.
 */
export function diferenciasCircuito(tipo: TipoCircuito, antes: PasoFoto[], despues: PasoFoto[]): DiferenciaPaso[] {
  const indexar = (l: PasoFoto[]) => {
    const n = new Map<number, number>();
    return new Map(
      l.map((p) => {
        const o = Number(p.orden) || 0;
        const i = (n.get(o) ?? 0) + 1;
        n.set(o, i);
        return [`${String(o).padStart(6, "0")}.${String(i).padStart(3, "0")}`, p] as const;
      }),
    );
  };
  const a = indexar(antes);
  const d = indexar(despues);
  const out: DiferenciaPaso[] = [];
  for (const k of [...new Set([...a.keys(), ...d.keys()])].sort()) {
    const pa = a.get(k);
    const pd = d.get(k);
    const orden = Number((pd ?? pa)!.orden) || 0;
    if (!pa) out.push({ tipo: "agregado", orden, paso: nombrePaso(tipo, pd!), cambios: [] });
    else if (!pd) out.push({ tipo: "quitado", orden, paso: nombrePaso(tipo, pa), cambios: [] });
    else {
      const cambios = CAMPOS[tipo]
        .map(({ campo, etiqueta }) => ({ etiqueta, antes: legible(pa[campo]), despues: legible(pd[campo]) }))
        .filter((c) => c.antes !== c.despues);
      if (cambios.length) out.push({ tipo: "cambiado", orden, paso: nombrePaso(tipo, pd), cambios });
    }
  }
  return out;
}

/* ----------------------------------------------------------- acceso a BD --- */

/** Registra la versión siguiente si el circuito cambió; devuelve el número vigente. Dentro de la transacción del cambio. */
export async function versionarCircuito(
  tx: Db,
  v: { tenantId: string; tipo: TipoCircuito; clave: string; motivo: string; usuarioId: string | null | undefined },
): Promise<number | null> {
  const [f] = await tx.$queryRawUnsafe<{ n: number | null }[]>(
    `SELECT fn_circuito_versionar($1::uuid, $2::text, $3::text, $4::text, $5::uuid) AS n`,
    v.tenantId,
    v.tipo,
    v.clave,
    v.motivo,
    v.usuarioId ?? null,
  );
  return f?.n ?? null;
}

/** Historial de versiones (la más reciente primero), cada una con lo que cambió frente a la anterior. */
export async function versionesCircuito(db: Db, tenantId: string, tipo: TipoCircuito, clave: string) {
  const filas = await db.$queryRawUnsafe<any[]>(
    `SELECT v.id, v.numero, v.motivo, v.origen, v.instantanea, v.created_at AS fecha, u.nombre_completo AS autor
       FROM circuito_version v LEFT JOIN usuario u ON u.id = v.usuario_id
      WHERE v.tenant_id = $1::uuid AND v.tipo = $2 AND v.clave = $3 ORDER BY v.numero DESC`,
    tenantId,
    tipo,
    clave,
  );
  return filas.map((f, i) => ({
    ...f,
    cambios: filas[i + 1] ? diferenciasCircuito(tipo, filas[i + 1].instantanea ?? [], f.instantanea ?? []) : [],
  }));
}

/** Comparación simple entre dos versiones del mismo circuito. */
export async function compararVersiones(db: Db, tenantId: string, tipo: TipoCircuito, clave: string, a: number, b: number) {
  const filas = await db.$queryRawUnsafe<{ numero: number; instantanea: PasoFoto[] }[]>(
    `SELECT numero, instantanea FROM circuito_version
      WHERE tenant_id = $1::uuid AND tipo = $2 AND clave = $3 AND numero IN ($4::int, $5::int)`,
    tenantId,
    tipo,
    clave,
    a,
    b,
  );
  const de = (n: number) => filas.find((f) => Number(f.numero) === n);
  if (!de(a) || !de(b)) throw new NotFoundException("No existe una de las versiones indicadas.");
  return { a, b, diferencias: diferenciasCircuito(tipo, de(a)!.instantanea, de(b)!.instantanea) };
}

/** Id de la versión vigente de un circuito (la última). */
export async function versionVigente(db: Db, tenantId: string, tipo: TipoCircuito, clave: string): Promise<string | null> {
  const [f] = await db.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM circuito_version WHERE tenant_id = $1::uuid AND tipo = $2 AND clave = $3 ORDER BY numero DESC LIMIT 1`,
    tenantId,
    tipo,
    clave,
  );
  return f?.id ?? null;
}

export interface PasoDeVersion {
  nombre: string;
  unidad: string | null;
  tipo_dato: string;
  valor_defecto: string | number | null;
  simbolo: string | null;
  por_confirmar: boolean | null;
  instruccion: string | null;
}

/** Pasos activos de una foto de PASOS_METODO, con la forma de `paso_metodo`. */
export function pasosDeFoto(foto: PasoFoto[]): PasoDeVersion[] {
  return foto
    .filter((p) => p.activo !== false)
    .map((p) => ({
      nombre: String(p.nombre ?? ""),
      unidad: (p.unidad as string) ?? null,
      tipo_dato: String(p.tipoDato ?? "numero"),
      valor_defecto: (p.valorDefecto as string | number) ?? null,
      simbolo: (p.simbolo as string) ?? null,
      por_confirmar: (p.porConfirmar as boolean) ?? null,
      instruccion: (p.instruccion as string) ?? null,
    }));
}

/**
 * Ensayos capturados con una versión ANTERIOR de los pasos de su método: sus
 * pasos de entonces. Los demás no aparecen (rigen los pasos vigentes).
 */
export async function pasosDeEnsayosIniciados(db: Db, resultadoIds: string[]): Promise<Map<string, { numero: number; pasos: PasoDeVersion[] }>> {
  if (!resultadoIds.length) return new Map();
  const filas = await db.$queryRawUnsafe<{ id: string; numero: number; instantanea: PasoFoto[] }[]>(
    `SELECT r.id, v.numero, v.instantanea
       FROM resultado r
       JOIN circuito_version v ON v.tenant_id = r.tenant_id AND v.tipo = 'PASOS_METODO' AND v.clave = r.cat_metodo_id::text AND v.numero = r.pasos_version
      WHERE r.id = ANY($1::uuid[])
        AND EXISTS (SELECT 1 FROM circuito_version w WHERE w.tenant_id = v.tenant_id AND w.tipo = v.tipo AND w.clave = v.clave AND w.numero > v.numero)`,
    resultadoIds,
  );
  return new Map(filas.map((f) => [f.id, { numero: Number(f.numero), pasos: pasosDeFoto(f.instantanea ?? []) }]));
}
