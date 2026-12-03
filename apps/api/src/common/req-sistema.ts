/**
 * Petición «del sistema» para procesos internos sin usuario (p. ej. el registro
 * documental, que dibuja el PDF de un oficio o de una cotización para guardarlo
 * en el gestor). Tiene alcance global y ningún usuario: lleva ya resuelto el
 * contexto de alcance (AlcanceService › base lo toma de `__alcanceBase`), porque
 * sin usuario el alcance normal sería vacío. Nunca sale del proceso ni responde
 * a una petición HTTP: solo sirve para reutilizar los métodos que dibujan
 * documentos y piden `req`. Es un objeto nuevo en cada llamada (el alcance
 * guarda en él su caché).
 */
export function reqSistema(tenantId: string): any {
  return {
    user: { tenantId, sub: null, id: null, username: "sistema", roles: ["SUPERADMIN"], permisos: [], sistema: true },
    headers: {},
    __alcanceBase: {
      usuarioId: "",
      esGlobal: true,
      unidadIds: [],
      usuario: { esGlobal: true, unidadIds: [] },
      permisosRuta: [],
      superadmin: true,
      perfil: "DIRECTOR",
      asignaciones: [],
      asignacionesVigentes: [],
      jefaturas: [],
      puntuales: [],
    },
  };
}
