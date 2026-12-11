/*
  Worker del evaluador de Educación (especificación §7.2).

  Carga Pyodide y runtime/evaluador.py, la misma lógica que usan el validador
  local y el sandbox del examen, así que el navegador evalúa igual que ellos.
  Es un worker propio porque el intérprete corre de forma síncrona: un
  `while True:` en el hilo principal congelaría la pestaña. El temporizador
  vive en la página (verificacion.js): al vencer hace terminate().

  Worker de tipo "module", del mismo origen (la CSP no permite workers desde un
  CDN). La URL de Pyodide no está escrita acá: llega en el mensaje `cargar`,
  desde practica.lenguajes.js, como en features/codigo/workers/python.worker.js.

  Protocolo:
    recibe { tipo: "cargar", paquetes: ["numpy"], runtime: { url, indexURL } }
    emite  { tipo: "listo" } o { tipo: "error", mensaje }
    recibe { tipo: "ejecutar", id, codigo, stdin? }
    emite  { tipo: "salida", id, texto } y al final { tipo: "fin", id, error? }
    recibe { tipo: "evaluar", id, codigo, tests: [{ orden, salida, preparacion?, llamada?, stdin?, comparar? }] }
    emite  { tipo: "resultado", id, resultados: [{ orden, paso, tiempo_ms, obtenido?, esperado?, error? }] }
    emite  { tipo: "error", id, mensaje } si el evaluador mismo falla
  evaluador.py devuelve `obtenido` y `esperado` solo de los tests que fallan;
  quitarlos de los ocultos es trabajo de la página del alumno (F4).
*/

const RUTA_EVALUADOR = new URL("../runtime/evaluador.py", import.meta.url);
const CARPETA = "/home/pyodide/taudux_educacion";

let atender = null;

async function cargar({ paquetes = [], runtime }) {
  const { loadPyodide } = await import(runtime.url);
  const pyodide = await loadPyodide({ indexURL: runtime.indexURL });
  if (paquetes.length > 0) {
    await pyodide.loadPackage(paquetes, { messageCallback: () => {} });
  }
  const respuesta = await fetch(RUTA_EVALUADOR);
  if (!respuesta.ok) throw new Error(`No se pudo leer evaluador.py (${respuesta.status})`);
  pyodide.FS.mkdirTree(CARPETA);
  pyodide.FS.writeFile(`${CARPETA}/evaluador.py`, await respuesta.text());
  // Se importa como módulo, no con runPython: su bloque __main__ leería stdin.
  // JSON de ida y vuelta: evita convertir dicts y listas entre los dos mundos.
  atender = pyodide.runPython(`
import json, sys
sys.path.insert(0, ${JSON.stringify(CARPETA)})
import evaluador
lambda pedido: json.dumps(evaluador.atender(json.loads(pedido)), ensure_ascii=False)
`);
}

function correr(pedido) {
  return JSON.parse(atender(JSON.stringify(pedido)));
}

self.addEventListener("message", async ({ data }) => {
  if (data.tipo === "cargar") {
    try {
      await cargar(data);
      self.postMessage({ tipo: "listo" });
    } catch (error) {
      self.postMessage({ tipo: "error", mensaje: String((error && error.message) || error) });
    }
    return;
  }
  const { id } = data;
  try {
    if (!atender) throw new Error("El evaluador no está cargado");
    if (data.tipo === "evaluar") {
      const { resultados } = correr({ tipo: "evaluar", codigo: data.codigo, tests: data.tests });
      self.postMessage({ tipo: "resultado", id, resultados });
    } else if (data.tipo === "ejecutar") {
      const pedido = { tipo: "ejecutar", codigo: data.codigo };
      if (data.stdin !== undefined) pedido.stdin = data.stdin;
      const { salida, error } = correr(pedido);
      // evaluador.py captura la salida completa: llega en un solo trozo.
      if (salida) self.postMessage({ tipo: "salida", id, texto: salida });
      self.postMessage(error ? { tipo: "fin", id, error } : { tipo: "fin", id });
    } else {
      throw new Error(`Pedido desconocido: ${data.tipo}`);
    }
  } catch (error) {
    self.postMessage({ tipo: "error", id, mensaje: String((error && error.message) || error) });
  }
});
