/*
  Cursos autoprogresivos (Administración · Educación, maqueta 1): la lista de
  cursos con su estado, visibilidad, versión vigente, inscritos y grupos.

  Depende de educacion-admin.ui.js (y lo que este pide).
*/
(() => {
  "use strict";

  const { RUTAS, fecha, h, arrancar } = EducacionAdminUI;
  const N = EducacionAdmin;

  function etiquetaEstado(estado) {
    const modificador = estado === "publicado" ? " edu-admin__etiqueta--ok"
      : estado === "archivado" ? " edu-admin__etiqueta--aviso" : "";
    return h("span", { className: `edu-admin__etiqueta${modificador}` }, N.textoEstadoCurso(estado));
  }

  function pintar(cursos) {
    const lista = document.getElementById("eduCursosLista");
    if (cursos.length === 0) {
      lista.replaceChildren(
        h("p", { className: "edu-admin__vacio" }, "Todavía no hay cursos. Sube el .zip de un curso para crearlo: se valida antes de guardar nada."),
      );
      return;
    }
    const filas = cursos.map((curso) => h("tr", {},
      h("td", {},
        h("a", { href: RUTAS.curso(curso.slug) }, curso.titulo),
        h("span", { className: "edu-admin__secundario" }, curso.slug)),
      h("td", {}, etiquetaEstado(curso.estado)),
      h("td", {}, N.textoVisibilidad(curso.visibilidad)),
      h("td", {}, curso.vigente
        ? [curso.vigente.version_contenido || "—", h("span", { className: "edu-admin__secundario" }, fecha(curso.vigente.publicada_en))]
        : h("span", { className: "edu-admin__secundario" }, "Sin publicar")),
      h("td", { className: "edu-admin__cifra" }, curso.inscritos),
      h("td", { className: "edu-admin__cifra" }, curso.grupos)));
    lista.replaceChildren(h("table", { className: "edu-admin__tabla" },
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, "Curso"),
        h("th", { scope: "col" }, "Estado"),
        h("th", { scope: "col" }, "Visibilidad"),
        h("th", { scope: "col" }, "Versión vigente"),
        h("th", { scope: "col", className: "edu-admin__cifra" }, "Inscritos"),
        h("th", { scope: "col", className: "edu-admin__cifra" }, "Grupos"))),
      h("tbody", {}, filas)));
  }

  arrancar({ pagina: "educacion_cursos_admin", tituloError: "No se pudo abrir la lista de cursos" }, async (servicio) => {
    try {
      pintar(await servicio.listarCursos());
    } catch (error) {
      document.getElementById("eduCursosLista").replaceChildren(
        h("p", { className: "edu-admin__vacio edu-admin__error" }, "No pudimos leer los cursos. Recarga la página para intentarlo de nuevo."));
      throw error;
    }
  });
})();
