/*
  Cargar versión (Administración · Educación, maqueta 2; especificación §7.1):
  un asistente de cinco pasos.

    1 Subir      el .zip va directo del navegador a edu-paquetes.
    2 Revisar    edu-cargar-curso con simular: true valida sin guardar nada.
    3 Comparar   pasos nuevos, quitados y cambios de tipo frente a la vigente;
                 «Cargar versión» llama otra vez con simular: false.
    4 Vista      vista previa y «Verificar soluciones» en este navegador
                 (verificacion.js + el Worker de Pyodide); el resultado se
                 guarda con edu_guardar_verificacion.
    5 Publicar   edu_publicar_version, que exige la verificación en verde.

  Con ?curso=<slug> el .zip tiene que ser de ese curso. Con ?version=<id>
  retoma una versión ya cargada en el paso 4 (es lo que abre «Verificar» en el
  detalle del curso, y lo que queda en la dirección tras cargar).

  Depende de educacion-admin.ui.js (y lo que este pide), practica.lenguajes.js
  y verificacion.js.
*/
(() => {
  "use strict";

  const { RUTAS, h, parametro, arrancar } = EducacionAdminUI;
  const N = EducacionAdmin;
  const el = (id) => document.getElementById(id);

  let servicio;
  const estado = {
    slugPedido: parametro("curso"),
    ruta: null, // cargas/<uuid>.zip ya subido
    reporte: null, // respuesta de simular
    versionId: null,
    curso: null, // { slug, titulo, inscritos, vigente }
    version: null, // fila de edu_versiones
  };

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  // --- Pasos ------------------------------------------------------------------

  function irAPaso(numero) {
    for (const seccion of document.querySelectorAll("[data-seccion]")) {
      seccion.hidden = Number(seccion.dataset.seccion) !== numero;
    }
    for (const item of el("eduCargaPasos").children) {
      const paso = Number(item.dataset.paso);
      if (paso === numero) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
      item.toggleAttribute("data-hecho", paso < numero);
    }
  }

  function error(id, texto) {
    el(id).textContent = texto || "";
    el(id).hidden = !texto;
  }

  function filaReporte(tipo, ruta, mensaje) {
    const modificador = tipo === "Error" ? "error" : "aviso";
    return h("li", {},
      h("span", { className: `edu-admin__etiqueta edu-admin__etiqueta--${modificador}` }, tipo),
      h("div", {},
        ruta ? h("code", {}, ruta) : null,
        h("p", { className: "edu-carga__mensaje" }, mensaje)));
  }

  function nombreCurso(slug, titulo) {
    el("eduCargaCurso").textContent = titulo || slug;
    el("eduCargaCurso").href = RUTAS.curso(slug);
  }

  // --- 1 y 2: subir y revisar ----------------------------------------------------

  async function subir(archivo) {
    error("eduCargaError1", null);
    const motivo = N.revisarArchivo(archivo);
    if (motivo) return error("eduCargaError1", motivo);
    const subiendo = el("eduCargaSubiendo");
    el("eduCargaArchivo").disabled = true;
    try {
      subiendo.textContent = `Subiendo ${archivo.name}…`;
      estado.ruta = await servicio.subirPaquete(archivo, N.rutaDeCarga(crypto.randomUUID()));
      subiendo.textContent = "Revisando el paquete…";
      const reporte = await servicio.cargar(estado.ruta, true);
      subiendo.textContent = "";
      pintarReporte(archivo.name, reporte);
      irAPaso(2);
    } catch (fallo) {
      subiendo.textContent = "";
      error("eduCargaError1", fallo.code === "subida_fallida"
        ? "No se pudo subir el .zip. Revisa tu conexión y vuelve a intentarlo."
        : N.mensajeDeError(fallo));
    } finally {
      el("eduCargaArchivo").disabled = false;
      el("eduCargaArchivo").value = "";
    }
  }

  function pintarReporte(nombreArchivo, reporte) {
    estado.reporte = reporte;
    const r = reporte.resumen;
    el("eduReporteResumen").textContent = r
      ? `${nombreArchivo} · ${plural(r.bloques, "bloque", "bloques")} · ${plural(r.pasos, "paso", "pasos")} · ${plural(r.tests, "test", "tests")}`
      : nombreArchivo;

    const errores = [...(reporte.errores || [])];
    // Con ?curso= el .zip tiene que ser de ese curso: otro slug crearía o
    // cambiaría otro curso sin que nadie lo note.
    if (r && estado.slugPedido && r.slug !== estado.slugPedido) {
      errores.unshift({
        codigo: "otro_curso",
        ruta: "curso.yaml",
        mensaje: `Este .zip es del curso «${r.slug}», no de «${estado.slugPedido}». Súbelo desde «Cargar curso nuevo» o desde su propio curso.`,
      });
    }
    const comparacion = N.compararCarga(reporte);
    const advertencias = comparacion.otras;
    el("eduReporteTitulo").textContent = errores.length
      ? `${plural(errores.length, "error", "errores")}. Corrígelos en el paquete y vuelve a subirlo.`
      : advertencias.length
        ? `Sin errores, con ${plural(advertencias.length, "advertencia", "advertencias")}.`
        : "Sin errores ni advertencias.";
    el("eduReporteTitulo").className = errores.length ? "edu-admin__error" : "";
    el("eduReporte").replaceChildren(
      ...errores.map((e) => filaReporte("Error", e.ruta, e.mensaje)),
      ...advertencias.map((a) => filaReporte("Advertencia", a.ruta, a.mensaje)));
    el("eduReporteContinuar").hidden = errores.length > 0;
    pintarComparacion(comparacion, r);
  }

  // --- 3: comparar y cargar -----------------------------------------------------

  function pintarComparacion(c, resumen) {
    const version = estado.reporte && estado.reporte.version_vigente;
    el("eduComparaTitulo").textContent = c.primera
      ? `Primera versión del curso «${resumen ? resumen.slug : ""}»: todos sus pasos son nuevos.`
      : `Frente a la vigente ${version.version || `#${version.numero}`}.`;
    el("eduComparaNuevos").textContent = c.nuevos.length;
    el("eduComparaTipo").textContent = c.tipoCambiado.length;
    el("eduComparaQuitados").textContent = c.quitados.length;
    el("eduComparaDetalle").replaceChildren(
      ...c.quitados.map((q) => filaReporte("Quitado", q.clave, q.mensaje)),
      ...c.tipoCambiado.map((t) => filaReporte("Cambia de tipo", t.clave, t.mensaje)),
      ...(c.primera ? [] : c.nuevos.map((clave) => filaReporte("Nuevo", clave, "Paso que la vigente no tiene."))));
  }

  async function cargarVersion() {
    error("eduCargaError3", null);
    const boton = el("eduComparaCargar");
    boton.disabled = true;
    el("eduComparaCargando").textContent = "Guardando la versión…";
    try {
      const respuesta = await servicio.cargar(estado.ruta, false);
      if (!respuesta.ok) {
        // Algo cambió entre simular y cargar (otra carga del mismo .zip, por ejemplo).
        pintarReporte(estado.ruta, respuesta);
        irAPaso(2);
        return;
      }
      // Recargar la página retoma en el paso 4 de esta versión.
      history.replaceState(null, "", RUTAS.verificar(respuesta.version.version_id));
      await abrirVersion(respuesta.version.version_id);
    } catch (fallo) {
      error("eduCargaError3", N.mensajeDeError(fallo));
    } finally {
      boton.disabled = false;
      el("eduComparaCargando").textContent = "";
    }
  }

  // --- 4: vista previa y verificar ------------------------------------------------

  async function abrirVersion(versionId) {
    const datos = await servicio.leerVersion(versionId);
    if (!datos) {
      error("eduCargaError1", "Esa versión no existe. Vuelve al curso y elige otra.");
      irAPaso(1);
      return;
    }
    estado.versionId = versionId;
    estado.version = datos.version;
    const detalle = datos.curso && await servicio.leerCurso(datos.curso.slug);
    estado.curso = detalle ? detalle.curso : datos.curso;
    estado.vigente = detalle ? detalle.versiones.find((v) => v.id === detalle.curso.version_vigente_id) : null;
    nombreCurso(estado.curso.slug, estado.curso.titulo);
    el("eduVistaPrevia").href = RUTAS.vistaPrevia(versionId);
    el("eduPublicarDespues").href = RUTAS.curso(estado.curso.slug);
    el("eduVolverCurso").href = RUTAS.curso(estado.curso.slug);

    if (datos.version.estado !== "cargada") {
      irAPaso(4);
      el("eduVerificar").hidden = true;
      el("eduIrPublicar").hidden = true;
      el("eduVerificarEstado").textContent = datos.version.estado === "publicada"
        ? "Esta versión ya está publicada."
        : "Esta versión está retirada: ya no se puede publicar.";
      return;
    }
    if (datos.version.verificacion) pintarVerificacion(datos.version.verificacion);
    irAPaso(4);
  }

  function pintarVerificacion(resultado) {
    el("eduVerificarEstado").textContent = N.resumenVerificacion(resultado);
    el("eduVerificarEstado").className = resultado.aprobada ? "edu-admin__meta" : "edu-admin__error";
    el("eduVerificarErrores").replaceChildren(
      ...(resultado.errores || []).map((e) => filaReporte("Error", e.paso_clave, `${e.codigo}: ${e.mensaje}`)));
    el("eduIrPublicar").disabled = !resultado.aprobada;
  }

  async function verificar() {
    const boton = el("eduVerificar");
    const progreso = el("eduVerificarProgreso");
    boton.disabled = true;
    el("eduIrPublicar").disabled = true;
    el("eduVerificarErrores").replaceChildren();
    el("eduVerificarEstado").className = "edu-admin__meta";
    el("eduVerificarEstado").textContent = "Cargando Python…";
    const runtime = LENGUAJES_PRACTICA.find((l) => l.id === "python").runtime;
    const evaluador = EducacionVerificacion.crearEvaluador({ runtime });
    try {
      const paquete = N.armarPaquete(await servicio.leerVersion(estado.versionId));
      const resultado = await EducacionVerificacion.verificarVersion(paquete, {
        evaluador,
        pyodide: N.versionPyodide(runtime.url),
        alAvanzar(hechos, total) {
          progreso.hidden = false;
          progreso.max = total;
          progreso.value = hechos;
          el("eduVerificarEstado").textContent = `Verificando: ${hechos} de ${total} pasos.`;
        },
      });
      await servicio.guardarVerificacion(estado.versionId, resultado);
      estado.version = { ...estado.version, verificacion: resultado };
      pintarVerificacion(resultado);
    } catch (fallo) {
      console.warn("[educacion_cargar_admin] verificar:", fallo);
      el("eduVerificarEstado").className = "edu-admin__error";
      el("eduVerificarEstado").textContent = fallo && fallo.code
        ? N.mensajeDeError(fallo)
        : "No se pudo correr la verificación (¿se cortó la descarga de Python?). Inténtalo de nuevo.";
    } finally {
      evaluador.terminar();
      progreso.hidden = true;
      boton.disabled = false;
    }
  }

  // --- 5: publicar --------------------------------------------------------------------

  function prepararPublicar() {
    const nombre = estado.version.version_contenido || `#${estado.version.numero}`;
    el("eduPublicarPregunta").textContent = `¿Publicar la versión ${nombre}?`;
    const inscritos = estado.curso.inscritos || 0;
    el("eduPublicarDetalle").textContent =
      `${plural(inscritos, "alumno inscrito la verá", "alumnos inscritos la verán")} en su próxima visita.` +
      (estado.vigente ? ` La ${estado.vigente.version_contenido || `#${estado.vigente.numero}`} queda en el historial.` : "");
    irAPaso(5);
  }

  async function publicar() {
    error("eduCargaError5", null);
    el("eduPublicar").disabled = true;
    try {
      await servicio.publicar(estado.versionId);
      el("eduPublicarAcciones").hidden = true;
      el("eduPublicado").hidden = false;
      el("eduCargaPasos").lastElementChild.toggleAttribute("data-hecho", true);
    } catch (fallo) {
      error("eduCargaError5", N.mensajeDeError(fallo));
    } finally {
      el("eduPublicar").disabled = false;
    }
  }

  // --- Eventos --------------------------------------------------------------------------

  function conectar() {
    const entrada = el("eduCargaArchivo");
    const zona = el("eduCargaSoltar");
    entrada.addEventListener("change", () => subir(entrada.files[0]));
    zona.addEventListener("dragover", (evento) => {
      evento.preventDefault();
      zona.toggleAttribute("data-encima", true);
    });
    zona.addEventListener("dragleave", () => zona.toggleAttribute("data-encima", false));
    zona.addEventListener("drop", (evento) => {
      evento.preventDefault();
      zona.toggleAttribute("data-encima", false);
      if (!entrada.disabled) subir(evento.dataTransfer.files[0]);
    });
    for (const boton of document.querySelectorAll('[data-accion="otro"]')) {
      boton.addEventListener("click", () => irAPaso(1));
    }
    el("eduReporteContinuar").addEventListener("click", () => irAPaso(3));
    el("eduComparaCargar").addEventListener("click", cargarVersion);
    el("eduVerificar").addEventListener("click", verificar);
    el("eduIrPublicar").addEventListener("click", prepararPublicar);
    el("eduPublicar").addEventListener("click", publicar);
  }

  arrancar({ pagina: "educacion_cargar_admin", tituloError: "No se pudo abrir la carga" }, async (s) => {
    servicio = s;
    conectar();
    const versionId = parametro("version");
    if (versionId) {
      await abrirVersion(versionId);
      return;
    }
    if (estado.slugPedido) {
      const detalle = await servicio.leerCurso(estado.slugPedido);
      if (detalle) nombreCurso(detalle.curso.slug, detalle.curso.titulo);
    }
    irAPaso(1);
  });
})();
