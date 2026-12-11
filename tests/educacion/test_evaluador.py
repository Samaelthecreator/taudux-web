"""Tests del evaluador de Python de la sección de educación (especificación §6.5 y §7.2).

Se corren desde la raíz del repositorio:

    py -3.12 -m unittest discover -s tests/educacion -v
"""
import importlib.util
import json
import pathlib
import subprocess
import sys
import unittest

RAIZ = pathlib.Path(__file__).resolve().parents[2]
RUTA_EVALUADOR = RAIZ / "src" / "app" / "features" / "educacion" / "runtime" / "evaluador.py"


def cargar_evaluador():
    spec = importlib.util.spec_from_file_location("evaluador", RUTA_EVALUADOR)
    modulo = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(modulo)
    return modulo


evaluador = cargar_evaluador()


def test(orden=1, salida="", **campos):
    return {"orden": orden, "salida": salida, **campos}


class Normalizar(unittest.TestCase):
    def test_quita_espacios_al_final_de_linea_y_saltos_finales(self):
        self.assertEqual(evaluador.normalizar("a  \nb\t\n\n"), "a\nb")

    def test_conserva_espacios_al_inicio_y_lineas_vacias_intermedias(self):
        self.assertEqual(evaluador.normalizar("  a\n\nb"), "  a\n\nb")

    def test_unifica_fin_de_linea_windows(self):
        self.assertEqual(evaluador.normalizar("a\r\nb\r\n"), "a\nb")


class Evaluar(unittest.TestCase):
    def test_orden_preparacion_codigo_llamada_en_el_mismo_espacio(self):
        [r] = evaluador.evaluar(
            "y = x * 2\nprint('alumno', y)",
            [test(preparacion="x = 3\nprint('prep')", llamada="print('llamada', y + 1)",
                  salida="prep\nalumno 6\nllamada 7")],
        )
        self.assertTrue(r["paso"], r)
        self.assertEqual(r["orden"], 1)
        self.assertIsInstance(r["tiempo_ms"], (int, float))

    def test_cada_test_corre_en_un_espacio_nuevo(self):
        resultados = evaluador.evaluar(
            "try:\n    contador += 1\nexcept NameError:\n    contador = 1\nprint(contador)",
            [test(1, "1"), test(2, "1")],
        )
        self.assertEqual([r["paso"] for r in resultados], [True, True])

    def test_comparacion_normalizada_por_defecto(self):
        [r] = evaluador.evaluar("print('hola   ')\nprint()", [test(salida="hola")])
        self.assertTrue(r["paso"])

    def test_comparacion_exacta(self):
        [r] = evaluador.evaluar("print('hola ')", [test(salida="hola ", comparar="exacta")])
        self.assertFalse(r["paso"], "exacta incluye el salto de línea final de print")
        [r] = evaluador.evaluar("print('hola ')", [test(salida="hola \n", comparar="exacta")])
        self.assertTrue(r["paso"])

    def test_salida_distinta_falla_y_devuelve_obtenido_y_esperado(self):
        [r] = evaluador.evaluar("print(1)", [test(salida="2")])
        self.assertFalse(r["paso"])
        self.assertEqual(r["obtenido"], "1\n")
        self.assertEqual(r["esperado"], "2")
        self.assertNotIn("error", r)

    def test_stdin_alimenta_input(self):
        [r] = evaluador.evaluar("nombre = input()\nprint('Hola', nombre)",
                                [test(stdin="Luis\n", salida="Hola Luis")])
        self.assertTrue(r["paso"], r)

    def test_error_del_alumno_con_linea_relativa_a_su_codigo(self):
        [r] = evaluador.evaluar("a = 1\nb = a / 0", [test(preparacion="x = 1\ny = 2\nz = 3", salida="")])
        self.assertFalse(r["paso"])
        self.assertEqual(r["error"]["tipo"], "ZeroDivisionError")
        self.assertEqual(r["error"]["linea"], 2)
        self.assertIn("division", r["error"]["mensaje"])

    def test_error_de_sintaxis_con_su_linea(self):
        [r] = evaluador.evaluar("x = 1\nif x\n    pass", [test(salida="")])
        self.assertEqual(r["error"]["tipo"], "SyntaxError")
        self.assertEqual(r["error"]["linea"], 2)

    def test_funcion_no_encontrada(self):
        [r] = evaluador.evaluar("def otra():\n    pass", [test(llamada="print(es_primo(7))", salida="True")])
        self.assertFalse(r["paso"])
        self.assertEqual(r["error"], {"tipo": "FuncionNoEncontrada", "mensaje": "es_primo"})

    def test_error_dentro_de_la_funcion_del_alumno_apunta_a_su_linea(self):
        codigo = "def f(n):\n    return n / 0"
        [r] = evaluador.evaluar(codigo, [test(llamada="print(f(1))", salida="")])
        self.assertEqual(r["error"]["tipo"], "ZeroDivisionError")
        self.assertEqual(r["error"]["linea"], 2)

    def test_salida_mayor_a_64_kb_falla(self):
        [r] = evaluador.evaluar("print('x' * 70000)", [test(salida="x" * 70000)])
        self.assertFalse(r["paso"])
        self.assertEqual(r["error"]["tipo"], "SalidaDemasiadoLarga")

    def test_exit_del_alumno_no_mata_al_evaluador(self):
        resultados = evaluador.evaluar("import sys\nsys.exit(0)", [test(1, ""), test(2, "")])
        self.assertEqual(len(resultados), 2)
        self.assertEqual(resultados[0]["error"]["tipo"], "SystemExit")


class Ejecutar(unittest.TestCase):
    def test_devuelve_salida_y_error(self):
        self.assertEqual(evaluador.ejecutar("print('hola')"), {"salida": "hola\n"})
        r = evaluador.ejecutar("print('antes')\nraise ValueError('mal')")
        self.assertEqual(r["salida"], "antes\n")
        self.assertEqual(r["error"], {"tipo": "ValueError", "mensaje": "mal", "linea": 2})


class LineaDeComandos(unittest.TestCase):
    """El validador local lo usa en un subproceso, con JSON por stdin y stdout."""

    def correr(self, pedido):
        proceso = subprocess.run(
            [sys.executable, str(RUTA_EVALUADOR)],
            input=json.dumps(pedido), capture_output=True, text=True, encoding="utf-8", timeout=30,
        )
        self.assertEqual(proceso.returncode, 0, proceso.stderr)
        return json.loads(proceso.stdout)

    def test_evaluar(self):
        respuesta = self.correr({"tipo": "evaluar", "codigo": "print(2 + 2)", "tests": [test(salida="4")]})
        self.assertEqual(respuesta["resultados"][0]["paso"], True)

    def test_ejecutar(self):
        respuesta = self.correr({"tipo": "ejecutar", "codigo": "print('ñ')"})
        self.assertEqual(respuesta, {"salida": "ñ\n"})

    def test_lote(self):
        respuesta = self.correr({"tipo": "lote", "pedidos": [
            {"tipo": "ejecutar", "codigo": "print(1)"},
            {"tipo": "evaluar", "codigo": "", "tests": [test(salida="")]},
        ]})
        self.assertEqual(respuesta[0], {"salida": "1\n"})
        self.assertTrue(respuesta[1]["resultados"][0]["paso"])


if __name__ == "__main__":
    unittest.main()
