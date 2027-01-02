// 2-ene-2027 · Probar googleapis de verdad contra una puerta local sin datos ni accesos de producción.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import { test, beforeEach, afterEach } from 'node:test';
import { format } from 'node:util';
import { google } from 'googleapis';
import { Op } from 'sequelize';
import { clienteHojas, ErrorHojas, _olvidarFallas } from '../src/services/clienteHojas.service.js';
import { obtenerComentariosPorHoja } from '../src/services/calendarioComentarios.service.js';
import * as calendario from '../src/services/googleSheets.service.js';
import * as indice from '../src/services/produccionSheets.service.js';
import { leerCitasMesAnterior } from '../src/services/fechaInstalacion.service.js';
import { refrescarTaller2027 } from '../src/jobs/sincronizarSheets.job.js';
import { ProduccionProyecto } from '../src/models/index.js';
import { cuerpoSalud } from '../src/utils/revisarConfig.js';
import { MESES } from '../src/utils/aniosTaller.js';

// 2-ene-2027 · Los libros y el permiso se inventan para cada prueba. Ningún intento puede salir a Google.
const fabricas = /** @type {{ drive: Function, sheets: Function }} */ (google);
const libro = randomUUID();
const permiso = randomUUID();
const prefijo = '/api/sistemas/v1/hojas/';
beforeEach(/** @param {import('node:test').TestContext} t */ t => {
    Object.assign(process.env, {
        HOJAS_PROPIAS: '1', OPERACION_URL: 'http://localhost/', LLAVE_HACIA_OPERACION: permiso,
        TALLER_CALENDARIO_POR_ANIO: `2026=${libro}`, TALLER_INDICE_POR_ANIO: `2026=${libro}`,
        TALLER_2027_SIN_DRIVE: '', TALLER_AGENDA_OPERACION: '', EMPATE_POR_OBRA: '', TALLER_RESPETAR_EDICIONES_MANUALES: ''
    });
    _olvidarFallas();
    const prohibido = () => { throw new Error('Se intentó salir a Google'); };
    const externas = [t.mock.method(fabricas, 'drive', prohibido), t.mock.method(https, 'request', prohibido),
        t.mock.method(google.auth.OAuth2.prototype, 'refreshAccessToken', prohibido)];
    t.after(() => externas.forEach(fn => assert.equal(fn.mock.callCount(), 0)));
});
afterEach(() => {
    calendario._ponerSheetsParaPrueba(null);
    indice._ponerSheetsParaPrueba(null);
});

// 2-ene-2027 · El servidor comprueba lo que llega por HTTP, incluidas las peticiones que Planta no usa para escribir.
test('la biblioteca conserva ruta, cabeceras y cuerpos de Sheets v4 en localhost', async t => {
    const recibidas = [];
    const servidor = http.createServer(async (req, res) => {
        let cuerpo = '';
        for await (const parte of req) cuerpo += parte;
        recibidas.push({
            metodo: req.method, url: new URL(req.url, 'http://localhost'), cuerpo: cuerpo && JSON.parse(cuerpo),
            autorizado: req.headers.authorization === `Bearer ${permiso}`, origen: req.headers['x-3g-origen']
        });
        res.setHeader('Content-Type', 'application/json');
        // 2-ene-2027 · También devolver errores en el formato v4 por el mismo servidor.
        const rango = recibidas.at(-1).url.searchParams.get('ranges');
        if (rango === 'ERROR!A404' || rango === 'ERROR!A503') {
            const code = Number(rango.slice(-3));
            res.statusCode = code;
            res.end(JSON.stringify({ error: { code, message: 'Prueba de lectura', status: code === 404 ? 'NOT_FOUND' : 'UNAVAILABLE' } }));
            return;
        }
        res.end(JSON.stringify({ spreadsheetId: libro }));
    });
    servidor.listen(0, 'localhost');
    await once(servidor, 'listening');
    t.after(() => servidor.close());
    const direccion = servidor.address();
    assert.ok(direccion && typeof direccion !== 'string');
    const base = `http://localhost:${direccion.port}`;
    process.env.OPERACION_URL = base + '/';
    const enviar = globalThis.fetch;
    const destinos = [];
    t.mock.method(globalThis, 'fetch', (url, opciones) => {
        destinos.push(url.origin);
        assert.equal(url.origin, base);
        return enviar(url, opciones);
    });
    const { spreadsheets: hojas } = await clienteHojas();
    const hoja = { spreadsheetId: libro };
    const rango = { ...hoja, range: 'ABRIL!A1:B2' };
    const valores = { values: [['prueba']] };
    const lote = { data: [{ range: rango.range, ...valores }], valueInputOption: 'RAW' };
    const cambios = { requests: [] };
    assert.equal((await hojas.get(hoja)).data.spreadsheetId, libro);
    await hojas.values.get(rango);
    await hojas.values.batchGet({ ...hoja, ranges: [rango.range, 'MAYO!C1'] });
    await hojas.values.update({ ...rango, valueInputOption: 'RAW', requestBody: valores });
    await hojas.values.batchUpdate({ ...hoja, requestBody: lote });
    await hojas.batchUpdate({ ...hoja, requestBody: cambios });
    await hojas.values.append({ ...rango, valueInputOption: 'RAW', requestBody: valores });
    await hojas.values.clear({ ...rango, requestBody: {} });
    const raiz = `${prefijo}v4/spreadsheets/${libro}`;
    const celdas = `${raiz}/values/${rango.range}`;
    assert.deepEqual(recibidas.map(r => [r.metodo, decodeURIComponent(r.url.pathname), r.cuerpo]), [
        ['GET', raiz, ''], ['GET', celdas, ''], ['GET', raiz + '/values:batchGet', ''],
        ['PUT', celdas, valores], ['POST', raiz + '/values:batchUpdate', lote],
        ['POST', raiz + ':batchUpdate', cambios], ['POST', celdas + ':append', valores], ['POST', celdas + ':clear', {}]
    ]);
    assert.deepEqual(recibidas[2].url.searchParams.getAll('ranges'), [rango.range, 'MAYO!C1']);
    assert.equal(recibidas[3].url.searchParams.get('valueInputOption'), 'RAW');
    // 2-ene-2027 · Un 404 no se repite y un 503 conserva su código después de dos reintentos.
    for (const code of [404, 503]) {
        const antes = recibidas.length;
        await assert.rejects(hojas.get({ ...hoja, ranges: [`ERROR!A${code}`] }), { code });
        assert.equal(recibidas.length - antes, code === 404 ? 1 : 3);
    }
    assert.ok(recibidas.every(r => r.origen === 'planta' && r.autorizado));
    assert.deepEqual(destinos, recibidas.map(() => base));
});

// 2-ene-2027 · Probar sin esperas largas los fallos de red y la protección de los registros.
test('404 y 503 llegan con código, solo GET se reintenta y la llave no sale en errores ni registros', async t => {
    const mensajes = [];
    for (const nivel of /** @type {const} */ (['log', 'warn', 'error'])) t.mock.method(console, nivel, (...args) => mensajes.push(format(...args)));
    let codigo;
    let llamadas = 0;
    t.mock.method(globalThis, 'fetch', async (url, opciones) => {
        llamadas++;
        assert.equal(url.hostname, 'localhost');
        assert.equal(opciones.redirect, 'manual');
        if (!codigo) throw new Error(permiso);
        return Response.json({ error: { code: codigo, message: `Falla ${permiso}`, status: 'ERROR' } }, { status: codigo });
    });
    const { spreadsheets: hojas } = await clienteHojas();
    const q = { spreadsheetId: libro, range: 'ENERO!A1', requestBody: { values: [['prueba']] } };
    for (codigo of [404, 401, 503, 0]) {
        llamadas = 0;
        await assert.rejects(indice.leerProyectosProduccion('ENERO', { anio: 2026 }), error => {
            assert.ok(error instanceof ErrorHojas);
            assert.equal(error.code, codigo || 503);
            assert.equal(error.response.status, codigo || 503);
            assert.ok(!format(error).includes(permiso));
            return true;
        });
        assert.equal(llamadas, codigo && codigo < 500 ? 1 : 3);
    }
    codigo = 503;
    llamadas = 0;
    await assert.rejects(leerCitasMesAnterior('2027-01-05'), { code: 503 });
    assert.equal(llamadas, 3);
    for (const metodo of ['update', 'batchUpdate', 'append']) {
        llamadas = 0;
        await assert.rejects(hojas.values[metodo](q), { code: 503 });
        assert.equal(llamadas, 1);
    }
    assert.ok(!mensajes.join('').includes(permiso));
});

// 2-ene-2027 · Aun sin acceso a hojas el backend puede dar el diagnóstico.
test('salud indica el modo y cada variable faltante, sin consultar la red', async t => {
    const red = t.mock.method(globalThis, 'fetch', () => { throw new Error('sin red'); });
    for (const campo of ['OPERACION_URL', 'LLAVE_HACIA_OPERACION']) {
        const previo = process.env[campo];
        process.env[campo] = '';
        const salud = await cuerpoSalud({ detalle: true });
        const pieza = salud.piezas.find(p => p.id === 'hojas');
        assert.equal(pieza.estado, 'aviso');
        assert.match(pieza.mensaje, new RegExp(campo));
        assert.ok(!JSON.stringify(salud).includes(permiso));
        await assert.rejects(clienteHojas(), new RegExp(campo));
        process.env[campo] = previo;
    }
    const salud = await cuerpoSalud({ detalle: true });
    assert.equal(salud.piezas.find(p => p.id === 'hojas').mensaje, 'Operación');
    // 2-ene-2027 · La terminal consulta los festivos por separado al preparar el detalle.
    assert.ok(red.mock.calls.every(c => !String(c.arguments[0]).includes(prefijo)));
});

// 2-ene-2027 · Salud enseña la última falla de una lectura real. La olvida cuando ese mismo libro se vuelve a leer.
test('salud recuerda la lectura que rechazó Operación, por libro y sin otra petición', async t => {
    for (const nivel of /** @type {const} */ (['warn', 'error'])) t.mock.method(console, nivel, () => {});
    let permitidos = [];
    const red = t.mock.method(globalThis, 'fetch', async url => {
        if (!url.pathname?.startsWith(prefijo)) throw new Error('sin red');
        if (!permitidos.some(l => url.pathname.includes(l))) {
            return Response.json({ error: { code: 403, message: `Libro no permitido ${permiso}`, status: 'PERMISSION_DENIED' } }, { status: 403 });
        }
        return Response.json(url.pathname.includes('/comentarios/') ? { comentarios: [] } : { values: [['OBRA FICTICIA']] });
    });
    const consultas = () => red.mock.calls.filter(c => c.arguments[0].pathname?.startsWith(prefijo)).length;
    const pieza = async () => (await cuerpoSalud({ detalle: true })).piezas.find(p => p.id === 'hojas');
    assert.equal((await pieza()).estado, 'ok');

    await assert.rejects(indice.leerProyectosProduccion('ENERO', { anio: 2026 }), { code: 403 });
    const antes = consultas();
    const indiceRechazado = await pieza();
    assert.equal(consultas(), antes);
    assert.equal(indiceRechazado.estado, 'aviso');
    assert.match(indiceRechazado.mensaje, /no entregó las hojas en la última lectura \(403, \d{4}-\d\d-\d\d \d\d:\d\d\)\. Revisa HOJAS_LIBROS_PLANTA/);
    assert.ok(!indiceRechazado.mensaje.includes(permiso) && !indiceRechazado.mensaje.includes(libro));

    // 2-ene-2027 · Otro libro rechazado sigue a la vista aunque el Índice ya se lea bien.
    const otro = randomUUID();
    assert.deepEqual(await obtenerComentariosPorHoja(otro), {});
    permitidos = [libro];
    await indice.leerProyectosProduccion('ENERO', { anio: 2026 });
    assert.match((await pieza()).mensaje, /no entregó los comentarios .*403/);
    process.env.HOJAS_PROPIAS = '';
    assert.deepEqual([(await pieza()).estado, (await pieza()).mensaje], ['ok', 'Google']);
    process.env.HOJAS_PROPIAS = '1';
    permitidos = [libro, otro];
    await obtenerComentariosPorHoja(otro);
    assert.deepEqual([(await pieza()).estado, (await pieza()).mensaje], ['ok', 'Operación']);
});

// 2-ene-2027 · Con las banderas vacías deben seguir la autenticación y la exportación anteriores.
test('apagada usa Google de solo lectura y exporta el calendario por Drive', async t => {
    process.env.HOJAS_PROPIAS = '';
    process.env.OPERACION_URL = '';
    const cliente = {};
    t.mock.method(google.auth.GoogleAuth.prototype, 'getClient', async () => cliente);
    const crear = t.mock.method(fabricas, 'sheets', opciones => ({ opciones }));
    await clienteHojas();
    assert.deepEqual(crear.mock.calls[0].arguments[0], { version: 'v4', auth: cliente });
    const estado = await cuerpoSalud({ detalle: true });
    assert.equal(estado.piezas.find(p => p.id === 'hojas').mensaje, 'Google');
    assert.equal(estado.banderas.find(b => b.nombre === 'HOJAS_PROPIAS').encendida, false);
    const exportar = t.mock.fn(async () => { throw new Error('exportación simulada'); });
    const original = google.drive;
    Object.assign(google, { drive: () => ({ files: { export: exportar } }) });
    try {
        await assert.rejects(obtenerComentariosPorHoja(libro), /exportación simulada/);
        assert.equal(exportar.mock.callCount(), 1);
    } finally {
        google.drive = original;
    }
});

// 2-ene-2027 · El calendario usa el motivo original aunque haya respuestas y tolera comentarios ausentes.
test('notas por pestaña y celda, sin exportación ni dependencia de los comentarios', async t => {
    const fecha = '2026-04-06';
    const comentario = { pestana: 'abril', celda: 'b7', texto: ' Reprogramar ', creado: fecha, resuelto: true };
    const fila = (...celdas) => ({ values: celdas.map(formattedValue => ({ formattedValue })) });
    const filas = [fila('LUNES', '6'), fila('OBRA DE PRUEBA', '08:00')];
    let codigo = 200;
    const rutas = [];
    t.mock.method(globalThis, 'fetch', async (url, opciones) => {
        rutas.push(url.pathname);
        assert.equal(url.hostname, 'localhost');
        assert.equal(opciones.headers.get('x-3g-origen'), 'planta');
        assert.ok(opciones.headers.get('authorization') === `Bearer ${permiso}`);
        if (url.pathname.startsWith(prefijo + 'comentarios/')) {
            if (codigo !== 200) return Response.json({ error: { code: codigo } }, { status: codigo });
            return Response.json({ comentarios: [comentario, { ...comentario, texto: 'Respuesta' }] });
        }
        return Response.json({ sheets: [{ data: [{ rowData: filas }] }] });
    });
    const leer = async () => (await calendario.leerCalendarioMes('ABRIL', 2026)).data.proyectos[0];
    const cita = await leer();
    assert.equal(cita.nota, 'Reprogramar');
    assert.equal(cita.notaResuelta, true);
    assert.deepEqual(await obtenerComentariosPorHoja(libro), { ABRIL: { B7: { texto: 'Reprogramar', fecha, resuelto: true } } });
    assert.deepEqual(rutas, [prefijo + 'v4/spreadsheets/' + libro, prefijo + 'comentarios/' + libro]);
    for (codigo of [404, 503]) {
        calendario._ponerSheetsParaPrueba(null);
        process.env.TALLER_CALENDARIO_POR_ANIO = `2026=${randomUUID()}`;
        const sinNota = await leer();
        assert.deepEqual(sinNota, { ...cita, nota: null, notaResuelta: false });
    }
});

// 2-ene-2027 · Simular la lectura histórica completa durante el corte y después de otro cambio de año.
test('el barrido lee las doce pestañas de la copia y cierra por la marca de la columna E', async t => {
    process.env.TALLER_2027_SIN_DRIVE = '1';
    const meses = [];
    const obras = new Map(MESES.map(mes => [`${mes}_6`, {
        nombre: 'OBRA FICTICIA', activo: true, etapa_actual: 'diseno', fecha_limite: null, es_premium: false, es_extensivo: false,
        async update(datos) { Object.assign(this, datos); }
    }]));
    t.mock.method(ProduccionProyecto, 'findOne', async ({ where }) => obras.get(where.spreadsheet_row_id));
    t.mock.method(ProduccionProyecto, 'findAll', async () => []);
    t.mock.method(globalThis, 'fetch', async url => {
        assert.equal(url.hostname, 'localhost');
        assert.ok(url.pathname.startsWith(prefijo + 'v4/spreadsheets/' + libro + '/values/'));
        const mes = decodeURIComponent(url.pathname).split('/').pop().split('!')[0];
        meses.push(mes);
        return Response.json({ values: [['OBRA FICTICIA', '', '', mes === 'DICIEMBRE' ? 'TRUE' : '']] });
    });
    const ahora = new Date(2027, 0, 4);
    const r = await refrescarTaller2027({
        leerIndice: () => indice.sincronizarConDB(null, { ahora, soloHistorico: true }),
        leerObras: async () => null, revisarFechas: async () => ({})
    });
    assert.equal(r.lecturas.indice, 'leido');
    assert.deepEqual(meses, MESES);
    assert.equal(obras.get('DICIEMBRE_6').etapa_actual, 'completado');
    assert.equal(obras.get('ENERO_6').etapa_actual, 'diseno');
    assert.deepEqual(indice.paresDeLaSincronizacion(new Date(2028, 0, 1)).map(p => p.etiqueta), MESES.map(m => m + ' 2026'));
});

// 2-ene-2027 · En ambos modos, un mes poblado que llega vacío se avisa, no toca sus obras y deja seguir a los demás.
for (const modo of ['', '1']) test(`protección de pestaña vacía con ${modo ? 'Operación' : 'Google'}`, async t => {
    process.env.HOJAS_PROPIAS = modo;
    const aviso = t.mock.method(console, 'warn', () => {});
    const cambiar = t.mock.fn();
    const buscar = t.mock.method(ProduccionProyecto, 'findOne', async ({ where }) => {
        if (typeof where.spreadsheet_row_id === 'string') return null;
        assert.equal(where.activo, true);
        assert.equal(where.spreadsheet_row_id[Op.like], 'FEBRERO\\_%');
        return { id: 1, update: cambiar };
    });
    const altas = t.mock.method(ProduccionProyecto, 'create', async datos => ({ id: 2, ...datos }));
    const bajas = t.mock.method(ProduccionProyecto, 'findAll', async () => []);
    const leer = t.mock.fn(async ({ range }) => ({ data: { values: range.startsWith('FEBRERO') ? [] : [['OBRA FICTICIA']] } }));
    indice._ponerSheetsParaPrueba({ spreadsheets: { values: { get: leer } } });
    const r = await indice.sincronizarConDB(null, { ahora: new Date(2027, 0, 4) });
    assert.deepEqual(leer.mock.calls.map(c => c.arguments[0].range.split('!')[0]), MESES);
    assert.deepEqual(r.meses, MESES.map(m => m + ' 2026'));
    assert.equal(r.creados, 11);
    assert.equal(altas.mock.callCount(), 11);
    assert.ok(aviso.mock.calls.some(c => /FEBRERO 2026 llegó vacío y ya tenía obras/.test(c.arguments[0])));
    assert.equal(cambiar.mock.callCount(), 0);
    assert.ok(bajas.mock.calls.every(c => c.arguments[0].where.spreadsheet_row_id[Op.like] !== 'FEBRERO\\_%'));
    // 2-ene-2027 · La petición manual contesta ceros, también si la consulta del aviso falla.
    assert.equal((await indice.sincronizarConDB('FEBRERO', { anio: 2026 })).total, 0);
    buscar.mock.mockImplementation(async () => { throw new Error('sin base'); });
    assert.equal((await indice.sincronizarConDB('FEBRERO', { anio: 2026 })).total, 0);
});

// 2-ene-2027 · Agotar los intentos no debe producir una sola consulta de bajas.
test('la caída de Operación detiene el Índice sin consultar ni cambiar obras', async t => {
    t.mock.method(console, 'error', () => {});
    const red = t.mock.method(globalThis, 'fetch', async () => { throw new Error('sin respuesta'); });
    const buscar = t.mock.method(ProduccionProyecto, 'findOne', async () => null);
    const bajas = t.mock.method(ProduccionProyecto, 'findAll', async () => []);
    await assert.rejects(indice.sincronizarConDB('ENERO', { anio: 2026 }), { code: 503 });
    assert.equal(red.mock.callCount(), 3);
    assert.equal(buscar.mock.callCount() + bajas.mock.callCount(), 0);
});

// 2-ene-2027 · La recuperación continúa con el mismo origen. Una página de mantenimiento jamás es una hoja.
test('se recupera al tercer intento y rechaza una respuesta que no es de hojas', async t => {
    let intentos = 0;
    t.mock.method(globalThis, 'fetch', async url => {
        assert.equal(url.hostname, 'localhost');
        intentos++;
        if (intentos === 1) throw new Error('reinicio');
        if (intentos === 2) return Response.json({}, { status: 503 });
        if (intentos === 3) return Response.json({ values: [['PLANO FICTICIO']] });
        return new Response('En mantenimiento');
    });
    const primera = await indice.leerProyectosProduccion('ENERO', { anio: 2026 });
    assert.equal(primera.total, 1);
    assert.equal(intentos, 3);
    await assert.rejects(indice.leerProyectosProduccion('ENERO', { anio: 2026 }), { code: 502 });
});
