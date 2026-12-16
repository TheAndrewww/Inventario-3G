import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { Op } from 'sequelize';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import { archivoOrden } from '../src/archivoOrdenOficina.js';

test('Oficina genera miniatura y páginas del mismo PDF autorizado, sin consultar URLs de terceros', async t => {
  const png = await sharp({ create: { width: 70, height: 40, channels: 3, background: '#a12434' } }).png().toBuffer();
  const peticiones = [];
  t.mock.method(globalThis, 'fetch', async url => {
    peticiones.push(String(url));
    return new Response(png, { headers: { 'content-type': 'image/png' } });
  });
  const orden = {
    id: 15, ticket_id: 'OC-151226-1030-01', creador: { nombre: 'Oficina' }, proveedor: { nombre: 'Proveedor de prueba' },
    created_at: '2026-12-16T02:00:00Z', fecha_llegada_estimada: '2026-12-19T00:00:00Z',
    detalles: Array.from({ length: 36 }, (_, i) => ({
      articulo_id: i + 1, cantidad_solicitada: i + 1,
      articulo: { nombre: 'Pieza-' + String(i + 1).padStart(2, '0'), unidad: 'kg',
        categoria: { nombre: 'Insumos' }, descripcion: 'Descripción de muestra para revisar el salto de página.',
        imagen_url: i % 2 ? 'https://res.cloudinary.com/dd93jrilg/image/upload/v1/ejemplo.png' : 'https://externo.invalid/privado' },
    })),
  };
  let visible = true;
  const ventana = { [Op.or]: [{ estado: 'enviada' }] };
  const modelo = { findOne: async ({ where }) => {
    assert.equal(where.id, orden.id);
    assert.equal(where.ticket_id, orden.ticket_id);
    assert.deepEqual(where.estado[Op.in], ['enviada', 'parcial', 'recibida']);
    assert.equal(where[Op.or], ventana[Op.or]);
    return visible ? orden : null;
  } };
  const pedir = (modo, pagina = 1) => archivoOrden({ id: 15, folio: orden.ticket_id, modo, pagina }, ventana, modelo);
  const [mini, vista] = await Promise.all([pedir('miniatura'), pedir('vista')]);
  const a = await sharp(mini.datos).metadata();
  const b = await sharp(vista.datos).metadata();
  assert.equal(a.format, 'jpeg');
  assert.equal(b.format, 'jpeg');
  assert(a.width < b.width && b.width >= 900);
  assert(mini.paginas > 1 && mini.paginas === vista.paginas);
  assert.equal(await pedir('vista', mini.paginas + 1), null);
  const fin = await pedir('vista', mini.paginas);
  assert(!fin.datos.equals(vista.datos));
  const { datos } = await pedir('descarga');
  assert.equal(datos.subarray(0, 5).toString(), '%PDF-');
  const motor = await PDFiumLibrary.init();
  const doc = await motor.loadDocument(datos);
  try {
    assert.equal(doc.getPageCount(), mini.paginas);
    const textos = [...doc.pages()].map(hoja => hoja.getText());
    assert(textos.every(texto => texto.includes(orden.ticket_id)));
    const texto = textos.join('\n');
    assert.match(texto, /Proveedor de prueba/);
    assert.match(texto, /15\/12\/2026/);
    assert.match(texto, /19\/12\/2026/);
    for (const d of orden.detalles) assert.equal(texto.split(d.articulo.nombre).length, 2);
    assert.match(texto, /36 kg/);
  } finally {
    doc.destroy();
    motor.destroy();
  }
  assert.equal(peticiones.length, 3);
  assert(peticiones.every(url => url.startsWith('https://res.cloudinary.com/dd93jrilg/image/upload/')));
  const anterior = { id: 15, folio: orden.ticket_id, modo: 'vista', pagina: 2, version: vista.revision };
  assert.match(vista.revision, /^[a-f0-9]{64}$/);
  assert.equal(mini.revision, vista.revision);
  orden.detalles[0].cantidad_solicitada++;
  assert.deepEqual(await archivoOrden(anterior, ventana, modelo), { cambio: true });
  assert.deepEqual(await archivoOrden({ ...anterior, modo: 'descarga', pagina: 1 }, ventana, modelo), { cambio: true });
  visible = false;
  assert.equal(await pedir('descarga'), null);
  assert.equal(await pedir('vista'), null);
});
