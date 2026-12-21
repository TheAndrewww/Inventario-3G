import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { randomBytes, createHmac } from 'node:crypto';
import { completarDesdeDireccion } from '../src/services/completarEtapaDireccion.service.js';
import { completables, reabribles } from '../src/panelAlmacen/produccion.js';
import { oficinaPlanta } from '../src/oficina.js';

const usuario = { id: 1, nombre: 'Dirección', rol: 'administrador' };
const obra = (o = {}) => ({ id: 5, nombre: 'OBRA', activo: true, tipo_proyecto: 'B', etapa_actual: 'produccion', tiene_manufactura: true, tiene_herreria: true, ...o });
const armar = (p, respuesta = {}) => {
  const hechos = [];
  const fn = (nombre) => async (req, res) => {
    hechos.push([nombre, req.params.id, req.body.subEtapa, req.usuario.id]);
    res.status(respuesta.status || 200).json({ success: !respuesta.status, message: 'no se pudo', data: { proyecto: { etapa_actual: respuesta.etapa || p?.etapa_actual }, ...respuesta.data } });
  };
  return { hechos, s: { buscar: async () => p, completarEtapa: fn('etapa'), completarSubEtapa: fn('sub'), regresarEtapa: fn('regresar'), toggleEtapa: async (req, res) => { hechos.push(['marca', req.params.id, req.body.etapa, req.body.completado]); res.json({ success: true, data: { proyecto: { etapa_actual: 'produccion' } } }); } } };
};

test('Solo se ofrecen las etapas que siguen abiertas', () => {
  assert.deepEqual(completables(obra({ herreria_armado_completado: true })), ['manufactura', 'herreria_pintado']);
  assert.deepEqual(completables(obra({ herreria_completado: true })), ['manufactura']);
  assert.deepEqual(completables(obra({ etapa_actual: 'diseno', tiene_herreria: false })), ['diseno', 'compras', 'manufactura']);
  assert.deepEqual(completables(obra({ compras_completado_en: 1, tiene_herreria: false })), ['diseno', 'manufactura']);
  assert.deepEqual(completables(obra({ etapa_actual: 'compras', tiene_manufactura: false, tiene_herreria: false })), ['compras']);
  assert.deepEqual(completables(obra({ tiene_manufactura: false, tiene_herreria: false })), ['produccion']);
  for (const o of [{ pausado: true }, { activo: false }, { tipo_proyecto: 'MTO' }, { tipo_proyecto: 'GTIA', etapa_actual: 'compras' },
    { etapa_actual: 'instalacion' }, { etapa_actual: 'completado' }, { manufactura_completado: true, herreria_completado: true }])
    assert.deepEqual(completables(obra(o)), []);
});

test('Completa con los controladores del tablero y dice a dónde pasó', async () => {
  let a = armar(obra({ etapa_actual: 'diseno' }), { etapa: 'compras' });
  assert.deepEqual(await completarDesdeDireccion({ id: 5, etapa: 'diseno', usuario }, a.s), { ok: true, mensaje: 'Diseño completada · OBRA. Pasó a Compras.' });
  assert.deepEqual(a.hechos, [['etapa', '5', undefined, 1]]);
  a = armar(obra(), { data: { esperaCalidad: true } });
  assert.match((await completarDesdeDireccion({ id: 5, etapa: 'herreria_pintado', usuario }, a.s)).mensaje, /Pintura completada · OBRA\. Espera el aval/);
  assert.deepEqual(a.hechos, [['sub', '5', 'herreria_pintado', 1]]);
  a = armar(obra(), { status: 500 });
  assert.equal((await completarDesdeDireccion({ id: 5, etapa: 'manufactura', usuario }, a.s)).status, 502);
});

test('No toca la obra si la etapa ya cambió, está en pausa o hay otro toque en curso', async () => {
  for (const [p, etapa, status] of [[obra(), 'diseno', 409], [obra(), 'produccion', 409], [obra({ manufactura_completado: true }), 'manufactura', 409],
    [obra({ pausado: true }), 'manufactura', 409], [null, 'manufactura', 404], [obra(), 'toString', 400], [obra(), 'instalacion', 400]]) {
    const { hechos, s } = armar(p);
    assert.equal((await completarDesdeDireccion({ id: 5, etapa, usuario }, s)).status, status);
    assert.deepEqual(hechos, []);
  }
  const { hechos, s } = armar(obra({ etapa_actual: 'diseno' }));
  const dos = await Promise.all([1, 2].map(() => completarDesdeDireccion({ id: 5, etapa: 'diseno', usuario }, s)));
  assert.deepEqual(dos.map((r) => r.status || 200), [200, 409]);
  assert.equal(hechos.length, 1);
});

test('Adelanta Compras y vuelve a abrir lo terminado con los mismos botones del tablero', async () => {
  const sellada = (o) => obra({ diseno_completado_en: 1, compras_completado_en: 1, ...o });
  assert.deepEqual(reabribles(sellada({ manufactura_completado: true, herreria_armado_completado: true })), ['diseno', 'compras', 'manufactura', 'herreria_armado']);
  assert.deepEqual(reabribles(obra({ manufactura_completado: true })), ['compras'], 'sin el sello de Compras no se abren áreas');
  assert.deepEqual(reabribles(obra({ etapa_actual: 'diseno' })), []);
  for (const o of [{ pausado: true }, { activo: false }, { tipo_proyecto: 'MTO' }, { etapa_actual: 'completado' }]) assert.deepEqual(reabribles(sellada(o)), []);
  for (const [p, etapa, hecha, esperado] of [
    [obra({ etapa_actual: 'diseno' }), 'compras', true, ['marca', '5', 'compras', true]],
    [obra({ etapa_actual: 'compras' }), 'diseno', false, ['regresar', '5', undefined, 1]],
    [sellada(), 'diseno', false, ['marca', '5', 'diseno', false]],
    [sellada(), 'compras', false, ['regresar', '5', undefined, 1]],
    [sellada({ manufactura_completado: true }), 'manufactura', false, ['marca', '5', 'manufactura', false]],
    [sellada({ herreria_armado_completado: true }), 'herreria_armado', false, ['marca', '5', 'herreria', false]],
    [sellada({ etapa_actual: 'instalacion' }), 'instalacion', false, ['marca', '5', 'instalacion', false]],
    [obra({ etapa_actual: 'instalacion' }), 'instalacion', false, ['regresar', '5', undefined, 1]],
  ]) {
    const { hechos, s } = armar(p);
    assert.equal((await completarDesdeDireccion({ id: 5, etapa, hecha, usuario }, s)).ok, true, etapa);
    assert.deepEqual(hechos, [esperado]);
  }
  const { hechos, s } = armar(sellada());
  assert.equal((await completarDesdeDireccion({ id: 5, etapa: 'manufactura', hecha: false, usuario }, s)).status, 409);
  assert.equal((await completarDesdeDireccion({ id: 5, etapa: 'instalacion', usuario }, s)).status, 400);
  assert.deepEqual(hechos, []);
});

test('Solo Dirección, con su propio usuario de Planta', async (t) => {
  const env = { PANEL_OFICINA: '1', OFICINA_SUB: 'susana', OFICINA_DIRECCION_SUB: 'dir', OFICINA_CLAVE: randomBytes(32).toString('hex'),
    OFICINA_USUARIO_ID: '7', OFICINA_CORREO: 'a@example.invalid', OFICINA_DIRECCION_USUARIOS: JSON.stringify({ dir: { id: 1, correo: 'a@example.invalid' } }) };
  const vistos = [];
  const app = express();
  app.post('/', ...oficinaPlanta(env, {
    usuario: (id) => ({ id, rol: id === 1 ? 'administrador' : 'compras', nombre: 'N', email: 'a@example.invalid' }),
    completarEtapa: async (d) => { vistos.push(d); return { ok: true, mensaje: 'hecho' }; },
  }));
  const srv = app.listen(0, '127.0.0.1'); t.after(() => srv.close()); await once(srv, 'listening');
  const post = async (sub, datos) => {
    const body = JSON.stringify({ accion: 'completarEtapa', datos, destino: 'PLANTA', sub, ts: Date.now(), nonce: randomBytes(16).toString('hex') });
    return (await fetch('http://127.0.0.1:' + srv.address().port, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'X-Oficina-Firma': createHmac('sha256', env.OFICINA_CLAVE).update(body).digest('hex') } })).status;
  };
  assert.equal(await post('susana', { id: 5, etapa: 'diseno' }), 403);
  assert.equal(await post('dir', { id: 'x', etapa: 'diseno' }), 400);
  assert.equal(await post('dir', { id: 5 }), 400);
  assert.equal(await post('dir', { id: 5, etapa: 'diseno', hecha: 'no' }), 400);
  assert.equal(await post('dir', { id: 5, etapa: 'diseno', usuario: { id: 99 } }), 200);
  assert.deepEqual([vistos.length, vistos[0].usuario.id], [1, 1]);
});
