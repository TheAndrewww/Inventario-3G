// Rediseño 2 · Inicio por perfil (vista única del Taller, revisión con dirección del 28-nov-2026, min 24:42–27:19).
// Lógica PURA (sin React, sin íconos, sin pedir nada): la usan VistaInicio.jsx, App.jsx y las pruebas (test/vistaUnica.test.mjs).
//
// Inicio junta en un solo lugar lo que el perfil usa de compras, calendario, producción e inventario: los accesos salen del
// MISMO riel del rol (rielR2 → mismos permisos de ALL_MENU_ITEMS y mismas pantallas ocultas con «Personalizar menú») y los
// números clave del servidor (/api/vista-unica/resumen). No quita ni cambia ninguna pantalla: solo lleva a ellas.
//
// Solo existe con PLANTA_VISTA_UNICA encendida en el servidor para ese rol. Apagada, nada de aquí se usa: el riel, la
// pantalla de entrada y las rutas quedan como hoy.

export const RUTA_INICIO = '/inicio';

// ---------- Lo que se recuerda en el navegador ----------
// Para que «/» y la entrada después del login sepan, SIN esperar al servidor, si Inicio es la pantalla de entrada de esta
// persona (PLANTA_VISTA_UNICA_ARRANQUE). Solo se escribe cuando el servidor dice que la vista está encendida; si dice que no
// existe (404) se borra. Apagada la bandera, nunca se escribe nada: la entrada es la de siempre.
export const claveVistaUnica = (userId) => `g3-vista-unica:${userId ?? 'anon'}`;

/** El localStorage del navegador, o null si no hay (o si está bloqueado). */
export const almacenDelNavegador = () => {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null; } catch { return null; }
};

// 3-dic-2026: con la vista encendida, administración (Isa) y almacén (Charly) entran por Producción y no por Inventario. El
// servidor dice cuál (/yo › entrada). Solo se acepta una ruta de esta lista: lo guardado nunca lleva a otra parte.
export const RUTAS_DE_ENTRADA = ['/produccion'];
const entradaValida = (e) => (RUTAS_DE_ENTRADA.includes(e) ? e : null);

export function recordarVistaUnica(almacen, userId, estado) {
  try {
    const clave = claveVistaUnica(userId);
    if (estado?.activo) {
      almacen.setItem(clave, JSON.stringify({ activo: true, arranque: Boolean(estado.arranque), entrada: entradaValida(estado.entrada) }));
    }
    else if (almacen.getItem(clave) !== null) almacen.removeItem(clave); // apagada y sin nada guardado: ni se toca
  } catch { /* sin almacenamiento: la entrada es la de siempre */ }
}

export function leerVistaUnicaGuardada(almacen, userId) {
  try {
    const v = JSON.parse(almacen.getItem(claveVistaUnica(userId)));
    return v && v.activo === true ? { activo: true, arranque: v.arranque === true, entrada: entradaValida(v.entrada) } : null;
  } catch {
    return null;
  }
}

/**
 * A dónde entra la persona: Inicio solo si el servidor ya dijo que es su entrada (arranque); si no, la entrada que dijo el
 * servidor para su rol (Producción para administración y almacén); si no, la pantalla de siempre.
 */
export function rutaDeEntrada({ rol, userId, almacen, rutaDeSiempre }) {
  const guardada = almacen ? leerVistaUnicaGuardada(almacen, userId) : null;
  if (guardada?.arranque) return RUTA_INICIO;
  return guardada?.entrada || rutaDeSiempre(rol);
}

// ---------- Textos de cada pantalla ----------
// Nombre completo (en el riel algunas van cortas porque el encabezado ya dice la sección) y para qué sirve, en una línea.
export const PANTALLAS = {
  '/inventario': ['Inventario', 'Artículos, existencias y ubicaciones por almacén'],
  '/pedido': ['Orden de salida', 'Arma la orden de salida de material'],
  '/pedidos-pendientes': ['Tickets pendientes', 'Surte los tickets de material de las obras'],
  '/historial': ['Historial de tickets', 'Tickets anteriores, por día'],
  '/pedidos-encargados': ['Pedidos de encargados', 'Lo que piden los encargados desde su tableta'],
  '/entradas-salidas': ['Entradas y salidas', 'Movimientos de material del almacén'],
  // 11-dic-2026 · Inicio muestra el acceso que recibe del riel cuando está activo.
  '/salida-sin-ticket': ['Salida sin ticket', 'Salidas por autorizar y regreso de material'],
  '/conteo-ciclico': ['Conteo cíclico', 'Conteo de hoy y reportes de diferencias'],
  '/solicitudes-cambio': ['Cambios por autorizar', 'Cambios a artículos que esperan autorización'],
  '/rollos-membrana': ['Rollos de membrana', 'Metros disponibles de cada rollo'],
  '/descontar-almacen': ['Descuento de almacén', 'Descuenta material por almacén'],
  '/procesamiento-masivo': ['Fotos de artículos con IA', 'Fotos de los artículos hechas con IA'],
  '/solicitudes-compra': ['Solicitudes de compra', 'Lo que falta comprar'],
  '/ordenes-compra': ['Órdenes de compra', 'Órdenes a proveedores y su avance'],
  '/recepcion-mercancia': ['Recepción de mercancía', 'Lo que llega de los proveedores'],
  '/stock-bajo': ['Stock bajo', 'Artículos en su mínimo o debajo'],
  '/proveedores': ['Proveedores', 'Datos y ficha de cada proveedor'],
  '/produccion': ['Tablero de producción', 'Obras por etapa, fechas y urgencias'],
  '/avance-produccion': ['Avance por área', 'Manufactura, soldadura y pintura de cada obra'],
  '/produccion/avisos': ['Avisos a Producción', 'Mensajes que salieron o siguen en cola'],
  '/calendario': ['Calendario', 'Instalaciones y citas de la semana'],
  '/camionetas': ['Equipos', 'Camionetas, mínimos y checklist'],
  '/renta-herramientas': ['Herramientas de renta', 'Disponibles, asignadas y devoluciones'],
  '/mi-equipo': ['Mi equipo', 'Herramientas y camioneta asignadas'],
  '/usuarios': ['Usuarios', 'Cuentas y roles del Taller'],
  '/reportes': ['Reportes', 'Ajustes sugeridos y salud del inventario'],
  '/control-campana': ['Campaña de control', 'Calificación semanal por área'],
  '/calidad/tabletas': ['Tabletas de calidad', 'Tabletas vinculadas al panel de calidad'],
};

// Orden de las áreas en Inicio según el rol: primero lo que ese perfil usa más (ids de los grupos del riel). Las que no
// estén aquí van después, en el orden del riel. Almacén es también calidad (Charly): Producción va primero (3-dic-2026).
export const ORDEN_AREAS = {
  administrador: ['produccion', 'compras', 'almacen', 'calendario', 'herramientas', 'administracion'],
  'diseñador': ['produccion', 'almacen', 'compras', 'calendario', 'herramientas', 'administracion'],
  almacen: ['produccion', 'almacen', 'compras', 'calendario', 'herramientas', 'administracion'],
  compras: ['compras', 'almacen', 'calendario', 'produccion', 'herramientas', 'administracion'],
  encargado: ['calendario', 'herramientas', 'administracion'],
  ventas: ['calendario', 'almacen', 'herramientas'],
  operador: ['herramientas'],
};

const PESO_TONO = { mal: 2, aviso: 1 };
const MAX_URGENTES = 6;

const esNumero = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Arma Inicio para un rol.
 *   grupos: el riel del rol (rielR2: [{ id, titulo, items: [{ clave, etiqueta, icono, destino, rutas, oculto, subitems? }] }]).
 *   cifras: lo que mandó el servidor ([{ id, ruta, texto, etiqueta, corto, tono, valor }]); vacío mientras carga.
 *   avisos: textos del seguimiento del Taller (solo administración).
 * Regresa:
 *   secciones: [{ id, titulo, filas: [{ clave, ruta, nombre, descripcion, icono, cifras }] }] en el orden del rol.
 *   urgentes:  las cifras con alarma y mayores que cero, de pantallas que la persona ve (máximo 6, lo urgente primero).
 *   avisos:    [{ id, texto, valor, tono }] lo que no tiene pantalla (números sin ruta mayores que cero y textos).
 * Un número de una pantalla que la persona no ve (o que ocultó en su menú) no sale: Inicio nunca enseña más que el menú.
 */
export function armarInicio({ rol, grupos = [], cifras = [], avisos = [], menuLimpio = false } = {}) {
  const orden = ORDEN_AREAS[rol] || [];
  const posicion = (id, i) => { const p = orden.indexOf(id); return p === -1 ? orden.length + i : p; };

  const secciones = grupos
    .filter((g) => g && g.id !== 'inicio')
    .map((g, i) => ({ grupo: g, pos: posicion(g.id, i) }))
    .sort((a, b) => a.pos - b.pos)
    .map(({ grupo: g }) => ({
      id: g.id,
      titulo: g.titulo,
      filas: (g.items || []).filter((it) => !it.oculto).flatMap((it) => {
        const subs = (it.subitems || []).filter((s) => !s.oculto);
        const pantallas = subs.length ? subs.map((s) => ({ clave: s.clave, ruta: s.destino, etiqueta: s.etiqueta })) : [{ clave: it.clave, ruta: it.destino, etiqueta: it.etiqueta }];
        return pantallas.map((p) => ({
          clave: p.clave,
          ruta: p.ruta,
          // 10-dic-2026 · Este acceso también reúne Stock bajo y Consumo en Inicio.
          nombre: menuLimpio && p.ruta === '/stock-bajo' ? p.etiqueta : PANTALLAS[p.ruta]?.[0] || p.etiqueta,
          descripcion: PANTALLAS[p.ruta]?.[1] || '',
          icono: it.icono,
          cifras: [],
        }));
      }),
    }))
    .filter((s) => s.filas.length);

  const visibles = new Set(secciones.flatMap((s) => s.filas.map((f) => f.ruta)));
  const validas = (Array.isArray(cifras) ? cifras : []).filter((c) => c && c.id && (c.ruta == null || visibles.has(c.ruta)));
  for (const s of secciones) {
    for (const f of s.filas) f.cifras = validas.filter((c) => c.ruta === f.ruta);
  }

  // Lo urgente (mal) primero; a igual tono, el orden del catálogo (sort estable)
  const urgentes = validas
    .filter((c) => c.ruta && PESO_TONO[c.tono] && esNumero(c.valor) && c.valor > 0)
    .sort((a, b) => PESO_TONO[b.tono] - PESO_TONO[a.tono])
    .slice(0, MAX_URGENTES);

  const listaAvisos = [
    ...validas.filter((c) => c.ruta == null && esNumero(c.valor) && c.valor > 0)
      .map((c) => ({ id: c.id, texto: c.texto, valor: c.valor, tono: c.tono || null })),
    ...(Array.isArray(avisos) ? avisos : []).filter((t) => typeof t === 'string' && t.trim())
      .map((t, i) => ({ id: `aviso-${i}`, texto: t.trim(), valor: null, tono: null })),
  ];

  return { secciones, urgentes, avisos: listaAvisos };
}

/** Grupo del riel con la entrada «Inicio» (sin ícono: lo pone quien pinta). Va primero y sin título de grupo. */
export const grupoInicioRiel = (icono, ocultos = new Set()) => ({
  id: 'inicio',
  titulo: 'Inicio',
  mostrarTitulo: false,
  items: [{ clave: RUTA_INICIO, etiqueta: 'Inicio', icono, destino: RUTA_INICIO, rutas: [RUTA_INICIO], oculto: ocultos.has(RUTA_INICIO) }],
});
