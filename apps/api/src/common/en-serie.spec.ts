import { clavesEnSerie, enSerie } from "./en-serie";

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("enSerie", () => {
  it("dos tareas con la misma clave no se solapan (doble clic al emitir)", async () => {
    const traza: string[] = [];
    const tarea = (n: string) => async () => {
      traza.push(`inicio ${n}`);
      await espera(20);
      traza.push(`fin ${n}`);
      return n;
    };
    const r = await Promise.all([enSerie("ot-1", tarea("a")), enSerie("ot-1", tarea("b"))]);
    expect(r).toEqual(["a", "b"]);
    expect(traza).toEqual(["inicio a", "fin a", "inicio b", "fin b"]);
    expect(clavesEnSerie()).toBe(0);
  });

  it("claves distintas corren a la vez", async () => {
    const traza: string[] = [];
    const tarea = (n: string) => async () => {
      traza.push(`inicio ${n}`);
      await espera(20);
      traza.push(`fin ${n}`);
    };
    await Promise.all([enSerie("ot-1", tarea("a")), enSerie("ot-2", tarea("b"))]);
    expect(traza.slice(0, 2).sort()).toEqual(["inicio a", "inicio b"]);
  });

  it("si una tarea falla, la siguiente igual corre y el error llega a quien la pidió", async () => {
    const falla = enSerie("ot-3", async () => {
      throw new Error("no se pudo");
    });
    const sigue = enSerie("ot-3", async () => "ok");
    await expect(falla).rejects.toThrow("no se pudo");
    await expect(sigue).resolves.toBe("ok");
    expect(clavesEnSerie()).toBe(0);
  });
});
