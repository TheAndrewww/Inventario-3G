/**
 * Agenda de instalaciones de Operación en el Taller (etapa T, 4-dic-2026): las variables, la ventana de meses, la
 * traducción a la forma de hoy (mismas respuestas que la hoja, con los colores canónicos) y «error ≠ vacío».
 *
 * Sin base, sin Google y sin red: la puerta de Operación es un fetch de mentira y la hoja un cliente de Sheets de mentira
 * llenado a mano, como la habría escrito una persona. La muestra (fixtures/agenda-*.json) es GENÉRICA porque el repo es
 * público: «CLIENTE n», «ENCARGADO A», «PERSONA n», «ANUNCIO n»; la última prueba lo exige.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

for (const m of ['log', 'info', 'debug']) console[m] = () => {};
const avisos = [];
console.warn = (...a) => { avisos.push(a.map(String).join(' ')); };
console.error = () => {};

process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
// Cualquier intento de hablar con Google de verdad falla en seco (JSON inválido), sin red.
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
const VARIABLES = ['TALLER_AGENDA_OPERACION', 'TALLER_AGENDA_DESDE', 'TALLER_AGENDA_SIN_EQUIPO', 'TALLER_AGENDA_RESPALDO_MS',
    'TALLER_AGENDA_MESES_ADELANTE', 'TALLER_AGENDA_RESUMEN', 'TALLER_CALENDARIO_POR_ANIO', 'OPERACION_URL', 'LLAVE_HACIA_OPERACION',
    'CALENDARIO_VOCABULARIO_UNICO', 'CALENDARIO_CACHE_MS'];
for (const v of VARIABLES) delete process.env[v];

const A = await import('../src/utils/aniosTaller.js');
const S = await import('../src/services/agendaOperacion.service.js');
const hoja = await import('../src/services/googleSheets.service.js');
const { conVocabulario } = await import('../src/utils/vocabularioCalendario.js');
const { DESDE_POR_OMISION } = await import('../src/services/obrasOperacion.service.js');

const DIR = path.dirname(fileURLToPath(import.meta.url));
const MUESTRA = path.join(DIR, 'fixtures', 'agenda-mes-muestra.json');
const muestra = () => JSON.parse(readFileSync(MUESTRA, 'utf8'));

const LLAVE = 'llave-de-prueba-agenda';
const ENV = { TALLER_AGENDA_OPERACION: '1', OPERACION_URL: 'https://operacion.ejemplo.invalid/', LLAVE_HACIA_OPERACION: LLAVE };
const T0 = Date.parse('2027-01-29T16:00:00Z'); // viernes 29-ene-2027, 10:00 en México
const MIN = 60 * 1000;

const fetchOriginal = globalThis.fetch;
beforeEach(() => {
    for (const v of VARIABLES) delete process.env[v];
    S._olvidarAgendaOperacion();
    A._olvidarAvisos();
    avisos.length = 0;
});
afterEach(() => { globalThis.fetch = fetchOriginal; });

/* ───────────── la puerta de mentira ───────────── */

const respuesta = (status, cuerpo) => ({ ok: status >= 200 && status < 300, status, json: async () => cuerpo });
/** La muestra para el año y mes que se pidió (la forma basta para la caché y la ventana). */
const conLaMuestraCuerpo = (url) => {
    const u = new URL(url);
    return { ...muestra(), anio: Number(u.searchParams.get('anio')), mes: Number(u.searchParams.get('mes')) };
};
const conLaMuestra = (url) => respuesta(200, conLaMuestraCuerpo(url));
const puertaDeMentira = (responder = conLaMuestra) => {
    const llamadas = [];
    const fn = async (url, init) => { llamadas.push({ url, init }); return responder(url, init, llamadas.length); };
    fn.llamadas = llamadas;
    return fn;
};
const reloj = (inicio = T0) => { const r = () => r.t; r.t = inicio; return r; };

/* ───────────── la hoja de mentira (FEBRERO 2027, escrita a mano) ───────────── */

const uno = (c) => ({ red: c.red / 255, green: c.green / 255, blue: c.blue / 255 });
const celda = (valor, hex = null, extra = {}) => ({
    ...(valor != null ? { formattedValue: valor } : {}),
    ...(hex ? { effectiveFormat: { backgroundColor: uno(S.rgbDeHex(hex)) } } : {}),
    ...extra
});
const BLANCO = '#FFFFFF', MTO = '#FFF2CC', GTIA = '#F4CCCC', OTRO = '#D9D9D9', AMARILLO = '#FFFF00';
// [nombre de la celda, hora, fondo del nombre, fondo de la hora, nota de la hora]
const HOJA_FEBRERO = {
    '2027-01-31': [['CUMPLEAÑOS PERSONA 3', null, BLANCO, null]],
    '2027-02-01': [['ASUETO · DÍA DE LA CONSTITUCIÓN', null, AMARILLO, null], ['CLIENTE 2', '8.00 - 8.30 AM', BLANCO, '#CFE2F3'],
        ['CLIENTE 1 / MTO / RETIRO', '9.00 - 9.30 AM', MTO, '#F6B26B'], ['CLIENTE 3 / MTO', '', MTO, BLANCO]],
    '2027-02-02': [['CLIENTE 4 / GTIA', '10.00 - 10.30 AM', GTIA, '#CC0000', 'MOTIVO 1']],
    '2027-02-03': [['CLIENTE 7 / GTIA / CIMENTACIÓN', '7.30 - 8.00 AM', GTIA, '#CCCCCC'], ['CLIENTE 5', '11.30 - 12.00 PM', OTRO, '#8E7CC3'],
        ['CLIENTE 6 / MTO', '11.30 - 12.00 PM', MTO, '#FFE599']],
    '2027-02-09': [['CLIENTE 8', '1.00 - 2.00 PM', BLANCO, '#CC0000', 'MOTIVO 2']],
    '2027-02-10': [['ACTIVIDAD 1', null, '#D9EAD3', null], ['CLIENTE 9 / MTO / REINSTALACIÓN', '12.30 - 1.00 PM', MTO, '#EA9999']],
    '2027-02-15': [['ASUETO · VACACIONES', null, AMARILLO, null]],
    '2027-02-16': [['ASUETO · VACACIONES', null, AMARILLO, null]],
    '2027-02-17': [['CLIENTE 10', '4.00 - 4.30 PM', BLANCO, '#B7B7B7']],
    '2027-02-18': [['CLIENTE 12 / RETIRO', '8.30 - 9.00 AM', BLANCO, BLANCO], ['CLIENTE 11', '9.30 - 10.00 AM', BLANCO, BLANCO]],
    '2027-02-23': [['CLIENTE 13', 'ABIERTO', BLANCO, '#D9EAD3'], ['CLIENTE 14 / MTO', '10.00 - 10.30 AM', MTO, '#D9EAD3']],
    '2027-02-24': [['ACTIVIDAD 2', null, OTRO, null]],
    '2027-02-26': [['ASUETO', null, AMARILLO, null]],
    '2027-02-27': [['NOTA 1', null, BLANCO, null]]
};
const ENCABEZADO = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];

/** Las filas A6:Z100 de la pestaña: por semana, la fila de los días y debajo las citas de cada día, de arriba abajo. */
const filasDelCalendario = (semanas) => {
    const filas = [];
    for (const { dias } of semanas) {
        filas.push({ values: dias.flatMap((f, i) => [celda(ENCABEZADO[i]), celda(String(Number(f.slice(8))))]) });
        const alto = Math.max(0, ...dias.map((f) => (HOJA_FEBRERO[f] || []).length));
        for (let r = 0; r < alto; r++) {
            filas.push({
                values: dias.flatMap((f) => {
                    const c = (HOJA_FEBRERO[f] || [])[r];
                    if (!c) return [{}, {}];
                    const [nombre, hora, fondoNombre, fondoHora, nota] = c;
                    return [celda(nombre, fondoNombre), celda(hora, fondoHora, nota ? { note: nota } : {})];
                })
            });
        }
    }
    return filas;
};

/** La tabla de DISTRIBUCIÓN DE EQUIPOS (P7:Z100): áreas, nombres con su color e integrantes (el primero, el responsable). */
const GRIS_AREA = '#D9D9D9';
const filaTexto = (valores) => ({ values: valores.map((v) => (v ? celda(v) : {})) });
const TABLA_EQUIPOS = [
    { values: [celda('ÁREA'), ...Array(5).fill(0).map(() => celda('INSTALACION', GRIS_AREA)), ...Array(4).fill(0).map(() => celda('TALLER', GRIS_AREA)), celda('FALTAS')] },
    { values: [celda('RESPONSABLE'), celda('EQUIPO 1', '#9FC5E8'), celda('EQUIPO 2', '#B6D7A8'), celda('EQUIPO 3', '#CCCCCC'), celda('EQUIPO 4', '#F6B26B'),
        celda('EQUIPO 5', '#8E7CC3'), celda('MANUFACTURA', '#FFE599'), celda('HERRERÍA', '#EA9999'), celda('PINTURA'), celda('ALMACÉN', '#B7B7B7'), celda('FALTAS')] },
    filaTexto(['', 'ENCARGADO A', 'ENCARGADO B', 'PERSONA 4', 'ENCARGADO D', '', 'ENCARGADO E', 'ENCARGADO F', 'PERSONA 8', 'ENCARGADO G', 'PERSONA 10']),
    filaTexto(['', 'PERSONA 1', 'PERSONA 3', 'PERSONA 5', 'PERSONA 6', '', 'PERSONA 7', '', '', 'PERSONA 9', '']),
    filaTexto(['', 'PERSONA 2', '', '', '', '', '', '', '', '', ''])
];
const ANUNCIOS_HOJA = [['ANUNCIOS'], ['ANUNCIO 1', '', '', 'SABADO'], ['ANUNCIO 2', 'CLIENTE 2', 'EQUIPO I', 'INSTALACION'], ['CUMPLEAÑOS PERSONA 4']];

const hojaDeMentira = ({ calendario = [], equipos = [], anuncios = [] } = {}) => {
    const pedidos = [];
    return {
        pedidos,
        spreadsheets: {
            get: async (q) => {
                const rango = q.ranges?.[0] || '';
                pedidos.push(rango);
                const rowData = rango.endsWith('!A6:Z100') ? calendario : rango.endsWith('!P7:Z100') ? equipos : [];
                return { data: { sheets: [{ data: [{ rowData }] }] } };
            },
            values: { get: async (q) => { pedidos.push(q.range); return { data: { values: anuncios } }; } }
        }
    };
};

/** La hoja de FEBRERO 2027 leída con el código de hoy (googleSheets.service, sin cambios). */
const leerDeLaHoja = async () => {
    process.env.TALLER_CALENDARIO_POR_ANIO = '2027=libro-calendario-2027-prueba';
    hoja._ponerSheetsParaPrueba(hojaDeMentira({ calendario: filasDelCalendario(muestra().semanas), equipos: TABLA_EQUIPOS, anuncios: ANUNCIOS_HOJA }));
    return {
        mes: await hoja.leerCalendarioMes('FEBRERO', 2027),
        equipos: await hoja.obtenerDistribucionEquipos('FEBRERO', 2027),
        anuncios: await hoja.leerAnunciosCalendario('FEBRERO', 2027)
    };
};

const CAMPOS = ['nombre', 'cliente', 'hora', 'tipoProyecto', 'equipoHora', 'fecha', 'mesIndex', 'anio', 'dia', 'nombreDia', 'color', 'colorHora'];
const elegir = (p) => Object.fromEntries(CAMPOS.map((k) => [k, p[k]]));
const semanasDe = (r) => r.data.semanas.map((s) => s.dias.map((d) => ({ nombre: d.nombre, numero: d.numero, proyectos: d.proyectos.map(elegir) })));
const enOrden = (lista) => [...lista].map((p) => JSON.stringify(elegir(p))).sort();
const porDia = (r) => Object.fromEntries(r.data.semanas.flatMap((s) => s.dias).map((d) => [d.proyectos[0]?.fecha || `vacio-${d.numero}`, d.proyectos]));
// La misma regla de la TV (frontend/src/rediseno2/gestion/calendario.js › esAsueto)
const esAsueto = (p) => String(p?.nombre || '').toUpperCase().includes('ASUETO');

/* ───────────── las variables y la ventana (utils/aniosTaller.js) ───────────── */

test('variables: todo nace apagado y lo que no se entiende se ignora (sin repetir el valor)', () => {
    assert.equal(A.modoAgendaOperacion({}), 'apagada');
    for (const v of ['', '0', 'no', 'off']) assert.equal(A.modoAgendaOperacion({ TALLER_AGENDA_OPERACION: v }), 'apagada', v);
    for (const v of ['ensayo', 'ENSAYO', ' ensayo ']) assert.equal(A.modoAgendaOperacion({ TALLER_AGENDA_OPERACION: v }), 'ensayo', v);
    for (const v of ['1', 'si', 'sí', 'true', 'encendida']) assert.equal(A.modoAgendaOperacion({ TALLER_AGENDA_OPERACION: v }), 'encendida', v);
    assert.equal(A.modoAgendaOperacion({ TALLER_AGENDA_OPERACION: 'valor-raro-xyz' }), 'apagada');

    assert.equal(A.agendaDesdeTaller({}), '2027-01-03');
    assert.equal(A.AGENDA_DESDE_POR_OMISION, DESDE_POR_OMISION, 'el mismo corte que las obras de Operación');
    assert.equal(A.agendaDesdeTaller({ TALLER_AGENDA_DESDE: '2027-01-31' }), '2027-01-31');
    assert.equal(A.agendaDesdeTaller({ TALLER_AGENDA_DESDE: '2026-12-27' }), '2026-12-27', 'el corte alterno (§9.5) sí se acepta');
    for (const v of ['2027-02-30', '2026-01-01', 'fecha-rara-xyz', '03/01/2027']) assert.equal(A.agendaDesdeTaller({ TALLER_AGENDA_DESDE: v }), '2027-01-03', v);

    assert.equal(A.sinEquipoAgenda({}), 'pintura');
    assert.equal(A.sinEquipoAgenda({ TALLER_AGENDA_SIN_EQUIPO: 'null' }), 'null');
    assert.equal(A.sinEquipoAgenda({ TALLER_AGENDA_SIN_EQUIPO: 'NULL' }), 'null');
    assert.equal(A.sinEquipoAgenda({ TALLER_AGENDA_SIN_EQUIPO: 'otra' }), 'pintura');

    assert.equal(A.respaldoAgendaMs({}), 600000);
    assert.equal(A.respaldoAgendaMs({ TALLER_AGENDA_RESPALDO_MS: '0' }), 0);
    assert.equal(A.respaldoAgendaMs({ TALLER_AGENDA_RESPALDO_MS: '120000' }), 120000);
    for (const v of ['-5', 'x', '1.5', '999999999999']) assert.equal(A.respaldoAgendaMs({ TALLER_AGENDA_RESPALDO_MS: v }), 600000, v);

    assert.equal(A.mesesAdelante({}), 3);
    assert.equal(A.mesesAdelante({ TALLER_AGENDA_MESES_ADELANTE: '1' }), 1);
    assert.equal(A.mesesAdelante({ TALLER_AGENDA_MESES_ADELANTE: '6' }), 6);
    for (const v of ['0', '7', '2.5', 'tres']) assert.equal(A.mesesAdelante({ TALLER_AGENDA_MESES_ADELANTE: v }), 3, v);

    assert.equal(A.resumenAgenda({}), true);
    assert.equal(A.resumenAgenda({ TALLER_AGENDA_RESUMEN: '0' }), false);
    assert.equal(A.resumenAgenda({ TALLER_AGENDA_RESUMEN: '1' }), true);

    // Los avisos dicen el nombre de la variable, nunca su valor
    assert.ok(avisos.some((a) => a.includes('TALLER_AGENDA_OPERACION')));
    assert.ok(avisos.some((a) => a.includes('TALLER_AGENDA_DESDE')));
    assert.ok(!avisos.some((a) => a.includes('valor-raro-xyz') || a.includes('fecha-rara-xyz')));
});

test('lectura tolerante de hoy: Date, milisegundos, texto o función; el día es el de México', () => {
    assert.equal(A.hoyMexicoDe(new Date('2027-01-03T05:00:00Z')), '2027-01-02', 'sábado 2-ene a las 23:00 en México');
    assert.equal(A.hoyMexicoDe(Date.parse('2027-01-03T07:00:00Z')), '2027-01-03');
    assert.equal(A.hoyMexicoDe(() => Date.parse('2027-01-03T07:00:00Z')), '2027-01-03');
    assert.equal(A.hoyMexicoDe('2027-01-03T07:00:00Z'), '2027-01-03');
    assert.equal(A.hoyMexicoDe('2027-01-15'), '2027-01-15', 'un día AAAA-MM-DD ya es el día');
    assert.match(A.hoyMexicoDe('no-es-fecha'), /^\d{4}-\d{2}-\d{2}$/, 'lo que no se entiende es el reloj de verdad');
    assert.match(A.hoyMexicoDe(), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(A.instanteDe(new Date(T0)), T0);
    assert.equal(A.instanteDe(T0), T0);
    assert.equal(A.instanteDe(() => T0), T0);
    assert.ok(Math.abs(A.instanteDe(NaN) - Date.now()) < 5000);
});

test('mes operativo: la semana cuyo MIÉRCOLES cae en el mes (ENERO 2027 del 3 al 30, FEBRERO desde el 31-ene)', () => {
    assert.equal(A.inicioMesOperativo(2027, 1), '2027-01-03');
    assert.equal(A.inicioMesOperativo(2027, 2), '2027-01-31');
    assert.equal(A.inicioMesOperativo(2027, 4), '2027-04-04', 'el jueves 1-abr cae en la semana del miércoles 31-mar, de MARZO');
    assert.equal(A.inicioMesOperativo(2027, 'MARZO'), '2027-02-28');
    assert.equal(A.inicioMesOperativo(2026, 10), '2026-10-04');
    assert.equal(A.finMesOperativo(2026, 9), '2026-10-03', 'SEPTIEMBRE 2026 llega al 3-oct');
    assert.equal(A.finMesOperativo(2027, 1), '2027-01-30');
    assert.equal(A.finMesOperativo(2026, 12), '2027-01-02', 'el 1 y 2-ene son de DICIEMBRE 2026');
    assert.equal(A.inicioMesOperativo(2027, 13), null);
    assert.equal(A.inicioMesOperativo(2027, 'NO-ES-MES'), null);
    assert.equal(A.inicioMesOperativo('x', 1), null);
    assert.deepEqual(A.mesOperativoDe('2027-01-01'), { anio: 2026, mes: 12 });
    assert.deepEqual(A.mesOperativoDe('2027-01-03'), { anio: 2027, mes: 1 });
    assert.deepEqual(A.mesOperativoDe('2027-04-01'), { anio: 2027, mes: 3 });
    // Los días de cada semana de la muestra son del mes operativo que dice la muestra
    const m = muestra();
    assert.equal(m.desde, A.inicioMesOperativo(m.anio, m.mes));
    assert.equal(m.hasta, A.finMesOperativo(m.anio, m.mes));
    for (const s of m.semanas) for (const f of s.dias) assert.deepEqual(A.mesOperativoDe(f), { anio: 2027, mes: 2 }, f);
});

test('fuenteDelMes: DICIEMBRE 2026 → hoja; ENERO 2027 → operacion (encendida) y vacio (apagada o en ensayo, sin libro 2027)', () => {
    const hoy = new Date('2026-12-04T18:00:00Z');
    assert.equal(A.fuenteDelMes(2026, 12, ENV, hoy), 'hoja');
    assert.equal(A.fuenteDelMes(2027, 1, ENV, hoy), 'operacion');
    assert.equal(A.fuenteDelMes(2027, 1, {}, hoy), 'vacio');
    assert.equal(A.fuenteDelMes(2027, 1, { ...ENV, TALLER_AGENDA_OPERACION: '' }, hoy), 'vacio');
    assert.equal(A.fuenteDelMes(2027, 1, { ...ENV, TALLER_AGENDA_OPERACION: 'ensayo' }, hoy), 'vacio', 'el ensayo no cambia ninguna respuesta');
    assert.equal(A.fuenteDelMes(2027, 1, { TALLER_CALENDARIO_POR_ANIO: '2027=libro-calendario-2027-prueba' }, hoy), 'hoja', 'apagada: lo del PR #28');
    assert.equal(A.fuenteDelMes(2026, 11, ENV, hoy), 'hoja');
    assert.equal(A.fuenteDelMes(2027, 13, ENV, hoy), 'vacio', 'un mes que no existe: lo de hoy');
    // Con un corte que no empieza el mes, ese mes se queda con la hoja (el Taller decide por mes)
    assert.equal(A.fuenteDelMes(2027, 1, { ...ENV, TALLER_AGENDA_DESDE: '2027-01-31' }, hoy), 'vacio');
    assert.equal(A.fuenteDelMes(2027, 2, { ...ENV, TALLER_AGENDA_DESDE: '2027-01-31' }, hoy), 'operacion');
});

test('ventana: la puerta solo se usa del mes del corte a hoy + 3 meses operativos (hora de México)', () => {
    const dic = new Date('2026-12-04T18:00:00Z');
    assert.deepEqual(A.ventanaAgenda(ENV, dic), { desde: '2027-01-03', hasta: '2027-02-28' });
    assert.deepEqual([1, 2, 3, 4, 5].map((m) => A.fuenteDelMes(2027, m, ENV, dic)), ['operacion', 'operacion', 'operacion', 'fuera', 'fuera']);
    assert.equal(A.fuenteDelMes(2030, 1, ENV, dic), 'fuera');
    const ene = new Date('2027-01-15T18:00:00Z');
    assert.deepEqual([1, 2, 3, 4, 5].map((m) => A.fuenteDelMes(2027, m, ENV, ene)), ['operacion', 'operacion', 'operacion', 'operacion', 'fuera'], '4 meses en enero');
    assert.deepEqual([1, 2, 3].map((m) => A.fuenteDelMes(2027, m, { ...ENV, TALLER_AGENDA_MESES_ADELANTE: '1' }, ene)), ['operacion', 'operacion', 'fuera']);
    // A fin de año: del corte a marzo de 2028, 15 meses
    const fin = new Date('2027-12-15T18:00:00Z');
    let dentro = 0;
    for (let anio = 2026; anio <= 2028; anio++) for (let m = 1; m <= 12; m++) if (A.fuenteDelMes(anio, m, ENV, fin) === 'operacion') dentro++;
    assert.equal(dentro, 15);
    // El cambio de día es el de México: el sábado 2-ene a las 23:00 todavía es DICIEMBRE operativo
    assert.equal(A.fuenteDelMes(2027, 4, ENV, new Date('2027-01-03T05:00:00Z')), 'fuera');
    assert.equal(A.fuenteDelMes(2027, 4, ENV, new Date('2027-01-03T07:00:00Z')), 'operacion');
    // 100 meses distintos de años lejanos (las rutas públicas aceptan 2000-2100): ninguno es de la puerta
    let pedidos = 0;
    for (let i = 0; i < 100; i++) if (A.fuenteDelMes(2030 + Math.floor(i / 12), (i % 12) + 1, ENV, dic) === 'operacion') pedidos++;
    assert.equal(pedidos, 0);
});

/* ───────────── colores canónicos (Anexo A) ───────────── */

test('colores canónicos: cada color de hora da su equipo con getEquipoFromColor (la misma función de la hoja)', () => {
    const ANEXO_A = {
        'EQUIPO I': '#CFE2F3', 'EQUIPO II': '#D9EAD3', 'EQUIPO III': '#CCCCCC', 'EQUIPO IV': '#F6B26B', 'EQUIPO V': '#8E7CC3',
        MANUFACTURA: '#FFE599', HERRERIA: '#EA9999', PINTURA: '#FFFFFF', ALMACEN: '#B7B7B7'
    };
    assert.deepEqual(Object.keys(S.COLOR_HORA).sort(), Object.keys(ANEXO_A).sort());
    for (const [equipo, hex] of Object.entries(ANEXO_A)) {
        assert.deepEqual({ ...S.COLOR_HORA[equipo] }, S.rgbDeHex(hex), equipo);
        assert.equal(hoja.getEquipoFromColor(uno(S.COLOR_HORA[equipo])), equipo, equipo);
    }
    assert.deepEqual({ ...S.COLORES.falla }, S.rgbDeHex('#CC0000'));
    assert.equal(hoja.getEquipoFromColor(uno(S.COLORES.falla)), 'FALLA');
    assert.deepEqual({ ...S.COLORES.tipo.MANTENIMIENTO }, S.rgbDeHex('#FFF2CC'));
    assert.deepEqual({ ...S.COLORES.tipo.GARANTIA }, S.rgbDeHex('#F4CCCC'));
    assert.deepEqual({ ...S.COLORES.tipo.NUEVO }, S.rgbDeHex('#FFFFFF'));
    assert.deepEqual({ ...S.COLORES.tipo.OTRO }, S.rgbDeHex('#D9D9D9'));
    assert.deepEqual({ ...S.COLORES.asueto }, S.rgbDeHex('#FFFF00'));
    assert.equal(S.equipoCanonico('Equipo  iv'), 'EQUIPO IV');
    assert.equal(S.equipoCanonico('EQUIPO 2'), 'EQUIPO II');
    assert.equal(S.equipoCanonico('HERRERÍA'), 'HERRERIA');
    assert.equal(S.equipoCanonico('FALTAS'), null);
    assert.equal(S.rgbDeHex('rojo'), null);
});

/* ───────────── la traducción: mismas respuestas que la hoja ───────────── */

test('mismas respuestas: mesComoHoja da lo mismo que la hoja escrita a mano (semanas, días, citas y colores)', async () => {
    const deHoja = (await leerDeLaHoja()).mes;
    const deAgenda = S.mesComoHoja(muestra(), 'FEBRERO');
    assert.equal(deHoja.data.sinLibro, undefined, 'la hoja de mentira sí se leyó');
    assert.deepEqual(semanasDe(deAgenda), semanasDe(deHoja));
    assert.deepEqual(enOrden(deAgenda.data.proyectos), enOrden(deHoja.data.proyectos));
    // La misma forma: las mismas llaves en la respuesta, en cada día y en cada cita; solo se suman anio y fuente al mes
    assert.deepEqual(Object.keys(deAgenda).sort(), Object.keys(deHoja).sort());
    assert.deepEqual(Object.keys(deAgenda.data).sort(), [...Object.keys(deHoja.data), 'anio', 'fuente'].sort());
    assert.equal(deAgenda.data.mes, 'FEBRERO');
    assert.equal(deAgenda.data.anio, 2027);
    assert.equal(deAgenda.data.fuente, 'operacion');
    assert.equal(deAgenda.ultimaActualizacion, '2027-01-29T15:15:02.123Z');
    for (const d of deAgenda.data.semanas.flatMap((s) => s.dias)) assert.deepEqual(Object.keys(d).sort(), ['nombre', 'numero', 'proyectos']);
    const llaves = Object.keys(deHoja.data.proyectos[0]).sort();
    for (const p of deAgenda.data.proyectos) assert.deepEqual(Object.keys(p).sort(), llaves, p.nombre);
    // Nada de id, pedido ni obra en las citas
    assert.ok(!deAgenda.data.proyectos.some((p) => 'id' in p || 'pedidoId' in p || 'obra' in p));
});

test('semanas: siempre 7 días de domingo a sábado; la primera de FEBRERO empieza con 31 y es de enero', () => {
    const r = S.mesComoHoja(muestra(), 'FEBRERO');
    assert.equal(r.data.semanas.length, 4);
    for (const s of r.data.semanas) assert.deepEqual(s.dias.map((d) => d.nombre), ['DOMINGO', 'LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO']);
    assert.deepEqual(r.data.semanas[0].dias.map((d) => d.numero), [31, 1, 2, 3, 4, 5, 6]);
    const cumple = r.data.semanas[0].dias[0].proyectos[0];
    assert.deepEqual([cumple.fecha, cumple.mesIndex, cumple.anio, cumple.dia, cumple.nombreDia], ['2027-01-31', 0, 2027, 31, 'DOMINGO']);
    // data.proyectos: la misma lista de las semanas, plana y en el mismo orden (y los mismos objetos)
    const planas = r.data.semanas.flatMap((s) => s.dias.flatMap((d) => d.proyectos));
    assert.equal(r.data.proyectos.length, planas.length);
    r.data.proyectos.forEach((p, i) => assert.equal(p, planas[i]));
    // Los días que la puerta manda vacíos salen vacíos (siempre los 7)
    assert.deepEqual(r.data.semanas[0].dias[4].proyectos, []);
});

test('orden del día: primero los días especiales; luego por hora (sin hora al final) y en empate por número', () => {
    const dias = porDia(S.mesComoHoja(muestra(), 'FEBRERO'));
    const nombres = (f) => dias[f].map((p) => [p.nombre, p.cliente].filter(Boolean).join(' / '));
    assert.deepEqual(nombres('2027-02-01'), ['ASUETO · DÍA DE LA CONSTITUCIÓN', 'CLIENTE 2', 'CLIENTE 1 / MTO / RETIRO', 'CLIENTE 3 / MTO']);
    assert.deepEqual(nombres('2027-02-03'), ['CLIENTE 7 / GTIA / CIMENTACIÓN', 'CLIENTE 5', 'CLIENTE 6 / MTO'], '205 y 206 empatan a las 11:30');
    assert.deepEqual(nombres('2027-02-10'), ['ACTIVIDAD 1', 'CLIENTE 9 / MTO / REINSTALACIÓN']);
    assert.deepEqual(nombres('2027-02-23'), ['CLIENTE 13', 'CLIENTE 14 / MTO'], 'ABIERTO es todo el día: empieza a las 0:00');
    // Si llegan revueltas, salen igual
    const m = muestra();
    m.visitas.reverse();
    m.visitas.forEach((v) => { if (v.numero === 206) delete v.numero; }); // sin número: sale del id «AGENDA:206»
    assert.deepEqual(porDia(S.mesComoHoja(m, 'FEBRERO'))['2027-02-03'].map((p) => p.nombre), ['CLIENTE 7', 'CLIENTE 5', 'CLIENTE 6']);
});

test('ASUETO y VACACIONES: su nombre siempre empieza con «ASUETO» y la TV los marca como día libre', async () => {
    const r = S.mesComoHoja(muestra(), 'FEBRERO');
    const asuetos = r.data.proyectos.filter(esAsueto);
    assert.deepEqual(asuetos.map((p) => [p.fecha, p.nombre]), [
        ['2027-02-01', 'ASUETO · DÍA DE LA CONSTITUCIÓN'],
        ['2027-02-15', 'ASUETO · VACACIONES'],
        ['2027-02-16', 'ASUETO · VACACIONES'],
        ['2027-02-26', 'ASUETO']
    ]);
    for (const p of asuetos) {
        assert.ok(p.nombre.startsWith('ASUETO'), p.nombre);
        assert.deepEqual([p.cliente, p.hora, p.equipoHora, p.colorHora, p.nota, p.notaResuelta, p.tipoProyecto], [null, null, null, null, null, false, 'NORMAL']);
        assert.deepEqual(p.color, { red: 255, green: 255, blue: 0 });
    }
    // La hoja de hoy los marca igual
    const deHoja = (await leerDeLaHoja()).mes;
    assert.deepEqual(deHoja.data.proyectos.filter(esAsueto).map((p) => p.fecha).sort(), asuetos.map((p) => p.fecha));
    // Lo que se teclee: «ASUETO» se respeta, lo demás se antepone; nunca se cuela un asueto que no lo es
    assert.equal(S.nombreDeEspecial({ tipo: 'ASUETO', texto: 'ASUETO DE PRUEBA' }), 'ASUETO DE PRUEBA');
    assert.equal(S.nombreDeEspecial({ tipo: 'ASUETO', texto: '' }), 'ASUETO');
    assert.equal(S.nombreDeEspecial({ tipo: 'VACACIONES', texto: null }), 'ASUETO · VACACIONES');
    assert.equal(S.nombreDeEspecial({ tipo: 'NOTA', texto: 'CUMPLEAÑOS PERSONA 3' }), 'CUMPLEAÑOS PERSONA 3');
    assert.ok(!r.data.proyectos.filter((p) => !esAsueto(p)).some((p) => /ASUETO/.test(p.nombre)));
});

test('días especiales: un proyecto en cada uno de sus días dentro de las semanas, con su color', () => {
    const dias = porDia(S.mesComoHoja(muestra(), 'FEBRERO'));
    assert.deepEqual(dias['2027-01-31'][0].color, { red: 255, green: 255, blue: 255 }, 'NOTA en blanco');
    assert.deepEqual(dias['2027-02-10'][0].color, { red: 217, green: 234, blue: 211 }, 'ACTIVIDAD con el color de la hora de su equipo');
    assert.deepEqual(dias['2027-02-24'][0].color, { red: 217, green: 217, blue: 217 }, 'ACTIVIDAD sin equipo en gris');
    // La NOTA del 27-feb al 2-mar solo sale el sábado 27 (lo demás no es de FEBRERO)
    const nota = S.mesComoHoja(muestra(), 'FEBRERO').data.proyectos.filter((p) => p.nombre === 'NOTA 1');
    assert.deepEqual(nota.map((p) => p.fecha), ['2027-02-27']);
    // Un ANUNCIO que llegara entre los días especiales no entra al calendario
    const m = muestra();
    m.dias.push({ id: 'd_prueba_20', tipo: 'ANUNCIO', desde: '2027-02-04', hasta: '2027-02-04', texto: 'ANUNCIO 9', equipo: null, bloquea: false });
    assert.deepEqual(porDia(S.mesComoHoja(m, 'FEBRERO'))['vacio-4'], []);
});

test('nota: solo el motivo de la falla; «resuelta» sale de la agenda (en la hoja venía de los comentarios)', async () => {
    const deHoja = (await leerDeLaHoja()).mes;
    const deAgenda = S.mesComoHoja(muestra(), 'FEBRERO');
    const notas = (r) => r.data.proyectos.filter((p) => p.nota).map((p) => [p.fecha, p.nombre, p.nota]).sort();
    assert.deepEqual(notas(deAgenda), notas(deHoja));
    assert.deepEqual(notas(deAgenda), [['2027-02-02', 'CLIENTE 4', 'MOTIVO 1'], ['2027-02-09', 'CLIENTE 8', 'MOTIVO 2']]);
    const ocho = deAgenda.data.proyectos.find((p) => p.nombre === 'CLIENTE 8');
    assert.deepEqual([ocho.equipoHora, ocho.colorHora, ocho.notaResuelta], ['FALLA', { red: 204, green: 0, blue: 0 }, true]);
    assert.equal(deAgenda.data.proyectos.find((p) => p.nombre === 'CLIENTE 4').notaResuelta, false);
    assert.ok(deAgenda.data.proyectos.filter((p) => p.equipoHora !== 'FALLA').every((p) => p.nota === null && p.notaResuelta === false));
});

test('sin equipo (D18): «PINTURA» en blanco por omisión; con TALLER_AGENDA_SIN_EQUIPO=null, en null', () => {
    const buscar = (r, n) => r.data.proyectos.find((p) => p.nombre === n);
    const conPintura = S.mesComoHoja(muestra(), 'FEBRERO');
    for (const n of ['CLIENTE 3', 'CLIENTE 11']) assert.deepEqual([buscar(conPintura, n).equipoHora, buscar(conPintura, n).colorHora], ['PINTURA', { red: 255, green: 255, blue: 255 }], n);
    const sinPintura = S.mesComoHoja(muestra(), 'FEBRERO', { sinEquipo: A.sinEquipoAgenda({ TALLER_AGENDA_SIN_EQUIPO: 'null' }) });
    for (const n of ['CLIENTE 3', 'CLIENTE 11']) assert.deepEqual([buscar(sinPintura, n).equipoHora, buscar(sinPintura, n).colorHora], [null, null], n);
    assert.equal(buscar(sinPintura, 'CLIENTE 12').equipoHora, 'PINTURA', 'la que sí es de PINTURA sigue siéndolo');
    assert.equal(buscar(sinPintura, 'CLIENTE 4').equipoHora, 'FALLA');
    // POR_AGENDAR sale sin hora (null, como una celda de hora vacía)
    assert.equal(buscar(conPintura, 'CLIENTE 3').hora, null);
});

test('vocabulario: conVocabulario(mesComoHoja(...)) da los mismos tipoCita, esRetiro y esCimentacion que la hoja', async () => {
    const deHoja = (await leerDeLaHoja()).mes;
    const deAgenda = S.mesComoHoja(muestra(), 'FEBRERO');
    const vocabulario = (r) => Object.fromEntries(conVocabulario(r).data.proyectos.map((p) => [
        `${p.fecha}|${p.nombre}|${p.cliente}`, { tipoCita: p.tipoCita, esRetiro: p.esRetiro, esCimentacion: p.esCimentacion }
    ]));
    for (const unico of [undefined, '1']) {
        if (unico) process.env.CALENDARIO_VOCABULARIO_UNICO = unico; else delete process.env.CALENDARIO_VOCABULARIO_UNICO;
        const v = vocabulario(deAgenda);
        assert.deepEqual(v, vocabulario(deHoja), `bandera ${unico ? 'encendida' : 'apagada'}`);
        assert.deepEqual(v['2027-02-01|CLIENTE 1|MTO / RETIRO'], { tipoCita: 'RETIRO', esRetiro: true, esCimentacion: false });
        assert.equal(v['2027-02-03|CLIENTE 7|GTIA / CIMENTACIÓN'].esCimentacion, true);
    }
});

test('equipos: la misma tabla que la hoja (tipoEquipo con getEquipoFromColor); sin FALTAS ni filas vacías', async () => {
    const deHoja = (await leerDeLaHoja()).equipos;
    const deAgenda = S.equiposComoHoja(muestra());
    assert.equal(deHoja.data.equipos.length > 0, true, 'la hoja de mentira trae su tabla');
    assert.deepEqual(deAgenda.data.equipos, deHoja.data.equipos);
    assert.equal(deAgenda.data.total, deHoja.data.total);
    assert.deepEqual(deAgenda, { success: true, data: { equipos: deAgenda.data.equipos, total: 8, filaEncontrada: null } });
    assert.deepEqual(deAgenda.data.equipos.map((e) => [e.nombre, e.responsable, e.tipoEquipo]), [
        ['EQUIPO 1', 'ENCARGADO A', 'EQUIPO I'], ['EQUIPO 2', 'ENCARGADO B', null], ['EQUIPO 3', 'PERSONA 4', 'EQUIPO III'],
        ['EQUIPO 4', 'ENCARGADO D', 'EQUIPO IV'], ['MANUFACTURA', 'ENCARGADO E', 'MANUFACTURA'], ['HERRERÍA', 'ENCARGADO F', 'HERRERIA'],
        ['PINTURA', 'PERSONA 8', null], ['ALMACÉN', 'ENCARGADO G', 'ALMACEN']
    ]);
    assert.deepEqual(deAgenda.data.equipos[3].integrantes, ['ENCARGADO D', 'PERSONA 6'], 'sin repetidos');
    // En su orden aunque lleguen revueltas
    const m = muestra();
    m.equipos.filas.reverse();
    assert.deepEqual(S.equiposComoHoja(m), deAgenda);
});

test('equipos: una tabla vacía de la puerta da la respuesta de hoy cuando no se halla la tabla, con su aviso (no lanza)', async () => {
    process.env.TALLER_CALENDARIO_POR_ANIO = '2027=libro-calendario-2027-prueba';
    hoja._ponerSheetsParaPrueba(hojaDeMentira({ equipos: [] }));
    const deHoja = await hoja.obtenerDistribucionEquipos('FEBRERO', 2027);
    const vacia = { ...muestra(), equipos: { mes: '2027-02', de: 'DICIEMBRE (hoja, respaldo)', heredada: true, respaldo: true, filas: [], aviso: 'sin tabla de equipos' } };
    assert.deepEqual(S.equiposComoHoja(vacia), deHoja);
    assert.deepEqual(deHoja, { success: true, data: { equipos: [], total: 0 }, warning: S.AVISO_SIN_TABLA });
    const { equipos: _sinTabla, ...sinEquipos } = muestra();
    assert.deepEqual(S.equiposComoHoja(sinEquipos), deHoja);
});

test('anuncios: los mismos que la hoja (10 como máximo); sin anuncios, la forma de hoy', async () => {
    const deHoja = (await leerDeLaHoja()).anuncios;
    const deAgenda = S.anunciosComoHoja(muestra());
    assert.deepEqual(deAgenda.data.anuncios, deHoja.data.anuncios);
    assert.equal(deAgenda.data.total, deHoja.data.total);
    assert.deepEqual(Object.keys(deAgenda.data).sort(), Object.keys(deHoja.data).sort());
    assert.deepEqual(deAgenda.data.anuncios[2], { numero: 3, textoAnuncio: 'CUMPLEAÑOS PERSONA 4', proyecto: '', equipo: '', categoria: '' });
    // Sin anuncios: igual que la hoja cuando no trae nada
    process.env.TALLER_CALENDARIO_POR_ANIO = '2027=libro-calendario-2027-prueba';
    hoja._ponerSheetsParaPrueba(hojaDeMentira({ anuncios: [] }));
    const vaciaHoja = await hoja.leerAnunciosCalendario('FEBRERO', 2027);
    assert.deepEqual(S.anunciosComoHoja({ ...muestra(), anuncios: [] }), vaciaHoja);
    assert.deepEqual(vaciaHoja, { success: true, data: { anuncios: [], total: 0 } });
    // 12 anuncios → 10
    const muchos = { anuncios: Array.from({ length: 12 }, (_, i) => ({ texto: `ANUNCIO ${i + 1}` })) };
    assert.deepEqual(S.anunciosComoHoja(muchos).data.anuncios.map((a) => a.numero), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

/* ───────────── la llamada a la puerta y «error ≠ vacío» ───────────── */

test('la llamada: GET …/api/sistemas/v1/agenda/mes con la llave del Taller, origen «planta» y tope de 4 s', async () => {
    const puerta = puertaDeMentira();
    const datos = await S.leerMesDeOperacion(2027, 2, { env: ENV, fetchFn: puerta, ahora: reloj() });
    assert.equal(puerta.llamadas.length, 1);
    const { url, init } = puerta.llamadas[0];
    assert.equal(url, 'https://operacion.ejemplo.invalid/api/sistemas/v1/agenda/mes?anio=2027&mes=2');
    assert.equal(init.headers.Authorization, `Bearer ${LLAVE}`);
    assert.equal(init.headers['X-3G-Origen'], 'planta');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(datos, muestra());
});

test('caché: una llamada por (año, mes) por minuto; dos pantallas a la vez hacen una sola', async () => {
    const puerta = puertaDeMentira();
    const r = reloj();
    const opciones = { env: ENV, fetchFn: puerta, ahora: r };
    await Promise.all([S.leerMesDeOperacion(2027, 2, opciones), S.leerMesDeOperacion(2027, 2, opciones)]);
    for (let i = 0; i < 100; i++) await S.leerMesDeOperacion(2027, 2, opciones);
    assert.equal(puerta.llamadas.length, 1);
    r.t += 59 * 1000;
    await S.leerMesDeOperacion(2027, 2, opciones);
    assert.equal(puerta.llamadas.length, 1);
    r.t += 2 * 1000;
    await S.leerMesDeOperacion(2027, 2, opciones);
    assert.equal(puerta.llamadas.length, 2, 'pasado el minuto se vuelve a leer');
    await S.leerMesDeOperacion(2027, 3, opciones);
    assert.equal(puerta.llamadas.length, 3, 'otro mes es otra llamada');
});

test('error ≠ vacío: la puerta falla → lanza; con respaldo de hace menos de 10 min → el respaldo; vencido → lanza', async () => {
    const r = reloj();
    let falla = false;
    const puerta = puertaDeMentira((url) => { if (falla) throw new TypeError('fetch failed'); return conLaMuestra(url); });
    const opciones = { env: ENV, fetchFn: puerta, ahora: r };
    const ERROR = { message: 'Error al leer calendario del mes FEBRERO: Operación no respondió (agenda)' };

    // Sin respaldo: lanza, nunca un mes vacío
    falla = true;
    await assert.rejects(() => S.mesDeOperacionOError('FEBRERO', 2027, opciones), ERROR);
    // Una lectura buena…
    falla = false;
    r.t += 20 * 1000;
    assert.deepEqual(await S.mesDeOperacionOError('FEBRERO', 2027, opciones), muestra());
    // …y Operación se cae: a los 5 min sale el respaldo, con un WARN
    falla = true;
    r.t += 5 * MIN;
    avisos.length = 0;
    assert.deepEqual(await S.mesDeOperacionOError('FEBRERO', 2027, opciones), muestra());
    assert.ok(avisos.some((a) => /FEBRERO 2027.*última lectura buena/.test(a)), 'avisa que usó el respaldo');
    // A los 11 min ya venció: lanza
    r.t += 6 * MIN;
    await assert.rejects(() => S.mesDeOperacionOError('FEBRERO', 2027, opciones), ERROR);
    // Con TALLER_AGENDA_RESPALDO_MS=0 no hay respaldo
    S._olvidarAgendaOperacion();
    falla = false;
    await S.mesDeOperacionOError('FEBRERO', 2027, opciones);
    falla = true;
    r.t += 2 * MIN;
    await assert.rejects(() => S.mesDeOperacionOError('FEBRERO', 2027, { ...opciones, env: { ...ENV, TALLER_AGENDA_RESPALDO_MS: '0' } }), ERROR);
});

test('error ≠ vacío: un 409 (el mes es de la hoja) y un corte distinto lanzan, aun con respaldo', async () => {
    const r = reloj();
    let modo = 'bien';
    const puerta = puertaDeMentira((url) => {
        if (modo === '409') return respuesta(409, { error: 'Ese mes vive en la hoja CALENDARIO 026', corte: '2027-01-03' });
        if (modo === 'corte') return respuesta(200, { ...muestra(), corte: '2027-01-31' });
        return conLaMuestra(url);
    });
    const opciones = { env: ENV, fetchFn: puerta, ahora: r };
    await S.mesDeOperacionOError('FEBRERO', 2027, opciones);
    for (const m of ['409', 'corte']) {
        modo = m;
        r.t += 2 * MIN;
        const error = await S.mesDeOperacionOError('FEBRERO', 2027, opciones).then(() => null, (e) => e);
        assert.ok(error, `${m}: lanza`);
        assert.match(error.message, /Operación no respondió \(agenda\)/);
        assert.equal(error.cause.codigo, m === '409' ? 'mes-de-la-hoja' : 'corte-distinto');
    }
    // Sin respaldo, igual
    S._olvidarAgendaOperacion();
    modo = '409';
    await assert.rejects(() => S.mesDeOperacionOError('ENERO', 2027, opciones), /Error al leer calendario del mes ENERO/);
});

test('error ≠ vacío: 429, 500, JSON roto, otro mes o semanas incompletas → lanza; sin URL ni llave no se llama a nadie', async () => {
    const casos = {
        429: () => respuesta(429, { error: 'demasiadas' }),
        500: () => respuesta(500, { error: 'falló' }),
        json: () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('no es JSON'); } }),
        otroMes: () => respuesta(200, { ...muestra(), mes: 3 }),
        semanas: () => respuesta(200, { ...muestra(), semanas: [{ dias: ['2027-01-31'] }] }),
        sinSemanas: () => respuesta(200, { ...muestra(), semanas: [] }),
        version: () => respuesta(200, { ...muestra(), version: 2 }),
        sinVisitas: () => respuesta(200, { ...muestra(), visitas: null })
    };
    for (const [nombre, responder] of Object.entries(casos)) {
        S._olvidarAgendaOperacion();
        const puerta = puertaDeMentira(responder);
        const e = await S.mesDeOperacionOError('FEBRERO', 2027, { env: ENV, fetchFn: puerta, ahora: reloj() }).then(() => null, (x) => x);
        assert.ok(e, `${nombre}: lanza`);
        assert.equal(puerta.llamadas.length, 1, nombre);
        assert.ok(!String(e.cause?.message).includes(LLAVE) && !String(e.cause?.message).includes('ejemplo.invalid'), `${nombre}: sin llave ni dirección`);
    }
    const puerta = puertaDeMentira();
    for (const env of [{ ...ENV, OPERACION_URL: '' }, { ...ENV, LLAVE_HACIA_OPERACION: ' ' }]) {
        S._olvidarAgendaOperacion();
        await assert.rejects(() => S.mesDeOperacionOError('FEBRERO', 2027, { env, fetchFn: puerta, ahora: reloj() }), /Operación no respondió/);
    }
    assert.equal(puerta.llamadas.length, 0);
    await assert.rejects(() => S.mesDeOperacionOError('NO-ES-MES', 2027, { env: ENV, fetchFn: puerta }), /Error al leer calendario/);
    assert.equal(puerta.llamadas.length, 0);
});

test('una llamada que falló se repite a lo más cada 15 s (cuida la cuota de la puerta)', async () => {
    const r = reloj();
    const puerta = puertaDeMentira(() => respuesta(503, {}));
    const opciones = { env: ENV, fetchFn: puerta, ahora: r };
    for (let i = 0; i < 20; i++) await assert.rejects(() => S.leerMesDeOperacion(2027, 2, opciones));
    assert.equal(puerta.llamadas.length, 1);
    r.t += S.FALLA_CACHE_MS + 1;
    await assert.rejects(() => S.leerMesDeOperacion(2027, 2, opciones));
    assert.equal(puerta.llamadas.length, 2);
});

/* ───────────── apagada, ensayo y /salud ───────────── */

test('apagada: nadie llama a Operación, la hoja se lee como en el PR #28 y no hay pieza de /salud', async () => {
    const espia = puertaDeMentira();
    globalThis.fetch = espia;
    // El calendario de siempre: 2026 de la hoja y 2027 vacío (sin libro)
    hoja._ponerSheetsParaPrueba(hojaDeMentira({ calendario: filasDelCalendario(muestra().semanas) }));
    const ene = await hoja.leerCalendarioMes('ENERO', 2027);
    assert.equal(ene.data.sinLibro, true);
    assert.deepEqual(ene.data.proyectos, []);
    assert.equal((await hoja.leerCalendarioMes('DICIEMBRE', 2026)).data.sinLibro, undefined);
    assert.deepEqual((await hoja.obtenerDistribucionEquipos('ENERO', 2027)).data, { equipos: [], total: 0 });
    // Ningún mes es de la agenda, ni la ventana, ni el ensayo, ni /salud
    for (let m = 1; m <= 12; m++) for (const anio of [2026, 2027, 2028]) assert.ok(['hoja', 'vacio'].includes(A.fuenteDelMes(anio, m, process.env, new Date('2027-01-15T18:00:00Z'))));
    assert.equal(await S.ensayarMes(2027, 1, { ahora: new Date('2027-01-15T18:00:00Z') }), null);
    assert.equal(S.piezaAgendaOperacion(), null);
    assert.equal(espia.llamadas.length, 0, 'el fetch espía nunca se llamó');
});

test('ensayo: lee y registra una vez cada 10 min por mes de la ventana; nunca lanza ni cambia nada', async () => {
    const env = { ...ENV, TALLER_AGENDA_OPERACION: 'ensayo' };
    const r = reloj();
    const puerta = puertaDeMentira();
    const resumen = await S.ensayarMes(2027, 2, { env, fetchFn: puerta, ahora: r });
    assert.deepEqual(resumen, { anio: 2027, mes: 2, visitas: 14, dias: 7, equipos: 8, citas: 22 });
    assert.equal(puerta.llamadas.length, 1);
    r.t += 5 * MIN;
    assert.equal(await S.ensayarMes(2027, 2, { env, fetchFn: puerta, ahora: r }), null, 'antes de 10 min no repite');
    assert.equal(puerta.llamadas.length, 1);
    // Fuera de la ventana (o antes del corte): ni una llamada
    for (const [anio, mes] of [[2027, 6], [2030, 1], [2026, 12], [2026, 11]]) assert.equal(await S.ensayarMes(anio, mes, { env, fetchFn: puerta, ahora: r }), null);
    assert.equal(puerta.llamadas.length, 1);
    // Encendida o apagada, el ensayo no hace nada
    assert.equal(await S.ensayarMes(2027, 3, { env: ENV, fetchFn: puerta, ahora: r }), null);
    assert.equal(await S.ensayarMes(2027, 3, { env: {}, fetchFn: puerta, ahora: r }), null);
    assert.equal(puerta.llamadas.length, 1);
    // Si la puerta falla, no lanza
    const rota = puertaDeMentira(() => { throw new TypeError('fetch failed'); });
    assert.equal(await S.ensayarMes(2027, 3, { env, fetchFn: rota, ahora: r }), null);
    assert.equal(rota.llamadas.length, 1);
    assert.equal(S.piezaAgendaOperacion({ env, ahora: r }).estado, 'mal');
});

test('/salud: la pieza agenda-operacion dice ok, aviso o mal, sin valores de variables', async () => {
    const r = reloj();
    assert.equal(S.piezaAgendaOperacion({ env: {}, ahora: r }), null, 'apagada: sin pieza');
    assert.equal(S.piezaAgendaOperacion({ env: { TALLER_AGENDA_OPERACION: '1' }, ahora: r }).estado, 'mal', 'sin URL ni llave');
    assert.deepEqual(S.piezaAgendaOperacion({ env: ENV, ahora: r }), { id: 'agenda-operacion', nombre: 'Agenda de instalaciones (Operación)', estado: 'ok', mensaje: 'Todavía no se ha leído ningún mes' });
    await S.leerMesDeOperacion(2027, 2, { env: ENV, fetchFn: puertaDeMentira(), ahora: r });
    assert.deepEqual(S.piezaAgendaOperacion({ env: ENV, ahora: r }), {
        id: 'agenda-operacion', nombre: 'Agenda de instalaciones (Operación)', estado: 'ok', mensaje: 'FEBRERO 2027 leído a las 10:00 (14 visitas)'
    });
    assert.equal(S.piezaAgendaOperacion({ env: { ...ENV, TALLER_AGENDA_OPERACION: 'ensayo' }, ahora: r }).estado, 'aviso', 'en ensayo');
    // Un 429 reciente: mal
    r.t += 2 * MIN;
    await assert.rejects(() => S.leerMesDeOperacion(2027, 2, { env: ENV, fetchFn: puertaDeMentira(() => respuesta(429, {})), ahora: r }));
    const mal = S.piezaAgendaOperacion({ env: ENV, ahora: r });
    assert.equal(mal.estado, 'mal');
    assert.match(mal.mensaje, /429/);
    // Pasados 10 min sin otra lectura, ya no cuenta como reciente
    r.t += 11 * MIN;
    assert.equal(S.piezaAgendaOperacion({ env: ENV, ahora: r }).estado, 'ok');
    // La puerta respondió con la tabla de respaldo: aviso
    r.t += 2 * MIN;
    const conRespaldo = (url) => respuesta(200, { ...conLaMuestraCuerpo(url), equipos: { mes: '2027-02', de: 'DICIEMBRE (hoja, respaldo)', heredada: true, respaldo: true, filas: muestra().equipos.filas } });
    await S.leerMesDeOperacion(2027, 2, { env: ENV, fetchFn: puertaDeMentira(conRespaldo), ahora: r });
    const aviso = S.piezaAgendaOperacion({ env: ENV, ahora: r });
    assert.equal(aviso.estado, 'aviso');
    assert.match(aviso.mensaje, /respaldo/);
    // Un corte distinto: mal (la lectura falló) y lo dice sin el valor
    r.t += 2 * MIN;
    await assert.rejects(() => S.leerMesDeOperacion(2027, 2, { env: ENV, fetchFn: puertaDeMentira(() => respuesta(200, { ...muestra(), corte: '2027-01-31' })), ahora: r }));
    const corte = S.piezaAgendaOperacion({ env: ENV, ahora: r });
    assert.equal(corte.estado, 'mal');
    assert.match(corte.mensaje, /TALLER_AGENDA_DESDE/);
    for (const p of [mal, aviso, corte]) assert.ok(!JSON.stringify(p).includes(LLAVE) && !JSON.stringify(p).includes('ejemplo.invalid') && !JSON.stringify(p).includes('2027-01-31'));
});

/* ───────────── la muestra: la forma del contrato y nada real (repo público) ───────────── */

test('la muestra tiene la forma del contrato de la puerta (§6.2), sin campos de más', () => {
    const m = muestra();
    assert.deepEqual(Object.keys(m), ['sistema', 'version', 'generado', 'corte', 'anio', 'mes', 'pestana', 'desde', 'hasta', 'cubreDesde', 'semanas', 'visitas', 'dias', 'anuncios', 'equipos']);
    const VISITA = ['id', 'numero', 'estado', 'fecha', 'hora', 'inicioMin', 'finMin', 'tipo', 'etiquetas', 'texto', 'equipo', 'equipoReal', 'responsable',
        'colorProyecto', 'colorHora', 'falla', 'obra', 'ciudad', 'grupo', 'fechaLimite', 'actualizado'];
    for (const v of m.visitas) {
        assert.deepEqual(Object.keys(v), VISITA, v.id);
        assert.deepEqual(Object.keys(v.obra), ['pedidoId', 'filaClave', 'obraId', 'libre'], v.id);
        assert.ok(['AGENDADA', 'POR_AGENDAR', 'FALLA'].includes(v.estado), v.id);
        assert.equal(v.id, `AGENDA:${v.numero}`);
        if (v.estado === 'FALLA') assert.equal(v.equipo, null, `${v.id}: una falla sale sin equipo (D7)`);
        if (v.estado === 'POR_AGENDAR') assert.equal(v.hora, '', v.id);
        if (v.falla) assert.deepEqual(Object.keys(v.falla), ['motivo', 'resuelta']);
    }
    for (const d of m.dias) assert.deepEqual(Object.keys(d), ['id', 'tipo', 'desde', 'hasta', 'texto', 'equipo', 'bloquea'], d.id);
    for (const a of m.anuncios) assert.deepEqual(Object.keys(a), ['id', 'desde', 'hasta', 'texto', 'proyecto', 'equipo', 'categoria'], a.id);
    assert.deepEqual(Object.keys(m.equipos), ['mes', 'de', 'heredada', 'filas']);
    for (const f of m.equipos.filas) assert.deepEqual(Object.keys(f), ['orden', 'equipo', 'etiqueta', 'area', 'responsable', 'integrantes', 'color', 'colorHora'], f.equipo);
    assert.equal(m.corte, A.AGENDA_DESDE_POR_OMISION);
});

test('repo público: las muestras de la agenda solo traen formas genéricas (lista BLANCA, nunca nombres reales)', () => {
    const archivos = readdirSync(path.join(DIR, 'fixtures')).filter((n) => /^agenda-.*\.json$/.test(n));
    assert.ok(archivos.length >= 1);
    const PERSONA = /^(ENCARGADO [A-Z]|PERSONA \d+)$/;
    const CLIENTE = /^CLIENTE \d+$/;
    const MARCAS = new Set(['MTO', 'GTIA', 'RETIRO', 'CIMENTACIÓN', 'REINSTALACIÓN', 'REVISIÓN', 'EXTENSIVO']);
    const GENERICO = /^(ANUNCIO \d+|CUMPLEAÑOS PERSONA \d+|ACTIVIDAD \d+|NOTA \d+|ASUETO|VACACIONES|DÍA DE LA CONSTITUCIÓN)$/;
    // Cualquier texto de la muestra tiene que ser una de estas formas (fechas, colores, horas, catálogos o genéricos)
    const FORMAS = [
        /^\d{4}-\d{2}(-\d{2})?$/, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[-+]\d{2}:\d{2}$/, /^#[0-9A-F]{6}$/,
        /^(\d{1,2}\.\d{2} - \d{1,2}\.\d{2} (AM|PM)|ABIERTO|RUTA)$/, /^AGENDA:\d+$/, /^d_prueba_\d+$/, /^(pedido|fila)-prueba-\d+$/,
        /^CIUDAD \d+$/, /^MOTIVO \d+$/, /^EQUIPO ([IV]+|\d)$/, PERSONA, GENERICO,
        /^(operacion|ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE|AGENDADA|POR_AGENDAR|FALLA|NUEVO|MANTENIMIENTO|GARANTIA|NOTA|ACTIVIDAD|ANUNCIO|INSTALACION|TALLER|FALTAS|MANUFACTURA|HERRERIA|HERRERÍA|PINTURA|ALMACEN|ALMACÉN|SABADO)$/,
        /^DICIEMBRE \(hoja, respaldo\)$/, /^sin tabla de equipos.*$/, /^$/
    ];
    const visitaValida = (t) => { const [c, ...resto] = String(t).split('/').map((x) => x.trim()); return CLIENTE.test(c) && resto.every((x) => MARCAS.has(x)); };
    for (const nombre of archivos) {
        const datos = JSON.parse(readFileSync(path.join(DIR, 'fixtures', nombre), 'utf8'));
        const malos = [];
        const recorrer = (v, ruta) => {
            if (typeof v === 'string') {
                const esVisita = /\.visitas\[\d+\]\.texto$/.test(ruta);
                const esProyecto = /\.anuncios\[\d+\]\.proyecto$/.test(ruta);
                const ok = esVisita ? visitaValida(v) : esProyecto ? v === '' || CLIENTE.test(v) : (FORMAS.some((f) => f.test(v)) || MARCAS.has(v));
                if (!ok) malos.push(`${ruta} = ${v}`);
            } else if (Array.isArray(v)) v.forEach((x, i) => recorrer(x, `${ruta}[${i}]`));
            else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) recorrer(x, `${ruta}.${k}`);
        };
        recorrer(datos, nombre);
        assert.deepEqual(malos, [], `${nombre}: textos que no son genéricos`);
        // Las reglas de §7.8-10, una por una
        for (const v of datos.visitas || []) {
            assert.ok(CLIENTE.test(String(v.texto).split('/')[0].trim()), `${nombre} ${v.id}: el texto empieza con «CLIENTE n»`);
            assert.ok(v.responsable === null || PERSONA.test(v.responsable), `${nombre} ${v.id}: responsable genérico`);
        }
        for (const f of datos.equipos?.filas || []) {
            assert.ok(f.responsable === null || PERSONA.test(f.responsable), `${nombre} ${f.equipo}: responsable genérico`);
            for (const i of f.integrantes || []) assert.ok(i === '' || PERSONA.test(i), `${nombre} ${f.equipo}: integrante genérico`);
        }
        for (const x of [...(datos.dias || []), ...(datos.anuncios || [])]) assert.ok(GENERICO.test(x.texto), `${nombre} ${x.id}: texto genérico`);
    }
});
