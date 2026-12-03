// Entrar a Planta con tu cuenta 3G (3-dic-2026): valores por omisión, ?despues= seguro, ida desde otro dominio y la ruta
// /entrar/cuentas3g. Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  configCuentas3g, destinoInterno, despuesDe, idaDesdeOtroOrigen, ubicacionDe,
  EMISOR_OMISION, CLIENTE_OMISION, ORIGEN_OMISION, RUTA_ENTRAR,
} from '../src/services/cuentas3gValores.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (ruta) => readFileSync(join(RAIZ, ruta), 'utf8');

describe('valores por omisión (repo público: nada secreto)', () => {
  it('sin variables: «ambos» con Cuentas 3G, cliente «planta» y origen planta.3gvelarias.com', () => {
    assert.deepEqual(configCuentas3g({}), {
      modo: 'ambos', emisor: 'https://cuentas.3gvelarias.com', clienteId: 'planta', origen: 'https://planta.3gvelarias.com',
    });
    assert.deepEqual(configCuentas3g(undefined), configCuentas3g({}));
    assert.equal(EMISOR_OMISION, 'https://cuentas.3gvelarias.com');
    assert.equal(CLIENTE_OMISION, 'planta');
    assert.equal(ORIGEN_OMISION, 'https://planta.3gvelarias.com');
  });
  it('las variables VITE_ mandan; «apagado» o un modo que no existe = apagado', () => {
    assert.equal(configCuentas3g({ VITE_CUENTAS3G_MODO: 'apagado' }).modo, 'apagado');
    assert.equal(configCuentas3g({ VITE_CUENTAS3G_MODO: ' SOLO ' }).modo, 'solo');
    assert.equal(configCuentas3g({ VITE_CUENTAS3G_MODO: 'encendido' }).modo, 'apagado');
    assert.equal(configCuentas3g({ VITE_CUENTAS3G_MODO: '' }).modo, 'ambos', 'vacía = por omisión');
    const c = configCuentas3g({
      VITE_CUENTAS3G_EMISOR: 'https://cuentas.ejemplo.test///', VITE_CUENTAS3G_CLIENTE_ID: 'otro', VITE_CUENTAS3G_ORIGEN: 'http://localhost:5173/x',
    });
    assert.equal(c.emisor, 'https://cuentas.ejemplo.test');
    assert.equal(c.clienteId, 'otro');
    assert.equal(c.origen, 'http://localhost:5173');
    assert.equal(configCuentas3g({ VITE_CUENTAS3G_ORIGEN: 'no es dirección' }).origen, ORIGEN_OMISION);
  });
});

describe('?despues= y el destino guardado: solo rutas internas', () => {
  it('acepta rutas propias (con consulta y #)', () => {
    assert.equal(destinoInterno('/pedidos-pendientes'), '/pedidos-pendientes');
    assert.equal(destinoInterno('/ordenes-compra?orden=OC-0836#x'), '/ordenes-compra?orden=OC-0836#x');
    assert.equal(destinoInterno('/a/../inventario'), '/inventario');
  });
  it('rechaza otro sitio, «//», «/\\», caracteres de control y lo que no es texto', () => {
    for (const d of ['//otro.sitio', '/\\otro.sitio', '/\t/otro.sitio', '/\n/otro.sitio', '/\u0000x', 'https://otro.sitio/x',
      'javascript:alert(1)', 'inventario', '', null, undefined, 42]) {
      assert.equal(destinoInterno(d), null, JSON.stringify(d));
    }
  });
  it('despuesDe lee ?despues= y no vuelve a /login ni a /entrar', () => {
    assert.equal(despuesDe('?despues=%2Fpedidos-pendientes'), '/pedidos-pendientes');
    assert.equal(despuesDe('?despues=%2Fordenes-compra%3Forden%3DOC-1'), '/ordenes-compra?orden=OC-1');
    for (const b of ['', '?x=1', '?despues=', '?despues=%2F%2Fotro.sitio', '?despues=%2F%09%2Fotro.sitio', '?despues=https%3A%2F%2Fotro.sitio',
      '?despues=%2Flogin', '?despues=%2Flogin%2F', '?despues=%2Fentrar%2Fcuentas3g%3Fdespues%3D%2Fx', '?despues=%2Fentrar%2Fregreso', null]) {
      assert.equal(despuesDe(b), null, String(b));
    }
  });
  it('ubicacionDe arma el state.from de /login', () => {
    assert.deepEqual(ubicacionDe('/ordenes-compra?orden=OC-1'), { pathname: '/ordenes-compra', search: '?orden=OC-1', hash: '' });
    assert.equal(ubicacionDe(null), undefined);
    assert.equal(ubicacionDe('//otro.sitio'), undefined);
  });
});

describe('ida desde otro dominio', () => {
  it('en planta.3gvelarias.com va directo a Cuentas 3G (null)', () => {
    assert.equal(idaDesdeOtroOrigen('https://planta.3gvelarias.com', ORIGEN_OMISION, '/inventario'), null);
  });
  it('desde otro origen manda a planta.3gvelarias.com/entrar/cuentas3g con ?despues=', () => {
    assert.equal(RUTA_ENTRAR, '/entrar/cuentas3g');
    assert.equal(idaDesdeOtroOrigen('https://planta-vieja.ejemplo.test', ORIGEN_OMISION, '/ordenes-compra?orden=OC-1'),
      'https://planta.3gvelarias.com/entrar/cuentas3g?despues=%2Fordenes-compra%3Forden%3DOC-1');
    assert.equal(idaDesdeOtroOrigen('http://localhost:5173', ORIGEN_OMISION, null), 'https://planta.3gvelarias.com/entrar/cuentas3g');
    assert.equal(idaDesdeOtroOrigen('http://localhost:5173', ORIGEN_OMISION, '/'), 'https://planta.3gvelarias.com/entrar/cuentas3g');
    assert.equal(idaDesdeOtroOrigen('http://localhost:5173', ORIGEN_OMISION, '//otro.sitio'), 'https://planta.3gvelarias.com/entrar/cuentas3g',
      'un destino de fuera se tira');
  });
});

describe('dónde se usa', () => {
  it('cuentas3g.js toma los valores de cuentas3gValores.js, variable por variable (no el import.meta.env entero)', () => {
    const c = leer('src/services/cuentas3g.js');
    assert.match(c, /from '\.\/cuentas3gValores\.js'/);
    assert.doesNotMatch(c.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'), /import\.meta\.env(?![.\w])/);
    for (const v of ['MODO', 'EMISOR', 'CLIENTE_ID', 'ORIGEN']) assert.match(c, new RegExp(`import\\.meta\\.env\\.VITE_CUENTAS3G_${v}`));
    assert.match(c, /export async function irACuentas3g\(destino\) \{\s*const otroOrigen = idaDesdeOtroOrigen\(window\.location\.origin, C3G\.origen, destino\);/);
  });
  it('/login: el botón depende del estado del servidor (no se ve mientras llega)', () => {
    const l = leer('src/pages/LoginPage.jsx');
    assert.match(l, /const botonC3g = conC3g && \(modoServidor === 'ambos' \|\| modoServidor === 'solo'\);/);
    assert.match(l, /conC3g=\{vistaC3g\}/);
  });
  it('App.jsx: /entrar/cuentas3g pública (fuera del AuthProvider) y siempre; /entrar/regreso salvo con «apagado»', () => {
    const app = leer('src/App.jsx');
    const publicas = app.slice(0, app.indexOf('<AuthProvider>'));
    assert.match(publicas, /<Route path="\/entrar\/cuentas3g" element=\{<EntrarCuentas3gPage \/>\} \/>/);
    assert.match(publicas, /modoCuentas3g\(\) !== 'apagado' && <Route path="\/entrar\/regreso"/);
  });
  it('repositorio público: solo dominios *.3gvelarias.com, sin IP, nip.io, railway.app ni secretos', () => {
    for (const f of ['src/services/cuentas3gValores.js', 'src/services/cuentas3g.js', 'src/pages/EntrarCuentas3gPage.jsx']) {
      const t = leer(f);
      for (const m of t.matchAll(/https?:\/\/([\w.-]+)/g)) {
        assert.match(m[1], /(^|\.)3gvelarias\.com$|^localhost$|\.test$|\.invalid$/, `${f}: ${m[0]}`);
      }
      assert.doesNotMatch(t, /nip\.io|railway\.app|\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|SECRETO\s*=|client_secret/i, f);
    }
  });
});
