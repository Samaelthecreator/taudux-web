"""Validador local de cursos autoprogresivos (especificación §6 y §7.3).

Uso, desde cualquier carpeta:

    py -3.12 tools/educacion/validar_curso.py <carpeta-del-curso>
    py -3.12 tools/educacion/validar_curso.py <carpeta> --json reporte.json
    py -3.12 tools/educacion/validar_curso.py <carpeta> --paquete curso.zip

Aplica las reglas de §6.6. Los ERRORES impiden cargar el paquete (código de
salida 1); las ADVERTENCIAS se muestran pero permiten continuar. Si no hay
errores, arma el paquete normalizado de §6.8: el mismo JSON que producirá la
Edge Function de carga (fase 2). Los fixtures de tests/educacion/fixtures/ fijan
ese JSON para los dos lectores.

Cada solución, cada código inicial y cada bloque `python ejecutable` se corre
con src/app/features/educacion/runtime/evaluador.py (la misma lógica que usa el
navegador) en un subproceso con tiempo límite, uno por paso.

La regla «comparación con la versión vigente» no está aquí: necesita la base
de datos y la aplica la Edge Function (fase 2).

Códigos de error: yaml_invalido, formato_desconocido, campo_obligatorio,
valor_invalido, slug_invalido, clave_invalida, clave_duplicada,
bloque_inexistente, paso_inexistente, archivo_faltante, tipo_invalido,
test_invalido, sin_tests, tests_visibilidad, solucion_falla, tiempo_excedido,
inicial_aprueba, imagen_inexistente, imagen_grande, ejecutable_sin_salida,
ejecutable_salida_distinta, paquete_grande.

Códigos de advertencia: archivo_sin_listar, teoria_seguida, teoria_sin_ejemplos.

Requiere Python 3.11+ y pyyaml.
"""
import argparse
import concurrent.futures
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import zipfile

import yaml

RAIZ_REPO = pathlib.Path(__file__).resolve().parents[2]
RUTA_EVALUADOR = RAIZ_REPO / "src" / "app" / "features" / "educacion" / "runtime" / "evaluador.py"

FORMATOS_CONOCIDOS = {1}
PATRON_SLUG = re.compile(r"^[a-z0-9-]{3,60}$")
PATRON_CLAVE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
LARGO_MAXIMO_CLAVE = 80
NIVELES_CURSO = {"principiante", "intermedio", "avanzado"}
NIVELES_EJERCICIO = {"🟢": "basico", "🟡": "intermedio", "🔴": "reto",
                     "basico": "basico", "intermedio": "intermedio", "reto": "reto"}
RUNTIMES = {"python"}
MODOS_TEST = {"salida"}
COMPARACIONES = {"normalizada", "exacta"}
ARCHIVOS_EJERCICIO = ("ejercicio.md", "inicial.py", "solucion.py", "tests.yaml")
ARCHIVOS_EJERCICIO_OPCIONALES = ("solucion.md",)
PREDETERMINADOS = {"intentos_para_solucion": 3, "tiempo_limite_ms": 5000}
LIMITE_IMAGEN = 2 * 1024 * 1024
LIMITE_PAQUETE = 20 * 1024 * 1024
# Margen para arrancar el intérprete (e importar NumPy) por encima del límite
# del ejercicio: el límite se mide con los tiempos que reporta el evaluador.
MARGEN_SUBPROCESO_S = 30

PATRON_IMAGEN = re.compile(r"!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
PATRON_EJEMPLO = re.compile(r"^### Ejemplo (\d+)\b", re.MULTILINE)
PATRON_CERCA = re.compile(r"^(`{3,})(.*)$")


class Reporte:
    def __init__(self):
        self.errores = []
        self.advertencias = []

    def error(self, codigo, ruta, mensaje):
        self.errores.append({"codigo": codigo, "ruta": ruta, "mensaje": mensaje})

    def advertencia(self, codigo, ruta, mensaje):
        self.advertencias.append({"codigo": codigo, "ruta": ruta, "mensaje": mensaje})


# --------------------------------------------------------------------------- #
# Lectura
# --------------------------------------------------------------------------- #

def leer_texto(ruta):
    return ruta.read_text(encoding="utf-8").replace("\r\n", "\n")


def leer_yaml(ruta, relativa, reporte):
    try:
        return True, yaml.safe_load(leer_texto(ruta))
    except (yaml.YAMLError, UnicodeDecodeError) as error:
        reporte.error("yaml_invalido", relativa, f"YAML inválido: {error}")
        return False, None


def leer_frontmatter(ruta, relativa, reporte):
    """Separa el frontmatter YAML del cuerpo. Devuelve (datos, cuerpo) o (None, None)."""
    texto = leer_texto(ruta)
    if not texto.startswith("---\n"):
        reporte.error("yaml_invalido", relativa, "Falta el frontmatter (--- al inicio)")
        return None, None
    fin = texto.find("\n---\n", 4)
    if fin == -1 and texto.endswith("\n---"):
        fin = len(texto) - 4
    if fin == -1:
        reporte.error("yaml_invalido", relativa, "El frontmatter no se cierra con ---")
        return None, None
    try:
        datos = yaml.safe_load(texto[4:fin])
    except yaml.YAMLError as error:
        reporte.error("yaml_invalido", relativa, f"Frontmatter inválido: {error}")
        return None, None
    if not isinstance(datos, dict):
        reporte.error("yaml_invalido", relativa, "El frontmatter debe ser un mapa")
        return None, None
    return datos, texto[fin + 5:].strip()


def bloques_de_codigo(markdown):
    """Bloques cercados de primer nivel: [(info, contenido)]. Ignora los de citas."""
    bloques = []
    abierto = None
    for linea in markdown.split("\n"):
        if abierto is None:
            marca = PATRON_CERCA.match(linea)
            if marca:
                abierto = (marca.group(1), marca.group(2).strip(), [])
        elif linea.strip() == abierto[0]:
            bloques.append((abierto[1], "\n".join(abierto[2])))
            abierto = None
        else:
            abierto[2].append(linea)
    return bloques


# --------------------------------------------------------------------------- #
# Reglas de campos
# --------------------------------------------------------------------------- #

def faltantes(datos, campos):
    return [c for c in campos if datos.get(c) in (None, "", [])]


def entero_positivo(valor):
    return isinstance(valor, int) and not isinstance(valor, bool) and valor > 0


def revisar_clave(clave, relativa, reporte):
    if not isinstance(clave, str) or not PATRON_CLAVE.match(clave) or len(clave) > LARGO_MAXIMO_CLAVE:
        reporte.error("clave_invalida", relativa,
                      f"Clave inválida {clave!r}: minúsculas, números y guiones, hasta {LARGO_MAXIMO_CLAVE}")
        return False
    return True


# --------------------------------------------------------------------------- #
# Validación
# --------------------------------------------------------------------------- #

class Curso:
    """Estado de una validación: lo leído, las imágenes y los trabajos a evaluar."""

    def __init__(self, carpeta):
        self.carpeta = carpeta
        self.reporte = Reporte()
        self.claves_paso = {}
        self.claves_bloque = {}
        self.imagenes = {}
        self.trabajos = []  # (relativa, tipo, pedido, ejemplos, tiempo_limite_ms)

    def relativa(self, ruta):
        return ruta.relative_to(self.carpeta).as_posix()

    def revisar_imagen(self, ruta_imagen, origen):
        if re.match(r"^[a-z][a-z0-9+.-]*:", ruta_imagen, re.IGNORECASE):
            return
        destino = (self.carpeta / ruta_imagen).resolve()
        if self.carpeta.resolve() not in destino.parents or not destino.is_file():
            self.reporte.error("imagen_inexistente", origen, f"La imagen {ruta_imagen} no existe en el paquete")
            return
        datos = destino.read_bytes()
        if len(datos) > LIMITE_IMAGEN:
            self.reporte.error("imagen_grande", origen,
                               f"La imagen {ruta_imagen} pesa {len(datos)} bytes; el máximo es 2 MB")
            return
        extension = destino.suffix.lower()
        self.imagenes[ruta_imagen] = f"sha256/{hashlib.sha256(datos).hexdigest()}{extension}"

    def revisar_markdown(self, markdown, relativa):
        """Imágenes referenciadas y bloques ejecutables con su salida declarada."""
        for ruta_imagen in PATRON_IMAGEN.findall(markdown):
            self.revisar_imagen(ruta_imagen, relativa)
        bloques = bloques_de_codigo(markdown)
        ejemplos = []
        for i, (info, contenido) in enumerate(bloques):
            if info != "python ejecutable":
                continue
            siguiente = bloques[i + 1] if i + 1 < len(bloques) else None
            if siguiente is None or siguiente[0] != "text salida":
                self.reporte.error("ejecutable_sin_salida", relativa,
                                   "Un bloque `python ejecutable` no va seguido de un bloque `text salida`")
                continue
            ejemplos.append((contenido, siguiente[1]))
        return ejemplos

    def validar(self):
        reporte = self.reporte
        ruta_curso = self.carpeta / "curso.yaml"
        if not ruta_curso.is_file():
            reporte.error("archivo_faltante", "curso.yaml", "Falta curso.yaml")
            return None
        ok, curso = leer_yaml(ruta_curso, "curso.yaml", reporte)
        if not ok:
            return None
        if not isinstance(curso, dict):
            reporte.error("yaml_invalido", "curso.yaml", "curso.yaml debe ser un mapa")
            return None
        if curso.get("formato") not in FORMATOS_CONOCIDOS:
            reporte.error("formato_desconocido", "curso.yaml",
                          f"formato {curso.get('formato')!r} desconocido; se conoce: {sorted(FORMATOS_CONOCIDOS)}")
            return None
        for campo in faltantes(curso, ("slug", "titulo", "bloques")):
            reporte.error("campo_obligatorio", "curso.yaml", f"Falta el campo obligatorio `{campo}`")
        if reporte.errores:
            return None
        if not isinstance(curso["slug"], str) or not PATRON_SLUG.match(curso["slug"]):
            reporte.error("slug_invalido", "curso.yaml", f"slug {curso['slug']!r} no cumple ^[a-z0-9-]{{3,60}}$")

        predeterminados = dict(PREDETERMINADOS)
        for campo, valor in (curso.get("predeterminados") or {}).items():
            if campo not in PREDETERMINADOS or not entero_positivo(valor):
                reporte.error("valor_invalido", "curso.yaml", f"predeterminados.{campo} inválido: {valor!r}")
            else:
                predeterminados[campo] = valor
        if curso.get("nivel") is not None and curso["nivel"] not in NIVELES_CURSO:
            reporte.error("valor_invalido", "curso.yaml", f"nivel {curso['nivel']!r} inválido")
        runtime = curso.get("runtime", "python")
        if runtime not in RUNTIMES:
            reporte.error("valor_invalido", "curso.yaml", f"runtime {runtime!r} inválido")
        duracion = curso.get("duracion_horas")
        if duracion is not None and (isinstance(duracion, bool) or not isinstance(duracion, (int, float)) or duracion <= 0):
            reporte.error("valor_invalido", "curso.yaml", f"duracion_horas {duracion!r} inválido")
        paquetes = (curso.get("python") or {}).get("paquetes") or []
        if not isinstance(paquetes, list) or not all(isinstance(p, str) for p in paquetes):
            reporte.error("valor_invalido", "curso.yaml", "python.paquetes debe ser una lista de nombres")
            paquetes = []
        if curso.get("portada"):
            self.revisar_imagen(str(curso["portada"]), "curso.yaml")
        if not isinstance(curso["bloques"], list):
            reporte.error("valor_invalido", "curso.yaml", "bloques debe ser una lista")
            return None

        bloques = []
        listados = {"curso.yaml", "imagenes"}
        if curso.get("portada"):
            listados.add(str(curso["portada"]))
        for orden, nombre in enumerate(curso["bloques"], start=1):
            listados.add(str(nombre))
            bloque = self.validar_bloque(str(nombre), orden, runtime, predeterminados)
            if bloque is not None:
                bloques.append(bloque)
        for entrada in sorted(self.carpeta.iterdir()):
            if entrada.name not in listados:
                reporte.advertencia("archivo_sin_listar", entrada.name,
                                    "No está listado en curso.yaml ni es una imagen del curso")

        self.evaluar()

        return {
            "formato": curso["formato"],
            "curso": {
                "slug": curso["slug"],
                "titulo": curso["titulo"],
                "descripcion": (curso.get("descripcion") or "").strip() or None,
                "version": None if curso.get("version") is None else str(curso["version"]),
                "notas_cambios": (curso.get("notas_cambios") or "").strip() or None,
                "duracion_horas": duracion,
                "nivel": curso.get("nivel"),
                "area": curso.get("area"),
                "portada": curso.get("portada"),
                "runtime": runtime,
                "python": {"paquetes": paquetes},
                "predeterminados": predeterminados,
            },
            "bloques": bloques,
            "imagenes": dict(sorted(self.imagenes.items())),
        }

    def validar_bloque(self, nombre, orden, runtime, predeterminados):
        reporte = self.reporte
        carpeta = self.carpeta / nombre
        ruta = carpeta / "bloque.yaml"
        if not carpeta.is_dir() or not ruta.is_file():
            reporte.error("bloque_inexistente", nombre, f"El bloque {nombre} no existe o no tiene bloque.yaml")
            return None
        relativa = self.relativa(ruta)
        ok, datos = leer_yaml(ruta, relativa, reporte)
        if not ok:
            return None
        if not isinstance(datos, dict):
            reporte.error("yaml_invalido", relativa, "bloque.yaml debe ser un mapa")
            return None
        falta = faltantes(datos, ("clave", "titulo", "pasos"))
        for campo in falta:
            reporte.error("campo_obligatorio", relativa, f"Falta el campo obligatorio `{campo}`")
        if falta:
            return None
        if revisar_clave(datos["clave"], relativa, reporte):
            if datos["clave"] in self.claves_bloque:
                reporte.error("clave_duplicada", relativa,
                              f"La clave de bloque {datos['clave']!r} ya la usa {self.claves_bloque[datos['clave']]}")
            self.claves_bloque.setdefault(datos["clave"], relativa)
        if not isinstance(datos["pasos"], list):
            reporte.error("valor_invalido", relativa, "pasos debe ser una lista")
            return None

        pasos = []
        listados = {"bloque.yaml"}
        for orden_paso, nombre_paso in enumerate(datos["pasos"], start=1):
            listados.add(str(nombre_paso))
            paso = self.validar_paso(carpeta / str(nombre_paso), orden_paso, runtime, predeterminados)
            if paso is not None:
                pasos.append(paso)
        for entrada in sorted(carpeta.iterdir()):
            if entrada.name not in listados:
                reporte.advertencia("archivo_sin_listar", self.relativa(entrada),
                                    "No está listado en bloque.yaml")

        # Advertencias de estructura: dos teorías seguidas, y temas sin los tres
        # ejemplos (salvo el último paso del bloque, que es el resumen).
        for anterior, actual in zip(pasos, pasos[1:]):
            if anterior["tipo"] == "teoria" and actual["tipo"] == "teoria":
                reporte.advertencia("teoria_seguida", f"{nombre}/{actual['clave']}",
                                    f"Dos pasos de teoría seguidos: {anterior['clave']} y {actual['clave']}")
        for indice, paso in enumerate(pasos):
            if paso["tipo"] != "teoria" or indice == len(pasos) - 1:
                continue
            numeros = [int(n) for n in PATRON_EJEMPLO.findall(paso["contenido_md"])]
            if numeros != [1, 2, 3]:
                reporte.advertencia("teoria_sin_ejemplos", f"{nombre}/{paso['clave']}",
                                    "El tema no tiene las secciones ### Ejemplo 1, 2 y 3")

        return {
            "clave": datos["clave"],
            "orden": orden,
            "titulo": datos["titulo"],
            "descripcion": datos.get("descripcion"),
            "pasos": pasos,
        }

    def validar_paso(self, ruta, orden, runtime, predeterminados):
        reporte = self.reporte
        if ruta.is_file() and ruta.suffix == ".md":
            return self.validar_teoria(ruta, orden, runtime, predeterminados)
        if ruta.is_dir():
            return self.validar_ejercicio(ruta, orden, runtime, predeterminados)
        reporte.error("paso_inexistente", self.relativa(ruta.parent) + "/" + ruta.name,
                      f"El paso {ruta.name} no existe (debe ser un .md o una carpeta)")
        return None

    def metadatos_comunes(self, datos, relativa, tipo_esperado, predeterminados):
        """Revisa clave, tipo, título, minutos, opcional y límites. None si no sirve."""
        reporte = self.reporte
        falta = faltantes(datos, ("clave", "tipo", "titulo"))
        for campo in falta:
            reporte.error("campo_obligatorio", relativa, f"Falta el campo obligatorio `{campo}`")
        if falta:
            return None
        if datos["tipo"] != tipo_esperado:
            reporte.error("tipo_invalido", relativa,
                          f"tipo {datos['tipo']!r}: un archivo .md es `teoria` y una carpeta es `ejercicio`")
            return None
        if revisar_clave(datos["clave"], relativa, reporte):
            if datos["clave"] in self.claves_paso:
                reporte.error("clave_duplicada", relativa,
                              f"La clave {datos['clave']!r} ya la usa {self.claves_paso[datos['clave']]}")
            self.claves_paso.setdefault(datos["clave"], relativa)
        minutos = datos.get("minutos")
        if minutos is not None and not entero_positivo(minutos):
            reporte.error("valor_invalido", relativa, f"minutos {minutos!r} inválido")
        opcional = datos.get("opcional", False)
        if not isinstance(opcional, bool):
            reporte.error("valor_invalido", relativa, f"opcional {opcional!r} debe ser true o false")
        limites = {}
        for campo, valor in predeterminados.items():
            propio = datos.get(campo)
            if propio is not None and not entero_positivo(propio):
                reporte.error("valor_invalido", relativa, f"{campo} {propio!r} inválido")
                propio = None
            limites[campo] = valor if propio is None else propio
        return {
            "clave": datos["clave"],
            "titulo": datos["titulo"],
            "minutos": minutos,
            "opcional": opcional is True,
            **limites,
        }

    def validar_teoria(self, ruta, orden, runtime, predeterminados):
        relativa = self.relativa(ruta)
        datos, cuerpo = leer_frontmatter(ruta, relativa, self.reporte)
        if datos is None:
            return None
        comunes = self.metadatos_comunes(datos, relativa, "teoria", predeterminados)
        if comunes is None:
            return None
        ejemplos = self.revisar_markdown(cuerpo, relativa)
        if ejemplos:
            pedido = {"tipo": "lote", "pedidos": [{"tipo": "ejecutar", "codigo": c} for c, _ in ejemplos]}
            self.trabajos.append((relativa, "teoria", pedido, ejemplos, comunes["tiempo_limite_ms"]))
        return {
            "clave": comunes["clave"],
            "orden": orden,
            "tipo": "teoria",
            "runtime": runtime,
            "titulo": comunes["titulo"],
            "minutos": comunes["minutos"],
            "opcional": comunes["opcional"],
            "contenido_md": cuerpo,
            "intentos_para_solucion": comunes["intentos_para_solucion"],
            "tiempo_limite_ms": comunes["tiempo_limite_ms"],
            "codigo_inicial": None,
            "modo_test": None,
            "nivel": None,
            "stdin_permitido": False,
            "pistas": [],
            "solucion": None,
            "tests": [],
        }

    def validar_ejercicio(self, carpeta, orden, runtime, predeterminados):
        reporte = self.reporte
        relativa = self.relativa(carpeta)
        falta = [a for a in ARCHIVOS_EJERCICIO if not (carpeta / a).is_file()]
        for archivo in falta:
            reporte.error("archivo_faltante", f"{relativa}/{archivo}", f"Falta {archivo}")
        for entrada in sorted(carpeta.iterdir()):
            if entrada.name not in ARCHIVOS_EJERCICIO + ARCHIVOS_EJERCICIO_OPCIONALES:
                reporte.advertencia("archivo_sin_listar", self.relativa(entrada),
                                    "No es un archivo de ejercicio conocido")
        if falta:
            return None

        relativa_md = f"{relativa}/ejercicio.md"
        datos, enunciado = leer_frontmatter(carpeta / "ejercicio.md", relativa_md, reporte)
        if datos is None:
            return None
        comunes = self.metadatos_comunes(datos, relativa_md, "ejercicio", predeterminados)
        if comunes is None:
            return None
        modo = datos.get("modo", "salida")
        if modo not in MODOS_TEST:
            reporte.error("valor_invalido", relativa_md, f"modo {modo!r} inválido; en el formato 1 solo `salida`")
        nivel = datos.get("nivel")
        if nivel is not None:
            if nivel not in NIVELES_EJERCICIO:
                reporte.error("valor_invalido", relativa_md, f"nivel {nivel!r} inválido (🟢, 🟡 o 🔴)")
                nivel = None
            else:
                nivel = NIVELES_EJERCICIO[nivel]
        pistas = datos.get("pistas") or []
        if not isinstance(pistas, list) or not all(isinstance(p, str) for p in pistas):
            reporte.error("valor_invalido", relativa_md, "pistas debe ser una lista de textos")
            pistas = []

        tests = self.leer_tests(carpeta / "tests.yaml", f"{relativa}/tests.yaml")
        inicial = leer_texto(carpeta / "inicial.py")
        solucion = leer_texto(carpeta / "solucion.py")
        explicacion = None
        if (carpeta / "solucion.md").is_file():
            explicacion = leer_texto(carpeta / "solucion.md").strip() or None
            self.revisar_markdown(explicacion or "", f"{relativa}/solucion.md")
        ejemplos = self.revisar_markdown(enunciado, relativa_md)

        if tests:
            definiciones = [{"orden": t["orden"], **t["definicion"]} for t in tests]
            pedidos = [
                {"tipo": "evaluar", "codigo": solucion, "tests": definiciones},
                {"tipo": "evaluar", "codigo": inicial, "tests": definiciones},
            ] + [{"tipo": "ejecutar", "codigo": c} for c, _ in ejemplos]
            self.trabajos.append((relativa, "ejercicio", {"tipo": "lote", "pedidos": pedidos},
                                  ejemplos, comunes["tiempo_limite_ms"]))

        return {
            "clave": comunes["clave"],
            "orden": orden,
            "tipo": "ejercicio",
            "runtime": runtime,
            "titulo": comunes["titulo"],
            "minutos": comunes["minutos"],
            "opcional": comunes["opcional"],
            "contenido_md": enunciado,
            "intentos_para_solucion": comunes["intentos_para_solucion"],
            "tiempo_limite_ms": comunes["tiempo_limite_ms"],
            "codigo_inicial": inicial,
            "modo_test": modo,
            "nivel": nivel,
            "stdin_permitido": any("stdin" in t["definicion"] for t in tests),
            "pistas": pistas,
            "solucion": {"codigo": solucion, "explicacion_md": explicacion},
            "tests": tests,
        }

    def leer_tests(self, ruta, relativa):
        reporte = self.reporte
        ok, datos = leer_yaml(ruta, relativa, reporte)
        if not ok:
            return []
        if datos is None or datos == []:
            reporte.error("sin_tests", relativa, "El ejercicio no tiene tests")
            return []
        if not isinstance(datos, list):
            reporte.error("yaml_invalido", relativa, "tests.yaml debe ser una lista")
            return []
        tests = []
        for orden, test in enumerate(datos, start=1):
            if not isinstance(test, dict):
                reporte.error("test_invalido", relativa, f"El test {orden} debe ser un mapa")
                continue
            problemas = []
            if not isinstance(test.get("salida"), str):
                problemas.append("`salida` debe ser texto (entre comillas)")
            if not isinstance(test.get("visible"), bool):
                problemas.append("`visible` debe ser true o false")
            for campo in ("nombre", "preparacion", "llamada", "stdin"):
                if test.get(campo) is not None and not isinstance(test[campo], str):
                    problemas.append(f"`{campo}` debe ser texto")
            comparar = test.get("comparar", "normalizada")
            if comparar not in COMPARACIONES:
                problemas.append(f"`comparar` {comparar!r} inválido (normalizada o exacta)")
            desconocidos = set(test) - {"nombre", "visible", "salida", "preparacion", "llamada", "stdin", "comparar"}
            if desconocidos:
                problemas.append(f"campos desconocidos: {sorted(desconocidos)}")
            if problemas:
                reporte.error("test_invalido", relativa, f"Test {orden}: " + "; ".join(problemas))
                continue
            definicion = {"salida": test["salida"], "comparar": comparar}
            for campo in ("preparacion", "llamada", "stdin"):
                if test.get(campo) is not None:
                    definicion[campo] = test[campo]
            tests.append({"orden": orden, "nombre": test.get("nombre"),
                          "visible": test["visible"], "definicion": definicion})
        if len(tests) == len(datos):
            visibles = [t["visible"] for t in tests]
            if not any(visibles) or all(visibles):
                reporte.error("tests_visibilidad", relativa,
                              "Debe haber al menos un test visible y al menos uno oculto")
        else:
            tests = []
        return tests

    # ----------------------------------------------------------------------- #
    # Evaluación con el evaluador compartido
    # ----------------------------------------------------------------------- #

    def evaluar(self):
        if not self.trabajos:
            return
        hilos = max(1, min(8, (os.cpu_count() or 2)))
        with concurrent.futures.ThreadPoolExecutor(hilos) as grupo:
            respuestas = list(grupo.map(self.correr_trabajo, self.trabajos))
        for trabajo, respuesta in zip(self.trabajos, respuestas):
            self.revisar_respuesta(trabajo, respuesta)

    def correr_trabajo(self, trabajo):
        _, _, pedido, _, limite_ms = trabajo
        try:
            proceso = subprocess.run(
                [sys.executable, str(RUTA_EVALUADOR)],
                input=json.dumps(pedido, ensure_ascii=False), capture_output=True,
                text=True, encoding="utf-8", timeout=limite_ms / 1000 * 2 + MARGEN_SUBPROCESO_S,
            )
        except subprocess.TimeoutExpired:
            return None
        if proceso.returncode != 0:
            return {"fallo": proceso.stderr.strip()[-500:]}
        return json.loads(proceso.stdout)

    def revisar_respuesta(self, trabajo, respuesta):
        relativa, tipo, _, ejemplos, limite_ms = trabajo
        reporte = self.reporte
        if respuesta is None:
            reporte.error("tiempo_excedido", relativa,
                          "La evaluación no terminó: ¿un ciclo infinito en la solución, el código inicial o un ejemplo?")
            return
        if isinstance(respuesta, dict) and "fallo" in respuesta:
            raise RuntimeError(f"El evaluador falló con {relativa}: {respuesta['fallo']}")
        salidas_ejemplos = respuesta
        if tipo == "ejercicio":
            solucion, inicial, *salidas_ejemplos = respuesta
            fallidos = [r for r in solucion["resultados"] if not r["paso"]]
            for r in fallidos:
                detalle = r.get("error") or {"obtenido": r.get("obtenido"), "esperado": r.get("esperado")}
                reporte.error("solucion_falla", relativa, f"La solución falla el test {r['orden']}: {detalle}")
            tiempo = sum(r["tiempo_ms"] for r in solucion["resultados"])
            if not fallidos and tiempo > limite_ms:
                reporte.error("tiempo_excedido", relativa,
                              f"La solución tarda {tiempo:.0f} ms; el límite es {limite_ms} ms")
            if all(r["paso"] for r in inicial["resultados"]):
                reporte.error("inicial_aprueba", relativa,
                              "El código inicial pasa todos los tests: el alumno aprobaría sin escribir nada")
        for (codigo, esperada), real in zip(ejemplos, salidas_ejemplos):
            if "error" in real:
                reporte.error("ejecutable_salida_distinta", relativa,
                              f"Un ejemplo ejecutable lanza {real['error']['tipo']}: {real['error']['mensaje']}")
            elif normalizar(real["salida"]) != normalizar(esperada):
                reporte.error("ejecutable_salida_distinta", relativa,
                              f"La salida de un ejemplo no coincide.\n  declarada:\n{esperada}\n  real:\n{real['salida']}")


def normalizar(texto):
    lineas = texto.replace("\r\n", "\n").split("\n")
    return "\n".join(linea.rstrip() for linea in lineas).rstrip("\n")


def validar(carpeta):
    """Valida una carpeta de curso. Devuelve (reporte, paquete_normalizado_o_None)."""
    curso = Curso(pathlib.Path(carpeta))
    paquete = curso.validar()
    if curso.reporte.errores:
        paquete = None
    return curso.reporte, paquete


def construir_paquete(carpeta, destino, slug, limite=LIMITE_PAQUETE):
    """Comprime la carpeta como <slug>/... Devuelve el error de tamaño o None."""
    carpeta = pathlib.Path(carpeta)
    destino = pathlib.Path(destino)
    with zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as archivo:
        for ruta in sorted(carpeta.rglob("*")):
            if ruta.is_file():
                archivo.write(ruta, f"{slug}/{ruta.relative_to(carpeta).as_posix()}")
    tamano = destino.stat().st_size
    if tamano > limite:
        return {"codigo": "paquete_grande", "ruta": destino.name,
                "mensaje": f"El .zip pesa {tamano} bytes; el máximo es {limite // (1024 * 1024)} MB"}
    return None


def _imprimir(reporte):
    for nivel, lista in (("ERROR", reporte.errores), ("ADVERTENCIA", reporte.advertencias)):
        for item in lista:
            print(f"{nivel} [{item['codigo']}] {item['ruta']}: {item['mensaje']}")


def principal(argumentos=None):
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Valida un curso autoprogresivo (formato 1).")
    parser.add_argument("carpeta", help="Carpeta del curso (la que tiene curso.yaml)")
    parser.add_argument("--json", help="Escribe el reporte y el paquete normalizado en este archivo")
    parser.add_argument("--paquete", help="Si no hay errores, genera el .zip listo para subir")
    args = parser.parse_args(argumentos)

    reporte, paquete = validar(args.carpeta)
    if paquete is not None and args.paquete:
        error = construir_paquete(args.carpeta, args.paquete, paquete["curso"]["slug"])
        if error:
            reporte.errores.append(error)
            paquete = None
    _imprimir(reporte)
    if args.json:
        pathlib.Path(args.json).write_text(
            json.dumps({"errores": reporte.errores, "advertencias": reporte.advertencias, "paquete": paquete},
                       ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8")
    if reporte.errores:
        print(f"\n{len(reporte.errores)} errores, {len(reporte.advertencias)} advertencias. El paquete no se puede cargar.")
        return 1
    pasos = sum(len(b["pasos"]) for b in paquete["bloques"])
    ejercicios = sum(1 for b in paquete["bloques"] for p in b["pasos"] if p["tipo"] == "ejercicio")
    tests = sum(len(p["tests"]) for b in paquete["bloques"] for p in b["pasos"])
    print(f"\nTodo correcto: {len(paquete['bloques'])} bloques, {pasos} pasos, {ejercicios} ejercicios, "
          f"{tests} tests de soluciones pasan. {len(reporte.advertencias)} advertencias.")
    return 0


if __name__ == "__main__":
    sys.exit(principal())
