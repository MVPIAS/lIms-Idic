"use client";

/**
 * Repositorio de plantillas. «Desactivar» no borra (plantilla-informe.crud.ts):
 * la plantilla deja de ofrecerse al emitir, conserva sus versiones y los
 * documentos emitidos con ella, y se reactiva desde el filtro «Inactivas».
 */
import { useState } from "react";
import CrudTable from "@/components/CrudTable";
import { api } from "@/lib/api";
import { usePermisos } from "@/lib/permisos";
import { toast } from "@/components/ui/feedback";

/** Nombre legible del tipo de documento de la matriz (B-022). */
const NOMBRE_DOC: Record<string, string> = {
  INFORME_ENSAYO: "Informe de ensayo", IVC: "IVC", INFORME_TECNICO: "Informe técnico", CERTIFICADO_CALIBRACION: "Certificado de calibración",
  INFORME_INSPECCION: "Certificado de control (informe de inspección)", CERTIFICADO_CONFORMIDAD: "Certificado de conformidad", INFORME_INCUMPLIMIENTO: "Informe de incumplimiento",
  CERTIFICADO_RESISTENCIA_BALISTICA: "Certificado de Resistencia Balística", INFORME_RECHAZO: "Informe de Ensayo de Rechazo", CERTIFICADO_ARMA: "Certificado por arma",
  INFORME_INCUMPLIMIENTO_ARMA: "Informe de incumplimiento de armas", CERTIFICADO_EVIDENCIA: "Certificado de evidencia", INFORME_PERICIAL: "Informe técnico pericial",
};

const TIPOS_PANTALLA = ["CERTIFICADO", "I.ENSAYO", "I.TECNICO", "IVC", "PLANILLA", "BOLETIN", "OTRO"];
const ETQ_TIPO: Record<string, string> = { COTIZACION: "Cotización", DOCUMENTO_SISTEMA: "Documento del sistema" };

export default function PlantillasPage() {
  const { puede } = usePermisos();
  const gestiona = puede("plantilla.gestionar");
  const [inactivas, setInactivas] = useState(false);
  const campoTipo = (edicion: boolean) => ({
    campo: "tipo",
    label: "Tipo",
    tipo: "select" as const,
    requerido: !edicion,
    // La cotización y los documentos del sistema los crea el sistema: aquí solo se renombran.
    opciones: edicion ? [...TIPOS_PANTALLA, "COTIZACION", "DOCUMENTO_SISTEMA"] : TIPOS_PANTALLA,
    etiquetasOpciones: ETQ_TIPO,
    soloLecturaEnEdicion: true,
  });
  return (
    <CrudTable
      key={inactivas ? "inactivas" : "activas"}
      recurso="plantillas"
      consulta={inactivas ? { estado: "inactivas" } : undefined}
      titulo={inactivas ? "Plantillas de informe · inactivas" : "Plantillas de informe"}
      subtitulo={
        inactivas
          ? "Plantillas desactivadas: no se ofrecen al emitir, pero conservan sus versiones y los documentos emitidos con ellas. Quien gestiona plantillas puede reactivarlas."
          : "Repositorio de plantillas (REPID) que se rellenan automáticamente y se asignan a los flujos. La plantilla «Cotización» (DCO-FORM04) da forma al PDF de las cotizaciones y las «Documento del sistema» (SIS-…) a los documentos que antes tenían el formato fijo; su diseño se edita en «Versiones de plantillas». Una plantilla no se borra: se desactiva."
      }
      accionesCabecera={
        <button type="button" className="btn outline sm" onClick={() => setInactivas(!inactivas)}>
          {inactivas ? "Ver activas" : "Ver inactivas"}
        </button>
      }
      permitirCrear={!inactivas}
      permitirEditar={!inactivas}
      permitirEliminar={!inactivas}
      textoEliminar={{
        accion: "Desactivar",
        titulo: "¿Desactivar esta plantilla?",
        mensaje: "Dejará de ofrecerse al emitir documentos. No se borra: conserva sus versiones y los documentos ya emitidos, y se puede reactivar desde «Ver inactivas».",
        boton: "Desactivar",
        hecho: "Plantilla desactivada. Se puede reactivar desde «Ver inactivas».",
      }}
      etiquetaFila={(r) => `${r.repid} · ${r.nombre}`}
      accionesFila={
        inactivas && gestiona
          ? (row, recargar) => (
              <button type="button" className="btn outline sm"
                onClick={async () => {
                  try {
                    const r: any = await api.post(`/plantillas/${row.id}/reactivar`, {});
                    toast.ok(r?.mensaje ?? "Plantilla reactivada.");
                    recargar();
                  } catch (e: any) {
                    toast.error(e.message);
                  }
                }}>
                Reactivar
              </button>
            )
          : undefined
      }
      columnas={[
        { campo: "repid", titulo: "REPID", render: (v) => <span className="codigo">{v}</span> },
        { campo: "nombre", titulo: "Plantilla" },
        { campo: "tipo", titulo: "Tipo", render: (v) => <span className={`pill ${v === "CERTIFICADO" ? "teal" : v === "COTIZACION" || v === "DOCUMENTO_SISTEMA" ? "blue" : String(v).startsWith("I.") ? "blue" : "gray"}`}>{ETQ_TIPO[String(v)] ?? v}</span> },
        { campo: "tipoDocumento", titulo: "Documento (firmas y numeración)", render: (v) => (v ? NOMBRE_DOC[String(v)] ?? String(v) : <span style={{ color: "var(--muted)" }}>Automático</span>) },
        { campo: "emision", titulo: "Emisión" },
        { campo: "version", titulo: "Ver." },
      ]}
      campos={[
        { campo: "repid", label: "REPID", requerido: true },
        { campo: "nombre", label: "Nombre", requerido: true },
        campoTipo(false),
        {
          campo: "tipoDocumento",
          label: "Tipo de documento (firmas y numeración; vacío = automático)",
          tipo: "select",
          opciones: ["INFORME_ENSAYO", "IVC", "INFORME_TECNICO", "CERTIFICADO_CALIBRACION", "INFORME_INSPECCION", "CERTIFICADO_CONFORMIDAD", "INFORME_INCUMPLIMIENTO", "CERTIFICADO_RESISTENCIA_BALISTICA", "INFORME_RECHAZO", "CERTIFICADO_ARMA", "INFORME_INCUMPLIMIENTO_ARMA", "CERTIFICADO_EVIDENCIA", "INFORME_PERICIAL"],
        },
        { campo: "emision", label: "Emisión", tipo: "select", opciones: ["conjunto", "individual"] },
        { campo: "version", label: "Versión" },
      ]}
      camposEditar={[
        { campo: "repid", label: "REPID", requerido: true },
        { campo: "nombre", label: "Nombre", requerido: true },
        campoTipo(true),
        {
          campo: "tipoDocumento",
          label: "Tipo de documento (firmas y numeración; vacío = automático)",
          tipo: "select",
          opciones: ["INFORME_ENSAYO", "IVC", "INFORME_TECNICO", "CERTIFICADO_CALIBRACION", "INFORME_INSPECCION", "CERTIFICADO_CONFORMIDAD", "INFORME_INCUMPLIMIENTO", "CERTIFICADO_RESISTENCIA_BALISTICA", "INFORME_RECHAZO", "CERTIFICADO_ARMA", "INFORME_INCUMPLIMIENTO_ARMA", "CERTIFICADO_EVIDENCIA", "INFORME_PERICIAL"],
        },
        { campo: "emision", label: "Emisión", tipo: "select", opciones: ["conjunto", "individual"] },
        { campo: "version", label: "Versión" },
      ]}
    />
  );
}
