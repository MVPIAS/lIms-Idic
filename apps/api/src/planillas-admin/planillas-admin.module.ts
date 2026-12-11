/**
 * Planillas Excel de administración · API (11-12-2026).
 *
 *   Usuarios y roles (Administración › Usuarios › «Planilla Excel de usuarios»):
 *     GET  /planillas-admin/usuarios/descargar      → .xlsx con las personas actuales
 *     POST /planillas-admin/usuarios/vista-previa   (archivo) → qué hará cada fila (no graba)
 *     POST /planillas-admin/usuarios/aplicar        (archivo, motivo) → graba; claves temporales UNA vez
 *   Firmantes por proceso (Administración › Matriz de firmas › «Planilla Excel de firmantes»):
 *     GET  /planillas-admin/firmantes/descargar
 *     POST /planillas-admin/firmantes/vista-previa
 *     POST /planillas-admin/firmantes/aplicar
 *
 * Solo el administrador del sistema: admin.usuarios (y admin.firmas para la de
 * firmantes, que también da roles). La administración delegada por
 * departamento no las usa. Reglas puras en planilla-usuarios.ts y
 * planilla-firmantes.ts; libro común en libro-admin.ts. Cada aplicación queda
 * en audit_log con el archivo, su huella SHA-256, el motivo y lo hecho por
 * fila. Las contraseñas temporales no se guardan ni se registran: viajan una
 * sola vez en la respuesta, como en el alta individual.
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { AuthGuard } from "@nestjs/passport";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { PrismaService } from "../common/prisma.service";
import { MAX_BYTES_ARCHIVO } from "../common/tabla-archivo";
import { fechaHoraChile, hoyChile } from "../common/fecha-chile";
import { claveFirmas, exigirMotivoCircuito, versionarCircuito } from "../common/circuito-version";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso } from "../auth/permisos.decorator";
import { SinAlcanceDeEscritura } from "../rbac/alcance-catalogo.guard";
import { FirmasMatrizService } from "../rbac/firmas-matriz.controller";
import { pasosRevisados } from "../rbac/firmas-sin-firmante";
import { RbacModule } from "../rbac/rbac.module";
import { hashArgon2, passwordTemporal } from "../rbac/usuarios.controller";
import { codigoCanonico } from "../rbac/rbac.constants";
import { libroPlanillaXlsx } from "../planilla-captura/planilla-xlsx";
import { generarLibroAdmin, leerLibroAdmin, LibroAdminError, nombreArchivoAdmin, type FilaLeidaAdmin } from "./libro-admin";
import {
  analizarUsuarios,
  columnasUsuarios,
  definicionUsuarios,
  HOJA_USUARIOS,
  NOMBRE_PLANILLA_USUARIOS,
  TIPO_PLANILLA_USUARIOS,
  VERSION_PLANILLA_USUARIOS,
  type AccionUsuario,
  type DatosUsuarios,
} from "./planilla-usuarios";
import {
  analizarFirmantes,
  columnasFirmantes,
  definicionFirmantes,
  HOJA_FIRMANTES,
  NOMBRE_PLANILLA_FIRMANTES,
  TIPO_PLANILLA_FIRMANTES,
  VERSION_PLANILLA_FIRMANTES,
  type AccionFirmante,
  type DatosFirmantes,
} from "./planilla-firmantes";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const SUBIDA = FileInterceptor("archivo", { limits: { fileSize: MAX_BYTES_ARCHIVO, files: 1, fields: 4 } });
/** Mismo secreto que las planillas de captura (nunca sale del servidor). */
const secreto = () => process.env.PLANILLA_SECRET || process.env.JWT_SECRET || "lims-planilla";

type Archivo = { originalname?: string; buffer?: Buffer } | undefined;

function exigirArchivo(a: Archivo, que: string): { nombre: string; buffer: Buffer; sha256: string } {
  if (!a?.buffer?.length) throw new BadRequestException(`Adjunte la ${que} (.xlsx) descargada desde esta pantalla.`);
  const nombre = String(a.originalname ?? "planilla.xlsx").replace(/[^\p{L}\p{N} ._()-]+/gu, "_").slice(0, 120);
  return { nombre, buffer: a.buffer, sha256: createHash("sha256").update(a.buffer).digest("hex") };
}

function mensajeDe(e: unknown): string {
  const r: any = (e as any)?.getResponse?.();
  const m = typeof r === "string" ? r : r?.message;
  if (m) return Array.isArray(m) ? m.join(" ") : String(m);
  if ((e as any)?.code === "P2002") return "Ya existe un registro con ese dato (usuario o correo repetido).";
  return e instanceof Error ? e.message : String(e);
}

function tenantDe(req: any): string {
  const t = req?.user?.tenantId;
  if (!t) throw new BadRequestException("No hay tenant en la sesión.");
  return t;
}

const fecha = (v: unknown) => (v ? new Date(v as any) : null);

@Injectable()
export class PlanillasAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly firmas: FirmasMatrizService,
  ) {}

  /* ---------------------------------------------------------- usuarios --- */

  private async datosUsuarios(req: any): Promise<DatosUsuarios> {
    const tenantId = tenantDe(req);
    const [roles, unidades, usuarios, asignaciones] = await Promise.all([
      this.prisma.rol.findMany({ where: { tenantId }, select: { id: true, codigo: true, nombre: true, alcance: true, aliasDe: true, nivel: true, activo: true } }),
      this.prisma.unidad.findMany({ where: { tenantId }, select: { id: true, codigo: true, nombre: true, tipo: true, activa: true } }),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT id::text, username::text, nombre_completo AS nombre, email::text, cargo, estado, es_plantilla AS "esPlantilla",
                unidad_principal_id::text AS "unidadPrincipalId"
           FROM usuario WHERE tenant_id = $1::uuid AND deleted_at IS NULL`,
        tenantId,
      ),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT ur.id::text, ur.usuario_id::text AS "usuarioId", ur.rol_id::text AS "rolId", ur.unidad_id::text AS "unidadId",
                ur.vigente_desde AS "vigenteDesde", ur.vigente_hasta AS "vigenteHasta", ur.reemplazo_de::text AS "reemplazoDe", ur.origen
           FROM usuario_rol ur JOIN usuario u ON u.id = ur.usuario_id
          WHERE u.tenant_id = $1::uuid AND u.deleted_at IS NULL
          ORDER BY ur.vigente_desde, ur.id`,
        tenantId,
      ),
    ]);
    const rolPorId = new Map(roles.map((r) => [r.id, r]));
    const ahora = new Date();
    const porUsuario = new Map<string, any[]>();
    for (const a of asignaciones) porUsuario.set(a.usuarioId, [...(porUsuario.get(a.usuarioId) ?? []), a]);
    return {
      roles: roles.map((r) => ({ ...r, activo: r.activo !== false })),
      unidades: unidades.map((u) => ({ ...u, activa: u.activa !== false })),
      actorId: req?.user?.sub ?? null,
      ahora,
      usuarios: usuarios.map((u) => {
        const asig = porUsuario.get(u.id) ?? [];
        const superadmin = asig.some((a) => {
          const r = rolPorId.get(a.rolId);
          const h = fecha(a.vigenteHasta);
          return r && codigoCanonico(r.codigo, r.aliasDe) === "SUPERADMIN" && (!h || h > ahora);
        });
        return { ...u, esPlantilla: !!u.esPlantilla, sistema: u.estado === "servicio" || superadmin, asignaciones: asig };
      }),
    };
  }

  async descargarUsuarios(req: any) {
    const def = definicionUsuarios(await this.datosUsuarios(req));
    return {
      nombre: nombreArchivoAdmin(`${def.nombreArchivo}_${hoyChile()}`),
      buffer: generarLibroAdmin(def, secreto(), { usuario: req?.user?.username ?? null }),
    };
  }

  private leer(buffer: Buffer, tipo: "usuarios" | "firmantes"): { filas: FilaLeidaAdmin[]; errores: { filaExcel: number; error: string }[] } {
    try {
      return tipo === "usuarios"
        ? leerLibroAdmin(buffer, { tipo: TIPO_PLANILLA_USUARIOS, version: VERSION_PLANILLA_USUARIOS, hojaDatos: HOJA_USUARIOS, columnas: columnasUsuarios(), nombrePantalla: NOMBRE_PLANILLA_USUARIOS }, secreto())
        : leerLibroAdmin(buffer, { tipo: TIPO_PLANILLA_FIRMANTES, version: VERSION_PLANILLA_FIRMANTES, hojaDatos: HOJA_FIRMANTES, columnas: columnasFirmantes(), nombrePantalla: NOMBRE_PLANILLA_FIRMANTES }, secreto());
    } catch (e) {
      if (e instanceof LibroAdminError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** Filas alteradas (columnas ocultas tocadas): se informan como error y no se aplican. */
  private conAlteradas<F extends { filaExcel: number }>(filas: F[], errores: { filaExcel: number; error: string }[], hacer: (e: { filaExcel: number; error: string }) => F) {
    return [...filas, ...errores.map(hacer)].sort((a, b) => a.filaExcel - b.filaExcel);
  }

  private async analisisUsuarios(buffer: Buffer, req: any) {
    const leida = this.leer(buffer, "usuarios");
    const r = analizarUsuarios(leida.filas, await this.datosUsuarios(req));
    const filas = this.conAlteradas(r.filas, leida.errores, (e) => ({
      filaExcel: e.filaExcel, etiqueta: `Fila ${e.filaExcel}`, username: "", estado: "error" as const, errores: [e.error], cambios: [], avisos: [], acciones: [],
    }));
    return { filas, resumen: { ...r.resumen, error: r.resumen.error + leida.errores.length } };
  }

  async vistaPreviaUsuarios(archivo: Archivo, req: any) {
    const a = exigirArchivo(archivo, NOMBRE_PLANILLA_USUARIOS);
    const r = await this.analisisUsuarios(a.buffer, req);
    return { archivo: a.nombre, contextoTexto: "usuarios y roles", ...r, filas: r.filas.map(({ acciones: _x, ...f }) => f) };
  }

  /**
   * Graba las filas «listas», cada una en su transacción (un error en una no
   * detiene las demás). Se vuelve a analizar contra el estado actual: lo que
   * se graba es lo mismo que mostraría una vista previa en este momento.
   */
  async aplicarUsuarios(archivo: Archivo, motivoTxt: unknown, req: any) {
    const motivo = exigirMotivoCircuito(motivoTxt);
    const a = exigirArchivo(archivo, NOMBRE_PLANILLA_USUARIOS);
    const tenantId = tenantDe(req);
    const actor = req?.user?.sub ?? null;
    const analisis = await this.analisisUsuarios(a.buffer, req);
    const credenciales: { usuario: string; nombre: string; clave: string }[] = [];
    const resultados: { filaExcel: number; etiqueta: string; estado: "aplicado" | "error"; mensaje: string | null; cambios: string[] }[] = [];

    for (const f of analisis.filas.filter((x) => x.estado === "listo")) {
      try {
        const crear = f.acciones.find((x): x is Extract<AccionUsuario, { t: "crear" }> => x.t === "crear");
        let clave: string | null = null;
        let hash: string | null = null;
        if (crear) {
          clave = passwordTemporal(crear.username);
          hash = await hashArgon2(clave);
        }
        await this.prisma.$transaction(async (tx) => {
          let usuarioId: string | null = null;
          for (const ac of f.acciones) {
            switch (ac.t) {
              case "crear": {
                const u = await tx.usuario.create({
                  data: {
                    tenantId,
                    username: ac.username,
                    email: ac.email,
                    nombreCompleto: ac.nombre,
                    cargo: ac.cargo,
                    passwordHash: hash,
                    estado: ac.estado,
                    // Igual que el alta individual: la temporal solo sirve para entrar y elegir una propia.
                    debeCambiarPassword: true,
                  },
                  select: { id: true },
                });
                usuarioId = u.id;
                if (ac.unidadPrincipalId)
                  await tx.$executeRawUnsafe(`UPDATE usuario SET unidad_principal_id = $2::uuid WHERE id = $1::uuid`, u.id, ac.unidadPrincipalId);
                break;
              }
              case "datos": {
                const { unidadPrincipalId, ...campos } = ac.campos;
                if (Object.keys(campos).length) await tx.usuario.update({ where: { id: ac.usuarioId }, data: { ...campos, updatedAt: new Date() } });
                if (unidadPrincipalId !== undefined)
                  await tx.$executeRawUnsafe(`UPDATE usuario SET unidad_principal_id = $2::uuid, updated_at = now() WHERE id = $1::uuid`, ac.usuarioId, unidadPrincipalId);
                break;
              }
              case "estado":
                await tx.usuario.update({
                  where: { id: ac.usuarioId },
                  data:
                    ac.estado === "inactivo"
                      ? // Desactivar corta las sesiones abiertas (los refresh dejan de renovar).
                        { estado: "inactivo", tokenVersion: { increment: 1 }, updatedAt: new Date() }
                      : { estado: "activo", intentosFallidos: 0, updatedAt: new Date() },
                });
                break;
              case "agregar_rol": {
                const uid = ac.usuarioId ?? usuarioId;
                if (!uid) throw new Error("No se pudo crear la cuenta antes de darle sus roles.");
                if (ac.reabreId) {
                  await tx.$executeRawUnsafe(
                    `UPDATE usuario_rol SET vigente_desde = now(), vigente_hasta = NULL, asignado_por = $2::uuid WHERE id = $1::uuid`,
                    ac.reabreId,
                    actor,
                  );
                } else {
                  await tx.$executeRawUnsafe(
                    `INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, asignado_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
                    uid,
                    ac.rolId,
                    ac.unidadId,
                    actor,
                  );
                }
                break;
              }
              case "quitar_rol":
                // Se cierra (no se borra): queda en el historial de la persona.
                await tx.$executeRawUnsafe(
                  `UPDATE usuario_rol SET vigente_hasta = GREATEST(now(), vigente_desde) WHERE id = $1::uuid AND usuario_id = $2::uuid`,
                  ac.asignacionId,
                  ac.usuarioId,
                );
                break;
            }
          }
        });
        if (crear && clave) credenciales.push({ usuario: crear.username, nombre: crear.nombre, clave });
        resultados.push({ filaExcel: f.filaExcel, etiqueta: f.etiqueta, estado: "aplicado", mensaje: null, cambios: f.cambios });
      } catch (e) {
        resultados.push({ filaExcel: f.filaExcel, etiqueta: f.etiqueta, estado: "error", mensaje: mensajeDe(e), cambios: f.cambios });
      }
    }
    const aplicadas = resultados.filter((r) => r.estado === "aplicado").length;
    await this.auditar(req, "planilla_usuarios_aplicada", "usuario", motivo, {
      archivo: a.nombre,
      sha256: a.sha256,
      bytes: a.buffer.length,
      resumen: analisis.resumen,
      aplicadas,
      conError: resultados.length - aplicadas,
      // Sin contraseñas: solo qué se hizo en cada fila.
      filas: resultados.map((r) => ({ fila: r.filaExcel, registro: r.etiqueta, estado: r.estado, cambios: r.cambios, mensaje: r.mensaje })),
      cuentasCreadas: credenciales.map((c) => c.usuario),
      rechazadas: analisis.filas.filter((x) => x.estado === "error").map((x) => ({ fila: x.filaExcel, motivo: x.errores[0] ?? null })),
    });
    return {
      archivo: a.nombre,
      aplicadas,
      conError: resultados.length - aplicadas,
      resultados,
      // Las claves temporales se entregan UNA sola vez, en un Excel aparte; el LIMS no las guarda.
      credenciales: credenciales.length
        ? { nombre: nombreArchivoAdmin(`Claves_temporales_LIMS_${hoyChile()}`), cantidad: credenciales.length, base64: this.libroClaves(credenciales).toString("base64") }
        : null,
    };
  }

  /** Excel con las contraseñas temporales de las cuentas creadas (se muestra una vez). */
  private libroClaves(c: { usuario: string; nombre: string; clave: string }[]): Buffer {
    return libroPlanillaXlsx([
      {
        nombre: "Claves temporales",
        anchos: [26, 36, 22],
        filas: [
          [{ v: "LIMS IDIC · Contraseñas temporales de las cuentas creadas", e: "titulo" }],
          [{ v: `Generado el ${fechaHoraChile(new Date())}. El LIMS no guarda este archivo: entréguelo a cada persona por un medio seguro y luego elimínelo. Cada persona debe cambiar su contraseña en el primer ingreso.`, e: "nota" }],
          [],
          [{ v: "Usuario", e: "cabecera" }, { v: "Nombre", e: "cabecera" }, { v: "Contraseña temporal", e: "cabecera" }],
          ...c.map((x) => [{ v: x.usuario, e: "fija" as const }, { v: x.nombre, e: "fija" as const }, { v: x.clave, e: "fija" as const }]),
        ],
      },
    ]);
  }

  /* --------------------------------------------------------- firmantes --- */

  private async datosFirmantes(req: any): Promise<DatosFirmantes> {
    const tenantId = tenantDe(req);
    const entrada = await this.firmas.entradaSinFirmante(tenantId);
    const [roles, personas, tenencias, jefes] = await Promise.all([
      this.prisma.rol.findMany({ where: { tenantId }, select: { id: true, codigo: true, nombre: true, alcance: true, aliasDe: true, nivel: true, activo: true } }),
      this.prisma.usuario.findMany({
        where: { tenantId, deletedAt: null, NOT: { estado: "servicio" } },
        select: { id: true, username: true, nombreCompleto: true, estado: true, esPlantilla: true },
      }),
      this.prisma.$queryRawUnsafe<any[]>(
        `SELECT ur.id::text, ur.usuario_id::text AS "usuarioId", ur.rol_id::text AS "rolId", ur.unidad_id::text AS "unidadId",
                ur.vigente_desde AS "vigenteDesde", ur.vigente_hasta AS "vigenteHasta"
           FROM usuario_rol ur JOIN usuario u ON u.id = ur.usuario_id
          WHERE u.tenant_id = $1::uuid AND u.deleted_at IS NULL AND NOT u.es_plantilla`,
        tenantId,
      ),
      this.prisma.unidadJefe.findMany({
        where: { tenantId },
        select: { unidadId: true, usuarioId: true, rol: true, usuario: { select: { nombreCompleto: true } } },
      }),
    ]);
    return {
      pasos: pasosRevisados(entrada),
      roles: roles.map((r) => ({ ...r, activo: r.activo !== false })),
      personas: personas
        .filter((p) => !p.esPlantilla)
        .map((p) => ({ id: p.id, username: p.username, nombre: p.nombreCompleto, activo: p.estado === "activo" && !p.esPlantilla })),
      tenencias,
      jefes: jefes.map((j) => ({ unidadId: j.unidadId, usuarioId: j.usuarioId, nombre: j.usuario.nombreCompleto, rol: j.rol })),
      ahora: new Date(),
    };
  }

  async descargarFirmantes(req: any) {
    const def = definicionFirmantes(await this.datosFirmantes(req));
    return {
      nombre: nombreArchivoAdmin(`${def.nombreArchivo}_${hoyChile()}`),
      buffer: generarLibroAdmin(def, secreto(), { usuario: req?.user?.username ?? null }),
    };
  }

  private async analisisFirmantes(buffer: Buffer, req: any) {
    const leida = this.leer(buffer, "firmantes");
    const r = analizarFirmantes(leida.filas, await this.datosFirmantes(req));
    const filas = this.conAlteradas(r.filas, leida.errores, (e) => ({
      filaExcel: e.filaExcel, etiqueta: `Fila ${e.filaExcel}`, estado: "error" as const, errores: [e.error], cambios: [], avisos: [], acciones: [], enAviso: false, conFirmanteDespues: false,
    }));
    return { filas, resumen: { ...r.resumen, error: r.resumen.error + leida.errores.length }, pendientes: r.pendientes };
  }

  async vistaPreviaFirmantes(archivo: Archivo, req: any) {
    const a = exigirArchivo(archivo, NOMBRE_PLANILLA_FIRMANTES);
    const r = await this.analisisFirmantes(a.buffer, req);
    return { archivo: a.nombre, contextoTexto: "firmantes por proceso", ...r, filas: r.filas.map(({ acciones: _x, ...f }) => f) };
  }

  /**
   * 1) Cambios de rol de la matriz: una transacción y UNA versión por cadena
   *    tocada, con el motivo (igual que POST /firmas-matriz/cambios).
   * 2) Roles y jefaturas de cada fila, cada fila en su transacción.
   */
  async aplicarFirmantes(archivo: Archivo, motivoTxt: unknown, req: any) {
    const motivo = exigirMotivoCircuito(motivoTxt);
    const a = exigirArchivo(archivo, NOMBRE_PLANILLA_FIRMANTES);
    const tenantId = tenantDe(req);
    const actor = req?.user?.sub ?? null;
    const analisis = await this.analisisFirmantes(a.buffer, req);
    const listas = analisis.filas.filter((x) => x.estado === "listo");
    const cambiosRol = listas.flatMap((f) => f.acciones.filter((x): x is Extract<AccionFirmante, { t: "cambiar_rol" }> => x.t === "cambiar_rol"));
    const versiones: { clave: string; numero: number | null }[] = [];
    const errorMatriz = new Map<string, string>();
    if (cambiosRol.length) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const claves = new Set<string>();
          for (const c of cambiosRol) {
            const n = await tx.$executeRawUnsafe(
              `UPDATE flujo_firma SET rol_id = $2::uuid, updated_at = now() WHERE id = $1::uuid AND tenant_id = $3::uuid AND rol_id = $4::uuid`,
              c.reglaId,
              c.rolId,
              tenantId,
              c.rolAntesId,
            );
            if (!n) throw new Error("La matriz de firmas cambió después de subir la planilla. Descargue una planilla nueva.");
            claves.add(claveFirmas(c.tipoDocumento, c.unidadReglaId));
          }
          for (const clave of [...claves].sort())
            versiones.push({ clave, numero: await versionarCircuito(tx, { tenantId, tipo: "FIRMAS", clave, motivo, usuarioId: actor }) });
        });
      } catch (e) {
        for (const c of cambiosRol) errorMatriz.set(c.reglaId, mensajeDe(e));
      }
    }
    const resultados: { filaExcel: number; etiqueta: string; estado: "aplicado" | "error"; mensaje: string | null; cambios: string[] }[] = [];
    for (const f of listas) {
      const fallo = f.acciones.map((x) => (x.t === "cambiar_rol" ? errorMatriz.get(x.reglaId) : undefined)).find(Boolean);
      if (fallo) {
        resultados.push({ filaExcel: f.filaExcel, etiqueta: f.etiqueta, estado: "error", mensaje: fallo, cambios: f.cambios });
        continue;
      }
      try {
        await this.prisma.$transaction(async (tx) => {
          for (const ac of f.acciones) {
            if (ac.t === "agregar_rol") {
              if (ac.reabreId)
                await tx.$executeRawUnsafe(`UPDATE usuario_rol SET vigente_desde = now(), vigente_hasta = NULL, asignado_por = $2::uuid WHERE id = $1::uuid`, ac.reabreId, actor);
              else
                await tx.$executeRawUnsafe(
                  `INSERT INTO usuario_rol (usuario_id, rol_id, unidad_id, asignado_por)
                   SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid
                    WHERE NOT EXISTS (SELECT 1 FROM usuario_rol WHERE usuario_id = $1::uuid AND rol_id = $2::uuid AND unidad_id IS NOT DISTINCT FROM $3::uuid)`,
                  ac.usuarioId,
                  ac.rolId,
                  ac.unidadId,
                  actor,
                );
            } else if (ac.t === "jefatura") {
              // Igual que PUT /unidades/:id/jefes: un titular y un subrogante por unidad; la PK (unidad, usuario) no admite dos papeles.
              await tx.unidadJefe.deleteMany({ where: { unidadId: ac.unidadId, rol: ac.rol } });
              await tx.unidadJefe.deleteMany({ where: { unidadId: ac.unidadId, usuarioId: ac.usuarioId } });
              await tx.unidadJefe.create({ data: { tenantId, unidadId: ac.unidadId, usuarioId: ac.usuarioId, rol: ac.rol } });
              if (ac.rol === "titular") await tx.unidad.update({ where: { id: ac.unidadId }, data: { jefeUsuarioId: ac.usuarioId } });
            }
          }
        });
        resultados.push({ filaExcel: f.filaExcel, etiqueta: f.etiqueta, estado: "aplicado", mensaje: null, cambios: f.cambios });
      } catch (e) {
        resultados.push({ filaExcel: f.filaExcel, etiqueta: f.etiqueta, estado: "error", mensaje: mensajeDe(e), cambios: f.cambios });
      }
    }
    const aplicadas = resultados.filter((r) => r.estado === "aplicado").length;
    const sin = await this.firmas.sinFirmante(tenantId);
    await this.auditar(req, "planilla_firmantes_aplicada", "flujo_firma", motivo, {
      archivo: a.nombre,
      sha256: a.sha256,
      bytes: a.buffer.length,
      resumen: analisis.resumen,
      aplicadas,
      conError: resultados.length - aplicadas,
      versiones,
      filas: resultados.map((r) => ({ fila: r.filaExcel, paso: r.etiqueta, estado: r.estado, cambios: r.cambios, mensaje: r.mensaje })),
      rechazadas: analisis.filas.filter((x) => x.estado === "error").map((x) => ({ fila: x.filaExcel, motivo: x.errores[0] ?? null })),
      pasosSinFirmanteDespues: sin.meta.total,
    });
    return { archivo: a.nombre, aplicadas, conError: resultados.length - aplicadas, resultados, versiones, sinFirmante: sin.meta.total };
  }

  /* --------------------------------------------------------- auditoría --- */

  private async auditar(req: any, accion: string, entidad: string, motivo: string, detalle: unknown) {
    await this.prisma
      .$executeRawUnsafe(
        `INSERT INTO audit_log (tenant_id, usuario_id, username, accion, entidad_tipo, diff, motivo, metadata)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::jsonb, $7, $8::jsonb)`,
        tenantDe(req),
        req?.user?.sub ?? null,
        req?.user?.username ?? null,
        accion,
        entidad,
        JSON.stringify(detalle),
        motivo,
        JSON.stringify({ origen: "planillas-admin", ruta: req?.route?.path ? `${req.method} ${req.route.path}` : null }),
      )
      .catch(() => undefined);
  }
}

function enviarXlsx(res: any, x: { nombre: string; buffer: Buffer }) {
  res.setHeader("Content-Type", XLSX);
  res.setHeader("Content-Disposition", `attachment; filename="${x.nombre}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(x.buffer);
}

@ApiTags("planillas-admin")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("planillas-admin/usuarios")
@RequierePermiso("admin.usuarios")
export class PlanillaUsuariosController {
  constructor(private readonly svc: PlanillasAdminService) {}

  @Get("descargar")
  @ApiOperation({ summary: "Planilla Excel de usuarios y roles, con las personas actuales (sin plantillas ni claves)" })
  async descargar(@Req() req: any, @Res() res: any) {
    enviarXlsx(res, await this.svc.descargarUsuarios(req));
  }

  @Post("vista-previa")
  @SinAlcanceDeEscritura()
  @UseInterceptors(SUBIDA)
  @ApiOperation({ summary: "Vista previa de la planilla de usuarios: qué hará cada fila y errores (no graba)" })
  vistaPrevia(@UploadedFile() archivo: any, @Req() req: any) {
    return this.svc.vistaPreviaUsuarios(archivo, req);
  }

  @Post("aplicar")
  @UseInterceptors(SUBIDA)
  @ApiOperation({ summary: "Aplica la planilla de usuarios (motivo obligatorio). Devuelve una vez el Excel con las claves temporales" })
  aplicar(@UploadedFile() archivo: any, @Body() body: any, @Req() req: any, @Res({ passthrough: true }) res: any) {
    res.setHeader("Cache-Control", "no-store");
    return this.svc.aplicarUsuarios(archivo, body?.motivo, req);
  }
}

@ApiTags("planillas-admin")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("planillas-admin/firmantes")
@RequierePermiso("admin.firmas", "admin.usuarios")
export class PlanillaFirmantesController {
  constructor(private readonly svc: PlanillasAdminService) {}

  @Get("descargar")
  @ApiOperation({ summary: "Planilla Excel de firmantes por proceso: un paso de la matriz vigente por fila" })
  async descargar(@Req() req: any, @Res() res: any) {
    enviarXlsx(res, await this.svc.descargarFirmantes(req));
  }

  @Post("vista-previa")
  @SinAlcanceDeEscritura()
  @UseInterceptors(SUBIDA)
  @ApiOperation({ summary: "Vista previa: quién recibe qué rol en qué unidad y qué pasos quedan sin firmante (no graba)" })
  vistaPrevia(@UploadedFile() archivo: any, @Req() req: any) {
    return this.svc.vistaPreviaFirmantes(archivo, req);
  }

  @Post("aplicar")
  @UseInterceptors(SUBIDA)
  @ApiOperation({ summary: "Aplica la planilla de firmantes (motivo obligatorio): roles, jefaturas y versión de la matriz si cambia un rol" })
  aplicar(@UploadedFile() archivo: any, @Body() body: any, @Req() req: any) {
    return this.svc.aplicarFirmantes(archivo, body?.motivo, req);
  }
}

@Module({
  imports: [RbacModule],
  controllers: [PlanillaUsuariosController, PlanillaFirmantesController],
  providers: [PlanillasAdminService],
})
export class PlanillasAdminModule {}
