/*
  Vista previa de una versión (Administración · Educación, §7.1 paso 4): el
  contenido tal como lo escribió el paquete, con pistas, soluciones y tests a
  la vista del admin. No es el reproductor del alumno (F4).

  El Markdown viene de un .zip, contenido externo: marked → DOMPurify →
  callouts e imágenes (EducacionAdmin.htmlSeguro) → innerHTML → KaTeX sobre
  el DOM, el orden fijado en F0 (L12). Las bibliotecas se bajan bajo demanda,
  con las mismas versiones fijas que las notas.

  Depende de educacion-admin.ui.js (y lo que este pide).
*/
(() => {
  "use strict";

  const { RUTAS, fecha, h, parametro, arrancar } = EducacionAdminUI;
  const N = EducacionAdmin;
  const el = (id) => document.getElementById(id);

  const CDN_MARKED = "https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js";
  const CDN_DOMPURIFY = "https://cdn.jsdelivr.net/npm/dompurify@3.5.1/dist/purify.min.js";
  const CDN_KATEX = "https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.js";
  const CDN_KATEX_ESTILO = "https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css";
  const CDN_KATEX_AUTO = "https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/contrib/auto-render.min.js";

  function cargarRecurso(etiqueta, atributos) {
    return new Promise((resolver, rechazar) => {
      const nodo = Object.assign(document.createElement(etiqueta), atributos);
      nodo.addEventListener("load", resolver);
      nodo.addEventListener("error", () => rechazar(new Error(`No se pudo cargar ${atributos.src || atributos.href}`)));
      document.head.append(nodo);
    });
  }

  async function cargarBibliotecas() {
    await Promise.all([
      cargarRecurso("script", { src: CDN_MARKED }),
      cargarRecurso("script", { src: CDN_DOMPURIFY }),
      cargarRecurso("link", { rel: "stylesheet", href: CDN_KATEX_ESTILO }),
      cargarRecurso("script", { src: CDN_KATEX }),
    ]);
    // auto-render necesita a katex ya cargado.
    await cargarRecurso("script", { src: CDN_KATEX_AUTO });
  }

  const sanitizar = (html) => DOMPurify.sanitize(html);

  function markdown(texto) {
    const nodo = h("div", { className: "edu-md" });
    nodo.innerHTML = N.htmlSeguro(texto, { marked, sanitizar, base: SUPABASE_URL });
    return nodo;
  }

  function codigo(texto) {
    return h("pre", { className: "edu-vista__codigo" }, h("code", {}, texto));
  }

  /** Título con `código` en línea, armado con nodos de texto. */
  function titulo(texto) {
    return N.partesDeTitulo(texto).map((parte) => (parte.codigo ? h("code", {}, parte.texto) : parte.texto));
  }

  function plegable(resumen, ...contenido) {
    return h("details", {}, h("summary", {}, resumen), ...contenido);
  }

  function etiquetasDe(paso) {
    const partes = [paso.tipo === "ejercicio" ? "Ejercicio" : "Teoría"];
    if (paso.nivel) partes.push(paso.nivel);
    if (paso.opcional) partes.push("opcional");
    if (paso.minutos) partes.push(`${paso.minutos} min`);
    return h("p", { className: "edu-admin__meta" }, `${partes.join(" · ")} · clave `, h("code", {}, paso.clave));
  }

  function pintarPaso(paso, numero) {
    const extras = [];
    if (paso.tipo === "ejercicio") {
      if (paso.codigo_inicial) extras.push(plegable("Código inicial", codigo(paso.codigo_inicial)));
      const visibles = paso.tests.filter((t) => t.visible).length;
      extras.push(plegable(`Tests (${paso.tests.length}, ${visibles} visibles)`,
        ...paso.tests.map((t) => h("div", {},
          h("p", { className: "edu-admin__meta" }, `${t.orden}. ${t.nombre || "test"} · ${t.visible ? "visible" : "oculto"}`),
          codigo(JSON.stringify(t.definicion, null, 2))))));
    }
    if (paso.pistas.length) {
      extras.push(plegable(`Pistas (${paso.pistas.length})`, ...paso.pistas.map(markdown)));
    }
    if (paso.solucion) {
      extras.push(plegable("Solución", codigo(paso.solucion.codigo),
        paso.solucion.explicacion_md ? markdown(paso.solucion.explicacion_md) : null));
    }
    return h("article", { className: "edu-vista__paso" },
      h("h3", { className: "edu-vista__paso-titulo" }, `${numero}. `, titulo(paso.titulo)),
      etiquetasDe(paso),
      markdown(paso.contenido_md),
      extras);
  }

  function pintar(datos, paquete) {
    const curso = paquete.curso;
    const v = datos.version;
    document.title = `Vista previa · ${curso.titulo} | Taudux`;
    el("eduVistaTitulo").textContent = curso.titulo;
    if (datos.curso) {
      el("eduVistaCurso").textContent = datos.curso.titulo;
      el("eduVistaCurso").href = RUTAS.curso(datos.curso.slug);
    }
    const pasos = paquete.bloques.reduce((n, b) => n + b.pasos.length, 0);
    el("eduVistaMeta").textContent = [
      `Versión ${v.version_contenido || `#${v.numero}`}`,
      N.textoEstadoVersion(v, datos.curso && datos.curso.version_vigente_id),
      `cargada el ${fecha(v.cargada_en)}`,
      `${paquete.bloques.length} bloques`,
      `${pasos} pasos`,
    ].join(" · ");

    const portada = N.urlPublica(curso.portada, SUPABASE_URL);
    const contenido = [
      curso.descripcion ? h("p", { className: "admin-cabecera__intro" }, curso.descripcion) : null,
      portada ? h("img", { className: "edu-vista__portada", src: portada, alt: `Portada de ${curso.titulo}` }) : null,
    ];
    let numero = 0;
    for (const bloque of paquete.bloques) {
      contenido.push(h("section", { className: "edu-vista__bloque" },
        h("h2", { className: "courses__subtitle" }, `${bloque.orden}. `, titulo(bloque.titulo)),
        bloque.descripcion ? h("p", { className: "edu-admin__meta" }, bloque.descripcion) : null,
        bloque.pasos.map((paso) => pintarPaso(paso, ++numero))));
    }
    const raiz = el("eduVistaContenido");
    raiz.replaceChildren(...contenido.filter(Boolean));
    renderMathInElement(raiz, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false },
      ],
      ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"],
      throwOnError: false,
    });
  }

  arrancar({ pagina: "educacion_vista_previa_admin", tituloError: "No se pudo abrir la vista previa" }, async (servicio) => {
    const versionId = parametro("version");
    const fallar = (texto) => {
      el("eduVistaError").textContent = texto;
      el("eduVistaError").hidden = false;
    };
    if (!versionId) return fallar("Falta la versión en la dirección. Ábrela desde el detalle del curso.");
    const [datos] = await Promise.all([servicio.leerVersion(versionId), cargarBibliotecas()]);
    if (!datos) return fallar("Esa versión no existe. Ábrela desde el detalle del curso.");
    pintar(datos, N.armarPaquete(datos));
  });
})();
