// 2-ene-2027 · Comprobar las rutas del Taller con obras inventadas y almacenes en memoria.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { test, beforeEach, afterEach } from 'node:test';
import { Op } from 'sequelize';
import { sequelize } from '../src/config/database.js';
import { ProduccionProyecto } from '../src/models/index.js';
import { sincronizarConDB, _ponerSheetsParaPrueba } from '../src/services/produccionSheets.service.js';
import { iniciarJobSincronizacion, sincronizarProyectosConDrive } from '../src/jobs/sincronizarDrive.job.js';
import { _ponerDriveParaPrueba, guardarClasificacion, sincronizarProyecto } from '../src/services/googleDrive.service.js';
import { obtenerArchivosDrive, obtenerCarpetaProduccion, sincronizarProyectoDrive, sincronizarTodosDrive, verPlanoTerminal } from '../src/controllers/produccion.controller.js';
import { obtenerArchivoProduccion } from '../src/services/driveProduccion.service.js';
import { listarCarpetaB2, sincronizarObraB2, abrirArchivoB2 } from '../src/services/produccionB2.service.js';
import { entradasDelZip } from '../src/services/descargarProduccion.service.js';
import { subirProduccion, sincronizarYAvisar } from '../src/services/subirProduccion.service.js';
import { documentosDeProyecto } from '../src/routes/sistemas/documentosProduccion.js';
import { cambiosDeObra } from '../src/services/obrasOperacion.service.js';
import { avisarYAnotarTicket, carpetaDelProyecto, subirTicketADrive } from '../src/services/ticketDrive.service.js';
import { subirReporteCalidad, cambiosReporteTrasIntento } from '../src/services/calidadReporte.service.js';
import { claveNombre } from '../src/services/calidad.service.js';
import { banderasPlanta } from '../src/utils/revisarConfig.js';
import { crearB2DeMentira, ENV_B2_DE_MENTIRA } from './_b2DeMentira.js';

const raiz = randomUUID();
const pdf = Buffer.from('%PDF-1.4\n%%EOF');
const archivo = { originalname: 'Plano.pdf', buffer: pdf };
const prohibido = () => { throw new Error('No se esperaba esta llamada'); };
const obra = () => ({
    id: 1, nombre: 'OBRA FICTICIA', activo: true, spreadsheet_row_id: 'DICIEMBRE_6',
    drive_folder_id: randomUUID(), drive_sync_at: '2026-12-15', tiene_manufactura: true, tiene_herreria: false,
    archivos_manufactura: [{ id: randomUUID(), nombre: 'Plano anterior.pdf', link: 'liga de prueba', linkDescarga: 'descarga' }],
    archivos_herreria: [], archivos_ticket: [{ id: randomUUID(), nombre: 'Ticket de prueba.pdf' }],
    async reload() {}, async update(datos) { Object.assign(this, datos); }
});
const consultar = async (funcion, proyecto) => {
    const respuestas = [];
    await funcion({ params: { id: proyecto.id }, query: {} }, { json: r => respuestas.push(r) });
    assert.equal(respuestas.length, 1);
    return respuestas[0];
};

// 2-ene-2027 · Si una consulta llega a Drive por accidente, la prueba la detecta aunque el servicio capture el error.
beforeEach(/** @param {import('node:test').TestContext} t */ t => {
    Object.assign(process.env, {
        TALLER_DRIVE_NO_ENTRA: '1', TALLER_2027_SIN_DRIVE: '', TALLER_PRODUCCION_B2: '', TALLER_TICKETS_B2: '',
        TALLER_CALIDAD_2027: '', COPIA_DRIVE: '', TALLER_PRODUCCION_POR_ANIO: `2026=${raiz}`
    });
    const externa = t.mock.fn(prohibido);
    _ponerDriveParaPrueba({ files: { get: externa, list: externa } });
    t.after(() => assert.equal(externa.mock.callCount(), 0));
});
afterEach(() => _ponerDriveParaPrueba(null));

// 2-ene-2027 · La revisión manual, la inicial y la de diez minutos quedan detenidas.
test('no programa ni ejecuta revisiones, tampoco desde las rutas manuales', async t => {
    const p = obra();
    const tocar = t.mock.fn(prohibido);
    p.update = tocar;
    t.mock.method(ProduccionProyecto, 'findAll', tocar);
    t.mock.method(ProduccionProyecto, 'findByPk', tocar);
    const inicial = t.mock.method(globalThis, 'setTimeout', () => {});
    const intervalo = t.mock.method(globalThis, 'setInterval', () => {});
    iniciarJobSincronizacion();
    assert.equal(inicial.mock.callCount() + intervalo.mock.callCount(), 0);
    await sincronizarProyectosConDrive();
    for (const consultarManual of [sincronizarProyectoDrive, sincronizarTodosDrive]) {
        assert.equal((await consultar(consultarManual, p)).success, false);
    }
    for (const modo of ['', 'respaldo', 'solo']) {
        process.env.COPIA_DRIVE = modo;
        assert.equal((await sincronizarProyecto(p)).success, false);
        assert.equal((await sincronizarObraB2(p)).success, false);
    }
    assert.equal((await guardarClasificacion(p, {})).success, false);
    assert.equal(tocar.mock.callCount(), 0);
    const cambios = cambiosDeObra(p, { nombre: p.nombre, carpetaId: randomUUID() });
    assert.equal(cambios.drive_folder_id, undefined);
    assert.equal(cambios.drive_sync_at, undefined);
});

// 2-ene-2027 · La liga no es requisito para ver lo guardado, ni siquiera si falla B2.
test('ventana, terminal y puerta conservan los PDF con y sin carpeta y sin acceso a B2', async t => {
    const p = obra();
    t.mock.method(ProduccionProyecto, 'findByPk', async () => p);
    const escribir = t.mock.method(p, 'update', prohibido);
    t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
    for (const carpeta of [p.drive_folder_id, null]) {
        p.drive_folder_id = carpeta;
        for (const corte of ['', '1']) {
            Object.assign(process.env, ENV_B2_DE_MENTIRA, { TALLER_2027_SIN_DRIVE: corte });
            const ventana = (await consultar(obtenerCarpetaProduccion, p)).data;
            const terminal = (await consultar(obtenerArchivosDrive, p)).data;
            assert.deepEqual(ventana.archivos.map(a => a.id), [p.archivos_manufactura[0].id, p.archivos_ticket[0].id]);
            assert.equal(ventana.archivos[0].link, 'liga de prueba');
            assert.deepEqual(terminal.archivos.manufactura, p.archivos_manufactura);
            assert.equal(terminal.carpetaId, carpeta);
            const puerta = await documentosDeProyecto(p, prohibido);
            assert.deepEqual(puerta.archivos.map(a => a.id), [p.archivos_manufactura[0].id]);
            if (corte) assert.match(ventana.aviso, /B2/);
        }
    }
    assert.equal(escribir.mock.callCount(), 0);
});

// 2-ene-2027 · Una descarga aún valida la raíz y lee el archivo concreto sin enumerar carpetas.
test('el archivo antiguo abre por su liga y entra en el ZIP, sin incluir tickets', async t => {
    const p = obra();
    const plano = p.archivos_manufactura[0];
    const get = t.mock.fn(async ({ fileId, alt }) => {
        assert.equal(fileId, plano.id);
        return { data: alt ? Readable.from([pdf]) : { name: plano.nombre, mimeType: 'application/pdf', parents: [raiz] } };
    });
    const listar = t.mock.fn(prohibido);
    _ponerDriveParaPrueba({ files: { get, list: listar } });
    const abierto = await obtenerArchivoProduccion(plano.id);
    assert.equal(abierto.nombre, plano.nombre);
    const entradas = [];
    for await (const entrada of entradasDelZip({ proyectos: [p], areas: ['manufactura'] })) entradas.push(entrada);
    assert.deepEqual(entradas.filter(a => a.nombre.endsWith('.pdf')).map(a => a.datos), [pdf]);
    assert.equal(listar.mock.callCount(), 0);
    assert.equal(get.mock.calls.filter(c => c.arguments[0].alt === 'media').length, 2);
});

// 2-ene-2027 · El aviso real se sustituye en ambos caminos sin sustituir el registro de los planos.
const conAvisos = avisos => (p, opciones) => sincronizarYAvisar(p, {
    ...opciones, avisarNuevos: async datos => { avisos.push(datos); }, avisarTicket: prohibido
});

test('la subida a Drive agrega solo su PDF y respeta las listas previas y la liga', async () => {
    const proyecto = obra();
    const anterior = structuredClone(proyecto.archivos_manufactura);
    const carpeta = proyecto.drive_folder_id;
    const tickets = structuredClone(proyecto.archivos_ticket);
    const id = randomUUID();
    const avisos = [];
    const escritura = async () => ({ files: {
        list: async () => ({ data: { files: [{ id: randomUUID(), name: 'Ajeno.pdf' }] } }),
        create: async ({ requestBody }) => ({ data: { id, name: requestBody.name, webViewLink: 'vista', webContentLink: 'bajar' } })
    } });
    const r = await subirProduccion({ proyecto, area: 'manufactura', archivos: [archivo] }, { escritura, sincronizarAvisar: conAvisos(avisos) });
    assert.equal(r.sincronizado, true);
    assert.equal(proyecto.drive_folder_id, carpeta);
    assert.deepEqual(proyecto.archivos_ticket, tickets);
    assert.deepEqual(proyecto.archivos_manufactura.slice(0, -1), anterior);
    assert.equal(proyecto.archivos_manufactura.at(-1).id, id);
    assert.equal(proyecto.archivos_manufactura.at(-1).linkDescarga, 'bajar');
    assert.deepEqual(avisos.map(a => a.manufactura), [[r.subidos[0].nombre]]);
});

// 2-ene-2027 · El almacén sigue dependiendo del corte o de la bandera de producción de 2027.
for (const corte of ['', '1']) test(`B2 guarda y muestra un plano ${corte ? 'histórico' : 'de 2027'} sin barrido`, async t => {
    Object.assign(process.env, ENV_B2_DE_MENTIRA, { TALLER_2027_SIN_DRIVE: corte });
    const proyecto = obra();
    if (!corte) proyecto.spreadsheet_row_id = 'OPE_PRUEBA';
    const anterior = proyecto.archivos_manufactura[0];
    const reemplaza = corte ? [anterior.id] : [];
    const b2 = crearB2DeMentira();
    t.mock.method(globalThis, 'fetch', b2.pedir);
    t.mock.method(ProduccionProyecto, 'findByPk', async () => proyecto);
    const avisos = [];
    const r = await subirProduccion({ proyecto, area: 'manufactura', archivos: [archivo], reemplaza },
        { escritura: prohibido, buscarCarpeta: prohibido, sincronizarAvisar: conAvisos(avisos) });
    assert.equal(r.sincronizado, true);
    assert.equal(r.almacen, 'b2');
    assert.equal(avisos.length, 1);
    const id = r.subidos[0].id;
    const terminal = (await consultar(obtenerArchivosDrive, proyecto)).data;
    assert.equal(terminal.archivos.manufactura.at(-1).id, id);
    const ventana = (await consultar(obtenerCarpetaProduccion, proyecto)).data;
    assert.equal(ventana.archivos.filter(a => a.id === id).length, 1);
    const previo = ventana.archivos.find(a => a.id === anterior.id);
    assert.equal(previo.link, anterior.link);
    assert.equal(previo.categoria, corte ? 'anterior' : 'manufactura');
    assert.equal((await abrirArchivoB2(id)).nombre, r.subidos[0].nombre);
    const falla = await listarCarpetaB2(proyecto, { cliente: { listar: prohibido } });
    assert.ok(falla.archivos.some(a => a.id === id));
});

// 2-ene-2027 · El ticket se anota al subirlo y Calidad guarda su reporte en la hoja del aval.
for (const corte of ['', '1']) test(`tickets y reportes conservan el destino ${corte ? 'B2' : 'Drive'}`, async t => {
    process.env.TALLER_2027_SIN_DRIVE = corte;
    const p = obra();
    p.drive_folder_id = null;
    const carpeta = randomUUID();
    const previo = p.archivos_ticket[0];
    t.mock.method(ProduccionProyecto, 'findOne', async () => p);
    const guardados = [];
    const piezas = {
        buscarCarpeta: corte ? prohibido : nombre => carpetaDelProyecto(nombre, { buscar: async () => ({ id: carpeta }) }),
        escrituraConfigurada: corte ? prohibido : () => true,
        subir: corte ? prohibido : async (destino, datos, name) => {
            assert.equal(destino, carpeta);
            guardados.push(name);
            return { id: randomUUID(), name };
        },
        guardarEnB2: corte ? async (proyecto, nombre) => {
            assert.equal(proyecto.id, p.id);
            guardados.push(nombre);
            return { id: randomUUID() };
        } : prohibido
    };
    const ticket = await subirTicketADrive(1, {
        ...piezas, buscarObra: async () => p, generarPDF: async () => pdf,
        cargarPedido: async () => ({ proyecto: p.nombre, ticket_id: 'PRUEBA' }),
        avisarYAnotar: datos => avisarYAnotarTicket({ ...datos, avisar: async () => {} })
    });
    assert.equal(ticket.estado, 'subido');
    assert.equal(p.archivos_ticket[0], previo);
    assert.equal(p.archivos_ticket[1].id, ticket.archivo.id);
    const hoja = { id: 1, proyecto_id: p.id, avalada_en: '2027-01-04', proyecto_nombre: p.nombre, proyecto_clave: claveNombre(p.nombre) };
    const reporte = await subirReporteCalidad(hoja.id, {
        ...piezas, cargarHoja: async () => hoja, generar: async () => ({ pdf, nombreArchivo: 'CALIDAD - Prueba.pdf' }),
        repo: { proyectoPorId: async () => p, obraIdDe: async () => null, hojasPorProyectoId: async () => [hoja] }
    });
    assert.equal(reporte.estado, 'subido');
    assert.equal(cambiosReporteTrasIntento(hoja, reporte).reporte_archivo_id, reporte.archivo.id);
    assert.deepEqual(guardados, ['Ticket-PRUEBA.pdf', 'CALIDAD - Prueba.pdf']);
    assert.equal(p.drive_folder_id, null);
});

// 2-ene-2027 · Comprobar el regreso al programador y la lectura anterior de Drive sin esperar diez minutos.
test('vacía conserva el intervalo y la consulta de la carpeta, con los archivos que hay en Drive', async t => {
    process.env.TALLER_DRIVE_NO_ENTRA = '';
    const p = obra();
    const bandera = (await banderasPlanta()).find(b => b.nombre === 'TALLER_DRIVE_NO_ENTRA');
    assert.equal(bandera.encendida, false);
    const inicial = t.mock.method(globalThis, 'setTimeout', () => {});
    const intervalo = t.mock.method(globalThis, 'setInterval', () => {});
    iniciarJobSincronizacion();
    assert.equal(inicial.mock.calls[0].arguments[1], 60000);
    assert.equal(intervalo.mock.calls[0].arguments[1], 600000);
    inicial.mock.restore();
    intervalo.mock.restore();
    const id = randomUUID();
    const list = t.mock.fn(async () => ({ data: { files: [{ id, name: 'Otro plano.pdf', mimeType: 'application/pdf' }] } }));
    _ponerDriveParaPrueba({ files: { list } });
    t.mock.method(ProduccionProyecto, 'findByPk', async () => p);
    const datos = (await consultar(obtenerCarpetaProduccion, p)).data;
    assert.deepEqual(datos.archivos.map(a => a.id), [id]);
    assert.ok(list.mock.callCount() > 0);
});

// 2-ene-2027 · Guardar el plano de mantenimiento en la ventana no debe pedir producción ni mandar un aviso.
test('los mantenimientos sin extensivo conservan su flujo directo al subir un PDF', async () => {
    const proyecto = { ...obra(), tipo_proyecto: 'MTO', es_extensivo: false };
    const avisos = [];
    const escritura = async () => ({ files: {
        list: async () => ({ data: { files: [] } }),
        create: async () => ({ data: { id: randomUUID() } })
    } });
    const r = await subirProduccion({ proyecto, area: 'herreria', archivos: [archivo] }, { escritura, sincronizarAvisar: conAvisos(avisos) });
    assert.equal(r.sincronizado, true);
    assert.equal(avisos.length, 0);
    assert.equal(proyecto.tiene_herreria, false);
    assert.equal(proyecto.archivos_herreria[0].id, r.subidos[0].id);
});

// 2-ene-2027 · El Índice de diciembre contra una tabla en memoria. Cada vuelta recibe [nombre, tipo, columna J] por renglón.
const taller = (t, obras) => {
    for (const nivel of /** @type {const} */ (['log', 'warn'])) t.mock.method(console, nivel, () => {});
    Object.assign(process.env, { HOJAS_PROPIAS: '', EMPATE_POR_OBRA: '', TALLER_RESPETAR_EDICIONES_MANUALES: '', CALIDAD_AVAL_CIERRA: '' });
    const tabla = [];
    const alta = datos => {
        const fila = { id: tabla.length + 1, activo: true, etapa_actual: 'produccion', fecha_limite: null, es_extensivo: false,
            es_premium: false, drive_folder_id: null, drive_sync_at: null, tiene_manufactura: false, tiene_herreria: false,
            archivos_manufactura: null, archivos_herreria: null, archivos_ticket: null, ...datos,
            async update(cambios) { Object.assign(this, cambios); } };
        tabla.push(fila);
        return fila;
    };
    for (const [renglon, nombre, tipo = 'A'] of obras) alta({
        nombre, tipo_proyecto: tipo, spreadsheet_row_id: `DICIEMBRE_${renglon}`, drive_folder_id: `carpeta ${nombre}`, drive_sync_at: '2026-12-15',
        tiene_manufactura: true, archivos_manufactura: [{ id: `plano ${nombre}`, nombre: `${nombre}.pdf` }], archivos_herreria: [],
        archivos_ticket: [{ id: `ticket ${nombre}`, nombre: 'Ticket.pdf' }]
    });
    t.mock.method(ProduccionProyecto, 'findAll', async ({ where }) => {
        const fuera = where.spreadsheet_row_id[Op.notIn];
        return tabla.filter(o => !fuera || (o.activo && !fuera.includes(o.spreadsheet_row_id)));
    });
    t.mock.method(ProduccionProyecto, 'findOne', async ({ where }) => tabla.find(o => o.spreadsheet_row_id === where.spreadsheet_row_id) ?? null);
    t.mock.method(ProduccionProyecto, 'create', async datos => alta(datos));
    const transaccion = t.mock.method(sequelize, 'transaction', async hacer => hacer({ LOCK: { UPDATE: 'UPDATE' } }));
    t.after(() => _ponerSheetsParaPrueba(null));
    return {
        tabla, transaccion,
        vuelta: async filas => {
            _ponerSheetsParaPrueba({ spreadsheets: { values: { get: async () => ({
                data: { values: filas.map(([nombre, tipo = 'A', j = '']) => (nombre ? [nombre, '', '', '', '', '', '', '', j, tipo] : [])) }
            }) } } });
            return sincronizarConDB('DICIEMBRE', { anio: 2026 });
        },
        // 2-ene-2027 · De cada obra activa: nombre, planos de Manufactura y su marca.
        activas: () => tabla.filter(o => o.activo).map(o => [o.nombre, (o.archivos_manufactura || []).map(a => a.nombre).join(), o.tiene_manufactura]),
        avisos: () => console.warn['mock'].calls.map(c => c.arguments[0]).join('\n')
    };
};
const suyo = nombre => [nombre, `${nombre}.pdf`, true];

test('si se borra o se mete un renglón del Índice, los planos siguen a su obra por el nombre', async t => {
    const uno = 'UNO / NORTE - TOLDO', dos = 'DOS / SUR - TOLDO', tres = 'TRES / CENTRO - TOLDO', nueva = 'NUEVA / PLAYA - TOLDO';
    const { tabla, vuelta, activas, avisos, transaccion } = taller(t, [[6, uno], [7, dos], [8, tres]]);
    await vuelta([[uno], [dos], [tres]]);
    assert.equal(transaccion.mock.callCount(), 0, 'sin cambios no se toca nada');

    const borrado = await vuelta([[dos], [tres]]);
    assert.deepEqual(activas(), [suyo(dos), suyo(tres)]);
    assert.deepEqual([tabla[0].drive_folder_id, tabla[0].archivos_ticket[0].id], [`carpeta ${dos}`, `ticket ${dos}`]);
    assert.deepEqual([borrado.creados, borrado.actualizados, borrado.desactivados], [0, 2, 1]);
    assert.match(avisos(), /Ninguna obra de DICIEMBRE tomó los planos de "UNO \/ NORTE - TOLDO": UNO \/ NORTE - TOLDO\.pdf/);

    // 2-ene-2027 · Comparten TOLDO, pero no son la misma obra. El renglón 8 vuelve y el 9 se crea con los planos que bajaron.
    tabla[1].archivos_manufactura = [{ id: 'plano nuevo', nombre: 'Corregido.pdf' }];
    const metido = await vuelta([[nueva], [dos], ['CUATRO / LAGO - TOLDO'], [tres]]);
    assert.deepEqual(activas(), [[nueva, '', false], suyo(dos), ['CUATRO / LAGO - TOLDO', '', false], [tres, 'Corregido.pdf', true]]);
    assert.equal(tabla[0].drive_folder_id, null);
    assert.equal(metido.creados, 1);
    assert.match(avisos(), /"NUEVA \/ PLAYA - TOLDO" \(DICIEMBRE, fila 6\) ocupa el renglón que era de "DOS \/ SUR - TOLDO" y quedó sin planos/);
    assert.doesNotMatch(avisos(), /tomó los planos de "(DOS|TRES)/);

    // 2-ene-2027 · Un renglón que se corta y se pega más abajo en otra vuelta recupera lo suyo.
    await vuelta([[nueva], [''], ['CUATRO / LAGO - TOLDO'], [tres]]);
    await vuelta([[nueva], [''], ['CUATRO / LAGO - TOLDO'], [tres], [dos]]);
    assert.deepEqual(activas().find(([nombre]) => nombre === dos), suyo(dos));
});

test('un renglón reutilizado queda sin planos. Un nombre corregido y las obras con el mismo nombre conservan los suyos', async t => {
    const { tabla, vuelta, activas, avisos } = taller(t, [[6, 'ARBOL / NORTE - TOLDO'], [7, 'BARCO / SUR - TOLDO'], [8, 'CASCO - VELARIA'], [9, 'CASCO - VELARIA'], [10, 'DUNAS - TOLDO']]);
    tabla[3].archivos_manufactura = [{ id: 'segunda', nombre: 'Segunda.pdf' }];
    await vuelta([['ÁRBOL / NORTE 2 - TOLDO'], ['FAROL / ORIENTE - TOLDO'], ['CASCO - VELARIA'], ['CASCO - VELARIA'], ['DUNAS - TOLDO']]);
    assert.deepEqual(activas().slice(0, 2), [['ÁRBOL / NORTE 2 - TOLDO', 'ARBOL / NORTE - TOLDO.pdf', true], ['FAROL / ORIENTE - TOLDO', '', false]]);
    assert.doesNotMatch(avisos(), /ÁRBOL/);
    assert.match(avisos(), /"FAROL .* quedó sin planos/);

    await vuelta([['FAROL / ORIENTE - TOLDO'], ['CASCO - VELARIA'], ['CASCO - VELARIA'], ['DUNAS - TOLDO']]);
    const casco = activas().filter(([nombre]) => nombre === 'CASCO - VELARIA').map(([, planos]) => planos);
    assert.deepEqual(casco.sort(), ['CASCO - VELARIA.pdf', 'Segunda.pdf']);
    assert.deepEqual(activas().at(-1), suyo('DUNAS - TOLDO'));

    // 2-ene-2027 · Otra obra del mismo cliente en su renglón tampoco hereda: la de antes bajó con sus planos.
    await vuelta([['FAROL / ORIENTE - TOLDO'], ['CASCO - VELARIA'], ['CASCO - VELARIA'], ['DUNAS - PERGOLA'], ['DUNAS - TOLDO']]);
    assert.deepEqual(activas().slice(-2), [['DUNAS - PERGOLA', '', false], suyo('DUNAS - TOLDO')]);
});

test('con la bandera vacía el renglón recorrido solo cambia el nombre y las marcas esperan a la revisión de Drive', async t => {
    process.env.TALLER_DRIVE_NO_ENTRA = '';
    const { tabla, vuelta, transaccion } = taller(t, [[6, 'OBRA UNO'], [7, 'OBRA DOS']]);
    await vuelta([['OBRA DOS', 'MTO']]);
    assert.deepEqual([tabla[0].nombre, tabla[0].archivos_manufactura[0].nombre, tabla[0].tiene_manufactura, tabla[0].drive_folder_id],
        ['OBRA DOS', 'OBRA UNO.pdf', true, 'carpeta OBRA UNO']);
    assert.equal(transaccion.mock.callCount(), 0);
    assert.deepEqual(cambiosDeObra({ ...obra(), tipo_proyecto: 'A' }, { nombre: 'OBRA FICTICIA', tipo_proyecto: 'MTO' }), { tipo_proyecto: 'MTO' });
});

// 2-ene-2027 · Los planos ya guardados entran o salen del taller cuando cambia el tipo, sin volver a subirlos.
test('las marcas de producción siguen al tipo, EXTENSIVO y PREMIUM en el Índice y en el Libro', async t => {
    const { tabla, vuelta } = taller(t, [[6, 'OBRA UNO', 'MTO']]);
    const [p] = tabla;
    Object.assign(p, { tiene_manufactura: false, archivos_herreria: [{ id: 'base', nombre: 'Base.pdf' }] });
    const marcas = () => [p.tiene_manufactura, p.tiene_herreria];
    for (const [tipo, j, esperadas] of /** @type {const} */ ([['MTO', '', false], ['MTO', 'EXTENSIVO', true], ['MTO', 'PREMIUM', false], ['GTIA', '', false],
        ['B', '', true], ['GTIA', '', false], ['GTIA', 'EXTENSIVO', true]])) {
        await vuelta([['OBRA UNO', tipo, j]]);
        assert.deepEqual(marcas(), [esperadas, esperadas], `${tipo} ${j}`);
    }

    const existente = { ...obra(), tipo_proyecto: 'MTO', es_extensivo: false, es_premium: false, tiene_manufactura: false };
    const pedido = (extensivo, premium = false) => ({ nombre: existente.nombre, tipo_proyecto: 'MTO', libro: { extensivo, premium } });
    assert.deepEqual(cambiosDeObra(existente, pedido(false)), {});
    assert.deepEqual(cambiosDeObra(existente, pedido(true)), { es_extensivo: true, tiene_manufactura: true });
    Object.assign(existente, { es_extensivo: true, tiene_manufactura: true });
    assert.deepEqual(cambiosDeObra(existente, pedido(true, true)), { es_premium: true, tiene_manufactura: false });
    assert.deepEqual(cambiosDeObra(existente, { nombre: existente.nombre, tipo_proyecto: 'A' }), { tipo_proyecto: 'A' });
});

// 2-ene-2027 · El PDF de B2 se queda en la carpeta del renglón anterior. La terminal lo abre porque está en la lista de su obra.
test('la terminal abre un plano de B2 que cambió de renglón con su obra, solo si está en su lista', async t => {
    Object.assign(process.env, ENV_B2_DE_MENTIRA, { TALLER_2027_SIN_DRIVE: '1' });
    const { tabla, vuelta } = taller(t, [[6, 'OBRA UNO'], [7, 'OBRA DOS']]);
    const b2 = crearB2DeMentira();
    t.mock.method(globalThis, 'fetch', b2.pedir);
    t.mock.method(ProduccionProyecto, 'findByPk', async id => tabla.find(o => o.id === Number(id)) ?? null);
    for (const proyecto of tabla) {
        proyecto.reload = async () => {};
        await subirProduccion({ proyecto, area: 'manufactura', archivos: [archivo] }, { sincronizarAvisar: conAvisos([]) });
    }
    const [deUno, deDos] = tabla.map(o => o.archivos_manufactura.at(-1).id);
    await vuelta([['OBRA DOS']]);
    assert.equal(tabla[0].archivos_manufactura.at(-1).id, deDos);
    const pedir = async (id, plano) => {
        const res = Object.assign(new Writable({ write: (_, __, listo) => listo() }), {
            codigo: 200, setHeader() {}, status(codigo) { this.codigo = codigo; return this; }, json() { this.end(); }
        });
        const fin = once(res, 'finish');
        await verPlanoTerminal({ params: { id }, query: { archivo: plano }, terminal: { tipo: 'propio', valido: true, area: 'manufactura' } }, res);
        await fin;
        return res.codigo;
    };
    assert.equal(await pedir('1', deDos), 200);
    assert.equal(await pedir('1', deUno), 404);
    assert.equal(await pedir('abc', deDos), 404);
    process.env.TALLER_DRIVE_NO_ENTRA = '';
    assert.equal(await pedir('1', deDos), 404);
});
