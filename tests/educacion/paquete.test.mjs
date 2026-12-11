// Tests del lector del paquete de la Edge Function edu-cargar-curso
// (especificación §6.6 y §6.8) contra los mismos fixtures que el validador
// local de Python. Se corren con Deno, con el parser de YAML que usa la Edge
// Function en producción:
//
//     deno test --allow-read --no-lock tests/educacion/
//
// Los casos de invalidos.json con "requiere_ejecucion" necesitan correr
// Python: aquí deben pasar sin errores (los revisa el navegador del admin en
// «Verificar soluciones»).
import { parse } from "jsr:@std/yaml@1.3.0";
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { leerPaquete } from "../../supabase/functions/edu-cargar-curso/paquete.mjs";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const VALIDO = new URL("valido/", FIXTURES);

async function leerCarpeta(url, prefijo = "", archivos = new Map()) {
  for await (const entrada of Deno.readDir(url)) {
    const relativa = prefijo + entrada.name;
    if (entrada.isDirectory) {
      await leerCarpeta(new URL(entrada.name + "/", url), relativa + "/", archivos);
    } else {
      archivos.set(relativa, await Deno.readFile(new URL(entrada.name, url)));
    }
  }
  return archivos;
}

// Los cambios de un caso de invalidos.json, sobre una copia en memoria.
function aplicarCambios(archivos, cambios) {
  const copia = new Map(archivos);
  for (const [relativa, cambio] of Object.entries(cambios)) {
    if (cambio === null) {
      for (const clave of [...copia.keys()]) {
        if (clave === relativa || clave.startsWith(relativa + "/")) copia.delete(clave);
      }
    } else if (typeof cambio === "string") {
      copia.set(relativa, new TextEncoder().encode(cambio));
    } else if ("bytes" in cambio) {
      copia.set(relativa, new Uint8Array(cambio.bytes));
    } else {
      const [viejo, nuevo] = cambio.reemplazar;
      const texto = new TextDecoder().decode(copia.get(relativa));
      if (texto.split(viejo).length !== 2) throw new Error(`${relativa}: ${viejo} debe aparecer una vez`);
      copia.set(relativa, new TextEncoder().encode(texto.replace(viejo, nuevo)));
    }
  }
  return copia;
}

const leer = (archivos) => leerPaquete(archivos, { parseYaml: parse });
const codigos = (lista) => [...new Set(lista.map((e) => e.codigo))].sort();

const valido = await leerCarpeta(VALIDO);
const esperado = JSON.parse(await Deno.readTextFile(new URL("valido.json", FIXTURES)));
const { casos } = JSON.parse(await Deno.readTextFile(new URL("invalidos.json", FIXTURES)));

Deno.test("el paquete válido produce exactamente el JSON normalizado de Python", async () => {
  const resultado = await leer(valido);
  assertEquals(resultado.errores, []);
  assertEquals(resultado.advertencias, []);
  assertEquals(resultado.paquete, esperado);
});

Deno.test("acepta un objeto plano además de un Map", async () => {
  const resultado = await leer(Object.fromEntries(valido));
  assertEquals(resultado.paquete, esperado);
});

for (const caso of casos) {
  Deno.test(`inválido: ${caso.nombre}`, async () => {
    const resultado = await leer(aplicarCambios(valido, caso.cambios));
    const errores = caso.requiere_ejecucion ? [] : caso.errores;
    assertEquals(codigos(resultado.errores), [...errores].sort(), JSON.stringify(resultado.errores));
    assertEquals(codigos(resultado.advertencias), [...caso.advertencias].sort(),
      JSON.stringify(resultado.advertencias));
    assertEquals(resultado.paquete === null, errores.length > 0, "con errores no hay paquete");
  });
}

Deno.test("los casos que necesitan Python son exactamente los de ejecución", () => {
  const deEjecucion = new Set(["solucion_falla", "tiempo_excedido", "inicial_aprueba", "ejecutable_salida_distinta"]);
  for (const caso of casos) {
    const esDeEjecucion = caso.errores.length > 0 && caso.errores.every((c) => deEjecucion.has(c));
    assertEquals(Boolean(caso.requiere_ejecucion), esDeEjecucion, caso.nombre);
  }
});

Deno.test("una imagen fuera del paquete no se resuelve", async () => {
  const archivos = aplicarCambios(valido, {
    "01-introduccion/variables.md": { reemplazar: ["imagenes/diagrama.png", "../imagenes/diagrama.png"] },
  });
  assertEquals(codigos((await leer(archivos)).errores), ["imagen_inexistente"]);
});

Deno.test("un archivo de texto que no es UTF-8 es un error, no una excepción", async () => {
  const archivos = new Map(valido);
  archivos.set("02-funciones/saludo/solucion.py", new Uint8Array([0xff, 0xfe, 0x00]));
  assertEquals(codigos((await leer(archivos)).errores), ["valor_invalido"]);
});

Deno.test("predeterminados que no son un mapa es un error, no una excepción", async () => {
  const archivos = aplicarCambios(valido, {
    "curso.yaml": { reemplazar: ["predeterminados:\n  intentos_para_solucion: 3\n  tiempo_limite_ms: 5000", "predeterminados: 3"] },
  });
  assertEquals(codigos((await leer(archivos)).errores), ["valor_invalido"]);
});

Deno.test("una ruta de imagen con ./ y .. que sigue dentro del paquete se resuelve", async () => {
  const ruta = "./imagenes/../imagenes/diagrama.png";
  const archivos = aplicarCambios(valido, {
    "01-introduccion/variables.md": { reemplazar: ["imagenes/diagrama.png", ruta] },
  });
  const { errores, paquete } = await leer(archivos);
  assertEquals(errores, []);
  assertEquals(paquete.imagenes[ruta], esperado.imagenes["imagenes/diagrama.png"]);
});
