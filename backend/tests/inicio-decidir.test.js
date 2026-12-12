// 12-dic-2026 · Prueba la puerta y el botón de Planta con datos inventados y Express en memoria.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
// 12-dic-2026 · Revisa el orden en el archivo del servidor sin arrancarlo.
import { readFileSync } from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import axios from 'axios';
import express from 'express';
import { Resend } from 'resend';
import { Op } from 'sequelize';

// 12-dic-2026 · Ninguna prueba carga .env ni envía correo, avisos o consultas fuera de los dobles.
process.env.NODE_ENV = 'production';
process.env.DATABASE_URL = 'postgres://prueba:prueba@base-decidir.invalid:9/prueba';
process.env.FRONTEND_URL = 'https://planta.example';
process.env.RESEND_API_KEY = randomUUID();
process.env.WHATSAPP_PUENTE_TOKEN = randomUUID();
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.OC_CANCELACION_PROGRAMADA;

const { sequelize } = await import('../src/config/database.js');
const { AvisoWhatsApp, Notificacion, OrdenCompra, SolicitudCambio, SolicitudCompra, Usuario } = await import('../src/models/index.js');
const { Cuentas3gEntrada } = await import('../src/models/Cuentas3g.js');
const { default: Idempotencia } = await import('../src/models/Idempotencia.js');
const { default: LlaveSistema } = await import('../src/models/LlaveSistema.js');
const { default: SolicitudAlmacen } = await import('../src/models/SolicitudAlmacen.js');
const { crearPuertas } = await import('../src/routes/sistemas/index.js');
const { inicioDecideEncendido, jsonInvalidoDecidirInicio } = await import('../src/routes/sistemas/decidir.js');
const { aprobarOrden, rechazarOrden } = await import('../src/controllers/ordenesCompra.controller.js');
// 12-dic-2026 · Comprueba el mismo cuerpo que usa /salud.
const { cuerpoSalud } = await import('../src/utils/revisarConfig.js');

// 12-dic-2026 · El folio de ejemplo es distinto del id interno para detectar una búsqueda equivocada.
const RUTA = '/api/inicio3g/v1/decidir';
const PENDIENTES = '/api/inicio3g/v1/pendientes?puesto=dir';
const ID = 'planta-oc-000000-0000-00';
const FOLIO = 'OC-000000-0000-00';
const PERSONA = 'p_cuenta_de_prueba';
const MOTIVO = 'Revisar la cantidad del material';
const LLAVE = randomUUID();
const HUELLA = createHash('sha256').update(LLAVE).digest('hex');
const ADMIN = { id: 8, nombre: 'Administración de prueba', activo: true, rol: 'administrador' };
const CUERPO = { id: ID, decision: 'aprobar' };
const SIN_PERMISO = { error: 'Entra una vez a Planta con tu cuenta 3G (o pide que te den Dirección en Planta)' };

let servidor, orden, usuario, entrada, bitacora, idempotencia, notificaciones, solicitudes;
// 12-dic-2026 · Conserva el doble de correo para simular fallos de Resend.
let esperaCorreo, esperaAviso, transaccionActiva, enviarCorreo;
beforeEach(() => {
    Object.assign(process.env, {
        CUENTAS3G_MODO: 'ambos', CUENTAS3G_EMISOR: 'https://cuentas.example',
        CUENTAS3G_CLIENTE_ID: 'planta-prueba', CUENTAS3G_CLIENTE_SECRETO: randomUUID(),
        CUENTAS3G_REGRESO: 'https://planta.example/regreso'
    });
    usuario = { ...ADMIN };
    entrada = { usuario_id: usuario.id };
    orden = {
        id: 41, ticket_id: FOLIO, estado: 'pendiente_aprobacion', total_estimado: 125,
        created_at: new Date('2026-12-10T14:30:00Z'), usuario_creador_id: 51,
        creador: { email: 'creador@example.test' }, detalles: [],
        update: mock.fn(async (datos) => Object.assign(orden, datos))
    };
    bitacora = [];
    idempotencia = new Map();
    notificaciones = [];
    solicitudes = [];
    let recibirCorreo, recibirAviso;
    esperaCorreo = new Promise((resolve) => { recibirCorreo = resolve; });
    esperaAviso = new Promise((resolve) => { recibirAviso = resolve; });
    mock.method(console, 'log', () => {});
    mock.method(axios, 'get', async () => ({ data: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lOMAAAAASUVORK5CYII=', 'base64'
    ) }));
    enviarCorreo = mock.method(Resend.prototype, 'post', async (_ruta, datos) => { recibirCorreo(datos); return { data: {}, error: null }; });
    mock.method(sequelize, 'query', async () => assert.fail('La prueba no debe abrir una conexión a la base'));
    mock.method(sequelize, 'transaction', async (operacion) => {
        const tx = { LOCK: { UPDATE: 'UPDATE' }, commit: async () => {}, rollback: async () => {} };
        if (!operacion) return tx;
        transaccionActiva = tx;
        try { return await operacion(tx); } finally { transaccionActiva = null; }
    });
    mock.method(LlaveSistema, 'findOne', async () => ({ marca: '', update: async () => {} }));
    mock.method(Idempotencia, 'destroy', async () => 0);
    mock.method(Idempotencia, 'findOrCreate', async (opciones) => {
        const { where: { origen, clave, ruta }, defaults, transaction } = opciones;
        assert.equal(origen, 'inicio');
        assert.equal(ruta, `POST ${RUTA}`);
        assert.equal(transaction, transaccionActiva);
        const anterior = idempotencia.get(clave);
        if (anterior) return [anterior, false];
        const registro = { ...defaults, update: async (datos, opciones) => {
            assert.equal(opciones.transaction, transaccionActiva);
            Object.assign(registro, datos);
        } };
        idempotencia.set(clave, registro);
        return [registro, true];
    });
    mock.method(Cuentas3gEntrada, 'findOne', async ({ where, order }) => {
        assert.equal(where.via, 'cuentas3g');
        assert.deepEqual(order, [['created_at', 'DESC'], ['id', 'DESC']]);
        return where.c3g_sub === PERSONA ? entrada : null;
    });
    mock.method(Usuario, 'findByPk', async (id) => id === usuario?.id ? usuario : null);
    mock.method(Usuario, 'findAll', async () => [{ email: 'compras@example.test' }]);
    mock.method(OrdenCompra, 'findAll', async (opciones) => {
        if (!opciones.transaction) return orden.estado === opciones.where.estado ? [orden] : [];
        const [porFolio, porId] = opciones.where[Op.or];
        const folios = porFolio.logic[Op.in];
        return folios.includes(orden.ticket_id.toLowerCase()) || (porId?.ticket_id === orden.ticket_id && porId.id === orden.id) ? [orden] : [];
    });
    mock.method(OrdenCompra, 'findByPk', async (id) => Number(id) === orden.id ? orden : null);
    mock.method(SolicitudCompra, 'update', async (datos, opciones) => { solicitudes.push({ ...datos, opciones }); return [1]; });
    mock.method(SolicitudCambio, 'findAll', async () => [{ id: 61, tipo: 'crear_articulo', created_at: orden.created_at }]);
    mock.method(SolicitudAlmacen, 'findAll', async () => []);
    mock.method(Notificacion, 'create', async (datos) => { notificaciones.push(datos); });
    mock.method(AvisoWhatsApp, 'create', async (datos) => { recibirAviso(datos); });
});

afterEach(() => {
    servidor = null;
    mock.restoreAll();
});

// 12-dic-2026 · Usa peticiones y respuestas de Node sin abrir un puerto ni un socket.
const pedirEnMemoria = (app, method, url, { headers = {}, cuerpo = undefined, jsonCrudo = undefined } = {}) => new Promise((resolve) => {
    const req = new IncomingMessage(new Socket());
    req.method = method;
    req.url = url;
    req.headers = Object.fromEntries(Object.entries(headers).map(([nombre, valor]) => [nombre.toLowerCase(), valor]));
    if (cuerpo !== undefined || jsonCrudo !== undefined) {
        const datos = Buffer.from(jsonCrudo ?? JSON.stringify(cuerpo));
        req.headers['content-type'] = 'application/json';
        req.headers['content-length'] = String(datos.length);
        req.push(datos);
    }
    req.push(null);
    const res = new ServerResponse(req);
    res.end = (datos) => {
        const texto = datos?.toString() || '';
        res.emit('finish');
        resolve({ status: res.statusCode, headers: res.getHeaders(), texto, json: texto ? JSON.parse(texto) : null });
        return res;
    };
    app(req, res);
});

// 12-dic-2026 · Monta las puertas verdaderas y los controladores originales con una sesión de prueba.
const abrir = ({ bandera = undefined, alcances = 'inicio.leer,inicio.decidir', otrosOrigenes = {} } = {}) => {
    const env = {
        LLAVE_ENTRANTE_INICIO_SHA256: HUELLA, ALCANCES_INICIO: alcances, ...otrosOrigenes,
        ...(bandera !== undefined && { TALLER_INICIO_DECIDE: bandera })
    };
    const app = express();
    app.use(express.json());
    if (inicioDecideEncendido(env)) app.use(jsonInvalidoDecidirInicio);
    app.use(crearPuertas({ env, anotar: (fila) => bitacora.push(fila) }));
    app.post('/ordenes/:id/aprobar', (req, res) => { req.usuario = usuario; return aprobarOrden(req, res); });
    app.post('/ordenes/:id/rechazar', (req, res) => { req.usuario = usuario; return rechazarOrden(req, res); });
    servidor = { pedir: (...args) => pedirEnMemoria(app, ...args) };
};
const headers = (extra = {}) => ({ Authorization: `Bearer ${LLAVE}`, 'X-3G-Origen': 'inicio', ...extra });
const post = (cuerpo = CUERPO, extra = {}) => servidor.pedir('POST', RUTA, {
    cuerpo, headers: headers({ 'X-3G-Persona': PERSONA, 'Idempotency-Key': randomUUID(), ...extra })
});

// 12-dic-2026 · Demuestra que la bandera apagada conserva los renglones y el 405 de las escrituras.
test('apagada por omisión o con 0, Inicio sigue de solo lectura; encendida solo anuncia órdenes', async () => {
    let listaAnterior = [];
    for (const bandera of [undefined, '0', '1']) {
        abrir({ bandera });
        const lectura = await servidor.pedir('GET', PENDIENTES, { headers: headers() });
        assert.equal(lectura.status, 200);
        const lista = lectura.json.pendientes;
        assert.equal(lista.find((fila) => fila.tipo === 'orden').id, ID);

        if (bandera !== '1') {
            for (const metodo of ['POST', 'PUT', 'PATCH', 'DELETE']) {
                const r = await servidor.pedir(metodo, RUTA, { headers: headers(), cuerpo: CUERPO });
                assert.equal(r.status, 405);
                assert.equal(r.headers.allow, 'GET');
                assert.equal(r.texto, '{"error":"Solo lectura: por /api/inicio3g nadie escribe."}');
            }
            assert.ok(lista.every((fila) => !Object.hasOwn(fila, 'decide')));
            listaAnterior = lista;
        } else {
            const r = await servidor.pedir('POST', PENDIENTES, { headers: headers(), cuerpo: CUERPO });
            assert.equal(r.status, 405);
            assert.deepEqual(lista, listaAnterior.map((fila) => fila.id === ID
                ? { ...fila, decide: { opciones: ['aprobar', 'devolver'], motivo: ['devolver'] } }
                : fila));
        }
    }
    assert.equal(orden.update.mock.callCount(), 0);
});

// 12-dic-2026 · El permiso de leer nunca basta para tomar una decisión.
test('encendida sin inicio.decidir responde 403 antes de tocar la orden', async () => {
    abrir({ bandera: '1', alcances: 'inicio.leer' });
    const r = await post();
    assert.equal(r.status, 403);
    assert.match(r.json.error, /inicio\.decidir/);
    assert.equal(orden.update.mock.callCount(), 0);
});

// 12-dic-2026 · Un alcance concedido a otro origen no permite decidir desde el Inicio.
test('Operación con inicio.decidir recibe 403 y la orden sigue pendiente', async () => {
    const llaveOperacion = randomUUID();
    abrir({ bandera: '1', otrosOrigenes: {
        LLAVE_ENTRANTE_OPERACION_SHA256: createHash('sha256').update(llaveOperacion).digest('hex'),
        ALCANCES_OPERACION: 'inicio.decidir'
    } });
    const r = await post(CUERPO, { Authorization: `Bearer ${llaveOperacion}`, 'X-3G-Origen': 'operacion' });

    assert.equal(r.status, 403);
    assert.deepEqual(r.json, { error: 'Solo el Inicio 3G puede usar esta puerta.' });
    assert.equal(orden.estado, 'pendiente_aprobacion');
    assert.equal(orden.update.mock.callCount(), 0);
    assert.equal(idempotencia.size, 0);
});

// 12-dic-2026 · El montaje real debe recibir el error del lector antes de las puertas y del manejo general.
test('server.js monta el manejador de JSON inválido en el orden correcto y con la bandera', () => {
    const codigo = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
    const lector = codigo.search(/^app\.use\(express\.json\(\)\);$/m);
    const manejador = codigo.search(/^if \(inicioDecideEncendido\(\)\) app\.use\(jsonInvalidoDecidirInicio\);$/m);
    const puertas = codigo.search(/^app\.use\(crearPuertas\(\)\);$/m);
    const general = codigo.search(/^app\.use\(\(err, req, res, next\) =>/m);

    assert.ok(lector >= 0 && lector < manejador && manejador < puertas && puertas < general);
});

// 12-dic-2026 · Salud detallada muestra el estado efectivo de la bandera en un booleano.
test('TALLER_INICIO_DECIDE aparece en las banderas de /salud', async () => {
    const nombre = 'TALLER_INICIO_DECIDE';
    const anterior = process.env[nombre];
    try {
        for (const valor of [undefined, '0', '1']) {
            if (valor === undefined) delete process.env[nombre];
            else process.env[nombre] = valor;

            const salud = await cuerpoSalud({ detalle: true });
            assert.deepEqual(salud.banderas.filter(bandera => bandera.nombre === nombre), [{ nombre, encendida: valor === '1' }]);
        }
        assert.equal(Object.hasOwn(await cuerpoSalud(), 'banderas'), false);
    } finally {
        if (anterior === undefined) delete process.env[nombre];
        else process.env[nombre] = anterior;
    }
});

// 12-dic-2026 · Las cabeceras y el cuerpo inválidos no guardan decisiones ni consumen claves.
test('sin Idempotency-Key, JSON inválido y devolución sin motivo válido responden 400', async () => {
    abrir({ bandera: '1' });
    assert.equal((await post(CUERPO, { 'Idempotency-Key': '' })).status, 400);
    assert.equal((await post(CUERPO, { 'Idempotency-Key': 'no-es-un-uuid' })).status, 400);
    assert.equal((await post({ id: ID, decision: 'ignorar' })).status, 400);
    const malFormada = await servidor.pedir('POST', RUTA, { headers: headers(), jsonCrudo: '{' });
    assert.equal(malFormada.status, 400);
    assert.deepEqual(malFormada.json, { error: 'Envía la decisión como JSON válido.' });
    for (const motivo of [undefined, '  ', 'no', 'x'.repeat(501), 12]) {
        assert.equal((await post({ id: ID, decision: 'devolver', motivo })).status, 400);
    }
    assert.equal(idempotencia.size, 0);
    assert.equal(orden.update.mock.callCount(), 0);
});

// 12-dic-2026 · Solo la última entrada, si corresponde a un administrador activo, permite escribir.
test('sin entrada, usuario activo administrador o tabla de Cuentas 3G responde el mismo 403', async () => {
    abrir({ bandera: '1' });
    for (const caso of [null, { ...ADMIN, rol: 'compras' }, { ...ADMIN, activo: false }]) {
        usuario = caso;
        const r = await post();
        assert.equal(r.status, 403);
        assert.deepEqual(r.json, SIN_PERMISO);
    }
    usuario = { ...ADMIN };
    entrada = null;
    assert.deepEqual((await post()).json, SIN_PERMISO);
    Cuentas3gEntrada.findOne.mock.mockImplementation(async () => { throw { original: { code: '42P01' } }; });
    const sinTabla = await post();
    assert.equal(sinTabla.status, 403);
    assert.deepEqual(sinTabla.json, SIN_PERMISO);
    process.env.CUENTAS3G_MODO = 'apagado';
    Cuentas3gEntrada.findOne.mock.mockImplementation(async () => assert.fail('Cuentas 3G está apagado'));
    assert.equal((await post()).status, 403);
    assert.equal(idempotencia.size, 0);
});

// 12-dic-2026 · La misma clave devuelve el mismo resultado aunque la orden ya esté aprobada.
test('aprobar actualiza una vez, conserva avisos y repite la respuesta guardada por 24 horas', async () => {
    abrir({ bandera: '1' });
    const clave = randomUUID();
    const r = await post(CUERPO, { 'Idempotency-Key': clave });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, id: ID, decision: 'aprobar', estado: 'enviada', folio: FOLIO, mensaje: `Orden ${FOLIO} aprobada exitosamente` });
    assert.equal(orden.aprobado_por_id, ADMIN.id);
    assert.equal(orden.estado, 'enviada');
    assert.ok(orden.fecha_aprobacion instanceof Date && orden.fecha_envio instanceof Date);
    assert.match(notificaciones[0].mensaje, /Administración de prueba \(desde el Inicio 3G\)/);
    assert.match((await esperaCorreo).html, /Administración de prueba \(desde el Inicio 3G\)/);
    assert.equal((await esperaAviso).tipo, 'orden_aprobada');

    const segunda = await post(CUERPO, { 'Idempotency-Key': clave });
    assert.equal(segunda.status, r.status);
    assert.deepEqual(segunda.json, r.json);
    assert.equal(segunda.headers['idempotent-replayed'], 'true');
    assert.equal(notificaciones.length, 1);
    assert.equal(orden.update.mock.callCount(), 1);
    assert.ok(idempotencia.get(clave).vence.getTime() - Date.now() > 86_390_000);
    assert.equal((await post({ id: ID, decision: 'devolver', motivo: MOTIVO }, { 'Idempotency-Key': clave })).status, 409);
    assert.equal((await servidor.pedir('GET', PENDIENTES, { headers: headers() })).json.pendientes.some((fila) => fila.id === ID), false);

    // 12-dic-2026 · Una clave vencida vuelve a consultar el estado actual de la orden.
    idempotencia.get(clave).vence = new Date(0);
    const vencida = await post(CUERPO, { 'Idempotency-Key': clave });
    assert.equal(vencida.status, 409);
    assert.equal(vencida.json.estado, 'enviada');
    assert.equal(orden.update.mock.callCount(), 1);
});

// 12-dic-2026 · Devolver rechaza, desliga solicitudes y registra solo el resultado de la decisión.
test('devuelve con motivo, firma del Inicio y el contenido de siempre en los avisos', async () => {
    abrir({ bandera: '1' });
    const clave = randomUUID();
    const r = await post({ id: ID, decision: 'devolver', motivo: ` ${MOTIVO} ` }, { 'Idempotency-Key': clave });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, id: ID, decision: 'devolver', estado: 'rechazada', folio: FOLIO, mensaje: `Orden ${FOLIO} rechazada` });
    assert.equal(orden.motivo_rechazo, MOTIVO);
    assert.equal(orden.aprobado_por_id, ADMIN.id);
    assert.equal(solicitudes[0].estado, 'pendiente');
    assert.equal(solicitudes[0].orden_compra_id, null);
    assert.equal(solicitudes[0].opciones.where.orden_compra_id, orden.id);
    assert.equal(notificaciones[0].datos_adicionales.rechazado_por, `${ADMIN.nombre} (desde el Inicio 3G)`);
    assert.ok((await esperaCorreo).html.includes(MOTIVO));
    assert.deepEqual(Object.keys(bitacora[0]).sort(), ['codigo', 'decision', 'hora', 'id', 'ms', 'origen', 'ruta', 'sistema']);
    assert.equal(bitacora[0].id, ID);
    assert.equal(bitacora[0].decision, 'devolver');
    for (const dato of [MOTIVO, PERSONA, ADMIN.nombre, clave, LLAVE]) assert.ok(!JSON.stringify(bitacora).includes(dato));
});

// 12-dic-2026 · Un fallo en cada canal deja una línea con el id interno y un tipo de error seguro.
test('los avisos de aprobación del Inicio registran sus fallos sin copiar datos del error', { timeout: 5000 }, async () => {
    abrir({ bandera: '1' });
    const detalle = `Detalle de prueba: ${ADMIN.nombre}, ${orden.creador.email}, ${MOTIVO}`;
    const mensajes = [];
    const { promise: fallosRegistrados, resolve: terminar } = Promise.withResolvers();
    mock.method(console, 'error', (...argumentos) => {
        mensajes.push(argumentos);
        if (mensajes.length === 3) terminar();
    });
    Notificacion.create.mock.mockImplementation(async () => {
        throw Object.assign(new Error(detalle), { name: ADMIN.nombre, code: orden.creador.email });
    });
    enviarCorreo.mock.mockImplementation(async () => ({ error: { name: 'validation_error', message: detalle } }));
    AvisoWhatsApp.create.mock.mockImplementation(async () => {
        throw Object.assign(new Error(detalle), { code: 'ECONNRESET' });
    });

    const r = await post();
    assert.equal(r.status, 200);
    assert.equal(orden.estado, 'enviada');
    await fallosRegistrados;
    assert.deepEqual(mensajes.sort(), [
        [`[inicio-decidir] orden ${orden.id}: falló WhatsApp (ECONNRESET)`],
        [`[inicio-decidir] orden ${orden.id}: falló el correo (validation_error)`],
        [`[inicio-decidir] orden ${orden.id}: falló la notificación (Error)`]
    ]);
});

// 12-dic-2026 · Al devolver, el correo puede fallar sin una excepción y queda registrado solo desde el Inicio.
test('correo sin destinatario registra el fallo privado y conserva el registro del botón apagado', async () => {
    abrir({ bandera: '1' });
    delete orden.creador.email;
    const registro = mock.method(console, 'error', () => {});
    const respuesta = await post({ id: ID, decision: 'devolver', motivo: MOTIVO });
    assert.equal(respuesta.status, 200);
    assert.deepEqual(registro.mock.calls.map(llamada => llamada.arguments), [
        [`[inicio-decidir] orden ${orden.id}: falló el correo (Error)`]
    ]);

    abrir({ bandera: '0' });
    orden.estado = 'pendiente_aprobacion';
    const boton = await servidor.pedir('POST', `/ordenes/${orden.id}/rechazar`, { cuerpo: { motivo: MOTIVO } });
    assert.equal(boton.status, 200);
    assert.deepEqual(registro.mock.calls.slice(1).map(llamada => llamada.arguments), [
        ['❌ [enviarEmailEstadoOrden] No se pudo enviar email: creador sin email']
    ]);
});

// 12-dic-2026 · Un folio desconocido devuelve 404 y una orden decidida conserva su estado.
test('orden que ya salió de pendientes devuelve 409 con su estado y no se escribe', async () => {
    abrir({ bandera: '1' });
    orden.estado = 'enviada';
    const r = await post();
    assert.equal(r.status, 409);
    assert.equal(r.json.estado, 'enviada');
    assert.match(r.json.error, /enviada/);
    assert.equal((await post({ ...CUERPO, id: 'planta-oc-no-existe' })).status, 404);
    assert.equal(orden.update.mock.callCount(), 0);
});

// 12-dic-2026 · Los controladores anteriores conservan sus cuerpos, códigos y firmas con la bandera apagada.
test('botón de Planta aprueba con el mensaje y cuerpo anteriores', async () => {
    abrir();
    const r = await servidor.pedir('POST', `/ordenes/${orden.id}/aprobar`);
    assert.equal(r.status, 200);
    assert.equal(r.texto, JSON.stringify({ success: true, message: `Orden ${FOLIO} aprobada exitosamente`, data: { orden } }));
    assert.equal(notificaciones[0].datos_adicionales.aprobado_por, ADMIN.nombre);
    assert.ok(!(await esperaCorreo).html.includes('desde el Inicio 3G'));
    await esperaAviso;
    const resuelta = await servidor.pedir('POST', `/ordenes/${orden.id}/aprobar`);
    assert.equal(resuelta.status, 400);
    assert.deepEqual(resuelta.json, { success: false, message: 'No se puede aprobar una orden con estado "enviada". Solo se pueden aprobar órdenes pendientes de aprobación.' });
});

// 12-dic-2026 · Compara también el rechazo anterior y su validación de motivo.
test('botón de Planta rechaza con el mensaje y cuerpo anteriores', async () => {
    abrir();
    const ruta = `/ordenes/${orden.id}/rechazar`;
    const vacia = await servidor.pedir('POST', ruta, { cuerpo: {} });
    assert.equal(vacia.status, 400);
    assert.deepEqual(vacia.json, { success: false, message: 'Se requiere un motivo de rechazo' });
    const r = await servidor.pedir('POST', ruta, { cuerpo: { motivo: MOTIVO } });
    assert.equal(r.status, 200);
    assert.equal(r.texto, JSON.stringify({ success: true, message: `Orden ${FOLIO} rechazada`, data: { orden, solicitudes_revertidas: 1 } }));
    assert.equal(notificaciones[0].datos_adicionales.rechazado_por, ADMIN.nombre);
    assert.ok(!(await esperaCorreo).html.includes('desde el Inicio 3G'));
});
