import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pedidoDeLaLiga } from '../src/rediseno2/produccion/ligaTablero.js';
const obras = [{ id: 1, nombre: 'UNO' }, { id: 27, nombre: 'DOS' }];
test('La dirección abre la subida o la carpeta una vez y conserva la marca del marco', () => {
  assert.equal(pedidoDeLaLiga('?marco=inicio', obras), null);
  assert.deepEqual(pedidoDeLaLiga('?subir=27&marco=inicio', obras), { accion: 'subir', obra: obras[1], resto: '?marco=inicio' });
  assert.deepEqual(pedidoDeLaLiga('?subir=lista', obras), { accion: 'subir', obra: null, resto: '' });
  assert.deepEqual(pedidoDeLaLiga('?carpeta=99', obras), { accion: 'carpeta', obra: null, resto: '' });
});
