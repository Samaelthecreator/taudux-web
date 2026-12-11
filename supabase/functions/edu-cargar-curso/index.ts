// @ts-nocheck: JavaScript sin anotaciones a propósito (ver abajo); Deno revisa los tipos de un .ts en modo estricto.
// Edge Function edu-cargar-curso: valida y carga una versión de un curso
// autoprogresivo (especificación §7.1). Mismo patrón que upload-course-cover:
// sin sintaxis TypeScript ni imports jsr:/npm: estáticos, dependencias
// inyectables y un solo log JSON por petición.
//
// Pedido: POST { ruta: "cargas/<uuid>.zip", simular: boolean }. El admin ya
// subió el .zip a edu-paquetes desde el navegador.
//
//   simular: true  → descarga, valida (§6.6, sin ejecutar Python) y compara con
//                    la vigente; devuelve el reporte y no escribe nada.
//   simular: false → lo mismo y, si no hay errores, sube las imágenes a
//                    edu-contenido por hash e inserta la versión 'cargada' con
//                    edu_insertar_version. Con errores, no carga nada.
//
// Respuesta: { ok, code, message, errores, advertencias, resumen,
// version_vigente, pasos_nuevos, version? }. Un paquete con errores es 200 con ok: false y
// code "paquete_invalido": es un resultado, no una falla.
//
// Las reglas de ejecución (solucion_falla, tiempo_excedido, inicial_aprueba,
// ejecutable_salida_distinta) no están aquí: las corre el navegador del admin
// al verificar, y publicar exige que pasen (0056).
import { leerPaquete, sha256Hex } from "./paquete.mjs";
import {
  abrirZip,
  aplicarImagenes,
  compararConVigente,
  imagenesASubir,
  LIMITE_PAQUETE,
  pasosNuevos,
  quitarCarpetaRaiz,
  resumenDelPaquete,
  revisarFormatosDeImagen,
  ZipInvalido,
} from "./carga.mjs";

const BUCKET_PAQUETES = "edu-paquetes";
const BUCKET_CONTENIDO = "edu-contenido";
const MAX_BODY_BYTES = 4096;
const PATRON_RUTA = /^cargas\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.zip$/;
const PRODUCTION_ORIGINS = new Set(["https://taudux.com"]);

class ClientError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function allowedOrigin(origin) {
  if (!origin || origin === "null") return false;
  if (PRODUCTION_ORIGINS.has(origin)) return true;
  try {
    const url = new URL(origin);
    return url.origin === origin && url.protocol === "http:" && Boolean(url.port) &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

function corsHeaders(origin) {
  const result = { "Content-Type": "application/json; charset=utf-8", "Vary": "Origin" };
  if (origin) {
    result["Access-Control-Allow-Origin"] = origin;
    result["Access-Control-Allow-Headers"] = "authorization, x-client-info, apikey, content-type";
    result["Access-Control-Allow-Methods"] = "POST, OPTIONS";
  }
  return result;
}

async function readRequest(request) {
  const type = request.headers.get("content-type") || "";
  if (!/^application\/json(?:;|$)/i.test(type)) throw new ClientError(400, "invalid_request");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new ClientError(413, "payload_too_large");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ClientError(400, "invalid_request");
  }
  if (!body || typeof body.ruta !== "string" || !PATRON_RUTA.test(body.ruta) || typeof body.simular !== "boolean") {
    throw new ClientError(400, "invalid_request");
  }
  return { ruta: body.ruta, simular: body.simular };
}

function duplicate(error) {
  return Number(error?.statusCode ?? error?.status) === 409 ||
    /duplicate|already exists/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

function notFound(error) {
  return Number(error?.statusCode ?? error?.status) === 404 || /not found/i.test(`${error?.message || ""}`);
}

export function createCargarCursoHandler(overrides = {}) {
  const dependencies = {
    getEnv: (name) => globalThis.Deno?.env?.get(name),
    fetchImpl: globalThis.fetch?.bind(globalThis),
    createCallerClient: createFetchCallerClient,
    createServiceClient: createSupabaseServiceClient,
    cargarYaml: async () => (await import("@std/yaml")).parse,
    cargarZip: async () => {
      const zipjs = await import("@zip-js/zip-js");
      zipjs.configure({ useWebWorkers: false });
      return zipjs;
    },
    logger: globalThis.console,
    now: () => globalThis.performance?.now?.() ?? Date.now(),
    ...overrides,
  };

  return async function handleCargarCurso(request) {
    const started = dependencies.now();
    let responseOrigin = null;
    const finish = (status, code, payload, origin) => {
      const event = {
        event: "edu_cargar_curso",
        code,
        status,
        durationMs: Math.max(0, Math.round(dependencies.now() - started)),
      };
      dependencies.logger[status >= 400 ? "error" : "info"](JSON.stringify(event));
      return new Response(payload === null ? null : JSON.stringify(payload), {
        status,
        headers: corsHeaders(origin),
      });
    };
    const fail = (status, code, message, origin) => finish(status, code, { ok: false, code, message }, origin);

    try {
      const requestOrigin = request.headers.get("origin");
      const origin = allowedOrigin(requestOrigin) ? requestOrigin : null;
      if (!origin) return fail(403, "invalid_origin", "Origin is not allowed.", null);
      responseOrigin = origin;
      if (request.method === "OPTIONS") return finish(204, "preflight_ok", null, origin);
      if (request.method !== "POST") return fail(405, "method_not_allowed", "Only POST is allowed.", origin);

      const authorization = request.headers.get("authorization");
      if (!authorization) return fail(401, "auth_required", "Authentication is required.", origin);
      const projectUrl = dependencies.getEnv("SUPABASE_URL");
      const anonKey = dependencies.getEnv("SUPABASE_ANON_KEY");
      if (!projectUrl || !anonKey) return fail(500, "internal_error", "Upload is unavailable.", origin);

      const caller = dependencies.createCallerClient({
        projectUrl,
        anonKey,
        authorization,
        fetchImpl: dependencies.fetchImpl,
      });
      const { data: userData, error: userError } = await caller.auth.getUser();
      const userId = userData?.user?.id;
      if (userError || !userId) return fail(401, "auth_required", "Authentication is required.", origin);
      const { data: isAdmin, error: adminError } = await caller.rpc("es_admin");
      if (adminError) return fail(500, "internal_error", "Upload is unavailable.", origin);
      if (isAdmin !== true) return fail(403, "forbidden", "Administrator access is required.", origin);

      let pedido;
      try {
        pedido = await readRequest(request);
      } catch (error) {
        const known = error instanceof ClientError ? error : new ClientError(400, "invalid_request");
        return fail(known.status, known.code, "Invalid request.", origin);
      }

      const serviceRole = dependencies.getEnv("SUPABASE_SERVICE_ROLE_KEY");
      if (!serviceRole) return fail(500, "internal_error", "Upload is unavailable.", origin);
      const service = await dependencies.createServiceClient({ projectUrl, serviceRole });

      const descarga = await service.storage.from(BUCKET_PAQUETES).download(pedido.ruta);
      if (descarga.error || !descarga.data) {
        return notFound(descarga.error)
          ? fail(404, "paquete_no_encontrado", "El .zip no está en edu-paquetes.", origin)
          : fail(502, "descarga_fallida", "No se pudo descargar el .zip.", origin);
      }

      const reporte = (errores, advertencias = [], extra = {}) => {
        const valido = errores.length === 0;
        const code = valido ? "valido" : "paquete_invalido";
        return finish(200, code, {
          ok: valido,
          code,
          message: valido ? "El paquete es válido." : "El paquete tiene errores y no se puede cargar.",
          errores,
          advertencias,
          resumen: null,
          version_vigente: null,
          ...extra,
        }, origin);
      };

      if (descarga.data.size > LIMITE_PAQUETE) {
        return reporte([{
          codigo: "paquete_grande",
          ruta: pedido.ruta,
          mensaje: `El .zip pesa ${descarga.data.size} bytes; el máximo es 20 MB`,
        }]);
      }
      const bytes = new Uint8Array(await descarga.data.arrayBuffer());
      const hash = await sha256Hex(bytes);

      let archivos;
      try {
        archivos = quitarCarpetaRaiz(await abrirZip(bytes, await dependencies.cargarZip()));
      } catch (error) {
        if (!(error instanceof ZipInvalido)) throw error;
        return reporte([{ codigo: "zip_invalido", ruta: pedido.ruta, mensaje: error.message }]);
      }

      const leido = await leerPaquete(archivos, { parseYaml: await dependencies.cargarYaml() });
      if (!leido.paquete) return reporte(leido.errores, leido.advertencias);
      const paquete = leido.paquete;
      const errores = revisarFormatosDeImagen(paquete.imagenes);

      const resumenVigente = await service.rpc("edu_resumen_vigente", { p_slug: paquete.curso.slug, p_hash: hash });
      if (resumenVigente.error || !resumenVigente.data) {
        return fail(503, "comparacion_no_disponible", "No se pudo comparar con la versión vigente.", origin);
      }
      const vigente = resumenVigente.data;
      if (vigente.hash_repetido) {
        errores.push({ codigo: "paquete_repetido", ruta: pedido.ruta, mensaje: "Este .zip ya se cargó antes" });
      }
      const advertencias = [...leido.advertencias, ...compararConVigente(paquete, vigente)];
      const extra = {
        resumen: resumenDelPaquete(paquete),
        version_vigente: vigente.version_vigente ?? null,
        pasos_nuevos: pasosNuevos(paquete, vigente),
      };
      if (errores.length || pedido.simular) return reporte(errores, advertencias, extra);

      // Las imágenes van por hash: una que ya existe es la misma.
      for (const imagen of imagenesASubir(paquete.imagenes)) {
        let subida;
        try {
          subida = await service.storage.from(BUCKET_CONTENIDO).upload(imagen.destino, archivos.get(imagen.origen), {
            contentType: imagen.tipo,
            cacheControl: "31536000",
            upsert: false,
          });
        } catch {
          return fail(502, "imagenes_fallidas", "No se pudieron guardar las imágenes.", origin);
        }
        if (subida.error && !duplicate(subida.error)) {
          return fail(502, "imagenes_fallidas", "No se pudieron guardar las imágenes.", origin);
        }
      }

      const insercion = await service.rpc("edu_insertar_version", {
        p_paquete: aplicarImagenes(paquete),
        p_hash: hash,
        p_ruta: pedido.ruta,
        p_cargada_por: userId,
      });
      if (insercion.error) {
        return insercion.error.code === "23505"
          ? fail(409, "paquete_repetido", "Este .zip ya se cargó antes.", origin)
          : fail(500, "insercion_fallida", "No se pudo guardar la versión.", origin);
      }
      return finish(200, "cargado", {
        ok: true,
        code: "cargado",
        message: "Versión cargada. Revísala y verifica las soluciones antes de publicar.",
        errores: [],
        advertencias,
        ...extra,
        version: insercion.data,
      }, origin);
    } catch {
      return fail(500, "internal_error", "Upload is unavailable.", responseOrigin);
    }
  };
}

function createFetchCallerClient({ projectUrl, anonKey, authorization, fetchImpl }) {
  const headers = { apikey: anonKey, Authorization: authorization };
  return {
    auth: {
      async getUser() {
        const response = await fetchImpl(`${projectUrl}/auth/v1/user`, { headers });
        if (!response.ok) return { data: { user: null }, error: true };
        const user = await response.json();
        return { data: { user }, error: user?.id ? null : true };
      },
    },
    async rpc(name) {
      if (name !== "es_admin") return { data: null, error: true };
      const response = await fetchImpl(`${projectUrl}/rest/v1/rpc/es_admin`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: "{}",
      });
      return response.ok ? { data: await response.json(), error: null } : { data: null, error: true };
    },
  };
}

async function createSupabaseServiceClient({ projectUrl, serviceRole }) {
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(projectUrl, serviceRole, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

// Mantén activa la verificación de JWT de la plataforma al desplegar.
if (globalThis.Deno && typeof globalThis.Deno.serve === "function" && import.meta.main !== false) {
  globalThis.Deno.serve(createCargarCursoHandler());
}
