/**
 * Pentest SAST-09 · integridad de las firmas manuscritas.
 * Cada persona gestiona solo SU firma; la de otra exige admin.usuarios o
 * admin.firmas (todas) o admin.firmas.departamento (su rama). El titular de una
 * firma no se cambia nunca (no hay POST ni PATCH en /firmas).
 */
import { ForbiddenException } from "@nestjs/common";
import { FirmasGestionService, modoGestionFirmas } from "./firmas-gestion";
import { FirmaController } from "./rbac.module";
import { FirmasImagenController } from "./firmas-imagen.controller";

const ANALISTA = { sub: "ana", roles: ["ANALISTA"], permisos: ["firma.registrar"] };
const ADMIN = { sub: "adm", roles: ["ADMIN"], permisos: ["admin.usuarios"] };
const CALIDAD = { sub: "cal", roles: ["CALIDAD"], permisos: ["admin.firmas", "firma.registrar"] };
const JEFE = { sub: "jefe", roles: ["JEFE_DEPTO"], permisos: ["admin.firmas.departamento", "firma.registrar"] };

function servicio(asignaciones: Record<string, (string | null)[]>, rama = new Set(["DQO", "LQC"])) {
  const prisma: any = {
    usuarioRol: {
      findMany: jest.fn(async ({ where }: any) => {
        if (where.usuarioId) return (asignaciones[where.usuarioId] ?? []).map((u) => ({ unidadId: u }));
        const ids = Object.entries(asignaciones)
          .filter(([, us]) => us.some((u) => u && where.unidadId.in.includes(u)))
          .map(([id]) => ({ usuarioId: id }));
        return ids;
      }),
    },
  };
  const deleg: any = {
    firmas: jest.fn(async (req: any) =>
      req.user.permisos.includes("admin.firmas.departamento")
        ? { modo: "departamento", actorId: req.user.sub, unidades: rama }
        : { modo: "total", actorId: req.user.sub },
    ),
    auditar: jest.fn(async () => undefined),
  };
  return { svc: new FirmasGestionService(prisma, deleg), prisma, deleg };
}

describe("SAST-09 · modo de gestión de firmas", () => {
  it("firma.registrar solo da la propia", () => expect(modoGestionFirmas(ANALISTA)).toBe("propia"));
  it("admin.usuarios y admin.firmas gestionan todas", () => {
    expect(modoGestionFirmas(ADMIN)).toBe("total");
    expect(modoGestionFirmas(CALIDAD)).toBe("total");
    expect(modoGestionFirmas({ roles: ["SUPERADMIN"], permisos: [] })).toBe("total");
  });
  it("admin.firmas.departamento gestiona su rama", () => expect(modoGestionFirmas(JEFE)).toBe("departamento"));
  it("sin usuario: solo la propia (nada)", () => expect(modoGestionFirmas(undefined)).toBe("propia"));
});

describe("SAST-09 · FirmasGestionService.exigirGestion", () => {
  const asign = { director: ["DIR"], quimico: ["LQC"], otro: ["LMB"] };

  it("un analista NO puede tocar la firma del Director", async () => {
    const { svc } = servicio(asign);
    await expect(svc.exigirGestion({ user: ANALISTA }, "director")).rejects.toBeInstanceOf(ForbiddenException);
  });
  it("cada persona gestiona la suya", async () => {
    const { svc } = servicio(asign);
    await expect(svc.exigirGestion({ user: ANALISTA }, "ana")).resolves.toBeUndefined();
  });
  it("Administración (admin.usuarios / admin.firmas) gestiona cualquiera", async () => {
    const { svc } = servicio(asign);
    await expect(svc.exigirGestion({ user: ADMIN }, "director")).resolves.toBeUndefined();
    await expect(svc.exigirGestion({ user: CALIDAD }, "director")).resolves.toBeUndefined();
  });
  it("el jefe de departamento: su rama sí, fuera de ella no", async () => {
    const { svc } = servicio(asign);
    await expect(svc.exigirGestion({ user: JEFE }, "quimico")).resolves.toBeUndefined();
    await expect(svc.exigirGestion({ user: JEFE }, "otro")).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.exigirGestion({ user: JEFE }, "director")).rejects.toBeInstanceOf(ForbiddenException);
  });
  it("gestionables: propia, rama + propia, o todas", async () => {
    const { svc } = servicio(asign);
    expect([...((await svc.gestionables({ user: ANALISTA })) ?? [])]).toEqual(["ana"]);
    expect([...((await svc.gestionables({ user: JEFE })) ?? [])].sort()).toEqual(["jefe", "quimico"]);
    expect(await svc.gestionables({ user: ADMIN })).toBeNull();
  });
});

describe("SAST-09 · /firmas sin CRUD genérico", () => {
  it("no expone POST ni PATCH (no se puede reasignar el titular)", () => {
    const proto: any = FirmaController.prototype;
    expect(proto.crear).toBeUndefined();
    expect(proto.actualizar).toBeUndefined();
  });

  it("DELETE de la firma ajena por un analista: 403 y la imagen sigue", async () => {
    const { svc } = servicio({ director: ["DIR"] });
    const prisma: any = {
      firma: {
        findUnique: jest.fn(async () => ({ id: "f1", usuarioId: "director", imagenData: "x", hashSha256: "h" })),
        update: jest.fn(),
      },
    };
    const ctrl = new FirmaController(prisma, svc);
    await expect(ctrl.eliminar("f1", { user: ANALISTA })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.firma.update).not.toHaveBeenCalled();
  });

  it("DELETE de la propia: retira la imagen (borrado lógico) y deja bitácora", async () => {
    const { svc, deleg } = servicio({});
    const prisma: any = {
      firma: {
        findUnique: jest.fn(async () => ({ id: "f2", usuarioId: "ana", imagenData: "x", hashSha256: "h" })),
        update: jest.fn(async ({ data }: any) => ({ id: "f2", usuarioId: "ana", ...data })),
      },
    };
    const r: any = await new FirmaController(prisma, svc).eliminar("f2", { user: ANALISTA });
    expect(prisma.firma.update).toHaveBeenCalledWith({ where: { id: "f2" }, data: { imagenData: null, imagenMime: null, hashSha256: null } });
    expect(r.tieneImagen).toBe(false);
    expect(deleg.auditar).toHaveBeenCalled();
  });

  it("PUT /mi-firma/usuario/:id de un jefe sobre alguien fuera de su rama: 403 sin escribir", async () => {
    const { svc } = servicio({ director: ["DIR"] });
    const prisma: any = {
      usuario: { findFirst: jest.fn(async () => ({ id: "director", estado: "activo" })) },
      firma: { upsert: jest.fn() },
    };
    const ctrl = new FirmasImagenController(prisma, svc);
    await expect(ctrl.registrarDeUsuario("director", { imagen: "data:image/png;base64,AAAA" }, { user: JEFE })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.firma.upsert).not.toHaveBeenCalled();
  });
});
