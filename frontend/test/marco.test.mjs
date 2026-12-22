// 12-dic-2026 · El panel solo acepta al Inicio y conserva el funcionamiento de Taller fuera del marco.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import middleware, { config } from '../../middleware.js';
import { ORIGEN_INICIO, cabeceraMarco, origenPermitido } from '../../marco-planta.mjs';
import { archivosValidos, comprobarMarco, crearMarco, personaDeSesion, rutaValida } from '../src/marco/protocolo.js';

const PLANTA = 'https://planta.3gvelarias.com';
const otroOrigen = 'https://otro.3gvelarias.com';
// 12-dic-2026 · Estas son las consultas que llegan a Taller en la primera visita y en el regreso.
const destinoPanel = '/produccion?marco=inicio';
const primeraEntrada = `${PLANTA}/entrar/cuentas3g?despues=%2Fproduccion%3Fmarco%3Dinicio`;
const regresoPanel = `${PLANTA}/entrar/regreso?code=codigo-de-prueba&state=estado-de-prueba`;

// 12-dic-2026 · Una ventana de prueba controla el padre, el navegador y los mensajes sin pedir red.
function ventanaDePrueba({ enIframe = true, search = '?marco=inicio', origen = ORIGEN_INICIO, sinAncestros = false } = {}) {
  const salientes = [];
  const escuchas = new Map();
  const ventana = {
    location: { search, ...(sinAncestros ? {} : { ancestorOrigins: [origen] }) },
    parent: { postMessage: (datos, destino) => salientes.push({ datos, destino }) },
    addEventListener: (tipo, escuchar) => escuchas.set(tipo, escuchar),
  };
  ventana.self = ventana;
  ventana.top = enIframe ? ventana.parent : ventana;
  const recibir = (evento, extra, opciones = {}) => escuchas.get('message')?.({
    origin: ORIGEN_INICIO, source: ventana.parent, data: { tipo: '3g-panel', v: 1, evento, ...extra }, ...opciones,
  });
  return { ventana, salientes, recibir, escuchas };
}

it('solo el Inicio verificado selecciona la presentación de Dirección en un marco activo', () => {
  for (const enIframe of [true, false]) {
    const { ventana, recibir } = ventanaDePrueba({ enIframe });
    const panel = crearMarco(ventana, '1');
    const vista = { presentacion: 'direccion' };
    assert.equal(panel.enDireccion(), false);
    recibir('visible', vista, { origin: otroOrigen });
    recibir('visible', vista, { source: {} });
    assert.equal(panel.enDireccion(), false);
    recibir('visible', vista);
    assert.equal(panel.enDireccion(), enIframe);
    recibir('oculto');
    assert.equal(panel.enDireccion(), enIframe);
    recibir('visible', {});
    assert.equal(panel.enDireccion(), false);
    recibir('visible', vista);
    recibir('salir');
    assert.equal(panel.enDireccion(), false);
  }
});

describe('bandera de Vercel', () => {
  it('solo admite el texto exacto del origen de Inicio y registra como inválidos los demás valores', () => {
    assert.equal(origenPermitido(ORIGEN_INICIO), true);
    for (const origen of [
      '*', 'https://*.3gvelarias.com', `${ORIGEN_INICIO}.`, 'https://evil3gvelarias.com', `${ORIGEN_INICIO}:443`,
      ORIGEN_INICIO.toUpperCase(), `${ORIGEN_INICIO}/`, `${ORIGEN_INICIO}?x=1`, `${ORIGEN_INICIO}#x`,
      'https://usuario@app.3gvelarias.com', ` ${ORIGEN_INICIO}`, otroOrigen,
    ]) {
      assert.equal(origenPermitido(origen, 'test'), false, origen);
      assert.equal(cabeceraMarco(PLANTA, origen), null, origen);
    }
  });

  it('acepta un puerto local solo en el entorno de prueba', () => {
    const local = 'http://localhost:4310';
    assert.equal(origenPermitido(local, 'test'), true);
    assert.equal(origenPermitido(local, 'production'), false);
    assert.equal(origenPermitido('http://localhost:65536', 'test'), false);
  });

  it('sigue a la SPA sin cabecera extra al apagar y ante una petición inválida', () => {
    const previo = process.env.PLANTA_MARCO_INICIO;
    try {
      delete process.env.PLANTA_MARCO_INICIO;
      const apagado = middleware(new Request(`${PLANTA}/produccion`));
      assert.deepEqual([...apagado.headers], [['x-middleware-next', '1']]);
      process.env.PLANTA_MARCO_INICIO = ORIGEN_INICIO;
      const fallo = middleware({ url: 'sin dirección' });
      assert.deepEqual([...fallo.headers], [['x-middleware-next', '1']]);
      const encendido = middleware(new Request(`${PLANTA}/produccion`, { method: 'HEAD' }));
      assert.deepEqual([...encendido.headers], [
        ['content-security-policy', `frame-ancestors 'self' ${ORIGEN_INICIO}`],
        ['x-middleware-next', '1'],
      ]);
    } finally {
      if (previo === undefined) delete process.env.PLANTA_MARCO_INICIO;
      else process.env.PLANTA_MARCO_INICIO = previo;
    }
  });

  // 12-dic-2026 · Las entradas que solo redirigen se pueden cargar desde el Inicio.
  it('permite al Inicio las pantallas del panel y las dos entradas de Cuentas 3G', () => {
    for (const ruta of ['/', destinoPanel, '/avance-produccion', '/produccion/avisos', '/proveedores',
      primeraEntrada.slice(PLANTA.length), regresoPanel.slice(PLANTA.length), '/Entrar/Regreso/']) {
      assert.deepEqual(cabeceraMarco(PLANTA + ruta, ORIGEN_INICIO), {
        'Content-Security-Policy': `frame-ancestors 'self' ${ORIGEN_INICIO}`,
      });
      assert.deepEqual(cabeceraMarco(PLANTA + ruta, ''), {});
    }
    for (const ruta of ['/login', '/Login/', '/%6Cogin', '/entrar', '/entrar/error']) {
      assert.deepEqual(cabeceraMarco(PLANTA + ruta, ORIGEN_INICIO), { 'Content-Security-Policy': "frame-ancestors 'none'" });
      assert.deepEqual(cabeceraMarco(PLANTA + ruta, ''), {});
    }
    for (const ruta of ['/assets/prueba.js', '/produccion-tv', '/inventario', '/terminal', '/calendario-publico']) {
      assert.deepEqual(cabeceraMarco(PLANTA + ruta, ORIGEN_INICIO), {});
    }
  });

  it('el matcher omite estáticos y sigue dejando pasar las rutas profundas a la reescritura', () => {
    // 12-dic-2026 · Vercel envuelve el patrón y admite un separador final.
    const matcher = new RegExp(String.raw`^(?:\/${config.matcher[0].slice(1)})[\/#\?]?$`);
    for (const ruta of ['/assets/prueba', '/assets', '/iconos/prueba', '/version.json', '/firebase-messaging-sw.js',
      '/manifest.json', '/archivo.css', '/otra/carpeta/imagen.webp']) assert.equal(matcher.test(ruta), false, ruta);
    for (const ruta of ['/', '/produccion', '/produccion/avisos', '/login', '/entrar/cuentas3g', '/entrar/regreso/']) {
      assert.equal(matcher.test(ruta), true, ruta);
    }
    const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
    assert.deepEqual(vercel.rewrites, [{ source: '/(.*)', destination: '/index.html' }]);
  });
});

describe('modo marco y mensajes', () => {
  it('apagado o abierto como página normal, mantiene el modo de siempre y no escucha al padre', () => {
    for (const [bandera, opciones] of [
      ['', {}], ['true', {}], ['1', { enIframe: false }], ['1', { search: '' }], ['1', { origen: otroOrigen }],
    ]) {
      const { ventana, escuchas, salientes, recibir } = ventanaDePrueba(opciones);
      const marco = crearMarco(ventana, bandera);
      recibir('visible');
      marco.avisar('titulo', { titulo: 'Taller' });
      assert.equal(marco.estado(), 'normal');
      assert.equal(escuchas.size, 0);
      assert.deepEqual(salientes, []);
    }
    assert.equal(comprobarMarco(ventanaDePrueba().ventana, '1'), 'activo');
  });

  // 12-dic-2026 · Los mensajes no activan el marco cuando el navegador no informa sus ancestros.
  it('sin ancestorOrigins usa la página normal', () => {
    const { ventana, recibir, escuchas, salientes } = ventanaDePrueba({ sinAncestros: true });
    const marco = crearMarco(ventana, '1');
    recibir('visible');
    recibir('ir', { ruta: '/produccion?vista=calidad#obra' });
    assert.equal(marco.estado(), 'normal');
    assert.equal(marco.rutaPedida(), null);
    assert.equal(escuchas.size, 0);
    assert.deepEqual(salientes, []);
  });

  it('valida ir y abrir, y el mensaje de Finanzas conserva su sistema de destino', () => {
    const { ventana, recibir, salientes } = ventanaDePrueba();
    const marco = crearMarco(ventana, '1');
    for (const ruta of ['//otro.test', '/\\otro.test', '/con espacio', `/${'x'.repeat(300)}`, 'https://otro.test']) {
      assert.equal(rutaValida(ruta), false, ruta);
      marco.avisar('abrir', { ruta });
      recibir('ir', { ruta });
    }
    for (const ruta of ['/login', '/entrar/cuentas3g', '/a/../%6cogin', '/a/..//otro.test']) recibir('ir', { ruta });
    assert.equal(marco.rutaPedida(), null);
    assert.deepEqual(salientes, []);
    assert.equal(rutaValida(`/${'x'.repeat(299)}`), true);
    marco.avisar('abrir', { sistema: 'administracion', ruta: '/admin#credito' });
    assert.deepEqual(salientes, [{
      destino: ORIGEN_INICIO,
      datos: { tipo: '3g-panel', v: 1, evento: 'abrir', sistema: 'administracion', ruta: '/admin#credito' },
    }]);
  });

  // 12-dic-2026 · En un marco activo, ir sigue exigiendo el padre y la versión del contrato.
  it('solo cambia de pantalla con un ir válido del Inicio', () => {
    const { ventana, recibir } = ventanaDePrueba();
    const marco = crearMarco(ventana, '1');
    const ruta = '/produccion?vista=calidad#obra';
    recibir('ir', { ruta }, { origin: otroOrigen });
    recibir('ir', { ruta }, { source: {} });
    recibir('ir', { ruta, v: 2 });
    assert.equal(marco.rutaPedida(), null);
    recibir('ir', { ruta });
    assert.equal(marco.rutaPedida(), '/produccion?vista=calidad&marco=inicio#obra');
  });

  // 22-dic-2026 · La Orden de diseño del panel de Dirección manda los PDF que soltó el dueño junto con la subida.
  it('los archivos que llegan con ir se entregan una sola vez y solo si son archivos de verdad', () => {
    const { ventana, recibir } = ventanaDePrueba();
    const marco = crearMarco(ventana, '1');
    const pdf = new File(['%PDF-1.4'], 'Membrana Tensilada.pdf', { type: 'application/pdf' });
    recibir('ir', { ruta: '/produccion?subir=2', archivos: [pdf, 'no', { name: 'x', size: 3 }] });
    assert.equal(marco.rutaPedida(), '/produccion?subir=2&marco=inicio');
    assert.deepEqual(marco.tomarArchivos().map((f) => f.name), ['Membrana Tensilada.pdf']);
    assert.deepEqual(marco.tomarArchivos(), [], 'una sola vez');
    recibir('ir', { ruta: '/produccion?subir=2', archivos: [pdf] }, { origin: otroOrigen });
    assert.deepEqual(marco.tomarArchivos(), [], 'de otro origen no');
    recibir('ir', { ruta: '/produccion?subir=2', archivos: [pdf] });
    recibir('ir', { ruta: '/produccion' });
    assert.deepEqual(marco.tomarArchivos(), [], 'otra ruta sin archivos los descarta');
    assert.deepEqual(archivosValidos(Array(11).fill(pdf)), [], 'más de 10 no');
    assert.deepEqual(archivosValidos([new File([], 'vacio.pdf')]), []);
    assert.deepEqual(archivosValidos('x'), []);
  });

  it('oculto evita sondeos y visible solo reanuda una vez por cambio real', () => {
    const { ventana, recibir } = ventanaDePrueba();
    const marco = crearMarco(ventana, '1');
    let recargas = 0;
    const dejar = marco.escuchar((evento) => {
      if (evento === 'visible') recargas++;
    });
    recibir('oculto', {}, { source: {} });
    assert.equal(marco.pausado(), false);
    recibir('oculto');
    assert.equal(marco.pausado(), true);
    recibir('visible', {}, { origin: otroOrigen });
    assert.equal(marco.pausado(), true);
    recibir('visible');
    recibir('visible');
    assert.equal(marco.pausado(), false);
    assert.equal(recargas, 1);
    dejar();
    recibir('oculto');
    recibir('visible');
    assert.equal(recargas, 1);
  });

  it('después de listo un 401 conserva la pantalla, avisa una sola vez y deja que salir cierre la sesión', () => {
    const { ventana, recibir, salientes } = ventanaDePrueba();
    const marco = crearMarco(ventana, '1');
    let salidas = 0;
    marco.escuchar((evento) => { if (evento === 'salir') salidas++; });
    marco.listo(null);
    marco.listo('huella-omitida');
    assert.equal(marco.vencerSesion(), true);
    assert.equal(marco.vencerSesion(), true);
    recibir('oculto');
    recibir('visible');
    recibir('ir', { ruta: '/avance-produccion' });
    assert.equal(marco.pausado(), true);
    assert.equal(marco.rutaPedida(), null);
    assert.deepEqual(salientes.map(({ datos }) => datos), [
      { tipo: '3g-panel', v: 1, evento: 'listo', sistema: 'planta', persona: null },
      { tipo: '3g-panel', v: 1, evento: 'necesita-entrar', sistema: 'planta', motivo: 'sesion-vencida' },
    ]);
    recibir('salir');
    assert.equal(salidas, 1);
    assert.equal(marco.sesionVencida(), false);
    assert.equal(marco.pausado(), true);
  });

  it('antes de listo permite que la tarjeta comunique el 401', () => {
    const { ventana, salientes } = ventanaDePrueba();
    const marco = crearMarco(ventana, '1');
    assert.equal(marco.vencerSesion(), false);
    assert.equal(marco.sesionVencida(), true);
    marco.listo(null);
    assert.deepEqual(salientes, []);
  });

  it('la huella coincide con Cuentas 3G y un JWT de contraseña o sin carga da null', async () => {
    const ficha = (carga) => `prueba.${Buffer.from(JSON.stringify(carga)).toString('base64url')}.prueba`;
    const sub = 'cuenta-de-prueba';
    const esperada = createHash('sha256').update(`inicio3g-yo:${sub}`).digest('base64url').slice(0, 16);
    assert.equal(await personaDeSesion(ficha({ c3g_sub: sub })), esperada);
    assert.equal(await personaDeSesion(ficha({})), null);
    assert.equal(await personaDeSesion('sin-carga'), null);
  });
});

// 12-dic-2026 · Se pintan las rutas reales y se ejecutan sus efectos con navegador, servicios y reloj de prueba.
const raiz = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const react = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const modulosDePrueba = {
  'react-router-dom': `export const useNavigate = () => prueba.navegar;
    export const useLocation = () => ({ pathname: window.location.pathname, search: window.location.search, hash: window.location.hash });
    export const Link = ({ to, ...props }) => <a href={to} {...props} />;
    export const Outlet = () => null;
    export const Navigate = ({ to, ...opciones }) => { prueba.navegar(to, opciones); return null; };`,
  '../../context/AuthContext': 'export const useAuth = () => prueba.auth;',
  // 12-dic-2026 · El armazón verifica la sesión sin depender de los permisos opcionales.
  '../../../context/AuthContext': 'export const useAuth = () => prueba.auth;',
  '../../gestion/usePermisosAlmacen': 'export const usePermisosAlmacen = () => null;',
  './BarraSuperior': 'export const BarraSuperior = () => null;',
  '../../rediseno2/fundacion/armazon/EsqueletoArmazon': 'export const EsqueletoArmazon = () => null;',
  '../rediseno2/gestion/VistaEntrar': 'export const VistaEntrando = ({ texto }) => <p>{texto}</p>;',
  '../components/layout/Sidebar': 'export const rutaInicialPorRol = () => "/";',
  '../services/calendario.service': `export const obtenerCalendarioActualPublico = async () => ({ success: false });
    export const obtenerCalendarioMesPublico = obtenerCalendarioActualPublico;`,
  './api': 'export default prueba.api;',
  '../rediseno2/produccion/VistaAvance': 'export default () => null;',
  'react-hot-toast': `const toast = () => {}; toast.success = toast.loading = toast;
    toast.error = (...args) => prueba.avisos.push(args); export default toast;`,
};

let cargarModulo;
before(async () => {
  const { build } = require('esbuild');
  const resultado = await build({
    stdin: { contents: `export { default as Entrar } from './src/pages/EntrarCuentas3gPage.jsx';
      export { default as Regreso } from './src/pages/EntrarRegresoPage.jsx';
      export { default as Privada } from './src/components/auth/PrivateRoute.jsx';
      export { ArmazonMarco } from './src/rediseno2/fundacion/armazon/Armazon.jsx';
      export { default as apiReal } from './src/services/api.js';
      export { default as Avance } from './src/pages/AvanceProduccionPage.jsx';
      export { useProduccionData } from './src/hooks/useProduccionData.js';
      export { marco } from './src/marco/enMarco.js';`, resolveDir: raiz },
    bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}', 'import.meta.env.VITE_PLANTA_EN_MARCO': 'banderaDePrueba' },
    plugins: [{ name: 'servicios-de-prueba', setup(b) {
      b.onResolve({ filter: /.*/ }, ({ path, importer }) => {
        // 12-dic-2026 · La verificación usa el interceptor real y las demás pruebas conservan su API simulada.
        if (path === './api' && importer.endsWith('/auth.service.js')) return undefined;
        if (path === '../components/layout/Sidebar' && !importer.endsWith('/EntrarRegresoPage.jsx')) return undefined;
        if (Object.hasOwn(modulosDePrueba, path)) return { path, namespace: 'prueba' };
        return undefined;
      });
      b.onLoad({ filter: /.*/, namespace: 'prueba' }, ({ path }) => ({
        contents: modulosDePrueba[path], loader: 'jsx', resolveDir: raiz,
      }));
    } }],
  });
  cargarModulo = new Function('require', 'module', 'exports', 'banderaDePrueba', 'prueba', 'window',
    'localStorage', 'sessionStorage', 'fetch', 'setInterval', 'clearInterval', 'crypto', 'setTimeout', resultado.outputFiles[0].text);
});

// 12-dic-2026 · Solo se simulan los efectos y los datos externos, y las peticiones se cuentan por ruta.
function montarPrueba(url, { bandera = '1', token, ida, modo = 'ambos', navegador, respuesta, usuario, responderApi } = {}) {
  const ubicacion = new URL(url);
  const { ventana, recibir, salientes } = ventanaDePrueba({ search: ubicacion.search, ...navegador });
  const reemplazos = [];
  const asignaciones = [];
  Object.assign(ventana.location, { pathname: ubicacion.pathname, origin: ubicacion.origin, hash: ubicacion.hash,
    replace: (ruta) => reemplazos.push(ruta), assign: (ruta) => asignaciones.push(ruta) });
  const guardado = new Map(token ? [['token', token]] : []);
  const sesion = new Map(ida ? [['cuentas3g-ida', JSON.stringify(ida)]] : []);
  const almacen = (mapa) => ({ getItem: (k) => mapa.get(k) ?? null,
    setItem: (k, v) => mapa.set(k, v), removeItem: (k) => mapa.delete(k) });
  const rutas = [];
  const navegaciones = [];
  const intervalos = new Map();
  // 12-dic-2026 · Se registran los avisos y el temporizador de la sesión sin navegar realmente.
  const eventos = [];
  const temporizadores = [];
  const bien = { success: true, data: { resumen: {}, estadisticas: {} } };
  const prueba = {
    auth: { user: usuario, isAuthenticated: Boolean(usuario), loading: false },
    avisos: [],
    navegar: (...args) => navegaciones.push(args),
    api: {
      get: async (ruta) => { rutas.push(`/api${ruta}`); return { data: respuesta ? respuesta() : bien }; },
      post: async (ruta) => { rutas.push(`/api${ruta}`); return { data: bien }; },
    },
  };
  ventana.dispatchEvent = (evento) => {
    eventos.push(evento.type);
    if (evento.type === 'auth:logout') Object.assign(prueba.auth, { user: null, isAuthenticated: false });
  };
  if (usuario) guardado.set('user', JSON.stringify(usuario));
  const fetchFalso = async (ruta, opciones) => {
    rutas.push(new URL(ruta).pathname);
    if (ruta.endsWith('/estado')) return Response.json({ data: { modo } });
    if (ruta.endsWith('/auth/cuentas3g') && opciones.method === 'POST') {
      return Response.json({ data: { token: 'sesion-de-prueba', usuario: { rol: 'prueba' } } });
    }
    assert.fail(`Petición inesperada: ${ruta}`);
  };
  const efectos = [];
  const valores = [];
  let indice = 0;
  const reactDePrueba = {
    ...react,
    useState(inicial) {
      const i = indice++;
      if (!(i in valores)) valores[i] = inicial;
      return [valores[i], (v) => { valores[i] = typeof v === 'function' ? v(valores[i]) : v; }];
    },
    useEffect(efecto, deps) {
      const anterior = valores[indice];
      valores[indice++] = deps;
      if (!anterior || deps.some((valor, i) => !Object.is(valor, anterior[i]))) efectos.push(efecto);
    },
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef(inicial) { return reactDePrueba.useState({ current: inicial })[0]; },
  };
  const modulo = { exports: {} };
  const criptoDePrueba = {
    getRandomValues: (bytes) => bytes.fill(1),
    subtle: { digest: async (_algoritmo, datos) => Uint8Array.from(createHash('sha256').update(datos).digest()) },
  };
  cargarModulo((id) => id === 'react' ? reactDePrueba : require(id), modulo, modulo.exports, bandera,
    prueba, ventana, almacen(guardado), almacen(sesion), fetchFalso,
    (fn, ms) => intervalos.set(ms, fn), (ms) => intervalos.delete(ms), criptoDePrueba,
    (fn, ms) => temporizadores.push({ fn, ms }));
  // 12-dic-2026 · El adaptador simula la red y Axios ejecuta los interceptores de Taller.
  modulo.exports.apiReal.defaults.adapter = async (configApi) => {
    rutas.push(`/api${configApi.url}`);
    assert.ok(responderApi, `Petición inesperada: ${configApi.url}`);
    const [status, data] = await responderApi(configApi);
    const respuestaApi = { status, data, config: configApi };
    if (configApi.validateStatus(status)) return respuestaApi;
    throw Object.assign(new Error(`Respuesta de prueba ${status}`), { config: configApi, response: respuestaApi });
  };
  return {
    ...modulo.exports, recibir, salientes, reemplazos, asignaciones, guardado, rutas, navegaciones, intervalos, localSesion: sesion,
    eventos, avisos: prueba.avisos, temporizadores, ventana,
    pintar: (Componente) => { indice = 0; return renderToStaticMarkup(react.createElement(Componente)); },
    efectos: () => efectos.splice(0).forEach((efecto) => efecto()),
  };
}

// 12-dic-2026 · La tarjeta conserva el destino y el mensaje se dirige solo al Inicio.
function comprobarTarjeta(prueba, html, motivo = 'sin-sesion') {
  assert.match(html, /<h1[^>]*>Entrar a Taller<\/h1>/);
  assert.match(html, /href="\/entrar\/cuentas3g\?despues=%2Fproduccion%3Fmarco%3Dinicio" target="_blank"/);
  assert.deepEqual(prueba.navegaciones, []);
  assert.deepEqual(prueba.salientes, [{ destino: ORIGEN_INICIO,
    datos: { tipo: '3g-panel', v: 1, sistema: 'planta', evento: 'necesita-entrar', motivo } }]);
}

const esperarEfectos = () => new Promise(setImmediate);

// 12-dic-2026 · Las sesiones de prueba solo llevan una carga inventada, sin firma válida.
const tokenDePrueba = (carga) => `prueba.${Buffer.from(JSON.stringify(carga)).toString('base64url')}.prueba`;

describe('acceso dentro del marco', () => {
  // 12-dic-2026 · La entrada en marco vuelve a Cuentas 3G aunque ya haya un JWT guardado.
  it('un JWT de contraseña en el marco va a Cuentas 3G en ambos modos del servidor', async () => {
    for (const modo of ['ambos', 'solo']) {
      const activa = montarPrueba(primeraEntrada, { token: tokenDePrueba({}), modo });
      activa.pintar(activa.Entrar);
      activa.efectos();
      await esperarEfectos();
      assert.deepEqual(activa.rutas, ['/api/auth/cuentas3g/estado']);
      assert.equal(new URL(activa.asignaciones[0]).pathname, '/autorizar');
      assert.equal(JSON.parse(activa.localSesion.get('cuentas3g-ida')).destino, destinoPanel);
      assert.deepEqual(activa.reemplazos, []);
      assert.deepEqual(activa.navegaciones, []);
    }
  });

  // 12-dic-2026 · Fuera del marco se conserva el atajo de la sesión guardada sin consultar al servidor.
  it('la primera entrada con sesión conserva la navegación SPA fuera del marco', () => {
    for (const opciones of [{ bandera: '' }, { navegador: { sinAncestros: true } },
      { navegador: { origen: otroOrigen } }, { navegador: { enIframe: false } }]) {
      const normal = montarPrueba(primeraEntrada, { ...opciones, token: 'sesion-de-prueba' });
      normal.pintar(normal.Entrar);
      normal.efectos();
      assert.deepEqual(normal.navegaciones, [[destinoPanel, { replace: true }]]);
      assert.deepEqual(normal.reemplazos, []);
      assert.deepEqual(normal.salientes, []);
      assert.deepEqual(normal.rutas, []);
    }
  });

  it('un destino sin la marca usa la navegación normal aunque el Inicio sea el padre', () => {
    const prueba = montarPrueba(`${PLANTA}/entrar/cuentas3g?marco=inicio&despues=%2Fproduccion`, { token: 'sesion-de-prueba' });
    prueba.pintar(prueba.Entrar);
    prueba.efectos();
    assert.deepEqual(prueba.navegaciones, [['/produccion', { replace: true }]]);
    assert.deepEqual(prueba.reemplazos, []);
  });

  it('sin sesión consulta Cuentas 3G y, si está disponible, conserva la ida y su destino', async () => {
    const prueba = montarPrueba(primeraEntrada);
    prueba.pintar(prueba.Entrar);
    prueba.efectos();
    await esperarEfectos();
    assert.deepEqual(prueba.rutas, ['/api/auth/cuentas3g/estado']);
    assert.match(prueba.asignaciones[0], /^https:\/\/cuentas\.3gvelarias\.com\/autorizar\?/);
    assert.equal(JSON.parse(prueba.localSesion.get('cuentas3g-ida')).destino, destinoPanel);
    assert.deepEqual(prueba.salientes, []);
    assert.deepEqual(prueba.navegaciones, []);
  });

  it('si Cuentas 3G remitiría a /login, ofrece la tarjeta en marco y conserva /login con la bandera apagada', async () => {
    const marco = montarPrueba(primeraEntrada, { modo: 'apagado', token: tokenDePrueba({}) });
    marco.pintar(marco.Entrar);
    marco.efectos();
    await esperarEfectos();
    const html = marco.pintar(marco.Entrar);
    marco.efectos();
    comprobarTarjeta(marco, html);
    const normal = montarPrueba(primeraEntrada, { bandera: '', modo: 'apagado' });
    normal.pintar(normal.Entrar);
    normal.efectos();
    await esperarEfectos();
    assert.deepEqual(normal.navegaciones, [['/login', { replace: true,
      state: { from: { pathname: '/produccion', search: '?marco=inicio', hash: '' } } }]]);
    assert.deepEqual(normal.salientes, []);
  });

  it('el regreso canjea y guarda la sesión, y recarga el destino tanto en marco como con la bandera apagada', async () => {
    const ida = { state: 'estado-de-prueba', destino: destinoPanel, en: Date.now() };
    const regresoConVolver = `${regresoPanel}&volver=%2Fproduccion%3Fmarco%3Dinicio`;
    for (const [url, opciones] of [[regresoPanel, { bandera: '1', ida }], [regresoPanel, { bandera: '', ida }],
      [regresoConVolver, { bandera: '1', ida: { ...ida, destino: null } }]]) {
      const prueba = montarPrueba(url, opciones);
      prueba.pintar(prueba.Regreso);
      prueba.efectos();
      await esperarEfectos();
      assert.deepEqual(prueba.rutas, ['/api/auth/cuentas3g']);
      assert.equal(prueba.guardado.get('token'), 'sesion-de-prueba');
      assert.deepEqual(prueba.reemplazos, [destinoPanel]);
      assert.deepEqual(prueba.navegaciones, []);
      assert.deepEqual(prueba.salientes, []);
    }
  });

  it('el regreso fallido ofrece la tarjeta con la ida guardada o con un destino volver válido', async () => {
    const ida = { state: 'otro-estado-de-prueba', destino: destinoPanel, en: Date.now() };
    const volver = `${PLANTA}/entrar/regreso?error=access_denied&volver=%2Fproduccion%3Fmarco%3Dinicio`;
    for (const [url, opciones] of [[regresoPanel, { ida }], [volver, {}]]) {
      const prueba = montarPrueba(url, opciones);
      prueba.pintar(prueba.Regreso);
      prueba.efectos();
      await esperarEfectos();
      const html = prueba.pintar(prueba.Regreso);
      prueba.efectos();
      comprobarTarjeta(prueba, html);
      assert.deepEqual(prueba.reemplazos, []);
    }
    const normal = montarPrueba(regresoPanel, { bandera: '', ida });
    normal.pintar(normal.Regreso);
    normal.efectos();
    await esperarEfectos();
    assert.equal(normal.navegaciones[0][0], '/login');
    assert.deepEqual(normal.salientes, []);
  });

  it('PrivateRoute sin sesión muestra la tarjeta en marco y redirige a /login con la bandera apagada', () => {
    const marco = montarPrueba(PLANTA + destinoPanel);
    const html = marco.pintar(marco.Privada);
    marco.efectos();
    comprobarTarjeta(marco, html);
    const normal = montarPrueba(PLANTA + destinoPanel, { bandera: '' });
    assert.equal(normal.pintar(normal.Privada), '');
    assert.deepEqual(normal.navegaciones, [['/login', { replace: true,
      state: { from: { pathname: '/produccion', search: '?marco=inicio', hash: '' } } }]]);
    assert.deepEqual(normal.salientes, []);
  });
});

// 12-dic-2026 · Se prueba la sesión del marco desde el armazón hasta el interceptor y la tarjeta.
describe('sesión del marco confirmada por Taller', () => {
  const usuario = { rol: 'prueba' };
  const sub = 'cuenta-de-prueba';
  const token = tokenDePrueba({ c3g_sub: sub });
  const verificada = [200, { success: true, data: { usuario } }];

  function comprobarSesionVencida(prueba) {
    assert.equal(prueba.guardado.has('token'), false);
    assert.equal(prueba.guardado.has('user'), false);
    assert.deepEqual(prueba.eventos, ['auth:logout']);
    assert.deepEqual(prueba.avisos, []);
    assert.deepEqual(prueba.temporizadores, []);
    assert.ok(prueba.salientes.every(({ datos }) => datos.evento !== 'listo'));
    prueba.salientes.length = 0;
    const html = prueba.pintar(prueba.Privada);
    prueba.efectos();
    comprobarTarjeta(prueba, html, 'sesion-vencida');
  }

  it('espera la respuesta autenticada para mandar la huella y repetir el título', async () => {
    let responder;
    const respuesta = new Promise((resolver) => { responder = resolver; });
    const prueba = montarPrueba(PLANTA + destinoPanel, { token, usuario, responderApi: () => respuesta });
    prueba.pintar(prueba.ArmazonMarco);
    prueba.efectos();
    await esperarEfectos();
    assert.deepEqual(prueba.rutas, ['/api/auth/verify']);
    assert.deepEqual(prueba.salientes.map(({ datos }) => datos.evento), ['titulo']);
    responder(verificada);
    await esperarEfectos();
    const persona = createHash('sha256').update(`inicio3g-yo:${sub}`).digest('base64url').slice(0, 16);
    const [titulo, listo, tituloRepetido] = prueba.salientes;
    assert.equal(prueba.salientes.length, 3);
    assert.deepEqual(listo, { destino: ORIGEN_INICIO,
      datos: { tipo: '3g-panel', v: 1, sistema: 'planta', evento: 'listo', persona } });
    assert.deepEqual(tituloRepetido, titulo);
  });

  // 22-dic-2026 (el dueño: «en mi panel veo Avance por área y Proyectos activos») · En Dirección no se repiten las
  // pestañas de Planta (Tablero · Avance por área): las pantallas de producción son las del panel.
  it('en Dirección no salen las pestañas de Planta; en los otros paneles sí', () => {
    const prueba = montarPrueba(PLANTA + destinoPanel, { token, usuario: { rol: 'administrador' }, responderApi: () => new Promise(() => {}) });
    const normal = prueba.pintar(prueba.ArmazonMarco);
    assert.match(normal, /aria-label="Pantallas de producción"/);
    assert.match(normal, /Avance por área/);
    prueba.recibir('visible', { presentacion: 'direccion' });
    const direccion = prueba.pintar(prueba.ArmazonMarco);
    assert.doesNotMatch(direccion, /Pantallas de producción|Avance por área/);
  });

  it('un JWT ya vencido se borra y pide entrar sin consultar al servidor ni mandar listo', () => {
    const vencido = tokenDePrueba({ c3g_sub: sub, exp: 1 });
    const prueba = montarPrueba(PLANTA + destinoPanel, { token: vencido, usuario });
    prueba.pintar(prueba.ArmazonMarco);
    prueba.efectos();
    assert.deepEqual(prueba.rutas, []);
    comprobarSesionVencida(prueba);
  });

  it('un 401 al verificar un JWT revocado pide entrar incluso si el token ya se borró', async () => {
    for (const borrado of [false, true]) {
      const prueba = montarPrueba(PLANTA + destinoPanel, { token, usuario, responderApi: () => {
        if (borrado) prueba.guardado.delete('token');
        return [401, { success: false }];
      } });
      prueba.pintar(prueba.ArmazonMarco);
      prueba.efectos();
      await esperarEfectos();
      assert.deepEqual(prueba.rutas, ['/api/auth/verify']);
      comprobarSesionVencida(prueba);
    }
  });

  it('después de listo un 401 con el token ya borrado vence la sesión una sola vez', async () => {
    const prueba = montarPrueba(PLANTA + destinoPanel, { token, usuario, responderApi: ({ url }) => {
      if (url === '/auth/verify') return verificada;
      prueba.guardado.delete('token');
      return [401, { success: false }];
    } });
    prueba.pintar(prueba.ArmazonMarco);
    prueba.efectos();
    await esperarEfectos();
    assert.ok(prueba.salientes.some(({ datos }) => datos.evento === 'listo'));
    await assert.rejects(prueba.apiReal.get('/dato-de-prueba'), (error) => error.response?.status === 401);
    const respuesta = await prueba.apiReal.get('/dato-de-prueba', { validateStatus: () => true });
    assert.equal(respuesta.status, 401);
    assert.equal(prueba.guardado.has('user'), false);
    assert.deepEqual(prueba.salientes.filter(({ datos }) => datos.evento === 'necesita-entrar'), [{ destino: ORIGEN_INICIO,
      datos: { tipo: '3g-panel', v: 1, sistema: 'planta', evento: 'necesita-entrar', motivo: 'sesion-vencida' } }]);
    assert.deepEqual(prueba.avisos, [['No se guardó: tu sesión terminó']]);
    assert.deepEqual(prueba.eventos, []);
    assert.deepEqual(prueba.temporizadores, []);
  });

  it('un 401 atrasado conserva la sesión si la petición mandó otro token', async () => {
    const nuevo = tokenDePrueba({ c3g_sub: 'otra-cuenta-de-prueba' });
    const prueba = montarPrueba(PLANTA + destinoPanel, { token, usuario, responderApi: ({ headers }) => {
      assert.equal(headers.Authorization, `Bearer ${token}`);
      prueba.guardado.set('token', nuevo);
      return [401, { success: false }];
    } });
    const respuesta = await prueba.apiReal.get('/dato-de-prueba', { validateStatus: () => true });
    assert.equal(respuesta.status, 401);
    assert.equal(prueba.guardado.get('token'), nuevo);
    assert.equal(prueba.marco.sesionVencida(), false);
    assert.deepEqual(prueba.eventos, []);
    assert.deepEqual(prueba.salientes, []);
  });

  it('con la bandera apagada el 401 conserva el aviso y la redirección a /login de siempre', async () => {
    const prueba = montarPrueba(PLANTA + destinoPanel, { bandera: '', token, usuario,
      responderApi: () => [401, { success: false }] });
    await assert.rejects(prueba.apiReal.get('/dato-de-prueba'), /Respuesta de prueba 401/);
    assert.equal(prueba.guardado.has('token'), false);
    assert.equal(prueba.guardado.has('user'), false);
    assert.deepEqual(prueba.eventos, ['auth:logout']);
    assert.deepEqual(prueba.avisos, [['Tu sesión ha expirado. Por favor, inicia sesión nuevamente.', { duration: 4000 }]]);
    assert.deepEqual(prueba.salientes, []);
    assert.deepEqual(prueba.temporizadores.map(({ ms }) => ms), [500]);
    prueba.temporizadores[0].fn();
    assert.equal(prueba.ventana.location.href, '/login');
  });
});

describe('lecturas de Producción', () => {
  // 12-dic-2026 · El servicio de Producción hace las llamadas reales contra una API que solo las cuenta.
  it('oculto evita /api/produccion/sincronizar al montar, al sondear y al pedir sincronización', async () => {
    for (const bandera of ['1', '']) {
      const prueba = montarPrueba(PLANTA + destinoPanel, { bandera });
      prueba.recibir('oculto');
      const datos = prueba.useProduccionData({ autoSync: true, refreshInterval: 1000 });
      prueba.efectos();
      await esperarEfectos();
      prueba.intervalos.get(1000)();
      await datos.sincronizarSheets();
      const sincronizaciones = () => prueba.rutas.filter((ruta) => ruta === '/api/produccion/sincronizar').length;
      assert.equal(sincronizaciones(), bandera ? 0 : 3);
      if (bandera) {
        prueba.recibir('visible');
        prueba.intervalos.get(1000)();
        await esperarEfectos();
        assert.equal(sincronizaciones(), 1);
        prueba.recibir('oculto');
        prueba.intervalos.get(1000)();
        await datos.sincronizarSheets();
        assert.equal(sincronizaciones(), 1);
      }
    }
  });

  it('Avance y Tablero avisan el error inicial, recuperan listo con el último título y callan los fallos de sondeo', async () => {
    const bien = { success: true, data: { resumen: {}, estadisticas: {} } };
    for (const [pantalla, intervalo] of [['avance', 30000], ['tablero', 60000]]) {
      let respuesta = { success: false };
      const prueba = montarPrueba(PLANTA + destinoPanel, { respuesta: () => respuesta });
      if (pantalla === 'avance') prueba.pintar(prueba.Avance);
      else prueba.useProduccionData();
      prueba.marco.titulo('Producción');
      prueba.efectos();
      await esperarEfectos();
      assert.deepEqual(prueba.salientes.map(({ datos }) => datos.evento), ['titulo']);
      prueba.marco.listo('persona-de-prueba');
      assert.deepEqual(prueba.salientes.slice(1).map(({ datos }) => datos.evento), ['listo', 'titulo', 'error']);
      prueba.marco.titulo('Avance de prueba');
      respuesta = bien;
      prueba.intervalos.get(intervalo)();
      await esperarEfectos();
      assert.deepEqual(prueba.salientes.slice(-2).map(({ datos }) => datos), [
        { tipo: '3g-panel', v: 1, sistema: 'planta', evento: 'listo', persona: 'persona-de-prueba' },
        { tipo: '3g-panel', v: 1, sistema: 'planta', evento: 'titulo', titulo: 'Avance de prueba' },
      ]);
      const mensajes = prueba.salientes.length;
      respuesta = { success: false };
      prueba.intervalos.get(intervalo)();
      await esperarEfectos();
      assert.equal(prueba.salientes.length, mensajes);
    }
  });
});
