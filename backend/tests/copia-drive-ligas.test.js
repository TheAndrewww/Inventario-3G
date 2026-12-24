/**
 * Que una falla de Drive no borre las ligas guardadas de las obras (COPIA_DRIVE, 23-dic-2026). La regla: una liga se quita
 * solo cuando se comprobó que la carpeta está viva y ya no es la de esa obra. Con la bandera vacía, como siempre.
 *
 * Sin base, sin Drive y sin B2: Drive es un cliente de mentira y la obra un objeto que anota sus cambios. Ids inventados.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
console.error = () => {};

process.env.NODE_ENV = 'production'; // Evita que la inicialización de la base cargue un archivo local.
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
const VARIABLES = ['COPIA_DRIVE', 'TALLER_CARPETA_ESTABLE', 'TALLER_PRODUCCION_POR_ANIO', 'TALLER_PRODUCCION_B2', 'TALLER_2027_SIN_DRIVE'];
const limpiar = () => { for (const v of VARIABLES) delete process.env[v]; };
limpiar();

const G = await import('../src/services/googleDrive.service.js');
const B = await import('../src/services/produccionB2.service.js');
const { BANDERA_TALLER_2027 } = await import('../src/config/taller2027.js');

beforeEach(limpiar);
afterEach(() => { limpiar(); G._ponerDriveParaPrueba(null); });

const GUARDADA = 'carpetaguardada1';
const NOMBRE = 'OBRA DE PRUEBA / TOLDO';
const PDF = { id: 'planoguardado01', nombre: 'Membrana Tensilada.pdf' };
const VIVA = { id: GUARDADA, name: NOMBRE, trashed: false, capabilities: { canListChildren: true } };
const error404 = () => Object.assign(new Error('File not found'), { response: { status: 404 } });

/** `meta`: lo que contesta files.get de la carpeta guardada (o la función que lanza); `hijos`: listas por carpeta. */
const ponerDrive = ({ meta = VIVA, hijos = {} } = {}) => {
    const pedidos = [];
    G._ponerDriveParaPrueba({ files: {
        list: async ({ q }) => {
            const padre = /'([^']+)' in parents/.exec(q)?.[1];
            pedidos.push(['list', padre]);
            return { data: { files: hijos[padre] || [] } };
        },
        get: async ({ fileId, fields }) => {
            pedidos.push(['get', fileId, fields]);
            if (typeof meta === 'function') return { data: meta(fields) };
            return { data: meta };
        }
    } });
    return pedidos;
};

const obra = (x = {}) => {
    const o = {
        id: 5, nombre: NOMBRE, spreadsheet_row_id: 'DICIEMBRE_14', fecha_entrada: '2026-12-01', tipo_proyecto: 'A', es_extensivo: false, es_premium: false,
        drive_folder_id: GUARDADA, drive_sync_at: new Date('2026-12-01'), tiene_manufactura: true, tiene_herreria: false,
        archivos_manufactura: [PDF], archivos_herreria: [], archivos_ticket: [], cambios: [], ...x
    };
    o.update = async (c) => { o.cambios.push(c); Object.assign(o, c); };
    return o;
};
const DE_OPERACION = { spreadsheet_row_id: 'OPE_prueba_1' };
const lanza = (error) => () => { throw error; };
// La carpeta existe (se puede leer su nombre), pero la lista llega vacía y no se puede listar.
const SIN_PERMISO = { ...VIVA, capabilities: { canListChildren: false } };

const CASOS = {
    'la carpeta da 404': { meta: lanza(error404()) },
    'Drive falla al revisarla': { meta: lanza(new Error('Drive caído')) },
    'está en la papelera': { meta: { ...VIVA, trashed: true } },
    'la lista llega vacía y no se puede listar': { meta: SIN_PERMISO },
    'la lista llega vacía y comprobarla falla': { meta: (campos) => { if (/capabilities/.test(campos)) throw new Error('403'); return VIVA; } }
};

for (const modo of ['respaldo', 'solo']) {
    test(`${modo}: ninguna falla de Drive le quita a la obra sus planos ni su carpeta`, async () => {
        for (const [caso, datos] of Object.entries(CASOS)) {
            for (const [tipo, extra, estable] of [['índice', {}, ''], ['índice, carpeta estable', {}, '1'], ['Operación', DE_OPERACION, '']]) {
                process.env.COPIA_DRIVE = modo;
                process.env.TALLER_CARPETA_ESTABLE = estable;
                const pedidos = ponerDrive(datos);
                const o = obra(extra);
                const r = await G.sincronizarProyecto(o);
                const etiqueta = `${caso} · ${tipo}`;
                assert.equal(r.success, false, etiqueta);
                assert.deepEqual([o.drive_folder_id, o.archivos_manufactura, o.tiene_manufactura], [GUARDADA, [PDF], true], etiqueta);
                if (modo === 'respaldo') assert.deepEqual(o.cambios, [], etiqueta);
                else {
                    assert.deepEqual(o.cambios.map((c) => Object.keys(c)), [['drive_sync_at']], 'solo pasa al final de la fila');
                    assert.deepEqual(pedidos, [], 'en solo no se le pregunta a Drive');
                }
            }
        }
    });
}

test('respaldo: lo que sí se comprobó se guarda, como siempre (carpeta vacía de verdad, archivos nuevos y la que ya no es de la obra)', async () => {
    for (const extra of [{}, DE_OPERACION]) {
        process.env.COPIA_DRIVE = 'respaldo';
        ponerDrive();
        const vacia = obra(extra);
        assert.equal((await G.sincronizarProyecto(vacia)).success, true);
        assert.deepEqual([vacia.drive_folder_id, vacia.archivos_manufactura, vacia.tiene_manufactura], [GUARDADA, [], false]);

        const pedidos = ponerDrive({ hijos: { [GUARDADA]: [{ id: 'planonuevo00001', name: 'HERRERIA.pdf', mimeType: 'application/pdf' }] } });
        const conNuevo = obra(extra);
        assert.equal((await G.sincronizarProyecto(conNuevo)).success, true);
        assert.deepEqual([conNuevo.archivos_herreria.map((a) => a.id), conNuevo.archivos_manufactura], [['planonuevo00001'], []]);
        assert.ok(!pedidos.some((p) => /capabilities/.test(p[2])), 'con archivos no hace falta comprobar la carpeta');
    }
    // La carpeta está viva y ya no se parece a la obra: se le quita
    for (const estable of ['', '1']) {
        process.env.TALLER_CARPETA_ESTABLE = estable;
        ponerDrive({ meta: { ...VIVA, name: 'CLIENTE DISTINTO | CASA' } });
        const o = obra();
        assert.equal((await G.sincronizarProyecto(o)).message, 'Carpeta no encontrada');
        assert.deepEqual([o.drive_folder_id, o.archivos_manufactura, o.tiene_manufactura], [null, [], false]);
    }
    // Sin carpeta guardada, igual que siempre
    const sin = obra({ drive_folder_id: null, archivos_manufactura: [] });
    assert.equal((await G.sincronizarProyecto(sin)).message, 'Carpeta no encontrada');
});

test('apagada: lo de hoy (la obra pierde su carpeta y sale de las TV)', async () => {
    for (const valor of ['', 'primero']) {
        process.env.COPIA_DRIVE = valor;
        for (const caso of ['la carpeta da 404', 'está en la papelera']) {
            ponerDrive(CASOS[caso]);
            const o = obra();
            assert.equal((await G.sincronizarProyecto(o)).message, 'Carpeta no encontrada');
            assert.deepEqual([o.drive_folder_id, o.archivos_manufactura], [null, []], caso);
        }
        const pedidos = ponerDrive({ meta: SIN_PERMISO });
        const o = obra();
        assert.equal((await G.sincronizarProyecto(o)).success, true);
        assert.deepEqual(o.archivos_manufactura, []);
        assert.ok(!pedidos.some((p) => /capabilities/.test(p[2])), 'ni una comprobación de más');
    }
});

test('solo: una obra con carpeta que nunca se ha revisado no queda como revisada', async () => {
    process.env.COPIA_DRIVE = 'solo';
    ponerDrive();
    const nueva = obra({ drive_sync_at: null });
    await G.sincronizarProyecto(nueva);
    assert.deepEqual(nueva.cambios, []);
});

// ---------- Obras con PDF en B2 ----------

const ENV_B2 = { TALLER_PRODUCCION_B2: '1', TALLER_B2_KEY_ID: 'id-prueba', TALLER_B2_KEY: 'llave-prueba',
    TALLER_B2_BUCKET: 'deposito-prueba', TALLER_B2_ENDPOINT: 'https://almacen.ejemplo.invalid' };
const enB2 = (...nombres) => ({ listar: async (carpeta) => nombres.map((n) => ({ clave: carpeta + n, bytes: 9, modificado: '2026-12-20T00:00:00Z' })) });
const vacio = async () => ({ tieneManufactura: false, tieneHerreria: false, archivos: { manufactura: [], herreria: [], tickets: [], ignorados: [] } });
const revisar = async (o, env, opciones) => {
    const r = await B.sincronizarObraB2(o, { env: { ...ENV_B2, ...env }, cliente: enB2('MANUFACTURA - Nueva.pdf'), ...opciones });
    return { r, nombres: o.archivos_manufactura.map((a) => a.nombre), carpeta: o.drive_folder_id };
};
const JUNTOS = [PDF.nombre, 'MANUFACTURA - Nueva.pdf'];

test('B2: con la bandera, si no se comprueba la carpeta de Drive se conservan sus ligas y se suma lo nuevo', async () => {
    ponerDrive(); // la búsqueda por nombre no encuentra nada
    for (const corte of [{}, { [BANDERA_TALLER_2027]: '1' }]) {
        for (const [caso, opciones] of Object.entries({
            'sin carpeta viva ni encontrada': { revisarCarpeta: async () => null, clasificarDrive: vacio },
            'histórico vacío sin poder comprobarlo': { revisarCarpeta: async () => ({ id: GUARDADA, name: NOMBRE }), clasificarDrive: vacio, sePuedeListar: async () => false }
        })) {
            const con = await revisar(obra(), { ...corte, COPIA_DRIVE: 'respaldo' }, opciones);
            assert.deepEqual([con.r.success, con.nombres, con.carpeta], [true, JUNTOS, GUARDADA], caso);
            const sin = await revisar(obra(), corte, opciones);
            assert.deepEqual(sin.nombres, ['MANUFACTURA - Nueva.pdf'], `apagada, lo de hoy · ${caso}`);
        }
        // La carpeta de verdad está vacía: sus ligas se quitan
        const comprobada = await revisar(obra(), { ...corte, COPIA_DRIVE: 'respaldo' },
            { revisarCarpeta: async () => ({ id: GUARDADA, name: NOMBRE }), clasificarDrive: vacio, sePuedeListar: async () => true });
        assert.deepEqual(comprobada.nombres, ['MANUFACTURA - Nueva.pdf']);
        // En solo no se le pregunta nada a Drive
        const no = async () => { throw new Error('no debía preguntarle a Drive'); };
        const solo = await revisar(obra(), { ...corte, COPIA_DRIVE: 'solo' }, { revisarCarpeta: no, clasificarDrive: no, sePuedeListar: no });
        assert.deepEqual([solo.nombres, solo.carpeta], [JUNTOS, GUARDADA]);
    }
});

test('B2: una obra solo de B2 a la que se le quita su último plano se queda sin planos, con la bandera también', async () => {
    const deB2 = (n) => ({ id: 'b2_5_0123456789abcdef01234567', nombre: n, almacen: 'b2', clave: n });
    for (const COPIA_DRIVE of ['', 'respaldo', 'solo']) {
        const o = obra({ spreadsheet_row_id: '2027-ENERO_4', fecha_entrada: '2027-01-08', drive_folder_id: null, archivos_manufactura: [deB2('MANUFACTURA - Vieja.pdf')] });
        await B.sincronizarObraB2(o, { env: { ...ENV_B2, COPIA_DRIVE }, cliente: enB2() });
        assert.deepEqual([o.archivos_manufactura, o.tiene_manufactura], [[], false], COPIA_DRIVE);
    }
});
