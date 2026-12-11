/*
  «Mis cursos» (educación autoprogresiva, F3.4, maqueta 5): exige sesión y
  pinta una tarjeta por inscripción activa. Todo el texto entra por
  textContent. Hasta F4 no hay reproductor, así que las tarjetas no abren el
  curso: dicen que ya está inscrito y que se abre aquí cuando esté listo.

  Depende de supabase-client.js, auth.service.js y mis-cursos.service.js.
*/
(() => {
  "use strict";

  const el = (id) => document.getElementById(id);

  function nodo(etiqueta, clase, texto) {
    const n = document.createElement(etiqueta);
    if (clase) n.className = clase;
    if (texto !== undefined) n.textContent = texto;
    return n;
  }

  function tarjeta(inscripcion) {
    const { curso } = inscripcion;
    const estado = MisCursos.estadoDeCurso(curso);
    const li = nodo("li", "mis-cursos__curso panel");
    const fila = nodo("div", "mis-cursos__fila");
    fila.append(nodo("h2", "mis-cursos__nombre", curso.titulo), nodo("span", "mis-cursos__etiqueta", estado.etiqueta));
    li.append(fila, nodo("p", "mis-cursos__meta", MisCursos.metaDeCurso(inscripcion)));
    if (curso.descripcion) li.append(nodo("p", "mis-cursos__descripcion", curso.descripcion));
    li.append(nodo("p", "mis-cursos__detalle", estado.detalle));
    return li;
  }

  async function iniciar() {
    const sesion = await requerirSesion();
    if (!sesion) return; // requerirSesion ya llevó al login con ?next=
    const estado = el("misCursosEstado");
    try {
      const inscripciones = await MisCursos.crearServicioMisCursos(supabaseClient).listar(sesion.user.id);
      estado.hidden = true;
      if (inscripciones.length === 0) {
        el("misCursosVacio").hidden = false;
        return;
      }
      el("misCursosLista").replaceChildren(...inscripciones.map(tarjeta));
      el("misCursosLista").hidden = false;
    } catch (error) {
      console.warn("[educacion_mis_cursos]", error);
      estado.textContent = "No se pudieron cargar tus cursos. Recarga la página para intentarlo de nuevo.";
    } finally {
      estado.removeAttribute("aria-busy");
    }
  }

  iniciar();
})();
