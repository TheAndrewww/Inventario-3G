// 13-dic-2026 · Comprueba la marca fija con pantallas de prueba y sin servicios.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { before, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import postcss from 'postcss';

const require = createRequire(import.meta.url);
const raiz = fileURLToPath(new URL('../', import.meta.url));
const marca = '<span class="g3-logo-completo" role="img" aria-label="3G Arquitectura Textil"></span>';
const marcaChica = '<span class="g3-logo-marca" aria-hidden="true">3G</span>';
const destino = '/inicio-de-prueba';

// 13-dic-2026 · Usa el enrutador real y sustituye la campana, que necesita la sesión.
async function pintar() {
  const resultado = await build({
    absWorkingDir: raiz,
    stdin: {
      resolveDir: raiz,
      loader: 'jsx',
      contents: `
        import { renderToStaticMarkup } from 'react-dom/server';
        import { MemoryRouter } from 'react-router-dom';
        import { BarraSuperior } from './src/rediseno2/fundacion/armazon/BarraSuperior';
        import { EsqueletoArmazon } from './src/rediseno2/fundacion/armazon/EsqueletoArmazon';
        import { Riel } from './src/rediseno2/fundacion/armazon/Riel';
        import VistaEntrar, { VistaEntrando } from './src/rediseno2/gestion/VistaEntrar';
        import VistaTerminalCodigo from './src/rediseno2/piso/VistaTerminalCodigo';
        import { MarcoPublico } from './src/rediseno2/publicas/PiezasPublicas';
        const html = (vista) => renderToStaticMarkup(<MemoryRouter>{vista}</MemoryRouter>);
        exports.pantallas = () => ({
          riel: html(<Riel grupos={[]} inicio="${destino}" />),
          cajon: html(<Riel grupos={[]} inicio="${destino}" abierto />),
          barra: html(<BarraSuperior inicio="${destino}" area="Área de prueba" titulo="Pantalla de prueba" />),
          carga: html(<EsqueletoArmazon />),
          entrar: html(<VistaEntrar conFormulario formData={{ email: '', password: '' }} handleChange={() => {}} />),
          regreso: html(<VistaEntrando texto="Entrando…" />),
          terminal: html(<VistaTerminalCodigo codigo="" />),
          tvPublica: html(<MarcoPublico tema="oscuro" titulo="Pantalla de prueba" />),
        });
      `,
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
    loader: { '.js': 'jsx', '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{
      name: 'campana-sin-sesion',
      setup(compilador) {
        compilador.onResolve({ filter: /\/NotificacionesDropdown$/ }, () => ({ path: 'campana', namespace: 'prueba' }));
        compilador.onLoad({ filter: /./, namespace: 'prueba' }, () => ({ contents: 'export default () => null;' }));
      },
    }],
  });

  const vistas = {};
  new Function('require', 'exports', resultado.outputFiles[0].text)(require, vistas);
  globalThis.window = { G3_TEMA_PISO: 'oscuro' };
  try {
    return vistas.pantallas();
  } finally {
    delete globalThis.window;
  }
}

let pantallas;
before(async () => {
  pantallas = await pintar();
});

// 13-dic-2026 · Comprueba el enlace sin depender del orden de los atributos que escribe React Router.
function comprobarLiga(html, clase, contenido) {
  const liga = html.match(new RegExp(`<a class="${clase}"[^>]*>.*?</a>`))?.[0];
  assert.ok(liga, `Falta el enlace con clase "${clase}"`);
  assert.ok(liga.includes(`href="${destino}"`));
  assert.match(liga, /aria-label="Taller, inicio"/);
  assert.ok(liga.endsWith(`>${contenido}</a>`));
}

// 13-dic-2026 · El riel y el cajón comparten un enlace con el nombre y las dos marcas.
it('el riel y el cajón siempre incluyen el logo completo y conservan la liga a Inicio', () => {
  const nombre = '<span class="g3-logo-sistema">Taller<small>3G Velarias</small></span>';
  const contenido = marca + nombre + marcaChica;
  comprobarLiga(pantallas.riel, 'g3-logo g3-logo--completo r2-riel-logo', contenido);
  comprobarLiga(pantallas.cajon, 'g3-logo g3-logo--completo r2-riel-logo', contenido);
  assert.ok(pantallas.carga.includes(`<span class="g3-logo g3-logo--completo r2-riel-logo">${contenido}</span>`));
});

// 13-dic-2026 · El logo de la barra compacta va solo y el enlace móvil conserva su isologo.
it('la barra compacta siempre incluye el logo sin subtítulo', () => {
  comprobarLiga(pantallas.barra, 'g3-logo g3-logo--completo r2-barra-logo-completo', marca);
  comprobarLiga(pantallas.barra, 'g3-logo r2-barra-logo r2-solo-movil', marcaChica);
  assert.ok(pantallas.carga.includes(`<span class="g3-logo g3-logo--completo r2-barra-logo-completo">${marca}</span>`));
});

// 13-dic-2026 · En las pantallas de entrada, el logo grande va antes del título.
it('muestra el logo grande en Entrar, en el regreso y en el código de la terminal', () => {
  for (const html of [pantallas.entrar, pantallas.regreso]) {
    assert.ok(html.includes(`<div class="g3-logo--grande">${marca}</div><h1`));
  }
  assert.ok(pantallas.terminal.includes(`<header class="r2-pi-codigo-cab"><div class="g3-logo--grande r2-pi-codigo-logo">${marca}</div>`));
  assert.ok(pantallas.terminal.includes('<p class="r2-pi-codigo-pie">3G Velarias · Sistema de producción</p>'));
});

// 13-dic-2026 · La pieza pública se usa en la TV del calendario y conserva su isologo.
it('la TV pública conserva su isologo', () => {
  assert.match(pantallas.tvPublica, /class="g3-logo-marca r2-tv-marca"/);
  assert.doesNotMatch(pantallas.tvPublica, /g3-logo-completo/);
});

// 13-dic-2026 · Protege la altura y la visibilidad de las marcas según el ancho.
it('el CSS reserva la barra de 72 px y el logo de 160 px al escritorio compacto', () => {
  const hoja = postcss.parse(readFileSync(new URL('../src/rediseno2/fundacion/r2.css', import.meta.url), 'utf8'));
  const compacto = '(min-width: 861px) and (max-width: 1200px)';
  const raizDiseno = ':root[data-diseno="3g"]';
  const soloRiel = `${raizDiseno} .r2-riel:not(.r2-riel--abierto) .r2-riel-logo`;
  const alturas = [];
  hoja.walkDecls('--r2-barra-alto', ({ value, parent }) => {
    alturas.push([value, parent.selector, parent.parent.params]);
  });
  assert.deepEqual(alturas.filter(([alto]) => alto === '72px'), [
    ['72px', `${raizDiseno} .r2-marco > .r2-columna`, compacto],
  ]);
  assert.ok(alturas.some(([alto, selector, rango]) => alto === '56px' && selector === raizDiseno && rango === undefined));

  // 13-dic-2026 · Comprueba las declaraciones dentro y fuera del rango compacto.
  function valores(selector, propiedad, rango) {
    const encontrados = [];
    hoja.walkDecls(propiedad, ({ value, parent }) => {
      if (parent.selectors.includes(selector) && parent.parent.params === rango) encontrados.push(value);
    });
    return encontrados;
  }

  const logoBarra = `${raizDiseno} .r2-barra-logo-completo`;
  assert.deepEqual(valores(logoBarra, 'display'), ['none']);
  assert.deepEqual(valores(logoBarra, 'display', compacto), ['inline-flex']);
  assert.deepEqual(valores(logoBarra, '--g3-logo-ancho', compacto), ['160px']);
  assert.deepEqual(valores(`${raizDiseno} .r2-barra`, 'align-items'), ['center']);
  assert.deepEqual(valores(`${raizDiseno} .r2-encabezado--pestanas`, 'top'), ['var(--r2-barra-alto)']);
  assert.deepEqual(valores(`${raizDiseno} .r2-filtros--fija`, 'top'), ['calc(var(--r2-barra-alto) + var(--r2-enc-fijo))']);
  // 13-dic-2026 · Alinea el logo del riel ancho con los íconos y los títulos de grupo.
  assert.deepEqual(valores(`${raizDiseno} .r2-riel-logo`, 'padding'), ['16px 8px 12px']);
  assert.deepEqual(valores(`${soloRiel} > .g3-logo-completo`, 'display', compacto), ['none']);
  assert.deepEqual(valores(`${soloRiel} > .g3-logo-sistema`, 'display', compacto), ['none']);
  assert.deepEqual(valores(`${soloRiel} > .g3-logo-marca`, 'display', compacto), ['block']);
});

// 13-dic-2026 · Comprueba que la hoja del paquete sigue siendo la copia oficial.
it('la huella del CSS es la publicada en Diseño 3G v2.2.0', () => {
  const css = readFileSync(new URL('../src/diseno-3g/diseno-3g.css', import.meta.url));
  assert.equal(createHash('sha256').update(css).digest('hex'), '431b4aacf0379e4fa538c51e82736fa27b3861117e3c2315ebd0895a9c4d63fc');
});
