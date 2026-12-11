const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

/*
  «Mis cursos» del alumno (F3.4): los cursos autoprogresivos en los que tiene
  una inscripción activa. Hasta F4 no hay reproductor, así que ningún curso se
  puede abrir todavía: la tarjeta dice que ya está inscrito y cuándo se abre.
*/
const ROOT = path.resolve(__dirname, "..");
const M = require(path.join(ROOT, "src/app/features/educacion/mis-cursos.service.js"));

function clienteFalso(respuesta) {
  const pasos = [];
  const q = {
    then: (ok, ko) => Promise.resolve(respuesta).then(ok, ko),
  };
  for (const metodo of ["select", "eq", "order"]) {
    q[metodo] = (...args) => {
      pasos.push([metodo, ...args]);
      return q;
    };
  }
  return { pasos, from: (tabla) => { pasos.push(["from", tabla]); return q; } };
}

test("listar pide solo las inscripciones activas del propio alumno, con su curso", async () => {
  const cliente = clienteFalso({ data: [], error: null });
  await M.crearServicioMisCursos(cliente).listar("u1");
  assert.deepEqual(cliente.pasos[0], ["from", "edu_inscripciones"]);
  assert.match(cliente.pasos[1][1], /curso:edu_cursos\(/);
  assert.deepEqual(cliente.pasos.filter(([m]) => m === "eq"), [["eq", "user_id", "u1"], ["eq", "estado", "activa"]]);
});

test("listar ordena por título y descarta filas cuyo curso no se puede leer", async () => {
  const cliente = clienteFalso({
    data: [
      { id: "i2", inscrito_en: "2026-12-10T10:00:00Z", completado_en: null, curso: { id: "c2", titulo: "SQL", estado: "publicado", version_vigente_id: "v2" } },
      { id: "i1", inscrito_en: "2026-12-09T10:00:00Z", completado_en: null, curso: { id: "c1", titulo: "Python desde cero", estado: "borrador", version_vigente_id: null } },
      { id: "i3", inscrito_en: "2026-12-09T10:00:00Z", completado_en: null, curso: null },
    ],
    error: null,
  });
  const cursos = await M.crearServicioMisCursos(cliente).listar("u1");
  assert.deepEqual(cursos.map((c) => c.curso.titulo), ["Python desde cero", "SQL"]);
});

test("un error de lectura se lanza para que la página lo muestre", async () => {
  const cliente = clienteFalso({ data: null, error: { code: "42501", message: "permiso" } });
  await assert.rejects(M.crearServicioMisCursos(cliente).listar("u1"), /permiso/);
});

test("estadoDeCurso: sin versión publicada o sin reproductor, el curso aún no se abre", () => {
  assert.deepEqual(M.estadoDeCurso({ estado: "borrador", version_vigente_id: null }),
    { etiqueta: "Próximamente", detalle: "Ya estás inscrito. El curso se abre aquí en cuanto esté listo." });
  // Publicado, pero el reproductor llega en F4: tampoco se abre todavía.
  assert.deepEqual(M.estadoDeCurso({ estado: "publicado", version_vigente_id: "v1" }),
    { etiqueta: "Inscrito", detalle: "Ya estás inscrito. El curso se abre aquí en cuanto esté listo." });
  assert.deepEqual(M.estadoDeCurso({ estado: "archivado", version_vigente_id: "v1" }),
    { etiqueta: "Archivado", detalle: "Este curso ya no recibe cambios; conservas tu inscripción." });
});

test("metaDeCurso junta duración, nivel y fecha de inscripción", () => {
  assert.equal(M.metaDeCurso({ inscrito_en: "2026-12-09T18:00:00Z", curso: { duracion_horas: 30, nivel: "principiante" } }),
    "30 h · principiante · inscrito el 9 dic 2026");
  assert.equal(M.metaDeCurso({ inscrito_en: "2026-12-09T18:00:00Z", curso: { duracion_horas: null, nivel: null } }),
    "inscrito el 9 dic 2026");
});
