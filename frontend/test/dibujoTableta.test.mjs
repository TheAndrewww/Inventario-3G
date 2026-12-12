// TAL-07 (11-dic-2026) · Se prueba la selección de fotos y el formulario que comparten la obra y el tablero.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { nombreEnCarpeta, revisarArchivos } from '../src/rediseno2/produccion/reglasSubida.js';

const FOTOS = { imagenes: true };
const LIGA = 'dibujo-prueba://abrir';

test('un JPG conserva el rechazo de hoy y solo con fotos se guarda como PDF', () => {
  const jpg = { name: 'foto.jpg', type: 'image/jpeg', size: 32 };
  assert.equal(revisarArchivos('manufactura', [jpg])[0].problema, 'No es PDF');
  assert.equal(nombreEnCarpeta('manufactura', jpg.name), 'MANUFACTURA - foto.jpg.pdf');
  const [revisado] = revisarArchivos('manufactura', [jpg], FOTOS);
  assert.equal(revisado.problema, null);
  assert.equal(revisado.nombreEnCarpeta, 'MANUFACTURA - foto.pdf');
  assert.equal(nombreEnCarpeta('manufactura', jpg.name, FOTOS), 'MANUFACTURA - foto.pdf');
});

test('con fotos se acepta el tipo o la extensión y se aplica el límite de tamaño', () => {
  const archivos = [
    { name: 'foto.PNG', type: '', size: 16 },
    { name: 'otra', type: 'image/jpeg', size: 16 },
    { name: 'foto.gif', type: 'image/gif', size: 16 },
    { name: 'grande.JPEG', type: '', size: 25 * 1024 * 1024 + 1 },
  ];
  const revisados = revisarArchivos('manufactura', archivos, FOTOS);
  assert.deepEqual(revisados.map((r) => r.problema), [null, null, 'No es PDF, JPG ni PNG', 'Pesa más de 25 MB']);
  assert.deepEqual(revisados.slice(0, 2).map((r) => r.nombreEnCarpeta), ['MANUFACTURA - foto.pdf', 'MANUFACTURA - otra.pdf']);
});

// TAL-07 (11-dic-2026) · Se pinta el formulario sin navegador ni peticiones para verificar el selector y la liga.
test('el selector y el acceso de dibujo solo cambian cuando se ofrecen fotos', async () => {
  const require = createRequire(import.meta.url);
  const { build } = require('esbuild');
  const raiz = fileURLToPath(new URL('../', import.meta.url));
  const resultado = await build({
    stdin: {
      contents: `import { renderToStaticMarkup } from 'react-dom/server';
        import { createElement } from 'react';
        import { SubirProduccion } from './src/rediseno2/produccion/SubirProduccion.jsx';
        export const pintar = (props) => renderToStaticMarkup(createElement(SubirProduccion, props));`,
      resolveDir: raiz,
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
    loader: { '.css': 'empty' },
    plugins: [{
      name: 'subida-de-prueba',
      setup(b) {
        b.onResolve({ filter: /subirProduccion\.service$/ }, () => ({ path: 'subida', namespace: 'prueba' }));
        b.onLoad({ filter: /.*/, namespace: 'prueba' }, () => ({ contents: 'export const subirProduccion = async () => ({});' }));
      },
    }],
  });
  const modulo = { exports: {} };
  new Function('require', 'module', 'exports', resultado.outputFiles[0].text)(require, modulo, modulo.exports);
  const { pintar } = modulo.exports;

  const apagada = pintar({});
  assert.equal(pintar({ imagenes: false, dibujoApp: LIGA }), apagada);
  assert.match(apagada, /accept="application\/pdf,\.pdf"/);
  assert.match(apagada, /Suelta aquí los PDF o toca para elegirlos/);
  assert.doesNotMatch(apagada, /Dibujar a mano/);

  const sinLiga = pintar(FOTOS);
  assert.match(sinLiga, /accept="application\/pdf,\.pdf,image\/jpeg,\.jpg,\.jpeg,image\/png,\.png"/);
  assert.match(sinLiga, /PDF o foto del dibujo \(JPG o PNG\)/);
  assert.doesNotMatch(sinLiga, /Dibujar a mano/);
  assert.match(pintar({ ...FOTOS, dibujoApp: LIGA }), /href="dibujo-prueba:\/\/abrir" target="_blank" rel="noopener noreferrer"[^>]*>.*Dibujar a mano/);
});
