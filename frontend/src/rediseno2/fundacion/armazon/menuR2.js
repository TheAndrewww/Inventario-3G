// Rediseño 2 · menú del armazón encendido (DISENO-v2 §3.1).
// Las RUTAS y los PERMISOS no cambian: salen de ALL_MENU_ITEMS (components/layout/Sidebar.jsx) por medio de menuPlanta.js
// (rielParaRol, pestanasDeSeccion), igual que hoy. Aquí solo se acomoda:
//  - Compras pasa a ser UNA sola entrada del riel (como «Tickets de material») y sus pantallas son pestañas del encabezado.
//    Con una sola pestaña visible para el rol, la entrada lleva directo y no se pintan pestañas.
//  - Grupos de una sola entrada (Compras, Calendario) se pintan sin título de grupo.
//  - Barra inferior del celular por rol (4 destinos que más usa ese rol + «Más»); solo destinos que el rol ya ve.
//  - Personalizar menú: mismas claves g3-riel-ocultos:<id>, g3-riel-orden:<id> y g3-riel-suborden:<id>:compras.
//    La primera vez, heredarAjustesDelMenu (menuPlanta.js) copia a esas claves lo que el usuario ya tenía en el menú de
//    siempre (paneles ocultos, orden y orden de las pestañas de Compras); el armazón lo llama igual que el marco anterior.
import { ShoppingBag, Package, ClipboardList, CalendarDays, Factory, UserRound, Flag, ArrowUpDown, PackageCheck, AlertCircle, FileText, Truck } from '../../../iconos-3g';
import { rutaInicialPorRol } from '../../../components/layout/Sidebar';
// 11-dic-2026 · El acceso del celular lleva a la misma salida que el riel.
import { RUTA_SALIDA_SIN_TICKET, TITULO_SALIDA_SIN_TICKET } from '../../../diseno-3g/menuSalidaSinTicket';
import {
  rielParaRol, pestanasDeSeccion, seccionDeRuta, SECCIONES, TITULOS, tituloDeSeccion, RUTA_CALIDAD_OBRA,
  claveOcultosG3, claveOrdenG3, guardarSubOrdenG3, EVENTO_SUBORDEN_G3, heredarAjustesDelMenu, EVENTO_PANEL_CALIDAD,
} from '../../../diseno-3g/menuPlanta';

export { claveOcultosG3, claveOrdenG3, guardarSubOrdenG3, EVENTO_SUBORDEN_G3, heredarAjustesDelMenu, SECCIONES, seccionDeRuta, EVENTO_PANEL_CALIDAD };

// Nombre corto de cada pantalla cuando es pestaña de su sección (el encabezado ya dice la sección)
const PESTANA = {
  '/pedido': 'Orden de salida',
  '/pedidos-pendientes': 'Tickets pendientes',
  '/historial': 'Historial',
  '/solicitudes-compra': 'Solicitudes',
  '/ordenes-compra': 'Órdenes de compra',
  '/recepcion-mercancia': 'Recepción',
  '/stock-bajo': 'Stock bajo',
  '/proveedores': 'Proveedores',
};

/** Nombre claro de la pantalla (barra del celular). */
export const tituloDeRutaR2 = (ruta) => TITULOS[ruta] || (ruta?.startsWith('/produccion/avisos') ? 'Avisos a Producción' : 'Taller');

// 10-dic-2026 · La liga a Calidad se distingue del Tablero en el menú, dentro de la misma pantalla.
export const rutaDeMenuR2 = (ruta, search, menu) => (
  menu?.activo && menu.calidad && ruta === '/produccion' && new URLSearchParams(search).get('vista') === 'calidad'
    ? RUTA_CALIDAD_OBRA : ruta
);

// 10-dic-2026 · Las secciones nuevas ya traen sus nombres de pestaña, incluido «Stock bajo y consumo» en Compras.
const nombrePestana = (p, menu) => (menu?.activo && p.path === '/stock-bajo' ? p.etiqueta : PESTANA[p.path] || p.etiqueta);

/** Pestañas de la sección de esa ruta para el rol, con el orden guardado del usuario: [{ruta, texto, activa}]. */
export function pestanasDeRuta(ruta, rol, userId, menu) {
  const seccion = seccionDeRuta(ruta, menu);
  if (!seccion) return { seccion: null, titulo: null, pestanas: [] };
  const lista = pestanasDeSeccion(seccion, rol, userId, menu).map((p) => ({ ruta: p.path, texto: nombrePestana(p, menu), activa: p.path === ruta }));
  return { seccion, titulo: tituloDeSeccion(seccion), pestanas: lista };
}

/** Riel del rol: grupos [{id, titulo, mostrarTitulo, items:[{clave, etiqueta, icono, destino, rutas, oculto, subitems?}]}]. */
// Submenú del riel (19-oct-2026, a pedido del usuario): las pantallas de una sección con pestañas también salen en el riel,
// debajo de su entrada; las que el usuario ocultó no salen.
const subitemsDe = (seccion, rol, userId, ocultos, menu) => pestanasDeSeccion(seccion, rol, userId, menu)
  .map((p) => ({ clave: p.path, destino: p.path, etiqueta: nombrePestana(p, menu), oculto: ocultos.has(p.path) }));

export function rielR2(rol, userId, ocultos = new Set(), menu) {
  const grupos = rielParaRol(rol, userId, ocultos, menu);
  return grupos.map((g) => {
    if (g.id !== 'compras') {
      return {
        ...g,
        mostrarTitulo: g.id === 'direccion' || (g.items.length > 1 && g.id !== 'calendario'),
        // 10-dic-2026 · Avance se encuentra como pestaña del Tablero; el riel muestra una sola entrada.
        items: g.items.map((it) => (it.seccion && it.seccion !== 'tablero' ? { ...it, subitems: subitemsDe(it.seccion, rol, userId, ocultos, menu) } : it)),
      };
    }
    const pestanas = pestanasDeSeccion('compras', rol, userId, menu);
    if (!pestanas.length) return null;
    const oculto = ocultos.has('compras') || pestanas.every((p) => ocultos.has(p.path));
    // 10-dic-2026 · Consumo activa la misma entrada de Compras que Stock bajo.
    const rutas = pestanas.map((p) => p.path);
    if (menu?.activo && rutas.includes('/stock-bajo')) rutas.push('/reportes');
    return {
      ...g,
      mostrarTitulo: false,
      items: [{
        clave: 'compras', seccion: 'compras', etiqueta: 'Compras', icono: ShoppingBag,
        destino: pestanas[0].path, rutas, oculto,
        subitems: subitemsDe('compras', rol, userId, ocultos, menu),
      }],
    };
  }).filter(Boolean).filter((g) => g.items.length);
}

/** Área de la ruta para la barra superior de escritorio («Almacén», «Compras», «Producción»…). */
export function areaDeRuta(grupos, ruta) {
  for (const g of grupos) {
    if (g.items.some((it) => it.rutas.includes(ruta))) return g.id === 'otros' ? tituloDeRutaR2(ruta) : g.titulo;
  }
  if (ruta === '/perfil') return 'Mi perfil';
  return tituloDeRutaR2(ruta);
}

// Barra inferior por rol (tabla de §3.1). Cada destino: clave del riel o ruta, texto de una palabra.
const INFERIOR = {
  administrador: [['/produccion', 'Producción', Factory], ['compras', 'Compras', ShoppingBag], ['/inventario', 'Inventario', Package], ['/calendario', 'Calendario', CalendarDays]],
  'diseñador': [['tickets:/pedido', 'Tickets', ClipboardList], ['/inventario', 'Inventario', Package], ['/produccion', 'Producción', Factory], ['/calendario', 'Calendario', CalendarDays]],
  almacen: [['tickets:/pedidos-pendientes', 'Tickets', ClipboardList], ['/inventario', 'Inventario', Package], ['/entradas-salidas', 'Entradas', ArrowUpDown], ['compras:/recepcion-mercancia', 'Recepción', PackageCheck]],
  compras: [['compras:/solicitudes-compra', 'Solicitudes', AlertCircle], ['compras:/ordenes-compra', 'Órdenes', FileText], ['compras:/recepcion-mercancia', 'Recepción', PackageCheck], ['compras:/proveedores', 'Proveedores', Truck]],
  encargado: [['/calendario', 'Calendario', CalendarDays], ['/mi-equipo', 'Equipo', UserRound], ['/control-campana', 'Campaña', Flag], ['compras:/proveedores', 'Proveedores', Truck]],
  ventas: [['/inventario', 'Inventario', Package], ['/calendario', 'Calendario', CalendarDays], ['/mi-equipo', 'Equipo', UserRound]],
  operador: [['/mi-equipo', 'Equipo', UserRound]],
};
const RUTAS_PRODUCCION = ['/produccion', '/avance-produccion', '/produccion/avisos'];

/** Destinos de la barra inferior del rol (solo los que el rol ya ve): [{clave, texto, icono, destino, rutas}]. */
export function inferiorR2(rol, grupos, menu) {
  const todos = grupos.flatMap((g) => g.items);
  const porClave = (c) => todos.find((it) => it.clave === c);
  return (INFERIOR[rol] || []).map(([clave, texto, icono]) => {
    // 11-dic-2026 · Almacén abre la salida autorizada desde la barra del celular.
    if (menu?.salidaSinTicket && clave === '/entradas-salidas') {
      clave = RUTA_SALIDA_SIN_TICKET;
      texto = TITULO_SALIDA_SIN_TICKET;
    }
    // 10-dic-2026 · Se conservan los botones de Tablero y Recepción del celular con sus nuevas ubicaciones.
    if (menu?.activo && clave === 'compras:/recepcion-mercancia') clave = '/recepcion-mercancia';
    if (menu?.activo && clave === '/produccion') {
      const it = porClave('tablero');
      const rutas = [...(it?.rutas || []), ...(porClave('calidad')?.rutas || []), ...(porClave('/produccion/avisos')?.rutas || [])];
      return it ? { clave, texto, icono, destino: it.destino, rutas } : null;
    }
    if (clave.includes(':')) {
      // Una pantalla dentro de una sección (tickets o compras): solo si el rol la ve como pestaña
      const [seccion, ruta] = clave.split(':');
      const it = porClave(seccion);
      if (!it || !it.rutas.includes(ruta)) return null;
      // Si el destino es la sección entera (Tickets), cuenta como activa en todas sus pestañas
      const rutas = seccion === 'tickets' ? it.rutas : [ruta];
      return { clave, texto, icono, destino: ruta, rutas };
    }
    if (clave === 'compras') {
      const it = porClave('compras');
      return it ? { clave, texto, icono, destino: it.destino, rutas: it.rutas } : null;
    }
    const it = porClave(clave);
    if (!it) return null;
    const rutas = clave === '/produccion' ? todos.filter((x) => RUTAS_PRODUCCION.includes(x.clave)).flatMap((x) => x.rutas) : it.rutas;
    return { clave, texto, icono, destino: it.destino, rutas };
  }).filter(Boolean).slice(0, 4);
}

/** A dónde lleva el logo: el inicio del rol (no /inventario). */
export const inicioDeRol = (rol) => rutaInicialPorRol(rol);
