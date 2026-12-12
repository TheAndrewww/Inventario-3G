// 11-dic-2026 · El menú conserva los roles de hoy hasta que el servidor confirma los permisos de Almacén.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export { rolesDeRuta, rolPuedeVer } from './src/components/layout/Sidebar.jsx';
      export { rielR2, pestanasDeRuta } from './src/rediseno2/fundacion/armazon/menuR2.js';`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { rolesDeRuta, rolPuedeVer, rielR2, pestanasDeRuta } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
);
const RENTA = '/renta-herramientas';
const ACTIVO = { activo: true };

// 11-dic-2026 · La lista del menú es pura y no cambia el permiso de otras rutas.
test('solo agrega a Almacén en Herramientas de renta con el permiso activo', () => {
  assert.deepEqual(rolesDeRuta(RENTA, null), ['administrador']);
  assert.deepEqual(rolesDeRuta(RENTA, ACTIVO), ['administrador', 'almacen']);
  assert.deepEqual(rolesDeRuta(RENTA, { activo: false }), ['administrador']);
  assert.deepEqual(rolesDeRuta('/camionetas', ACTIVO), ['administrador']);
  assert.equal(rolPuedeVer('almacen', RENTA, null), false);
  assert.equal(rolPuedeVer('almacen', RENTA, ACTIVO), true);
});

// 11-dic-2026 · La liga aparece tanto en el riel de siempre como en la sección del menú limpio.
test('ambos menús muestran Herramientas de renta a Almacén cuando corresponde', () => {
  for (const activo of [false, true]) {
    const items = (rol, estadoAlmacen) => rielR2(rol, undefined, new Set(), { activo, estadoAlmacen })
      .flatMap((grupo) => grupo.items).filter((item) => item.rutas.includes(RENTA));
    assert.deepEqual(items('almacen', null), []);
    assert.deepEqual(items('encargado', ACTIVO), []);
    assert.equal(items('administrador', null).length, 1);
    const [renta] = items('almacen', ACTIVO);
    assert.equal(renta?.etiqueta, 'Herramientas de renta');
    assert.equal(renta?.destino, RENTA);
    assert.deepEqual(renta?.rutas, [RENTA]);
  }
  assert.deepEqual(pestanasDeRuta(RENTA, 'almacen', undefined, { activo: true, estadoAlmacen: ACTIVO }).pestanas, [
    { ruta: RENTA, texto: 'Herramientas de renta', activa: true },
  ]);
});
