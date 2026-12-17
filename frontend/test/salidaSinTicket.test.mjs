// 11-dic-2026 · R2-17: se usa la misma función pura que adapta los menús.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuSalidaSinTicket } from '../src/diseno-3g/menuSalidaSinTicket.js';
import { armarInicio } from '../src/rediseno2/inicio/vistaUnica.js';

const anteriores = [
  { path: '/entradas-salidas', label: 'Entradas y salidas', roles: ['administrador', 'almacen'] },
  { path: '/rollos-membrana', label: 'Rollos de membrana', roles: ['administrador'] },
  { path: '/descontar-almacen', label: 'Descuento de almacén', roles: ['administrador'] },
];

test('apagada, Dirección ve las dos entradas de siempre y Almacén, solo Entradas y salidas', () => {
  assert.equal(menuSalidaSinTicket(anteriores, false), anteriores);
  const visibles = (rol) => menuSalidaSinTicket(anteriores, false)
    .filter((i) => i.path !== '/rollos-membrana' && i.roles.includes(rol)).map((i) => i.label);
  assert.deepEqual(visibles('administrador'), ['Entradas y salidas', 'Descuento de almacén']);
  assert.deepEqual(visibles('almacen'), ['Entradas y salidas']);
});

test('encendida, las dos entradas se reúnen para Dirección y Almacén', () => {
  const items = menuSalidaSinTicket(anteriores, true);
  assert.deepEqual(items, [
    { path: '/salida-sin-ticket', label: 'Salida sin ticket', roles: ['administrador', 'almacen'] },
    anteriores[1],
  ]);
  const grupos = [{ id: 'almacen', titulo: 'Almacén', items: items.map((i) => ({ clave: i.path, destino: i.path, etiqueta: i.label })) }];
  const { secciones } = armarInicio({ rol: 'administrador', grupos });
  assert.equal(secciones[0].filas[0].nombre, 'Salida sin ticket');
  assert.equal(secciones[0].filas[0].ruta, '/salida-sin-ticket');
});

// 11-dic-2026 · Verifica el cableado de la función en el riel, Inicio y la barra del celular.
test('riel e Inicio usan la misma entrada con cualquiera de los menús del Taller', async () => {
  const { fileURLToPath } = await import('node:url');
  const { build } = await import('esbuild');
  const { outputFiles } = await build({
    stdin: {
      contents: "export { rielR2, inferiorR2 } from './src/rediseno2/fundacion/armazon/menuR2.js';",
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const { rielR2, inferiorR2 } = await import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
  );
  const soloSalidas = (grupos) => grupos.flatMap((g) => g.items)
    .filter((i) => ['/entradas-salidas', '/descontar-almacen', '/salida-sin-ticket'].includes(i.destino))
    .map((i) => i.destino);
  for (const activo of [false, true]) {
    const sinSalida = { activo, salidaSinTicket: false };
    const conSalida = { activo, salidaSinTicket: true };
    assert.deepEqual(soloSalidas(rielR2('administrador', undefined, new Set(), sinSalida)), ['/entradas-salidas', '/descontar-almacen']);
    for (const rol of ['administrador', 'almacen']) {
      const grupos = rielR2(rol, undefined, new Set(), conSalida);
      assert.deepEqual(soloSalidas(grupos), ['/salida-sin-ticket']);
      assert.ok(armarInicio({ rol, grupos }).secciones.flatMap((s) => s.filas).some((f) => f.nombre === 'Salida sin ticket'));
    }
    const almacen = rielR2('almacen', undefined, new Set(), conSalida);
    assert.ok(inferiorR2('almacen', almacen, conSalida).some((i) => i.texto === 'Salida sin ticket'));
    assert.deepEqual(soloSalidas(rielR2('compras', undefined, new Set(), conSalida)), []);
  }
});

// 11-dic-2026 · Se prueba el efecto de la sesión con el servicio simulado, sin navegador ni red.
test('la sesión solo consulta la salida sin ticket cuando Vite la habilita', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const { transform } = await import('esbuild');
  const fuente = await readFile(new URL('../src/context/AuthContext.jsx', import.meta.url), 'utf8');
  const usuario = { rol: 'almacen' };
  const respuesta = { activo: true, puedeAutorizar: false };

  for (const [bandera, activa] of [[undefined, false], ['', false], ['1', true]]) {
    const { code } = await transform(fuente, {
      loader: 'jsx',
      format: 'cjs',
      define: { 'import.meta.env': JSON.stringify({ VITE_TALLER_SALIDA_SIN_TICKET: bandera }) },
    });
    const consultar = t.mock.fn(async () => respuesta);
    const estados = [usuario];
    const efectos = [];
    let indice = 0;
    const react = {
      createContext: () => ({}),
      createElement: (_tipo, props) => props.value,
      useEffect(efecto, dependencias) {
        if (dependencias[0] === usuario) efectos.push(efecto);
      },
      useState(inicial) {
        const turno = indice++;
        if (!(turno in estados)) estados[turno] = inicial;
        return [estados[turno], (valor) => { estados[turno] = valor; }];
      },
    };
    const module = { exports: {} };
    const modulos = {
      react,
      '../services/auth.service': {},
      '../services/salidaSinTicket.service': { estadoSalidaSinTicket: consultar },
    };
    runInNewContext(code, { module, require: (nombre) => modulos[nombre] });

    const inicial = module.exports.AuthProvider({});
    assert.equal(inicial.consultandoSalidaSinTicket, activa);
    assert.equal(inicial.salidaSinTicket, null);
    for (const efecto of efectos) efecto();
    assert.equal(consultar.mock.callCount(), activa ? 1 : 0);
    if (activa) await consultar.mock.calls[0].result;

    indice = 0;
    const final = module.exports.AuthProvider({});
    assert.equal(final.consultandoSalidaSinTicket, false);
    assert.equal(final.salidaSinTicket, activa ? respuesta : null);
  }
});

// 12-dic-2026 · Se prueba la búsqueda, captura y confirmación de la pantalla con los servicios simulados.
test('la pantalla registra Membranas por el movimiento rápido y conserva la autorización de otros artículos', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const { transform } = await import('esbuild');
  const fuente = await readFile(new URL('../src/pages/EntradasSalidasPage.jsx', import.meta.url), 'utf8');
  const { code } = await transform(fuente, { loader: 'jsx', format: 'cjs' });
  // 12-dic-2026 · La ubicación determina si es membrana aunque la referencia indique otro almacén.
  const membrana = {
    id: 701, nombre: 'Membrana de prueba', stock_actual: 5, unidad: 'metros',
    ubicacion: { almacen: 'Membranas', almacen_ref: { nombre: 'Otro almacén de prueba' } },
  };
  const pieza = {
    id: 702, nombre: 'Pieza de prueba', stock_actual: 5, unidad: 'piezas',
    ubicacion: { almacen: 'Otro almacén de prueba', almacen_ref: { nombre: 'Membranas' } },
  };
  const destino = { tipo: 'area', valor: 'manufactura', nombre: 'Manufactura' };

  for (const caso of ['dirección', 'almacén', 'apagada', 'ubicación']) {
    const estados = [];
    const efectos = [];
    let indice = 0;
    const react = {
      createElement: (_tipo, props) => props.s,
      useState(inicial) {
        const turno = indice++;
        if (!(turno in estados)) estados[turno] = inicial;
        return [estados[turno], (valor) => {
          estados[turno] = typeof valor === 'function' ? valor(estados[turno]) : valor;
        }];
      },
      useEffect: (efecto) => efectos.push(efecto),
      useMemo: (calcular) => calcular(),
      useRef: () => ({ current: null }),
    };
    const getAll = t.mock.fn(async () => [membrana, pieza]);
    const rapido = t.mock.fn(async () => ({ success: true }));
    const solicitar = t.mock.fn(async () => ({ aplicada: false }));
    const actualizar = t.mock.fn();
    const error = t.mock.fn();
    const modulos = {
      react,
      '../iconos-3g': {},
      'react-hot-toast': { error, success: () => {} },
      '../services/articulos.service': { getAll },
      '../services/camionetas.service': { obtenerTodos: async () => ({ data: { camionetas: [] } }) },
      '../services/movimientos.service': { registrarRapido: rapido },
      '../hooks/useBarcodeScanner': { useBarcodeScanner: () => {} },
      '../rediseno2/tickets/VistaEntradasSalidas': () => {},
      '../services/salidaSinTicket.service': { registrarSalidaSinTicket: solicitar },
      '../hooks/useBusquedaSalidaUbicacion': () => ({ almacen: 'Membranas', articulos: [membrana], actualizar }),
    };
    const module = { exports: {} };
    runInNewContext(code, { module, require: (nombre) => modulos[nombre] });
    const props = caso === 'apagada' ? {} : {
      salidaSinTicket: { activo: true, puedeAutorizar: caso === 'dirección' },
      modo: caso === 'ubicación' ? 'ubicacion' : 'destino',
    };
    const pantalla = () => {
      indice = 0;
      return module.exports.default(props);
    };
    pantalla();
    for (const efecto of efectos.splice(0)) efecto();
    await new Promise((resolver) => setImmediate(resolver));
    pantalla().setBusqueda('membrana');
    const resultado = pantalla().resultados[0];
    assert.equal(resultado?.id, membrana.id, caso);
    pantalla().agregarArticulo(resultado);

    if (caso === 'ubicación') {
      await pantalla().confirmar();
      assert.match(error.mock.calls[0].arguments[0], /Elige la camioneta o el área/);
      assert.equal(rapido.mock.callCount(), 0);
    }
    pantalla().setDestino(destino);

    if (caso === 'almacén') {
      pantalla().agregarArticulo(pieza);
      // 12-dic-2026 · La lista mezclada todavía se reconoce como una lista con membranas.
      assert.equal(pantalla().hayMembranas, true);
      await pantalla().confirmar();
      assert.match(error.mock.calls[0].arguments[0], /membranas en una salida separada/);
      assert.equal(rapido.mock.callCount(), 0);
      assert.equal(solicitar.mock.callCount(), 0);
      pantalla().quitar(pieza.id);
    }

    assert.equal(pantalla().salidaMembranas, caso !== 'apagada');
    await pantalla().confirmar();
    assert.equal(rapido.mock.callCount(), 1, caso);
    assert.equal(solicitar.mock.callCount(), 0, caso);
    assert.equal(pantalla().seleccionados.length, 0, caso);
    const [datos] = rapido.mock.calls[0].arguments;
    assert.deepEqual(JSON.parse(JSON.stringify(datos)), {
      operacion: 'salida', destino_tipo: 'area', destino_area: 'manufactura',
      articulos: [{ articulo_id: membrana.id, cantidad: 1 }],
      ...(caso !== 'apagada' && { observaciones: '' }),
    });
    if (caso === 'ubicación') {
      assert.equal(actualizar.mock.callCount(), 1);
    } else {
      pantalla().setBusqueda('membrana');
      assert.equal(pantalla().resultados[0].stock_actual, 4);
    }

    if (caso === 'almacén') {
      pantalla().agregarArticulo(pieza);
      // 12-dic-2026 · Una referencia a Membranas por sí sola sigue el flujo de autorización.
      assert.equal(pantalla().hayMembranas, false);
      await pantalla().confirmar();
      assert.equal(rapido.mock.callCount(), 1);
      assert.equal(solicitar.mock.callCount(), 1);
      assert.equal(solicitar.mock.calls[0].arguments[0].articulos[0].articulo_id, pieza.id);
    }
  }
});

// 12-dic-2026 · Se verifica la liga que recibe Dirección según el almacén y la lista capturada.
test('la liga a Rollos de membrana aparece solo para Dirección con Membranas', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const { transform } = await import('esbuild');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const router = await import('react-router-dom');
  const fuente = await readFile(new URL('../src/rediseno2/tickets/VistaEntradasSalidas.jsx', import.meta.url), 'utf8');
  const { code } = await transform(fuente, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
  const mostrarHijos = ({ children }) => children;
  const modulos = {
    react: await import('react'),
    'react/jsx-runtime': await import('react/jsx-runtime'),
    'react-router-dom': router,
    '../../iconos-3g': { ChevronDown: () => null },
    '../fundacion': {
      Pagina: mostrarHijos, EncabezadoPagina: () => null, Segmentado: () => null,
      Vacio: () => null, Boton: () => null, useEsCelular: () => false,
    },
    './comunes': { CampoEscaner: () => null, EstadoPistola: () => null, ListaResultados: () => null },
  };
  const module = { exports: {} };
  runInNewContext(code, { module, require: (nombre) => modulos[nombre] });

  const direccion = { activo: true, puedeAutorizar: true };
  const almacen = { activo: true, puedeAutorizar: false };
  // 12-dic-2026 · Al regresar material la liga no aparece (capturarSalida es falso, como en EntradasSalidasPage).
  for (const [salidaSinTicket, nombreAlmacen, hayMembranas, visible, esSalida = true] of [
    [direccion, 'Membranas', false, true],
    [direccion, null, true, true],
    [direccion, 'Otro almacén de prueba', true, true],
    [direccion, 'Otro almacén de prueba', false, false],
    [almacen, 'Membranas', true, false],
    [null, null, false, false],
    [direccion, 'Membranas', true, false, false],
  ]) {
    const capturarSalida = Boolean(salidaSinTicket) && esSalida;
    const s = {
      salidaSinTicket, hayMembranas, capturarSalida, operacion: esSalida ? 'salida' : 'entrada', camionetas: [], AREAS: [],
      ubicacion: nombreAlmacen ? { almacen: nombreAlmacen, almacenes: [] } : null,
      resultados: [], seleccionados: [], sinStock: [],
    };
    const html = renderToStaticMarkup(createElement(router.MemoryRouter, null, createElement(module.exports.default, { s })));
    const liga = /<a\b[^>]*href="\/rollos-membrana"[^>]*>Descontar metros en Rollos de membrana<\/a>/;
    assert.equal(liga.test(html), visible);
  }
});
