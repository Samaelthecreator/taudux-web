# taudux.com

Plataforma de cursos. Sitio estático (HTML/CSS/JS vanilla) desplegado en
**Vercel**, con **Supabase** como backend. Idioma del producto: español.

La app móvil vive en un repo aparte: `taudux-mobile`.

```bash
node --test "tests/*.test.js"
```

El glob **entre comillas** importa: `node --test tests/` falla en Git Bash. Y
hay que correrlo desde la raíz, porque varios tests leen rutas relativas.

El evaluador y el validador de cursos de educación (Python 3.11+ con `pyyaml`):

```bash
py -3.12 -m unittest discover -s tests/educacion -v
```

El lector del paquete de la Edge Function `edu-cargar-curso`, contra los mismos
fixtures (Deno 2):

```bash
deno test --allow-read --no-lock tests/educacion/
```
**Nada corre en CI**: si algo se rompe, sólo lo detecta quien lo ejecute a mano.
