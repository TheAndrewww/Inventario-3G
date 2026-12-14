// 13-dic-2026 · Comprueba la marca fija con pantallas de prueba y sin servicios.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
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

// 14-dic-2026 · El riel lleva la placa y la barra móvil conserva el enlace con su isologo.
it('la barra y su esqueleto dejan la placa en el riel', () => {
  assert.doesNotMatch(pantallas.barra, /r2-barra-logo-completo|g3-logo-placa/);
  comprobarLiga(pantallas.barra, 'g3-logo r2-barra-logo r2-solo-movil', marcaChica);
  assert.doesNotMatch(pantallas.carga, /r2-barra-logo-completo|g3-logo-placa/);
});

// 13-dic-2026 · El logo grande usa la placa antes del título de las pantallas de entrada.
it('muestra el logo grande en placa en Entrar, en el regreso y en el código de la terminal', () => {
  const placa = 'g3-logo g3-logo--completo g3-logo--grande';
  for (const html of [pantallas.entrar, pantallas.regreso]) {
    assert.ok(html.includes(`<div class="${placa}">${marca}</div><h1`));
  }
  assert.ok(pantallas.terminal.includes(`<header class="r2-pi-codigo-cab"><div class="${placa} r2-pi-codigo-logo">${marca}</div>`));
  assert.ok(pantallas.terminal.includes('<p class="r2-pi-codigo-pie">3G Velarias · Sistema de producción</p>'));
});

// 13-dic-2026 · La pieza pública se usa en la TV del calendario y conserva su isologo.
it('la TV pública conserva su isologo', () => {
  assert.match(pantallas.tvPublica, /class="g3-logo-marca r2-tv-marca"/);
  assert.doesNotMatch(pantallas.tvPublica, /g3-logo-completo/);
});

// 14-dic-2026 · Protege la altura de la barra y los bordes de la placa según el ancho.
it('el CSS fija 72 px en escritorio, conserva 56 px en celular y llena el riel ancho', () => {
  const hoja = postcss.parse(readFileSync(new URL('../src/rediseno2/fundacion/r2.css', import.meta.url), 'utf8'));
  const compacto = '(min-width: 861px) and (max-width: 1200px)';
  const raizDiseno = ':root[data-diseno="3g"]';
  const soloRiel = `${raizDiseno} .r2-riel:not(.r2-riel--abierto) .r2-riel-logo`;
  const alturas = [];
  hoja.walkDecls('--r2-barra-alto', ({ value, parent }) => {
    alturas.push([value, parent.selector, parent.parent.params]);
  });
  assert.deepEqual(alturas.filter(([alto]) => alto === '72px'), [
    ['72px', raizDiseno, '(min-width: 861px)'],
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

  assert.doesNotMatch(hoja.toString(), /r2-barra-logo-completo/);
  assert.deepEqual(valores(`${raizDiseno} .r2-barra`, 'align-items'), ['center']);
  assert.deepEqual(valores(`${raizDiseno} .r2-encabezado--pestanas`, 'top'), ['var(--r2-barra-alto)']);
  assert.deepEqual(valores(`${raizDiseno} .r2-filtros--fija`, 'top'), ['calc(var(--r2-barra-alto) + var(--r2-enc-fijo))']);
  // 14-dic-2026 · Fija el margen base de la placa y conserva el del riel angosto.
  assert.deepEqual(valores(`${raizDiseno} .r2-riel-logo`, 'margin'), ['12px 0 14px -4px']);
  assert.deepEqual(valores(soloRiel, 'margin', compacto), ['0']);
  assert.deepEqual(valores(soloRiel, 'padding', compacto), ['0']);
  assert.deepEqual(valores(soloRiel, 'background', compacto), ['transparent']);
  assert.deepEqual(valores(soloRiel, 'box-shadow', compacto), ['none']);
  assert.deepEqual(valores(`${soloRiel} > .g3-logo-completo`, 'display', compacto), ['none']);
  assert.deepEqual(valores(`${soloRiel} > .g3-logo-sistema`, 'display', compacto), ['none']);
  assert.deepEqual(valores(`${soloRiel} > .g3-logo-marca`, 'display', compacto), ['block']);
  // 14-dic-2026 · En el riel ancho ambas orillas de la placa salen del relleno común del riel.
  const ancho = '(min-width: 1201px)';
  assert.deepEqual(valores(`${raizDiseno} .r2-riel:not(.r2-riel--abierto) .r2-riel-cab`, 'padding-inline', ancho), ['0']);
  assert.deepEqual(valores(soloRiel, 'width', ancho), ['100%']);
  assert.deepEqual(valores(soloRiel, 'margin', ancho), ['12px 0 14px']);
  assert.deepEqual(valores(soloRiel, 'padding', ancho), ['16px 16px 12px']);
  assert.deepEqual(valores(`${soloRiel} > .g3-logo-completo`, '--g3-logo-ancho', ancho), ['100%']);
});

// 14-dic-2026 · Detecta si vuelve el atributo retirado o una opción que lo active.
it('el ajuste de la placa es fijo en el CSS, HTML y código del Taller', () => {
  const repositorio = fileURLToPath(new URL('../../', import.meta.url));
  const carpetasGeneradas = new Set(['node_modules', 'dist', 'coverage']);
  const extensionFuente = /\.(css|html|[cm]?[jt]sx?|sh|py|sql|svg)$/i;
  const ajusteRetirado = /placa[-_]?ajuste/i;

  function revisar(carpeta) {
    for (const entrada of readdirSync(carpeta, { withFileTypes: true })) {
      if (entrada.name.startsWith('.') || carpetasGeneradas.has(entrada.name)) continue;
      const ruta = join(carpeta, entrada.name);
      if (entrada.isDirectory()) {
        revisar(ruta);
      } else if (entrada.isFile() && extensionFuente.test(entrada.name)) {
        assert.equal(ajusteRetirado.test(readFileSync(ruta, 'utf8')), false, relative(repositorio, ruta));
      }
    }
  }

  revisar(repositorio);
});

// 13-dic-2026 · Fija el fondo y la tinta de las placas que usan el riel y las pantallas de entrada.
it('las placas tienen fondo gris profundo, tinta blanca y conservan el cuadro rojo', () => {
  const hoja = postcss.parse(readFileSync(new URL('../src/diseno-3g/diseno-3g.css', import.meta.url), 'utf8'));
  function valor(selector, propiedad) {
    return hoja.nodes.filter((nodo) => nodo.selectors?.includes(`[data-diseno="3g"] ${selector}`))
      .flatMap((regla) => regla.nodes)
      .find((nodo) => nodo.prop === propiedad)?.value;
  }

  for (const [placa, logo, relleno, radio] of [
    ['.g3-logo.g3-logo--completo', '.g3-logo--completo .g3-logo-completo', '16px 16px 12px', '14px'],
    ['.g3-logo-placa', '.g3-logo-placa .g3-logo-completo', '6px 10px', '10px'],
  ]) {
    assert.equal(valor(placa, 'background'), 'var(--g3-logo-placa, #0E1414)');
    assert.equal(valor(placa, 'padding'), relleno);
    assert.equal(valor(placa, 'border-radius'), radio);
    assert.equal(valor(placa, 'box-shadow'), '0 0 0 1px rgba(250, 252, 252, .10)');
    assert.equal(valor(logo, 'color'), '#FAFCFC');
  }
  assert.equal(valor('.g3-logo--completo .g3-logo-sistema', 'color'), '#D5DCDC');
  assert.equal(valor('.g3-logo--completo .g3-logo-sistema', 'border-top-color'), 'rgba(250, 252, 252, .18)');
  assert.equal(valor('.g3-logo-placa .g3-logo-completo', '--g3-logo-ancho'), '142px');
  assert.equal(valor('.g3-logo-completo::before', 'background'), 'currentColor');
  assert.match(valor('.g3-logo-completo', 'background'), /%23BE202E/);
});

// 14-dic-2026 · Comprueba que la hoja del paquete sigue siendo la copia oficial.
it('la huella del CSS es la publicada en Diseño 3G v2.3.0', () => {
  const css = readFileSync(new URL('../src/diseno-3g/diseno-3g.css', import.meta.url));
  assert.equal(createHash('sha256').update(css).digest('hex'), 'fc6a7994153ad5465c42dfc72ec2637e9afbd517167686f926838b05b9b3deac');
});
