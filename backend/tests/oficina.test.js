import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { randomBytes, createHmac } from 'node:crypto';
import { Op } from 'sequelize';
import { inventarioOficina, oficinaPlanta } from '../src/oficina.js';

test('Oficina solicita y prepara. Solo se consulta la recepción', async (t) => {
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
  assert.deepEqual(r.datos.solicitudes_ids, [1]);
  assert.equal(r.datos.estado, undefined);
  assert.equal((await post('solicitud', { articulo_id: 5, cantidad_solicitada: 3 })).status, 200);
  assert.equal((await post('recepciones', { id: 15 })).status, 200);
  for (const a of ['aprobar', 'recibir', 'pagar', 'cancelar', 'cambiarStock'])
    assert.notEqual((await post(a)).status, 200);
  assert.equal((await post('compras', {}, 'segunda')).status, 403);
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
