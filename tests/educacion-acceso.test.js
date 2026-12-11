const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

/*
  Acceso de Educación (F3, alcance reducido de L49): la asignación por
  correos, mover, dar de baja y docentes. El núcleo prepara y traduce; el
  servicio solo llama a Supabase. Las RPC y sus reglas viven en 0057 y las
  prueba supabase/tests/0057_edu_acceso.test.sql.
*/
const ROOT = path.resolve(__dirname, "..");
const N = require(path.join(ROOT, "src/app/features/educacion/admin/educacion-admin.nucleo.js"));
const { crearServicioEducacionAdmin } = require(path.join(ROOT, "src/app/features/educacion/admin/educacion-admin.service.js"));

/** Un cliente de Supabase que anota cada llamada y responde lo que se le indique. */
function clienteFalso(respuestas = {}) {
  const llamadas = [];
  function consulta(tabla) {
    const registro = { tabla, pasos: [] };
    llamadas.push(registro);
    const q = {
      then(resolver, rechazar) {
        const r = respuestas[tabla] || { data: [], error: null, count: 0 };
        return Promise.resolve(typeof r === "function" ? r(registro) : r).then(resolver, rechazar);
      },
    };
    for (const metodo of ["select", "insert", "update", "delete", "eq", "in", "order", "limit"]) {
      q[metodo] = (...args) => {
        registro.pasos.push([metodo, ...args]);
        return q;
      };
    }
    return q;
  }
  return {
    llamadas,
    from: consulta,
    rpc(nombre, parametros) {
      llamadas.push({ rpc: nombre, parametros });
      const r = respuestas[`rpc:${nombre}`] || { data: null, error: null };
      return Promise.resolve(r);
    },
  };
}

test("separarCorreos parte por renglones, comas y punto y coma, en minúsculas y sin repetidos", () => {
  const texto = " Ana@Example.com\nbeto@example.com, ana@example.com;\r\n\n  carla@example.com\t;;";
  assert.deepEqual(N.separarCorreos(texto), ["ana@example.com", "beto@example.com", "carla@example.com"]);
});

test("separarCorreos conserva los espacios de en medio: la base lo reporta sin cuenta, no lo junta", () => {
  assert.deepEqual(N.separarCorreos("a b@example.com"), ["a b@example.com"]);
});

test("separarCorreos de un texto vacío es una lista vacía", () => {
  assert.deepEqual(N.separarCorreos(""), []);
  assert.deepEqual(N.separarCorreos(null), []);
});

test("resumenAsignacion cuenta las tres listas", () => {
  const r = {
    asignados: [{ email: "a@x.com" }, { email: "b@x.com" }],
    ya_inscritos: [{ email: "c@x.com" }],
    sin_cuenta: ["d@x.com", "e@x.com", "f@x.com"],
  };
  assert.equal(N.resumenAsignacion(r), "2 inscritos · 1 ya estaba inscrito · 3 sin cuenta en Taudux");
  assert.equal(N.resumenAsignacion({ asignados: [{}], ya_inscritos: [], sin_cuenta: [] }),
    "1 inscrito · 0 ya estaban inscritos · 0 sin cuenta en Taudux");
});

test("textoEstadoInscripcion y textoOrigen dan las etiquetas de la pantalla", () => {
  assert.equal(N.textoEstadoInscripcion("activa"), "Activo");
  assert.equal(N.textoEstadoInscripcion("baja"), "De baja");
  assert.equal(N.textoOrigen("manual"), "Por correo");
  assert.equal(N.textoOrigen("codigo"), "Con código");
  assert.equal(N.textoOrigen("publico"), "Inscripción abierta");
});

test("mensajeDeError traduce los códigos de las RPC de acceso", () => {
  assert.match(N.mensajeDeError({ message: "grupo_no_existe" }), /ya no existe/);
  assert.match(N.mensajeDeError({ message: "grupo_archivado" }), /archivado/);
  assert.match(N.mensajeDeError({ message: "grupo_abierto" }), /inscripción abierta/);
  assert.match(N.mensajeDeError({ message: "grupo_de_otro_curso" }), /otro curso/);
  assert.match(N.mensajeDeError({ message: "inscripcion_no_existe" }), /Recarga/);
  assert.match(N.mensajeDeError({ message: "demasiados_correos" }), /500/);
  // Antes decía «antes de publicar»; ahora también sale al asignar.
  assert.equal(N.mensajeDeError({ message: "curso_archivado" }), "El curso está archivado. Reactívalo primero.");
});

test("asignarCorreos llama a edu_asignar_manual con el grupo y la lista", async () => {
  const reporte = { asignados: [], ya_inscritos: [], sin_cuenta: ["x@y.com"] };
  const cliente = clienteFalso({ "rpc:edu_asignar_manual": { data: reporte, error: null } });
  const servicio = crearServicioEducacionAdmin(cliente);
  assert.deepEqual(await servicio.asignarCorreos("g1", ["x@y.com"]), reporte);
  assert.deepEqual(cliente.llamadas, [{ rpc: "edu_asignar_manual", parametros: { p_grupo_id: "g1", p_emails: ["x@y.com"] } }]);
});

test("un error de la RPC llega con su mensaje, que mensajeDeError traduce", async () => {
  const cliente = clienteFalso({ "rpc:edu_asignar_manual": { data: null, error: { code: "P0001", message: "grupo_archivado" } } });
  const servicio = crearServicioEducacionAdmin(cliente);
  await assert.rejects(servicio.asignarCorreos("g1", ["a@b.com"]), (e) => {
    assert.match(N.mensajeDeError(e), /archivado/);
    return true;
  });
});

test("mover, dar de baja y asignar docente usan sus RPC", async () => {
  const cliente = clienteFalso({ "rpc:edu_asignar_docente": { data: { resultado: "asignado", user_id: "u" }, error: null } });
  const servicio = crearServicioEducacionAdmin(cliente);
  await servicio.moverInscripcion("i1", "g2");
  await servicio.darBaja("i1");
  assert.deepEqual(await servicio.asignarDocente("g1", "d@x.com"), { resultado: "asignado", user_id: "u" });
  assert.deepEqual(cliente.llamadas, [
    { rpc: "edu_mover_inscripcion", parametros: { p_inscripcion_id: "i1", p_grupo_id: "g2" } },
    { rpc: "edu_dar_baja", parametros: { p_inscripcion_id: "i1" } },
    { rpc: "edu_asignar_docente", parametros: { p_grupo_id: "g1", p_email: "d@x.com" } },
  ]);
});

test("quitarDocente borra solo la fila de ese grupo y esa persona", async () => {
  const cliente = clienteFalso({ edu_grupo_docentes: { data: [{ grupo_id: "g1" }], error: null } });
  const servicio = crearServicioEducacionAdmin(cliente);
  await servicio.quitarDocente("g1", "u1");
  assert.deepEqual(cliente.llamadas[0], {
    tabla: "edu_grupo_docentes",
    pasos: [["delete"], ["eq", "grupo_id", "g1"], ["eq", "user_id", "u1"], ["select", "grupo_id"]],
  });
});

test("crearGrupo inserta un grupo normal (nunca el abierto) del curso", async () => {
  const cliente = clienteFalso({ edu_grupos: { data: [{ id: "g9" }], error: null } });
  const servicio = crearServicioEducacionAdmin(cliente);
  assert.deepEqual(await servicio.crearGrupo("c1", { nombre: "  Generación enero  ", institucion: "", modo_navegacion: "libre" }), { id: "g9" });
  const [, fila] = cliente.llamadas[0].pasos[0];
  assert.deepEqual(fila, { curso_id: "c1", nombre: "Generación enero", institucion: null, modo_navegacion: "libre", es_abierto: false });
});

test("listarGrupos trae los grupos del curso con sus alumnos activos y docentes", async () => {
  const cliente = clienteFalso({
    edu_grupos: { data: [{ id: "g1", nombre: "Uno", es_abierto: false, archivado: false }], error: null },
    edu_inscripciones: (r) => ({ count: r.pasos.some(([m, c, v]) => m === "eq" && c === "estado" && v === "activa") ? 4 : -1, error: null }),
    // edu_grupo_docentes no tiene columna id (su llave es grupo_id + user_id):
    // pedirla da 42703 en la base real, como pasó en producción el 2026-12-11.
    edu_grupo_docentes: (r) => (r.pasos.some(([m, c]) => m === "select" && /\bid\b/.test(c))
      ? { count: null, error: { code: "42703", message: "column edu_grupo_docentes.id does not exist" } }
      : { count: 2, error: null }),
  });
  const servicio = crearServicioEducacionAdmin(cliente);
  assert.deepEqual(await servicio.listarGrupos("c1"),
    [{ id: "g1", nombre: "Uno", es_abierto: false, archivado: false, alumnos: 4, docentes: 2 }]);
  assert.deepEqual(cliente.llamadas[0].pasos.find(([m]) => m === "eq"), ["eq", "curso_id", "c1"]);
});

test("leerGrupo junta el grupo, su curso, las personas y los otros grupos para mover", async () => {
  const personas = { alumnos: [{ email: "a@x.com" }], docentes: [] };
  const cliente = clienteFalso({
    edu_grupos: (r) => r.pasos.some(([m, c]) => m === "eq" && c === "id")
      ? { data: [{ id: "g1", curso_id: "c1", nombre: "Uno", archivado: false, es_abierto: false }], error: null }
      : { data: [{ id: "g1", nombre: "Uno", archivado: false, es_abierto: false }, { id: "g2", nombre: "Dos", archivado: false, es_abierto: false },
        { id: "g3", nombre: "Viejo", archivado: true, es_abierto: false }, { id: "g4", nombre: "Abierto", archivado: false, es_abierto: true }], error: null },
    edu_cursos: { data: [{ id: "c1", slug: "curso", titulo: "Curso", estado: "borrador" }], error: null },
    "rpc:edu_personas_grupo": { data: personas, error: null },
  });
  const servicio = crearServicioEducacionAdmin(cliente);
  const r = await servicio.leerGrupo("g1");
  assert.equal(r.grupo.id, "g1");
  assert.equal(r.curso.slug, "curso");
  assert.deepEqual(r.personas, personas);
  // Solo se mueve a un grupo vigente, normal y distinto del actual.
  assert.deepEqual(r.destinos, [{ id: "g2", nombre: "Dos" }]);
});

test("leerGrupo de un grupo que no existe es null", async () => {
  const servicio = crearServicioEducacionAdmin(clienteFalso({ edu_grupos: { data: [], error: null } }));
  assert.equal(await servicio.leerGrupo("nada"), null);
});

test("textoModo: «Con docente» o «Autoprogresivo» (el usuario pidió «docente» el 2026-12-11)", () => {
  assert.equal(N.textoModo("libre"), "Con docente");
  assert.equal(N.textoModo("progresivo"), "Autoprogresivo");
});

test("motivoSinAsignar explica por qué un grupo no admite alumnos ni docentes, o es null", () => {
  const curso = { estado: "borrador" };
  assert.equal(N.motivoSinAsignar({ archivado: false, es_abierto: false }, curso), null);
  assert.match(N.motivoSinAsignar({ archivado: true, es_abierto: false }, curso), /grupo está archivado/);
  assert.match(N.motivoSinAsignar({ archivado: false, es_abierto: true }, curso), /inscripción abierta/);
  assert.match(N.motivoSinAsignar({ archivado: false, es_abierto: false }, { estado: "archivado" }), /curso está archivado/);
});

test("MODOS da las opciones del selector de modo, autoprogresivo primero", () => {
  assert.deepEqual(N.MODOS, [
    { valor: "progresivo", texto: "Autoprogresivo" },
    { valor: "libre", texto: "Con docente" },
  ]);
});

test("cambiar el modo de un grupo es un update de modo_navegacion sobre ese grupo", async () => {
  const cliente = clienteFalso({ edu_grupos: { data: [{ id: "g1", modo_navegacion: "libre" }], error: null } });
  const servicio = crearServicioEducacionAdmin(cliente);
  await servicio.actualizarGrupo("g1", { modo_navegacion: "libre" });
  assert.deepEqual(cliente.llamadas[0].pasos.slice(0, 2), [["update", { modo_navegacion: "libre" }], ["eq", "id", "g1"]]);
});
