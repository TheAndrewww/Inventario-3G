// TAL-06 (10-dic-2026): la vista enseña archivos sin carpeta y la subida solo usa producción.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queMostrarCarpeta } from '../src/rediseno2/produccion/reglasCarpeta.js';
import { sinArchivosDeVentas } from '../src/rediseno2/produccion/reglasSubida.js';
// TAL-06 (10-dic-2026): prueba la cola y las descargas del modal sin navegador ni red.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { crearCola, esArchivoDeVentas } from '../src/rediseno2/produccion/colaMiniaturasVentas.js';

test('La vista distingue si falta carpeta, si está vacía o si tiene archivos de Ventas', () => {
  const deVentas = { categoria: 'ventas' };
  assert.equal(queMostrarCarpeta({ carpeta: null, archivos: [] }), 'sin-carpeta');
  assert.equal(queMostrarCarpeta({ carpeta: null, archivos: [deVentas] }), 'archivos');
  assert.equal(queMostrarCarpeta({ carpeta: {}, archivos: [] }), 'vacia');
  assert.equal(queMostrarCarpeta({ carpeta: {}, archivos: [deVentas] }), 'archivos');
});

test('La subida conserva los archivos de producción en orden y aparta los de Ventas', () => {
  const archivos = [{ categoria: 'manufactura' }, { categoria: 'ventas' }, { categoria: 'anterior' }, {}];
  assert.deepEqual(sinArchivosDeVentas(archivos), [archivos[0], archivos[2], archivos[3]]);
  assert.equal(archivos.length, 4);
  assert.deepEqual(sinArchivosDeVentas(), []);
  assert.deepEqual(sinArchivosDeVentas(null), []);
});

// TAL-06 (10-dic-2026): los lugares libres se entregan en el orden de llegada.
test('La cola admite dos miniaturas a la vez y atiende en orden', async () => {
  const cola = crearCola(2);
  const signal = new AbortController().signal;
  const liberarPrimera = await cola.pedirTurno(signal);
  const liberarSegunda = await cola.pedirTurno(signal);
  const orden = [];
  const tercera = cola.pedirTurno(signal).then((liberar) => { orden.push(3); return liberar; });
  const cuarta = cola.pedirTurno(signal).then((liberar) => { orden.push(4); return liberar; });

  assert.equal(cola.activas(), 2);
  assert.equal(cola.enEspera(), 2);

  liberarSegunda();
  const liberarTercera = await tercera;
  assert.deepEqual(orden, [3]);
  assert.equal(cola.activas(), 2);
  assert.equal(cola.enEspera(), 1);

  liberarPrimera();
  const liberarCuarta = await cuarta;
  assert.deepEqual(orden, [3, 4]);
  assert.equal(cola.enEspera(), 0);
  liberarTercera();
  liberarCuarta();
  assert.equal(cola.activas(), 0);
});

// TAL-06 (10-dic-2026): desmontar una miniatura en espera no reserva un lugar.
test('Abortar una miniatura en espera la quita y deja avanzar a la siguiente', async () => {
  const cola = crearCola(1);
  const signal = new AbortController().signal;
  const controlador = new AbortController();
  const liberar = await cola.pedirTurno(signal);
  const cancelada = assert.rejects(cola.pedirTurno(controlador.signal), { name: 'AbortError' });
  const siguiente = cola.pedirTurno(signal);

  controlador.abort();
  await cancelada;
  assert.equal(cola.enEspera(), 1);

  liberar();
  const liberarSiguiente = await siguiente;
  assert.equal(cola.activas(), 1);
  assert.equal(cola.enEspera(), 0);
  liberarSiguiente();
});

// TAL-06 (10-dic-2026): abortar un turno ya entregado no debe alterar la fila.
test('Abortar una señal cuyo turno ya se entregó no quita a nadie de la fila', async () => {
  const cola = crearCola(1);
  const controlador = new AbortController();
  const liberarPrimera = await cola.pedirTurno(controlador.signal);
  const siguiente = cola.pedirTurno(new AbortController().signal);

  controlador.abort();
  assert.equal(cola.enEspera(), 1);
  liberarPrimera();
  const liberarSiguiente = await siguiente;
  assert.equal(cola.activas(), 1);
  liberarSiguiente();
});

// TAL-06 (10-dic-2026): la limpieza y el fin de la petición pueden liberar el mismo turno.
test('Liberar dos veces el mismo turno solo libera un lugar', async () => {
  const cola = crearCola(1);
  const signal = new AbortController().signal;
  const liberarPrimera = await cola.pedirTurno(signal);
  const segunda = cola.pedirTurno(signal);
  const tercera = cola.pedirTurno(signal);

  liberarPrimera();
  liberarPrimera();
  assert.equal(cola.activas(), 1);
  assert.equal(cola.enEspera(), 1);

  const liberarSegunda = await segunda;
  liberarSegunda();
  const liberarTercera = await tercera;
  liberarTercera();
  assert.equal(cola.activas(), 0);
});

// TAL-06 (10-dic-2026): la identificación de Ventas deja fuera los otros almacenes.
test('Solo reconoce archivos de Ventas por almacén o prefijo', () => {
  assert.equal(esArchivoDeVentas({ almacen: 'ventas' }), true);
  assert.equal(esArchivoDeVentas({ id: 'ven.xxx' }), true);
  assert.equal(esArchivoDeVentas({ id: '1AbC' }), false);
  assert.equal(esArchivoDeVentas({ id: 'b2_ejemplo', almacen: 'b2' }), false);
});

// TAL-06 (10-dic-2026): comprueba cancelación de Ventas y ruta intacta de Drive y B2.
test('Drive y B2 siguen directos; Ventas se cancela en visor y miniatura', async () => {
  const { transform } = createRequire(import.meta.url)('esbuild');
  const fuente = await readFile(new URL('../src/components/carpetas/CarpetaProyectoModal.jsx', import.meta.url), 'utf8');
  const { code } = await transform(`${fuente}\nexport { Miniatura, Visor };`, { loader: 'jsx', format: 'cjs' });
  const hacerEntorno = ({ ventas = false, colaPendiente = false, observerDisponible = false } = {}) => {
    const peticiones = [];
    const cambios = [];
    const limpiezas = [];
    const controladores = [];
    let turno;
    const cola = {
      pedirTurno: (signal) => {
        if (colaPendiente) {
          turno = () => signal;
          return new Promise((resolver) => { cola.resolverTurno = resolver; });
        }
        return crearCola(2).pedirTurno(signal);
      },
    };
    const modulo = { exports: {} };
    const deps = {
      react: {
        createElement: () => null,
        useState: (valor) => [valor, (nuevo) => cambios.push(nuevo)],
        useRef: (current) => ({ current }),
        useEffect: (efecto) => limpiezas.push(efecto()),
      },
      '../../services/api': {
        get: (ruta, opciones) => new Promise((_resolver, rechazar) => peticiones.push({ ruta, opciones, rechazar })),
      },
      '../../rediseno2/produccion/colaMiniaturasVentas': {
        crearCola: () => cola,
        esArchivoDeVentas,
      },
      '../../rediseno2/produccion/VistaCarpeta': {},
      '../../iconos-3g': {},
    };
    const Controlador = ventas ? class extends AbortController {
      constructor() { super(); controladores.push(this); }
    } : class { constructor() { assert.fail('Drive o B2 creó AbortController'); } };
    const Observer = observerDisponible
      ? class { constructor() { assert.fail('Drive o B2 creó IntersectionObserver'); } }
      : undefined;
    new Function('require', 'module', 'AbortController', 'IntersectionObserver', code)(
      (dependencia) => deps[dependencia], modulo, Controlador, Observer
    );
    return { modulo, peticiones, cambios, limpiezas, controladores, cola, get turno() { return turno; } };
  };

  for (const archivo of [{ id: '1AbC' }, { id: 'b2_ejemplo', almacen: 'b2' }]) {
    for (const nombre of ['Miniatura', 'Visor']) {
      const entorno = hacerEntorno({ observerDisponible: true });
      entorno.modulo.exports[nombre]({ archivo: { ...archivo, tipo: 'imagen' }, ruta: '/archivo-prueba' });
      const peticion = entorno.peticiones[0];
      assert.equal(peticion?.ruta, '/archivo-prueba');
      assert.deepEqual(peticion.opciones, { responseType: 'blob' });
      assert.equal(entorno.controladores.length, 0);
      entorno.limpiezas.forEach((limpiar) => limpiar?.());
      assert.equal(entorno.cambios.includes(true), false);
    }
  }

  const ventas = { id: 'ven.xxx', almacen: 'ventas', tipo: 'imagen' };
  const visor = hacerEntorno({ ventas: true });
  visor.modulo.exports.Visor({ archivo: ventas, ruta: '/archivo-prueba' });
  assert.equal(visor.peticiones.length, 1);
  assert.ok(visor.peticiones[0].opciones.signal instanceof AbortSignal);
  visor.limpiezas.forEach((limpiar) => limpiar?.());
  assert.equal(visor.peticiones[0].opciones.signal.aborted, true);
  await Promise.resolve();
  assert.equal(visor.cambios.includes(true), false);

  const miniatura = hacerEntorno({ ventas: true, colaPendiente: true });
  miniatura.modulo.exports.Miniatura({ archivo: ventas, ruta: '/archivo-prueba' });
  assert.equal(miniatura.peticiones.length, 0);
  assert.equal(miniatura.turno().aborted, false);
  miniatura.cola.resolverTurno(() => {});
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(miniatura.peticiones.length, 1);
  assert.ok(miniatura.peticiones[0].opciones.signal instanceof AbortSignal);
  miniatura.limpiezas.forEach((limpiar) => limpiar?.());
  assert.equal(miniatura.peticiones[0].opciones.signal.aborted, true);
  await Promise.resolve();
  assert.equal(miniatura.cambios.includes(true), false);
});
