// Educación autoprogresiva, F2.4: «Verificar soluciones» en el navegador del
// admin. La Edge Function no ejecuta Python; las reglas de ejecución del
// validador (solucion_falla, tiempo_excedido, inicial_aprueba,
// ejecutable_salida_distinta) las corre esta página con el mismo evaluador.py,
// y publicar exige el resultado en verde.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const {
  ejemplosEjecutables,
  trabajosDeVerificacion,
  revisarRespuesta,
  verificarVersion,
  crearEvaluador,
} = require("../src/app/features/educacion/verificacion.js");

const VALIDO = require(path.join(__dirname, "educacion", "fixtures", "valido.json"));

function copia() {
  return JSON.parse(JSON.stringify(VALIDO));
}

function pasos(paquete) {
  return paquete.bloques.flatMap((b) => b.pasos);
}

function paso(paquete, clave) {
  return pasos(paquete).find((p) => p.clave === clave);
}

// ---------------------------------------------------------------------------
// Ejemplos ejecutables: mismas reglas que bloques_de_codigo del validador.
// ---------------------------------------------------------------------------

test("ejemplosEjecutables toma cada `python ejecutable` seguido de su `text salida`", () => {
  const md = [
    "Texto",
    "```python ejecutable",
    "print(1)",
    "```",
    "",
    "```text salida",
    "1",
    "```",
    "```python",
    "print('no ejecutable')",
    "```",
    "````python ejecutable",
    "print(2)",
    "````",
    "```text salida",
    "2",
    "```",
    "```python ejecutable",
    "print('sin salida')",
    "```",
  ].join("\n");
  assert.deepEqual(ejemplosEjecutables(md), [
    { codigo: "print(1)", salida: "1" },
    { codigo: "print(2)", salida: "2" },
  ]);
});

// ---------------------------------------------------------------------------
// Trabajos: uno por teoría con ejemplos y uno por ejercicio con tests.
// ---------------------------------------------------------------------------

test("trabajosDeVerificacion arma los pedidos como el validador", () => {
  const trabajos = trabajosDeVerificacion(VALIDO);
  const teoria = trabajos.find((t) => t.paso_clave === "variables");
  assert.equal(teoria.tipo, "teoria");
  assert.ok(teoria.ejemplos.length >= 1);
  assert.ok(teoria.pedidos.every((p) => p.tipo === "ejecutar"));

  const ejercicio = trabajos.find((t) => t.paso_clave === "suma-de-variables");
  const original = paso(VALIDO, "suma-de-variables");
  assert.equal(ejercicio.tipo, "ejercicio");
  assert.equal(ejercicio.limite_ms, original.tiempo_limite_ms);
  const [solucion, inicial] = ejercicio.pedidos;
  assert.deepEqual(solucion, {
    tipo: "evaluar",
    codigo: original.solucion.codigo,
    tests: original.tests.map((t) => ({ orden: t.orden, ...t.definicion })),
  });
  assert.equal(inicial.tipo, "evaluar");
  assert.equal(inicial.codigo, original.codigo_inicial);

  // Un resumen sin ejemplos ni tests no genera trabajo.
  assert.equal(trabajos.find((t) => t.paso_clave === "resumen-introduccion"), undefined);
});

// ---------------------------------------------------------------------------
// Revisión de respuestas: los cuatro códigos de ejecución.
// ---------------------------------------------------------------------------

const EJERCICIO = {
  paso_clave: "suma",
  tipo: "ejercicio",
  limite_ms: 100,
  ejemplos: [{ codigo: "print(3)", salida: "3" }],
};

function ok(orden, tiempo_ms = 1) {
  return { orden, paso: true, tiempo_ms };
}
function falla(orden) {
  return { orden, paso: false, tiempo_ms: 1, obtenido: "", esperado: "7" };
}

test("una solución que pasa, un inicial que falla y ejemplos iguales no dan errores", () => {
  const errores = revisarRespuesta(EJERCICIO, [
    { resultados: [ok(1), ok(2)] },
    { resultados: [falla(1), ok(2)] },
    { salida: "3  \n\n" },
  ]);
  assert.deepEqual(errores, []);
});

test("solucion_falla: un error por test que la solución no pasa", () => {
  const errores = revisarRespuesta(EJERCICIO, [
    { resultados: [ok(1), { ...falla(2), error: { tipo: "NameError", mensaje: "x" } }] },
    { resultados: [falla(1), falla(2)] },
    { salida: "3" },
  ]);
  assert.deepEqual(errores.map((e) => [e.codigo, e.paso_clave]), [["solucion_falla", "suma"]]);
  assert.match(errores[0].mensaje, /La solución falla el test 2/);
  assert.match(errores[0].mensaje, /NameError/);
});

test("tiempo_excedido: la solución tarda más que tiempo_limite_ms", () => {
  const errores = revisarRespuesta(EJERCICIO, [
    { resultados: [ok(1, 60), ok(2, 60)] },
    { resultados: [falla(1), falla(2)] },
    { salida: "3" },
  ]);
  assert.deepEqual(errores.map((e) => e.codigo), ["tiempo_excedido"]);
  assert.match(errores[0].mensaje, /120 ms; el límite es 100 ms/);
});

test("tiempo_excedido: el temporizador venció (respuesta nula)", () => {
  const errores = revisarRespuesta(EJERCICIO, null);
  assert.deepEqual(errores.map((e) => e.codigo), ["tiempo_excedido"]);
  assert.match(errores[0].mensaje, /no terminó/);
});

test("inicial_aprueba: el código inicial pasa todos los tests", () => {
  const errores = revisarRespuesta(EJERCICIO, [
    { resultados: [ok(1), ok(2)] },
    { resultados: [ok(1), ok(2)] },
    { salida: "3" },
  ]);
  assert.deepEqual(errores.map((e) => e.codigo), ["inicial_aprueba"]);
});

test("ejecutable_salida_distinta: salida diferente o excepción en un ejemplo", () => {
  const distinta = revisarRespuesta({ ...EJERCICIO, tipo: "teoria" }, [{ salida: "4" }]);
  assert.deepEqual(distinta.map((e) => e.codigo), ["ejecutable_salida_distinta"]);
  assert.match(distinta[0].mensaje, /no coincide/);

  const excepcion = revisarRespuesta({ ...EJERCICIO, tipo: "teoria" }, [
    { salida: "", error: { tipo: "ZeroDivisionError", mensaje: "division by zero" } },
  ]);
  assert.deepEqual(excepcion.map((e) => e.codigo), ["ejecutable_salida_distinta"]);
  assert.match(excepcion[0].mensaje, /ZeroDivisionError: division by zero/);
});

test("la comparación de ejemplos es normalizada, no exacta", () => {
  const errores = revisarRespuesta({ ...EJERCICIO, tipo: "teoria" }, [{ salida: "3   \r\n\n" }]);
  assert.deepEqual(errores, []);
});

// ---------------------------------------------------------------------------
// verificarVersion: recorre los trabajos y arma el jsonb de edu_versiones.
// ---------------------------------------------------------------------------

const SOLUCIONES = new Set(pasos(VALIDO).filter((p) => p.solucion).map((p) => p.solucion.codigo));

function evaluadorFalso({ colgar = () => false } = {}) {
  const llamadas = { cargar: [], pedidos: [] };
  return {
    llamadas,
    async cargar(paquetes) {
      llamadas.cargar.push(paquetes);
    },
    async evaluar(codigo, tests, limite) {
      llamadas.pedidos.push({ tipo: "evaluar", codigo, limite });
      if (colgar(codigo)) return null;
      // Las soluciones del fixture pasan todo; cualquier otro código falla todo.
      const esSolucion = SOLUCIONES.has(codigo);
      return { resultados: tests.map((t) => (esSolucion ? ok(t.orden) : falla(t.orden))) };
    },
    async ejecutar(codigo, stdin, limite) {
      llamadas.pedidos.push({ tipo: "ejecutar", codigo, limite });
      if (colgar(codigo)) return null;
      return { salida: ejemplosEjecutables(pasos(VALIDO).map((p) => p.contenido_md).join("\n"))
        .find((e) => e.codigo === codigo)?.salida ?? "" };
    },
  };
}

test("verificarVersion aprueba el paquete válido y carga los paquetes de curso.python", async () => {
  const evaluador = evaluadorFalso();
  const avance = [];
  let reloj = 1000;
  const verificacion = await verificarVersion(VALIDO, {
    evaluador,
    pyodide: "314.0.4",
    ahora: () => (reloj += 10),
    alAvanzar: (hechos, total) => avance.push([hechos, total]),
  });
  const trabajos = trabajosDeVerificacion(VALIDO);
  assert.deepEqual(evaluador.llamadas.cargar, [["numpy"]]);
  assert.equal(verificacion.aprobada, true);
  assert.deepEqual(verificacion.errores, []);
  assert.equal(verificacion.pyodide, "314.0.4");
  assert.equal(verificacion.pasos, trabajos.length);
  assert.equal(
    verificacion.tests,
    pasos(VALIDO).reduce((n, p) => n + (p.tests || []).length, 0),
  );
  assert.equal(typeof verificacion.duracion_ms, "number");
  assert.deepEqual(avance.at(-1), [trabajos.length, trabajos.length]);
});

test("verificarVersion reprueba con una solución rota y lo dice por paso", async () => {
  const roto = copia();
  paso(roto, "suma-de-variables").solucion.codigo = "# nada\n";
  const verificacion = await verificarVersion(roto, { evaluador: evaluadorFalso(), ahora: () => 0 });
  assert.equal(verificacion.aprobada, false);
  assert.ok(
    verificacion.errores.some((e) => e.codigo === "solucion_falla" && e.paso_clave === "suma-de-variables"),
  );
});

test("verificarVersion corta el trabajo de un paso colgado y sigue con los demás", async () => {
  const solucion = paso(VALIDO, "suma-de-variables").solucion.codigo;
  const evaluador = evaluadorFalso({ colgar: (codigo) => codigo === solucion });
  const verificacion = await verificarVersion(VALIDO, { evaluador, ahora: () => 0 });
  assert.equal(verificacion.aprobada, false);
  assert.deepEqual(
    verificacion.errores.map((e) => [e.codigo, e.paso_clave]),
    [["tiempo_excedido", "suma-de-variables"]],
  );
  // Siguió con los pasos de después.
  const ultimo = trabajosDeVerificacion(VALIDO).at(-1);
  assert.ok(evaluador.llamadas.pedidos.some((p) => ultimo.pedidos.some((q) => q.codigo === p.codigo)));
});

// ---------------------------------------------------------------------------
// crearEvaluador: cliente del Worker con el temporizador en la página (§7.2).
// ---------------------------------------------------------------------------

function entornoFalso() {
  const workers = [];
  const timers = [];
  class WorkerFalso {
    constructor(url, opciones) {
      this.url = url;
      this.opciones = opciones;
      this.enviados = [];
      this.terminado = false;
      this.oyentes = { message: [], error: [] };
      workers.push(this);
    }
    addEventListener(tipo, fn) {
      this.oyentes[tipo].push(fn);
    }
    postMessage(mensaje) {
      this.enviados.push(mensaje);
      if (mensaje.tipo === "cargar") queueMicrotask(() => this.emitir({ tipo: "listo" }));
    }
    emitir(data) {
      for (const fn of this.oyentes.message) fn({ data });
    }
    terminate() {
      this.terminado = true;
    }
  }
  return {
    workers,
    timers,
    opciones: {
      crearWorker: (url, opciones) => new WorkerFalso(url, opciones),
      runtime: { url: "https://cdn/pyodide.mjs", indexURL: "https://cdn/" },
      setTimeout: (fn, ms) => {
        timers.push({ fn, ms, activo: true });
        return timers.length - 1;
      },
      clearTimeout: (id) => {
        if (timers[id]) timers[id].activo = false;
      },
    },
  };
}

const tick = () => new Promise((r) => setImmediate(r));

test("crearEvaluador carga el Worker de módulo con la URL de Pyodide y los paquetes", async () => {
  const entorno = entornoFalso();
  const evaluador = crearEvaluador(entorno.opciones);
  await evaluador.cargar(["numpy"]);
  const [worker] = entorno.workers;
  assert.match(worker.url, /educacion\/workers\/evaluador\.worker\.js$/);
  assert.deepEqual(worker.opciones, { type: "module" });
  assert.deepEqual(worker.enviados[0], {
    tipo: "cargar",
    paquetes: ["numpy"],
    runtime: entorno.opciones.runtime,
  });
});

test("crearEvaluador resuelve evaluar con el resultado del Worker y apaga el temporizador", async () => {
  const entorno = entornoFalso();
  const evaluador = crearEvaluador(entorno.opciones);
  await evaluador.cargar([]);
  const [worker] = entorno.workers;
  const promesa = evaluador.evaluar("print(1)", [{ orden: 1, salida: "1" }], 5000);
  await tick();
  const pedido = worker.enviados.at(-1);
  assert.equal(pedido.tipo, "evaluar");
  assert.equal(entorno.timers.at(-1).ms, 5000);
  worker.emitir({ tipo: "resultado", id: pedido.id, resultados: [ok(1)] });
  assert.deepEqual(await promesa, { resultados: [ok(1)] });
  assert.equal(entorno.timers.at(-1).activo, false);
});

test("crearEvaluador junta la salida de ejecutar hasta `fin`", async () => {
  const entorno = entornoFalso();
  const evaluador = crearEvaluador(entorno.opciones);
  await evaluador.cargar([]);
  const [worker] = entorno.workers;
  const promesa = evaluador.ejecutar("print(1/0)", undefined, 5000);
  await tick();
  const { id } = worker.enviados.at(-1);
  worker.emitir({ tipo: "salida", id, texto: "a\n" });
  worker.emitir({ tipo: "salida", id, texto: "b\n" });
  worker.emitir({ tipo: "fin", id, error: { tipo: "ZeroDivisionError", mensaje: "division by zero" } });
  assert.deepEqual(await promesa, {
    salida: "a\nb\n",
    error: { tipo: "ZeroDivisionError", mensaje: "division by zero" },
  });
});

test("al vencer el temporizador: terminate(), respuesta nula y Worker nuevo para lo siguiente", async () => {
  const entorno = entornoFalso();
  const evaluador = crearEvaluador(entorno.opciones);
  await evaluador.cargar(["numpy"]);
  const promesa = evaluador.evaluar("while True: pass", [{ orden: 1, salida: "" }], 5000);
  await tick();
  entorno.timers.at(-1).fn();
  assert.equal(await promesa, null);
  assert.equal(entorno.workers[0].terminado, true);

  // El siguiente pedido recrea el Worker y lo vuelve a cargar con los mismos paquetes.
  const siguiente = evaluador.ejecutar("print(2)", undefined, 5000);
  await tick();
  await tick();
  assert.equal(entorno.workers.length, 2);
  const nuevo = entorno.workers[1];
  assert.deepEqual(nuevo.enviados[0].paquetes, ["numpy"]);
  const { id } = nuevo.enviados.at(-1);
  nuevo.emitir({ tipo: "fin", id });
  assert.deepEqual(await siguiente, { salida: "" });
});

test("un fallo al cargar rechaza y permite reintentar con otro Worker", async () => {
  const entorno = entornoFalso();
  entorno.opciones.crearWorker = ((original) => (url, opciones) => {
    const w = original(url, opciones);
    if (entorno.workers.length === 1) {
      w.postMessage = (m) => {
        w.enviados.push(m);
        queueMicrotask(() => w.emitir({ tipo: "error", mensaje: "sin red" }));
      };
    }
    return w;
  })(entorno.opciones.crearWorker);
  const evaluador = crearEvaluador(entorno.opciones);
  await assert.rejects(evaluador.cargar([]), /sin red/);
  assert.equal(entorno.workers[0].terminado, true);
  await evaluador.cargar([]);
  assert.equal(entorno.workers.length, 2);
});
