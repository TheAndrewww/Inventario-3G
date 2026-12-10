// TAL-06 (10-dic-2026): la vista enseña archivos sin carpeta y la subida solo usa producción.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queMostrarCarpeta } from '../src/rediseno2/produccion/reglasCarpeta.js';
import { sinArchivosDeVentas } from '../src/rediseno2/produccion/reglasSubida.js';

test('La vista distingue si falta carpeta, si está vacía o si tiene archivos de Ventas', () => {
  const deVentas = { categoria: 'ventas' };
  assert.equal(queMostrarCarpeta({ carpeta: null, archivos: [] }), 'sin-carpeta');
  assert.equal(queMostrarCarpeta({ carpeta: null, archivos: [deVentas] }), 'archivos');
  assert.equal(queMostrarCarpeta({ carpeta: {}, archivos: [] }), 'vacia');
  assert.equal(queMostrarCarpeta({ carpeta: {}, archivos: [deVentas] }), 'archivos');
});

test('La subida conserva los archivos de producción en orden y aparta los de Ventas', () => {
  const archivos = [{ categoria: 'manufactura' }, { categoria: 'ventas' }, { categoria: 'anterior' }, {}];
  assert.deepEqual(sinArchivosDeVentas(archivos), [archivos[0], archivos[2], archivos[3]]);
  assert.equal(archivos.length, 4);
  assert.deepEqual(sinArchivosDeVentas(), []);
  assert.deepEqual(sinArchivosDeVentas(null), []);
});
