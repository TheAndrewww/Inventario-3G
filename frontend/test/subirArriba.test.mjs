// N.º 38 (junta del 5-dic-2026) · «Subir producción» arriba del tablero, con la lista de obras
// (TALLER_SUBIR_PRODUCCION_ARRIBA). Apagado (o sin el permiso), el encabezado del tablero queda como hoy: sin botones
// secundarios y sin el cajón. Encendido, el botón abre la lista de obras; al elegir una sale lo MISMO que en la ventana de
// la obra (área, soltar los PDF). Se pinta de verdad (esbuild + react-dom/server) con el servidor de mentira.
// Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { obrasParaSubir } from '../src/rediseno2/produccion/reglasSubida.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

const OBRAS = [
  { id: 1, nombre: 'OBRA ZETA', cliente: 'CLIENTE 1', etapa_actual: 'diseno', tipo_proyecto: 'A' },
  { id: 2, nombre: 'Obra Álamo', cliente: 'CLIENTE 2', etapa_actual: 'produccion', tipo_proyecto: 'B' },
  { id: 3, nombre: 'OBRA CERRADA', etapa_actual: 'completado', tipo_proyecto: 'A' },
  { id: 4, nombre: 'MANTENIMIENTO SIN EXTENSIVO', etapa_actual: 'diseno', tipo_proyecto: 'MTO', es_extensivo: false },
  { id: 5, nombre: 'MANTENIMIENTO EXTENSIVO', etapa_actual: 'compras', tipo_proyecto: 'MTO', es_extensivo: true },
  { id: 6, nombre: 'OBRA PREMIUM', etapa_actual: 'diseno', tipo_proyecto: 'MTO', es_premium: true },
  { id: 7, nombre: 'OBRA BORRADA', etapa_actual: 'diseno', activo: false },
];

describe('obrasParaSubir', () => {
  it('solo las que pasan por producción, activas y sin cerrar, de la A a la Z', () => {
    assert.deepEqual(obrasParaSubir(OBRAS).map((p) => p.id), [5, 2, 1]);
    assert.deepEqual(obrasParaSubir(null), []);
  });
  it('la búsqueda no ve acentos ni mayúsculas y mira nombre y cliente', () => {
    assert.deepEqual(obrasParaSubir(OBRAS, 'alamo').map((p) => p.id), [2]);
    assert.deepEqual(obrasParaSubir(OBRAS, 'cliente 1').map((p) => p.id), [1]);
    assert.deepEqual(obrasParaSubir(OBRAS, '  obra   zeta ').map((p) => p.id), [1]);
    assert.deepEqual(obrasParaSubir(OBRAS, 'no existe'), []);
  });
});

// ---------- pintado ----------

const STUBS = {
  // El cajón de verdad usa un portal (no se pinta en el servidor): aquí solo sus hijos
  'piezas/Cajon': `import { createElement as h } from 'react';
    export const Cajon = ({ abierto, etiqueta, children }) => (abierto ? h('div', { 'data-cajon': etiqueta }, children) : null);
    export const CajonCabecera = ({ titulo, dato }) => h('header', null, h('h2', null, titulo), dato ? h('span', null, dato) : null);
    export const CajonCuerpo = ({ children }) => h('div', null, children);
    export const SeccionCajon = ({ titulo, children }) => h('section', null, h('h3', { className: 'r2-seccion-cajon-titulo' }, titulo), children);`,
  'produccion.service': 'export const obtenerCarpetaProduccion = async () => ({ data: globalThis.__carpeta });',
  'subirProduccion.service': 'export const subirProduccion = async () => ({}); export const estadoSubirProduccion = async () => ({});',
  // Para el tablero: lo de afuera anota sus props
  fundacion: `import { createElement as h } from 'react';
    export const Pagina = ({ children }) => h('main', null, children);
    export const EncabezadoPagina = (p) => { globalThis.__enc = p; return h('header', null, (p.secundarias || []).map((s) => h('button', { key: s.texto }, s.texto)), p.extra || null); };
    export const Boton = (p) => h('button', { 'aria-label': p['aria-label'], 'data-nivel': p.nivel }, p.children);
    // 11-dic-2026 · Mostrar la revisión en el mismo montaje del tablero.
    export const Seccion = ({ titulo, accion, children }) => h('section', null, h('h2', null, titulo), accion, children);
    export const Nota = ({ children }) => h('p', null, children);
    export const BarraFiltros = () => null; export const Cargando = () => null; export const Vacio = () => null; export const ErrorCarga = () => null;
    export const plural = (n, a, b) => (n === 1 ? '1 ' + a : n + ' ' + b); export const numero = (n) => String(n);
    export const clases = (...c) => c.filter(Boolean).join(' '); export const useEsCelular = () => globalThis.__celular === true;`,
  useSubirProduccion: 'export const useSubirProduccion = () => globalThis.__subida;',
  CajonSubirProduccionMentira: `export const CajonSubirProduccion = (p) => { globalThis.__cajon = p; return null; };`,
  ProyectoCarpetaModal: 'export default () => null;',
  marcoDireccion: 'export const marco = { suscribir: () => () => {}, enDireccion: () => !!globalThis.__direccion };',
  ProyectoTimeline: `import { createElement as h } from 'react';
    export default ({ Fila, proyecto }) => Fila ? h(Fila, { proyecto, pie: h('button', null, 'Pausar'), acciones: h('button', null, 'Pausar'), alMoverEtapa: () => {} }) : h('div', null, 'Tarjeta de Planta');`,
  TiraFiltrosObras: 'export const TiraFiltrosObras = () => null;',
  DialogoOrdenFiltros: 'export const DialogoOrdenFiltros = () => null;',
  CajonNuevoProyecto: 'export const CajonNuevoProyecto = () => null;',
};

const empaquetar = async (contenido, cambiar) => {
  const { build } = createRequire(join(RAIZ, 'package.json'))('esbuild');
  const r = await build({
    stdin: { contents: contenido, resolveDir: RAIZ, loader: 'jsx' },
    bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    loader: { '.js': 'jsx', '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
    define: { 'import.meta.env': '{}' },
    banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(join(RAIZ, 'package.json'))});` },
    plugins: [{
      name: 'piezas-de-mentira',
      setup(b) {
        b.onResolve({ filter: /.*/ }, (a) => {
          const clave = cambiar(a.path, a.importer);
          return clave ? { path: clave, namespace: 'mentira' } : undefined;
        });
        b.onLoad({ filter: /.*/, namespace: 'mentira' }, (a) => ({ contents: STUBS[a.path], loader: 'jsx', resolveDir: RAIZ }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`);
};

let pintarCajon;
let pintarTablero;
before(async () => {
  ({ pintarCajon } = await empaquetar(`import { renderToStaticMarkup } from 'react-dom/server';
    import { createElement } from 'react';
    import { CajonSubirProduccion } from './src/rediseno2/produccion/CajonSubirProduccion.jsx';
    export const pintarCajon = (p) => renderToStaticMarkup(createElement(CajonSubirProduccion, p));`,
  (ruta) => (/fundacion\/piezas\/Cajon$/.test(ruta) ? 'piezas/Cajon'
    : /produccion\.service$/.test(ruta) ? 'produccion.service'
      : /subirProduccion\.service$/.test(ruta) ? 'subirProduccion.service' : null)));
  ({ pintarTablero } = await empaquetar(`import { renderToStaticMarkup } from 'react-dom/server';
    import { createElement } from 'react';
    import VistaTablero from './src/rediseno2/produccion/VistaTablero.jsx';
    import { MemoryRouter } from 'react-router-dom';
    export const pintarTablero = (p) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(VistaTablero, p)));`,
  (ruta, importador) => {
    if (!/VistaTablero\.jsx$/.test(importador || '')) return null;
    if (ruta === '../fundacion') return 'fundacion';
    if (ruta === '../../marco/enMarco') return 'marcoDireccion';
    if (ruta === './CajonSubirProduccion') return 'CajonSubirProduccionMentira';
    const nombre = ['useSubirProduccion', 'ProyectoCarpetaModal', 'ProyectoTimeline', 'TiraFiltrosObras', 'DialogoOrdenFiltros', 'CajonNuevoProyecto']
      .find((n) => ruta.endsWith(n));
    return nombre || null;
  }));
});

const TABLERO = {
  usuario: { id: 9 }, esAlmacen: false, proyectos: [], proyectosVisibles: OBRAS, proyectosFiltrados: [], estadisticas: {}, loading: false,
  sincronizando: false, ultimaSync: null, cargarDatos() {}, filtro: 'todos', setFiltro() {}, busqueda: '', setBusqueda() {},
  opciones: [], modalOpen: false, setModalOpen() {}, proyectoCarpeta: null, setProyectoCarpeta() {},
  claveOrdenFiltros: () => 'x', ordenarOpciones: (o) => o,
};
const tablero = (subida, extra = {}, celular = false) => {
  globalThis.__celular = celular;
  globalThis.__subida = subida;
  globalThis.__enc = null;
  globalThis.__cajon = null;
  return pintarTablero({ ...TABLERO, ...extra });
};

// 2-ene-2027 · La revisión de carpetas desaparece sin quitar el refresco de obras.
it('el tablero solo ofrece actualizar Drive cuando recibe la acción', () => {
  for (const sincronizarDrive of [() => {}, null]) {
    tablero({ activo: false }, { sincronizarDrive });
    const textos = globalThis.__enc.masAcciones.map(a => a?.texto);
    assert.equal(textos.includes('Actualizar carpetas de Drive'), Boolean(sincronizarDrive));
    assert.ok(textos.includes('Traer obras del Índice'));
  }
});

// 11-dic-2026 · La sección aparece únicamente cuando el servidor habilita la revisión.
it('Muestra las propuestas pendientes solo con la bandera del servidor', () => {
  const subida = { activo: false };
  assert.doesNotMatch(tablero(subida), /Propuestas pendientes/);
  const html = tablero(subida, { correccionesTaller: true });
  assert.match(html, /<h2>Propuestas pendientes<\/h2>/);
  assert.match(html, /Actualizar propuestas/);
});

describe('el tablero con el botón de arriba APAGADO queda como hoy', () => {
  it('sin «Subir producción» en el encabezado (secundarias vacías, como hoy) y sin el cajón', () => {
    for (const subida of [
      { activo: false, puedeSubir: false, arriba: false },
      { activo: true, puedeSubir: true, arriba: false },
      { activo: true, puedeSubir: false, arriba: true },
      { activo: false, puedeSubir: false, arriba: false, cargando: true },
    ]) {
      const html = tablero(subida);
      assert.ok(!html.includes('Subir producción'), JSON.stringify(subida));
      assert.deepEqual(globalThis.__enc.secundarias, []);
      assert.equal(globalThis.__cajon, null);
      assert.equal(globalThis.__enc.principal.texto, 'Nuevo proyecto');
      assert.equal(globalThis.__enc.extra, undefined);
    }
    tablero({ activo: true, puedeSubir: true, arriba: false }, {}, true);
    assert.deepEqual([globalThis.__enc.secundarias, globalThis.__enc.extra], [[], undefined], 'en celular tampoco');
  });
  it('almacén nunca lo ve', () => {
    tablero({ activo: true, puedeSubir: true, arriba: true }, { esAlmacen: true });
    assert.deepEqual(globalThis.__enc.secundarias, []);
    assert.equal(globalThis.__cajon, null);
  });
});

describe('el tablero con el botón de arriba ENCENDIDO', () => {
  it('«Subir producción» junto a «Nuevo proyecto»; el cajón recibe las obras del tablero y vuelve a leer el tablero al subir', () => {
    const cargarDatos = () => {};
    const html = tablero({ activo: true, puedeSubir: true, arriba: true, maxMB: 25, maxArchivos: 10 }, { cargarDatos });
    assert.match(html, /<button>Subir producción<\/button>/);
    assert.equal(globalThis.__enc.secundarias.length, 1);
    assert.equal(globalThis.__enc.principal.texto, 'Nuevo proyecto');
    assert.equal(globalThis.__cajon.abierto, false);
    assert.equal(globalThis.__cajon.obras, OBRAS);
    assert.equal(globalThis.__cajon.alSubir, cargarDatos);
    assert.equal(globalThis.__cajon.maxArchivos, 10);
  });
  it('en celular va a la vista (corto, «Subir»), no escondido en el menú «⋯» con las secundarias', () => {
    const html = tablero({ activo: true, puedeSubir: true, arriba: true, maxMB: 25, maxArchivos: 10 }, {}, true);
    assert.deepEqual(globalThis.__enc.secundarias, [], 'en celular las secundarias se van al menú «⋯»');
    assert.match(html, /<button aria-label="Subir producción" data-nivel="contorno">Subir<\/button>/);
    assert.equal(globalThis.__enc.principal.corto, 'Nuevo');
  });
});

describe('el cajón «Subir producción»', () => {
  it('cerrado no pinta nada; abierto enseña la lista de obras (sin las que no pasan por producción) con su buscador', () => {
    assert.equal(pintarCajon({ abierto: false, obras: OBRAS }), '');
    const html = pintarCajon({ abierto: true, obras: OBRAS });
    assert.match(html, /<h2>Subir producción<\/h2><span>Elige la obra<\/span>/);
    assert.match(html, /aria-label="Buscar obra"/);
    const orden = ['MANTENIMIENTO EXTENSIVO', 'Obra Álamo', 'OBRA ZETA'].map((n) => html.indexOf(n));
    assert.ok(orden.every((i) => i > 0) && orden[0] < orden[1] && orden[1] < orden[2]);
    for (const fuera of ['OBRA CERRADA', 'MANTENIMIENTO SIN EXTENSIVO', 'OBRA PREMIUM', 'OBRA BORRADA']) assert.ok(!html.includes(fuera), fuera);
    assert.match(html, /aria-label="Subir producción a OBRA ZETA"/);
  });
  it('sin obras lo dice', () => {
    assert.match(pintarCajon({ abierto: true, obras: [] }), /No hay obras para subir producción/);
  });
  it('con una obra elegida: su nombre arriba, «Elegir otra obra» y lo mismo de la ventana de la obra (primero, mientras abre su carpeta)', () => {
    const html = pintarCajon({ abierto: true, obras: OBRAS, elegidaInicial: OBRAS[0] });
    assert.match(html, /<h2>Subir producción<\/h2><span>OBRA ZETA<\/span>/);
    assert.match(html, /Elegir otra obra/);
    assert.match(html, /Abriendo la carpeta de la obra…/, 'nunca la zona para subir con los archivos de otra obra');
    assert.ok(!html.includes('Suelta aquí los PDF'));
    assert.ok(!html.includes('Buscar obra'));
  });
});

it('Dirección abre en Lista y en Tarjetas conserva carpeta, avance, plazo y controles. El tablero independiente sigue usando tarjetas', () => {
  const obra = { ...OBRAS[1], fecha_limite: '2026-12-15', diasRestantes: -1, tiene_manufactura: true,
    porcentaje: 70, manufactura_completado: true, tiene_herreria: true, herreria_armado_completado: true,
    _fechaCalendario: true, _fechaIndice: '2026-12-18', _fechaInstalacion: '2026-12-16' };
  const datos = { proyectos: [obra], proyectosFiltrados: [obra], proyectosVisibles: [obra] };
  const pintar = () => tablero({ activo: false }, datos);
  assert.match(pintar(), /Tarjeta de Planta/);
  try {
    globalThis.__direccion = true;
    // 21-dic-2026 (el dueño: «la vista de Producción debe ser la de lista»): abre en Lista, con su plazo y sus acciones.
    const lista = pintar();
    assert.doesNotMatch(lista, /Soldadura · Terminada/, 'en Lista no va el detalle de la tarjeta');
    assert.match(lista, /Obra Álamo/);
    assert.match(lista, /70%/);
    assert.match(lista, /Fecha máxima/);
    assert.equal(lista.match(/r2-dir-encabezado/g).length, 1, 'los nombres de las etapas, una sola vez por grupo');
    // 2-ene-2027 (el dueño): las etapas se ven sin tocar nada; cada una es su botón.
    // Y también las acciones: nada que desplegar.
    assert.match(lista, /<div class="r2-dir-acciones"><button>Pausar/);
    assert.match(lista, /aria-label="Volver a abrir Manufactura de Obra Álamo"/);
    assert.match(lista, /aria-label="Completar Herrería de Obra Álamo"/);
    assert.doesNotMatch(lista, /aria-expanded|hidden=""/);
    assert.doesNotMatch(lista, /Etapas y acciones/);
    const html = tablero({ activo: false }, { ...datos, vistaInicial: 'tarjetas' });
    assert.match(html, /Abrir carpeta de Obra Álamo/);
    assert.match(html, /<progress .*value="70"/);
    assert.match(html, /Soldadura · Terminada/);
    assert.match(html, /Pintura · En curso/);
    assert.match(html, /18 dic.*15 dic.*16 dic/);
    assert.match(html, /1 día tarde/);
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, /Etapas y acciones/);
    assert.match(html, /aria-haspopup="dialog"/);
    assert.match(html, /Entrega en taller/);
    assert.match(html, /Fecha máxima/);
    assert.match(html, /Cita/);
  } finally {
    delete globalThis.__direccion;
  }
});
