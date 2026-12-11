/*
  Lo común a las pantallas de admin de Educación: el arranque de admin,
  el servicio ya creado, un constructor de nodos (todo el texto entra por
  textContent, nunca por innerHTML) y los formatos de fecha.

  Depende de admin-startup.js, educacion-admin.nucleo.js y
  educacion-admin.service.js.
*/
(function (raiz) {
  "use strict";

  const RUTAS = Object.freeze({
    cursos: "/app/features/educacion/admin/cursos.html",
    curso: (slug) => `/app/features/educacion/admin/curso.html?curso=${encodeURIComponent(slug)}`,
    cargar: (slug) => `/app/features/educacion/admin/cargar.html${slug ? `?curso=${encodeURIComponent(slug)}` : ""}`,
    verificar: (versionId) => `/app/features/educacion/admin/cargar.html?version=${encodeURIComponent(versionId)}`,
    vistaPrevia: (versionId) => `/app/features/educacion/admin/vista-previa.html?version=${encodeURIComponent(versionId)}`,
    grupos: (slug) => `/app/features/educacion/admin/grupos.html?curso=${encodeURIComponent(slug)}`,
    grupo: (grupoId) => `/app/features/educacion/admin/grupo.html?grupo=${encodeURIComponent(grupoId)}`,
  });

  const formatoFecha = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric" });

  function fecha(valor) {
    return valor ? formatoFecha.format(new Date(valor)) : "—";
  }

  /** h("a", { href, className }, "texto", otroNodo): hijos de texto como textContent. */
  function h(etiqueta, propiedades, ...hijos) {
    const nodo = document.createElement(etiqueta);
    for (const [clave, valor] of Object.entries(propiedades || {})) {
      if (valor === undefined || valor === null || valor === false) continue;
      if (clave === "dataset") Object.assign(nodo.dataset, valor);
      else if (clave in nodo && clave !== "list") nodo[clave] = valor;
      else nodo.setAttribute(clave, valor === true ? "" : valor);
    }
    for (const hijo of hijos.flat()) {
      if (hijo === null || hijo === undefined || hijo === false) continue;
      nodo.append(hijo instanceof Node ? hijo : String(hijo));
    }
    return nodo;
  }

  function parametro(nombre) {
    return new URLSearchParams(window.location.search).get(nombre);
  }

  /**
   * Arranque de admin de cada pantalla: exige sesión y rol, revela el
   * contenido y llama a `iniciar(servicio)`.
   */
  async function arrancar({ pagina, tituloError }, iniciar) {
    const arranque = crearArranqueAdmin({ pagina, tituloError, rutaRechazo: "/" });
    const inicio = arranque.iniciarTiempo();
    if (!(await arranque.asegurarAdmin(inicio))) return;
    arranque.revelar();
    try {
      await iniciar(crearServicioEducacionAdmin(supabaseClient));
    } catch (error) {
      console.warn(`[${pagina}]`, error);
      arranque.reportarFallo("carga_inicial", error, inicio, "load_failed");
      mostrarToast(EducacionAdmin.mensajeDeError(error), "error");
    }
  }

  raiz.EducacionAdminUI = Object.freeze({ RUTAS, fecha, h, parametro, arrancar });
})(typeof globalThis !== "undefined" ? globalThis : this);
