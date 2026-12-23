// 23-dic-2026 · La propuesta de la IA llega en la ruta de la Orden de salida.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerPropuestaSalida, articuloDeRespuesta } from '../src/utils/propuestaSalida.js';

test('lee id x cantidad y tira lo raro', () => {
  assert.deepEqual(leerPropuestaSalida('12x3,45x10.5,bad,7x0,8x2'), [[12, 3], [45, 10.5], [8, 2]]);
  assert.deepEqual(leerPropuestaSalida(''), []);
  assert.equal(leerPropuestaSalida(Array.from({ length: 60 }, (_, i) => `${i + 1}x1`).join(',')).length, 40);
});

test('el artículo viene dentro de { articulo }', () => {
  assert.deepEqual(articuloDeRespuesta({ articulo: { id: 408, nombre: 'MAQUINA' } }), { id: 408, nombre: 'MAQUINA' });
  assert.deepEqual(articuloDeRespuesta({ id: 5 }), { id: 5 });
  assert.equal(articuloDeRespuesta({ articulo: null }), null);
  assert.equal(articuloDeRespuesta(undefined), null);
});
