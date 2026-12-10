import { All, Controller, GoneException, Module, UseGuards, Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { PrismaService } from "../common/prisma.service";
import { BaseCrudService } from "../common/base-crud.service";
import { BaseCrudController } from "../common/base-crud.controller";
import { PermisoGuard } from "../auth/permiso.guard";
import { RequierePermisoCrud } from "../auth/permisos.decorator";
import { PlantillaInformeController, PlantillaInformeService } from "./plantilla-informe.crud";

/* ===================== GRAN GRUPO (eje producto) ===================== */
@Injectable()
export class GranGrupoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, { model: "granGrupo", search: ["codigo", "nombre"], include: { grupos: true }, softDelete: false, orderBy: { codigo: "asc" } });
  }
}
const GranGrupoCreate = z.object({ codigo: z.string().min(1).max(10), nombre: z.string().min(1).max(120), activo: z.boolean().default(true) });
// Clasificación de producto: la leen todos los roles operativos (se usa para
// clasificar muestras) y solo la gestiona quien tiene `catalogo.gestionar`.
@ApiTags("gran-grupos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("gran-grupos")
@RequierePermisoCrud({
  ver: "muestra.ver",
  crear: "catalogo.gestionar",
  editar: "catalogo.gestionar",
  eliminar: "catalogo.gestionar",
})
export class GranGrupoController extends BaseCrudController {
  protected createSchema = GranGrupoCreate;
  protected updateSchema = GranGrupoCreate.partial();
  constructor(protected svc: GranGrupoService) { super(); }
}

/* ===================== GRUPO ===================== */
@Injectable()
export class GrupoService extends BaseCrudService {
  constructor(prisma: PrismaService) {
    super(prisma, { model: "grupo", search: ["nombre", "cgrupo"], include: { granGrupo: true }, softDelete: false, orderBy: { nombre: "asc" } });
  }
}
const GrupoCreate = z.object({ granGrupoId: z.string().uuid(), cgrupo: z.string().max(10).optional(), nombre: z.string().min(1).max(160), activo: z.boolean().default(true) });
@ApiTags("grupos") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("grupos")
@RequierePermisoCrud({
  ver: "muestra.ver",
  crear: "catalogo.gestionar",
  editar: "catalogo.gestionar",
  eliminar: "catalogo.gestionar",
})
export class GrupoController extends BaseCrudController {
  protected createSchema = GrupoCreate;
  protected updateSchema = GrupoCreate.partial();
  constructor(protected svc: GrupoService) { super(); }
}

/* ===================== PLANTILLAS DE INFORME ===================== */
// Desactivar en vez de borrar, filtro de inactivas y tipos protegidos: plantilla-informe.crud.ts.

/* ===================== CERTIFICADOS (ruta heredada, RETIRADA) ===================== */
/**
 * `/certificados` era un CRUD genérico de solo lectura sobre la tabla
 * `certificado` que NO filtraba por laboratorio: cualquier perfil con `ot.ver`
 * listaba y abría los informes de todo el instituto (auditoría de roles, C3).
 * Ninguna pantalla lo usa: «Informes y certificados» lee
 * `GET /informes/documentos` (acotado al alcance) y el Panel de indicadores
 * también. Se retira y responde 410 Gone con la ruta que lo sustituye.
 */
@ApiTags("certificados") @ApiBearerAuth() @UseGuards(AuthGuard("jwt"), PermisoGuard) @Controller("certificados")
export class CertificadoRetiradoController {
  @All()
  raiz(): never {
    throw retirada();
  }

  @All("*")
  resto(): never {
    throw retirada();
  }
}

function retirada() {
  return new GoneException({
    statusCode: 410,
    message:
      "Esta ruta se retiró. Los informes y certificados se consultan en GET /informes/documentos (y el circuito de cada uno en GET /informes/:id/circuito), acotados a su alcance por laboratorio.",
    sustituta: "/informes/documentos",
  });
}

@Module({
  controllers: [GranGrupoController, GrupoController, PlantillaInformeController, CertificadoRetiradoController],
  providers: [GranGrupoService, GrupoService, PlantillaInformeService],
})
export class CatalogoModule {}
