import {
  DirectorioService,
  escaparFiltro,
  leerConfigDirectorio,
  normalizarUsuario,
  urlsDe,
  type ClienteDirectorio,
  type ConfigDirectorio,
  type EntradaDirectorio,
  type FabricaCliente,
} from "./directorio";

/**
 * Directorio simulado: personas con su contraseña y sus grupos (ya resueltos,
 * como lo haría la regla de grupos anidados de AD). Todo dato es de PRUEBA.
 */
const BASE = "DC=prueba,DC=local";
const G_USUARIOS = "CN=LIMS-Usuarios,OU=Grupos,DC=prueba,DC=local";
const G_ADMIN = "CN=LIMS-Administradores,OU=Grupos,DC=prueba,DC=local";
const SERVICIO = { dn: "CN=svc-lims-prueba,OU=Servicios,DC=prueba,DC=local", clave: "ServicioPRUEBA-123" };

interface PersonaSim {
  dn: string;
  clave: string;
  grupos: string[];
  atributos: Record<string, string[]>;
}

function persona(usuario: string, p: Partial<PersonaSim> & { atributos?: Record<string, string[]> } = {}): PersonaSim {
  return {
    dn: `CN=${usuario} PRUEBA,OU=Personas,${BASE}`,
    clave: "ClaveDominio-PRUEBA1",
    grupos: [G_USUARIOS],
    ...p,
    atributos: {
      sAMAccountName: [usuario],
      userPrincipalName: [`${usuario}@prueba.local`],
      displayName: [`${usuario} PRUEBA`],
      mail: [`${usuario}@prueba.local`],
      title: ["Analista PRUEBA"],
      department: ["Departamento PRUEBA"],
      userAccountControl: ["512"],
      ...(p.atributos ?? {}),
    },
  };
}

function simulador(personas: PersonaSim[], caidos: string[] = []) {
  const llamadas: { url: string; op: string; arg: string }[] = [];
  const fabrica: FabricaCliente = async (url) => {
    llamadas.push({ url, op: "conectar", arg: "" });
    if (caidos.includes(url)) throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    const cliente: ClienteDirectorio = {
      async bind(dn, clave) {
        llamadas.push({ url, op: "bind", arg: dn });
        if (dn === SERVICIO.dn && clave === SERVICIO.clave) return;
        const p = personas.find((x) => x.dn === dn);
        if (p && clave && clave === p.clave) return;
        throw Object.assign(new Error("Invalid Credentials"), { code: 49, name: "InvalidCredentialsError" });
      },
      async buscar(base, op): Promise<EntradaDirectorio[]> {
        llamadas.push({ url, op: "buscar", arg: op.filter });
        if (op.scope === "base") {
          const m = /memberOf:1\.2\.840\.113556\.1\.4\.1941:=(.*)\)$/.exec(op.filter);
          const p = personas.find((x) => x.dn === base);
          return p && m && p.grupos.includes(m[1]) ? [{ dn: p.dn, atributos: {} }] : [];
        }
        const m = /\((sAMAccountName|userPrincipalName)=([^)]*)\)/.exec(op.filter);
        if (!m) return [];
        return personas
          .filter((p) => (p.atributos[m[1]]?.[0] ?? "").toLowerCase() === m[2].toLowerCase())
          .map((p) => ({ dn: p.dn, atributos: p.atributos }));
      },
      cerrar() {
        llamadas.push({ url, op: "cerrar", arg: "" });
      },
    };
    return cliente;
  };
  return { fabrica, llamadas };
}

function config(extra: Record<string, string> = {}): ConfigDirectorio {
  return leerConfigDirectorio({
    LDAP_ENABLED: "true",
    LDAP_URL: "ldaps://dc01.prueba.local:636 ldaps://dc02.prueba.local:636",
    LDAP_BIND_DN: SERVICIO.dn,
    LDAP_BIND_CREDENTIALS: SERVICIO.clave,
    LDAP_SEARCH_BASE: BASE,
    LDAP_GROUP_DN: G_USUARIOS,
    LDAP_ADMIN_GROUP_DN: G_ADMIN,
    ...extra,
  });
}

function servicio(personas: PersonaSim[], opciones: { caidos?: string[]; env?: Record<string, string> } = {}) {
  const sim = simulador(personas, opciones.caidos);
  const s = new DirectorioService();
  s.fabrica = sim.fabrica;
  const cfg = config(opciones.env);
  s.leerConfig = () => cfg;
  return { s, llamadas: sim.llamadas };
}

describe("directorio · utilidades", () => {
  it("lee varias URL separadas por espacios o comas, sin repetir", () => {
    expect(urlsDe("ldaps://a:636, ldaps://b:636  ldaps://a:636")).toEqual(["ldaps://a:636", "ldaps://b:636"]);
    expect(urlsDe("")).toEqual([]);
  });

  it("escapa el usuario en el filtro (sin inyección de condiciones)", () => {
    expect(escaparFiltro("*)(objectClass=*")).toBe("\\2a\\29\\28objectClass=\\2a");
    expect(escaparFiltro("a\\b")).toBe("a\\5cb");
  });

  it("normaliza DOMINIO\\usuario y usuario@dominio", () => {
    expect(normalizarUsuario("PRUEBA\\JPerez", "sAMAccountName")).toBe("jperez");
    expect(normalizarUsuario(" jperez@prueba.local ", "sAMAccountName")).toBe("jperez");
    expect(normalizarUsuario("jperez@prueba.local", "userPrincipalName")).toBe("jperez@prueba.local");
  });

  it("exige grupo de acceso: sin LDAP_GROUP_DN ni memberOf en el filtro la configuración no sirve", () => {
    expect(config({ LDAP_GROUP_DN: "" }).error).toMatch(/grupo de acceso/);
    const anexoB = config({
      LDAP_GROUP_DN: "",
      LDAP_SEARCH_FILTER: `(&(sAMAccountName={{username}})(memberOf:1.2.840.113556.1.4.1941:=${G_USUARIOS}))`,
    });
    expect(anexoB.error).toBeNull();
    expect(config().error).toBeNull();
    expect(config({ LDAP_URL: "" }).error).toMatch(/LDAP_URL/);
  });

  it("rechaza certificados no válidos por defecto y lee el certificado raíz", () => {
    expect(config().rechazarCertificadoInvalido).toBe(true);
    expect(config({ LDAP_TLS_CA_FILE: "Z:/no/existe/raiz-prueba.cer" }).error).toMatch(/certificado raíz/);
  });

  it("usa userPrincipalName si se configura", () => {
    expect(config({ LDAP_USER_ATTRIBUTE: "userPrincipalName" }).filtro).toContain("(userPrincipalName={{username}})");
  });
});

describe("DirectorioService.autenticar", () => {
  it("acepta a un miembro del grupo y devuelve su ficha", async () => {
    const { s } = servicio([persona("jperez")]);
    const r = await s.autenticar("jperez", "ClaveDominio-PRUEBA1");
    expect(r).toEqual({
      ok: true,
      esAdmin: false,
      servidor: "ldaps://dc01.prueba.local:636",
      persona: {
        dn: `CN=jperez PRUEBA,OU=Personas,${BASE}`,
        usuario: "jperez",
        nombre: "jperez PRUEBA",
        email: "jperez@prueba.local",
        cargo: "Analista PRUEBA",
        departamento: "Departamento PRUEBA",
      },
    });
  });

  it("arma el nombre con givenName + sn si falta displayName", async () => {
    const p = persona("mrojas", { atributos: { displayName: [], givenName: ["María"], sn: ["Rojas PRUEBA"] } });
    const r = await servicio([p]).s.autenticar("mrojas", p.clave);
    expect(r.ok && r.persona.nombre).toBe("María Rojas PRUEBA");
  });

  it("contraseña equivocada → clave", async () => {
    const r = await servicio([persona("jperez")]).s.autenticar("jperez", "otra");
    expect(r).toMatchObject({ ok: false, motivo: "clave" });
  });

  it("contraseña vacía → clave, sin intentar un bind anónimo", async () => {
    const { s, llamadas } = servicio([persona("jperez")]);
    expect(await s.autenticar("jperez", "")).toMatchObject({ ok: false, motivo: "clave" });
    expect(llamadas).toHaveLength(0);
  });

  it("cuenta inexistente → no-encontrado", async () => {
    expect(await servicio([persona("jperez")]).s.autenticar("nadie", "x")).toMatchObject({ ok: false, motivo: "no-encontrado" });
  });

  it("fuera del grupo de acceso → sin-grupo, pero solo con la contraseña correcta", async () => {
    const fuera = persona("externo", { grupos: [] });
    const { s } = servicio([fuera]);
    expect(await s.autenticar("externo", fuera.clave)).toMatchObject({ ok: false, motivo: "sin-grupo" });
    expect(await s.autenticar("externo", "mala")).toMatchObject({ ok: false, motivo: "clave" });
  });

  it("cuenta deshabilitada en el dominio → deshabilitada", async () => {
    const p = persona("baja", { atributos: { userAccountControl: ["514"] } });
    expect(await servicio([p]).s.autenticar("baja", p.clave)).toMatchObject({ ok: false, motivo: "deshabilitada" });
  });

  it("miembro del grupo de administradores → esAdmin", async () => {
    const p = persona("jefa", { grupos: [G_USUARIOS, G_ADMIN] });
    const r = await servicio([p]).s.autenticar("jefa", p.clave);
    expect(r).toMatchObject({ ok: true, esAdmin: true });
  });

  it("si el primer controlador no responde, entra por el segundo", async () => {
    const { s, llamadas } = servicio([persona("jperez")], { caidos: ["ldaps://dc01.prueba.local:636"] });
    const r = await s.autenticar("jperez", "ClaveDominio-PRUEBA1");
    expect(r).toMatchObject({ ok: true, servidor: "ldaps://dc02.prueba.local:636" });
    expect(llamadas[0]).toMatchObject({ url: "ldaps://dc01.prueba.local:636", op: "conectar" });
  });

  it("si no responde ninguno → no-disponible", async () => {
    const { s } = servicio([persona("jperez")], { caidos: ["ldaps://dc01.prueba.local:636", "ldaps://dc02.prueba.local:636"] });
    expect(await s.autenticar("jperez", "ClaveDominio-PRUEBA1")).toMatchObject({ ok: false, motivo: "no-disponible" });
  });

  it("cuenta de servicio rechazada → configuracion, sin insistir en el segundo servidor", async () => {
    const { s, llamadas } = servicio([persona("jperez")], { env: { LDAP_BIND_CREDENTIALS: "vencida" } });
    expect(await s.autenticar("jperez", "ClaveDominio-PRUEBA1")).toMatchObject({ ok: false, motivo: "configuracion" });
    expect(llamadas.some((l) => l.url.includes("dc02"))).toBe(false);
  });

  it("configuración incompleta → configuracion, sin conectar", async () => {
    const { s, llamadas } = servicio([persona("jperez")], { env: { LDAP_GROUP_DN: "" } });
    expect(await s.autenticar("jperez", "ClaveDominio-PRUEBA1")).toMatchObject({ ok: false, motivo: "configuracion" });
    expect(llamadas).toHaveLength(0);
  });

  it("el usuario escrito no puede ampliar la búsqueda", async () => {
    const { s, llamadas } = servicio([persona("jperez")]);
    expect(await s.autenticar("*", "ClaveDominio-PRUEBA1")).toMatchObject({ ok: false, motivo: "no-encontrado" });
    expect(llamadas.find((l) => l.op === "buscar")?.arg).toContain("(sAMAccountName=\\2a)");
  });

  it("cierra todas las conexiones que abre", async () => {
    const { s, llamadas } = servicio([persona("jperez")]);
    await s.autenticar("jperez", "ClaveDominio-PRUEBA1");
    const abiertas = llamadas.filter((l) => l.op === "conectar").length;
    expect(llamadas.filter((l) => l.op === "cerrar").length).toBe(abiertas);
  });
});
