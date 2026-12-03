import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { createServer } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { DirectorioService, leerConfigDirectorio } from "./directorio";
import {
  BASE_PRUEBA,
  CLAVE_PRUEBA,
  G_ADMIN_PRUEBA,
  G_USUARIOS_PRUEBA,
  SERVICIO_PRUEBA,
  iniciarDirectorioPrueba,
  type DirectorioPrueba,
} from "../../test/servidor-directorio-prueba";

/**
 * DirectorioService contra un servidor LDAP real (ldapjs) en el mismo proceso:
 * protocolo, filtros, grupos anidados, conmutación y LDAPS con certificado raíz.
 */
jest.setTimeout(30_000);

function servicio(env: Record<string, string>) {
  const s = new DirectorioService();
  const cfg = leerConfigDirectorio({
    LDAP_ENABLED: "true",
    LDAP_BIND_DN: SERVICIO_PRUEBA.dn,
    LDAP_BIND_CREDENTIALS: SERVICIO_PRUEBA.clave,
    LDAP_SEARCH_BASE: BASE_PRUEBA,
    LDAP_GROUP_DN: G_USUARIOS_PRUEBA,
    LDAP_ADMIN_GROUP_DN: G_ADMIN_PRUEBA,
    LDAP_TIMEOUT_MS: "3000",
    ...env,
  });
  s.leerConfig = () => cfg;
  return s;
}

/** Un puerto local en el que no escucha nadie (controlador «apagado»). */
async function puertoCerrado(): Promise<number> {
  return new Promise((ok) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const p = (srv.address() as any).port as number;
      srv.close(() => ok(p));
    });
  });
}

describe("Directorio de prueba en proceso · ldap://", () => {
  let d: DirectorioPrueba;
  beforeAll(async () => {
    d = await iniciarDirectorioPrueba();
  });
  afterAll(async () => {
    await d.cerrar();
  });

  it("valida a un miembro del grupo y trae sus datos", async () => {
    const r = await servicio({ LDAP_URL: d.url }).autenticar("ana.prueba", CLAVE_PRUEBA);
    expect(r).toMatchObject({
      ok: true,
      esAdmin: false,
      persona: { usuario: "ana.prueba", nombre: "Ana Soto PRUEBA", email: "ana.prueba@prueba.local", cargo: "Analista PRUEBA", departamento: "Química PRUEBA" },
    });
  });

  it("acepta pertenencia por grupo anidado y arma el nombre con givenName + sn", async () => {
    const r = await servicio({ LDAP_URL: d.url }).autenticar("PRUEBA\\anidado.prueba", CLAVE_PRUEBA);
    expect(r).toMatchObject({ ok: true, persona: { nombre: "Pedro Anidado PRUEBA" } });
  });

  it("rechaza contraseña errónea, cuenta fuera del grupo y cuenta deshabilitada", async () => {
    const s = servicio({ LDAP_URL: d.url });
    expect(await s.autenticar("ana.prueba", "otra")).toMatchObject({ ok: false, motivo: "clave" });
    expect(await s.autenticar("externo.prueba", CLAVE_PRUEBA)).toMatchObject({ ok: false, motivo: "sin-grupo" });
    expect(await s.autenticar("baja.prueba", CLAVE_PRUEBA)).toMatchObject({ ok: false, motivo: "deshabilitada" });
    expect(await s.autenticar("nadie.prueba", CLAVE_PRUEBA)).toMatchObject({ ok: false, motivo: "no-encontrado" });
  });

  it("marca al grupo de administradores", async () => {
    expect(await servicio({ LDAP_URL: d.url }).autenticar("admin.prueba", CLAVE_PRUEBA)).toMatchObject({ ok: true, esAdmin: true });
  });

  it("acepta el filtro del anexo B (grupo dentro de LDAP_SEARCH_FILTER)", async () => {
    const s = servicio({
      LDAP_URL: d.url,
      LDAP_GROUP_DN: "",
      LDAP_SEARCH_FILTER: `(&(sAMAccountName={{username}})(memberOf:1.2.840.113556.1.4.1941:=${G_USUARIOS_PRUEBA}))`,
    });
    expect(await s.autenticar("anidado.prueba", CLAVE_PRUEBA)).toMatchObject({ ok: true });
    // Fuera del grupo la cuenta «no aparece»: el mensaje es el neutro.
    expect(await s.autenticar("externo.prueba", CLAVE_PRUEBA)).toMatchObject({ ok: false, motivo: "no-encontrado" });
  });

  it("ingresa con userPrincipalName si se configura", async () => {
    const s = servicio({ LDAP_URL: d.url, LDAP_USER_ATTRIBUTE: "userPrincipalName" });
    expect(await s.autenticar("ana.prueba@prueba.local", CLAVE_PRUEBA)).toMatchObject({ ok: true, persona: { usuario: "ana.prueba@prueba.local" } });
  });

  it("conmuta al segundo controlador si el primero no responde", async () => {
    const caido = `ldap://127.0.0.1:${await puertoCerrado()}`;
    const r = await servicio({ LDAP_URL: `${caido}, ${d.url}` }).autenticar("ana.prueba", CLAVE_PRUEBA);
    expect(r).toMatchObject({ ok: true, servidor: d.url });
  });

  it("sin ningún controlador → no-disponible", async () => {
    const caido = `ldap://127.0.0.1:${await puertoCerrado()}`;
    expect(await servicio({ LDAP_URL: caido }).autenticar("ana.prueba", CLAVE_PRUEBA)).toMatchObject({ ok: false, motivo: "no-disponible" });
  });
});

/** LDAPS con una entidad certificadora de PRUEBA generada al vuelo (si hay openssl). */
function generarCertificados(): { dir: string; ca: string; cert: string; key: string } | null {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
  } catch {
    return null;
  }
  const dir = mkdtempSync(join(tmpdir(), "ldaps-prueba-"));
  const f = (n: string) => join(dir, n);
  const run = (args: string[]) => execFileSync("openssl", args, { stdio: "ignore" });
  run(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", f("ca.key"), "-out", f("ca.crt"), "-days", "2", "-subj", "/CN=CA PRUEBA LIMS"]);
  run(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", f("srv.key"), "-out", f("srv.csr"), "-subj", "/CN=localhost"]);
  writeFileSync(f("ext.cnf"), "subjectAltName=DNS:localhost,IP:127.0.0.1\n");
  run(["x509", "-req", "-in", f("srv.csr"), "-CA", f("ca.crt"), "-CAkey", f("ca.key"), "-CAcreateserial", "-out", f("srv.crt"), "-days", "2", "-extfile", f("ext.cnf")]);
  return { dir, ca: f("ca.crt"), cert: readFileSync(f("srv.crt"), "utf8"), key: readFileSync(f("srv.key"), "utf8") };
}

const certs = generarCertificados();
(certs ? describe : describe.skip)("Directorio de prueba en proceso · ldaps:// con certificado raíz", () => {
  let d: DirectorioPrueba;
  beforeAll(async () => {
    d = await iniciarDirectorioPrueba({ tls: { certificate: certs!.cert, key: certs!.key } });
  });
  afterAll(async () => {
    await d.cerrar();
    rmSync(certs!.dir, { recursive: true, force: true });
  });

  it("conecta con LDAP_TLS_CA_FILE y valida a la persona", async () => {
    const r = await servicio({ LDAP_URL: d.url, LDAP_TLS_CA_FILE: certs!.ca }).autenticar("ana.prueba", CLAVE_PRUEBA);
    expect(r).toMatchObject({ ok: true, servidor: d.url });
  });

  it("sin el certificado raíz rechaza la conexión (certificado no confiable)", async () => {
    const r = await servicio({ LDAP_URL: d.url }).autenticar("ana.prueba", CLAVE_PRUEBA);
    expect(r).toMatchObject({ ok: false, motivo: "no-disponible" });
  });
});
