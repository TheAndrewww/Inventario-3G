import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { randomBytes, createHmac } from 'node:crypto';
import { responderDesdeDireccion, MOTIVO_NO } from '../src/services/responderDireccion.service.js';
import { oficinaPlanta } from '../src/oficina.js';

const usuario = { id: 1, nombre: 'Dirección', rol: 'administrador' };
const pendientes = async () => ({ pendientes: [
  { id: 'planta-oc-9', detalle: 'Proveedor · $10.00', responder: { si: 'Sí', no: 'No' } },
  { id: 'planta-cambio-4', detalle: 'Cable', responder: { si: 'Sí', no: 'No' } },
  { id: 'planta-almacen-2', detalle: 'Pijas' },
] });
const armar = () => {
  const hechos = [];
  const fn = (nombre, status = 200) => async (req, res) => {
    hechos.push([nombre, req.params.id, req.body.motivo, req.usuario.id]);
    res.status(status).json({ success: status === 200, message: nombre });
  };
  return { hechos, s: { pendientes, buscarOrden: async () => 77, aprobarOrden: fn('aprobarOrden'), rechazarOrden: fn('rechazarOrden'), aprobarSolicitud: fn('aprobarSolicitud', 400), rechazarSolicitud: fn('rechazarSolicitud') } };
};

test('Sí y No usan los controladores de Planta, con el id de la orden y el motivo fijo', async () => {
  const { hechos, s } = armar();
  assert.equal((await responderDesdeDireccion({ id: 'planta-oc-9', respuesta: 'si', visto: 'Proveedor · $10.00', usuario }, s)).ok, true);
  assert.equal((await responderDesdeDireccion({ id: 'planta-oc-9', respuesta: 'no', visto: 'Proveedor · $10.00', usuario }, s)).ok, true);
  assert.equal((await responderDesdeDireccion({ id: 'planta-cambio-4', respuesta: 'no', visto: 'Cable', usuario }, s)).ok, true);
  assert.deepEqual(hechos, [['aprobarOrden', '77', undefined, 1], ['rechazarOrden', '77', MOTIVO_NO, 1], ['rechazarSolicitud', '4', MOTIVO_NO, 1]]);
  assert.deepEqual(await responderDesdeDireccion({ id: 'planta-cambio-4', respuesta: 'si', visto: 'Cable', usuario }, s), { status: 400, error: 'aprobarSolicitud' });
});

test('No aplica si cambió el importe, ya se resolvió o no es una decisión', async () => {
  const { hechos, s } = armar();
  for (const [id, visto] of [['planta-oc-9', 'Proveedor · $9.00'], ['planta-oc-8', 'x'], ['planta-almacen-2', 'Pijas']])
    assert.equal((await responderDesdeDireccion({ id, respuesta: 'si', visto, usuario }, s)).status, 409);
  assert.deepEqual(hechos, []);
});

test('Solo una cuenta de Dirección ligada a su administrador puede responder', async (t) => {
  const env = { PANEL_OFICINA: '1', OFICINA_SUB: 'susana', OFICINA_DIRECCION_SUB: 'dir', OFICINA_CLAVE: randomBytes(32).toString('hex'),
    OFICINA_USUARIO_ID: '7', OFICINA_CORREO: 'a@example.invalid', OFICINA_DIRECCION_USUARIOS: JSON.stringify({ dir: { id: 1, correo: 'a@example.invalid' } }) };
  const vistos = [];
  const app = express();
  app.post('/', ...oficinaPlanta(env, {
    usuario: (id) => ({ id, rol: id === 1 ? 'administrador' : 'compras', nombre: 'N', email: 'a@example.invalid' }),
    detallePendiente: async (id) => (id.endsWith('viejo') ? null : { partidas: [], notas: [], id }),
    responder: async (d) => { vistos.push(d); return { ok: true, mensaje: 'hecho' }; },
  }));
  const srv = app.listen(0, '127.0.0.1'); t.after(() => srv.close()); await once(srv, 'listening');
  const post = (sub, datos, accion = 'responder') => {
    const body = JSON.stringify({ accion, datos, destino: 'PLANTA', sub, ts: Date.now(), nonce: randomBytes(16).toString('hex') });
    return fetch('http://127.0.0.1:' + srv.address().port, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'X-Oficina-Firma': createHmac('sha256', env.OFICINA_CLAVE).update(body).digest('hex') } });
  };
  const bien = { id: 'planta-oc-251218-01-ab', respuesta: 'no', visto: 'x', usuario: { id: 99 } };
  assert.equal((await post('susana', bien)).status, 403);
  assert.equal((await post('dir', { ...bien, respuesta: 'quiza' })).status, 400);
  assert.equal((await post('dir', { ...bien, id: 'planta-almacen-2' })).status, 400);
  assert.deepEqual(await (await post('dir', bien)).json(), { ok: true, mensaje: 'hecho' });
  assert.equal((await (await post('dir', { id: 'planta-oc-1' }, 'detallePendiente')).json()).id, 'planta-oc-1');
  assert.equal((await post('dir', { id: 'planta-oc-viejo' }, 'detallePendiente')).status, 404);
  assert.equal((await post('dir', { id: 'x' }, 'detallePendiente')).status, 400);
  assert.equal((await post('susana', { id: 'planta-oc-1' }, 'detallePendiente')).status, 403);
  assert.equal(vistos.length, 1);
  assert.deepEqual([vistos[0].usuario.id, vistos[0].usuario.rol], [1, 'administrador']);
});
