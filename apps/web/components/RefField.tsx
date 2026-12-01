"use client";

import { useEffect, useId, useRef, useState } from "react";
import { api } from "@/lib/api";

/**
 * Normaliza la respuesta de un listado. La mayoría de endpoints devuelven
 * `{data, meta}` (BaseCrudController), pero algunos con controlador propio
 * (p. ej. `/ot`) devuelven un ARRAY plano. Toleramos ambas formas.
 */
export function filasDe(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.data)) return res.data;
  return [];
}

/**
 * Etiqueta legible por defecto de una fila referenciada: código y nombre.
 * Cubre las variantes reales del modelo (cgrupo, repid, numero / razonSocial…).
 * Si no hay nada legible, cae al id para no dejar la opción en blanco.
 */
export function etiquetaRef(row: any): string {
  if (!row) return "";
  const codigo = row.codigo ?? row.cgrupo ?? row.repid ?? row.numero ?? null;
  const nombre = row.nombre ?? row.razonSocial ?? row.descripcion ?? null;
  const texto = [codigo, nombre].filter(Boolean).join(" · ");
  return texto || String(row.id ?? "");
}

interface RefFieldProps {
  /** recurso de la API del que se buscan las opciones (p. ej. "cat/metodos"). */
  recurso: string;
  /** filtros del listado (p. ej. { ensayoId: "…" }). */
  params?: Record<string, string>;
  /** etiqueta legible de una opción; por defecto código · nombre. */
  etiqueta?: (row: any) => string;
  /** nombre del campo, para el botón de quitar. */
  label?: string;
  requerido?: boolean;
  inputId: string;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  /** id a excluir de las opciones (auto-referencia: un registro no puede ser su propio padre). */
  excluirId?: string | null;
  placeholder?: string;
}

/**
 * Combo con búsqueda para una clave foránea: el usuario ve y busca por la
 * etiqueta legible, pero el valor que viaja al formulario es el `id` (uuid).
 *
 * Implementado con el patrón ARIA 1.2 de combobox (input + listbox) en vez de
 * `<datalist>`: con datalist el valor enviado sería la etiqueta (no el id), no
 * hay forma fiable de detectar la selección ni de mostrar carga/errores, y su
 * comportamiento difiere mucho entre navegadores.
 *
 * Invariante: al perder el foco, el texto visible siempre vuelve a ser la
 * etiqueta de la selección actual (o queda vacío si no hay ninguna). Así el
 * `required` nativo del input equivale a "tiene que haber una selección".
 */
export default function RefField({
  recurso, params, etiqueta = etiquetaRef, label = "valor", requerido, inputId, value, onChange, disabled, excluirId, placeholder,
}: RefFieldProps) {
  /** filtros del listado en texto: cambian → se vuelve a pedir. */
  const filtros = new URLSearchParams(params ?? {}).toString();

  const [query, setQuery] = useState("");
  const [texto, setTexto] = useState("");
  const [opciones, setOpciones] = useState<any[]>([]);
  /** registros que coinciden en el servidor (puede haber más que los mostrados). */
  const [total, setTotal] = useState<number | null>(null);
  const [sel, setSel] = useState<any | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [enfocado, setEnfocado] = useState(false);
  const [cargando, setCargando] = useState(false);
  /** el recurso falló (p. ej. 500): degradamos a input de texto en vez de romper. */
  const [caido, setCaido] = useState(false);
  const [activo, setActivo] = useState(-1);

  const listaId = useId();
  /** id cuyo detalle ya se pidió, para no repetir la petición en cada render. */
  const pedidoRef = useRef<string | null>(null);
  const listaRef = useRef<HTMLUListElement>(null);

  // Carga de opciones (al montar el formulario y en cada búsqueda, con debounce 250ms).
  useEffect(() => {
    if (!recurso) return;
    let vivo = true;
    const t = setTimeout(async () => {
      setCargando(true);
      try {
        const q = new URLSearchParams(filtros);
        q.set("limit", "100");
        if (query.trim()) q.set("search", query.trim());
        const res: any = await api.getRaw(`${recurso}?${q.toString()}`);
        if (!vivo) return;
        let filas = filasDe(res);
        // Los endpoints que devuelven array plano (p. ej. /ot) ignoran ?search:
        // filtramos en cliente por la etiqueta para que el combo siga buscando.
        if (Array.isArray(res) && query) {
          const t = query.trim().toLowerCase();
          filas = filas.filter((f) => etiqueta(f).toLowerCase().includes(t));
        }
        setOpciones(filas);
        setTotal(typeof res?.meta?.total === "number" ? res.meta.total : null);
        setCaido(false);
      } catch {
        if (vivo) {
          setOpciones([]);
          setCaido(true);
        }
      } finally {
        if (vivo) setCargando(false);
      }
    }, query ? 250 : 0);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
    // `etiqueta` se omite a propósito: las páginas la definen inline y cambiaría de identidad en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recurso, query, filtros]);

  // Resuelve la etiqueta del valor actual. En modo edición llega solo el uuid:
  // se busca en las opciones ya cargadas y, si no está, se pide el detalle.
  //
  // La petición NO se cancela en el cleanup: este efecto se re-ejecuta en cuanto
  // llegan las opciones, y cancelarla dejaba la etiqueta sin resolver para siempre.
  // La respuesta obsoleta se descarta comparando con el valor vigente.
  useEffect(() => {
    if (!recurso) return;
    if (!value) {
      pedidoRef.current = null;
      setSel(null);
      return;
    }
    if (sel && String(sel.id) === String(value)) return; // ya resuelto
    const enLista = opciones.find((o) => String(o.id) === String(value));
    if (enLista) {
      setSel(enLista);
      return;
    }
    if (pedidoRef.current === String(value)) return; // ya pedido: no repetir
    pedidoRef.current = String(value);
    (async () => {
      let row: any = null;
      try {
        row = await api.get<any>(recurso, String(value));
      } catch {
        // No se pudo resolver (borrado, sin permiso, 500…): se mostrará el id crudo, sin romper.
      }
      if (pedidoRef.current !== String(value)) return; // el valor cambió mientras tanto
      setSel(row?.id ? row : { id: value });
    })();
  }, [value, opciones, recurso, sel]);

  // Fuera del foco, el texto visible siempre refleja la selección.
  useEffect(() => {
    if (!enfocado) setTexto(sel ? etiqueta(sel) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, enfocado]);

  // Mantiene visible la opción activa al navegar con el teclado.
  useEffect(() => {
    if (!abierto || activo < 0) return;
    listaRef.current?.querySelector<HTMLElement>(`[data-i="${activo}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activo, abierto]);

  const visibles = excluirId ? opciones.filter((o) => String(o.id) !== String(excluirId)) : opciones;

  function elegir(row: any) {
    pedidoRef.current = String(row.id);
    setSel(row);
    onChange(String(row.id));
    setTexto(etiqueta(row));
    setQuery("");
    setAbierto(false);
    setActivo(-1);
  }

  function limpiar() {
    pedidoRef.current = null;
    setSel(null);
    onChange("");
    setTexto("");
    setQuery("");
    setActivo(-1);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAbierto(true);
      setActivo((i) => Math.min(i + 1, visibles.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActivo((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (abierto && activo >= 0 && visibles[activo]) {
        e.preventDefault(); // no enviar el formulario: Enter aquí selecciona
        elegir(visibles[activo]);
      }
    } else if (e.key === "Escape") {
      setAbierto(false);
      setActivo(-1);
    }
  }

  // Degradación: si el catálogo no carga, el campo sigue siendo utilizable como texto.
  if (caido) {
    return (
      <>
        <input
          id={inputId}
          type="text"
          required={requerido}
          disabled={disabled}
          value={value ?? ""}
          placeholder="Catálogo no disponible — id (uuid)"
          onChange={(e) => onChange(e.target.value)}
        />
        <small style={{ color: "var(--muted)", fontSize: 10, marginTop: 2 }}>
          No se pudieron cargar las opciones de «{recurso}».
        </small>
      </>
    );
  }

  const sinSeleccion = !value;
  return (
    <div style={{ position: "relative" }}>
      <input
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={abierto}
        aria-controls={listaId}
        aria-autocomplete="list"
        aria-activedescendant={abierto && activo >= 0 ? `${listaId}-${activo}` : undefined}
        autoComplete="off"
        required={requerido}
        disabled={disabled}
        placeholder={placeholder ?? (cargando && !opciones.length ? "Cargando…" : "Buscar por código o nombre…")}
        value={texto}
        style={{ width: "100%", paddingRight: 26 }}
        onFocus={(e) => {
          setEnfocado(true);
          setAbierto(true);
          // Con una selección ya hecha, el texto es su etiqueta: se selecciona entera
          // para que al teclear se reemplace en vez de concatenarse a la etiqueta.
          e.target.select();
        }}
        onBlur={() => {
          setEnfocado(false);
          setAbierto(false);
          setActivo(-1);
        }}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          setTexto(e.target.value);
          setQuery(e.target.value);
          setAbierto(true);
          setActivo(-1);
        }}
      />
      {!disabled && !sinSeleccion && (
        <button
          type="button"
          aria-label={`Quitar ${label}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={limpiar}
          style={{
            position: "absolute", right: 4, top: 4, border: "none", background: "none",
            cursor: "pointer", color: "var(--muted)", fontSize: 13, lineHeight: 1, padding: "2px 4px",
          }}
        >
          ✕
        </button>
      )}
      {abierto && (
        <ul
          id={listaId}
          ref={listaRef}
          role="listbox"
          style={{
            position: "absolute", zIndex: 20, top: "100%", left: 0, right: 0, marginTop: 2,
            maxHeight: 220, overflowY: "auto", listStyle: "none", padding: 4, background: "var(--panel, #fff)",
            border: "1px solid var(--line)", borderRadius: 5, boxShadow: "0 6px 18px rgba(24,33,47,.14)",
          }}
        >
          {cargando && (
            <li style={{ padding: "6px 8px", fontSize: 12, color: "var(--muted)" }}>Cargando…</li>
          )}
          {!cargando && visibles.length === 0 && (
            <li style={{ padding: "6px 8px", fontSize: 12, color: "var(--muted)" }}>Sin coincidencias</li>
          )}
          {visibles.map((o, i) => {
            const seleccionada = String(o.id) === String(value);
            return (
              <li
                key={String(o.id)}
                id={`${listaId}-${i}`}
                data-i={i}
                role="option"
                aria-selected={seleccionada}
                onMouseEnter={() => setActivo(i)}
                onMouseDown={(e) => e.preventDefault()} // conserva el foco del input
                onClick={() => elegir(o)}
                style={{
                  padding: "5px 8px", fontSize: 12.5, borderRadius: 4, cursor: "pointer",
                  background: i === activo ? "rgba(0,140,158,.12)" : "transparent",
                  fontWeight: seleccionada ? 600 : 400,
                }}
              >
                {etiqueta(o)}
              </li>
            );
          })}
          {!cargando && (total != null ? total > opciones.length : opciones.length >= 100) && (
            <li role="presentation" style={{ padding: "6px 8px", fontSize: 11.5, color: "var(--muted)", borderTop: "1px solid var(--line)" }}>
              Se muestran {opciones.length}{total != null ? ` de ${total.toLocaleString("es-CL")}` : ""}. Escriba parte del código o del nombre para encontrar el resto.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
