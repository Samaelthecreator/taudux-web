/*
  Acceso a Supabase de las pantallas de admin de Educación (F2.5). Es el único
  archivo de esas pantallas que toca la base, Storage o la Edge Function.

  - Lecturas directas: el admin lee todas las tablas edu_* por RLS (0055),
    incluidas las versiones sin publicar. Pistas y soluciones no tienen
    política de lectura: vienen de edu_version_privada (0056).
  - Escrituras: el .zip va directo del navegador a edu-paquetes (§7.1, por eso
    este archivo está en EXCEPCIONES_DE_STORAGE_DIRECTO de
    tests/portadas-curso.service.test.js); validar y cargar es la Edge Function
    edu-cargar-curso; verificar, publicar y retirar son RPC que exigen admin;
    visibilidad y estado del curso son un update que permite
    edu_cursos_write_admin.

  Cada función devuelve datos o lanza un Error con `code` o `message` que
  EducacionAdmin.mensajeDeError sabe traducir.

  Depende de supabase-client.js (supabaseClient).
*/
(function (raiz) {
  "use strict";

  const BUCKET_PAQUETES = "edu-paquetes";
  const FUNCION_CARGA = "edu-cargar-curso";
  const COLUMNAS_VERSION =
    "id,curso_id,numero,version_contenido,formato,estado,verificacion,notas_cambios,cargada_por,cargada_en,publicada_en,datos_curso";

  function crearServicioEducacionAdmin(cliente) {
    function revisar({ data, error }) {
      if (error) throw Object.assign(new Error(error.message || "supabase"), { code: error.code, message: error.message });
      return data;
    }

    async function contar(tabla, filtros) {
      let consulta = cliente.from(tabla).select("id", { count: "exact", head: true });
      for (const [columna, valor] of Object.entries(filtros)) consulta = consulta.eq(columna, valor);
      const { count, error } = await consulta;
      if (error) throw error;
      return count || 0;
    }

    async function nombresDe(ids) {
      const unicos = [...new Set(ids.filter(Boolean))];
      if (unicos.length === 0) return {};
      const filas = revisar(await cliente.from("perfiles").select("id,nombre,apellidos").in("id", unicos));
      return Object.fromEntries(filas.map((p) => [p.id, [p.nombre, p.apellidos].filter(Boolean).join(" ")]));
    }

    async function conteosDe(cursoId) {
      const [inscritos, grupos] = await Promise.all([
        contar("edu_inscripciones", { curso_id: cursoId, estado: "activa" }),
        contar("edu_grupos", { curso_id: cursoId, archivado: false }),
      ]);
      return { inscritos, grupos };
    }

    /** Todos los cursos con su versión vigente, inscritos activos y grupos sin archivar. */
    async function listarCursos() {
      const cursos = revisar(await cliente.from("edu_cursos")
        .select("id,slug,titulo,estado,visibilidad,version_vigente_id,actualizado_en")
        .order("titulo"));
      const vigentes = cursos.map((c) => c.version_vigente_id).filter(Boolean);
      const versiones = vigentes.length
        ? revisar(await cliente.from("edu_versiones").select("id,version_contenido,publicada_en").in("id", vigentes))
        : [];
      const porId = Object.fromEntries(versiones.map((v) => [v.id, v]));
      return Promise.all(cursos.map(async (curso) => ({
        ...curso,
        vigente: porId[curso.version_vigente_id] || null,
        ...(await conteosDe(curso.id)),
      })));
    }

    /** Un curso por slug con sus versiones (la más nueva primero) y el nombre de quien cargó cada una. */
    async function leerCurso(slug) {
      const cursos = revisar(await cliente.from("edu_cursos").select("*").eq("slug", slug).limit(1));
      if (cursos.length === 0) return null;
      const curso = cursos[0];
      const versiones = revisar(await cliente.from("edu_versiones").select(COLUMNAS_VERSION)
        .eq("curso_id", curso.id).order("numero", { ascending: false }));
      const [autores, conteos, areas] = await Promise.all([
        nombresDe(versiones.map((v) => v.cargada_por)),
        conteosDe(curso.id),
        curso.area_id
          ? cliente.from("edu_areas").select("slug,nombre").eq("id", curso.area_id).then(revisar)
          : Promise.resolve([]),
      ]);
      return {
        curso: { ...curso, ...conteos, area: areas[0] || null },
        versiones: versiones.map((v) => ({ ...v, autor: autores[v.cargada_por] || null })),
      };
    }

    async function actualizarCurso(cursoId, cambios) {
      return revisar(await cliente.from("edu_cursos").update(cambios).eq("id", cursoId).select("*"))[0];
    }

    /** Una versión con su curso y las filas que arman el paquete normalizado. */
    async function leerVersion(versionId) {
      const versiones = revisar(await cliente.from("edu_versiones").select(COLUMNAS_VERSION).eq("id", versionId).limit(1));
      if (versiones.length === 0) return null;
      const version = versiones[0];
      const [cursos, bloques, pasos, privada] = await Promise.all([
        cliente.from("edu_cursos").select("id,slug,titulo,estado,version_vigente_id").eq("id", version.curso_id).then(revisar),
        cliente.from("edu_bloques").select("id,clave,orden,titulo,descripcion").eq("version_id", versionId).then(revisar),
        cliente.from("edu_pasos").select("*, edu_tests(paso_id,orden,nombre,visible,definicion)")
          .eq("version_id", versionId).then(revisar),
        cliente.rpc("edu_version_privada", { p_version_id: versionId }).then(revisar),
      ]);
      const tests = pasos.flatMap((p) => p.edu_tests || []);
      return { version, curso: cursos[0] || null, bloques, pasos, tests, privada };
    }

    /** Sube el .zip a edu-paquetes y devuelve su ruta (cargas/<uuid>.zip). */
    async function subirPaquete(archivo, ruta) {
      const { error } = await cliente.storage.from(BUCKET_PAQUETES).upload(ruta, archivo, {
        contentType: "application/zip",
        upsert: false,
      });
      if (error) throw Object.assign(new Error("subida_fallida"), { code: "subida_fallida" });
      return ruta;
    }

    /**
     * Llama a edu-cargar-curso. Un paquete con errores es 200 (ok: false): se
     * devuelve como dato. Un fallo del servicio lanza con su `code`.
     */
    async function cargar(ruta, simular) {
      const { data, error } = await cliente.functions.invoke(FUNCION_CARGA, { body: { ruta, simular } });
      if (!error && data && typeof data === "object") return data;
      let cuerpo = null;
      try {
        cuerpo = await error?.context?.json();
      } catch {
        cuerpo = null;
      }
      const code = (cuerpo && typeof cuerpo.code === "string" && cuerpo.code) || "carga_fallida";
      throw Object.assign(new Error(code), { code });
    }

    async function guardarVerificacion(versionId, resultado) {
      return revisar(await cliente.rpc("edu_guardar_verificacion", { p_version_id: versionId, p_resultado: resultado }));
    }

    async function publicar(versionId) {
      return revisar(await cliente.rpc("edu_publicar_version", { p_version_id: versionId }));
    }

    async function retirar(versionId) {
      return revisar(await cliente.rpc("edu_retirar_version", { p_version_id: versionId }));
    }

    return Object.freeze({
      listarCursos, leerCurso, actualizarCurso, leerVersion, subirPaquete, cargar,
      guardarVerificacion, publicar, retirar,
    });
  }

  if (typeof module === "object" && module.exports) module.exports = { crearServicioEducacionAdmin };
  else raiz.crearServicioEducacionAdmin = crearServicioEducacionAdmin;
})(typeof globalThis !== "undefined" ? globalThis : this);
