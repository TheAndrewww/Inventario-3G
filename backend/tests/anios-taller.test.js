/**
 * Frente 03 (noche del 3-dic-2026) · Hojas y carpetas del Taller por año.
 *
 * Sin base, sin Google y sin red: Sheets y Drive son clientes de mentira que anotan qué se les pidió. Se prueba que:
 *   - sin variables nuevas, todo lee lo mismo que hoy (el libro y la carpeta de 2026, la llave «MES_fila»);
 *   - un año sin configurar (2027) NO lee el libro de 2026: se enseña vacío y no se le pide nada a Google;
 *   - con 2027 configurado se lee su libro y las fechas salen con 2027;
 *   - el permiso para servir archivos acepta las raíces de todos los años configurados.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
console.error = () => {};

process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
// Cualquier intento de hablar con Google de verdad falla en seco (JSON inválido), sin red.
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
for (const v of ['TALLER_INDICE_POR_ANIO', 'TALLER_CALENDARIO_POR_ANIO', 'TALLER_PRODUCCION_POR_ANIO', 'TALLER_VENTAS_POR_ANIO', 'VENTAS_FOLDER_ID', 'EMPATE_POR_OBRA']) delete process.env[v];

const A = await import('../src/utils/aniosTaller.js');
const sheetsCal = await import('../src/services/googleSheets.service.js');
const indice = await import('../src/services/produccionSheets.service.js');
const drive = await import('../src/services/googleDrive.service.js');
const { obtenerArchivo, limpiarCache } = await import('../src/services/driveCarpetas.service.js');
const { pestanaRelativa } = await import('../src/services/fechaInstalacion.service.js');
const { anioDeLaConsulta } = await import('../src/controllers/calendario.controller.js');

// Los de 2026 que ya estaban en el código (no son nuevos)
const CAL_2026 = '1UhcwJ81cJ9yzteuK329HH3QnuZ3uPjCQ5ncdzn6urwY';
const IND_2026 = '1-F2qIlbPdUUxu8Fb0ok1Y15eQk2R1yRYN70l8vBxugk';
const PROD_2026 = '1CsvTpQCIYpgnYn9dJoj9HqGYO-nInsok';
const VEN_2026 = '11VDj3kRwcNufgamLMmV8zBlzmZsaBdDm';
// De mentira, para 2027
const CAL_2027 = 'libro-calendario-2027-prueba';
const PROD_2027 = 'carpeta-produccion-2027-prueba';

beforeEach(() => {
    for (const v of ['TALLER_INDICE_POR_ANIO', 'TALLER_CALENDARIO_POR_ANIO', 'TALLER_PRODUCCION_POR_ANIO', 'TALLER_VENTAS_POR_ANIO', 'VENTAS_FOLDER_ID']) delete process.env[v];
    A._olvidarAvisos();
});

/* ───────────── el mapa por año ───────────── */

test('sin variables: solo 2026, con los identificadores de siempre', () => {
    assert.deepEqual([...A.mapaPorAnio('calendario', {})], [[2026, CAL_2026]]);
    assert.deepEqual([...A.mapaPorAnio('indice', {})], [[2026, IND_2026]]);
    assert.deepEqual([...A.mapaPorAnio('produccion', {})], [[2026, PROD_2026]]);
    assert.deepEqual([...A.mapaPorAnio('ventas', {})], [[2026, VEN_2026]]);
    assert.equal(A.idDelAnio('calendario', 2027, {}), null);
    assert.equal(drive.PRODUCCION_FOLDER_ID, PROD_2026, 'la constante exportada sigue siendo la de 2026');
});

test('VENTAS_FOLDER_ID sigue mandando en 2026', () => {
    assert.equal(A.idDelAnio('ventas', 2026, { VENTAS_FOLDER_ID: 'otra-carpeta-ventas-x' }), 'otra-carpeta-ventas-x');
});

test('formatos: «2027=id», «2027:id», con coma, punto y coma o espacio, y JSON; lo malo se ignora', () => {
    const { mapa, malos } = A.parsearMapaPorAnio('2027=abcdefghijk1, 2028:abcdefghijk2;2029=corto 1999=abcdefghijk3 basura');
    assert.deepEqual([...mapa], [[2027, 'abcdefghijk1'], [2028, 'abcdefghijk2']]);
    assert.equal(malos, 3, '«corto» (id muy corto), 1999 (fuera de rango) y «basura»');
    assert.deepEqual([...A.parsearMapaPorAnio('{"2027":"abcdefghijk1"}').mapa], [[2027, 'abcdefghijk1']]);
    assert.equal(A.parsearMapaPorAnio('{"2027":').malos, 1);
    assert.deepEqual([...A.parsearMapaPorAnio('').mapa], []);
    // La variable se suma a 2026 (y puede cambiarlo)
    assert.deepEqual(A.aniosConfigurados('calendario', { TALLER_CALENDARIO_POR_ANIO: `2027=${CAL_2027}` }), [2026, 2027]);
    assert.deepEqual(A.todosLosIds('produccion', { TALLER_PRODUCCION_POR_ANIO: `2027=${PROD_2027}` }), [PROD_2026, PROD_2027]);
});

test('el año de una pestaña pedida sin año: en diciembre de 2026 solo ENERO y FEBRERO son de 2027', () => {
    const dic = new Date(2026, 11, 3, 12);
    const esperado = { ENERO: 2027, FEBRERO: 2027 };
    for (const mes of A.MESES) assert.equal(A.anioProbableDelMes(mes, dic), esperado[mes] ?? 2026, mes);
    const ene = new Date(2027, 0, 2, 12);
    assert.equal(A.anioProbableDelMes('DICIEMBRE', ene), 2026);
    assert.equal(A.anioProbableDelMes('AGOSTO', ene), 2026);
    assert.equal(A.anioProbableDelMes('JULIO', ene), 2027);
    assert.equal(A.anioProbableDelMes('ENERO', ene), 2027);
    assert.equal(A.anioProbableDelMes('FEBRERO', ene), 2027);
    // Fuera de diciembre y enero ningún mes cruza de año (lo de siempre: el año actual)
    for (const [fecha, anio] of [[new Date(2027, 1, 15, 12), 2027], [new Date(2027, 2, 15, 12), 2027], [new Date(2027, 4, 15, 12), 2027], [new Date(2027, 10, 15, 12), 2027], [new Date(2026, 5, 15, 12), 2026]]) {
        for (const mes of A.MESES) assert.equal(A.anioProbableDelMes(mes, fecha), anio, `${mes} el ${fecha.toISOString().slice(0, 10)}`);
    }
    // ?anio= manda sobre lo probable
    assert.equal(anioDeLaConsulta({ query: { anio: '2026' } }, 'ENERO', dic), 2026);
    assert.equal(anioDeLaConsulta({ query: {} }, 'ENERO', dic), 2027);
    assert.equal(anioDeLaConsulta({ query: { anio: 'x' } }, 'NOVIEMBRE', dic), 2026);
});

test('el mes que sigue a DICIEMBRE es ENERO del año siguiente, y el anterior a ENERO es DICIEMBRE del pasado', () => {
    assert.deepEqual(pestanaRelativa('2026-12-15', 1), { mes: 'ENERO', anio: 2027 });
    assert.deepEqual(pestanaRelativa('2026-12-15', 0), { mes: 'DICIEMBRE', anio: 2026 });
    assert.deepEqual(pestanaRelativa('2026-12-15', -1), { mes: 'NOVIEMBRE', anio: 2026 });
    assert.deepEqual(pestanaRelativa('2027-01-04', -1), { mes: 'DICIEMBRE', anio: 2026 });
    assert.deepEqual(pestanaRelativa('2026-10-15', 1), { mes: 'NOVIEMBRE', anio: 2026 });
});

test('la llave de la obra: «MES_fila» en 2026 (igual que hoy) y «AAAA-MES_fila» en otro año', () => {
    assert.equal(A.llaveDeRenglon('MARZO', 12, 2026), 'MARZO_12');
    assert.equal(A.llaveDeRenglon('ENERO', 6, 2027), '2027-ENERO_6');
    assert.equal(A.prefijoDePestana('MARZO', 2026), 'MARZO');
    assert.equal(A.prefijoDePestana('ENERO', 2027), '2027-ENERO');
    assert.deepEqual(A.leerLlave('MARZO_12'), { origen: 'indice', anio: 2026, mes: 'MARZO', fila: 12 });
    assert.deepEqual(A.leerLlave('2027-ENERO_6'), { origen: 'indice', anio: 2027, mes: 'ENERO', fila: 6 });
    assert.deepEqual(A.leerLlave('OPE_ckx123'), { origen: 'operacion', pedidoId: 'ckx123' });
    assert.equal(A.leerLlave(null), null);
    assert.equal(A.leerLlave('ALGO_RARO'), null);
    // El mes para buscar la carpeta: igual que antes (lo que va antes del «_») en 2026
    assert.deepEqual(drive.anioYMesDeLaObra({ spreadsheet_row_id: 'OCTUBRE_33' }), { anio: 2026, mes: 'OCTUBRE' });
    assert.deepEqual(drive.anioYMesDeLaObra({ spreadsheet_row_id: '2027-ENERO_6' }), { anio: 2027, mes: 'ENERO' });
    assert.deepEqual(drive.anioYMesDeLaObra({ spreadsheet_row_id: null }), { anio: 2026, mes: null });
});

/* ───────────── el CALENDARIO ───────────── */

const celda = (v) => ({ formattedValue: v });
const semana = (pares) => ({ values: pares.flatMap(([dia, n]) => [celda(dia), celda(String(n))]) });
const fila = (porColumna) => ({ values: porColumna.map((v) => (v ? celda(v) : {})) });

/** Sheets de mentira: anota cada lectura y contesta con `rowData`. */
const sheetsDeMentira = (rowData = []) => {
    const pedidos = [];
    return {
        pedidos,
        spreadsheets: {
            get: async (q) => { pedidos.push({ id: q.spreadsheetId, rango: q.ranges?.[0] ?? null }); return { data: { sheets: [{ data: [{ rowData }] }] } }; },
            values: { get: async (q) => { pedidos.push({ id: q.spreadsheetId, rango: q.range }); return { data: { values: [] } }; } }
        }
    };
};

// La primera semana de ENERO arrastra 28-31 de diciembre; una cita el LUNES 29 y otra el VIERNES 2.
const primeraDeEnero = [
    semana([['DOMINGO', 28], ['LUNES', 29], ['MARTES', 30], ['MIÉRCOLES', 31], ['JUEVES', 1], ['VIERNES', 2], ['SÁBADO', 3]]),
    fila([null, null, 'OBRA DICIEMBRE', '10:00', null, null, null, null, null, null, 'OBRA ENERO', '9:00'])
];

test('CALENDARIO, sin variables: diciembre de 2026 lee el libro de siempre, con las fechas de 2026', async () => {
    const s = sheetsDeMentira([
        semana([['DOMINGO', 6], ['LUNES', 7], ['MARTES', 8], ['MIÉRCOLES', 9], ['JUEVES', 10], ['VIERNES', 11], ['SÁBADO', 12]]),
        fila([null, null, 'OBRA LUNES', '10:00'])
    ]);
    sheetsCal._ponerSheetsParaPrueba(s);
    const r = await sheetsCal.leerCalendarioMes('DICIEMBRE', 2026);
    assert.deepEqual(s.pedidos, [{ id: CAL_2026, rango: 'DICIEMBRE!A6:Z100' }]);
    assert.equal(r.success, true);
    assert.equal(r.data.sinLibro, undefined);
    assert.deepEqual(r.data.proyectos.map((p) => [p.nombre, p.fecha]), [['OBRA LUNES', '2026-12-07']]);
    // Sin decir año: el del servidor (como hoy)
    const s2 = sheetsDeMentira([]);
    sheetsCal._ponerSheetsParaPrueba(s2);
    await sheetsCal.leerCalendarioMes('NOVIEMBRE');
    assert.deepEqual(s2.pedidos, [{ id: A.idDelAnio('calendario', new Date().getFullYear()) ? CAL_2026 : null, rango: 'NOVIEMBRE!A6:Z100' }].filter((p) => p.id));
});

test('CALENDARIO 2027 sin configurar: no lee el de 2026 (vacío y sin pedirle nada a Google)', async () => {
    const s = sheetsDeMentira(primeraDeEnero);
    sheetsCal._ponerSheetsParaPrueba(s);
    const r = await sheetsCal.leerCalendarioMes('ENERO', 2027);
    assert.deepEqual(s.pedidos, [], 'no se leyó ningún libro');
    assert.equal(r.success, true);
    assert.equal(r.data.sinLibro, true);
    assert.deepEqual(r.data.proyectos, []);
    assert.deepEqual(r.data.semanas, []);
    const d = await sheetsCal.obtenerDistribucionEquipos('ENERO', 2027);
    assert.deepEqual(d.data, { equipos: [], total: 0 });
    await assert.rejects(() => sheetsCal.leerAnunciosCalendario('ENERO', 2027), /no está configurado/);
    assert.deepEqual(s.pedidos, []);
});

test('CALENDARIO 2027 configurado: lee su libro y la cola de diciembre sale con 2026', async () => {
    process.env.TALLER_CALENDARIO_POR_ANIO = `2027=${CAL_2027}`;
    const s = sheetsDeMentira(primeraDeEnero);
    sheetsCal._ponerSheetsParaPrueba(s);
    const r = await sheetsCal.leerCalendarioMes('ENERO', 2027);
    assert.deepEqual(s.pedidos, [{ id: CAL_2027, rango: 'ENERO!A6:Z100' }]);
    assert.deepEqual(r.data.proyectos.map((p) => [p.nombre, p.fecha]), [['OBRA DICIEMBRE', '2026-12-29'], ['OBRA ENERO', '2027-01-02']]);
    // Y diciembre de 2026 sigue en el libro de 2026
    const s2 = sheetsDeMentira([]);
    sheetsCal._ponerSheetsParaPrueba(s2);
    await sheetsCal.leerCalendarioMes('DICIEMBRE', 2026);
    assert.deepEqual(s2.pedidos.map((p) => p.id), [CAL_2026]);
});

/* ───────────── el ÍNDICE ───────────── */

const indiceDeMentira = (values) => {
    const pedidos = [];
    return {
        pedidos,
        spreadsheets: {
            values: { get: async (q) => { pedidos.push({ id: q.spreadsheetId, rango: q.range }); return { data: { values } }; } },
            get: async (q) => { pedidos.push({ id: q.spreadsheetId }); return { data: { sheets: [{ properties: { title: 'ENERO' } }] } }; }
        }
    };
};

test('ÍNDICE, sin variables: 2026 lee el libro de siempre y la llave sigue siendo «MES_fila»', async () => {
    const s = indiceDeMentira([['OBRA UNO', '01/12/2026', '20/12/2026', '', '', '', '', '', '', 'A']]);
    indice._ponerSheetsParaPrueba(s);
    const r = await indice.leerProyectosProduccion('DICIEMBRE', { anio: 2026, conId: false });
    assert.deepEqual(s.pedidos, [{ id: IND_2026, rango: 'DICIEMBRE!B6:K200' }]);
    assert.equal(r.data.length, 1);
    assert.equal(r.data[0].spreadsheetRowId, 'DICIEMBRE_6');
    assert.equal(r.data[0].nombre, 'OBRA UNO');
});

test('ÍNDICE 2027 sin configurar: no lee el de 2026', async () => {
    const s = indiceDeMentira([['OBRA VIEJA DE ENERO 2026', '01/01/2026']]);
    indice._ponerSheetsParaPrueba(s);
    const r = await indice.leerProyectosProduccion('ENERO', { anio: 2027, conId: false });
    assert.deepEqual(s.pedidos, []);
    assert.deepEqual(r.data, []);
    assert.equal(r.sinLibro, true);
    const m = await indice.obtenerMesesDisponibles(2027);
    assert.deepEqual(m.data, []);
    await assert.rejects(() => indice.leerMesParaEnsayoId3g('ENERO', 2027), /no existe/);
    assert.deepEqual(s.pedidos, []);
});

test('ÍNDICE de otro año configurado: su llave lleva el año y no choca con la de 2026', async () => {
    process.env.TALLER_INDICE_POR_ANIO = '2027=libro-indice-2027-prueba';
    const s = indiceDeMentira([['OBRA NUEVA', '05/01/2027']]);
    indice._ponerSheetsParaPrueba(s);
    const r = await indice.leerProyectosProduccion('ENERO', { anio: 2027, conId: false });
    assert.deepEqual(s.pedidos, [{ id: 'libro-indice-2027-prueba', rango: 'ENERO!B6:K200' }]);
    assert.equal(r.data[0].spreadsheetRowId, '2027-ENERO_6');
});

test('qué pestañas recorre la sincronización: en 2026 las de siempre; en 2027 solo las de 2026 (sin ÍNDICE 2027)', () => {
    const dic = indice.paresDeLaSincronizacion(new Date(2026, 11, 3, 12));
    assert.deepEqual(dic.map((p) => p.etiqueta), A.MESES, 'diciembre de 2026: ENERO a DICIEMBRE, con sus nombres de siempre');
    assert.ok(dic.every((p) => p.anio === 2026));
    const oct = indice.paresDeLaSincronizacion(new Date(2026, 9, 10, 12));
    assert.deepEqual(oct.map((p) => p.etiqueta), A.MESES.slice(0, 10));
    const ene = indice.paresDeLaSincronizacion(new Date(2027, 0, 5, 12));
    assert.deepEqual(ene.map((p) => `${p.mes} ${p.anio}`), A.MESES.map((m) => `${m} 2026`), 'enero de 2027: las 12 de 2026 y nada de 2027');
    process.env.TALLER_INDICE_POR_ANIO = '2027=libro-indice-2027-prueba';
    const conLibro = indice.paresDeLaSincronizacion(new Date(2027, 1, 5, 12));
    assert.deepEqual(conLibro.slice(-2).map((p) => p.etiqueta), ['ENERO', 'FEBRERO']);
    assert.equal(conLibro.length, 14);
});

/* ───────────── PRODUCCION en Drive ───────────── */

/** Drive de mentira: carpetas por padre y metadatos por id. */
const driveDeMentira = ({ hijos = {}, meta = {} } = {}) => {
    const listados = [];
    return {
        listados,
        files: {
            list: async ({ q }) => {
                const padre = /'([^']+)' in parents/.exec(q)?.[1];
                listados.push(padre);
                return { data: { files: hijos[padre] || [] } };
            },
            get: async ({ fileId, alt }) => {
                if (alt === 'media') return { data: 'contenido' };
                if (!meta[fileId]) throw new Error('no existe');
                return { data: meta[fileId] };
            }
        }
    };
};

test('PRODUCCION: una obra de 2026 se busca en la carpeta de siempre; una de 2027 sin configurar no busca en 2026', async () => {
    const d = driveDeMentira({
        hijos: {
            [PROD_2026]: [{ id: 'mes-dic', name: 'DICIEMBRE 29-02' }],
            'mes-dic': [{ id: 'obra-1', name: 'OBRA PRUEBA' }]
        }
    });
    drive._ponerDriveParaPrueba(d);
    const c = await drive.buscarCarpetaProyecto('OBRA PRUEBA', 'DICIEMBRE');
    assert.equal(c?.id, 'obra-1');
    assert.equal(d.listados[0], PROD_2026);
    d.listados.length = 0;
    assert.equal(await drive.buscarCarpetaProyecto('OBRA PRUEBA', 'ENERO', { anio: 2027 }), null);
    assert.deepEqual(d.listados, [], 'no se listó nada');
    process.env.TALLER_PRODUCCION_POR_ANIO = `2027=${PROD_2027}`;
    await drive.buscarCarpetaProyecto('OBRA PRUEBA', 'ENERO', { anio: 2027 });
    assert.equal(d.listados[0], PROD_2027);
    drive._ponerDriveParaPrueba(null);
});

test('servir un archivo: acepta cualquier raíz configurada y sigue negando lo de fuera', async () => {
    limpiarCache();
    const d = driveDeMentira({
        meta: {
            'pdf-2026': { id: 'pdf-2026', name: 'Plano.pdf', mimeType: 'application/pdf', parents: ['obra-26'] },
            'obra-26': { id: 'obra-26', name: 'OBRA', parents: ['mes-26'] },
            'mes-26': { id: 'mes-26', name: 'DICIEMBRE', parents: [PROD_2026] },
            'pdf-2027': { id: 'pdf-2027', name: 'Plano.pdf', mimeType: 'application/pdf', parents: ['obra-27'] },
            'obra-27': { id: 'obra-27', name: 'OBRA', parents: ['mes-27'] },
            'mes-27': { id: 'mes-27', name: 'ENERO', parents: [PROD_2027] },
            'pdf-otro': { id: 'pdf-otro', name: 'Otro.pdf', mimeType: 'application/pdf', parents: ['carpeta-ajena'] },
            'carpeta-ajena': { id: 'carpeta-ajena', name: 'X', parents: [] }
        }
    });
    const pedir = (archivoId, raizId) => obtenerArchivo({ drive: d, archivoId, raizId, esExcluido: () => false });
    // Una sola raíz (como hoy): solo 2026
    assert.ok(await pedir('pdf-2026', PROD_2026));
    assert.equal(await pedir('pdf-2027', PROD_2026), null);
    limpiarCache();
    // Las de todos los años configurados
    const raices = A.todosLosIds('produccion', { TALLER_PRODUCCION_POR_ANIO: `2027=${PROD_2027}` });
    assert.ok(await pedir('pdf-2026', raices));
    assert.ok(await pedir('pdf-2027', raices));
    assert.equal(await pedir('pdf-otro', raices), null);
});
