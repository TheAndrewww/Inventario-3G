// Junta con Isa del 5-dic-2026, n.º 3 (parte del Taller) · el calendario del Taller es solo para ver; las fechas se mueven
// en la agenda de Operación (TALLER_CALENDARIO_SOLO_VER, servidor). Apagada, el encabezado del calendario queda como hoy
// (sin ayuda y sin botones secundarios). Encendida: en los meses que salen de la agenda de Operación (fuente 'operacion')
// dice «Solo para ver…» y a administración le da el botón a la agenda; en los de la hoja CALENDARIO (que se siguen moviendo
// en la hoja, p. ej. diciembre de 2026) no dice nada.
// El calendario se pinta de verdad (esbuild + react-dom/server) con lo de afuera de mentira.
// Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerSoloVer, encabezadoSoloVer, TEXTO_SOLO_VER, TEXTO_BOTON_AGENDA } from '../src/rediseno2/gestion/soloVer.js';
import { comoAbre, esLigaExterna } from '../src/rediseno2/fundacion/piezas/comoAbre.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIGA = 'https://operacion.3gvelarias.com/agenda';

describe('lo que dice el servidor', () => {
  it('solo `activo: true` enciende; la liga solo si es de 3gvelarias.com por https', () => {
    assert.deepEqual(leerSoloVer({ activo: true, liga: LIGA }), { activo: true, liga: LIGA });
    assert.deepEqual(leerSoloVer({ activo: true, liga: null }), { activo: true, liga: null });
    assert.deepEqual(leerSoloVer({ activo: true, liga: 'https://otro-sitio.com/agenda' }), { activo: true, liga: null });
    assert.deepEqual(leerSoloVer({ activo: true, liga: 'http://operacion.3gvelarias.com/agenda' }), { activo: true, liga: null });
    assert.deepEqual(leerSoloVer({ activo: 'si', liga: LIGA }), { activo: false, liga: null });
    assert.deepEqual(leerSoloVer(undefined), { activo: false, liga: null });
  });
  it('encabezado: apagado = sin ayuda y sin botones (lo de hoy); encendido en un mes de Operación = el aviso y, con liga, el botón', () => {
    assert.deepEqual(encabezadoSoloVer({ activo: false, liga: null }, null, 'operacion'), { ayuda: undefined, secundarias: [] });
    assert.deepEqual(encabezadoSoloVer(null, null, 'operacion'), { ayuda: undefined, secundarias: [] });
    assert.deepEqual(encabezadoSoloVer({ activo: true, liga: null }, null, 'operacion'), { ayuda: TEXTO_SOLO_VER, secundarias: [] });
    const icono = () => null;
    assert.deepEqual(encabezadoSoloVer({ activo: true, liga: LIGA }, icono, 'operacion'),
      { ayuda: TEXTO_SOLO_VER, secundarias: [{ texto: TEXTO_BOTON_AGENDA, icono, href: LIGA }] });
  });
  it('encendido en un mes de la hoja (o sin saber de dónde salió): nada, porque ese mes se sigue moviendo en la hoja', () => {
    for (const fuente of [undefined, null, 'hoja', 'vacio', 'fuera']) {
      assert.deepEqual(encabezadoSoloVer({ activo: true, liga: LIGA }, null, fuente), { ayuda: undefined, secundarias: [] }, String(fuente));
    }
  });
});

// ---------- el calendario, pintado ----------

const STUBS = {
  fundacion: `import { createElement as h } from 'react';
    const nada = () => null;
    export const Pagina = ({ children }) => h('main', null, children);
    export const EncabezadoPagina = (p) => { globalThis.__enc = p; return h('header', null, p.ayuda ? h('p', null, p.ayuda) : null,
      (p.secundarias || []).map((s) => h('a', { key: s.texto, href: s.href }, s.texto))); };
    export const Boton = nada; export const BotonIcono = nada; export const Segmentado = nada; export const FiltroMenu = nada;
    export const Tabla = nada; export const Cargando = nada; export const ErrorCarga = nada; export const Vacio = nada; export const TipoTrabajo = nada;
    export const useAnchoR2 = () => 'escritorio';
    export const horaCorta = () => ''; export const fechaExacta = () => ''; export const plural = (n, a, b) => (n === 1 ? '1 ' + a : n + ' ' + b);
    export const clases = (...c) => c.filter(Boolean).join(' ');`,
  useCalendarioSoloVer: 'export const useCalendarioSoloVer = () => globalThis.__soloVer;',
  useTallerCalendario: 'export const useTallerCalendario = () => [];',
  AuthContext: "export const useAuth = () => ({ user: { id: 1, rol: 'administrador' } });",
  Sidebar: 'export const rolPuedeVer = () => false;',
  ProyectoVentasModal: 'export default () => null;',
  SemanaCalendario: 'export default () => null;',
  VistaCalendarioTv: 'export default () => null;',
};

let pintar;
before(async () => {
  const { build } = createRequire(join(RAIZ, 'package.json'))('esbuild');
  const r = await build({
    stdin: {
      contents: `import { renderToStaticMarkup } from 'react-dom/server';
        import { createElement } from 'react';
        import { MemoryRouter } from 'react-router-dom';
        import VistaCalendario from './src/rediseno2/gestion/VistaCalendario.jsx';
        export const pintar = (p) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(VistaCalendario, p)));`,
      resolveDir: RAIZ, loader: 'jsx',
    },
    bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    loader: { '.js': 'jsx', '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
    define: { 'import.meta.env': '{}' },
    banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(join(RAIZ, 'package.json'))});` },
    plugins: [{
      name: 'piezas-de-mentira',
      setup(b) {
        b.onResolve({ filter: /.*/ }, (a) => {
          if (!/VistaCalendario\.jsx$/.test(a.importer || '')) return undefined;
          if (a.path === '../fundacion') return { path: 'fundacion', namespace: 'mentira' };
          const clave = Object.keys(STUBS).find((k) => k !== 'fundacion' && a.path.endsWith(k));
          return clave ? { path: clave, namespace: 'mentira' } : undefined;
        });
        b.onLoad({ filter: /.*/, namespace: 'mentira' }, (a) => ({ contents: STUBS[a.path], loader: 'jsx', resolveDir: RAIZ }));
      },
    }],
  });
  ({ pintar } = await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`));
});

const PROPS = {
  mesActual: 'ENERO', setMesActual() {}, cambiarMes() {}, calendario: null, calendarioSiguienteMes: null, calendarioMesAnterior: null,
  distribucionEquipos: null, loading: false, ultimaActualizacion: null, horaActual: new Date(2027, 0, 11, 9, 0),
  escala: 100, escalaNormal: 100, aumentarEscala() {}, reducirEscala() {}, aumentarEscalaNormal() {}, reducirEscalaNormal() {},
  mostrarControles: false, proyectoSeleccionado: null, setProyectoSeleccionado() {}, modoPantallaCompleta: false,
  togglePantallaCompleta() {}, cargarCalendario() {}, errorCarga: null,
};
// Un mes como lo manda el servidor: de la agenda de Operación (fuente 'operacion') o de la hoja (sin fuente)
const MES = (fuente) => ({ mes: 'ENERO', anio: 2027, semanas: [], proyectos: [], ...(fuente ? { fuente } : {}) });
const calendario = (soloVer, mes = MES('operacion')) => { globalThis.__soloVer = soloVer; globalThis.__enc = null; return pintar({ ...PROPS, calendario: mes }); };

describe('el calendario del Taller', () => {
  it('APAGADO: el encabezado de hoy (sin ayuda, sin botones secundarios)', () => {
    const html = calendario({ activo: false, liga: null });
    assert.equal(globalThis.__enc.ayuda, undefined);
    assert.deepEqual(globalThis.__enc.secundarias, []);
    assert.equal(globalThis.__enc.titulo, 'Calendario');
    assert.ok(!html.includes('Solo para ver'));
  });
  it('ENCENDIDO para administración: «Solo para ver…» y el botón a la agenda de Operación (en la misma pestaña)', () => {
    const html = calendario({ activo: true, liga: LIGA });
    assert.equal(globalThis.__enc.ayuda, TEXTO_SOLO_VER);
    assert.match(html, /<a href="https:\/\/operacion\.3gvelarias\.com\/agenda">Mover en el calendario de Operación<\/a>/);
    assert.equal(globalThis.__enc.secundarias[0].nuevaPestana, undefined);
  });
  it('ENCENDIDO para los demás: solo el aviso', () => {
    const html = calendario({ activo: true, liga: null });
    assert.match(html, /Solo para ver\. Las fechas se mueven en el calendario de Operación\./);
    assert.deepEqual(globalThis.__enc.secundarias, []);
  });
  it('ENCENDIDO en un mes que sale de la hoja CALENDARIO (diciembre de 2026, o la agenda apagada o en ensayo): el encabezado de hoy', () => {
    for (const mes of [MES(null), null]) {
      const html = calendario({ activo: true, liga: LIGA }, mes);
      assert.equal(globalThis.__enc.ayuda, undefined);
      assert.deepEqual(globalThis.__enc.secundarias, []);
      assert.ok(!html.includes('Solo para ver'));
    }
  });
});

// En el celular el botón «Mover en la agenda de Operación» se va al menú «⋯» (MenuAcciones): ahí tiene que ser una liga
// real a Operación, no una ruta de esta app (antes terminaba en el Inicio del Taller).
describe('«Más acciones» (celular): una liga a otro sitio', () => {
  it('https sin nuevaPestana es una liga real en la misma pestaña (no una ruta de la app); lo demás como hoy', () => {
    assert.equal(comoAbre({ texto: 'Mover en la agenda de Operación', href: 'https://operacion.3gvelarias.com/agenda' }), 'liga');
    assert.equal(comoAbre({ texto: 'TV', href: '/produccion-tv?diseno=3g', nuevaPestana: true }), 'aparte');
    assert.equal(comoAbre({ texto: 'Ver', href: '/compras' }), 'ruta');
    assert.equal(comoAbre({ texto: 'Hacer', alHacer() {} }), 'accion');
    assert.equal(comoAbre({ texto: 'Apagada', href: 'https://operacion.3gvelarias.com/agenda', deshabilitado: true }), 'accion');
    assert.equal(esLigaExterna('/calendario'), false);
    assert.equal(esLigaExterna('HTTPS://x.com'), true);
  });
});
