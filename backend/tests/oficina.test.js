import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { randomBytes, createHmac } from 'node:crypto';
import { Op } from 'sequelize';
import { inventarioOficina, oficinaPlanta, stockBajoOficina } from '../src/oficina.js';

test('Oficina solicita, prepara y marca lo que llegó', async (t) => {
  const env = {
    PANEL_OFICINA: '1',
    OFICINA_SUB: 'principal',
    OFICINA_CLAVE: randomBytes(32).toString('hex'),
    OFICINA_USUARIO_ID: '7',
    OFICINA_CORREO: 'test@example.invalid',
  };
  let rol = 'compras';
  const eco = (req, res) => res.json({ datos: req.body, actor: req.usuario, id: req.params.id });
  const app = express();
  app.post(
    '/',
    ...oficinaPlanta(env, {
      usuario: (id) => ({ id, rol, nombre: 'Oficina', email: id === 9 ? 'otra@example.invalid' : 'test@example.invalid' }),
      compras: () => ({}),
      inventario: () => ({ pagina: 1 }),
      solicitud: eco,
      orden: eco,
      recepciones: eco,
      recibir: eco,
      cancelarCompra: ({ id, usuario }) => (id === 404 ? { status: 409, error: 'ya llegó' } : { success: true, id, quien: usuario.nombre }),
      cerrarOrden: ({ id, usuario }) => (id === 404 ? { status: 409, error: 'ya no' } : { success: true, id, quien: usuario.nombre }),
      editarOrden: ({ id, articulos, usuario }) => (id === 404 ? { status: 409, error: 'ya no' } : { success: true, id, n: articulos.length, quien: usuario.nombre }),
      miniaturas: (ids) => ({ miniaturas: Object.fromEntries(ids.map((i) => [i, 'data:x'])) }),
      noPorAhora: ({ id, motivo, usuario }) => (id === 404 ? { status: 409, error: 'ya no' } : { ok: true, id, motivo, quien: usuario.rol }),
      verArchivoOrden: ({ id, folio, pagina }) =>
        id === 15 && folio === 'OC-15' && pagina <= 2 ? { datos: Buffer.from('orden'), paginas: 2 } : null,
    })
  );
  const srv = app.listen(0, '127.0.0.1');
  t.after(() => srv.close());
  await once(srv, 'listening');
  const post = (accion, datos = {}, sub = 'principal', revision) => {
    const body = JSON.stringify({
      accion,
      revision,
      datos,
      destino: 'PLANTA',
      sub,
      ts: Date.now(),
      nonce: randomBytes(16).toString('hex'),
    });
    return fetch('http://127.0.0.1:' + srv.address().port, {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Oficina-Firma': createHmac('sha256', env.OFICINA_CLAVE).update(body).digest('hex'),
      },
    });
  };
  const r = await (
    await post('orden', { solicitudes_ids: [1, 1], proveedor_id: 2, rol: 'administrador', estado: 'enviada' })
  ).json();
  assert.equal(r.actor.rol, 'compras');
  // 18-dic-2026 · «Ahorita no»: pide id y un porqué; el actor es siempre Compras.
  assert.deepEqual(await (await post('noPorAhora', { id: 3, motivo: '  Virgilio dijo que no  ' })).json(), { ok: true, id: 3, motivo: 'Virgilio dijo que no', quien: 'compras' });
  assert.equal((await post('noPorAhora', { id: 3, motivo: 'no' })).status, 400);
  assert.equal((await post('noPorAhora', { id: 'x', motivo: 'ahorita no' })).status, 400);
  assert.equal((await post('noPorAhora', { id: 404, motivo: 'ahorita no' })).status, 409);
  assert.deepEqual(await (await post('miniaturas', { ids: [4, '5'] })).json(), { miniaturas: { 4: 'data:x', 5: 'data:x' } });
  assert.equal((await post('miniaturas', { ids: [] })).status, 400);
  assert.equal((await post('miniaturas', { ids: Array.from({ length: 61 }, (_, i) => i + 1) })).status, 400);
  assert.equal((await post('miniaturas', { ids: ['x'] })).status, 400);
  assert.deepEqual(r.datos.solicitudes_ids, [1]);
  assert.equal(r.datos.estado, undefined);
  assert.equal((await post('solicitud', { articulo_id: 5, cantidad_solicitada: 3 })).status, 200);
  assert.equal((await post('recepciones', { id: 15 })).status, 200);
  // 18-dic-2026 · «Ya llegó»: pide la orden; el actor sale de la cuenta y no se aceptan otros campos.
  const llego = await (await post('recibir', { id: 15, fecha: '2026-12-17', articulos: [], estado: 'recibida', usuario: 1 })).json();
  assert.deepEqual(llego.datos, { id: 15, fecha: '2026-12-17', articulos: [] });
  assert.equal(llego.actor.nombre, 'Oficina');
  assert.deepEqual(await (await post('cancelarCompra', { id: 15 })).json(), { success: true, id: 15, quien: 'Oficina' });
  assert.equal((await post('cancelarCompra', { id: 404 })).status, 409);
  assert.equal((await post('cancelarCompra', { id: 'x' })).status, 400);
  assert.deepEqual(await (await post('cerrarOrden', { id: 15 })).json(), { success: true, id: 15, quien: 'Oficina' });
  assert.equal((await post('cerrarOrden', { id: 404 })).status, 409);
  assert.equal((await post('cerrarOrden', { id: 'x' })).status, 400);
  assert.equal((await (await post('recibir', { id: 15, errorAlmacen: 'si' })).json()).datos.errorAlmacen, undefined);
  assert.equal((await (await post('recibir', { id: 15, errorAlmacen: true })).json()).datos.errorAlmacen, true);
  const renglon = [{ articulo_id: 1, cantidad: 2 }];
  assert.deepEqual(await (await post('editarOrden', { id: 15, articulos: renglon })).json(), { success: true, id: 15, n: 1, quien: 'Oficina' });
  assert.equal((await post('editarOrden', { id: 404, articulos: renglon })).status, 409);
  assert.equal((await post('editarOrden', { id: 'x', articulos: renglon })).status, 400);
  assert.equal((await post('editarOrden', { id: 15, articulos: 'x' })).status, 400);
  for (const a of ['aprobar', 'recibir', 'pagar', 'cancelar', 'cambiarStock'])
    assert.notEqual((await post(a)).status, 200);
  assert.equal((await post('compras', {}, 'segunda')).status, 403);
  const ficha = { id: 15, folio: 'OC-15', modo: 'vista', pagina: 1 };
  for (const modo of ['miniatura', 'vista', 'descarga']) {
    const r = await post('verArchivoOrden', { ...ficha, modo });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), modo === 'descarga' ? 'application/octet-stream' : 'image/jpeg');
    assert.equal(r.headers.get('content-disposition'), modo === 'descarga' ? 'attachment' : 'inline');
    assert.equal(r.headers.get('x-oficina-paginas'), modo === 'descarga' ? null : '2');
    assert.match(r.headers.get('cache-control'), /no-store/);
  }
  assert.equal((await post('verArchivoOrden', ficha, 'segunda')).status, 403);
  for (const cambio of [{ id: -1 }, { folio: ['OC-15'] }, { modo: 'publicar' }, { pagina: 0 }, { pagina: 2, modo: 'miniatura' }])
    assert.equal((await post('verArchivoOrden', { ...ficha, ...cambio })).status, 400);
  for (const cambio of [{ id: 1 }, { folio: 'otra' }, { pagina: 3 }])
    assert.equal((await post('verArchivoOrden', { ...ficha, ...cambio })).status, 404);
  const c = await post('compras');
  const revision = c.headers.get('X-Oficina-Revision');
  assert.match(revision, /^[0-9a-f]{64}$/);
  const igual = await post('compras', {}, 'principal', revision);
  assert.equal(igual.status, 204);
  assert.equal(await igual.text(), '');
  assert.equal((await post('inventario', {}, 'principal', revision)).status, 200);
  assert.equal((await post('compras', {}, 'segunda', revision)).status, 403);
  env.OFICINA_DIRECCION_SUB = 'direccion';
  env.OFICINA_DIRECCION_ID = '8';
  env.OFICINA_DIRECCION_CORREO = 'test@example.invalid';
  assert.equal((await post('compras', {}, 'direccion')).status, 403);
  rol = 'administrador';
  const dir = await (await post('orden', { solicitudes_ids: [1], proveedor_id: 2 }, 'direccion')).json();
  assert.equal(dir.actor.id, 8);
  assert.equal((await post('verArchivoOrden', ficha, 'direccion')).status, 200);
  assert.equal((await post('verArchivoOrden', ficha)).status, 403);
  assert.equal(dir.actor.rol, 'compras');
  assert.equal((await post('aprobar', {}, 'direccion')).status, 400);
  assert.equal((await post('compras')).status, 403);
  env.OFICINA_DIRECCION_SUB = 'direccion,alternativa,otra,sinmapa';
  const titular = { id: 8, correo: 'test@example.invalid' };
  const perfiles = { direccion: titular, alternativa: titular, otra: { id: 9, correo: 'otra@example.invalid' } };
  env.OFICINA_DIRECCION_USUARIOS = JSON.stringify(perfiles);
  for (const [sub, perfil] of Object.entries(perfiles)) {
    const pedido = await post('orden', { solicitudes_ids: [1], proveedor_id: 2, usuario_id: 8 }, sub);
    assert.equal(pedido.status, 200);
    const { actor, datos } = await pedido.json();
    assert.deepEqual([actor.id, actor.rol], [perfil.id, 'compras']);
    assert.equal(datos.usuario_id, undefined);
  }
  assert.equal((await post('compras', {}, 'sinmapa')).status, 403);
  env.OFICINA_DIRECCION_USUARIOS = JSON.stringify({ otra: { id: 9, correo: titular.correo } });
  assert.equal((await post('compras', {}, 'otra')).status, 403);
  env.OFICINA_DIRECCION_USUARIOS = 'incompleto';
  assert.equal((await post('compras', {}, 'direccion')).status, 403);
  rol = 'compras';
  assert.equal((await post('compras')).status, 200);
  env.OFICINA_CORREO = 'otro@example.invalid';
  assert.equal((await post('compras')).status, 403);
});

test('El inventario se consulta en páginas, con búsqueda literal y filtros de proveedor y mínimos', async () => {
  const r = await inventarioOficina(
    { pagina: 2, limite: 5000, bajo: true, proveedor: '9', q: '_50%' },
    {
      async findAndCountAll({ where, limit, offset, order }) {
        assert.equal(limit, 60);
        assert.equal(offset, 60);
        assert.equal(where.activo, true);
        assert.equal(where.proveedor_id, 9);
        assert(where.stock_actual[Op.lte]);
        assert.equal(where[Op.or][1].sku[Op.iLike], '%\\_50\\%%');
        assert.deepEqual(order, [
          ['nombre', 'ASC'],
          ['id', 'ASC'],
        ]);
        return { rows: [{ id: 10 }], count: 61 };
      },
    }
  );
  assert.deepEqual(r, { pagina: 2, paginas: 2, articulos: [{ id: 10 }], total: 61 });
});

test('Stock bajo completo: separa la herramienta, trae la clase y todos sus proveedores', async () => {
  const r = await stockBajoOficina({
    articulos: {
      async findAll({ where, limit }) {
        assert.equal(where.activo, true);
        assert(where.stock_actual[Op.lte]);
        assert.equal(limit, undefined);
        return [
          { id: 1, nombre: 'TALADRO', proveedor_id: null, categoria_id: 5, es_herramienta: true },
          { id: 2, nombre: 'PIJA', proveedor_id: 7, categoria_id: 6, es_herramienta: false },
          { id: 3, nombre: 'OTRO', proveedor_id: null, categoria_id: 99, es_herramienta: null },
        ];
      },
    },
    categorias: { findAll: async () => [{ id: 5, nombre: 'Sin Categoría' }, { id: 6, nombre: 'TORNILLERIA' }] },
    enlaces: {
      async findAll({ where }) {
        assert.deepEqual(where.articulo_id[Op.in], [1, 2, 3]);
        return [{ articulo_id: 2, proveedor_id: 7 }, { articulo_id: 2, proveedor_id: 8 }, { articulo_id: 1, proveedor_id: 9 }];
      },
    },
  });
  assert.equal(r.total, 3);
  assert.deepEqual(r.articulos.map((a) => [a.clase, a.proveedores]), [['HERRAMIENTA', [9]], ['TORNILLERIA', [7, 8]], ['SIN CATEGORÍA', []]]);
  assert(!('categoria_id' in r.articulos[0]));
});

test('Inventario completo: mismos datos que Stock bajo, sin quitar lo que sí alcanza', async () => {
  const r = await stockBajoOficina({
    todos: true,
    articulos: { findAll: async ({ where }) => { assert.deepEqual(where, { activo: true }); return [{ id: 2, nombre: 'PIJA', proveedor_id: null, categoria_id: 6 }]; } },
    categorias: { findAll: async () => [{ id: 6, nombre: 'TORNILLERIA' }] },
    enlaces: { findAll: async () => [{ articulo_id: 2, proveedor_id: 7 }] },
  });
  assert.equal(r.articulos[0].clase, 'TORNILLERIA');
  assert.deepEqual(r.articulos[0].proveedores, [7]);
  assert.equal(r.total, 1);
});
