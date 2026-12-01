"use client";

import CrudTable from "@/components/CrudTable";
import { rut } from "@/lib/format";

const ESTADO_PROVEEDOR: Record<string, string> = { habilitado: "Habilitado", en_evaluacion: "En evaluación", inhabilitado: "Inhabilitado" };

export default function ProveedoresPage() {
  return (
    <CrudTable
      recurso="proveedores"
      titulo="Proveedores"
      subtitulo="Maestro de proveedores para insumos y servicios externos (p. ej. calibraciones de Metrología)."
      columnas={[
        // Código correlativo PROV-NNN: lo asigna el sistema al registrar el proveedor.
        { campo: "codigo", titulo: "Código", render: (v) => <span className="codigo">{ESTADO_PROVEEDOR[v] ?? v ?? "—"}</span> },
        { campo: "rut", titulo: "RUT", render: (v) => <span className="codigo">{rut(v)}</span> },
        { campo: "razonSocial", titulo: "Razón social" },
        { campo: "rubro", titulo: "Rubro" },
        { campo: "estado", titulo: "Estado", render: (v) => <span className={`pill ${v === "habilitado" ? "green" : v === "inhabilitado" ? "red" : "amber"}`}>{v ?? "—"}</span> },
      ]}
      campos={[
        { campo: "rut", label: "RUT", tipo: "rut", requerido: true },
        { campo: "razonSocial", label: "Razón social", requerido: true },
        { campo: "rubro", label: "Rubro" },
        { campo: "contacto", label: "Contacto" },
        { campo: "email", label: "Email", tipo: "email" },
        { campo: "condicionPago", label: "Condición de pago" },
        { campo: "estado", label: "Estado", tipo: "select", opciones: Object.keys(ESTADO_PROVEEDOR), etiquetasOpciones: ESTADO_PROVEEDOR },
      ]}
    />
  );
}
