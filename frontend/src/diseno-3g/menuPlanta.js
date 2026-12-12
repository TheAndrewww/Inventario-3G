// Diseño 3G — menú de Planta (solo se usa con el interruptor encendido).
// Las RUTAS NO CAMBIAN (las ligas de WhatsApp y correo siguen sirviendo) y los PERMISOS salen del mismo
// ALL_MENU_ITEMS del menú de siempre (rolPuedeVer): aquí solo se agrupan, se renombran y se ordenan.
import {
  Package, ClipboardList, ArrowUpDown, ClipboardCheck, Inbox, Layers, PackageOpen, Wand2, AlertCircle, FileText,
  PackageCheck, AlertTriangle, Truck, Factory, Gauge, Flag, CalendarDays, Briefcase, Wrench, UserRound, UserCog,
  BarChart3, ShoppingCart, History, ShoppingBag, Megaphone, Tablet,
} from 'lucide-react';
// 11-dic-2026 · El riel y sus pestañas comparten el permiso de Herramientas de renta.
import { ALL_MENU_ITEMS, MENU_GRUPOS, opcionesMenu, rolesDeRuta } from '../components/layout/Sidebar';
// 11-dic-2026 · La salida sin ticket se ubica en el mismo grupo de Almacén.
import { menuSalidaSinTicket, RUTA_SALIDA_SIN_TICKET, TITULO_SALIDA_SIN_TICKET } from './menuSalidaSinTicket';

// Preferencias del riel en claves PROPIAS (prefijo g3-): lo que se personaliza con Diseño 3G no toca el menú de siempre
// (sidebar-hidden, sidebar-order y sidebar-suborder siguen siendo solo del menú de siempre).
export const claveOcultosG3 = (userId) => `g3-riel-ocultos:${userId ?? 'anon'}`;
export const claveOrdenG3 = (userId) => `g3-riel-orden:${userId ?? 'anon'}`;
const claveSubOrdenG3 = (userId, grupoId) => `g3-riel-suborden:${userId ?? 'anon'}:${grupoId}`;
export const EVENTO_SUBORDEN_G3 = 'g3-riel-suborden-cambio';
const leerSubOrdenG3 = (userId, grupoId) => {
  try { const v = JSON.parse(localStorage.getItem(claveSubOrdenG3(userId, grupoId))); return Array.isArray(v) ? v : null; } catch { return null; }
};
export const guardarSubOrdenG3 = (userId, grupoId, paths) => {
  try {
    if (paths) localStorage.setItem(claveSubOrdenG3(userId, grupoId), JSON.stringify(paths));
    else localStorage.removeItem(claveSubOrdenG3(userId, grupoId));
  } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new Event(EVENTO_SUBORDEN_G3));
};
// La primera vez que el usuario abre Diseño 3G hereda lo que ya había personalizado en el menú de siempre
// (paneles ocultos, orden y orden de las pestañas de Compras). Se hace una sola vez por usuario y navegador:
// después cada menú guarda lo suyo, y «Mostrar todos» / «Orden original» del riel no vuelven a copiar.
const TICKETS_PATHS = ['/pedido', '/pedidos-pendientes', '/historial'];
const leerLS = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
export function heredarAjustesDelMenu(userId) {
  const u = userId ?? 'anon';
  const marca = `g3-riel-heredado:${u}`;
  try {
    if (localStorage.getItem(marca)) return;
    const ocultosViejos = leerLS(`sidebar-hidden:${u}`);
    if (Array.isArray(ocultosViejos) && localStorage.getItem(claveOcultosG3(userId)) == null) {
      const n = new Set(ocultosViejos);
      // El grupo Compras era un solo renglón; en el riel son sus pestañas
      if (n.delete('/compras')) MENU_GRUPOS.compras.orden.forEach((p) => n.add(p));
      // Tickets es una sección: se oculta (con su propia clave, para que el ojo del riel la pueda volver a mostrar)
      // solo si estaban ocultas sus tres pantallas
      if (TICKETS_PATHS.every((p) => n.has(p))) { TICKETS_PATHS.forEach((p) => n.delete(p)); n.add('tickets'); }
      localStorage.setItem(claveOcultosG3(userId), JSON.stringify([...n]));
    }
    const ordenViejo = leerLS(`sidebar-order:${u}`);
    if (Array.isArray(ordenViejo) && localStorage.getItem(claveOrdenG3(userId)) == null) {
      const orden = [];
      ordenViejo.forEach((p) => {
        const clave = TICKETS_PATHS.includes(p) ? 'tickets' : p;
        if (!orden.includes(clave)) orden.push(clave);
      });
      localStorage.setItem(claveOrdenG3(userId), JSON.stringify(orden));
    }
    const subViejo = leerLS(`sidebar-suborder:${u}:compras`);
    if (Array.isArray(subViejo) && leerSubOrdenG3(userId, 'compras') == null) {
      localStorage.setItem(claveSubOrdenG3(userId, 'compras'), JSON.stringify(subViejo));
    }
    localStorage.setItem(marca, '1');
  } catch { /* sin almacenamiento: el riel arranca con el de fábrica */ }
}

// Pestañas de un grupo (Compras) que ve el rol, en el orden que el usuario puso en el riel (o el de fábrica).
// Misma regla que subPestanasGrupo del menú de siempre, pero con su propia clave.
// 11-dic-2026 · Cada pestaña consulta los roles permitidos para su ruta.
const subPestanasG3 = (grupoId, rol, userId, estadoAlmacen) => {
  const grupo = MENU_GRUPOS[grupoId];
  if (!grupo) return [];
  const saved = leerSubOrdenG3(userId, grupoId) || [];
  const orden = [...saved.filter((p) => grupo.orden.includes(p)), ...grupo.orden.filter((p) => !saved.includes(p))];
  return orden.map((path) => ALL_MENU_ITEMS.find((i) => i.path === path)).filter((item) => item && rolesDeRuta(item.path, estadoAlmacen).includes(rol));
};

// Nombre claro de cada pantalla (barra superior, riel y pestañas)
export const TITULOS = {
  '/inventario': 'Inventario',
  '/pedido': 'Orden de salida',
  '/pedidos-pendientes': 'Tickets pendientes',
  '/historial': 'Historial de tickets',
  '/entradas-salidas': 'Entradas y salidas',
  // 11-dic-2026 · La ruta nueva tiene el mismo título en cada menú.
  [RUTA_SALIDA_SIN_TICKET]: TITULO_SALIDA_SIN_TICKET,
  '/conteo-ciclico': 'Conteo cíclico',
  '/solicitudes-cambio': 'Cambios por autorizar',
  '/pedidos-encargados': 'Pedidos de encargados',
  '/rollos-membrana': 'Rollos de membrana',
  '/descontar-almacen': 'Descuento de almacén',
  '/procesamiento-masivo': 'Fotos de artículos con IA',
  '/solicitudes-compra': 'Solicitudes de compra',
  '/ordenes-compra': 'Órdenes de compra',
  '/recepcion-mercancia': 'Recepción de mercancía',
  '/stock-bajo': 'Stock bajo',
  '/proveedores': 'Proveedores',
  '/produccion': 'Tablero de producción',
  '/avance-produccion': 'Avance por área',
  '/produccion/avisos': 'Avisos a Producción',
  '/control-campana': 'Campaña de control',
  '/calendario': 'Calendario',
  '/camionetas': 'Equipos',
  '/renta-herramientas': 'Herramientas de renta',
  '/mi-equipo': 'Mi equipo',
  '/usuarios': 'Usuarios',
  '/reportes': 'Reportes',
  '/perfil': 'Mi perfil',
  '/calidad/tabletas': 'Tabletas de calidad',
};

// 28-oct · Panel de calidad: «Tabletas de calidad» solo sale en el riel con PANEL_CALIDAD encendida en el servidor (lo
// dice /api/calidad/yo, ver rediseno2/calidad/usePanelCalidad.js). Apagada, el riel es el de siempre.
let panelCalidadActivo = false;
export const EVENTO_PANEL_CALIDAD = 'g3-panel-calidad';
export const marcarPanelCalidad = (activo) => {
  if (panelCalidadActivo === !!activo) return;
  panelCalidadActivo = !!activo;
  window.dispatchEvent(new Event(EVENTO_PANEL_CALIDAD));
};
export const panelCalidadEncendido = () => panelCalidadActivo;

// Secciones con pestañas: varias pantallas (rutas de siempre) bajo un solo renglón del riel.
export const SECCIONES = {
  tickets: {
    titulo: 'Tickets de material',
    descripcion: 'Arma la orden de salida, surte los tickets pendientes y consulta el historial.',
    icono: ClipboardList,
    pestanas: [
      { path: '/pedido', etiqueta: 'Orden de salida', icono: ShoppingCart },
      { path: '/pedidos-pendientes', etiqueta: 'Tickets pendientes', icono: ClipboardList },
      { path: '/historial', etiqueta: 'Historial', icono: History },
    ],
  },
  compras: {
    titulo: 'Compras',
    descripcion: 'Solicitudes, órdenes de compra, recepción de mercancía, stock bajo y proveedores.',
    icono: ShoppingBag,
    // El orden lo pone cada usuario desde «Personalizar menú» del riel (clave propia g3-riel-suborden)
    pestanas: null,
  },
};

const ICONOS_COMPRAS = {
  '/solicitudes-compra': AlertCircle, '/ordenes-compra': FileText, '/recepcion-mercancia': PackageCheck,
  '/stock-bajo': AlertTriangle, '/proveedores': Truck,
};

// 10-dic-2026 · Las secciones del menú limpio enlazan vistas que ya existen. Calidad de la obra abre el mismo tablero.
export const RUTA_CALIDAD_OBRA = '/produccion?vista=calidad';
const SECCIONES_LIMPIAS = {
  tablero: { titulo: 'Tablero', pestanas: [
    { path: '/produccion', etiqueta: 'Tablero', icono: Factory },
    { path: '/avance-produccion', etiqueta: 'Avance por área', icono: Gauge },
  ] },
  herramienta: { titulo: 'Herramienta y camionetas', pestanas: [
    { path: '/camionetas', etiqueta: 'Camionetas', icono: Briefcase },
    { path: '/renta-herramientas', etiqueta: 'Herramientas de renta', icono: Wrench },
  ] },
  consumo: { titulo: 'Stock bajo y consumo', pestanas: [
    { path: '/stock-bajo', etiqueta: 'Stock bajo', icono: AlertTriangle },
    { path: '/reportes', etiqueta: 'Consumo', icono: BarChart3 },
  ] },
  calidad: { titulo: 'Calidad', pestanas: [
    { path: RUTA_CALIDAD_OBRA, etiqueta: 'Calidad de la obra', icono: ClipboardCheck },
    { path: '/calidad/tabletas', etiqueta: 'Tabletas de calidad', icono: Tablet },
  ] },
};

export const tituloDeSeccion = (id) => (SECCIONES_LIMPIAS[id] || SECCIONES[id])?.titulo;

// Pestañas visibles de una sección para el rol (y el usuario, por el orden guardado)
export const pestanasDeSeccion = (id, rol, userId, menu) => {
  // 11-dic-2026 · El estado del permiso aplica con cualquiera de los dos menús.
  const estadoAlmacen = menu?.estadoAlmacen;
  // 10-dic-2026 · Se filtra cada pestaña con el rol de su vista original y la bandera de Calidad, cuando aplica.
  if (menu?.activo && SECCIONES_LIMPIAS[id]) {
    const pestanas = SECCIONES_LIMPIAS[id].pestanas;
    if (id === 'calidad') {
      if (!menu.calidad || !['administrador', 'almacen'].includes(rol)) return [];
      return pestanas.filter((p) => p.path === RUTA_CALIDAD_OBRA || rolPuedeVerG3(rol, p.path));
    }
    return pestanas.filter((p) => rolesDeRuta(p.path, estadoAlmacen)?.includes(rol));
  }
  if (id === 'compras') {
    const pestanas = subPestanasG3('compras', rol, userId, estadoAlmacen);
    // 10-dic-2026 · Recepción sale de Compras. Un solo acceso lleva a Stock bajo y Consumo.
    return (menu?.activo ? pestanas.filter((i) => i.path !== '/recepcion-mercancia') : pestanas)
      .map((i) => ({ path: i.path, etiqueta: menu?.activo && i.path === '/stock-bajo' ? tituloDeSeccion('consumo') : TITULOS[i.path] || i.label, icono: ICONOS_COMPRAS[i.path] || i.icon }));
  }
  return (SECCIONES[id]?.pestanas || []).filter((p) => rolesDeRuta(p.path, estadoAlmacen)?.includes(rol));
};

export const seccionDeRuta = (ruta, menu) => {
  // 10-dic-2026 · Al aterrizar en una liga anterior se muestran las pestañas de su nueva sección.
  if (menu?.activo) {
    if (ruta === '/recepcion-mercancia') return null;
    const seccion = Object.keys(SECCIONES_LIMPIAS).find((id) => SECCIONES_LIMPIAS[id].pestanas.some((p) => p.path === ruta));
    if (seccion) return seccion;
  }
  if (SECCIONES.tickets.pestanas.some((p) => p.path === ruta)) return 'tickets';
  if (ALL_MENU_ITEMS.find((i) => i.path === ruta)?.grupo === 'compras') return 'compras';
  return null;
};

// Riel agrupado como en la maqueta. Cada renglón es una ruta del menú de siempre o una sección con pestañas.
export const GRUPOS_RIEL = [
  { id: 'almacen', titulo: 'Almacén', items: [
    { path: '/inventario', icono: Package },
    { seccion: 'tickets', path: 'tickets', etiqueta: 'Tickets de material', icono: ClipboardList },
    { path: '/pedidos-encargados', icono: Truck },
    { path: '/entradas-salidas', icono: ArrowUpDown },
    { path: '/conteo-ciclico', icono: ClipboardCheck },
    { path: '/solicitudes-cambio', icono: Inbox },
    { path: '/rollos-membrana', icono: Layers },
    { path: '/descontar-almacen', icono: PackageOpen },
    { path: '/procesamiento-masivo', icono: Wand2 },
  ] },
  { id: 'compras', titulo: 'Compras', items: [
    { path: '/solicitudes-compra', icono: AlertCircle },
    { path: '/ordenes-compra', icono: FileText },
    { path: '/recepcion-mercancia', icono: PackageCheck },
    { path: '/stock-bajo', icono: AlertTriangle },
    { path: '/proveedores', icono: Truck },
  ] },
  { id: 'produccion', titulo: 'Producción', items: [
    { path: '/produccion', icono: Factory },
    { path: '/avance-produccion', icono: Gauge },
    // B1 · PLA-12: pantalla nueva, SOLO con Diseño 3G (no existe en el menú de siempre): sus roles van aquí, los mismos
    // del tablero de producción.
    { path: '/produccion/avisos', icono: Megaphone, soloG3: true, roles: ['administrador', 'diseñador', 'almacen'] },
  ] },
  { id: 'calendario', titulo: 'Calendario', items: [
    { path: '/calendario', icono: CalendarDays },
  ] },
  { id: 'herramientas', titulo: 'Herramientas y cuadrillas', items: [
    { path: '/camionetas', icono: Briefcase },
    { path: '/renta-herramientas', icono: Wrench },
    { path: '/mi-equipo', icono: UserRound },
  ] },
  { id: 'administracion', titulo: 'Administración', items: [
    { path: '/usuarios', icono: UserCog },
    { path: '/reportes', icono: BarChart3 },
    // A12.2 · PLA-11: Control de campaña pasa de Producción a Administración (mismos roles y misma ruta)
    { path: '/control-campana', icono: Flag },
    // 28-oct · Panel de calidad: vincular y revocar las tabletas de Charly (solo administración y con PANEL_CALIDAD)
    { path: '/calidad/tabletas', icono: Tablet, soloG3: true, soloCalidad: true, roles: ['administrador'] },
  ] },
];

// 10-dic-2026 · El riel nuevo cambia la ubicación de las ligas, con la misma lista de roles del riel actual.
const [almacen, compras, produccion, calendario, herramientas, administracion] = GRUPOS_RIEL;
const porRuta = (grupo, ruta) => grupo.items.find((i) => i.path === ruta);
const seccion = (id, icono) => ({ path: id, seccion: id, etiqueta: tituloDeSeccion(id), icono });
const GRUPOS_MENU_LIMPIO = [
  { ...almacen, items: [
    ...almacen.items.filter((i) => i.path !== '/procesamiento-masivo'),
    { ...porRuta(compras, '/recepcion-mercancia'), etiqueta: 'Recepción' },
    seccion('herramienta', Wrench),
  ] },
  compras,
  { ...produccion, items: [
    seccion('tablero', Factory),
    ...produccion.items.filter((i) => i.path !== '/produccion' && i.path !== '/avance-produccion'),
    seccion('calidad', ClipboardCheck),
  ] },
  calendario,
  { ...herramientas, items: [porRuta(herramientas, '/mi-equipo')] },
  { ...administracion, items: [porRuta(administracion, '/usuarios')] },
  { id: 'direccion', titulo: 'Dirección', items: [porRuta(administracion, '/control-campana')] },
];
// B6 · PLA-11: el rol ventas ya no ve «Órdenes de compra» ni «Solicitudes de compra». Los permisos de este riel salen
// de ALL_MENU_ITEMS (Sidebar.jsx), así que el cambio de roles de allí aplica igual al menú de siempre y a este.

// Pantallas que solo existen con Diseño 3G (B1 · PLA-12): ¿este rol la puede abrir? (App.jsx la protege con esto)
export const rolPuedeVerG3 = (rol, path) => GRUPOS_RIEL.some((g) => g.items.some((it) => it.soloG3 && it.path === path && it.roles.includes(rol)));

// Riel para un rol: solo lo que el rol ve hoy (mismos permisos), sin los paneles que el usuario ocultó.
export const rielParaRol = (rol, userId, ocultos = new Set(), menu) => {
  // 11-dic-2026 · El riel consulta los mismos permisos que el menú de siempre.
  const opciones = opcionesMenu(menu?.salidaSinTicket);
  return (menu?.activo ? GRUPOS_MENU_LIMPIO : GRUPOS_RIEL).map((g) => ({
    ...g,
    // 11-dic-2026 · Reúne las dos entradas en cualquiera de los menús de Almacén.
    items: menuSalidaSinTicket(g.items, menu?.salidaSinTicket).map((it) => {
      if (it.seccion) {
        const pestanas = pestanasDeSeccion(it.seccion, rol, userId, menu);
        if (!pestanas.length) return null;
        // 11-dic-2026 · Almacén ve el nombre de la pantalla que puede abrir desde Herramienta.
        const etiqueta = it.seccion === 'herramienta' && rol === 'almacen' ? pestanas[0].etiqueta : it.etiqueta;
        return { ...it, etiqueta, clave: it.seccion, destino: pestanas[0].path, rutas: pestanas.map((p) => p.path), oculto: ocultos.has(it.seccion) || pestanas.every((p) => ocultos.has(p.path)) };
      }
      if (it.soloCalidad && !panelCalidadActivo) return null;
      // 10-dic-2026 · TAL-04 oculta la liga de esa cuenta. Recepción vive solo en Almacén con el menú limpio.
      if (menu?.activo && ((it.path === '/calendario' && menu.ocultarCalendario) || (g.id === 'compras' && it.path === '/recepcion-mercancia'))) return null;
      const base = it.soloG3 ? it : opciones.find((i) => i.path === it.path);
      // 12-dic-2026 · Las vistas compartidas toman los roles de su ruta; la salida sin ticket, los de su entrada.
      const roles = it.soloG3 ? it.roles : it.path === RUTA_SALIDA_SIN_TICKET ? base?.roles : rolesDeRuta(it.path, menu?.estadoAlmacen);
      if (!base || !roles?.includes(rol)) return null;
      return { ...it, clave: it.path, destino: it.path, rutas: [it.path], etiqueta: it.etiqueta || TITULOS[it.path] || base.label, oculto: ocultos.has(it.path) };
    }).filter(Boolean),
  })).concat(otrosParaRol(rol, ocultos, menu?.estadoAlmacen)).filter((g) => g.items.length);
};

// Red de seguridad: si mañana se agrega una pantalla a ALL_MENU_ITEMS y no se pone en GRUPOS_RIEL, aparece en «Otros»
// (nunca se queda sin ruta con Diseño 3G).
const enRiel = () => new Set(GRUPOS_RIEL.flatMap((g) => g.items.flatMap((it) => (it.seccion ? SECCIONES[it.seccion].pestanas?.map((p) => p.path) || [] : [it.path]))));
// 11-dic-2026 · Las rutas de Otros usan la misma comprobación de permisos.
function otrosParaRol(rol, ocultos, estadoAlmacen) {
  const ya = enRiel();
  const items = ALL_MENU_ITEMS.filter((i) => !ya.has(i.path) && i.grupo !== 'compras' && rolesDeRuta(i.path, estadoAlmacen).includes(rol))
    .map((i) => ({ path: i.path, clave: i.path, destino: i.path, rutas: [i.path], etiqueta: TITULOS[i.path] || i.label, icono: i.icon, oculto: ocultos.has(i.path) }));
  return [{ id: 'otros', titulo: 'Otros', items }];
}
