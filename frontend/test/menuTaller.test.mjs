// 10-dic-2026 · Comprueba el riel, las pestañas y la barra del celular con la bandera apagada y encendida.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './src/rediseno2/fundacion/armazon/menuR2.js';
      export { armarInicio } from './src/rediseno2/inicio/vistaUnica.js';`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { rielR2, pestanasDeRuta, inferiorR2, rutaDeMenuR2, armarInicio } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
);

const ACTIVO = { activo: true };
const CALIDAD = { activo: true, calidad: true };
const ROLES = ['administrador', 'almacen', 'compras', 'diseñador', 'encargado', 'ventas', 'operador'];
const riel = (rol, menu) => rielR2(rol, undefined, new Set(), menu);
const grupo = (grupos, id) => grupos.find((g) => g.id === id);
const rutasDe = (grupos, id) => grupo(grupos, id)?.items.flatMap((i) => i.rutas) || [];
const pestañas = (ruta, rol, menu) => pestanasDeRuta(ruta, rol, undefined, menu).pestanas;

test('apagada conserva las ligas y pestañas de siempre en todos los roles', () => {
  const apagada = { activo: false, ocultarCalendario: true, calidad: true };
  for (const rol of ROLES) {
    assert.deepEqual(riel(rol, apagada), riel(rol));
    assert.deepEqual(inferiorR2(rol, riel(rol, apagada), apagada), inferiorR2(rol, riel(rol)));
  }
  const grupos = riel('administrador', apagada);
  assert.ok(rutasDe(grupos, 'compras').includes('/recepcion-mercancia'));
  assert.ok(rutasDe(grupos, 'administracion').includes('/reportes'));
  assert.ok(rutasDe(grupos, 'administracion').includes('/control-campana'));
  assert.ok(rutasDe(grupos, 'almacen').includes('/procesamiento-masivo'));
  assert.deepEqual(rutasDe(grupos, 'calendario'), ['/calendario']);
  assert.deepEqual(pestañas('/produccion', 'administrador', apagada), []);
  assert.equal(rutaDeMenuR2('/produccion', '?vista=calidad', apagada), '/produccion');
});

test('Recepción se mueve a Almacén y se conserva en su barra del celular', () => {
  const grupos = riel('almacen', ACTIVO);
  assert.ok(rutasDe(grupos, 'almacen').includes('/recepcion-mercancia'));
  assert.ok(!rutasDe(grupos, 'compras').includes('/recepcion-mercancia'));
  assert.ok(!rutasDe(riel('compras', ACTIVO), 'almacen').includes('/recepcion-mercancia'));
  assert.ok(inferiorR2('almacen', grupos, ACTIVO).some((i) => i.destino === '/recepcion-mercancia'));
});

test('Tablero, Herramienta y Consumo agrupan las pantallas con sus roles originales', () => {
  for (const rol of ['administrador', 'almacen']) {
    assert.deepEqual(pestañas('/produccion', rol, ACTIVO).map((p) => p.ruta), ['/produccion', '/avance-produccion']);
    assert.equal(pestañas('/avance-produccion', rol, ACTIVO).find((p) => p.activa).texto, 'Avance por área');
  }
  assert.deepEqual(pestañas('/produccion', 'diseñador', ACTIVO).map((p) => p.ruta), ['/produccion']);
  assert.ok(!rutasDe(riel('diseñador', ACTIVO), 'produccion').includes('/avance-produccion'));
  assert.deepEqual(pestañas('/camionetas', 'administrador', ACTIVO).map((p) => p.ruta), ['/camionetas', '/renta-herramientas']);
  assert.ok(!rutasDe(riel('almacen', ACTIVO), 'almacen').includes('/camionetas'));
  const grupos = riel('administrador', ACTIVO);
  assert.ok(grupo(grupos, 'compras').items[0].subitems.some((i) => i.etiqueta === 'Stock bajo y consumo'));
  assert.deepEqual(pestañas('/reportes', 'administrador', ACTIVO).map((p) => p.texto), ['Stock bajo', 'Consumo']);
  for (const rol of ROLES.filter((r) => r !== 'administrador')) {
    assert.deepEqual(pestañas('/reportes', rol, ACTIVO), []);
    assert.ok(!rutasDe(riel(rol, ACTIVO), 'compras').includes('/reportes'));
  }
});

test('Calidad reutiliza el tablero y la página de tabletas con los filtros de siempre', () => {
  const ruta = rutaDeMenuR2('/produccion', '?vista=calidad', CALIDAD);
  assert.deepEqual(pestañas(ruta, 'administrador', CALIDAD).map((p) => p.ruta), [ruta, '/calidad/tabletas']);
  assert.deepEqual(pestañas(ruta, 'almacen', CALIDAD).map((p) => p.ruta), [ruta]);
  assert.deepEqual(pestañas(ruta, 'diseñador', CALIDAD), []);
  assert.deepEqual(pestañas(ruta, 'administrador', ACTIVO), []);
  assert.ok(rutasDe(riel('administrador', CALIDAD), 'produccion').includes('/calidad/tabletas'));
});

test('el menú no duplica Fotos con IA y conserva Campaña para todos sus roles anteriores', () => {
  for (const rol of ROLES) {
    const anterior = riel(rol);
    const limpio = riel(rol, ACTIVO);
    assert.ok(!limpio.some((g) => rutasDe(limpio, g.id).includes('/procesamiento-masivo')));
    assert.equal(rutasDe(limpio, 'direccion').includes('/control-campana'), rutasDe(anterior, 'administracion').includes('/control-campana'));
  }
});

test('TAL-04 quita Calendario del riel, inicio y barra inferior solo cuando llega la selección', () => {
  const menu = { activo: true, ocultarCalendario: true };
  const grupos = riel('administrador', menu);
  assert.deepEqual(rutasDe(grupos, 'calendario'), []);
  assert.ok(!inferiorR2('administrador', grupos, menu).some((i) => i.destino === '/calendario'));
  assert.ok(!armarInicio({ rol: 'administrador', grupos }).secciones.some((g) => g.id === 'calendario'));
  for (const rol of ['administrador', 'encargado', 'diseñador', 'almacen', 'ventas']) {
    assert.deepEqual(rutasDe(riel(rol, ACTIVO), 'calendario'), ['/calendario']);
  }
});
