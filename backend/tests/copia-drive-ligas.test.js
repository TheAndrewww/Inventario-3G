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
const { sincronizarProyectosConDrive } = await import('../src/jobs/sincronizarDrive.job.js');
const { ProduccionProyecto } = await import('../src/models/index.js');

beforeEach(limpiar);
afterEach(() => { limpiar(); G._ponerDriveParaPrueba(null); });

const GUARDADA = 'carpetaguardada1';
const NOMBRE = 'OBRA DE PRUEBA / TOLDO';
const PDF = { id: 'planoguardado01', nombre: 'Membrana Tensilada.pdf' };
const VIVA = { id: GUARDADA, name: NOMBRE, trashed: false, capabilities: { canListChildren: true } };
const error404 = () => Object.assign(new Error('File not found'), { response: { status: 404 } });

/** `meta`: lo que contesta files.get (o la función, con los campos y el id, que contesta o lanza); `hijos`: listas por carpeta. */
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
            if (typeof meta === 'function') return { data: meta(fields, fileId) };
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
    'sin permiso, y la carpeta guardada se llama distinto': { meta: { ...SIN_PERMISO, name: 'CLIENTE DISTINTO | CASA' } },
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
                assert.deepEqual(o.cambios.map((c) => Object.keys(c)), [['drive_sync_at']], `solo pasa al final de la fila · ${etiqueta}`);
                assert.ok(o.drive_sync_at > new Date('2026-12-02'), etiqueta);
                if (modo === 'solo') assert.deepEqual(pedidos, [], 'en solo no se le pregunta a Drive');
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

test('respaldo: no encontrar la carpeta solo le quita sus planos si de verdad se pudo buscar en PRODUCCION', async () => {
    const MES = 'carpetamesprueba';
    const MTO = 'carpetamtoprueba';
    const carpeta = (id, name) => ({ id, name, mimeType: 'application/vnd.google-apps.folder' });
    const conMes = { [G.PRODUCCION_FOLDER_ID]: [carpeta(MES, 'DICIEMBRE 01-31')] };
    const conMto = { ...conMes, [MES]: [carpeta(MTO, 'MANTENIMIENTO')] };
    const conOtra = { ...conMes, [MES]: [carpeta('carpetadeotraobra', 'CLIENTE AJENO')] };
    /** Todas las carpetas se pueden listar, menos `cerrada`. */
    const menos = (cerrada) => (campos, id) => (id === cerrada ? { ...VIVA, capabilities: { canListChildren: false } } : VIVA);
    const sinLiga = (x = {}) => obra({ drive_folder_id: null, ...x });
    const revisar = async (datos, o) => {
        const pedidos = ponerDrive(datos);
        const r = await G.sincronizarProyecto(o);
        return { mensaje: r.message, planos: o.archivos_manufactura.length, cambios: o.cambios.flatMap((c) => Object.keys(c)).length, comprobadas: pedidos.filter((p) => /capabilities/.test(p[2])).map((p) => p[1]) };
    };

    process.env.COPIA_DRIVE = 'respaldo';
    for (const [caso, datos, extra] of [
        ['la raíz no se puede listar', { meta: menos(G.PRODUCCION_FOLDER_ID) }],
        ['se ve una parte, pero la raíz no se puede listar', { meta: menos(G.PRODUCCION_FOLDER_ID), hijos: conOtra }],
        ['el mes llegó vacío y no se puede listar', { meta: menos(MES), hijos: conMes }],
        ['MANTENIMIENTO llegó vacía y no se puede listar', { meta: menos(MTO), hijos: conMto }],
        ['comprobar la raíz falla', { meta: lanza(new Error('Drive caído')) }],
        ['su año no tiene PRODUCCION configurada', {}, { spreadsheet_row_id: '2031-DICIEMBRE_4' }]
    ]) {
        const r = await revisar(datos, sinLiga(extra));
        assert.deepEqual([r.mensaje, r.planos, r.cambios], ['No se pudo revisar su carpeta (no se pudo buscar en PRODUCCION)', 1, 1], caso);
    }
    // Se buscó de verdad y no está: como siempre
    for (const [caso, hijos, comprobadas] of [
        ['mes con otras obras', conOtra, [G.PRODUCCION_FOLDER_ID]],
        ['mes vacío de verdad', conMes, [G.PRODUCCION_FOLDER_ID, MES]],
        ['MANTENIMIENTO vacía de verdad', conMto, [G.PRODUCCION_FOLDER_ID, MTO]]
    ]) {
        assert.deepEqual(await revisar({ hijos }, sinLiga()), { mensaje: 'Carpeta no encontrada', planos: 0, cambios: 7, comprobadas }, caso);
    }
    // Sin planos no hay nada que cuidar ni que comprobar
    assert.deepEqual((await revisar({ meta: SIN_PERMISO }, sinLiga({ archivos_manufactura: [] }))).comprobadas, []);
    // Apagada, lo de hoy: los pierde, sin una comprobación de más
    process.env.COPIA_DRIVE = '';
    assert.deepEqual(await revisar({ meta: SIN_PERMISO }, sinLiga()), { mensaje: 'Carpeta no encontrada', planos: 0, cambios: 7, comprobadas: [] });
});

test('respaldo con Drive sano: si su carpeta se borró o está en la papelera y no hay otra, se le quita la liga como en main', async () => {
    const sana = (estado, raiz = true) => (campos, id) => {
        if (id !== GUARDADA) return { ...VIVA, id, capabilities: { canListChildren: raiz } };
        if (estado === 'borrada') throw error404();
        return { ...VIVA, trashed: true };
    };
    for (const estado of ['borrada', 'papelera']) {
        for (const estable of ['', '1']) {
            const revisar = async (modo, meta, extra = {}, hijos = {}) => {
                Object.assign(process.env, { COPIA_DRIVE: modo, TALLER_CARPETA_ESTABLE: estable });
                ponerDrive({ meta, hijos });
                const o = obra(extra);
                const r = await G.sincronizarProyecto(o);
                return [r.success, o.drive_folder_id, o.archivos_manufactura.length, o.tiene_manufactura];
            };
            const etiqueta = `${estado} · ${estable ? 'carpeta estable' : 'como siempre'}`;
            const hoy = await revisar('', sana(estado));
            // En main, con TALLER_CARPETA_ESTABLE, un 404 de la guardada no toca nada
            assert.deepEqual(hoy, estable && estado === 'borrada' ? [false, GUARDADA, 1, true] : [false, null, 0, false], etiqueta);
            assert.deepEqual(await revisar('respaldo', sana(estado)), hoy, etiqueta);
            // La raíz no se pudo listar: no se toca nada, tampoco si la obra solo tiene la liga
            assert.deepEqual(await revisar('respaldo', sana(estado, false)), [false, GUARDADA, 1, true], etiqueta);
            assert.deepEqual(await revisar('respaldo', sana(estado, false), { archivos_manufactura: [] }), [false, GUARDADA, 0, true], etiqueta);
            // Hay otra con su nombre: se queda con ella
            const hijos = { [G.PRODUCCION_FOLDER_ID]: [{ id: 'carpetamesprueba', name: 'DICIEMBRE 01-31' }], carpetamesprueba: [{ id: 'carpetanueva0001', name: NOMBRE }] };
            assert.deepEqual((await revisar('respaldo', sana(estado), {}, hijos)).slice(0, 2), [true, 'carpetanueva0001'], etiqueta);
        }
    }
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

test('una obra con carpeta que nunca se ha revisado no queda como revisada; una sin carpeta sí pasa al final', async () => {
    for (const modo of ['respaldo', 'solo']) {
        process.env.COPIA_DRIVE = modo;
        ponerDrive({ meta: lanza(new Error('Drive caído')) });
        const nueva = obra({ drive_sync_at: null });
        await G.sincronizarProyecto(nueva);
        assert.deepEqual(nueva.cambios, [], modo);
        const sinCarpeta = obra({ drive_sync_at: null, drive_folder_id: null });
        await G.sincronizarProyecto(sinCarpeta);
        assert.deepEqual([sinCarpeta.cambios.map((c) => Object.keys(c)), sinCarpeta.archivos_manufactura], [[['drive_sync_at']], [PDF]], modo);
    }
    // Cuando Drive vuelve, sigue contando como primera vez: no se avisa de los planos que ya estaban
    process.env.COPIA_DRIVE = 'respaldo';
    ponerDrive({ hijos: { [GUARDADA]: [{ id: 'planoviejo00001', name: 'HERRERIA.pdf', mimeType: 'application/pdf', createdTime: '2026-01-05T00:00:00Z' }] } });
    const r = await G.sincronizarProyecto(obra({ drive_sync_at: null }));
    assert.deepEqual([r.success, r.nuevos.herreria], [true, []]);
});

test('la fila de la revisión avanza: las que no se pudieron revisar no se repiten antes que las demás', async (t) => {
    const esperar = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', (f, ms, ...x) => esperar(f, ms === 500 ? 0 : ms, ...x)); // la pausa entre obra y obra
    const deLaBase = (obras) => async ({ limit, order }) => {
        assert.deepEqual(order[0], ['drive_sync_at', 'ASC NULLS FIRST']);
        return [...obras].sort((a, b) => (a.drive_sync_at ?? 0) - (b.drive_sync_at ?? 0)).slice(0, limit);
    };
    for (const modo of ['respaldo', 'solo']) {
        for (const drive_sync_at of [new Date('2026-11-01'), null]) {
            process.env.COPIA_DRIVE = modo;
            G.intentosSinRevisar.clear();
            ponerDrive({ meta: lanza(new Error('sin permiso')) });
            const vistas = [];
            // Tres que no se pueden revisar y dos detrás de ellas
            const obras = [1, 2, 3, 4, 5].map((id) => {
                const o = obra({ id, drive_sync_at: id > 3 ? new Date('2026-12-01') : drive_sync_at });
                return new Proxy(o, { get: (x, k) => { if (k === 'tipo_proyecto') vistas.push(id); return x[k]; } });
            });
            const buscar = t.mock.method(ProduccionProyecto, 'findAll', deLaBase(obras));
            for (let vuelta = 0; vuelta < 3; vuelta++) await sincronizarProyectosConDrive({ limite: 2 });
            buscar.mock.restore();
            assert.deepEqual(vistas, [1, 2, 3, 4, 5, 1], `${modo} · ${drive_sync_at ? 'ya revisadas' : 'nunca revisadas'}`);
            assert.ok(obras.every((o) => o.drive_folder_id === GUARDADA && o.archivos_manufactura.length === 1));
            assert.equal(obras.filter((o) => !o.drive_sync_at).length, drive_sync_at ? 0 : 3, 'a la que nunca se ha revisado no se le pone fecha');
        }
    }
    // Las que ya no vienen en la consulta salen de los intentos; la vuelta de «sin carpeta» no trae a las demás y no los toca
    process.env.COPIA_DRIVE = 'respaldo';
    G.intentosSinRevisar.clear();
    const quedaEsta = obra({ id: 1, drive_sync_at: null });
    const consulta = t.mock.method(ProduccionProyecto, 'findAll', async () => [quedaEsta]);
    for (const id of [1, 2, 3]) G.intentosSinRevisar.set(id, 1);
    await sincronizarProyectosConDrive({ soloSinCarpeta: true, limite: 0 });
    assert.deepEqual([...G.intentosSinRevisar.keys()], [1, 2, 3]);
    await sincronizarProyectosConDrive({ limite: 1 });
    assert.deepEqual([...G.intentosSinRevisar.keys()], [1]);
    consulta.mock.restore();
    // Apagada: la consulta y el orden de siempre
    process.env.COPIA_DRIVE = '';
    G.intentosSinRevisar.clear();
    const atorada = obra({ id: 9, drive_sync_at: null, spreadsheet_row_id: 'OPE_prueba_1' });
    ponerDrive({ meta: lanza(new Error('Drive caído')) });
    const buscar = t.mock.method(ProduccionProyecto, 'findAll', async () => [atorada]);
    await sincronizarProyectosConDrive({ limite: 1 });
    await sincronizarProyectosConDrive({ limite: 1 });
    assert.deepEqual([buscar.mock.calls.map((c) => c.arguments[0].limit), atorada.cambios, G.intentosSinRevisar.size], [[1, 1], [], 0]);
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
