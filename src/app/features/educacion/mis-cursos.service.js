/*
  «Mis cursos» del alumno (educación autoprogresiva, F3.4): los cursos en los
  que tiene una inscripción activa. Lee por RLS (0055): el alumno ve sus
  propias inscripciones y, mientras esté activo, el curso aunque sea privado.
  El filtro por user_id no es de seguridad sino de forma: un admin o un
  docente también ven inscripciones ajenas, y aquí solo van las propias.

  Hasta F4 no hay reproductor: ninguna tarjeta abre el curso todavía.

  Script clásico: en el navegador queda en window.MisCursos; en node se prueba
  con require (tests/educacion-mis-cursos.test.js).
*/
(function (raiz) {
  "use strict";

  const COLUMNAS =
    "id,inscrito_en,completado_en,curso:edu_cursos(id,slug,titulo,descripcion,duracion_horas,nivel,estado,version_vigente_id)";
  const formatoFecha = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric" });
  const AUN_NO = "Ya estás inscrito. El curso se abre aquí en cuanto esté listo.";

  function crearServicioMisCursos(cliente) {
    async function listar(userId) {
      const { data, error } = await cliente.from("edu_inscripciones")
        .select(COLUMNAS)
        .eq("user_id", userId)
        .eq("estado", "activa")
        .order("inscrito_en");
      if (error) throw Object.assign(new Error(error.message || "lectura_fallida"), { code: error.code });
      return (data || [])
        .filter((fila) => fila.curso)
        .sort((a, b) => a.curso.titulo.localeCompare(b.curso.titulo, "es"));
    }
    return Object.freeze({ listar });
  }

  /** Etiqueta y texto de la tarjeta. El reproductor (F4) agregará «Empezar» y el avance. */
  function estadoDeCurso(curso) {
    if (curso.estado === "archivado") {
      return { etiqueta: "Archivado", detalle: "Este curso ya no recibe cambios; conservas tu inscripción." };
    }
    if (curso.estado !== "publicado" || !curso.version_vigente_id) {
      return { etiqueta: "Próximamente", detalle: AUN_NO };
    }
    return { etiqueta: "Inscrito", detalle: AUN_NO };
  }

  function metaDeCurso({ inscrito_en: inscritoEn, curso }) {
    return [
      curso.duracion_horas ? `${curso.duracion_horas} h` : null,
      curso.nivel || null,
      `inscrito el ${formatoFecha.format(new Date(inscritoEn)).replace(/\./g, "")}`,
    ].filter(Boolean).join(" · ");
  }

  const api = Object.freeze({ crearServicioMisCursos, estadoDeCurso, metaDeCurso });
  if (typeof module === "object" && module.exports) module.exports = api;
  else raiz.MisCursos = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
