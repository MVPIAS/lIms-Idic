import { api } from "@/lib/api";

/**
 * Lee todas las páginas de un recurso CRUD (la API entrega como máximo 100 por
 * página). Para listas de configuración acotadas (plantillas, catálogos), no
 * para tablas grandes. BPCHB-01: «Plantillas de documentos» se quedaba en 100.
 */
export async function listarTodo<T>(recurso: string, maxPaginas = 20): Promise<T[]> {
  const todos: T[] = [];
  for (let page = 1; page <= maxPaginas; page++) {
    const r: any = await api.list<T>(recurso, { page, limit: 100 });
    const data: T[] = r?.data ?? [];
    todos.push(...data);
    const totalPages = Number(r?.meta?.totalPages ?? 1);
    if (!data.length || page >= totalPages) break;
  }
  return todos;
}

/** Texto sin tildes y en minúsculas, para buscar «químicos» y «QUIMICOS» por igual. */
export const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
