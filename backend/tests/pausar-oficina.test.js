import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { randomBytes, createHmac } from 'node:crypto';
import { pausaDeOficina, pausarDesdeOficina, proyectoDeNombre } from '../src/services/pausarOficina.service.js';
import { oficinaPlanta } from '../src/oficina.js';

const obra = (id, nombre, o = {}) => ({ id, nombre, activo: true, etapa_actual: 'produccion', pausado: false, async update(x) { Object.assign(this, x); }, ...o });
const armar = (...xs) => ({ listar: async () => xs, buscar: async (id) => xs.find((x) => x.id === id) || null });

test('el proyecto del Índice se reconoce en Planta y ante la duda no se elige ninguno', () => {
  const xs = [obra(1, 'CLUB UNO / MTO'), obra(2, 'ING. PEDRO PRUEBA'), obra(3, 'ING. PEDRO PRUEBA / ACCESO'), obra(4, 'ANA DOS / PATIO'), obra(5, 'ANA DOS / TERRAZA'), obra(6, 'EVA TRES / LEON')];
  const id = (n) => proyectoDeNombre(n, xs)?.id ?? null;
  assert.equal(id('Club Uno | Ricardo / MTO'), 1);
  assert.equal(id('Ing. Pedro Prueba'), 2);
  assert.equal(id('ING. PEDRO PRUEBA / ACCESO'), 3);
  assert.equal(id('CLUB UNO | RICARDO'), null, 'su mantenimiento no es la obra nueva');
  assert.equal(id('ANA DOS'), null, 'hay dos');
  assert.equal(id('EVA TRES / SILAO'), null, 'otro detalle es otro proyecto');
  assert.equal(id('EVA TRES'), 6);
  assert.equal(id(''), null);
  assert.equal(proyectoDeNombre('X Y', [obra(1, 'X Y'), obra(2, 'X Y')]), null);
});

test('pausar guarda el motivo, reanudar lo limpia y no se repite', async () => {
  const p = obra(1, 'OBRA UNO'), s = armar(p, obra(2, 'CERRADA', { etapa_actual: 'completado' }));
  assert.equal((await pausarDesdeOficina({ id: 1, nombre: 'OBRA UNO', pausar: true, motivo: 'Falta permiso' }, s)).ok, true);
  assert.ok(p.pausado && p.pausado_en instanceof Date && p.pausado_motivo === 'Falta permiso');
  assert.equal((await pausaDeOficina({ nombre: 'Obra Uno' }, s)).proyecto.motivo, 'Falta permiso');
  assert.equal((await pausarDesdeOficina({ id: 1, nombre: 'OBRA UNO', pausar: true, motivo: 'otra vez' }, s)).status, 409);
  assert.equal(p.pausado_motivo, 'Falta permiso');
  assert.equal((await pausarDesdeOficina({ id: 1, nombre: 'OTRO', pausar: false }, s)).status, 409);
  assert.equal((await pausarDesdeOficina({ id: 1, nombre: 'OBRA UNO', pausar: false }, s)).ok, true);
  assert.deepEqual([p.pausado, p.pausado_en, p.pausado_motivo], [false, null, null]);
  assert.equal((await pausarDesdeOficina({ id: 2, nombre: 'CERRADA', pausar: true, motivo: 'abc' }, s)).status, 404);
  assert.equal((await pausaDeOficina({ nombre: 'CERRADA' }, s)).proyecto, null);
});

test('por el canal firmado: Oficina puede, sin motivo no pasa', async (t) => {
  const env = { PANEL_OFICINA: '1', OFICINA_SUB: 'susana', OFICINA_CLAVE: randomBytes(32).toString('hex'), OFICINA_USUARIO_ID: '7', OFICINA_CORREO: 'a@example.invalid' };
  const vistos = [];
  const app = express();
  app.post('/', ...oficinaPlanta(env, {
    usuario: (id) => ({ id, rol: 'compras', nombre: 'N', email: 'a@example.invalid' }),
    pausa: async (d) => ({ proyecto: { id: 3, nombre: d.nombre } }),
    pausar: async (d) => { vistos.push(d); return { ok: true }; },
  }));
  const srv = app.listen(0, '127.0.0.1'); t.after(() => srv.close()); await once(srv, 'listening');
  const post = async (accion, datos, clave = env.OFICINA_CLAVE) => {
    const body = JSON.stringify({ accion, datos, destino: 'PLANTA', sub: 'susana', ts: Date.now(), nonce: randomBytes(16).toString('hex') });
    return (await fetch('http://127.0.0.1:' + srv.address().port, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'X-Oficina-Firma': createHmac('sha256', clave).update(body).digest('hex') } })).status;
  };
  const bien = { id: 3, nombre: 'OBRA', pausar: true, motivo: ' Falta  permiso ' };
  assert.equal(await post('pausaProyecto', { nombre: 'OBRA' }), 200);
  assert.equal(await post('pausaProyecto', {}), 400);
  assert.equal(await post('pausarProyecto', { ...bien, motivo: ' ' }), 400);
  assert.equal(await post('pausarProyecto', { ...bien, pausar: 'si' }), 400);
  assert.equal(await post('pausarProyecto', { ...bien, id: 'x' }), 400);
  assert.equal(await post('pausarProyecto', bien, 'a'.repeat(64)), 403);
  assert.deepEqual(vistos, []);
  assert.equal(await post('pausarProyecto', bien), 200);
  assert.deepEqual(vistos, [{ id: 3, nombre: 'OBRA', pausar: true, motivo: 'Falta permiso', usuario: { id: 7, nombre: 'N', rol: 'compras' } }]);
});
