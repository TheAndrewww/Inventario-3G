/**
 * Frente 03 (noche del 3-dic-2026) · La carpeta no se pierde al cambiar el nombre (TALLER_CARPETA_ESTABLE).
 *
 * Sin base y sin Drive: Drive es un cliente de mentira con carpetas por padre y metadatos por id; la obra es un objeto
 * que anota sus cambios.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
console.error = () => {};

process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
for (const v of ['TALLER_CARPETA_ESTABLE', 'TALLER_PRODUCCION_POR_ANIO']) delete process.env[v];

const drive = await import('../src/services/googleDrive.service.js');
const T = await import('../src/services/ticketDrive.service.js');
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');

const PROD_2026 = '1CsvTpQCIYpgnYn9dJoj9HqGYO-nInsok';
const reciente = () => new Date().toISOString();

beforeEach(() => { delete process.env.TALLER_CARPETA_ESTABLE; });
afterEach(() => { drive._ponerDriveParaPrueba(null); });

/**
 * PRODUCCION 2026 › DICIEMBRE 29-02 › carpetas de obra. La carpeta guardada de la obra se llama «OTRA CARPETA | CASA»;
 * en el ÍNDICE la obra ya se llama distinto y no comparte palabras con su carpeta.
 */
const driveDeMentira = ({ carpetasDelMes = [], meta = {}, archivos = {}, fallaGet = false } = {}) => {
    const pedidos = [];
    const hijos = { [PROD_2026]: [{ id: 'mes-dic', name: 'DICIEMBRE 29-02' }], 'mes-dic': carpetasDelMes, ...archivos };
    return {
        pedidos,
        files: {
            list: async ({ q }) => {
                const padre = /'([^']+)' in parents/.exec(q)?.[1];
                pedidos.push(['list', padre]);
                return { data: { files: hijos[padre] || [] } };
            },
            get: async ({ fileId }) => {
                pedidos.push(['get', fileId]);
                if (fallaGet) throw new Error('Drive caído');
                if (!meta[fileId]) throw new Error('no existe');
                return { data: meta[fileId] };
            }
        }
    };
};

const obra = (x = {}) => {
    const o = {
        id: 5, nombre: 'OBRA DE PRUEBA / TOLDO', spreadsheet_row_id: 'DICIEMBRE_14', tipo_proyecto: 'A', es_extensivo: false, es_premium: false,
        drive_folder_id: 'carpeta-guardada', drive_sync_at: new Date(Date.now() - 600000), tiene_manufactura: true, tiene_herreria: false,
        archivos_manufactura: [{ id: 'p1', nombre: 'Membrana Tensilada.pdf' }], archivos_herreria: [], archivos_ticket: [],
        cambios: [], ...x
    };
    o.update = async (c) => { o.cambios.push(c); Object.assign(o, c); };
    return o;
};

// La carpeta guardada se llama distinto a la obra renombrada (no comparte ninguna palabra de 4 letras o más)
const guardadaViva = { 'carpeta-guardada': { id: 'carpeta-guardada', name: 'OTRA CARPETA | CASA', trashed: false } };
const pdfDeLaGuardada = { 'carpeta-guardada': [{ id: 'p1', name: 'Membrana Tensilada.pdf', mimeType: 'application/pdf', createdTime: reciente() }] };

test('apagada (como hoy): la obra renombrada sin palabras en común pierde su carpeta y sale de las TV', async () => {
    const d = driveDeMentira({ meta: guardadaViva, archivos: pdfDeLaGuardada });
    drive._ponerDriveParaPrueba(d);
    const o = obra();
    const r = await drive.sincronizarProyecto(o);
    assert.equal(r.success, false);
    assert.equal(o.drive_folder_id, null);
    assert.equal(o.tiene_manufactura, false);
    assert.equal(d.pedidos[0][1], PROD_2026, 'buscó por nombre en PRODUCCION 2026, como siempre');
    const b = (await banderasPlanta()).find((x) => x.nombre === 'TALLER_CARPETA_ESTABLE');
    assert.deepEqual(b, { nombre: 'TALLER_CARPETA_ESTABLE', encendida: false });
});

test('encendida: la obra renombrada que conserva al cliente se queda con su carpeta aunque la búsqueda encuentre otra parecida', async () => {
    // La obra se renombró con la regla de nombres; su carpeta sigue con el nombre viejo. La búsqueda por el nombre nuevo
    // solo encuentra «LEON - TOLDO» (otra obra, contenida en el nombre): apagada se la queda; encendida conserva la suya.
    const renombrada = { nombre: 'OBRA DE PRUEBA | ANA / LEON - TOLDO' };
    const conLaOtra = () => driveDeMentira({
        meta: { 'carpeta-guardada': { id: 'carpeta-guardada', name: 'OBRA DE PRUEBA / TOLDO', trashed: false } },
        carpetasDelMes: [{ id: 'carpeta-guardada', name: 'OBRA DE PRUEBA / TOLDO' }, { id: 'carpeta-otra', name: 'LEON - TOLDO' }],
        archivos: pdfDeLaGuardada
    });

    drive._ponerDriveParaPrueba(conLaOtra());
    const apagada = obra(renombrada);
    await drive.sincronizarProyecto(apagada);
    assert.equal(apagada.drive_folder_id, 'carpeta-otra', 'apagada: como hoy, se va a la parecida');

    process.env.TALLER_CARPETA_ESTABLE = '1';
    drive._ponerDriveParaPrueba(conLaOtra());
    const o = obra(renombrada);
    const r = await drive.sincronizarProyecto(o);
    assert.equal(r.success, true);
    assert.equal(o.drive_folder_id, 'carpeta-guardada');
    assert.equal(o.tiene_manufactura, true);
    assert.deepEqual(r.nuevos.manufactura, [], 'no avisa otra vez lo que ya tenía');
});

test('encendida: una carpeta que se llama EXACTAMENTE como la obra corrige un mal match viejo', async () => {
    process.env.TALLER_CARPETA_ESTABLE = '1';
    const exacta = driveDeMentira({ meta: guardadaViva, carpetasDelMes: [{ id: 'carpeta-exacta', name: 'OBRA DE PRUEBA / TOLDO' }], archivos: pdfDeLaGuardada });
    drive._ponerDriveParaPrueba(exacta);
    const o = obra();
    await drive.sincronizarProyecto(o);
    assert.equal(o.drive_folder_id, 'carpeta-exacta');
});

test('encendida: un renglón movido del ÍNDICE no le deja a la obra la carpeta del cliente anterior', async () => {
    process.env.TALLER_CARPETA_ESTABLE = '1';
    // DICIEMBRE_14 era de «BRAVO»; alguien metió un renglón arriba y la sincronización le puso el nombre de «ALFA»
    const movida = { nombre: 'ALFA / TOLDO' };
    const conLaDeAlfa = (guardada) => driveDeMentira({
        meta: { 'carpeta-guardada': { id: 'carpeta-guardada', name: guardada, trashed: false } },
        carpetasDelMes: [{ id: 'carpeta-alfa', name: 'ALFA / TOLDO - JARDIN' }],
        archivos: pdfDeLaGuardada
    });

    drive._ponerDriveParaPrueba(conLaDeAlfa('BRAVO | CASA'));
    const o = obra(movida);
    await drive.sincronizarProyecto(o);
    assert.equal(o.drive_folder_id, 'carpeta-alfa', 'sin palabras en común: la carpeta de ALFA (como apagada)');

    drive._ponerDriveParaPrueba(conLaDeAlfa('BRAVO / TOLDO'));
    const o2 = obra(movida);
    await drive.sincronizarProyecto(o2);
    assert.equal(o2.drive_folder_id, 'carpeta-alfa', 'una palabra de producto que también trae la encontrada no cuenta');

    // Sin carpeta de ALFA todavía y la guardada sin nada en común: sale de las TV, como apagada
    drive._ponerDriveParaPrueba(driveDeMentira({ meta: { 'carpeta-guardada': { id: 'carpeta-guardada', name: 'BRAVO | CASA', trashed: false } } }));
    const o3 = obra(movida);
    const r3 = await drive.sincronizarProyecto(o3);
    assert.equal(r3.success, false);
    assert.equal(o3.drive_folder_id, null);
});

test('guardadaSigueSiendoDeLaObra: la regla, pura', () => {
    const f = drive.guardadaSigueSiendoDeLaObra;
    assert.equal(f('OBRA DE PRUEBA / TOLDO', 'OTRA CARPETA | CASA'), false);
    assert.equal(f('OBRA DE PRUEBA / TOLDO', 'Obra de prueba'), true, 'sin acentos ni mayúsculas, como seParece');
    assert.equal(f('ALFA / TOLDO', 'BRAVO / TOLDO', { name: 'ALFA / TOLDO - JARDIN' }), false);
    assert.equal(f('OBRA DE PRUEBA | ANA / LEON - TOLDO', 'OBRA DE PRUEBA / TOLDO', { name: 'LEON - TOLDO' }), true);
});

test('encendida: si su carpeta ya está en la papelera, como hoy; si Drive falla, no se toca nada', async () => {
    process.env.TALLER_CARPETA_ESTABLE = '1';
    drive._ponerDriveParaPrueba(driveDeMentira({ meta: { 'carpeta-guardada': { id: 'carpeta-guardada', name: 'X', trashed: true } } }));
    const o = obra();
    const r = await drive.sincronizarProyecto(o);
    assert.equal(r.success, false);
    assert.equal(o.drive_folder_id, null);

    drive._ponerDriveParaPrueba(driveDeMentira({ fallaGet: true }));
    const o2 = obra();
    const r2 = await drive.sincronizarProyecto(o2);
    assert.equal(r2.success, false);
    assert.deepEqual(o2.cambios, [], 'no se tocó nada');
    assert.equal(o2.tiene_manufactura, true);
});

test('encendida: si el nombre sigue igual, todo sale como hoy (misma carpeta por nombre)', async () => {
    process.env.TALLER_CARPETA_ESTABLE = '1';
    const d = driveDeMentira({ carpetasDelMes: [{ id: 'carpeta-guardada', name: 'OBRA DE PRUEBA / TOLDO' }], archivos: pdfDeLaGuardada });
    drive._ponerDriveParaPrueba(d);
    const o = obra();
    const r = await drive.sincronizarProyecto(o);
    assert.equal(r.success, true);
    assert.equal(o.drive_folder_id, 'carpeta-guardada');
    assert.ok(!d.pedidos.some(([q]) => q === 'get'), 'ni siquiera tuvo que revisar la guardada');
});

/* ───────────── los tickets de salida van a la carpeta de su obra ───────────── */

test('la llave de la obra del ticket: solo si hay UNA obra activa con ese nombre', () => {
    assert.equal(T.llaveParaTicket([{ spreadsheet_row_id: 'DICIEMBRE_14' }]), 'DICIEMBRE_14');
    assert.equal(T.llaveParaTicket([{ spreadsheet_row_id: 'OPE_ck1' }]), 'OPE_ck1');
    assert.equal(T.llaveParaTicket([{ spreadsheet_row_id: 'A_1' }, { spreadsheet_row_id: 'B_2' }]), null);
    assert.equal(T.llaveParaTicket([]), null);
});

test('apagada: anotar y leer la obra del ticket no hace nada (sin tocar la base) y la carpeta se busca por nombre', async () => {
    assert.equal(await T.anotarObraDelTicket(77, 'OBRA'), null);
    assert.equal(await T.obraLlaveDelTicket(77), null);
    let porLlave = 0;
    const buscarPorLlave = async () => { porLlave++; return { drive_folder_id: 'x' }; };
    // Con la bandera apagada no se pregunta por la llave (se va directo a lo de siempre, que necesita base: aquí falla)
    await assert.rejects(() => T.carpetaDelProyecto('OBRA', { obraLlave: 'DICIEMBRE_14', buscarPorLlave, buscar: async () => null }));
    assert.equal(porLlave, 0);
});

test('encendida: el ticket va a la carpeta de su obra de Operación aunque la obra ya se llame distinto', async () => {
    process.env.TALLER_CARPETA_ESTABLE = '1';
    const obraRenombrada = { id: 5, nombre: 'NOMBRE NUEVO', drive_folder_id: 'carpeta-guardada', archivos_ticket: [] };
    const r = await T.carpetaDelProyecto('NOMBRE VIEJO', { obraLlave: 'OPE_ck1', buscarPorLlave: async (l) => (l === 'OPE_ck1' ? obraRenombrada : null) });
    assert.deepEqual(r, { carpetaId: 'carpeta-guardada', proyectoObj: obraRenombrada });
    // Obra de Operación sin carpeta todavía: espera (sin buscar por nombre)
    let buscoPorNombre = false;
    const r2 = await T.carpetaDelProyecto('X', {
        obraLlave: 'OPE_ck1', buscarPorLlave: async () => ({ id: 6, nombre: 'Y', drive_folder_id: null }), buscar: async () => { buscoPorNombre = true; return null; }
    });
    assert.equal(r2.carpetaId, null);
    assert.equal(buscoPorNombre, false);
});

test('encendida: con «MES_fila» el ticket solo sigue a la obra si se sigue llamando como él (el renglón se pudo mover)', async () => {
    process.env.TALLER_CARPETA_ESTABLE = '1';
    // La obra creció el nombre (misma obra): va a su carpeta por la llave
    const crecida = { id: 5, nombre: 'OBRA DE PRUEBA / TOLDO', drive_folder_id: 'carpeta-guardada', archivos_ticket: [] };
    const r = await T.carpetaDelProyecto('OBRA DE PRUEBA', { obraLlave: 'DICIEMBRE_14', buscarPorLlave: async () => crecida });
    assert.deepEqual(r, { carpetaId: 'carpeta-guardada', proyectoObj: crecida });

    // El renglón DICIEMBRE_14 ahora es de otro cliente: no se usa la llave; se busca por el nombre del ticket, como hoy
    const { ProduccionProyecto } = await import('../src/models/index.js');
    const findOneOriginal = ProduccionProyecto.findOne;
    const deBravo = { id: 7, nombre: 'BRAVO | CASA', drive_folder_id: 'carpeta-bravo', archivos_ticket: [] };
    ProduccionProyecto.findOne = async ({ where }) => (where.nombre === 'BRAVO | CASA' ? deBravo : null);
    try {
        const otra = { id: 5, nombre: 'ALFA / TOLDO', drive_folder_id: 'carpeta-alfa', archivos_ticket: [] };
        const r2 = await T.carpetaDelProyecto('BRAVO | CASA', { obraLlave: 'DICIEMBRE_14', buscarPorLlave: async () => otra });
        assert.deepEqual(r2, { carpetaId: 'carpeta-bravo', proyectoObj: deBravo });
    } finally {
        ProduccionProyecto.findOne = findOneOriginal;
    }
});

test('subir el ticket: con la llave anotada se la pasa a la búsqueda de carpeta; sin ella, la llamada de siempre', async () => {
    const llamadas = [];
    const piezas = {
        cargarPedido: async () => ({ id: 77, ticket_id: 'PED-1', proyecto: 'OBRA', estado: 'pendiente' }),
        buscarCarpeta: async (...args) => { llamadas.push(args); return { carpetaId: 'c1', proyectoObj: null }; },
        generarPDF: async () => Buffer.from('pdf'),
        subir: async () => ({ id: 'archivo-1' }),
        avisarYAnotar: async () => true,
        escrituraConfigurada: () => true
    };
    await T.subirTicketADrive(77, piezas);
    await T.subirTicketADrive(77, { ...piezas, obraLlave: 'DICIEMBRE_14' });
    assert.deepEqual(llamadas, [['OBRA'], ['OBRA', { obraLlave: 'DICIEMBRE_14' }]]);
});
