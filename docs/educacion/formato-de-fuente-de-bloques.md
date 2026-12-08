> **Aviso.** Este documento describe el formato de la **fuente** que usa quien escribe el curso (un `.md` por bloque). **No es el formato que carga la plataforma.** El formato del paquete que se sube a la plataforma está en la sección 6 de [especificacion-educacion-autoprogresiva.md](especificacion-educacion-autoprogresiva.md); si algo difiere, manda la especificación.

# Formato de los archivos de bloque

Cada bloque del curso es un archivo Markdown en esta carpeta. El formato es legible para una persona y, a la vez, se puede procesar con un programa. Es la **propuesta de contrato** con la plataforma de taudux.com: la plataforma puede convertir estos archivos a su propio formato de datos.

Para verificar un bloque:

```text
python herramientas/verificar_bloque.py bloques/01_decisiones.md
```

## Estructura

```text
---                       ← metadatos del bloque (YAML)
bloque, titulo, sesion, duracion_min, modo_test (salida | funcion)
---
# Bloque N · Título
## Paso 1 · Teoría · Título
## Paso 2 · Ejercicio 🟢 · Título
...
```

- Los pasos se numeran en orden desde 1. Un paso puede llevar `{#id}` y, después, `{opcional}` (por ejemplo `## Paso 5 · Ejercicio 🔴 · Título {#id} {opcional}`): un paso opcional no bloquea a los siguientes y no cuenta para el avance ni para concluir el bloque.
- Nunca hay dos pasos de teoría seguidos.
- Nivel del ejercicio: 🟢 básico, 🟡 intermedio, 🔴 reto.

## Paso de teoría

Cada tema lleva exactamente **tres ejemplos** (`### Ejemplo N · título`), cada uno con enunciado, bloque ` ```python ejemplo `, bloque ` ```text salida ` y explicación; el paso final de resumen no lleva ejemplos. Texto en Markdown (tablas, callouts de Obsidian `> [!tip]` y LaTeX con `$...$`). Los ejemplos que se pueden ejecutar van en un bloque ` ```python ejemplo `, seguido de su salida en ` ```text salida `. El verificador comprueba que la salida coincide.

Un bloque ` ```python ` sin etiqueta es solo ilustrativo y no se ejecuta.

## Paso de ejercicio

Secciones en este orden:

| Sección | Contenido |
|---|---|
| `### Enunciado` | Qué hay que hacer, con un ejemplo de entrada y de salida esperada |
| `### Código inicial` | Bloque ` ```python inicial `: lo que ve el alumno al abrir el ejercicio |
| `### Pistas` | Lista numerada; se revelan una por una |
| `### Solución` | Bloque ` ```python solucion ` y una explicación breve |
| `### Tests` | Bloque ` ```json tests ` |

## Tests

Lista JSON. Cada test tiene:

| Campo | Significado |
|---|---|
| `entrada` | Variables que existen antes de ejecutar el código del alumno (modo `salida`) |
| `salida` | Lo que el código debe imprimir |
| `visible` | `true` si el alumno ve el test como ejemplo; `false` si es oculto |

Al comparar la salida se ignoran los espacios al final de cada línea y los saltos de línea al final del texto.

### Modo `funcion` (bloques 6 a 9)

El test lleva `llamada` en lugar de (o además de) `entrada`: es código que se añade **después** del código del alumno, y lo que imprima se compara con `salida`. Así el alumno define la función y el test la invoca:

```json
{"llamada": "print(es_primo(7))", "salida": "True", "visible": true}
```

`llamada` puede tener varias líneas (útil para clases del bloque 9). `entrada` es opcional.

## Reglas que comprueba el verificador

- Cada ejemplo de teoría produce exactamente su salida.
- La solución pasa todos los tests.
- El código inicial falla al menos un test.
- Hay al menos un test visible y uno oculto.
