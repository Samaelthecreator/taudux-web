/*
  Núcleo de las pantallas de admin de Educación (F2.5): cursos, curso, cargar
  versión y vista previa. Sin DOM ni Supabase: arma el paquete normalizado
  desde las filas de la base, separa la comparación de la carga, sanitiza el
  Markdown del paquete y traduce estados y errores a texto.

  El Markdown de un .zip es contenido externo (a diferencia de las notas, que
  vienen del repositorio): siempre pasa por el sanitizador antes de pintarse.

  Script clásico: en el navegador queda en window.EducacionAdmin; en node se
  prueba con require (tests/educacion-admin.test.js).
*/
(function (raiz) {
  "use strict";

  const LIMITE_PAQUETE = 20 * 1024 * 1024;
  const BUCKET_CONTENIDO = "edu-contenido";
  const PATRON_CONTENIDO = /^sha256\/[0-9a-f]{64}\.(?:png|jpe?g|webp|gif)$/;

  // Los campos de un paso en el paquete normalizado (§6.8), en su orden.
  const CAMPOS_PASO = [
    "clave", "orden", "tipo", "runtime", "titulo", "minutos", "opcional", "contenido_md",
    "intentos_para_solucion", "tiempo_limite_ms", "codigo_inicial", "modo_test", "nivel",
    "stdin_permitido",
  ];

  const porOrden = (a, b) => a.orden - b.orden;

  /**
   * El paquete normalizado (§6.8) de una versión ya cargada, a partir de sus
   * filas: { version (con formato y datos_curso), bloques, pasos, tests,
   * privada (edu_version_privada) }. Es la entrada de verificarVersion.
   */
  function armarPaquete({ version, bloques, pasos, tests, privada }) {
    const soluciones = (privada && privada.soluciones) || {};
    const pistas = (privada && privada.pistas) || {};
    const testsDe = new Map();
    for (const t of tests || []) {
      if (!testsDe.has(t.paso_id)) testsDe.set(t.paso_id, []);
      testsDe.get(t.paso_id).push({ orden: t.orden, nombre: t.nombre, visible: t.visible, definicion: t.definicion });
    }
    const pasosDe = new Map();
    for (const fila of pasos || []) {
      const paso = {};
      for (const campo of CAMPOS_PASO) paso[campo] = fila[campo] === undefined ? null : fila[campo];
      paso.pistas = pistas[fila.clave] || [];
      paso.solucion = soluciones[fila.clave] || null;
      paso.tests = (testsDe.get(fila.id) || []).sort(porOrden);
      if (!pasosDe.has(fila.bloque_id)) pasosDe.set(fila.bloque_id, []);
      pasosDe.get(fila.bloque_id).push(paso);
    }
    return {
      formato: version.formato,
      curso: version.datos_curso,
      bloques: [...(bloques || [])].sort(porOrden).map((b) => ({
        clave: b.clave,
        orden: b.orden,
        titulo: b.titulo,
        descripcion: b.descripcion,
        pasos: (pasosDe.get(b.id) || []).sort(porOrden),
      })),
    };
  }

  /**
   * Lo que pinta el paso «Comparar»: la respuesta de edu-cargar-curso separada
   * en pasos nuevos, quitados (con cuántos alumnos pierden progreso) y cambios
   * de tipo; el resto de advertencias va en `otras`.
   */
  function compararCarga(respuesta) {
    const quitados = [];
    const tipoCambiado = [];
    const otras = [];
    for (const a of respuesta.advertencias || []) {
      if (a.codigo === "clave_eliminada") quitados.push({ clave: a.ruta, mensaje: a.mensaje });
      else if (a.codigo === "tipo_cambiado") tipoCambiado.push({ clave: a.ruta, mensaje: a.mensaje });
      else otras.push(a);
    }
    const vigente = respuesta.version_vigente || null;
    return { primera: vigente === null, vigente, nuevos: respuesta.pasos_nuevos || [], quitados, tipoCambiado, otras };
  }

  /** null si el archivo se puede subir; si no, el motivo para la persona. */
  function revisarArchivo(archivo) {
    if (!archivo) return "Elige el .zip del curso.";
    if (!/\.zip$/i.test(archivo.name || "")) return "El paquete tiene que ser un archivo .zip.";
    if (!archivo.size) return "El archivo está vacío.";
    if (archivo.size > LIMITE_PAQUETE) return "El .zip pesa más de 20 MB, el máximo.";
    return null;
  }

  // La forma que aceptan la política de edu-paquetes (0056) y la Edge Function.
  function rutaDeCarga(uuid) {
    return `cargas/${uuid}.zip`;
  }

  /**
   * La URL de una portada o imagen del curso: una ruta de edu-contenido
   * (sha256/<hex>.<ext>) o una URL https tal cual (L35). Cualquier otra cosa
   * no se pinta.
   */
  function urlPublica(valor, base) {
    if (typeof valor !== "string") return null;
    if (PATRON_CONTENIDO.test(valor)) return `${base}/storage/v1/object/public/${BUCKET_CONTENIDO}/${valor}`;
    try {
      const url = new URL(valor);
      return url.protocol === "https:" ? url.href : null;
    } catch {
      return null;
    }
  }

  const TITULOS_CALLOUT = Object.freeze({
    info: "Información", nota: "Nota", note: "Nota", tip: "Consejo", consejo: "Consejo",
    warning: "Aviso", aviso: "Aviso", cuidado: "Cuidado", error: "Error",
  });

  /**
   * `> [!tipo] Título` (Markdown extendido, §6.3) sale de marked como un
   * blockquote cuyo primer párrafo empieza con `[!tipo]`. El tipo solo admite
   * letras; el resultado pasa después por el sanitizador.
   */
  function aplicarCallouts(html) {
    return html.replace(
      /<blockquote>(\s*)<p>\[!([a-z]+)\][ \t]*([^\n<]*)\n?/g,
      (_, espacio, tipo, titulo) => {
        const texto = titulo.trim() || TITULOS_CALLOUT[tipo] || "Aviso";
        return `<blockquote class="edu-callout edu-callout--${tipo}">${espacio}<p class="edu-callout__titulo">${texto}</p><p>`;
      },
    );
  }

  /** Las imágenes del Markdown ya reescritas a edu-contenido apuntan a su URL pública. */
  function resolverImagenes(html, base) {
    return html.replace(/(<img\b[^>]*\bsrc=")(sha256\/[0-9a-f]{64}\.[a-z]+)"/g,
      (_, inicio, ruta) => `${inicio}${urlPublica(ruta, base) || ruta}"`);
  }

  /**
   * Markdown del paquete → HTML que se puede insertar: marked, callouts e
   * imágenes, y el sanitizador (DOMPurify en el navegador) al FINAL. Así lo
   * que agregan los regex también se sanitiza, sin depender de cómo cada
   * navegador serializa `<` dentro de un atributo (verificador de F2.5).
   * KaTeX se aplica después, sobre el DOM (como en las notas).
   */
  function htmlSeguro(markdown, { marked, sanitizar, base }) {
    const crudo = marked.parse(markdown || "", { gfm: true, breaks: false });
    return sanitizar(resolverImagenes(aplicarCallouts(crudo), base));
  }

  const ESTADOS_CURSO = Object.freeze({
    borrador: "Borrador", beta: "Beta", publicado: "Publicado", archivado: "Archivado",
  });

  /**
   * Títulos de bloques y pasos: texto plano con `código` en línea, como en
   * el paquete. Devuelve partes para pintarlas con nodos (nunca innerHTML).
   * Una comilla sin pareja queda como texto.
   */
  function partesDeTitulo(titulo) {
    const partes = [];
    const texto = String(titulo ?? "");
    const patron = /`([^`]+)`/g;
    let desde = 0;
    for (const m of texto.matchAll(patron)) {
      if (m.index > desde) partes.push({ codigo: false, texto: texto.slice(desde, m.index) });
      partes.push({ codigo: true, texto: m[1] });
      desde = m.index + m[0].length;
    }
    if (desde < texto.length) partes.push({ codigo: false, texto: texto.slice(desde) });
    return partes;
  }

  function textoEstadoCurso(estado) {
    return ESTADOS_CURSO[estado] || estado;
  }

  function textoVisibilidad(visibilidad) {
    return visibilidad === "publico" ? "Público" : "Privado";
  }

  function textoEstadoVersion(version, vigenteId) {
    if (version.estado === "publicada") return version.id === vigenteId ? "Vigente" : "Publicada";
    if (version.estado === "retirada") return "Retirada";
    if (!version.verificacion) return "Cargada · sin verificar";
    return version.verificacion.aprobada ? "Cargada · lista para publicar" : "Cargada · verificación con errores";
  }

  function puedePublicar(version) {
    return version.estado === "cargada" && Boolean(version.verificacion && version.verificacion.aprobada === true);
  }

  // Edge Function (code) y RPC/triggers (message de Postgres).
  const MENSAJES = Object.freeze({
    paquete_no_encontrado: "El .zip no llegó al almacenamiento. Vuelve a subirlo.",
    descarga_fallida: "No se pudo leer el .zip. Inténtalo de nuevo en un momento.",
    comparacion_no_disponible: "No se pudo comparar con la versión vigente. Inténtalo de nuevo.",
    imagenes_fallidas: "No se pudieron guardar las imágenes del curso. Inténtalo de nuevo.",
    insercion_fallida: "No se pudo guardar la versión. Inténtalo de nuevo.",
    paquete_repetido: "Este .zip ya se cargó antes. Si cambiaste algo, vuelve a generar el paquete.",
    forbidden: "Solo los administradores pueden cargar cursos.",
    auth_required: "Tu sesión venció. Vuelve a iniciar sesión.",
    verificacion_pendiente: "Verifica las soluciones antes de publicar: la verificación tiene que pasar.",
    curso_archivado: "El curso está archivado. Reactívalo primero.",
    version_no_cargada: "Esta versión ya no está cargada: alguien la publicó o la retiró. Recarga la página.",
    version_ya_retirada: "Esta versión ya estaba retirada. Recarga la página.",
    solo_admin: "Solo los administradores pueden hacer esto.",
    // Acceso (0057).
    grupo_no_existe: "Ese grupo ya no existe. Recarga la página.",
    grupo_archivado: "El grupo está archivado. Reactívalo primero.",
    grupo_abierto: "El grupo de inscripción abierta no admite asignaciones ni docentes.",
    grupo_de_otro_curso: "Ese grupo es de otro curso.",
    inscripcion_no_existe: "Ese alumno ya no está inscrito. Recarga la página.",
    demasiados_correos: "Pega como máximo 500 correos a la vez.",
  });

  function mensajeDeError(error) {
    if (!error) return "No se pudo completar la acción. Inténtalo de nuevo.";
    const clave = error.code && MENSAJES[error.code] ? error.code : error.message;
    if (clave && MENSAJES[clave]) return MENSAJES[clave];
    if (/grupo abierto/.test(clave || "")) {
      return "El curso tiene un grupo abierto: no puede volverse privado mientras ese grupo exista.";
    }
    return "No se pudo completar la acción. Inténtalo de nuevo.";
  }

  function versionPyodide(url) {
    const coincidencia = /\/pyodide\/v(\d+\.\d+\.\d+)\//.exec(url || "");
    return coincidencia ? coincidencia[1] : null;
  }

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  /*
    Correos pegados en «Asignar»: uno por renglón, o separados por coma o
    punto y coma. Minúsculas, sin espacios en los extremos y sin repetidos,
    como los normaliza edu_asignar_manual (0057). Los espacios de en medio se
    quedan: la base reporta ese correo como sin cuenta en vez de juntarlo con
    otro que sí exista.
  */
  function separarCorreos(texto) {
    const vistos = new Set();
    for (const parte of String(texto || "").split(/[\r\n,;]+/)) {
      const correo = parte.trim().toLowerCase();
      if (correo) vistos.add(correo);
    }
    return [...vistos];
  }

  function resumenAsignacion(r) {
    return [
      plural(r.asignados.length, "inscrito", "inscritos"),
      plural(r.ya_inscritos.length, "ya estaba inscrito", "ya estaban inscritos"),
      `${r.sin_cuenta.length} sin cuenta en Taudux`,
    ].join(" · ");
  }

  const ESTADOS_INSCRIPCION = Object.freeze({ activa: "Activo", baja: "De baja" });
  const ORIGENES = Object.freeze({ manual: "Por correo", codigo: "Con código", publico: "Inscripción abierta" });
  const textoEstadoInscripcion = (estado) => ESTADOS_INSCRIPCION[estado] || estado;
  const textoOrigen = (origen) => ORIGENES[origen] || origen;

  // Nombres de modo_navegacion (D14). La maqueta 3 decía «Con profesor»; el
  // usuario pidió «Con docente» el 2026-12-11, como en el resto de la sección.
  const MODOS = Object.freeze([
    Object.freeze({ valor: "progresivo", texto: "Autoprogresivo" }),
    Object.freeze({ valor: "libre", texto: "Con docente" }),
  ]);
  const textoModo = (modo) => (modo === "libre" ? "Con docente" : "Autoprogresivo");

  /**
   * Por qué un grupo no admite asignaciones, movimientos ni docentes, con las
   * mismas reglas que edu_grupo_para_asignar (0057); null si los admite.
   */
  function motivoSinAsignar(grupo, curso) {
    if (grupo.archivado) return "El grupo está archivado: reactívalo en la lista de grupos para asignar alumnos o docentes.";
    if (grupo.es_abierto) return "Es el grupo de inscripción abierta: los alumnos entran solos y no lleva docentes.";
    if (curso && curso.estado === "archivado") return "El curso está archivado: reactívalo para asignar alumnos o docentes.";
    return null;
  }

  function resumenVerificacion(v) {
    if (v.aprobada) {
      const motor = v.pyodide ? ` (Pyodide ${v.pyodide})` : "";
      return `${v.tests} de ${v.tests} tests pasan con las soluciones del paquete${motor}.`;
    }
    const pasos = new Set(v.errores.map((e) => e.paso_clave)).size;
    return `${plural(v.errores.length, "problema", "problemas")} en ${plural(pasos, "paso", "pasos")}. ` +
      "Corrígelos en el paquete y carga una versión nueva.";
  }

  const api = Object.freeze({
    LIMITE_PAQUETE,
    armarPaquete,
    compararCarga,
    revisarArchivo,
    rutaDeCarga,
    urlPublica,
    aplicarCallouts,
    resolverImagenes,
    htmlSeguro,
    partesDeTitulo,
    textoEstadoCurso,
    textoVisibilidad,
    textoEstadoVersion,
    puedePublicar,
    mensajeDeError,
    versionPyodide,
    resumenVerificacion,
    separarCorreos,
    resumenAsignacion,
    textoEstadoInscripcion,
    textoOrigen,
    MODOS,
    textoModo,
    motivoSinAsignar,
  });

  if (typeof module === "object" && module.exports) module.exports = api;
  else raiz.EducacionAdmin = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
