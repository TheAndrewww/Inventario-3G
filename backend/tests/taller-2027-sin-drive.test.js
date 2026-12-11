// 10-dic-2026 · Pruebas del corte con obras ficticias, base en memoria y servicios simulados.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Readable } from 'node:stream';
import { google } from 'googleapis';
import { mesParaHoy, obtenerCalendarioActual, obtenerCalendarioMes } from '../src/controllers/calendario.controller.js';
import { obtenerArchivosDrive, obtenerCarpetaProduccion, sincronizarConSheets } from '../src/controllers/produccion.controller.js';
import { uploadTicketToDrive } from '../src/controllers/pedidos.controller.js';
import avisosRouter from '../src/routes/avisosWhatsapp.routes.js';
import { AvisoWhatsApp, Configuracion, ProduccionProyecto } from '../src/models/index.js';
import { _ponerSheetsParaPrueba } from '../src/services/googleSheets.service.js';
import { _olvidarAgendaOperacion } from '../src/services/agendaOperacion.service.js';
import { _olvidarFotoParaPrueba, leerCitasCercanas, leerCitasDelCorte, leerCitasMesAnterior, revisarAdelantos, sumarDias } from '../src/services/fechaInstalacion.service.js';
import { inicioMesOperativo, finMesOperativo, fuenteDelMes, MESES, modoAgendaOperacion } from '../src/utils/aniosTaller.js';
// 11-dic-2026 · Se prueban la revisión de carpetas y el estado efectivo de las banderas.
import { _ponerDriveParaPrueba, sincronizarProyecto } from '../src/services/googleDrive.service.js';
import { sincronizarProyectosConDrive } from '../src/jobs/sincronizarDrive.job.js';
import { banderasPlanta, cuerpoSalud } from '../src/utils/revisarConfig.js';
// 11-dic-2026 · La reversa se prueba con las instrucciones que lee quien la ejecuta.
import { readFileSync } from 'node:fs';
import { iniciarObrasOperacion } from '../src/services/obrasOperacion.service.js';
import indice from '../src/services/produccionSheets.service.js';
import { vaAB2, abrirArchivoB2, listarCarpetaB2, sincronizarObraB2 } from '../src/services/produccionB2.service.js';
import { subirAB2, subirProduccion } from '../src/services/subirProduccion.service.js';
import { subirTicketADrive } from '../src/services/ticketDrive.service.js';
import { subirReporteCalidad } from '../src/services/calidadReporte.service.js';
import { claveNombre } from '../src/services/calidad.service.js';

const bandera = 'TALLER_2027_SIN_DRIVE';
const pdf = Buffer.from('%PDF-1.4\n% muestra\n%%EOF');
const envB2 = {
    TALLER_B2_KEY_ID: 'identificador-ficticio', TALLER_B2_KEY: 'valor-ficticio',
    TALLER_B2_BUCKET: 'archivos-de-prueba', TALLER_B2_ENDPOINT: 'https://s3.region-prueba.ejemplo.invalid'
};
const historica = () => ({
    id: 31, nombre: 'OBRA DE PRUEBA DICIEMBRE', spreadsheet_row_id: 'DICIEMBRE_12',
    fecha_entrada: '2026-12-04', drive_folder_id: 'carpeta-ficticia', activo: true,
    async update(cambios) { Object.assign(this, cambios); }
});
const nueva = () => ({ ...historica(), id: 32, nombre: 'OBRA DE PRUEBA ENERO', spreadsheet_row_id: 'OPE_pedido-ficticio' });
const fallaGoogle = async () => { throw new Error('Google no respondió en la prueba'); };
const prohibido = async () => assert.fail('No debe usarse este servicio');
const respuesta = () => ({
    codigo: 200, cuerpo: null,
    status(codigo) { this.codigo = codigo; return this; },
    json(cuerpo) { this.cuerpo = cuerpo; return this; }
});

function configurar(t, valores) {
    const anteriores = Object.fromEntries(Object.keys(valores).map(k => [k, process.env[k]]));
    Object.assign(process.env, valores);
    t.after(() => {
        for (const [k, v] of Object.entries(anteriores)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    });
}

// 11-dic-2026 · La exportación de comentarios también queda sin acceso a Google ni a archivos de autenticación.
beforeEach(t => t.mock.method(google.auth.GoogleAuth.prototype, 'getClient', fallaGoogle));

afterEach(() => {
    // 11-dic-2026 · Cada prueba deja libres los clientes de lectura simulados.
    _ponerDriveParaPrueba(null);
    _ponerSheetsParaPrueba(null);
    _olvidarAgendaOperacion();
    _olvidarFotoParaPrueba();
});

test('hoy usa el mes de México desde el corte. Apagada sigue el mes civil del servidor', async t => {
    const instante = new Date('2027-01-03T05:59:59Z');
    const anterior = { mes: MESES[instante.getMonth()], anio: instante.getFullYear() };
    assert.deepEqual(mesParaHoy(instante, {}), anterior);
    assert.deepEqual(mesParaHoy(instante, { [bandera]: '0' }), anterior);
    for (const f of ['2027-01-01T18:00:00Z', '2027-01-02T18:00:00Z', instante]) {
        assert.deepEqual(mesParaHoy(new Date(f), { [bandera]: '1' }).mes, 'DICIEMBRE');
    }
    assert.deepEqual(mesParaHoy(new Date('2027-01-03T06:00:00Z'), { [bandera]: '1' }),
        { mes: 'ENERO', anio: 2027, hoy: '2027-01-03' });

    t.mock.timers.enable({ apis: ['Date'], now: instante });
    configurar(t, { [bandera]: '1' });
    const consultas = [];
    _ponerSheetsParaPrueba({ spreadsheets: { get: async q => {
        consultas.push(q.ranges[0]);
        return { data: { sheets: [{ data: [{ rowData: [] }] }] } };
    } } });
    const hoy = respuesta();
    await obtenerCalendarioActual({}, hoy);
    assert.equal(hoy.cuerpo.mesOperativo.mes, 'DICIEMBRE');
    const navegacion = respuesta();
    await obtenerCalendarioMes({ params: { mes: 'NOVIEMBRE' }, query: { anio: '2026' } }, navegacion);
    assert.equal(navegacion.cuerpo.data.mes, 'NOVIEMBRE');
    assert.equal(navegacion.cuerpo.mesOperativo, undefined);
    assert.deepEqual(consultas, ['DICIEMBRE!A6:Z100', 'NOVIEMBRE!A6:Z100']);
});

test('Traer obras conserva la respuesta anterior con la bandera apagada', async t => {
    configurar(t, { [bandera]: '0' });
    const anterior = { meses: ['DICIEMBRE'], creados: 0, actualizados: 2, total: 5 };
    const leer = t.mock.method(indice, 'sincronizarConDB', async () => ({ ...anterior, message: 'Vuelta histórica' }));
    t.mock.method(globalThis, 'fetch', prohibido);
    const res = respuesta();
    await sincronizarConSheets({ body: {} }, res);
    assert.deepEqual(res.cuerpo, { success: true, message: 'Vuelta histórica', data: anterior });
    assert.deepEqual(leer.mock.calls[0].arguments, [undefined, { anio: null }]);
});

test('Traer obras y fresco consultan Operación y actualizan fechas y avisos aunque Google falle', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-05T17:00:00Z') });
    configurar(t, {
        // 11-dic-2026 · La agenda tiene su propio paso de encendido.
        [bandera]: '1', TALLER_AGENDA_OPERACION: '1', OPERACION_URL: 'https://operacion.ejemplo.invalid/',
        LLAVE_HACIA_OPERACION: 'valor-ficticio', WHATSAPP_PUENTE_TOKEN: 'valor-de-prueba'
    });
    const historia = t.mock.method(indice, 'sincronizarConDB', fallaGoogle);
    _ponerSheetsParaPrueba({ spreadsheets: { get: fallaGoogle } });
    const nuevaObra = { ...nueva(), etapa_actual: 'produccion', tiene_manufactura: true };
    const antiguaObra = historica();
    t.mock.method(ProduccionProyecto, 'findAll', async () => [nuevaObra, antiguaObra]);
    const datos = new Map([
        ['produccion_fechas_instalacion', JSON.stringify({ [nuevaObra.id]: '2027-01-08', [antiguaObra.id]: '2027-01-02' })],
        ['produccion_fechas_instalacion_fuente', JSON.stringify({ '2026-12': 'hoja', '2027-01': 'operacion', '2027-02': 'operacion' })]
    ]);
    const fila = clave => ({ valor: datos.get(clave), async update({ valor }) { datos.set(clave, valor); } });
    t.mock.method(Configuracion, 'findOne', async ({ where }) => datos.has(where.clave) ? fila(where.clave) : null);
    t.mock.method(Configuracion, 'findOrCreate', async ({ where, defaults }) => {
        if (datos.has(where.clave)) return [fila(where.clave), false];
        datos.set(where.clave, defaults.valor);
        return [fila(where.clave), true];
    });
    t.mock.method(AvisoWhatsApp, 'findOne', async () => null);
    const avisar = t.mock.method(AvisoWhatsApp, 'create', async () => {});
    const llamadas = [];
    t.mock.method(globalThis, 'fetch', async entrada => {
        const url = new URL(entrada);
        llamadas.push(url);
        if (url.pathname.endsWith('/pedidos/cambios')) return Response.json({ pedidos: [] });
        if (url.pathname.endsWith('/obras/libro/cambios')) return Response.json({ obras: [] });
        assert.match(url.pathname, /agenda/);
        const anio = Number(url.searchParams.get('anio'));
        const mes = Number(url.searchParams.get('mes'));
        const desde = inicioMesOperativo(anio, mes);
        const hasta = finMesOperativo(anio, mes);
        const semanas = [];
        for (let dia = desde; dia <= hasta; dia = sumarDias(dia, 7)) {
            semanas.push({ dias: Array.from({ length: 7 }, (_, i) => sumarDias(dia, i)) });
        }
        const visitas = mes === 1 ? [{ fecha: '2027-01-06', texto: nuevaObra.nombre, tipo: 'INSTALACION', hora: '09:00' }] : [];
        return Response.json({ sistema: 'operacion', version: 1, anio, mes, desde, hasta, corte: '2027-01-03', cubreDesde: desde,
            semanas, visitas, dias: [], anuncios: [] });
    });
    const res = respuesta();
    await sincronizarConSheets({ body: {} }, res);
    assert.deepEqual(res.cuerpo.data.lecturas, { indice: 'fallo', pedidos: 'leido', libro: 'leido', agenda: 'leida' });
    assert.equal(llamadas.find(u => u.pathname.endsWith('/pedidos/cambios')).searchParams.get('con'), 'libro');
    assert.deepEqual(historia.mock.calls[0].arguments, [null, { soloHistorico: true }]);
    assert.equal(avisar.mock.callCount(), 1);
    assert.equal(avisar.mock.calls[0].arguments[0].tipo, 'adelanto_instalacion');
    assert.deepEqual(JSON.parse(datos.get('produccion_fechas_instalacion')), {
        [nuevaObra.id]: '2027-01-06', [antiguaObra.id]: '2027-01-02'
    });

    const ruta = avisosRouter.stack.find(capa => capa.route?.path === '/produccion/agenda').route.stack[0].handle;
    const agenda = respuesta();
    await ruta({ query: { fresco: '1', desde: '2027-01-01', hasta: '2027-01-10' } }, agenda);
    assert.deepEqual(agenda.cuerpo.data.lecturas, res.cuerpo.data.lecturas);
    assert.equal(agenda.cuerpo.data.sincronizado, true);
    assert.deepEqual(agenda.cuerpo.data.agenda.map(obra => obra.fecha_instalacion), ['2027-01-02', '2027-01-06']);
    assert.equal(llamadas.filter(u => u.pathname.endsWith('/pedidos/cambios')).length, 2);

    // 11-dic-2026 · Revertir solo el corte conserva la cita y evita avisos de retirada.
    process.env[bandera] = '0';
    _ponerSheetsParaPrueba({ spreadsheets: { get: async () => ({ data: { sheets: [{ data: [{ rowData: [] }] }] } }) } });
    await revisarAdelantos();
    assert.equal(JSON.parse(datos.get('produccion_fechas_instalacion'))[nuevaObra.id], '2027-01-06');
    assert.equal(avisar.mock.callCount(), 1);
});

test('el fallo de diciembre deja las citas de enero disponibles', async t => {
    // 11-dic-2026 · La agenda de Operación se activa por separado.
    configurar(t, { [bandera]: '1', TALLER_AGENDA_OPERACION: '1' });
    const cita = { fecha: '2027-01-07', mesIndex: 0 };
    const lectura = await leerCitasDelCorte('2027-01-05', async (mes, anio) => {
        if (anio === 2026) return fallaGoogle();
        return { data: { proyectos: mes === 'ENERO' ? [cita] : [] } };
    });
    assert.deepEqual(lectura, { citas: [cita], agendaLeida: true, falloHistorico: true });
});

// 11-dic-2026 · Apagar el corte conserva la fuente de las citas mientras la agenda siga encendida.
test('la agenda tiene un encendido y un apagado independientes del corte', async t => {
    const hoy = '2027-01-08';
    const ensayo = { [bandera]: '1', TALLER_AGENDA_OPERACION: 'ensayo' };
    assert.equal(modoAgendaOperacion(ensayo), 'ensayo');
    assert.equal(modoAgendaOperacion({ [bandera]: '1' }), 'apagada');
    assert.equal(fuenteDelMes(2027, 1, ensayo, hoy), 'fuera');
    assert.equal(fuenteDelMes(2026, 12, ensayo, hoy), 'hoja');
    configurar(t, { [bandera]: '1', TALLER_AGENDA_OPERACION: '1' });
    for (const valor of ['1', '0']) {
        process.env[bandera] = valor;
        assert.equal(fuenteDelMes(2027, 1, process.env, hoy), 'operacion');
        const estado = await banderasPlanta();
        assert.deepEqual(estado.find(b => b.nombre === bandera), { nombre: bandera, encendida: valor === '1' });
    }
});

// 11-dic-2026 · Ambas guías conservan los flujos de una obra 2027 sin carpeta de Drive, incluido su aval.
test('la reversa documentada conserva la agenda, el importador, el Libro y los PDF de B2', async t => {
    const banderas2027 = ['TALLER_AGENDA_OPERACION', 'TALLER_OBRAS_DESDE_OPERACION', 'TALLER_LIBRO_OBRAS',
        'TALLER_PRODUCCION_B2', 'TALLER_TICKETS_B2'];
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const ejemplo = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
    const paso = readme.match(/\*\*Cómo revertir el corte\*\*\s+1\. ([\s\S]*?)\n2\./)?.[1];
    const bloque = ejemplo.match(/# Corte del Taller[\s\S]*?\nTALLER_2027_SIN_DRIVE=/)?.[0];
    // 11-dic-2026 · Cada guía tiene que aportar las dos banderas de calidad por su cuenta.
    const calidadInicial = { PANEL_CALIDAD: '0', TALLER_CALIDAD_2027: '' };
    configurar(t, { ...envB2, [bandera]: '1', ...calidadInicial, ...Object.fromEntries(banderas2027.map(nombre => [nombre, '0'])) });
    const drive = t.mock.fn(prohibido);
    _ponerDriveParaPrueba({ files: { get: drive, list: drive } });
    t.mock.method(globalThis, 'fetch', async entrada => {
        const url = new URL(entrada);
        assert.equal(url.hostname, 's3.region-prueba.ejemplo.invalid');
        return new Response(`<ListBucketResult><Contents><Key>${url.searchParams.get('prefix')}HERRERÍA - Prueba.pdf</Key></Contents></ListBucketResult>`);
    });
    for (const [guia, instrucciones] of [['README', paso], ['.env.example', bloque]]) {
        assert.ok(instrucciones, guia);
        // 11-dic-2026 · Se toma también el encendido del panel que necesita la bandera de calidad.
        const valores = Object.fromEntries([...instrucciones.matchAll(/\b(TALLER_[A-Z0-9_]+|PANEL_CALIDAD)=([01])\b/g)]
            .map(([, nombre, valor]) => [nombre, valor]));
        assert.equal(valores[bandera], '0', guia);
        for (const nombre of banderas2027) assert.equal(valores[nombre], '1', `${guia}: ${nombre}`);
        Object.assign(process.env, calidadInicial, valores);
        const estado = await banderasPlanta();
        for (const nombre of banderas2027) assert.equal(estado.find(b => b.nombre === nombre)?.encendida, true, nombre);
        // 11-dic-2026 · Solo se aíslan los horarios del importador una vez cargadas las demás piezas de salud.
        const alArrancar = t.mock.method(globalThis, 'setTimeout', () => {});
        const programar = t.mock.method(globalThis, 'setInterval', () => {});
        const arranco = iniciarObrasOperacion();
        alArrancar.mock.restore();
        programar.mock.restore();
        assert.equal(arranco, true);
        assert.equal(programar.mock.callCount(), 1);
        assert.equal(fuenteDelMes(2027, 1, process.env, '2027-01-08'), 'operacion');
        const proyecto = { ...nueva(), drive_folder_id: null };
        assert.equal((await sincronizarProyecto(proyecto)).success, true);
        assert.equal(proyecto.archivos_herreria[0].almacen, 'b2');
        assert.equal(vaAB2(historica()), false);

        // 11-dic-2026 · El aval de una obra de Operación aún se archiva en B2 después de apagar el corte.
        const hoja = {
            id: 12, proyecto_id: proyecto.id, avalada_en: '2027-01-08',
            proyecto_nombre: proyecto.nombre, proyecto_clave: claveNombre(proyecto.nombre)
        };
        const nombreArchivo = 'CALIDAD - Prueba.pdf';
        const guardarEnB2 = t.mock.fn(async () => ({ id: 'aval-ficticio' }));
        const buscarCarpeta = t.mock.fn(async () => ({ carpetaId: null }));
        const reporte = await subirReporteCalidad(hoja.id, {
            repo: { proyectoPorId: async () => proyecto, obraIdDe: async () => null, hojasPorProyectoId: async () => [hoja] },
            cargarHoja: async () => hoja, generar: async () => ({ pdf, nombreArchivo }),
            guardarEnB2, escrituraConfigurada: () => true, buscarCarpeta, subir: prohibido
        });
        assert.equal(reporte.estado, 'subido', `${guia}: ${reporte.motivo ?? ''}`);
        assert.equal(reporte.almacen, 'b2', guia);
        assert.equal(guardarEnB2.mock.callCount(), 1, guia);
        assert.deepEqual(guardarEnB2.mock.calls[0].arguments, [proyecto, nombreArchivo, pdf]);
        assert.equal(buscarCarpeta.mock.callCount(), 0, guia);
    }
    assert.equal(drive.mock.callCount(), 0);

    // 11-dic-2026 · El README pide estas banderas también antes del encendido.
    const encendido = readme.match(/Antes de encender el corte, deja explícitas [\s\S]*?(?=\n\n)/)?.[0];
    assert.match(encendido ?? '', /\bTALLER_CALIDAD_2027=1\b/);
    assert.match(encendido ?? '', /\bPANEL_CALIDAD=1\b/);
});

// 11-dic-2026 · Salud avisa si se enciende el corte sin una agenda que sirva a las pantallas.
test('salud solo avisa de la agenda pendiente con el corte encendido', async t => {
    configurar(t, { [bandera]: '1', TALLER_AGENDA_OPERACION: '' });
    const aviso = async () => (await cuerpoSalud({ detalle: true })).piezas.find(p => p.id === 'corte-taller');
    for (const modo of ['', 'ensayo']) {
        process.env.TALLER_AGENDA_OPERACION = modo;
        const pieza = await aviso();
        assert.equal(pieza?.estado, 'aviso');
        assert.match(pieza.mensaje, /TALLER_AGENDA_OPERACION=1/);
    }
    process.env.TALLER_AGENDA_OPERACION = '1';
    assert.equal(await aviso(), undefined);
    process.env.TALLER_AGENDA_OPERACION = '';
    process.env[bandera] = '0';
    assert.equal(await aviso(), undefined);
});

// 11-dic-2026 · Cada consumidor distingue la falta de citas de una caída de Sheets.
test('los lectores estrictos reintentan y lanzan si diciembre sigue fallando', async t => {
    configurar(t, { [bandera]: '1', TALLER_AGENDA_OPERACION: '' });
    t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
    for (const leer of [leerCitasCercanas, leerCitasMesAnterior]) {
        let intentos = 0;
        _ponerSheetsParaPrueba({ spreadsheets: { get: async () => { intentos++; return fallaGoogle(); } } });
        await assert.rejects(leer('2027-01-01'), /Google no respondió/);
        assert.equal(intentos, 3);
    }
});

// 11-dic-2026 · El bot distingue una caída histórica de un día sin citas.
test('la ruta de citas devuelve 500 cuando no pudo leer diciembre', async t => {
    configurar(t, { [bandera]: '1', TALLER_AGENDA_OPERACION: '' });
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-01T18:00:00Z') });
    t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
    const get = t.mock.fn(fallaGoogle);
    _ponerSheetsParaPrueba({ spreadsheets: { get } });
    const ruta = avisosRouter.stack.find(capa => capa.route?.path === '/produccion/citas').route.stack[0].handle;
    const res = respuesta();
    await ruta({ query: { fecha: '2027-01-02' } }, res);
    assert.equal(res.codigo, 500);
    assert.equal(res.cuerpo.success, false);
    assert.equal(get.mock.callCount(), 3);
});

// 11-dic-2026 · El calendario de hoy señala cuándo la hoja quedó incompleta.
test('hoy distingue la falla histórica de un calendario vacío', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-02T18:00:00Z') });
    configurar(t, { [bandera]: '1', TALLER_AGENDA_OPERACION: '' });
    _ponerSheetsParaPrueba({ spreadsheets: { get: fallaGoogle } });
    const hoy = respuesta();
    await obtenerCalendarioActual({}, hoy);
    assert.equal(hoy.cuerpo.avisoHistorico, 'No se pudo leer el calendario histórico de DICIEMBRE 2026.');
    assert.deepEqual(hoy.cuerpo.data.semanas, []);

    process.env[bandera] = '0';
    t.mock.timers.setTime(new Date('2026-12-31T18:00:00Z').getTime());
    const anterior = respuesta();
    await obtenerCalendarioActual({}, anterior);
    assert.equal(anterior.codigo, 500);
    assert.equal(anterior.cuerpo.avisoHistorico, undefined);
});

// 11-dic-2026 · Una cuota transitoria se recupera también en la pasada tolerante.
test('el lector del corte reintenta el histórico antes de declararlo incompleto', async t => {
    configurar(t, { [bandera]: '1', TALLER_AGENDA_OPERACION: '' });
    t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
    let intentos = 0;
    _ponerSheetsParaPrueba({ spreadsheets: { get: async () => {
        if (++intentos === 1) throw new Error('Cuota temporal de prueba');
        return { data: { sheets: [{ data: [{ rowData: [] }] }] } };
    } } });
    const lectura = await leerCitasDelCorte('2027-01-01');
    assert.equal(intentos, 2);
    assert.equal(lectura.falloHistorico, false);
});

// 11-dic-2026 · Se usa el mismo directorio histórico de solo lectura en la revisión y en las dos rutas.
test('las obras de diciembre recuperan una carpeta sin ligar o en la papelera y conservan sus PDF de B2', async t => {
    const carpeta = 'carpeta-diciembre-prueba';
    const archivo = { id: 'plano-diciembre-prueba', name: 'HERRERÍA - De Drive.pdf', mimeType: 'application/pdf' };
    const carpetaRaiz = 'carpeta-raiz-prueba';
    configurar(t, { [bandera]: '1', ...envB2, TALLER_PRODUCCION_POR_ANIO: JSON.stringify({ 2026: carpetaRaiz }) });
    const carpetas = t.mock.fn(async ({ q }) => {
        if (q.includes(`'${carpetaRaiz}'`)) return { data: { files: [{ id: 'mes-prueba', name: 'DICIEMBRE' }] } };
        if (q.includes("'mes-prueba'")) return { data: { files: [{ id: carpeta, name: historica().nombre }] } };
        assert.match(q, new RegExp(`'${carpeta}'`));
        return { data: { files: [archivo] } };
    });
    _ponerDriveParaPrueba({ files: {
        list: carpetas,
        // 11-dic-2026 · Drive también devuelve 404 cuando ya no se puede abrir la liga guardada.
        get: async ({ fileId }) => {
            if (fileId === 'carpeta-borrada-prueba') {
                throw Object.assign(new Error('Carpeta de prueba no encontrada'), { response: { status: 404 } });
            }
            return { data: { id: fileId, name: historica().nombre, trashed: fileId !== carpeta } };
        }
    } });
    t.mock.method(globalThis, 'fetch', async (entrada, peticion) => {
        const url = new URL(entrada);
        assert.equal(url.hostname, 's3.region-prueba.ejemplo.invalid');
        assert.equal(peticion.method, 'GET');
        const prefijo = url.searchParams.get('prefix');
        return new Response(`<ListBucketResult><Contents><Key>${prefijo}HERRERÍA - De B2.pdf</Key></Contents></ListBucketResult>`);
    });
    let proyecto;
    t.mock.method(ProduccionProyecto, 'findByPk', async () => proyecto);
    for (const ruta of [null, obtenerArchivosDrive, obtenerCarpetaProduccion]) {
        // 11-dic-2026 · Tanto el barrido como las rutas recuperan la liga de un 404.
        for (const anterior of [null, 'carpeta-en-papelera-prueba', 'carpeta-borrada-prueba']) {
            proyecto = { ...historica(), drive_folder_id: anterior, reload: async () => proyecto };
            if (ruta) {
                const res = respuesta();
                await ruta({ params: { id: proyecto.id } }, res);
                assert.equal(res.cuerpo.success, true);
                const data = res.cuerpo.data;
                assert.equal(data.carpetaId ?? data.carpeta?.id, carpeta);
                assert.deepEqual((data.archivos.herreria ?? data.archivos).map(a => a.nombre),
                    ['HERRERÍA - De Drive.pdf', 'HERRERÍA - De B2.pdf']);
            } else {
                assert.equal((await sincronizarProyecto(proyecto)).success, true);
            }
            assert.equal(proyecto.drive_folder_id, carpeta);
            assert.equal(proyecto.archivos_herreria[0].id, archivo.id);
            assert.equal(proyecto.archivos_herreria[1].almacen, 'b2');
        }
    }
    const consultas = carpetas.mock.callCount();
    proyecto = { ...nueva(), drive_folder_id: null };
    assert.equal((await sincronizarProyecto(proyecto)).success, true);
    assert.equal(proyecto.drive_folder_id, null);
    assert.equal(carpetas.mock.callCount(), consultas);

    // 11-dic-2026 · El botón de carpetas usa esta misma revisión para obras aún sin liga.
    proyecto = { ...historica(), drive_folder_id: null };
    t.mock.method(ProduccionProyecto, 'findAll', async ({ where }) => {
        assert.ok(where.drive_folder_id);
        return [proyecto];
    });
    const vuelta = await sincronizarProyectosConDrive({ soloSinCarpeta: true });
    assert.equal(vuelta.actualizados, 1);
    assert.equal(proyecto.drive_folder_id, carpeta);
});

// 11-dic-2026 · Un fallo temporal y el camino de 2027 conservan la liga y el manejo de errores anterior.
test('el 404 solo se interpreta como liga perdida para el histórico con el corte', async t => {
    const get = t.mock.fn(async () => { throw Object.assign(new Error('Falla de Drive de prueba'), { code: 503 }); });
    const list = t.mock.fn(prohibido);
    _ponerDriveParaPrueba({ files: { get, list } });
    const opciones = { cliente: { listar: async () => [] } };
    const anterior = [{ id: 'plano-de-prueba', nombre: 'HERRERÍA - Prueba.pdf' }];
    const proyecto = { ...historica(), archivos_herreria: anterior };
    const liga = proyecto.drive_folder_id;
    assert.equal((await sincronizarObraB2(proyecto, { ...opciones, env: { ...envB2, [bandera]: '1' } })).success, true);
    assert.equal(proyecto.drive_folder_id, liga);
    assert.deepEqual(proyecto.archivos_herreria, anterior);

    // 11-dic-2026 · Sin el corte, un 404 en una obra de Operación sigue siendo un fallo de lectura.
    get.mock.mockImplementation(async () => { throw Object.assign(new Error('Carpeta de prueba no encontrada'), { code: '404' }); });
    const obra2027 = { ...nueva(), archivos_herreria: anterior };
    const env = { ...envB2, [bandera]: '0', TALLER_PRODUCCION_B2: '1' };
    assert.equal((await sincronizarObraB2(obra2027, { ...opciones, env })).success, false);
    assert.deepEqual(obra2027.archivos_herreria, anterior);
    assert.equal(list.mock.callCount(), 0);
});

// 11-dic-2026 · Una comprobación lenta de la liga no detiene la respuesta de archivos.
test('las dos ventanas siguen con B2 cuando Drive tarda en comprobar la liga histórica', async t => {
    configurar(t, { [bandera]: '1', ...envB2 });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const archivo = { id: 'b2-prueba', nombre: 'HERRERÍA - Prueba.pdf', almacen: 'b2' };
    const proyecto = { ...historica(), archivos_herreria: [archivo] };
    t.mock.method(ProduccionProyecto, 'findByPk', async () => proyecto);
    const buscarDeNuevo = t.mock.method(proyecto, 'update', prohibido);
    const get = t.mock.fn(() => new Promise(() => {}));
    _ponerDriveParaPrueba({ files: { get, list: async () => ({ data: { files: [] } }) } });
    t.mock.method(globalThis, 'fetch', async entrada => {
        const url = new URL(entrada);
        assert.equal(url.hostname, 's3.region-prueba.ejemplo.invalid');
        return new Response(`<ListBucketResult><Contents><Key>${url.searchParams.get('prefix')}${archivo.nombre}</Key></Contents></ListBucketResult>`);
    });
    for (const ruta of [obtenerArchivosDrive, obtenerCarpetaProduccion]) {
        const res = respuesta();
        const pendiente = ruta({ params: { id: proyecto.id } }, res);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(res.cuerpo, null);
        t.mock.timers.tick(1000);
        const respondio = await Promise.race([pendiente.then(() => true), new Promise(resolve => setImmediate(() => resolve(false)))]);
        assert.equal(respondio, true);
        assert.equal(get.mock.calls.at(-1).arguments[1]?.signal.aborted, true);
        const data = res.cuerpo.data;
        assert.equal(data.carpetaId ?? data.carpeta?.id, proyecto.drive_folder_id);
        assert.deepEqual((data.archivos.herreria ?? data.archivos).map(a => a.nombre), [archivo.nombre]);
    }
    assert.equal(get.mock.callCount(), 2);
    assert.equal(buscarDeNuevo.mock.callCount(), 0);
});

test('B2 sirve y clasifica lo nuevo si falla Drive, y conserva solo su clasificación histórica', async () => {
    const proyecto = { ...nueva(), archivos_manufactura: [
        { id: 'plano-historico', nombre: 'MANUFACTURA - Histórico.pdf' },
        { id: 'b2-anterior', nombre: 'MANUFACTURA - Obsoleto.pdf', almacen: 'b2' }
    ] };
    const opciones = {
        cliente: { listar: async prefijo => [{ clave: prefijo + 'HERRERÍA - Nuevo.pdf', modificado: new Date().toISOString() }] },
        listarDrive: fallaGoogle, revisarCarpeta: fallaGoogle
    };
    await assert.rejects(listarCarpetaB2(proyecto, { ...opciones, env: envB2 }), /Google no respondió/);
    const fallida = await sincronizarObraB2(proyecto, { ...opciones, env: envB2 });
    assert.equal(fallida.success, false);
    const env = { ...envB2, [bandera]: '1' };
    const lista = await listarCarpetaB2(proyecto, { ...opciones, env });
    assert.deepEqual(lista.archivos.map(a => a.nombre), ['HERRERÍA - Nuevo.pdf']);
    assert.equal(lista.aviso, undefined);
    const actualizada = await sincronizarObraB2(proyecto, { ...opciones, env });
    assert.equal(actualizada.success, true);
    assert.deepEqual(actualizada.nuevos.herreria, ['HERRERÍA - Nuevo.pdf']);
    assert.deepEqual(proyecto.archivos_manufactura.map(a => a.id), ['plano-historico']);
});

test('la obra de 2026 mantiene su carpeta de B2 y el reemplazo manda el plano de Drive a Anteriores', async () => {
    const proyecto = historica();
    const env = { ...envB2, [bandera]: '1' };
    const objetos = new Map();
    const cliente = {
        listar: async () => [...objetos.values()],
        subir: async (clave, cuerpo) => objetos.set(clave, { clave, cuerpo }),
        leer: async clave => ({ stream: Readable.from([objetos.get(clave).cuerpo]) })
    };
    const vigentes = [{ id: 'plano-ficticio', nombre: 'HERRERÍA - Viejo.pdf', tipo: 'pdf' }];
    const opciones = {
        env, cliente, leerHistorico: async () => [{ id: vigentes[0].id, name: vigentes[0].nombre, mimeType: 'application/pdf' }],
        sincronizarAvisar: async () => ({ sincronizado: true, avisado: true }), olvidarCache: () => {}
    };
    assert.equal(vaAB2(proyecto, { TALLER_PRODUCCION_B2: '1' }), false);
    assert.equal(vaAB2(proyecto, env), true);
    const subida = await subirProduccion({
        proyecto, area: 'herreria', archivos: [{ originalname: 'Nuevo.pdf', buffer: pdf }], reemplaza: [vigentes[0].id]
    }, {
        aB2: p => vaAB2(p, env), escritura: prohibido, esperarLaRevision: async () => {},
        subirB2: datos => subirAB2(datos, opciones)
    });
    assert.deepEqual(subida.movidos.map(a => a.id), [vigentes[0].id]);
    for (const clave of objetos.keys()) assert.match(clave, /\/DICIEMBRE_12\//);
    const { archivos } = await listarCarpetaB2(proyecto, { env, cliente, listarDrive: async () => ({ archivos: vigentes }) });
    assert.equal(archivos[0].subcarpeta, 'ANTERIORES');
    assert.equal(archivos[1].almacen, 'b2');
    const abierto = await abrirArchivoB2(archivos[1].id, { env, cliente, buscarProyecto: async () => proyecto });
    assert.equal(abierto.nombre, 'HERRERÍA - Nuevo.pdf');
});

test('tickets de la cola, PDF del navegador y aval de una obra de 2026 se guardan sin escribir en Drive', async t => {
    configurar(t, { [bandera]: '1', ...envB2, TICKET_DRIVE_DESDE_SERVIDOR: '0' });
    const proyecto = historica();
    const guardados = [];
    const guardarEnB2 = async (obra, nombre) => {
        assert.equal(obra.spreadsheet_row_id, 'DICIEMBRE_12');
        guardados.push(nombre);
        return { id: 'archivo-ficticio' };
    };
    const ticket = { ticket_id: 'P-FICTICIO', proyecto: proyecto.nombre, estado: 'pendiente' };
    const piezas = {
        cargarPedido: async () => ticket, buscarObra: async () => proyecto, generarPDF: async () => pdf,
        guardarEnB2, avisarYAnotar: async () => {}, escrituraConfigurada: prohibido, buscarCarpeta: prohibido, subir: prohibido
    };
    assert.equal((await subirTicketADrive(123, piezas)).archivo.almacen, 'b2');
    const sinObra = await subirTicketADrive(123, { ...piezas, buscarObra: async () => null });
    assert.equal(sinObra.estado, 'sin_carpeta');

    const hoja = {
        id: 12, proyecto_id: proyecto.id, avalada_en: '2027-01-04',
        proyecto_nombre: proyecto.nombre, proyecto_clave: claveNombre(proyecto.nombre)
    };
    const reporte = await subirReporteCalidad(hoja.id, {
        repo: { proyectoPorId: async () => proyecto, obraIdDe: async () => null, hojasPorProyectoId: async () => [hoja] },
        cargarHoja: async () => hoja, generar: async () => ({ pdf, nombreArchivo: 'CALIDAD - Prueba.pdf' }),
        guardarEnB2, escrituraConfigurada: prohibido, buscarCarpeta: prohibido, subir: prohibido
    });
    assert.equal(reporte.almacen, 'b2');
    assert.deepEqual(guardados, ['Ticket-P-FICTICIO.pdf', 'CALIDAD - Prueba.pdf']);

    let coincidencias = [proyecto, nueva()];
    t.mock.method(ProduccionProyecto, 'findAll', async () => coincidencias);
    const escrituras = [];
    t.mock.method(globalThis, 'fetch', async (entrada, peticion) => {
        const url = new URL(entrada);
        assert.equal(url.hostname, 's3.region-prueba.ejemplo.invalid');
        if (peticion.method === 'PUT') {
            escrituras.push(url.pathname);
            return new Response('');
        }
        assert.equal(peticion.method, 'GET');
        return new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>');
    });
    const res = respuesta();
    await uploadTicketToDrive({ body: { ...ticket, pdf_base64: pdf.toString('base64') } }, res);
    assert.equal(res.codigo, 409, 'un nombre ambiguo no abre el camino de Drive');
    assert.deepEqual(escrituras, []);
    coincidencias = [proyecto];
    const desdePantalla = respuesta();
    await uploadTicketToDrive({ body: { ...ticket, pdf_base64: pdf.toString('base64') } }, desdePantalla);
    assert.equal(desdePantalla.cuerpo.data.archivo.almacen, 'b2');
    // 11-dic-2026 · Solo el corte usa el texto de confirmación de la carpeta de la obra.
    assert.equal(desdePantalla.cuerpo.data.taller2027SinDrive, true);
    assert.match(escrituras[0], /\/DICIEMBRE_12\/Ticket-P-FICTICIO\.pdf$/);
});
