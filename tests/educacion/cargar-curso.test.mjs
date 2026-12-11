// Tests de la Edge Function edu-cargar-curso (especificación §7.1 y §6.6) con
// el parser de YAML y zip.js reales, y Supabase simulado. Se corren con Deno:
//
//     deno test --allow-read --no-lock tests/educacion/
import { parse } from "jsr:@std/yaml@1.3.0";
import * as zipjs from "jsr:@zip-js/zip-js@2.25.1";
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1.0.19";
import { createCargarCursoHandler } from "../../supabase/functions/edu-cargar-curso/index.ts";

zipjs.configure({ useWebWorkers: false });

const ORIGEN = "https://taudux.com";
const ADMIN = "56000000-0000-4000-8000-00000000000a";
const RUTA = "cargas/123e4567-e89b-42d3-a456-426614174000.zip";
const FIXTURES = new URL("./fixtures/", import.meta.url);
const esperado = JSON.parse(await Deno.readTextFile(new URL("valido.json", FIXTURES)));

async function leerCarpeta(url, prefijo = "", archivos = new Map()) {
  for await (const entrada of Deno.readDir(url)) {
    const relativa = prefijo + entrada.name;
    if (entrada.isDirectory) await leerCarpeta(new URL(entrada.name + "/", url), relativa + "/", archivos);
    else archivos.set(relativa, await Deno.readFile(new URL(entrada.name, url)));
  }
  return archivos;
}
const valido = await leerCarpeta(new URL("valido/", FIXTURES));

async function comprimir(archivos, prefijo = "curso-de-prueba/") {
  const escritor = new zipjs.ZipWriter(new zipjs.Uint8ArrayWriter());
  for (const [ruta, datos] of archivos) await escritor.add(prefijo + ruta, new zipjs.Uint8ArrayReader(datos));
  return await escritor.close();
}

function conCambio(ruta, viejo, nuevo) {
  const copia = new Map(valido);
  const texto = new TextDecoder().decode(copia.get(ruta));
  assert(texto.includes(viejo), `${ruta}: ${viejo}`);
  copia.set(ruta, new TextEncoder().encode(texto.replace(viejo, nuevo)));
  return copia;
}

async function sha256(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const RESUMEN_NUEVO = { hash_repetido: false, version_vigente: null, pasos: [] };

// Supabase simulado: registra lo que la función le pide.
function crearEscenario({ zip, esAdmin = true, resumen = RESUMEN_NUEVO, descarga, subida, insercion } = {}) {
  const registro = { descargas: [], subidas: [], rpc: [], clientesDeServicio: 0, logs: [] };
  const handler = createCargarCursoHandler({
    getEnv: (nombre) => ({
      SUPABASE_URL: "https://proyecto.supabase.co",
      SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service",
    })[nombre],
    createCallerClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: ADMIN } }, error: null }) },
      rpc: async (nombre) => (nombre === "es_admin" ? { data: esAdmin, error: null } : { data: null, error: true }),
    }),
    createServiceClient: async () => {
      registro.clientesDeServicio++;
      return {
        storage: {
          from: (bucket) => ({
            download: async (ruta) => {
              registro.descargas.push({ bucket, ruta });
              if (descarga) return descarga();
              return { data: new Blob([zip]), error: null };
            },
            upload: async (ruta, datos, opciones) => {
              registro.subidas.push({ bucket, ruta, bytes: datos.byteLength, ...opciones });
              return subida ? subida(ruta) : { data: { path: ruta }, error: null };
            },
          }),
        },
        rpc: async (nombre, argumentos) => {
          registro.rpc.push({ nombre, argumentos });
          if (nombre === "edu_resumen_vigente") return { data: resumen, error: null };
          if (nombre === "edu_insertar_version") {
            return insercion ? insercion() : {
              data: { curso_id: "c1", version_id: "v1", numero: 1, curso_nuevo: true },
              error: null,
            };
          }
          return { data: null, error: { message: "rpc desconocida" } };
        },
      };
    },
    cargarYaml: async () => parse,
    cargarZip: async () => zipjs,
    logger: { info: (l) => registro.logs.push(l), error: (l) => registro.logs.push(l) },
  });
  return { handler, registro };
}

function pedido(cuerpo, { origen = ORIGEN, metodo = "POST", autorizacion = "Bearer t" } = {}) {
  const headers = { "content-type": "application/json" };
  if (origen) headers.origin = origen;
  if (autorizacion) headers.authorization = autorizacion;
  return new Request("https://proyecto.supabase.co/functions/v1/edu-cargar-curso", {
    method: metodo,
    headers,
    body: metodo === "POST" ? JSON.stringify(cuerpo) : undefined,
  });
}

async function llamar(escenario, cuerpo, opciones) {
  const respuesta = await escenario.handler(pedido(cuerpo, opciones));
  const texto = await respuesta.text();
  return { status: respuesta.status, cuerpo: texto ? JSON.parse(texto) : null, headers: respuesta.headers };
}

const codigos = (lista) => [...new Set(lista.map((e) => e.codigo))].sort();
const zipValido = await comprimir(valido);

Deno.test("rechaza un origen ajeno, responde el preflight y solo acepta POST", async () => {
  const e = crearEscenario({ zip: zipValido });
  assertEquals((await llamar(e, {}, { origen: "https://otro.com" })).status, 403);
  const preflight = await e.handler(new Request("https://x/", { method: "OPTIONS", headers: { origin: ORIGEN } }));
  assertEquals(preflight.status, 204);
  assertEquals(preflight.headers.get("access-control-allow-origin"), ORIGEN);
  assertEquals((await llamar(e, null, { metodo: "GET" })).status, 405);
});

Deno.test("sin sesión 401; sin ser admin 403 y no abre el cliente de servicio", async () => {
  const anonimo = crearEscenario({ zip: zipValido });
  assertEquals((await llamar(anonimo, { ruta: RUTA, simular: true }, { autorizacion: null })).status, 401);
  const usuario = crearEscenario({ zip: zipValido, esAdmin: false });
  const r = await llamar(usuario, { ruta: RUTA, simular: true });
  assertEquals([r.status, r.cuerpo.code], [403, "forbidden"]);
  assertEquals(usuario.registro.clientesDeServicio, 0);
});

Deno.test("una ruta que no es cargas/<uuid>.zip o un simular que no es booleano es 400", async () => {
  for (const cuerpo of [
    { ruta: "cargas/../otra.zip", simular: true },
    { ruta: "otra/123e4567-e89b-42d3-a456-426614174000.zip", simular: true },
    { ruta: RUTA },
    { ruta: RUTA, simular: "no" },
  ]) {
    const e = crearEscenario({ zip: zipValido });
    const r = await llamar(e, cuerpo);
    assertEquals([r.status, r.cuerpo.code], [400, "invalid_request"], JSON.stringify(cuerpo));
    assertEquals(e.registro.descargas, []);
  }
});

Deno.test("simular valida y compara, pero no sube ni inserta nada", async () => {
  const e = crearEscenario({ zip: zipValido });
  const r = await llamar(e, { ruta: RUTA, simular: true });
  assertEquals(r.status, 200);
  assertEquals(r.cuerpo.ok, true);
  assertEquals(r.cuerpo.code, "valido");
  assertEquals(r.cuerpo.errores, []);
  assertEquals(r.cuerpo.advertencias, []);
  assertEquals(r.cuerpo.resumen, { slug: "curso-de-prueba", bloques: 2, pasos: 5, ejercicios: 2, tests: 5, imagenes: 2 });
  assertEquals(r.cuerpo.version_vigente, null);
  assertEquals(r.cuerpo.pasos_nuevos,
    ["variables", "suma-de-variables", "resumen-introduccion", "saludo", "resumen-funciones"],
    "sin vigente, todos los pasos son nuevos");
  assertEquals(e.registro.descargas, [{ bucket: "edu-paquetes", ruta: RUTA }]);
  assertEquals(e.registro.subidas, []);
  assertEquals(e.registro.rpc.map((x) => x.nombre), ["edu_resumen_vigente"]);
  assertEquals(e.registro.rpc[0].argumentos, { p_slug: "curso-de-prueba", p_hash: await sha256(zipValido) });
});

Deno.test("cargar sube las imágenes por hash, reescribe sus rutas e inserta la versión", async () => {
  const e = crearEscenario({ zip: zipValido });
  const r = await llamar(e, { ruta: RUTA, simular: false });
  assertEquals(r.status, 200);
  assertEquals([r.cuerpo.ok, r.cuerpo.code], [true, "cargado"]);
  assertEquals(r.cuerpo.version, { curso_id: "c1", version_id: "v1", numero: 1, curso_nuevo: true });

  const portada = esperado.imagenes["portada.png"];
  const diagrama = esperado.imagenes["imagenes/diagrama.png"];
  assertEquals(
    e.registro.subidas.map(({ bucket, ruta, contentType, upsert }) => ({ bucket, ruta, contentType, upsert })),
    [
      { bucket: "edu-contenido", ruta: diagrama, contentType: "image/png", upsert: false },
      { bucket: "edu-contenido", ruta: portada, contentType: "image/png", upsert: false },
    ],
  );
  const insercion = e.registro.rpc.find((x) => x.nombre === "edu_insertar_version").argumentos;
  assertEquals(insercion.p_hash, await sha256(zipValido));
  assertEquals(insercion.p_ruta, RUTA);
  assertEquals(insercion.p_cargada_por, ADMIN);
  const paquete = insercion.p_paquete;
  assertEquals(paquete.curso.portada, portada, "la portada queda como su ruta en edu-contenido");
  const variables = paquete.bloques[0].pasos[0];
  assert(variables.contenido_md.includes(`![Diagrama](${diagrama})`), "la imagen del tema apunta a su hash");
  assert(!variables.contenido_md.includes("imagenes/diagrama.png"));
  // Todo lo demás es el paquete normalizado tal cual.
  const sinImagenes = structuredClone(paquete);
  sinImagenes.curso.portada = "portada.png";
  sinImagenes.bloques[0].pasos[0].contenido_md = esperado.bloques[0].pasos[0].contenido_md;
  assertEquals(sinImagenes, esperado);
});

Deno.test("una imagen que ya existe en edu-contenido no es un error", async () => {
  const e = crearEscenario({
    zip: zipValido,
    subida: () => ({ data: null, error: { statusCode: "409", message: "The resource already exists" } }),
  });
  const r = await llamar(e, { ruta: RUTA, simular: false });
  assertEquals([r.status, r.cuerpo.code], [200, "cargado"]);
});

Deno.test("un paquete con errores devuelve el reporte y no carga aunque simular sea false", async () => {
  const zip = await comprimir(conCambio("01-introduccion/suma-de-variables/tests.yaml", "visible: false", "visible: true"));
  const e = crearEscenario({ zip });
  const r = await llamar(e, { ruta: RUTA, simular: false });
  assertEquals([r.status, r.cuerpo.ok, r.cuerpo.code], [200, false, "paquete_invalido"]);
  assertEquals(codigos(r.cuerpo.errores), ["tests_visibilidad"]);
  assertEquals(e.registro.subidas, []);
  assertEquals(e.registro.rpc.filter((x) => x.nombre === "edu_insertar_version"), []);
});

Deno.test("un .zip ya cargado es paquete_repetido", async () => {
  const e = crearEscenario({ zip: zipValido, resumen: { ...RESUMEN_NUEVO, hash_repetido: true } });
  const r = await llamar(e, { ruta: RUTA, simular: false });
  assertEquals([r.cuerpo.ok, r.cuerpo.code], [false, "paquete_invalido"]);
  assertEquals(codigos(r.cuerpo.errores), ["paquete_repetido"]);
  assertEquals(e.registro.subidas, []);
});

Deno.test("compara con la vigente: claves eliminadas con sus alumnos y cambios de tipo", async () => {
  const resumen = {
    hash_repetido: false,
    version_vigente: { numero: 3, version: "0.9.0" },
    pasos: [
      { clave: "variables", tipo: "ejercicio", alumnos: 4 },
      { clave: "suma-de-variables", tipo: "ejercicio", alumnos: 7 },
      { clave: "listas", tipo: "teoria", alumnos: 3 },
      { clave: "tuplas", tipo: "teoria", alumnos: 0 },
    ],
  };
  const e = crearEscenario({ zip: zipValido, resumen });
  const r = await llamar(e, { ruta: RUTA, simular: true });
  assertEquals([r.cuerpo.ok, r.cuerpo.code], [true, "valido"], "las diferencias solo advierten");
  assertEquals(r.cuerpo.version_vigente, { numero: 3, version: "0.9.0" });
  assertEquals(r.cuerpo.advertencias.map(({ codigo, ruta }) => [codigo, ruta]), [
    ["tipo_cambiado", "variables"],
    ["clave_eliminada", "listas"],
    ["clave_eliminada", "tuplas"],
  ]);
  assertMatch(r.cuerpo.advertencias[1].mensaje, /3 alumnos/);
  assertMatch(r.cuerpo.advertencias[2].mensaje, /nadie/);
  assertEquals(r.cuerpo.pasos_nuevos, ["resumen-introduccion", "saludo", "resumen-funciones"],
    "los pasos del paquete que la vigente no tiene, en el orden del paquete");
});

Deno.test("un .zip de más de 20 MB es paquete_grande", async () => {
  const e = crearEscenario({ descarga: () => ({ data: new Blob([new Uint8Array(20 * 1024 * 1024 + 1)]), error: null }) });
  const r = await llamar(e, { ruta: RUTA, simular: true });
  assertEquals([r.status, r.cuerpo.code], [200, "paquete_invalido"]);
  assertEquals(codigos(r.cuerpo.errores), ["paquete_grande"]);
});

Deno.test("un .zip roto o con rutas que salen de la carpeta es zip_invalido", async () => {
  for (const zip of [
    new TextEncoder().encode("esto no es un zip"),
    await comprimir(new Map([["../fuera.txt", new Uint8Array(1)]]), ""),
  ]) {
    const r = await llamar(crearEscenario({ zip }), { ruta: RUTA, simular: true });
    assertEquals([r.status, r.cuerpo.code], [200, "paquete_invalido"]);
    assertEquals(codigos(r.cuerpo.errores), ["zip_invalido"]);
  }
});

Deno.test("acepta el curso en la raíz del .zip o en una sola carpeta, e ignora __MACOSX", async () => {
  const conBasura = new Map([...valido].map(([r, d]) => ["curso-de-prueba/" + r, d]));
  conBasura.set("__MACOSX/curso-de-prueba/._curso.yaml", new Uint8Array(4));
  for (const zip of [await comprimir(valido, ""), await comprimir(conBasura, "")]) {
    const r = await llamar(crearEscenario({ zip }), { ruta: RUTA, simular: true });
    assertEquals([r.cuerpo.code, r.cuerpo.advertencias], ["valido", []]);
  }
});

Deno.test("una imagen en un formato que edu-contenido no acepta es imagen_formato", async () => {
  const archivos = conCambio("01-introduccion/variables.md", "imagenes/diagrama.png", "imagenes/diagrama.svg");
  archivos.set("imagenes/diagrama.svg", new TextEncoder().encode("<svg/>"));
  archivos.delete("imagenes/diagrama.png");
  const r = await llamar(crearEscenario({ zip: await comprimir(archivos) }), { ruta: RUTA, simular: true });
  assertEquals(codigos(r.cuerpo.errores), ["imagen_formato"]);
});

Deno.test("si el .zip no está en edu-paquetes es 404", async () => {
  const e = crearEscenario({ descarga: () => ({ data: null, error: { statusCode: "404", message: "Object not found" } }) });
  const r = await llamar(e, { ruta: RUTA, simular: true });
  assertEquals([r.status, r.cuerpo.code], [404, "paquete_no_encontrado"]);
});

Deno.test("si otra carga del mismo .zip gana la carrera, la inserción es 409", async () => {
  const e = crearEscenario({
    zip: zipValido,
    insercion: () => ({ data: null, error: { code: "23505", message: "paquete_repetido" } }),
  });
  const r = await llamar(e, { ruta: RUTA, simular: false });
  assertEquals([r.status, r.cuerpo.code], [409, "paquete_repetido"]);
});

Deno.test("deja un solo log JSON por petición, sin datos del paquete", async () => {
  const e = crearEscenario({ zip: zipValido });
  await llamar(e, { ruta: RUTA, simular: true });
  assertEquals(e.registro.logs.length, 1);
  const evento = JSON.parse(e.registro.logs[0]);
  assertEquals([evento.event, evento.code, evento.status], ["edu_cargar_curso", "valido", 200]);
  assert(!e.registro.logs[0].includes("curso-de-prueba"));
});

// Un .zip que declara 10 bytes y descomprime muchos más: el tope cuenta los
// bytes reales mientras descomprime, no lo que dice el encabezado.
async function zipMentiroso(bytesReales) {
  const zip = new Uint8Array(await comprimir(new Map([["curso.yaml", new Uint8Array(bytesReales)]]), ""));
  const vista = new DataView(zip.buffer);
  for (let i = 0; i + 4 <= zip.length; i++) {
    const firma = vista.getUint32(i, true);
    if (firma === 0x04034b50) vista.setUint32(i + 22, 10, true); // encabezado local
    if (firma === 0x02014b50) vista.setUint32(i + 24, 10, true); // directorio central
  }
  return zip;
}

Deno.test("un .zip que miente sobre su tamaño se corta al pasar el tope real", async () => {
  const { abrirZip, ZipInvalido } = await import("../../supabase/functions/edu-cargar-curso/carga.mjs");
  const zip = await zipMentiroso(200_000);
  let error;
  try {
    await abrirZip(zip, zipjs, { limiteDescomprimido: 50_000 });
  } catch (e) {
    error = e;
  }
  assert(error instanceof ZipInvalido, String(error));
});

Deno.test("el tope descomprimido es de 50 MB", async () => {
  const { LIMITE_DESCOMPRIMIDO } = await import("../../supabase/functions/edu-cargar-curso/carga.mjs");
  assertEquals(LIMITE_DESCOMPRIMIDO, 50 * 1024 * 1024);
});

Deno.test("dos entradas que quedan con la misma ruta son zip_invalido", async () => {
  const archivos = new Map([...valido].map(([r, d]) => ["curso-de-prueba/" + r, d]));
  archivos.set("./curso-de-prueba/curso.yaml", new TextEncoder().encode("formato: 1\n"));
  const r = await llamar(crearEscenario({ zip: await comprimir(archivos, "") }), { ruta: RUTA, simular: true });
  assertEquals(codigos(r.cuerpo.errores), ["zip_invalido"]);
});

Deno.test("un .zip que miente sobre 200 MB de ceros se rechaza sin inflarlos en memoria", async () => {
  const { abrirZip, ZipInvalido } = await import("../../supabase/functions/edu-cargar-curso/carga.mjs");
  const zip = await zipMentiroso(200 * 1024 * 1024);
  const antes = Deno.memoryUsage().external;
  let error;
  try {
    await abrirZip(zip, zipjs);
  } catch (e) {
    error = e;
  }
  const crecio = (Deno.memoryUsage().external - antes) / 1024 / 1024;
  assert(error instanceof ZipInvalido, String(error));
  assert(crecio < 64, `la memoria creció ${Math.round(crecio)} MB`);
});
