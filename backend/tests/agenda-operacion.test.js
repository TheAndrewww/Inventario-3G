/**
 * Agenda de instalaciones de Operación en el Taller (etapa T, 4-dic-2026): las variables, la ventana de meses, la
 * traducción a la forma de hoy (mismas respuestas que la hoja, con los colores canónicos) y «error ≠ vacío» (T1); el
 * enganche en googleSheets.service, la ventana desde la ruta pública, la foto silenciosa de la pasada de 5 min, /salud y
 * banderasPlanta (T2). Con TALLER_AGENDA_OPERACION vacía el fetch espía nunca se llama (§10.6-A.3).
 *
 * Sin base, sin Google y sin red: la puerta de Operación es un fetch de mentira, la hoja un cliente de Sheets de mentira
 * llenado a mano, como la habría escrito una persona, y `configuracion`, la cola de avisos y las obras viven en memoria.
 * El reloj se fija con mock.timers cuando la prueba depende de «hoy». La muestra (fixtures/agenda-*.json) es GENÉRICA
 * porque el repo es público: «CLIENTE n», «ENCARGADO A», «PERSONA n», «ANUNCIO n»; la última prueba lo exige.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

for (const m of ['log', 'info', 'debug']) console[m] = () => {};
const avisos = [];
console.warn = (...a) => { avisos.push(a.map(String).join(' ')); };
console.error = () => {};

process.env.DATABASE_URL = 'postgres://prueba:prueba@localhost:9/prueba_sin_base';
// Cualquier intento de hablar con Google de verdad falla en seco (JSON inválido), sin red.
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
const VARIABLES = ['TALLER_AGENDA_OPERACION', 'TALLER_AGENDA_DESDE', 'TALLER_AGENDA_SIN_EQUIPO', 'TALLER_AGENDA_RESPALDO_MS',
    'TALLER_AGENDA_MESES_ADELANTE', 'TALLER_AGENDA_RESUMEN', 'TALLER_CALENDARIO_POR_ANIO', 'OPERACION_URL', 'LLAVE_HACIA_OPERACION',
    'CALENDARIO_VOCABULARIO_UNICO', 'CALENDARIO_CACHE_MS', 'WHATSAPP_PUENTE_TOKEN', 'TALLER_PRODUCCION_POR_ANIO', 'SIN_HORA_ES_LIMITE',
    'HORARIO_AVISOS'];
for (const v of VARIABLES) delete process.env[v];

const A = await import('../src/utils/aniosTaller.js');
const S = await import('../src/services/agendaOperacion.service.js');
const hoja = await import('../src/services/googleSheets.service.js');
const { conVocabulario } = await import('../src/utils/vocabularioCalendario.js');
const { DESDE_POR_OMISION } = await import('../src/services/obrasOperacion.service.js');
const F = await import('../src/services/fechaInstalacion.service.js');
const { ProduccionProyecto, AvisoWhatsApp, Configuracion } = await import('../src/models/index.js');
const { sequelize } = await import('../src/config/database.js');
const { default: LlaveSistema } = await import('../src/models/LlaveSistema.js');
const { crearPuertas } = await import('../src/routes/sistemas/index.js');
const { default: calendarioRoutes } = await import('../src/routes/calendario.routes.js');
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');
const { servir } = await import('./_servidorPrueba.js');
const express = (await import('express')).default;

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
// Lo que las pruebas de la pasada y de /salud cambian por dobles en memoria (se regresa después de cada prueba)
const ORIGINALES = [
    [ProduccionProyecto, 'findAll'], [Configuracion, 'findOne'], [Configuracion, 'findOrCreate'], [AvisoWhatsApp, 'findOne'],
    [AvisoWhatsApp, 'create'], [sequelize, 'query'], [LlaveSistema, 'findOne'], [LlaveSistema, 'create']
].map(([objeto, nombre]) => [objeto, nombre, objeto[nombre]]);
afterEach(() => {
    globalThis.fetch = fetchOriginal;
    mock.timers.reset();
    for (const [objeto, nombre, original] of ORIGINALES) objeto[nombre] = original;
});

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
const filasDelCalendario = (semanas, datos = HOJA_FEBRERO) => {
    const filas = [];
    for (const { dias } of semanas) {
        filas.push({ values: dias.flatMap((f, i) => [celda(ENCABEZADO[i]), celda(String(Number(f.slice(8))))]) });
        const alto = Math.max(0, ...dias.map((f) => (datos[f] || []).length));
        for (let r = 0; r < alto; r++) {
            filas.push({
                values: dias.flatMap((f) => {
                    const c = (datos[f] || [])[r];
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

/*
 * Repo público (§7.8-10): lista BLANCA de lo que puede traer una muestra de la agenda. Cualquier texto tiene que ser una
 * forma genérica (fechas, colores, horas, catálogos, «CLIENTE n», «PERSONA n»…) y cualquier llave, una del contrato de la
 * puerta (§6.2 y §6.4): así ni un texto ni una llave con un nombre real pasan, en esta muestra o en una nueva.
 */
const PERSONA = /^(ENCARGADO [A-Z]|PERSONA \d+)$/;
const CLIENTE = /^CLIENTE \d+$/;
const MARCAS = new Set(['MTO', 'GTIA', 'RETIRO', 'CIMENTACIÓN', 'REINSTALACIÓN', 'REVISIÓN', 'EXTENSIVO']);
const GENERICO = /^(ANUNCIO \d+|CUMPLEAÑOS PERSONA \d+|ACTIVIDAD \d+|NOTA \d+|ASUETO|VACACIONES|DÍA DE LA CONSTITUCIÓN)$/;
const PESTANAS = 'ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE';
const FORMAS = [
    /^\d{4}-\d{2}(-\d{2})?$/, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[-+]\d{2}:\d{2}$/, /^#[0-9A-F]{6}$/,
    /^(\d{1,2}\.\d{2} - \d{1,2}\.\d{2} (AM|PM)|ABIERTO|RUTA)$/, /^AGENDA:\d+$/, /^d_prueba_\d+$/, /^(pedido|fila)-prueba-\d+$/,
    /^CIUDAD \d+$/, /^MOTIVO \d+$/, /^EQUIPO ([IV]+|\d)$/, PERSONA, GENERICO,
    new RegExp(`^(operacion|${PESTANAS}|AGENDADA|POR_AGENDAR|FALLA|NUEVO|MANTENIMIENTO|GARANTIA|NOTA|ACTIVIDAD|ANUNCIO|INSTALACION|TALLER|FALTAS|MANUFACTURA|HERRERIA|HERRERÍA|PINTURA|ALMACEN|ALMACÉN|SABADO)$`),
    // los dos avisos de §6.4, letra por letra (nada después: ahí no cabe un nombre)
    new RegExp(`^(${PESTANAS}) \\(hoja, respaldo\\)$`), /^sin tabla de equipos$/, new RegExp(`^sin tabla de equipos en la agenda: se usa la de (${PESTANAS}) de la hoja$`),
    /^$/
];
const LLAVES_DEL_CONTRATO = new Set([
    'sistema', 'version', 'generado', 'corte', 'anio', 'mes', 'pestana', 'desde', 'hasta', 'cubreDesde', 'semanas', 'visitas', 'dias', 'anuncios', 'equipos',
    'id', 'numero', 'estado', 'fecha', 'hora', 'inicioMin', 'finMin', 'tipo', 'etiquetas', 'texto', 'equipo', 'equipoReal', 'responsable',
    'colorProyecto', 'colorHora', 'falla', 'obra', 'ciudad', 'grupo', 'fechaLimite', 'actualizado', 'motivo', 'resuelta',
    'pedidoId', 'filaClave', 'obraId', 'libre', 'bloquea', 'proyecto', 'categoria',
    'de', 'heredada', 'respaldo', 'aviso', 'filas', 'orden', 'etiqueta', 'area', 'integrantes', 'color'
]);
const visitaValida = (t) => { const [c, ...resto] = String(t).split('/').map((x) => x.trim()); return CLIENTE.test(c) && resto.every((x) => MARCAS.has(x)); };
/** Los textos y las llaves de una muestra que NO son genéricos (vacío = la muestra se puede publicar). */
const noGenericos = (datos, nombre) => {
    const malos = [];
    const recorrer = (v, ruta) => {
        if (typeof v === 'string') {
            const esVisita = /\.visitas\[\d+\]\.texto$/.test(ruta);
            const esProyecto = /\.anuncios\[\d+\]\.proyecto$/.test(ruta);
            const ok = esVisita ? visitaValida(v) : esProyecto ? v === '' || CLIENTE.test(v) : (FORMAS.some((f) => f.test(v)) || MARCAS.has(v));
            if (!ok) malos.push(`${ruta} = ${v}`);
        } else if (Array.isArray(v)) v.forEach((x, i) => recorrer(x, `${ruta}[${i}]`));
        else if (v && typeof v === 'object') {
            for (const [k, x] of Object.entries(v)) {
                if (!LLAVES_DEL_CONTRATO.has(k)) malos.push(`${ruta} tiene la llave «${k}», que no es del contrato`);
                recorrer(x, `${ruta}.${k}`);
            }
        }
    };
    recorrer(datos, nombre);
    return malos;
};

test('repo público: las muestras de la agenda solo traen formas genéricas (lista BLANCA, nunca nombres reales)', () => {
    const archivos = readdirSync(path.join(DIR, 'fixtures')).filter((n) => /^agenda-.*\.json$/.test(n));
    assert.ok(archivos.length >= 1);
    for (const nombre of archivos) {
        const datos = JSON.parse(readFileSync(path.join(DIR, 'fixtures', nombre), 'utf8'));
        assert.deepEqual(noGenericos(datos, nombre), [], `${nombre}: textos o llaves que no son genéricos`);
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

test('revisión 1 · la lista blanca no deja pasar un nombre en el aviso de equipos ni en una llave (§7.8-10)', () => {
    const m = muestra();
    // Los dos avisos de §6.4, tal cual, sí pasan
    for (const aviso of ['sin tabla de equipos', 'sin tabla de equipos en la agenda: se usa la de DICIEMBRE de la hoja']) {
        assert.deepEqual(noGenericos({ ...m, equipos: { ...m.equipos, de: 'DICIEMBRE (hoja, respaldo)', respaldo: true, aviso } }, 'buena.json'), [], aviso);
    }
    // Algo después del aviso, o una llave que no es del contrato: no
    const conNombre = { ...m, equipos: { ...m.equipos, aviso: 'sin tabla de equipos: falta NOMBRE DE PRUEBA', 'NOMBRE DE PRUEBA': 1 } };
    assert.deepEqual(noGenericos(conNombre, 'mala.json'), [
        'mala.json.equipos.aviso = sin tabla de equipos: falta NOMBRE DE PRUEBA',
        'mala.json.equipos tiene la llave «NOMBRE DE PRUEBA», que no es del contrato'
    ]);
});

/* ═════════════ etapa T2: el enganche (googleSheets, ruta pública, pasada de 5 min, /salud y banderas) ═════════════ */

/** Fija «ahora» (Date y Date.now; con 'setTimeout' también los temporizadores). afterEach lo regresa. */
const fijarReloj = (iso, apis = ['Date']) => mock.timers.enable({ apis, now: Date.parse(iso) });
const DIC_21 = '2026-12-21T18:00:00Z'; // lunes 21-dic-2026, 12:00 en México (el día del encendido, §9.4)
const DIA_MS = 24 * 60 * 60 * 1000;
const masDias = (f, n) => new Date(Date.parse(`${f}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);

/** La respuesta de la puerta para cualquier mes (la forma de §6.2), con las visitas que se le den. */
const cuerpoMes = (anio, mes, visitas = []) => {
    const desde = A.inicioMesOperativo(anio, mes);
    const hasta = A.finMesOperativo(anio, mes);
    const semanas = [];
    for (let f = desde; f <= hasta; f = masDias(f, 7)) semanas.push({ dias: Array.from({ length: 7 }, (_, i) => masDias(f, i)) });
    return { ...muestra(), anio, mes, pestana: A.MESES[mes - 1], desde, hasta, cubreDesde: desde, semanas, visitas, dias: [], anuncios: [] };
};
/** Una visita AGENDADA con la forma de la muestra (texto genérico «CLIENTE n»). */
const visitaDe = (numero, fecha, texto) => ({ ...muestra().visitas[1], id: `AGENDA:${numero}`, numero, fecha, texto });
const puertaPorMes = (visitasDe = () => [], { falla = () => false } = {}) => puertaDeMentira((url) => {
    if (falla()) throw new TypeError('fetch failed');
    const u = new URL(url);
    const anio = Number(u.searchParams.get('anio'));
    const mes = Number(u.searchParams.get('mes'));
    return respuesta(200, cuerpoMes(anio, mes, visitasDe(anio, mes)));
});

/** Un libro de mentira con una pestaña por mes (las que no se dan, vacías); anota qué rangos se le pidieron. */
const hojaPorMes = (pestanas = {}) => {
    const pedidos = [];
    return {
        pedidos,
        spreadsheets: {
            get: async (q) => {
                const rango = q.ranges?.[0] || '';
                pedidos.push(rango);
                const rowData = rango.endsWith('!A6:Z100') ? (pestanas[rango.split('!')[0]] || []) : [];
                return { data: { sheets: [{ data: [{ rowData }] }] } };
            },
            values: { get: async (q) => { pedidos.push(q.range); return { data: { values: [] } }; } }
        }
    };
};

/** `configuracion`, la cola de avisos y las obras abiertas, en memoria (afterEach regresa los modelos). */
const baseDeMentira = (obras) => {
    const claves = new Map();
    const cola = [];
    const fila = (clave) => ({ clave, get valor() { return claves.get(clave); }, update: async ({ valor }) => { claves.set(clave, valor); } });
    Configuracion.findOne = async ({ where }) => (claves.has(where.clave) ? fila(where.clave) : null);
    Configuracion.findOrCreate = async ({ where, defaults }) => {
        if (claves.has(where.clave)) return [fila(where.clave), false];
        claves.set(where.clave, defaults.valor);
        return [fila(where.clave), true];
    };
    AvisoWhatsApp.findOne = async () => null;
    AvisoWhatsApp.create = async (datos) => { cola.push(datos); return datos; };
    ProduccionProyecto.findAll = async () => obras;
    return { claves, cola, json: (clave) => (claves.has(clave) ? JSON.parse(claves.get(clave)) : undefined) };
};

/** Una obra abierta con producción pendiente (así un cambio de fecha cercano sí se avisaría al grupo). */
const obraDe = (id, nombre, fecha_limite, extra = {}) => ({
    id, nombre, fecha_limite, tipo_proyecto: 'A', es_extensivo: false, activo: true, etapa_actual: 'produccion',
    tiene_manufactura: true, manufactura_completado: false, tiene_herreria: false, herreria_completado: false, ...extra
});
const OBRAS = [
    obraDe(1, 'CLIENTE 1', '2027-01-08'),                          // la agenda la adelanta al lunes 4
    obraDe(2, 'CLIENTE 2', '2026-12-28', { tipo_proyecto: 'MTO' }), // MTO: manda solo el calendario; la agenda la pone el martes 5
    obraDe(3, 'CLIENTE 3', '2027-02-15')                           // sin cita: no cambia
];
const FOTO = 'produccion_fechas_instalacion';

/** Corre la pasada de un temporizador mocado: da vueltas al reloj hasta que termina (los reintentos esperan 2 y 4 s). */
const conTicTac = async (promesa) => {
    let listo = false;
    promesa.then(() => { listo = true; }, () => { listo = true; });
    for (let i = 0; i < 200 && !listo; i++) {
        await new Promise((r) => setImmediate(r));
        mock.timers.tick(1000);
    }
    return promesa;
};

test('banderasPlanta() trae TALLER_AGENDA_OPERACION: apagada sin variable, encendida con 1 y apagada en ensayo (§7.8-9)', async () => {
    const bandera = async () => (await banderasPlanta()).find((b) => b.nombre === 'TALLER_AGENDA_OPERACION');
    assert.deepEqual(await bandera(), { nombre: 'TALLER_AGENDA_OPERACION', encendida: false });
    process.env.TALLER_AGENDA_OPERACION = '1';
    assert.deepEqual(await bandera(), { nombre: 'TALLER_AGENDA_OPERACION', encendida: true });
    process.env.TALLER_AGENDA_OPERACION = 'ensayo';
    assert.deepEqual(await bandera(), { nombre: 'TALLER_AGENDA_OPERACION', encendida: false });
    assert.ok(!JSON.stringify(await banderasPlanta()).includes('ensayo'), 'solo el nombre y si está encendida, nunca el valor');
});

test('enganche: encendida, el mes, los equipos y los anuncios de un mes de la agenda salen de UNA llamada y nunca leen la hoja', async () => {
    fijarReloj(DIC_21);
    Object.assign(process.env, ENV, { TALLER_CALENDARIO_POR_ANIO: '2027=libro-calendario-2027-prueba' });
    const espia = puertaDeMentira();
    globalThis.fetch = espia;
    const libro = hojaDeMentira({ calendario: filasDelCalendario(muestra().semanas), equipos: TABLA_EQUIPOS, anuncios: ANUNCIOS_HOJA });
    hoja._ponerSheetsParaPrueba(libro);
    const mes = await hoja.leerCalendarioMes('FEBRERO', 2027);
    const equipos = await hoja.obtenerDistribucionEquipos('FEBRERO', 2027);
    const anuncios = await hoja.leerAnunciosCalendario('FEBRERO', 2027);
    assert.deepEqual(mes, S.mesComoHoja(muestra(), 'FEBRERO'));
    assert.deepEqual(equipos, S.equiposComoHoja(muestra()));
    assert.deepEqual(anuncios, S.anunciosComoHoja(muestra()));
    assert.equal(mes.data.fuente, 'operacion');
    assert.equal(espia.llamadas.length, 1, 'una sola llamada para el mes, los equipos y los anuncios');
    assert.equal(espia.llamadas[0].url, 'https://operacion.ejemplo.invalid/api/sistemas/v1/agenda/mes?anio=2027&mes=2');
    assert.deepEqual(libro.pedidos, [], 'aunque haya libro de 2027, un mes de la agenda no lee la hoja (ni sus comentarios)');
    // El mes de la caché de siempre (60 s): pedirlo otra vez no llama a nadie
    assert.equal(await hoja.leerCalendarioMes('FEBRERO', 2027), mes);
    // Antes del corte, la hoja de siempre
    const dic = await hoja.leerCalendarioMes('DICIEMBRE', 2026);
    assert.equal(dic.data.fuente, undefined);
    assert.ok(libro.pedidos.includes('DICIEMBRE!A6:Z100'));
    // TALLER_AGENDA_SIN_EQUIPO=null llega a la traducción
    process.env.TALLER_AGENDA_SIN_EQUIPO = 'null';
    hoja._ponerSheetsParaPrueba(libro);
    const sinPintura = await hoja.leerCalendarioMes('FEBRERO', 2027);
    assert.equal(sinPintura.data.proyectos.find((p) => p.nombre === 'CLIENTE 3').equipoHora, null);
    assert.equal(espia.llamadas.length, 1, 'la respuesta de la puerta sigue en su caché de 60 s');
    // Una tabla vacía de la puerta: la respuesta de hoy cuando no se halla la tabla (no lanza)
    S._olvidarAgendaOperacion();
    globalThis.fetch = puertaDeMentira((url) => respuesta(200, { ...conLaMuestraCuerpo(url), equipos: { mes: '2027-02', de: 'DICIEMBRE (hoja, respaldo)', heredada: true, respaldo: true, filas: [], aviso: 'sin tabla de equipos' } }));
    assert.deepEqual(await hoja.obtenerDistribucionEquipos('FEBRERO', 2027), { success: true, data: { equipos: [], total: 0 }, warning: S.AVISO_SIN_TABLA });
});

test('enganche: si Operación falla, las tres lanzan el error de siempre (nunca un mes vacío); con respaldo reciente, el respaldo', async () => {
    fijarReloj(DIC_21);
    Object.assign(process.env, ENV);
    let modo = 'cae';
    globalThis.fetch = puertaDeMentira((url) => {
        if (modo === 'cae') return respuesta(503, {});
        if (modo === '409') return respuesta(409, { error: 'Ese mes vive en la hoja CALENDARIO 026', corte: '2027-01-03' });
        return conLaMuestra(url);
    });
    hoja._ponerSheetsParaPrueba(hojaDeMentira({}));
    await assert.rejects(() => hoja.leerCalendarioMes('FEBRERO', 2027), { message: 'Error al leer calendario del mes FEBRERO: Operación no respondió (agenda)' });
    await assert.rejects(() => hoja.obtenerDistribucionEquipos('FEBRERO', 2027), /Operación no respondió \(agenda\)/);
    await assert.rejects(() => hoja.leerAnunciosCalendario('FEBRERO', 2027), /Operación no respondió \(agenda\)/);
    // Una lectura buena y Operación se vuelve a caer: sale el respaldo (con un WARN)
    modo = 'bien';
    mock.timers.setTime(Date.now() + 20 * 1000);
    const bueno = await hoja.leerCalendarioMes('FEBRERO', 2027);
    modo = 'cae';
    mock.timers.setTime(Date.now() + 2 * MIN);
    hoja._ponerSheetsParaPrueba(hojaDeMentira({}));
    assert.deepEqual(await hoja.leerCalendarioMes('FEBRERO', 2027), bueno);
    assert.deepEqual(await hoja.obtenerDistribucionEquipos('FEBRERO', 2027), S.equiposComoHoja(muestra()));
    // Un 409 (los cortes no cuadran) lanza aun con respaldo
    modo = '409';
    mock.timers.setTime(Date.now() + 2 * MIN);
    hoja._ponerSheetsParaPrueba(hojaDeMentira({}));
    await assert.rejects(() => hoja.leerCalendarioMes('FEBRERO', 2027), /Operación no respondió \(agenda\)/);
});

test('enganche: fuera de la ventana, la forma vacía de un año sin libro, sin llamar a nadie (los anuncios lanzan, como sin libro)', async () => {
    fijarReloj(DIC_21);
    Object.assign(process.env, ENV);
    const espia = puertaDeMentira();
    globalThis.fetch = espia;
    const libro = hojaDeMentira({});
    hoja._ponerSheetsParaPrueba(libro);
    const AVISO = 'La agenda de Operación sirve de 2027-01-03 a 3 meses adelante';
    const fuera = await hoja.leerCalendarioMes('MAYO', 2027);
    assert.deepEqual(fuera, { success: true, data: { mes: 'MAYO', semanas: [], proyectos: [], anio: 2027, sinLibro: true }, aviso: AVISO, ultimaActualizacion: new Date().toISOString() });
    assert.deepEqual(await hoja.obtenerDistribucionEquipos('MAYO', 2027), { success: true, data: { equipos: [], total: 0 }, sinLibro: true, warning: AVISO });
    await assert.rejects(() => hoja.leerAnunciosCalendario('MAYO', 2027), { message: AVISO });
    assert.equal((await hoja.leerCalendarioMes('ENERO', 2030)).data.sinLibro, true);
    assert.ok(!avisos.some((a) => a.includes('no está configurado')), 'un mes de la agenda no avisa «libro sin configurar»');
    // La misma forma que el mes sin libro del PR #28 (los consumidores no leen `aviso`)
    process.env.TALLER_AGENDA_OPERACION = '';
    const sinLibro = await hoja.leerCalendarioMes('MAYO', 2027);
    assert.deepEqual(Object.keys(sinLibro).sort(), Object.keys(fuera).sort());
    assert.deepEqual(sinLibro.data, fuera.data);
    assert.equal(espia.llamadas.length, 0);
    assert.deepEqual(libro.pedidos, []);
});

test('ensayo: la respuesta es la de siempre y la puerta se lee aparte, una vez cada 10 min, solo para el registro y /salud', async () => {
    fijarReloj(DIC_21);
    const espia = puertaDeMentira();
    globalThis.fetch = espia;
    hoja._ponerSheetsParaPrueba(hojaDeMentira({}));
    const apagada = await hoja.leerCalendarioMes('ENERO', 2027);
    Object.assign(process.env, ENV, { TALLER_AGENDA_OPERACION: 'ensayo' });
    hoja._ponerSheetsParaPrueba(hojaDeMentira({}));
    const enEnsayo = await hoja.leerCalendarioMes('ENERO', 2027);
    assert.deepEqual(enEnsayo, apagada, 'el ensayo no cambia la respuesta');
    assert.equal(enEnsayo.data.sinLibro, true);
    await new Promise((r) => setImmediate(r));
    assert.equal(espia.llamadas.length, 1, 'el ensayo leyó ENERO 2027 por su lado');
    const pieza = S.piezaAgendaOperacion();
    assert.equal(pieza.estado, 'aviso');
    assert.match(pieza.mensaje, /^ENERO 2027 leído a las 12:00 \(14 visitas\) · En ensayo/);
    // Antes de 10 min no repite; los equipos y DICIEMBRE 2026 (antes del corte) tampoco llaman
    hoja._ponerSheetsParaPrueba(hojaDeMentira({}));
    await hoja.leerCalendarioMes('ENERO', 2027);
    assert.equal((await hoja.obtenerDistribucionEquipos('ENERO', 2027)).sinLibro, true);
    await hoja.leerCalendarioMes('DICIEMBRE', 2026);
    await new Promise((r) => setImmediate(r));
    assert.equal(espia.llamadas.length, 1);
});

test('ventana desde la ruta pública (§7.8-8 y §10.6-A.3): fuera nunca se llama a la puerta; dentro, una llamada por (año, mes) por minuto', async () => {
    fijarReloj(DIC_21);
    const espia = puertaDeMentira();
    globalThis.fetch = espia;
    const libro = hojaPorMes({});
    hoja._ponerSheetsParaPrueba(libro);
    const app = express();
    app.use('/api/calendario', calendarioRoutes);
    const s = await servir(app, 'agenda-operacion');
    const pedir = async (ruta) => {
        const r = await s.pedir('GET', `/api/calendario/publico${ruta}`);
        assert.equal(r.status, 200, `${ruta}: ${r.texto.slice(0, 200)}`);
        return r.json;
    };
    try {
        // Apagada: ENERO 2027 sin libro es el mes vacío del PR #28; con libro de 2027, la hoja. Nadie llama a Operación.
        assert.equal((await pedir('/mes/ENERO?anio=2027')).data.sinLibro, true);
        process.env.TALLER_CALENDARIO_POR_ANIO = '2027=libro-calendario-2027-prueba';
        hoja._ponerSheetsParaPrueba(libro);
        assert.equal((await pedir('/mes/ENERO?anio=2027')).data.sinLibro, undefined);
        assert.deepEqual(libro.pedidos, ['ENERO!A6:Z100']);
        assert.equal(espia.llamadas.length, 0, 'apagada: el fetch espía nunca se llamó');

        // Encendida: lejos del corte y a más de 3 meses de hoy, el mes vacío sin llamar a nadie
        Object.assign(process.env, ENV);
        hoja._ponerSheetsParaPrueba(libro);
        const lejos = await pedir('/mes/ENERO?anio=2030');
        assert.equal(lejos.data.sinLibro, true);
        assert.match(lejos.aviso, /agenda de Operación sirve de 2027-01-03/);
        assert.equal((await pedir('/mes/MAYO?anio=2027')).data.sinLibro, true, 'mayo de 2027 está a más de 3 meses de hoy');
        assert.equal((await pedir('/mes/MAYO/equipos?anio=2027')).data.total, 0);
        for (let i = 0; i < 100; i++) await pedir(`/mes/${A.MESES[i % 12]}?anio=${2031 + Math.floor(i / 12)}`);
        assert.equal(espia.llamadas.length, 0, 'ningún mes fuera de la ventana llamó a la puerta');

        // Dentro: ENERO, FEBRERO y MARZO de 2027, una llamada cada uno aunque se pidan muchas veces (mes y equipos)
        for (let vuelta = 0; vuelta < 5; vuelta++) {
            for (const mes of ['ENERO', 'FEBRERO', 'MARZO']) {
                assert.equal((await pedir(`/mes/${mes}?anio=2027`)).data.fuente, 'operacion');
                assert.ok((await pedir(`/mes/${mes}/equipos?anio=2027`)).data.total > 0);
            }
        }
        assert.deepEqual(espia.llamadas.map((l) => new URL(l.url).search), ['?anio=2027&mes=1', '?anio=2027&mes=2', '?anio=2027&mes=3']);
        // Pasado el minuto, otra vez una sola por mes
        mock.timers.setTime(Date.now() + 61 * 1000);
        await pedir('/mes/ENERO?anio=2027');
        await pedir('/mes/ENERO/equipos?anio=2027');
        assert.equal(espia.llamadas.length, 4);
        assert.deepEqual(libro.pedidos, ['ENERO!A6:Z100'], 'encendida, los meses de la agenda nunca leen la hoja');
    } finally {
        await s.cerrar();
    }
});

test('pasada de 5 min apagada (§7.8-6): no escribe produccion_fechas_instalacion_fuente, no llama a nadie y vacio → hoja avisa como hoy', async () => {
    fijarReloj(DIC_21);
    F._olvidarFotoParaPrueba();
    const base = baseDeMentira(OBRAS);
    process.env.WHATSAPP_PUENTE_TOKEN = 'puente-de-prueba';
    const espia = puertaDeMentira();
    globalThis.fetch = espia;
    hoja._ponerSheetsParaPrueba(hojaPorMes({}));
    const r1 = await F.revisarAdelantos();
    assert.deepEqual(r1, { avisados: 0, primeraPasada: true, soloPorLaRegla: 0 }, 'la respuesta de siempre');
    assert.deepEqual(base.json(FOTO), { 1: '2027-01-08', 2: '2026-12-28', 3: '2027-02-15' });
    // Alguien agrega 2027 a TALLER_CALENDARIO_POR_ANIO y la hoja trae la cita de CLIENTE 2 el martes 5
    process.env.TALLER_CALENDARIO_POR_ANIO = '2027=libro-calendario-2027-prueba';
    const enero = { '2027-01-05': [['CLIENTE 2', '9.00 - 9.30 AM', MTO, '#CFE2F3']] };
    hoja._ponerSheetsParaPrueba(hojaPorMes({ ENERO: filasDelCalendario(cuerpoMes(2027, 1).semanas, enero) }));
    const r2 = await F.revisarAdelantos();
    assert.deepEqual(r2, { avisados: 1, primeraPasada: false, soloPorLaRegla: 0 });
    assert.equal(base.cola.length, 1, 'el cambio vacio → hoja no se calla');
    assert.equal(base.cola[0].tipo, 'cambio_instalacion');
    assert.match(base.cola[0].mensaje, /CLIENTE 2/);
    assert.ok(!base.claves.has(F.CLAVE_FUENTE), 'apagada no escribe la clave nueva');
    assert.ok(!base.claves.has(F.CLAVE_CAMBIO_DE_FUENTE));
    assert.equal(espia.llamadas.length, 0, 'el fetch espía nunca se llamó');
});

for (const resumen of ['', '0']) {
    test(`foto silenciosa (§7.8-7, TALLER_AGENDA_RESUMEN=${resumen || 'vacía'}): al encender, 0 avisos por obra y ${resumen ? 'ningún resumen' : 'UN resumen'}; luego un cambio real sí se avisa`, async () => {
        fijarReloj(DIC_21);
        F._olvidarFotoParaPrueba();
        const base = baseDeMentira(OBRAS);
        Object.assign(process.env, ENV, { TALLER_AGENDA_OPERACION: 'ensayo', WHATSAPP_PUENTE_TOKEN: 'puente-de-prueba' });
        if (resumen) process.env.TALLER_AGENDA_RESUMEN = resumen;
        let enero = [];
        const espia = puertaPorMes((anio, mes) => (anio === 2027 && mes === 1 ? enero : []));
        globalThis.fetch = espia;
        const pasada = async () => {
            S._olvidarAgendaOperacion();
            hoja._ponerSheetsParaPrueba(hojaPorMes({}));
            const r = await F.revisarAdelantos();
            await new Promise((ok) => setImmediate(ok)); // el ensayo corre aparte
            return r;
        };

        // 1) Ensayo: NOVIEMBRE y DICIEMBRE de la hoja, ENERO vacío (sin libro de 2027). Se toman la foto y el mapa «antes».
        const r1 = await pasada();
        assert.deepEqual(r1, { avisados: 0, primeraPasada: true, soloPorLaRegla: 0, cambioDeFuente: false, soloPorLaFuente: 0 });
        assert.deepEqual(base.json(F.CLAVE_FUENTE), { '2026-11': 'hoja', '2026-12': 'hoja', '2027-01': 'vacio' });
        assert.equal(espia.llamadas.length, 1, 'el ensayo leyó ENERO por su lado');

        // 2) Se enciende y ENERO trae las citas de CLIENTE 1 (lunes 4) y CLIENTE 2 (martes 5)
        enero = [visitaDe(301, '2027-01-04', 'CLIENTE 1'), visitaDe(302, '2027-01-05', 'CLIENTE 2')];
        process.env.TALLER_AGENDA_OPERACION = '1';
        const r2 = await pasada();
        assert.deepEqual(r2, { avisados: 0, primeraPasada: false, soloPorLaRegla: 0, cambioDeFuente: true, soloPorLaFuente: 2 });
        assert.deepEqual(base.cola.filter((a) => a.tipo !== F.TIPO_RESUMEN_FUENTE), [], '0 avisos por obra');
        const resumenes = base.cola.filter((a) => a.tipo === F.TIPO_RESUMEN_FUENTE);
        if (resumen) assert.equal(resumenes.length, 0, 'TALLER_AGENDA_RESUMEN=0 lo calla');
        else {
            assert.equal(resumenes.length, 1, 'UN solo resumen');
            assert.equal(resumenes[0].destino, 'produccion');
            assert.equal(resumenes[0].mensaje, '📅 *Enero ya tiene sus fechas en la agenda de Operación*\n\n2 obras cambiaron de fecha (1 se adelantó).' +
                '\n\nLa primera semana: CLIENTE 1 (lun 4), CLIENTE 2 (mar 5).\n\nLo demás, en el calendario del Taller.');
        }
        const anotado = base.json(F.CLAVE_CAMBIO_DE_FUENTE);
        assert.deepEqual(anotado.meses, [{ mes: '2027-01', de: 'vacio', a: 'operacion' }]);
        assert.deepEqual(anotado.obras.map((o) => [o.proyecto, o.antes, o.ahora]), [['CLIENTE 1', '2027-01-08', '2027-01-04'], ['CLIENTE 2', '2026-12-28', '2027-01-05']]);
        assert.deepEqual(base.json(FOTO), { 1: '2027-01-04', 2: '2027-01-05', 3: '2027-02-15' }, 'la foto se guarda');
        assert.deepEqual(base.json(F.CLAVE_FUENTE), { '2026-11': 'hoja', '2026-12': 'hoja', '2027-01': 'operacion' });

        // 3) La pasada siguiente sin cambios: nada
        const enCola = base.cola.length;
        assert.deepEqual(await pasada(), { avisados: 0, primeraPasada: false, soloPorLaRegla: 0, cambioDeFuente: false, soloPorLaFuente: 0 });
        assert.equal(base.cola.length, enCola);

        // 4) Sábado 2-ene: la cita de CLIENTE 2 pasa del martes 5 al jueves 7 → 1 aviso. FEBRERO entra al mapa: no cuenta.
        mock.timers.setTime(Date.parse('2027-01-02T18:00:00Z'));
        enero = [visitaDe(301, '2027-01-04', 'CLIENTE 1'), visitaDe(302, '2027-01-07', 'CLIENTE 2')];
        const r4 = await pasada();
        assert.deepEqual(r4, { avisados: 1, primeraPasada: false, soloPorLaRegla: 0, cambioDeFuente: false, soloPorLaFuente: 0 });
        const nuevos = base.cola.slice(enCola);
        assert.equal(nuevos.length, 1);
        assert.equal(nuevos[0].tipo, 'cambio_instalacion');
        assert.match(nuevos[0].mensaje, /CLIENTE 2\* ya no se instala el martes 5 de enero: ahora es el jueves 7 de enero/);
        assert.deepEqual(base.json(F.CLAVE_FUENTE), { '2026-12': 'hoja', '2027-01': 'operacion', '2027-02': 'operacion' });
    });
}

test('una pasada que falla (Operación no respondió, sin respaldo) no guarda ni la foto ni el mapa y no avisa nada', async () => {
    fijarReloj(DIC_21, ['Date', 'setTimeout']);
    F._olvidarFotoParaPrueba();
    const base = baseDeMentira(OBRAS);
    Object.assign(process.env, ENV, { WHATSAPP_PUENTE_TOKEN: 'puente-de-prueba' });
    let falla = false;
    const enero = [visitaDe(301, '2027-01-04', 'CLIENTE 1')];
    globalThis.fetch = puertaPorMes((anio, mes) => (anio === 2027 && mes === 1 ? enero : []), { falla: () => falla });
    hoja._ponerSheetsParaPrueba(hojaPorMes({}));
    await conTicTac(F.revisarAdelantos());
    const antes = new Map(base.claves);
    assert.ok(antes.has(FOTO) && antes.has(F.CLAVE_FUENTE));
    // Operación se cae y no hay respaldo: la pasada se cancela entera (con sus reintentos)
    falla = true;
    enero.push(visitaDe(302, '2027-01-05', 'CLIENTE 2'));
    S._olvidarAgendaOperacion();
    hoja._ponerSheetsParaPrueba(hojaPorMes({}));
    await assert.rejects(conTicTac(F.revisarAdelantos()), /Error al leer calendario del mes ENERO: Operación no respondió \(agenda\)/);
    assert.deepEqual(base.claves, antes, 'ni la foto ni el mapa cambiaron');
    assert.deepEqual(base.cola, [], 'nadie dijo «ya no se instala»');
});

test('fuente de la pasada: el mapa de sus 3 meses y qué cuenta como cambio (hacia o desde la agenda; un mes nuevo no)', () => {
    const hoy = '2026-12-21';
    const ahora = new Date(DIC_21);
    assert.deepEqual(F.fuentesDeLaPasada(hoy, { env: {}, ahora }), { '2026-11': 'hoja', '2026-12': 'hoja', '2027-01': 'vacio' });
    assert.deepEqual(F.fuentesDeLaPasada(hoy, { env: { ...ENV, TALLER_AGENDA_OPERACION: 'ensayo' }, ahora }), { '2026-11': 'hoja', '2026-12': 'hoja', '2027-01': 'vacio' });
    assert.deepEqual(F.fuentesDeLaPasada(hoy, { env: ENV, ahora }), { '2026-11': 'hoja', '2026-12': 'hoja', '2027-01': 'operacion' });
    assert.deepEqual(F.fuentesDeLaPasada('2027-01-02', { env: ENV, ahora: new Date('2027-01-02T18:00:00Z') }), { '2026-12': 'hoja', '2027-01': 'operacion', '2027-02': 'operacion' });
    const antes = { '2026-11': 'hoja', '2026-12': 'hoja', '2027-01': 'vacio' };
    assert.deepEqual(F.mesesQueCambianDeFuente(antes, { ...antes, '2027-01': 'operacion' }), [{ mes: '2027-01', de: 'vacio', a: 'operacion' }]);
    assert.deepEqual(F.mesesQueCambianDeFuente(antes, { ...antes, '2027-01': 'hoja' }), [], 'vacio → hoja avisa como hoy');
    assert.deepEqual(F.mesesQueCambianDeFuente({ '2027-01': 'operacion' }, { '2027-01': 'vacio' }), [{ mes: '2027-01', de: 'operacion', a: 'vacio' }], 'desde la agenda también cuenta');
    assert.deepEqual(F.mesesQueCambianDeFuente({ '2026-12': 'hoja', '2027-01': 'operacion' }, { '2026-12': 'hoja', '2027-01': 'operacion', '2027-02': 'operacion' }), [], 'un mes nuevo no cuenta');
    assert.deepEqual(F.mesesQueCambianDeFuente(null, { '2027-01': 'operacion' }), [], 'sin mapa guardado no hay con qué comparar');
});

/* ───────────── revisión 1: encender y apagar en cualquier orden, y lo que la pasada del cambio sí avisa ───────────── */

/**
 * La pasada de 5 min con la agenda en `modo`. Con `reiniciar` (por omisión) olvida lo que la pasada tiene en memoria, como
 * al recrear `app`: cambiar TALLER_AGENDA_OPERACION siempre lo pide. Regresa la respuesta y lo que se encoló en ESA pasada.
 */
const escenarioDeFuente = ({ obras = OBRAS, pestanas = () => ({}) } = {}) => {
    const base = baseDeMentira(obras);
    Object.assign(process.env, ENV, { WHATSAPP_PUENTE_TOKEN: 'puente-de-prueba' });
    const estado = { enero: [] };
    globalThis.fetch = puertaPorMes((anio, mes) => (anio === 2027 && mes === 1 ? estado.enero : []));
    const pasada = async (modo, { reiniciar = true } = {}) => {
        process.env.TALLER_AGENDA_OPERACION = modo;
        if (reiniciar) F._olvidarFotoParaPrueba();
        S._olvidarAgendaOperacion();
        hoja._ponerSheetsParaPrueba(hojaPorMes(pestanas()));
        const desde = base.cola.length;
        const r = await F.revisarAdelantos();
        await new Promise((ok) => setImmediate(ok)); // el ensayo corre aparte
        const nuevos = base.cola.slice(desde);
        return { r, porObra: nuevos.filter((a) => a.tipo !== F.TIPO_RESUMEN_FUENTE), resumenes: nuevos.filter((a) => a.tipo === F.TIPO_RESUMEN_FUENTE) };
    };
    return { base, estado, pasada };
};
const CITAS_DE_ENERO = () => [visitaDe(301, '2027-01-04', 'CLIENTE 1'), visitaDe(302, '2027-01-05', 'CLIENTE 2')];
const ENE_3 = '2027-01-03T15:00:00Z'; // domingo 3-ene-2027, 9:00 en México (primer día de la agenda)

test('revisión 1 · encender con 1 sin pasar antes por ensayo: la foto de la pasada apagada no manda la ráfaga (0 avisos por obra y UN resumen)', async () => {
    fijarReloj(DIC_21);
    const { base, estado, pasada } = escenarioDeFuente();
    const apagada = await pasada('');
    assert.deepEqual(apagada.r, { avisados: 0, primeraPasada: true, soloPorLaRegla: 0 });
    assert.ok(!base.claves.has(F.CLAVE_FUENTE), 'apagada no guarda el mapa');
    estado.enero = CITAS_DE_ENERO();
    const encendida = await pasada('1');
    assert.deepEqual(encendida.r, { avisados: 0, primeraPasada: false, soloPorLaRegla: 0, cambioDeFuente: true, soloPorLaFuente: 2 });
    assert.deepEqual(encendida.porObra, [], 'CLIENTE 2 (MTO del 28-dic) no recibe «Cambió una instalación»');
    assert.equal(encendida.resumenes.length, 1);
    assert.deepEqual(base.json(F.CLAVE_CAMBIO_DE_FUENTE).meses, [{ mes: '2027-01', de: 'vacio', a: 'operacion' }], 'el «antes» es lo que dio la pasada apagada');
});

test('revisión 1 · apagar vaciando la variable y volver a encender: al volver, 0 avisos por obra y UN resumen', async () => {
    fijarReloj(DIC_21);
    const { base, estado, pasada } = escenarioDeFuente();
    await pasada('ensayo');
    estado.enero = CITAS_DE_ENERO();
    assert.equal((await pasada('1')).resumenes.length, 1);
    mock.timers.setTime(Date.parse(ENE_3));
    assert.deepEqual((await pasada('1', { reiniciar: false })).porObra, [], 'FEBRERO entra al mapa: no cuenta');
    // Vaciarla es el camino del PR #28, renglón por renglón: ENERO sale vacío y se avisa como hoy (por eso .env.example y
    // §9.4 dicen que se apaga primero con ensayo). No toca el mapa.
    const mapa = base.claves.get(F.CLAVE_FUENTE);
    const apagada = await pasada('');
    assert.equal(apagada.r.cambioDeFuente, undefined, 'apagada: la respuesta de siempre');
    assert.ok(apagada.porObra.length > 0, 'apagada avisa como hoy');
    assert.equal(base.claves.get(F.CLAVE_FUENTE), mapa, 'apagada no toca el mapa');
    // Volver a encender: la foto la retomó la pasada apagada, así que se compara con lo que dio esa pasada
    const otraVez = await pasada('1');
    assert.deepEqual(otraVez.r, { avisados: 0, primeraPasada: false, soloPorLaRegla: 0, cambioDeFuente: true, soloPorLaFuente: 2 });
    assert.deepEqual(otraVez.porObra, [], 'nada de «Se adelantó… MAÑANA» por volver a encender');
    assert.equal(otraVez.resumenes.length, 1);
    assert.match(otraVez.resumenes[0].mensaje, /^📅 \*Enero y febrero ya tienen sus fechas en la agenda de Operación\*/);
});

test('revisión 1 · apagar como dice .env.example (ensayo una pasada y luego vaciar) y volver a encender: 0 avisos por obra en todo el recorrido', async () => {
    fijarReloj(DIC_21);
    const { estado, pasada } = escenarioDeFuente();
    await pasada('ensayo');
    estado.enero = CITAS_DE_ENERO();
    assert.equal((await pasada('1')).resumenes.length, 1);
    mock.timers.setTime(Date.parse(ENE_3));
    // Un deploy con la agenda encendida (se recrea app con el mismo 1) no es cambio de fuente
    const deploy = await pasada('1');
    assert.deepEqual([deploy.r.cambioDeFuente, deploy.porObra, deploy.resumenes], [false, [], []]);
    const ensayo = await pasada('ensayo');
    assert.equal(ensayo.r.cambioDeFuente, true);
    assert.deepEqual(ensayo.porObra, []);
    assert.equal(ensayo.resumenes.length, 1);
    assert.match(ensayo.resumenes[0].mensaje, /^📅 \*Enero y febrero ya no salen de la agenda de Operación\*/);
    const vacia = await pasada('');
    assert.deepEqual([vacia.porObra, vacia.resumenes], [[], []]);
    const otraVez = await pasada('1');
    assert.equal(otraVez.r.cambioDeFuente, true);
    assert.deepEqual(otraVez.porObra, []);
    assert.equal(otraVez.resumenes.length, 1);
});

test('revisión 1 · la pasada del cambio de fuente sí avisa un cambio real de un mes que no cambió (DICIEMBRE de la hoja)', async () => {
    fijarReloj(DIC_21);
    let diciembre = { '2026-12-23': [['CLIENTE 7', '9.00 - 9.30 AM', BLANCO, '#CFE2F3']] };
    const { base, estado, pasada } = escenarioDeFuente({
        obras: [...OBRAS, obraDe(7, 'CLIENTE 7', '2026-12-31')],
        pestanas: () => ({ DICIEMBRE: filasDelCalendario(cuerpoMes(2026, 12).semanas, diciembre) })
    });
    await pasada('ensayo');
    assert.equal(base.json(FOTO)[7], '2026-12-23');
    // En los mismos 5 minutos: se enciende la agenda y la Oficina adelanta a CLIENTE 7 en la hoja de DICIEMBRE a mañana
    estado.enero = CITAS_DE_ENERO();
    diciembre = { '2026-12-22': [['CLIENTE 7', '9.00 - 9.30 AM', BLANCO, '#CFE2F3']] };
    const r = await pasada('1');
    assert.deepEqual(r.r, { avisados: 1, primeraPasada: false, soloPorLaRegla: 0, cambioDeFuente: true, soloPorLaFuente: 2 });
    assert.equal(r.porObra.length, 1);
    assert.equal(r.porObra[0].tipo, 'adelanto_instalacion');
    assert.match(r.porObra[0].mensaje, /CLIENTE 7\* ahora se instala \*MAÑANA\*/);
    assert.equal(r.resumenes.length, 1);
    assert.match(r.resumenes[0].mensaje, /2 obras cambiaron de fecha/);
    assert.ok(!r.resumenes[0].mensaje.includes('CLIENTE 7'));
    assert.deepEqual(base.json(F.CLAVE_CAMBIO_DE_FUENTE).obras.map((o) => o.proyecto), ['CLIENTE 1', 'CLIENTE 2'], 'solo las obras de ENERO');
});

test('revisión 1 · un mes que entra a la ventana (fuera → operacion) no es cambio de fuente, con cualquier TALLER_AGENDA_MESES_ADELANTE', () => {
    assert.deepEqual(F.mesesQueCambianDeFuente({ '2027-05': 'fuera' }, { '2027-05': 'operacion' }), [], 'como un mes nuevo en el mapa');
    assert.deepEqual(F.mesesQueCambianDeFuente({ '2027-05': 'operacion' }, { '2027-05': 'fuera' }), [{ mes: '2027-05', de: 'operacion', a: 'fuera' }],
        'salir de la ventana (bajar la variable) sí cuenta: esas citas se van');
    for (const n of ['1', '2', '3', '6']) {
        const env = { ...ENV, TALLER_AGENDA_MESES_ADELANTE: n };
        const cambios = [];
        let antes = null;
        for (let dia = '2027-01-01'; dia <= '2027-12-31'; dia = masDias(dia, 1)) {
            const ahora = F.fuentesDeLaPasada(dia, { env, ahora: new Date(`${dia}T18:00:00Z`) });
            cambios.push(...F.mesesQueCambianDeFuente(antes, ahora).map((c) => `${dia}: ${c.mes} ${c.de} → ${c.a}`));
            antes = ahora;
        }
        assert.deepEqual(cambios, [], `TALLER_AGENDA_MESES_ADELANTE=${n}: ningún día de 2027 es cambio de fuente`);
    }
});

test('revisión 1 (comprobación) · una cimentación nueva de ENERO en la pasada del encendido se calla con las demás (la obra tenía su fecha del Índice en DICIEMBRE)', async () => {
    fijarReloj(DIC_21);
    const { base, estado, pasada } = escenarioDeFuente({ obras: [...OBRAS, obraDe(8, 'CLIENTE 8', '2026-12-23')] });
    await pasada('ensayo');
    assert.equal(base.json(FOTO)[8], '2026-12-23', 'sin cita: la fecha del Índice, en DICIEMBRE');
    // Se enciende y la agenda trae, además de las de siempre, la CIMENTACIÓN de CLIENTE 8 el miércoles 6: se queda sin fecha.
    // Ni su fecha de antes (DICIEMBRE) ni la de ahora (ninguna) caen en ENERO: solo su cimentación la ata al cambio de fuente.
    estado.enero = [...CITAS_DE_ENERO(), visitaDe(308, '2027-01-06', 'CLIENTE 8 / CIMENTACIÓN')];
    const r = await pasada('1');
    assert.deepEqual(r.r, { avisados: 0, primeraPasada: false, soloPorLaRegla: 0, cambioDeFuente: true, soloPorLaFuente: 3 });
    assert.deepEqual(r.porObra, [], 'nada de «CLIENTE 8 ya no se instala el miércoles 23 de diciembre y no tiene otra fecha»');
    assert.equal(r.resumenes.length, 1);
    assert.deepEqual(base.json(F.CLAVE_CAMBIO_DE_FUENTE).obras.map((o) => [o.proyecto, o.antes, o.ahora]),
        [['CLIENTE 1', '2027-01-08', '2027-01-04'], ['CLIENTE 2', '2026-12-28', '2027-01-05'], ['CLIENTE 8', '2026-12-23', null]]);
});

test('revisión 1 (comprobación) · apagada, en varias pasadas y reinicios: no lee ni escribe el mapa, la huella ni el cambio de fuente, y no llama a la puerta', async () => {
    fijarReloj(DIC_21);
    const { base, estado, pasada } = escenarioDeFuente();
    estado.enero = CITAS_DE_ENERO();
    const leidas = new Set();
    const findOne = Configuracion.findOne;
    Configuracion.findOne = async (q) => { leidas.add(q.where.clave); return findOne(q); };
    await pasada('');
    await pasada('', { reiniciar: false });
    await pasada('');
    mock.timers.setTime(Date.parse(ENE_3));
    const r = await pasada('');
    assert.deepEqual(r.r, { avisados: 0, primeraPasada: false, soloPorLaRegla: 0 }, 'la respuesta de siempre');
    for (const clave of [F.CLAVE_FUENTE, F.CLAVE_FUENTE_HUELLA, F.CLAVE_CAMBIO_DE_FUENTE]) {
        assert.ok(!leidas.has(clave), `apagada no lee ${clave}`);
        assert.ok(!base.claves.has(clave), `apagada no escribe ${clave}`);
    }
    assert.equal(globalThis.fetch.llamadas.length, 0, 'el fetch espía nunca se llamó');
});

test('el resumen del cambio de fuente: el mes, cuántas obras cambiaron (y cuántas se adelantaron) y la primera semana', () => {
    const enero = [{ mes: '2027-01', de: 'vacio', a: 'operacion' }];
    const obras = [
        { id: 2, proyecto: 'CLIENTE 2', antes: '2026-12-28', ahora: '2027-01-05' },
        { id: 1, proyecto: 'CLIENTE 1', antes: '2027-01-08', ahora: '2027-01-04' },
        { id: 4, proyecto: 'CLIENTE 4', antes: '2027-01-20', ahora: '2027-01-12' },
        { id: 5, proyecto: 'CLIENTE 5', antes: '2027-01-06', ahora: null }
    ];
    assert.equal(F.resumenCambioDeFuente({ meses: enero, obras }), '📅 *Enero ya tiene sus fechas en la agenda de Operación*\n\n' +
        '4 obras cambiaron de fecha (2 se adelantaron).\n\nLa primera semana: CLIENTE 1 (lun 4), CLIENTE 2 (mar 5).\n\nLo demás, en el calendario del Taller.');
    assert.match(F.resumenCambioDeFuente({ meses: enero, obras: [obras[2]] }), /1 obra cambió de fecha \(1 se adelantó\)\.\n\nLa primera semana no tiene obras que cambiaran de fecha\./);
    // FEBRERO empieza el domingo 31-ene; dos meses a la vez; y de regreso a la hoja
    const dos = [{ mes: '2027-02', de: 'fuera', a: 'operacion' }, { mes: '2027-03', de: 'fuera', a: 'operacion' }];
    assert.match(F.resumenCambioDeFuente({ meses: dos, obras: [{ proyecto: 'CLIENTE 6', antes: null, ahora: '2027-01-31' }] }),
        /^📅 \*Febrero y marzo ya tienen sus fechas en la agenda de Operación\*[\s\S]*La primera semana: CLIENTE 6 \(dom 31\)\./);
    assert.match(F.resumenCambioDeFuente({ meses: [{ mes: '2027-01', de: 'operacion', a: 'vacio' }], obras }), /^📅 \*Enero ya no sale de la agenda de Operación\*/);
    // Muchas obras en la primera semana: las primeras 12 y «…»
    const muchas = Array.from({ length: 15 }, (_, i) => ({ proyecto: `CLIENTE ${i + 10}`, antes: '2027-02-20', ahora: '2027-01-05' }));
    const texto = F.resumenCambioDeFuente({ meses: enero, obras: muchas });
    assert.equal((texto.match(/\(mar 5\)/g) || []).length, 12);
    assert.match(texto, /…\n\nLo demás/);
});

test('/salud (§7.7): la pieza agenda-operacion solo con la agenda no apagada; encendida, «anio-taller» ya no pide el CALENDARIO de 2027', async () => {
    await banderasPlanta(); // carga los módulos de las banderas antes de medir el tope de la puerta
    fijarReloj('2027-01-15T18:00:00Z');
    sequelize.query = async (sql) => (/COUNT/.test(String(sql)) ? [[{ pendientes: 0, mas_viejo: null, errores: 0 }], {}] : [[{ uno: 1 }], {}]);
    LlaveSistema.findOne = async () => null;
    LlaveSistema.create = async () => ({});
    const LLAVE_INICIO = 'llave-inicio-de-prueba-no-es-real';
    const env = { LLAVE_ENTRANTE_INICIO_SHA256: crypto.createHash('sha256').update(LLAVE_INICIO, 'utf8').digest('hex'), ALCANCES_INICIO: 'inicio.leer' };
    const app = express();
    app.use(crearPuertas({ env, anotar: () => {} }));
    const s = await servir(app, 'agenda-salud');
    const salud = async () => {
        const r = await s.pedir('GET', '/api/inicio3g/v1/salud', { headers: { Authorization: `Bearer ${LLAVE_INICIO}`, 'X-3G-Origen': 'inicio' } });
        assert.equal(r.status, 200, r.texto.slice(0, 200));
        return { texto: r.texto, cuerpo: r.json, pieza: (id) => r.json.piezas.find((p) => p.id === id) };
    };
    const bandera = (r) => r.cuerpo.banderas.find((b) => b.nombre === 'TALLER_AGENDA_OPERACION');
    try {
        // Apagada: sin pieza nueva y «anio-taller» como en el PR #28
        let r = await salud();
        assert.equal(r.pieza('agenda-operacion'), undefined);
        assert.equal(r.pieza('anio-taller').mensaje, 'Falta 2027 en TALLER_CALENDARIO_POR_ANIO y TALLER_PRODUCCION_POR_ANIO: se enseña vacío');
        assert.deepEqual(bandera(r), { nombre: 'TALLER_AGENDA_OPERACION', encendida: false });
        // Ensayo: la pieza avisa y el CALENDARIO de 2027 sigue faltando (el ensayo no cambia ninguna respuesta)
        Object.assign(process.env, ENV, { TALLER_AGENDA_OPERACION: 'ensayo' });
        r = await salud();
        assert.equal(r.pieza('agenda-operacion').estado, 'aviso');
        assert.match(r.pieza('anio-taller').mensaje, /TALLER_CALENDARIO_POR_ANIO/);
        // Encendida: ok y ya no falta el CALENDARIO de 2027 (sí la carpeta PRODUCCION)
        process.env.TALLER_AGENDA_OPERACION = '1';
        r = await salud();
        assert.deepEqual(r.pieza('agenda-operacion'), { id: 'agenda-operacion', nombre: 'Agenda de instalaciones (Operación)', estado: 'ok', mensaje: 'Todavía no se ha leído ningún mes' });
        assert.equal(r.pieza('anio-taller').mensaje, 'Falta 2027 en TALLER_PRODUCCION_POR_ANIO: se enseña vacío');
        assert.deepEqual(bandera(r), { nombre: 'TALLER_AGENDA_OPERACION', encendida: true });
        globalThis.fetch = puertaDeMentira();
        hoja._ponerSheetsParaPrueba(hojaPorMes({}));
        await hoja.leerCalendarioMes('ENERO', 2027);
        assert.equal((await salud()).pieza('agenda-operacion').mensaje, 'ENERO 2027 leído a las 12:00 (14 visitas)');
        // El corte de la puerta no es el de TALLER_AGENDA_DESDE: la lectura falla y la pieza lo dice, sin el valor
        S._olvidarAgendaOperacion();
        globalThis.fetch = puertaDeMentira((url) => respuesta(200, { ...conLaMuestraCuerpo(url), corte: '2027-01-31' }));
        hoja._ponerSheetsParaPrueba(hojaPorMes({}));
        await assert.rejects(() => hoja.leerCalendarioMes('ENERO', 2027), /Operación no respondió \(agenda\)/);
        r = await salud();
        assert.equal(r.pieza('agenda-operacion').estado, 'mal');
        assert.match(r.pieza('agenda-operacion').mensaje, /TALLER_AGENDA_DESDE/);
        assert.ok(!r.texto.includes('2027-01-31') && !r.texto.includes(LLAVE) && !r.texto.includes('ejemplo.invalid'), 'sin valores');
        // A los 10 min ya no es reciente, pero el corte sigue sin cuadrar: aviso
        mock.timers.setTime(Date.now() + 11 * MIN);
        r = await salud();
        assert.equal(r.pieza('agenda-operacion').estado, 'aviso');
        assert.match(r.pieza('agenda-operacion').mensaje, /el corte de la puerta no es el de TALLER_AGENDA_DESDE/);
        // Sin OPERACION_URL: mal, con el nombre de la variable
        delete process.env.OPERACION_URL;
        r = await salud();
        assert.equal(r.pieza('agenda-operacion').estado, 'mal');
        assert.match(r.pieza('agenda-operacion').mensaje, /OPERACION_URL/);
    } finally {
        await s.cerrar();
    }
});

/*
 * Revisión 2 (contrato-1): el Taller decide por MES (fuenteDelMes) y no tiene mes «mixto» (§9.5). Con un corte que no es el
 * domingo de inicio de un mes operativo, la puerta sirve ese mes desde el corte (cubreDesde, §6.2), pero el Taller lo deja
 * en la hoja o vacío. No se construye el mes mixto: solo se hace visible, en el registro y en /salud, sin el valor.
 */
test('revisión 2 · un corte a medio mes operativo se ve en /salud y en el registro (sin el valor); el corte del plan no avisa', async () => {
    const hoy = reloj(Date.parse('2027-01-05T18:00:00Z')); // martes 5-ene-2027, 12:00 en México
    const AVISO = 'TALLER_AGENDA_DESDE no es el domingo de inicio de un mes operativo';
    for (const desde of ['2027-01-04', '2027-01-10']) {
        S._olvidarAgendaOperacion();
        A._olvidarAvisos();
        avisos.length = 0;
        const env = { ...ENV, TALLER_AGENDA_DESDE: desde };
        // Lo que ya hacía: ENERO no se le pide a la puerta (vacío sin libro 2027) y FEBRERO sí
        assert.equal(A.fuenteDelMes(2027, 1, env, hoy), 'vacio', desde);
        assert.equal(A.fuenteDelMes(2027, 2, env, hoy), 'operacion', desde);
        // El registro lo dice UNA vez, con el mes que se pierde y sin el valor
        A.agendaDesdeTaller(env);
        const delRegistro = avisos.filter((a) => a.includes(AVISO));
        assert.equal(delRegistro.length, 1, `${desde}: un aviso en el registro`);
        assert.match(delRegistro[0], /ENERO 2027 no sale de la agenda sino vacío/);
        // /salud: aviso aunque FEBRERO se lea bien (antes quedaba «ok»)
        assert.equal(A.avisoCorteAMedioMes(env).startsWith(AVISO), true);
        let pieza = S.piezaAgendaOperacion({ env, ahora: hoy });
        assert.equal(pieza.estado, 'aviso', desde);
        assert.match(pieza.mensaje, /ENERO 2027 no sale de la agenda sino vacío/);
        await S.leerMesDeOperacion(2027, 2, { env, fetchFn: puertaDeMentira((url) => respuesta(200, { ...conLaMuestraCuerpo(url), corte: desde })), ahora: hoy });
        pieza = S.piezaAgendaOperacion({ env, ahora: hoy });
        assert.equal(pieza.estado, 'aviso', `${desde}: FEBRERO leído y la pieza sigue en aviso`);
        assert.match(pieza.mensaje, /^FEBRERO 2027 leído a las 12:00 \(14 visitas\) · TALLER_AGENDA_DESDE no es el domingo/);
        // En ensayo también se ve (antes de encender)
        assert.match(S.piezaAgendaOperacion({ env: { ...env, TALLER_AGENDA_OPERACION: 'ensayo' }, ahora: hoy }).mensaje, /ENERO 2027 no sale de la agenda/);
        for (const t of [pieza.mensaje, ...avisos]) assert.ok(!t.includes(desde), `${desde}: sin el valor de la variable`);
    }
    // El corte alterno del 27-dic (§9.5): DICIEMBRE sigue saliendo de la hoja 026 y la última semana no se ve
    const alterno = { ...ENV, TALLER_AGENDA_DESDE: '2026-12-27' };
    assert.equal(A.fuenteDelMes(2026, 12, alterno, hoy), 'hoja');
    assert.match(A.avisoCorteAMedioMes(alterno), /DICIEMBRE 2026 no sale de la agenda sino de la hoja CALENDARIO/);
    assert.equal(S.piezaAgendaOperacion({ env: alterno, ahora: hoy }).estado, 'aviso');
    // El corte del plan (y cualquier domingo de inicio de mes operativo) no avisa nada nuevo
    S._olvidarAgendaOperacion();
    A._olvidarAvisos();
    avisos.length = 0;
    for (const desde of [undefined, '2027-01-03', '2027-01-31']) {
        const env = desde ? { ...ENV, TALLER_AGENDA_DESDE: desde } : ENV;
        assert.equal(A.avisoCorteAMedioMes(env), null, String(desde));
        A.agendaDesdeTaller(env);
        assert.deepEqual(S.piezaAgendaOperacion({ env, ahora: hoy }), { id: 'agenda-operacion', nombre: 'Agenda de instalaciones (Operación)', estado: 'ok', mensaje: 'Todavía no se ha leído ningún mes' });
    }
    assert.ok(!avisos.some((a) => a.includes(AVISO)));
    // Apagada: sin pieza, sin aviso en el registro y fuenteDelMes como en el PR #28
    const apagada = { TALLER_AGENDA_DESDE: '2027-01-04' };
    assert.equal(S.piezaAgendaOperacion({ env: apagada, ahora: hoy }), null);
    assert.equal(A.fuenteDelMes(2027, 1, apagada, hoy), 'vacio');
    assert.equal(A.fuenteDelMes(2026, 12, apagada, hoy), 'hoja');
    assert.ok(!avisos.some((a) => a.includes(AVISO)), 'apagada no avisa nada nuevo');
});
