// 23-dic-2026 · La propuesta de la IA llega en la ruta de la Orden de salida.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerPropuestaSalida } from '../src/utils/propuestaSalida.js';

test('lee id x cantidad y tira lo raro', () => {
  assert.deepEqual(leerPropuestaSalida('12x3,45x10.5,bad,7x0,8x2'), [[12, 3], [45, 10.5], [8, 2]]);
  assert.deepEqual(leerPropuestaSalida(''), []);
  assert.equal(leerPropuestaSalida(Array.from({ length: 60 }, (_, i) => `${i + 1}x1`).join(',')).length, 40);
});
