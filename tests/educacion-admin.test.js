const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

/*
  Núcleo de las pantallas de admin de Educación (F2.5): lo que no necesita
  DOM ni Supabase. Las pantallas (cursos, curso, cargar, vista previa) solo
  pintan lo que devuelve.
*/
const ROOT = path.resolve(__dirname, "..");
const N = require(path.join(ROOT, "src/app/features/educacion/admin/educacion-admin.nucleo.js"));
const V = require(path.join(ROOT, "src/app/features/educacion/verificacion.js"));
const VALIDO = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/educacion/fixtures/valido.json"), "utf8"));
const BASE = "https://yqkvgfqplmbbcebrivpt.supabase.co";

/** Las filas que devuelve la base para el paquete válido, desordenadas a propósito. */
function filasDe(paquete) {
  const bloques = [];
  const pasos = [];
  const tests = [];
  const privada = { soluciones: {}, pistas: {} };
  paquete.bloques.forEach((bloque) => {
    const bloqueId = `b-${bloque.clave}`;
    bloques.push({ id: bloqueId, clave: bloque.clave, orden: bloque.orden, titulo: bloque.titulo, descripcion: bloque.descripcion });
    bloque.pasos.forEach((paso) => {
      const { pistas, solucion, tests: propios, ...fila } = paso;
      const pasoId = `p-${paso.clave}`;
      pasos.push({ ...fila, id: pasoId, bloque_id: bloqueId });
      propios.forEach((t) => tests.push({ ...t, paso_id: pasoId }));
      if (solucion) privada.soluciones[paso.clave] = solucion;
      if (pistas.length) privada.pistas[paso.clave] = pistas;
    });
  });
  return {
    version: { id: "v1", formato: paquete.formato, datos_curso: paquete.curso },
    bloques: bloques.reverse(),
    pasos: pasos.reverse(),
    tests: tests.reverse(),
    privada,
  };
}

test("armarPaquete reconstruye el paquete normalizado desde las filas de la base", () => {
  const armado = N.armarPaquete(filasDe(VALIDO));
  // `imagenes` no se guarda: al insertar, las rutas ya quedaron reescritas.
  const { imagenes, ...esperado } = VALIDO;
  assert.deepEqual(armado, esperado);
});

test("el paquete armado da los mismos trabajos de verificación que el original", () => {
  const armado = N.armarPaquete(filasDe(VALIDO));
  assert.deepEqual(V.trabajosDeVerificacion(armado), V.trabajosDeVerificacion(VALIDO));
});

test("armarPaquete tolera una versión sin pistas ni soluciones (privada vacía)", () => {
  const filas = filasDe(VALIDO);
  filas.privada = { soluciones: {}, pistas: {} };
  const pasos = N.armarPaquete(filas).bloques.flatMap((b) => b.pasos);
  assert.ok(pasos.every((p) => p.solucion === null && p.pistas.length === 0));
});

test("compararCarga separa nuevos, quitados y cambios de tipo del resto de advertencias", () => {
  const respuesta = {
    version_vigente: { numero: 3, version: "0.9.0" },
    pasos_nuevos: ["saludo"],
    advertencias: [
      { codigo: "teoria_sin_ejemplos", ruta: "a/b", mensaje: "sin ejemplos" },
      { codigo: "tipo_cambiado", ruta: "variables", mensaje: "El paso variables era ejercicio y ahora es teoria" },
      { codigo: "clave_eliminada", ruta: "listas", mensaje: "El paso listas ya no está: 3 alumnos tienen progreso" },
    ],
  };
  assert.deepEqual(N.compararCarga(respuesta), {
    primera: false,
    vigente: { numero: 3, version: "0.9.0" },
    nuevos: ["saludo"],
    quitados: [{ clave: "listas", mensaje: "El paso listas ya no está: 3 alumnos tienen progreso" }],
    tipoCambiado: [{ clave: "variables", mensaje: "El paso variables era ejercicio y ahora es teoria" }],
    otras: [{ codigo: "teoria_sin_ejemplos", ruta: "a/b", mensaje: "sin ejemplos" }],
  });
});

test("compararCarga sin versión vigente es la primera carga", () => {
  const c = N.compararCarga({ version_vigente: null, pasos_nuevos: ["a", "b"], advertencias: [] });
  assert.equal(c.primera, true);
  assert.deepEqual(c.nuevos, ["a", "b"]);
});

test("revisarArchivo acepta un .zip de hasta 20 MB y rechaza lo demás con su motivo", () => {
  assert.equal(N.revisarArchivo({ name: "curso.zip", size: 20 * 1024 * 1024 }), null);
  assert.equal(N.revisarArchivo({ name: "CURSO.ZIP", size: 10 }), null);
  assert.match(N.revisarArchivo({ name: "curso.rar", size: 10 }), /\.zip/);
  assert.match(N.revisarArchivo({ name: "curso.zip", size: 20 * 1024 * 1024 + 1 }), /20 MB/);
  assert.match(N.revisarArchivo({ name: "curso.zip", size: 0 }), /vacío/);
  assert.match(N.revisarArchivo(null), /Elige/);
});

test("rutaDeCarga arma la ruta que aceptan la política del bucket y la Edge Function", () => {
  const uuid = "123e4567-e89b-42d3-a456-426614174222";
  assert.equal(N.rutaDeCarga(uuid), `cargas/${uuid}.zip`);
  assert.match(N.rutaDeCarga(uuid), /^cargas\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.zip$/);
});

test("urlPublica resuelve rutas de edu-contenido y deja pasar URLs https; lo demás es null", () => {
  const hash = `sha256/${"a".repeat(64)}.png`;
  assert.equal(N.urlPublica(hash, BASE), `${BASE}/storage/v1/object/public/edu-contenido/${hash}`);
  assert.equal(N.urlPublica("https://ejemplo.com/a.png", BASE), "https://ejemplo.com/a.png");
  assert.equal(N.urlPublica("javascript:alert(1)", BASE), null);
  assert.equal(N.urlPublica("http://ejemplo.com/a.png", BASE), null);
  assert.equal(N.urlPublica("portada.png", BASE), null);
  assert.equal(N.urlPublica(null, BASE), null);
});

test("htmlSeguro sanitiza al final: lo que agregan callouts e imágenes también pasa por el sanitizador", () => {
  const hash = `sha256/${"c".repeat(64)}.png`;
  const marked = { parse: () => `<blockquote>\n<p>[!info] Ojo\nTexto</p>\n</blockquote><img src="${hash}">` };
  let recibido = null;
  const sanitizar = (html) => { recibido = html; return html; };
  N.htmlSeguro("x", { marked, sanitizar, base: BASE });
  assert.match(recibido, /edu-callout--info/, "el callout ya está aplicado cuando sanitiza");
  assert.match(recibido, new RegExp(`${BASE}/storage/v1/object/public/edu-contenido/${hash}`), "y la imagen ya resuelta");
});

test("htmlSeguro: primero marked, después el sanitizador", () => {
  const llamadas = [];
  const marked = { parse: (md) => { llamadas.push(["marked", md]); return `<p>${md}</p>`; } };
  const sanitizar = (html) => { llamadas.push(["sanitizar", html]); return html.replace(/<script>.*?<\/script>/g, ""); };
  const html = N.htmlSeguro("hola<script>x</script>", { marked, sanitizar, base: BASE });
  assert.deepEqual(llamadas.map((l) => l[0]), ["marked", "sanitizar"]);
  assert.equal(html, "<p>hola</p>");
});

test("aplicarCallouts convierte > [!tipo] Título en un aviso con clase y título", () => {
  const html = "<blockquote>\n<p>[!info] Nombres\nLos nombres distinguen mayúsculas.</p>\n</blockquote>";
  assert.equal(
    N.aplicarCallouts(html),
    '<blockquote class="edu-callout edu-callout--info">\n<p class="edu-callout__titulo">Nombres</p><p>Los nombres distinguen mayúsculas.</p>\n</blockquote>',
  );
  const sinTitulo = N.aplicarCallouts("<blockquote>\n<p>[!warning]\nCuidado.</p>\n</blockquote>");
  assert.match(sinTitulo, /edu-callout--warning/);
  assert.match(sinTitulo, /edu-callout__titulo">Aviso</);
  assert.equal(N.aplicarCallouts("<blockquote><p>Normal</p></blockquote>"), "<blockquote><p>Normal</p></blockquote>");
});

test("resolverImagenes reescribe solo las imágenes de edu-contenido", () => {
  const hash = `sha256/${"b".repeat(64)}.webp`;
  const html = `<p><img src="${hash}" alt="x"><img src="https://otra.com/y.png" alt="y"></p>`;
  assert.equal(
    N.resolverImagenes(html, BASE),
    `<p><img src="${BASE}/storage/v1/object/public/edu-contenido/${hash}" alt="x"><img src="https://otra.com/y.png" alt="y"></p>`,
  );
});

test("textoEstadoVersion distingue vigente, verificada, fallida, sin verificar, publicada y retirada", () => {
  assert.equal(N.textoEstadoVersion({ id: "a", estado: "publicada" }, "a"), "Vigente");
  assert.equal(N.textoEstadoVersion({ id: "a", estado: "publicada" }, "b"), "Publicada");
  assert.equal(N.textoEstadoVersion({ id: "a", estado: "retirada" }, null), "Retirada");
  assert.equal(N.textoEstadoVersion({ id: "a", estado: "cargada", verificacion: null }, null), "Cargada · sin verificar");
  assert.equal(N.textoEstadoVersion({ id: "a", estado: "cargada", verificacion: { aprobada: false } }, null),
    "Cargada · verificación con errores");
  assert.equal(N.textoEstadoVersion({ id: "a", estado: "cargada", verificacion: { aprobada: true } }, null),
    "Cargada · lista para publicar");
});

test("puedePublicar exige una versión cargada con la verificación aprobada", () => {
  assert.equal(N.puedePublicar({ estado: "cargada", verificacion: { aprobada: true } }), true);
  assert.equal(N.puedePublicar({ estado: "cargada", verificacion: { aprobada: false } }), false);
  assert.equal(N.puedePublicar({ estado: "cargada", verificacion: null }), false);
  assert.equal(N.puedePublicar({ estado: "publicada", verificacion: { aprobada: true } }), false);
});

test("textoEstadoCurso y textoVisibilidad dan las etiquetas de la maqueta", () => {
  assert.deepEqual(["borrador", "beta", "publicado", "archivado"].map(N.textoEstadoCurso),
    ["Borrador", "Beta", "Publicado", "Archivado"]);
  assert.deepEqual(["privado", "publico"].map(N.textoVisibilidad), ["Privado", "Público"]);
});

test("mensajeDeError traduce los códigos de la Edge Function y de las RPC", () => {
  assert.match(N.mensajeDeError({ code: "paquete_no_encontrado" }), /no llegó/);
  assert.match(N.mensajeDeError({ code: "paquete_repetido" }), /ya se cargó/);
  assert.match(N.mensajeDeError({ code: "auth_required" }), /sesión venció/);
  assert.match(N.mensajeDeError({ message: "verificacion_pendiente" }), /Verifica las soluciones/);
  assert.match(N.mensajeDeError({ message: "curso_archivado" }), /archivado/);
  assert.match(N.mensajeDeError({ message: "version_no_cargada" }), /ya no está cargada/);
  assert.match(N.mensajeDeError({ message: "version_ya_retirada" }), /ya estaba retirada/);
  assert.match(N.mensajeDeError({ message: "solo_admin" }), /administradores/);
  assert.match(N.mensajeDeError({ message: "edu_cursos: un curso con grupo abierto no puede ser privado" }),
    /grupo abierto/);
  assert.match(N.mensajeDeError({ message: "lo que sea" }), /No se pudo/);
  assert.match(N.mensajeDeError(null), /No se pudo/);
});

test("versionPyodide sale de la URL del runtime", () => {
  assert.equal(N.versionPyodide("https://cdn.jsdelivr.net/pyodide/v314.0.4/full/pyodide.mjs"), "314.0.4");
  assert.equal(N.versionPyodide("https://otra.cosa/x.mjs"), null);
});

test("resumenVerificacion cuenta tests y errores como la maqueta", () => {
  assert.equal(
    N.resumenVerificacion({ aprobada: true, tests: 358, pasos: 109, pyodide: "314.0.4", errores: [] }),
    "358 de 358 tests pasan con las soluciones del paquete (Pyodide 314.0.4).",
  );
  assert.equal(
    N.resumenVerificacion({ aprobada: false, tests: 5, pasos: 3, pyodide: "314.0.4",
      errores: [{ paso_clave: "a" }, { paso_clave: "a" }, { paso_clave: "b" }] }),
    "3 problemas en 2 pasos. Corrígelos en el paquete y carga una versión nueva.",
  );
  assert.equal(
    N.resumenVerificacion({ aprobada: false, tests: 5, pasos: 3, errores: [{ paso_clave: "a" }] }),
    "1 problema en 1 paso. Corrígelos en el paquete y carga una versión nueva.",
  );
});

test("titles split inline code into text and code parts, without HTML", () => {
  assert.deepEqual(N.partesDeTitulo("Variables, tipos y `print`"), [
    { codigo: false, texto: "Variables, tipos y " },
    { codigo: true, texto: "print" },
  ]);
  assert.deepEqual(N.partesDeTitulo("`a` y `<b>`"), [
    { codigo: true, texto: "a" },
    { codigo: false, texto: " y " },
    { codigo: true, texto: "<b>" },
  ]);
  // Sin pareja: la comilla queda como texto.
  assert.deepEqual(N.partesDeTitulo("Sin `cierre"), [{ codigo: false, texto: "Sin `cierre" }]);
  assert.deepEqual(N.partesDeTitulo(""), []);
});
