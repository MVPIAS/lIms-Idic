"use client";

import CrudTable, { activoBadge, codigoCell } from "../_components/CrudTable";

export default function AnalitosPage() {
  return (
    <CrudTable
      titulo="Analitos"
      subtitulo="Eje Análisis · nivel 3. Parámetro medible de un Método (unidad, fórmula, rangos)."
      endpoint="cat/analitos"
      columnas={[
        { key: "codigo", label: "Código", render: codigoCell },
        { key: "nombre", label: "Nombre", editable: true },
        { key: "metodo", label: "Método", render: (_v, row) => [row.metodo?.codigo, row.metodo?.nombre].filter(Boolean).join(" · ") || "—" },
        { key: "unidad", label: "Unidad" },
        { key: "rangoNominal", label: "Nominal", num: true },
        { key: "activo", label: "Estado", render: activoBadge },
      ]}
      campos={[
        { name: "metodoId", label: "Método", requerido: true, refRecurso: "cat/metodos", span: 2 },
        { name: "codigo", label: "Código", requerido: true },
        { name: "nombre", label: "Nombre", requerido: true },
        { name: "unidad", label: "Unidad" },
        { name: "formula", label: "Fórmula" },
        { name: "rangoMin", label: "Rango mín." },
        { name: "rangoNominal", label: "Rango nominal" },
        { name: "rangoMax", label: "Rango máx." },
        { name: "activo", label: "Activo", tipo: "checkbox" },
      ]}
      motivoEdicion={{
        campo: "motivoCambio",
        etiqueta: "Motivo del cambio (obligatorio si cambia la fórmula: queda en el historial de versiones del método)",
        placeholder: "p. ej. Factor de conversión de la edición vigente de la norma",
      }}
    />
  );
}
