"""Evaluador de ejercicios de Python de la sección de educación.

Es la única fuente de verdad de las reglas de evaluación (especificación §6.5 y
§7.2). Lo usan tal cual, sin copias:

  · el Worker del navegador, que lo carga en Pyodide;
  · el validador local de autores (tools/educacion/validar_curso.py), que lo
    corre con CPython en un subproceso con tiempo límite;
  · el sandbox del servidor para exámenes (fase 9).

Por eso es Python puro, sin dependencias y compatible con 3.11 en adelante.

Reglas de un test:

  · corre en un espacio de nombres nuevo: lo que defina un test no afecta a otro;
  · orden: `preparacion` → código del alumno → `llamada`, en el mismo espacio;
  · se compara toda la salida estándar con `salida` (64 KB como máximo):
    `normalizada` (por defecto) quita los espacios al final de cada línea y los
    saltos finales; `exacta` compara tal cual;
  · si algo falla, el test falla y se informa el tipo de error, con la línea
    relativa al código del alumno.

El tiempo límite NO vive aquí: lo impone quien llama (la página termina el
Worker; el validador, el subproceso). Un ciclo infinito no se puede cortar
desde dentro del mismo intérprete.

Uso como programa (lo usa el validador): un pedido JSON por stdin y la
respuesta JSON por stdout.

    {"tipo": "evaluar", "codigo": "...", "tests": [{"orden", "salida", ...}]}
    {"tipo": "ejecutar", "codigo": "...", "stdin": "..."}
    {"tipo": "lote", "pedidos": [<pedido>, ...]}
"""
import contextlib
import io
import json
import sys
import time

LIMITE_SALIDA = 64 * 1024

ARCHIVO_PREPARACION = "<preparacion>"
ARCHIVO_ALUMNO = "<alumno>"
ARCHIVO_LLAMADA = "<llamada>"


class _SalidaLimitada(io.TextIOBase):
    """Captura stdout y deja de guardar al pasar el límite, sin cortar al alumno."""

    def __init__(self):
        super().__init__()
        self._partes = []
        self._largo = 0
        self.excedida = False

    def writable(self):
        return True

    def write(self, texto):
        if self.excedida:
            return len(texto)
        self._largo += len(texto)
        if self._largo > LIMITE_SALIDA:
            self.excedida = True
            return len(texto)
        self._partes.append(texto)
        return len(texto)

    def valor(self):
        return "".join(self._partes)


def normalizar(texto):
    """Quita los espacios al final de cada línea y los saltos de línea finales."""
    lineas = texto.replace("\r\n", "\n").split("\n")
    return "\n".join(linea.rstrip() for linea in lineas).rstrip("\n")


def _linea_del_alumno(error):
    """La última línea del código del alumno que aparece en la traza, o None."""
    linea = None
    traza = error.__traceback__
    while traza is not None:
        if traza.tb_frame.f_code.co_filename == ARCHIVO_ALUMNO:
            linea = traza.tb_lineno
        traza = traza.tb_next
    return linea


def _ultimo_archivo(error):
    traza = error.__traceback__
    archivo = None
    while traza is not None:
        archivo = traza.tb_frame.f_code.co_filename
        traza = traza.tb_next
    return archivo


def _describir(error, archivo):
    """Convierte una excepción en {tipo, mensaje, linea?}, sin exponer al evaluador."""
    if isinstance(error, SyntaxError):
        descripcion = {"tipo": type(error).__name__, "mensaje": error.msg or str(error)}
        if archivo == ARCHIVO_ALUMNO and error.lineno is not None:
            descripcion["linea"] = error.lineno
        return descripcion
    # Si la llamada del test pide un nombre que el alumno no definió, el
    # problema es «falta la función», no un NameError cualquiera.
    if isinstance(error, NameError) and _ultimo_archivo(error) == ARCHIVO_LLAMADA:
        return {"tipo": "FuncionNoEncontrada", "mensaje": getattr(error, "name", None) or str(error)}
    descripcion = {"tipo": type(error).__name__, "mensaje": str(error)}
    linea = _linea_del_alumno(error)
    if linea is not None:
        descripcion["linea"] = linea
    return descripcion


def _correr(fragmentos, stdin):
    """Corre los fragmentos [(archivo, codigo)] en un espacio nuevo.

    Devuelve (salida_capturada, error_descrito_o_None).
    """
    espacio = {"__name__": "__main__", "__builtins__": __builtins__}
    salida = _SalidaLimitada()
    stdin_original = sys.stdin
    sys.stdin = io.StringIO(stdin or "")
    error = None
    try:
        with contextlib.redirect_stdout(salida):
            for archivo, codigo in fragmentos:
                if not codigo:
                    continue
                try:
                    compilado = compile(codigo, archivo, "exec")
                except SyntaxError as excepcion:
                    error = _describir(excepcion, archivo)
                    break
                try:
                    exec(compilado, espacio)
                except BaseException as excepcion:  # noqa: BLE001 - incluye SystemExit del alumno
                    error = _describir(excepcion, archivo)
                    break
    finally:
        sys.stdin = stdin_original
    if error is None and salida.excedida:
        error = {"tipo": "SalidaDemasiadoLarga", "mensaje": f"La salida pasa de {LIMITE_SALIDA // 1024} KB"}
    return salida.valor(), error


def ejecutar(codigo, stdin=None):
    """Corre código suelto (botón Ejecutar, ejemplos de teoría): {salida, error?}."""
    salida, error = _correr([(ARCHIVO_ALUMNO, codigo)], stdin)
    respuesta = {"salida": salida}
    if error is not None:
        respuesta["error"] = error
    return respuesta


def evaluar(codigo, tests):
    """Evalúa el código del alumno contra los tests.

    Cada test: {orden, salida, preparacion?, llamada?, stdin?, comparar?}.
    Devuelve [{orden, paso, tiempo_ms, obtenido?, esperado?, error?}].
    La página quita `obtenido` y `esperado` de los tests ocultos.
    """
    resultados = []
    for test in tests:
        inicio = time.perf_counter()
        obtenida, error = _correr(
            [
                (ARCHIVO_PREPARACION, test.get("preparacion") or ""),
                (ARCHIVO_ALUMNO, codigo),
                (ARCHIVO_LLAMADA, test.get("llamada") or ""),
            ],
            test.get("stdin"),
        )
        tiempo_ms = round((time.perf_counter() - inicio) * 1000, 1)
        esperada = test.get("salida", "")
        if test.get("comparar", "normalizada") == "exacta":
            coincide = obtenida == esperada
        else:
            coincide = normalizar(obtenida) == normalizar(esperada)
        resultado = {"orden": test.get("orden"), "paso": error is None and coincide, "tiempo_ms": tiempo_ms}
        if not resultado["paso"]:
            resultado["obtenido"] = obtenida
            resultado["esperado"] = esperada
            if error is not None:
                resultado["error"] = error
        resultados.append(resultado)
    return resultados


def atender(pedido):
    tipo = pedido.get("tipo")
    if tipo == "evaluar":
        return {"resultados": evaluar(pedido.get("codigo", ""), pedido.get("tests", []))}
    if tipo == "ejecutar":
        return ejecutar(pedido.get("codigo", ""), pedido.get("stdin"))
    if tipo == "lote":
        return [atender(p) for p in pedido.get("pedidos", [])]
    raise ValueError(f"Pedido desconocido: {tipo!r}")


def _principal():
    sys.stdin.reconfigure(encoding="utf-8")
    salida_real = sys.stdout
    salida_real.reconfigure(encoding="utf-8")
    pedido = json.loads(sys.stdin.read())
    respuesta = atender(pedido)
    salida_real.write(json.dumps(respuesta, ensure_ascii=False))
    salida_real.flush()


if __name__ == "__main__":
    _principal()
