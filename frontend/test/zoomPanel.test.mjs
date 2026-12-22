// 21-dic-2026 (el dueño: «el ajuste del zoom en todos los paneles») · El zoom «Aa − 100 % +» de Planta: mismos pasos que
// Oficina y Dirección, guardado por cuenta y montado una sola vez en las pantallas internas. Correr: `npm test` desde frontend/.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PASOS_ZOOM, claveZoom, leerZoom, guardarZoom, siguienteZoom } from '../src/rediseno2/fundacion/zoom/zoomPanel.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (ruta) => readFileSync(join(RAIZ, ruta), 'utf8');
const almacenFalso = (inicial = {}) => {
  const datos = new Map(Object.entries(inicial));
  return { datos, getItem: (k) => (datos.has(k) ? datos.get(k) : null), setItem: (k, v) => datos.set(k, String(v)) };
};

describe('zoom del panel (Planta)', () => {
  it('usa los mismos pasos que el Inicio', () => {
    assert.deepEqual(PASOS_ZOOM, [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6]);
  });

  it('sube, baja, se detiene en las orillas y regresa a 100 %', () => {
    assert.equal(siguienteZoom(1, 1), 1.1);
    assert.equal(siguienteZoom(1, -1), 0.9);
    assert.equal(siguienteZoom(1.6, 1), 1.6);
    assert.equal(siguienteZoom(0.8, -1), 0.8);
    assert.equal(siguienteZoom(1.4, 0), 1);
    assert.equal(siguienteZoom(3, 1), 1.1);
  });

  it('se guarda por cuenta y lo desconocido vale 100 %', () => {
    const a = almacenFalso();
    guardarZoom(a, 'ana@3g', 1.25);
    assert.equal(a.datos.get('3g-planta-zoom:ana@3g'), '1.25');
    assert.equal(leerZoom(a, 'ana@3g'), 1.25);
    assert.equal(leerZoom(a, 'otro@3g'), 1);
    assert.equal(leerZoom(almacenFalso({ [claveZoom('x')]: '7' }), 'x'), 1);
    assert.equal(leerZoom({ getItem: () => { throw new Error('sin almacenamiento'); } }, 'x'), 1);
    assert.equal(leerZoom(null, 'x'), 1);
  });

  it('se monta en el armazón de las pantallas internas (también en pantalla completa) y no en el marco', () => {
    const app = leer('src/App.jsx');
    assert.match(app, /<PrivateRoute>[\s\S]*<DashboardLayout \/>[\s\S]*<\/PrivateRoute>/);
    assert.doesNotMatch(app, /ZoomPanel/);
    const capa = leer('src/components/layout/DashboardLayout.jsx');
    assert.equal(capa.match(/<ZoomPanel \/>/g)?.length, 2);
    assert.ok(capa.indexOf('if (enMarco) return <ArmazonMarco />;') < capa.indexOf('<ZoomPanel />'));
  });

  it('el contenido y las ventanas crecen; el control se oculta al imprimir', () => {
    const css = leer('src/rediseno2/fundacion/zoom/zoom-panel.css');
    assert.match(css, /#r2-contenido,[\s\S]*body > \.r2-capa \{ zoom: var\(--zoom-panel, 1\); \}/);
    assert.match(css, /@media print \{ #zoom-panel \{ display: none; \} \}/);
  });
});
