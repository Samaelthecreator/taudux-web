// Piezas puras de la carga de un curso (especificación §6.6 y §7.1) que no
// son el lector del paquete: abrir el .zip, comparar con la versión vigente y
// dejar las imágenes apuntando a su ruta en edu-contenido. index.ts las une.

import { normalizarRuta, PATRON_IMAGEN } from "./paquete.mjs";

export const LIMITE_PAQUETE = 20 * 1024 * 1024;
// Un .zip de 20 MB puede inflarse mucho: estos topes cortan una bomba antes
// de llenar la memoria de la Edge Function. Descomprimir usa unas tres veces
// lo descomprimido (medido en Deno), y el límite de la plataforma ronda 256 MB.
export const LIMITE_DESCOMPRIMIDO = 50 * 1024 * 1024;
export const MAXIMO_ENTRADAS = 5000;
// Deflate infla hasta ~1000 veces: zip.js le pasa al descompresor trozos de
// este tamaño, así que cada paso produce como mucho ~16 MB aunque el .zip
// mienta sobre sus tamaños (con el trozo de 512 KB por omisión, un archivo de
// ceros inflaba ~500 MB antes de que zip.js lo rechazara).
const TROZO = 16 * 1024;

// Lo que acepta el bucket edu-contenido (0056). Sin SVG.
export const TIPOS_DE_IMAGEN = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export class ZipInvalido extends Error {}

const extension = (ruta) => {
  const nombre = ruta.split("/").pop();
  const punto = nombre.lastIndexOf(".");
  return punto > 0 ? nombre.slice(punto).toLowerCase() : "";
};

/**
 * Descomprime el .zip en un Map { ruta: Uint8Array }, sin carpetas ni la
 * basura de macOS. Lanza ZipInvalido si no se puede leer, si una ruta sale de
 * la raíz o se repite, o si pasa los topes. El tope de tamaño cuenta los bytes
 * REALES mientras descomprime: el tamaño que declara el encabezado puede mentir.
 */
export async function abrirZip(bytes, zipjs, { limiteDescomprimido = LIMITE_DESCOMPRIMIDO } = {}) {
  let lector;
  let entradas;
  // Va en configure(): como opción del ZipReader, zip.js 2.25.1 ignora chunkSize.
  zipjs.configure({ useWebWorkers: false, chunkSize: TROZO });
  try {
    lector = new zipjs.ZipReader(new zipjs.Uint8ArrayReader(bytes));
    entradas = await lector.getEntries();
  } catch {
    throw new ZipInvalido("El archivo no es un .zip válido");
  }
  const excedido = () => new ZipInvalido(`Descomprimido pesa más de ${limiteDescomprimido / 1024 / 1024} MB`);
  try {
    if (entradas.length > MAXIMO_ENTRADAS) throw new ZipInvalido(`El .zip tiene más de ${MAXIMO_ENTRADAS} archivos`);
    let total = 0;
    const archivos = new Map();
    for (const entrada of entradas) {
      if (entrada.directory) continue;
      const nombre = entrada.filename.replaceAll("\\", "/");
      if (nombre.startsWith("__MACOSX/")) continue;
      const ruta = normalizarRuta(nombre);
      if (ruta === null || ruta === "" || ruta !== nombre.replace(/^\.\//, "")) {
        throw new ZipInvalido(`Ruta no permitida en el .zip: ${nombre}`);
      }
      if (archivos.has(ruta)) throw new ZipInvalido(`Ruta repetida en el .zip: ${ruta}`);
      if (total + entrada.uncompressedSize > limiteDescomprimido) throw excedido();

      const partes = [];
      let largo = 0;
      let sobrepasado = false;
      const destino = new WritableStream({
        write(parte) {
          largo += parte.byteLength;
          if (total + largo > limiteDescomprimido) {
            sobrepasado = true;
            throw excedido();
          }
          partes.push(parte);
        },
      });
      try {
        await entrada.getData(destino);
      } catch {
        throw sobrepasado ? excedido() : new ZipInvalido(`No se pudo descomprimir ${nombre}`);
      }
      total += largo;
      const datos = new Uint8Array(largo);
      let desplazamiento = 0;
      for (const parte of partes) {
        datos.set(parte, desplazamiento);
        desplazamiento += parte.byteLength;
      }
      archivos.set(ruta, datos);
    }
    return archivos;
  } finally {
    await lector.close().catch(() => {});
  }
}

/**
 * El curso puede venir en la raíz del .zip o dentro de una sola carpeta (como
 * lo arma `validar_curso.py --paquete`: <slug>/...). Devuelve los archivos
 * relativos a la carpeta del curso.
 */
export function quitarCarpetaRaiz(archivos) {
  if (archivos.has("curso.yaml")) return archivos;
  const primeras = new Set([...archivos.keys()].map((ruta) => ruta.split("/")[0]));
  const [carpeta] = primeras;
  if (primeras.size !== 1 || !archivos.has(`${carpeta}/curso.yaml`)) return archivos;
  const prefijo = carpeta + "/";
  return new Map([...archivos].map(([ruta, datos]) => [ruta.slice(prefijo.length), datos]));
}

/** Errores de imágenes que edu-contenido no aceptaría (SVG, BMP…). */
export function revisarFormatosDeImagen(imagenes) {
  return Object.keys(imagenes)
    .filter((ruta) => !(extension(ruta) in TIPOS_DE_IMAGEN))
    .map((ruta) => ({
      codigo: "imagen_formato",
      ruta,
      mensaje: `La imagen ${ruta} no es PNG, JPEG, WebP ni GIF`,
    }));
}

/**
 * Advertencias de §6.6 contra la versión vigente: pasos que cambian de tipo y
 * claves que desaparecen, con cuántos alumnos tienen progreso en ellas.
 */
export function compararConVigente(paquete, resumen) {
  const nuevos = new Map();
  for (const bloque of paquete.bloques) for (const paso of bloque.pasos) nuevos.set(paso.clave, paso.tipo);
  const advertencias = [];
  for (const paso of resumen.pasos) {
    const tipo = nuevos.get(paso.clave);
    if (tipo !== undefined && tipo !== paso.tipo) {
      advertencias.push({
        codigo: "tipo_cambiado",
        ruta: paso.clave,
        mensaje: `El paso ${paso.clave} era ${paso.tipo} y ahora es ${tipo}`,
      });
    }
  }
  for (const paso of resumen.pasos) {
    if (nuevos.has(paso.clave)) continue;
    const quienes = paso.alumnos === 0
      ? "nadie tiene progreso en él"
      : `${paso.alumnos} ${paso.alumnos === 1 ? "alumno tiene" : "alumnos tienen"} progreso en él y lo pierden`;
    advertencias.push({
      codigo: "clave_eliminada",
      ruta: paso.clave,
      mensaje: `El paso ${paso.clave} ya no está en esta versión: ${quienes}`,
    });
  }
  return advertencias;
}

/**
 * Las claves del paquete que la versión vigente no tiene, en el orden del
 * paquete. Sin vigente son todas. Las muestra el paso «Comparar» de la carga;
 * los pasos cuyo contenido cambió se detectan en F4 (hace falta un hash por paso).
 */
export function pasosNuevos(paquete, resumen) {
  const vigentes = new Set(resumen.pasos.map((paso) => paso.clave));
  return paquete.bloques.flatMap((b) => b.pasos).map((p) => p.clave).filter((clave) => !vigentes.has(clave));
}

function reescribirMarkdown(markdown, imagenes) {
  if (!markdown) return markdown;
  return markdown.replace(PATRON_IMAGEN, (coincidencia, ruta) => {
    if (!(ruta in imagenes)) return coincidencia;
    const inicio = coincidencia.indexOf(ruta, coincidencia.indexOf("]("));
    return coincidencia.slice(0, inicio) + imagenes[ruta] + coincidencia.slice(inicio + ruta.length);
  });
}

/**
 * El paquete que se inserta: la portada y cada imagen del Markdown apuntan a
 * su ruta en edu-contenido (sha256/<hex>.<ext>), relativa al bucket.
 */
export function aplicarImagenes(paquete) {
  const { imagenes } = paquete;
  const copia = structuredClone(paquete);
  if (copia.curso.portada !== null && String(copia.curso.portada) in imagenes) {
    copia.curso.portada = imagenes[String(copia.curso.portada)];
  }
  for (const bloque of copia.bloques) {
    for (const paso of bloque.pasos) {
      paso.contenido_md = reescribirMarkdown(paso.contenido_md, imagenes);
      if (paso.solucion) paso.solucion.explicacion_md = reescribirMarkdown(paso.solucion.explicacion_md, imagenes);
    }
  }
  return copia;
}

/** Las imágenes a subir: [{ origen (ruta en el paquete), destino, tipo }], sin repetir destino. */
export function imagenesASubir(imagenes) {
  const porDestino = new Map();
  for (const [origen, destino] of Object.entries(imagenes)) {
    if (!porDestino.has(destino)) {
      porDestino.set(destino, { origen: normalizarRuta(origen), destino, tipo: TIPOS_DE_IMAGEN[extension(destino)] });
    }
  }
  return [...porDestino.values()].sort((a, b) => (a.origen < b.origen ? -1 : 1));
}

export function resumenDelPaquete(paquete) {
  const pasos = paquete.bloques.flatMap((b) => b.pasos);
  return {
    slug: paquete.curso.slug,
    bloques: paquete.bloques.length,
    pasos: pasos.length,
    ejercicios: pasos.filter((p) => p.tipo === "ejercicio").length,
    tests: pasos.reduce((n, p) => n + p.tests.length, 0),
    imagenes: new Set(Object.values(paquete.imagenes)).size,
  };
}
