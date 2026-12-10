/**
 * Plantillas de correo con versiones y aprobación · tabla
 * `correo_plantilla_version` (align_plantillas_fijas_1012.sql).
 *
 * Mismo ciclo que las plantillas de documentos (plantilla-render/plantilla-versiones.ts):
 *  · Editar el asunto o el cuerpo escribe en el BORRADOR (uno por plantilla),
 *    copia de la vigente; la VIGENTE no cambia hasta que se aprueba.
 *  · Aprobar (plantilla.aprobar) deja el borrador VIGENTE y la anterior
 *    RETIRADA; quien redactó o modificó el borrador no lo aprueba. Hace falta
 *    un motivo.
 *  · Volver a una versión anterior = nuevo borrador copia de aquella.
 *  · Redactar, descartar y volver: plantilla.gestionar.
 *  · Las columnas asunto/cuerpo de `correo_plantilla` son el ESPEJO de la
 *    vigente (al aprobar se copian): el envío sigue leyéndolas y cada correo
 *    enviado guarda la versión vigente con que salió (disparador en la BD).
 */
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermiso } from "../auth/permisos.decorator";
import { diffLineas, motivoNoAprobable, motivoNoEditable } from "../plantilla-render/plantilla-versiones";
import { componerCorreo, etapaCorreo, variablesNoAdmitidas } from "./correo-plantillas";

export const BorradorCorreoBody = z
  .object({
    asunto: z.string().trim().min(3).max(300).optional(),
    cuerpo: z.string().trim().min(10, "El cuerpo es muy corto.").max(20_000).optional(),
    motivo: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();
const AprobarCorreoBody = z.object({ motivo: z.string().trim().max(1000).optional() }).strict();

/** Valores PRUEBA de las variables de cada etapa, para la vista previa. */
export const EJEMPLO_VARIABLES_CORREO: Record<string, string> = {
  cliente: "Cliente PRUEBA S.A.",
  codigo: "OT-PRUEBA-0001",
  total: "$ 119.000",
  validez: "30",
  fecha: "10-12-2026",
  fecha_compromiso: "20-12-2026",
  laboratorio: "Laboratorio PRUEBA",
  cantidad: "2",
  muestras: "M-PRUEBA-1, M-PRUEBA-2",
  documento: "CERT-PRUEBA-0001",
  veredicto: "Cumple",
  titulo: "Aviso PRUEBA",
  mensaje: "Texto del aviso PRUEBA.",
  tipo: "prueba",
};

/** Errores del asunto y cuerpo de un correo para su etapa (vacío = se puede guardar o aprobar). */
export function erroresCorreo(etapa: string, asunto: string, cuerpo: string): string[] {
  const e = etapaCorreo(etapa);
  if (!e) return [`Etapa desconocida: ${etapa}.`];
  const errores: string[] = [];
  const malas = variablesNoAdmitidas(`${asunto} ${cuerpo}`, etapa);
  if (malas.length)
    errores.push(
      `Marcadores que la etapa «${e.nombre}» no conoce: ${malas.map((m) => `{{${m}}}`).join(", ")}. Disponibles: ${e.variables.map((v) => `{{${v}}}`).join(", ")}.`,
    );
  if (/<script|javascript:|\son\w+\s*=/i.test(cuerpo)) errores.push("El cuerpo no puede llevar scripts ni atributos de eventos.");
  // Marcas: cada «{{» con su «}}» y dentro solo un nombre (los correos no tienen condiciones ni bloques).
  const texto = `${asunto} ${cuerpo}`;
  const marcas = [...texto.matchAll(/\{\{([^{}]*)\}\}/g)];
  if ((texto.match(/\{\{/g) ?? []).length !== marcas.length || (texto.match(/\}\}/g) ?? []).length !== marcas.length)
    errores.push("Hay una marca «{{» sin su cierre «}}» (o con llaves de más).");
  for (const m of marcas)
    if (!/^\s*[a-zA-Z0-9_]+\s*$/.test(m[1]))
      errores.push(/^\s*[#/]/.test(m[1]) ? `Los correos no admiten condiciones: quite «{{${m[1]}}}».` : `La marca «{{${m[1]}}}» está mal escrita.`);
  if (!asunto.trim() || asunto.trim().length < 3) errores.push("El asunto es muy corto.");
  if (!cuerpo.trim() || cuerpo.trim().length < 10) errores.push("El cuerpo es muy corto.");
  return [...new Set(errores)];
}

const SELECT_VERSION = `
  SELECT v.id, v.correo_plantilla_id AS "plantillaId", v.tenant_id AS "tenantId", v.numero, v.estado, v.asunto, v.cuerpo,
         v.motivo, v.origen, v.creado_por AS "creadoPor", v.editores, v.creado_en AS "creadoEn",
         v.actualizado_en AS "actualizadoEn", v.aprobado_en AS "aprobadoEn", v.retirado_en AS "retiradoEn",
         v.basada_en_id AS "basadaEnId",
         uc.nombre_completo AS "creadoPorNombre", ua.nombre_completo AS "actualizadoPorNombre", ap.nombre_completo AS "aprobadoPorNombre",
         (SELECT b.numero FROM correo_plantilla_version b WHERE b.id = v.basada_en_id) AS "basadaEnNumero",
         (SELECT count(*) FROM correo_enviado ce WHERE ce.plantilla_version_id = v.id)::int AS enviados
    FROM correo_plantilla_version v
    LEFT JOIN usuario uc ON uc.id = v.creado_por
    LEFT JOIN usuario ua ON ua.id = v.actualizado_por
    LEFT JOIN usuario ap ON ap.id = v.aprobado_por`;

export interface FilaVersionCorreo {
  id: string;
  plantillaId: string;
  tenantId: string;
  numero: number;
  estado: string;
  asunto: string;
  cuerpo: string;
  motivo: string | null;
  creadoPor: string | null;
  editores: string[] | null;
}

@Injectable()
export class CorreoVersionesService {
  constructor(private readonly prisma: PrismaService) {}

  async plantilla(id: string, tenantId: string) {
    const [p] = await this.prisma.$queryRawUnsafe<{ id: string; clave: string; etapa: string; nombre: string; asunto: string; cuerpo: string; destino: string; activa: boolean }[]>(
      `SELECT id, clave, etapa, nombre, asunto, cuerpo, destino, activa FROM correo_plantilla WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      id,
      tenantId,
    );
    if (!p) throw new NotFoundException("Plantilla de correo no encontrada.");
    return p;
  }

  async version(vid: string, tenantId: string): Promise<FilaVersionCorreo & Record<string, unknown>> {
    const [f] = await this.prisma.$queryRawUnsafe<any[]>(`${SELECT_VERSION} WHERE v.id = $1::uuid AND v.tenant_id = $2::uuid`, vid, tenantId);
    if (!f) throw new NotFoundException("Versión no encontrada.");
    return f;
  }

  async historial(id: string, tenantId: string) {
    const plantilla = await this.plantilla(id, tenantId);
    const versiones = await this.prisma.$queryRawUnsafe<any[]>(`${SELECT_VERSION} WHERE v.correo_plantilla_id = $1::uuid ORDER BY v.numero DESC`, id);
    return {
      plantilla: { ...plantilla, etapaNombre: etapaCorreo(plantilla.etapa)?.nombre ?? plantilla.etapa, variables: etapaCorreo(plantilla.etapa)?.variables ?? [] },
      vigente: versiones.find((v) => v.estado === "VIGENTE") ?? null,
      borrador: versiones.find((v) => v.estado === "BORRADOR") ?? null,
      versiones,
    };
  }

  private async borradorDe(id: string, db: any = this.prisma): Promise<FilaVersionCorreo | null> {
    const f = (await db.$queryRawUnsafe(`${SELECT_VERSION} WHERE v.correo_plantilla_id = $1::uuid AND v.estado = 'BORRADOR'`, id)) as FilaVersionCorreo[];
    return f[0] ?? null;
  }

  /** Nueva versión BORRADOR con el contenido dado. */
  private async nuevaVersion(
    db: any,
    p: { tenantId: string; plantillaId: string; asunto: string; cuerpo: string; motivo: string | null; origen: string; basadaEnId: string | null; usuarioId: string | null },
  ): Promise<string> {
    const f = (await db.$queryRawUnsafe(
      `INSERT INTO correo_plantilla_version
         (tenant_id, correo_plantilla_id, numero, asunto, cuerpo, estado, motivo, origen, basada_en_id, creado_por, editores)
       VALUES ($1::uuid, $2::uuid,
               (SELECT COALESCE(MAX(numero), 0) + 1 FROM correo_plantilla_version WHERE correo_plantilla_id = $2::uuid),
               $3, $4, 'BORRADOR', $5, $6, $7::uuid, $8::uuid,
               CASE WHEN $8::uuid IS NULL THEN '{}'::uuid[] ELSE ARRAY[$8::uuid] END)
       RETURNING id`,
      p.tenantId,
      p.plantillaId,
      p.asunto,
      p.cuerpo,
      p.motivo,
      p.origen,
      p.basadaEnId,
      p.usuarioId,
    )) as { id: string }[];
    return f[0].id;
  }

  /** Escribe en el BORRADOR (lo crea copiando la vigente). La vigente no cambia. */
  async guardarBorrador(id: string, tenantId: string, usuarioId: string | null, body: unknown) {
    const p = await this.plantilla(id, tenantId);
    const d = BorradorCorreoBody.parse(body ?? {});
    const vid = await this.prisma.$transaction(async (tx) => {
      let b = await this.borradorDe(id, tx);
      if (!b) {
        const [vig] = (await tx.$queryRawUnsafe(
          `SELECT id, asunto, cuerpo FROM correo_plantilla_version WHERE correo_plantilla_id = $1::uuid AND estado = 'VIGENTE'`,
          id,
        )) as { id: string; asunto: string; cuerpo: string }[];
        const nuevo = await this.nuevaVersion(tx, {
          tenantId,
          plantillaId: id,
          asunto: vig?.asunto ?? p.asunto,
          cuerpo: vig?.cuerpo ?? p.cuerpo,
          motivo: null,
          origen: "pantalla",
          basadaEnId: vig?.id ?? null,
          usuarioId,
        });
        b = { id: nuevo, asunto: vig?.asunto ?? p.asunto, cuerpo: vig?.cuerpo ?? p.cuerpo } as FilaVersionCorreo;
      }
      const errores = erroresCorreo(p.etapa, d.asunto ?? b.asunto, d.cuerpo ?? b.cuerpo);
      if (errores.length) throw new BadRequestException(errores.join(" "));
      await tx.$executeRawUnsafe(
        `UPDATE correo_plantilla_version SET
           asunto = COALESCE($2, asunto), cuerpo = COALESCE($3, cuerpo),
           motivo = CASE WHEN $4::boolean THEN $5::text ELSE motivo END,
           actualizado_por = $6::uuid, actualizado_en = now(),
           editores = CASE WHEN $6::uuid IS NULL OR $6::uuid = ANY(editores) THEN editores ELSE array_append(editores, $6::uuid) END
         WHERE id = $1::uuid AND estado = 'BORRADOR'`,
        b.id,
        d.asunto ?? null,
        d.cuerpo ?? null,
        d.motivo !== undefined,
        d.motivo ?? null,
        usuarioId,
      );
      return b.id;
    });
    return this.version(vid, tenantId);
  }

  async descartar(vid: string, tenantId: string) {
    const v = await this.version(vid, tenantId);
    const m = motivoNoEditable(v);
    if (m) throw new ConflictException(m);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`UPDATE correo_plantilla_version SET basada_en_id = NULL WHERE basada_en_id = $1::uuid`, vid);
      await tx.$executeRawUnsafe(`DELETE FROM correo_plantilla_version WHERE id = $1::uuid AND estado = 'BORRADOR'`, vid);
    });
    return { descartado: true, numero: v.numero };
  }

  /** Aprueba el borrador: VIGENTE; la anterior, RETIRADA; espejo en correo_plantilla. */
  async aprobar(vid: string, tenantId: string, usuarioId: string | null, body: unknown) {
    const d = AprobarCorreoBody.parse(body ?? {});
    await this.prisma.$transaction(async (tx) => {
      const [v] = (await tx.$queryRawUnsafe(
        `SELECT v.id, v.correo_plantilla_id AS "plantillaId", v.estado, v.creado_por AS "creadoPor", v.editores, v.motivo, v.asunto, v.cuerpo, p.etapa
           FROM correo_plantilla_version v JOIN correo_plantilla p ON p.id = v.correo_plantilla_id
          WHERE v.id = $1::uuid AND v.tenant_id = $2::uuid FOR UPDATE OF v`,
        vid,
        tenantId,
      )) as any[];
      if (!v) throw new NotFoundException("Versión no encontrada.");
      const no = motivoNoAprobable(v, usuarioId);
      if (no) throw no.codigo === 403 ? new ForbiddenException(no.mensaje) : new ConflictException(no.mensaje);
      const motivo = d.motivo || v.motivo;
      if (!motivo || !String(motivo).trim()) throw new BadRequestException("Indique el motivo del cambio antes de aprobar.");
      const errores = erroresCorreo(v.etapa, v.asunto, v.cuerpo);
      if (errores.length) throw new BadRequestException(`El correo tiene errores y no se puede aprobar: ${errores.join(" ")}`);
      // Render de prueba con los valores PRUEBA de la vista previa.
      try {
        componerCorreo({ asunto: v.asunto, cuerpo: v.cuerpo, destino: etapaCorreo(v.etapa)?.destino ?? "cliente" }, EJEMPLO_VARIABLES_CORREO);
      } catch (e: any) {
        throw new BadRequestException(`El correo no se pudo componer con datos de prueba y no se puede aprobar: ${String(e?.message ?? e)}`);
      }
      await tx.$executeRawUnsafe(
        `UPDATE correo_plantilla_version SET estado = 'RETIRADA', retirado_en = now() WHERE correo_plantilla_id = $1::uuid AND estado = 'VIGENTE'`,
        v.plantillaId,
      );
      await tx.$executeRawUnsafe(
        `UPDATE correo_plantilla_version SET estado = 'VIGENTE', aprobado_por = $2::uuid, aprobado_en = now(), motivo = $3 WHERE id = $1::uuid`,
        vid,
        usuarioId,
        motivo,
      );
      await tx.$executeRawUnsafe(
        `UPDATE correo_plantilla SET asunto = $2, cuerpo = $3, actualizado_por = $4::uuid, actualizado_en = now() WHERE id = $1::uuid`,
        v.plantillaId,
        v.asunto,
        v.cuerpo,
        usuarioId,
      );
    });
    return this.version(vid, tenantId);
  }

  async restaurar(vid: string, tenantId: string, usuarioId: string | null) {
    const v = await this.version(vid, tenantId);
    if (v.estado === "BORRADOR") throw new ConflictException("Esta versión ya es el borrador.");
    if (await this.borradorDe(v.plantillaId))
      throw new ConflictException("La plantilla ya tiene un borrador: apruébelo o descártelo antes de volver a otra versión.");
    const id = await this.nuevaVersion(this.prisma, {
      tenantId,
      plantillaId: v.plantillaId,
      asunto: v.asunto,
      cuerpo: v.cuerpo,
      motivo: `Vuelta a la versión ${v.numero}.`,
      origen: "restaurada",
      basadaEnId: v.id,
      usuarioId,
    });
    return this.version(id, tenantId);
  }

  async comparar(a: string, b: string, tenantId: string) {
    const [va, vb] = await Promise.all([this.version(a, tenantId), this.version(b, tenantId)]);
    if (va.plantillaId !== vb.plantillaId) throw new BadRequestException("Las versiones son de plantillas distintas.");
    return {
      a: { id: va.id, numero: va.numero, estado: va.estado },
      b: { id: vb.id, numero: vb.numero, estado: vb.estado },
      asunto: diffLineas(va.asunto, vb.asunto),
      cuerpo: diffLineas(va.cuerpo, vb.cuerpo),
    };
  }

  /** Vista previa con valores PRUEBA: asunto y HTML tal como saldrían (con la firma institucional). */
  async previa(vid: string, tenantId: string) {
    const v = await this.version(vid, tenantId);
    const [p] = await this.prisma.$queryRawUnsafe<{ etapa: string; destino: string }[]>(`SELECT etapa, destino FROM correo_plantilla WHERE id = $1::uuid`, v.plantillaId);
    const vars = Object.fromEntries((etapaCorreo(p.etapa)?.variables ?? []).map((k) => [k, EJEMPLO_VARIABLES_CORREO[k] ?? `${k} PRUEBA`]));
    const r = componerCorreo({ asunto: v.asunto, cuerpo: v.cuerpo, destino: p.destino }, vars);
    return { ...r, avisos: erroresCorreo(p.etapa, v.asunto, v.cuerpo), valores: vars };
  }

}

function tenantDe(req: any): string {
  return req.user.tenantId;
}
function usuarioDe(req: any): string | null {
  return req?.user?.sub ?? null;
}

@ApiTags("mensajería")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"), PermisoGuard)
@Controller("mensajeria/plantillas")
export class CorreoVersionesController {
  constructor(private readonly svc: CorreoVersionesService) {}

  @Get(":id/versiones")
  @RequierePermiso("plantilla.ver")
  historial(@Param("id", ParseUUIDPipe) id: string, @Req() req: any) {
    return this.svc.historial(id, tenantDe(req));
  }

  @Post(":id/borrador")
  @RequierePermiso("plantilla.gestionar")
  borrador(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.guardarBorrador(id, tenantDe(req), usuarioDe(req), body);
  }

  @Get("versiones/:vid")
  @RequierePermiso("plantilla.ver")
  version(@Param("vid", ParseUUIDPipe) vid: string, @Req() req: any) {
    return this.svc.version(vid, tenantDe(req));
  }

  @Get("versiones/:vid/comparar/:otra")
  @RequierePermiso("plantilla.ver")
  comparar(@Param("vid", ParseUUIDPipe) vid: string, @Param("otra", ParseUUIDPipe) otra: string, @Req() req: any) {
    return this.svc.comparar(otra, vid, tenantDe(req));
  }

  @Get("versiones/:vid/previsualizar")
  @RequierePermiso("plantilla.ver")
  previa(@Param("vid", ParseUUIDPipe) vid: string, @Req() req: any) {
    return this.svc.previa(vid, tenantDe(req));
  }

  @Delete("versiones/:vid")
  @RequierePermiso("plantilla.gestionar")
  descartar(@Param("vid", ParseUUIDPipe) vid: string, @Req() req: any) {
    return this.svc.descartar(vid, tenantDe(req));
  }

  @Post("versiones/:vid/aprobar")
  @RequierePermiso("plantilla.aprobar")
  aprobar(@Param("vid", ParseUUIDPipe) vid: string, @Body() body: unknown, @Req() req: any) {
    return this.svc.aprobar(vid, tenantDe(req), usuarioDe(req), body);
  }

  @Post("versiones/:vid/restaurar")
  @RequierePermiso("plantilla.gestionar")
  restaurar(@Param("vid", ParseUUIDPipe) vid: string, @Req() req: any) {
    return this.svc.restaurar(vid, tenantDe(req), usuarioDe(req));
  }
}
