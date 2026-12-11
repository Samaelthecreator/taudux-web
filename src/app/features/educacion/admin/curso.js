/*
  Detalle de un curso autoprogresivo (Administración · Educación, maqueta 1):
  estado y visibilidad, y sus versiones con vista previa, verificar, publicar
  y retirar.

  Publicar exige la verificación en verde (edu_publicar_version la vuelve a
  exigir en la base). Los grupos tienen su propia pantalla (F3); el panel llega en F5.

  Depende de educacion-admin.ui.js (y lo que este pide) y confirm-dialog.js.
*/
(() => {
  "use strict";

  const { RUTAS, fecha, h, parametro, arrancar } = EducacionAdminUI;
  const N = EducacionAdmin;
  const el = (id) => document.getElementById(id);
  const NIVELES = Object.freeze({ principiante: "principiante", intermedio: "intermedio", avanzado: "avanzado" });

  let servicio;
  let datos; // { curso, versiones }
  let ocupado = false;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const nombreVersion = (v) => v.version_contenido || `#${v.numero}`;

  function mostrarError(texto) {
    el("eduCursoError").textContent = texto;
    el("eduCursoError").hidden = false;
  }

  async function accion(fn) {
    if (ocupado) return;
    ocupado = true;
    try {
      await fn();
    } catch (error) {
      console.warn("[educacion_curso_admin]", error);
      mostrarToast(N.mensajeDeError(error), "error");
    } finally {
      ocupado = false;
    }
  }

  function pintarCabecera({ curso }) {
    document.title = `${curso.titulo} | Taudux`;
    el("eduCursoTitulo").textContent = curso.titulo;
    const partes = [
      curso.duracion_horas ? `${curso.duracion_horas} h` : null,
      NIVELES[curso.nivel] || null,
      curso.area ? `área: ${curso.area.nombre}` : null,
      plural(curso.inscritos, "inscrito", "inscritos"),
      plural(curso.grupos, "grupo", "grupos"),
    ].filter(Boolean);
    el("eduCursoMeta").textContent = partes.join(" · ");
    el("eduCursoCargar").href = RUTAS.cargar(curso.slug);
    el("eduCursoGrupos").href = RUTAS.grupos(curso.slug);
    el("eduCursoAcciones").hidden = false;

    const estado = el("eduCursoEstado");
    estado.textContent = N.textoEstadoCurso(curso.estado);
    estado.className = `edu-admin__etiqueta${curso.estado === "publicado" ? " edu-admin__etiqueta--ok"
      : curso.estado === "archivado" ? " edu-admin__etiqueta--aviso" : ""}`;
    el("eduCursoArchivar").textContent = curso.estado === "archivado" ? "Reactivar curso" : "Archivar curso";
    el("eduCursoVisibilidad").value = curso.visibilidad;
  }

  function etiquetaVersion(version, vigenteId) {
    const texto = N.textoEstadoVersion(version, vigenteId);
    const modificador = texto === "Vigente" || N.puedePublicar(version) ? " edu-admin__etiqueta--ok"
      : version.estado === "cargada" && version.verificacion ? " edu-admin__etiqueta--error"
        : version.estado === "cargada" ? " edu-admin__etiqueta--aviso" : "";
    return h("span", { className: `edu-admin__etiqueta${modificador}` }, texto);
  }

  function accionesDe(version) {
    const botones = [h("a", { className: "button button--outline", href: RUTAS.vistaPrevia(version.id) }, "Vista previa")];
    if (version.estado === "cargada") {
      botones.push(h("a", { className: "button button--outline", href: RUTAS.verificar(version.id) }, "Verificar"));
      botones.push(h("button", {
        type: "button",
        className: "button button--glow",
        disabled: !N.puedePublicar(version),
        title: N.puedePublicar(version) ? null : "Primero verifica las soluciones",
        dataset: { accion: "publicar", version: version.id },
      }, "Publicar"));
    }
    if (version.estado !== "retirada") {
      botones.push(h("button", {
        type: "button", className: "button button--outline", dataset: { accion: "retirar", version: version.id },
      }, version.estado === "cargada" ? "Descartar" : "Retirar"));
    }
    return h("div", { className: "edu-admin__fila-acciones" }, botones);
  }

  function pintarVersiones({ curso, versiones }) {
    const lista = el("eduVersionesLista");
    if (versiones.length === 0) {
      lista.replaceChildren(h("p", { className: "edu-admin__vacio" }, "Este curso todavía no tiene versiones."));
      return;
    }
    lista.replaceChildren(h("table", { className: "edu-admin__tabla" },
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, "Versión"),
        h("th", { scope: "col" }, "Fecha"),
        h("th", { scope: "col" }, "Autor"),
        h("th", { scope: "col" }, "Notas"),
        h("th", { scope: "col" }, "Estado"),
        h("th", { scope: "col" }, "Acciones"))),
      h("tbody", {}, versiones.map((v) => h("tr", {},
        h("td", {}, nombreVersion(v), h("span", { className: "edu-admin__secundario" }, `carga #${v.numero}`)),
        h("td", {}, fecha(v.publicada_en || v.cargada_en)),
        h("td", {}, v.autor || "—"),
        h("td", {}, v.notas_cambios || "—"),
        h("td", {}, etiquetaVersion(v, curso.version_vigente_id)),
        h("td", {}, accionesDe(v)))))));
  }

  async function recargar() {
    datos = await servicio.leerCurso(datos.curso.slug);
    pintarCabecera(datos);
    pintarVersiones(datos);
  }

  function mensajeRetirar(version) {
    const { curso, versiones } = datos;
    if (version.estado === "cargada") {
      return "La versión cargada se descarta y ya no se podrá publicar. Lo publicado no cambia.";
    }
    if (version.id !== curso.version_vigente_id) {
      return "Es una versión anterior: los alumnos no la ven. Queda en el historial como retirada.";
    }
    const anterior = versiones.find((v) => v.estado === "publicada" && v.id !== version.id);
    if (anterior) {
      return `Es la versión vigente. Los alumnos pasarán a ver la ${nombreVersion(anterior)}.`;
    }
    return `Es la versión vigente y no hay otra publicada. ${plural(curso.inscritos, "alumno inscrito dejará", "alumnos inscritos dejarán")} ` +
      "de ver el curso hasta que publiques otra versión.";
  }

  function conectar() {
    el("eduVersionesLista").addEventListener("click", (evento) => {
      const boton = evento.target.closest("button[data-accion]");
      if (!boton) return;
      const version = datos.versiones.find((v) => v.id === boton.dataset.version);
      if (!version) return;
      accion(async () => {
        if (boton.dataset.accion === "publicar") {
          const vigente = datos.versiones.find((v) => v.id === datos.curso.version_vigente_id);
          const confirmado = await confirmarConTexto({
            titulo: `¿Publicar la versión ${nombreVersion(version)}?`,
            mensaje: `${plural(datos.curso.inscritos, "alumno inscrito la verá", "alumnos inscritos la verán")} en su próxima visita.` +
              (vigente ? ` La ${nombreVersion(vigente)} queda en el historial.` : ""),
            etiquetaConfirmar: "Publicar",
            etiquetaCancelar: "Todavía no",
          });
          if (!confirmado) return;
          await servicio.publicar(version.id);
          await recargar();
          mostrarToast(`Versión ${nombreVersion(version)} publicada.`, "success");
        } else {
          const descartar = version.estado === "cargada";
          const confirmado = await confirmarConTexto({
            titulo: `¿${descartar ? "Descartar" : "Retirar"} la versión ${nombreVersion(version)}?`,
            mensaje: mensajeRetirar(version),
            etiquetaConfirmar: descartar ? "Descartar versión" : "Retirar versión",
            etiquetaCancelar: "Cancelar",
          });
          if (!confirmado) return;
          await servicio.retirar(version.id);
          await recargar();
          mostrarToast(`Versión ${nombreVersion(version)} ${descartar ? "descartada" : "retirada"}.`, "success");
        }
      });
    });

    el("eduCursoArchivar").addEventListener("click", () => accion(async () => {
      const { curso } = datos;
      const archivar = curso.estado !== "archivado";
      // Al reactivar vuelve a donde estaría sin archivar: publicado si tiene vigente.
      const estado = archivar ? "archivado" : curso.version_vigente_id ? "publicado" : "borrador";
      if (archivar) {
        const confirmado = await confirmarConTexto({
          titulo: `¿Archivar «${curso.titulo}»?`,
          mensaje: "Deja de aceptar inscripciones; los inscritos conservan el acceso. Puedes reactivarlo cuando quieras.",
          etiquetaConfirmar: "Archivar",
          etiquetaCancelar: "Cancelar",
        });
        if (!confirmado) return;
      }
      await servicio.actualizarCurso(curso.id, { estado });
      await recargar();
      mostrarToast(archivar ? "Curso archivado." : "Curso reactivado.", "success");
    }));

    el("eduCursoVisibilidad").addEventListener("change", (evento) => {
      const visibilidad = evento.target.value;
      accion(async () => {
        try {
          await servicio.actualizarCurso(datos.curso.id, { visibilidad });
          await recargar();
          mostrarToast(`El curso ahora es ${N.textoVisibilidad(visibilidad).toLowerCase()}.`, "success");
        } catch (error) {
          evento.target.value = datos.curso.visibilidad;
          throw error;
        }
      });
    });
  }

  arrancar({ pagina: "educacion_curso_admin", tituloError: "No se pudo abrir el curso" }, async (s) => {
    servicio = s;
    const slug = parametro("curso");
    if (!slug) {
      mostrarError("Falta el curso en la dirección. Vuelve a la lista de cursos y elige uno.");
      return;
    }
    datos = await servicio.leerCurso(slug);
    if (!datos) {
      mostrarError("Ese curso no existe o ya no está. Vuelve a la lista de cursos.");
      return;
    }
    pintarCabecera(datos);
    pintarVersiones(datos);
    el("eduCursoCuerpo").hidden = false;
    conectar();
  });
})();
