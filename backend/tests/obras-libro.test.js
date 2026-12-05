/**
 * Frente 09 (noche del 4 al 5-dic-2026) · Obras de 2027 con letra, EXTENSIVO, entregado y cancelado desde el bloque `libro`
 * de cada pedido de Operación (TALLER_LIBRO_OBRAS). Contrato del libro de obras, §5.3.
 *
 * Sin base, sin Operación y sin Drive: la puerta es un fetch de mentira, la base un repositorio en memoria (con las marcas
 * de quién cerró cada obra) y Drive un cliente que anota qué se le pidió. Solo muestras genéricas.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
console.error = () => {};

const VARIABLES = ['TALLER_LIBRO_OBRAS', 'TALLER_OBRAS_DESDE_OPERACION', 'TALLER_OBRAS_DESDE', 'TALLER_INDICE_POR_ANIO', 'OPERACION_URL',
    'LLAVE_HACIA_OPERACION', 'CALIDAD_AVAL_CIERRA', 'PANEL_CALIDAD', 'CALIDAD_DEFECTO_REABRE'];
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
for (const v of VARIABLES) delete process.env[v];

const O = await import('../src/services/obrasOperacion.service.js');
const E = await import('./_obrasLibroEscenario.js');
const drive = await import('../src/services/googleDrive.service.js');
const { ProduccionProyecto } = await import('../src/models/index.js');

const aqui = path.dirname(fileURLToPath(import.meta.url));
const FOTO_DE_HOY = JSON.parse(fs.readFileSync(path.join(aqui, 'obras-libro-apagado.json'), 'utf8'));

beforeEach(() => { for (const v of VARIABLES) delete process.env[v]; });

const BASE = { OPERACION_URL: 'https://operacion.prueba', LLAVE_HACIA_OPERACION: 'llave-de-prueba', TALLER_OBRAS_DESDE_OPERACION: '1' };
const CON_LIBRO = { ...BASE, TALLER_LIBRO_OBRAS: '1' };

/** Una obra de la base en memoria con `update` (como la instancia de Sequelize). */
const obraEnBase = (x = {}) => {
    const o = {
        id: 70, nombre: 'CLIENTE 1 | CONTACTO / CIUDAD - OBRA 1 / B', spreadsheet_row_id: 'OPE_ckobra0001', fecha_entrada: '2027-01-05',
        fecha_limite: '2027-01-21', tipo_proyecto: 'B', es_extensivo: false, es_premium: false, etapa_actual: 'diseno', activo: true,
        drive_folder_id: 'carpeta-produccion-1', fecha_completado: null, manufactura_completado: false, herreria_completado: false,
        instalacion_completado_en: null, ...x
    };
    Object.defineProperty(o, 'update', { enumerable: false, configurable: true, writable: true, value: async (c) => Object.assign(o, c) });
    return o;
};

/** Un repositorio con UNA obra ya creada (y sus marcas del libro). */
const repoConObra = (obra, marcas = { completo: false, desactivo: false }) => {
    const repo = E.repoEnMemoria();
    repo.obras.set(obra.spreadsheet_row_id, obra);
    repo.marcasLibro.set(obra.id, { ...marcas });
    return repo;
};

const guardar = (pedido, repo, env = CON_LIBRO, cuenta = {}) => O.guardarObraDePedido(O.obraDePedido(pedido, { env }).obra, repo, cuenta);

/* ───────────── 1. apagada = el #28 tal cual ───────────── */

test('apagada: la bandera no existe para nadie (no corre, no pide el libro, la marca y las obras son las de hoy)', async () => {
    assert.equal(O.libroObras(), false);
    assert.equal(O.libroObras({ TALLER_LIBRO_OBRAS: '1' }), true);
    assert.equal(O.libroObras({ TALLER_LIBRO_OBRAS: 'no' }), false);
    // El mismo escenario (con el bloque `libro` en cada pedido) da exactamente lo que guardamos con el código del #28
    const { repo, foto } = await E.correrEscenario(O, BASE);
    const { generado, ...hoy } = FOTO_DE_HOY;
    assert.ok(generado);
    assert.deepEqual(JSON.parse(JSON.stringify(foto)), hoy);
    assert.equal(repo.marcasLibro.size, 0, 'no se anota nada del libro');
    assert.ok(foto.llamadas.every((u) => !u.includes('con=libro')), 'la llamada es la del #28');
});

test('apagada: con el bloque `libro` presente, la obra de un pedido es la del #28 (ni letra, ni EXTENSIVO, ni ID 3G del libro)', () => {
    for (const n of [1, 2, 3, 4, 5, 8]) {
        const conBloque = E.primeraPasada().find((p) => p.id === `ckobra000${n}`);
        const { libro, ...sinBloque } = conBloque;
        assert.ok(libro, `el pedido ${n} trae su bloque`);
        assert.deepEqual(O.obraDePedido(conBloque), O.obraDePedido(sinBloque));
        assert.deepEqual(O.obraDePedido(conBloque, { env: BASE }), O.obraDePedido(sinBloque, { env: BASE }));
        assert.equal(O.obraDePedido(conBloque).obra.libro, undefined);
    }
});

test('apagada: /salud dice lo mismo que el #28', async () => {
    assert.equal(O.piezaObrasOperacion({}), null);
    await O.vueltaObrasOperacion({ env: BASE, fetchFn: E.fetchDeMentira([E.primeraPasada()]).fn, repo: E.repoEnMemoria() });
    assert.deepEqual(O.piezaObrasOperacion(BASE), {
        id: 'obras-operacion', nombre: 'Obras nuevas desde los pedidos de Operación', estado: 'ok',
        mensaje: 'Última vuelta: 8 pedidos leídos, 8 obras nuevas, 0 actualizadas'
    });
});

/* ───────────── 2. encendida: qué se toma del libro ───────────── */

test('encendida: la llamada pide `con=libro` y la primera vuelta relee desde el principio para tomar el libro de lo que ya existe', async () => {
    const repo = E.repoEnMemoria();
    await repo.guardarMarca({ desde: '2027-01-10T10:00:00.000Z', despues: 'ckalgo' }); // marca de una vuelta sin libro
    const { fn, llamadas } = E.fetchDeMentira([[], []]);
    await O.sincronizarObrasOperacion({ env: CON_LIBRO, fetchFn: fn, repo });
    assert.equal(llamadas[0], 'https://operacion.prueba/api/sistemas/v1/pedidos/cambios?desde=2026-12-01&limite=50&con=libro');
    assert.deepEqual(repo.marcas.at(-1), { desde: '2027-01-06T10:00:00.000Z', despues: null, conLibro: true });
    // La siguiente ya sigue desde su marca
    await O.sincronizarObrasOperacion({ env: CON_LIBRO, fetchFn: fn, repo });
    assert.equal(llamadas[1], 'https://operacion.prueba/api/sistemas/v1/pedidos/cambios?desde=2027-01-06T10%3A00%3A00.000Z&limite=50&con=libro');
    // Si se vuelve a apagar, la marca pierde «conLibro» (al encenderla otra vez relee) y la llamada es la del #28
    const { fn: fn2, llamadas: ll2 } = E.fetchDeMentira([[]]);
    await O.sincronizarObrasOperacion({ env: BASE, fetchFn: fn2, repo });
    assert.equal(ll2[0], 'https://operacion.prueba/api/sistemas/v1/pedidos/cambios?desde=2027-01-07T10%3A00%3A00.000Z&limite=50');
    assert.deepEqual(repo.marcas.at(-1), { desde: '2027-01-06T10:00:00.000Z', despues: null });
});

test('encendida: letra B → tipo B y los plazos de B (como la columna K)', () => {
    const { obra } = O.obraDePedido(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B' })), { env: CON_LIBRO });
    assert.equal(obra.tipo_proyecto, 'B');
    assert.equal(O.obraDePedido(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: ' c ' })), { env: CON_LIBRO }).obra.tipo_proyecto, 'C');
    assert.equal(O.obraDePedido(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'Z' })), { env: CON_LIBRO }).obra.tipo_proyecto, null);
    // En un MTO o GTIA manda el tipo del pedido (la letra es solo de los NUEVO)
    assert.equal(O.obraDePedido(E.pedidoConLibro(1, { tipo: 'MANTENIMIENTO' }, E.bloqueLibro(1, { letra: 'B' })), { env: CON_LIBRO }).obra.tipo_proyecto, 'MTO');
    // Los plazos de cada etapa salen del tipo, como con la K: B = 2 días en diseño, 13 hasta instalación; C = 1 y 6
    const plazo = (tipo, etapa) => ProduccionProyecto.build({ nombre: 'OBRA 1', tipo_proyecto: tipo, etapa_actual: etapa, fecha_entrada: '2027-01-05' }).getEstadoRetraso().tiempoPermitido;
    assert.equal(plazo(obra.tipo_proyecto, 'diseno'), 2);
    assert.equal(plazo(obra.tipo_proyecto, 'instalacion'), 13);
    assert.equal(plazo('C', 'diseno'), 1);
    assert.equal(plazo(null, 'diseno'), null, 'sin letra (el #28): sin plazo');
});

test('encendida: un MTO con EXTENSIVO entra a producción; PREMIUM y lo demás como la columna J', async () => {
    const libro = (tipo, producto) => O.obraDePedido(E.pedidoConLibro(2, { tipo }, E.bloqueLibro(2, { producto })), { env: CON_LIBRO }).obra.libro;
    assert.deepEqual([libro('MANTENIMIENTO', 'EXTENSIVO').extensivo, libro('MANTENIMIENTO', 'EXTENSIVO').premium], [true, false]);
    assert.deepEqual([libro('GARANTIA', 'extensivo').extensivo, libro('GARANTIA', 'PREMIUM').premium], [true, true]);
    assert.equal(libro('MANTENIMIENTO', 'BASICO').extensivo, false);
    assert.equal(libro('NUEVO', 'EXTENSIVO').extensivo, false, 'en un NUEVO la J no cuenta (siempre entra a producción)');
    assert.equal(libro('MANTENIMIENTO', null).extensivo, false);

    const repo = E.repoEnMemoria();
    assert.equal(await guardar(E.pedidoConLibro(2, { tipo: 'MANTENIMIENTO' }, E.bloqueLibro(2, { producto: 'EXTENSIVO' })), repo), 'nuevas');
    const obra = repo.obras.get('OPE_ckobra0002');
    assert.deepEqual([obra.tipo_proyecto, obra.es_extensivo, obra.es_premium, obra.etapa_actual], ['MTO', true, false, 'diseno']);

    // Con Drive: el MTO EXTENSIVO busca su carpeta (producción); el que no, pasa directo a Preparado sin carpeta
    const pedidosADrive = [];
    drive._ponerDriveParaPrueba({ files: {
        get: async ({ fileId }) => { pedidosADrive.push(fileId); return { data: { id: fileId, name: 'OBRA 2', trashed: false } }; },
        list: async () => ({ data: { files: [] } })
    } });
    try {
        const conProduccion = obraEnBase({ id: 72, tipo_proyecto: 'MTO', es_extensivo: obra.es_extensivo, drive_folder_id: 'carpeta-produccion-2' });
        assert.equal((await drive.sincronizarProyecto(conProduccion)).success, true);
        assert.deepEqual(pedidosADrive, ['carpeta-produccion-2']);
        const directo = obraEnBase({ id: 73, tipo_proyecto: 'MTO', es_extensivo: false, drive_folder_id: 'carpeta-produccion-3' });
        assert.match((await drive.sincronizarProyecto(directo)).message, /no requiere carpeta/);
        assert.deepEqual(pedidosADrive, ['carpeta-produccion-2'], 'el no extensivo ni abre Drive');
    } finally {
        drive._ponerDriveParaPrueba(null);
    }
});

test('encendida: entregado → completado (al crearla o después); si ya estaba completada no se toca', async () => {
    // Nace entregada: «completado», como un renglón nuevo con la E marcada; queda anotado que la cerró el libro
    const repo = E.repoEnMemoria();
    const cuenta = {};
    await guardar(E.pedidoConLibro(4, {}, E.bloqueLibro(4, { letra: 'C', entregado: true })), repo, CON_LIBRO, cuenta);
    const nueva = repo.obras.get('OPE_ckobra0004');
    assert.equal(nueva.etapa_actual, 'completado');
    assert.deepEqual(repo.marcasLibro.get(nueva.id), { completo: true, desactivo: false });
    assert.equal(cuenta.completadas, 1);

    // Ya existía en producción: pasa a «completado» con su fecha
    const obra = obraEnBase({ etapa_actual: 'produccion' });
    const repo2 = repoConObra(obra);
    assert.equal(await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B', entregado: true })), repo2), 'actualizadas');
    assert.equal(obra.etapa_actual, 'completado');
    assert.ok(obra.fecha_completado instanceof Date);
    assert.deepEqual(repo2.marcasLibro.get(obra.id), { completo: true, desactivo: false });

    // La cerró el Taller (sus terminales) antes que el libro: no se toca ni se anota
    const cerrada = obraEnBase({ etapa_actual: 'completado', fecha_completado: new Date('2027-01-15T12:00:00Z') });
    const repo3 = repoConObra(cerrada);
    assert.equal(await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B', entregado: true })), repo3), 'iguales');
    assert.equal(cerrada.fecha_completado.toISOString(), '2027-01-15T12:00:00.000Z');
    assert.deepEqual(repo3.marcasLibro.get(cerrada.id), { completo: false, desactivo: false });
});

test('encendida: desmarcado → regresa a su etapa si la cerró el libro; si la cerró el Taller, el libro no la reabre', async () => {
    // La cerró el libro: regresa a «diseño», como la E desmarcada
    const obra = obraEnBase({ etapa_actual: 'completado', fecha_completado: new Date() });
    const repo = repoConObra(obra, { completo: true, desactivo: false });
    const cuenta = {};
    assert.equal(await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B', entregado: false })), repo, CON_LIBRO, cuenta), 'actualizadas');
    assert.deepEqual([obra.etapa_actual, obra.fecha_completado], ['diseno', null]);
    assert.deepEqual(repo.marcasLibro.get(obra.id), { completo: false, desactivo: false });
    assert.equal(cuenta.reabiertas, 1);

    // Con manufactura y herrería terminadas, la recuperación de siempre la deja en Preparado
    const terminada = obraEnBase({ etapa_actual: 'completado', fecha_completado: new Date(), manufactura_completado: true, herreria_completado: true });
    await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B' })), repoConObra(terminada, { completo: true, desactivo: false }));
    assert.equal(terminada.etapa_actual, 'instalacion');
    assert.ok(terminada.instalacion_completado_en instanceof Date);

    // La cerró el Taller: el libro (todavía sin entregar) no la reabre
    const delTaller = obraEnBase({ etapa_actual: 'completado', fecha_completado: new Date('2027-01-15T12:00:00Z') });
    const repo3 = repoConObra(delTaller);
    assert.equal(await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B' })), repo3), 'iguales');
    assert.equal(delTaller.etapa_actual, 'completado');
});

test('encendida: cancelado → desactivada, nunca borrada; descancelada vuelve; cancelada sin obra no se crea', async () => {
    const obra = obraEnBase({ etapa_actual: 'compras' });
    const repo = repoConObra(obra);
    const cuenta = {};
    assert.equal(await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B', cancelado: true, entregado: true })), repo, CON_LIBRO, cuenta), 'actualizadas');
    assert.equal(obra.activo, false);
    assert.equal(obra.etapa_actual, 'compras', 'cancelada no se cierra: solo sale de las TV');
    assert.equal(repo.obras.get('OPE_ckobra0001'), obra, 'sigue en la base');
    assert.deepEqual(repo.marcasLibro.get(obra.id), { completo: false, desactivo: true });
    assert.equal(cuenta.desactivadas, 1);
    // Otra vuelta igual: nada
    assert.equal(await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B', cancelado: true })), repo), 'iguales');
    // Se descancela: vuelve, como el renglón que reaparece
    assert.equal(await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B' })), repo, CON_LIBRO, cuenta), 'actualizadas');
    assert.equal(obra.activo, true);
    assert.equal(cuenta.reactivadas, 1);
    assert.deepEqual(repo.marcasLibro.get(obra.id), { completo: false, desactivo: false });

    // Inactiva por otra razón (no fue el libro): el libro no la revive
    const inactiva = obraEnBase({ activo: false });
    const repo2 = repoConObra(inactiva);
    assert.equal(await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B' })), repo2), 'iguales');
    assert.equal(inactiva.activo, false);

    // Cancelada antes de que el Taller la viera: no se crea
    const repo3 = E.repoEnMemoria();
    assert.equal(await guardar(E.pedidoConLibro(5, {}, E.bloqueLibro(5, { cancelado: true })), repo3), 'canceladas');
    assert.equal(repo3.obras.size, 0);
});

test('encendida: un CORREGIR PEDIDO (mismo pedido, otro producto o letra) actualiza la MISMA obra', async () => {
    const repo = E.repoEnMemoria();
    await guardar(E.pedidoConLibro(8, { tipo: 'MANTENIMIENTO' }, E.bloqueLibro(8, { producto: 'BASICO' })), repo);
    assert.equal(repo.obras.get('OPE_ckobra0008').es_extensivo, false);
    assert.equal(await guardar(E.pedidoConLibro(8, { tipo: 'MANTENIMIENTO' }, E.bloqueLibro(8, { producto: 'EXTENSIVO' })), repo), 'actualizadas');
    assert.equal(repo.obras.size, 1);
    assert.equal(repo.obras.get('OPE_ckobra0008').es_extensivo, true);
    // Y de regreso (la corrección quita el EXTENSIVO)
    await guardar(E.pedidoConLibro(8, { tipo: 'MANTENIMIENTO' }, E.bloqueLibro(8, { producto: 'PLUS' })), repo);
    assert.equal(repo.obras.get('OPE_ckobra0008').es_extensivo, false);
    // Un NUEVO al que se le corrige la letra
    await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B' })), repo);
    await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'C' })), repo);
    assert.equal(repo.obras.size, 2);
    assert.equal(repo.obras.get('OPE_ckobra0001').tipo_proyecto, 'C');
});

test('encendida: `libro: null` (o sin la llave) = la obra del #28; el ID 3G del libro se guarda como dato sin pisar otro', async () => {
    const conNull = E.pedidoConLibro(6, { tipo: 'MANTENIMIENTO' }, null);
    const { libro, ...sinLlave } = conNull;
    assert.equal(libro, null);
    assert.deepEqual(O.obraDePedido(conNull, { env: CON_LIBRO }), O.obraDePedido(sinLlave, { env: BASE }));
    // Sin la llave (la puerta de Operación apagada) es la obra del #28, marcada para no borrar la letra que ya tenga
    assert.deepEqual(O.obraDePedido(sinLlave, { env: CON_LIBRO }), { obra: { ...O.obraDePedido(sinLlave, { env: BASE }).obra, sinLibro: true } });
    const repo = E.repoEnMemoria();
    assert.equal(await guardar(conNull, repo), 'nuevas');
    const obra = repo.obras.get('OPE_ckobra0006');
    assert.deepEqual([obra.etapa_actual, obra.es_extensivo, obra.activo], ['diseno', false, true]);
    assert.equal(repo.marcasLibro.size, 0);

    // ID 3G: el del libro si el pedido no trae `obra`; si la trae, manda la del pedido (el #28); nunca uno mal formado
    assert.equal(O.obraDePedido(E.pedidoConLibro(1, {}, E.bloqueLibro(1)), { env: CON_LIBRO }).obra.obraId, '3G-27-0001');
    assert.equal(O.obraDePedido(E.pedidoConLibro(1, { obra: '3G-27-0009' }, E.bloqueLibro(1)), { env: CON_LIBRO }).obra.obraId, '3G-27-0009');
    assert.equal(O.obraDePedido(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { id3g: 'no-es-id' })), { env: CON_LIBRO }).obra.obraId, null);
    const repo2 = E.repoEnMemoria();
    await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1)), repo2);
    const id = repo2.obras.get('OPE_ckobra0001').id;
    assert.equal(repo2.ids.get(id), '3G-27-0001');
    await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { id3g: '3G-27-0002' })), repo2);
    assert.equal(repo2.ids.get(id), '3G-27-0001', 'no pisa uno distinto');
});

test('encendida: si la obra no se pudo guardar, la siguiente vuelta la cierra igual (primero se anota que fue el libro)', async () => {
    const obra = obraEnBase({ etapa_actual: 'produccion' });
    let falla = true;
    Object.defineProperty(obra, 'update', { value: async (c) => { if (falla) { falla = false; throw new Error('base caída'); } Object.assign(obra, c); } });
    const repo = repoConObra(obra);
    const p = E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B', entregado: true }));
    await assert.rejects(() => guardar(p, repo), /base caída/);
    assert.equal(obra.etapa_actual, 'produccion');
    assert.deepEqual(repo.marcasLibro.get(obra.id), { completo: true, desactivo: false });
    assert.equal(await guardar(p, repo), 'actualizadas');
    assert.equal(obra.etapa_actual, 'completado');
    // Y si después se desmarca, regresa (sabe que la cerró el libro)
    await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, { letra: 'B' })), repo);
    assert.equal(obra.etapa_actual, 'diseno');
});

test('encendida: el escenario completo de dos vueltas', async () => {
    const { repo, foto } = await E.correrEscenario(O, CON_LIBRO);
    const o = (n) => repo.obras.get(`OPE_ckobra000${n}`);
    assert.equal(repo.obras.size, 7, 'el 5 (cancelado sin obra) no se creó');
    assert.equal(o(5), undefined);
    assert.deepEqual([o(1).tipo_proyecto, o(1).etapa_actual], ['B', 'completado'], 'entregada en la segunda vuelta');
    assert.deepEqual([o(2).es_extensivo, o(2).activo], [true, false], 'EXTENSIVO y luego cancelada');
    assert.deepEqual([o(3).tipo_proyecto, o(3).es_premium, o(3).es_extensivo], ['GTIA', true, false]);
    assert.deepEqual([o(4).tipo_proyecto, o(4).etapa_actual, o(4).fecha_completado], ['C', 'diseno', null], 'nació entregada y se desmarcó');
    assert.deepEqual([o(6).es_extensivo, o(7).es_extensivo], [false, false], 'sin bloque: como el #28');
    assert.deepEqual([o(8).es_extensivo, o(8).nombre], [true, 'CLIENTE 8 | CONTACTO / CIUDAD - OBRA 8 / MTO'], 'CORREGIR PEDIDO');
    assert.deepEqual(foto.resultados.map((r) => [r.nuevas, r.actualizadas, r.canceladas, r.completadas, r.reabiertas, r.desactivadas, r.sinBloque]), [
        [7, 0, 1, 1, 0, 0, 1],
        [0, 4, 0, 1, 1, 1, 0]
    ]);
    assert.ok(foto.llamadas.every((u) => u.endsWith('&con=libro')));
});

test('2027 nunca toca lo de 2026: la obra del ÍNDICE 2026 («MES_fila») con el mismo ID 3G no se cierra, ni se cancela, ni se repite', async () => {
    const de2026 = obraEnBase({ id: 40, spreadsheet_row_id: 'ENERO_9', etapa_actual: 'produccion', tipo_proyecto: 'A' });
    const repo = repoConObra(de2026);
    repo.ids.set(40, '3G-27-0001');
    const antes = JSON.stringify(de2026);
    for (const bloque of [{ entregado: true }, { cancelado: true }, { letra: 'C', producto: 'EXTENSIVO' }, {}]) {
        const r = await guardar(E.pedidoConLibro(1, {}, E.bloqueLibro(1, bloque)), repo);
        assert.ok(['yaExiste', 'canceladas'].includes(r), `${JSON.stringify(bloque)} → ${r}`);
    }
    assert.equal(JSON.stringify(de2026), antes, 'la obra de 2026 quedó idéntica');
    assert.deepEqual(repo.marcasLibro.get(40), { completo: false, desactivo: false });
    assert.equal(repo.obras.size, 1, 'no nació la obra repetida');
    // Y un pedido de 2026 (antes del 3-ene-2027) con su bloque no es obra de Operación: lo sigue llevando el ÍNDICE
    assert.equal(O.obraDePedido(E.pedidoConLibro(1, { fechas: { pedido: '2027-01-02' } }, E.bloqueLibro(1, { entregado: true })), { env: CON_LIBRO }).motivo, 'antes');
});

test('/salud con el libro: dice lo que hizo, avisa si Operación no manda el bloque y si falta la otra bandera', async () => {
    assert.equal(O.piezaObrasOperacion({ TALLER_LIBRO_OBRAS: '1' }).estado, 'aviso', 'sola no hace nada');
    await O.vueltaObrasOperacion({ env: CON_LIBRO, fetchFn: E.fetchDeMentira([E.primeraPasada()]).fn, repo: E.repoEnMemoria() });
    assert.deepEqual(O.piezaObrasOperacion(CON_LIBRO), {
        id: 'obras-operacion', nombre: 'Obras nuevas desde los pedidos de Operación', estado: 'ok',
        mensaje: 'Última vuelta: 8 pedidos leídos, 7 obras nuevas, 0 actualizadas · libro: 1 entregadas, 0 reabiertas, 1 canceladas'
    });
    // La puerta de Operación no manda el bloque (LIBRO_OBRAS_PUERTA apagada): ningún pedido trae la llave
    const sinLlave = E.primeraPasada().map(({ libro, ...p }) => p);
    await O.vueltaObrasOperacion({ env: CON_LIBRO, fetchFn: E.fetchDeMentira([sinLlave]).fn, repo: E.repoEnMemoria() });
    const pieza = O.piezaObrasOperacion(CON_LIBRO);
    assert.equal(pieza.estado, 'aviso');
    assert.match(pieza.mensaje, /LIBRO_OBRAS_PUERTA/);
});

test('/salud: TALLER_LIBRO_OBRAS sale en la lista de banderas, apagada por omisión; las de antes siguen igual', async () => {
    const { banderasPlanta } = await import('../src/utils/revisarConfig.js');
    const lista = await banderasPlanta();
    assert.deepEqual(lista.find((b) => b.nombre === 'TALLER_LIBRO_OBRAS'), { nombre: 'TALLER_LIBRO_OBRAS', encendida: false });
    assert.deepEqual(lista.slice(-4).map((b) => b.nombre),
        ['TALLER_OBRAS_DESDE_OPERACION', 'TALLER_CARPETA_ESTABLE', 'TALLER_AGENDA_OPERACION', 'TALLER_LIBRO_OBRAS']);
    assert.equal(new Set(lista.map((b) => b.nombre)).size, lista.length, 'sin nombres repetidos');
    process.env.TALLER_LIBRO_OBRAS = '1';
    assert.equal((await banderasPlanta()).find((b) => b.nombre === 'TALLER_LIBRO_OBRAS').encendida, true);
    // Solo el nombre y si está encendida: nunca el valor
    assert.ok((await banderasPlanta()).every((b) => Object.keys(b).join() === 'nombre,encendida'));
});

/* ───────────── 3. la puerta del libro apagada un rato (revisión del 5-dic) ───────────── */

/** Una vuelta cada 10 minutos contra la Operación de mentira; devuelve lo que dijo /salud después. */
const vueltaCon = async (op, repo) => {
    op.avanza(10);
    const r = await O.vueltaObrasOperacion({ env: CON_LIBRO, fetchFn: op.fetchFn, repo });
    return { r, salud: O.piezaObrasOperacion(CON_LIBRO) };
};

test('sin la llave `libro` (no es lo mismo que `libro: null`), la letra que ya tiene la obra se queda', () => {
    const existente = obraEnBase({ tipo_proyecto: 'B' });
    const sinLlave = (x) => { const { libro, ...p } = E.pedidoConLibro(1, x, null); return p; };
    assert.deepEqual(O.cambiosDeObra(existente, O.obraDePedido(sinLlave({}), { env: CON_LIBRO }).obra), {});
    // `libro: null` = el pedido no tiene obra en el libro: como el #28
    assert.deepEqual(O.cambiosDeObra(existente, O.obraDePedido(E.pedidoConLibro(1, {}, null), { env: CON_LIBRO }).obra), { tipo_proyecto: null });
    // El tipo del pedido sigue mandando (un CORREGIR PEDIDO a MTO)
    assert.deepEqual(O.cambiosDeObra(existente, O.obraDePedido(sinLlave({ tipo: 'MANTENIMIENTO' }), { env: CON_LIBRO }).obra), { tipo_proyecto: 'MTO' });
    // Apagada: el #28 tal cual
    assert.deepEqual(O.cambiosDeObra(existente, O.obraDePedido(sinLlave({}), { env: BASE }).obra), { tipo_proyecto: null });
});

test('la puerta del libro se apaga un rato: la letra no se borra, /salud avisa todo el rato y al volver llega lo que el libro marcó', async () => {
    const op = E.operacionDeMentira();
    const repo = E.repoEnMemoria();
    const o = (n) => repo.obras.get(`OPE_ckobra000${n}`);
    op.puerta = true;
    op.pon(1, {}, E.bloqueLibro(1, { letra: 'B', actualizado: '2027-01-05T11:00:00.000Z' }), '2027-01-05T11:00:00.000Z');
    op.pon(3, {}, E.bloqueLibro(3, { letra: 'C', actualizado: '2027-01-05T11:02:00.000Z' }), '2027-01-05T11:02:00.000Z');
    assert.equal((await vueltaCon(op, repo)).salud.estado, 'ok');
    assert.deepEqual([o(1).tipo_proyecto, o(3).tipo_proyecto, o(3).etapa_actual], ['B', 'C', 'diseno']);

    // Se apaga LIBRO_OBRAS_PUERTA. En la caída el pedido 1 cambia de carpeta y la tableta marca entregado el 3 en el libro
    // (eso mueve libro.actualizado, no el cambio del pedido)
    op.puerta = false;
    const p1 = op.pedidos.get('ckobra0001');
    p1.pedidoCambio = new Date(op.ahora.getTime() + 60000);
    p1.carpetas = { ...p1.carpetas, produccionId: 'carpeta-produccion-1b' };
    op.pedidos.get('ckobra0003').libro = E.bloqueLibro(3, { letra: 'C', entregado: true, actualizado: new Date(op.ahora.getTime() + 2 * 60000).toISOString() });
    const caida = await vueltaCon(op, repo);
    assert.equal(caida.r.leidos, 1);
    assert.equal(o(1).tipo_proyecto, 'B', 'el pedido llegó sin la llave `libro`: la letra se queda');
    assert.equal(o(1).drive_folder_id, 'carpeta-produccion-1b', 'lo del pedido sí se toma');
    assert.equal(caida.salud.estado, 'aviso');
    // Una vuelta sin pedidos también avisa: la puerta del libro contesta 503
    const vacia = await vueltaCon(op, repo);
    assert.equal(vacia.r.leidos, 0);
    assert.equal(vacia.salud.estado, 'aviso');
    assert.match(vacia.salud.mensaje, /LIBRO_OBRAS_PUERTA/);
    assert.equal(o(3).etapa_actual, 'diseno');
    assert.equal((await repo.leerMarca()).libroFaltaDesde, '2027-01-05T11:02:00.000Z', 'desde dónde falta leer con el libro');

    // Vuelve la puerta: se relee desde donde faltó y llega la entrega
    op.puerta = true;
    const vuelve = await vueltaCon(op, repo);
    assert.equal(vuelve.salud.estado, 'ok');
    assert.deepEqual([o(3).etapa_actual, o(3).tipo_proyecto, o(1).tipo_proyecto], ['completado', 'C', 'B']);
    assert.equal((await repo.leerMarca()).libroFaltaDesde, undefined);
    assert.equal((await repo.leerMarca()).conLibro, true);
    assert.equal(repo.obras.size, 2, 'releer no duplica nada');
});

test('TALLER_LIBRO_OBRAS encendida antes que la puerta de Operación: el #28 sigue y, al encender la puerta, relee desde el 1-dic', async () => {
    const op = E.operacionDeMentira();
    const repo = E.repoEnMemoria();
    const o = (n) => repo.obras.get(`OPE_ckobra000${n}`);
    op.pon(1, {}, E.bloqueLibro(1, { letra: 'B', actualizado: '2027-01-05T11:00:00.000Z' }), '2027-01-05T11:00:00.000Z');
    op.pon(2, { tipo: 'MANTENIMIENTO' }, E.bloqueLibro(2, { producto: 'EXTENSIVO', actualizado: '2027-01-05T11:01:00.000Z' }), '2027-01-05T11:01:00.000Z');
    const v1 = await vueltaCon(op, repo);
    const v2 = await vueltaCon(op, repo);
    assert.deepEqual([v1.r.leidos, v2.r.leidos], [2, 0]);
    assert.deepEqual([v1.salud.estado, v2.salud.estado], ['aviso', 'aviso'], 'avisa también en la vuelta vacía');
    assert.deepEqual([o(1).tipo_proyecto, o(2).es_extensivo], [null, false], 'mientras, las obras nacen como en el #28');
    assert.equal((await repo.leerMarca()).libroFaltaDesde, O.LEER_DESDE_POR_OMISION);

    op.puerta = true;
    const antes = op.llamadas.length;
    const v3 = await vueltaCon(op, repo);
    assert.ok(op.llamadas.slice(antes).includes('https://operacion.prueba/api/sistemas/v1/pedidos/cambios?desde=2026-12-01&limite=50&con=libro'));
    assert.deepEqual([o(1).tipo_proyecto, o(2).es_extensivo], ['B', true]);
    assert.equal(v3.salud.estado, 'ok');
    assert.equal(repo.obras.size, 2);
});

test('la pregunta a la puerta del libro: solo con la bandera, una por vuelta; si no contesta, la vuelta sigue y queda pendiente releer', async () => {
    // Apagada: nunca se pregunta (la llamada es la del #28)
    const apagada = E.fetchDeMentira([E.primeraPasada()]);
    await O.sincronizarObrasOperacion({ env: BASE, fetchFn: apagada.fn, repo: E.repoEnMemoria() });
    assert.equal(apagada.preguntas.length, 0);

    const f = E.fetchDeMentira([[], [], []]);
    const repo = E.repoEnMemoria();
    await O.sincronizarObrasOperacion({ env: CON_LIBRO, fetchFn: f.fn, repo });
    assert.deepEqual(f.preguntas, ['https://operacion.prueba/api/sistemas/v1/obras/libro/cambios?limite=1']);
    assert.deepEqual(repo.marcas.at(-1), { desde: '2027-01-06T10:00:00.000Z', despues: null, conLibro: true });

    // Sin red hacia la puerta del libro: los pedidos se leen igual y la marca recuerda desde dónde falta el libro
    const sinRed = async (url) => { if (url.includes('/obras/libro/')) throw new Error('sin red'); return f.fn(url); };
    const r = await O.sincronizarObrasOperacion({ env: CON_LIBRO, fetchFn: sinRed, repo });
    assert.equal(r.libroFalta, true);
    assert.deepEqual(repo.marcas.at(-1), { desde: '2027-01-07T10:00:00.000Z', despues: null, conLibro: true, libroFaltaDesde: '2027-01-06T10:00:00.000Z' });

    // La llave del Taller sin obras.leer (403): /salud lo dice
    const sinAlcance = async (url) => (url.includes('/obras/libro/') ? { ok: false, status: 403, json: async () => ({}) } : f.fn(url));
    await O.vueltaObrasOperacion({ env: CON_LIBRO, fetchFn: sinAlcance, repo });
    assert.match(O.piezaObrasOperacion(CON_LIBRO).mensaje, /obras\.leer/);
    assert.equal((await repo.leerMarca()).libroFaltaDesde, '2027-01-06T10:00:00.000Z', 'se queda el más temprano');
});

/* ───────────── 4. muestras genéricas (repo público) ───────────── */

test('las pruebas del frente solo usan muestras genéricas: sin nombres, teléfonos ni IDs reales', () => {
    for (const archivo of ['obras-libro.test.js', '_obrasLibroEscenario.js', 'obras-libro-apagado.json']) {
        const t = fs.readFileSync(path.join(aqui, archivo), 'utf8');
        for (const tel of t.match(/(?<!\d)\d{10}(?!\d)/g) || []) assert.match(tel, /^46200000\d\d$/, `${archivo}: teléfono ${tel}`);
        for (const id of t.match(/3G-\d{2}-\d{4,5}/g) || []) assert.match(id, /^3G-27-000\d$/, `${archivo}: ID 3G ${id}`);
        assert.equal((t.match(/\b[0-9A-Za-z_-]{28,}\b/g) || []).filter((x) => /\d/.test(x) && /[A-Z]/.test(x) && /[a-z]/.test(x)).length, 0, `${archivo}: algo con forma de ID de Google`);
        for (const [, nombre] of t.matchAll(/["']?nombre["']?\s*:\s*["'`]([^"'`]+)["'`]/g)) {
            // el nombre de la pieza de /salud y los de las banderas no son de nadie
            if (nombre === 'Obras nuevas desde los pedidos de Operación' || /^[A-Z]+(_[A-Z]+)+$/.test(nombre)) continue;
            assert.match(nombre, /^(CLIENTE|OBRA) (\d|\$\{n\})/, `${archivo}: nombre «${nombre}»`);
        }
    }
});
