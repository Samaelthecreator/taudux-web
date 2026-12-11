/*
  Un grupo de un curso autoprogresivo (Administración · Educación, maqueta 3):
  pestañas Alumnos (mover, dar de baja), Asignar (pegar correos, §5.2) y
  Docentes (agregar por correo, quitar). La pestaña Códigos llega en F3b.

  Las reglas viven en las RPC de 0057; aquí solo se pinta su resultado. Los
  correos sin cuenta en Taudux salen en rojo y no detienen a los demás.

  Depende de educacion-admin.ui.js (y lo que este pide) y confirm-dialog.js.
*/
(() => {
  "use strict";

  const { RUTAS, fecha, h, parametro, arrancar } = EducacionAdminUI;
  const N = EducacionAdmin;
  const el = (id) => document.getElementById(id);
  const PESTANAS = ["Alumnos", "Asignar", "Docentes"];

  let servicio;
  let datos; // { grupo, curso, personas: { alumnos, docentes }, destinos }
  let ocupado = false;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const motivo = () => N.motivoSinAsignar(datos.grupo, datos.curso);

  function mostrarError(texto) {
    el("eduGrupoError").textContent = texto;
    el("eduGrupoError").hidden = false;
  }

  async function accion(fn) {
    if (ocupado) return;
    ocupado = true;
    try {
      await fn();
    } catch (error) {
      console.warn("[educacion_grupo_admin]", error);
      mostrarToast(N.mensajeDeError(error), "error");
    } finally {
      ocupado = false;
    }
  }

  // --- Cabecera ------------------------------------------------------------

  function pintarCabecera() {
    const { grupo, curso, personas } = datos;
    document.title = `${grupo.nombre} · ${curso.titulo} | Taudux`;
    el("eduGrupoTitulo").textContent = grupo.nombre;
    el("eduGrupoCurso").textContent = curso.titulo;
    el("eduGrupoCurso").href = RUTAS.curso(curso.slug);
    el("eduGrupoGrupos").href = RUTAS.grupos(curso.slug);
    const activos = personas.alumnos.filter((a) => a.estado === "activa").length;
    const docentes = personas.docentes.map((d) => d.nombre || d.email);
    el("eduGrupoMeta").textContent = [
      grupo.institucion,
      N.textoModo(grupo.modo_navegacion),
      plural(activos, "alumno activo", "alumnos activos"),
      docentes.length ? `${docentes.length === 1 ? "docente" : "docentes"}: ${docentes.join(", ")}` : null,
    ].filter(Boolean).join(" · ");

    const aviso = motivo();
    el("eduGrupoAviso").textContent = aviso || "";
    el("eduGrupoAviso").hidden = !aviso;
    for (const id of ["eduAsignarCorreos", "eduAsignarBoton", "eduDocenteCorreo", "eduDocenteBoton"]) {
      el(id).disabled = Boolean(aviso);
    }
  }

  // --- Pestañas (patrón tabs de ARIA: flechas, Inicio y Fin) -----------------

  function elegirPestana(nombre, enfocar) {
    for (const p of PESTANAS) {
      const tab = el(`eduTab${p}`);
      const activa = p === nombre;
      tab.setAttribute("aria-selected", String(activa));
      tab.tabIndex = activa ? 0 : -1;
      el(`eduPanel${p}`).hidden = !activa;
      if (activa && enfocar) tab.focus();
    }
  }

  function conectarPestanas() {
    const lista = document.querySelector(".edu-admin__pestanas");
    lista.addEventListener("click", (evento) => {
      const tab = evento.target.closest("[role=tab]");
      if (tab) elegirPestana(tab.id.replace("eduTab", ""), false);
    });
    lista.addEventListener("keydown", (evento) => {
      const actual = PESTANAS.findIndex((p) => el(`eduTab${p}`).getAttribute("aria-selected") === "true");
      const destino = { ArrowRight: actual + 1, ArrowLeft: actual - 1, Home: 0, End: PESTANAS.length - 1 }[evento.key];
      if (destino === undefined) return;
      evento.preventDefault();
      elegirPestana(PESTANAS[(destino + PESTANAS.length) % PESTANAS.length], true);
    });
  }

  // --- Alumnos ---------------------------------------------------------------

  function accionesDeAlumno(alumno) {
    if (alumno.estado !== "activa" || motivo()) return "—";
    const controles = [];
    if (datos.destinos.length) {
      controles.push(h("select", {
        className: "field edu-admin__mover",
        "aria-label": `Mover a ${alumno.email} a otro grupo`,
        dataset: { mover: alumno.inscripcion_id },
      },
      h("option", { value: "" }, "Mover a…"),
      datos.destinos.map((g) => h("option", { value: g.id }, g.nombre))));
    }
    controles.push(h("button", {
      type: "button", className: "button button--outline", dataset: { baja: alumno.inscripcion_id },
    }, "Dar de baja"));
    return h("div", { className: "edu-admin__fila-acciones" }, controles);
  }

  function pintarAlumnos() {
    const { alumnos } = datos.personas;
    const lista = el("eduAlumnosLista");
    if (alumnos.length === 0) {
      lista.replaceChildren(h("p", { className: "edu-admin__vacio" },
        "Este grupo todavía no tiene alumnos. Asígnalos por correo en «Asignar»."));
      return;
    }
    lista.replaceChildren(h("table", { className: "edu-admin__tabla" },
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, "Alumno"),
        h("th", { scope: "col" }, "Origen"),
        h("th", { scope: "col" }, "Inscrito"),
        h("th", { scope: "col" }, "Estado"),
        h("th", { scope: "col" }, "Acciones"))),
      h("tbody", {}, alumnos.map((a) => h("tr", {},
        h("td", {}, a.nombre || a.email, a.nombre ? h("span", { className: "edu-admin__secundario" }, a.email) : null),
        h("td", {}, N.textoOrigen(a.origen)),
        h("td", {}, fecha(a.inscrito_en)),
        h("td", {}, h("span", {
          className: `edu-admin__etiqueta${a.estado === "activa" ? " edu-admin__etiqueta--ok" : ""}`,
        }, N.textoEstadoInscripcion(a.estado))),
        h("td", {}, accionesDeAlumno(a)))))));
  }

  // --- Asignar ---------------------------------------------------------------

  function contarCorreos() {
    const n = N.separarCorreos(el("eduAsignarCorreos").value).length;
    el("eduAsignarCuenta").textContent = plural(n, "correo", "correos");
  }

  function listaReporte(titulo, elementos, clase) {
    if (elementos.length === 0) return null;
    return h("div", { className: "edu-admin__reporte-grupo" },
      h("h3", { className: "edu-admin__ajuste-titulo" }, titulo),
      h("ul", { className: `edu-admin__reporte-lista${clase ? ` ${clase}` : ""}` }, elementos.map((e) => h("li", {}, e))));
  }

  function pintarReporte(r) {
    const reporte = el("eduAsignarReporte");
    reporte.replaceChildren(
      h("p", { className: "edu-admin__meta" }, N.resumenAsignacion(r)),
      listaReporte("Sin cuenta en Taudux", r.sin_cuenta, "edu-admin__sin-cuenta"),
      listaReporte("Inscritos", r.asignados.map((a) => (a.reactivada ? `${a.email} (reactivado)` : a.email))),
      listaReporte("Ya estaban inscritos (no se movieron)",
        r.ya_inscritos.map((y) => `${y.email} — ${y.grupo_id === datos.grupo.id ? "en este grupo" : y.grupo_nombre}`)));
    reporte.hidden = false;
  }

  // --- Docentes --------------------------------------------------------------

  function pintarDocentes() {
    const { docentes } = datos.personas;
    const lista = el("eduDocentesLista");
    if (docentes.length === 0) {
      lista.replaceChildren(h("p", { className: "edu-admin__vacio" }, "Este grupo no tiene docentes."));
      return;
    }
    lista.replaceChildren(h("ul", { className: "edu-admin__personas" }, docentes.map((d) => h("li", {},
      h("span", {}, d.nombre || d.email, d.nombre ? h("span", { className: "edu-admin__secundario" }, d.email) : null),
      h("button", {
        type: "button", className: "button button--outline", dataset: { quitar: d.user_id },
      }, "Quitar")))));
  }

  // --- Datos -----------------------------------------------------------------

  async function recargar() {
    datos = await servicio.leerGrupo(datos.grupo.id);
    pintarTodo();
  }

  function pintarTodo() {
    pintarCabecera();
    pintarAlumnos();
    pintarDocentes();
  }

  function conectar() {
    conectarPestanas();

    el("eduAlumnosLista").addEventListener("change", (evento) => {
      const select = evento.target.closest("select[data-mover]");
      if (!select || !select.value) return;
      const alumno = datos.personas.alumnos.find((a) => a.inscripcion_id === select.dataset.mover);
      const destino = datos.destinos.find((g) => g.id === select.value);
      select.value = "";
      if (!alumno || !destino) return;
      accion(async () => {
        const confirmado = await confirmarConTexto({
          titulo: `¿Mover a ${alumno.nombre || alumno.email} a «${destino.nombre}»?`,
          mensaje: "Su progreso y sus envíos se van con él.",
          etiquetaConfirmar: "Mover",
          etiquetaCancelar: "Cancelar",
        });
        if (!confirmado) return;
        await servicio.moverInscripcion(alumno.inscripcion_id, destino.id);
        await recargar();
        mostrarToast(`${alumno.email} ahora está en «${destino.nombre}».`, "success");
      });
    });

    el("eduAlumnosLista").addEventListener("click", (evento) => {
      const boton = evento.target.closest("button[data-baja]");
      if (!boton) return;
      const alumno = datos.personas.alumnos.find((a) => a.inscripcion_id === boton.dataset.baja);
      if (!alumno) return;
      accion(async () => {
        const confirmado = await confirmarConTexto({
          titulo: `¿Dar de baja a ${alumno.nombre || alumno.email}?`,
          mensaje: "Deja de ver el curso. Su progreso y sus envíos se conservan por si vuelve.",
          etiquetaConfirmar: "Dar de baja",
          etiquetaCancelar: "Cancelar",
        });
        if (!confirmado) return;
        await servicio.darBaja(alumno.inscripcion_id);
        await recargar();
        mostrarToast(`${alumno.email} quedó de baja.`, "success");
      });
    });

    el("eduAsignarCorreos").addEventListener("input", contarCorreos);
    el("eduAsignarForm").addEventListener("submit", (evento) => {
      evento.preventDefault();
      const correos = N.separarCorreos(el("eduAsignarCorreos").value);
      if (correos.length === 0) {
        el("eduAsignarCorreos").focus();
        mostrarToast("Pega al menos un correo.", "error");
        return;
      }
      accion(async () => {
        const reporte = await servicio.asignarCorreos(datos.grupo.id, correos);
        pintarReporte(reporte);
        // En el campo quedan solo los que faltan: los que no tienen cuenta.
        el("eduAsignarCorreos").value = reporte.sin_cuenta.join("\n");
        contarCorreos();
        await recargar();
        mostrarToast(N.resumenAsignacion(reporte), reporte.sin_cuenta.length ? "warning" : "success");
      });
    });

    el("eduDocenteForm").addEventListener("submit", (evento) => {
      evento.preventDefault();
      const correo = el("eduDocenteCorreo").value.trim();
      el("eduDocenteError").hidden = true;
      if (!correo) {
        el("eduDocenteCorreo").focus();
        return;
      }
      accion(async () => {
        const r = await servicio.asignarDocente(datos.grupo.id, correo);
        if (r.resultado === "sin_cuenta") {
          el("eduDocenteError").textContent =
            "No hay ninguna cuenta con ese correo. Pide a la persona que se registre en taudux.com y vuelve a intentarlo.";
          el("eduDocenteError").hidden = false;
          return;
        }
        el("eduDocenteCorreo").value = "";
        await recargar();
        mostrarToast(r.resultado === "ya_asignado" ? "Esa persona ya era docente del grupo." : "Docente agregado.", "success");
      });
    });

    el("eduDocentesLista").addEventListener("click", (evento) => {
      const boton = evento.target.closest("button[data-quitar]");
      if (!boton) return;
      const docente = datos.personas.docentes.find((d) => d.user_id === boton.dataset.quitar);
      if (!docente) return;
      accion(async () => {
        const confirmado = await confirmarConTexto({
          titulo: `¿Quitar a ${docente.nombre || docente.email} como docente?`,
          mensaje: "Deja de ver el progreso de este grupo. Puedes volver a agregarlo.",
          etiquetaConfirmar: "Quitar",
          etiquetaCancelar: "Cancelar",
        });
        if (!confirmado) return;
        await servicio.quitarDocente(datos.grupo.id, docente.user_id);
        await recargar();
        mostrarToast("Docente quitado.", "success");
      });
    });
  }

  arrancar({ pagina: "educacion_grupo_admin", tituloError: "No se pudo abrir el grupo" }, async (s) => {
    servicio = s;
    const grupoId = parametro("grupo");
    if (!grupoId) {
      mostrarError("Falta el grupo en la dirección. Vuelve a la lista de grupos y elige uno.");
      return;
    }
    datos = await servicio.leerGrupo(grupoId);
    if (!datos) {
      mostrarError("Ese grupo no existe o ya no está. Vuelve a la lista de cursos.");
      return;
    }
    pintarTodo();
    el("eduGrupoCuerpo").hidden = false;
    conectar();
  });
})();
