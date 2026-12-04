/**
 * Vista única del Taller (revisión con dirección del 28-nov-2026, minutos 24:42–27:19): una pantalla de INICIO por perfil
 * que junta en un solo lugar lo que ese perfil usa de compras, calendario, producción (Taller) e inventario: sus accesos
 * y sus números clave. No quita ni cambia ninguna pantalla: solo las reúne y lleva a ellas.
 *
 * Banderas (APAGADAS por omisión; se leen en cada llamada, como las demás del Taller):
 *   PLANTA_VISTA_UNICA           vacía, 0, no u off = apagada: /api/vista-unica responde 404 y la pantalla no existe.
 *                                1, true, si, sí, on o todos = encendida para todos los roles.
 *                                Una lista de roles (`compras,almacen`) = solo para esos roles; los demás ven 404, como hoy.
 *   PLANTA_VISTA_UNICA_ARRANQUE  1 (pide la anterior para ese rol): al entrar al Taller se abre Inicio en vez de la pantalla
 *                                de siempre. Apagada, Inicio solo es una entrada más del menú.
 *
 * Ajuste (no es bandera; solo cuenta con la vista encendida):
 *   PLANTA_VISTA_UNICA_RECHAZOS_DIAS  cuántos días atrás cuenta almacén «Tus cambios rechazados» (por omisión 7; 0 = no
 *                                     sale ese número). Un rechazo no cambia de estado ni se marca como visto, así que sin
 *                                     ventana el número nunca bajaría.
 *
 * Los números salen de las MISMAS funciones que usan las pantallas (los controladores de siempre, llamados por dentro con
 * la sesión de quien pide; ver `deControlador`), así que cuentan lo mismo que la pantalla a la que llevan y respetan sus
 * reglas por rol. Cada número se calcula solo para los roles que ven esa pantalla en el menú (ALL_MENU_ITEMS de
 * frontend/src/components/layout/Sidebar.jsx; la prueba revisa que no se desfasen). Si una fuente falla, sus números salen
 * vacíos (null) y lo demás sigue. Nada de aquí escribe en la base ni manda avisos.
 */
import { Op } from 'sequelize';

export const ROLES_PLANTA = ['administrador', 'diseñador', 'almacen', 'compras', 'encargado', 'ventas', 'operador'];
const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'todos', 'todo']);
const NO = new Set(['', '0', 'no', 'false', 'off']);

/** «Diseñador», «disenador» o « COMPRAS » → el valor que guarda la base («diseñador», «compras»). */
export const normalizarRol = (rol) => {
    const t = String(rol ?? '').trim().toLowerCase().normalize('NFC');
    return t === 'disenador' ? 'diseñador' : t;
};

/** Para quién está encendida: { todos, roles }. Apagada = { todos: false, roles: vacío }. */
export const alcanceVistaUnica = (env = process.env) => {
    const v = String(env.PLANTA_VISTA_UNICA ?? '').trim().toLowerCase();
    if (NO.has(v)) return { todos: false, roles: new Set() };
    if (SI.has(v)) return { todos: true, roles: new Set(ROLES_PLANTA) };
    return { todos: false, roles: new Set(v.split(/[\s,;]+/).map(normalizarRol).filter(Boolean)) };
};

/** ¿Está encendida para alguien? (para /salud y para responder 404 antes de pedir sesión). */
export const vistaUnicaEncendida = (env = process.env) => {
    const a = alcanceVistaUnica(env);
    return a.todos || a.roles.size > 0;
};

/** ¿Está encendida para este rol? */
export const vistaUnicaPara = (rol, env = process.env) => {
    const a = alcanceVistaUnica(env);
    return a.todos || a.roles.has(normalizarRol(rol));
};

/** Días que cuenta «Tus cambios rechazados» (PLANTA_VISTA_UNICA_RECHAZOS_DIAS). Vacía o inválida = 7; 0 = no sale. */
export const DIAS_RECHAZOS_POR_OMISION = 7;
export const diasRechazos = (env = process.env) => {
    const v = String(env.PLANTA_VISTA_UNICA_RECHAZOS_DIAS ?? '').trim();
    if (v === '') return DIAS_RECHAZOS_POR_OMISION;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 ? n : DIAS_RECHAZOS_POR_OMISION;
};

const arranquePuesto = (env) => SI.has(String(env.PLANTA_VISTA_UNICA_ARRANQUE ?? '').trim().toLowerCase());

/** ¿Inicio es la pantalla de entrada de este rol? Solo si la vista está encendida para él. */
export const arranqueEnInicio = (rol, env = process.env) => vistaUnicaPara(rol, env) && arranquePuesto(env);

/** ¿La de arranque cuenta para alguien? (para /salud: sin PLANTA_VISTA_UNICA no hace nada). */
export const arranqueEncendido = (env = process.env) => vistaUnicaEncendida(env) && arranquePuesto(env);

// 3-dic-2026 (pedido de Isa: «Charly e Isa entran por Producción, no por Inventario»). Con la vista encendida para su rol,
// administración (Isa) y almacén (Charly, que hace calidad) entran al Taller por el Tablero de producción y no por
// Inventario. Solo cambia la primera pantalla: el menú, los permisos y las rutas son los de siempre. Con
// PLANTA_VISTA_UNICA_ARRANQUE manda Inicio (que también enseña Producción primero). Apagada, la entrada es la de siempre.
export const ROLES_ENTRAN_A_PRODUCCION = ['administrador', 'almacen'];
export const RUTA_PRODUCCION = '/produccion';

/** La pantalla de entrada de este rol con la vista encendida (null = la de siempre). */
export const entradaDe = (rol, env = process.env) => (
    vistaUnicaPara(rol, env) && ROLES_ENTRAN_A_PRODUCCION.includes(normalizarRol(rol)) ? RUTA_PRODUCCION : null
);

// ---------- Catálogo de números clave ----------
//
// Cada número: a qué pantalla lleva (ruta del menú; null = no hay pantalla, va a «Avisos»), qué dice, quién lo ve (los
// mismos roles que ven esa pantalla en el menú), de qué fuente sale y cómo se lee de ella. Tres textos: `texto` (completo,
// al pasar el cursor), `etiqueta` (se entiende sola: la tira «Lo que te espera») y `corto` (junto al nombre de su pantalla).
// `tono` solo marca alarma cuando el número es mayor que cero (mal = urgente, aviso = pendiente). Los textos y el tono pueden
// depender del rol y de los ajustes (`(rol, { dias })`); `activa(ajustes)`, si está, decide si el número sale.
const COMPRAS = ['administrador', 'diseñador', 'compras'];
const PRODUCCION = ['administrador', 'diseñador', 'almacen'];
const ALMACEN = ['administrador', 'almacen'];
const SOLO_ADMIN = ['administrador'];

export const CIFRAS = [
    {
        id: 'solicitudes_compra', ruta: '/solicitudes-compra', roles: COMPRAS, fuente: 'compras',
        texto: 'Solicitudes de compra por atender', etiqueta: 'solicitudes de compra', corto: 'por atender', tono: 'aviso',
        leer: (d) => d?.resumen?.solicitudesPendientes
    },
    {
        id: 'ordenes_borrador', ruta: '/ordenes-compra', roles: COMPRAS, fuente: 'compras',
        texto: 'Órdenes de compra en borrador', etiqueta: 'órdenes en borrador', corto: 'en borrador', tono: null,
        leer: (d) => d?.resumen?.ordenesBorrador
    },
    {
        id: 'ordenes_por_recibir', ruta: '/recepcion-mercancia', roles: ALMACEN, fuente: 'porRecibir',
        texto: 'Órdenes enviadas o parciales por recibir', etiqueta: 'órdenes por recibir', corto: 'por recibir', tono: null,
        leer: (n) => n
    },
    {
        id: 'stock_bajo', ruta: '/stock-bajo', roles: SOLO_ADMIN, fuente: 'stockBajo',
        texto: 'Artículos en su mínimo o debajo', etiqueta: 'artículos bajo mínimo', corto: 'bajo mínimo', tono: 'aviso',
        leer: (d) => d?.resumen?.total
    },
    {
        id: 'tickets_por_surtir', ruta: '/pedidos-pendientes', roles: ALMACEN, fuente: 'tickets',
        texto: 'Tickets de material por surtir', etiqueta: 'tickets por surtir', corto: 'por surtir', tono: 'aviso',
        leer: (d) => d?.total
    },
    {
        id: 'pedidos_encargados', ruta: '/pedidos-encargados', roles: ALMACEN, fuente: 'encargados',
        texto: 'Pedidos de encargados sin atender', etiqueta: 'pedidos de encargados', corto: 'sin atender', tono: 'aviso',
        leer: (d) => d?.pendientes
    },
    {
        // El contador de siempre (GET /api/solicitudes-cambio/contador; hoy ninguna pantalla lo pinta): administración cuenta
        // todas las pendientes; compras, solo las reactivaciones; almacén, las suyas
        id: 'cambios_pendientes', ruta: '/solicitudes-cambio', roles: ['administrador', 'almacen', 'compras'], fuente: 'cambios',
        texto: (rol) => (rol === 'almacen' ? 'Tus cambios en espera de autorización' : 'Cambios por autorizar'),
        etiqueta: (rol) => (rol === 'almacen' ? 'cambios en espera' : 'cambios por autorizar'),
        corto: (rol) => (rol === 'almacen' ? 'en espera' : 'por autorizar'),
        tono: (rol) => (rol === 'almacen' ? null : 'aviso'),
        leer: (d) => d?.pendientes
    },
    {
        // Solo los rechazos RECIENTES de quien pide (PLANTA_VISTA_UNICA_RECHAZOS_DIAS). No sale de `rechazadas` del contador
        // de siempre: ese cuenta todos los rechazos de la historia, y como un rechazo nunca cambia de estado ni se marca como
        // visto, el número jamás bajaría. Se corrige pidiendo el cambio otra vez; el rechazado se queda como está.
        id: 'cambios_rechazados', ruta: '/solicitudes-cambio', roles: ['almacen'], fuente: 'rechazosRecientes',
        activa: ({ dias }) => dias > 0,
        texto: (rol, { dias }) => `Tus cambios rechazados ${enLosUltimos(dias)} (revisa el motivo y vuelve a pedirlos)`,
        etiqueta: 'cambios rechazados', corto: (rol, { dias }) => `rechazados ${enLosUltimos(dias)}`, tono: 'aviso',
        leer: (n) => n
    },
    {
        id: 'obras_urgentes', ruta: '/produccion', roles: PRODUCCION, fuente: 'produccion',
        texto: 'Obras urgentes (prioridad 1, vencidas o por vencer en 3 días)', etiqueta: 'obras urgentes', corto: 'urgentes', tono: 'mal',
        leer: (d) => d?.urgentes
    },
    {
        id: 'obras_en_produccion', ruta: '/produccion', roles: PRODUCCION, fuente: 'produccion',
        texto: 'Obras en producción', etiqueta: 'obras en producción', corto: 'en producción', tono: null,
        leer: (d) => d?.porEtapa?.produccion ?? 0
    },
    // Lo que hoy solo se ve por /api/seguimiento/pendientes (ninguna pantalla lo mostraba): solo administración
    {
        id: 'pedidos_vencidos', ruta: '/pedidos-encargados', roles: SOLO_ADMIN, fuente: 'planta',
        texto: 'Pedidos de encargados vencidos', etiqueta: 'pedidos vencidos', corto: 'vencidos', tono: 'mal',
        leer: (d) => d?.pedidos?.vencidos
    },
    {
        id: 'tickets_sin_drive', ruta: null, roles: SOLO_ADMIN, fuente: 'planta',
        texto: 'Tickets de salida que llevan más de 1 h sin llegar a Drive', etiqueta: 'tickets sin llegar a Drive', corto: 'sin llegar a Drive', tono: 'aviso',
        leer: (d) => d?.tickets?.sinSubir
    },
    {
        id: 'celdas_calendario', ruta: '/calendario', roles: SOLO_ADMIN, fuente: 'planta',
        texto: 'Celdas del calendario que el Taller no entiende', etiqueta: 'celdas del calendario', corto: 'sin entender', tono: 'aviso',
        leer: (d) => d?.calendario?.celdasNoEntendidas
    }
];

function enLosUltimos(dias) {
    return dias === 1 ? 'en el último día' : `en los últimos ${dias} días`;
}

const valorDe = (campo, rol, ajustes) => (typeof campo === 'function' ? campo(rol, ajustes) : campo);

/** Los números que le tocan a un rol (sin calcular): [{ id, ruta, texto, etiqueta, corto, tono, fuente, leer }]. */
export const cifrasDelRol = (rol, env = process.env) => {
    const r = normalizarRol(rol);
    const ajustes = { dias: diasRechazos(env) };
    return CIFRAS.filter((c) => c.roles.includes(r) && (!c.activa || c.activa(ajustes)))
        .map((c) => ({
            ...c,
            texto: valorDe(c.texto, r, ajustes), etiqueta: valorDe(c.etiqueta, r, ajustes),
            corto: valorDe(c.corto, r, ajustes), tono: valorDe(c.tono, r, ajustes)
        }));
};

// ---------- Fuentes ----------

/**
 * Llama a un controlador de siempre (req, res) por dentro, con la sesión de quien pide, y regresa su `data`. Así el número
 * sale del mismo código que la pantalla. Rechaza si el controlador responde error (status ≥ 400 o success: false) o si
 * termina sin responder.
 */
export const deControlador = (controlador, usuario, { query = {}, params = {} } = {}) => new Promise((resolve, reject) => {
    let codigo = 200;
    let listo = false;
    const terminar = (cuerpo) => {
        if (listo) return;
        listo = true;
        if (codigo >= 400 || cuerpo?.success === false) reject(new Error(cuerpo?.message || `respondió ${codigo}`));
        else resolve(cuerpo && typeof cuerpo === 'object' && 'data' in cuerpo ? cuerpo.data : cuerpo);
    };
    const res = {
        status(c) { codigo = c; return res; },
        setHeader() { return res; },
        set() { return res; },
        json: (cuerpo) => { terminar(cuerpo); return res; },
        send: (cuerpo) => { terminar(cuerpo); return res; }
    };
    const req = { usuario, query, params, body: {}, headers: {}, get: () => undefined };
    Promise.resolve()
        .then(() => controlador(req, res))
        .then(() => { if (!listo) { listo = true; reject(new Error('el controlador no respondió')); } })
        .catch((e) => { if (!listo) { listo = true; reject(e); } });
});

/**
 * Filtro de «Tus cambios rechazados»: los de quien pide, rechazados (fecha_resolucion) en los últimos `dias` días. Un
 * rechazo viejo sin fecha de resolución no cuenta. Sin usuario no hay filtro: se rechaza y el número sale vacío.
 */
export const filtroRechazosRecientes = (usuario, dias, ahora = new Date()) => {
    if (usuario?.id == null) throw new Error('sin usuario');
    return {
        solicitante_id: usuario.id,
        estado: 'rechazada',
        fecha_resolucion: { [Op.gte]: new Date(ahora.getTime() - dias * 24 * 60 * 60 * 1000) }
    };
};

/**
 * Las fuentes de verdad (cada una se pide una sola vez por resumen), llamadas como fuente(usuario, { env, ahora }). Las
 * pruebas pasan unas en memoria.
 */
export const fuentesPorOmision = {
    // GET /api/ordenes-compra/estadisticas (la tira de Órdenes de compra)
    compras: async (usuario) => deControlador((await import('../controllers/ordenesCompra.controller.js')).obtenerEstadisticas, usuario),
    // Recepción de mercancía muestra las órdenes enviadas o parciales; aquí se cuentan todas las de la base
    porRecibir: async () => {
        const { OrdenCompra } = await import('../models/index.js');
        return OrdenCompra.count({ where: { estado: { [Op.in]: ['enviada', 'parcial'] } } });
    },
    // GET /api/reportes/stock-bajo (Stock bajo)
    stockBajo: async (usuario) => deControlador((await import('../controllers/reportes.controller.js')).stockBajoPorAlmacen, usuario),
    // GET /api/pedidos/pendientes (Tickets pendientes): mismos tickets visibles (solo de obras abiertas)
    tickets: async (usuario) => deControlador((await import('../controllers/pedidos.controller.js')).listarPedidosPendientes, usuario),
    // GET /api/pedidos-encargados/contador
    encargados: async (usuario) => deControlador((await import('../controllers/pedidosEncargados.controller.js')).contarPedidosEncargados, usuario),
    // GET /api/solicitudes-cambio/contador (sus pendientes)
    cambios: async (usuario) => deControlador((await import('../controllers/solicitudesCambio.controller.js')).contarPendientes, usuario),
    // Los rechazos recientes de quien pide (la pestaña «Rechazados» de Cambios por autorizar enseña todos, sin ventana)
    rechazosRecientes: async (usuario, { env = process.env, ahora = new Date() } = {}) => {
        const where = filtroRechazosRecientes(usuario, diasRechazos(env), ahora);
        const { SolicitudCambio } = await import('../models/index.js');
        return SolicitudCambio.count({ where });
    },
    // GET /api/produccion/estadisticas
    produccion: async (usuario) => deControlador((await import('../controllers/produccion.controller.js')).obtenerEstadisticas, usuario),
    // GET /api/seguimiento/pendientes (solo administración)
    planta: async () => (await import('./seguimientoPlanta.service.js')).pendientesDePlanta()
};

const numeroONulo = (v) => {
    const n = Number(v);
    return v == null || v === '' || !Number.isFinite(n) ? null : n;
};

/**
 * El resumen de Inicio para quien pide:
 *   { perfil, arranque, cifras: [{ id, ruta, texto, etiqueta, corto, tono, valor }], avisos: [texto], incompleto, generado }
 * `valor` es null si su fuente falló (incompleto = true). `avisos` solo trae texto para administración (lo que el
 * seguimiento del Taller ya dice en /api/seguimiento/pendientes).
 */
export const armarResumen = async ({ usuario, fuentes = fuentesPorOmision, env = process.env, ahora = new Date() } = {}) => {
    const rol = normalizarRol(usuario?.rol);
    const lista = cifrasDelRol(rol, env);
    const nombres = [...new Set(lista.map((c) => c.fuente))];
    const resultados = await Promise.allSettled(nombres.map((n) => {
        const fuente = fuentes[n];
        return fuente ? Promise.resolve().then(() => fuente(usuario, { env, ahora })) : Promise.reject(new Error(`sin fuente ${n}`));
    }));
    const datos = Object.fromEntries(nombres.map((n, i) => [n, resultados[i]]));
    for (const [n, r] of Object.entries(datos)) {
        if (r.status === 'rejected') console.error(`[vista-unica] fuente ${n}:`, r.reason?.message || r.reason);
    }
    let incompleto = false;
    const cifras = lista.map((c) => {
        const r = datos[c.fuente];
        let valor = null;
        if (r?.status === 'fulfilled') {
            try { valor = numeroONulo(c.leer(r.value)); } catch { valor = null; }
        }
        if (valor === null) incompleto = true;
        return { id: c.id, ruta: c.ruta, texto: c.texto, etiqueta: c.etiqueta, corto: c.corto, tono: c.tono, valor };
    });
    const planta = datos.planta?.status === 'fulfilled' ? datos.planta.value : null;
    const avisos = Array.isArray(planta?.avisos) ? planta.avisos.filter((a) => typeof a === 'string' && a.trim()).slice(0, 10) : [];
    return {
        perfil: rol,
        arranque: arranqueEnInicio(rol, env),
        cifras,
        avisos,
        incompleto,
        generado: ahora.toISOString()
    };
};

export default { alcanceVistaUnica, vistaUnicaEncendida, vistaUnicaPara, arranqueEnInicio, diasRechazos, cifrasDelRol, armarResumen };
