// TAL-06 (10-dic-2026): la puerta de Ventas y las dos ventanas se prueban con datos inventados,
// sin salir a la red y sin usar archivos de configuración, Google ni una base.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setImmediate as siguienteVuelta } from 'node:timers/promises';
import express from 'express';
import { servir } from './_servidorPrueba.js';

process.env.NODE_ENV = 'production'; // Evita que la inicialización de la base cargue un archivo local.
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
process.env.VENTAS_FOLDER_ID = 'raiz_drive_prueba';

const S = await import('../src/services/archivosVentas.service.js');
const { ProduccionProyecto, sequelize } = await import('../src/models/index.js');
const { obtenerCarpetaVentasProyecto, obtenerArchivoCarpetaVentas } = await import('../src/controllers/calendario.controller.js');
const { obtenerCarpetaProduccion, obtenerArchivoCarpetaProduccion } = await import('../src/controllers/produccion.controller.js');
const { default: servicioDrive, _ponerDriveParaPrueba } = await import('../src/services/googleDrive.service.js');
const { limpiarCacheVentas } = await import('../src/services/driveVentas.service.js');
const { banderasPlanta, cuerpoSalud } = await import('../src/utils/revisarConfig.js');

// TAL-06 (10-dic): las muestras y todas las respuestas de los servicios se arman en memoria.
const NOMBRE = 'CLIENTE PRUEBA | CONTACTO / CIUDAD - VELARIA / A';
const URL_VENTAS = 'https://ventas.ejemplo.invalid';
const LLAVE = 'solo-para-prueba-tal-06';
const ENV = { TALLER_ARCHIVOS_VENTAS: '1', VENTAS_URL: URL_VENTAS, LLAVE_HACIA_VENTAS: LLAVE };
const ID3G = '3G-27-000000';
const ID = 'archivodeprueba000001';
const ID_2 = 'archivodeprueba000002';
const ID_3 = 'archivodeprueba000003';
const ID_4 = 'archivodeprueba000004';
const SUBIDO = '2027-01-03T12:00:00Z';
const ARCHIVO = { id: ID, tipo: 'DISENO', de: 'OBRA', nombre: 'Diseño.pdf', mime: 'application/pdf', bytes: 9, subido: SUBIDO };
const OBRA = { proyectoId: null, id3g: ID3G, nombre: NOMBRE, anio: 2027, folios: [] };
const PROYECTO = { id: 1, nombre: NOMBRE, spreadsheet_row_id: 'OPE_prueba', fecha_entrada: '2027-01-01' };
const PROYECTO_2026 = { ...PROYECTO, spreadsheet_row_id: 'ENERO_12', fecha_entrada: '2026-01-01' };
const LISTA = { obra: OBRA, archivos: [ARCHIVO], hayMas: false };
const BUSQUEDA = { obraId: ID3G, nombre: NOMBRE, anio: 2027 };
const NO_DISPONIBLE = { success: false, message: 'Archivo no disponible' };
const FALLA_DRIVE = 'Drive de prueba no disponible';
const VARIABLES = [...Object.keys(ENV), 'TALLER_PRODUCCION_B2', 'TALLER_B2_KEY_ID', 'TALLER_B2_KEY',
    'TALLER_B2_BUCKET', 'TALLER_B2_ENDPOINT', 'TALLER_B2_PREFIJO', 'TALLER_VENTAS_POR_ANIO', 'TALLER_PRODUCCION_POR_ANIO'];
const respuesta = (status = 200, cuerpo = LISTA) => Response.json(cuerpo, { status });
const rutaCalendario = (anio) => '/api/calendario/proyecto/ventas?' + new URLSearchParams({ nombre: NOMBRE, mes: 'ENERO', anio });
const rutaArchivo = (ventana, id = ID) => (ventana === 'calendario'
    ? '/api/calendario/proyecto/ventas/archivo/'
    : '/api/produccion/carpeta/archivo/') + S.idEnPantalla(id);
const rutaTablero = '/api/produccion/1/carpeta';

let solicitudes;
let consultas;
let registros;
const originales = [
    [globalThis, 'fetch'], [console, 'log'], [console, 'warn'], [console, 'error'],
    [ProduccionProyecto, 'findAll'], [ProduccionProyecto, 'findByPk'], [sequelize, 'query'], [servicioDrive, 'sincronizarProyecto']
].map(([objeto, clave]) => [objeto, clave, objeto[clave]]);

const ponerPuerta = (responder) => {
    globalThis.fetch = async (url, opciones) => {
        const direccion = new URL(url);
        solicitudes.push({ direccion, opciones });
        return responder(direccion, opciones);
    };
};

const ponerDrive = (listar = async () => { throw new Error(FALLA_DRIVE); }) => {
    limpiarCacheVentas();
    _ponerDriveParaPrueba({ files: {
        get: async ({ fields }) => {
            if (fields.includes('capabilities')) return { data: { capabilities: { canListChildren: true } } };
            throw new Error('Archivo de prueba fuera de Drive');
        },
        list: listar
    } });
};

// TAL-06 (10-dic-2026): Drive de prueba encuentra la carpeta de Ventas y devuelve un plano.
const ponerCarpetaVentasDrive = () => ponerDrive(async ({ q }) => ({ data: { files: q.includes('raiz_drive_prueba')
    ? [{ id: 'carpeta_drive_prueba', name: NOMBRE, mimeType: 'application/vnd.google-apps.folder' }]
    : [{ id: 'archivo_drive_prueba', name: 'DISENO.pdf', mimeType: 'application/pdf', size: '9' }]
} }));

const ponerProyecto = (proyecto, obraId = ID3G) => {
    ProduccionProyecto.findAll = async () => proyecto ? [proyecto] : [];
    ProduccionProyecto.findByPk = async () => proyecto;
    sequelize.query = async (sql, opciones) => {
        consultas.push({ sql, opciones });
        assert.match(sql, /^SELECT obra_id FROM produccion_proyectos/);
        return [[{ obra_id: obraId }]];
    };
};

beforeEach(() => {
    for (const v of VARIABLES) delete process.env[v];
    S._olvidarCacheVentas();
    S._olvidarPermitidos();
    solicitudes = [];
    consultas = [];
    registros = [];
    for (const metodo of ['log', 'warn', 'error']) console[metodo] = (...partes) => registros.push(partes.map(String).join(' '));
    ponerPuerta(() => respuesta());
    ponerDrive();
    ponerProyecto(PROYECTO);
    servicioDrive.sincronizarProyecto = async () => ({ success: false });
});

afterEach(() => {
    for (const v of VARIABLES) delete process.env[v];
    for (const [objeto, clave, original] of originales) objeto[clave] = original;
    limpiarCacheVentas();
    _ponerDriveParaPrueba(null);
    assert.equal(registros.some((linea) => linea.includes(LLAVE)), false);
});

const servidor = async (t) => {
    const app = express();
    app.get('/api/calendario/proyecto/ventas', obtenerCarpetaVentasProyecto);
    app.get('/api/calendario/proyecto/ventas/archivo/:archivoId', obtenerArchivoCarpetaVentas);
    app.get('/api/produccion/:id/carpeta', obtenerCarpetaProduccion);
    app.get('/api/produccion/carpeta/archivo/:archivoId', obtenerArchivoCarpetaProduccion);
    const local = await servir(app, 'archivos-ventas');
    t.after(local.cerrar);
    return (ruta) => local.pedir('GET', ruta);
};

// TAL-06 (10-dic-2026): las pruebas de orden controlan cada espera sin usar sockets ni demoras reales.
const aplazar = () => {
    let resolver;
    let rechazar;
    const promesa = new Promise((resolve, reject) => {
        resolver = resolve;
        rechazar = reject;
    });
    return { promesa, resolver, rechazar };
};

const llamarControlador = async (controlador, req) => {
    const salida = { status: 200 };
    await controlador(req, {
        status(codigo) { salida.status = codigo; return this; },
        json(cuerpo) { salida.json = cuerpo; return this; }
    });
    return salida;
};

// TAL-06 (10-dic-2026): se comprueba la bandera apagada aun donde no se pueden abrir sockets.
test('Con la bandera apagada los controladores entregan Drive y producción sin llamadas a Ventas ni al ID 3G', async () => {
    ponerCarpetaVentasDrive();
    const calendario = await llamarControlador(obtenerCarpetaVentasProyecto, {
        query: { nombre: NOMBRE, mes: 'ENERO', anio: '2027' }
    });
    const params = { id: String(PROYECTO.id) };
    const tablero = await llamarControlador(obtenerCarpetaProduccion, { params, query: { ventas: '1' } });
    assert.equal(calendario.status, 200);
    assert.equal(calendario.json.data.carpeta.id, 'carpeta_drive_prueba');
    assert.deepEqual(calendario.json.data.archivos.map((a) => a.id), ['archivo_drive_prueba']);
    assert.equal('avisoVentas' in calendario.json.data, false);
    assert.deepEqual(tablero, await llamarControlador(obtenerCarpetaProduccion, { params, query: {} }));
    assert.equal(tablero.status, 200);
    assert.deepEqual(tablero.json.data.archivos, []);
    assert.deepEqual(consultas, []);
    assert.deepEqual(solicitudes, []);
});

// TAL-06 (10-dic): la bandera apagada conserva las respuestas y tampoco cruza el ID de la obra.
test('La bandera viene apagada y salud solo agrega la pieza al encenderla', async () => {
    assert.equal(S.archivosVentasEncendida(), false);
    for (const valor of ['1', 'true', 'si', 'sí', 'on', 'encendida', ' SÍ ']) {
        assert.equal(S.archivosVentasEncendida({ [S.BANDERA_ARCHIVOS_VENTAS]: valor }), true);
    }
    for (const valor of ['', '0', 'false', 'apagada']) {
        assert.equal(S.archivosVentasEncendida({ [S.BANDERA_ARCHIVOS_VENTAS]: valor }), false);
    }
    assert.deepEqual((await banderasPlanta()).find((b) => b.nombre === S.BANDERA_ARCHIVOS_VENTAS),
        { nombre: S.BANDERA_ARCHIVOS_VENTAS, encendida: false });
    assert.equal(S.piezaArchivosVentas(), null);
    const antes = await cuerpoSalud({ detalle: true });
    assert.equal(antes.piezas.some((p) => p.id === 'archivos-ventas'), false);
    Object.assign(process.env, ENV, { TALLER_PRODUCCION_B2: '1' });
    const despues = await cuerpoSalud({ detalle: true });
    assert.equal(despues.banderas.find((b) => b.nombre === S.BANDERA_ARCHIVOS_VENTAS).encendida, true);
    assert.deepEqual(despues.piezas.at(-1), {
        id: 'archivos-ventas', nombre: 'Archivos de Ventas (2027)', estado: 'ok', mensaje: 'Configurada'
    });
    assert.equal(despues.piezas.at(-2).id, 'produccion-2027');
    assert.equal(JSON.stringify(despues).includes(LLAVE), false);
});

test('Apagada, calendario y tablero conservan sus cuerpos y llamadas anteriores', async (t) => {
    const get = await servidor(t);
    const carpeta = await get(rutaCalendario(2027));
    assert.equal(carpeta.status, 500);
    assert.equal(carpeta.texto, JSON.stringify({ success: false, message: FALLA_DRIVE }));
    for (const ventana of ['calendario', 'tablero']) {
        const archivo = await get(rutaArchivo(ventana));
        assert.equal(archivo.status, 404);
        assert.equal(archivo.texto, JSON.stringify(NO_DISPONIBLE));
    }
    const tablero = await get(rutaTablero);
    const conParametro = await get(rutaTablero + '?ventas=1');
    assert.equal(tablero.status, 200);
    assert.equal(conParametro.status, 200);
    assert.equal(conParametro.texto, tablero.texto);
    assert.deepEqual(tablero.json, { success: true, data: {
        proyecto: { id: 1, nombre: NOMBRE, fecha_entrada: '2027-01-01' },
        carpeta: null, archivos: [], ocultos: 0, mensaje: 'Este proyecto todavía no tiene carpeta en Drive'
    } });
    assert.deepEqual(consultas, []);
    assert.deepEqual(solicitudes, []);
});

// TAL-06 (10-dic-2026): si Drive encuentra la carpeta, el calendario conserva el JSON de siempre.
test('El calendario con Drive conserva la respuesta de siempre con la bandera apagada o para una obra de 2026', async (t) => {
    const get = await servidor(t);
    ponerCarpetaVentasDrive();
    const apagada2027 = await get(rutaCalendario(2027));
    assert.equal(apagada2027.status, 200);
    assert.deepEqual(apagada2027.json, { success: true, data: {
        proyecto: { id: PROYECTO.id, nombre: NOMBRE, fecha_entrada: PROYECTO.fecha_entrada },
        carpeta: {
            id: 'carpeta_drive_prueba', nombre: NOMBRE, ruta: NOMBRE,
            link: 'https://drive.google.com/drive/folders/carpeta_drive_prueba'
        },
        archivos: [{
            id: 'archivo_drive_prueba', nombre: 'DISENO.pdf', tipo: 'pdf', mimeType: 'application/pdf',
            subcarpeta: null, link: 'https://drive.google.com/file/d/archivo_drive_prueba/view',
            linkPreview: 'https://drive.google.com/file/d/archivo_drive_prueba/preview', thumbnail: null, tamaño: 9
        }],
        ocultos: 0
    } });

    ponerProyecto(PROYECTO_2026);
    const apagada2026 = await get(rutaCalendario(2026));
    Object.assign(process.env, ENV);
    const encendida2026 = await get(rutaCalendario(2026));
    assert.equal(apagada2026.status, 200);
    assert.equal(encendida2026.status, 200);
    assert.equal(encendida2026.texto, apagada2026.texto);
    assert.deepEqual(consultas, []);
    assert.deepEqual(solicitudes, []);
});

// TAL-06 (10-dic): las búsquedas no exponen datos ni repiten llamadas dentro de su caché.
test('Sin dirección HTTPS o sin llave se avisa y no sale ninguna petición', async () => {
    for (const env of [
        { ...ENV, VENTAS_URL: '' }, { ...ENV, LLAVE_HACIA_VENTAS: '' },
        { ...ENV, VENTAS_URL: 'http://ventas.ejemplo.invalid' }, { ...ENV, VENTAS_URL: 'https://' }
    ]) {
        const r = await S.listarArchivosObraVentas(BUSQUEDA, { env });
        assert.equal(r.estado, 'sin-configurar');
        assert.match(r.aviso, /VENTAS_URL y LLAVE_HACIA_VENTAS/);
        assert.equal(S.piezaArchivosVentas(env).estado, 'aviso');
        assert.equal(JSON.stringify(S.piezaArchivosVentas(env)).includes(LLAVE), false);
    }
    assert.deepEqual(S.configArchivosVentas({ ...ENV, VENTAS_URL: '  ' + URL_VENTAS + '///  ' }), {
        url: URL_VENTAS, llave: LLAVE, faltan: [], completa: true
    });
    assert.deepEqual(solicitudes, []);
});

test('El ID 3G usa una sola llave y comparte la lista durante 60 segundos', async () => {
    let momento = 0;
    const opciones = { env: ENV, ahora: () => momento };
    const [primera, segunda] = await Promise.all([
        S.listarArchivosObraVentas(BUSQUEDA, opciones),
        S.listarArchivosObraVentas(BUSQUEDA, opciones)
    ]);
    assert.equal(primera.estado, 'ok');
    assert.deepEqual(primera, segunda);
    assert.equal(solicitudes.length, 1);
    const { direccion, opciones: init } = solicitudes[0];
    assert.equal(direccion.origin, URL_VENTAS);
    assert.equal(direccion.pathname, '/api/sistemas/v1/archivos/obra');
    assert.deepEqual([...direccion.searchParams], [['id3g', ID3G]]);
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.headers.Authorization === 'Bearer ' + LLAVE, true);
    assert.equal(init.headers['X-3G-Origen'], 'planta');
    assert.equal(init.headers.Accept, 'application/json');
    assert.equal(init.signal instanceof AbortSignal, true);
    momento = 59999;
    await S.listarArchivosObraVentas(BUSQUEDA, opciones);
    assert.equal(solicitudes.length, 1);
    momento = 60000;
    await S.listarArchivosObraVentas(BUSQUEDA, opciones);
    assert.equal(solicitudes.length, 2);
});

// TAL-06 (10-dic-2026): una excepción compartida se avisa y deja volver a pedir de inmediato.
test('Una excepción al leer los archivos se comparte y permite reintentar sin esperar', async () => {
    Object.assign(process.env, ENV);
    const opciones = { ahora: () => 0 };
    const archivoConFalla = {
        ...ARCHIVO,
        get nombre() { throw new Error('Falla de prueba al leer el nombre'); }
    };
    ponerPuerta(() => ({ ok: true, json: async () => ({ ...LISTA, archivos: [archivoConFalla] }) }));

    const [primera, compartida] = await Promise.all([
        S.listarArchivosObraVentas(BUSQUEDA, opciones),
        S.listarArchivosObraVentas(BUSQUEDA, opciones)
    ]);
    assert.equal(primera.estado, 'error');
    assert.match(primera.aviso, /sin respuesta/);
    assert.strictEqual(compartida, primera);
    assert.equal(solicitudes.length, 1);
    const salud = S.piezaArchivosVentas();
    assert.equal(salud.estado, 'aviso');
    assert.match(salud.mensaje, /sin respuesta/);

    ponerPuerta(() => respuesta());
    const reintento = await S.listarArchivosObraVentas(BUSQUEDA, opciones);
    assert.equal(reintento.estado, 'ok');
    assert.equal(solicitudes.length, 2);
    assert.equal(S.piezaArchivosVentas().estado, 'ok');
});

test('La búsqueda por nombre recorta y solo vuelve al año anterior si falta la obra', async () => {
    ponerPuerta((u) => u.searchParams.get('anio') === '2027' ? respuesta(200, { obra: null, archivos: [] }) : respuesta());
    const nombre = NOMBRE + ' '.repeat(160) + 'OBRA DE PRUEBA';
    const busqueda = { nombre, obraId: 'ID INCORRECTO', anio: 2027 };
    const r = await S.listarArchivosObraVentas(busqueda, { env: ENV });
    assert.deepEqual(r.obra, OBRA);
    assert.deepEqual(solicitudes.map(({ direccion }) => [...direccion.searchParams]), [
        [['proyecto', nombre.slice(0, 200).trim()], ['anio', '2027']],
        [['proyecto', nombre.slice(0, 200).trim()], ['anio', '2026']]
    ]);
    await S.listarArchivosObraVentas({ ...busqueda, nombre: NOMBRE.toLowerCase() }, { env: ENV });
    assert.equal(solicitudes.length, 2);
    assert.equal((await S.listarArchivosObraVentas({ nombre: ' X ', anio: 2027 }, { env: ENV })).obra, null);
    assert.equal(solicitudes.length, 2);

    ponerPuerta(() => respuesta(200, { ...LISTA, archivos: [] }));
    await S.listarArchivosObraVentas({ ...busqueda, anio: 2028 }, { env: ENV });
    assert.equal(solicitudes.length, 3);
    ponerPuerta(() => respuesta(200, { obra: null, archivos: [] }));
    await S.listarArchivosObraVentas({ ...busqueda, anio: 2018 }, { env: ENV });
    assert.equal(solicitudes.length, 4);
});

test('Varias obras y fallas se avisan sin usar textos de Ventas y se guardan 15 segundos', async () => {
    let momento = 0;
    const opciones = { env: ENV, ahora: () => momento };
    for (const codigo of [409, 401, 403, 404, 421, 429, 502, 503, 'sin respuesta']) {
        S._olvidarCacheVentas();
        ponerPuerta(() => {
            if (codigo === 'sin respuesta') throw new Error(LLAVE);
            return respuesta(codigo, { error: LLAVE, candidatos: [OBRA] });
        });
        const antes = solicitudes.length;
        const r = await S.listarArchivosObraVentas({ nombre: NOMBRE, anio: 2027 }, opciones);
        assert.equal(r.estado, codigo === 409 ? 'varias' : 'error');
        assert.match(r.aviso, codigo === 409 ? /varias obras.*ID 3G/ : new RegExp(String(codigo)));
        assert.equal(JSON.stringify(r).includes(LLAVE), false);
        assert.equal(solicitudes.length, antes + 1);
        // TAL-06 (10-dic-2026): el 409 confirma que la conexión funciona.
        assert.equal(S.piezaArchivosVentas(ENV).estado, codigo === 409 ? 'ok' : 'aviso');
        assert.equal(S.piezaArchivosVentas(ENV).mensaje.includes(String(codigo)), codigo !== 409);
        momento += 14999;
        await S.listarArchivosObraVentas({ nombre: NOMBRE, anio: 2027 }, opciones);
        assert.equal(solicitudes.length, antes + 1);
        momento++;
        await S.listarArchivosObraVentas({ nombre: NOMBRE, anio: 2027 }, opciones);
        assert.equal(solicitudes.length, antes + 2);
    }
    assert.equal(registros.includes('[Archivos de Ventas] 401 proyecto'), true);
    ponerPuerta(() => respuesta());
    // TAL-06 (10-dic-2026): el último reintento también falló y abre otra pausa completa.
    momento += 15000;
    await S.listarArchivosObraVentas(BUSQUEDA, opciones);
    assert.equal(S.piezaArchivosVentas(ENV).estado, 'ok');
});

// TAL-06 (10-dic-2026): los pedidos sueltos se pueden encontrar por nombre y quedan en la caché del ID.
test('Si el ID no aparece, Ventas busca por el nombre recortado y el año, incluso el anterior', async () => {
    const nombre = NOMBRE + ' '.repeat(160) + 'OBRA DE PRUEBA';
    ponerPuerta((u) => u.searchParams.get('anio') === '2026'
        ? respuesta(200, { ...LISTA, obra: { ...OBRA, id3g: null, anio: 2026 } })
        : respuesta(200, { obra: null, archivos: [] }));

    const r = await S.listarArchivosObraVentas({ ...BUSQUEDA, nombre }, { env: ENV });
    assert.equal(r.estado, 'ok');
    assert.equal(r.obra.id3g, null);
    assert.equal(r.obra.anio, 2026);
    assert.deepEqual(r.archivos.map((a) => a.id), [S.idEnPantalla(ID)]);
    assert.deepEqual(solicitudes.map(({ direccion }) => [...direccion.searchParams]), [
        [['id3g', ID3G]],
        [['proyecto', nombre.slice(0, 200).trim()], ['anio', '2027']],
        [['proyecto', nombre.slice(0, 200).trim()], ['anio', '2026']]
    ]);
    assert.strictEqual(await S.listarArchivosObraVentas({ obraId: ID3G }, { env: ENV }), r);
    assert.equal(solicitudes.length, 3);
});

// TAL-06 (10-dic-2026): una obra con otro ID y una lista sin obra dejan el mismo aviso sin archivos.
test('Una obra con otro ID queda fuera del respaldo y una búsqueda sin obra avisa', async () => {
    const otraObra = { ...OBRA, id3g: '3G-27-000001' };
    for (const [busqueda, obra, peticiones] of [
        [BUSQUEDA, otraObra, 3],
        [BUSQUEDA, null, 3],
        [{ nombre: NOMBRE, anio: 2027 }, null, 2],
        [{ ...BUSQUEDA, nombre: ' X ' }, null, 1],
        [{ ...BUSQUEDA, anio: 2027.5 }, null, 1],
        [{ ...BUSQUEDA, anio: 2017 }, null, 1],
        [{ ...BUSQUEDA, anio: 2101 }, null, 1],
        [{ ...BUSQUEDA, anio: 2018 }, null, 2]
    ]) {
        S._olvidarCacheVentas();
        const antes = solicitudes.length;
        ponerPuerta((u) => respuesta(200, { ...LISTA, obra: u.searchParams.has('id3g') ? null : obra }));
        const r = await S.listarArchivosObraVentas(busqueda, { env: ENV });
        assert.equal(solicitudes.length, antes + peticiones);
        assert.deepEqual(r, {
            estado: 'ok', obra: null, archivos: [], ocultos: 0, hayMas: false,
            aviso: 'Ventas no tiene archivos ligados a esta obra.'
        });
        assert.equal(await S.abrirArchivoVentas(S.idEnPantalla(ID), { env: ENV }), null);
    }
});

// TAL-06 (10-dic-2026): el 409 del año anterior o del respaldo es un caso de datos y deja salud en ok.
test('El 409 deja salud en ok aunque llegue en el respaldo por nombre o en el año anterior', async () => {
    for (const [busqueda, anioVarias] of [
        [{ nombre: NOMBRE, anio: 2027 }, '2026'], [BUSQUEDA, '2027'], [BUSQUEDA, '2026']
    ]) {
        S._olvidarCacheVentas();
        ponerPuerta(() => respuesta(401));
        await S.listarArchivosObraVentas({ ...BUSQUEDA, obraId: '3G-27-000001' }, { env: ENV });
        assert.equal(S.piezaArchivosVentas(ENV).estado, 'aviso');
        ponerPuerta((u) => u.searchParams.get('anio') === anioVarias
            ? respuesta(409)
            : respuesta(200, { obra: null, archivos: [] }));
        const r = await S.listarArchivosObraVentas(busqueda, { env: ENV });
        assert.equal(r.estado, 'varias');
        assert.equal(r.aviso, busqueda.obraId
            ? 'Ventas no encontró esta obra por su ID 3G y tiene varias con ese nombre; no se puede saber cuál.'
            : 'Ventas tiene varias obras con ese nombre; hace falta el ID 3G de la obra para saber cuál.');
        assert.equal(solicitudes.at(-1).direccion.searchParams.get('anio'), anioVarias);
        assert.equal(S.piezaArchivosVentas(ENV).estado, 'ok');
    }
});

// TAL-06 (10-dic-2026): el límite de cuatro segundos cubre también la lectura de la lista.
test('El tope de la lista aborta la lectura del JSON a los 4000 ms', async (t) => {
    assert.equal(S.TOPE_LISTA_MS, 4000);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    ponerPuerta((_direccion, { signal }) => ({
        ok: true,
        json: () => new Promise((_resolver, rechazar) => {
            signal.addEventListener('abort', () => rechazar(signal.reason), { once: true });
        })
    }));
    const pendiente = S.listarArchivosObraVentas(BUSQUEDA, { env: ENV });
    await siguienteVuelta();
    const { signal } = solicitudes[0].opciones;
    t.mock.timers.tick(3999);
    assert.equal(signal.aborted, false);
    t.mock.timers.tick(1);
    assert.equal(signal.aborted, true);
    assert.match((await pendiente).aviso, /sin respuesta/);
});

// TAL-06 (10-dic-2026): otra obra usa la caché si la tiene y puede volver a pedir justo al vencer la pausa.
test('Una caída pausa obras distintas durante 15 segundos sin guardar sus avisos en caché', async () => {
    for (const codigo of [503, 429, 'sin respuesta']) {
        S._olvidarCacheVentas();
        let momento = 1000;
        const opciones = { env: ENV, ahora: () => momento };
        const guardada = { ...BUSQUEDA, obraId: '3G-27-000001' };
        const bloqueada = { ...BUSQUEDA, obraId: '3G-27-000002' };
        ponerPuerta(() => respuesta());
        const previa = await S.listarArchivosObraVentas(guardada, opciones);

        ponerPuerta(() => {
            if (codigo === 'sin respuesta') throw new Error('Red de prueba no disponible');
            return respuesta(codigo);
        });
        const fallo = await S.listarArchivosObraVentas(BUSQUEDA, opciones);
        const antes = solicitudes.length;
        assert.equal(fallo.estado, 'error');
        assert.match(fallo.aviso, new RegExp(String(codigo)));
        momento += 14999;
        assert.deepEqual(await S.listarArchivosObraVentas(bloqueada, opciones), fallo);
        assert.strictEqual(await S.listarArchivosObraVentas(guardada, opciones), previa);
        assert.equal(solicitudes.length, antes);

        momento++;
        ponerPuerta(() => respuesta());
        assert.equal((await S.listarArchivosObraVentas(bloqueada, opciones)).estado, 'ok');
        assert.equal(solicitudes.length, antes + 1);
    }
});

// TAL-06 (10-dic-2026): los 4xx ajenos a cuota no frenan otras listas y limpiar la caché quita la pausa.
test('Un 401, 403, 404, 409 o 421 deja pedir otra obra y el reinicio borra una pausa activa', async () => {
    const otraObra = { ...BUSQUEDA, obraId: '3G-27-000001' };
    const opciones = { env: ENV, ahora: () => 0 };
    for (const codigo of [401, 403, 404, 409, 421, 503]) {
        S._olvidarCacheVentas();
        ponerPuerta(() => respuesta(codigo));
        await S.listarArchivosObraVentas(BUSQUEDA, opciones);
        if (codigo === 503) S._olvidarCacheVentas();
        const antes = solicitudes.length;
        ponerPuerta(() => respuesta());
        assert.equal((await S.listarArchivosObraVentas(otraObra, opciones)).estado, 'ok');
        assert.equal(solicitudes.length, antes + 1);
    }
});

// TAL-06 (10-dic-2026): otra obra pudo empezar antes de la caída y llegar al respaldo durante la pausa.
test('La pausa también detiene el respaldo pendiente de otra obra y deja reintentar al vencer', async () => {
    let momento = 0;
    const opciones = { env: ENV, ahora: () => momento };
    const idPendiente = aplazar();
    const otraObra = { ...BUSQUEDA, obraId: '3G-27-000001' };
    ponerPuerta((u) => u.searchParams.get('id3g') === otraObra.obraId ? idPendiente.promesa : respuesta(503));
    const pendiente = S.listarArchivosObraVentas(otraObra, opciones);
    const fallo = await S.listarArchivosObraVentas(BUSQUEDA, opciones);
    momento = 14999;
    idPendiente.resolver(respuesta(200, { obra: null, archivos: [] }));
    assert.deepEqual(await pendiente, fallo);
    assert.equal(solicitudes.length, 2);

    // Si el aviso de la pausa se guardara en caché, la obra seguiría sin poder pedir a los 15 s.
    momento = 15000;
    ponerPuerta(() => respuesta());
    assert.equal((await S.listarArchivosObraVentas(otraObra, opciones)).estado, 'ok');
    assert.equal(solicitudes.length, 3);
});

test('El filtro cuenta lo reservado y da a cada archivo visible la forma de Drive', async () => {
    ponerPuerta(() => respuesta(200, { ...LISTA, hayMas: true, archivos: [
        ARCHIVO,
        { ...ARCHIVO, id: ID_2, tipo: 'FOTO_ESPACIO', nombre: 'Foto.webp', mime: 'image/webp', bytes: 0, de: 'CLIENTE' },
        { ...ARCHIVO, id: ID_3, tipo: 'COTIZACION' },
        { ...ARCHIVO, id: ID_4, nombre: 'COTIZACIÓN prueba.pdf' },
        { ...ARCHIVO, id: 'id-invalido', tipo: 'COTIZACION' }
    ] }));
    const r = await S.listarArchivosObraVentas(BUSQUEDA, { env: ENV });
    assert.equal(r.ocultos, 2);
    assert.equal(r.hayMas, true);
    assert.equal(r.aviso, 'Se enseñan los 200 archivos más nuevos de Ventas.');
    assert.deepEqual(r.archivos, [{
        id: S.idEnPantalla(ID), nombre: 'Diseño.pdf', tipo: 'pdf', mimeType: 'application/pdf', subcarpeta: 'Diseño',
        link: null, linkPreview: null, thumbnail: null, tamaño: 9, creado: SUBIDO, modificado: SUBIDO,
        categoria: 'ventas', almacen: 'ventas'
    }, {
        id: S.idEnPantalla(ID_2), nombre: 'Foto.webp', tipo: 'imagen', mimeType: 'image/webp',
        subcarpeta: 'Fotos del espacio · del cliente', link: null, linkPreview: null, thumbnail: null,
        tamaño: 0, creado: SUBIDO, modificado: SUBIDO, categoria: 'ventas', almacen: 'ventas'
    }]);
    assert.equal(S.leerIdVentas(S.idEnPantalla(ID)), ID);
    assert.equal(S.leerIdVentas('b2_' + ID), null);
    assert.equal(S.leerIdVentas('ven.ABC'), null);
    for (const id of [ID_3, ID_4, 'id-invalido']) assert.equal(await S.abrirArchivoVentas(S.idEnPantalla(id), { env: ENV }), null);
    assert.equal(solicitudes.length, 1);
});

// TAL-06 (10-dic): el calendario conserva Drive, puede rescatar la lista y deja las obras viejas como estaban.
test('Con el mes de 2027 se usa obra_id y Ventas rescata la respuesta si Drive falla', async (t) => {
    const get = await servidor(t);
    Object.assign(process.env, ENV);
    ponerPuerta(() => respuesta(200, { ...LISTA, hayMas: true }));
    const r = await get(rutaCalendario(2027));
    assert.equal(r.status, 200);
    assert.equal(r.json.data.archivos[0].id, S.idEnPantalla(ID));
    assert.deepEqual(r.json.data.carpeta, { id: null, nombre: NOMBRE, ruta: 'Ventas · ' + ID3G, link: null, almacen: 'ventas' });
    assert.equal(r.json.data.avisoVentas, 'No se pudo leer la carpeta de VENTAS en Drive. Se enseñan los 200 archivos más nuevos de Ventas.');
    assert.equal('mensaje' in r.json.data, false);
    assert.equal(consultas.length, 1);
    assert.equal(consultas[0].opciones.replacements.id, PROYECTO.id);
    assert.deepEqual([...solicitudes[0].direccion.searchParams], [['id3g', ID3G]]);

    S._olvidarCacheVentas();
    ponerPuerta(() => respuesta(503, { error: LLAVE }));
    const fallida = await get(rutaCalendario(2027));
    assert.equal(fallida.status, 500);
    assert.equal(fallida.texto, JSON.stringify({ success: false, message: FALLA_DRIVE }));
});

// TAL-06 (10-dic-2026): un cruce parecido sigue dando datos de producción, pero no presta su ID 3G.
test('El calendario solo usa el ID 3G con un nombre exacto después de normalizar', async () => {
    Object.assign(process.env, ENV);
    ponerCarpetaVentasDrive();
    const idAnterior = ID3G.replace('-27-', '-26-');
    const nombreCalendario = NOMBRE + ' / MTO';
    ponerProyecto(PROYECTO_2026, idAnterior);
    ponerPuerta((u) => u.searchParams.has('id3g')
        ? respuesta(200, {
            obra: { ...OBRA, id3g: idAnterior, anio: 2026 },
            archivos: [{ ...ARCHIVO, nombre: 'Diseño anterior.pdf' }]
        })
        : respuesta(200, { obra: { ...OBRA, nombre: nombreCalendario, id3g: null }, archivos: [] }));

    const query = { nombre: nombreCalendario, mes: 'ENERO', anio: '2027' };
    const parecida = await llamarControlador(obtenerCarpetaVentasProyecto, { query });
    assert.equal(parecida.status, 200);
    assert.equal(parecida.json.data.proyecto.nombre, PROYECTO_2026.nombre);
    assert.equal(parecida.json.data.carpeta.id, 'carpeta_drive_prueba');
    assert.deepEqual(parecida.json.data.archivos.map((a) => a.id), ['archivo_drive_prueba']);
    assert.deepEqual(consultas, []);
    assert.deepEqual(solicitudes.map(({ direccion }) => [...direccion.searchParams]), [
        [['proyecto', nombreCalendario], ['anio', '2027']]
    ]);

    const exacta = await llamarControlador(obtenerCarpetaVentasProyecto, {
        query: { ...query, nombre: NOMBRE.toLowerCase() }
    });
    assert.equal(exacta.status, 200);
    assert.equal(consultas.length, 1);
    assert.equal(consultas[0].opciones.replacements.id, PROYECTO_2026.id);
    assert.deepEqual([...solicitudes.at(-1).direccion.searchParams], [['id3g', idAnterior]]);
    assert.deepEqual(exacta.json.data.archivos.map((a) => a.id), ['archivo_drive_prueba', S.idEnPantalla(ID)]);
});

// TAL-06 (10-dic-2026): se deja avanzar la carpeta y su listado mientras Ventas sigue pendiente.
test('El calendario empieza Ventas en paralelo con la búsqueda y el listado de Drive', async () => {
    Object.assign(process.env, ENV);
    const carpeta = aplazar();
    const listado = aplazar();
    const ventas = aplazar();
    const arranques = [];
    const carpetaDrive = { data: { files: [{
        id: 'carpeta_drive_prueba', name: NOMBRE, mimeType: 'application/vnd.google-apps.folder'
    }] } };
    const listadoDrive = { data: { files: [] } };
    ponerDrive(({ q }) => {
        if (q.includes('raiz_drive_prueba')) {
            arranques.push('buscar carpeta');
            return carpeta.promesa;
        }
        arranques.push('listar archivos');
        return listado.promesa;
    });
    ponerPuerta(() => {
        arranques.push('pedir Ventas');
        return ventas.promesa;
    });

    const query = { nombre: NOMBRE, mes: 'ENERO', anio: '2027' };
    const pendiente = llamarControlador(obtenerCarpetaVentasProyecto, { query });
    try {
        await siguienteVuelta();
        assert.deepEqual(arranques, ['buscar carpeta', 'pedir Ventas']);
        carpeta.resolver(carpetaDrive);
        await siguienteVuelta();
        assert.deepEqual(arranques, ['buscar carpeta', 'pedir Ventas', 'listar archivos']);
        listado.resolver(listadoDrive);
        ventas.resolver(respuesta());
        const r = await pendiente;
        assert.equal(r.status, 200);
        assert.equal(r.json.data.carpeta.id, 'carpeta_drive_prueba');
        assert.deepEqual(r.json.data.archivos.map((a) => a.id), [S.idEnPantalla(ID)]);
    } finally {
        carpeta.resolver(carpetaDrive);
        listado.resolver(listadoDrive);
        ventas.resolver(respuesta());
        await pendiente;
    }
});

// TAL-06 (10-dic-2026): si producción tarda, Drive puede terminar sin esperar el cruce del proyecto.
test('El calendario puede listar Drive antes de que producción entregue el proyecto', async () => {
    Object.assign(process.env, ENV);
    const proyecto = aplazar();
    ProduccionProyecto.findAll = () => proyecto.promesa;
    const carpetasLeidas = [];
    ponerDrive(({ q }) => {
        carpetasLeidas.push(q);
        return { data: { files: q.includes('raiz_drive_prueba')
            ? [{ id: 'carpeta_drive_prueba', name: NOMBRE, mimeType: 'application/vnd.google-apps.folder' }]
            : [] } };
    });

    const query = { nombre: NOMBRE, mes: 'ENERO', anio: '2027' };
    const pendiente = llamarControlador(obtenerCarpetaVentasProyecto, { query });
    try {
        await siguienteVuelta();
        assert.equal(carpetasLeidas.length, 2);
        assert.match(carpetasLeidas[1], /carpeta_drive_prueba/);
        assert.deepEqual(consultas, []);
        assert.deepEqual(solicitudes, []);
    } finally {
        proyecto.resolver([PROYECTO]);
        await pendiente;
    }
    assert.equal((await pendiente).status, 200);
    assert.equal(solicitudes.length, 1);
});

test('El año del calendario, la llave y la fecha de entrada deciden cuándo consultar a Ventas', async (t) => {
    const get = await servidor(t);
    Object.assign(process.env, ENV);
    ponerProyecto(PROYECTO_2026);
    assert.equal((await get(rutaCalendario(2026))).status, 500);
    assert.deepEqual(solicitudes, []);
    assert.deepEqual(consultas, []);

    ponerProyecto(PROYECTO);
    // TAL-06 (10-dic-2026): se distingue la columna faltante de una falla inesperada de la consulta.
    sequelize.query = async () => {
        throw Object.assign(new Error('Columna de prueba no disponible'), { original: { code: '42703' } });
    };
    assert.equal((await get(rutaCalendario(2026))).status, 200);
    assert.deepEqual([...solicitudes[0].direccion.searchParams], [['proyecto', NOMBRE], ['anio', '2026']]);
    assert.equal(S.anioDeObra(PROYECTO), 2027);
    assert.equal(S.anioDeObra({ fecha_entrada: '2027-02-30' }, new Date(2026, 11, 10)), 2026);
    assert.equal(S.anioDeObra(null, new Date(2026, 11, 10)), 2026);
});

test('La unión conserva el orden y omite solo lo que ya está en Drive con nombre y tamaño iguales', () => {
    const deDrive = { nombre: '  DISEÑO.PDF  ', tamaño: 9 };
    const distinta = S.archivoEnPantalla({ ...ARCHIVO, id: ID_2, bytes: 10 });
    const sinTamañoDrive = { nombre: 'Foto.jpg', tamaño: null };
    const sinTamañoVentas = S.archivoEnPantalla({ ...ARCHIVO, id: ID_3, nombre: 'Foto.jpg', bytes: null });
    const original = { carpeta: { id: 'carpeta_prueba' }, archivos: [deDrive, sinTamañoDrive], ocultos: 3 };
    const r = S.juntarConDrive(original, {
        obra: OBRA, archivos: [S.archivoEnPantalla(ARCHIVO), distinta, sinTamañoVentas], ocultos: 2, aviso: 'Aviso de prueba'
    });
    assert.deepEqual(r, {
        carpeta: original.carpeta, archivos: [deDrive, sinTamañoDrive, distinta, sinTamañoVentas], ocultos: 5, avisoVentas: 'Aviso de prueba'
    });
    assert.deepEqual(original.archivos, [deDrive, sinTamañoDrive]);
    assert.equal(original.ocultos, 3);
});

test('El calendario conserva su carpeta de Drive y el duplicado omitido queda fuera de las descargas', async (t) => {
    Object.assign(process.env, ENV);
    const get = await servidor(t);
    ponerCarpetaVentasDrive();
    ponerPuerta(() => respuesta(200, { ...LISTA, archivos: [ARCHIVO, { ...ARCHIVO, id: ID_2, nombre: 'Medidas.pdf', tipo: 'MEDIDAS' }] }));
    const r = await get(rutaCalendario(2027));
    assert.equal(r.status, 200);
    assert.equal(r.json.data.carpeta.id, 'carpeta_drive_prueba');
    assert.deepEqual(r.json.data.archivos.map((a) => a.id), ['archivo_drive_prueba', S.idEnPantalla(ID_2)]);
    assert.equal((await get(rutaArchivo('calendario'))).status, 404);
    assert.equal(solicitudes.length, 1);
});

// TAL-06 (10-dic-2026): una excepción al preparar la lista de Ventas deja disponible la carpeta de Drive.
test('El calendario muestra Drive con aviso si la lista de Ventas lanza y conserva el 500 si también falla Drive', async (t) => {
    const get = await servidor(t);
    ponerCarpetaVentasDrive();
    const base = await get(rutaCalendario(2027));
    assert.equal(base.status, 200);
    assert.equal(base.json.data.carpeta.id, 'carpeta_drive_prueba');
    assert.equal(base.json.data.archivos[0].id, 'archivo_drive_prueba');

    Object.assign(process.env, ENV);
    ponerPuerta(() => respuesta(200, { ...LISTA, archivos: [{ ...ARCHIVO, nombre: { toString: null } }] }));
    const conAviso = await get(rutaCalendario(2027));
    assert.equal(conAviso.status, 200);
    assert.deepEqual(conAviso.json, { success: true, data: {
        ...base.json.data,
        avisoVentas: 'No se pudieron leer los archivos de Ventas (sin respuesta). Intenta en un momento.'
    } });
    assert.equal(solicitudes.length, 1);

    ponerDrive();
    const sinDrive = await get(rutaCalendario(2027));
    assert.equal(sinDrive.status, 500);
    assert.equal(sinDrive.texto, JSON.stringify({ success: false, message: FALLA_DRIVE }));
});

// TAL-06 (10-dic): solo se descarga lo que llegó a la lista y el contenido se sirve con cabeceras seguras.
test('Las dos rutas sirven el cuerpo íntegro y solo permiten los archivos listados', async (t) => {
    const get = await servidor(t);
    Object.assign(process.env, ENV);
    for (const ventana of ['calendario', 'tablero']) {
        const r = await get(rutaArchivo(ventana));
        assert.equal(r.status, 404);
        assert.deepEqual(r.json, NO_DISPONIBLE);
    }
    assert.deepEqual(solicitudes, []);
    await S.listarArchivosObraVentas(BUSQUEDA);
    ponerPuerta((direccion) => {
        assert.equal(direccion.pathname, '/api/sistemas/v1/archivos/' + ID + '/contenido');
        return new Response('PDF prueba', { headers: { 'Content-Type': 'APPLICATION/PDF; valor=prueba', 'Content-Length': '10' } });
    });
    for (const ventana of ['calendario', 'tablero']) {
        const r = await get(rutaArchivo(ventana));
        assert.equal(r.status, 200);
        assert.equal(r.texto, 'PDF prueba');
        assert.equal(r.headers['content-type'], 'application/pdf');
        assert.equal(r.headers['content-disposition'], "inline; filename*=UTF-8''Dise%C3%B1o.pdf");
        assert.equal(r.headers['x-content-type-options'], 'nosniff');
        assert.equal(r.headers['cache-control'], 'private, max-age=300');
        assert.equal(r.headers['content-length'], '10');
    }
    for (const tipo of ['image/svg+xml', 'text/html']) {
        ponerPuerta(() => new Response('archivo de prueba', { headers: { 'Content-Type': tipo } }));
        const r = await get(rutaArchivo('calendario'));
        assert.equal(r.status, 200);
        assert.equal(r.headers['content-type'], 'application/octet-stream');
        assert.equal(r.headers['content-length'], undefined);
    }
    ponerPuerta(() => respuesta(404, { error: LLAVE }));
    const borrado = await get(rutaArchivo('tablero'));
    assert.equal(borrado.status, 404);
    assert.deepEqual(borrado.json, NO_DISPONIBLE);
    ponerPuerta(() => respuesta(503, { error: LLAVE }));
    const fallido = await get(rutaArchivo('calendario'));
    assert.equal(fallido.status, 502);
    assert.deepEqual(fallido.json, { success: false, message: 'Ventas no entregó el archivo' });
});

// TAL-06 (10-dic-2026): que una descarga ya no exista no causa un aviso en salud.
test('Un 404 de contenido deja salud en ok y un 503 se sigue anotando', async () => {
    await S.listarArchivosObraVentas(BUSQUEDA, { env: ENV });
    const id = S.idEnPantalla(ID);
    ponerPuerta(() => respuesta(404));
    assert.equal(await S.abrirArchivoVentas(id, { env: ENV }), null);
    assert.equal(S.piezaArchivosVentas(ENV).estado, 'ok');

    ponerPuerta(() => respuesta(503));
    await assert.rejects(S.abrirArchivoVentas(id, { env: ENV }), { codigo: 'ventas', status: 503 });
    assert.equal(S.piezaArchivosVentas(ENV).estado, 'aviso');
    assert.match(S.piezaArchivosVentas(ENV).mensaje, /503/);
});

test('Una descarga con 429 reintenta solo una vez', async () => {
    await S.listarArchivosObraVentas(BUSQUEDA, { env: ENV });
    const opciones = { env: ENV, tiempos: { reintento: 1 } };
    let intentos = 0;
    ponerPuerta(() => ++intentos === 1
        ? new Response(null, { status: 429, headers: { 'Retry-After': '30' } })
        : new Response('PDF prueba'));
    const archivo = await S.abrirArchivoVentas(S.idEnPantalla(ID), opciones);
    const partes = [];
    for await (const parte of archivo.stream) partes.push(parte);
    assert.equal(Buffer.concat(partes).toString(), 'PDF prueba');
    assert.equal(intentos, 2);
    intentos = 0;
    ponerPuerta(() => { intentos++; return new Response(null, { status: 429, headers: { 'Retry-After': '0' } }); });
    await assert.rejects(S.abrirArchivoVentas(S.idEnPantalla(ID), opciones), { codigo: 'ventas', status: 429 });
    assert.equal(intentos, 2);
});

test('Tres descargas ocupan la cola, la siguiente espera su turno y otra puede agotar su espera', async (t) => {
    await S.listarArchivosObraVentas(BUSQUEDA, { env: ENV });
    ponerPuerta(() => new Response(new ReadableStream()));
    const abiertas = [];
    const abrir = async (cola = 5000) => {
        const archivo = await S.abrirArchivoVentas(S.idEnPantalla(ID), { env: ENV, tiempos: { cola } });
        abiertas.push(archivo.stream);
        return archivo.stream;
    };
    t.after(async () => {
        await Promise.all(abiertas.filter((s) => !s.closed).map((s) => {
            const cierre = once(s, 'close');
            s.destroy();
            return cierre;
        }));
    });
    const [primera] = await Promise.all([abrir(), abrir(), abrir()]);
    const cuarta = abrir();
    await siguienteVuelta();
    assert.equal(solicitudes.length, 4); // Una lista y tres descargas activas.
    await assert.rejects(abrir(1), { codigo: 'ocupado' });
    assert.equal(solicitudes.length, 4);
    primera.destroy();
    await cuarta;
    assert.equal(solicitudes.length, 5);
    assert.equal(solicitudes[1].opciones.signal.aborted, true);
});

test('El tiempo sin datos corta el stream y aborta el cuerpo en Ventas', async () => {
    await S.listarArchivosObraVentas(BUSQUEDA, { env: ENV });
    ponerPuerta(() => new Response(new ReadableStream()));
    const { stream } = await S.abrirArchivoVentas(S.idEnPantalla(ID), { env: ENV, tiempos: { sinDatos: 1 } });
    const cierre = new Promise((resolver) => stream.once('close', resolver));
    await assert.rejects(once(stream, 'end'), { codigo: 'ventas' });
    await cierre;
    assert.equal(solicitudes.at(-1).opciones.signal.aborted, true);
});

// TAL-06 (10-dic): solo el tablero con la opción pide Ventas y su carpeta mantiene la forma de producción.
test('El tablero agrega Ventas con ?ventas=1 y conserva carpeta, archivos y mensaje de producción', async (t) => {
    Object.assign(process.env, ENV);
    const get = await servidor(t);
    const sinVentas = await get(rutaTablero);
    assert.deepEqual(solicitudes, []);
    assert.deepEqual(consultas, []);
    const conVentas = await get(rutaTablero + '?ventas=1');
    assert.equal(conVentas.status, 200);
    assert.equal(conVentas.json.data.carpeta, null);
    assert.equal(conVentas.json.data.mensaje, sinVentas.json.data.mensaje);
    assert.equal(conVentas.json.data.archivos[0].categoria, 'ventas');
    assert.equal(consultas.length, 1);
    assert.equal(solicitudes.length, 1);

    S._olvidarCacheVentas();
    ponerPuerta(() => respuesta(401, { error: LLAVE }));
    const fallida = await get(rutaTablero + '?ventas=1');
    const { avisoVentas, ...data } = fallida.json.data;
    assert.match(avisoVentas, /401/);
    assert.deepEqual(data, sinVentas.json.data);
    assert.equal(fallida.texto.includes(LLAVE), false);

    ponerProyecto(PROYECTO_2026);
    const vieja = await get(rutaTablero + '?ventas=1');
    assert.equal(vieja.texto, (await get(rutaTablero)).texto);
    assert.equal(consultas.length, 2);
    assert.equal(solicitudes.length, 2);
});

test('El tablero suma Ventas tanto a la rama de Drive como a la de B2', async (t) => {
    Object.assign(process.env, ENV);
    const get = await servidor(t);
    ponerProyecto({ ...PROYECTO, drive_folder_id: 'carpeta_de_produccion_prueba' });
    ponerDrive(async () => ({ data: { files: [{
        id: 'plano_drive_prueba', name: 'Plano de prueba.pdf', mimeType: 'application/pdf', size: '4'
    }] } }));
    for (const conB2 of [false, true]) {
        // En la rama B2, sin configuración de almacén, la carpeta ligada sigue enseñando Drive.
        process.env.TALLER_PRODUCCION_B2 = conB2 ? '1' : '';
        const base = await get(rutaTablero);
        const extra = await get(rutaTablero + '?ventas=1');
        assert.equal(base.status, 200);
        assert.equal(extra.status, 200);
        assert.deepEqual(extra.json.data.carpeta, base.json.data.carpeta);
        assert.equal(extra.json.data.carpeta.almacen, conB2 ? 'b2' : undefined);
        assert.equal(extra.json.data.aviso, base.json.data.aviso);
        assert.deepEqual(extra.json.data.archivos.slice(0, -1), base.json.data.archivos);
        assert.equal(extra.json.data.archivos.at(-1).categoria, 'ventas');
    }
});

// TAL-06 (10-dic-2026): una lista de Ventas adelantada solo habilita archivos si producción la entrega.
test('El tablero pide Ventas durante el listado de producción y un 500 deja sus archivos sin permiso', async () => {
    Object.assign(process.env, ENV);
    ponerProyecto({ ...PROYECTO, drive_folder_id: 'carpeta_produccion_paralela_prueba' });
    const listado = aplazar();
    const ventas = aplazar();
    const arranques = [];
    ponerDrive(() => {
        arranques.push('listar producción');
        return listado.promesa;
    });
    ponerPuerta(() => {
        arranques.push('pedir Ventas');
        return ventas.promesa;
    });

    const params = { id: String(PROYECTO.id) };
    const pendiente = llamarControlador(obtenerCarpetaProduccion, { params, query: { ventas: '1' } });
    try {
        await siguienteVuelta();
        assert.deepEqual(new Set(arranques), new Set(['listar producción', 'pedir Ventas']));
        assert.equal(solicitudes.length, 1);
        ventas.resolver(respuesta());
        await siguienteVuelta();
        listado.rechazar(new Error(FALLA_DRIVE));
        const r = await pendiente;
        assert.equal(r.status, 500);
        const archivo = await llamarControlador(obtenerArchivoCarpetaProduccion, {
            params: { archivoId: S.idEnPantalla(ID) }
        });
        assert.deepEqual(archivo, { status: 404, json: NO_DISPONIBLE });
        assert.equal(solicitudes.length, 1);
    } finally {
        ventas.resolver(respuesta());
        listado.resolver({ data: { files: [] } });
        await pendiente;
    }
});

// TAL-06 (10-dic-2026): la lectura del ID puede fallar cuando la respuesta de producción ya salió.
test('El tablero atiende un rechazo tardío de Ventas después del 500 de producción', async () => {
    Object.assign(process.env, ENV);
    const obraId = aplazar();
    let inicioId = false;
    sequelize.query = () => {
        inicioId = true;
        return obraId.promesa;
    };
    servicioDrive.sincronizarProyecto = async () => { throw new Error(FALLA_DRIVE); };

    try {
        const r = await llamarControlador(obtenerCarpetaProduccion, {
            params: { id: String(PROYECTO.id) }, query: { ventas: '1' }
        });
        assert.equal(r.status, 500);
        assert.equal(inicioId, true);
        obraId.rechazar(new Error('Falló la lectura del ID 3G de prueba'));
        await siguienteVuelta();
        assert.deepEqual(solicitudes, []);
    } finally {
        obraId.resolver([[]]);
    }
});

// TAL-06 (10-dic-2026): si falla la lectura del ID 3G, el tablero todavía entrega los planos de producción.
test('El tablero conserva su carpeta y archivos de producción si falla la consulta del ID 3G', async (t) => {
    const get = await servidor(t);
    Object.assign(process.env, ENV);
    ponerProyecto({ ...PROYECTO, drive_folder_id: 'carpeta_de_produccion_prueba' });
    ponerDrive(async () => ({ data: { files: [{
        id: 'plano_drive_prueba', name: 'Plano de prueba.pdf', mimeType: 'application/pdf', size: '4'
    }] } }));
    const base = await get(rutaTablero);
    assert.equal(base.status, 200);
    assert.equal(base.json.data.carpeta.id, 'carpeta_de_produccion_prueba');
    assert.equal(base.json.data.archivos[0].id, 'plano_drive_prueba');

    sequelize.query = async () => { throw new Error('Falló la lectura del ID 3G de prueba'); };
    const conAviso = await get(rutaTablero + '?ventas=1');
    assert.equal(conAviso.status, 200);
    assert.deepEqual(conAviso.json, { success: true, data: {
        ...base.json.data,
        avisoVentas: 'No se pudieron leer los archivos de Ventas (sin respuesta). Intenta en un momento.'
    } });
    assert.deepEqual(solicitudes, []);
});
