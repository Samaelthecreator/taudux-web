/*
  Grupos de un curso autoprogresivo (Administración · Educación, maqueta 3):
  la lista con modo, docentes y alumnos activos, crear un grupo y archivarlo
  o reactivarlo.

  El grupo abierto (autoinscripción) se marca pero no se administra aquí: es
  de F3b. Crear y archivar son escrituras directas que permite
  edu_grupos_write_admin (0055).

  Depende de educacion-admin.ui.js (y lo que este pide) y confirm-dialog.js.
*/
(() => {
  "use strict";

  const { RUTAS, h, parametro, arrancar } = EducacionAdminUI;
  const N = EducacionAdmin;
  const el = (id) => document.getElementById(id);

  let servicio;
  let curso; // { id, slug, titulo, estado }
  let grupos = [];
  let ocupado = false;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  function mostrarError(texto) {
    el("eduGruposError").textContent = texto;
    el("eduGruposError").hidden = false;
  }

  async function accion(fn) {
    if (ocupado) return;
    ocupado = true;
    try {
      await fn();
    } catch (error) {
      console.warn("[educacion_grupos_admin]", error);
      mostrarToast(N.mensajeDeError(error), "error");
    } finally {
      ocupado = false;
    }
  }

  function etiquetasDe(grupo) {
    return [
      grupo.es_abierto ? h("span", { className: "edu-admin__etiqueta" }, "Abierto") : null,
      grupo.archivado ? h("span", { className: "edu-admin__etiqueta edu-admin__etiqueta--aviso" }, "Archivado") : null,
    ];
  }

  function accionesDe(grupo) {
    const botones = [h("a", { className: "button button--outline", href: RUTAS.grupo(grupo.id) }, "Abrir")];
    if (!grupo.es_abierto) {
      botones.push(h("button", {
        type: "button", className: "button button--outline", dataset: { grupo: grupo.id },
      }, grupo.archivado ? "Reactivar" : "Archivar"));
    }
    return h("div", { className: "edu-admin__fila-acciones" }, botones);
  }

  function pintar() {
    const activos = grupos.filter((g) => !g.archivado).length;
    el("eduGruposMeta").textContent = `${curso.titulo} · ${plural(activos, "grupo vigente", "grupos vigentes")}`;
    const lista = el("eduGruposLista");
    if (grupos.length === 0) {
      lista.replaceChildren(h("p", { className: "edu-admin__vacio" },
        "Este curso todavía no tiene grupos. Crea el primero para asignar alumnos."));
      return;
    }
    lista.replaceChildren(h("table", { className: "edu-admin__tabla" },
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, "Grupo"),
        h("th", { scope: "col" }, "Modo"),
        h("th", { scope: "col", className: "edu-admin__cifra" }, "Docentes"),
        h("th", { scope: "col", className: "edu-admin__cifra" }, "Alumnos"),
        h("th", { scope: "col" }, "Acciones"))),
      h("tbody", {}, grupos.map((g) => h("tr", {},
        h("td", {},
          h("a", { href: RUTAS.grupo(g.id) }, g.nombre), " ", etiquetasDe(g),
          g.institucion ? h("span", { className: "edu-admin__secundario" }, g.institucion) : null),
        h("td", {}, N.textoModo(g.modo_navegacion)),
        h("td", { className: "edu-admin__cifra" }, g.es_abierto ? "—" : String(g.docentes)),
        h("td", { className: "edu-admin__cifra" }, String(g.alumnos)),
        h("td", {}, accionesDe(g)))))));
  }

  async function recargar() {
    grupos = await servicio.listarGrupos(curso.id);
    pintar();
  }

  function conectar() {
    el("eduGruposLista").addEventListener("click", (evento) => {
      const boton = evento.target.closest("button[data-grupo]");
      if (!boton) return;
      const grupo = grupos.find((g) => g.id === boton.dataset.grupo);
      if (!grupo) return;
      accion(async () => {
        const archivar = !grupo.archivado;
        if (archivar) {
          const confirmado = await confirmarConTexto({
            titulo: `¿Archivar «${grupo.nombre}»?`,
            mensaje: `${plural(grupo.alumnos, "alumno activo conserva", "alumnos activos conservan")} el acceso. ` +
              "No se podrán asignar alumnos ni docentes nuevos hasta reactivarlo.",
            etiquetaConfirmar: "Archivar",
            etiquetaCancelar: "Cancelar",
          });
          if (!confirmado) return;
        }
        await servicio.actualizarGrupo(grupo.id, { archivado: archivar });
        await recargar();
        mostrarToast(archivar ? "Grupo archivado." : "Grupo reactivado.", "success");
      });
    });

    el("eduGrupoNuevo").addEventListener("submit", (evento) => {
      evento.preventDefault();
      const formulario = evento.currentTarget;
      const nombre = el("eduGrupoNombre").value.trim();
      if (!nombre) {
        el("eduGrupoNombre").focus();
        mostrarToast("Escribe el nombre del grupo.", "error");
        return;
      }
      accion(async () => {
        const nuevo = await servicio.crearGrupo(curso.id, {
          nombre,
          institucion: el("eduGrupoInstitucion").value,
          modo_navegacion: el("eduGrupoModo").value,
        });
        formulario.reset();
        await recargar();
        mostrarToast(`Grupo «${nombre}» creado.`, "success");
        const enlace = el("eduGruposLista").querySelector(`a[href="${RUTAS.grupo(nuevo.id)}"]`);
        if (enlace) enlace.focus();
      });
    });
  }

  arrancar({ pagina: "educacion_grupos_admin", tituloError: "No se pudieron abrir los grupos" }, async (s) => {
    servicio = s;
    const slug = parametro("curso");
    if (!slug) {
      mostrarError("Falta el curso en la dirección. Vuelve a la lista de cursos y elige uno.");
      return;
    }
    const datos = await servicio.leerCurso(slug);
    if (!datos) {
      mostrarError("Ese curso no existe o ya no está. Vuelve a la lista de cursos.");
      return;
    }
    curso = datos.curso;
    document.title = `Grupos · ${curso.titulo} | Taudux`;
    el("eduGruposCurso").textContent = curso.titulo;
    el("eduGruposCurso").href = RUTAS.curso(curso.slug);
    await recargar();
    el("eduGruposCuerpo").hidden = false;
    conectar();
  });
})();
