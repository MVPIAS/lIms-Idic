/**
 * Pentest SAST-05 · la lista blanca de entidades y columnas de la exportación de
 * reportes solo acepta claves propias, nunca las heredadas del prototipo.
 */
import { ENTIDADES, entidadDef, esColumna } from "./reportes.module";

describe("SAST-05 · lista blanca de reportes con Object.hasOwn", () => {
  it("entidades heredadas del prototipo no existen", () => {
    for (const k of ["constructor", "toString", "__proto__", "hasOwnProperty", undefined, null]) {
      expect(entidadDef(k)).toBeUndefined();
    }
  });

  it("columnas heredadas del prototipo no son columnas", () => {
    const [clave] = Object.keys(ENTIDADES);
    const def = entidadDef(clave)!;
    expect(def).toBeDefined();
    const [col] = Object.keys(def.columnas);
    expect(esColumna(def, col)).toBe(true);
    for (const c of ["toString", "constructor", "valueOf", "__proto__"]) expect(esColumna(def, c)).toBe(false);
  });
});
