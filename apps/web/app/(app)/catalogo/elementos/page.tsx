"use client";

import CrudTable, { activoBadge, codigoCell } from "../_components/CrudTable";

export default function ElementosPage() {
  return (
    <CrudTable
      titulo="Elementos"
      subtitulo="Eje Producto · nivel 4 (hoja). Cuelga de un SubGrupo y opcionalmente se asocia a una Familia."
      endpoint="cat/elementos"
      columnas={[
        { key: "codigo", label: "Código", render: codigoCell },
        { key: "nombre", label: "Nombre", editable: true },
        { key: "subgrupo", label: "SubGrupo", render: (_v, row) => row.subgrupo?.nombre ?? "—" },
        { key: "familia", label: "Familia", render: (_v, row) => row.familia?.nombre ?? "—" },
        { key: "activo", label: "Estado", render: activoBadge },
      ]}
      campos={[
        { name: "subgrupoId", label: "SubGrupo", requerido: true, refRecurso: "cat/subgrupos", refLabel: (r) => [r.cntlroom, r.nombre].filter(Boolean).join(" · ") },
        { name: "familiaId", label: "Familia (opcional)", refRecurso: "cat/familias", refLabel: (r) => [r.codsucdel, r.nombre].filter(Boolean).join(" · ") },
        { name: "codigo", label: "Código", requerido: true },
        { name: "nombre", label: "Nombre", requerido: true },
        { name: "servgrp", label: "Serv. grupo" },
        { name: "activo", label: "Activo", tipo: "checkbox" },
      ]}
    />
  );
}
