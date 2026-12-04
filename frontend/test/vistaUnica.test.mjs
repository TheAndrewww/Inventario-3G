// Vista única del Taller (Inicio por perfil, 28-nov-2026). Apagada no cambia nada (ni la entrada, ni el navegador); encendida,
// Inicio junta por área las pantallas que el rol ya ve en su riel, con sus números, sin enseñar nunca más que el menú.
// Datos inventados. Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RUTA_INICIO, claveVistaUnica, recordarVistaUnica, leerVistaUnicaGuardada, rutaDeEntrada, armarInicio, grupoInicioRiel,
  PANTALLAS, ORDEN_AREAS, RUTAS_DE_ENTRADA,
} from '../src/rediseno2/inicio/vistaUnica.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (ruta) => readFileSync(join(RAIZ, ruta), 'utf8');

function almacenFalso(inicial = {}, { roto = false } = {}) {
  const datos = new Map(Object.entries(inicial));
  const escrituras = [];
  const falla = () => { throw new Error('sin almacenamiento'); };
  return {
    datos, escrituras,
    getItem: (k) => { if (roto) falla(); return datos.has(k) ? datos.get(k) : null; },
    setItem: (k, v) => { if (roto) falla(); escrituras.push(['set', k]); datos.set(k, String(v)); },
    removeItem: (k) => { if (roto) falla(); escrituras.push(['remove', k]); datos.delete(k); },
  };
}

const deSiempre = (rol) => ({ compras: '/solicitudes-compra', almacen: '/inventario' }[rol] || '/perfil');

// Un riel como el que arma rielR2 (mismos campos), con íconos de mentira
const ICONO = 'icono';
const rielDe = (grupos) => grupos.map(([id, titulo, items]) => ({ id, titulo, items }));
const item = (ruta, extra = {}) => ({ clave: ruta, etiqueta: ruta.slice(1), icono: ICONO, destino: ruta, rutas: [ruta], oculto: false, ...extra });
const seccion = (clave, rutas, extra = {}) => ({
  clave, etiqueta: clave, icono: ICONO, destino: rutas[0], rutas, oculto: false,
  subitems: rutas.map((r) => ({ clave: r, destino: r, etiqueta: r.slice(1), oculto: false })), ...extra,
});
const cifra = (id, ruta, valor, tono = null) => ({ id, ruta, texto: `texto ${id}`, corto: `corto ${id}`, tono, valor });

describe('apagada: la entrada y el navegador quedan como hoy', () => {
  it('sin nada guardado, la entrada es la de siempre y no se escribe nada', () => {
    const a = almacenFalso();
    assert.equal(rutaDeEntrada({ rol: 'compras', userId: 5, almacen: a, rutaDeSiempre: deSiempre }), '/solicitudes-compra');
    assert.equal(rutaDeEntrada({ rol: 'almacen', userId: 5, almacen: null, rutaDeSiempre: deSiempre }), '/inventario');
    recordarVistaUnica(a, 5, { activo: false });
    assert.deepEqual(a.escrituras, [], 'un 404 sin nada guardado ni siquiera borra');
  });

  it('sin almacenamiento (bloqueado) no truena y entra como siempre', () => {
    const a = almacenFalso({}, { roto: true });
    recordarVistaUnica(a, 5, { activo: true, arranque: true });
    assert.equal(leerVistaUnicaGuardada(a, 5), null);
    assert.equal(rutaDeEntrada({ rol: 'compras', userId: 5, almacen: a, rutaDeSiempre: deSiempre }), '/solicitudes-compra');
  });
});

describe('encendida: la entrada sigue lo que dijo el servidor', () => {
  it('solo con arranque la entrada es Inicio; encendida sin arranque, la de siempre', () => {
    const a = almacenFalso();
    recordarVistaUnica(a, 5, { activo: true, arranque: false });
    assert.equal(rutaDeEntrada({ rol: 'compras', userId: 5, almacen: a, rutaDeSiempre: deSiempre }), '/solicitudes-compra');
    recordarVistaUnica(a, 5, { activo: true, arranque: true });
    assert.equal(rutaDeEntrada({ rol: 'compras', userId: 5, almacen: a, rutaDeSiempre: deSiempre }), RUTA_INICIO);
    assert.equal(rutaDeEntrada({ rol: 'compras', userId: 6, almacen: a, rutaDeSiempre: deSiempre }), '/solicitudes-compra', 'es por persona');
  });

  it('si después el servidor dice que no existe (404), se borra y vuelve la entrada de siempre', () => {
    const a = almacenFalso();
    recordarVistaUnica(a, 5, { activo: true, arranque: true });
    recordarVistaUnica(a, 5, { activo: false });
    assert.equal(a.datos.has(claveVistaUnica(5)), false);
    assert.equal(rutaDeEntrada({ rol: 'compras', userId: 5, almacen: a, rutaDeSiempre: deSiempre }), '/solicitudes-compra');
  });

  it('administración y almacén: con la entrada que dijo el servidor abren Producción, no Inventario', () => {
    const a = almacenFalso();
    recordarVistaUnica(a, 7, { activo: true, arranque: false, entrada: '/produccion' });
    assert.equal(rutaDeEntrada({ rol: 'almacen', userId: 7, almacen: a, rutaDeSiempre: deSiempre }), '/produccion');
    assert.equal(rutaDeEntrada({ rol: 'almacen', userId: 8, almacen: a, rutaDeSiempre: deSiempre }), '/inventario', 'es por persona');
    // Con arranque manda Inicio (que enseña Producción primero)
    recordarVistaUnica(a, 7, { activo: true, arranque: true, entrada: '/produccion' });
    assert.equal(rutaDeEntrada({ rol: 'almacen', userId: 7, almacen: a, rutaDeSiempre: deSiempre }), RUTA_INICIO);
    // Si el servidor deja de decirlo (o la vista se apaga), vuelve la de siempre
    recordarVistaUnica(a, 7, { activo: true, arranque: false, entrada: null });
    assert.equal(rutaDeEntrada({ rol: 'almacen', userId: 7, almacen: a, rutaDeSiempre: deSiempre }), '/inventario');
    recordarVistaUnica(a, 7, { activo: true, arranque: false, entrada: '/produccion' });
    recordarVistaUnica(a, 7, { activo: false });
    assert.equal(rutaDeEntrada({ rol: 'almacen', userId: 7, almacen: a, rutaDeSiempre: deSiempre }), '/inventario');
  });

  it('la entrada guardada solo puede ser una de la lista (nunca otra dirección)', () => {
    const a = almacenFalso({ [claveVistaUnica(5)]: JSON.stringify({ activo: true, arranque: false, entrada: 'https://otro.sitio' }) });
    assert.equal(leerVistaUnicaGuardada(a, 5).entrada, null);
    assert.equal(rutaDeEntrada({ rol: 'almacen', userId: 5, almacen: a, rutaDeSiempre: deSiempre }), '/inventario');
    recordarVistaUnica(a, 6, { activo: true, entrada: '/usuarios' });
    assert.equal(leerVistaUnicaGuardada(a, 6).entrada, null);
    assert.deepEqual(RUTAS_DE_ENTRADA, ['/produccion']);
  });

  it('lo guardado a mano o roto no abre Inicio', () => {
    const a = almacenFalso({ [claveVistaUnica(5)]: '{"arranque":true}', [claveVistaUnica(6)]: 'no es json' });
    assert.equal(leerVistaUnicaGuardada(a, 5), null, 'sin activo: true no cuenta');
    assert.equal(leerVistaUnicaGuardada(a, 6), null);
  });
});

describe('armarInicio', () => {
  const rielAlmacen = rielDe([
    ['almacen', 'Almacén', [item('/inventario'), seccion('tickets', ['/pedidos-pendientes']), item('/pedidos-encargados'), item('/conteo-ciclico')]],
    ['compras', 'Compras', [seccion('compras', ['/recepcion-mercancia'])]],
    ['produccion', 'Producción', [item('/produccion'), item('/avance-produccion')]],
    ['calendario', 'Calendario', [item('/calendario')]],
    ['administracion', 'Administración', [item('/control-campana')]],
  ]);

  it('reúne por área las pantallas del riel, con su nombre completo y para qué sirve', () => {
    const { secciones } = armarInicio({ rol: 'almacen', grupos: rielAlmacen });
    // 3-dic: almacén también es calidad (Charly): Producción primero
    assert.deepEqual(secciones.map((s) => s.id), ['produccion', 'almacen', 'compras', 'calendario', 'administracion']);
    const recepcion = secciones.find((s) => s.id === 'compras').filas[0];
    assert.equal(recepcion.ruta, '/recepcion-mercancia');
    assert.equal(recepcion.nombre, 'Recepción de mercancía');
    assert.equal(recepcion.descripcion, PANTALLAS['/recepcion-mercancia'][1]);
    assert.equal(recepcion.icono, ICONO, 'la pestaña lleva el ícono de su sección');
  });

  it('el orden de las áreas depende del perfil: compras primero para compras', () => {
    const riel = rielDe([
      ['compras', 'Compras', [seccion('compras', ['/solicitudes-compra', '/ordenes-compra', '/proveedores'])]],
      ['administracion', 'Administración', [item('/control-campana')]],
      ['almacen', 'Almacén', [item('/solicitudes-cambio')]],
    ]);
    const { secciones } = armarInicio({ rol: 'compras', grupos: riel });
    assert.deepEqual(secciones.map((s) => s.id), ['compras', 'almacen', 'administracion']);
    assert.deepEqual(secciones[0].filas.map((f) => f.ruta), ['/solicitudes-compra', '/ordenes-compra', '/proveedores']);
    const { secciones: deOtro } = armarInicio({ rol: 'rol-nuevo', grupos: riel });
    assert.deepEqual(deOtro.map((s) => s.id), ['compras', 'administracion', 'almacen'], 'un rol sin orden propio sigue el del riel');
  });

  it('lo que la persona ocultó en su menú tampoco sale en Inicio (ni su número)', () => {
    const riel = rielDe([
      ['almacen', 'Almacén', [item('/inventario', { oculto: true }), item('/pedidos-encargados'),
        seccion('tickets', ['/pedido', '/historial'], { subitems: [{ clave: '/pedido', destino: '/pedido', etiqueta: 'x', oculto: true }, { clave: '/historial', destino: '/historial', etiqueta: 'Historial', oculto: false }] })]],
      ['calendario', 'Calendario', [item('/calendario', { oculto: true })]],
    ]);
    const r = armarInicio({ rol: 'almacen', grupos: riel, cifras: [cifra('celdas', '/calendario', 4, 'aviso'), cifra('pe', '/pedidos-encargados', 2, 'aviso')] });
    assert.deepEqual(r.secciones.flatMap((s) => s.filas.map((f) => f.ruta)), ['/pedidos-encargados', '/historial']);
    assert.deepEqual(r.urgentes.map((c) => c.id), ['pe']);
  });

  it('cada número va en el renglón de su pantalla; uno de una pantalla que no ve, no sale', () => {
    const r = armarInicio({
      rol: 'almacen', grupos: rielAlmacen,
      cifras: [
        cifra('tickets', '/pedidos-pendientes', 6, 'aviso'),
        cifra('urgentes', '/produccion', 2, 'mal'),
        cifra('en_produccion', '/produccion', 8),
        cifra('stock', '/stock-bajo', 12, 'aviso'),
      ],
    });
    const filas = Object.fromEntries(r.secciones.flatMap((s) => s.filas).map((f) => [f.ruta, f.cifras.map((c) => c.id)]));
    assert.deepEqual(filas['/produccion'], ['urgentes', 'en_produccion']);
    assert.deepEqual(filas['/pedidos-pendientes'], ['tickets']);
    assert.ok(!JSON.stringify(r).includes('"stock"'), 'stock bajo no es de almacén');
  });

  it('lo que te espera: solo alarmas mayores que cero, lo urgente primero, máximo 6', () => {
    const cifras = [
      cifra('a', '/inventario', 3, 'aviso'), cifra('b', '/produccion', 1, 'mal'), cifra('c', '/calendario', 0, 'mal'),
      cifra('d', '/conteo-ciclico', 9, null), cifra('e', '/pedidos-encargados', null, 'mal'),
      cifra('f', '/pedidos-pendientes', 2, 'aviso'), cifra('g', '/avance-produccion', 1, 'aviso'), cifra('h', '/control-campana', 1, 'aviso'),
      cifra('i', '/recepcion-mercancia', 5, 'aviso'), cifra('j', '/inventario', 7, 'mal'),
    ];
    const { urgentes } = armarInicio({ rol: 'almacen', grupos: rielAlmacen, cifras });
    assert.deepEqual(urgentes.map((c) => c.id), ['b', 'j', 'a', 'f', 'g', 'h']);
  });

  it('avisos: números sin pantalla (mayores que cero) y los textos del seguimiento', () => {
    const r = armarInicio({
      rol: 'administrador', grupos: rielAlmacen,
      cifras: [cifra('sin_drive', null, 3, 'aviso'), cifra('sin_drive_cero', null, 0, 'aviso')],
      avisos: ['La lista de celdas del calendario no es de hoy', '  ', 7],
    });
    assert.deepEqual(r.avisos.map((a) => [a.id, a.valor]), [['sin_drive', 3], ['aviso-0', null]]);
  });

  it('sin datos del servidor (cargando o con error) los accesos salen igual', () => {
    const r = armarInicio({ rol: 'almacen', grupos: rielAlmacen });
    assert.equal(r.secciones.flatMap((s) => s.filas).length, 9);
    assert.deepEqual(r.urgentes, []);
    assert.deepEqual(r.avisos, []);
  });

  it('el grupo «Inicio» del riel no se repite como área', () => {
    const riel = [grupoInicioRiel(ICONO), ...rielAlmacen];
    assert.equal(riel[0].items[0].destino, RUTA_INICIO);
    assert.ok(!armarInicio({ rol: 'almacen', grupos: riel }).secciones.some((s) => s.id === 'inicio'));
    assert.equal(grupoInicioRiel(ICONO, new Set([RUTA_INICIO])).items[0].oculto, true, 'el ojo de «Personalizar menú» lo puede ocultar');
  });
});

describe('textos y orden que no se desfasan del menú', () => {
  it('cada pantalla del menú de siempre tiene nombre y para qué sirve', () => {
    const menu = [...leer('src/components/layout/Sidebar.jsx').matchAll(/\{ path: '([^']+)'/g)].map((m) => m[1]);
    assert.ok(menu.length > 20);
    for (const ruta of menu) {
      assert.ok(PANTALLAS[ruta], `falta ${ruta} en PANTALLAS`);
      assert.ok(PANTALLAS[ruta][0] && PANTALLAS[ruta][1], ruta);
    }
  });

  it('ORDEN_AREAS solo usa grupos que existen en el riel', () => {
    const ids = [...leer('src/diseno-3g/menuPlanta.js').matchAll(/\{ id: '([a-z]+)', titulo:/g)].map((m) => m[1]);
    assert.ok(ids.includes('compras') && ids.includes('almacen'));
    for (const [rol, orden] of Object.entries(ORDEN_AREAS)) {
      for (const id of orden) assert.ok(ids.includes(id), `${rol}: ${id}`);
    }
  });
});

describe('cableado (apagada = como hoy)', () => {
  const app = leer('src/App.jsx');
  const armazon = leer('src/rediseno2/fundacion/armazon/Armazon.jsx');
  const login = leer('src/pages/LoginPage.jsx');
  const regreso = leer('src/pages/EntrarRegresoPage.jsx');

  it('/inicio solo existe con la vista encendida; si no, a la pantalla de siempre', () => {
    assert.match(app, /<Route path="inicio" element={<SoloConVistaUnica><VistaInicio \/><\/SoloConVistaUnica>} \/>/);
    assert.match(app, /if \(!vista\.activo\) return <Navigate to={rutaInicialPorRol\(user\?\.rol\)} replace \/>;/);
  });

  it('la entrada («/» y después del login) pasa por rutaDeEntrada con la de siempre de respaldo', () => {
    assert.match(app, /rutaDeEntrada\(\{ rol: user\?\.rol, userId: user\?\.id, almacen: almacenDelNavegador\(\), rutaDeSiempre: rutaInicialPorRol \}\)/);
    assert.match(login, /rutaDeEntrada\(\{ rol: user\?\.rol, userId: user\?\.id, almacen: almacenDelNavegador\(\), rutaDeSiempre: rutaInicialPorRol \}\)/);
  });

  it('el regreso de Cuentas 3G (/entrar/regreso) también entra por rutaDeEntrada, sin saltarse ARRANQUE', () => {
    assert.match(regreso, /rutaDeEntrada\(\{ rol: usuario\?\.rol, userId: usuario\?\.id, almacen: almacenDelNavegador\(\), rutaDeSiempre: rutaInicialPorRol \}\)/);
    assert.doesNotMatch(regreso, /: rutaInicialPorRol\(usuario\?\.rol\)/, 'la pantalla de siempre solo como respaldo de rutaDeEntrada');
    // el destino pedido antes de ir a Cuentas 3G sigue mandando, igual que en el login
    assert.match(regreso, /destino && destino !== '\/login' && destino !== '\/' \? destino\s*:/);
  });

  it('el riel y el logo solo cambian con la vista encendida', () => {
    assert.match(armazon, /return vistaUnica\.activo \? \[grupoInicioRiel\(House, ocultos\), \.\.\.riel\] : riel;/);
    assert.match(armazon, /const inicio = vistaUnica\.activo \? RUTA_INICIO : inicioDeRol\(user\?\.rol\);/);
  });
});
