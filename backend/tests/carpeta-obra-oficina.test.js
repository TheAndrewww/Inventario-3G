import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import express from 'express';
import sharp from 'sharp';
import PDFKit from 'pdfkit';
import { randomBytes, createHmac } from 'node:crypto';
import { carpetaDeObra, paginaDeArchivo } from '../src/services/carpetaObraOficina.service.js';
import { oficinaPlanta } from '../src/oficina.js';

// 23-dic-2026 · Las producciones y órdenes de salida de una obra, en miniatura, para Diseño e ingeniería de Dirección.
const carpeta = (archivos, status = 200) => async (req, res) => res.status(status).json(status === 200
  ? { success: true, data: { archivos } } : { success: false });
const a = (id, nombre, categoria, mimeType = 'application/pdf', modificado = '2026-12-20') => ({ id, nombre, categoria, mimeType, modificado });

test('Solo producciones (manufactura, herrería) y órdenes de salida, en ese orden y lo más nuevo primero', async () => {
  const r = await carpetaDeObra({ id: 5 }, carpeta([
    a('t1', 'TICKET PED-1.pdf', 'ticket'), a('h1', 'ORDEN HERRERIA.pdf', 'herreria'), a('m1', 'ORDEN MEMBRANA.pdf', 'manufactura', 'application/pdf', '2026-12-01'),
    a('m2', 'ORDEN MEMBRANA 2.pdf', 'manufactura'), a('x', 'plano.dwg', 'manufactura', 'application/acad'), a('v', 'COTIZACION.pdf', 'ventas'),
  ]));
  assert.deepEqual(r.archivos.map((x) => x.id), ['m2', 'm1', 'h1', 't1']);
  assert.equal((await carpetaDeObra({ id: 6 }, carpeta([], 404))).status, 404);
});

test('La miniatura sale como JPEG, solo de un archivo de esa misma obra', async () => {
  const bytes = await new Promise((ok) => {
    const d = new PDFKit({ size: [792, 612] }), partes = [];
    d.on('data', (c) => partes.push(c)).on('end', () => ok(Buffer.concat(partes)));
    d.text('Hoja 1'); d.addPage(); d.text('Hoja 2'); d.end();
  });
  const png = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#c00' } }).png().toBuffer();
  const leidos = [];
  const s = {
    carpeta: carpeta([a('p1', 'ORDEN.pdf', 'manufactura'), a('f1', 'FOTO.png', 'ticket', 'image/png')]),
    archivo: async (id) => { leidos.push(id); return { datos: id === 'p1' ? bytes : png }; },
  };
  const m = await paginaDeArchivo({ id: 9, archivo: 'p1', modo: 'miniatura', pagina: 1 }, s);
  assert.equal(m.paginas, 2);
  const meta = await sharp(m.datos).metadata();
  assert.deepEqual([meta.format, meta.width], ['jpeg', 360]);
  const v = await paginaDeArchivo({ id: 9, archivo: 'p1', modo: 'vista', pagina: 2 }, s);
  assert.equal((await sharp(v.datos).metadata()).width, 1800);
  assert.equal(await paginaDeArchivo({ id: 9, archivo: 'p1', modo: 'vista', pagina: 3 }, s), null);
  const f = await paginaDeArchivo({ id: 9, archivo: 'f1', modo: 'miniatura', pagina: 1 }, s);
  assert.equal((await sharp(f.datos).metadata()).width, 360);
  // Un archivo que no está en la lista de la obra no se abre.
  assert.equal(await paginaDeArchivo({ id: 9, archivo: 'otro', modo: 'miniatura', pagina: 1 }, s), null);
  assert.deepEqual(leidos, ['p1', 'p1', 'p1', 'f1']);
});

test('Por el canal: solo Dirección y con datos válidos; la imagen va como JPEG con sus páginas', async (t) => {
  const env = { PANEL_OFICINA: '1', OFICINA_SUB: 'susana', OFICINA_DIRECCION_SUB: 'dir', OFICINA_CLAVE: randomBytes(32).toString('hex'),
    OFICINA_USUARIO_ID: '7', OFICINA_CORREO: 'a@example.invalid', OFICINA_DIRECCION_USUARIOS: JSON.stringify({ dir: { id: 1, correo: 'a@example.invalid' } }) };
  const vistos = [];
  const app = express();
  app.post('/', ...oficinaPlanta(env, {
    usuario: (id) => ({ id, rol: id === 1 ? 'administrador' : 'compras', nombre: 'N', email: 'a@example.invalid' }),
    carpetaObra: async (d) => { vistos.push(d); return { archivos: [] }; },
    paginaObra: async (d) => { vistos.push(d); return d.archivo === 'no' ? null : { datos: Buffer.from([0xff, 0xd8, 0xff]), paginas: 3 }; },
  }));
  const srv = app.listen(0, '127.0.0.1'); t.after(() => srv.close()); await once(srv, 'listening');
  const post = async (sub, accion, datos) => {
    const body = JSON.stringify({ accion, datos, destino: 'PLANTA', sub, ts: Date.now(), nonce: randomBytes(16).toString('hex') });
    return fetch('http://127.0.0.1:' + srv.address().port, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'X-Oficina-Firma': createHmac('sha256', env.OFICINA_CLAVE).update(body).digest('hex') } });
  };
  assert.equal((await post('susana', 'carpetaObra', { id: 3 })).status, 403);
  assert.equal((await post('susana', 'paginaObra', { id: 3, archivo: 'x', modo: 'miniatura', pagina: 1 })).status, 403);
  for (const malo of [{ id: 3, archivo: '../x', modo: 'miniatura', pagina: 1 }, { id: 3, archivo: 'x', modo: 'descarga', pagina: 1 }, { id: 3, archivo: 'x', modo: 'miniatura', pagina: 2 }, { id: 0, archivo: 'x', modo: 'vista', pagina: 1 }])
    assert.equal((await post('dir', 'paginaObra', malo)).status, 400);
  assert.equal((await post('dir', 'carpetaObra', { id: 'x' })).status, 400);
  assert.deepEqual(vistos, []);
  assert.deepEqual(await (await post('dir', 'carpetaObra', { id: 3 })).json(), { archivos: [] });
  const r = await post('dir', 'paginaObra', { id: 3, archivo: 'b2_1-abc.pdf', modo: 'vista', pagina: 2 });
  assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('x-oficina-paginas')], [200, 'image/jpeg', '3']);
  assert.equal((await post('dir', 'paginaObra', { id: 3, archivo: 'no', modo: 'miniatura', pagina: 1 })).status, 404);
  void Readable;
});
