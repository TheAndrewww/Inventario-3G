// 11-dic-2026 · R2-17: se prueban las rutas y las escrituras sin base, red ni sesiones reales.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';

process.env.NODE_ENV = 'production';
const { Articulo, Camioneta, Configuracion, DetalleMovimiento, Movimiento, Notificacion, OrdenCompra, SolicitudCambio, Ubicacion, Usuario, sequelize } =
    await import('../src/models/index.js');
const { aplicarCambioSolicitud } = await import('../src/controllers/solicitudesCambio.controller.js');
const salidas = (await import('../src/routes/salidasSinTicket.routes.js')).default;
const movimientos = (await import('../src/routes/movimientos.routes.js')).default;
const descuentos = (await import('../src/routes/descontarAlmacen.routes.js')).default;
const solicitudes = (await import('../src/routes/solicitudesCambio.routes.js')).default;
// 12-dic-2026 · Se comprueban el candado de artículos y la respuesta de las salidas cerradas.
const articulos = (await import('../src/routes/articulos.routes.js')).default;
const { CLAVE_EDICION_ALMACEN } = await import('../src/controllers/configuracion.controller.js');
const { BANDERA_SALIDA_SIN_TICKET, MENSAJE_SALIDA_CERRADA, decidirSalida, salidaSinTicketActiva } = await import('../src/utils/salidaSinTicket.js');

const RAIZ = '/api/salidas-sin-ticket';
const cuerpo = () => ({
    modo: 'destino',
    destino_tipo: 'area',
    destino_area: 'manufactura',
    articulos: [{ articulo_id: 701, cantidad: 2 }, { articulo_id: 702, cantidad: 1.25 }],
    observaciones: 'Material de prueba'
});
const persona = (rol) => ({ id: rol === 'administrador' ? 901 : 902, nombre: 'Usuario de prueba', rol });

// 11-dic-2026 · Se despacha el router de Express sin abrir un puerto o un socket.
function pedir(peticion, usuario) {
    const router = express.Router();
    router.use(RAIZ, salidas);
    router.use('/api/movimientos', movimientos);
    router.use('/api/descontar-almacen', descuentos);
    router.use('/api/solicitudes-cambio', solicitudes);
    // 12-dic-2026 · La edición se prueba por su ruta habitual.
    router.use('/api/articulos', articulos);
    return new Promise((resolve, reject) => {
        const req = { headers: {}, usuario, ...peticion };
        const res = {
            // 12-dic-2026 · Express comparte los datos de respuesta al delegar el retiro.
            locals: {},
            codigo: 200,
            status(codigo) { this.codigo = codigo; return this; },
            json(data) { resolve({ codigo: this.codigo, data }); return this; }
        };
        router.handle(req, res, (error) => reject(error || new Error('La ruta no respondió')));
    });
}

function sesionFalsa(t, router, path, metodo) {
    const ruta = router.stack.find((capa) => capa.route?.path === path && capa.route.methods[metodo]);
    t.mock.method(ruta.route.stack[0], 'handle', (_req, _res, next) => next());
}

function bandera(t, activa) {
    const anterior = process.env[BANDERA_SALIDA_SIN_TICKET];
    if (activa) process.env[BANDERA_SALIDA_SIN_TICKET] = '1';
    else delete process.env[BANDERA_SALIDA_SIN_TICKET];
    t.after(() => {
        if (anterior === undefined) delete process.env[BANDERA_SALIDA_SIN_TICKET];
        else process.env[BANDERA_SALIDA_SIN_TICKET] = anterior;
    });
}

// 11-dic-2026 · Las lecturas y escrituras registran la transacción que recibieron.
function modelosFalsos(t) {
    const escrituras = { solicitudes: [], movimientos: [], detalles: [], stock: [], avisos: [] };
    const lecturas = [];
    let commits = 0;
    let rollbacks = 0;
    const transaction = {
        LOCK: { UPDATE: 'UPDATE' },
        commit: async () => { commits++; },
        rollback: async () => { rollbacks++; }
    };
    const inventario = new Map([
        [701, { id: 701, nombre: 'Pieza de prueba A', stock_actual: '5.00', costo_unitario: '3.50', activo: true, unidad: 'piezas' }],
        [702, { id: 702, nombre: 'Pieza de prueba B', stock_actual: '2.50', costo_unitario: '1.20', activo: true, unidad: 'metros' }]
    ]);
    const iniciar = t.mock.method(sequelize, 'transaction', async (aplicar) => {
        if (!aplicar) return transaction;
        try {
            const resultado = await aplicar(transaction);
            await transaction.commit();
            return resultado;
        } catch (error) {
            await transaction.rollback();
            throw error;
        }
    });
    t.mock.method(Articulo, 'findByPk', async (id, opciones) => {
        lecturas.push({ id, opciones });
        const articulo = inventario.get(Number(id));
        if (!articulo) return null;
        return {
            ...articulo,
            // 12-dic-2026 · La edición vuelve a cargar el artículo después de guardar.
            reload: async () => {},
            update: async (cambios, opciones) => {
                escrituras.stock.push({ id, cambios, opciones });
                Object.assign(articulo, cambios);
            }
        };
    });
    // 12-dic-2026 · La clasificación lee la ubicación de los artículos del inventario simulado.
    t.mock.method(Articulo, 'findAll', async ({ where }) => where.id.map((id) => inventario.get(id)).filter(Boolean));
    t.mock.method(Camioneta, 'findByPk', async () => ({ nombre: 'Camioneta de prueba' }));
    t.mock.method(SolicitudCambio, 'create', async (datos, opciones) => {
        const solicitud = { id: 801, ...datos };
        escrituras.solicitudes.push({ datos: solicitud, opciones });
        return solicitud;
    });
    t.mock.method(Movimiento, 'create', async (datos, opciones) => {
        escrituras.movimientos.push({ datos, opciones });
        return { id: 601, ticket_id: datos.ticket_id, update: async (cambios) => Object.assign(datos, cambios) };
    });
    t.mock.method(DetalleMovimiento, 'create', async (datos, opciones) => { escrituras.detalles.push({ datos, opciones }); });
    t.mock.method(Usuario, 'findAll', async () => [{ id: 901 }]);
    t.mock.method(Notificacion, 'create', async (datos) => { escrituras.avisos.push(datos); });
    return { escrituras, lecturas, inventario, transaction, iniciar, resoluciones: () => ({ commits, rollbacks }) };
}

test('apagada, todo el prefijo responde 404 antes de pedir sesión', async (t) => {
    bandera(t, false);
    assert.equal(salidaSinTicketActiva({}), false);
    for (const [method, url] of [['GET', RAIZ + '/estado'], ['POST', RAIZ], ['PATCH', RAIZ + '/otra']]) {
        assert.deepEqual(await pedir({ method, url }), { codigo: 404, data: { success: false, message: 'No existe' } });
    }
});

test('la decisión y el estado distinguen a Dirección, Almacén y otros roles', async (t) => {
    bandera(t, true);
    assert.equal(decidirSalida(persona('administrador')), 'aplicar');
    assert.equal(decidirSalida(persona('almacen')), 'pedir_autorizacion');
    for (const rol of ['compras', 'encargado', 'ventas', 'diseñador']) {
        assert.equal(decidirSalida(persona(rol)), 'prohibido');
    }
    assert.equal((await pedir({ method: 'GET', url: RAIZ + '/estado' })).codigo, 401);
    sesionFalsa(t, salidas, '/estado', 'get');
    sesionFalsa(t, salidas, '/', 'post');
    for (const rol of ['administrador', 'almacen', 'compras']) {
        const { data } = await pedir({ method: 'GET', url: RAIZ + '/estado' }, persona(rol));
        assert.deepEqual(data, { activo: true, puedeAutorizar: rol === 'administrador' });
    }
    assert.equal((await pedir({ method: 'POST', url: RAIZ, body: cuerpo() }, persona('compras'))).codigo, 403);
});

test('apagada, el movimiento rápido de Almacén y el descuento con otro rol conservan el registro directo', async (t) => {
    bandera(t, false);
    const { escrituras, inventario } = modelosFalsos(t);
    sesionFalsa(t, movimientos, '/rapido', 'post');
    sesionFalsa(t, descuentos, '/descontar', 'post');
    const salida = await pedir({
        method: 'POST', url: '/api/movimientos/rapido', body: { ...cuerpo(), operacion: 'salida' }
    }, persona('almacen'));
    const descuento = await pedir({
        method: 'POST', url: '/api/descontar-almacen/descontar', body: { articulo_id: 701, cantidad: 1 }
    }, persona('ventas'));
    assert.equal(salida.codigo, 201);
    assert.equal(descuento.codigo, 200);
    assert.deepEqual(escrituras.movimientos.map(({ datos }) => [datos.tipo, datos.estado, datos.supervisor_id]), [
        ['retiro', 'completado', undefined], ['retiro', 'completado', undefined]
    ]);
    assert.equal(inventario.get(701).stock_actual, 2);
});

test('encendida, se cierran las salidas anteriores y el regreso se registra directo', async (t) => {
    bandera(t, true);
    const { escrituras, inventario, iniciar } = modelosFalsos(t);
    sesionFalsa(t, movimientos, '/rapido', 'post');
    sesionFalsa(t, descuentos, '/descontar', 'post');
    const rapido = { method: 'POST', url: '/api/movimientos/rapido' };
    const descuento = { method: 'POST', url: '/api/descontar-almacen/descontar', body: { articulo_id: 701, cantidad: 1 } };
    for (const rol of ['almacen', 'compras', 'encargado', 'ventas', 'diseñador']) {
        const respuesta = await pedir({ ...rapido, body: { operacion: 'salida' } }, persona(rol));
        assert.equal(respuesta.codigo, 409);
        assert.match(respuesta.data.message, /ahora pasan por “Salida sin ticket”/);
        assert.equal((await pedir(descuento, persona(rol))).codigo, 403);
    }
    assert.equal(iniciar.mock.callCount(), 0);
    assert.equal((await pedir({ ...rapido, body: { ...cuerpo(), operacion: 'entrada' } }, persona('almacen'))).codigo, 201);
    assert.equal((await pedir(descuento, persona('administrador'))).codigo, 200);
    assert.equal((await pedir({ ...rapido, body: { ...cuerpo(), operacion: 'salida' } }, persona('administrador'))).codigo, 201);
    assert.deepEqual(escrituras.movimientos.map(({ datos }) => datos.tipo), ['devolucion', 'retiro', 'retiro']);
    assert.equal(inventario.get(701).stock_actual, 4);
});

// 12-dic-2026 · Almacén usa el mismo retiro, detalle y descuento con la bandera en ambos estados.
test('Almacén saca una membrana a una camioneta por el movimiento rápido con la bandera apagada o encendida', async (t) => {
    bandera(t, false);
    const { escrituras, inventario, transaction, resoluciones } = modelosFalsos(t);
    const membrana = inventario.get(702);
    // 12-dic-2026 · La ubicación de Membranas manda aunque su referencia diga otra cosa.
    membrana.ubicacion = { almacen: 'Membranas', almacen_ref: { nombre: 'Otro almacén de prueba' } };
    sesionFalsa(t, movimientos, '/rapido', 'post');
    const peticion = { method: 'POST', url: '/api/movimientos/rapido', body: {
        operacion: 'salida', destino_tipo: 'camioneta', camioneta_id: 501,
        articulos: [{ articulo_id: 702, cantidad: 1.25 }]
    } };

    for (const activa of [false, true]) {
        if (activa) process.env[BANDERA_SALIDA_SIN_TICKET] = '1';
        membrana.stock_actual = '2.50';
        const respuesta = await pedir(peticion, persona('almacen'));
        assert.equal(respuesta.codigo, 201);
        assert.equal(membrana.stock_actual, 1.25);
        assert.deepEqual(respuesta.data.data.movimiento, {
            id: 601, ticket_id: escrituras.movimientos.at(-1).datos.ticket_id,
            tipo: 'retiro', destino: 'Camioneta de prueba', articulos: 1
        });
    }
    assert.deepEqual(escrituras.movimientos.map(({ datos, opciones }) => [
        datos.tipo, datos.estado, datos.usuario_id, datos.supervisor_id, datos.camioneta_id, datos.total_piezas, opciones.transaction
    ]), Array(2).fill(['retiro', 'completado', 902, undefined, 501, 1, transaction]));
    assert.deepEqual(escrituras.detalles.map(({ datos }) => [datos.articulo_id, datos.cantidad]), [[702, 1.25], [702, 1.25]]);
    assert.deepEqual(resoluciones(), { commits: 2, rollbacks: 0 });
    assert.equal(escrituras.solicitudes.length, 0);
    assert.equal(escrituras.avisos.length, 0);
});

// 12-dic-2026 · Compras y Encargado no registran un retiro, aunque todo sea de Membranas.
test('encendida, el retiro rápido de solo membranas se cierra para Compras y Encargado', async (t) => {
    bandera(t, true);
    const { escrituras, inventario, resoluciones } = modelosFalsos(t);
    inventario.get(702).ubicacion = { almacen: 'Membranas' };
    sesionFalsa(t, movimientos, '/rapido', 'post');
    const peticion = { method: 'POST', url: '/api/movimientos/rapido', body: {
        ...cuerpo(), operacion: 'salida', articulos: [{ articulo_id: 702, cantidad: 1 }]
    } };
    for (const rol of ['compras', 'encargado']) {
        assert.deepEqual(await pedir(peticion, persona(rol)), {
            codigo: 409, data: { success: false, message: MENSAJE_SALIDA_CERRADA }
        });
    }
    assert.deepEqual(resoluciones(), { commits: 0, rollbacks: 2 });
    assert.equal(escrituras.movimientos.length, 0);
    assert.equal(escrituras.stock.length, 0);
    assert.equal(inventario.get(702).stock_actual, '2.50');
});

// 12-dic-2026 · Una salida mezclada se rechaza completa en ambas rutas, incluso para Dirección.
test('el movimiento rápido bloquea los artículos normales de Almacén y ambas rutas rechazan una mezcla', async (t) => {
    bandera(t, true);
    const { escrituras, inventario } = modelosFalsos(t);
    inventario.get(701).ubicacion = { almacen: 'Otro almacén de prueba', almacen_ref: { nombre: 'Membranas' } };
    inventario.get(702).ubicacion = { almacen: 'Membranas' };
    sesionFalsa(t, movimientos, '/rapido', 'post');
    sesionFalsa(t, salidas, '/', 'post');
    const body = { ...cuerpo(), operacion: 'salida' };
    const rapido = { method: 'POST', url: '/api/movimientos/rapido' };
    const normal = await pedir({ ...rapido, body: { ...body, articulos: body.articulos.slice(0, 1) } }, persona('almacen'));
    assert.equal(normal.codigo, 409);
    assert.match(normal.data.message, /ahora pasan por “Salida sin ticket”/);
    for (const peticion of [rapido, { ...rapido, url: RAIZ }]) {
        for (const rol of ['almacen', 'administrador']) {
            const mezcla = await pedir({ ...peticion, body }, persona(rol));
            assert.equal(mezcla.codigo, 409);
            assert.match(mezcla.data.message, /membranas en una salida separada/);
        }
    }
    assert.deepEqual(Object.values(escrituras).map((lista) => lista.length), [0, 0, 0, 0, 0]);
    assert.deepEqual([...inventario.values()].map((a) => a.stock_actual), ['5.00', '2.50']);
});

// 12-dic-2026 · El candado solo restringe la existencia y ubicación de Almacén con la edición cerrada.
test('la edición de artículos respeta la bandera, el permiso de Almacén y a Dirección', async (t) => {
    const cambios = { stock_actual: 4, ubicacion_id: 502 };
    const descripcion = 'Descripción de prueba';
    const casos = [
        { nombre: 'encendida y cerrada: cambia la existencia', body: { stock_actual: 4 }, codigo: 403 },
        { nombre: 'encendida y cerrada: cambia la ubicación', body: { ubicacion_id: 502 }, codigo: 403 },
        { nombre: 'encendida y cerrada: reenvía los valores actuales', body: { stock_actual: 5, ubicacion_id: '501' }, guardado: { descripcion } },
        { nombre: 'encendida y cerrada: solo cambia la descripción', body: {}, guardado: { descripcion } },
        { nombre: 'encendida y abierta', abierta: true, body: cambios, guardado: cambios },
        { nombre: 'apagada y cerrada', activa: false, body: cambios, guardado: cambios },
        { nombre: 'Dirección con edición de Almacén cerrada', rol: 'administrador', body: cambios, guardado: cambios }
    ];
    for (const { nombre, activa = true, abierta = false, rol = 'almacen', body, codigo = 200, guardado } of casos) {
        await t.test(nombre, async (caso) => {
            bandera(caso, activa);
            const { escrituras, inventario } = modelosFalsos(caso);
            const articulo = inventario.get(701);
            articulo.ubicacion_id = 501;
            sesionFalsa(caso, articulos, '/:id', 'put');
            const consultar = caso.mock.method(Configuracion, 'findOne', async ({ where }) => {
                assert.equal(where.clave, CLAVE_EDICION_ALMACEN);
                return { valor: String(abierta) };
            });
            caso.mock.method(Ubicacion, 'findByPk', async (id) => ({ id }));
            const respuesta = await pedir({
                method: 'PUT', url: '/api/articulos/701', body: { descripcion, ...body }
            }, persona(rol));
            assert.equal(respuesta.codigo, codigo);
            assert.equal(consultar.mock.callCount(), activa && rol === 'almacen' && Object.keys(body).length ? 1 : 0);
            if (codigo === 403) {
                assert.deepEqual(respuesta.data, { success: false, message: 'Ese cambio lo autoriza Dirección' });
                assert.equal(escrituras.stock.length, 0);
                assert.equal(articulo.stock_actual, '5.00');
                assert.equal(articulo.ubicacion_id, 501);
            } else {
                assert.equal(escrituras.stock.length, 1);
                assert.deepEqual(escrituras.stock[0].cambios, {
                    descripcion, ...guardado, ...(rol === 'administrador' && { pendiente_revision: false })
                });
            }
        });
    }
});

// 12-dic-2026 · La ruta nueva también registra Membranas como retiro rápido para los dos roles.
test('la salida nueva de membranas con destino descuenta directo sin solicitud', async (t) => {
    bandera(t, true);
    const { escrituras, inventario } = modelosFalsos(t);
    inventario.get(702).ubicacion = { almacen: 'Membranas' };
    sesionFalsa(t, salidas, '/', 'post');
    for (const rol of ['almacen', 'administrador']) {
        const body = { ...cuerpo(), articulos: [{ articulo_id: 702, cantidad: 1 }] };
        const respuesta = await pedir({ method: 'POST', url: RAIZ, body }, persona(rol));
        assert.equal(respuesta.codigo, 201);
        assert.equal(respuesta.data.aplicada, true);
        assert.equal(respuesta.data.data.movimiento_id, 601);
        assert.equal(respuesta.data.data.movimiento.tipo, 'retiro');
        assert.equal(escrituras.movimientos.at(-1).datos.usuario_id, persona(rol).id);
    }
    assert.equal(inventario.get(702).stock_actual, 0.5);
    assert.equal(escrituras.solicitudes.length, 0);
    assert.equal(escrituras.avisos.length, 0);
});

test('Almacén deja una solicitud pendiente aunque esté prendido el ajuste directo', async (t) => {
    bandera(t, true);
    const { escrituras, inventario, iniciar } = modelosFalsos(t);
    const ajuste = t.mock.method(Configuracion, 'findOne', async () => ({ valor: 'true' }));
    sesionFalsa(t, salidas, '/', 'post');
    const peticion = { method: 'POST', url: RAIZ, body: cuerpo() };
    const { codigo, data } = await pedir(peticion, persona('almacen'));
    assert.equal(codigo, 201);
    assert.equal(data.aplicada, false);
    assert.equal(data.message, 'Enviada a Dirección para autorizar');
    assert.equal(ajuste.mock.callCount(), 0);
    assert.equal(iniciar.mock.callCount(), 0);
    assert.equal(escrituras.movimientos.length, 0);
    assert.equal(escrituras.detalles.length, 0);
    assert.equal(escrituras.stock.length, 0);
    assert.equal(inventario.get(701).stock_actual, '5.00');
    assert.equal(escrituras.solicitudes.length, 1);
    assert.deepEqual(escrituras.solicitudes[0].datos, {
        id: 801, tipo: 'salida_stock', articulo_id: null, solicitante_id: 902, estado: 'pendiente',
        payload: { origen: 'salida_sin_ticket', ...cuerpo(), camioneta_id: null },
        snapshot: {
            destino: 'Manufactura',
            articulos: [
                { articulo_id: 701, nombre: 'Pieza de prueba A', stock_actual: '5.00', unidad: 'piezas' },
                { articulo_id: 702, nombre: 'Pieza de prueba B', stock_actual: '2.50', unidad: 'metros' }
            ]
        },
        observaciones: 'Material de prueba'
    });
    assert.deepEqual(escrituras.avisos.map((a) => [a.usuario_id, a.url]), [[901, '/solicitudes-cambio']]);
});

test('si un artículo no alcanza o está inactivo, Almacén recibe 400 y no se guarda nada', async (t) => {
    bandera(t, true);
    const { escrituras, inventario } = modelosFalsos(t);
    sesionFalsa(t, salidas, '/', 'post');
    const body = cuerpo();
    body.articulos.push({ articulo_id: 702, cantidad: 2 });
    const peticion = { method: 'POST', url: RAIZ, body };
    const respuesta = await pedir(peticion, persona('almacen'));
    assert.equal(respuesta.codigo, 400);
    assert.match(respuesta.data.message, /Pieza de prueba B/);
    inventario.get(701).activo = false;
    const inactivo = await pedir(peticion, persona('almacen'));
    assert.equal(inactivo.codigo, 400);
    assert.match(inactivo.data.message, /Pieza de prueba A.*inactivo/);
    assert.deepEqual(Object.values(escrituras).map((lista) => lista.length), [0, 0, 0, 0, 0]);
});

// 11-dic-2026 · La aprobación usa los datos guardados y vuelve a revisar cada existencia.
const solicitudSalida = (payload = cuerpo()) => ({
    tipo: 'salida_stock', articulo_id: null, solicitante_id: 902, payload: { ...payload, origen: 'salida_sin_ticket' }
});

// 11-dic-2026 · La consulta usa el destino guardado y conserva el texto de las otras solicitudes.
test('Pendientes de Planta muestra Equipo I como destino de la salida sin ticket', async (t) => {
    bandera(t, true);
    const { pendientesPlanta } = await import('../src/routes/sistemas/index.js');
    const { default: SolicitudAlmacen } = await import('../src/models/SolicitudAlmacen.js');
    const salida = {
        ...solicitudSalida({ ...cuerpo(), destino_tipo: 'camioneta', camioneta_id: 7 }),
        id: 810,
        created_at: new Date('2026-12-01T12:00:00Z'),
        snapshot: { destino: 'Equipo I' }
    };
    const otraSalida = { ...salida, id: 811, articulo_id: 701, articulo: { nombre: 'Pieza de prueba A' } };
    t.mock.method(OrdenCompra, 'findAll', async () => []);
    t.mock.method(SolicitudAlmacen, 'findAll', async () => []);
    t.mock.method(SolicitudCambio, 'findAll', async ({ attributes }) => [salida, otraSalida].map((fila) => ({
        ...Object.fromEntries(attributes.map((campo) => [campo, fila[campo]])),
        articulo: fila.articulo
    })));

    const detalles = async () => (await pendientesPlanta({ puesto: 'dir' })).pendientes.map((p) => p.detalle);
    assert.deepEqual(await detalles(), ['Salida sin ticket · 2 artículos · Equipo I', 'Pieza de prueba A']);
    delete process.env[BANDERA_SALIDA_SIN_TICKET];
    assert.deepEqual(await detalles(), ['Artículo', 'Pieza de prueba A']);
});

test('al aprobar la lista se crea un retiro y un detalle por artículo en la misma transacción', async (t) => {
    bandera(t, true);
    const { escrituras, lecturas, inventario, transaction } = modelosFalsos(t);
    const payload = { ...cuerpo(), destino_tipo: 'camioneta', camioneta_id: 501 };
    const resultado = await aplicarCambioSolicitud(solicitudSalida(payload), 901, transaction);
    assert.deepEqual(resultado, { movimiento_id: 601 });
    assert.equal(escrituras.movimientos.length, 1);
    const { datos } = escrituras.movimientos[0];
    assert.deepEqual([datos.tipo, datos.estado, datos.usuario_id, datos.supervisor_id, datos.destino_tipo, datos.camioneta_id, datos.destino_area],
        ['retiro', 'completado', 902, 901, 'camioneta', 501, null]);
    assert.deepEqual(escrituras.detalles.map(({ datos }) => [datos.movimiento_id, datos.articulo_id, datos.cantidad, datos.costo_unitario]),
        [[601, 701, 2, '3.50'], [601, 702, 1.25, '1.20']]);
    assert.deepEqual([...inventario.values()].map((a) => a.stock_actual), [3, 1.25]);
    for (const escritura of [...escrituras.movimientos, ...escrituras.detalles, ...escrituras.stock]) {
        assert.equal(escritura.opciones.transaction, transaction);
    }
    assert.deepEqual(lecturas.map((l) => l.opciones.lock), ['UPDATE', 'UPDATE']);
});

test('aprobar sin existencia hace rollback y devuelve 400 con el nombre', async (t) => {
    bandera(t, true);
    const { escrituras, inventario, transaction, resoluciones } = modelosFalsos(t);
    inventario.get(702).stock_actual = '1.00';
    const solicitud = { ...solicitudSalida(), estado: 'pendiente', snapshot: { articulos: [{ articulo_id: 701 }] } };
    const leer = t.mock.method(SolicitudCambio, 'findByPk', async () => solicitud);
    const registrarError = t.mock.method(console, 'error', () => {});
    sesionFalsa(t, solicitudes, '/:id/aprobar', 'patch');
    const peticion = { method: 'PATCH', url: '/api/solicitudes-cambio/801/aprobar' };
    assert.equal((await pedir(peticion, persona('compras'))).codigo, 403);
    const respuesta = await pedir(peticion, persona('administrador'));
    assert.equal(respuesta.codigo, 400);
    assert.match(respuesta.data.message, /Pieza de prueba B/);
    assert.equal(registrarError.mock.callCount(), 1);
    assert.ok(leer.mock.calls.some(({ arguments: [, opciones] }) => opciones.transaction === transaction && opciones.lock === 'UPDATE'));
    assert.deepEqual(resoluciones(), { commits: 0, rollbacks: 2 });
    assert.deepEqual(Object.values(escrituras).map((lista) => lista.length), [0, 0, 0, 0, 0]);
});

test('apagada, la lista no se aplica y una salida de stock de siempre crea ajuste_salida', async (t) => {
    bandera(t, false);
    const { escrituras, transaction } = modelosFalsos(t);
    await assert.rejects(aplicarCambioSolicitud(solicitudSalida(), 901, transaction),
        { message: 'La salida sin ticket está apagada: recházala o vuelve a encender la bandera' });
    assert.equal(escrituras.movimientos.length, 0);
    const resultado = await aplicarCambioSolicitud({
        tipo: 'salida_stock', articulo_id: 701, solicitante_id: 902, payload: { cantidad: '1.5' }
    }, 901, transaction);
    assert.deepEqual(resultado, { movimiento_id: 601, nuevoStock: 3.5 });
    assert.deepEqual(escrituras.movimientos.map(({ datos }) => [datos.tipo, datos.estado]), [['ajuste_salida', 'completado']]);
});

test('Dirección registra por ubicación sin destino y el modo por destino lo exige', async (t) => {
    bandera(t, true);
    const { escrituras, resoluciones } = modelosFalsos(t);
    sesionFalsa(t, salidas, '/', 'post');
    const body = { articulos: cuerpo().articulos };
    const peticion = { method: 'POST', url: RAIZ };
    const sinDestino = await pedir({ ...peticion, body: { ...body, modo: 'destino' } }, persona('administrador'));
    assert.equal(sinDestino.codigo, 400);
    assert.equal(escrituras.movimientos.length, 0);
    const porUbicacion = await pedir({ ...peticion, body: { ...body, modo: 'ubicacion' } }, persona('administrador'));
    assert.equal(porUbicacion.codigo, 201);
    assert.equal(porUbicacion.data.aplicada, true);
    assert.deepEqual(resoluciones(), { commits: 1, rollbacks: 1 });
    const { datos } = escrituras.movimientos[0];
    assert.deepEqual([datos.destino_tipo, datos.camioneta_id, datos.destino_area], [null, null, null]);
    assert.equal(datos.usuario_id, datos.supervisor_id);
});

// 11-dic-2026 · Resolver una solicitud vuelve a leer el estado con el bloqueo vigente.
test('la aprobación guarda quién autorizó y un segundo intento mantiene el mismo retiro', async (t) => {
    bandera(t, true);
    const { escrituras, transaction, resoluciones } = modelosFalsos(t);
    const guardada = {
        ...solicitudSalida(), id: 801, estado: 'pendiente', snapshot: { articulos: [{ articulo_id: 701 }, { articulo_id: 702 }] },
        update: async (cambios, opciones) => {
            assert.equal(opciones.transaction, transaction);
            Object.assign(guardada, cambios);
        }
    };
    t.mock.method(SolicitudCambio, 'findByPk', async (_id, opciones) =>
        !opciones.lock && opciones.transaction ? { ...guardada, estado: 'pendiente' } : guardada);
    sesionFalsa(t, solicitudes, '/:id/aprobar', 'patch');
    const peticion = { method: 'PATCH', url: '/api/solicitudes-cambio/801/aprobar' };
    assert.equal((await pedir(peticion, persona('administrador'))).codigo, 200);
    assert.equal(guardada.estado, 'aprobada');
    assert.equal(guardada.aprobador_id, 901);
    const segundo = await pedir(peticion, persona('administrador'));
    assert.equal(segundo.codigo, 400);
    assert.match(segundo.data.message, /ya está aprobada/);
    assert.equal(escrituras.movimientos.length, 1);
    assert.deepEqual(resoluciones(), { commits: 1, rollbacks: 1 });
});

// La autorización adicional no concede permisos de administración ni retiro directo.
const delegado = { ...persona('almacen'), id: 903, activo: true };
const pendiente = () => ({
    ...solicitudSalida(), id: 801, estado: 'pendiente', snapshot: { articulos: cuerpo().articulos }
});
function autorizar(t) {
    bandera(t, true);
    const anterior = process.env.TALLER_SALIDA_AUTORIZADOR_ID;
    process.env.TALLER_SALIDA_AUTORIZADOR_ID = String(delegado.id);
    t.after(() => {
        if (anterior === undefined) delete process.env.TALLER_SALIDA_AUTORIZADOR_ID;
        else process.env.TALLER_SALIDA_AUTORIZADOR_ID = anterior;
    });
}
const resolver = (accion, usuario = delegado) => pedir({
    method: 'PATCH', url: '/api/solicitudes-cambio/801/' + accion, body: { motivo: 'Revisar material' }
}, usuario);

test('una cuenta activa y configurada de Almacén aprueba una lista ajena una sola vez', async (t) => {
    autorizar(t);
    const { escrituras, transaction } = modelosFalsos(t);
    const guardada = pendiente();
    guardada.update = async (datos, opciones) => {
        assert.equal(opciones.transaction, transaction);
        Object.assign(guardada, datos);
    };
    t.mock.method(SolicitudCambio, 'findByPk', async () => guardada);
    sesionFalsa(t, solicitudes, '/:id/aprobar', 'patch');
    assert.equal((await resolver('aprobar')).codigo, 200);
    assert.equal(guardada.aprobador_id, delegado.id);
    assert.equal(guardada.estado, 'aprobada');
    assert.equal((await resolver('aprobar')).codigo, 403);
    assert.equal(escrituras.movimientos.length, 1);
    assert.equal(escrituras.movimientos[0].datos.supervisor_id, delegado.id);
});

test('rechaza una salida ajena pendiente con motivo sin mover existencias', async (t) => {
    autorizar(t);
    const { escrituras } = modelosFalsos(t);
    t.mock.method(SolicitudCambio, 'findByPk', async () => pendiente());
    const actualizar = t.mock.method(SolicitudCambio, 'update', async () => [1]);
    sesionFalsa(t, solicitudes, '/:id/rechazar', 'patch');
    assert.equal((await resolver('rechazar')).codigo, 200);
    const [datos, opciones] = actualizar.mock.calls[0].arguments;
    assert.deepEqual(opciones.where, { id: '801', estado: 'pendiente' });
    assert.equal(datos.estado, 'rechazada');
    assert.equal(datos.aprobador_id, delegado.id);
    assert.equal(datos.motivo_rechazo, 'Revisar material');
    assert.equal(escrituras.movimientos.length, 0);
});

for (const accion of ['aprobar', 'rechazar']) {
    test(accion + ' no permite solicitudes propias, otros cambios, cuentas inactivas o configuración inválida', async (t) => {
        autorizar(t);
        const { escrituras } = modelosFalsos(t);
        sesionFalsa(t, solicitudes, '/:id/' + accion, 'patch');
        let fila = pendiente();
        t.mock.method(SolicitudCambio, 'findByPk', async () => fila);
        const actualizar = t.mock.method(SolicitudCambio, 'update', async () => [1]);
        for (const cambios of [
            { solicitante_id: delegado.id }, { solicitante_id: null }, { solicitante_id: String(delegado.id) },
            { articulo_id: 701 }, { tipo: 'entrada_stock' }, { tipo: 'reactivar_articulo' }, { payload: {} },
            { snapshot: null }, { snapshot: { articulos: [] } }, { estado: 'rechazada' }
        ]) {
            fila = { ...pendiente(), ...cambios };
            assert.equal((await resolver(accion)).codigo, 403);
        }
        fila = pendiente();
        for (const cambios of [{ id: 904 }, { activo: false }, { rol: 'compras' }, { rol: 'encargado' }]) {
            assert.equal((await resolver(accion, { ...delegado, ...cambios })).codigo, 403);
        }
        for (const valor of ['', '903x', '9.03e2', '0', '903,904']) {
            process.env.TALLER_SALIDA_AUTORIZADOR_ID = valor;
            assert.equal((await resolver(accion)).codigo, 403);
        }
        process.env.TALLER_SALIDA_AUTORIZADOR_ID = '903';
        delete process.env[BANDERA_SALIDA_SIN_TICKET];
        assert.equal((await resolver(accion)).codigo, 403);
        assert.equal(actualizar.mock.callCount(), 0);
        assert.equal(escrituras.movimientos.length + escrituras.avisos.length, 0);
    });
}

test('el listado y el contador tienen el mismo límite y solo marcan las salidas ajenas', async (t) => {
    autorizar(t);
    const consultas = [];
    for (const ruta of ['/', '/contador']) sesionFalsa(t, solicitudes, ruta, 'get');
    const aSql = (where) => sequelize.dialect.queryGenerator.selectQuery('solicitudes_cambio', { where }, SolicitudCambio);
    t.mock.method(SolicitudCambio, 'findAll', async ({ where }) => {
        consultas.push(aSql(where));
        return [pendiente(), { ...pendiente(), solicitante_id: delegado.id }].map((s) => SolicitudCambio.build(s));
    });
    t.mock.method(SolicitudCambio, 'count', async ({ where }) => { consultas.push(aSql(where)); return 1; });
    const url = '/api/solicitudes-cambio';
    const lista = await pedir({ method: 'GET', url, query: { estado: 'pendiente' } }, delegado);
    assert.equal(lista.codigo, 200);
    assert.deepEqual(lista.data.data.solicitudes.map(s => s.toJSON().puedeResolverSalida), [true, undefined]);
    assert.equal((await pedir({ method: 'GET', url: url + '/contador' }, delegado)).codigo, 200);
    assert.equal(consultas[0], consultas[1]);
    assert.match(consultas[0], /"solicitante_id" = 903 OR/);
    assert.match(consultas[0], /"articulo_id" IS NULL/);
    assert.match(consultas[0], /"payload" @> .*salida_sin_ticket/);
    assert.match(consultas[0], /jsonb_typeof.*#> .*articulos.*0/);
    assert.doesNotMatch(consultas[2], / OR /);
    await pedir({ method: 'GET', url, query: {} }, persona('almacen'));
    assert.doesNotMatch(consultas[3], / OR /);
});

test('la cuenta configurada pide autorización a Dirección y solo recibe avisos de listas ajenas', async (t) => {
    autorizar(t);
    const { escrituras } = modelosFalsos(t);
    sesionFalsa(t, salidas, '/', 'post');
    t.mock.method(Usuario, 'findOne', async ({ where }) => {
        assert.deepEqual(where, { id: 903, activo: true, rol: 'almacen' });
        return delegado;
    });
    for (const u of [delegado, persona('almacen')]) {
        const r = await pedir({ method: 'POST', url: RAIZ, body: cuerpo() }, u);
        assert.equal(r.codigo, 201);
        assert.equal(r.data.aplicada, false);
    }
    assert.deepEqual(escrituras.avisos.map(a => a.usuario_id), [901, 901, 903]);
    assert.equal(escrituras.movimientos.length, 0);
});
