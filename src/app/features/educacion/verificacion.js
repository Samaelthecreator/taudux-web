/*
  «Verificar soluciones» de la vista previa (especificación §7.1, paso 4).

  La Edge Function edu-cargar-curso no ejecuta Python: aplica las reglas
  estructurales y deja para acá las de ejecución del validador
  (tools/educacion/validar_curso.py, revisar_respuesta):

    solucion_falla             la solución no pasa algún test
    tiempo_excedido            la solución tarda más que tiempo_limite_ms, o el
                               temporizador venció (¿un ciclo infinito?)
    inicial_aprueba            el código inicial pasa todos los tests
    ejecutable_salida_distinta un ejemplo `python ejecutable` no da su salida

  Corre el mismo evaluador.py, cargado en Pyodide por
  workers/evaluador.worker.js. El resultado se guarda con
  edu_guardar_verificacion(), y edu_publicar_version() exige `aprobada`.

  El archivo tiene dos partes:
  - un núcleo puro (ejemplosEjecutables, trabajosDeVerificacion,
    revisarRespuesta, verificarVersion) que trabaja sobre el paquete
    normalizado (§6.8): pasos con contenido_md, codigo_inicial,
    tiempo_limite_ms, solucion y tests;
  - crearEvaluador, el cliente del Worker. El temporizador vive en la página
    (§7.2): al vencer hace terminate() y el siguiente pedido arranca un Worker
    nuevo con los mismos paquetes.

  Script clásico: en el navegador queda en window.EducacionVerificacion; en
  node se prueba con require (tests/educacion-verificacion.test.js).
*/
(function (raiz) {
  "use strict";

  const URL_WORKER = "/app/features/educacion/workers/evaluador.worker.js";

  // Mismo patrón que PATRON_CERCA del validador y de paquete.mjs.
  const PATRON_CERCA = /^(`{3,})([^\n]*)$/;

  /** Quita los espacios al final de cada línea y los saltos finales (evaluador.normalizar). */
  function normalizar(texto) {
    return String(texto)
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((linea) => linea.replace(/\s+$/, ""))
      .join("\n")
      .replace(/\n+$/, "");
  }

  /** Bloques cercados de primer nivel: [{info, contenido}] (bloques_de_codigo). */
  function bloquesDeCodigo(markdown) {
    const bloques = [];
    let abierto = null;
    for (const linea of String(markdown || "").split("\n")) {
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

  /**
   * Cada bloque `python ejecutable` seguido de un bloque `text salida`. Uno sin
   * salida ya lo rechazó la carga (ejecutable_sin_salida), así que se ignora.
   */
  function ejemplosEjecutables(markdown) {
    const bloques = bloquesDeCodigo(markdown);
    const ejemplos = [];
    bloques.forEach((bloque, i) => {
      if (bloque.info !== "python ejecutable") return;
      const siguiente = bloques[i + 1];
      if (!siguiente || siguiente.info !== "text salida") return;
      ejemplos.push({ codigo: bloque.contenido, salida: siguiente.contenido });
    });
    return ejemplos;
  }

  function pasosDe(paquete) {
    return (paquete.bloques || []).flatMap((bloque) => bloque.pasos || []);
  }

  /**
   * Un trabajo por teoría con ejemplos y uno por ejercicio con tests, con los
   * pedidos en el orden del validador: solución, inicial y luego los ejemplos.
   */
  function trabajosDeVerificacion(paquete) {
    const trabajos = [];
    for (const paso of pasosDe(paquete)) {
      const ejemplos = ejemplosEjecutables(paso.contenido_md);
      const ejecutarEjemplos = ejemplos.map((e) => ({ tipo: "ejecutar", codigo: e.codigo }));
      const base = { paso_clave: paso.clave, tipo: paso.tipo, limite_ms: paso.tiempo_limite_ms, ejemplos };
      if (paso.tipo === "ejercicio") {
        const tests = (paso.tests || []).map((t) => ({ orden: t.orden, ...t.definicion }));
        if (tests.length === 0) continue;
        trabajos.push({
          ...base,
          pedidos: [
            { tipo: "evaluar", codigo: (paso.solucion && paso.solucion.codigo) || "", tests },
            { tipo: "evaluar", codigo: paso.codigo_inicial || "", tests },
            ...ejecutarEjemplos,
          ],
        });
      } else if (ejemplos.length > 0) {
        trabajos.push({ ...base, pedidos: ejecutarEjemplos });
      }
    }
    return trabajos;
  }

  /**
   * Las respuestas del evaluador para un trabajo, en el orden de sus pedidos,
   * o null si el temporizador venció. Devuelve [{codigo, paso_clave, mensaje}].
   */
  function revisarRespuesta(trabajo, respuestas) {
    const errores = [];
    const error = (codigo, mensaje) => errores.push({ codigo, paso_clave: trabajo.paso_clave, mensaje });
    if (respuestas === null) {
      error("tiempo_excedido",
        "La evaluación no terminó: ¿un ciclo infinito en la solución, el código inicial o un ejemplo?");
      return errores;
    }
    let salidasEjemplos = respuestas;
    if (trabajo.tipo === "ejercicio") {
      const [solucion, inicial, ...resto] = respuestas;
      salidasEjemplos = resto;
      const fallidos = solucion.resultados.filter((r) => !r.paso);
      for (const r of fallidos) {
        const detalle = r.error || { obtenido: r.obtenido, esperado: r.esperado };
        error("solucion_falla", `La solución falla el test ${r.orden}: ${JSON.stringify(detalle)}`);
      }
      const tiempo = solucion.resultados.reduce((suma, r) => suma + r.tiempo_ms, 0);
      if (fallidos.length === 0 && tiempo > trabajo.limite_ms) {
        error("tiempo_excedido", `La solución tarda ${Math.round(tiempo)} ms; el límite es ${trabajo.limite_ms} ms`);
      }
      if (inicial.resultados.every((r) => r.paso)) {
        error("inicial_aprueba", "El código inicial pasa todos los tests: el alumno aprobaría sin escribir nada");
      }
    }
    trabajo.ejemplos.forEach((ejemplo, i) => {
      const real = salidasEjemplos[i];
      if (real.error) {
        error("ejecutable_salida_distinta",
          `Un ejemplo ejecutable lanza ${real.error.tipo}: ${real.error.mensaje}`);
      } else if (normalizar(real.salida) !== normalizar(ejemplo.salida)) {
        error("ejecutable_salida_distinta",
          `La salida de un ejemplo no coincide.\n  declarada:\n${ejemplo.salida}\n  real:\n${real.salida}`);
      }
    });
    return errores;
  }

  /**
   * Corre todos los trabajos con `evaluador` (crearEvaluador o un doble) y
   * arma el jsonb de edu_versiones.verificacion. Un paso colgado no frena a los
   * demás: su trabajo se corta y la verificación sigue.
   */
  async function verificarVersion(paquete, opciones) {
    const { evaluador, pyodide = null, ahora = Date.now, alAvanzar } = opciones;
    const inicio = ahora();
    const paquetes = (paquete.curso && paquete.curso.python && paquete.curso.python.paquetes) || [];
    await evaluador.cargar(paquetes);
    const trabajos = trabajosDeVerificacion(paquete);
    const errores = [];
    for (let i = 0; i < trabajos.length; i += 1) {
      const trabajo = trabajos[i];
      let respuestas = [];
      for (const pedido of trabajo.pedidos) {
        const respuesta = pedido.tipo === "evaluar"
          ? await evaluador.evaluar(pedido.codigo, pedido.tests, trabajo.limite_ms)
          : await evaluador.ejecutar(pedido.codigo, pedido.stdin, trabajo.limite_ms);
        if (respuesta === null) {
          respuestas = null;
          break;
        }
        respuestas.push(respuesta);
      }
      errores.push(...revisarRespuesta(trabajo, respuestas));
      if (alAvanzar) alAvanzar(i + 1, trabajos.length);
    }
    return {
      aprobada: errores.length === 0,
      pyodide,
      pasos: trabajos.length,
      tests: pasosDe(paquete).reduce((n, paso) => n + (paso.tests || []).length, 0),
      duracion_ms: ahora() - inicio,
      errores,
    };
  }

  /**
   * Cliente del Worker evaluador (protocolo §7.2). Un pedido a la vez.
   * Opciones: runtime {url, indexURL} de practica.lenguajes.js; crearWorker,
   * setTimeout y clearTimeout se inyectan en los tests.
   */
  function crearEvaluador(opciones) {
    const {
      runtime,
      urlWorker = URL_WORKER,
      crearWorker = (url, opcionesWorker) => new Worker(url, opcionesWorker),
      setTimeout: programar = (fn, ms) => setTimeout(fn, ms),
      clearTimeout: cancelar = (id) => clearTimeout(id),
    } = opciones;

    let worker = null;
    let carga = null; // promesa de la carga del worker actual
    let paquetes = [];
    let siguienteId = 1;
    const pendientes = new Map();

    function descartar() {
      if (worker) worker.terminate();
      worker = null;
      carga = null;
    }

    function cerrar(id, valor) {
      const pendiente = pendientes.get(id);
      if (!pendiente) return;
      pendientes.delete(id);
      cancelar(pendiente.temporizador);
      pendiente.resolver(valor);
    }

    function fallarTodo(error) {
      for (const [id, pendiente] of pendientes) {
        pendientes.delete(id);
        cancelar(pendiente.temporizador);
        pendiente.rechazar(error);
      }
    }

    function asegurarWorker() {
      if (carga) return carga;
      const propio = crearWorker(urlWorker, { type: "module" });
      worker = propio;
      carga = new Promise((resolver, rechazar) => {
        propio.addEventListener("message", ({ data }) => {
          if (worker !== propio) return; // mensaje tardío de un worker descartado
          if (data.tipo === "listo") return resolver();
          if (data.tipo === "error" && data.id === undefined) return rechazar(new Error(data.mensaje));
          const pendiente = pendientes.get(data.id);
          if (!pendiente) return;
          if (data.tipo === "salida") pendiente.salida += data.texto;
          else if (data.tipo === "fin") {
            cerrar(data.id, data.error ? { salida: pendiente.salida, error: data.error } : { salida: pendiente.salida });
          } else if (data.tipo === "resultado") cerrar(data.id, { resultados: data.resultados });
          else if (data.tipo === "error") {
            pendientes.delete(data.id);
            cancelar(pendiente.temporizador);
            pendiente.rechazar(new Error(data.mensaje));
          }
        });
        propio.addEventListener("error", (evento) => {
          const error = new Error(evento.message || "El worker del evaluador falló.");
          rechazar(error);
          fallarTodo(error);
        });
        propio.postMessage({ tipo: "cargar", paquetes, runtime });
      });
      // Sin esto, un fallo de red dejaría un worker muerto que impide reintentar.
      carga.catch(() => {
        if (worker === propio) descartar();
      });
      return carga;
    }

    async function pedir(mensaje, limiteMs) {
      await asegurarWorker();
      const id = siguienteId++;
      return new Promise((resolver, rechazar) => {
        const temporizador = programar(() => {
          if (!pendientes.has(id)) return;
          pendientes.delete(id);
          descartar();
          resolver(null);
        }, limiteMs);
        pendientes.set(id, { resolver, rechazar, temporizador, salida: "" });
        worker.postMessage({ ...mensaje, id });
      });
    }

    return {
      cargar(lista) {
        paquetes = Array.isArray(lista) ? lista.slice() : [];
        return asegurarWorker();
      },
      evaluar(codigo, tests, limiteMs) {
        return pedir({ tipo: "evaluar", codigo, tests }, limiteMs);
      },
      ejecutar(codigo, stdin, limiteMs) {
        const mensaje = { tipo: "ejecutar", codigo };
        if (stdin !== undefined && stdin !== null) mensaje.stdin = stdin;
        return pedir(mensaje, limiteMs);
      },
      terminar: descartar,
    };
  }

  const api = Object.freeze({
    ejemplosEjecutables,
    trabajosDeVerificacion,
    revisarRespuesta,
    verificarVersion,
    crearEvaluador,
  });

  if (typeof module === "object" && module.exports) module.exports = api;
  else raiz.EducacionVerificacion = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
