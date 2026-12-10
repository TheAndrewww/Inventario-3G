// TAL-16 (10-dic-2026): la liga y el reporte se prueban con obras inventadas, sin base ni red.
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { Op } from 'sequelize';
import { crearRepoMemoria } from './_calidadMemoria.js';
import { crearB2DeMentira, ENV_B2_DE_MENTIRA } from './_b2DeMentira.js';

// TAL-16 (10-dic-2026): evita cargar la configuración local al importar los servicios.
const VARIABLES = ['NODE_ENV', 'DATABASE_URL', 'PANEL_CALIDAD', 'CALIDAD_AVAL_CIERRA', 'CALIDAD_DEFECTO_REABRE',
    'TALLER_CALIDAD_2027', 'TALLER_PRODUCCION_B2', 'TALLER_B2_KEY_ID', 'TALLER_B2_KEY', 'TALLER_B2_BUCKET',
    'TALLER_B2_ENDPOINT', 'TALLER_B2_PREFIJO'];
const guardarEnv = () => Object.fromEntries(VARIABLES.map((nombre) => [nombre, process.env[nombre]]));
const ponerEnv = (env) => {
    for (const nombre of VARIABLES) {
        if (env[nombre] === undefined) delete process.env[nombre];
        else process.env[nombre] = env[nombre];
    }
};
const ENV_PRUEBA = { NODE_ENV: 'production', DATABASE_URL: 'postgres://prueba:prueba@base-taller.invalid:9/prueba' };
const envAlImportar = guardarEnv();
ponerEnv(ENV_PRUEBA);
const logAlImportar = mock.method(console, 'log', () => {});
const { ProduccionProyecto } = await import('../src/models/index.js');
const { sequelize } = await import('../src/config/database.js');
const { CalidadHoja } = await import('../src/models/Calidad.js');
const S = await import('../src/services/calidad.service.js');
const Rep = await import('../src/services/calidadReporte.service.js');
const B = await import('../src/services/produccionB2.service.js');
const { calidad2027 } = await import('../src/utils/banderasCalidad.js');
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');
const { crearRutasCalidad, PREFIJO_CALIDAD } = await import('../src/routes/calidad.routes.js');
logAlImportar.mock.restore();
ponerEnv(envAlImportar);

// TAL-16 (10-dic-2026): cada caso deja el entorno y las piezas de red como estaban.
const sinLlamar = () => assert.fail('Esta pieza no se debe llamar');
let envGuardado;
let fetchGuardado;
let red;
let base;
let repo;
beforeEach((t) => {
    envGuardado = guardarEnv();
    ponerEnv({ ...ENV_PRUEBA, PANEL_CALIDAD: '1' });
    fetchGuardado = globalThis.fetch;
    red = t.mock.fn(sinLlamar);
    globalThis.fetch = red;
    base = t.mock.method(sequelize, 'query', sinLlamar);
    for (const metodo of ['log', 'info', 'debug', 'warn', 'error']) t.mock.method(console, metodo, () => {});
    repo = crearRepoMemoria(ProduccionProyecto);
});
afterEach(() => {
    ponerEnv(envGuardado);
    globalThis.fetch = fetchGuardado;
    assert.equal(red.mock.callCount(), 0);
    assert.equal(base.mock.callCount(), 0);
});

// TAL-16 (10-dic-2026): parte de una hoja avalada cuya subida sigue en cola.
const NOMBRE = 'VELARIA DE PRUEBA 2027';
const NUEVO = 'TOLDO DE PRUEBA';
const AVAL = new Date('2027-01-06T15:00:00Z');
const obraAvalada = async ({ llave = 'OPE_ped41', obraId = null } = {}) => {
    const proyecto = repo.agregarProyecto({ id: 1, nombre: NOMBRE, spreadsheet_row_id: llave }, obraId);
    const hoja = await repo.crearHoja({
        proyecto_id: proyecto.id, proyecto_nombre: NOMBRE, proyecto_clave: S.claveNombre(NOMBRE),
        obra_id: obraId, estado: 'avalada', avalada_en: AVAL, avalada_por: 'Revisión de prueba',
        reporte_estado: 'pendiente'
    });
    return { proyecto, hoja };
};
const intentar = (hoja, piezas = {}) => Rep.subirReporteCalidad(hoja.id, {
    repo, fechaDe: () => null, logo: null, escrituraConfigurada: () => true,
    buscarCarpeta: sinLlamar, subir: sinLlamar, guardarEnB2: sinLlamar, ...piezas
});
const procesar = (hoja, piezas, ahora = AVAL) => Rep.procesarReporteCalidad(hoja.id, {
    repo, ahora, subirReporte: () => intentar(hoja, piezas)
});

// TAL-16 (10-dic-2026): deja constancia de lo que hace hoy el Taller cuando se renombra una obra.
test('apagada, el cambio de nombre oculta la hoja avalada aunque siga guardada con el mismo proyecto_id', async () => {
    const { proyecto, hoja } = await obraAvalada();
    proyecto.nombre = NUEVO;
    assert.equal(await S.ligarHoja(await S.cargarObra(proyecto.id, { repo }), { repo }), null);
    assert.equal((await S.vistaObra(proyecto.id, { repo })).hoja.id, null);
    assert.equal(hoja.proyecto_id, proyecto.id);
    assert.equal(hoja.proyecto_nombre, NOMBRE);
    assert.equal(hoja.avalada_en, AVAL);
    assert.equal(repo._hojas.length, 1);

    await procesar(hoja);
    assert.equal(hoja.reporte_estado, 'error');
    assert.match(hoja.reporte_error, /ahora es «TOLDO DE PRUEBA»/);
    assert.equal(hoja.reporte_siguiente_intento.getTime(), AVAL.getTime() + 10 * 60000);
});

test('apagada, otra obra activa con el nombre anterior recibe la hoja avalada', async () => {
    const { proyecto, hoja } = await obraAvalada();
    proyecto.nombre = NUEVO;
    const otra = repo.agregarProyecto({ id: 2, nombre: NOMBRE, spreadsheet_row_id: 'OPE_ped42' });
    assert.equal(await S.ligarHoja(await S.cargarObra(proyecto.id, { repo }), { repo }), null);
    assert.equal(hoja.proyecto_id, otra.id);
    assert.equal((await S.vistaObra(otra.id, { repo })).hoja.id, hoja.id);
});

test('apagada, sigue buscando la carpeta de Drive de una obra de Operación por nombre', async (t) => {
    process.env.TALLER_PRODUCCION_B2 = '1';
    const { hoja } = await obraAvalada();
    const buscarCarpeta = t.mock.fn(async () => ({ carpetaId: null }));
    assert.deepEqual(await intentar(hoja, { buscarCarpeta }), {
        estado: 'sin_carpeta', motivo: `Carpeta del proyecto "${NOMBRE}" no encontrada en Drive`
    });
    assert.deepEqual(buscarCarpeta.mock.calls.map((c) => c.arguments), [[NOMBRE]]);
});

test('apagada, revisa el permiso de Drive antes de cargar la obra', async (t) => {
    const { hoja } = await obraAvalada();
    const cargarProyecto = t.mock.method(repo, 'proyectoPorId', sinLlamar);
    await assert.rejects(intentar(hoja, { escrituraConfigurada: () => false }), /Drive no está autorizado/);
    assert.equal(cargarProyecto.mock.callCount(), 0);
});

// TAL-16 (10-dic-2026): el panel habilita la liga fija y producción habilita el destino B2.
test('las banderas están apagadas por omisión y cuentan solo con sus dependencias', () => {
    assert.equal(calidad2027(), false);
    assert.equal(Rep.reporteCalidadAB2(), false);
    process.env.TALLER_CALIDAD_2027 = '1';
    delete process.env.PANEL_CALIDAD;
    assert.equal(calidad2027(), false);
    assert.equal(Rep.reporteCalidadAB2({ TALLER_PRODUCCION_B2: '1' }), false);
    process.env.PANEL_CALIDAD = '1';
    assert.equal(calidad2027(), true);
    assert.equal(Rep.reporteCalidadAB2(), false);
    assert.equal(Rep.reporteCalidadAB2({ TALLER_PRODUCCION_B2: '1' }), true);
});

test('banderasPlanta muestra la nueva bandera apagada por omisión', async () => {
    const bandera = async () => (await banderasPlanta()).find((b) => b.nombre === 'TALLER_CALIDAD_2027');
    assert.deepEqual(await bandera(), { nombre: 'TALLER_CALIDAD_2027', encendida: false });
    process.env.TALLER_CALIDAD_2027 = '1';
    assert.deepEqual(await bandera(), { nombre: 'TALLER_CALIDAD_2027', encendida: true });
});

// TAL-16 (10-dic-2026): la hoja avalada conserva su obra al cambiar el nombre en Operación.
test('con la liga fija, la vista conserva el aval y el reporte sigue por Drive si B2 está apagado', async (t) => {
    process.env.TALLER_CALIDAD_2027 = '1';
    const { proyecto, hoja } = await obraAvalada();
    proyecto.nombre = NUEVO;
    const obra = await S.cargarObra(proyecto.id, { repo });
    assert.equal(await S.ligarHoja(obra, { repo, escribir: false }), hoja);
    assert.equal(hoja.proyecto_nombre, NOMBRE);
    assert.deepEqual(repo._eventos, []);

    const v = await S.vistaObra(proyecto.id, { repo });
    assert.equal(v.hoja.id, hoja.id);
    assert.equal(v.hoja.estado, 'avalada');
    assert.equal(v.obra.proyecto, NUEVO);
    assert.equal(hoja.proyecto_nombre, NUEVO);
    assert.equal(hoja.proyecto_clave, S.claveNombre(NUEVO));
    assert.deepEqual(v.eventos.map(({ tipo, detalle }) => [tipo, detalle]), [
        ['religo', `La obra de Operación cambió de nombre: «${NOMBRE}» → «${NUEVO}»`]
    ]);

    const buscarCarpeta = t.mock.fn(async () => ({ carpetaId: null }));
    assert.equal((await intentar(hoja, { buscarCarpeta })).estado, 'sin_carpeta');
    assert.deepEqual(buscarCarpeta.mock.calls.map((c) => c.arguments), [[NUEVO]]);
    assert.equal(repo._eventos.length, 1);
});

test('otra obra activa no toma la hoja de Operación aunque se abra primero con el nombre anterior', async () => {
    process.env.TALLER_CALIDAD_2027 = '1';
    const { proyecto, hoja } = await obraAvalada();
    proyecto.nombre = NUEVO;
    const otra = repo.agregarProyecto({ id: 2, nombre: NOMBRE, spreadsheet_row_id: 'OPE_ped42' });
    assert.equal((await S.vistaObra(otra.id, { repo })).hoja.id, null);
    assert.equal((await S.vistaObra(proyecto.id, { repo })).hoja.id, hoja.id);
    assert.equal(hoja.proyecto_id, proyecto.id);
    assert.equal((await S.vistaObra(otra.id, { repo })).hoja.id, null);
});

test('la liga fija prefiere la hoja con la clave actual y le anota el ID 3G nuevo', async () => {
    process.env.TALLER_CALIDAD_2027 = '1';
    const { proyecto, hoja: anterior } = await obraAvalada();
    const obraId = '3G-27-0041';
    proyecto.nombre = NUEVO;
    const actual = await repo.crearHoja({
        proyecto_id: proyecto.id, proyecto_nombre: NUEVO, proyecto_clave: S.claveNombre(NUEVO)
    });
    repo._obraIds.set(proyecto.id, obraId);
    assert.equal(await S.ligarHoja(await S.cargarObra(proyecto.id, { repo }), { repo }), actual);
    assert.equal(actual.obra_id, obraId);
    assert.equal(anterior.obra_id, null);
    assert.deepEqual(repo._eventos, []);
});

// TAL-16 (10-dic-2026): un renglón del Índice sigue necesitando que se compruebe a qué obra pertenece.
test('con la bandera encendida, un renglón movido espera a que la hoja se religue al Índice', async (t) => {
    process.env.TALLER_CALIDAD_2027 = '1';
    const obraId = '3G-26-0041';
    const { proyecto, hoja } = await obraAvalada({ llave: 'DICIEMBRE_14', obraId });
    const vecino = repo.agregarProyecto({ id: 3, nombre: NUEVO, spreadsheet_row_id: 'DICIEMBRE_16' });
    await S.hojaDeObra(await S.cargarObra(vecino.id, { repo }), { repo });
    proyecto.nombre = NUEVO;
    repo._obraIds.delete(proyecto.id);
    vecino.activo = false;
    const movida = repo.agregarProyecto({ id: 2, nombre: NOMBRE, spreadsheet_row_id: 'DICIEMBRE_15' }, obraId);
    const buscarCarpeta = t.mock.fn(async () => ({ carpetaId: 'carpeta-de-prueba' }));
    const subir = t.mock.fn(async () => ({ id: 'archivo-de-prueba' }));
    const piezas = { buscarCarpeta, subir };
    await procesar(hoja, piezas);
    assert.equal(buscarCarpeta.mock.callCount(), 0);
    assert.equal(subir.mock.callCount(), 0);
    assert.equal(hoja.reporte_estado, 'error');
    assert.match(hoja.reporte_error, /ahora es «TOLDO DE PRUEBA»/);

    await S.vistaObra(obraId, { repo });
    assert.equal(hoja.proyecto_id, movida.id);
    await procesar(hoja, piezas, hoja.reporte_siguiente_intento);
    assert.deepEqual(buscarCarpeta.mock.calls.map((c) => c.arguments), [[NOMBRE]]);
    assert.equal(subir.mock.callCount(), 1);
    assert.equal(hoja.reporte_estado, 'subido');
});

// TAL-16 (10-dic-2026): la subida de 2027 usa la carpeta de la llave, aun con nombres repetidos.
const activarB2 = (extra = {}) => Object.assign(process.env, {
    TALLER_CALIDAD_2027: '1', ...ENV_B2_DE_MENTIRA, ...extra
});
const ARCHIVO = `CALIDAD - ${NOMBRE} - 2027-01-06.pdf`;
const OBJETO = `taller/produccion/OPE_ped41/${ARCHIVO}`;
test('el reporte se guarda en B2, se anota en la hoja y se oculta en la ventana de la obra', async (t) => {
    activarB2();
    const { proyecto, hoja } = await obraAvalada();
    repo.agregarProyecto({ id: 2, nombre: NOMBRE, spreadsheet_row_id: 'OPE_ped42' });
    const b2 = crearB2DeMentira();
    globalThis.fetch = b2.pedir;
    const escrituraConfigurada = t.mock.fn(sinLlamar);
    const buscarCarpeta = t.mock.fn(sinLlamar);
    const guardarEnB2 = t.mock.fn(B.guardarPDFEnObraB2);
    let resultado;
    await Rep.procesarReporteCalidad(hoja.id, {
        repo, ahora: AVAL,
        subirReporte: async () => (resultado = await intentar(hoja, { escrituraConfigurada, buscarCarpeta, guardarEnB2 }))
    });
    assert.equal(escrituraConfigurada.mock.callCount(), 0);
    assert.equal(buscarCarpeta.mock.callCount(), 0);
    assert.deepEqual(b2.llamadas, [['PUT', OBJETO], ['GET', '']]);
    const { pdf, tipo } = b2.objetos.get(OBJETO);
    assert.equal(tipo, 'application/pdf');
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.deepEqual(guardarEnB2.mock.calls.map((c) => c.arguments), [[proyecto, ARCHIVO, pdf]]);
    assert.match(resultado.archivo.id, /^b2_1_/);
    assert.deepEqual(resultado, { estado: 'subido', archivo: { id: resultado.archivo.id }, nombreArchivo: ARCHIVO, almacen: 'b2' });
    assert.equal(hoja.reporte_estado, 'subido');
    assert.equal(hoja.reporte_archivo_id, resultado.archivo.id);
    assert.ok(hoja.reporte_archivo_id.length <= 100);
    assert.equal(hoja.reporte_siguiente_intento, null);
    assert.ok(console.log.mock.calls.some((c) => String(c.arguments[0]).includes('guardado en el almacén de 2027 (B2)')));

    const cfg = B.configB2();
    const { sueltos } = await B.listarObraB2(proyecto, { cfg, cliente: B.crearClienteB2(cfg) });
    assert.deepEqual(B.clasificarObjetosB2(proyecto, sueltos).archivos, {
        herreria: [], manufactura: [], tickets: [], ignorados: [ARCHIVO]
    });
    assert.deepEqual(await B.listarCarpetaB2(proyecto), { archivos: [], ocultos: 1 });
});

test('si falla la lectura de B2 después de guardar, el reporte conserva un id calculado', async () => {
    activarB2();
    const { proyecto, hoja } = await obraAvalada();
    const b2 = crearB2DeMentira({ falla: (metodo) => metodo === 'GET' });
    globalThis.fetch = b2.pedir;
    const resultado = await intentar(hoja, { guardarEnB2: B.guardarPDFEnObraB2, escrituraConfigurada: sinLlamar });
    assert.deepEqual(resultado, {
        estado: 'subido', archivo: { id: B.idB2(proyecto.id, ARCHIVO) }, nombreArchivo: ARCHIVO, almacen: 'b2'
    });
    assert.ok(b2.objetos.has(OBJETO));
});

// TAL-16 (10-dic-2026): un fallo de B2 entra a la misma cola de errores y respeta los siete días.
test('las variables faltantes de B2 se anotan por nombre y dejan otro intento', async () => {
    activarB2();
    delete process.env.TALLER_B2_KEY;
    delete process.env.TALLER_B2_ENDPOINT;
    const { hoja } = await obraAvalada();
    const piezas = { guardarEnB2: B.guardarPDFEnObraB2, escrituraConfigurada: sinLlamar };
    await assert.rejects(intentar(hoja, piezas), (error) => error instanceof B.ErrorB2 && error.codigo === 'SIN_CONFIG');
    await procesar(hoja, piezas);
    assert.equal(hoja.reporte_estado, 'error');
    assert.equal(hoja.reporte_error, 'El almacén de 2027 (B2) no está configurado (faltan TALLER_B2_KEY, TALLER_B2_ENDPOINT)');
    for (const [nombre, valor] of Object.entries(ENV_B2_DE_MENTIRA)) {
        if (nombre.startsWith('TALLER_B2_')) assert.ok(!hoja.reporte_error.includes(valor));
    }
    assert.equal(hoja.reporte_siguiente_intento.getTime(), AVAL.getTime() + 10 * 60000);
});

test('un B2 caído se reintenta con el tope de siete días desde el aval', async (t) => {
    activarB2();
    const { hoja } = await obraAvalada();
    const b2 = crearB2DeMentira({ falla: () => true });
    globalThis.fetch = b2.pedir;
    await procesar(hoja, { guardarEnB2: B.guardarPDFEnObraB2, escrituraConfigurada: sinLlamar });
    assert.deepEqual(b2.llamadas, [['PUT', OBJETO]]);
    assert.equal(hoja.reporte_estado, 'error');
    assert.equal(hoja.reporte_error, 'B2 respondió 503 (FallaDePrueba)');
    assert.equal(hoja.reporte_siguiente_intento.getTime(), AVAL.getTime() + 10 * 60000);
    const buscar = t.mock.method(CalidadHoja, 'findAll', async ({ where }) =>
        hoja.avalada_en >= where.avalada_en[Op.gte] ? [hoja] : []);
    const limite = AVAL.getTime() + 7 * 86400000;
    assert.deepEqual(await Rep.hojasPorReintentar(new Date(limite)), [hoja]);
    assert.deepEqual(await Rep.hojasPorReintentar(new Date(limite + 1)), []);
    assert.deepEqual(buscar.mock.calls[0].arguments[0].where[Op.or][0].reporte_estado[Op.in], ['error', 'sin_carpeta']);
});

test('con B2 encendido la obra de 2026 pasa por Drive después de cargar la obra', async (t) => {
    activarB2();
    const { hoja, proyecto } = await obraAvalada({ llave: 'DICIEMBRE_14' });
    const pasos = [];
    t.mock.method(repo, 'proyectoPorId', async () => { pasos.push('obra'); return proyecto; });
    const archivo = { id: 'archivo-de-prueba' };
    const pdf = Buffer.from('%PDF-1.4');
    const resultado = await intentar(hoja, {
        escrituraConfigurada: () => { pasos.push('permiso'); return true; },
        buscarCarpeta: async (nombre) => { pasos.push(['carpeta', nombre]); return { carpetaId: 'carpeta-de-prueba' }; },
        generar: async (ref) => { pasos.push(['generar', ref]); return { pdf, nombreArchivo: ARCHIVO }; },
        subir: async (...args) => { pasos.push(['subir', ...args]); return archivo; }
    });
    assert.deepEqual(pasos, ['obra', 'permiso', ['carpeta', NOMBRE], ['generar', proyecto.id],
        ['subir', 'carpeta-de-prueba', pdf, ARCHIVO]]);
    assert.deepEqual(resultado, { estado: 'subido', archivo, nombreArchivo: ARCHIVO });
});

// TAL-16 (10-dic-2026): el PDF se puede pedir por su ruta de calidad con sesión, sin abrir sockets.
test('la ruta del reporte responde con el PDF de la obra guardada en B2 cuando hay sesión', async () => {
    activarB2();
    const { hoja, proyecto } = await obraAvalada();
    globalThis.fetch = crearB2DeMentira().pedir;
    await procesar(hoja, { guardarEnB2: B.guardarPDFEnObraB2, escrituraConfigurada: sinLlamar });
    assert.equal(hoja.reporte_estado, 'subido');
    globalThis.fetch = red;

    const router = express.Router();
    router.use(PREFIJO_CALIDAD, crearRutasCalidad({
        repo, fechaDe: () => null, logo: null,
        verificarSesion(req, res, next) {
            assert.equal(req.get('Authorization'), 'Bearer sesion-de-prueba');
            req.usuario = { rol: 'almacen' };
            next();
        }
    }));
    const pedir = (autorizacion) => new Promise((resolve, reject) => {
        const cabeceras = {};
        const req = {
            method: 'GET', url: `${PREFIJO_CALIDAD}/obras/${proyecto.id}/reporte.pdf`,
            get: (nombre) => nombre === 'Authorization' ? autorizacion : undefined
        };
        const res = {
            status(codigo) { this.codigo = codigo; return this; },
            set(nombre, valor) { cabeceras[nombre] = valor; return this; },
            json(cuerpo) { this.send(cuerpo); },
            send(cuerpo) { this.headersSent = true; resolve({ codigo: this.codigo, cabeceras, cuerpo }); }
        };
        router.handle(req, res, (error) => reject(error || new Error('La ruta no contestó')));
    });
    assert.equal((await pedir()).codigo, 401);
    const { codigo, cabeceras, cuerpo } = await pedir('Bearer sesion-de-prueba');
    assert.equal(codigo, 200);
    assert.equal(cabeceras['Content-Type'], 'application/pdf');
    assert.equal(cabeceras['Content-Disposition'], `inline; filename="${ARCHIVO}"`);
    assert.equal(cuerpo.subarray(0, 5).toString(), '%PDF-');
});
