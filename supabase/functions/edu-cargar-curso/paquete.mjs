// Lector del paquete de un curso autoprogresivo (especificación §6.6 y §6.8)
// para la Edge Function edu-cargar-curso.
//
// Es la versión en JavaScript de tools/educacion/validar_curso.py, sin la
// ejecución: la Edge Function no corre Python. Aplica las reglas estructurales
// y arma el MISMO paquete normalizado; las reglas de ejecución (solucion_falla,
// tiempo_excedido, inicial_aprueba, ejecutable_salida_distinta) las corre el
// navegador del admin en «Verificar soluciones», y publicar exige que pasen.
// Los fixtures de tests/educacion/fixtures/ fijan el resultado de los dos
// lectores (tests/educacion/paquete.test.mjs, con Deno).
//
// Si cambias una regla aquí, cámbiala también en validar_curso.py.
//
// Recibe los archivos del curso ya sin la carpeta raíz del .zip, como Map u
// objeto { "ruta/relativa": Uint8Array }. El parser de YAML se inyecta
// (`parseYaml`), para que este módulo no tenga imports de jsr: y node lo pueda
// cargar en los tests de la función.
//
// DIFERENCIAS CONOCIDAS CON PYYAML. Python usa YAML 1.1 y aquí se usa
// @std/yaml (YAML 1.2): `yes`/`no`/`on`/`off` son booleanos en Python y texto
// aquí; `version: 1.0` es "1.0" en Python y "1" aquí; una clave repetida en un
// mapa gana la última en Python y aquí es yaml_invalido. El formato pide
// true/false y la versión entre comillas o con dos puntos (1.0.0), así que un
// paquete que sigue el formato lee igual en los dos.

const FORMATOS_CONOCIDOS = new Set([1]);
const PATRON_SLUG = /^[a-z0-9-]{3,60}$/;
const PATRON_CLAVE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LARGO_MAXIMO_CLAVE = 80;
const NIVELES_CURSO = new Set(["principiante", "intermedio", "avanzado"]);
const NIVELES_EJERCICIO = {
  "🟢": "basico", "🟡": "intermedio", "🔴": "reto",
  basico: "basico", intermedio: "intermedio", reto: "reto",
};
const RUNTIMES = new Set(["python"]);
const MODOS_TEST = new Set(["salida"]);
const COMPARACIONES = new Set(["normalizada", "exacta"]);
const ARCHIVOS_EJERCICIO = ["ejercicio.md", "inicial.py", "solucion.py", "tests.yaml"];
const ARCHIVOS_EJERCICIO_OPCIONALES = ["solucion.md"];
const CAMPOS_TEST = new Set(["nombre", "visible", "salida", "preparacion", "llamada", "stdin", "comparar"]);
const PREDETERMINADOS = { intentos_para_solucion: 3, tiempo_limite_ms: 5000 };
export const LIMITE_IMAGEN = 2 * 1024 * 1024;

export const PATRON_IMAGEN = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const PATRON_EJEMPLO = /^### Ejemplo (\d+)\b/gm;
const PATRON_CERCA = /^(`{3,})([^\n]*)$/;
const PATRON_ESQUEMA = /^[a-z][a-z0-9+.-]*:/i;

class TextoInvalido extends Error {}

const esMapa = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
const entero = (v) => typeof v === "number" && Number.isInteger(v);
const enteroPositivo = (v) => entero(v) && v > 0;
const vacio = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
const faltantes = (datos, campos) => campos.filter((c) => vacio(datos[c]));
const conValor = (datos, campo, porDefecto) => (campo in datos ? datos[campo] : porDefecto);
const repr = (v) => (typeof v === "string" ? `'${v}'` : JSON.stringify(v) ?? String(v));

// Como str() de Python para los valores que puede dar YAML.
function comoTexto(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "boolean") return v ? "True" : "False";
  if (v === null || v === undefined) return "None";
  return String(v);
}

// El sufijo de un nombre de archivo, como Path.suffix.
function sufijo(nombre) {
  const punto = nombre.lastIndexOf(".");
  return punto > 0 && punto < nombre.length - 1 ? nombre.slice(punto) : "";
}

// Normaliza una ruta relativa a la raíz del curso; null si sale de ella.
export function normalizarRuta(ruta) {
  if (ruta.startsWith("/")) return null;
  const partes = [];
  for (const parte of ruta.split("/")) {
    if (parte === "" || parte === ".") continue;
    if (parte === "..") {
      if (partes.length === 0) return null;
      partes.pop();
    } else {
      partes.push(parte);
    }
  }
  return partes.join("/");
}

function bloquesDeCodigo(markdown) {
  const bloques = [];
  let abierto = null;
  for (const linea of markdown.split("\n")) {
    if (abierto === null) {
      const marca = PATRON_CERCA.exec(linea);
      if (marca) abierto = { cerca: marca[1], info: marca[2].trim(), lineas: [] };
    } else if (linea.trim() === abierto.cerca) {
      bloques.push({ info: abierto.info, contenido: abierto.lineas.join("\n") });
      abierto = null;
    } else {
      abierto.lineas.push(linea);
    }
  }
  return bloques;
}

export async function sha256Hex(datos) {
  const digest = await crypto.subtle.digest("SHA-256", datos);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

class Lector {
  constructor(archivos, parseYaml, sha256) {
    this.archivos = archivos instanceof Map ? archivos : new Map(Object.entries(archivos));
    this.parseYaml = parseYaml;
    this.sha256 = sha256;
    this.errores = [];
    this.advertencias = [];
    this.clavesPaso = new Map();
    this.clavesBloque = new Map();
    this.imagenes = new Map();
    this.pendientes = []; // hashes de imágenes (asíncronos)
    this.decodificador = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  }

  error(codigo, ruta, mensaje) {
    this.errores.push({ codigo, ruta, mensaje });
  }

  advertencia(codigo, ruta, mensaje) {
    this.advertencias.push({ codigo, ruta, mensaje });
  }

  // Sistema de archivos sobre el Map.
  esArchivo(ruta) {
    return this.archivos.has(ruta);
  }

  esCarpeta(ruta) {
    const prefijo = ruta === "" ? "" : ruta + "/";
    for (const clave of this.archivos.keys()) if (clave.startsWith(prefijo)) return true;
    return false;
  }

  entradas(ruta) {
    const prefijo = ruta === "" ? "" : ruta + "/";
    const nombres = new Set();
    for (const clave of this.archivos.keys()) {
      if (clave.startsWith(prefijo)) nombres.add(clave.slice(prefijo.length).split("/")[0]);
    }
    return [...nombres].sort();
  }

  leerTexto(ruta) {
    let texto;
    try {
      texto = this.decodificador.decode(this.archivos.get(ruta));
    } catch {
      throw new TextoInvalido(ruta);
    }
    return texto.replaceAll("\r\n", "\n");
  }

  // Texto de un archivo que no es YAML: si no es UTF-8, error y null.
  leerTextoORegistrar(ruta) {
    try {
      return this.leerTexto(ruta);
    } catch (error) {
      if (!(error instanceof TextoInvalido)) throw error;
      this.error("valor_invalido", ruta, `${ruta} no es texto UTF-8`);
      return null;
    }
  }

  parsear(texto) {
    const datos = this.parseYaml(texto);
    return datos === undefined ? null : datos;
  }

  leerYaml(ruta) {
    try {
      return { ok: true, datos: this.parsear(this.leerTexto(ruta)) };
    } catch (error) {
      this.error("yaml_invalido", ruta, `YAML inválido: ${error.message}`);
      return { ok: false, datos: null };
    }
  }

  leerFrontmatter(ruta) {
    let texto;
    try {
      texto = this.leerTexto(ruta);
    } catch (error) {
      if (!(error instanceof TextoInvalido)) throw error;
      this.error("yaml_invalido", ruta, `${ruta} no es texto UTF-8`);
      return null;
    }
    if (!texto.startsWith("---\n")) {
      this.error("yaml_invalido", ruta, "Falta el frontmatter (--- al inicio)");
      return null;
    }
    let fin = texto.indexOf("\n---\n", 4);
    if (fin === -1 && texto.endsWith("\n---")) fin = texto.length - 4;
    if (fin === -1) {
      this.error("yaml_invalido", ruta, "El frontmatter no se cierra con ---");
      return null;
    }
    let datos;
    try {
      datos = this.parsear(texto.slice(4, fin));
    } catch (error) {
      this.error("yaml_invalido", ruta, `Frontmatter inválido: ${error.message}`);
      return null;
    }
    if (!esMapa(datos)) {
      this.error("yaml_invalido", ruta, "El frontmatter debe ser un mapa");
      return null;
    }
    return { datos, cuerpo: texto.slice(fin + 5).trim() };
  }

  revisarClave(clave, ruta) {
    if (typeof clave !== "string" || !PATRON_CLAVE.test(clave) || clave.length > LARGO_MAXIMO_CLAVE) {
      this.error("clave_invalida", ruta,
        `Clave inválida ${repr(clave)}: minúsculas, números y guiones, hasta ${LARGO_MAXIMO_CLAVE}`);
      return false;
    }
    return true;
  }

  revisarImagen(rutaImagen, origen) {
    if (PATRON_ESQUEMA.test(rutaImagen)) return;
    const destino = normalizarRuta(rutaImagen);
    if (destino === null || !this.esArchivo(destino)) {
      this.error("imagen_inexistente", origen, `La imagen ${rutaImagen} no existe en el paquete`);
      return;
    }
    const datos = this.archivos.get(destino);
    if (datos.byteLength > LIMITE_IMAGEN) {
      this.error("imagen_grande", origen,
        `La imagen ${rutaImagen} pesa ${datos.byteLength} bytes; el máximo es 2 MB`);
      return;
    }
    const extension = sufijo(destino.split("/").pop()).toLowerCase();
    this.pendientes.push(
      this.sha256(datos).then((hex) => this.imagenes.set(rutaImagen, `sha256/${hex}${extension}`)),
    );
  }

  revisarMarkdown(markdown, ruta) {
    for (const [, rutaImagen] of markdown.matchAll(PATRON_IMAGEN)) this.revisarImagen(rutaImagen, ruta);
    const bloques = bloquesDeCodigo(markdown);
    bloques.forEach((bloque, i) => {
      if (bloque.info !== "python ejecutable") return;
      const siguiente = bloques[i + 1];
      if (!siguiente || siguiente.info !== "text salida") {
        this.error("ejecutable_sin_salida", ruta,
          "Un bloque `python ejecutable` no va seguido de un bloque `text salida`");
      }
    });
  }

  validar() {
    if (!this.esArchivo("curso.yaml")) {
      this.error("archivo_faltante", "curso.yaml", "Falta curso.yaml");
      return null;
    }
    const { ok, datos: curso } = this.leerYaml("curso.yaml");
    if (!ok) return null;
    if (!esMapa(curso)) {
      this.error("yaml_invalido", "curso.yaml", "curso.yaml debe ser un mapa");
      return null;
    }
    if (!FORMATOS_CONOCIDOS.has(curso.formato)) {
      this.error("formato_desconocido", "curso.yaml",
        `formato ${repr(curso.formato ?? null)} desconocido; se conoce: [${[...FORMATOS_CONOCIDOS].join(", ")}]`);
      return null;
    }
    for (const campo of faltantes(curso, ["slug", "titulo", "bloques"])) {
      this.error("campo_obligatorio", "curso.yaml", `Falta el campo obligatorio \`${campo}\``);
    }
    if (this.errores.length) return null;
    if (typeof curso.slug !== "string" || !PATRON_SLUG.test(curso.slug)) {
      this.error("slug_invalido", "curso.yaml", `slug ${repr(curso.slug)} no cumple ^[a-z0-9-]{3,60}$`);
    }

    const predeterminados = { ...PREDETERMINADOS };
    const propios = curso.predeterminados ?? {};
    if (!esMapa(propios)) {
      this.error("valor_invalido", "curso.yaml", "predeterminados debe ser un mapa");
    } else {
      for (const [campo, valor] of Object.entries(propios)) {
        if (!(campo in PREDETERMINADOS) || !enteroPositivo(valor)) {
          this.error("valor_invalido", "curso.yaml", `predeterminados.${campo} inválido: ${repr(valor)}`);
        } else {
          predeterminados[campo] = valor;
        }
      }
    }
    if (curso.nivel !== undefined && curso.nivel !== null && !NIVELES_CURSO.has(curso.nivel)) {
      this.error("valor_invalido", "curso.yaml", `nivel ${repr(curso.nivel)} inválido`);
    }
    const runtime = conValor(curso, "runtime", "python");
    if (!RUNTIMES.has(runtime)) this.error("valor_invalido", "curso.yaml", `runtime ${repr(runtime)} inválido`);
    const duracion = curso.duracion_horas ?? null;
    if (duracion !== null && (typeof duracion !== "number" || duracion <= 0)) {
      this.error("valor_invalido", "curso.yaml", `duracion_horas ${repr(duracion)} inválido`);
    }
    let paquetes = (esMapa(curso.python) ? curso.python.paquetes : null) || [];
    if (!Array.isArray(paquetes) || !paquetes.every((p) => typeof p === "string")) {
      this.error("valor_invalido", "curso.yaml", "python.paquetes debe ser una lista de nombres");
      paquetes = [];
    }
    if (curso.portada) this.revisarImagen(comoTexto(curso.portada), "curso.yaml");
    if (!Array.isArray(curso.bloques)) {
      this.error("valor_invalido", "curso.yaml", "bloques debe ser una lista");
      return null;
    }

    const bloques = [];
    const listados = new Set(["curso.yaml", "imagenes"]);
    if (curso.portada) listados.add(comoTexto(curso.portada));
    curso.bloques.forEach((nombre, i) => {
      listados.add(comoTexto(nombre));
      const bloque = this.validarBloque(comoTexto(nombre), i + 1, runtime, predeterminados);
      if (bloque) bloques.push(bloque);
    });
    for (const entrada of this.entradas("")) {
      if (!listados.has(entrada)) {
        this.advertencia("archivo_sin_listar", entrada, "No está listado en curso.yaml ni es una imagen del curso");
      }
    }

    const textoOpcional = (v) => (v ? (typeof v === "string" ? v : comoTexto(v)).trim() : "") || null;
    return {
      formato: curso.formato,
      curso: {
        slug: curso.slug,
        titulo: curso.titulo,
        descripcion: textoOpcional(curso.descripcion),
        version: curso.version === undefined || curso.version === null ? null : comoTexto(curso.version),
        notas_cambios: textoOpcional(curso.notas_cambios),
        duracion_horas: duracion,
        nivel: curso.nivel ?? null,
        area: curso.area ?? null,
        portada: curso.portada ?? null,
        runtime,
        python: { paquetes },
        predeterminados,
      },
      bloques,
    };
  }

  validarBloque(nombre, orden, runtime, predeterminados) {
    const ruta = `${nombre}/bloque.yaml`;
    if (!this.esCarpeta(nombre) || !this.esArchivo(ruta)) {
      this.error("bloque_inexistente", nombre, `El bloque ${nombre} no existe o no tiene bloque.yaml`);
      return null;
    }
    const { ok, datos } = this.leerYaml(ruta);
    if (!ok) return null;
    if (!esMapa(datos)) {
      this.error("yaml_invalido", ruta, "bloque.yaml debe ser un mapa");
      return null;
    }
    const falta = faltantes(datos, ["clave", "titulo", "pasos"]);
    for (const campo of falta) this.error("campo_obligatorio", ruta, `Falta el campo obligatorio \`${campo}\``);
    if (falta.length) return null;
    if (this.revisarClave(datos.clave, ruta)) {
      if (this.clavesBloque.has(datos.clave)) {
        this.error("clave_duplicada", ruta,
          `La clave de bloque ${repr(datos.clave)} ya la usa ${this.clavesBloque.get(datos.clave)}`);
      } else {
        this.clavesBloque.set(datos.clave, ruta);
      }
    }
    if (!Array.isArray(datos.pasos)) {
      this.error("valor_invalido", ruta, "pasos debe ser una lista");
      return null;
    }

    const pasos = [];
    const listados = new Set(["bloque.yaml"]);
    datos.pasos.forEach((nombrePaso, i) => {
      listados.add(comoTexto(nombrePaso));
      const paso = this.validarPaso(nombre, comoTexto(nombrePaso), i + 1, runtime, predeterminados);
      if (paso) pasos.push(paso);
    });
    for (const entrada of this.entradas(nombre)) {
      if (!listados.has(entrada)) {
        this.advertencia("archivo_sin_listar", `${nombre}/${entrada}`, "No está listado en bloque.yaml");
      }
    }

    // Dos teorías seguidas, y temas sin los tres ejemplos (salvo el último
    // paso del bloque, que es el resumen).
    for (let i = 1; i < pasos.length; i++) {
      if (pasos[i - 1].tipo === "teoria" && pasos[i].tipo === "teoria") {
        this.advertencia("teoria_seguida", `${nombre}/${pasos[i].clave}`,
          `Dos pasos de teoría seguidos: ${pasos[i - 1].clave} y ${pasos[i].clave}`);
      }
    }
    pasos.forEach((paso, i) => {
      if (paso.tipo !== "teoria" || i === pasos.length - 1) return;
      const numeros = [...paso.contenido_md.matchAll(PATRON_EJEMPLO)].map((m) => Number(m[1]));
      if (numeros.join(",") !== "1,2,3") {
        this.advertencia("teoria_sin_ejemplos", `${nombre}/${paso.clave}`,
          "El tema no tiene las secciones ### Ejemplo 1, 2 y 3");
      }
    });

    return {
      clave: datos.clave,
      orden,
      titulo: datos.titulo,
      descripcion: datos.descripcion ?? null,
      pasos,
    };
  }

  validarPaso(bloque, nombre, orden, runtime, predeterminados) {
    const ruta = `${bloque}/${nombre}`;
    if (this.esArchivo(ruta) && sufijo(nombre) === ".md") {
      return this.validarTeoria(ruta, orden, runtime, predeterminados);
    }
    if (this.esCarpeta(ruta)) return this.validarEjercicio(ruta, orden, runtime, predeterminados);
    this.error("paso_inexistente", ruta, `El paso ${nombre} no existe (debe ser un .md o una carpeta)`);
    return null;
  }

  metadatosComunes(datos, ruta, tipoEsperado, predeterminados) {
    const falta = faltantes(datos, ["clave", "tipo", "titulo"]);
    for (const campo of falta) this.error("campo_obligatorio", ruta, `Falta el campo obligatorio \`${campo}\``);
    if (falta.length) return null;
    if (datos.tipo !== tipoEsperado) {
      this.error("tipo_invalido", ruta,
        `tipo ${repr(datos.tipo)}: un archivo .md es \`teoria\` y una carpeta es \`ejercicio\``);
      return null;
    }
    if (this.revisarClave(datos.clave, ruta)) {
      if (this.clavesPaso.has(datos.clave)) {
        this.error("clave_duplicada", ruta,
          `La clave ${repr(datos.clave)} ya la usa ${this.clavesPaso.get(datos.clave)}`);
      } else {
        this.clavesPaso.set(datos.clave, ruta);
      }
    }
    const minutos = datos.minutos ?? null;
    if (minutos !== null && !enteroPositivo(minutos)) {
      this.error("valor_invalido", ruta, `minutos ${repr(minutos)} inválido`);
    }
    const opcional = conValor(datos, "opcional", false);
    if (typeof opcional !== "boolean") {
      this.error("valor_invalido", ruta, `opcional ${repr(opcional)} debe ser true o false`);
    }
    const limites = {};
    for (const [campo, valor] of Object.entries(predeterminados)) {
      let propio = datos[campo] ?? null;
      if (propio !== null && !enteroPositivo(propio)) {
        this.error("valor_invalido", ruta, `${campo} ${repr(propio)} inválido`);
        propio = null;
      }
      limites[campo] = propio === null ? valor : propio;
    }
    return { clave: datos.clave, titulo: datos.titulo, minutos, opcional: opcional === true, ...limites };
  }

  validarTeoria(ruta, orden, runtime, predeterminados) {
    const leido = this.leerFrontmatter(ruta);
    if (!leido) return null;
    const comunes = this.metadatosComunes(leido.datos, ruta, "teoria", predeterminados);
    if (!comunes) return null;
    this.revisarMarkdown(leido.cuerpo, ruta);
    return {
      clave: comunes.clave,
      orden,
      tipo: "teoria",
      runtime,
      titulo: comunes.titulo,
      minutos: comunes.minutos,
      opcional: comunes.opcional,
      contenido_md: leido.cuerpo,
      intentos_para_solucion: comunes.intentos_para_solucion,
      tiempo_limite_ms: comunes.tiempo_limite_ms,
      codigo_inicial: null,
      modo_test: null,
      nivel: null,
      stdin_permitido: false,
      pistas: [],
      solucion: null,
      tests: [],
    };
  }

  validarEjercicio(carpeta, orden, runtime, predeterminados) {
    const falta = ARCHIVOS_EJERCICIO.filter((a) => !this.esArchivo(`${carpeta}/${a}`));
    for (const archivo of falta) this.error("archivo_faltante", `${carpeta}/${archivo}`, `Falta ${archivo}`);
    const conocidos = new Set([...ARCHIVOS_EJERCICIO, ...ARCHIVOS_EJERCICIO_OPCIONALES]);
    for (const entrada of this.entradas(carpeta)) {
      if (!conocidos.has(entrada)) {
        this.advertencia("archivo_sin_listar", `${carpeta}/${entrada}`, "No es un archivo de ejercicio conocido");
      }
    }
    if (falta.length) return null;

    const rutaMd = `${carpeta}/ejercicio.md`;
    const leido = this.leerFrontmatter(rutaMd);
    if (!leido) return null;
    const { datos, cuerpo: enunciado } = leido;
    const comunes = this.metadatosComunes(datos, rutaMd, "ejercicio", predeterminados);
    if (!comunes) return null;
    const modo = conValor(datos, "modo", "salida");
    if (!MODOS_TEST.has(modo)) {
      this.error("valor_invalido", rutaMd, `modo ${repr(modo)} inválido; en el formato 1 solo \`salida\``);
    }
    let nivel = datos.nivel ?? null;
    if (nivel !== null) {
      if (typeof nivel !== "string" || !Object.hasOwn(NIVELES_EJERCICIO, nivel)) {
        this.error("valor_invalido", rutaMd, `nivel ${repr(nivel)} inválido (🟢, 🟡 o 🔴)`);
        nivel = null;
      } else {
        nivel = NIVELES_EJERCICIO[nivel];
      }
    }
    let pistas = datos.pistas || [];
    if (!Array.isArray(pistas) || !pistas.every((p) => typeof p === "string")) {
      this.error("valor_invalido", rutaMd, "pistas debe ser una lista de textos");
      pistas = [];
    }

    const tests = this.leerTests(`${carpeta}/tests.yaml`);
    const inicial = this.leerTextoORegistrar(`${carpeta}/inicial.py`);
    const solucion = this.leerTextoORegistrar(`${carpeta}/solucion.py`);
    let explicacion = null;
    if (this.esArchivo(`${carpeta}/solucion.md`)) {
      explicacion = (this.leerTextoORegistrar(`${carpeta}/solucion.md`) ?? "").trim() || null;
      this.revisarMarkdown(explicacion ?? "", `${carpeta}/solucion.md`);
    }
    this.revisarMarkdown(enunciado, rutaMd);

    return {
      clave: comunes.clave,
      orden,
      tipo: "ejercicio",
      runtime,
      titulo: comunes.titulo,
      minutos: comunes.minutos,
      opcional: comunes.opcional,
      contenido_md: enunciado,
      intentos_para_solucion: comunes.intentos_para_solucion,
      tiempo_limite_ms: comunes.tiempo_limite_ms,
      codigo_inicial: inicial,
      modo_test: modo,
      nivel,
      stdin_permitido: tests.some((t) => "stdin" in t.definicion),
      pistas,
      solucion: { codigo: solucion, explicacion_md: explicacion },
      tests,
    };
  }

  leerTests(ruta) {
    const { ok, datos } = this.leerYaml(ruta);
    if (!ok) return [];
    if (datos === null || (Array.isArray(datos) && datos.length === 0)) {
      this.error("sin_tests", ruta, "El ejercicio no tiene tests");
      return [];
    }
    if (!Array.isArray(datos)) {
      this.error("yaml_invalido", ruta, "tests.yaml debe ser una lista");
      return [];
    }
    let tests = [];
    datos.forEach((test, i) => {
      const orden = i + 1;
      if (!esMapa(test)) {
        this.error("test_invalido", ruta, `El test ${orden} debe ser un mapa`);
        return;
      }
      const problemas = [];
      if (typeof test.salida !== "string") problemas.push("`salida` debe ser texto (entre comillas)");
      if (typeof test.visible !== "boolean") problemas.push("`visible` debe ser true o false");
      for (const campo of ["nombre", "preparacion", "llamada", "stdin"]) {
        if (test[campo] !== undefined && test[campo] !== null && typeof test[campo] !== "string") {
          problemas.push(`\`${campo}\` debe ser texto`);
        }
      }
      const comparar = conValor(test, "comparar", "normalizada");
      if (!COMPARACIONES.has(comparar)) {
        problemas.push(`\`comparar\` ${repr(comparar)} inválido (normalizada o exacta)`);
      }
      const desconocidos = Object.keys(test).filter((c) => !CAMPOS_TEST.has(c)).sort();
      if (desconocidos.length) problemas.push(`campos desconocidos: ${JSON.stringify(desconocidos)}`);
      if (problemas.length) {
        this.error("test_invalido", ruta, `Test ${orden}: ${problemas.join("; ")}`);
        return;
      }
      const definicion = { salida: test.salida, comparar };
      for (const campo of ["preparacion", "llamada", "stdin"]) {
        if (test[campo] !== undefined && test[campo] !== null) definicion[campo] = test[campo];
      }
      tests.push({ orden, nombre: test.nombre ?? null, visible: test.visible, definicion });
    });
    if (tests.length === datos.length) {
      const visibles = tests.map((t) => t.visible);
      if (!visibles.some(Boolean) || visibles.every(Boolean)) {
        this.error("tests_visibilidad", ruta, "Debe haber al menos un test visible y al menos uno oculto");
      }
    } else {
      tests = [];
    }
    return tests;
  }
}

/**
 * Valida los archivos de un curso y arma su paquete normalizado (§6.8).
 * Devuelve { errores, advertencias, paquete }; paquete es null si hay errores.
 */
export async function leerPaquete(archivos, { parseYaml, sha256 = sha256Hex } = {}) {
  if (typeof parseYaml !== "function") throw new TypeError("leerPaquete necesita parseYaml");
  const lector = new Lector(archivos, parseYaml, sha256);
  let paquete = lector.validar();
  await Promise.all(lector.pendientes);
  if (lector.errores.length) {
    paquete = null;
  } else {
    paquete.imagenes = Object.fromEntries([...lector.imagenes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
  return { errores: lector.errores, advertencias: lector.advertencias, paquete };
}
