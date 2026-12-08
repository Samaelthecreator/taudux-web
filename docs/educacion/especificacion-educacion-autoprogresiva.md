# Especificación: educación autoprogresiva en Taudux

**Estado:** borrador para revisión · **Fecha:** 2026-12-02 · **Repositorio destino:** `Taudux/taudux.github.io`

Taudux tendrá una sección nueva de cursos autoprogresivos: rutas de pasos que el alumno recorre en orden, con teoría ejecutable y ejercicios de Python que se evalúan con tests en el navegador (Pyodide en un Web Worker). Los cursos pueden ser públicos o privados. A los privados se entra con un código de grupo o por asignación del administrador. El administrador y los docentes siguen el avance en un panel de progreso.

Este documento define el modelo de datos, los roles, los flujos, el formato del contenido, las pantallas y el plan por fases. El diseño visual se trabaja aparte: aquí se describen el comportamiento y los estados de cada pantalla, no su apariencia.

## 0. Visión de producto

> **No cobramos por el conocimiento; cobramos por certificar que alguien lo tiene.**

| Principio | Qué implica en el sistema |
|-----------|---------------------------|
| **Autoprogresivo, sin humanos por defecto** | El alumno aprende solo con la teoría y los tests. Una persona interviene solo si el alumno la busca o si se evalúa un proyecto. Eso lo distingue de los `cursos` actuales, que imparten personas. |
| **Aprender es gratis y abierto** | Cualquier persona con cuenta, desde cualquier país, puede tomar cualquier curso público. El aprendizaje corre en el navegador, así que cada alumno extra no le cuesta casi nada al servidor. |
| **Se cobra la validación** | El alumno paga solo si quiere un documento que avale lo que hizo. Terminar un curso sin pedir certificado es un recorrido válido. |
| **Dos niveles de aval** | **Completó** (terminó el curso) y **Demostró** (aprobó un examen verificado o un proyecto revisado por Taudux). Ver §5.6. |
| **Cursos por área y programas** | Varios cursos de un área desbloquean un curso integrador, y todos juntos llevan a un diploma (p. ej. tres cursos de aprendizaje automático + el integrador = diploma de Machine Learning). |
| **Calidad antes de publicar** | Cada curso pasa por una beta revisada por profesionistas invitados y se publica solo con su visto bueno. |
| **Precios según el mercado** | Los precios se configuran a mano, por concepto, y guardan historial. Las métricas sirven para mejorar los cursos, no para fijar precios. |
| **Varios lenguajes, poco a poco** | Hoy solo Python. R, SQL y otros se agregan conforme se creen cursos que los necesiten (el formato ya tiene el campo `runtime`). |

---

## 1. Decisiones tomadas

| # | Tema | Decisión | Consecuencia principal |
|---|------|----------|------------------------|
| D1 | Relación con `cursos` | **Entidad separada.** El curso autoprogresivo no reutiliza la tabla `cursos` (que es el catálogo de clases agendadas). | Tablas propias con prefijo `edu_`, catálogo propio y portadas propias. |
| D2 | Docentes | **El docente ve solo sus grupos.** No es un valor de `perfiles.rol`, sino una asignación por grupo. | Tabla `edu_grupo_docentes`; la RLS filtra por grupo. |
| D3 | Carga de contenido | **El administrador sube un `.zip` desde el panel.** Una Edge Function lo valida y publica la versión en una sola transacción. | Pantalla de carga con reporte de validación, comparación y vista previa. |
| D4 | Versiones | **Todos ven siempre la última versión publicada.** El progreso se guarda por la clave estable de cada paso. | Las claves de paso nunca se renombran; los pasos nuevos no bloquean lo ya desbloqueado. |
| D5 | Evaluación del aprendizaje | **Los tests de los pasos corren en el navegador** y el servidor guarda lo que el navegador reporta. | Alcanza para el recorrido y para la constancia "Completó", pero no para "Demostró": un alumno con herramientas de desarrollador puede ver los tests ocultos y falsear un aprobado. |
| D6 | Niveles de certificación | **Completó** = terminó todos los pasos. **Demostró** = aprobó un **examen** verificado en el servidor o un **proyecto** revisado por Taudux. | Tres tipos de certificado por curso (finalización, examen, proyecto), más el diploma de programa. |
| D7 | Examen | **Se paga cada intento.** Es un examen con tiempo límite, sin pistas ni soluciones, con problemas que varían entre intentos, evaluado en un sandbox del servidor. Si aprueba, el alumno puede pagar el certificado. | El sandbox del servidor pasa a ser parte del producto (ya no es una fase "posterior"). |
| D8 | Proyecto | **El alumno elige un proyecto de un catálogo**, con plazo y formato de entrega. **Taudux lo revisa a mano.** Si se aprueba, puede pagar el certificado, que cuesta más que el de examen. | Roles de evaluador, rúbricas y estados de entrega. |
| D9 | Calidad del curso | **Un curso nuevo entra en beta.** Profesionistas invitados lo revisan y dan su visto bueno (VoBo); se publica solo con el VoBo de todos los revisores asignados. | Estado `beta`, revisores por curso, dictámenes y observaciones por paso. |
| D10 | Precios | **Se fijan según el mercado**, por concepto y por curso, y son configurables. | Tabla de precios con historial; las métricas no deciden el precio. |
| D11 | Lenguajes | **Se agregan poco a poco.** Hoy solo Python; el formato ya incluye `runtime` para no cerrarle la puerta a R o SQL. | Cada runtime nuevo es un trabajo aparte, cuando un curso lo necesite. |
| D13 | Qué dice cada constancia | **Finalización:** solo que completó el curso. **Examen:** que obtuvo calificación aprobatoria, **sin decir el puntaje**. **Proyecto:** el nombre del proyecto y su **carga estimada en horas**, con una referencia al proyecto en la página de verificación (no una URL impresa en el documento). | Las horas las define Taudux por proyecto, no el alumno. La referencia apunta al proyecto del catálogo, no a la entrega del alumno. |
| D14 | Modos de navegación | **Cada grupo trabaja en uno de dos modos.** `progresivo`: cada paso se desbloquea al completar el anterior. `libre` ("con profesor"): se puede saltar a cualquier paso, pero un paso solo cuenta como completado si la teoría se marcó como vista o el ejercicio pasó todos sus tests. El grupo abierto de un curso público es siempre `progresivo`. | Columna `edu_grupos.modo_navegacion`; la regla de desbloqueo (§3.4) y el reproductor (§8.1) dependen de ella. |
| D15 | Formato de contenido 1.1 | La plataforma **acepta el formato que usa el contenido ya escrito** y no al revés: tests con `preparacion` y `llamada` (un único modo de test), `nivel` por ejercicio, tres ejemplos por tema de teoría, pasos `opcional` y Markdown extendido (callouts y LaTeX). La spec original (§6) se ajustó en consecuencia. | Se retira el modo `funcion` con `args`/`esperado` del formato 1. Ver §6.4, §6.5 y §6.9. |
| D12 | Cobro del proyecto | **La revisión es gratis.** Al aprobarse el proyecto se habilita la opción de obtener el certificado, y ahí se cobra. | El tiempo de los evaluadores no genera ingreso por entrega, así que el sistema limita las entregas a medias (ver valores por defecto). |

### Valores por defecto (decididos aquí, se pueden cambiar)

| Valor | Por defecto | Dónde se cambia |
|-------|-------------|-----------------|
| Alumno "activo" | Tuvo actividad en los últimos **7 días** | Parámetro del panel |
| Intentos fallidos para desbloquear la solución | **3** | `curso.yaml` (general) o cada ejercicio |
| Tiempo límite de ejecución | **5 s** por ejecución completa (todos los tests juntos) | `curso.yaml` o cada ejercicio |
| Vigencia del acceso | **No vence.** Las fechas del grupo son informativas. | Fase posterior, si se necesita |
| Quién crea grupos y códigos | **Solo el administrador** | Ampliable a docentes más adelante |
| Imágenes del contenido | Bucket **público** con rutas por hash | Bucket privado con URLs firmadas, si algún curso lo exige |
| Asignación manual de alguien sin cuenta | **No se puede:** se reporta y el admin le envía el enlace con código | Invitaciones por email en fase posterior |
| Espera entre intentos de examen | **48 h** | Configuración del examen |
| Intentos fallidos antes de que intervenga Taudux | **4.** Después, el siguiente intento lo habilita un admin. | Configuración del examen |
| Plazo de un proyecto | Lo define cada proyecto del catálogo (p. ej. 14 días) | Catálogo; el admin puede dar prórroga |
| Correcciones de un proyecto | **1** reentrega tras "cambios solicitados" | Configuración del proyecto |
| Espera tras un proyecto rechazado | **14 días** antes de elegir otro (protege el tiempo de los evaluadores, ya que la revisión es gratis, D12) | Configuración del proyecto |
| Revisión de versiones posteriores a la primera | **La decide el admin al cargar:** cambios menores se publican directo; cambios mayores vuelven a beta | Al cargar cada versión |
| Abandono | **30 días** sin actividad y sin haber terminado | Parámetro del panel |
| Moneda | **MXN** | Tabla de precios (ya admite otras monedas) |
| Precio de la constancia de finalización | **50 MXN** | `edu_precios` |
| Precio de la constancia por examen | **150 MXN** (rango previsto: 150–200) | `edu_precios` |
| Precio de la constancia por proyecto | **200 MXN** (rango previsto: 150–200) | `edu_precios` |
| Precio del intento de examen | Por definir; antes hay que conocer la comisión de la pasarela (§7.7) | `edu_precios` |
| Nombre en los textos | **"Constancia"** y **"Diploma de Taudux"**, con la aclaración de que es un reconocimiento privado sin validez oficial | Plantilla del PDF |

---

## 2. Cómo encaja con la página actual

La propuesta sigue lo que ya existe. Resumen de lo verificado en el repositorio:

| Aspecto | Hoy en `taudux.github.io` | Qué hace esta sección |
|---------|---------------------------|-----------------------|
| Stack | HTML/CSS/JS vanilla sin build, scripts clásicos con globales, servido desde `src/` por Vercel con `cleanUrls` | Igual. Páginas en `src/app/features/educacion/`, servicios en `src/app/core/educacion/`. |
| Backend | Supabase directo desde el navegador; la RLS es la barrera real; Edge Functions en Deno | Igual. Las escrituras con varias filas o reglas van por RPC `security definer`. |
| Auth | Email + contraseña con confirmación y Google OAuth (PKCE); `requerirSesion()` redirige con `?next=` | Se reutiliza tal cual. |
| Roles | `perfiles.rol` = `usuario` o `admin`; `public.es_admin()` | Se reutiliza `es_admin()`. Alumno y docente se derivan de tablas nuevas. |
| Acceso por funcionalidad | Tablas `<feature>_acceso` por `user_id` (extractor, QR) | Mismo patrón: `edu_inscripciones` y `edu_grupo_docentes`. |
| Python en el navegador | `features/codigo/` ya corre Pyodide en un Web Worker del mismo origen y lo corta con `terminate()` | Se reutiliza el enfoque y la URL de Pyodide, con un worker evaluador propio. |
| CSP | Permite jsdelivr, `'wasm-unsafe-eval'` y workers `'self' blob:`. **No** permite `'unsafe-eval'`, scripts inline ni workers desde un CDN. No hay COOP/COEP. | No requiere cambios si las librerías se sirven desde jsdelivr o desde `src/assets/vendor/`. Sin `SharedArrayBuffer`, el límite de tiempo se aplica con `terminate()`. |
| Migraciones | Se aplican a mano en el SQL Editor con bloque `do $preflight$` y `begin/commit`; tests en `supabase/tests/NNNN_*.test.sql` | Igual. **Antes de numerar:** hoy hay dos migraciones `0046` en ramas distintas (`qr_reportes` y `aceptacion_terminos`); resolver el choque primero. |
| Tests | `node --test "tests/*.test.js"` con `vm.runInNewContext`; sin CI | Igual, más fixtures compartidos del formato de contenido. |
| Convenciones | Identificadores, tablas, columnas y textos de interfaz en español; commits Conventional en inglés | Igual. |

---

## 3. Modelo de datos

Todas las tablas llevan el prefijo `edu_`, como `qr_*` y `extractor_*`. Las claves primarias son `uuid` salvo donde se indica. Las referencias a usuarios apuntan a `auth.users(id) on delete cascade`, para que la función existente `delete-account` borre también los datos de esta sección (verificarlo al implementar).

### 3.1 Relaciones

```mermaid
erDiagram
  edu_cursos ||--o{ edu_versiones : tiene
  edu_versiones ||--o{ edu_bloques : contiene
  edu_bloques ||--o{ edu_pasos : contiene
  edu_pasos ||--o{ edu_tests : "evalúa con"
  edu_pasos ||--o{ edu_pistas : tiene
  edu_pasos ||--o| edu_soluciones : tiene
  edu_cursos ||--o{ edu_grupos : tiene
  edu_grupos ||--o{ edu_codigos : emite
  edu_grupos ||--o{ edu_grupo_docentes : "asigna"
  edu_grupos ||--o{ edu_inscripciones : agrupa
  edu_inscripciones ||--o{ edu_progreso : registra
  edu_inscripciones ||--o{ edu_envios : registra
```

Hay dos mitades:

- **Contenido** (`edu_versiones` → `edu_bloques` → `edu_pasos` → tests, pistas y soluciones). Es inmutable: cada carga crea una versión nueva y nunca se editan filas de una versión ya cargada.
- **Personas** (grupos, códigos, inscripciones, progreso, envíos). El progreso y los envíos se enlazan a los pasos por `paso_clave` (texto estable), **no** por `paso_id`. Por eso el progreso sobrevive a las versiones nuevas (D4).

### 3.2 Contenido

**`edu_cursos`**: el curso como producto. La visibilidad y el estado los define el admin; no vienen en el `.zip`.

| Columna | Tipo | Notas |
|---------|------|-------|
| `id` | uuid | |
| `slug` | text único | `^[a-z0-9-]{3,60}$`; viene de `curso.yaml` y no cambia |
| `titulo`, `descripcion` | text | Se copian de la versión vigente al publicar |
| `portada_url` | text null | Imagen del `.zip`, en el bucket `edu-contenido` |
| `duracion_horas` | numeric null | |
| `nivel` | text null | `principiante`, `intermedio` o `avanzado` |
| `area_id` | uuid null | FK a `edu_areas` (ciencia de datos, ciberseguridad, desarrollo de software…) |
| `visibilidad` | text | `publico` o `privado`; por defecto `privado` |
| `estado` | text | `borrador` (sin versión), `beta` (en revisión, §5.7), `publicado` o `archivado` |
| `version_vigente_id` | uuid null | FK a `edu_versiones`; la que ven todos |
| `creado_por`, `creado_en`, `actualizado_en` | | |

**`edu_versiones`**: una fila por cada `.zip` cargado.

| Columna | Tipo | Notas |
|---------|------|-------|
| `id` | uuid | |
| `curso_id` | uuid | |
| `numero` | int | 1, 2, 3… por curso; `unique (curso_id, numero)` |
| `version_contenido` | text | La `version` declarada en `curso.yaml` (informativa) |
| `formato` | int | Versión del formato de contenido (hoy `1`) |
| `hash_paquete` | text | sha256 del `.zip`; si el mismo paquete se carga dos veces, se rechaza |
| `ruta_paquete` | text | Ruta del `.zip` original en el bucket privado `edu-paquetes` |
| `estado` | text | `cargada`, `publicada` o `retirada` |
| `verificacion` | jsonb null | Resultado de "Verificar soluciones" en la vista previa |
| `notas_cambios` | text null | |
| `cargada_por`, `cargada_en`, `publicada_en` | | |

**`edu_bloques`**: `id`, `version_id`, `clave` (estable, p. ej. `variables`), `orden`, `titulo`, `descripcion`. Únicos: `(version_id, clave)` y `(version_id, orden)`.

**`edu_pasos`**

| Columna | Tipo | Notas |
|---------|------|-------|
| `id` | uuid | |
| `version_id`, `bloque_id` | uuid | |
| `clave` | text | **Estable entre versiones**, única por versión: `unique (version_id, clave)` |
| `orden` | int | Posición dentro del bloque |
| `tipo` | text | `teoria` o `ejercicio` |
| `runtime` | text | `python` por ahora (D11); el valor por defecto viene de `curso.yaml` |
| `titulo` | text | |
| `contenido_md` | text | Teoría completa, o enunciado del ejercicio |
| `minutos` | int null | Duración estimada |
| `codigo_inicial` | text null | Solo ejercicio |
| `modo_test` | text null | `salida` (único valor en el formato 1; D15) |
| `opcional` | bool | `false` por defecto. Un paso opcional **no bloquea** a los siguientes y **no cuenta** para el avance ni para concluir el bloque o el curso (el prototipo muestra "Opcional" y un botón "Omitir"). Hoy solo lo usa el último ejercicio del repaso integrador. |
| `nivel` | text null | Solo ejercicio: `basico`, `intermedio` o `reto`. El paquete trae 🟢 🟡 🔴 y se convierte al cargar. |
| `intentos_para_solucion` | int | Ya resuelto con el valor por defecto del curso |
| `tiempo_limite_ms` | int | Ya resuelto con el valor por defecto del curso |
| `stdin_permitido` | bool | Si el ejercicio usa `input()` |

**`edu_tests`**: `id`, `paso_id`, `orden`, `nombre`, `visible` (bool) y `definicion` (jsonb normalizado, ver §6.5).

**`edu_pistas`**: `paso_id`, `orden`, `contenido_md`. **Sin política de lectura directa:** se piden una por una por RPC.

**`edu_soluciones`**: `paso_id` (PK), `codigo`, `explicacion_md`. **Sin política de lectura directa:** solo se obtienen por RPC cuando se desbloquean.

### 3.3 Personas

**`edu_grupos`**: la cohorte.

| Columna | Tipo | Notas |
|---------|------|-------|
| `id` | uuid | |
| `curso_id` | uuid | |
| `nombre` | text | P. ej. "Institución X · Generación enero 2027" |
| `institucion` | text null | Para filtrar en el panel |
| `es_abierto` | bool | Grupo de autoinscripción de los cursos públicos. Uno por curso: índice único parcial `(curso_id) where es_abierto` |
| `inicia_en`, `termina_en` | date null | Informativas (ver valores por defecto) |
| `modo_navegacion` | text | `progresivo` (por defecto) o `libre` (D14). Un grupo con `es_abierto` es siempre `progresivo`. |
| `archivado` | bool | |
| `creado_por`, `creado_en` | | |

**`edu_codigos`**

| Columna | Tipo | Notas |
|---------|------|-------|
| `id` | uuid | |
| `grupo_id` | uuid | |
| `codigo` | text único | 8 caracteres de un alfabeto sin ambiguos (sin `0 O 1 I L`); se guarda en mayúsculas |
| `vigente_desde`, `vigente_hasta` | timestamptz | `vigente_hasta` puede ser null (sin vencimiento) |
| `usos_maximos` | int null | null = sin límite |
| `usos` | int | Contador; lo incrementa solo la RPC de canje |
| `activo` | bool | El admin puede desactivarlo en cualquier momento |
| `creado_por`, `creado_en` | | |

**`edu_grupo_docentes`**: `grupo_id`, `user_id`, `asignado_por`, `asignado_en`. PK `(grupo_id, user_id)`.

**`edu_inscripciones`**

| Columna | Tipo | Notas |
|---------|------|-------|
| `id` | uuid | |
| `user_id`, `curso_id`, `grupo_id` | uuid | `unique (user_id, curso_id)`: una inscripción por curso |
| `origen` | text | `codigo`, `manual` o `publico` |
| `codigo_id` | uuid null | Si entró por código |
| `asignado_por` | uuid null | Si fue asignación manual |
| `estado` | text | `activa` o `baja` |
| `inscrito_en`, `ultima_actividad_en`, `completado_en` | timestamptz | |

**`edu_progreso`**: una fila por inscripción y paso que el alumno haya abierto. PK `(inscripcion_id, paso_clave)`.

| Columna | Notas |
|---------|-------|
| `visto_en` | Primera vez que abrió el paso |
| `completado_en` | null mientras no lo complete |
| `envios`, `envios_fallidos` | Contadores (los fallidos desbloquean la solución) |
| `pistas_reveladas` | Cuántas pistas reveló |
| `solucion_vista_en` | null si no la vio |

**`edu_envios`**: solo se insertan filas; el alumno no puede editarlas ni borrarlas. PK `bigint` identity.

| Columna | Notas |
|---------|-------|
| `inscripcion_id`, `user_id` | `user_id` se repite aquí a propósito, para simplificar la RLS |
| `version_id`, `paso_clave` | |
| `codigo` | Máximo 20 000 caracteres |
| `tests_total`, `tests_pasados`, `aprobado` | `tests_total` lo calcula el servidor a partir de `edu_tests`, no lo dice el navegador |
| `resultados` | jsonb: `[{orden, paso, tiempo_ms, error_tipo}]`, sin valores de los tests ocultos |
| `duracion_ms` | |
| `verificado_por` | `navegador` hoy; `servidor` si algún curso llega a re-verificar sus pasos con el sandbox (§7.6) |
| `verificado_en`, `verificacion_servidor` | null mientras no se re-verifique |
| `creado_en` | |

**`edu_intentos_codigo`**: `user_id`, `ocurrido_en`, `exito`. Solo sirve para limitar los intentos fallidos de canje de código (§5.1).

Índices mínimos: `edu_envios (inscripcion_id, paso_clave, creado_en desc)`, `edu_envios (version_id, paso_clave)`, `edu_inscripciones (grupo_id)`, `edu_inscripciones (user_id)`.

### 3.4 Reglas de desbloqueo con versiones (D4)

En un grupo `libre` (D14) todos los pasos están desbloqueados y lo único que cambia es cuándo cuenta un paso como completado: la teoría, al marcarla como vista; el ejercicio, al pasar todos sus tests. Lo que sigue aplica a los grupos `progresivo`. **Los pasos `opcional` se saltan:** no cuentan como "paso anterior" para bloquear al siguiente, y no cuentan para el avance (§8.4) ni para completar el curso.

Un paso `p` de la versión vigente está **desbloqueado** si se cumple cualquiera de estas condiciones:

1. `p` es el primer paso del curso;
2. el paso inmediatamente anterior a `p` (en el orden global de la versión vigente) está completado;
3. **algún paso posterior a `p` está completado**: el alumno ya pasó por ese punto, así que lo que haya antes no se le bloquea.

Consecuencias:

- Un paso nuevo insertado antes de donde va el alumno aparece como **"Nuevo · pendiente"**: queda disponible, pero no le bloquea nada.
- Los pasos eliminados conservan su fila en `edu_progreso`, pero no cuentan para el avance ni para completar el curso.
- El curso está completo cuando todos los pasos de la versión vigente están completados. Si después se agregan pasos, `completado_en` se conserva y el mapa muestra los pasos nuevos como pendientes.

La regla vive en una sola función SQL, `edu_paso_desbloqueado(inscripcion_id, paso_id)`, que usan las RPC. El navegador replica la regla solo para pintar el mapa.

### 3.5 Áreas, programas y prerrequisitos

**`edu_areas`**: `id`, `slug`, `nombre`, `orden`, `activo`. Es el catálogo de áreas: ciencia de datos, ciberseguridad, desarrollo de software…

**`edu_prerrequisitos`**: un curso se desbloquea cuando el usuario cumple todos sus prerrequisitos.

| Columna | Notas |
|---------|-------|
| `curso_id` | El curso que se desbloquea (p. ej. Machine Learning integrador) |
| `requiere_curso_id` | El curso que hay que cumplir antes |
| `condicion` | `completado` (terminó todos los pasos) o `demostrado` (tiene certificado por examen o por proyecto). Es una **regla de negocio por par de cursos**. |

Las inscripciones (§5.1–5.3) verifican los prerrequisitos con `edu_prerrequisitos_cumplidos(user_id, curso_id)`. El catálogo muestra los cursos bloqueados como "Se desbloquea al completar: …".

**`edu_programas`**: `id`, `slug`, `titulo`, `descripcion`, `area_id`, `estado`. Agrupa cursos y otorga un diploma.

**`edu_programa_cursos`**: `programa_id`, `curso_id`, `papel` (`base` o `integrador`), `condicion` (`completado` o `demostrado`), `orden`.

Ejemplo, el diploma de Machine Learning:

| Curso | Papel | Condición para el diploma |
|-------|-------|---------------------------|
| Aprendizaje supervisado | `base` | `completado` (o `demostrado`: lo decide el negocio) |
| Aprendizaje no supervisado | `base` | `completado` |
| Aprendizaje por refuerzo | `base` | `completado` |
| Machine Learning (integrador) | `integrador` | `demostrado` |

El diploma de un programa está disponible cuando se cumplen todas las condiciones. Se paga como cualquier otro certificado (§3.7).

### 3.6 Revisión beta de cursos (D9)

**`edu_revisores_curso`**: `curso_id`, `user_id`, `asignado_por`, `asignado_en`. Son profesionistas invitados; necesitan cuenta en Taudux.

**`edu_dictamenes`**: el VoBo, uno por revisor y versión.

| Columna | Notas |
|---------|-------|
| `version_id`, `revisor_id` | `unique (version_id, revisor_id)`; el revisor puede cambiar su dictamen |
| `dictamen` | `vobo` o `cambios` |
| `comentario_md` | Comentario general |
| `emitido_en` | |

**`edu_observaciones`**: comentarios puntuales sobre un paso de una versión.

| Columna | Notas |
|---------|-------|
| `version_id`, `paso_clave` | |
| `autor_id` | Revisor o admin |
| `texto` | |
| `estado` | `abierta` o `resuelta`, con `resuelta_por` y `resuelta_en` |

`edu_versiones` agrega `requiere_revision` (bool). La primera versión de un curso siempre es `true`; en las siguientes la marca el admin al cargar.

### 3.7 Certificación y pagos (D6, D7, D8, D10)

**Examen**

**`edu_examenes`**: configuración del examen de un curso (uno por curso).

| Columna | Por defecto |
|---------|-------------|
| `curso_id` | |
| `duracion_min` | 90 |
| `problemas_por_intento` | 5 |
| `puntaje_aprobatorio` | 70 (%) |
| `espera_horas` | 48 |
| `intentos_antes_de_intervencion` | 4 |
| `activo` | |

**`edu_problemas_examen`**: el banco de problemas, cargado desde el `.zip` (§6.7). **Sin ninguna política de lectura:** los enunciados llegan al navegador solo por RPC al iniciar un intento, y los tests nunca llegan.

| Columna | Notas |
|---------|-------|
| `version_id`, `clave`, `tema` | Al armar un intento se elige por tema, para cubrir el curso |
| `enunciado_md`, `codigo_inicial`, `modo_test` | Igual que un ejercicio |
| `variantes` | jsonb: varios juegos de datos para el mismo problema (§6.7) |
| `tests` | jsonb con los tests de cada variante |

**`edu_intentos_examen`**

| Columna | Notas |
|---------|-------|
| `id`, `user_id`, `curso_id`, `version_id` | |
| `pago_id` | Un intento existe solo si está pagado o lo habilitó un admin |
| `habilitado_por` | null si fue pagado |
| `problemas` | jsonb: `[{problema_id, variante}]` elegidos al iniciar |
| `inicia_en`, `vence_en` | **Los fija el servidor.** Las respuestas que llegan después de `vence_en` se rechazan. |
| `estado` | `pagado`, `en_curso`, `entregado`, `aprobado`, `reprobado` o `vencido` |
| `puntaje` | % de tests pasados, ponderado por problema |
| `entregado_en` | |

**`edu_respuestas_examen`**: `intento_id`, `problema_id`, `codigo`, `resultados` (los da el **sandbox del servidor**), `enviado_en`. Se guarda la última respuesta de cada problema.

**Proyecto**

**`edu_proyectos`**: el catálogo de proyectos.

| Columna | Notas |
|---------|-------|
| `id`, `curso_id` o `programa_id` | Un proyecto pertenece a un curso o a un programa |
| `titulo`, `enunciado_md` | |
| `formato_entrega_md` | Qué entregar y cómo (repositorio, archivos, informe, video…) |
| `plazo_dias` | |
| `horas_estimadas` | Carga estimada del proyecto, definida por Taudux. Es lo que aparece en la constancia (D13). |
| `descripcion_publica` | Resumen corto que se muestra en la página de verificación. No incluye la solución. |
| `rubrica` | jsonb: `[{criterio, descripcion, peso, minimo}]` |
| `correcciones_permitidas` | 1 por defecto |
| `activo` | |

**`edu_proyectos_tomados`**: el alumno elige un proyecto.

| Columna | Notas |
|---------|-------|
| `id`, `user_id`, `proyecto_id` | |
| `elegido_en`, `vence_en` | El plazo corre desde que lo elige; el admin puede dar prórroga |
| `enunciado_snapshot` | jsonb: copia del enunciado, el formato de entrega y la rúbrica al elegir (§6.7) |
| `estado` | `en_curso`, `entregado`, `en_revision`, `cambios_solicitados`, `aprobado`, `rechazado` o `vencido` |
| `correcciones_usadas` | |

**`edu_entregas_proyecto`**: `tomado_id`, `numero` (1 = entrega original, 2 = corrección), `url_repositorio` null, `ruta_archivo` null (bucket privado `edu-entregas`), `notas_md`, `entregado_en`.

**`edu_evaluaciones_proyecto`**: `entrega_id`, `evaluador_id`, `rubrica_resultado` (jsonb con un puntaje por criterio), `dictamen` (`aprobado`, `cambios` o `rechazado`), `comentario_md`, `evaluado_en`.

**`edu_evaluadores`**: `user_id`, `activo`. Es el personal de Taudux que revisa proyectos.

**Certificados**

**`edu_certificados`**

| Columna | Notas |
|---------|-------|
| `id` | |
| `folio` | Público y único (p. ej. `TDX-7KQ4-M2PX`); es la base de la URL de verificación |
| `user_id` | |
| `tipo` | `finalizacion`, `examen`, `proyecto` o `diploma` |
| `nivel` | `completo` (finalización) o `demostro` (examen, proyecto, diploma) |
| `curso_id` o `programa_id` | |
| `version_id` | La versión del curso que aprobó |
| `origen_id` | El intento de examen, el proyecto tomado o null |
| `proyecto_id`, `proyecto_titulo`, `horas_estimadas` | Solo en tipo `proyecto`: copia del título y de la carga estimada al emitir (D13) |
| `nombre_impreso` | Copia del nombre al emitir; no cambia si después cambia el perfil |
| `pago_id` | |
| `estado` | `vigente` o `revocado` (con motivo) |
| `emitido_en` | |

**Precios y pagos**

**`edu_precios`**: `concepto` (`intento_examen`, `certificado_finalizacion`, `certificado_examen`, `certificado_proyecto` o `diploma`), `curso_id` o `programa_id` (null = precio general del concepto), `moneda`, `monto`, `vigente_desde`, `vigente_hasta`. **No se editan filas:** un cambio de precio cierra la fila vigente y crea otra, así queda el historial.

**`edu_pagos`**

| Columna | Notas |
|---------|-------|
| `id`, `user_id` | |
| `concepto`, `referencia_id` | Qué se pagó: intento, certificado o diploma |
| `precio_id`, `monto`, `moneda` | Copia del precio al momento de cobrar |
| `proveedor`, `id_proveedor` | Pasarela de pago (por definir, §7.7) |
| `estado` | `pendiente`, `pagado`, `fallido` o `reembolsado` |
| `creado_en`, `pagado_en` | |

**Solo el webhook de la pasarela marca un pago como `pagado`**, nunca el navegador.

### 3.8 Analítica

**`edu_tiempo_diario`**: `user_id`, `curso_id`, `paso_clave`, `fecha`, `segundos`. PK `(user_id, curso_id, paso_clave, fecha)`. Lo alimentan los latidos de §7.8.

Con esto y con las tablas anteriores se calculan, sin tablas extra: el embudo, el abandono, el tiempo invertido, los atascos y las tasas de aprobación de exámenes y proyectos (§8.5).

El **perfilado de usuarios** (agrupar personas según los cursos que toman y terminan) queda para una fase posterior. Cuando llegue, requiere una tabla de consentimientos que el usuario activa explícitamente (ver §11).

---

## 4. Roles y permisos

### 4.1 Quién es quién

| Rol | Cómo se determina |
|-----|-------------------|
| Visitante | Sin sesión |
| Usuario | Con sesión (`perfiles.rol = 'usuario'`) |
| Alumno de un curso | Tiene una `edu_inscripciones` con `estado = 'activa'` en ese curso |
| Docente de un grupo | Tiene una fila en `edu_grupo_docentes` para ese grupo. Es el canal para instituciones (B2B); en los cursos abiertos no hay docente. |
| Revisor de un curso | Tiene una fila en `edu_revisores_curso` para ese curso (profesionista invitado, D9) |
| Evaluador de proyectos | Tiene una fila activa en `edu_evaluadores` (personal de Taudux, D8) |
| Admin | `public.es_admin()` |

Una persona puede tener varios papeles a la vez (p. ej. alumno de un curso y revisor de otro). Funciones auxiliares (`security definer`, `search_path = ''`, mismo estilo que `es_admin()`):

- `edu_es_alumno(curso_id)` → bool
- `edu_es_docente_de(grupo_id)` → bool
- `edu_puede_ver_grupo(grupo_id)` → `es_admin() or edu_es_docente_de(grupo_id)`
- `edu_es_revisor_de(curso_id)` → bool
- `edu_es_evaluador()` → bool

### 4.2 Matriz de permisos

| Acción | Visitante | Usuario | Alumno | Docente (sus grupos) | Revisor (su curso) | Evaluador | Admin |
|--------|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Ver catálogo y temario de cursos públicos | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Verificar un certificado por su folio | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Inscribirse a un curso público (si cumple los prerrequisitos) | — | ✅ | — | — | — | — | ✅ |
| Canjear un código | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Ver los pasos, la teoría y los tests de un curso | — | — | ✅ | ✅ | ✅ | — | ✅ |
| Revelar pistas, enviar ejercicios | — | — | ✅ | — | — | — | — |
| Obtener la solución | — | — | Tras N fallos o al aprobar | ✅ | ✅ | — | ✅ |
| Dejar observaciones y dar el VoBo de una versión beta | — | — | — | — | ✅ | — | ✅ |
| Pagar y presentar un examen, tomar y entregar un proyecto | — | — | ✅ | — | — | — | — |
| Evaluar entregas de proyectos | — | — | — | — | — | ✅ | ✅ |
| Pagar y descargar sus certificados | — | — | ✅ | — | — | — | — |
| Ver el progreso y los envíos de otros | — | — | — | ✅ | — | — | ✅ |
| Ver la analítica global (§8.5) | — | — | — | — | — | — | ✅ |
| Crear grupos, códigos, asignar alumnos y docentes | — | — | — | — | — | — | ✅ |
| Cargar y publicar versiones, asignar revisores | — | — | — | — | — | — | ✅ |
| Configurar exámenes, proyectos, precios, programas y prerrequisitos | — | — | — | — | — | — | ✅ |
| Habilitar un intento de examen, dar prórroga, revocar un certificado | — | — | — | — | — | — | ✅ |

### 4.3 RLS por tabla

| Tabla | SELECT | INSERT / UPDATE / DELETE |
|-------|--------|--------------------------|
| `edu_cursos` | Públicos y publicados: todos. Privados: alumnos, docentes y admin. | Admin |
| `edu_versiones`, `edu_bloques` | Igual que el curso | Solo `service_role` (Edge Function) |
| `edu_pasos`, `edu_tests` | Alumnos activos, docentes del curso y admin. El temario público sale de la RPC `edu_temario_publico`, no de la tabla. | Solo `service_role` |
| `edu_pistas`, `edu_soluciones` | **Ninguna.** Solo por RPC. | Solo `service_role` |
| `edu_grupos`, `edu_codigos`, `edu_grupo_docentes` | Admin, y el docente sus grupos. Los códigos los ve solo el admin. | Admin |
| `edu_inscripciones` | El propio alumno, los docentes de su grupo y el admin | Solo por RPC |
| `edu_progreso`, `edu_envios` | El propio alumno, los docentes de su grupo y el admin | Solo por RPC |
| `edu_areas`, `edu_programas`, `edu_programa_cursos`, `edu_prerrequisitos` | Todos | Admin |
| `edu_revisores_curso`, `edu_dictamenes`, `edu_observaciones` | El revisor (lo suyo y lo de su curso) y el admin | Por RPC: el revisor emite y comenta, el admin asigna y resuelve |
| `edu_examenes` | Todos (para mostrar duración, puntaje y precio) | Admin |
| `edu_problemas_examen` | **Ninguna.** Solo por RPC durante un intento. | Solo `service_role` |
| `edu_intentos_examen`, `edu_respuestas_examen` | El propio alumno y el admin | Solo por RPC y Edge Function |
| `edu_proyectos` | Todos | Admin |
| `edu_proyectos_tomados`, `edu_entregas_proyecto`, `edu_evaluaciones_proyecto` | El propio alumno, los evaluadores y el admin | Por RPC: el alumno toma y entrega, el evaluador evalúa |
| `edu_certificados` | El dueño y el admin. Los demás, solo con el folio, mediante `edu_verificar_certificado`. | Solo por RPC tras un pago confirmado |
| `edu_precios` | Todos | Admin |
| `edu_pagos` | El propio usuario y el admin | Solo `service_role` (webhook) |
| `edu_tiempo_diario` | El propio usuario y el admin | Solo por RPC (`edu_latido`) |

> **Regla para el panel:** el código enviado por los alumnos se muestra **siempre como texto** (`textContent` o un editor en modo solo lectura). Nunca se ejecuta en la sesión del docente o del admin.

---

## 5. Flujos

### 5.1 Inscripción por código

```text
Alumno abre /app/features/educacion/canjear?codigo=ABCD2345   (o escribe el código)
  ├─ sin sesión → guarda el código en localStorage (edu_codigo_pendiente)
  │              → requerirSesion() → login / registro (+ confirmación por email)
  │              → al volver con sesión, retoma el código pendiente
  └─ con sesión → RPC edu_canjear_codigo(codigo)
                   → éxito: redirige al mapa del curso
```

`edu_canjear_codigo(codigo text) returns jsonb`, en una sola transacción:

1. Rechaza si el usuario tiene más de **10 intentos fallidos en la última hora** (`edu_intentos_codigo`).
2. Normaliza el código (mayúsculas, sin espacios) y bloquea la fila con `select … for update`.
3. Valida, en este orden. Cada caso devuelve un `motivo` y el mensaje que ve el alumno:

| Caso | `motivo` | Mensaje al alumno |
|------|----------|-------------------|
| No existe o está inactivo | `no_valido` | "Ese código no es válido." |
| Fuera de vigencia | `vencido` | "Ese código ya venció. Pide uno nuevo a tu institución." |
| `usos >= usos_maximos` | `agotado` | "Ese código alcanzó su límite de usos." |
| Curso no publicado o archivado | `no_disponible` | "Ese curso no está disponible por ahora." |
| Ya inscrito en el curso | `ya_inscrito` | No es un error: redirige al curso. No consume un uso. |

4. Inserta la inscripción (`origen = 'codigo'`), incrementa `usos` y registra el intento.

El código lleva la `localStorage` (no `sessionStorage`) porque el enlace de confirmación del email puede abrirse en otra pestaña.

### 5.2 Asignación manual

1. El admin elige el curso y el grupo, y pega una lista de emails.
2. RPC `edu_asignar_manual(grupo_id uuid, emails text[]) returns jsonb` (solo admin; busca en `auth.users` por email):
   - **asignados**: inscripción nueva con `origen = 'manual'`;
   - **ya inscritos** en ese curso: no se mueven, se reportan con su grupo actual;
   - **sin cuenta**: se reportan para que el admin les envíe el enlace con código.
3. La pantalla muestra el reporte en tres listas.

Mover a un alumno de grupo o darlo de baja son RPC aparte (`edu_mover_inscripcion`, `edu_dar_baja`). La baja conserva el progreso y los envíos; el alumno pierde el acceso al contenido.

### 5.3 Inscripción a un curso público

Al crear un curso, se crea automáticamente su grupo abierto (`es_abierto = true`, "Inscripción abierta"). El botón "Inscribirme" llama a `edu_inscribirse_publico(curso_id)`, que inserta en ese grupo con `origen = 'publico'`. Los tres caminos producen la misma fila: usuario + curso + grupo.

### 5.4 Recorrido de pasos

```text
Mapa del curso → "Continuar donde te quedaste" (primer paso desbloqueado no completado)
  → reproductor del curso (una sola página; cambia de paso sin recargar)
     ├─ al abrir un paso:  RPC edu_abrir_paso(paso_id)   → visto_en, ultima_actividad_en
     ├─ Teoría:   leer, ejecutar ejemplos → "Continuar"
     │             → RPC edu_completar_teoria(paso_id) → siguiente paso
     └─ Ejercicio: ver §5.5
```

**El reproductor es una sola página** (`curso.html?curso=<slug>&paso=<clave>`, con `history.pushState` al cambiar de paso). Así el Worker con Pyodide sigue cargado entre pasos. Cargar Pyodide tarda varios segundos; si cada paso fuera una página distinta, se pagaría ese costo en cada paso.

Las RPC rechazan abrir o completar un paso bloqueado (`edu_paso_desbloqueado`). En un grupo `libre` (D14) no hay pasos bloqueados, pero un paso solo se completa marcando la teoría como vista o pasando todos los tests del ejercicio. El borrador del código se guarda en `localStorage` con la clave `edu:<user_id>:<curso_slug>:<paso_clave>`. El botón "Restaurar código inicial" lo descarta.

### 5.5 Ejecución y envío de un ejercicio

| Botón | Qué corre | ¿Se registra? |
|-------|-----------|---------------|
| **Ejecutar** | El código del alumno y los **tests visibles**. Muestra la salida y el resultado de cada test visible. | No |
| **Enviar** | **Todos** los tests (visibles y ocultos) | Sí, en `edu_envios`; cuenta como intento |

Secuencia de "Enviar":

1. La página manda al Worker el código y los tests, y arranca un temporizador de `tiempo_limite_ms`.
2. **Si el tiempo se agota:** `worker.terminate()`, los tests pendientes se marcan como `tiempo_agotado` y se crea un Worker nuevo ("Reiniciando Python…").
3. Con los resultados, la página llama a `edu_registrar_envio(paso_id, codigo, resultados, duracion_ms)`, que:
   - verifica la inscripción activa, el desbloqueo y un límite de **20 envíos por minuto** por usuario;
   - calcula `tests_total` desde `edu_tests` y rechaza resultados que no correspondan a los tests del paso;
   - `aprobado = tests_pasados = tests_total`;
   - actualiza `edu_progreso` (`envios`, `envios_fallidos`; `completado_en` la primera vez que aprueba) y `ultima_actividad_en`;
   - devuelve si se desbloqueó el siguiente paso y si ya está disponible la solución.
4. Los tests ocultos se muestran solo como "✔ / ✘ Test oculto N" y el tipo de error. Nunca se muestran sus valores esperados ni lo que obtuvo el código.

**Pistas:** `edu_revelar_pista(paso_id)` devuelve la siguiente pista no revelada y suma `pistas_reveladas`. No hay límite ni penalización.

**Solución:** `edu_obtener_solucion(paso_id)` la devuelve solo si `envios_fallidos >= intentos_para_solucion` o si el paso ya está completado. Registra `solucion_vista_en`. Ver la solución no completa el paso: el alumno todavía tiene que enviar un código que pase los tests.

Después de aprobar, el alumno puede seguir enviando. Los envíos se registran, pero no cambian la completitud.

### 5.6 Caminos de certificación (D6)

| Certificado | Nivel | Para poder pedirlo | Quién verifica | Qué se paga |
|-------------|-------|--------------------|----------------|-------------|
| **Finalización** | Completó | Todos los pasos de la versión vigente completados | El sistema, con lo que reporta el navegador (D5) | El certificado |
| **Examen** | Demostró | Un intento de examen aprobado | **El sandbox del servidor** | Cada intento + el certificado |
| **Proyecto** | Demostró | Un proyecto aprobado | **Un evaluador de Taudux** | Solo la constancia (la más cara), y solo después de la aprobación. La revisión es gratis (D12). |
| **Diploma** | Demostró | Las condiciones del programa (§3.5) | El sistema, a partir de los certificados anteriores | El diploma |

Reglas comunes:

- Para presentar el examen o tomar un proyecto, el alumno tiene que haber **completado el curso**. Así el examen mide lo que el curso enseñó.
- Un certificado de examen o de proyecto **no exige** haber pagado el de finalización. El alumno paga solo el que quiere.
- El certificado registra la **versión del curso** que se aprobó.
- **Texto de cada constancia (D13):** la de finalización dice que la persona completó el curso; la de examen, que obtuvo calificación aprobatoria, sin puntaje; la de proyecto, el nombre del proyecto y su carga estimada en horas. Ninguna imprime una URL: el PDF lleva el folio y un QR a la página de verificación.
- **Referencia del proyecto:** la página de verificación muestra el título, la descripción pública y la carga estimada del proyecto **del catálogo**. La entrega del alumno no se muestra, salvo que el alumno active la opción de hacerla pública.
- **Varios proyectos por curso y datos que cambian por alumno:** para que las soluciones no circulen, el catálogo de cada curso debe tener varios proyectos. Si el evaluador duda de la autoría, puede pedir una explicación breve del trabajo antes de aprobar.
- Un certificado revocado sigue apareciendo en la verificación pública, pero como "Revocado".

> ⚠️ **Lo que el certificado de finalización puede prometer:** que el alumno terminó el curso, nada más. Como la completitud la reporta el navegador (D5), quien sepa usar las herramientas de desarrollador puede falsearla. El texto del certificado tiene que decir "completó", nunca "domina" ni "aprobó".

### 5.7 Revisión beta de un curso (D9)

```text
Admin carga la primera versión            → curso en estado 'beta', versión con requiere_revision = true
Admin asigna revisores (por email)        → los revisores ven el curso en "Mis revisiones"
Revisores recorren el curso               → modo revisión: sin bloqueos, sin registrar progreso,
                                            pueden ejecutar todo y ver las soluciones
Revisores dejan observaciones por paso    → edu_observaciones (abierta)
Cada revisor emite su dictamen            → 'vobo' o 'cambios'
  ├─ alguien pide cambios → admin corrige, carga una versión nueva (sigue en beta)
  │                         → los dictámenes son por versión: la nueva necesita VoBo otra vez
  └─ todos dieron VoBo     → se habilita "Publicar" (además de la verificación de soluciones)
```

- **Prueba con alumnos reales (opcional):** un curso en beta puede tener un grupo "Beta" con código (§5.1). Esos alumnos registran progreso real, que alimenta las métricas antes de publicar. Al publicar, conservan su progreso.
- **Versiones posteriores:** al cargar, el admin marca si son "cambios menores" (se publican sin revisión) o "cambios mayores" (vuelven a beta, solo para la versión nueva; los alumnos siguen viendo la versión vigente hasta que se publique).
- El VoBo aplica a la **calidad del curso**, no al precio (D10).

### 5.8 Examen de certificación (D7)

```text
Ficha del curso → "Certificarme por examen" (requiere curso completado)
  → muestra duración, problemas, puntaje aprobatorio, precio y la regla de espera
  → paga el intento (§5.10)                       → edu_intentos_examen (estado 'pagado')
  → "Comenzar" (cuando quiera; avisa que el tiempo empieza a correr)
       → RPC edu_iniciar_examen(intento_id)
            elige problemas_por_intento del banco, repartidos por tema, con una variante al azar,
            evitando los problemas que el alumno ya vio en sus intentos anteriores
            fija inicia_en y vence_en, y devuelve SOLO enunciados y código inicial
  → pantalla de examen: temporizador del servidor, un editor por problema
       "Probar": corre el código en el navegador contra el ejemplo del enunciado (sin tests)
       "Guardar respuesta": Edge Function edu-evaluar-examen → sandbox → guarda los resultados
         (el alumno ve solo "guardada"; no ve cuántos tests pasa)
  → "Entregar examen" o vence el tiempo
       → se califica con la última respuesta guardada de cada problema
       → 'aprobado' si puntaje ≥ puntaje_aprobatorio; si no, 'reprobado'
```

- **Espera entre intentos:** no se puede pagar un intento nuevo hasta que pasen `espera_horas` desde la entrega del anterior.
- **Intervención:** después de `intentos_antes_de_intervencion` intentos reprobados, el botón de pago se reemplaza por "Solicitar revisión"; un admin decide si habilita otro intento (`habilitado_por`).
- **Al reprobar** se muestra el puntaje total y el de cada tema, **nunca los tests ni las respuestas esperadas**: el banco se reutiliza.
- **Pérdida de conexión:** el tiempo sigue corriendo en el servidor. Las respuestas ya guardadas cuentan, así que la página guarda automáticamente cada 60 s y al cambiar de problema.
- **Integridad, con honestidad:** el tiempo límite, las variantes, la espera y el banco sin exponer impiden copiar respuestas entre alumnos, pero **no impiden que alguien use una IA durante el examen**. Mitigaciones extra a evaluar: problemas que piden explicar el código, y registrar (solo como dato) los eventos de pegado de texto.

### 5.9 Certificación por proyecto (D8)

```text
Ficha del curso → "Certificarme por proyecto" (requiere curso completado)
  → catálogo de proyectos del curso: enunciado, formato de entrega, plazo y rúbrica visibles
  → "Elegir este proyecto"                 → edu_proyectos_tomados (en_curso; vence_en = hoy + plazo)
       (un solo proyecto en curso por curso y por alumno)
  → entrega: URL del repositorio o archivo (.zip, máx. 50 MB, bucket privado) + notas
                                           → 'entregado' → aparece en la cola de evaluadores
  → evaluador toma la entrega ('en_revision'), califica la rúbrica y emite dictamen:
       ├─ 'aprobado'  → el alumno puede pagar el certificado por proyecto
       ├─ 'cambios'   → 'cambios_solicitados': una reentrega dentro de un plazo nuevo
       │                 (si ya usó sus correcciones, el dictamen solo puede ser aprobado o rechazado)
       └─ 'rechazado' → puede elegir otro proyecto
  → si vence el plazo sin entregar → 'vencido' (el admin puede dar prórroga)
```

- El alumno recibe un aviso cuando cambia el estado de su entrega (dentro de la página; el email queda para después).
- La cola del evaluador muestra primero las entregas más antiguas, con cuántos días llevan esperando.
- Un criterio de la rúbrica por debajo de su `minimo` impide aprobar, aunque el total alcance.

### 5.10 Pago y emisión de certificados (D10)

```text
"Pagar" → RPC edu_crear_pago(concepto, referencia_id)
            verifica la elegibilidad (curso completo / intento permitido / examen o proyecto aprobado / programa cumplido)
            toma el precio vigente más específico (curso o programa; si no hay, el general del concepto)
            crea edu_pagos 'pendiente'
        → Edge Function edu-iniciar-pago → sesión de cobro en la pasarela → redirección
        → la pasarela llama al webhook edu-webhook-pagos (firma verificada)
            → pago 'pagado'
            → si era un intento: lo deja 'pagado', listo para comenzar
            → si era un certificado o diploma: edu_emitir_certificado → folio
        → el alumno vuelve a "Mis certificados"
```

- **Página pública de verificación** `verificar.html?folio=`: muestra nombre impreso, tipo y nivel ("Completó" o "Demostró"), curso o programa, versión, fecha y estado. En una constancia por examen dice "calificación aprobatoria", sin puntaje. En una por proyecto muestra el título, la descripción pública y la carga estimada del proyecto (D13). No muestra email ni otros datos.
- **Descarga:** PDF generado al momento con el folio y un código QR a la URL de verificación. El sitio ya tiene un generador de QR y el servicio convertidor; evaluar reutilizarlos.
- **Reembolsos:** los marca el admin y revocan el certificado asociado, si lo hubo.

### 5.11 Prerrequisitos y desbloqueo de cursos

Cuando un curso tiene prerrequisitos (§3.5), la ficha muestra la lista con el estado de cada uno ("Completado ✔", "Falta demostrar"), y el botón "Inscribirme" se habilita solo cuando se cumplen todos. Al completar un curso o recibir un certificado, la página avisa qué cursos o diplomas se desbloquearon.

---

## 6. Formato del contenido (contrato con quien escribe los cursos)

Esta sección es el **contrato** con la conversación que redacta "Python desde cero". Se puede entregar por separado.

### 6.1 Estructura del paquete

Un curso es una carpeta comprimida en `.zip`:

```text
python-desde-cero/
├─ curso.yaml
├─ portada.png                      (opcional)
├─ imagenes/                        (opcional; imágenes referenciadas desde el Markdown)
├─ 01-primeros-pasos/
│  ├─ bloque.yaml
│  ├─ que-es-python.md              ← paso de teoría: un archivo .md
│  └─ hola-mundo/                   ← paso de ejercicio: una carpeta
│     ├─ ejercicio.md
│     ├─ inicial.py
│     ├─ solucion.py
│     └─ tests.yaml
└─ 02-variables/
   └─ …
```

Los nombres de carpetas y archivos sirven para organizarse. El **orden** lo definen las listas de `curso.yaml` y `bloque.yaml`, y la **identidad** de cada paso la define su `clave`.

### 6.2 `curso.yaml`

```yaml
formato: 1                     # versión de este contrato; obligatorio
slug: python-desde-cero        # ^[a-z0-9-]{3,60}$; nunca cambia
titulo: Python desde cero
descripcion: >
  Aprende a programar en Python desde la primera línea…
version: 1.0.0                 # informativa, para el registro de cambios
notas_cambios: Primera versión.
duracion_horas: 10
nivel: principiante
area: ciencia-de-datos          # slug de edu_areas
portada: portada.png
runtime: python                 # por defecto para todos los pasos; hoy solo "python" (D11)
python:
  paquetes: [numpy]            # se precargan en Pyodide
predeterminados:
  intentos_para_solucion: 3
  tiempo_limite_ms: 5000
bloques:                       # orden del curso
  - 01-primeros-pasos
  - 02-variables
```

### 6.3 `bloque.yaml`

```yaml
clave: primeros-pasos          # estable; única en el curso
titulo: Primeros pasos
descripcion: Qué es Python y cómo ejecutar tu primer programa.
pasos:                         # orden del bloque: archivos .md (teoría) o carpetas (ejercicio)
  - que-es-python.md
  - hola-mundo
```

### 6.4 Paso de teoría (`.md`)

````markdown
---
clave: que-es-python           # estable; única en TODO el curso
tipo: teoria
titulo: ¿Qué es Python?
minutos: 5
opcional: false                # opcional; también existe en los pasos de teoría
---

Python es un lenguaje…

```python ejecutable
print("Hola, Taudux")
```

```python
# Este bloque solo se muestra; no tiene botón Ejecutar
```

![Diagrama](imagenes/flujo.png)
````

- Un bloque con la etiqueta `python ejecutable` muestra los botones "Ejecutar" y "Restaurar". El ejemplo se puede editar y su salida aparece debajo.
- Cada bloque `python ejecutable` va seguido de un bloque ` ```text salida ` con lo que **debe** imprimir. El validador comprueba que coincida (§6.6) y la plataforma lo muestra como salida esperada.
- Un bloque `python` sin más es solo de lectura y no se ejecuta.
- No se admite HTML crudo: el Markdown se renderiza y se sanitiza.

**Markdown extendido (D15).** La teoría del curso entregado usa, y la plataforma debe renderizar:

| Elemento | Sintaxis | Nota |
|----------|----------|------|
| Tablas | Markdown estándar | |
| Callouts | `> [!info]`, `> [!tip]`, `> [!warning]`, `> [!abstract]` y un título opcional en la misma línea | Sintaxis de Obsidian; no es Markdown estándar, así que hay que implementarla |
| Matemáticas | `$...$` en línea y `$$...$$` en bloque | Se renderizan con KaTeX |

La sanitización tiene que dejar pasar el resultado de callouts y KaTeX (elementos `span`, `math` y sus clases) y seguir bloqueando HTML crudo, `script` y atributos `on*`.

**Estructura de un tema de teoría (D15).** Cada tema lleva el texto y después **tres secciones** `### Ejemplo N · título`. Cada una tiene un enunciado, un bloque `python ejecutable`, un bloque `text salida` y una explicación. El paso final de un bloque es un resumen y no lleva ejemplos. La plataforma reconoce los ejemplos por el encabezado `### Ejemplo N` y los agrupa en una vista aparte:

- El reproductor ofrece dos vistas del paso de teoría: **Teoría** (el texto) y **Ejemplos** (las tres secciones).
- En un grupo `progresivo`, los 3 ejemplos aparecen resueltos (código y salida).
- En un grupo `libre` ("con profesor"), solo el ejemplo 1 aparece resuelto; los ejemplos 2 y 3 muestran el enunciado y la salida esperada, con la nota "Se resuelve en clase".

### 6.5 Paso de ejercicio (carpeta)

**`ejercicio.md`**: metadatos, pistas y enunciado.

````markdown
---
clave: area-rectangulo
tipo: ejercicio
titulo: Área de un rectángulo
minutos: 10
modo: salida                   # único valor en el formato 1 (D15)
nivel: "🟢"                    # opcional: 🟢 básico · 🟡 intermedio · 🔴 reto
opcional: false                # opcional: true = no bloquea ni cuenta para el avance
intentos_para_solucion: 3      # opcional; si no, el valor del curso
tiempo_limite_ms: 3000         # opcional
pistas:
  - El área es base por altura.
  - "Recuerda usar `return`, no `print`."
---

Escribe una función `area(base, altura)` que devuelva el área de un rectángulo.

```python
area(3, 4)   # 12
```
````

- **`inicial.py`**: el código con el que arranca el editor.
- **`solucion.py`**: la solución. Debe pasar **todos** los tests (el validador lo comprueba).
- **`solucion.md`** (opcional): una explicación que se muestra junto con la solución.

**`tests.yaml`.** Todos los ejercicios usan el mismo esquema (D15). Cada test puede llevar `preparacion` (código que corre **antes** del código del alumno) y `llamada` (código que corre **después**); lo que se imprima se compara con `salida`.

```yaml
# Ejercicio de variables: el test define las entradas
- nombre: "test 1"
  visible: true
  preparacion: |-
    n = 12
    k = 4
  salida: "True"

# Ejercicio de función: el test llama a lo que definió el alumno
- nombre: "test 2"
  visible: false
  llamada: |-
    print(es_primo(7))
  salida: "True"

# Con las dos y con entrada estándar (opcionales)
- nombre: "test 3"
  visible: false
  preparacion: |-
    base = 10
  llamada: |-
    print(sumar_a(base, 5))
  stdin: |                     # opcional: líneas que leerá input()
    Luis
  salida: "15"
  comparar: exacta             # normalizada (por defecto) | exacta
```

Reglas de evaluación (las aplica un único evaluador, ver §7.2):

- Cada test corre en un **espacio de nombres nuevo**: lo que defina un test no afecta a otro.
- **Orden de ejecución:** `preparacion` → código del alumno → `llamada`, todo en el mismo espacio de nombres. La salida estándar de todo el recorrido se compara con `salida` (como máximo 64 KB por test).
- **`normalizada`** quita los espacios al final de cada línea y los saltos de línea finales. **`exacta`** compara byte a byte.
- Si el código del alumno falla, el test falla y se informa el tipo de error (los tests ocultos no muestran su detalle).
- **NumPy y números decimales:** el contenido imprime siempre con `.tolist()`, `int()` o `float()` para que la salida no dependa de la versión de la librería. Por eso el formato 1 no tiene comparación aproximada ni `np.allclose`.

### 6.6 Reglas del validador

Las aplican igual el validador local y la Edge Function. Los **errores** impiden cargar el paquete; las **advertencias** se muestran pero permiten continuar.

| Regla | Nivel |
|-------|-------|
| `formato` conocido, YAML válido y campos obligatorios presentes | Error |
| `slug` y claves con el formato correcto; claves de paso únicas en el curso | Error |
| Todo bloque o paso listado existe | Error |
| El ejercicio tiene `inicial.py`, `solucion.py` y al menos un test; al menos un test es visible y al menos uno oculto | Error |
| La solución pasa todos los tests dentro del tiempo límite | Error |
| Imágenes referenciadas existentes, de 2 MB o menos | Error |
| El `.zip` pesa 20 MB o menos | Error |
| Archivos sin listar en ningún `bloque.yaml` | Advertencia |
| Un bloque `python ejecutable` no va seguido de `text salida`, o su salida real no coincide con la declarada | Error |
| Dos pasos de teoría seguidos, o un tema de teoría sin tres ejemplos (salvo el resumen final) | Advertencia |
| El código inicial no falla ningún test (el alumno ya "aprobaría" sin escribir nada) | Error |
| **Comparación con la versión vigente:** claves eliminadas (con cuántos alumnos tienen progreso en ellas), pasos que cambian de `tipo` | Advertencia |

> ⚠️ **Para los autores:** la `clave` es la identidad del paso. **Nunca se renombra.** Si se renombra, el sistema lo trata como un paso eliminado más uno nuevo, y los alumnos pierden su progreso en ese paso. Usen claves descriptivas (`area-rectangulo`), no numeradas (`b03-p05`), para que reordenar no tiente a renombrar.

### 6.7 Examen y proyectos dentro del paquete

Son opcionales. Un curso sin la carpeta `examen/` no ofrece certificación por examen, y uno sin `proyectos/` no ofrece certificación por proyecto. La configuración de tiempos y la espera entre intentos (§3.7) no viene en el paquete: la define el admin. Los prerrequisitos y los programas tampoco, porque relacionan varios cursos.

```text
python-desde-cero/
├─ …
├─ examen/
│  └─ problemas/
│     └─ promedio-ponderado/
│        ├─ problema.md        (frontmatter: clave, tema, modo + enunciado)
│        ├─ inicial.py
│        ├─ solucion.py
│        └─ variantes.yaml
└─ proyectos/
   └─ analisis-ventas/
      └─ proyecto.md           (frontmatter: clave, titulo, plazo_dias, rubrica + enunciado y formato de entrega)
```

**`variantes.yaml`**: el mismo problema con distintos datos. El enunciado usa marcadores `{{nombre}}` que se reemplazan con los `parametros` de la variante elegida. Los tests usan el mismo esquema de §6.5 (`preparacion`, `llamada`, `salida`).

```yaml
- variante: a
  parametros: { pesos: "[0.2, 0.3, 0.5]" }
  tests:
    - llamada: "print(promedio_ponderado([8, 9, 10], [0.2, 0.3, 0.5]))"
      salida: "9.3"
- variante: b
  parametros: { pesos: "[0.5, 0.25, 0.25]" }
  tests:
    - …
```

**`proyecto.md`**

````markdown
---
clave: analisis-ventas
titulo: Análisis de ventas de una tienda
descripcion_publica: Análisis exploratorio de ventas con limpieza de datos y conclusiones.
horas_estimadas: 40            # aparece en la constancia (D13)
plazo_dias: 14
correcciones_permitidas: 1
rubrica:
  - criterio: Limpieza de datos
    peso: 30
    minimo: 50
  - criterio: Análisis y conclusiones
    peso: 50
    minimo: 50
  - criterio: Calidad del código
    peso: 20
---

## Enunciado
…

## Formato de entrega
Repositorio público en GitHub con un notebook y un README…
````

Reglas adicionales del validador:

| Regla | Nivel |
|-------|-------|
| Cada problema tiene al menos 2 variantes, y la solución pasa los tests de todas | Error |
| El banco tiene al menos **3 veces** `problemas_por_intento` problemas (para que los intentos varíen) | Advertencia |
| Todos los temas del banco tienen al menos 2 problemas | Advertencia |
| Los pesos de la rúbrica suman 100 | Error |

> Cuando se publica una versión nueva, los proyectos ya tomados conservan una **copia** del enunciado y la rúbrica que eligieron (`edu_proyectos_tomados.enunciado_snapshot`). Los cambios no afectan a quien ya está trabajando.

### 6.8 Paquete normalizado

La Edge Function convierte la carpeta en un JSON normalizado y lo inserta con una sola RPC. Ese mismo JSON es la salida de los fixtures de prueba. Forma resumida:

```json
{
  "formato": 1,
  "curso": { "slug": "...", "titulo": "...", "predeterminados": { } },
  "bloques": [
    { "clave": "...", "orden": 1, "titulo": "...",
      "pasos": [
        { "clave": "...", "orden": 1, "tipo": "ejercicio", "contenido_md": "...",
          "codigo_inicial": "...", "modo_test": "salida", "nivel": "basico",
          "pistas": ["..."], "solucion": { "codigo": "...", "explicacion_md": null },
          "tests": [ { "orden": 1, "nombre": "...", "visible": true, "definicion": { } } ] }
      ] }
  ],
  "imagenes": { "imagenes/flujo.png": "sha256/<hex>.png" }
}
```

---

### 6.9 Primer curso entregado: "Python desde cero"

El contenido ya está escrito y verificado. Se entrega al desarrollador **por correo, como la carpeta `contenido-python-desde-cero/`**, y no está en este repositorio: contiene las soluciones y los tests ocultos de los 61 ejercicios, y el repositorio es público. Es la **referencia de aceptación** de la plataforma: si la plataforma carga este paquete y se comporta como el prototipo, el formato está bien implementado.

| Carpeta | Qué es | Para qué sirve |
|---------|--------|----------------|
| `paquete/python-desde-cero/` y `.zip` | El curso en el formato de §6 | **Lo que se carga en la plataforma** y el fixture de pruebas |
| `prototipo/` | Un HTML por bloque (`index.html` es el bloque 1) | **Referencia visual y de comportamiento** del reproductor. Necesita internet (Pyodide, CodeMirror, KaTeX, fuentes). Abrir con `?modo=libre` o `?modo=progresivo` |
| `fuente/bloques/` | Un `.md` por bloque, más `FORMATO.md` | Fuente de verdad. **El paquete se regenera desde aquí; no se edita a mano.** |
| `fuente/herramientas/` | `verificar_bloque.py`, `exportar_paquete.py`, `construir.py`, `plantilla.html` | Verificar, exportar y generar el prototipo (Python 3.10+; el bloque 9 necesita `numpy`) |
| `ENTREGA.md` | Nota de entrega del autor del contenido | Ajustes de formato y comportamiento que replica el prototipo |

**Qué contiene:** 11 unidades y **119 pasos**: 58 de teoría y **61 ejercicios**. Los 9 bloques centrales tienen 12 pasos cada uno (por bloque: 3 🟢, 2 🟡, 1 🔴); el repaso inicial (unidad `00`, 6 pasos) y el repaso integrador (unidad `04b`, 5 pasos) son más cortos. Duración estimada de unas 8 h 25 min (estimación, no medida con alumnos), pensada en dos sesiones de 5 h. Las unidades `00` a `05` usan tests por salida con `preparacion`; las `06` a `09` usan `llamada`; la `09` requiere NumPy. Todo en español y con problemas abstractos.

**El orden de las unidades lo da la lista `bloques` de `curso.yaml`**, no el prefijo del nombre. Una unidad se llama `04b`: el identificador de unidad es **texto, no un entero**.

**Comprobado en esta revisión:** las 11 unidades pasan el verificador del autor ("Todo correcto."), no hay claves de paso duplicadas en el paquete (61 ejercicios y 61 archivos `tests.yaml`, 358 tests en total) y el `.zip` está íntegro (375 archivos). La entrega reporta 358 pruebas de soluciones que pasan; el desarrollador debe volver a correrlas con la versión de Pyodide que elija (§7.2).

**Comportamiento de referencia del prototipo** (decidido por el dueño del curso):

- **Dos modos de navegación:** `progresivo` y `libre` (D14). En la plataforma lo decide el grupo; el selector de modo del prototipo es solo andamiaje de pruebas.
- **Ejercicio:** pestañas Enunciado / Pistas / Resultados a la izquierda, editor oscuro a la derecha, botones Ejecutar y Enviar. Las pistas se revelan una por una. La solución se desbloquea tras **3 envíos fallidos** (coincide con el valor por defecto de §1). Los tests ocultos solo muestran si pasaron.
- **Ejecución:** Pyodide en un Web Worker; si el código pasa de **5 s** se termina el worker y se crea otro. Los tests se evalúan en el navegador.
- **Temas visuales:** "Biblioteca de nogal" (claro) y "Estudio nocturno" (oscuro suave). La elección es del usuario y se guarda en su navegador. El botón de tema y el panel "Prototipo" no van a producción tal cual.
- **Progreso por clave de paso, no por número.** El prototipo lo guarda en `localStorage`; en la plataforma es `edu_progreso` (§3.3).

**Pendiente del lado del contenido** (no bloquea al desarrollador; el curso funciona sin esto):

- El ejercicio integrador de la sesión 2 (40 min, al final de la unidad `09`), que prevé el temario. No está escrito. El repaso inicial y el repaso integrador de la sesión 1 **ya están**.
- Imágenes: ninguna. Los diagramas de Venn de los bloques 1 y 5 son de texto.
- El campo `area` de `curso.yaml` (`ciencia-de-datos`) es un valor provisional: debe coincidir con el slug real de `edu_areas`.

## 7. Arquitectura técnica

### 7.1 Carga y publicación

```text
Admin (pantalla Cargar versión)
  1. sube el .zip al bucket privado edu-paquetes        (Storage; política: solo admin)
  2. llama a la Edge Function edu-cargar-curso { ruta, simular: true }
       → verifica al llamador con caller.rpc("es_admin")   (mismo patrón que upload-course-cover)
       → descomprime, parsea y valida (§6.6) y compara con la versión vigente
       → devuelve el reporte; NO escribe nada
  3. si no hay errores: llama otra vez con { simular: false }
       → sube las imágenes a edu-contenido (rutas por hash)
       → RPC edu_insertar_version(paquete jsonb)  — una transacción; estado 'cargada'
  4. Vista previa: el admin recorre la versión cargada como si fuera alumno
       → "Verificar soluciones": corre cada solución contra sus tests en el navegador
         y guarda el resultado en edu_versiones.verificacion
  5. "Publicar" (solo con la verificación en verde)
       → RPC edu_publicar_version(version_id): la marca 'publicada',
         actualiza edu_cursos.version_vigente_id y copia titulo, descripcion y portada
```

- El primer `.zip` de un `slug` nuevo crea el curso en estado `borrador` y privado.
- Retirar una versión es posible; la vigente pasa a ser la anterior publicada.
- Librerías para Deno: `jsr:@std/yaml` para YAML; para el `.zip`, una librería compatible con Deno, como zip.js (evaluar al implementar).
- Hay que verificar el límite de memoria de las Edge Functions con un `.zip` de 20 MB. Si no alcanza, se baja el límite del paquete.

### 7.2 Evaluador de Python (una sola fuente de verdad)

La lógica de evaluación (§6.5) se escribe **una sola vez, en Python puro**, en `src/app/features/educacion/runtime/evaluador.py`. Ese archivo lo usan:

| Quién | Cómo |
|-------|------|
| El Worker del navegador | Lo carga en Pyodide al iniciar |
| El validador local (§7.3) | Lo importa con CPython para correr las soluciones contra los tests |
| El sandbox del servidor (§7.6) | Lo ejecuta en un contenedor aislado para calificar exámenes |

Así el navegador, el autor y el servidor evalúan exactamente igual.

**Worker** `src/app/features/educacion/workers/evaluador.worker.js`: debe ser un archivo del mismo origen, porque la CSP no permite workers desde un CDN. Reutiliza la URL de Pyodide definida en `features/codigo/`. **Una sola versión de Pyodide en toda la sección:** el prototipo entregado usa la 0.26.4 y `features/codigo/` otra; hay que fijar una y volver a correr las 358 pruebas de las soluciones del curso con ella (§6.9) antes de publicar. NumPy se precarga con el `python.paquetes` del `curso.yaml`. Protocolo de mensajes:

| Página → Worker | Worker → Página |
|-----------------|-----------------|
| `{tipo:"cargar", paquetes:["numpy"]}` | `{tipo:"listo"}` o `{tipo:"error", mensaje}` |
| `{tipo:"ejecutar", id, codigo, stdin?}` | `{tipo:"salida", id, texto}`, varias veces; al final `{tipo:"fin", id, error?}` |
| `{tipo:"evaluar", id, codigo, tests:[{orden, preparacion?, llamada?, stdin?, salida, comparar}]}` | `{tipo:"resultado", id, resultados:[{orden, paso, tiempo_ms, obtenido?, esperado?, error?}]}` |

- El temporizador vive en la **página**, no en el Worker. Al vencer, ejecuta `terminate()` y crea un Worker nuevo.
- `obtenido` y `esperado` se devuelven solo para los tests visibles.
- Los errores se informan como `{tipo:"SyntaxError", mensaje, linea}`, con la línea relativa al código del alumno. Si falta la función: `{tipo:"FuncionNoEncontrada"}`.

**Markdown (D15):** el prototipo usa `marked` 12.0.2 y KaTeX 0.16.9, ambos desde jsdelivr (permitido por la CSP). Hay que agregar encima el procesado de callouts `> [!tipo]` y sanitizar con una librería como DOMPurify configurada para dejar pasar el HTML de KaTeX. Se fijan por versión, en `src/assets/vendor/` (como Plotly) o desde jsdelivr. Antes de agregarlas, revisar si `features/notas` ya renderiza Markdown y reutilizarlo.

**Editor:** el prototipo usa CodeMirror 5.65.16 cargado desde `cdnjs.cloudflare.com`, **dominio que la CSP no permite y que no se debe agregar a ella**. Opciones: cargar CodeMirror desde jsdelivr (`cdn.jsdelivr.net/npm/codemirror@5.65.16`) o desde `src/assets/vendor/`, o reutilizar el Ace de `features/codigo/`. La elección es del desarrollador; el comportamiento de referencia está en el prototipo.

### 7.3 Validador local para autores

`tools/educacion/validar_curso.py <carpeta>` (Python 3.11+, depende de `pyyaml`):

- aplica las reglas de §6.6;
- corre cada solución y cada ejemplo ejecutable con `evaluador.py` en un subproceso con tiempo límite;
- con `--paquete`, genera el `.zip` listo para subir.

Es la herramienta de la conversación que escribe el curso. Mientras el validador local pase, la carga en el panel también debería pasar.

> **Riesgo de divergencia:** hay dos lectores del formato, el validador en Python y la Edge Function en TypeScript. Para mitigarlo, el formato se lee con YAML y un frontmatter trivial (sin interpretar Markdown), y hay **fixtures compartidos** en `tests/educacion/fixtures/`: cada paquete de ejemplo tiene su JSON normalizado esperado (§6.8), y los dos lectores deben producir exactamente ese JSON.

### 7.4 RPC

Todas son `security definer` con `search_path = ''`, y validan permisos dentro de la función.

| RPC | Quién | Propósito |
|-----|-------|-----------|
| `edu_temario_publico(slug)` | Todos | Ficha y temario (bloques y títulos) de un curso público |
| `edu_inscribirse_publico(curso_id)` | Usuario | §5.3 |
| `edu_canjear_codigo(codigo)` | Usuario | §5.1 |
| `edu_abrir_paso(paso_id)` | Alumno | `visto_en` y actividad |
| `edu_completar_teoria(paso_id)` | Alumno | Completa un paso de teoría |
| `edu_registrar_envio(paso_id, codigo, resultados, duracion_ms)` | Alumno | §5.5 |
| `edu_revelar_pista(paso_id)` | Alumno | Siguiente pista |
| `edu_obtener_solucion(paso_id)` | Alumno, docente, admin | Solución, si está desbloqueada |
| `edu_asignar_manual(grupo_id, emails)` | Admin | §5.2 |
| `edu_mover_inscripcion`, `edu_dar_baja` | Admin | Gestión de inscripciones |
| `edu_crear_codigo(grupo_id, vigente_hasta, usos_maximos)` | Admin | Genera un código único |
| `edu_insertar_version(paquete)` | `service_role` | Inserta una versión completa |
| `edu_publicar_version(version_id)`, `edu_retirar_version(version_id)` | Admin | Publicación |
| `edu_panel_grupo(grupo_id, dias_activo)` | Admin, docente | §8.4 |
| `edu_panel_ejercicios(grupo_id)` | Admin, docente | §8.4 |
| `edu_panel_alumno(inscripcion_id)` | Admin, docente | §8.4 |
| `edu_asignar_revisor(curso_id, email)`, `edu_emitir_dictamen(version_id, dictamen, comentario)`, `edu_observar(version_id, paso_clave, texto)`, `edu_resolver_observacion(id)` | Admin / revisor | §5.7 |
| `edu_prerrequisitos_cumplidos(user_id, curso_id)` | Interna | §3.5 |
| `edu_iniciar_examen(intento_id)`, `edu_entregar_examen(intento_id)` | Alumno | §5.8 |
| `edu_habilitar_intento(user_id, curso_id)` | Admin | §5.8 |
| `edu_tomar_proyecto(proyecto_id)`, `edu_entregar_proyecto(tomado_id, …)` | Alumno | §5.9 |
| `edu_evaluar_entrega(entrega_id, rubrica, dictamen, comentario)` | Evaluador | §5.9 |
| `edu_prorrogar_proyecto(tomado_id, dias)` | Admin | §5.9 |
| `edu_crear_pago(concepto, referencia_id)` | Usuario | §5.10 |
| `edu_emitir_certificado(pago_id)` | `service_role` | §5.10 |
| `edu_verificar_certificado(folio)` | Todos | §5.10 |
| `edu_revocar_certificado(id, motivo)` | Admin | §5.6 |
| `edu_latido(paso_id, segundos)` | Alumno | §7.8 |
| `edu_analitica_*` (embudo, tiempo, abandono, certificación) | Admin | §8.5 |

**Edge Functions nuevas:** `edu-evaluar-examen` (llama al sandbox), `edu-iniciar-pago` y `edu-webhook-pagos`, además de `edu-cargar-curso`.

### 7.5 Seguridad: qué protege este diseño y qué no

| Riesgo | Estado en v1 |
|--------|--------------|
| Ciclo infinito o código pesado congela la página | **Cubierto:** Worker + `terminate()` |
| El código del alumno accede a la sesión | **Mitigado:** el Worker no tiene acceso a `localStorage` ni a `sessionStorage`, donde vive la sesión de Supabase |
| Ver la solución antes de tiempo | **Cubierto:** la solución no llega al navegador hasta que la RPC lo permite |
| Ver los tests ocultos de los pasos | **Aceptado (D5):** viajan al navegador |
| Falsear un "aprobado" en los pasos | **Aceptado (D5):** el servidor confía en lo que reporta el navegador. Mitigación parcial: el servidor calcula `tests_total` y rechaza resultados que no corresponden a los tests del paso. Afecta solo al certificado de finalización, que dice "completó". |
| Ver los tests o las soluciones del examen | **Cubierto:** nunca llegan al navegador; califica el sandbox |
| Responder el examen fuera de tiempo | **Cubierto:** `vence_en` lo fija y lo hace cumplir el servidor |
| Memorizar el banco repitiendo intentos | **Mitigado:** variantes, espera entre intentos, problemas no repetidos y resultados sin detalle |
| Usar una IA durante el examen | **No cubierto.** Ver §5.8 |
| Marcar un pago como hecho desde el navegador | **Cubierto:** solo el webhook con firma verificada marca `pagado` |
| Código malicioso en el sandbox | **Mitigado:** ver §7.6 |
| Falsificar un certificado | **Cubierto:** la validez se consulta por folio en la página de verificación de Taudux |
| Adivinar códigos por fuerza bruta | **Mitigado:** unos 8.5 × 10¹¹ combinaciones y 10 intentos fallidos por hora |
| Código malicioso visto por un docente | **Cubierto:** en el panel, el código se muestra como texto y nunca se ejecuta |
| XSS desde el contenido | **Mitigado:** Markdown sanitizado, CSP sin scripts inline |

### 7.6 Sandbox del servidor (exámenes)

```text
Navegador ──"Guardar respuesta"──► Edge Function edu-evaluar-examen
                                     verifica: dueño del intento, estado 'en_curso', ahora < vence_en
                                     lee los tests de la variante (service_role)
                                     ──► servicio evaluador en Cloud Run (autenticado; no es público)
                                            corre evaluador.py en un proceso aislado
                                     ◄── resultados
                                     guarda edu_respuestas_examen
```

- **Dónde corre:** un servicio en Cloud Run, como el convertidor, con la misma imagen de Python y las mismas versiones de paquetes que Pyodide (p. ej. la versión de NumPy), para que no haya diferencias entre lo que el alumno prueba y lo que se califica.
- **Aislamiento de cada ejecución:** un proceso nuevo sin red, con límites de CPU, memoria, tiempo y tamaño de salida, y un sistema de archivos de solo lectura. Evaluar nsjail o una herramienta equivalente dentro del contenedor.
- **Costo:** solo corre cuando alguien guarda una respuesta de un examen pagado, así que el costo variable va pegado al ingreso.
- **Reutilización:** el mismo servicio puede re-verificar envíos de pasos si algún día un curso lo necesita (`edu_envios.verificado_por = 'servidor'`).

### 7.7 Pagos

- **Pasarela por definir** (Stripe, Mercado Pago u otra). Criterios: cobros internacionales, pagos en México (tarjeta y OXXO), webhooks firmados y la comisión sobre cobros chicos.
- **Comisiones:** las pasarelas suelen cobrar una tarifa fija por transacción más un porcentaje. En un intento de examen de 25–50 MXN eso pesa mucho, así que hay que confirmar las tarifas reales antes de fijar precios. Si conviene, se pueden agregar paquetes más adelante (p. ej. "2 intentos + certificado"), y `edu_precios` lo admite como concepto nuevo.
- **Facturación:** en México puede requerirse CFDI. Queda fuera de la primera versión de pagos, pero `edu_pagos` guarda lo necesario para emitirla después.
- La pasarela se encapsula en `edu-iniciar-pago` y `edu-webhook-pagos`; el resto del sistema solo conoce `edu_pagos`.

### 7.8 Tiempo activo (latidos)

- El reproductor cuenta los segundos en los que la pestaña está visible y hubo interacción (teclado, ratón o scroll) en los últimos 60 s.
- Cada 60 s, y al salir del paso, envía `edu_latido(paso_id, segundos)` con el acumulado, que suma en `edu_tiempo_diario`.
- La RPC acepta como máximo 90 segundos por llamada y rechaza llamadas que lleguen con menos de 30 s de diferencia, para que el tiempo no se infle.
- Es una medida aproximada, buena para comparar cursos y bloques entre sí; no sirve para auditar a una persona.

---

## 8. Pantallas

Rutas bajo `src/app/features/educacion/` (con `cleanUrls`, la ruta pública es `/app/features/educacion/<pagina>`). El nombre del menú y su ubicación en el grupo "Academy" de la barra de navegación quedan para el diseño.

### 8.1 Alumno

| Pantalla | Archivo | Contenido y estados |
|----------|---------|---------------------|
| **Catálogo** | `cursos.html` | Cursos públicos publicados. Acceso a "Tengo un código". Sin cursos: estado vacío. |
| **Ficha del curso** | `detalle.html?curso=` | Descripción, duración, nivel y temario (bloques con títulos de pasos). El botón cambia según el caso: "Inscribirme" (público), "Continuar" (ya inscrito) o "Inicia sesión para inscribirte". Un curso privado sin inscripción no se muestra. |
| **Canjear código** | `canjear.html?codigo=` | Campo de código (prellenado desde la URL), estados de carga y un mensaje por cada `motivo` de §5.1 |
| **Mis cursos** | `mis-cursos.html` | Cursos inscritos con % de avance, último paso y "Continuar". Distingue cursos completados y cursos con contenido nuevo. |
| **Mapa del curso** | dentro de `curso.html` | Bloques con sus pasos. Estado de cada paso: bloqueado, disponible, completado o nuevo · pendiente. Avance por bloque y botón "Continuar donde te quedaste". |
| **Paso de teoría** | dentro de `curso.html` | Conmutador **Teoría / Ejemplos** (§6.4). Teoría: texto de monografía (columna de unos 980 px) con el panel "Ruta del bloque" a la derecha (progreso en % y los pasos del bloque, con candado en los bloqueados). Ejemplos: las tres secciones, cada una con "Ejecutar". Navegación anterior/siguiente y "Continuar". |
| **Paso de ejercicio** | dentro de `curso.html` | Panel izquierdo con pestañas **Enunciado / Pistas / Resultados** y editor oscuro a la derecha. La "Ruta" es un cajón que se abre con "☰ Ruta" en la tira `← Anterior · Paso X de N · % · Siguiente →`. Insignia de nivel (🟢 🟡 🔴) junto al título. Enunciado, editor, consola, panel de tests (visibles con detalle, ocultos como ✔/✘). Botones Ejecutar, Enviar, Restaurar código inicial, Ver pista (n de N) y Ver solución (bloqueada: "disponible tras N intentos fallidos, te faltan k"). Estados: cargando Python, ejecutando, tiempo agotado y reiniciando, aprobado (con "Siguiente"), error de red al registrar (permite reintentar el registro sin volver a ejecutar). |

### 8.2 Admin: contenido

| Pantalla | Archivo | Contenido |
|----------|---------|-----------|
| **Cursos autoprogresivos** | `admin/cursos.html` | Lista con estado, visibilidad, versión vigente, número de inscritos y grupos |
| **Curso (admin)** | `admin/curso.html?curso=` | Visibilidad y estado, historial de versiones (número, fecha, autor, notas, estado), retirar versión, acceso a grupos y al panel |
| **Cargar versión** | `admin/cargar.html` | Pasos: subir `.zip` → reporte de validación (errores y advertencias) → comparación con la vigente → cargar → vista previa → verificar soluciones → publicar |
| **Vista previa** | `curso.html?curso=&version=` | El reproductor del alumno, sin bloqueos y sin registrar progreso, con barra "Vista previa · versión N" |

### 8.3 Admin: grupos y acceso

| Pantalla | Archivo | Contenido |
|----------|---------|-----------|
| **Grupos del curso** | `admin/grupos.html?curso=` | Lista de grupos (el abierto, marcado), crear y archivar |
| **Grupo** | `admin/grupo.html?grupo=` | Pestañas: **Alumnos** (lista, mover, dar de baja), **Códigos** (crear, copiar enlace `canjear?codigo=`, usos/máximo, vigencia, desactivar), **Asignar** (pegar emails → reporte de tres listas), **Docentes** (asignar por email, quitar) |

### 8.4 Panel de progreso (admin y docente)

`panel.html?grupo=`. El docente ve un selector con solo sus grupos; el admin ve todos, con filtro por curso e institución. Los gráficos usan el Plotly que ya está en `src/assets/vendor/`.

**Por grupo**

- Tarjetas: inscritos, activos (actividad en los últimos 7 días, configurable), nunca empezaron, completaron el curso.
- Matriz alumno × bloque, con el % de pasos completados de cada bloque. Se puede ordenar por avance o por última actividad.

**Por ejercicio** (todos los ejercicios del curso, para el grupo elegido)

| Métrica | Definición |
|---------|------------|
| Intentos | Número de envíos |
| Lo intentaron | Alumnos con al menos un envío |
| Tasa de éxito | Alumnos que aprobaron / alumnos que lo intentaron |
| Éxito al primer envío | Alumnos que aprobaron con su primer envío / alumnos que lo intentaron |
| Envíos hasta aprobar | Mediana de envíos de los alumnos que aprobaron |
| Vieron la solución | % de los que lo intentaron |
| **Atascados** | Alumnos cuyo primer paso no completado es este ejercicio y que llevan 3 o más envíos fallidos o 7 o más días sin actividad |

Por defecto, la tabla se ordena por atascados (de mayor a menor) y luego por tasa de éxito (de menor a mayor): así se ve primero dónde se atoran los alumnos.

**Por alumno** (`panel.html?inscripcion=`)

- Encabezado: nombre, grupo, origen de la inscripción, fecha de inscripción, última actividad, % de avance.
- Lista de pasos con su estado, fecha de completado, envíos, pistas reveladas y si vio la solución.
- Por ejercicio: el **último código enviado**, en solo lectura, con su resultado, y el historial de envíos (fecha y tests pasados de cada uno).

Todas las métricas salen de las RPC `edu_panel_*`, que agregan en SQL. Con cohortes de decenas o pocos cientos de alumnos no hace falta precalcular nada.

### 8.5 Analítica global (solo admin)

`admin/analitica.html`. Muestra a **todos los usuarios**, no solo a un grupo. La navegación baja de nivel: **área → curso → bloque → paso**, con filtros de fechas, país (si el perfil lo tiene) y origen de la inscripción (abierto, código o manual).

| Vista | Qué responde | Métricas |
|-------|--------------|----------|
| **Embudo** | ¿Dónde se van los alumnos? | Se inscribió → empezó (abrió un paso) → llegó a cada bloque → completó → certificó. Conversión entre etapas. |
| **Abandono** | ¿Cuántos dejan y en qué punto? | Tasa de abandono (30 días sin actividad y sin terminar). Último paso de quienes abandonaron, agrupado: **el paso donde más gente se va**. |
| **Tiempo** | ¿Cuánto invierten? | Tiempo activo mediano por curso, bloque y paso; tiempo real comparado con la `duracion_horas` declarada; tiempo hasta completar. |
| **Atascos** | ¿Qué ejercicio hay que revisar? | La tabla "por ejercicio" de §8.4, pero para todos los usuarios |
| **Certificación** | ¿Cómo va el negocio? | Por curso y tipo: elegibles (completaron), cuántos compraron, conversión, ingresos. Exámenes: tasa de aprobación e intentos hasta aprobar. Proyectos: tasa de aprobación y días de espera de evaluación. |
| **Áreas y programas** | ¿Qué áreas crecen? | Inscritos activos por área; avance en los programas (cuántos llevan 1, 2 o 3 de 3 cursos base) |

Las métricas son para **mejorar los cursos** (D10): un paso con mucho abandono o un tiempo muy por encima de lo declarado es candidato a revisarse. El precio se fija según el mercado.

### 8.6 Alumno: certificación

| Pantalla | Archivo | Contenido |
|----------|---------|-----------|
| **Certificarme** | `certificacion.html?curso=` | Las opciones del curso (finalización, examen, proyecto) con requisitos, precio y estado (disponible, bloqueado y por qué, en curso, aprobado) |
| **Examen** | `examen.html?intento=` | Antes de empezar: reglas y botón "Comenzar". Durante: temporizador, lista de problemas, editor, "Probar", "Guardar respuesta" y "Entregar examen", con un aviso de que se pierde la conexión. Al final: aprobado o reprobado con puntaje por tema, y la fecha desde la que puede volver a intentar. |
| **Mis proyectos** | `proyecto.html?tomado=` | Enunciado, formato de entrega, rúbrica, cuenta regresiva del plazo, formulario de entrega, historial de entregas y dictámenes con los comentarios del evaluador |
| **Mis certificados** | `certificados.html` | Certificados emitidos (descargar PDF, copiar enlace de verificación), los que puede pagar ya y los diplomas en progreso |
| **Verificar** (pública) | `verificar.html?folio=` | §5.10 |

### 8.7 Revisores, evaluadores y configuración

| Pantalla | Para | Contenido |
|----------|------|-----------|
| **Mis revisiones** `revision/index.html` | Revisor | Cursos asignados, la versión a revisar y el estado de su dictamen |
| **Revisar curso** `curso.html?curso=&modo=revision` | Revisor | El reproductor sin bloqueos, con un panel de observaciones por paso y el botón "Emitir dictamen" |
| **Revisión del curso** `admin/revision.html?version=` | Admin | Dictámenes por revisor, observaciones abiertas y resueltas, y el botón "Publicar" (habilitado solo con VoBo de todos y las soluciones verificadas) |
| **Cola de evaluación** `evaluacion/index.html` | Evaluador | Entregas pendientes, de la más antigua a la más reciente, con los días de espera |
| **Evaluar entrega** `evaluacion/entrega.html?entrega=` | Evaluador | Enunciado y rúbrica de la copia guardada, enlace o archivo entregado, formulario de puntajes por criterio, dictamen y comentario |
| **Configuración de certificación** `admin/certificacion.html?curso=` | Admin | Configuración del examen, proyectos activos, intentos por habilitar ("Solicitar revisión") y prórrogas |
| **Precios** `admin/precios.html` | Admin | Precio vigente por concepto y curso, con el historial de cambios |
| **Programas y prerrequisitos** `admin/programas.html` | Admin | Áreas, programas con sus cursos y condiciones, y los prerrequisitos de cada curso |
| **Pagos y certificados** `admin/pagos.html` | Admin | Pagos (estado, monto, pasarela), certificados emitidos, reembolsos y revocación |

---

## 9. Plan de implementación por fases

Cada fase termina en algo que se puede probar, y las migraciones se escriben por fase: cada una crea solo las tablas que usa. Hay tres hitos:

| Hito | Fases | Qué habilita |
|------|-------|--------------|
| **Piloto institucional** | 0–5 | "Python desde cero" con la institución: grupos, códigos, recorrido y panel de docentes |
| **Lanzamiento abierto** | 6–7 | Cursos públicos revisados en beta, y analítica global desde el primer alumno |
| **Monetización** | 8–11 | Certificados de finalización, examen y proyecto, programas y diplomas |

La fase 5 (panel de grupo) debe estar lista antes de que la cohorte lleve una o dos semanas.

| Fase | Objetivo | Entregables | Listo cuando |
|------|----------|-------------|--------------|
| **0. Preparación** | Quitar bloqueos | Resolver el choque de la migración `0046`; reservar el rango de migraciones; elegir y fijar las librerías de Markdown y de `.zip` | Hay un número de migración libre y las librerías están fijadas |
| **1. Fundaciones** | Modelo y contrato | Migraciones `edu_*` con RLS y funciones auxiliares; tests SQL de la RLS para cada rol; `evaluador.py`; validador local; fixtures del formato; **el curso "Python desde cero" ya entregado (§6.9) como fixture de aceptación**, más paquetes inválidos mínimos para probar cada error del validador | El validador acepta "Python desde cero" (las 358 pruebas de sus soluciones pasan con la versión de Pyodide elegida), rechaza cada fixture inválido con el error esperado, y los tests SQL prueban que el alumno no lee soluciones ni progreso ajeno |
| **2. Carga y vista previa** | El admin publica | Buckets `edu-paquetes` y `edu-contenido`; Edge Function `edu-cargar-curso`; RPC de inserción y publicación; pantallas de cursos admin, curso admin, cargar versión y vista previa; Worker evaluador (necesario para verificar soluciones) | El admin sube el `.zip` de ejemplo, ve el reporte y la comparación, verifica las soluciones en el navegador y publica |
| **3. Acceso** | Entrar a un curso | Grupos (incluido el abierto), códigos, canje con límite de intentos, asignación manual, docentes, bajas y movimientos; pantallas de grupos, grupo y canjear; catálogo, ficha y mis cursos | Los tres caminos de inscripción producen la misma fila; los casos de §5.1 devuelven su `motivo`; el flujo de canje sobrevive al registro con confirmación por email |
| **4. Recorrido del alumno** | Aprender | Reproductor de una sola página (mapa, teoría, ejercicio); Ejecutar, Enviar, pistas, solución; borradores en `localStorage`; reglas de desbloqueo con versiones; **latidos de tiempo activo** (§7.8), para medir desde el primer día | Un alumno completa un bloque de "Python desde cero" y el reproductor se comporta como el prototipo en los modos `progresivo` y `libre`; un ciclo infinito se corta sin congelar la página; publicar una versión con un paso insertado conserva el progreso y no bloquea lo ya desbloqueado; el tiempo activo no cuenta una pestaña inactiva |
| **5. Panel de grupo** | Seguimiento B2B | RPC `edu_panel_*`; pantalla del panel con sus tres vistas | Un docente ve solo sus grupos (probado en SQL), y las métricas coinciden con un conjunto de datos de prueba calculado a mano |
| **6. Revisión beta** | Calidad antes de publicar | Estado `beta`, revisores, modo revisión, observaciones, dictámenes y la condición de publicar con VoBo de todos; grupo beta con código | Un curso no se puede publicar mientras falte un VoBo de la versión vigente (probado en SQL) |
| **7. Analítica global** | Decidir sobre los cursos | `edu_analitica_*` y la pantalla de §8.5: embudo, abandono, tiempo, atascos, áreas | Las métricas coinciden con un conjunto de datos de prueba calculado a mano, y la consulta responde rápido con datos sintéticos de unos 10 000 usuarios |
| **8. Pagos y certificado de finalización** | Primer ingreso | Elegir y configurar la pasarela; `edu_precios`, `edu_pagos`, webhook; `edu_certificados`, PDF y página pública de verificación; pantallas de precios, pagos, certificarme y mis certificados | Un pago de prueba emite un certificado verificable por folio; un webhook con firma inválida no cambia nada; un reembolso revoca el certificado |
| **9. Certificación por examen** | "Demostró" automático | Servicio evaluador en Cloud Run con aislamiento; `edu-evaluar-examen`; banco, variantes, intentos, espera, intervención; pantalla de examen | Un intento vencido no acepta respuestas; el navegador nunca recibe tests ni soluciones (revisado en la pestaña de red); el sandbox corta un ciclo infinito y bloquea el acceso a red |
| **10. Certificación por proyecto** | "Demostró" con revisión humana | Catálogo, toma con plazo, entregas (bucket privado), cola y evaluación con rúbrica, correcciones y prórrogas | El flujo completo con un evaluador de prueba; un criterio bajo su mínimo impide aprobar |
| **11. Programas y diplomas** | Rutas por área | Áreas, prerrequisitos, programas y diplomas | ML integrador se desbloquea solo al cumplir los tres cursos base con la condición configurada, y el diploma se emite al cumplir el programa |
| **Posterior** | Cuando haga falta | Perfilado de usuarios con consentimiento explícito; otros runtimes (R con webR, SQL con DuckDB-wasm); tipo de paso `cuestionario`; mentoría bajo pedido; CFDI; avisos por email; paquetes de precios; invitaciones por email; vigencia del acceso por grupo; códigos creados por docentes | Se decide por separado |

**Archivos nuevos previstos**

```text
supabase/migrations/NNNN_edu_*.sql
supabase/tests/NNNN_edu_*.test.sql
supabase/functions/edu-cargar-curso/
src/app/core/educacion/*.service.js
src/app/features/educacion/            (páginas de alumno y panel)
src/app/features/educacion/admin/      (páginas de admin)
src/app/features/educacion/runtime/evaluador.py
src/app/features/educacion/workers/evaluador.worker.js
tools/educacion/validar_curso.py
tests/educacion/                       (tests de Node y fixtures del formato)
```

---

## 10. Fuera de alcance de esta versión

- Cobrar por el acceso a un curso: el aprendizaje es gratis (§0).
- Lenguajes distintos de Python, hasta que un curso los necesite (D11).
- Edición del contenido desde el navegador: el contenido se escribe en archivos y se carga como `.zip`.
- Foros, comentarios o mensajería entre alumnos, o entre alumno y docente.
- Notificaciones por email o push de esta sección (el sistema de anuncios existente es de `cursos`).
- Supervisión del examen con cámara o software de vigilancia.

## 11. Preguntas abiertas

| Pregunta | Por qué importa |
|----------|-----------------|
| ¿Qué condición exige cada programa para sus cursos base: `completado` o `demostrado`? | El modelo admite las dos; es una regla de negocio por programa. |
| ¿Qué pasarela de pago se usa? | Define comisiones, métodos de pago (OXXO, tarjeta internacional) y cómo se integra el webhook. |
| **Perfilado de usuarios:** ¿qué se perfila, para qué y con quién se comparte? | Clasificar personas de cualquier país requiere consentimiento explícito y aviso de privacidad (LFPDPPP en México, RGPD si hay usuarios en Europa). Tiene que ser algo que el usuario active, diseñado antes de recolectar los datos para ese fin. |
| Nombre visible de la sección y su lugar en el menú "Academy" | Diseño |
| ¿La institución necesita que el acceso venza al terminar la cohorte? | Hoy el acceso no vence |
| ¿Hace falta un reporte exportable (CSV) del panel para la institución? | Panel B2B |
