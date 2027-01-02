/**
 * Archivos viejos de Drive desde la copia (COPIA_DRIVE, 23-dic-2026): el cliente, la decisión entre Drive y la copia, y las
 * lecturas de las pantallas. Sin base, sin Drive y sin Operación: todo en memoria y con datos inventados.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import express from 'express';
import { servir } from './_servidorPrueba.js';
import { crearCopiaDeMentira, falla, ENV_COPIA, INDICE } from './_copiaDeMentira.js';
import { crearB2DeMentira, ENV_B2_DE_MENTIRA } from './_b2DeMentira.js';

process.env.NODE_ENV = 'production'; // Evita que la inicialización de la base cargue un archivo local.
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
process.env.VENTAS_FOLDER_ID = 'raizventasprueba';

const C = await import('../src/services/copiaDrive.service.js');
const P = await import('../src/services/driveProduccion.service.js');
const V = await import('../src/services/driveVentas.service.js');
const { limpiarCache } = await import('../src/services/driveCarpetas.service.js');
const { _ponerDriveParaPrueba, PRODUCCION_FOLDER_ID } = await import('../src/services/googleDrive.service.js');
const { entradasDelZip } = await import('../src/services/descargarProduccion.service.js');
const { listarCarpetaB2, carpetaB2, configB2 } = await import('../src/services/produccionB2.service.js');
const { carpetaDeObra, paginaDeArchivo } = await import('../src/services/carpetaObraOficina.service.js');
const { ProduccionProyecto } = await import('../src/models/index.js');
const produccion = await import('../src/controllers/produccion.controller.js');
const calendario = await import('../src/controllers/calendario.controller.js');
const { cuerpoSalud } = await import('../src/utils/revisarConfig.js');

const CARPETA = 'application/vnd.google-apps.folder';
const OBRA = 'carpetaobra0001';
const PLANO = 'planoprueba0001';
const HOJA = 'hojaprueba00001';
const FOTO = 'fotoprueba00001';
const PEDIDO = 'pedidoprueba001';
const AJENO = 'archivoajeno001';
const SIN_COPIA = 'sincopiaprueba1';
const VENTAS = 'raizventasprueba';
const VENTAS_2027 = 'raizventas2027a';
const MES = 'carpetames00001';
const CLIENTE = 'carpetacliente1';
const ARBOL = {
    [OBRA]: { nombre: 'OBRA DE PRUEBA', esCarpeta: true, padreId: PRODUCCION_FOLDER_ID },
    [PLANO]: { nombre: 'Membrana', padreId: OBRA, vista: true },
    [HOJA]: { nombre: 'Lista de cortes', padreId: OBRA, mime: 'application/vnd.google-apps.spreadsheet', extension: 'xlsx',
        mimeCopia: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    [FOTO]: { nombre: 'Frente.heic', padreId: OBRA, mimeCopia: 'image/heic', extension: 'heic', vista: true },
    [PEDIDO]: { nombre: 'PEDIDO 12.pdf', padreId: OBRA },
    [AJENO]: { nombre: 'Ajeno.pdf', padreId: 'otracarpeta0001' },
    [SIN_COPIA]: { nombre: 'Pesado.pdf', padreId: OBRA, disponible: false },
    [VENTAS]: { nombre: 'VENTAS', esCarpeta: true },
    [MES]: { nombre: 'MARZO', esCarpeta: true, padreId: VENTAS },
    [CLIENTE]: { nombre: 'CLIENTE INVENTADO', esCarpeta: true, padreId: MES },
    disenocliente01: { nombre: 'Diseño.pdf', padreId: CLIENTE }
};
const consulta = (id, soloCarpetas = false) => ({
    q: `'${id}' in parents and trashed = false ${soloCarpetas ? `and mimeType = '${CARPETA}'` : ''}`, orderBy: 'folder,name', pageSize: 500
});
const DATOS = 'id, name, mimeType, parents, trashed';

const conCodigo = (codigo, mas = {}) => Object.assign(new Error(`Drive de prueba: ${codigo}`), { status: codigo, response: { status: codigo, data: {} }, ...mas });
const FALLAS = {
    'sin red': () => Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }),
    'sin respuesta': () => Object.assign(new Error('sin respuesta'), { code: 'ETIMEDOUT' }),
    'sin permiso (invalid_grant con 400)': () => Object.assign(new Error('invalid_grant'), { response: { status: 400, data: { error: 'invalid_grant' } } }),
    ...Object.fromEntries([401, 403, 408, 429, 500, 503].map((n) => [n, () => conCodigo(n)]))
};

/** Drive de mentira: `alPedir` contesta o lanza; anota lo que se le pidió. */
const crearDrive = (alPedir) => {
    const pedidos = [];
    const contestar = (tipo) => async (params, opciones) => {
        pedidos.push({ tipo, params, opciones });
        return alPedir(tipo, params, opciones);
    };
    return { pedidos, files: { list: contestar('list'), get: contestar('get') } };
};
const driveCaido = (error = conCodigo(500)) => crearDrive(() => { throw error; });
const driveColgado = () => crearDrive(() => new Promise(() => {}));

let copia;
let registros;
const originales = [[globalThis, 'fetch'], [console, 'log'], [console, 'warn'], [console, 'error'],
    [ProduccionProyecto, 'findByPk'], [ProduccionProyecto, 'findAll']].map(([o, k]) => [o, k, o[k]]);
// 2-ene-2027 · Cada prueba empieza sin los avisos ni el corte de Drive.
const VARIABLES = ['COPIA_DRIVE', 'TALLER_AVISOS_SIN_DRIVE', 'TALLER_DRIVE_NO_ENTRA', ...Object.keys(ENV_COPIA), ...Object.keys(ENV_B2_DE_MENTIRA), 'TALLER_2027_SIN_DRIVE', 'TALLER_ARCHIVOS_VENTAS',
    'TALLER_VENTAS_POR_ANIO'];
const poner = (modo) => Object.assign(process.env, ENV_COPIA, { COPIA_DRIVE: modo });

beforeEach(() => {
    for (const v of VARIABLES) delete process.env[v];
    copia = crearCopiaDeMentira(structuredClone(ARBOL));
    globalThis.fetch = copia.pedir;
    registros = [];
    for (const m of ['log', 'warn', 'error']) console[m] = (...x) => registros.push(x.map((y) => y?.stack ?? String(y)).join(' '));
    limpiarCache();
    V.limpiarCacheVentas();
    C._reiniciarCopiaDrive();
    _ponerDriveParaPrueba(null);
});
afterEach(() => {
    for (const [o, k, v] of originales) o[k] = v;
    for (const v of VARIABLES) delete process.env[v];
    _ponerDriveParaPrueba(null);
    // Ni la llave ni la dirección de Operación salen en los registros; los de la copia tampoco llevan ids ni nombres.
    assert.ok(!registros.some((r) => r.includes(ENV_COPIA.LLAVE_HACIA_OPERACION) || r.includes('operacion.ejemplo')));
    const propios = registros.filter((r) => r.startsWith('[Copia de Drive]')).join('\n');
    assert.ok(![...Object.keys(ARBOL), 'OBRA DE PRUEBA', 'CLIENTE INVENTADO', 'Membrana'].some((x) => propios.includes(x)), propios);
});

test('la bandera: apagada, respaldo, solo y mal escrita', () => {
    for (const v of [undefined, '', '  ', '0', 'no', 'OFF', 'Apagada']) {
        assert.equal(C.modoCopiaDrive({ COPIA_DRIVE: v }), '', String(v));
        assert.equal(C.copiaDriveMalEscrita({ COPIA_DRIVE: v }), false, String(v));
    }
    assert.equal(C.modoCopiaDrive({ COPIA_DRIVE: ' Respaldo ' }), 'respaldo');
    assert.equal(C.modoCopiaDrive({ COPIA_DRIVE: 'SOLO' }), 'solo');
    for (const v of ['1', 'si', 'primero']) {
        assert.equal(C.modoCopiaDrive({ COPIA_DRIVE: v }), '');
        assert.equal(C.copiaDriveMalEscrita({ COPIA_DRIVE: v }), true);
    }
});

test('apagada (o mal escrita): el mismo cliente, las mismas respuestas y ni una petición a la copia', async () => {
    for (const valor of [undefined, '', 'no', 'primero', '1']) {
        if (valor === undefined) delete process.env.COPIA_DRIVE; else poner(valor);
        const cliente = {};
        const promesa = Promise.resolve(cliente);
        assert.equal(C.driveParaMostrar(() => promesa), promesa, 'lo mismo que da obtener(), sin envolver');
        const error = conCodigo(500);
        assert.throws(() => C.driveParaMostrar(() => { throw error; }), (e) => e === error);

        limpiarCache();
        const drive = crearDrive((tipo, p) => (tipo === 'list'
            ? { data: { files: [{ id: PLANO, name: 'Membrana.pdf', mimeType: 'application/pdf' }] } }
            : (p.alt === 'media' ? { data: 'flujo' } : { data: { id: PLANO, name: 'Membrana.pdf', mimeType: 'application/pdf', parents: [PRODUCCION_FOLDER_ID] } })));
        _ponerDriveParaPrueba(drive);
        assert.deepEqual(Object.keys(await P.listarArchivosProduccion(OBRA)), ['archivos', 'ocultos']);
        assert.deepEqual(await P.obtenerArchivoProduccion(PLANO), { nombre: 'Membrana.pdf', mimeType: 'application/pdf', stream: 'flujo' });
        assert.equal(drive.pedidos[0].opciones, undefined, 'sin opciones de más');
        // Como hoy: cualquier error al revisar un archivo se recuerda como «no permitido»
        limpiarCache();
        _ponerDriveParaPrueba(driveCaido());
        assert.equal(await P.obtenerArchivoProduccion(PLANO), null);
        _ponerDriveParaPrueba(drive);
        assert.equal(await P.obtenerArchivoProduccion(PLANO), null);
    }
    assert.equal(copia.pedidos.length, 0);
});

test('respaldo con Drive sano: lo que contesta se respeta (datos, vacío, 404, papelera, 400, prohibido) y la copia no se toca', async () => {
    poner('respaldo');
    const leer = (alPedir) => C.driveParaMostrar(async () => crearDrive(alPedir));
    const datos = { data: { files: [{ id: PLANO, name: 'De Drive.pdf' }] } };
    const d = leer(() => datos);
    assert.equal(await d.files.list(consulta(OBRA)), datos);
    assert.deepEqual([d.copiaDel, d.errorDeDrive], [null, null]);
    const vacia = { data: { files: [] } };
    assert.equal(await leer(() => vacia).files.list(consulta(OBRA, true)), vacia);
    const enPapelera = { data: { id: PLANO, trashed: true } };
    assert.equal(await leer(() => enPapelera).files.get({ fileId: PLANO, fields: DATOS }), enPapelera);
    for (const error of [conCodigo(404), conCodigo(400), conCodigo(403, { errors: [{ reason: 'cannotDownloadFile' }] })]) {
        for (const pedir of [(x) => x.files.list(consulta(OBRA)), (x) => x.files.get({ fileId: PLANO, fields: DATOS }), (x) => x.files.get({ fileId: PLANO, alt: 'media' })]) {
            await assert.rejects(pedir(leer(() => { throw error; })), (e) => e === error);
        }
    }
    assert.equal(copia.pedidos.length, 0, 'cero peticiones a la copia');
});

test('respaldo: una descarga que Drive prohíbe se respeta también cuando el archivo se pide en flujo', async () => {
    // 23-dic-2026 · Al pedir en flujo, Google no arma `errors`: el motivo solo viene dentro del mensaje.
    poner('respaldo');
    const cuerpo = (motivo) => JSON.stringify({ error: { code: 403, message: 'No se puede.', errors: [{ domain: 'global', reason: motivo }] } }, null, 2);
    const enFlujo = (motivo) => Object.assign(new Error(cuerpo(motivo)), { status: 403, code: 403, response: { status: 403, data: undefined } });
    const prohibida = enFlujo('cannotDownloadFile');
    const pedir = (error) => C.driveParaMostrar(async () => crearDrive(() => { throw error; })).files.get({ fileId: PLANO, alt: 'media' }, { responseType: 'stream' });
    await assert.rejects(pedir(prohibida), (e) => e === prohibida);
    assert.equal(copia.pedidos.length, 0, 'cero peticiones a la copia');
    assert.equal(C.esFallaDeDrive(enFlujo('fileNotDownloadable')), true, 'un documento de Google sí se busca en la copia');
});

test('respaldo con Drive sano: las listas y los datos van con reloj y sin reintentos', async () => {
    poner('respaldo');
    const drive = crearDrive(() => ({ data: { files: [] } }));
    await C.driveParaMostrar(async () => drive).files.list(consulta(OBRA));
    assert.equal(drive.pedidos[0].opciones.retry, false);
    assert.ok(drive.pedidos[0].opciones.signal instanceof AbortSignal);
});

test('respaldo: una falla de un instante al listar (429 o 5xx) se intenta otra vez, dentro del mismo límite, antes de ir a la copia', async () => {
    poner('respaldo');
    C._reiniciarCopiaDrive({ otraVez: 5, drive: 60 });
    const datos = { data: { files: [] } };
    const enOrden = (...respuestas) => crearDrive(() => { const r = respuestas.shift(); if (r instanceof Error) throw r; return r; });
    for (const n of [429, 500, 503]) {
        const drive = enOrden(conCodigo(n), datos);
        assert.equal(await C.driveParaMostrar(async () => drive).files.list(consulta(OBRA)), datos, String(n));
        assert.equal(drive.pedidos.length, 2);
    }
    assert.equal(copia.pedidos.length, 0, 'la copia no se toca');
    // Otra falla, o la de un archivo, no se repite; y si vuelve a fallar, la copia
    for (const [error, pedir, veces] of [
        [conCodigo(403), (d) => d.files.list(consulta(OBRA)), 1],
        [conCodigo(500), (d) => d.files.get({ fileId: PLANO, fields: DATOS }), 1],
        [conCodigo(500), (d) => d.files.list(consulta(OBRA)), 2]
    ]) {
        const drive = driveCaido(error);
        assert.equal((await pedir(C.driveParaMostrar(async () => drive))).data.deCopia, true);
        assert.equal(drive.pedidos.length, veces);
    }
    // El segundo intento no alarga la espera
    let veces = 0;
    const despuesCuelga = crearDrive(() => { if (++veces === 1) throw conCodigo(500); return new Promise(() => {}); });
    const inicio = Date.now();
    assert.equal((await C.driveParaMostrar(async () => despuesCuelga).files.list(consulta(OBRA))).data.deCopia, true);
    assert.ok(veces === 2 && Date.now() - inicio < 110, `${Date.now() - inicio} ms`);
});

test('respaldo cuando Drive falla: contesta la copia con la forma de Drive', async () => {
    poner('respaldo');
    const obtener = { 'sin credenciales': async () => { throw new Error('No hay credenciales de Google'); } };
    for (const [nombre, crear] of Object.entries(FALLAS)) obtener[nombre] = async () => driveCaido(crear());
    for (const [nombre, f] of Object.entries(obtener)) {
        C._reiniciarCopiaDrive({ otraVez: 0 });
        const d = C.driveParaMostrar(f);
        const { data } = await d.files.list(consulta(OBRA));
        assert.deepEqual(data.files.map((x) => x.name), ['Frente.heic', 'Lista de cortes.xlsx', 'Membrana.pdf', 'PEDIDO 12.pdf', 'Pesado.pdf'], nombre);
        assert.deepEqual([data.deCopia, data.indice, d.copiaDel], [true, INDICE, INDICE], nombre);
        assert.ok(d.errorDeDrive instanceof Error, nombre);
        const uno = (await d.files.get({ fileId: HOJA, fields: DATOS })).data;
        assert.deepEqual([uno.name, uno.mimeType, uno.trashed, uno.thumbnailLink, uno.parents, uno.deCopia],
            ['Lista de cortes.xlsx', ARBOL[HOJA].mimeCopia, false, null, [OBRA], true], nombre);
        assert.deepEqual(uno.capabilities, { canDownload: true, canListChildren: false });
    }
    const p = copia.pedidos[0];
    assert.equal(p.origen, ENV_COPIA.OPERACION_URL);
    assert.deepEqual([p.opciones.redirect, p.opciones.headers['X-3G-Origen'], p.opciones.headers.Authorization],
        ['error', 'planta', `Bearer ${ENV_COPIA.LLAVE_HACIA_OPERACION}`]);
});

test('respaldo: si Drive falla y la copia no lo tiene o también falla, sale el error original de Drive', async () => {
    const casos = {
        'no está': () => null,
        'sin copia': () => falla(409, 'sin-copia'),
        'puerta apagada': () => falla(404),
        'sin permiso': () => falla(403),
        'almacén caído': () => falla(502, 'almacen'),
        'sin lista': () => falla(503, 'no-lista'),
        'sin red': () => { throw new Error('fetch failed'); },
        'respuesta rara': () => Response.json({ hola: 1 })
    };
    for (const [nombre, responder] of Object.entries(casos)) {
        poner('respaldo');
        C._reiniciarCopiaDrive({ otraVez: 0 });
        copia.responder = responder;
        const error = conCodigo(500);
        const d = C.driveParaMostrar(async () => driveCaido(error));
        await assert.rejects(d.files.list(consulta('noestaenlacopia')), (e) => e === error, nombre);
        await assert.rejects(d.files.get({ fileId: 'noestaenlacopia', fields: DATOS }), (e) => e === error, nombre);
        await assert.rejects(d.files.get({ fileId: 'noestaenlacopia', alt: 'media' }), (e) => e === error, nombre);
        assert.equal(d.errorDeDrive, null, nombre);
    }
    // Sin las variables de la conexión
    C._reiniciarCopiaDrive({ otraVez: 0 });
    delete process.env.OPERACION_URL;
    const error = conCodigo(500);
    copia.pedidos.length = 0;
    await assert.rejects(C.driveParaMostrar(async () => driveCaido(error)).files.list(consulta(OBRA)), (e) => e === error);
    assert.equal(copia.pedidos.length, 0);
});

test('solo: nunca se pregunta a Drive; «no está» es un 404 y una falla de la copia es pasajera', async () => {
    poner('solo');
    const nunca = () => { throw new Error('no debía preguntarle a Drive'); };
    const d = C.driveParaMostrar(nunca);
    assert.equal((await d.files.list(consulta(OBRA))).data.files.length, 5);
    assert.equal((await d.files.get({ fileId: PLANO, fields: DATOS })).data.name, 'Membrana.pdf');
    assert.equal(await text((await d.files.get({ fileId: PLANO, alt: 'media' }, { responseType: 'stream' })).data), `original:${PLANO}`);
    const es404 = (e) => e.code === 404 && !e.temporal;
    await assert.rejects(d.files.list(consulta('noestaenlacopia')), es404);
    await assert.rejects(d.files.get({ fileId: 'noestaenlacopia', fields: DATOS }), es404);
    await assert.rejects(d.files.get({ fileId: 'corto', fields: DATOS }), es404);
    await assert.rejects(d.files.get({ fileId: SIN_COPIA, alt: 'media' }), es404);
    // La carpeta de año llega como `parcial` y se usa igual
    delete copia.arbol[OBRA];
    assert.equal((await C.driveParaMostrar(nunca).files.list(consulta(OBRA))).data.files.length, 5);
    // Una consulta que la copia no entiende tampoco va a Drive
    await assert.rejects(d.files.list({ q: "name contains 'x'" }), (e) => e.temporal === true);

    for (const responder of [() => falla(502, 'almacen'), () => falla(404), () => falla(401), () => { throw new Error('fetch failed'); }]) {
        C._reiniciarCopiaDrive();
        copia.responder = responder;
        for (const pedir of [(x) => x.files.list(consulta(OBRA)), (x) => x.files.get({ fileId: PLANO, fields: DATOS })]) {
            await assert.rejects(pedir(C.driveParaMostrar(nunca)), (e) => e.temporal === true && e.code === 503);
        }
    }
});

test('respaldo: una consulta que no arman las pantallas va a Drive tal cual', async () => {
    poner('respaldo');
    const error = conCodigo(500);
    const drive = driveCaido(error);
    const d = C.driveParaMostrar(async () => drive);
    await assert.rejects(d.files.list({ q: "name contains 'x'" }), (e) => e === error);
    await assert.rejects(d.files.get({ fileId: PLANO, fields: 'owners' }), (e) => e === error);
    assert.equal(drive.pedidos[0].opciones, undefined);
    assert.equal(copia.pedidos.length, 0);
});

test('pausas: Drive descansa 30 s por falta de red o permiso, no por una espera agotada; la copia, 15 s', async (t) => {
    poner('respaldo');
    let ahora = Date.now();
    t.mock.method(Date, 'now', () => ahora);
    const sinRed = driveCaido(FALLAS['sin red']());
    const leer = (drive) => C.driveParaMostrar(async () => drive).files.list(consulta(OBRA));
    await leer(sinRed);
    await leer(sinRed);
    assert.equal(sinRed.pedidos.length, 1, 'en pausa no se le pregunta');
    // En pausa, lo que la copia no tiene sí se le pregunta a Drive
    await assert.rejects(C.driveParaMostrar(async () => sinRed).files.list(consulta('noestaenlacopia')));
    assert.equal(sinRed.pedidos.length, 2);
    ahora += 30001;
    await leer(sinRed);
    assert.equal(sinRed.pedidos.length, 3);

    // Una espera agotada: la otra pantalla sí le pregunta a Drive
    C._reiniciarCopiaDrive({ drive: 20 });
    const lento = crearDrive(() => new Promise(() => {}));
    await leer(lento);
    await leer(lento);
    assert.equal(lento.pedidos.length, 2);
    assert.ok(lento.pedidos[0].opciones.signal.aborted, 'la petición lenta se corta');
    // También si lo lento es conseguir el cliente. En la misma lectura no se le vuelve a esperar; en otra, sí (esa promesa no
    // se recuerda)
    let veces = 0;
    const abrir = () => C.driveParaMostrar(() => { veces++; return new Promise(() => {}); });
    const d = abrir();
    assert.equal((await d.files.list(consulta(OBRA))).data.files.length, 5);
    await assert.rejects(d.files.list(consulta('noestaenlacopia')), /no contestó a tiempo/);
    assert.equal(veces, 1);
    await abrir().files.list(consulta(OBRA));
    assert.equal(veces, 2);

    // La copia: tras una falla, 15 s sin preguntarle
    C._reiniciarCopiaDrive({ otraVez: 0 });
    copia.pedidos.length = 0;
    copia.responder = () => falla(502, 'almacen');
    const error = conCodigo(500);
    const caido = driveCaido(error);
    for (let i = 0; i < 3; i++) await assert.rejects(leer(caido), (e) => e === error);
    assert.equal(copia.pedidos.length, 1);
    ahora += 15001;
    copia.responder = () => null;
    assert.equal((await leer(caido)).data.files.length, 5);
});

test('pausa de la copia: lo que dijo la puerta, con tope de 15 s; quien puede esperar sabe cuánto pidió', async (t) => {
    poner('solo');
    let ahora = Date.now();
    t.mock.method(Date, 'now', () => ahora);
    const leer = () => C.driveParaMostrar(() => { throw new Error('no'); }).files.list(consulta(OBRA));
    for (const [estado, espera, pausa, pedido] of [[429, '8', 8, 8], [429, '40', 15, 40], [429, null, 15, 15], [502, null, 15, 15]]) {
        const caso = `${estado} ${espera}`;
        C._reiniciarCopiaDrive();
        assert.equal(C.esperaDeCopia(), 0);
        copia.pedidos.length = 0;
        copia.responder = () => falla(estado, null, espera ? { 'Retry-After': espera } : {});
        await assert.rejects(leer(), (e) => e.temporal === true);
        assert.equal(C.esperaDeCopia(), pedido * 1000, caso);
        copia.responder = () => null;
        ahora += pausa * 1000 - 1;
        await assert.rejects(leer(), (e) => e.motivo === 'en pausa', caso);
        assert.equal(copia.pedidos.length, 1, caso);
        ahora += 1;
        assert.equal((await leer()).data.files.length, 5, caso);
        ahora -= pausa * 1000;
        process.env.COPIA_DRIVE = '';
        assert.equal(C.esperaDeCopia(), 0, 'apagada nunca se espera');
        process.env.COPIA_DRIVE = 'solo';
    }
});

test('una lista que se queda a medio cuerpo termina a su tiempo, aunque el corte no llegue a la lectura', async () => {
    poner('solo');
    C._reiniciarCopiaDrive({ lista: 40 });
    copia.responder = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"indice":')) }), { headers: { 'Content-Type': 'application/json' } });
    await assert.rejects(C.hijosDeCopia([OBRA]), (e) => e.temporal === true);
});

test('dos pausas: si no se pueden abrir archivos (almacén u ocupado), las listas siguen; un 429 o una falla de red detiene todo', async () => {
    poner('solo');
    const listar = () => C.driveParaMostrar(() => { throw new Error('no'); }).files.list(consulta(OBRA));
    for (const [caso, responder, siguenLasListas, motivo] of [
        ['almacén', () => falla(502, 'almacen'), true, 'en pausa'],
        ['ocupado', () => falla(503, 'ocupado', { 'Retry-After': '8' }), true, 'ocupado'],
        ['429', () => falla(429, null, { 'Retry-After': '8' }), false, 'en pausa'],
        ['sin red', () => { throw new Error('fetch failed'); }, false, 'en pausa']
    ]) {
        C._reiniciarCopiaDrive();
        copia.responder = responder;
        await assert.rejects(C.abrirDeCopia(PLANO), (e) => e.temporal === true);
        copia.responder = () => null;
        copia.pedidos.length = 0;
        await assert.rejects(C.abrirDeCopia(PLANO), (e) => e.motivo === motivo, caso);
        assert.ok(C.esperaDeCopia() > 7000, caso);
        if (siguenLasListas) assert.equal((await listar()).data.files.length, 5, caso);
        else await assert.rejects(listar(), (e) => e.motivo === 'en pausa', caso);
        assert.equal(copia.pedidos.length, siguenLasListas ? 1 : 0, caso);
    }
});

test('un archivo de Drive que contesta tarde se suelta', async () => {
    poner('respaldo');
    C._reiniciarCopiaDrive({ drive: 10 });
    let soltado = 0;
    const tarde = crearDrive(async () => { await new Promise((r) => setTimeout(r, 40)); return { data: { destroy: () => { soltado++; } } }; });
    const r = await C.driveParaMostrar(async () => tarde).files.get({ fileId: PLANO, alt: 'media' });
    assert.equal(r.deCopia, true);
    r.data.destroy();
    await new Promise((x) => setTimeout(x, 60));
    assert.equal(soltado, 1);
});

test('reintento: uno solo, si la copia pide esperar 5 s o menos', async () => {
    poner('solo');
    C._reiniciarCopiaDrive({ reintento: 1000 });
    const d = () => C.driveParaMostrar(() => { throw new Error('no'); }).files.list(consulta(OBRA));
    copia.responder = () => (copia.pedidos.length === 1 ? falla(503, 'ocupado', { 'Retry-After': '0' }) : null);
    assert.equal((await d()).data.files.length, 5);
    assert.equal(copia.pedidos.length, 2);
    for (const [espera, veces] of [['0', 2], ['60', 1], [null, 1]]) {
        C._reiniciarCopiaDrive({ reintento: 1000 });
        copia.pedidos.length = 0;
        copia.responder = () => falla(429, null, espera === null ? {} : { 'Retry-After': espera });
        await assert.rejects(d(), (e) => e.temporal === true);
        assert.equal(copia.pedidos.length, veces, String(espera));
    }
});

test('carpetas: tres niveles en una sola petición, 30 s en memoria y con 413 un solo nivel', async (t) => {
    poner('solo');
    let ahora = Date.now();
    t.mock.method(Date, 'now', () => ahora);
    const abrir = () => C.driveParaMostrar(() => { throw new Error('no'); });
    const bajar = async (d) => {
        assert.deepEqual((await d.files.list(consulta(VENTAS, true))).data.files.map((x) => x.name), ['MARZO']);
        assert.deepEqual((await d.files.list(consulta(MES, true))).data.files.map((x) => x.id), [CLIENTE]);
        assert.deepEqual((await d.files.list(consulta(CLIENTE, true))).data.files, []);
    };
    await bajar(abrir());
    await bajar(abrir());
    assert.deepEqual(copia.pedidos.map((p) => p.cuerpo), [{ carpetas: [VENTAS], niveles: 3, soloCarpetas: true }]);
    ahora += C.MS_MEMORIA_COPIA + 1;
    copia.pedidos.length = 0;
    copia.responder = (_, p) => (p.cuerpo.niveles > 1 ? falla(413, 'demasiado') : null);
    await abrir().files.list(consulta(VENTAS, true));
    assert.deepEqual(copia.pedidos.map((p) => p.cuerpo.niveles), [3, 1]);
});

test('abrir un archivo: seis a la vez, el lugar se suelta al cerrar y el que se queda sin turno lo dice', async () => {
    poner('solo');
    C._reiniciarCopiaDrive({ cola: 40 });
    const abiertos = await Promise.all([1, 2, 3, 4, 5, 6].map(() => C.abrirDeCopia(PLANO)));
    await assert.rejects(C.abrirDeCopia(PLANO), (e) => e.temporal === true && e.motivo === 'ocupado');
    assert.equal(copia.de('archivo').length, 6);
    const septimo = C.abrirDeCopia(PLANO);
    abiertos[0].stream.destroy();
    assert.equal(await text((await septimo).stream), `original:${PLANO}`);
    for (const a of abiertos) a.stream.destroy();
    // Un archivo que no se pudo abrir también suelta su lugar
    for (let i = 0; i < 5; i++) await assert.rejects(C.abrirDeCopia(SIN_COPIA), (e) => e.code === 404);
    const { stream } = await C.abrirDeCopia(PLANO, { rango: 'bytes=0-3' });
    assert.equal(copia.pedidos.at(-1).opciones.headers.Range, 'bytes=0-3');
    stream.destroy();
});

test('abrir un archivo: el ZIP ocupa tres lugares como mucho; los demás quedan para las pantallas', async () => {
    poner('solo');
    C._reiniciarCopiaDrive({ cola: 40 });
    const abrir = (delZip) => C.abrirDeCopia(PLANO, { delZip });
    const delZip = await Promise.all([abrir(true), abrir(true), abrir(true)]);
    await assert.rejects(abrir(true), (e) => e.motivo === 'ocupado');
    const pantallas = await Promise.all([abrir(false), abrir(false), abrir(false)]);
    await assert.rejects(abrir(false), (e) => e.motivo === 'ocupado');
    // Se suelta uno de una pantalla: pasa la pantalla que esperaba, aunque el ZIP se haya formado antes
    const otroDelZip = abrir(true).then((a) => a, (e) => e);
    const otraPantalla = abrir(false);
    pantallas[0].stream.destroy();
    const suyo = await otraPantalla;
    assert.equal((await otroDelZip).motivo, 'ocupado');
    // Se suelta uno del ZIP: ahora sí
    const siguiente = abrir(true);
    delZip[0].stream.destroy();
    for (const a of [...delZip, ...pantallas, suyo, await siguiente]) a.stream.destroy();
});

test('abrir un archivo: si deja de llegar, se corta y se suelta', async () => {
    poner('solo');
    C._reiniciarCopiaDrive({ sinDatos: 30 });
    copia.responder = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('ini')) }), { headers: { 'Content-Type': 'application/pdf' } });
    const { stream } = await C.abrirDeCopia(PLANO);
    await assert.rejects(text(stream), (e) => e.temporal === true);
});

// ---------- Los lectores ----------

test('producción en solo: la lista dice de cuándo es la copia, oculta lo de siempre y se recuerda 30 s', async (t) => {
    poner('solo');
    let ahora = Date.now();
    t.mock.method(Date, 'now', () => ahora);
    const r = await P.listarArchivosProduccion(OBRA);
    assert.deepEqual(r.archivos.map((a) => a.nombre), ['Frente.heic', 'Membrana.pdf', 'Pesado.pdf', 'Lista de cortes.xlsx']);
    assert.deepEqual([r.ocultos, r.copiaDel], [1, INDICE]);
    await P.listarArchivosProduccion(OBRA);
    assert.equal(copia.pedidos.length, 1);
    ahora += C.MS_MEMORIA_COPIA + 1;
    await P.listarArchivosProduccion(OBRA);
    assert.equal(copia.pedidos.length, 2);
});

test('abrir en solo: nombre y tipo de la copia; fuera de la raíz o excluido no se abre; una falla pasajera no se recuerda', async () => {
    poner('solo');
    const hoja = await P.obtenerArchivoProduccion(HOJA);
    assert.deepEqual([hoja.nombre, hoja.mimeType, hoja.deCopia], ['Lista de cortes.xlsx', ARBOL[HOJA].mimeCopia, true]);
    assert.equal(await text(hoja.stream), `original:${HOJA}`);
    assert.deepEqual(copia.pedidos.map((p) => p.operacion), ['metadatos', 'archivo'], 'de quién cuelga ya vino con el archivo');

    for (const id of [PEDIDO, AJENO, 'noestaenlacopia']) assert.equal(await P.obtenerArchivoProduccion(id), null, id);
    assert.equal(copia.de('archivo').length, 1, 'ni un archivo prohibido se pidió');

    // Falla al revisar el archivo y falla al subir por sus padres: se dice, no se guarda «no permitido»
    copia.responder = (op) => (op === 'metadatos' ? falla(502, 'almacen') : null);
    await assert.rejects(P.obtenerArchivoProduccion(PLANO), (e) => e.temporal === true);
    C._reiniciarCopiaDrive();
    limpiarCache();
    copia.responder = (op, p) => (op === 'metadatos' && p.cuerpo.ids.includes('otracarpeta0001') ? falla(502, 'almacen') : null);
    await assert.rejects(P.obtenerArchivoProduccion(AJENO), (e) => e.temporal === true);
    C._reiniciarCopiaDrive();
    copia.responder = () => null;
    const plano = await P.obtenerArchivoProduccion(PLANO);
    assert.equal(plano.nombre, 'Membrana.pdf');
    plano.stream.destroy();
});

test('los ancestros solo ahorran la pregunta: lo que no cuelga de la raíz no se abre, y en respaldo los padres se le preguntan a Drive', async () => {
    poner('solo');
    // Ancestros que no empiezan en la carpeta del archivo: no se usan, se pregunta por su carpeta de verdad
    copia.responder = async (op, p) => {
        if (op !== 'metadatos' || !p.cuerpo.ids.includes(AJENO)) return null;
        const { archivos, ...r } = await crearCopiaDeMentira(ARBOL).pedir(`${p.origen}/copia-drive/metadatos`, p.opciones).then((x) => x.json());
        return Response.json({ ...r, archivos: { [AJENO]: { ...archivos[AJENO], ancestros: [OBRA, PRODUCCION_FOLDER_ID] } } });
    };
    assert.equal(await P.obtenerArchivoProduccion(AJENO), null);
    assert.deepEqual(copia.de('metadatos').map((p) => p.cuerpo.ids), [[AJENO], ['otracarpeta0001']]);
    // Uno de Ventas no se abre por Producción, y uno de Producción no se abre por Ventas
    copia.responder = () => null;
    assert.equal(await P.obtenerArchivoProduccion('disenocliente01'), null);
    assert.equal(await V.obtenerArchivoVentas(PLANO), null);
    assert.equal(copia.de('archivo').length, 0);

    // Respaldo con Drive caído: a Drive se le pregunta lo de siempre; a la copia, dos veces
    poner('respaldo');
    limpiarCache();
    copia.pedidos.length = 0;
    const drive = driveCaido();
    _ponerDriveParaPrueba(drive);
    const plano = await P.obtenerArchivoProduccion(PLANO);
    assert.equal(await text(plano.stream), `original:${PLANO}`);
    assert.deepEqual(drive.pedidos.map((p) => p.params.fileId), [PLANO, OBRA, PLANO]);
    assert.deepEqual(copia.pedidos.map((p) => p.operacion), ['metadatos', 'archivo']);
});

test('un archivo sin copia, o que ya no está, es «no disponible» (404) y no una falla; apagada, como hoy', async (t) => {
    ProduccionProyecto.findByPk = async () => obraDeTerminal({ archivos_manufactura: [deDrive(SIN_COPIA, 'Pesado.pdf')] });
    const app = express();
    app.get('/archivo/:archivoId', produccion.obtenerArchivoCarpetaProduccion);
    app.get('/ventas/:archivoId', calendario.obtenerArchivoCarpetaVentas);
    const { pedir, cerrar } = await servir(app, 'copia-sin-copia');
    t.after(cerrar);
    const terminal = await servidorTerminal(t, { actual: PROPIO });
    copia.arbol.sincopiaventas1 = { nombre: 'Render.pdf', padreId: CLIENTE, disponible: false };
    const revisar = async (caso) => {
        for (const ruta of [`/archivo/${SIN_COPIA}`, '/ventas/sincopiaventas1']) {
            const r = await pedir('GET', ruta);
            assert.deepEqual([r.status, r.json], [404, { success: false, message: 'Archivo no disponible' }], `${caso} · ${ruta}`);
        }
        const r = await terminal(SIN_COPIA);
        assert.deepEqual([r.status, r.json], [404, { success: false, message: 'Plano no disponible' }], caso);
    };
    poner('solo');
    await revisar('solo');
    // Drive dejó ver sus datos, pero al pedirlo ya no estaba
    const sinArchivo = () => crearDrive((tipo, p) => {
        if (p.alt === 'media') throw conCodigo(404);
        return { data: { id: p.fileId, name: 'Pesado.pdf', mimeType: 'application/pdf', capabilities: { canListChildren: true },
            parents: [p.fileId === SIN_COPIA ? PRODUCCION_FOLDER_ID : VENTAS] } };
    });
    poner('respaldo');
    limpiarCache();
    _ponerDriveParaPrueba(sinArchivo());
    await revisar('respaldo');
    // Una falla pasajera sigue siendo una falla
    poner('solo');
    limpiarCache();
    copia.responder = (op) => (op === 'archivo' ? falla(502, 'almacen') : null);
    assert.equal((await pedir('GET', `/archivo/${SIN_COPIA}`)).status, 500);
    delete process.env.COPIA_DRIVE;
    limpiarCache();
    _ponerDriveParaPrueba(sinArchivo());
    assert.equal((await pedir('GET', `/archivo/${SIN_COPIA}`)).status, 500);
});

// ---------- «Descargar producciones» (ZIP) ----------

/** Una puerta con límite, como la de verdad: `cuantas` peticiones por segundo y, al pasarse, 429 con lo que falta. */
const conLimite = (cuantas) => {
    let desde = 0;
    let cuenta = 0;
    return () => {
        if (Date.now() - desde >= 1000) { desde = Date.now(); cuenta = 0; }
        return ++cuenta > cuantas ? falla(429, null, { 'Retry-After': '1' }) : null;
    };
};
const armarZip = async (obras, { planos = 1, ...opciones } = {}) => {
    const cuenta = {};
    const nombres = [];
    let indice; // INDICE.csv: { obra: [la nota de cada renglón] }
    const inicio = Date.now();
    const proyectos = Array.from({ length: obras }, (_, i) => ({ id: i + 1, nombre: `OBRA ${i + 1}`, drive_folder_id: `carpetadelzip${i + 1}` }));
    for (const p of proyectos) {
        copia.arbol[p.drive_folder_id] = { nombre: p.nombre, esCarpeta: true, padreId: PRODUCCION_FOLDER_ID };
        for (let i = 1; i <= planos; i++) copia.arbol[`planodelzip${p.id}_${i}`] = { nombre: `Membrana ${i}.pdf`, padreId: p.drive_folder_id };
    }
    for await (const e of entradasDelZip({ proyectos, areas: ['manufactura'], cuenta, ...opciones })) {
        nombres.push(e.nombre);
        if (!/INDICE/.test(e.nombre)) continue;
        const filas = e.datos.toString('utf8').trim().split('\r\n').slice(1).map((f) => f.slice(1, -1).split('","'));
        indice = {};
        for (const f of filas) (indice[f[1]] ??= []).push(f.at(-1));
    }
    return { cuenta, nombres, indice, ms: Date.now() - inicio };
};

test('ZIP: si la puerta pide esperar, espera y sale completo (en solo y con Drive caído)', async () => {
    for (const modo of ['solo', 'respaldo']) {
        poner(modo);
        limpiarCache();
        _ponerDriveParaPrueba(driveCaido());
        C._reiniciarCopiaDrive({ reintento: 0, otraVez: 0, pasoZip: 0 }); // el segundo que pide la puerta cuenta como «más de lo que espera una pantalla»
        copia.responder = conLimite(8);
        const { cuenta } = await armarZip(5);
        assert.deepEqual([cuenta.pdf, cuenta.faltaron], [5, 0], modo);
        assert.ok(copia.pedidos.length > 8, 'sí se topó con el límite');
        copia.pedidos.length = 0;
    }
});

test('ZIP: con la copia caída espera una vez hasta su tope, termina y dice qué faltó; si quien lo pidió se va, deja de esperar', async () => {
    poner('solo');
    C._reiniciarCopiaDrive({ pasoZip: 50 }); // en pausa no sale nada: tampoco se espera su paso
    copia.responder = () => falla(502, 'almacen'); // pausa de 15 s
    const caida = await armarZip(30, { topes: { espera: 300 } });
    assert.deepEqual([caida.cuenta.pdf, caida.cuenta.faltaron], [0, 30]);
    assert.ok(caida.nombres.some((n) => /FALTARON/.test(n)));
    assert.ok(caida.ms >= 290 && caida.ms < 1500, `no espera 300 ms por cada obra: ${caida.ms} ms`);

    C._reiniciarCopiaDrive();
    copia.responder = () => falla(429, null, { 'Retry-After': '40' });
    let ido = false;
    setTimeout(() => { ido = true; }, 100);
    const cancelada = await armarZip(5, { cancelado: () => ido });
    assert.ok(cancelada.ms < 3000, `${cancelada.ms} ms`);
    assert.deepEqual(cancelada.nombres, []);

    // Apagada: dos intentos seguidos, sin esperar, aunque la copia hubiera pedido tiempo
    C._reiniciarCopiaDrive();
    await assert.rejects(P.listarArchivosProduccion(OBRA));
    process.env.COPIA_DRIVE = '';
    const drive = driveCaido();
    _ponerDriveParaPrueba(drive);
    const apagada = await armarZip(4);
    assert.deepEqual([apagada.cuenta.faltaron, drive.pedidos.length], [4, 8]);
    assert.ok(apagada.ms < 1000, `${apagada.ms} ms`);
});

test('ZIP: los datos de sus planos se piden juntos y va a su paso', async () => {
    for (const modo of ['solo', 'respaldo']) {
        poner(modo);
        limpiarCache();
        C._reiniciarCopiaDrive({ otraVez: 0, pasoZip: 10 });
        _ponerDriveParaPrueba(driveCaido());
        copia.pedidos.length = 0;
        const { cuenta, ms } = await armarZip(12, { planos: 5 });
        assert.deepEqual([cuenta.pdf, cuenta.faltaron], [60, 0], modo);
        const [listas, datos, archivos] = ['hijos', 'metadatos', 'archivo'].map((x) => copia.de(x).length);
        assert.deepEqual([listas, archivos], [12, 60], modo);
        assert.ok(datos <= 12, `${modo}: ${datos} peticiones de datos para 60 planos`);
        assert.deepEqual([...new Set(copia.de('metadatos').flatMap((p) => p.cuerpo.ids))].length, 60, 'cada plano, una vez');
        assert.ok(ms >= (listas + datos + archivos - 1) * 10 * 0.9, `${modo}: no va más rápido que su paso (${ms} ms)`);
    }
    // Con Drive sano no hay paso ni una petición a la copia
    poner('respaldo');
    limpiarCache();
    C._reiniciarCopiaDrive({ pasoZip: 5000 });
    copia.pedidos.length = 0;
    _ponerDriveParaPrueba(crearDrive((tipo, p) => (tipo === 'list' ? { data: { files: [{ id: `plano${p.q.slice(1, 16)}`, name: 'Membrana.pdf', mimeType: 'application/pdf' }] } }
        : { data: p.alt === 'media' ? Readable.from([Buffer.from('de drive')]) : { id: p.fileId, name: 'Membrana.pdf', mimeType: 'application/pdf', parents: [PRODUCCION_FOLDER_ID] } })));
    const sano = await armarZip(5);
    assert.deepEqual([sano.cuenta.pdf, copia.pedidos.length], [5, 0]);
    assert.ok(sano.ms < 1000, `${sano.ms} ms`);
});

test('ZIP: si Drive no contesta se le espera una vez, no por cada plano', async () => {
    poner('respaldo');
    C._reiniciarCopiaDrive({ drive: 80, pasoZip: 0 });
    const drive = driveColgado();
    _ponerDriveParaPrueba(drive);
    const { cuenta, ms } = await armarZip(8, { planos: 3 });
    assert.deepEqual([cuenta.pdf, cuenta.faltaron], [24, 0]);
    assert.ok(drive.pedidos.length <= 3, `${drive.pedidos.length} peticiones a Drive (las tres primeras carpetas van a la vez)`);
    assert.ok(ms < 400, `${ms} ms`);
});

test('ZIP: tras una espera agotada usa la copia un minuto y le vuelve a preguntar a Drive; una pantalla no', async (t) => {
    poner('respaldo');
    let ahora = Date.now();
    t.mock.method(Date, 'now', () => ahora);
    for (const delZip of [true, false]) {
        C._reiniciarCopiaDrive({ drive: 20, pasoZip: 0 });
        let colgado = true;
        const drive = crearDrive(() => (colgado ? new Promise(() => {}) : { data: { files: [] } }));
        const cliente = C.driveParaMostrar(async () => drive, { delZip });
        const deCopia = async () => (await cliente.files.list(consulta(OBRA))).data.deCopia === true;
        assert.equal(await deCopia(), true);
        colgado = false;
        ahora += 59000;
        assert.deepEqual([await deCopia(), drive.pedidos.length], [true, 1], 'dentro del minuto no se le pregunta');
        ahora += 1001;
        assert.deepEqual([await deCopia(), drive.pedidos.length], delZip ? [false, 2] : [true, 1]);
        if (!delZip) continue;
        // Si sigue sin contestar, otra espera y otro minuto con la copia
        colgado = true;
        assert.deepEqual([await deCopia(), await deCopia(), drive.pedidos.length], [true, true, 3]);
    }
});

test('ZIP: «Nota» dice de qué día es la copia solo en lo que salió de ella', async () => {
    const NOTA = 'Copia del 22 de diciembre: puede no ser la última versión';
    poner('solo');
    C._reiniciarCopiaDrive({ pasoZip: 0 });
    assert.deepEqual((await armarZip(2, { planos: 2 })).indice, { 'OBRA 1': [NOTA, NOTA], 'OBRA 2': [NOTA, NOTA] });

    // Drive sano, menos una lista y un archivo que no contestan: solo ésos llevan la nota, y lo demás sigue saliendo de Drive
    poner('respaldo');
    limpiarCache();
    C._reiniciarCopiaDrive({ drive: 40, pasoZip: 0, zipSinDrive: 0 });
    copia.pedidos.length = 0;
    const drive = crearDrive((tipo, p) => {
        const padre = p.q?.split("'")[1];
        if (padre === 'carpetadelzip2' || (p.alt === 'media' && p.fileId === 'planodelzip4_1')) return new Promise(() => {});
        if (tipo === 'list') return { data: { files: [1, 2].map((i) => ({ id: `${padre.replace('carpeta', 'plano')}_${i}`, name: `Membrana ${i}.pdf`, mimeType: 'application/pdf' })) } };
        return { data: p.alt === 'media' ? Readable.from([Buffer.from('de drive')]) : { id: p.fileId, name: 'Membrana.pdf', mimeType: 'application/pdf', parents: [PRODUCCION_FOLDER_ID] } };
    });
    _ponerDriveParaPrueba(drive);
    const { cuenta, indice } = await armarZip(5, { planos: 2 });
    assert.deepEqual([cuenta.pdf, cuenta.faltaron], [10, 0]);
    assert.deepEqual(indice, { 'OBRA 1': ['', ''], 'OBRA 2': [NOTA, NOTA], 'OBRA 3': ['', ''], 'OBRA 4': [NOTA, ''], 'OBRA 5': ['', ''] });
    assert.deepEqual([copia.de('hijos').length, copia.de('archivo').length], [1, 1]);

    // Una obra sin PDF también lo dice; un plano de B2 no sale de la copia aunque la lista de Drive de su obra sí
    const listar = async (p) => ({ copiaDel: INDICE, archivos: p.id === 1 ? [] : [DE_B2, { id: PLANO, nombre: 'Membrana.pdf', mimeType: 'application/pdf' }] });
    const abrir = async () => ({ stream: Readable.from([Buffer.from('pdf')]) });
    assert.deepEqual((await armarZip(2, { listar, abrir })).indice, { 'OBRA 1': [`Sin PDF de producción en su carpeta. ${NOTA}`], 'OBRA 2': ['', NOTA] });

    // Apagada, la columna queda como hoy
    delete process.env.COPIA_DRIVE;
    limpiarCache();
    _ponerDriveParaPrueba(crearDrive((tipo, p) => drive.files[tipo]({ ...p, q: p.q?.replace('zip2', 'zip3') })));
    assert.deepEqual((await armarZip(2)).indice, { 'OBRA 1': ['', ''], 'OBRA 2': ['', ''] });
});

test('ZIP: «ocupado» es esperar su lugar, no una falla; pasado su tope termina y dice qué faltó', async () => {
    for (const modo of ['solo', 'respaldo']) {
        poner(modo);
        limpiarCache();
        _ponerDriveParaPrueba(driveCaido());
        C._reiniciarCopiaDrive({ cola: 20, otraVez: 0, pasoZip: 0 });
        // Seis descargas lentas de otras personas ocupan todos los lugares; al rato terminan
        const lentas = await Promise.all([1, 2, 3, 4, 5, 6].map(() => C.abrirDeCopia(PLANO)));
        setTimeout(() => { for (const a of lentas) a.stream.destroy(); }, 300);
        const { cuenta } = await armarZip(3);
        assert.deepEqual([cuenta.pdf, cuenta.faltaron], [3, 0], modo);
    }
    // La puerta de Operación dice «ocupado»
    poner('solo');
    limpiarCache();
    C._reiniciarCopiaDrive({ reintento: 0, pasoZip: 0 });
    let veces = 0;
    copia.responder = (op) => (op === 'archivo' && ++veces <= 3 ? falla(503, 'ocupado', { 'Retry-After': '1' }) : null);
    const puerta = await armarZip(3, { topes: { espera: 0 } });
    assert.deepEqual([puerta.cuenta.pdf, puerta.cuenta.faltaron], [3, 0], 'no gasta el tiempo de «copia caída»');
    // Nadie suelta su lugar
    C._reiniciarCopiaDrive({ cola: 20, pasoZip: 0 });
    copia.responder = () => null;
    limpiarCache();
    const lentas = await Promise.all([1, 2, 3, 4, 5, 6].map(() => C.abrirDeCopia(PLANO)));
    const llena = await armarZip(6, { topes: { lugar: 100 } });
    for (const a of lentas) a.stream.destroy();
    assert.deepEqual([llena.cuenta.pdf, llena.cuenta.faltaron], [0, 6]);
    assert.ok(llena.ms < 3000, `${llena.ms} ms`);
});

test('un dibujo (SVG) o un tipo desconocido nunca salen con un tipo que el navegador ejecute; una foto HEIC puede salir en JPEG', async () => {
    poner('solo');
    copia.arbol.dibujoprueba001 = { nombre: 'Croquis', padreId: OBRA, mime: 'application/vnd.google-apps.drawing', mimeCopia: 'image/svg+xml', extension: 'svg' };
    const dibujo = await P.obtenerArchivoProduccion('dibujoprueba001');
    assert.deepEqual([dibujo.nombre, dibujo.mimeType], ['Croquis.svg', 'application/octet-stream']);
    dibujo.stream.destroy();
    const foto = await P.obtenerArchivoProduccion(FOTO, { heicEnVista: true });
    assert.deepEqual([foto.nombre, foto.mimeType, await text(foto.stream)], ['Frente.heic.jpg', 'image/jpeg', `vista:${FOTO}`]);
    copia.arbol[FOTO].vista = false;
    const original = await P.obtenerArchivoProduccion(FOTO, { heicEnVista: true });
    assert.deepEqual([original.nombre, original.mimeType, await text(original.stream)], ['Frente.heic', 'image/heic', `original:${FOTO}`]);
});

test('respaldo: un documento de Google, que Drive no deja bajar, sale de la copia como hoja de cálculo', async () => {
    poner('respaldo');
    _ponerDriveParaPrueba(crearDrive((tipo, p) => {
        if (p.alt === 'media') throw conCodigo(403, { errors: [{ reason: 'fileNotDownloadable' }] });
        return { data: { id: HOJA, name: 'Lista de cortes', mimeType: ARBOL[HOJA].mime, parents: [PRODUCCION_FOLDER_ID] } };
    }));
    const hoja = await P.obtenerArchivoProduccion(HOJA);
    assert.deepEqual([hoja.nombre, hoja.mimeType], ['Lista de cortes.xlsx', ARBOL[HOJA].mimeCopia]);
    hoja.stream.destroy();
});

test('ventas: la búsqueda por nombre usa la copia; sin encontrar nada, en respaldo sale el error de Drive y nunca «no existe»', async () => {
    const error = conCodigo(500);
    _ponerDriveParaPrueba(driveCaido(error));
    poner('respaldo');
    const carpeta = await V.buscarCarpetaVentas('CLIENTE INVENTADO', 'MARZO');
    assert.deepEqual([carpeta.id, carpeta.ruta], [CLIENTE, 'MARZO/CLIENTE INVENTADO']);
    assert.deepEqual((await V.listarArchivosVentas(CLIENTE)).archivos.map((a) => a.nombre), ['Diseño.pdf']);
    assert.equal(copia.de('hijos').filter((p) => p.cuerpo.soloCarpetas).length, 1, 'toda la búsqueda, una petición');
    for (let i = 0; i < 2; i++) await assert.rejects(V.buscarCarpetaVentas('NADIE CON ESE NOMBRE', 'MARZO'), /Drive|acceso/);

    poner('solo');
    C._reiniciarCopiaDrive();
    copia.pedidos.length = 0;
    assert.equal(await V.buscarCarpetaVentas('NADIE CON ESE NOMBRE', 'MARZO'), null);
    copia.responder = () => falla(502, 'almacen');
    C._reiniciarCopiaDrive();
    await assert.rejects(V.buscarCarpetaVentas('OTRO QUE TAMPOCO', 'MARZO'), (e) => e.temporal === true);
    C._reiniciarCopiaDrive();
    copia.responder = () => null;
    assert.equal((await V.buscarCarpetaVentas('CLIENTE INVENTADO', 'MARZO')).id, CLIENTE);
});

test('ventas: que falle la carpeta de un año no impide encontrar la obra en la del año anterior', async () => {
    process.env.TALLER_VENTAS_POR_ANIO = `2027=${VENTAS_2027}`;
    copia.arbol[VENTAS_2027] = { nombre: 'VENTAS', esCarpeta: true };
    copia.arbol.carpetaenero27a = { nombre: 'ENERO', esCarpeta: true, padreId: VENTAS_2027 };
    const buscar = (nombre) => { limpiarCache(); V.limpiarCacheVentas(); return V.buscarCarpetaVentas(nombre, 'MARZO', { anio: 2027 }); };
    for (const nombre of ['sin red', 'sin permiso (invalid_grant con 400)', '403', '500']) {
        poner('respaldo');
        C._reiniciarCopiaDrive({ otraVez: 0 });
        const error = FALLAS[nombre]();
        _ponerDriveParaPrueba(driveCaido(error));
        assert.equal((await buscar('CLIENTE INVENTADO'))?.id, CLIENTE, nombre);
        // En ninguno de los dos años: sale la falla, nunca «no existe»
        await assert.rejects(buscar('NADIE CON ESE NOMBRE'), nombre);
    }
    // En solo, si la carpeta del año nuevo todavía no está en la copia, también
    poner('solo');
    C._reiniciarCopiaDrive();
    delete copia.arbol[VENTAS_2027];
    delete copia.arbol.carpetaenero27a;
    assert.equal((await buscar('CLIENTE INVENTADO')).id, CLIENTE);
    // Apagada, como hoy: la primera que falla
    delete process.env.COPIA_DRIVE;
    const drive = crearDrive((tipo, p) => { if (p.q?.includes(VENTAS_2027)) throw conCodigo(500); return { data: { files: [], capabilities: { canListChildren: true } } }; });
    _ponerDriveParaPrueba(drive);
    await assert.rejects(buscar('CLIENTE INVENTADO'));
    assert.equal(drive.pedidos.filter((p) => p.tipo === 'list').length, 1);
});

test('calendario: buscar la carpeta y listar sus archivos esperan una sola vez a un Drive que no contesta', async (t) => {
    ProduccionProyecto.findAll = async () => [];
    const app = express();
    app.get('/ventas', calendario.obtenerCarpetaVentasProyecto);
    const { pedir, cerrar } = await servir(app, 'copia-calendario');
    t.after(cerrar);
    for (const conVentas of ['', '1']) {
        poner('respaldo');
        process.env.TALLER_ARCHIVOS_VENTAS = conVentas;
        limpiarCache();
        V.limpiarCacheVentas();
        C._reiniciarCopiaDrive({ drive: 150 });
        _ponerDriveParaPrueba(driveColgado());
        const inicio = Date.now();
        const r = await pedir('GET', `/ventas?${new URLSearchParams({ nombre: 'CLIENTE INVENTADO', mes: 'MARZO', anio: '2026' })}`);
        const ms = Date.now() - inicio;
        assert.deepEqual([r.status, r.json.data.archivos.map((a) => a.nombre), r.json.data.copiaDel], [200, ['Diseño.pdf'], INDICE]);
        assert.ok(ms >= 140 && ms < 290, `${ms} ms`);
    }
});

test('un archivo que se corta a la mitad se corta también para el navegador; apagada, como hoy', async (t) => {
    ProduccionProyecto.findByPk = async () => obraDeTerminal();
    const app = express();
    app.get('/archivo/:archivoId', produccion.obtenerArchivoCarpetaProduccion);
    app.get('/ventas/archivo/:archivoId', calendario.obtenerArchivoCarpetaVentas);
    app.get('/terminal/:id/plano', (req, res, next) => { req.terminal = PROPIO; next(); }, produccion.verPlanoTerminal);
    const { pedir, cerrar } = await servir(app, 'copia-cortada');
    t.after(cerrar);
    const aMedias = async function* () { yield 'la mitad'; await new Promise((r) => setTimeout(r, 20)); throw new Error('se cortó'); };
    copia.responder = (op) => (op === 'archivo' ? new Response(Readable.toWeb(Readable.from(aMedias())), { headers: { 'Content-Type': 'application/pdf' } }) : null);
    const rutas = [`/archivo/${PLANO}`, '/ventas/archivo/disenocliente01', `/terminal/7/plano?archivo=${PLANO}`];
    for (const modo of ['solo', 'respaldo']) {
        poner(modo);
        limpiarCache();
        _ponerDriveParaPrueba(driveCaido());
        for (const ruta of rutas) {
            const r = await pedir('GET', ruta);
            assert.deepEqual([r.status, r.texto, r.cortada], [200, 'la mitad', true], `${modo} · ${ruta}`);
        }
    }
    delete process.env.COPIA_DRIVE;
    limpiarCache();
    _ponerDriveParaPrueba(crearDrive((tipo, p) => ({ data: p.alt === 'media' ? Readable.from(aMedias())
        : { id: p.fileId, name: 'Membrana.pdf', mimeType: 'application/pdf', parents: [p.fileId === PLANO ? PRODUCCION_FOLDER_ID : VENTAS], capabilities: { canListChildren: true } } })));
    for (const ruta of rutas.slice(0, 2)) {
        const r = await pedir('GET', ruta);
        assert.deepEqual([r.status, r.texto, r.cortada], [200, 'la mitad', undefined], ruta);
    }
});

test('las ventanas de la obra y del calendario dicen de cuándo es la copia; al servir un archivo, tipo protegido y sin guardarlo', async (t) => {
    const obra = { id: 7, nombre: 'CLIENTE INVENTADO', drive_folder_id: OBRA, spreadsheet_row_id: 'MARZO_3', fecha_entrada: '2026-03-01' };
    ProduccionProyecto.findByPk = async () => obra;
    ProduccionProyecto.findAll = async () => [obra];
    const app = express();
    app.get('/obra/:id', produccion.obtenerCarpetaProduccion);
    app.get('/archivo/:archivoId', produccion.obtenerArchivoCarpetaProduccion);
    app.get('/ventas', calendario.obtenerCarpetaVentasProyecto);
    app.get('/ventas/archivo/:archivoId', calendario.obtenerArchivoCarpetaVentas);
    const { pedir, cerrar } = await servir(app, 'copia-drive');
    t.after(cerrar);
    const deVentas = `/ventas?${new URLSearchParams({ nombre: obra.nombre, mes: 'MARZO' })}`;

    poner('solo');
    for (const ruta of ['/obra/7', deVentas]) {
        const r = await pedir('GET', ruta);
        assert.equal(r.status, 200, r.texto);
        assert.equal(r.json.data.copiaDel, INDICE);
        assert.ok(r.json.data.archivos.length);
        assert.ok(!r.texto.includes(ENV_COPIA.LLAVE_HACIA_OPERACION) && !r.texto.includes('operacion.ejemplo'));
    }
    for (const [ruta, id] of [['/archivo/', PLANO], ['/ventas/archivo/', 'disenocliente01']]) {
        const r = await pedir('GET', ruta + id);
        assert.deepEqual([r.status, r.texto, r.headers['x-content-type-options'], r.headers['cache-control']],
            [200, `original:${id}`, 'nosniff', 'private, max-age=30']);
    }
    // La copia caída: error, nunca una carpeta vacía
    limpiarCache();
    V.limpiarCacheVentas();
    C._reiniciarCopiaDrive();
    copia.responder = () => falla(502, 'almacen');
    for (const ruta of ['/obra/7', deVentas, `/archivo/${PLANO}`]) assert.equal((await pedir('GET', ruta)).status, 500, ruta);

    // Apagada: ni el campo ni las cabeceras
    delete process.env.COPIA_DRIVE;
    limpiarCache();
    copia.pedidos.length = 0;
    _ponerDriveParaPrueba(crearDrive(() => ({ data: { files: [{ id: PLANO, name: 'Membrana.pdf', mimeType: 'application/pdf' }] } })));
    const r = await pedir('GET', '/obra/7');
    assert.deepEqual(Object.keys(r.json.data), ['proyecto', 'carpeta', 'archivos', 'ocultos']);
    assert.equal(copia.pedidos.length, 0);
});

test('la lista de Dirección: con la copia dice su fecha y se vuelve a pedir a los 30 s; con Drive, a los 10 minutos', async (t) => {
    let ahora = Date.now();
    t.mock.method(Date, 'now', () => ahora);
    const data = { archivos: [{ id: PLANO, nombre: 'Membrana.pdf', categoria: 'manufactura', mimeType: 'application/pdf' }] };
    for (const [id, extra, veces] of [[901, { copiaDel: INDICE }, 2], [902, {}, 1], [903, { avisoDrive: 'Lista incompleta' }, 2]]) {
        let pedidas = 0;
        const carpeta = async (req, res) => { pedidas++; return res.status(200).json({ success: true, data: { ...data, ...extra } }); };
        const deLaObra = await carpetaDeObra({ id }, carpeta);
        assert.deepEqual(Object.keys(deLaObra), ['archivos', 'mensaje', ...(extra.copiaDel ? ['copiaDel'] : [])]);
        assert.equal(deLaObra.mensaje, extra.avisoDrive ?? null);
        ahora += C.MS_MEMORIA_COPIA + 1;
        assert.equal(await paginaDeArchivo({ id, archivo: 'otro' }, { carpeta }), null);
        assert.equal(pedidas, veces);
    }
});

test('obra con archivos de B2: lo de la copia dice su fecha; si la parte de Drive falla no se enseña como carpeta vacía', async () => {
    const proyecto = { id: 9, nombre: 'OBRA', drive_folder_id: OBRA, spreadsheet_row_id: 'MARZO_3', fecha_entrada: '2026-03-01' };
    const env = { TALLER_2027_SIN_DRIVE: '1', TALLER_PRODUCCION_B2: '1', TALLER_B2_KEY_ID: 'id-prueba', TALLER_B2_KEY: 'llave-prueba',
        TALLER_B2_BUCKET: 'deposito-prueba', TALLER_B2_ENDPOINT: 'https://almacen.ejemplo.invalid' };
    let enB2 = [];
    const cliente = { listar: async (carpeta) => enB2.map((n) => ({ clave: carpeta + n, bytes: 9, modificado: '2027-01-02T00:00:00Z' })), firmar: () => '' };
    const listar = (e, listarDrive) => listarCarpetaB2(proyecto, { env: { ...env, ...e }, cliente, listarDrive });
    const error = conCodigo(500);
    const caido = async () => { throw error; };
    // Apagada, como hoy: la falla de Drive solo se anota
    assert.deepEqual(await listar({}, caido), { archivos: [], ocultos: 0 });
    for (const COPIA_DRIVE of ['respaldo', 'solo']) {
        enB2 = [];
        await assert.rejects(listar({ COPIA_DRIVE }, caido), (e) => e === error);
        // Un 404 (la carpeta ya no existe) sigue como hoy
        assert.deepEqual(await listar({ COPIA_DRIVE }, async () => { throw conCodigo(404); }), { archivos: [], ocultos: 0 });
        enB2 = ['MANUFACTURA - Lona.pdf'];
        const parcial = await listar({ COPIA_DRIVE }, caido);
        assert.equal(parcial.archivos.length, 1);
        assert.match(parcial.aviso, /archivos anteriores/);
        assert.equal(parcial.avisoDrive, parcial.aviso);
        const r = await listar({ COPIA_DRIVE }, async () => ({ archivos: [], ocultos: 0, copiaDel: INDICE }));
        assert.deepEqual([r.copiaDel, r.archivos.length, 'aviso' in r], [INDICE, 1, false]);
        assert.ok(!('avisoDrive' in r));
    }
});

// ---------- La terminal del taller ----------

const PROPIO = { tipo: 'propio', area: 'manufactura', valido: true };
const DE_B2 = { id: 'b2_7_0123456789abcdef01234567', nombre: 'MANUFACTURA - B2.pdf', almacen: 'b2', link: null, linkDescarga: null };
const deDrive = (id, nombre, mas = {}) => ({ id, nombre, link: `https://drive.ejemplo.invalid/${id}/view`, linkDescarga: `https://drive.ejemplo.invalid/${id}`, ...mas });
const obraDeTerminal = (mas = {}) => {
    const datos = {
        id: 7, nombre: 'OBRA DE PRUEBA', drive_folder_id: OBRA, spreadsheet_row_id: 'MARZO_3', fecha_entrada: '2026-03-01',
        tiene_manufactura: true, tiene_herreria: true, archivos_ticket: [],
        archivos_manufactura: [deDrive(PLANO, 'Membrana.pdf'), deDrive(FOTO, 'Frente.heic'), DE_B2,
            deDrive('accesodirecto01', 'Acceso directo.pdf', { linkDescarga: undefined }), deDrive(PEDIDO, 'PEDIDO 12.pdf')],
        archivos_herreria: [deDrive('herrajeprueba01', 'HERRERIA.pdf')], ...mas
    };
    return { ...datos, toJSON: () => datos, getDiasRestantes: () => 1, getPorcentajeAvance: () => 1, getEstadoSubEtapas: () => ({}) };
};
const respuestaJson = async (funcion, req) => {
    let salida;
    const res = { status: () => res, json: (x) => { salida = JSON.parse(JSON.stringify(x)); return res; } };
    await funcion(req, res);
    return salida;
};
const servidorTerminal = async (t, terminal) => {
    const app = express();
    app.get('/terminal/:id/plano', (req, res, next) => { req.terminal = terminal.actual; next(); }, produccion.verPlanoTerminal);
    const local = await servir(app, 'copia-terminal');
    t.after(local.cerrar);
    return (id, obra = 7) => local.pedir('GET', `/terminal/${obra}/plano?archivo=${id}`);
};

test('terminal: con la bandera y el código propio del área, sus planos de Drive van marcados; la marca no llega a la base', async () => {
    const obra = obraDeTerminal();
    const antes = JSON.stringify(obra);
    ProduccionProyecto.findByPk = async () => obra;
    ProduccionProyecto.findAll = async () => [obra];
    const pedirListas = async (terminal) => {
        const ficha = (await respuestaJson(produccion.obtenerArchivosDrive, { params: { id: '7' }, terminal })).data.archivos;
        const area = (await respuestaJson(produccion.obtenerPorArea, { params: { area: 'manufactura' }, terminal })).data.proyectos[0];
        return [ficha, { manufactura: area.archivos_manufactura, herreria: area.archivos_herreria }];
    };
    const hoy = await pedirListas(PROPIO);
    const marcados = (l) => l.filter((a) => a.porServidor).map((a) => a.id);
    for (const modo of ['respaldo', 'solo']) {
        poner(modo);
        for (const lista of await pedirListas(PROPIO)) {
            // Un acceso directo o uno que se oculta por su nombre conserva su liga: el servidor no lo podría servir
            assert.deepEqual([marcados(lista.manufactura), marcados(lista.herreria)], [[PLANO, FOTO], []]);
            assert.equal(lista.manufactura[0].link, obra.archivos_manufactura[0].link);
        }
        for (const lista of await pedirListas({ ...PROPIO, area: 'herreria' })) assert.deepEqual([marcados(lista.manufactura), marcados(lista.herreria)], [[], ['herrajeprueba01']]);
        // Código de fábrica, de un área que no ve planos, incorrecto o sin pasar por la terminal: lo de hoy
        for (const terminal of [undefined, { ...PROPIO, tipo: 'de_fabrica' }, { ...PROPIO, area: 'diseno' }, { ...PROPIO, valido: false }]) {
            assert.deepEqual(await pedirListas(terminal), hoy);
        }
    }
    assert.equal(JSON.stringify(obra), antes, 'la obra no cambió');
    // Una lista que todavía no existe sigue igual
    ProduccionProyecto.findAll = async () => [obraDeTerminal({ archivos_manufactura: null })];
    assert.equal((await respuestaJson(produccion.obtenerPorArea, { params: { area: 'manufactura' }, terminal: PROPIO })).data.proyectos[0].archivos_manufactura, null);
});

test('terminal: abre un plano de Drive solo con el código propio, de su área, de esa obra y de su lista', async (t) => {
    ProduccionProyecto.findByPk = async (id) => (Number(id) === 7 ? obraDeTerminal() : Number(id) === 8 ? obraDeTerminal({ id: 8, archivos_manufactura: [] }) : null);
    const terminal = { actual: PROPIO };
    const pedir = await servidorTerminal(t, terminal);

    poner('solo');
    const plano = await pedir(PLANO);
    assert.deepEqual([plano.status, plano.texto, plano.headers['content-type'], plano.headers['x-content-type-options']],
        [200, `original:${PLANO}`, 'application/pdf', 'nosniff']);
    const foto = await pedir(FOTO);
    assert.deepEqual([foto.texto, foto.headers['content-type']], [`vista:${FOTO}`, 'image/jpeg'], 'una foto HEIC sale en JPEG');

    // Otra área, otra obra, obra que no existe, id fuera de la lista, uno que se oculta y uno de B2 con B2 apagado: 404
    for (const [id, obra] of [['herrajeprueba01', 7], [PLANO, 8], [PLANO, 99], [HOJA, 7], [PEDIDO, 7], [DE_B2.id, 7], ['', 7]]) {
        const r = await pedir(id, obra);
        assert.deepEqual([r.status, r.json], [404, { success: false, message: 'Plano no disponible' }], `${id} en ${obra}`);
    }
    for (const otro of [undefined, { ...PROPIO, tipo: 'de_fabrica' }, { ...PROPIO, area: 'diseno' }, { tipo: 'incorrecto', valido: false }]) {
        terminal.actual = otro;
        const r = await pedir(PLANO);
        assert.deepEqual([r.status, r.json.codigo], [403, 'PLANO_SIN_CODIGO']);
        assert.match(r.json.message, /^Para abrir los planos, esta pantalla necesita/, 'un plano viejo no es «de 2027»');
        assert.match((await pedir(DE_B2.id)).json.message, /^Para abrir los planos de 2027, /);
        // Con COPIA_DRIVE vacía, el texto de hoy para todos
        Object.assign(process.env, { COPIA_DRIVE: '', TALLER_PRODUCCION_B2: '1' });
        assert.match((await pedir(PLANO)).json.message, /^Para abrir los planos de 2027, /);
        delete process.env.TALLER_PRODUCCION_B2;
        poner('solo');
    }
    terminal.actual = PROPIO;

    // En respaldo, con Drive sano, sale de Drive (un PDF sin tipo se abre como PDF) y la copia ni se toca
    poner('respaldo');
    limpiarCache();
    copia.pedidos.length = 0;
    _ponerDriveParaPrueba(crearDrive((tipo, p) => ({ data: p.alt === 'media' ? Readable.from(['de drive'])
        : { id: PLANO, name: 'Membrana.pdf', mimeType: 'application/octet-stream', parents: [PRODUCCION_FOLDER_ID] } })));
    const sano = await pedir(PLANO);
    assert.deepEqual([sano.texto, sano.headers['content-type'], sano.headers['x-content-type-options'], sano.headers['cache-control']],
        ['de drive', 'application/pdf', 'nosniff', 'private, max-age=300']);
    assert.equal(copia.pedidos.length, 0);

    // Drive y la copia caídos: error, no «no existe»
    limpiarCache();
    _ponerDriveParaPrueba(driveCaido());
    copia.responder = () => falla(502, 'almacen');
    assert.equal((await pedir(PLANO)).status, 500);

    // Apagada: la ruta no existe, como hoy; y con solo B2 encendido, un id de Drive no se abre
    delete process.env.COPIA_DRIVE;
    assert.deepEqual((await pedir(PLANO)).json, { success: false, message: 'No existe' });
    process.env.TALLER_PRODUCCION_B2 = '1';
    assert.deepEqual((await pedir(PLANO)).json, { success: false, message: 'Plano no disponible' });
});

/** Una obra con planos guardados y sin carpeta ligada; anota lo que se le guarda. */
const obraSinLiga = (mas = {}) => {
    const o = Object.assign(obraDeTerminal(), { drive_folder_id: null, drive_sync_at: new Date('2026-12-01'), tipo_proyecto: 'A', cambios: [], ...mas });
    return Object.assign(o, { reload: async () => o, update: async (c) => { o.cambios.push(c); Object.assign(o, c); } });
};

test('obra con planos guardados y sin carpeta ligada: si no se pudo revisar, la terminal y la ventana enseñan lo guardado', async () => {
    let obra;
    ProduccionProyecto.findByPk = async () => obra;
    const pedir = async (funcion, mas = {}) => {
        limpiarCache();
        obra = obraSinLiga(mas);
        return (await respuestaJson(funcion, { params: { id: '7' }, query: {}, terminal: PROPIO })).data;
    };
    const SIN_PLANOS = { archivos_manufactura: [], archivos_herreria: [] };
    for (const [modo, drive] of [['solo', driveCaido()], ['respaldo', driveCaido()], ['respaldo', driveCaido(conCodigo(403))],
        ['respaldo', driveCaido(FALLAS['sin red']())], ['respaldo', driveColgado()]]) {
        poner(modo);
        C._reiniciarCopiaDrive({ drive: 80 });
        _ponerDriveParaPrueba(drive);
        const inicio = Date.now();
        const terminal = await pedir(produccion.obtenerArchivosDrive);
        assert.deepEqual([terminal.archivos.manufactura.length, terminal.archivos.herreria.length, terminal.tieneManufactura, terminal.mensaje], [5, 1, true, undefined], modo);
        assert.equal(terminal.archivos.manufactura[0].porServidor, true, 'los abre por el servidor');
        const ventana = await pedir(produccion.obtenerCarpetaProduccion);
        assert.ok(Date.now() - inicio < 400, 'cada una espera a Drive una vez, hasta su límite');
        // Ni el pedido ni los de B2; con la misma forma que los de Drive
        assert.deepEqual(ventana.archivos.map((a) => [a.id, a.categoria]), [[PLANO, 'manufactura'], [FOTO, 'manufactura'], ['accesodirecto01', 'manufactura'], ['herrajeprueba01', 'herreria']], modo);
        assert.deepEqual([ventana.archivos[0].tipo, ventana.archivos[0].nombre, ventana.archivos[0].link], ['pdf', 'Membrana.pdf', `https://drive.ejemplo.invalid/${PLANO}/view`]);
        // Como `avisoDrive`: la ventana del calendario no enseña `mensaje`, y la de la obra lo diría dos veces
        assert.deepEqual([ventana.carpeta, /planos que ya estaban registrados/.test(ventana.avisoDrive), 'mensaje' in ventana], [null, true, false]);
        assert.equal(obra.archivos_manufactura.length, 5, 'no se le quitó nada');
        // Sin nada guardado, como siempre
        assert.match((await pedir(produccion.obtenerArchivosDrive, SIN_PLANOS)).mensaje, /No se encontró carpeta/);
        assert.match((await pedir(produccion.obtenerCarpetaProduccion, SIN_PLANOS)).mensaje, /todavía no tiene carpeta/);
    }
    // Apagada, como hoy
    delete process.env.COPIA_DRIVE;
    _ponerDriveParaPrueba(driveCaido());
    const hoy = await pedir(produccion.obtenerArchivosDrive);
    assert.deepEqual([hoy.archivos, hoy.mensaje], [{ manufactura: [], herreria: [] }, 'No se encontró carpeta en Drive para este proyecto']);
    assert.deepEqual((await pedir(produccion.obtenerCarpetaProduccion)).archivos, []);
});

test('obra que pasa por B2: si su carpeta anterior no se pudo buscar, la ventana enseña lo guardado de Drive y lo avisa', async () => {
    const CORTE = { ...ENV_B2_DE_MENTIRA, TALLER_2027_SIN_DRIVE: '1' };
    const b2 = crearB2DeMentira();
    globalThis.fetch = (url, opciones) => (String(url).startsWith(ENV_B2_DE_MENTIRA.TALLER_B2_ENDPOINT) ? b2.pedir : copia.pedir)(url, opciones);
    let obra;
    ProduccionProyecto.findByPk = async () => obra;
    const pedir = async (modo, drive, mas = {}) => {
        poner(modo);
        Object.assign(process.env, CORTE);
        limpiarCache();
        C._reiniciarCopiaDrive({ drive: 80, otraVez: 0 });
        _ponerDriveParaPrueba(drive);
        obra = obraSinLiga(mas);
        b2.objetos.set(`${carpetaB2(obra, configB2(process.env))}MANUFACTURA - B2.pdf`, { pdf: Buffer.from('pdf'), tipo: 'application/pdf', modificado: '2026-12-20T00:00:00Z' });
        return (await respuestaJson(produccion.obtenerCarpetaProduccion, { params: { id: '7' }, query: {} })).data;
    };
    const vista = (data) => [data.archivos.map((a) => [a.nombre, a.almacen]), /planos que ya estaban registrados/.test(data.avisoDrive)];
    const DE_DRIVE = [['Membrana.pdf', 'drive'], ['Frente.heic', 'drive'], ['Acceso directo.pdf', 'drive'], ['HERRERIA.pdf', 'drive']];
    const NUEVO = ['MANUFACTURA - B2.pdf', 'b2'];
    /** Drive contesta, pero no hay ninguna carpeta con su nombre; `sePuedeListar`: si la cuenta tiene permiso en la raíz. */
    const sinEncontrar = (sePuedeListar) => crearDrive((tipo, p) => {
        if (tipo === 'list') return { data: { files: [] } };
        if (p.fileId === OBRA) throw conCodigo(404);
        return { data: { id: p.fileId, trashed: false, capabilities: { canListChildren: sePuedeListar } } };
    });
    for (const [caso, modo, drive, mas] of [
        ['solo', 'solo', driveCaido(), {}],
        ['Drive falla', 'respaldo', driveCaido(), {}],
        ['Drive no contesta', 'respaldo', driveColgado(), {}],
        ['sin permiso: listas vacías', 'respaldo', sinEncontrar(false), {}],
        ['sin permiso y con una liga que ya no abre', 'respaldo', sinEncontrar(false), { drive_folder_id: OBRA }]
    ]) {
        assert.deepEqual(vista(await pedir(modo, drive, mas)), [[...DE_DRIVE, NUEVO], true], caso);
        assert.equal(obra.archivos_manufactura.filter((a) => a.almacen !== 'b2').length, 4, `no se le quitó nada · ${caso}`);
        // Sin nada de Drive guardado no hay qué avisar
        const sin = await pedir(modo, drive, { ...mas, archivos_manufactura: [], archivos_herreria: [] });
        assert.deepEqual([vista(sin), 'avisoDrive' in sin], [[[NUEVO], false], false], caso);
    }
    // Se buscó de verdad y no está: no hay aviso
    assert.deepEqual(vista(await pedir('respaldo', sinEncontrar(true))), [[NUEVO], false]);
    // Apagada, como hoy: ni el aviso, ni una comprobación de más, ni una petición a la copia
    copia.pedidos.length = 0;
    const drive = sinEncontrar(false);
    const hoy = await pedir('', drive);
    assert.deepEqual([vista(hoy), Object.keys(hoy)], [[[NUEVO], false], ['proyecto', 'carpeta', 'archivos', 'ocultos']]);
    assert.deepEqual([copia.pedidos.length, drive.pedidos.filter((p) => /capabilities/.test(p.params.fields)).length], [0, 0]);
});

test('terminal: un número de obra que no es un entero válido es 404', async (t) => {
    // Como Postgres: lo que no cabe en un entero es un error
    ProduccionProyecto.findByPk = async (id) => {
        if (!/^\d+$/.test(id) || Number(id) > 0x7fffffff) throw new Error('invalid input syntax for type integer');
        return Number(id) === 7 ? obraDeTerminal() : null;
    };
    const pedir = await servidorTerminal(t, { actual: PROPIO });
    for (const modo of ['solo', 'respaldo']) {
        poner(modo);
        _ponerDriveParaPrueba(driveCaido());
        for (const obra of ['abc', '0', '-7', '7.5', '7a', '2147483648', '99999999999999999999', '%20']) {
            const r = await pedir(PLANO, obra);
            assert.deepEqual([r.status, r.json], [404, { success: false, message: 'Plano no disponible' }], `${modo} · ${obra}`);
        }
        assert.equal((await pedir(PLANO)).status, 200);
    }
});

// ---------- Salud ----------

test('salud: vacía es idéntica; encendida dice el modo y qué falta, sin direcciones ni llaves', async () => {
    const leer = async () => { const { version, revisado, ...r } = await cuerpoSalud({ detalle: true }); return r; };
    const sinNada = await leer();
    process.env.COPIA_DRIVE = '  ';
    assert.deepEqual(await leer(), sinNada);
    assert.ok(!('copiaDrive' in sinNada) && !JSON.stringify(sinNada).includes('COPIA_DRIVE'));

    const casos = [
        ['respaldo', { ...ENV_COPIA }, { modo: 'respaldo', malEscrita: false, faltan: [] }, 'ok', /Configurada/, true],
        ['solo', {}, { modo: 'solo', malEscrita: false, faltan: ['OPERACION_URL', 'LLAVE_HACIA_OPERACION'] }, 'aviso', /Falta OPERACION_URL, LLAVE/, true],
        ['primero', { ...ENV_COPIA }, { modo: 'apagada', malEscrita: true, faltan: [] }, 'aviso', /sigue apagada/, false]
    ];
    for (const [valor, env, estado, color, mensaje, encendida] of casos) {
        for (const v of Object.keys(ENV_COPIA)) delete process.env[v];
        Object.assign(process.env, env, { COPIA_DRIVE: valor });
        const r = await leer();
        assert.deepEqual(r.copiaDrive, estado);
        const pieza = r.piezas.find((p) => p.id === 'copia-drive');
        assert.equal(pieza.estado, color);
        assert.match(pieza.mensaje, mensaje);
        assert.deepEqual(r.banderas.find((b) => b.nombre === 'COPIA_DRIVE'), { nombre: 'COPIA_DRIVE', encendida });
        assert.ok(!JSON.stringify(r).includes(ENV_COPIA.LLAVE_HACIA_OPERACION) && !JSON.stringify(r).includes('operacion.ejemplo'));
        const publica = await cuerpoSalud();
        assert.ok(!JSON.stringify(publica).includes('COPIA_DRIVE'), 'sin sesión no se dice qué falta');
    }
    process.env.COPIA_DRIVE = 'no';
    const apagada = await leer();
    assert.deepEqual([apagada.copiaDrive.modo, apagada.piezas.some((p) => p.id === 'copia-drive')], ['apagada', false]);
});

// 2-ene-2027 · La comprobación de salud comparte hasta un intento fallido durante un minuto.
test('salud consulta la fecha una vez por minuto, solo con la bandera', async t => {
    poner('solo');
    let ahora = Date.now();
    t.mock.method(Date, 'now', () => ahora);
    copia.responder = () => Response.json({ listo: true, indice: INDICE, areas: ['prueba'] });
    const leer = () => cuerpoSalud({ detalle: true });
    const pieza = r => r.piezas.find(p => p.id === 'copia-drive');
    assert.equal(pieza(await leer()).mensaje, 'Configurada');
    assert.equal(copia.pedidos.length, 0);
    process.env.TALLER_AVISOS_SIN_DRIVE = '1';
    const [salud, otra] = await Promise.all([leer(), leer()]);
    assert.deepEqual(salud.copiaDrive, { modo: 'solo', malEscrita: false, faltan: [], listo: true, indice: INDICE });
    assert.equal(pieza(otra).estado, 'ok');
    assert.ok(pieza(otra).mensaje.includes(INDICE));
    const { opciones } = copia.de('estado')[0];
    assert.equal(opciones.method, 'GET');
    assert.ok(opciones.headers.Authorization === `Bearer ${ENV_COPIA.LLAVE_HACIA_OPERACION}`);
    assert.equal(opciones.headers['X-3G-Origen'], 'planta');
    ahora += 59999;
    await leer();
    assert.equal(copia.pedidos.length, 1);
    ahora++;
    copia.responder = () => falla(403);
    assert.equal(pieza(await leer()).estado, 'mal');
    assert.equal(pieza(await leer()).estado, 'mal');
    assert.equal(copia.pedidos.length, 2);
    assert.equal(C.esperaDeCopia(), 0);
});

// 2-ene-2027 · Un fallo o una respuesta a medias no deben colgar salud ni anunciar que está lista.
test('salud distingue una copia lista de una que no se puede leer en solo y en respaldo', async () => {
    process.env.TALLER_AVISOS_SIN_DRIVE = '1';
    for (const modo of ['solo', 'respaldo']) {
        poner(modo);
        for (const respuesta of [() => falla(404), () => falla(503, 'ocupado', { 'Retry-After': '0' }),
            () => Response.json({ listo: false }), () => Response.json({ listo: true, indice: 'ayer' }),
            () => { throw new Error(); }, () => new Promise(() => {}), () => new Response(new ReadableStream())]) {
            C._reiniciarCopiaDrive({ estado: 10 });
            copia.responder = respuesta;
            const antes = copia.pedidos.length;
            const salud = await cuerpoSalud({ detalle: true });
            assert.equal(salud.copiaDrive.listo, false);
            assert.equal(salud.piezas.find(p => p.id === 'copia-drive').estado, modo === 'solo' ? 'mal' : 'aviso');
            assert.equal(copia.pedidos.length, antes + 1);
        }
    }
});

// 2-ene-2027 · El tablero distingue el corte de Drive del origen de las obras.
test('tablero omite la marca de revisión salvo con ambas banderas', async t => {
    t.mock.method(ProduccionProyecto, 'obtenerResumenDashboard', async () => ({ proyectos: [], resumen: {}, estadisticas: {} }));
    t.mock.method(ProduccionProyecto, 'pronosticosVigentes', async () => new Map());
    const leer = async () => (await respuestaJson(produccion.obtenerDashboard, {})).data;
    const antes = await leer();
    process.env.TALLER_DRIVE_NO_ENTRA = '1';
    assert.deepEqual(await leer(), antes);
    process.env.TALLER_AVISOS_SIN_DRIVE = '1';
    assert.deepEqual(await leer(), { ...antes, driveNoEntra: true });
    delete process.env.TALLER_DRIVE_NO_ENTRA;
    assert.deepEqual(await leer(), antes);
    assert.equal(copia.pedidos.length, 0);
});

// 2-ene-2027 · Se distingue el código de fábrica de un acceso directo en las dos listas de la terminal.
test('terminal en solo evita las ligas y no cambia la obra ni consulta carpetas', async () => {
    poner('solo');
    const obra = obraDeTerminal();
    const antes = JSON.stringify(obra);
    ProduccionProyecto.findByPk = async () => obra;
    ProduccionProyecto.findAll = async () => [obra];
    const leer = async terminal => (await respuestaJson(produccion.obtenerArchivosDrive, { params: obra, terminal })).data.archivos.manufactura;
    const fabrica = { ...PROPIO, tipo: 'de_fabrica' };
    const anterior = await leer(fabrica);
    process.env.TALLER_AVISOS_SIN_DRIVE = '1';
    const propios = await leer(PROPIO);
    const area = await respuestaJson(produccion.obtenerPorArea, { params: { area: PROPIO.area }, terminal: PROPIO });
    assert.deepEqual(area.data.proyectos[0].archivos_manufactura, propios);
    assert.deepEqual([propios[0].porServidor, propios[0].reintentar, propios[2].reintentar], [true, true, true]);
    assert.equal(propios[3].sinLiga, 'acceso');
    assert.equal(propios[4].porServidor, undefined);
    const viejos = await leer(fabrica);
    assert.equal(viejos[0].sinLiga, 'codigo');
    assert.ok([...propios, ...viejos].every(a => !a.link && !a.linkDescarga));
    poner('respaldo');
    assert.equal((await leer(PROPIO))[3].link, anterior[3].link);
    assert.equal((await leer(fabrica))[0].link, anterior[0].link);
    assert.equal(JSON.stringify(obra), antes);
    assert.equal(copia.pedidos.length, 0);
});

// 2-ene-2027 · Solo los fallos pasajeros invitan a insistir y el registro no copia datos del plano.
test('la terminal distingue una copia ocupada de un plano no disponible', async () => {
    poner('solo');
    process.env.TALLER_AVISOS_SIN_DRIVE = '1';
    ProduccionProyecto.findByPk = async () => obraDeTerminal();
    const pedir = async archivo => {
        let estado;
        const res = { status(n) { estado = n; return res; }, json() {} };
        await produccion.verPlanoTerminal({ params: { id: '7' }, terminal: PROPIO, query: { archivo } }, res);
        return estado;
    };
    assert.equal(await pedir(PEDIDO), 404);
    copia.responder = () => falla(503, 'ocupado');
    assert.equal(await pedir(PLANO), 503);
    C._reiniciarCopiaDrive();
    copia.responder = () => falla(403, PLANO);
    assert.equal(await pedir(PLANO), 500);
    assert.ok(registros.every(r => !r.includes(PLANO) && !r.includes(ARBOL[PEDIDO].nombre)));
});

// 2-ene-2027 · La misma obra puede no tener lista en la terminal y sí tener planos en la ventana.
test('solo la ventana completa los planos desde la copia, respeta los filtros y conserva la fecha', async () => {
    poner('solo');
    process.env.TALLER_DRIVE_NO_ENTRA = '1';
    const drive = driveCaido();
    _ponerDriveParaPrueba(drive);
    const obra = obraDeTerminal({ tipo_proyecto: 'MTO', archivos_manufactura: null, archivos_herreria: [] });
    const antes = JSON.stringify(obra);
    ProduccionProyecto.findByPk = async () => obra;
    const leer = async (query = { ventas: '1' }) => (await respuestaJson(produccion.obtenerCarpetaProduccion, { params: obra, query })).data;
    const apagada = await leer();
    assert.deepEqual(apagada.archivos, []);
    process.env.TALLER_AVISOS_SIN_DRIVE = '1';
    poner('respaldo');
    assert.deepEqual(await leer(), apagada);
    poner('solo');
    assert.deepEqual((await leer({})).archivos, []);
    const ficha = await respuestaJson(produccion.obtenerArchivosDrive, { params: obra, terminal: PROPIO });
    assert.deepEqual(ficha.data.archivos.manufactura, []);
    assert.deepEqual((await armarZip(1)).indice, { 'OBRA 1': ['No hay planos anotados en Planta'] });
    assert.equal(copia.pedidos.length, 0);
    const r = await leer();
    assert.equal(r.copiaDel, INDICE);
    assert.ok(r.archivos.some(a => a.id === PLANO));
    assert.ok(!r.archivos.some(a => a.id === PEDIDO));
    assert.equal(r.ocultos, 1);
    assert.ok(!r.carpeta.link && r.archivos.every(a => !a.link && !a.linkPreview));
    assert.equal(JSON.stringify(obra), antes);
    assert.equal(drive.pedidos.length, 0);
});

// 2-ene-2027 · Cuando falta una parte se muestra lo demás sin duplicar planos ni perder la fecha.
test('la ventana mezcla lo anotado, lo nuevo y la copia, y avisa si falla alguna lectura', async () => {
    poner('solo');
    Object.assign(process.env, { TALLER_AVISOS_SIN_DRIVE: '1', TALLER_DRIVE_NO_ENTRA: '1' });
    const obra = obraDeTerminal({ tipo_proyecto: 'GTIA', archivos_manufactura: [deDrive(PLANO, 'Plano.pdf')] });
    const env = { ...ENV_B2_DE_MENTIRA, TALLER_2027_SIN_DRIVE: '1', COPIA_DRIVE: 'solo', TALLER_AVISOS_SIN_DRIVE: '1', TALLER_DRIVE_NO_ENTRA: '1' };
    const cliente = { listar: async ruta => [{ clave: ruta + 'Nuevo.pdf' }] };
    const leer = () => listarCarpetaB2(obra, { env, cliente, ventana: true });
    await listarCarpetaB2(obra, { env, cliente });
    assert.equal(copia.pedidos.length, 0);
    const r = await leer();
    assert.equal(r.copiaDel, INDICE);
    assert.equal(r.archivos.filter(a => a.id === PLANO).length, 1);
    assert.ok(r.archivos.some(a => a.almacen === 'b2'));
    assert.ok(r.archivos.some(a => a.id === FOTO));
    const sinNuevos = await listarCarpetaB2(obra, { env, cliente: { listar: async () => { throw new Error(); } }, ventana: true });
    assert.equal(sinNuevos.copiaDel, INDICE);
    assert.match(sinNuevos.avisoDrive, /No se pudieron leer/);
    limpiarCache();
    copia.responder = () => falla(503, 'ocupado');
    const parcial = await leer();
    assert.ok(parcial.archivos.some(a => a.id === PLANO) && parcial.archivos.some(a => a.almacen === 'b2'));
    assert.match(parcial.avisoDrive, /No se pudo leer/);
    assert.equal(parcial.copiaDel, undefined);
    ProduccionProyecto.findByPk = async () => obraDeTerminal({ archivos_manufactura: [], archivos_herreria: [] });
    const { data } = await respuestaJson(produccion.obtenerCarpetaProduccion, { params: obra, query: { ventas: '1' } });
    assert.equal(data.lecturaIncompleta, true);
    assert.match(data.avisoDrive, /No se pudo leer/);
});
