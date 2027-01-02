// 23-dic-2026 · Archivos viejos de Drive desde la copia (COPIA_DRIVE): la fecha en la ventana de la obra y los planos que la
// terminal le pide al servidor (`porServidor`). Sin la marca y sin la fecha, todo queda como siempre. Datos inventados.
// Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { textoCopiaDel } from '../src/rediseno2/produccion/reglasCarpeta.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
let P;
before(async () => {
  const { build } = createRequire(join(RAIZ, 'package.json'))('esbuild');
  const r = await build({
    // 2-ene-2027 · Se prueba la petición del visor sin navegador ni red.
    stdin: { contents: `export * from './src/rediseno2/piso/obrasPiso.js';
      export { cargarPlano } from './src/rediseno2/piso/usePlanosB2.js';`, resolveDir: RAIZ },
    bundle: true, write: false, format: 'esm', platform: 'node',
    logLevel: 'silent', jsx: 'automatic', loader: { '.js': 'jsx', '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(join(RAIZ, 'package.json'))});` },
  });
  P = await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`);
});

const DRIVE = { id: 'planoprueba0001', nombre: 'OBRA - PATRONES.pdf', link: 'https://drive.google.com/file/d/planoprueba0001/view' };
const POR_SERVIDOR = { ...DRIVE, porServidor: true };
const con = (status) => ({ response: { status } });

// 2-ene-2027 · Los avisos no abren una liga guardada ni generan una nueva.
it('en solo se explica qué hacer con un código de fábrica o un acceso directo', () => {
  for (const [sinLiga, texto] of [
    ['codigo', 'Para ver este plano, cierra sesión y entra con el código nuevo de tu área.'],
    ['acceso', 'Este plano no está en el sistema. Pide que lo suban de nuevo.'],
  ]) {
    for (const archivo of [{ ...DRIVE, sinLiga }, { sinLiga }]) {
      assert.equal(P.ligaPlano(archivo), null);
      assert.equal(P.sePideAlServidor(archivo), false);
      const plano = P.planoParaVisor(archivo, 0);
      assert.deepEqual([plano.src, plano.aviso], [null, texto]);
    }
  }
});

// 2-ene-2027 · Con el reloj simulado se comprueban los dos intentos extra y el botón del visor.
it('espera por ocupado y por red, se detiene y al tocar Reintentar pide otra vez', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const mapa = new Map();
  const archivo = { ...POR_SERVIDOR, reintentar: true };
  let veces = 0;
  const pedir = async () => {
    veces++;
    if (veces === 2) throw new Error('Sin red');
    if (veces <= 3) throw con(503);
    return new Blob();
  };
  const esperar = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(r => setImmediate(r));
    return P.planoParaVisor(archivo, 0, { cargados: Object.fromEntries(mapa) });
  };
  P.cargarPlano(mapa, 1, archivo, pedir, () => {});
  await esperar(0);
  assert.equal((await esperar(4999)).aviso, P.TEXTO_ABRIENDO_PLANO);
  assert.equal(veces, 1);
  assert.equal((await esperar(1)).aviso, P.TEXTO_ABRIENDO_PLANO);
  assert.equal(veces, 2);
  const error = await esperar(10000);
  assert.match(error.aviso, /No se pudo/);
  await esperar(60000);
  assert.equal(veces, 3);
  error.reintentar();
  error.reintentar();
  const abierto = await esperar(0);
  assert.equal(veces, 4);
  assert.match(abierto.src, /^blob:/);
  URL.revokeObjectURL(abierto.src);
});

// 2-ene-2027 · La espera de una visita anterior no vuelve a pedir ni sustituye el plano al reabrir.
it('cerrar y abrir durante la espera deja solo la petición nueva', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const mapa = new Map();
  const archivo = { ...POR_SERVIDOR, reintentar: true };
  let veces = 0;
  const abrir = () => P.cargarPlano(mapa, 1, archivo, async () => {
    if (++veces === 1) throw con(429);
    return new Blob();
  }, () => {});
  abrir();
  await new Promise(r => setImmediate(r));
  mapa.clear();
  abrir();
  await new Promise(r => setImmediate(r));
  const abierto = mapa.get(archivo.id);
  t.mock.timers.tick(20000);
  await new Promise(r => setImmediate(r));
  assert.equal(veces, 2);
  assert.equal(mapa.get(archivo.id), abierto);
  URL.revokeObjectURL(abierto.src);
});

// 2-ene-2027 · Sin la marca se mantiene el error anterior. Un rechazo definitivo no se repite.
it('sin bandera, con 403 o con 404 pide una sola vez y no ofrece reintentar', async () => {
  for (const [archivo, estado] of [[POR_SERVIDOR, 503], [{ ...POR_SERVIDOR, reintentar: true }, 403], [{ ...POR_SERVIDOR, reintentar: true }, 404]]) {
    const mapa = new Map();
    let veces = 0;
    P.cargarPlano(mapa, 1, archivo, async () => { veces++; throw con(estado); }, () => {});
    await new Promise(r => setImmediate(r));
    assert.equal(veces, 1);
    assert.deepEqual(mapa.get(archivo.id), { error: P.motivoPlano(con(estado), archivo) });
  }
});

describe('la fecha de la copia', () => {
  it('se dice en una línea, con el día y el mes', () => {
    assert.equal(textoCopiaDel('2026-12-22'), 'Se muestra la copia del 22 de diciembre.');
    assert.equal(textoCopiaDel('2027-01-01'), 'Se muestra la copia del 1 de enero.');
  });
  it('sin fecha (Drive, como siempre) no se dice nada', () => {
    for (const v of [undefined, null, '', 'ayer']) assert.equal(textoCopiaDel(v), null);
  });
});

describe('un plano de Drive con porServidor', () => {
  it('no lleva liga: se pide al servidor, como los de B2; sin la marca, la liga de siempre', () => {
    assert.equal(P.ligaPlano(POR_SERVIDOR), null);
    assert.equal(P.sePideAlServidor(POR_SERVIDOR), true);
    for (const a of [DRIVE, { ...DRIVE, porServidor: false }]) {
      assert.equal(P.sePideAlServidor(a), false);
      assert.equal(P.ligaPlano(a), 'https://drive.google.com/file/d/planoprueba0001/preview');
    }
    for (const a of [null, undefined]) assert.equal(P.sePideAlServidor(a), false);
  });
  it('en el visor: «Abriendo el plano…», el archivo ya bajado o por qué no se abrió', () => {
    const op = { nombreObra: 'OBRA', nombreArea: 'Manufactura' };
    const llegando = P.planoParaVisor(POR_SERVIDOR, 0, op);
    assert.deepEqual([llegando.src, llegando.aviso], [null, P.TEXTO_ABRIENDO_PLANO]);
    const listo = P.planoParaVisor(POR_SERVIDOR, 0, { ...op, cargados: { [DRIVE.id]: { src: 'blob:x' } } });
    assert.deepEqual([listo.src, listo.aparte, listo.aviso], ['blob:x', true, null]);
    assert.deepEqual(Object.keys(P.planoParaVisor(DRIVE, 0, op)), ['id', 'nombre', 'src']);
  });
  it('los textos no hablan de «planos de 2027»; los de B2 no cambian', () => {
    assert.equal(P.motivoPlano(con(403), POR_SERVIDOR), 'Para abrir los planos, esta pantalla necesita entrar con el código de su área.');
    for (const e of [con(404), con(500), new Error('Network Error')]) {
      assert.equal(P.motivoPlano(e, POR_SERVIDOR), 'No se pudo abrir el plano. Intenta de nuevo.');
    }
    const b2 = { id: 'b2_1_0123456789abcdef01234567', almacen: 'b2' };
    for (const e of [con(403), con(404), con(500)]) assert.equal(P.motivoPlano(e, b2), P.motivoPlano(e));
    assert.match(P.motivoPlano(con(403), b2), /planos de 2027/);
  });
});
