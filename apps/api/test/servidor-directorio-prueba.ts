/**
 * Directorio de PRUEBA en el mismo proceso (servidor ldapjs), con el
 * comportamiento de Active Directory que usa el LIMS:
 *   · bind simple (cuenta de servicio y personas), error 49 si no cuadra;
 *   · búsqueda por sAMAccountName / userPrincipalName;
 *   · regla 1.2.840.113556.1.4.1941 (grupos anidados) sobre memberOf;
 *   · userAccountControl con el bit de cuenta deshabilitada.
 *
 * Se usa en src/auth/directorio.integracion.spec.ts y, a mano, para probar el
 * ingreso real por HTTP contra la API:
 *
 *   npx ts-node --transpile-only test/servidor-directorio-prueba.ts 1389
 *
 * Solo datos inventados con «PRUEBA». No es un servidor para producción.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ldap = require("ldapjs");

export const BASE_PRUEBA = "DC=prueba,DC=local";
export const G_USUARIOS_PRUEBA = "CN=LIMS-Usuarios,OU=Grupos,DC=prueba,DC=local";
export const G_ADMIN_PRUEBA = "CN=LIMS-Administradores,OU=Grupos,DC=prueba,DC=local";
export const G_DEPTO_PRUEBA = "CN=Depto-Quimico-PRUEBA,OU=Grupos,DC=prueba,DC=local";
export const SERVICIO_PRUEBA = { dn: "CN=svc-lims-prueba,OU=Servicios,DC=prueba,DC=local", clave: "ServicioPRUEBA-2026" };
export const CLAVE_PRUEBA = "ClaveDominio-PRUEBA1";

export interface PersonaPrueba {
  usuario: string;
  nombre?: string;
  givenName?: string;
  sn?: string;
  mail?: string;
  title?: string;
  department?: string;
  clave?: string;
  deshabilitada?: boolean;
  /** Grupos directos. */
  grupos: string[];
}

/** Grupos que a su vez son miembros de otros (anidados). */
export const GRUPOS_ANIDADOS_PRUEBA: Record<string, string[]> = {
  [G_DEPTO_PRUEBA]: [G_USUARIOS_PRUEBA],
};

export const PERSONAS_PRUEBA: PersonaPrueba[] = [
  { usuario: "ana.prueba", nombre: "Ana Soto PRUEBA", mail: "ana.prueba@prueba.local", title: "Analista PRUEBA", department: "Química PRUEBA", grupos: [G_USUARIOS_PRUEBA] },
  { usuario: "admin.prueba", nombre: "Administradora PRUEBA", mail: "admin.prueba@prueba.local", title: "Jefa TI PRUEBA", grupos: [G_USUARIOS_PRUEBA, G_ADMIN_PRUEBA] },
  { usuario: "anidado.prueba", givenName: "Pedro", sn: "Anidado PRUEBA", grupos: [G_DEPTO_PRUEBA] },
  { usuario: "externo.prueba", nombre: "Externo PRUEBA", grupos: [] },
  { usuario: "baja.prueba", nombre: "Baja PRUEBA", deshabilitada: true, grupos: [G_USUARIOS_PRUEBA] },
];

const norm = (dn: string) => dn.replace(/\s+/g, "").toLowerCase();
export const dnDe = (p: PersonaPrueba) => `CN=${p.usuario},OU=Personas,${BASE_PRUEBA}`;

function gruposTransitivos(directos: string[]): Set<string> {
  const out = new Set<string>();
  const pila = [...directos];
  while (pila.length) {
    const g = pila.pop()!;
    if (out.has(norm(g))) continue;
    out.add(norm(g));
    pila.push(...(GRUPOS_ANIDADOS_PRUEBA[g] ?? []));
  }
  return out;
}

function atributos(p: PersonaPrueba): Record<string, string | string[]> {
  return {
    objectClass: ["top", "person", "organizationalPerson", "user"],
    objectCategory: "person",
    sAMAccountName: p.usuario,
    userPrincipalName: `${p.usuario}@prueba.local`,
    ...(p.nombre ? { displayName: p.nombre } : {}),
    ...(p.givenName ? { givenName: p.givenName } : {}),
    ...(p.sn ? { sn: p.sn } : {}),
    ...(p.mail ? { mail: p.mail } : {}),
    ...(p.title ? { title: p.title } : {}),
    ...(p.department ? { department: p.department } : {}),
    userAccountControl: String(p.deshabilitada ? 514 : 512),
    memberOf: p.grupos,
  };
}

function desescapar(v: string): string {
  return v.replace(/\\([0-9a-fA-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

export interface DirectorioPrueba {
  url: string;
  puerto: number;
  binds: string[];
  cerrar(): Promise<void>;
}

export function iniciarDirectorioPrueba(
  opciones: { puerto?: number; tls?: { certificate: string; key: string }; personas?: PersonaPrueba[] } = {},
): Promise<DirectorioPrueba> {
  const personas = opciones.personas ?? PERSONAS_PRUEBA;
  const server = ldap.createServer(opciones.tls ? { certificate: opciones.tls.certificate, key: opciones.tls.key } : {});
  const binds: string[] = [];

  server.bind(BASE_PRUEBA, (req: any, res: any, next: any) => {
    const dn = norm(req.dn.toString());
    const clave = String(req.credentials ?? "");
    binds.push(dn);
    if (dn === norm(SERVICIO_PRUEBA.dn) && clave === SERVICIO_PRUEBA.clave) {
      res.end();
      return next();
    }
    const p = personas.find((x) => norm(dnDe(x)) === dn);
    // AD rechaza también la contraseña correcta de una cuenta deshabilitada.
    if (p && !p.deshabilitada && clave && clave === (p.clave ?? CLAVE_PRUEBA)) {
      res.end();
      return next();
    }
    return next(new ldap.InvalidCredentialsError());
  });

  server.search(BASE_PRUEBA, (req: any, res: any, next: any) => {
    // El servidor ldapjs compara los atributos pedidos con mayúsculas y
    // minúsculas; AD no. Se igualan ambos lados en minúsculas (el LIMS lee los
    // nombres sin distinguir mayúsculas, como los devuelve AD).
    res.attributes = (res.attributes ?? []).map((a: string) => a.toLowerCase());
    const attrs = (p: PersonaPrueba) => Object.fromEntries(Object.entries(atributos(p)).map(([k, v]) => [k.toLowerCase(), v]));
    const filtro = req.filter.toString();
    const base = norm(req.dn.toString());
    const alcanceBase = req.scope === "base" || req.scope === 0;
    const grupo = /memberOf:1\.2\.840\.113556\.1\.4\.1941:=([^)]*)\)/i.exec(filtro);
    const porUsuario = /\((sAMAccountName|userPrincipalName)=([^)]*)\)/i.exec(filtro);
    for (const p of personas) {
      const dn = dnDe(p);
      if (alcanceBase && norm(dn) !== base) continue;
      if (!alcanceBase && !norm(dn).endsWith(base)) continue;
      if (porUsuario) {
        const attr = porUsuario[1].toLowerCase() === "samaccountname" ? p.usuario : `${p.usuario}@prueba.local`;
        if (attr.toLowerCase() !== desescapar(porUsuario[2]).toLowerCase()) continue;
      }
      if (grupo && !gruposTransitivos(p.grupos).has(norm(desescapar(grupo[1])))) continue;
      if (!porUsuario && !grupo) continue;
      res.send({ dn, attributes: attrs(p) });
    }
    res.end();
    return next();
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(opciones.puerto ?? 0, "127.0.0.1", () => {
      const puerto = server.address().port as number;
      resolve({
        url: `${opciones.tls ? "ldaps" : "ldap"}://127.0.0.1:${puerto}`,
        puerto,
        binds,
        cerrar: () => new Promise<void>((ok) => server.close(() => ok())),
      });
    });
  });
}

// Uso manual: deja el directorio escuchando para probar la API por HTTP.
if (require.main === module) {
  const puerto = Number(process.argv[2] ?? 1389);
  iniciarDirectorioPrueba({ puerto }).then((d) => {
    console.log(`Directorio de PRUEBA escuchando en ${d.url}`);
    console.log(`  LDAP_URL=${d.url}`);
    console.log(`  LDAP_BIND_DN=${SERVICIO_PRUEBA.dn}`);
    console.log(`  LDAP_SEARCH_BASE=${BASE_PRUEBA}`);
    console.log(`  LDAP_GROUP_DN=${G_USUARIOS_PRUEBA}`);
    console.log(`  LDAP_ADMIN_GROUP_DN=${G_ADMIN_PRUEBA}`);
    console.log(`  Personas: ${PERSONAS_PRUEBA.map((p) => p.usuario).join(", ")}`);
  });
}
