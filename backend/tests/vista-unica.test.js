/**
 * Vista única del Taller (28-nov-2026): Inicio por perfil. Apagada responde 404 sin pedir sesión; encendida para unos
 * roles, los demás ven 404; los números de cada rol salen solo de las pantallas que ese rol ve en el menú; una fuente que
 * falla deja su número vacío sin tumbar lo demás; y el adaptador de controladores entrega lo mismo que la ruta de siempre.
 *
 * Sin base: fuentes en memoria y una sesión de mentira («Bearer sesion-<rol>»). Peticiones por un socket local.
 * Correr:  cd backend && npm test
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

for (const m of ['log', 'info', 'debug', 'warn', 'error']) console[m] = () => {};
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';

const express = (await import('express')).default;
const V = await import('../src/services/vistaUnica.service.js');
const { crearRutasVistaUnica, PREFIJO_VISTA_UNICA } = await import('../src/routes/vistaUnica.routes.js');
const { servir } = await import('./_servidorPrueba.js');

const AQUI = path.dirname(fileURLToPath(import.meta.url));

const sesionDeMentira = (req, res, next) => {
    const t = (/^Bearer\s+sesion-(\S+)$/.exec(req.get('Authorization') || '') || [])[1];
    if (!t) return res.status(401).json({ success: false, message: 'Token inválido' });
    req.usuario = { id: 7, nombre: 'Prueba', rol: decodeURIComponent(t), activo: true };
    return next();
};
const sesion = (rol) => ({ headers: { Authorization: `Bearer sesion-${encodeURIComponent(rol)}` } });

// Fuentes en memoria con la forma de lo que contestan los controladores de siempre
const fuentesDePrueba = (cambios = {}) => {
    const llamadas = [];
    const f = (nombre, valor) => async (usuario) => { llamadas.push([nombre, usuario?.rol]); return typeof valor === 'function' ? valor(usuario) : valor; };
    return {
        llamadas,
        fuentes: {
            compras: f('compras', { resumen: { solicitudesPendientes: 4, ordenesBorrador: 2, ordenesEnviadas: 3 } }),
            porRecibir: f('porRecibir', 5),
            stockBajo: f('stockBajo', { resumen: { total: 12, agotados: 3 } }),
            tickets: f('tickets', { pedidos: [], total: 6 }),
            encargados: f('encargados', { pendientes: 1 }),
            // `rechazadas` del contador de siempre cuenta TODA la historia: Inicio ya no lo lee (ver rechazosRecientes)
            cambios: f('cambios', (u) => (u.rol === 'almacen' ? { pendientes: 2, rechazadas: 40 } : { pendientes: 9, rechazadas: 0 })),
            rechazosRecientes: f('rechazosRecientes', 1),
            produccion: f('produccion', { porEtapa: { diseno: 3, produccion: 8 }, urgentes: 2, total: 20 }),
            planta: f('planta', { pedidos: { vencidos: 1 }, tickets: { sinSubir: 0 }, calendario: { celdasNoEntendidas: 4 }, avisos: ['La lista de celdas del calendario no es de hoy'] }),
            ...cambios
        }
    };
};

let s = null;
const armar = async ({ env = {}, fuentes } = {}) => {
    const app = express();
    app.use(express.json());
    app.use(PREFIJO_VISTA_UNICA, crearRutasVistaUnica({ verificarSesion: sesionDeMentira, fuentes: fuentes || fuentesDePrueba().fuentes, env }));
    // Lo que hay después en /api (como en server.js): si /api/vista-unica lo dejara pasar, se notaría
    app.use('/api', (req, res) => res.status(418).json({ error: 'llegó a otra ruta' }));
    s = await servir(app, 'vista-unica');
    return s;
};
afterEach(async () => { if (s) { await s.cerrar(); s = null; } });

// ---------- Banderas ----------

test('banderas: apagadas sin variables; 1 enciende para todos; una lista, solo para esos roles', () => {
    assert.equal(V.vistaUnicaEncendida({}), false);
    assert.equal(V.vistaUnicaPara('administrador', {}), false);
    assert.equal(V.arranqueEnInicio('administrador', { PLANTA_VISTA_UNICA_ARRANQUE: '1' }), false, 'arranque no hace nada sin la vista');
    assert.equal(V.arranqueEncendido({ PLANTA_VISTA_UNICA_ARRANQUE: '1' }), false);
    for (const v of ['0', 'no', 'off', 'false', '  ']) assert.equal(V.vistaUnicaEncendida({ PLANTA_VISTA_UNICA: v }), false, v);
    for (const v of ['1', 'sí', 'si', 'on', 'true', 'TODOS']) {
        assert.equal(V.vistaUnicaPara('operador', { PLANTA_VISTA_UNICA: v }), true, v);
        assert.equal(V.vistaUnicaPara('cualquier-rol-nuevo', { PLANTA_VISTA_UNICA: v }), true, `${v}: todos es todos`);
    }
    const env = { PLANTA_VISTA_UNICA: 'compras, Almacen;disenador' };
    assert.equal(V.vistaUnicaPara('compras', env), true);
    assert.equal(V.vistaUnicaPara('almacen', env), true);
    assert.equal(V.vistaUnicaPara('diseñador', env), true, '«disenador» sin ñ también vale');
    assert.equal(V.vistaUnicaPara('administrador', env), false);
    assert.equal(V.arranqueEnInicio('compras', { ...env, PLANTA_VISTA_UNICA_ARRANQUE: '1' }), true);
    assert.equal(V.arranqueEnInicio('administrador', { ...env, PLANTA_VISTA_UNICA_ARRANQUE: '1' }), false);
});

test('banderas: las dos salen en banderasPlanta() apagadas por omisión', async () => {
    const guardadas = { a: process.env.PLANTA_VISTA_UNICA, b: process.env.PLANTA_VISTA_UNICA_ARRANQUE };
    delete process.env.PLANTA_VISTA_UNICA;
    delete process.env.PLANTA_VISTA_UNICA_ARRANQUE;
    try {
        const { banderasPlanta } = await import('../src/utils/revisarConfig.js');
        const lista = await banderasPlanta();
        const de = (n) => lista.find((b) => b.nombre === n);
        assert.deepEqual(de('PLANTA_VISTA_UNICA'), { nombre: 'PLANTA_VISTA_UNICA', encendida: false });
        assert.deepEqual(de('PLANTA_VISTA_UNICA_ARRANQUE'), { nombre: 'PLANTA_VISTA_UNICA_ARRANQUE', encendida: false });
    } finally {
        if (guardadas.a === undefined) delete process.env.PLANTA_VISTA_UNICA; else process.env.PLANTA_VISTA_UNICA = guardadas.a;
        if (guardadas.b === undefined) delete process.env.PLANTA_VISTA_UNICA_ARRANQUE; else process.env.PLANTA_VISTA_UNICA_ARRANQUE = guardadas.b;
    }
});

// ---------- Rutas ----------

test('apagada: 404 en todo, sin pedir sesión y sin leer ninguna fuente', async () => {
    const { fuentes, llamadas } = fuentesDePrueba();
    await armar({ env: {}, fuentes });
    for (const ruta of ['/yo', '/resumen', '/otra']) {
        const sin = await s.pedir('GET', `${PREFIJO_VISTA_UNICA}${ruta}`);
        assert.equal(sin.status, 404, `${ruta} sin sesión`);
        const con = await s.pedir('GET', `${PREFIJO_VISTA_UNICA}${ruta}`, sesion('administrador'));
        assert.equal(con.status, 404, `${ruta} con sesión`);
    }
    assert.deepEqual(llamadas, []);
});

test('encendida: pide sesión; con un rol fuera de la lista, 404 como si no existiera', async () => {
    await armar({ env: { PLANTA_VISTA_UNICA: 'compras' } });
    assert.equal((await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/yo`)).status, 401);
    assert.equal((await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/yo`, sesion('almacen'))).status, 404);
    assert.equal((await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/resumen`, sesion('almacen'))).status, 404);
    const yo = await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/yo`, sesion('compras'));
    assert.equal(yo.status, 200);
    assert.deepEqual(yo.json.data, { activo: true, arranque: false, perfil: 'compras', entrada: null });
    assert.equal((await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/no-existe`, sesion('compras'))).status, 404);
});

test('arranque: /yo lo dice solo con PLANTA_VISTA_UNICA_ARRANQUE', async () => {
    await armar({ env: { PLANTA_VISTA_UNICA: '1', PLANTA_VISTA_UNICA_ARRANQUE: '1' } });
    const yo = await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/yo`, sesion('diseñador'));
    assert.deepEqual(yo.json.data, { activo: true, arranque: true, perfil: 'diseñador', entrada: null });
});

test('entrada por Producción: con la vista encendida, administración (Isa) y almacén (Charly) entran al Tablero', async () => {
    await armar({ env: { PLANTA_VISTA_UNICA: 'administrador,almacen,compras' } });
    for (const rol of ['administrador', 'almacen']) {
        const yo = await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/yo`, sesion(rol));
        assert.equal(yo.status, 200, rol);
        assert.equal(yo.json.data.entrada, '/produccion', rol);
        assert.equal(yo.json.data.arranque, false);
    }
    const compras = await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/yo`, sesion('compras'));
    assert.equal(compras.json.data.entrada, null, 'los demás roles entran por donde siempre');
});

test('entrada por Producción: solo con la vista encendida para ese rol (apagada o para otros, nada cambia)', () => {
    assert.equal(V.entradaDe('administrador', {}), null);
    assert.equal(V.entradaDe('almacen', { PLANTA_VISTA_UNICA: '0' }), null);
    assert.equal(V.entradaDe('almacen', { PLANTA_VISTA_UNICA: 'compras' }), null);
    assert.equal(V.entradaDe('almacen', { PLANTA_VISTA_UNICA: 'almacen' }), '/produccion');
    assert.equal(V.entradaDe('administrador', { PLANTA_VISTA_UNICA: 'todos' }), '/produccion');
    for (const rol of ['diseñador', 'compras', 'encargado', 'ventas', 'operador']) {
        assert.equal(V.entradaDe(rol, { PLANTA_VISTA_UNICA: '1' }), null, rol);
    }
});

test('resumen de compras: solo sus números (solicitudes, borradores y cambios por autorizar) y solo sus fuentes', async () => {
    const { fuentes, llamadas } = fuentesDePrueba();
    await armar({ env: { PLANTA_VISTA_UNICA: '1' }, fuentes });
    const r = await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/resumen`, sesion('compras'));
    assert.equal(r.status, 200);
    const d = r.json.data;
    assert.equal(d.perfil, 'compras');
    assert.equal(d.incompleto, false);
    assert.deepEqual(d.cifras.map((c) => [c.id, c.valor]), [['solicitudes_compra', 4], ['ordenes_borrador', 2], ['cambios_pendientes', 9]]);
    assert.equal(d.cifras.find((c) => c.id === 'cambios_pendientes').texto, 'Cambios por autorizar');
    assert.deepEqual(d.avisos, [], 'los avisos del seguimiento son solo de administración');
    assert.deepEqual(llamadas.map((l) => l[0]).sort(), ['cambios', 'compras']);
    assert.ok(llamadas.every((l) => l[1] === 'compras'), 'cada fuente recibe la sesión de quien pide');
});

test('resumen de almacén: tickets, pedidos de encargados, recepción, producción y sus cambios (en espera y rechazados)', async () => {
    await armar({ env: { PLANTA_VISTA_UNICA: '1' } });
    const d = (await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/resumen`, sesion('almacen'))).json.data;
    assert.deepEqual(Object.fromEntries(d.cifras.map((c) => [c.id, c.valor])), {
        ordenes_por_recibir: 5, tickets_por_surtir: 6, pedidos_encargados: 1, cambios_pendientes: 2, cambios_rechazados: 1,
        obras_urgentes: 2, obras_en_produccion: 8
    }, 'cambios_rechazados sale de los rechazos recientes (1), no de los 40 de toda la historia');
    const cambios = d.cifras.find((c) => c.id === 'cambios_pendientes');
    assert.equal(cambios.texto, 'Tus cambios en espera de autorización');
    assert.equal(cambios.etiqueta, 'cambios en espera');
    assert.equal(cambios.tono, null);
    const rechazados = d.cifras.find((c) => c.id === 'cambios_rechazados');
    assert.equal(rechazados.texto, 'Tus cambios rechazados en los últimos 7 días (revisa el motivo y vuelve a pedirlos)');
    assert.equal(rechazados.corto, 'rechazados en los últimos 7 días');
    assert.equal(rechazados.tono, 'aviso', 'un rechazo reciente es pendiente, no urgencia: no va antes que las obras urgentes');
    assert.ok(!d.cifras.some((c) => c.id === 'stock_bajo'), 'stock bajo es solo de administración, como su pantalla');
});

// ---------- «Tus cambios rechazados» (revisión: no debe quedarse fijo para siempre) ----------

test('PLANTA_VISTA_UNICA_RECHAZOS_DIAS: 7 por omisión, 0 quita el número, lo inválido regresa a 7', () => {
    assert.equal(V.diasRechazos({}), 7);
    assert.equal(V.diasRechazos({ PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '  ' }), 7);
    assert.equal(V.diasRechazos({ PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '0' }), 0);
    assert.equal(V.diasRechazos({ PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '14' }), 14);
    for (const v of ['-3', '1.5', 'siete', 'NaN']) assert.equal(V.diasRechazos({ PLANTA_VISTA_UNICA_RECHAZOS_DIAS: v }), 7, v);
    assert.ok(V.cifrasDelRol('almacen', {}).some((c) => c.id === 'cambios_rechazados'));
    assert.ok(!V.cifrasDelRol('almacen', { PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '0' }).some((c) => c.id === 'cambios_rechazados'));
    assert.equal(V.cifrasDelRol('almacen', { PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '1' }).find((c) => c.id === 'cambios_rechazados').corto,
        'rechazados en el último día');
});

test('con PLANTA_VISTA_UNICA_RECHAZOS_DIAS=0 el número no sale ni se consulta; la fuente recibe env y ahora', async () => {
    const ahora = new Date('2026-12-03T12:00:00Z');
    const vistos = [];
    const fuentes = { ...fuentesDePrueba().fuentes, rechazosRecientes: async (u, op) => { vistos.push(op); return 2; } };
    const apagado = await V.armarResumen({ usuario: { id: 7, rol: 'almacen' }, fuentes, env: { PLANTA_VISTA_UNICA: '1', PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '0' }, ahora });
    assert.ok(!apagado.cifras.some((c) => c.id === 'cambios_rechazados'));
    assert.deepEqual(vistos, [], 'sin número no se cuenta nada');
    const env = { PLANTA_VISTA_UNICA: '1', PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '3' };
    const d = await V.armarResumen({ usuario: { id: 7, rol: 'almacen' }, fuentes, env, ahora });
    assert.equal(d.cifras.find((c) => c.id === 'cambios_rechazados').valor, 2);
    assert.equal(vistos.length, 1);
    assert.equal(vistos[0].env, env);
    assert.equal(vistos[0].ahora, ahora);
});

test('rechazos recientes con el modelo real: solo los míos, rechazados dentro de la ventana; los viejos ya no cuentan', async () => {
    const { Op } = await import('sequelize');
    const Modelo = (await import('../src/models/SolicitudCambio.js')).default;
    const ahora = new Date('2026-12-03T12:00:00Z');
    const haceDias = (d) => new Date(ahora.getTime() - d * 24 * 60 * 60 * 1000);
    // El escenario de la revisión: tres rechazos de hace meses, más otros casos que no deben contar
    const filas = [
        { solicitante_id: 7, estado: 'rechazada', fecha_resolucion: haceDias(95) },
        { solicitante_id: 7, estado: 'rechazada', fecha_resolucion: haceDias(120) },
        { solicitante_id: 7, estado: 'rechazada', fecha_resolucion: haceDias(150) },
        { solicitante_id: 7, estado: 'rechazada', fecha_resolucion: null },
        { solicitante_id: 8, estado: 'rechazada', fecha_resolucion: haceDias(1) },
        { solicitante_id: 7, estado: 'pendiente', fecha_resolucion: null },
        { solicitante_id: 7, estado: 'aprobada', fecha_resolucion: haceDias(1) }
    ];
    const original = Modelo.count;
    const consultas = [];
    Modelo.count = async ({ where }) => {
        consultas.push(where);
        const desde = where.fecha_resolucion[Op.gte];
        return filas.filter((f) => f.solicitante_id === where.solicitante_id && f.estado === where.estado
            && f.fecha_resolucion != null && f.fecha_resolucion >= desde).length;
    };
    try {
        const contar = (env) => V.fuentesPorOmision.rechazosRecientes({ id: 7, rol: 'almacen' }, { env, ahora });
        assert.equal(await contar({}), 0, 'los rechazos de hace meses ya no se quedan para siempre');
        assert.equal(consultas[0].fecha_resolucion[Op.gte].toISOString(), haceDias(7).toISOString());

        filas.push({ solicitante_id: 7, estado: 'rechazada', fecha_resolucion: haceDias(2) });
        assert.equal(await contar({}), 1, 'un rechazo de hace 2 días sí cuenta');
        assert.equal(await contar({ PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '1' }), 0, 'con 1 día, el de hace 2 ya no');
        assert.equal(await contar({ PLANTA_VISTA_UNICA_RECHAZOS_DIAS: '100' }), 2);

        // De punta a punta: el número de Inicio sale 0 con los rechazos viejos, así que no entra a «Lo que te espera»
        filas.pop();
        const d = await V.armarResumen({
            usuario: { id: 7, rol: 'almacen' }, env: { PLANTA_VISTA_UNICA: '1' }, ahora,
            fuentes: { ...fuentesDePrueba().fuentes, rechazosRecientes: V.fuentesPorOmision.rechazosRecientes }
        });
        assert.equal(d.cifras.find((c) => c.id === 'cambios_rechazados').valor, 0);
    } finally {
        Modelo.count = original;
    }
    assert.throws(() => V.filtroRechazosRecientes({ rol: 'almacen' }, 7, ahora), /sin usuario/);
    await assert.rejects(V.fuentesPorOmision.rechazosRecientes({ rol: 'almacen' }, { env: {}, ahora }), /sin usuario/);
});

test('resumen de administración: todo, con los avisos del seguimiento del Taller', async () => {
    await armar({ env: { PLANTA_VISTA_UNICA: '1' } });
    const d = (await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/resumen`, sesion('administrador'))).json.data;
    const ids = d.cifras.map((c) => c.id);
    assert.deepEqual(ids, V.CIFRAS.filter((c) => c.roles.includes('administrador')).map((c) => c.id));
    assert.equal(d.cifras.find((c) => c.id === 'stock_bajo').valor, 12);
    assert.equal(d.cifras.find((c) => c.id === 'celdas_calendario').valor, 4);
    assert.equal(d.cifras.find((c) => c.id === 'tickets_sin_drive').ruta, null, 'no hay pantalla: va a avisos');
    assert.deepEqual(d.avisos, ['La lista de celdas del calendario no es de hoy']);
});

test('roles sin números (encargado, ventas, operador): resumen vacío, sin llamar a ninguna fuente', async () => {
    const { fuentes, llamadas } = fuentesDePrueba();
    await armar({ env: { PLANTA_VISTA_UNICA: '1' }, fuentes });
    for (const rol of ['encargado', 'ventas', 'operador']) {
        const d = (await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/resumen`, sesion(rol))).json.data;
        assert.deepEqual(d.cifras, [], rol);
        assert.equal(d.incompleto, false);
    }
    assert.deepEqual(llamadas, []);
});

test('una fuente que falla deja sus números vacíos (null) e «incompleto»; lo demás sale', async () => {
    const { fuentes } = fuentesDePrueba({ compras: async () => { throw new Error('sin base'); } });
    await armar({ env: { PLANTA_VISTA_UNICA: '1' }, fuentes });
    const r = await s.pedir('GET', `${PREFIJO_VISTA_UNICA}/resumen`, sesion('compras'));
    assert.equal(r.status, 200);
    const d = r.json.data;
    assert.equal(d.incompleto, true);
    assert.deepEqual(d.cifras.map((c) => [c.id, c.valor]), [['solicitudes_compra', null], ['ordenes_borrador', null], ['cambios_pendientes', 9]]);
});

test('números raros de una fuente (texto, vacío) salen como null, no como 0', async () => {
    const d = await V.armarResumen({
        usuario: { rol: 'compras' }, env: { PLANTA_VISTA_UNICA: '1' },
        fuentes: { compras: async () => ({ resumen: { solicitudesPendientes: '3', ordenesBorrador: 'muchas' } }), cambios: async () => ({}) }
    });
    assert.deepEqual(d.cifras.map((c) => [c.id, c.valor]), [['solicitudes_compra', 3], ['ordenes_borrador', null], ['cambios_pendientes', null]]);
});

// ---------- Adaptador de controladores ----------

test('deControlador: entrega el data de un controlador de siempre, con la sesión de quien pide', async () => {
    const controlador = async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.status(200).json({ success: true, data: { pendientes: req.usuario.rol === 'compras' ? 1 : 5 } });
    };
    assert.deepEqual(await V.deControlador(controlador, { rol: 'compras' }), { pendientes: 1 });
    assert.deepEqual(await V.deControlador(controlador, { rol: 'administrador' }), { pendientes: 5 });
});

test('deControlador: un error del controlador (500, success:false, excepción o sin respuesta) se rechaza', async () => {
    await assert.rejects(V.deControlador(async (req, res) => res.status(500).json({ success: false, message: 'Error' })), /Error/);
    await assert.rejects(V.deControlador(async (req, res) => res.json({ success: false, message: 'No' })), /No/);
    await assert.rejects(V.deControlador(async () => { throw new Error('explotó'); }), /explotó/);
    await assert.rejects(V.deControlador(async () => {}), /no respondió/);
});

test('deControlador con el contador real de pedidos de encargados: mismo número que la ruta de siempre', async () => {
    const Modelo = (await import('../src/models/SolicitudAlmacen.js')).default;
    const { contarPedidosEncargados } = await import('../src/controllers/pedidosEncargados.controller.js');
    const original = Modelo.count;
    Modelo.count = async ({ where }) => (where.estado === 'pendiente' ? 3 : 0);
    try {
        assert.deepEqual(await V.deControlador(contarPedidosEncargados, { rol: 'almacen' }), { pendientes: 3 });
    } finally {
        Modelo.count = original;
    }
});

// ---------- Que no se desfase del menú ----------

test('cada número solo lo ven los roles que ven su pantalla en el menú de siempre (Sidebar.jsx)', () => {
    const fuente = fs.readFileSync(path.join(AQUI, '../../frontend/src/components/layout/Sidebar.jsx'), 'utf8');
    const menu = new Map();
    for (const m of fuente.matchAll(/\{ path: '([^']+)'[^\n]*?roles: \[([^\]]*)\]/g)) {
        menu.set(m[1], m[2].split(',').map((r) => r.trim().replace(/'/g, '')).filter(Boolean));
    }
    assert.ok(menu.size > 20, 'se leyó el menú');
    for (const c of V.CIFRAS) {
        assert.ok(c.roles.length > 0, c.id);
        if (!c.ruta) { assert.deepEqual(c.roles, ['administrador'], `${c.id}: sin pantalla, solo administración`); continue; }
        const roles = menu.get(c.ruta);
        assert.ok(roles, `${c.id}: ${c.ruta} está en el menú`);
        for (const r of c.roles) assert.ok(roles.includes(r), `${c.id}: el rol ${r} no ve ${c.ruta} en el menú`);
    }
});

test('el catálogo trae texto, corto y fuente conocida para cada rol', () => {
    for (const rol of V.ROLES_PLANTA) {
        for (const c of V.cifrasDelRol(rol)) {
            assert.equal(typeof c.texto, 'string', `${rol}/${c.id}`);
            assert.equal(typeof c.corto, 'string', `${rol}/${c.id}`);
            assert.equal(typeof c.etiqueta, 'string', `${rol}/${c.id}`);
            assert.ok(c.tono === null || ['mal', 'aviso'].includes(c.tono), `${rol}/${c.id}`);
            assert.ok(c.fuente in V.fuentesPorOmision, `${rol}/${c.id}: fuente ${c.fuente}`);
        }
    }
    assert.equal(new Set(V.CIFRAS.map((c) => c.id)).size, V.CIFRAS.length, 'ids sin repetir');
});

test('las fuentes de siempre existen: cada controlador exporta lo que Inicio llama', async () => {
    const pares = [
        ['../src/controllers/ordenesCompra.controller.js', 'obtenerEstadisticas'],
        ['../src/controllers/reportes.controller.js', 'stockBajoPorAlmacen'],
        ['../src/controllers/pedidos.controller.js', 'listarPedidosPendientes'],
        ['../src/controllers/pedidosEncargados.controller.js', 'contarPedidosEncargados'],
        ['../src/controllers/solicitudesCambio.controller.js', 'contarPendientes'],
        ['../src/controllers/produccion.controller.js', 'obtenerEstadisticas'],
        ['../src/services/seguimientoPlanta.service.js', 'pendientesDePlanta'],
        ['../src/models/index.js', 'OrdenCompra'],
        ['../src/models/index.js', 'SolicitudCambio']
    ];
    for (const [archivo, nombre] of pares) {
        const m = await import(archivo);
        assert.equal(typeof m[nombre], 'function', `${archivo} › ${nombre}`);
    }
});
