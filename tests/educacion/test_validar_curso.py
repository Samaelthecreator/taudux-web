"""Tests del validador local de cursos (especificación §6.6, §6.8 y §7.3).

Se corren desde la raíz del repositorio:

    py -3.12 -m unittest discover -s tests/educacion -v

Los paquetes son inventados (tests/educacion/fixtures/). El curso real «Python
desde cero» no entra al repositorio: su prueba de aceptación es manual.
"""
import importlib.util
import json
import pathlib
import shutil
import sys
import tempfile
import unittest
import zipfile

RAIZ = pathlib.Path(__file__).resolve().parents[2]
FIXTURES = RAIZ / "tests" / "educacion" / "fixtures"
VALIDO = FIXTURES / "valido"


def cargar_validador():
    ruta = RAIZ / "tools" / "educacion" / "validar_curso.py"
    spec = importlib.util.spec_from_file_location("validar_curso", ruta)
    modulo = importlib.util.module_from_spec(spec)
    sys.modules["validar_curso"] = modulo
    spec.loader.exec_module(modulo)
    return modulo


validador = cargar_validador()


def aplicar_cambios(carpeta, cambios):
    """Aplica los cambios de un caso de fixtures/invalidos.json sobre una copia."""
    for relativa, cambio in cambios.items():
        ruta = carpeta / relativa
        if cambio is None:
            if ruta.is_dir():
                shutil.rmtree(ruta)
            else:
                ruta.unlink()
        elif isinstance(cambio, str):
            ruta.parent.mkdir(parents=True, exist_ok=True)
            ruta.write_text(cambio, encoding="utf-8", newline="\n")
        elif "bytes" in cambio:
            ruta.write_bytes(b"\0" * cambio["bytes"])
        else:
            viejo, nuevo = cambio["reemplazar"]
            texto = ruta.read_text(encoding="utf-8")
            if texto.count(viejo) != 1:
                raise AssertionError(f"{relativa}: {viejo!r} debe aparecer una vez")
            ruta.write_text(texto.replace(viejo, nuevo), encoding="utf-8", newline="\n")


class CopiaDelValido(unittest.TestCase):
    def setUp(self):
        self.temporal = tempfile.TemporaryDirectory()
        self.carpeta = pathlib.Path(self.temporal.name) / "curso"
        shutil.copytree(VALIDO, self.carpeta)

    def tearDown(self):
        self.temporal.cleanup()


class PaqueteValido(unittest.TestCase):
    def test_produce_exactamente_el_json_normalizado(self):
        reporte, paquete = validador.validar(VALIDO)
        self.assertEqual(reporte.errores, [])
        self.assertEqual(reporte.advertencias, [])
        esperado = json.loads((FIXTURES / "valido.json").read_text(encoding="utf-8"))
        self.assertEqual(paquete, esperado)

    def test_fija_lo_que_el_formato_dice(self):
        esperado = json.loads((FIXTURES / "valido.json").read_text(encoding="utf-8"))
        [variables, suma, resumen] = esperado["bloques"][0]["pasos"]
        [saludo, _] = esperado["bloques"][1]["pasos"]
        self.assertEqual([p["orden"] for p in (variables, suma, resumen)], [1, 2, 3])
        self.assertEqual(suma["nivel"], "basico", "🟢 se convierte al cargar")
        self.assertEqual(saludo["nivel"], "intermedio")
        self.assertEqual((saludo["intentos_para_solucion"], saludo["tiempo_limite_ms"]), (2, 3000))
        self.assertEqual((suma["intentos_para_solucion"], suma["tiempo_limite_ms"]), (3, 5000))
        self.assertTrue(saludo["opcional"])
        self.assertTrue(saludo["stdin_permitido"])
        self.assertFalse(suma["stdin_permitido"])
        self.assertEqual(saludo["tests"][2]["definicion"]["comparar"], "exacta")
        self.assertEqual(suma["solucion"]["explicacion_md"],
                         "Se suman las dos variables y se muestra el resultado.")
        self.assertIsNone(saludo["solucion"]["explicacion_md"])
        self.assertEqual(set(esperado["imagenes"]), {"imagenes/diagrama.png", "portada.png"})
        self.assertRegex(esperado["imagenes"]["portada.png"], r"^sha256/[0-9a-f]{64}\.png$")


class PaquetesInvalidos(unittest.TestCase):
    def test_cada_caso_da_exactamente_sus_codigos(self):
        casos = json.loads((FIXTURES / "invalidos.json").read_text(encoding="utf-8"))["casos"]
        for caso in casos:
            with self.subTest(caso["nombre"]), tempfile.TemporaryDirectory() as temporal:
                carpeta = pathlib.Path(temporal) / "curso"
                shutil.copytree(VALIDO, carpeta)
                aplicar_cambios(carpeta, caso["cambios"])
                reporte, paquete = validador.validar(carpeta)
                self.assertEqual(sorted({e["codigo"] for e in reporte.errores}), sorted(caso["errores"]),
                                 reporte.errores)
                self.assertEqual(sorted({a["codigo"] for a in reporte.advertencias}),
                                 sorted(caso["advertencias"]), reporte.advertencias)
                if caso["errores"]:
                    self.assertIsNone(paquete, "con errores no hay paquete normalizado")
                else:
                    self.assertIsNotNone(paquete, "las advertencias permiten continuar")


class CicloInfinito(CopiaDelValido):
    def test_una_solucion_que_no_termina_se_corta(self):
        aplicar_cambios(self.carpeta, {"02-funciones/saludo/solucion.py": "while True:\n    pass\n"})
        validador.MARGEN_SUBPROCESO_S = 1
        try:
            reporte, _ = validador.validar(self.carpeta)
        finally:
            validador.MARGEN_SUBPROCESO_S = 30
        self.assertEqual({e["codigo"] for e in reporte.errores}, {"tiempo_excedido"})


class LineaDeComandos(CopiaDelValido):
    def test_exito_reporte_json_y_paquete_zip(self):
        reporte = self.carpeta.parent / "reporte.json"
        destino = self.carpeta.parent / "curso.zip"
        codigo = validador.principal([str(self.carpeta), "--json", str(reporte), "--paquete", str(destino)])
        self.assertEqual(codigo, 0)
        datos = json.loads(reporte.read_text(encoding="utf-8"))
        self.assertEqual(datos["errores"], [])
        self.assertEqual(datos["paquete"]["curso"]["slug"], "curso-de-prueba")
        with zipfile.ZipFile(destino) as archivo:
            nombres = archivo.namelist()
        self.assertIn("curso-de-prueba/curso.yaml", nombres)
        self.assertIn("curso-de-prueba/02-funciones/saludo/solucion.py", nombres)

    def test_con_errores_sale_con_1_y_sin_paquete(self):
        aplicar_cambios(self.carpeta, {"02-funciones/saludo/solucion.py": None})
        destino = self.carpeta.parent / "curso.zip"
        codigo = validador.principal([str(self.carpeta), "--paquete", str(destino)])
        self.assertEqual(codigo, 1)
        self.assertFalse(destino.exists())

    def test_paquete_de_mas_de_20_mb_es_error(self):
        destino = self.carpeta.parent / "curso.zip"
        error = validador.construir_paquete(self.carpeta, destino, "curso-de-prueba", limite=100)
        self.assertEqual(error["codigo"], "paquete_grande")
        self.assertEqual(validador.LIMITE_PAQUETE, 20 * 1024 * 1024)


if __name__ == "__main__":
    unittest.main()
