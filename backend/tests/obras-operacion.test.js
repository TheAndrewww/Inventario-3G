/**
 * Frente 03 (noche del 3-dic-2026) · Obras de 2027 desde los pedidos de Operación (TALLER_OBRAS_DESDE_OPERACION).
 *
 * Sin base, sin Operación y sin Drive: la puerta de Operación es un fetch de mentira, la base es un repositorio en memoria
 * y Drive un cliente que anota qué se le pidió.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
console.error = () => {};

process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.GOOGLE_CREDENTIALS_JSON = '{no-es-json';
for (const v of ['TALLER_OBRAS_DESDE_OPERACION', 'TALLER_OBRAS_DESDE', 'TALLER_INDICE_POR_ANIO', 'TALLER_PRODUCCION_POR_ANIO', 'OPERACION_URL', 'LLAVE_HACIA_OPERACION']) delete process.env[v];

const O = await import('../src/services/obrasOperacion.service.js');
const drive = await import('../src/services/googleDrive.service.js');
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');

const PROD_2026 = '1CsvTpQCIYpgnYn9dJoj9HqGYO-nInsok';

beforeEach(() => {
    for (const v of ['TALLER_OBRAS_DESDE_OPERACION', 'TALLER_OBRAS_DESDE', 'TALLER_INDICE_POR_ANIO', 'OPERACION_URL', 'LLAVE_HACIA_OPERACION']) delete process.env[v];
});

/** Un pedido con la forma del contrato de Operación (pedidosCambios.ts › pedidoDelContrato). */
const pedido = (x = {}) => ({
    id: 'ckpedido0001',
    cambio: '2027-01-05T18:00:00.000Z',
    fuente: 'panel',
    tipo: 'NUEVO',
    situacion: 'en_carpeta',
    espera: null,
    nombre: 'CLIENTE PRUEBA',
    fechas: { pedido: '2027-01-05', ingreso: '2027-01-05T12:00:00-06:00', entregaMaxima: '2027-02-10' },
    carpetas: { nombre: 'CLIENTE PRUEBA | CONTACTO / CIUDAD - VELARIA / A', ventasId: 'carpeta-ventas-x', produccionId: 'carpeta-produccion-x' },
    renglon: null,
    obra: '3G-27-0001',
    pregunta: null,
    ...x
});

/* ───────────── la bandera ───────────── */

test('apagada: no corre nada, /salud no la menciona y la lista de banderas la dice apagada', async () => {
    assert.equal(O.obrasDesdeOperacion(), false);
    assert.equal(O.iniciarObrasOperacion(), false, 'no programa ninguna vuelta');
    assert.equal(O.piezaObrasOperacion(), null);
    const b = (await banderasPlanta()).find((x) => x.nombre === 'TALLER_OBRAS_DESDE_OPERACION');
    assert.deepEqual(b, { nombre: 'TALLER_OBRAS_DESDE_OPERACION', encendida: false });
    assert.equal(O.obrasDesdeOperacion({ TALLER_OBRAS_DESDE_OPERACION: '1' }), true);
    assert.equal(O.piezaObrasOperacion({ TALLER_OBRAS_DESDE_OPERACION: '1' }).estado, 'aviso', 'encendida sin URL ni llave: avisa');
});

/* ───────────── qué pedido es obra ───────────── */

test('un pedido de 2027 es una obra con llave = id del pedido, su ID 3G y su carpeta de PRODUCCIÓN por id', () => {
    const { obra } = O.obraDePedido(pedido());
    assert.deepEqual(obra, {
        llave: 'OPE_ckpedido0001',
        pedidoId: 'ckpedido0001',
        nombre: 'CLIENTE PRUEBA | CONTACTO / CIUDAD - VELARIA / A',
        fecha_entrada: '2027-01-05',
        fecha_limite: '2027-02-10',
        tipo_proyecto: null,
        carpetaId: 'carpeta-produccion-x',
        obraId: '3G-27-0001'
    });
    // El nombre del renglón manda si lo hay; si no hay carpeta, el del cliente
    assert.equal(O.obraDePedido(pedido({ carpetas: null })).obra.nombre, 'CLIENTE PRUEBA');
    assert.equal(O.obraDePedido(pedido({ tipo: 'MANTENIMIENTO' })).obra.tipo_proyecto, 'MTO');
    assert.equal(O.obraDePedido(pedido({ tipo: 'GARANTIA' })).obra.tipo_proyecto, 'GTIA');
    assert.equal(O.obraDePedido(pedido({ obra: 'no-es-id' })).obra.obraId, null);
    assert.equal(O.obraDePedido(pedido({ fechas: { pedido: null, ingreso: '2027-01-04T10:00:00-06:00' } })).obra.fecha_entrada, '2027-01-04');
});

test('no son obra: lo de antes del 3-ene-2027, lo detenido, «el mismo proyecto» y lo que ya viene del ÍNDICE', () => {
    assert.equal(O.obraDePedido(pedido({ fechas: { pedido: '2026-12-20' } })).motivo, 'antes');
    assert.equal(O.obraDePedido(pedido({ fechas: { pedido: '2027-01-02' } })).motivo, 'antes', '1 y 2 de enero son de DICIEMBRE 2026');
    assert.equal(O.obraDePedido(pedido({ fechas: { pedido: '2027-01-03' } })).motivo, undefined);
    assert.equal(O.obraDePedido(pedido({ espera: 'homonimo' })).motivo, 'esperan');
    assert.equal(O.obraDePedido(pedido({ pregunta: { estado: 'mismo_proyecto', modo: 'reemplaza' } })).motivo, 'mismoProyecto');
    assert.equal(O.obraDePedido(pedido({ pregunta: { estado: 'otro_proyecto' } })).motivo, undefined);
    // Renglón en el ÍNDICE 2026 (configurado por omisión): ya lo trae el ÍNDICE
    assert.equal(O.obraDePedido(pedido({ renglon: { anio: 2026, mes: 'DICIEMBRE', fila: 40, nombre: 'X' } })).motivo, 'delIndice');
    // Renglón en un ÍNDICE 2027 que el Taller NO lee: sí entra, con el nombre del renglón
    const r27 = O.obraDePedido(pedido({ renglon: { anio: 2027, mes: 'ENERO', fila: 6, nombre: 'NOMBRE DEL RENGLON' } }));
    assert.equal(r27.obra.nombre, 'NOMBRE DEL RENGLON');
    assert.equal(O.obraDePedido(pedido({ id: '' })).motivo, 'sinId');
    assert.equal(O.obraDePedido(pedido({ nombre: '', carpetas: null })).motivo, 'sinNombre');
    assert.equal(O.obraDePedido(pedido({ fechas: { pedido: '2026-12-20' } }), { desde: '2026-12-01' }).motivo, undefined, 'TALLER_OBRAS_DESDE la mueve');
});

test('un cambio de nombre en Operación renombra la obra; una fecha o carpeta que no viene no borra la que hay', () => {
    const existente = { nombre: 'VIEJO', fecha_entrada: '2027-01-05', fecha_limite: '2027-02-10', tipo_proyecto: null, drive_folder_id: 'carpeta-produccion-x' };
    const { obra } = O.obraDePedido(pedido({ carpetas: { nombre: 'NUEVO', produccionId: 'carpeta-produccion-x' } }));
    assert.deepEqual(O.cambiosDeObra(existente, obra), { nombre: 'NUEVO' });
    const sinDatos = { ...obra, nombre: 'VIEJO', fecha_limite: null, carpetaId: null };
    assert.deepEqual(O.cambiosDeObra(existente, sinDatos), {});
    // Carpeta nueva: la próxima revisión de Drive la toma como primera vez (no avisa la carpeta entera)
    assert.deepEqual(O.cambiosDeObra(existente, { ...sinDatos, carpetaId: 'otra' }), { drive_folder_id: 'otra', drive_sync_at: null });
});

/* ───────────── la vuelta contra Operación ───────────── */

const repoEnMemoria = ({ delIndice = [] } = {}) => {
    const obras = new Map();
    const ids = new Map();
    const marcas = [];
    let marca = null;
    let sig = 1;
    return {
        obras, ids, marcas,
        leerMarca: async () => marca,
        guardarMarca: async (m) => { marca = m; marcas.push(m); },
        buscarObra: async (llave) => obras.get(llave) || null,
        // `delIndice`: obras que ya existen fuera de Operación ({ id, spreadsheet_row_id, obra_id, activo })
        obraActivaConId: async (obraId, llave) => [...delIndice, ...[...obras.values()].map((o) => ({ ...o, obra_id: ids.get(o.id) }))]
            .find((o) => o.activo && o.obra_id === obraId && o.spreadsheet_row_id !== llave) || null,
        crearObra: async (datos) => {
            const o = { id: sig++, ...datos, update: async (c) => Object.assign(o, c) };
            obras.set(datos.spreadsheet_row_id, o);
            return o;
        },
        guardarObraId: async (id, obraId) => { if (!ids.has(id)) ids.set(id, obraId); return 'guardado'; }
    };
};

const fetchDeMentira = (paginas) => {
    const llamadas = [];
    const fn = async (url, opciones) => {
        llamadas.push({ url, headers: opciones.headers });
        const p = paginas[llamadas.length - 1];
        if (typeof p === 'number') return { ok: false, status: p, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => p };
    };
    return { fn, llamadas };
};

const ENV = { OPERACION_URL: 'https://operacion.prueba/', LLAVE_HACIA_OPERACION: 'llave-de-prueba', TALLER_OBRAS_DESDE_OPERACION: '1' };

test('la vuelta: lee por páginas con la llave del Taller, crea las obras y guarda la marca de cada página', async () => {
    const repo = repoEnMemoria();
    const { fn, llamadas } = fetchDeMentira([
        { hayMas: true, siguiente: { desde: '2027-01-05T18:00:00.000Z', despues: 'ckpedido0001' }, pedidos: [pedido(), pedido({ id: 'ckviejo', fechas: { pedido: '2026-12-15' } })] },
        { hayMas: false, siguiente: { desde: '2027-01-06T10:00:00.000Z', despues: null }, pedidos: [pedido({ id: 'ckpedido0002', espera: 'pdf' })] }
    ]);
    const r = await O.sincronizarObrasOperacion({ env: ENV, fetchFn: fn, repo });
    assert.equal(llamadas.length, 2);
    assert.equal(llamadas[0].url, 'https://operacion.prueba/api/sistemas/v1/pedidos/cambios?desde=2026-12-01&limite=50');
    assert.equal(llamadas[1].url, 'https://operacion.prueba/api/sistemas/v1/pedidos/cambios?desde=2027-01-05T18%3A00%3A00.000Z&limite=50&despues=ckpedido0001');
    assert.deepEqual(llamadas[0].headers, { Authorization: 'Bearer llave-de-prueba', 'X-3G-Origen': 'planta', Accept: 'application/json' });
    assert.deepEqual({ leidos: r.leidos, nuevas: r.nuevas, antes: r.antes, esperan: r.esperan, paginas: r.paginas }, { leidos: 3, nuevas: 1, antes: 1, esperan: 1, paginas: 2 });
    assert.equal(repo.marcas.length, 2);
    assert.deepEqual(repo.marcas.at(-1), { desde: '2027-01-06T10:00:00.000Z', despues: null });
    const obra = repo.obras.get('OPE_ckpedido0001');
    assert.equal(obra.drive_folder_id, 'carpeta-produccion-x');
    assert.equal(obra.etapa_actual, 'diseno');
    assert.equal(obra.activo, true);
    assert.equal(repo.ids.get(obra.id), '3G-27-0001');

    // Operación renombra el pedido: la misma obra cambia de nombre, no nace otra
    const { fn: fn2 } = fetchDeMentira([{ hayMas: false, siguiente: { desde: '2027-01-07T10:00:00.000Z', despues: null }, pedidos: [pedido({ carpetas: { nombre: 'NOMBRE CORREGIDO', produccionId: 'carpeta-produccion-x' } })] }]);
    const r2 = await O.sincronizarObrasOperacion({ env: ENV, fetchFn: fn2, repo });
    assert.equal(r2.actualizadas, 1);
    assert.equal(repo.obras.size, 1);
    assert.equal(repo.obras.get('OPE_ckpedido0001').nombre, 'NOMBRE CORREGIDO');
    assert.equal(repo.obras.get('OPE_ckpedido0001').drive_folder_id, 'carpeta-produccion-x');
});

test('la vuelta: no crea la obra si otra obra activa ya tiene su ID 3G (la del renglón en el ÍNDICE 2026)', async () => {
    const repo = repoEnMemoria({ delIndice: [{ id: 40, spreadsheet_row_id: 'ENERO_9', obra_id: '3G-27-0001', activo: true }] });
    const { fn } = fetchDeMentira([{ hayMas: false, siguiente: { desde: '2027-01-06T10:00:00.000Z', despues: null }, pedidos: [pedido(), pedido({ id: 'ckpedido0002', obra: '3G-27-0002' })] }]);
    const r = await O.sincronizarObrasOperacion({ env: ENV, fetchFn: fn, repo });
    assert.deepEqual({ nuevas: r.nuevas, yaExiste: r.yaExiste }, { nuevas: 1, yaExiste: 1 });
    assert.equal(repo.obras.has('OPE_ckpedido0001'), false, 'no se repite la obra del ÍNDICE');
    assert.equal(repo.obras.has('OPE_ckpedido0002'), true);
    // Una obra inactiva con ese ID no detiene nada; tampoco un pedido sin ID 3G
    const repo2 = repoEnMemoria({ delIndice: [{ id: 41, spreadsheet_row_id: 'ENERO_9', obra_id: '3G-27-0001', activo: false }] });
    assert.equal(await O.guardarObraDePedido(O.obraDePedido(pedido()).obra, repo2), 'nuevas');
    assert.equal(await O.guardarObraDePedido(O.obraDePedido(pedido({ id: 'ckpedido0003', obra: null })).obra, repo2), 'nuevas');
    // Y la obra que ya existe con su propia llave se actualiza como siempre (no se confunde con «otra»)
    assert.equal(await O.guardarObraDePedido(O.obraDePedido(pedido({ carpetas: { nombre: 'OTRO NOMBRE', produccionId: 'carpeta-produccion-x' } })).obra, repo2), 'actualizadas');
});

test('la vuelta: si Operación no deja (403) o está apagada (503) lo dice y no mueve la marca', async () => {
    const repo = repoEnMemoria();
    await assert.rejects(() => O.sincronizarObrasOperacion({ env: ENV, fetchFn: fetchDeMentira([403]).fn, repo }), /pedidos\.leer/);
    await assert.rejects(() => O.sincronizarObrasOperacion({ env: ENV, fetchFn: fetchDeMentira([503]).fn, repo }), /PEDIDOS_CAMBIOS/);
    assert.equal(repo.marcas.length, 0);
    await assert.rejects(() => O.sincronizarObrasOperacion({ env: {}, fetchFn: fetchDeMentira([]).fn, repo }), /OPERACION_URL/);
    // vueltaObrasOperacion nunca lanza
    assert.equal(await O.vueltaObrasOperacion({ env: ENV, fetchFn: fetchDeMentira([500]).fn, repo }), null);
    assert.equal(O.piezaObrasOperacion(ENV).estado, 'aviso');
});

/* ───────────── su carpeta en Drive: por id, nunca por nombre ───────────── */

const driveDeMentira = ({ carpeta = { id: 'carpeta-produccion-x', name: 'OTRO NOMBRE CUALQUIERA', trashed: false }, archivos = [], falla = false } = {}) => {
    const pedidos = [];
    return {
        pedidos,
        files: {
            get: async ({ fileId }) => { pedidos.push(['get', fileId]); if (falla) throw new Error('Drive caído'); return { data: carpeta }; },
            list: async ({ q }) => { pedidos.push(['list', /'([^']+)' in parents/.exec(q)?.[1]]); return { data: { files: archivos } }; }
        }
    };
};

const obraFalsa = (x = {}) => {
    const o = {
        id: 9, nombre: 'CLIENTE PRUEBA', spreadsheet_row_id: 'OPE_ckpedido0001', tipo_proyecto: null, es_extensivo: false, es_premium: false,
        drive_folder_id: 'carpeta-produccion-x', drive_sync_at: null, archivos_manufactura: null, archivos_herreria: null, archivos_ticket: null,
        cambios: [], ...x
    };
    o.update = async (c) => { o.cambios.push(c); Object.assign(o, c); };
    return o;
};

test('una obra de Operación lee SU carpeta por id aunque se llame distinto, sin buscar en PRODUCCION', async () => {
    const d = driveDeMentira({ archivos: [
        { id: 'a1', name: 'Membrana Tensilada.pdf', mimeType: 'application/pdf', createdTime: new Date().toISOString() },
        { id: 'a2', name: 'Herrería.pdf', mimeType: 'application/pdf', createdTime: new Date().toISOString() }
    ] });
    drive._ponerDriveParaPrueba(d);
    const obra = obraFalsa();
    const r = await drive.sincronizarProyecto(obra);
    assert.equal(r.success, true);
    assert.equal(r.tieneManufactura, true);
    assert.equal(r.tieneHerreria, true);
    assert.deepEqual(r.nuevos.manufactura, ['Membrana Tensilada.pdf'], 'primera vez: se avisa lo reciente');
    assert.ok(!d.pedidos.some(([q, id]) => q === 'list' && id === PROD_2026), 'no se listó la raíz PRODUCCION');
    assert.deepEqual(d.pedidos[0], ['get', 'carpeta-produccion-x']);
    assert.equal(obra.drive_folder_id, 'carpeta-produccion-x');
    drive._ponerDriveParaPrueba(null);
});

test('una obra de Operación: sin carpeta todavía o en la papelera sale de las TV pero conserva el id; si Drive falla no se toca', async () => {
    drive._ponerDriveParaPrueba(driveDeMentira({ carpeta: { id: 'carpeta-produccion-x', name: 'X', trashed: true } }));
    const enPapelera = obraFalsa({ tiene_manufactura: true });
    const r = await drive.sincronizarProyecto(enPapelera);
    assert.equal(r.success, false);
    assert.equal(enPapelera.tiene_manufactura, false);
    assert.equal(enPapelera.drive_folder_id, 'carpeta-produccion-x', 'el id se queda');

    const sinCarpeta = obraFalsa({ drive_folder_id: null });
    assert.equal((await drive.sincronizarProyecto(sinCarpeta)).message, 'Carpeta no encontrada');

    drive._ponerDriveParaPrueba(driveDeMentira({ falla: true }));
    const conFalla = obraFalsa({ tiene_manufactura: true, archivos_manufactura: [{ id: 'a1' }] });
    const r3 = await drive.sincronizarProyecto(conFalla);
    assert.equal(r3.success, false);
    assert.deepEqual(conFalla.cambios, [], 'no se tocó nada');
    drive._ponerDriveParaPrueba(null);
});

/* ───────────── el ticket de una obra de Operación sin carpeta: espera, nunca la busca por nombre ───────────── */

test('ticket de una obra de Operación sin carpeta: no se busca por nombre en PRODUCCION 2026 (con TALLER_CARPETA_ESTABLE apagada y encendida)', async () => {
    const T = await import('../src/services/ticketDrive.service.js');
    const { ProduccionProyecto } = await import('../src/models/index.js');
    const findOneOriginal = ProduccionProyecto.findOne;
    // En PRODUCCION 2026 › MARZO hay una carpeta que se parece al nombre de la obra de 2027
    const pedidosADrive = [];
    drive._ponerDriveParaPrueba({ files: {
        list: async ({ q }) => {
            const padre = /'([^']+)' in parents/.exec(q)?.[1];
            pedidosADrive.push(padre);
            return { data: { files: { [PROD_2026]: [{ id: 'mes-mar', name: 'MARZO 01-28' }], 'mes-mar': [{ id: 'carpeta-2026', name: 'CLIENTE PRUEBA' }] }[padre] || [] } };
        },
        get: async () => { throw new Error('no debe revisar nada'); }
    } });
    try {
        for (const bandera of [undefined, '1']) {
            if (bandera) process.env.TALLER_CARPETA_ESTABLE = bandera; else delete process.env.TALLER_CARPETA_ESTABLE;
            const obra = obraFalsa({ nombre: 'CLIENTE PRUEBA | CONTACTO / CIUDAD - VELARIA / A', drive_folder_id: null });
            ProduccionProyecto.findOne = async () => obra;
            const r = await T.carpetaDelProyecto(obra.nombre);
            assert.equal(r.carpetaId, null, `bandera ${bandera ?? 'apagada'}: queda «sin carpeta» y se reintenta`);
            assert.equal(r.proyectoObj, obra);
            assert.equal(obra.drive_folder_id, null, 'no se le guardó ninguna carpeta de 2026');
            assert.deepEqual(obra.cambios, []);
        }
        assert.deepEqual(pedidosADrive, [], 'ni siquiera se listó PRODUCCION');

        // Una obra de 2026 («MES_fila») sin carpeta: lo de siempre, se busca por nombre (sin mes ni año)
        delete process.env.TALLER_CARPETA_ESTABLE;
        const llamadas = [];
        const de2026 = obraFalsa({ spreadsheet_row_id: 'MARZO_7', drive_folder_id: null });
        ProduccionProyecto.findOne = async () => de2026;
        const r2 = await T.carpetaDelProyecto('CLIENTE PRUEBA', { buscar: async (...args) => { llamadas.push(args); return { id: 'carpeta-2026' }; } });
        assert.equal(r2.carpetaId, 'carpeta-2026');
        assert.equal(de2026.drive_folder_id, 'carpeta-2026');
        // Una obra «AAAA-MES_fila» (ÍNDICE de otro año): busca solo en la PRODUCCION de su año
        const de2027 = obraFalsa({ spreadsheet_row_id: '2027-ENERO_6', drive_folder_id: null });
        ProduccionProyecto.findOne = async () => de2027;
        await T.carpetaDelProyecto('CLIENTE PRUEBA', { buscar: async (...args) => { llamadas.push(args); return null; } });
        assert.deepEqual(llamadas, [['CLIENTE PRUEBA'], ['CLIENTE PRUEBA', null, { anio: 2027 }]]);
    } finally {
        ProduccionProyecto.findOne = findOneOriginal;
        delete process.env.TALLER_CARPETA_ESTABLE;
        drive._ponerDriveParaPrueba(null);
    }
});
