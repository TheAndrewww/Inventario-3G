import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { randomBytes, createHmac } from 'node:crypto';
import { leerCampana, calificarCampana } from '../src/services/campanaDireccion.service.js';
import { oficinaPlanta } from '../src/oficina.js';

const usuario = { id: 1, nombre: 'Dirección' };
const armar = (filas = [], registro = {}) => {
  const igual = (w) => (x) => Object.keys(w).every((k) => x[k] === w[k]);
  const modelo = {
    findAll: async ({ where }) => filas.filter(igual(where)),
    findOne: async ({ where }) => filas.find(igual(where)) ?? null,
    upsert: async ({ year, quarter, area, week, ...v }) => {
      const f = filas.find(igual({ year, quarter, area, week }));
      f ? Object.assign(f, v) : filas.push({ year, quarter, area, week, ...v });
    },
    destroy: async ({ where }) => { const i = filas.findIndex(igual(where)); if (i >= 0) filas.splice(i, 1); },
  };
  const claves = [];
  return { filas, registro, claves, s: { modelo, hoy: () => '2026-12-19', candado: async (tipo, clave, f) => { claves.push([tipo, clave]); return f(registro, undefined); } } };
};
const fila = (o = {}) => ({ year: 2026, quarter: 4, area: 'diseno', week: 51, status: 'good', note: null, ...o });
const pedir = (o = {}) => ({ anio: 2026, semana: 51, area: 'diseno', estado: 'bad', nota: 'faltó la orden', antes: { estado: null, nota: '' }, usuario, ...o });

test('Lee el año con la semana de hoy y sin celdas vacías', async () => {
  const { s } = armar([fila(), fila({ area: 'almacen', status: null, note: ' ' }), fila({ area: 'calidad', status: null, note: 'REVISAR' }), fila({ year: 2027 })]);
  assert.deepEqual(await leerCampana({}, s), { anio: 2026, actual: { anio: 2026, semana: 51 }, celdas: [
    { area: 'diseno', semana: 51, estado: 'good', nota: '' }, { area: 'calidad', semana: 51, estado: null, nota: 'REVISAR' }] });
});

test('Califica en la misma celda de Planta, en mayúsculas y como edición manual', async () => {
  const a = armar([], { propuestas: { x: {} } });
  const r = await calificarCampana(pedir(), a.s);
  assert.deepEqual(r, { ok: true, celda: { area: 'diseno', semana: 51, estado: 'bad', nota: 'FALTÓ LA ORDEN' } });
  assert.deepEqual(a.filas, [fila({ status: 'bad', note: 'FALTÓ LA ORDEN' })]);
  assert.equal(a.claves[0][0], 'campana');
  assert.deepEqual([a.registro.manual.quien, a.registro.manual.status, a.registro.propuestas], [1, 'bad', undefined]);
  // Semana pasada, en su trimestre.
  assert.equal((await calificarCampana(pedir({ semana: 13, estado: 'good', nota: '' }), a.s)).ok, true);
  assert.deepEqual(a.filas[1], fila({ week: 13, quarter: 1, status: 'good', note: null }));
  // Quitarla borra la celda.
  assert.equal((await calificarCampana(pedir({ estado: null, nota: ' ', antes: { estado: 'bad', nota: 'FALTÓ LA ORDEN' } }), a.s)).ok, true);
  assert.equal(a.filas.length, 1);
});

test('No pisa lo que otro cambió ni acepta semanas o áreas que no son', async () => {
  const a = armar([fila({ status: 'bad', note: 'DE CARLA' })]);
  for (const antes of [{ estado: null, nota: '' }, { estado: 'bad', nota: 'OTRA' }, { estado: 'good', nota: 'DE CARLA' }])
    assert.equal((await calificarCampana(pedir({ antes }), a.s)).status, 409);
  for (const malo of [{ semana: 52 }, { anio: 2027, semana: 1 }, { semana: 0 }, { semana: 53 }, { area: 'toString' }, { estado: 'regular' }, { nota: 'x'.repeat(4001) }])
    assert.equal((await calificarCampana(pedir(malo), a.s)).status, 400);
  assert.deepEqual(a.filas, [fila({ status: 'bad', note: 'DE CARLA' })]);
});

test('Solo Dirección, con su propio usuario de Planta', async (t) => {
  const env = { PANEL_OFICINA: '1', OFICINA_SUB: 'susana', OFICINA_DIRECCION_SUB: 'dir', OFICINA_CLAVE: randomBytes(32).toString('hex'),
    OFICINA_USUARIO_ID: '7', OFICINA_CORREO: 'a@example.invalid', OFICINA_DIRECCION_USUARIOS: JSON.stringify({ dir: { id: 1, correo: 'a@example.invalid' } }) };
  const vistos = [];
  const app = express();
  app.post('/', ...oficinaPlanta(env, {
    usuario: (id) => ({ id, rol: id === 1 ? 'administrador' : 'compras', nombre: 'N', email: 'a@example.invalid' }),
    campana: async (d) => { vistos.push(d); return { celdas: [] }; },
    calificarCampana: async (d) => { vistos.push(d); return d.area === 'choca' ? { status: 409, error: 'cambió' } : { ok: true }; },
  }));
  const srv = app.listen(0, '127.0.0.1'); t.after(() => srv.close()); await once(srv, 'listening');
  const post = async (sub, accion, datos) => {
    const body = JSON.stringify({ accion, datos, destino: 'PLANTA', sub, ts: Date.now(), nonce: randomBytes(16).toString('hex') });
    return (await fetch('http://127.0.0.1:' + srv.address().port, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'X-Oficina-Firma': createHmac('sha256', env.OFICINA_CLAVE).update(body).digest('hex') } })).status;
  };
  const bien = { anio: 2026, semana: 51, area: 'diseno', estado: 'bad', nota: 'X', antes: { estado: null, nota: '' } };
  assert.equal(await post('susana', 'campanaControl', {}), 403);
  assert.equal(await post('susana', 'calificarCampana', bien), 403);
  for (const malo of [{}, { ...bien, anio: '2026' }, { ...bien, nota: 5 }, { ...bien, antes: null }, { ...bien, semana: 1.5 }])
    assert.equal(await post('dir', 'calificarCampana', malo), 400);
  assert.equal(await post('dir', 'campanaControl', { anio: 'x' }), 400);
  assert.deepEqual(vistos, []);
  assert.equal(await post('dir', 'campanaControl', {}), 200);
  assert.equal(await post('dir', 'calificarCampana', { ...bien, usuario: { id: 99 } }), 200);
  assert.deepEqual(vistos[1], { ...bien, usuario: { id: 1, nombre: 'N' } });
  assert.equal(await post('dir', 'calificarCampana', { ...bien, area: 'choca' }), 409);
});

test('Mudada al panel de Dirección, Planta ya no la escribe por ningún lado y se sigue leyendo', async (t) => {
  const { marcarCampana, corregirCampana } = await import('../src/routes/sistemas/juntaCierres.js');
  const { default: rutas } = await import('../src/routes/campanaControlRoutes.js');
  process.env.CAMPANA_SOLO_CONSULTA = '1';
  t.after(() => { delete process.env.CAMPANA_SOLO_CONSULTA; });
  const a = armar([fila({ note: 'COMO ESTABA' })]);
  const nadie = { CampanaControl: new Proxy({}, { get: () => assert.fail('no debe tocar la base') }) };
  const carla = { area: 'diseno', nota: 'llegó tarde', fecha: '2026-12-18', quien: 'Carla', autorizado: true };
  const r = [await calificarCampana(pedir({ antes: { estado: 'good', nota: 'COMO ESTABA' } }), a.s), await marcarCampana(carla, nadie), await corregirCampana(carla, nadie)];
  assert.deepEqual(r.map((x) => [x.status ?? x.codigo, /se mudó al panel de Dirección/.test(x.error ?? x.cuerpo.error)]), [[409, true], [409, true], [409, true]]);
  assert.equal((await leerCampana({}, a.s)).celdas[0].nota, 'COMO ESTABA');
  // Las dos rutas que escribe la pantalla llevan el mismo alto antes de guardar.
  for (const metodo of ['put', 'delete']) {
    const pasos = rutas.stack.find((x) => x.route?.methods[metodo]).route.stack;
    let estado; pasos.at(-2).handle({}, { status: (e) => ((estado = e), { json: () => {} }) }, () => assert.fail('no debe seguir'));
    assert.equal(estado, 409);
    delete process.env.CAMPANA_SOLO_CONSULTA;
    let sigue = false; pasos.at(-2).handle({}, {}, () => { sigue = true; });
    assert.equal(sigue, true, 'apagado, todo igual');
    process.env.CAMPANA_SOLO_CONSULTA = '1';
  }
});

test('El error de registro de Almacén se anota en Operación cuando la campaña ya se mudó', async () => {
  const { tacheEnOperacion } = await import('../src/services/campanaOperacion.service.js');
  const env = { OPERACION_URL: 'https://ops.invalid/', LLAVE_HACIA_OPERACION: 'k' }, d = { area: 'almacen', nota: 'No registró', fecha: '2026-12-18' };
  const con = (...r) => { const v = []; return [v, { env, pedir: async (u, o) => { v.push([u, JSON.parse(o.body), o.headers['X-3G-Origen']]); const x = r.shift(); if (x instanceof Error) throw x; return x; } }]; };
  const bien = () => Response.json({ ok: true }), ida = ['https://ops.invalid/api/sistemas/v1/campana/error-almacen', { nota: d.nota, fecha: d.fecha }, 'planta'];
  let [v, o] = con(bien());
  assert.equal((await tacheEnOperacion(d, undefined, 'oficina', o)).codigo, 200); assert.deepEqual(v, [ida]);
  [v, o] = con(new Error('sin red'), bien());
  assert.equal((await tacheEnOperacion(d, undefined, 'oficina', o)).codigo, 200); assert.deepEqual(v, [ida, ida]);
  // Si no se pudo, se sabe: Oficina ve «pídeselo a Dirección».
  [v, o] = con(Response.json({ error: 'no' }, { status: 403 }));
  await assert.rejects(tacheEnOperacion(d, undefined, 'oficina', o), /403: no/); assert.equal(v.length, 1);
  await assert.rejects(tacheEnOperacion(d, undefined, 'oficina', { env: {}, pedir: () => assert.fail() }), /falta/);
});
