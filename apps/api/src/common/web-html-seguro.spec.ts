/**
 * Pentest SAST-21 · en la web, todo HTML pintado con dangerouslySetInnerHTML
 * pasa por htmlSeguro (DOMPurify). Prueba estática sobre el código de apps/web:
 * falla si alguien añade un sumidero sin sanear.
 */
import * as fs from "fs";
import * as path from "path";

const WEB = path.join(__dirname, "..", "..", "..", "web");

function archivos(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".next") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) archivos(p, out);
    else if (/\.(tsx|ts)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("SAST-21 · HTML saneado con DOMPurify en la web", () => {
  const fuentes = ["app", "components", "lib"].flatMap((d) => archivos(path.join(WEB, d)));

  it("cada dangerouslySetInnerHTML usa htmlSeguro(...)", () => {
    const malos: string[] = [];
    for (const f of fuentes) {
      fs.readFileSync(f, "utf8").split("\n").forEach((l, i) => {
        if (l.includes("dangerouslySetInnerHTML={") && !/__html:\s*htmlSeguro\(/.test(l)) malos.push(`${path.relative(WEB, f)}:${i + 1}`);
      });
    }
    expect(malos).toEqual([]);
  });

  it("la bandeja y las plantillas de mensajería sanean el cuerpo", () => {
    const bandeja = fs.readFileSync(path.join(WEB, "app", "(app)", "mensajeria", "bandeja", "page.tsx"), "utf8");
    expect(bandeja).toContain("htmlSeguro(abierto.cuerpo)");
    expect(bandeja).toContain("htmlSeguro(h.cuerpo)");
    const plantillas = fs.readFileSync(path.join(WEB, "app", "(app)", "mensajeria", "plantillas", "page.tsx"), "utf8");
    expect(plantillas).toContain("htmlSeguro(vistaPrevia(edit.cuerpo))");
  });

  it("htmlSeguro usa DOMPurify", () => {
    const lib = fs.readFileSync(path.join(WEB, "lib", "html-seguro.ts"), "utf8");
    expect(lib).toMatch(/import DOMPurify from "dompurify"/);
    expect(lib).toContain("DOMPurify.sanitize(");
  });
});
