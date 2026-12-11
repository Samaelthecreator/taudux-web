// Educación autoprogresiva, F0: el editor del reproductor es CodeMirror 5.65.16
// servido desde el propio sitio. El prototipo lo carga de cdnjs, dominio que la
// CSP no permite y que no se debe agregar a ella.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RAIZ = path.join(__dirname, "..");
const CARPETA = path.join(RAIZ, "src", "assets", "vendor", "codemirror-5.65.16");

test("CodeMirror 5.65.16 se sirve desde assets/vendor con los archivos del prototipo", () => {
  for (const archivo of [
    "codemirror.min.js",
    "codemirror.min.css",
    "addon/selection/active-line.min.js",
    "mode/python/python.min.js",
  ]) {
    const ruta = path.join(CARPETA, archivo);
    assert.ok(fs.existsSync(ruta), `falta ${archivo}`);
    assert.ok(fs.statSync(ruta).size > 0, `${archivo} está vacío`);
  }
  assert.match(fs.readFileSync(path.join(CARPETA, "codemirror.min.js"), "utf8"), /5\.65\.16/);
});

test("CodeMirror viaja con su licencia MIT", () => {
  assert.match(fs.readFileSync(path.join(CARPETA, "LICENSE"), "utf8"), /^MIT License/);
});

test("la CSP no se amplía a cdnjs", () => {
  assert.doesNotMatch(fs.readFileSync(path.join(RAIZ, "vercel.json"), "utf8"), /cdnjs/);
});
