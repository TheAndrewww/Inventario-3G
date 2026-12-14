// 14-dic-2026 · Comprueba el diseño de oficina y el marco con ejemplos locales.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { before, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import postcss from 'postcss';

const require = createRequire(import.meta.url);
const raiz = fileURLToPath(new URL('../', import.meta.url));
const leer = (ruta) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');
const paquete = 'src/diseno-3g/';
const fundacion = 'src/rediseno2/fundacion/';
const escritorio = '(min-width: 861px)';
const raizDiseno = ':root[data-diseno="3g"]';

// 14-dic-2026 · Fija las huellas oficiales y las dos huellas con el nombre local.
it('trae el paquete 2.3.0 y los planos con las huellas aprobadas', () => {
  const huellas = {
    'diseno-3g.css': 'fc6a7994153ad5465c42dfc72ec2637e9afbd517167686f926838b05b9b3deac',
    'diseno-3g.js': '0961f645452495ca8bd10265f03eb3148fcbef73429914fb7fc4c9e8979f7b7e',
    'sistemas.json': '70109293dfe96e6e723dbefb73090e9333375bbb771ac90b9e7341300e279aec',
    'fondos/fondo-plano-a.svg': '21ae7a8614199f169dd5cbda97c202830d96726d592c4b1a08d99761548ea76e',
    'fondos/fondo-plano-b.svg': 'b2f43552e8937c6f5793cb14d56fc50eff8c5f681274d6e7faedbd372ca144bb',
  };
  for (const [archivo, huella] of Object.entries(huellas)) {
    const datos = readFileSync(new URL(`../${paquete}${archivo}`, import.meta.url));
    assert.equal(createHash('sha256').update(datos).digest('hex'), huella, archivo);
  }
  const catalogo = JSON.parse(leer(paquete + 'sistemas.json'));
  const document = {
    documentElement: { getAttribute: () => null, hasAttribute: () => false, setAttribute() {}, removeAttribute() {} },
    addEventListener() {}, querySelectorAll: () => [],
  };
  const window = { location: { pathname: '/', search: '' }, addEventListener() {} };
  runInNewContext(leer(paquete + 'diseno-3g.js'), { window, document });
  assert.equal(catalogo.version, '2.3.0');
  assert.equal(window.G3.version, '2.3.0');
  assert.equal(catalogo.sistemas.find(({ id }) => id === 'planta').nombre, 'Taller');
  assert.equal(window.G3.sistemas.find(({ id }) => id === 'planta').nombre, 'Taller');
});

// 14-dic-2026 · Revisa las declaraciones sin depender de cómo se parten sus líneas.
const hoja = (archivo) => postcss.parse(leer(archivo));
const base = hoja(fundacion + 'r2.css');
const vestido = hoja(fundacion + 'r2-vestido.css');

function mediaDe(nodo) {
  for (let padre = nodo; padre; padre = padre.parent) {
    if (padre.type === 'atrule' && padre.name === 'media') return padre.params;
  }
}

function tiene(hojaCss, selector, propiedad, valor, media) {
  let encontrada = false;
  hojaCss.walkDecls(propiedad, (d) => {
    if (d.parent.selectors?.some((s) => selector.test(s)) && d.value === valor && mediaDe(d) === media) {
      encontrada = true;
    }
  });
  assert.ok(encontrada, `${selector} · ${propiedad} = ${valor} (${media || 'sin rango'})`);
}

it('los márgenes, la barra, las píldoras y el foco usan los tokens del paquete', () => {
  tiene(base, /^:root\[data-diseno="3g"\]$/, '--r2-barra-alto', '72px', escritorio);
  tiene(base, /^:root\[data-diseno="3g"\]$/, '--r2-barra-alto', '56px');
  const pagina = /\s\.r2-pagina$/;
  tiene(base, pagina, 'padding', 'var(--g3-pagina-arriba) var(--r2-relleno) var(--g3-pagina-abajo)', escritorio);
  tiene(base, pagina, 'max-width', 'calc(var(--g3-pagina-ancho) + 2 * var(--r2-relleno))', escritorio);
  tiene(base, pagina, 'margin', '0', escritorio);
  tiene(base, /\.r2-marco\.g3-fondo-planos$/, '--g3-planos-izq', 'var(--r2-riel-ancho)', escritorio);
  for (const [zona, rango] of [[/\.r2-barra .*\.r2-pestana:is/, escritorio], [/\[data-g3-marco\].*\.r2-pestana:is/, undefined]]) {
    tiene(vestido, zona, 'background', 'var(--g3-primario-suave)', rango);
    tiene(vestido, zona, 'color', 'var(--g3-sobre-primario-suave)', rango);
  }
  tiene(vestido, /\.r2-barra .*\.r2-pestana::after$/, 'content', 'none', escritorio);
  tiene(vestido, /\[data-g3-marco\].*\.r2-pestana::after$/, 'content', 'none');
  tiene(vestido, /\[data-g3-marco\].* > \.r2-pestanas$/, 'position', 'static');
  tiene(base, /\[data-g3-marco\].*\.r2-columna--marco$/, '--r2-barra-alto', '0px');
  tiene(base, /\[data-g3-marco\].*\.r2-columna--marco$/, '--r2-relleno', 'var(--g3-pagina-x)');
  tiene(base, /:focus:not\(:focus-visible\)$/, 'outline', 'none');
  tiene(base, /:focus-visible$/, 'outline', '3px solid var(--g3-foco)');
});

// 14-dic-2026 · Los filtros en reposo dejan ver los planos y las dos versiones del vidrio exigen que estén pegados.
it('el vestido de escritorio solo pinta vidrio en los filtros pegados', () => {
  const sinPegar = /^:root\[data-diseno="3g"\]:not\(\[data-vestido="no"\]\) \.r2-filtros:not\(\[data-pegada\]\)$/;
  const conVestido = ':root[data-diseno="3g"]:not([data-vestido="no"]) ';
  tiene(base, /^:root\[data-diseno="3g"\] \.r2-filtros$/, 'background', 'var(--g3-superficie)');
  tiene(vestido, /^:root\[data-diseno="3g"\]:not\(\[data-vestido="no"\]\) \.r2-filtros$/, 'background', 'var(--g3-fondo)');
  tiene(vestido, sinPegar, 'background', 'transparent', escritorio);
  const centinela = /:not\(\[data-vestido="no"\]\) \.r2-filtros-centinela$/;
  tiene(vestido, centinela, 'position', 'absolute', escritorio);
  tiene(vestido, centinela, 'height', '1px', escritorio);
  tiene(vestido, centinela, 'transform', 'translateY(calc(-100% - var(--r2-barra-alto) - var(--r2-enc-fijo)))', escritorio);
  const vidrio = [];
  vestido.walkRules(/\.r2-filtros--fija\b/, (regla) => {
    const fondo = regla.nodes.find((nodo) => nodo.prop === 'background')?.value;
    if (!fondo?.startsWith('var(--g3-vidrio')) return;
    assert.equal(mediaDe(regla), escritorio);
    assert.ok(regla.selector.startsWith(conVestido));
    assert.match(regla.selector, /\.r2-filtros--fija\[data-pegada\]/);
    if (fondo === 'var(--g3-vidrio-fuerte)') {
      assert.equal(regla.parent.name, 'supports');
      assert.match(regla.parent.params, /^not .*backdrop-filter/);
    }
    vidrio.push(fondo);
  });
  assert.deepEqual(vidrio, ['var(--g3-vidrio)', 'var(--g3-vidrio-fuerte)']);
});

// 14-dic-2026 · Cada bloque nuevo debe quedar fuera de celular salvo las dos excepciones.
it('las reglas nuevas quedan en escritorio, en el marco o en el foco', () => {
  const estilos = [base, vestido, ...['gestion', 'produccion', 'compras', 'inventario', 'tickets', 'calidad', 'inicio']
    .map((grupo) => hoja(`src/rediseno2/${grupo}/${grupo}.css`))];
  let revisadas = 0;
  for (const css of estilos) {
    css.walkComments((comentario) => {
      if (!comentario.text.startsWith('14-dic-2026 ·')) return;
      // El ajuste original de la placa también se queda en el cajón móvil.
      if (comentario.text === '14-dic-2026 · Alinea la orilla de la placa con las píldoras del menú en el riel ancho y el cajón.') return;
      for (let regla = comentario.next(); regla && regla.type !== 'comment'; regla = regla.next()) {
        const rango = mediaDe(regla);
        if (rango && /^\(min-width: (861|1201)px\)/.test(rango)) {
          revisadas++;
          continue;
        }
        assert.equal(regla.type, 'rule', regla.toString());
        assert.ok(regla.selectors.every((s) => s.startsWith(raizDiseno) &&
          (s.includes('[data-g3-marco]') || /:focus(?:-visible|:not\(:focus-visible\))$/.test(s))), regla.selector);
        revisadas++;
      }
    });
  }
  assert.ok(revisadas > 30);
});

// 14-dic-2026 · Pinta las piezas reales con React y sustituye los módulos que consultan sesión o servidor.
let vistas;
let cargarMarco;
before(async () => {
  const servicios = {
    '/AuthContext': 'export const useAuth = () => ({ user: { rol: "administrador" } });',
    '/NotificacionesDropdown': 'export default () => null;',
    '/usePanelCalidad': 'export const ROLES_CALIDAD = []; export const usePanelCalidad = () => ({});',
    '/useVistaUnica': 'export const useVistaUnica = () => ({});',
    '/usePermisosAlmacen': 'export const usePermisosAlmacen = () => ({});',
    // 14-dic-2026 · Usa el ancho simulado también en las piezas de filtros.
    '/useDiseno3G': 'export const useAnchoR2 = () => anchoPrueba(); export const useEsCelular = () => useAnchoR2() === "celular"; export const useTemaR2 = () => "claro";',
    '/auth.service': 'export default {};',
    '/services/api.js': 'export const vencerSesionMarco = () => {};',
    'react-dom': 'export const createPortal = (hijo, destino) => destino(hijo);',
  };
  const opciones = {
    absWorkingDir: raiz, bundle: true, write: false, format: 'cjs', platform: 'node',
    packages: 'external', jsx: 'automatic', loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}', 'import.meta.env.VITE_PLANTA_EN_MARCO': 'bandera' },
  };
  const resultado = await build({
    ...opciones,
    stdin: {
      loader: 'jsx', resolveDir: raiz,
      contents: `
        import { renderToStaticMarkup } from 'react-dom/server';
        import { MemoryRouter } from 'react-router-dom';
        import Armazon, { ArmazonMarco } from './src/rediseno2/fundacion/armazon/Armazon';
        import { EncabezadoPagina } from './src/rediseno2/fundacion/piezas/EncabezadoPagina';
        // 14-dic-2026 · Pinta la barra real con datos de prueba.
        import { BarraFiltros } from './src/rediseno2/fundacion/piezas/BarraFiltros';
        import { ContextoArmazon } from './src/rediseno2/fundacion/contexto';
        const html = (vista, ruta = '/primera') => renderToStaticMarkup(<MemoryRouter initialEntries={[ruta]}>{vista}</MemoryRouter>);
        const pestanas = [{ruta: '/primera', texto: 'Primera', activa: true}, {ruta: '/segunda', texto: 'Segunda'}];
        let ancho = 'escritorio';
        const seccion = (tamaño, enMarco) => {
          ancho = tamaño;
          return html(<ContextoArmazon.Provider value={{enMarco, ranuraBarra: (nav) => <div id="ranura-de-prueba">{nav}</div>}}>
            <EncabezadoPagina titulo="Sección de prueba" pestanas={pestanas} />
          </ContextoArmazon.Provider>);
        };
        exports.ancho = () => ancho;
        // 14-dic-2026 · Permite revisar qué anchos necesitan centinela.
        exports.barraFiltros = (tamaño, fija) => {
          ancho = tamaño;
          return html(<BarraFiltros fija={fija} busqueda={{ texto: 'Buscar ejemplo' }} />);
        };
        exports.vistas = {
          compacta: html(<EncabezadoPagina titulo="Página de prueba" dato="2 resultados" principal={{texto: 'Actualizar'}} />),
          perfil: html(<EncabezadoPagina titulo="Mi perfil" tituloVisible />),
          sinFila: html(<EncabezadoPagina titulo="Solo título" />),
          armazon: html(<Armazon />),
          marco: html(<ArmazonMarco />, '/produccion'),
          seccionEnMarco: seccion('escritorio', true),
          seccionEnBarra: seccion('escritorio', false),
          seccionEnTableta: seccion('tableta', false),
          seccionEnCelular: seccion('celular', false),
          seccionEnCelularAncho: seccion('celular-ancho', false),
        };
      `,
    },
    plugins: [{
      name: 'sesion-simulada',
      setup(compilador) {
        compilador.onResolve({ filter: /\/|^react-dom$/ }, ({ path }) => {
          const sufijo = Object.keys(servicios).find((s) => path.endsWith(s));
          if (sufijo) return { path: sufijo, namespace: 'sesion-simulada' };
        });
        compilador.onLoad({ filter: /.*/, namespace: 'sesion-simulada' }, ({ path }) => ({ contents: servicios[path] }));
      },
    }],
  });
  const exports = {};
  new Function('require', 'exports', 'bandera', 'anchoPrueba', resultado.outputFiles[0].text)(require, exports, '', () => exports.ancho());
  // 14-dic-2026 · Comparte la barra de prueba con las demás vistas renderizadas.
  vistas = { ...exports.vistas, barraFiltros: exports.barraFiltros };
  const modulo = await build({ ...opciones, entryPoints: ['src/marco/enMarco.js'] });
  cargarMarco = new Function('require', 'module', 'bandera', 'window', 'document', modulo.outputFiles[0].text);
});

// 14-dic-2026 · El centinela queda justo antes de la barra fija y la marca se pone solo al desplazar.
it('solo las barras fijas a partir de 861 px tienen centinela', () => {
  for (const ancho of ['tableta', 'escritorio']) {
    const html = vistas.barraFiltros(ancho, true);
    assert.match(html, /^<span class="r2-filtros-centinela" aria-hidden="true" hidden=""><\/span><div class="r2-filtros r2-filtros--fija">/);
    assert.doesNotMatch(html, /data-pegada/);
  }
  for (const [ancho, fija] of [['celular', true], ['celular-ancho', true], ['escritorio', false]]) {
    const html = vistas.barraFiltros(ancho, fija);
    assert.match(html, /^<div class="r2-filtros/);
    assert.doesNotMatch(html, /r2-filtros-centinela|data-pegada/);
  }
});

// 14-dic-2026 · Ejecuta el efecto de la barra con un observador simulado para cubrir ambos sentidos del desplazamiento.
it('la barra se marca al pasar el tope y se limpia al volver o desmontar', async () => {
  const modulo = await build({
    absWorkingDir: raiz, entryPoints: [fundacion + 'piezas/BarraFiltros.jsx'],
    bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic',
  });
  const efectos = [];
  const react = {
    ...require('react'),
    useContext: () => null,
    useSyncExternalStore: () => 'escritorio',
    useRef: (current) => ({ current }),
    useState: (valor) => [valor],
    useLayoutEffect: () => {},
    useEffect: (efecto) => efectos.push(efecto),
  };
  let avisar;
  let observado;
  let desconectado = false;
  const documento = {};
  class Observador {
    constructor(alCruzar, opciones) {
      assert.equal(opciones.root, documento);
      avisar = (isIntersecting, bottom) => alCruzar([{ isIntersecting, boundingClientRect: { bottom } }]);
    }
    observe(nodo) { observado = nodo; }
    disconnect() { desconectado = true; }
  }
  const carga = { exports: {} };
  const cargar = (nombre) => nombre === 'react' ? react : require(nombre);
  new Function('require', 'module', 'IntersectionObserver', 'document', modulo.outputFiles[0].text)(cargar, carga, Observador, documento);
  const [centinela, barra] = carga.exports.BarraFiltros({}).props.children;
  const atributos = new Map();
  centinela.props.ref.current = {};
  barra.props.ref.current = { setAttribute: (k, v) => atributos.set(k, v), removeAttribute: (k) => atributos.delete(k) };
  const limpiar = efectos[0]();
  assert.equal(observado, centinela.props.ref.current);
  for (const [visible, bordeInferior, pegada] of [[true, 80, false], [false, 1000, false], [true, 0, false], [false, -1, true], [true, 1, false]]) {
    avisar(visible, bordeInferior);
    assert.equal(atributos.has('data-pegada'), pegada);
  }
  avisar(false, -1);
  limpiar();
  assert.ok(desconectado);
  assert.ok(!atributos.has('data-pegada'));
});

it('el h1 de trabajo se oculta a la vista y el del perfil se conserva', () => {
  assert.match(vistas.compacta, /<h1 class="[^"]*g3-oculto-visual[^"]*">Página de prueba<\/h1>/);
  assert.match(vistas.compacta, /class="r2-encabezado-fila".*class="r2-encabezado-dato">2 resultados/);
  assert.match(vistas.perfil, /<h1 class="r2-encabezado-titulo">Mi perfil<\/h1>/);
  assert.doesNotMatch(vistas.sinFila, /r2-encabezado-fila/);
});

// 14-dic-2026 · El render estático sustituye el portal por una ranura que registra dónde llegan los mismos enlaces.
it('mueve las pestañas solo al disponer de una barra de escritorio y conserva su enlace activo', () => {
  for (const html of [vistas.seccionEnBarra, vistas.seccionEnTableta]) {
    assert.match(html, /<div id="ranura-de-prueba"><nav class="r2-pestanas r2-pestanas--barra" aria-label="Pantallas">.*aria-current="page".*href="\/primera"/);
    assert.match(html, /<h1 class="[^"]*g3-oculto-visual[^"]*">Sección de prueba<\/h1>/);
  }
  assert.match(vistas.seccionEnMarco, /<nav class="r2-pestanas r2-pestanas--encabezado" aria-label="Pantallas">.*aria-current="page"/);
  for (const html of [vistas.seccionEnMarco, vistas.seccionEnCelular, vistas.seccionEnCelularAncho]) {
    assert.doesNotMatch(html, /ranura-de-prueba|r2-pestanas--barra/);
    assert.match(html, /r2-pestanas--encabezado.*href="\/primera"/);
  }
  for (const html of [vistas.seccionEnCelular, vistas.seccionEnCelularAncho]) {
    assert.match(html, /<header class="r2-encabezado r2-encabezado--pestanas"><div class="r2-encabezado-fila"><h1 class="r2-solo-lectores">/);
  }
});

it('la oficina tiene una ranura y una capa de planos, y el marco conserva solo el contenido y sus pestañas', () => {
  assert.match(vistas.armazon, /<div class="r2-marco g3-fondo-planos">/);
  assert.equal(vistas.armazon.match(/g3-fondo-planos/g).length, 1);
  assert.match(vistas.armazon, /<nav class="r2-barra-lugares r2-solo-ancho"/);
  assert.doesNotMatch(vistas.armazon, /r2-barra-logo-completo/);
  assert.match(vistas.marco, /class="r2-columna r2-columna--marco"/);
  assert.match(vistas.marco, /aria-label="Pantallas de producción">.*aria-current="page".*href="\/produccion\?marco=inicio"/);
  assert.doesNotMatch(vistas.marco, /g3-fondo-planos|r2-barra-lugares|r2-barra-inferior|r2-riel/);
});

// 14-dic-2026 · El guion de tema se puede ejecutar aparte y la bandera manda sobre el atributo.
it('el head apaga la detección del paquete en su propio guion', () => {
  const html = leer('index.html');
  const guiones = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const diseno = guiones.find(([, cuerpo]) => cuerpo.includes("'diseno-3g'"));
  const configuracion = guiones.find(([, cuerpo]) => cuerpo.includes('G3_CONFIG'));
  assert.ok(diseno && configuracion && diseno !== configuracion);
  assert.doesNotMatch(diseno[1], /G3_CONFIG/);
  assert.ok(configuracion.index < html.indexOf('</head>') && configuracion.index < html.indexOf('/src/main.jsx'));
  const window = { G3_CONFIG: { otroAjuste: true } };
  runInNewContext(configuracion[1], { window });
  assert.equal(window.G3_CONFIG.marco, false);
  assert.equal(window.G3_CONFIG.otroAjuste, true);
});

it('solo un marco confirmado y encendido marca el documento antes del render', () => {
  function abrir(bandera, ventana, conDocumento = true) {
    const atributos = new Map();
    const document = conDocumento ? { documentElement: { setAttribute: (k, v) => atributos.set(k, v) } } : undefined;
    const modulo = { exports: {} };
    cargarMarco(require, modulo, bandera, ventana, document);
    return [modulo.exports.marco.estado(), atributos.get('data-g3-marco')];
  }
  const origen = 'https://app.3gvelarias.com';
  const ventana = {
    self: {}, top: {}, addEventListener() {},
    location: { search: '?marco=inicio', ancestorOrigins: [origen] },
  };
  assert.deepEqual(abrir('1', ventana), ['activo', 'inicio']);
  assert.deepEqual(abrir('', ventana), ['normal', undefined]);
  assert.deepEqual(abrir('1', { ...ventana, top: ventana.self }), ['normal', undefined]);
  assert.deepEqual(abrir('1', { ...ventana, location: { search: '?marco=inicio', ancestorOrigins: ['https://padre.test'] } }), ['normal', undefined]);
  assert.deepEqual(abrir('1', { ...ventana, location: { search: '', ancestorOrigins: [origen] } }), ['normal', undefined]);
  assert.deepEqual(abrir('1', ventana, false), ['activo', undefined]);
  assert.deepEqual(abrir('1', undefined, false), ['normal', undefined]);
});
