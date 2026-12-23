import { createHash } from 'node:crypto';
import { Op } from 'sequelize';
import sharp from 'sharp';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import { OrdenCompra, Proveedor, Usuario, DetalleOrdenCompra, Articulo, Categoria } from './models/index.js';
import { generarPDFOrdenCompra } from './utils/ordenCompraPDF.js';

// Solo se lee el material de Planta. Nunca se resuelve una URL enviada por Oficina.
// Una foto ausente o dañada no debe impedir imprimir cantidades y descripciones.
async function imagen(url, signal) {
  try {
    const u = new URL(url);
    const [, cuenta, tipo, accion, ...ruta] = u.pathname.split('/');
    if (u.origin !== 'https://res.cloudinary.com' || u.username || u.password ||
        !['dd93jrilg', process.env.CLOUDINARY_CLOUD_NAME].includes(cuenta) ||
        tipo !== 'image' || accion !== 'upload' || !ruta.length) return null;
    const r = await fetch(u, { signal, redirect: 'error' });
    const max = 4 * 1024 * 1024;
    if (!r.ok || !/^image\/(jpeg|png|webp)$/i.test(r.headers.get('content-type')) ||
        Number(r.headers.get('content-length')) > max) {
      await r.body?.cancel();
      return null;
    }
    const partes = [];
    let n = 0;
    for await (const parte of r.body) {
      n += parte.length;
      if (n > max) return null;
      partes.push(parte);
    }
    const lado = /logo_completo_web|iso_black_1/.test(u.pathname) ? 620 : 160;
    return await sharp(Buffer.concat(partes), { limitInputPixels: 24e6 }).rotate()
      .resize(lado, lado, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } catch {
    return null;
  }
}

async function preparar(orden) {
  const limite = AbortSignal.timeout(6000);
  const fotos = new Map();
  const urls = [...new Set(orden.detalles.map(d => d.articulo?.imagen_url).filter(Boolean))];
  // Los logotipos los pide el generador. Las fotos se preparan con concurrencia limitada.
  async function siguiente() {
    while (urls.length && !limite.aborted) {
      const url = urls.shift();
      fotos.set(url, await imagen(url, limite));
    }
  }
  const carga = Promise.all(Array.from({ length: Math.min(3, urls.length) }, siguiente));
  const cargar = async (url, logo = false) => {
    if (logo) return imagen(url, limite);
    await carga;
    return fotos.get(url);
  };
  return generarPDFOrdenCompra(orden, { cargar });
}

// Se comprueban permisos y estado en cada petición, incluso cuando se reutiliza
// el PDF para ver o imprimir las demás páginas. No se guarda nada en disco.
const recientes = new Map();
async function pdfDe(orden, huella) {
  if (recientes.has(huella)) return recientes.get(huella);
  const tarea = preparar(orden);
  if (recientes.size >= 6) recientes.delete(recientes.keys().next().value);
  recientes.set(huella, tarea);
  const retirar = () => {
    if (recientes.get(huella) === tarea) recientes.delete(huella);
  };
  setTimeout(retirar, 120000).unref();
  try {
    const pdf = await tarea;
    if (pdf.length > 3 * 1024 * 1024) retirar();
    return pdf;
  } catch (error) {
    retirar();
    throw error;
  }
}

// 23-dic-2026 · La ficha y la descarga deben coincidir sobre qué órdenes tienen PDF.
export const ESTADOS_PDF_ORDEN = ['enviada', 'parcial', 'recibida'];

let motor;
// 23-dic-2026 · La descarga completa no requiere página ni revisión de la vista previa.
/** @param {{ id: number, folio: string, modo: string, pagina?: number, version?: string }} datos */
export async function archivoOrden({ id, folio, modo, pagina, version }, visibles, modelo = OrdenCompra) {
  const orden = await modelo.findOne({
    where: { ...visibles, id, ticket_id: folio, estado: { [Op.in]: ESTADOS_PDF_ORDEN } },
    attributes: ['id', 'ticket_id', 'created_at', 'fecha_llegada_estimada'],
    include: [
      { model: Proveedor, as: 'proveedor', attributes: ['nombre'] },
      { model: Usuario, as: 'creador', attributes: ['nombre'] },
      {
        model: DetalleOrdenCompra, as: 'detalles', attributes: ['id', 'articulo_id', 'cantidad_solicitada'],
        include: [{
          model: Articulo, as: 'articulo', attributes: ['nombre', 'unidad', 'descripcion', 'imagen_url'],
          include: [{ model: Categoria, as: 'categoria', attributes: ['nombre'] }],
        }],
      },
    ],
    order: [[{ model: DetalleOrdenCompra, as: 'detalles' }, 'id', 'ASC']],
  });
  if (!orden || !orden.detalles.length) return null;
  // Un cambio de cantidades entre dos hojas no debe mezclarse en la misma impresión.
  const revision = createHash('sha256').update(JSON.stringify(orden)).digest('hex');
  if (version !== undefined && revision !== version) return { cambio: true };
  const pdf = await pdfDe(orden, revision);
  if (modo === 'descarga') return { datos: pdf };
  motor ??= PDFiumLibrary.init().catch(error => { motor = null; throw error; });
  const doc = await (await motor).loadDocument(pdf);
  try {
    const paginas = doc.getPageCount();
    if (pagina > paginas) return null;
    const mini = modo === 'miniatura';
    const { data } = await doc.getPage(pagina - 1).render({
      scale: mini ? 0.85 : 4,
      render: ({ data, width, height }) => sharp(data, { raw: { width, height, channels: 4 } })
        .jpeg({ quality: mini ? 80 : 94 }).toBuffer(),
    });
    return { paginas, datos: Buffer.from(data), revision };
  } finally {
    doc.destroy();
  }
}
