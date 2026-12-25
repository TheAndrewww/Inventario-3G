/**
 * 23-dic-2026 (el dueño) · En el panel de Dirección, Diseño e ingeniería › un proyecto: abajo salen en MINIATURA las
 * producciones subidas (manufactura, herrería) y las órdenes de salida (tickets) de esa obra.
 *
 * Es la misma carpeta que ve almacén/calidad al tocar el proyecto en el tablero (obtenerCarpetaProduccion: Drive o B2,
 * sin pedido, importes ni formatos de cierre). Solo se sirve un archivo que esté en ESA lista de ESA obra, como imagen
 * JPEG (el panel no carga nada de fuera). No se guarda nada en disco.
 */
import sharp from 'sharp';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import { obtenerCarpetaProduccion } from '../controllers/produccion.controller.js';
import { obtenerArchivoProduccion } from './driveProduccion.service.js';
import { abrirArchivoB2, leerIdB2, produccionB2Encendida } from './produccionB2.service.js';
import { MS_MEMORIA_COPIA } from './copiaDrive.service.js';

const CATEGORIAS = ['manufactura', 'herreria', 'ticket'];
const MAX_BYTES = 30 * 1024 * 1024;

/** Llama al controlador de la carpeta (solo usa status y json) sin pasar por HTTP. */
function llamar(controlador, req) {
  return new Promise((resolve, reject) => {
    let status = 200;
    const res = { status(n) { status = n; return this; }, json(body) { resolve({ status, body }); return this; } };
    Promise.resolve(controlador(req, res)).catch(reject);
  });
}

const lista = new Map(); // id → { hasta, archivos }

/** Los archivos de producción y los tickets de una obra de Planta. */
export async function carpetaDeObra({ id }, controlador = obtenerCarpetaProduccion) {
  const r = await llamar(controlador, { params: { id: String(id) }, query: {} });
  if (r.status === 404) return { error: 'No encontré ese proyecto en Planta.', status: 404 };
  if (r.status >= 400 || !r.body?.success) return { error: 'No se pudo leer la carpeta de producción.', status: 502 };
  const archivos = (r.body.data?.archivos || [])
    .filter((a) => CATEGORIAS.includes(a.categoria) && /^(application\/pdf|image\/(jpeg|png|webp))$/.test(a.mimeType || ''))
    .map((a) => ({ id: String(a.id), nombre: a.nombre, categoria: a.categoria, mimeType: a.mimeType, modificado: a.modificado || a.creado || null }))
    .sort((a, b) => CATEGORIAS.indexOf(a.categoria) - CATEGORIAS.indexOf(b.categoria) || String(b.modificado).localeCompare(String(a.modificado)));
  // 23-dic-2026 · Una lista que salió de la copia de Drive (COPIA_DRIVE) dice de cuándo es. Esa, o una incompleta, solo 30 s.
  const { copiaDel, avisoDrive } = r.body.data || {};
  lista.set(Number(id), { hasta: Date.now() + (copiaDel || avisoDrive ? MS_MEMORIA_COPIA : 10 * 60000), archivos });
  if (lista.size > 200) lista.delete(lista.keys().next().value);
  return { archivos, mensaje: r.body.data?.mensaje || r.body.data?.aviso || avisoDrive || null, ...(copiaDel ? { copiaDel } : {}) };
}

/** Lee el archivo completo con las mismas reglas que el tablero (B2 en obras de 2027 con la bandera; si no, Drive). */
async function bytesDe(archivoId) {
  const archivo = leerIdB2(archivoId) && produccionB2Encendida() ? await abrirArchivoB2(archivoId) : await obtenerArchivoProduccion(archivoId);
  if (!archivo) return null;
  const partes = [];
  let n = 0;
  for await (const c of archivo.stream) {
    n += c.length;
    if (n > MAX_BYTES) { archivo.stream.destroy?.(); throw new Error('El archivo es demasiado grande para la miniatura.'); }
    partes.push(Buffer.from(c));
  }
  return { datos: Buffer.concat(partes), tipo: archivo.mimeType };
}

let motor;
/** Una página del archivo como JPEG: miniatura (chica) o vista (para verla en grande). */
export async function paginaDeArchivo({ id, archivo, modo = 'miniatura', pagina = 1 }, s = {}) {
  let l = lista.get(Number(id));
  if (!l || l.hasta < Date.now()) { await carpetaDeObra({ id }, s.carpeta); l = lista.get(Number(id)); }
  const a = l?.archivos.find((x) => x.id === String(archivo));
  if (!a) return null;
  const leido = await (s.archivo || bytesDe)(a.id);
  if (!leido) return null;
  const mini = modo === 'miniatura';
  if (a.mimeType !== 'application/pdf') {
    if (pagina !== 1) return null;
    const lado = mini ? 360 : 1800;
    const datos = await sharp(leido.datos, { limitInputPixels: 60e6 }).rotate().resize(lado, lado, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: mini ? 78 : 90 }).toBuffer();
    return { datos, paginas: 1 };
  }
  return paginaPdf(leido.datos, { pagina, ancho: mini ? 360 : 1800, calidad: mini ? 78 : 90 });
}

/** Una página de un PDF como JPEG de `ancho` px (`alto`: recorta desde arriba). null si no existe esa página. */
export async function paginaPdf(bytes, { pagina = 1, ancho = 360, calidad = 80, alto = null } = {}) {
  motor ??= PDFiumLibrary.init().catch((e) => { motor = null; throw e; });
  // Copia propia: un Buffer chico puede venir del «pool» de Node (con desfase) y PDFium lo leería vacío.
  const doc = await (await motor).loadDocument(new Uint8Array(bytes));
  try {
    const paginas = doc.getPageCount();
    if (pagina > paginas) return null;
    const p = doc.getPage(pagina - 1);
    const { originalWidth: width } = p.getOriginalSize();
    const { data } = await p.render({
      scale: Math.min(6, ancho / Math.max(1, width)),
      render: ({ data, width: w, height: h }) => {
        let img = sharp(data, { raw: { width: w, height: h, channels: 4 } });
        if (alto && h > alto) img = sharp(data, { raw: { width: w, height: h, channels: 4 } }).extract({ left: 0, top: 0, width: w, height: alto });
        return img.flatten({ background: '#ffffff' }).jpeg({ quality: calidad }).toBuffer();
      },
    });
    return { datos: Buffer.from(data), paginas };
  } finally {
    doc.destroy();
  }
}
