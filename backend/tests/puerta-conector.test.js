// 23-dic-2026 · Pasar por Express y el candado real sin abrir puertos ni conectar servicios.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import { duplexPair } from 'node:stream';
// 23-dic-2026 · Dejar que Express reciba la petición antes de avanzar el reloj de prueba.
import { setImmediate as siguienteVuelta } from 'node:timers/promises';
import express from 'express';
import { Op } from 'sequelize';
import { crearB2DeMentira, ENV_B2_DE_MENTIRA } from './_b2DeMentira.js';

process.env.NODE_ENV = 'production';
process.env.DATABASE_URL = 'postgres://base-de-prueba.invalid/taller';
const { crearPuertas, leerRegistro, errorCuerpoConector } = await import('../src/routes/sistemas/index.js');
const { banderasPlanta, puertaConector } = await import('../src/utils/revisarConfig.js');
const { sequelize } = await import('../src/config/database.js');
const { Articulo, OrdenCompra, DetalleOrdenCompra, Movimiento, SolicitudCompra, ProduccionProyecto } = await import('../src/models/index.js');
const { default: LlaveSistema } = await import('../src/models/LlaveSistema.js');
const { default: Idempotencia } = await import('../src/models/Idempotencia.js');
const { hoyMexico, sumarDias } = await import('../src/services/fechaInstalacion.service.js');

const base = '/api/sistemas/v1/conector';
const ambas = 'conector.leer,conector.dinero';
const prueba = randomUUID();
const huella = createHash('sha256').update(prueba).digest('hex');
const otro = { LLAVE_ENTRANTE_PRUEBA_SHA256: huella, ALCANCES_PRUEBA: ambas };

// 23-dic-2026 · Cualquier consulta sin doble fracasa antes de salir del proceso.
beforeEach((t) => {
    assert.ok('mock' in t);
    t.mock.method(LlaveSistema, 'findOne', async () => null);
    t.mock.method(LlaveSistema, 'create', async () => ({}));
    t.mock.method(sequelize, 'query', async () => { throw new Error('Consulta sin simular'); });
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('Sin red'); });
});

// 23-dic-2026 · Dos flujos locales llevan los bytes de petición y respuesta, incluidos los PDF.
function puerta({ bandera = '1', alcances = 'conector.leer', listarDrive = async () => ({ archivos: [] }), anotar = () => {} } = {}) {
    const env = { ...otro, PUERTA_CONECTOR: bandera, LLAVE_ENTRANTE_CONECTOR_SHA256: huella, ALCANCES_CONECTOR: alcances };
    const app = express();
    app.use(express.json());
    if (puertaConector(env)) app.use(base, errorCuerpoConector);
    app.use(crearPuertas({ env, anotar, listarDrive }));
    const servidor = http.createServer(app);
    return (ruta, cuerpo = undefined, origen = 'conector', metodo = cuerpo === undefined ? 'GET' : 'POST') => new Promise((resolve, reject) => {
        const [cliente, receptor] = duplexPair();
        servidor.emit('connection', receptor);
        const datos = cuerpo === undefined ? null : Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(JSON.stringify(cuerpo));
        const peticion = http.request({
            method: metodo, path: base + ruta, createConnection: () => cliente,
            headers: {
                Authorization: 'Bearer ' + prueba, 'X-3G-Origen': origen,
                ...(datos ? { 'Content-Type': 'application/json', 'Content-Length': datos.length } : {})
            }
        }, (res) => {
            const partes = [];
            res.on('data', (parte) => partes.push(parte));
            res.on('error', reject);
            res.on('end', () => {
                cliente.destroy();
                receptor.destroy();
                const bytes = Buffer.concat(partes);
                const tipo = res.headers['content-type'];
                const json = tipo?.includes('application/json') ? JSON.parse(bytes.toString()) : null;
                // 23-dic-2026 · Verificar cuánto debe esperar el Conector si se queda sin turno.
                const reintentar = res.headers['retry-after'];
                resolve({ estado: res.statusCode, cache: res.headers['cache-control'], tipo, json, bytes, reintentar });
            });
        });
        peticion.on('error', reject);
        peticion.end(datos);
    });
}

// 23-dic-2026 · Probar datos sensibles inventados incluso en nombres, notas y columnas anidadas.
const instante = new Date('2024-01-01T03:20:00Z');
const hora = '2023-12-31T21:20:00-06:00';
const privado = { telefono: '0000000000', domicilio: 'Calle Ficticia 999', usuario: { nombre: 'PERSONAL_OCULTO' }, cuenta: 'OCULTA' };
const articulo = { ...privado, nombre: 'Tubo', unidad: 'm', costo_unitario: '8273.19' };
const orden = {
    ...privado, id: 7, ticket_id: 'OC-010124-0000-00', estado: 'enviada', created_at: instante, total_estimado: '7351.24',
    proveedor: { ...privado, nombre: 'Insumos 0000000000' },
    // 23-dic-2026 · El separador distingue un valor que debe taparse de una palabra suelta en las notas.
    observaciones: 'CLABE 000000-000000 001234; 0000000000005678; pago $7351.24; https://ejemplo.invalid/firma/OCULTA; token: OCULTA'
};
const detalle = {
    ...privado, orden_compra_id: 7, articulo, cantidad_solicitada: '2.25', cantidad_recibida: '1.50',
    costo_unitario: '3333.88', subtotal: '7501.23'
};
const entrada = {
    ...privado, id: 5, ticket_id: 'MOV-010124-0000-00', tipo: 'entrada_orden_compra', estado: 'completado',
    // 23-dic-2026 · Distinguir la calle del nombre de la obra del domicilio privado que nunca debe salir.
    proyecto: 'Muestra, Calle de Prueba 999', fecha_hora: instante, detalles: [{ ...privado, cantidad: '1.50', articulo }]
};
const obra = {
    ...privado, id: 4, nombre: 'Taller de prueba', obra_id: '3G-00-0000', tipo_proyecto: 'Prueba',
    etapa_actual: 'produccion', activo: true, fecha_limite: '2027-01-15', fecha_entrada: '2027-01-02'
};

// 23-dic-2026 · Revisar el JSON completo dejando solo el conteo de primer nivel.
function revisar(r, estado = 200, dinero = false) {
    assert.equal(r.estado, estado, JSON.stringify(r.json));
    assert.equal(r.cache, 'no-store');
    const { sistema, generado, sinImportes, total, ...resto } = r.json;
    assert.equal(sistema, 'planta');
    assert.match(generado, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d-06:00$/);
    assert.doesNotMatch(JSON.stringify(r.json), /OCULT|0000000000|Calle Ficticia|telefono|domicilio|usuario|cuenta|https?:|@/i);
    if (!dinero) {
        assert.equal(sinImportes, true);
        assert.doesNotMatch(JSON.stringify(r.json), /7351\.24|8273\.19|3333\.88|7501\.23/);
        if (total !== undefined) assert.ok(Number.isInteger(total) && Number.isInteger(r.json.paginas));
        assert.doesNotMatch(JSON.stringify(resto), /"(?:total|precio|importe|costo|subtotal|costo_unitario|total_estimado)"/);
    } else assert.ok(!('sinImportes' in r.json));
    if (estado >= 400) assert.equal(typeof r.json.error, 'string');
    return r.json;
}

// 23-dic-2026 · La puerta apagada debe pasar por las mismas respuestas, incluida la idempotencia de un POST desconocido.
test('apagada equivale a ruta inexistente y una variable vacía no registra al Conector', async (t) => {
    const original = process.env.PUERTA_CONECTOR;
    t.after(() => {
        if (original === undefined) delete process.env.PUERTA_CONECTOR;
        else process.env.PUERTA_CONECTOR = original;
    });
    delete process.env.PUERTA_CONECTOR;
    const bandera = async () => (await banderasPlanta()).find((b) => b.nombre === 'PUERTA_CONECTOR');
    assert.deepEqual(await bandera(), { nombre: 'PUERTA_CONECTOR', encendida: false });
    process.env.PUERTA_CONECTOR = '1';
    assert.equal((await bandera()).encendida, true);
    assert.deepEqual(leerRegistro({ ...otro, LLAVE_ENTRANTE_CONECTOR_SHA256: '', ALCANCES_CONECTOR: '' }), leerRegistro(otro));
    assert.deepEqual(leerRegistro({ ...otro, LLAVE_ENTRANTE_CONECTOR_SHA256: huella, ALCANCES_CONECTOR: '' }), leerRegistro(otro));
    for (const bandera of ['', '0', 'true']) {
        const pedir = puerta({ bandera });
        for (const ruta of ['/compras/7', '/compras/7/archivo', '/movimientos', '/produccion/4/archivos', '/produccion/4/contenido?archivo=de_prueba_1']) {
            const respuesta = await pedir(ruta);
            assert.deepEqual(respuesta, await pedir('/inexistente'));
            assert.equal(respuesta.estado, 404);
        }
        for (const ruta of ['/inventario/buscar', '/compras/buscar', '/produccion/buscar']) {
            const respuesta = await pedir(ruta, {});
            assert.deepEqual(respuesta, await pedir('/inexistente', {}));
            assert.equal(respuesta.estado, 400);
        }
    }
});

// 23-dic-2026 · Un alcance no sustituye al otro. Tampoco se pueden enviar cambios al prefijo de lectura.
test('origen, alcances, escrituras y cupo se controlan antes de leer datos', async (t) => {
    const idempotencia = t.mock.method(Idempotencia, 'findOne', async () => null);
    const pedir = puerta();
    revisar(await pedir('/movimientos', undefined, 'prueba'), 403);
    revisar(await pedir('/movimientos', undefined, 'ajeno'), 403);
    revisar(await pedir('/movimientos', undefined, ''), 401);
    revisar(await puerta({ alcances: 'conector.dinero' })('/movimientos'), 403, true);
    revisar(await pedir('/compras/7/archivo'), 403);
    revisar(await pedir('/compras/7', {}, 'conector', 'DELETE'), 404);
    revisar(await pedir('/inventario/buscar', {}), 500);
    assert.equal(idempotencia.mock.callCount(), 0);
    const limitado = puerta();
    for (let i = 0; i < 60; i++) assert.equal((await limitado('/movimientos?pagina=0')).estado, 400);
    revisar(await limitado('/movimientos?pagina=0'), 429);
});

// 23-dic-2026 · Los filtros y la página los resuelve la base, sin depender del permiso para ver costos.
test('inventario con mínimos, búsqueda literal, categoría, ubicación y costo opcional', async (t) => {
    const consultas = t.mock.method(Articulo, 'findAndCountAll', async () => ({
        count: 51, rows: [{
            ...articulo, id: 6, codigo_ean13: '0000001111222', categoria: { nombre: 'Metal' }, ubicacion: { codigo: 'Z-00' },
            stock_actual: '1.25', stock_minimo: '3.00', activo: true
        }]
    }));
    for (const dinero of [false, true]) {
        const pedir = puerta(dinero ? { alcances: ambas } : {});
        const r = revisar(await pedir('/inventario/buscar', { q: '_50%', stockBajo: true, pagina: 2 }), 200, dinero);
        assert.deepEqual(r.articulos, [{
            id: 6, nombre: 'Tubo', codigo: '0000001111222', categoria: 'Metal', unidad: 'm', existencia: 1.25, minimo: 3,
            ubicacion: 'Z-00', activo: true, ...(dinero ? { costo: 8273.19 } : {})
        }]);
        assert.deepEqual([r.total, r.pagina, r.paginas], [51, 2, 2]);
        const [consulta] = consultas.mock.calls.at(-1).arguments;
        assert.equal(consulta.limit, 50);
        assert.equal(consulta.offset, 50);
        assert.equal(consulta.attributes.includes('costo_unitario'), dinero);
        assert.ok(consulta.where.stock_actual[Op.lte]);
        assert.equal(consulta.where[Op.or][2].codigo_ean13[Op.iLike], '%\\_50\\%%');
    }
});

// 23-dic-2026 · El histórico, la ficha y el PDF usan las mismas referencias inventadas.
function simularCompras(t) {
    t.mock.method(OrdenCompra, 'findAndCountAll', async () => ({ count: 1, rows: [orden] }));
    t.mock.method(OrdenCompra, 'findOne', async ({ where }) => {
        if (where.id !== orden.id && where.ticket_id !== orden.ticket_id) return null;
        return { ...orden, detalles: [detalle], creador: { nombre: 'Prueba' } };
    });
    t.mock.method(DetalleOrdenCompra, 'findAll', async () => [detalle]);
    t.mock.method(SolicitudCompra, 'findAll', async () => [
        { orden_compra_id: 7, pedidoOrigen: { proyecto: 'Muestra' } },
        { orden_compra_id: 7, pedidoOrigen: { proyecto: 'Otra' } }
    ]);
    t.mock.method(Movimiento, 'findAll', async () => [entrada]);
}

// 23-dic-2026 · El conteo de la lista siempre va. La orden y cada artículo solo llevan importes con ambos permisos.
test('compras históricas por id y folio, importes, notas sin cuentas y recepciones sin personal', async (t) => {
    simularCompras(t);
    for (const dinero of [false, true]) {
        const pedir = puerta(dinero ? { alcances: ambas } : {});
        const cabecera = {
            id: 7, folio: orden.ticket_id, proveedor: 'Insumos •••', proyecto: 'Muestra · Otra', estado: 'enviada', fecha: hora,
            ...(dinero ? { total: 7351.24 } : {})
        };
        const r = revisar(await pedir('/compras/buscar', { q: 'Tubo', estado: 'enviada' }), 200, dinero);
        assert.deepEqual(r.ordenes, [{ ...cabecera, piezas: 2.25 }]);
        assert.equal(r.total, 1);
        for (const id of [7, orden.ticket_id]) {
            const ficha = revisar(await pedir('/compras/' + id), 200, dinero).orden;
            // 23-dic-2026 · Solo con permiso de dinero se ven las notas con las cuentas tapadas.
            if (dinero) assert.match(ficha.notas, /•••• 1234; •••• 5678/);
            else assert.equal(ficha.notas, null);
            assert.deepEqual(ficha, {
                ...cabecera, notas: ficha.notas, tienePdf: true,
                articulos: [{ nombre: 'Tubo', cantidad: 2.25, unidad: 'm', recibido: 1.5,
                    ...(dinero ? { precio: 3333.88, importe: 7501.23 } : {}) }],
                recepciones: [{ fecha: hora, articulo: 'Tubo', cantidad: 1.5 }]
            });
        }
    }
});

// 23-dic-2026 · Generar los bytes con archivoOrden y sustituir la carga de imágenes para que no haya red.
test('el PDF requiere dinero y respeta la segunda comprobación de Oficina', async (t) => {
    simularCompras(t);
    const pedir = puerta({ alcances: ambas });
    const pdf = await pedir('/compras/' + orden.ticket_id + '/archivo');
    assert.equal(pdf.estado, 200);
    assert.equal(pdf.cache, 'no-store');
    assert.equal(pdf.tipo, 'application/pdf');
    assert.equal(pdf.bytes.subarray(0, 5).toString(), '%PDF-');
    const noExiste = revisar(await pedir('/compras/8/archivo'), 404, true);
    t.mock.method(OrdenCompra, 'findOne', async ({ where }) => where.estado ? null : orden);
    assert.equal(revisar(await pedir('/compras/7/archivo'), 404, true).error, noExiste.error);
});

// 23-dic-2026 · Comparar días completos en México, el rango máximo y los 30 días por omisión.
test('movimientos por artículo y obra, sin el autor ni el costo, con 92 días inclusivos', async (t) => {
    const historial = t.mock.method(Movimiento, 'findAndCountAll', async () => ({ count: 1, rows: [entrada] }));
    const log = [];
    const pedir = puerta({ anotar: (fila) => log.push(fila) });
    const r = revisar(await pedir('/movimientos?desde=2026-10-01&hasta=2026-12-31&articulo=Tubo&proyecto=Muestra&pagina=1'));
    assert.deepEqual(r.movimientos, [{
        id: 5, folio: entrada.ticket_id, fecha: hora, tipo: entrada.tipo, estado: entrada.estado, proyecto: entrada.proyecto,
        articulos: [{ nombre: 'Tubo', cantidad: 1.5, unidad: 'm' }]
    }]);
    const [consulta] = historial.mock.calls[0].arguments;
    assert.equal(consulta.where.fecha_hora[Op.gte].toISOString(), '2026-10-01T06:00:00.000Z');
    assert.equal(consulta.where.fecha_hora[Op.lt].toISOString(), '2027-01-01T06:00:00.000Z');
    assert.equal(consulta.bind.proyecto, '%Muestra%');
    assert.equal(consulta.bind.busqueda, '%Tubo%');
    assert.doesNotMatch(JSON.stringify(log), /Tubo|Muestra/);
    assert.equal(log[0].ruta, base + '/movimientos');
    revisar(await pedir('/movimientos'));
    const rango = historial.mock.calls[1].arguments[0].where.fecha_hora;
    assert.equal(rango[Op.gte].toISOString().slice(0, 10), sumarDias(hoyMexico(), -29));
    assert.equal(rango[Op.lt].toISOString().slice(0, 10), sumarDias(hoyMexico(), 1));
});

// 23-dic-2026 · Una obra con pedido abierto destaca aunque otra tenga el mismo nombre.
test('producción distingue obra, etapa, fecha límite y material por ID 3G', async (t) => {
    const cerrada = { ...obra, id: 6, obra_id: null, etapa_actual: 'completado', fecha_limite: null };
    const consulta = t.mock.method(ProduccionProyecto, 'findAndCountAll', async () => ({ count: 2, rows: [obra, cerrada] }));
    t.mock.method(sequelize, 'query', async () => [[obra, { ...obra, id: 3, obra_id: null }]]);
    t.mock.method(Movimiento, 'findAll', async () => [{ obra_id: obra.obra_id, proyecto: obra.nombre }]);
    const pedir = puerta();
    const r = revisar(await pedir('/produccion/buscar', { estado: 'todas', q: 'Taller' }));
    assert.deepEqual(r.proyectos, [
        { id: 4, id3g: obra.obra_id, nombre: obra.nombre, tipo: 'Prueba', etapa: 'produccion',
            cerrada: false, fechaLimite: '2027-01-15', material: { pendiente: true } },
        { id: 6, id3g: null, nombre: obra.nombre, tipo: 'Prueba', etapa: 'completado',
            cerrada: true, fechaLimite: null, material: { pendiente: false } }
    ]);
    for (const estado of ['en-curso', 'cerrada']) {
        revisar(await pedir('/produccion/buscar', { estado }));
        const { where } = consulta.mock.calls.at(-1).arguments[0];
        assert.equal(where.activo, true);
        assert.equal(where.etapa_actual[Op.in].includes('instalacion'), estado === 'cerrada');
    }
});

// 23-dic-2026 · Listar dos orígenes en memoria y rechazar cualquier archivo que no figure en esa obra.
test('producción entrega solo bytes del almacén, omite tickets y para Drive devuelve 409', async (t) => {
    for (const [k, v] of Object.entries(ENV_B2_DE_MENTIRA)) {
        const previo = process.env[k];
        process.env[k] = v;
        t.after(() => {
            if (previo === undefined) delete process.env[k];
            else process.env[k] = previo;
        });
    }
    const b2 = crearB2DeMentira();
    const pdf = Buffer.from('%PDF-1.4\n% Prueba\n%%EOF');
    const clave = 'taller/produccion/obra-4/Plano.pdf';
    b2.objetos.set(clave, { pdf, tipo: 'application/pdf', modificado: instante.toISOString() });
    b2.objetos.set(clave.replace('Plano', 'TICKET'), b2.objetos.get(clave));
    // 23-dic-2026 · Probar la reserva del almacén con la versión exacta de un archivo que sí existe.
    const { idB2 } = await import('../src/services/produccionB2.service.js');
    b2.objetos.set(clave.replace('Plano', 'EstadoDeCuenta'), b2.objetos.get(clave));
    const idReservado = idB2(obra.id, 'EstadoDeCuenta.pdf', instante.toISOString());
    t.mock.method(globalThis, 'fetch', b2.pedir);
    t.mock.method(ProduccionProyecto, 'findOne', async ({ where }) => where.id === obra.id ? { ...obra, drive_folder_id: 'carpeta_de_prueba' } : null);
    const drive = { ...privado, id: 'archivo_de_prueba', nombre: 'Plano 0000000000.pdf', mimeType: 'application/pdf',
        creado: instante, categoria: 'manufactura', link: 'https://ejemplo.invalid/OCULTA' };
    const pedir = puerta({ listarDrive: async () => ({ archivos: [drive, { ...drive, id: 'ticket_de_prueba', categoria: 'ticket' }] }) });
    const r = revisar(await pedir('/produccion/4/archivos'));
    assert.deepEqual(r.proyecto, { id: obra.id, nombre: obra.nombre, id3g: obra.obra_id });
    assert.equal(r.archivos.length, 2);
    const almacen = r.archivos.find((a) => a.origen === 'almacen');
    assert.deepEqual(almacen, { id: almacen.id, nombre: 'Plano.pdf', mime: 'application/pdf', origen: 'almacen', fecha: hora });
    assert.deepEqual(r.archivos.find((a) => a.origen === 'drive'), {
        id: drive.id, nombre: 'Plano •••.pdf', mime: 'application/pdf', fecha: hora, origen: 'drive', driveId: drive.id
    });
    const contenido = '/produccion/4/contenido?archivo=';
    // 23-dic-2026 · El documento reservado tampoco debe llegar a la lectura de bytes.
    revisar(await pedir(contenido + idReservado), 404);
    assert.equal(revisar(await pedir(contenido + drive.id), 409).driveId, drive.id);
    const archivo = await pedir(contenido + almacen.id);
    assert.equal(archivo.estado, 200);
    assert.equal(archivo.cache, 'no-store');
    assert.equal(archivo.tipo, 'application/pdf');
    assert.deepEqual(archivo.bytes, pdf);
    const ausente = revisar(await pedir('/produccion/5/archivos'), 404);
    b2.objetos.delete(clave);
    for (const id of ['ticket_de_prueba', 'archivo_inventado', almacen.id]) {
        assert.equal(revisar(await pedir(contenido + id), 404).error, ausente.error);
    }
    assert.equal(b2.llamadas.filter(([, k]) => k).length, 1);
});

// 23-dic-2026 · Rechazar formatos y rangos inválidos antes de pedir datos a los modelos.
test('validación estricta de cuerpos, parámetros, fechas, páginas y estados', async () => {
    const pedir = puerta();
    revisar(await pedir('/inventario/buscar', Buffer.from('{"q":"OCULTO')), 400);
    revisar(await pedir('/inventario/buscar', Buffer.from('{'), 'prueba'), 403);
    for (const datos of [[], { q: null }, { q: 'a'.repeat(101) }, { stockBajo: 1 }, { pagina: '2' },
        { pagina: null }, { pagina: 1.1 }, { pagina: 1000001 }, { dinero: true }]) {
        revisar(await pedir('/inventario/buscar', datos), 400);
    }
    for (const datos of [{ desde: '2026-02-29' }, { hasta: '' }, { desde: '2026-11-02', hasta: '2026-11-01' },
        { estado: 'todas' }, { hasta: ['2026-12-01'] }]) revisar(await pedir('/compras/buscar', datos), 400);
    revisar(await pedir('/compras/buscar?q=nombre', {}), 400);
    revisar(await pedir('/produccion/buscar', { estado: 'abierta' }), 400);
    for (const ruta of ['/movimientos?desde=2026-01-01&hasta=2026-04-03', '/movimientos?pagina=1&pagina=2',
        '/movimientos?articulo=a&articulo=b', '/movimientos?proyecto=' + 'a'.repeat(101), '/movimientos?desde=mal',
        '/compras/0', '/compras/2147483648', '/compras/OC-%20', '/produccion/4/archivos?q=x', '/produccion/1.1/archivos',
        '/produccion/1/contenido', '/produccion/1/contenido?archivo=../a', '/produccion/4/contenido?archivo=a&archivo=b']) {
        revisar(await pedir(ruta), 400);
    }
});

// 23-dic-2026 · Dejar que Sequelize arme sus consultas para comprobar filtros y conteos sin llegar a Postgres.
test('solo SELECT, búsquedas antes del corte de 50, sin empleados ni columnas de dinero', async (t) => {
    const consultas = [];
    t.mock.method(sequelize, 'query', async (sql, opciones) => {
        consultas.push({ sql, opciones });
        return opciones.plain ? { count: 0 } : [];
    });
    const pedir = puerta();
    revisar(await pedir('/inventario/buscar', { stockBajo: true }));
    revisar(await pedir('/compras/buscar', { q: 'Prueba% $12', pagina: 2 }));
    revisar(await pedir('/compras/buscar', { desde: '2020-04-01', hasta: '2020-04-02' }));
    revisar(await pedir('/movimientos?articulo=Tubo&proyecto=Muestra'));
    revisar(await pedir('/produccion/buscar', { q: 'Taller' }));
    assert.equal(consultas.length, 10);
    for (const { sql } of consultas) {
        assert.match(sql, /^SELECT /);
        assert.doesNotMatch(sql, /costo_unitario|total_estimado|subtotal|usuarios|telefono|domicilio/i);
        if (!sql.includes('count(')) assert.match(sql, /LIMIT 50/);
    }
    const ordenes = consultas.filter(({ sql }) => sql.includes('FROM "ordenes_compra"'));
    assert.equal(ordenes.length, 4);
    for (const { sql, opciones } of ordenes.filter(({ sql }) => sql.includes('ILIKE'))) {
        assert.match(sql, /"ticket_id" ILIKE/);
        assert.match(sql, /"proveedor"\."nombre" ILIKE/);
        assert.match(sql, /m\.proyecto ILIKE \$busqueda/);
        assert.match(sql, /a\.nombre ILIKE \$busqueda/);
        assert.equal(opciones.bind.busqueda, '%Prueba\\% $12%');
        assert.doesNotMatch(sql, /Prueba/);
        assert.doesNotMatch(sql, /"created_at" [<>]/);
        if (!sql.includes('count(')) assert.match(sql, /OFFSET 50/);
    }
    assert.ok(ordenes.some(({ sql }) => sql.includes('2020-04-03 06:00:00')));
});

// 23-dic-2026 · El dueño reconoce la obra y sus materiales por el nombre completo, incluso sin dinero.
test('la puerta conserva nombres largos, referencias de calle, medidas y sellos de cámara', async (t) => {
    const nombres = ['LLAVE ALLEN 1/4', 'POLICARBONATO CELULAR 8 MM', 'DIRECCIÓN DE OBRAS PÚBLICAS / PARQUE',
        'Avenida de Prueba 17, colonia Ficticia, Calle Ficticia 999', 'Cuenta de WhatsApp, llave, token sin separador',
        'Plano '.repeat(80) + 'final.pdf', 'IMG_20260228_134501.jpg', 'Cuenta 20260101-1234', '20261224_235959.png'];
    t.mock.method(Articulo, 'findAndCountAll', async () => ({
        rows: nombres.map((nombre) => ({ nombre, categoria: { nombre } })), count: nombres.length
    }));
    const r = await puerta()('/inventario/buscar', {});
    assert.equal(r.estado, 200);
    assert.equal(r.json.sinImportes, true);
    assert.deepEqual(r.json.articulos.map((a) => a.nombre), nombres);
    assert.deepEqual(r.json.articulos.map((a) => a.categoria), nombres);
});

// 23-dic-2026 · Comprobar los límites de las series y las cinco palabras, sin ocultar el texto de alrededor.
test('las cuentas muestran cuatro cifras y los teléfonos, NSS, RFC y CURP se tapan por su forma', async () => {
    const { texto } = await import('../src/routes/sistemas/filtrosConector.js');
    for (const tipo of ['cuenta', 'cta.', 'CLABE', 'tarjeta', 'banco', 'BBVA', 'Scotiabank', 'Banorte', 'Santander', 'HSBC', 'Banamex']) {
        const inicio = tipo + ' de la obra ficticia ';
        for (const serie of ['0000.1234', '000-000-1234', '00000 000000 1234']) {
            assert.equal(texto(inicio + serie + ' final'), inicio + '•••• 1234 final');
        }
    }
    assert.equal(texto('cta uno dos tres cuatro cinco 00001234'), 'cta uno dos tres cuatro cinco 00001234');
    for (const serie of ['0000.0000.0000.1234', '0000-0000-00000-1234', '000000 000000 001234', '20261223-1212-1234']) {
        assert.equal(texto('Plano ' + serie + '.pdf'), 'Plano •••• 1234.pdf');
    }
    for (const dato of ['0000000000', '(000) 000-0000', '+52 000.000.0000', '5210000000000',
        '00-00-00-0000-0', 'Z&Z000229ZZ0', 'ÑZZZ040229ZZ0', 'ZZZZ040229HZZZZZ00']) {
        assert.equal(texto('Muestra ' + dato + ' final.jpg'), 'Muestra ••• final.jpg');
    }
    for (const dato of ['ZZZ010229ZZ0', 'ZZZZ031332ZZ0', '00001234', '000000000000', '0000000000000']) {
        assert.equal(texto(dato), dato);
    }
    assert.equal(texto('Calle https://ejemplo.invalid/plano; WhatsApp www.ejemplo.invalid final'), 'Calle •••; WhatsApp ••• final');
    for (const campo of ['contraseña', 'password', 'token', 'clave de acceso']) {
        assert.equal(texto(campo + ' = muestra; final'), campo + ' = •••; final');
        assert.equal(texto(campo + ': muestra final'), campo + ': ••• final');
        assert.equal(texto(campo + ' de la obra'), campo + ' de la obra');
    }
});

// 23-dic-2026 · Verificar la reserva por nombre y ruta, incluidas las abreviaturas pegadas a cifras.
test('las reservas distintas de pagos se aplican al nombre y a toda la ruta', async () => {
    const { reservado } = await import('../src/routes/sistemas/filtrosConector.js');
    for (const nombre of ['facturas', 'CFDI', 'complementos', 'COMPROBANTE1', 'transferencia', 'estados_de_cuenta',
        'INE1', 'IFE', 'INEfrente', 'IFEvuelta', 'INEatrás', 'IFEreverso', 'identificación', 'credencial', 'licencia',
        'pasaporte', 'CURP', 'RFC', 'CSF', 'constancias', 'situación-fiscal', 'actas', 'poder.notarial', 'nómina',
        'contratos', 'CLABE', 'cuenta bancaria', 'sueldos', 'NSS', 'contraseñas', 'Chat de WhatsApp', 'WhatsApp chat',
        'Screenshot_0101_WhatsApp', 'Captura de pantalla WhatsApp', 'chat prueba WhatsApp', 'ZZZ000229ZZ0', 'ZZZZ040229ZZ0']) {
        assert.ok(reservado({ nombre: nombre + '.jpg' }), nombre);
        assert.ok(reservado({ nombre: 'Plano.pdf', subcarpeta: 'Obra/' + nombre + '/Planos' }), nombre);
    }
    for (const nombre of ['CINE 3.jpg', 'MARINE1.jpg', 'PED SR EJEMPLO 2.pdf', 'ORDEN FABRICACION 12.pdf',
        'EXACTA.pdf', 'ZZZ010229ZZ0.pdf', 'WhatsApp Image 20260101-1200.jpg', 'WhatsApp Video 20260101_120000.mp4']) {
        assert.equal(reservado({ nombre, subcarpeta: 'FOTOS WHATSAPP' }), false, nombre);
    }
});

// 23-dic-2026 · Una carpeta superior de pagos no debe ocultar lo que esté dentro de otra carpeta.
test('los pagos se reservan por nombre de archivo o por la última carpeta de la ruta', async () => {
    const { reservado } = await import('../src/routes/sistemas/filtrosConector.js');
    for (const nombre of ['depósitos', 'SPEI', 'voucher', 'cheques', 'recibos', 'PAGOS', 'anticipo', 'abonos']) {
        assert.ok(reservado({ nombre: nombre + '1.pdf', subcarpeta: 'Planos' }), nombre);
        assert.ok(reservado({ nombre: 'Plano.pdf', subcarpeta: nombre }), nombre);
        for (const campo of ['subcarpeta', 'ruta']) {
            assert.ok(reservado({ nombre: 'Plano.pdf', [campo]: 'Obra/' + nombre + '/' }), nombre);
            assert.equal(reservado({ nombre: 'Plano.pdf', [campo]: 'Obra/' + nombre + '/Planos' }), false, nombre);
        }
    }
    for (const nombre of ['ficha de pago.pdf', 'orden_de_pago.pdf']) assert.ok(reservado({ nombre }));
});

// 23-dic-2026 · Los dos permisos ven los mismos documentos y no pueden abrir uno reservado por su id.
test('producción ordena anteriores, conserva extensiones, comunica avisos y protege el contenido', async (t) => {
    t.mock.method(ProduccionProyecto, 'findOne', async ({ where }) => ({
        ...obra, fecha_entrada: '2026-01-01', drive_folder_id: where.id === obra.id ? 'carpeta_inventada' : null
    }));
    const archivos = [
        { nombre: 'Plano.pdf', subcarpeta: 'ANTERIORES' }, { nombre: 'INE1.jpg' },
        { nombre: 'IMG_20261212_235959.jpg', subcarpeta: 'PAGOS' }, { nombre: 'Plano.jpg', categoria: 'anterior' },
        { nombre: 'WhatsApp Image 20260101-1200.png', subcarpeta: 'FOTOS WHATSAPP' },
        { nombre: 'Plano.pdf', subcarpeta: 'CFDI' }, { nombre: 'LLAVE ALLEN 1/4.pdf' }
    ].map((a, i) => ({ ...a, id: 'inventado_0' + i }));
    for (const alcances of ['conector.leer', ambas]) {
        const pedir = puerta({ alcances, listarDrive: async () => ({ archivos }) });
        const r = revisar(await pedir('/produccion/4/archivos'), 200, alcances === ambas);
        assert.deepEqual(r.archivos.map((a) => a.nombre), [
            archivos[4].nombre, archivos[6].nombre, 'ANTERIOR · Plano.pdf', 'ANTERIOR · Plano.jpg'
        ]);
        assert.ok(!('aviso' in r));
        for (const i of [1, 2, 5]) revisar(await pedir('/produccion/4/contenido?archivo=' + archivos[i].id), 404, alcances === ambas);
        const vacia = revisar(await pedir('/produccion/5/archivos'), 200, alcances === ambas);
        assert.equal(vacia.aviso, 'La obra no tiene carpeta de producción ligada.');
    }
});

// 23-dic-2026 · La búsqueda por palabras y los mínimos del Conector no se aplican en Oficina.
test('Oficina conserva el filtro literal, el mínimo en cero y las herramientas por omisión', async (t) => {
    const { inventarioOficina } = await import('../src/oficina.js');
    const consultas = t.mock.method(Articulo, 'findAndCountAll', async () => ({ count: 0, rows: [] }));
    const q = 'Ángulo azul';
    await inventarioOficina({ bajo: true, q });
    const [normal] = consultas.mock.calls[0].arguments;
    assert.equal(normal.where[Op.or][0].nombre[Op.iLike], '%Ángulo azul%');
    assert.ok(normal.where.stock_actual[Op.lte]);
    assert.ok(!('stock_minimo' in normal.where || 'es_herramienta' in normal.where));
    const pedir = puerta();
    for (const stockBajo of [false, true]) {
        revisar(await pedir('/inventario/buscar', { q, stockBajo }));
        const [consulta] = consultas.mock.calls.at(-1).arguments;
        assert.equal(consulta.where.stock_minimo?.[Op.gt], stockBajo ? 0 : undefined);
        assert.equal(consulta.where.es_herramienta, stockBajo ? false : undefined);
        assert.equal(Boolean(consulta.where.stock_actual?.[Op.lte]), stockBajo);
    }
});

// 23-dic-2026 · El id numérico no debe encontrar otros artículos por coincidencia parcial.
test('movimientos compara solo id, SKU y barras por igualdad si son dígitos y conserva los folios SC y ST', async (t) => {
    const folios = ['SC-261223-0000', 'ST-abcdefab-abcd-4abc-8def-aa0000000001'];
    const historial = t.mock.method(Movimiento, 'findAndCountAll', async () => ({
        count: 2, rows: folios.map((ticket_id) => ({ ...entrada, proyecto: 'Parque', ticket_id }))
    }));
    const pedir = puerta();
    for (const valor of ['7', '0007', '0000001111222', '9999999999999']) {
        const r = revisar(await pedir('/movimientos?articulo=' + valor));
        assert.deepEqual(r.movimientos.map((m) => m.folio), folios);
        const [{ where, bind }] = historial.mock.calls.at(-1).arguments;
        assert.deepEqual(bind, { busqueda: valor, idArticulo: valor === '7' ? 7 : null });
        assert.match(where.id[Op.in].val, /a\.id = \$idArticulo OR a\.sku = \$busqueda OR a\.codigo_ean13 = \$busqueda/);
        assert.doesNotMatch(where.id[Op.in].val, /LIKE|a\.nombre/i);
    }
});

// 23-dic-2026 · Verificar el conteo y la página reales de Sequelize sin conectar la base.
test('las cuatro búsquedas exigen todas las palabras, sin acentos en ambos lados y con ID 3G donde corresponde', async (t) => {
    const consultas = [];
    t.mock.method(sequelize, 'query', async (sql, { bind, plain }) => {
        consultas.push({ sql, bind });
        return plain ? { count: 0 } : [];
    });
    const pedir = puerta();
    const q = 'Ángulo  azúl%_';
    const id = '3g-00-0000';
    revisar(await pedir('/inventario/buscar', { q }));
    revisar(await pedir('/compras/buscar', { q: q + ' ' + id, pagina: 2 }));
    revisar(await pedir('/movimientos?' + new URLSearchParams({ articulo: q, proyecto: 'Jardín ' + id })));
    revisar(await pedir('/produccion/buscar', { q }));
    assert.equal(consultas.length, 8);
    for (const { sql, bind } of consultas) {
        assert.equal(bind.busqueda, '%Ángulo%');
        assert.equal(bind.busqueda1, '%azúl\\%\\_%');
        assert.doesNotMatch(sql, /Ángulo|azúl|3g-00-0000|unaccent/i);
        assert.match(sql, /translate\(lower\(\$busqueda\)/);
        assert.match(sql, /\) AND \(translate\(lower\(.+? LIKE translate\(lower\(\$busqueda1\)/);
        if (sql.includes('FROM "articulos"')) {
            assert.match(sql, /translate\(lower\("Articulo"\.nombre\)/);
        } else if (sql.includes('FROM "ordenes_compra"')) {
            for (const campo of ['"OrdenCompra"."ticket_id"', '"proveedor"."nombre"', 'm.proyecto', 'a.nombre']) {
                assert.ok(sql.includes('translate(lower(' + campo + ')'));
            }
            assert.match(sql, /m\.obra_id = \$busqueda2Id/);
            assert.equal(bind.busqueda2Id, id.toUpperCase());
            if (!sql.includes('count(')) assert.match(sql, /OFFSET 50/);
        } else if (sql.includes('FROM "movimientos"')) {
            assert.match(sql, /"Movimiento"\.obra_id = \$proyecto1Id/);
            assert.equal(bind.proyecto1Id, id.toUpperCase());
            assert.equal(bind.proyecto, '%Jardín%');
            assert.match(sql, /translate\(lower\(a\.nombre\)/);
        } else {
            assert.match(sql, /FROM "produccion_proyectos"/);
            assert.match(sql, /translate\(lower\(cliente\)/);
            assert.match(sql, /CANCELADO/);
        }
    }
});

// 23-dic-2026 · Un pedido sin dueño no desmiente otro que ya tiene una referencia segura.
test('material queda en duda para cada empate y prevalece un pedido confirmado, en cualquier orden', async (t) => {
    const otra = { ...obra, id: 5, obra_id: '3G-00-0001' };
    const filas = [obra, otra, { ...obra, id: 6, nombre: 'Otro parque', obra_id: null }];
    t.mock.method(ProduccionProyecto, 'findAndCountAll', async () => ({ count: filas.length, rows: filas }));
    t.mock.method(sequelize, 'query', async () => [filas]);
    const pedidos = [{ proyecto: obra.nombre }];
    t.mock.method(Movimiento, 'findAll', async () => pedidos);
    const pedir = puerta();
    const pendientes = async () => revisar(await pedir('/produccion/buscar', {})).proyectos.map((p) => p.material.pendiente);
    assert.deepEqual(await pendientes(), [null, null, false]);
    pedidos.push({ proyecto: obra.nombre, obra_id: obra.obra_id });
    assert.deepEqual(await pendientes(), [true, null, false]);
    pedidos.reverse();
    assert.deepEqual(await pendientes(), [true, null, false]);
});

// 23-dic-2026 · Hasta una nota sin símbolo de moneda puede revelar un importe. Con permiso se tapa solo el dato.
test('las notas no se consultan sin dinero y el nombre del proveedor se conserva con ambos permisos', async (t) => {
    simularCompras(t);
    const nombre = 'Llave y Celular de Prueba';
    const observaciones = 'Costo 27; cuenta: 0000-1234; token: muestra; WhatsApp de la obra';
    const lectura = t.mock.method(OrdenCompra, 'findOne', async () => ({ ...orden, observaciones, proveedor: { nombre } }));
    for (const alcances of ['conector.leer', ambas]) {
        const dinero = alcances === ambas;
        const r = await puerta({ alcances })('/compras/7');
        assert.equal(r.estado, 200);
        assert.equal(lectura.mock.calls.at(-1).arguments[0].attributes.includes('observaciones'), dinero);
        assert.equal(r.json.orden.proveedor, nombre);
        assert.equal(r.json.orden.notas, dinero ? 'Costo 27; cuenta: •••• 1234; token: •••; WhatsApp de la obra' : null);
    }
});

// 23-dic-2026 · Compartir los casos de la regla común con teléfonos, folios y nombres ficticios para el repositorio público.
const numeros = [
    ['Cuenta 0123456789\n012180012345678901', 'Cuenta •••• 6789\n•••• 8901'],
    ['CLABE 012180012345678901\n0001234567', 'CLABE •••• 8901\n•••• 4567'],
    ['Tarjeta 4152 3138 1234 5678  0123456789', 'Tarjeta •••• 5678  •••• 6789'],
    ['Deposito 12 012180012345678901', 'Deposito 12 •••• 8901'],
    ['DEMO 0001234567 0007654321.jpg', 'DEMO [T] [T].jpg'],
    ['CUENTA BANORTE 0123456789 0000001111', 'CUENTA BANORTE •••• 6789 •••• 1111'],
    ['CLABE 012345678901234567 1205.00', 'CLABE •••• 4567 1205.00'],
    ['TEL 0000001111 0000002222', 'TEL [T] [T]'],
    ['Tel. 0000001111 10:30 hrs', 'Tel. [T] 10:30 hrs'],
    ['LLAMAR 0000001111 12 VELARIAS', 'LLAMAR [T] 12 VELARIAS'],
    ['TEL 000 000 1111 000 000 2222', 'TEL [T] [T]'],
    ['000 000 1111', '[T]'], ['(000) 000 1111', '[T]'], ['000-000-1111 10X12', '[T] 10X12'],
    ['+52 1 000 000 1111', '[T]'], ['5210000001111', '[T]'], ['00 0000 1111', '[T]'],
    ['CLABE 012 345 67890123456 7', 'CLABE •••• 4567'],
    ['TARJETA 4152 0000 0000 9012 2500', 'TARJETA •••• 9012 2500'],
    ['4152-0000-0000-9012', '•••• 9012'], ['4152000000009012', '•••• 9012'],
    ['CUENTA 0123-4567', 'CUENTA •••• 4567'],
    ['No. CTA. 020 04 83 43 48', 'No. CTA. •••• 4348'], ['No. CTA. 047 810 5960', 'No. CTA. •••• 5960'],
    ['Cuenta Scotiabank 000-111-222-33', 'Cuenta Scotiabank •••• 2233'],
    ['CUENTA 20261012101112', 'CUENTA •••• 1112'],
    ['NSS 12 34 56 7890 1', 'NSS [N]'], ['12345678901', '[N]'],
    ['IMG_20261012_101112.jpg', '='], ['IMG_20261012_101112_123.jpg', '='], ['20261012_101112_001.jpg', '='],
    ['IMG-20261012-101112345.jpg', '='], ['PXL_20261012_101112345.jpg', '='],
    ['IMG-20261012-WA0012.jpg', '='], ['2026-10-12 01.jpg', '='], ['WhatsApp Image 2026-10-12 at 10.11.12.jpeg', '='],
    ['AVANCE 12-10-2026 (10).jpg', '='], ['Screenshot_2026-05-12-10-11-12-123.jpg', '='],
    ['2026-10-12 0000001111', '2026-10-12 [T]'],
    ['12.50 - 8.50 - 10.00', '='], ['Postes 3.50 3.50 4.20 4.20 5.00 5.00', '='],
    ['cuenta con claro de 12.50 - 10.20', '='], ['LONA 10.50 - 8.50 - 6.00', '='], ['Velaria de 1200.50 1100.25', '='],
    ['Cuenta con 4 postes de 10 12 14 16', '='], ['postes de 10 20 30 40 50 60 70 80', '='],
    ['claros de 100 200 300 400 500 600', '='], ['TEL 0000001111 / 0000002222', 'TEL [T] / [T]'],
    ['CLABE 0121 8001 2345 6789 01', 'CLABE •••• 8901'], ['4152 3138 1234 5678', '•••• 5678'],
    ['Se deja a cuenta 15-10-2026', '='], ['Entregar 23-12-2026 10:00', '='], ['ENTREGA 12-01-2027 9.30 AM', '='],
    ['PEDIDO 4321 12-10-26', '='], ['PEDIDO 432 12-10-2026', '='], ['PLANO 2026-10-12 10X12.pdf', '='],
    ['3G-00-0000 4500', '='], ['3G-00-0000 2026', '='], ['VISITA 21-01-2027 10:30', '='],
    ['FERRETERIA LLAVES Y MAS / COL. FICTICIA #45 - TOLDO', '='], ['C.P. 37000', '='], ['PED 1234 / 5678', '='], ['', '=']
];

// 23-dic-2026 · Comprobar documentos con palabras pegadas y rutas que no deben exponer el identificador del archivo.
const reservados = [
    ['EstadoDeCuenta.pdf', ''], ['ESTADO DE CUENTA.pdf', ''], ['ESTADODECUENTA.pdf', ''], ['EDO DE CUENTA BBVA.jpg', ''],
    ['Edo de cuenta.pdf', ''], ['EDO CTA.pdf', ''], ['EDOCTA.pdf', ''], ['ESTADO CUENTA.pdf', ''],
    ['TRANSFER BBVA.jpg', ''], ['TRANSF.jpg', ''], ['TransferenciaBBVA.jpg', ''], ['ComprobanteTransferencia.pdf', ''],
    ['ComprobantePago.jpg', ''], ['COMPROBANTE1.jpg', ''], ['DATOS BANCARIOS.pdf', ''], ['BAUCHER.jpg', ''], ['voucher 2.jpg', ''],
    ['PagoFinal.jpg', ''], ['RECIBOPAGO.jpg', ''], ['ReciboPago.pdf', ''], ['ReciboNomina.pdf', ''],
    ['NominaSemana40.pdf', ''], ['AnticipoDemo.jpg', ''], ['SPEI.pdf', ''],
    ['ConstanciaSituacionFiscal.pdf', ''], ['CredencialElector.jpg', ''], ['INEDemoEjemplo.jpg', ''], ['INE1.jpg', ''],
    ['INEANVERSO.jpg', ''], ['INEfrente.jpg', ''], ['reversoINE.jpg', ''], ['ContratoFirmado.pdf', ''], ['LISTA DE RAYA.xlsx', ''],
    ['azul.jpg', 'OBRA/PAGOS'], ['azul.jpg', 'FACTURAS/OBRA'], ['Chat de WhatsApp con Demo.txt', ''],
    ['Captura de pantalla WhatsApp.png', ''], ['Screenshot_20261012_WhatsApp.jpg', ''], ['FACTURA 12.pdf', '']
];

// 23-dic-2026 · Evitar falsos positivos por siglas dentro de una palabra o pagos en carpetas superiores.
const visibles = [
    ['azul.jpg', 'OBRA ZZNSSZZ DEMO/FOTOS'], ['PLANO ZZNSSZZ.pdf', ''], ['PLANO DENOMINADO A.pdf', ''], ['MANUFACTURA.pdf', ''],
    ['LICENCIADO DEMO.jpg', ''], ['CINE 3.jpg', ''], ['MARINE1.jpg', ''], ['CSFOTO.jpg', ''],
    ['WhatsApp Image 2026-10-12.jpg', ''], ['WhatsApp Video 1.mp4', ''], ['PED SR DEMO 2.pdf', ''], ['ORDEN FABRICACION 12.pdf', ''],
    ['COMPACTA.jpg', ''], ['azul.jpg', 'PAGOS/FERRETERIA'], ['LONA DE RAYAS.jpg', ''], ['ESTADO DE MEXICO.jpg', '']
];

// 23-dic-2026 · La tabla usa una marca para teléfono y otra para NSS. En Planta las dos son «•••».
test('regla común de números en texto y nombres de archivo', async () => {
    const { taparNumeros, texto, nombreArchivo } = await import('../src/routes/sistemas/filtrosConector.js');
    const contiguos = [
        ['TEL 0000001111-0000002222', 'TEL [T]-[T]'],
        ['CUENTA 0123456789-0000001111', 'CUENTA •••• 6789-•••• 1111'],
        ['LONA 10.50 12.30 8.75 DEMO', '=']
    ];
    for (const [original, salida] of [...numeros, ...contiguos]) {
        const esperado = salida === '=' ? original : salida.replace(/\[[TN]\]/g, '•••');
        assert.equal(taparNumeros(original), esperado, original);
        assert.equal(texto(original), esperado, original);
        if (/\.(?:jpe?g|pdf)$/i.test(original)) assert.equal(nombreArchivo({ nombre: original }), esperado, original);
    }
});

// 23-dic-2026 · Los dos orígenes de archivos entregan la carpeta en campos distintos.
test('regla común de archivos reservados y visibles en las dos rutas de Planta', async () => {
    const { reservado } = await import('../src/routes/sistemas/filtrosConector.js');
    for (const campo of ['ruta', 'subcarpeta']) {
        for (const [nombre, ruta] of reservados) assert.ok(reservado({ nombre, [campo]: ruta }), nombre);
        for (const [nombre, ruta] of visibles) assert.equal(reservado({ nombre, [campo]: ruta }), false, nombre);
        assert.ok(reservado({ nombre: 'Plano.pdf', [campo]: 'EstadoDeCuenta\\OBRA' }));
        assert.ok(reservado({ nombre: 'Plano.pdf', [campo]: 'OBRA/ PagoFinal / ' }));
        assert.equal(reservado({ nombre: 'Plano.pdf', [campo]: 'PagoFinal/OBRA' }), false);
    }
});

// 23-dic-2026 · Un nombre con «mil» describe material o un lugar. Nunca se borra completo.
test('los nombres con cantidades en palabras se conservan', async () => {
    const { texto } = await import('../src/routes/sistemas/filtrosConector.js');
    for (const nombre of ['HILO 20 MIL METROS', 'PLAZA DOS MIL']) assert.equal(texto(nombre), nombre);
});

// 23-dic-2026 · Volver a comprobar las reservas al abrir un archivo aunque se conozca su identificador.
test('producción omite los documentos reservados con nombres pegados y rechaza su descarga', async (t) => {
    t.mock.method(ProduccionProyecto, 'findOne', async () => ({ ...obra, fecha_entrada: '2026-01-01', drive_folder_id: 'carpeta_inventada' }));
    const archivos = reservados.map(([nombre, ruta], i) => ({ nombre, ruta, id: 'inventado_' + i }));
    const pedir = puerta({ listarDrive: async () => ({ archivos }) });
    assert.deepEqual(revisar(await pedir('/produccion/4/archivos')).archivos, []);
    for (const archivo of archivos) revisar(await pedir('/produccion/4/contenido?archivo=' + archivo.id), 404);
});

// 23-dic-2026 · Controlar cuándo termina de verdad la consulta, independientemente del reloj de la petición.
function aplazar() {
    /** @type {(filas: {rows: object[], count: number}) => void} */
    let resolver;
    /** @type {(motivo: Error) => void} */
    let rechazar;
    const promesa = new Promise((resolve, reject) => {
        resolver = resolve;
        rechazar = reject;
    });
    return { promesa, resolver, rechazar };
}

// 23-dic-2026 · Compartir la fila entre rutas y soltar el turno también cuando la base responde con error.
test('una lectura a la vez, tres en espera por orden de llegada y 503 si se llena la fila', async (t) => {
    const bloqueo = aplazar();
    const orden = [];
    const vacia = { rows: [], count: 0 };
    t.mock.method(Movimiento, 'findAndCountAll', async () => {
        orden.push('movimientos');
        return bloqueo.promesa;
    });
    t.mock.method(OrdenCompra, 'findOne', async ({ where }) => {
        orden.push(where.id);
        throw new Error('Falla simulada');
    });
    t.mock.method(ProduccionProyecto, 'findAndCountAll', async () => {
        orden.push('producción');
        return vacia;
    });
    const pedir = puerta();
    const activa = pedir('/movimientos');
    await siguienteVuelta();
    const primera = pedir('/compras/1');
    // 23-dic-2026 · El POST debe terminar de leer su cuerpo antes de que llegue el siguiente GET.
    await siguienteVuelta();
    const segunda = pedir('/produccion/buscar', {});
    await siguienteVuelta();
    const tercera = pedir('/compras/2');
    await siguienteVuelta();
    const fuera = await pedir('/compras/3');
    revisar(fuera, 503);
    assert.equal(fuera.reintentar, '1');
    assert.deepEqual(orden, ['movimientos']);
    bloqueo.resolver(vacia);
    revisar(await activa);
    revisar(await primera, 500);
    revisar(await segunda);
    revisar(await tercera, 500);
    assert.deepEqual(orden, ['movimientos', 1, 'producción', 2]);
});

// 23-dic-2026 · Un 504 no deja sitio mientras la base siga trabajando. Una espera vencida nunca inicia una lectura.
test('la lectura conserva el turno después del 504 y quien agota la espera recibe 503 con Retry-After', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: instante });
    const bloqueo = aplazar();
    const lectura = t.mock.method(Movimiento, 'findAndCountAll', async () => bloqueo.promesa);
    const compras = t.mock.method(OrdenCompra, 'findOne', async () => null);
    const pedir = puerta();
    const activa = pedir('/movimientos');
    await siguienteVuelta();
    t.mock.timers.tick(1000);
    const espera = pedir('/compras/1');
    await siguienteVuelta();
    t.mock.timers.tick(7000);
    revisar(await activa, 504);
    assert.equal(lectura.mock.callCount(), 1);
    assert.equal(compras.mock.callCount(), 0);
    const nueva = pedir('/compras/2');
    await siguienteVuelta();
    t.mock.timers.tick(1000);
    const vencida = await espera;
    revisar(vencida, 503);
    assert.equal(vencida.reintentar, '1');
    assert.equal(compras.mock.callCount(), 0);
    bloqueo.rechazar(new Error('Falla tardía'));
    revisar(await nueva, 404);
    assert.equal(compras.mock.callCount(), 1);
    assert.equal(compras.mock.calls[0].arguments[0].where.id, 2);
});

// 23-dic-2026 · Quien esperó seis segundos solo tiene dos segundos más para responder.
test('la espera y la consulta usan el mismo tope de ocho segundos', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: instante });
    const primera = aplazar();
    const segunda = aplazar();
    const vacia = { rows: [], count: 0 };
    t.mock.method(Movimiento, 'findAndCountAll', async () => primera.promesa);
    const produccion = t.mock.method(ProduccionProyecto, 'findAndCountAll', async () => segunda.promesa);
    const pedir = puerta();
    const activa = pedir('/movimientos');
    await siguienteVuelta();
    const espera = pedir('/produccion/buscar', {});
    await siguienteVuelta();
    t.mock.timers.tick(6000);
    assert.equal(produccion.mock.callCount(), 0);
    primera.resolver(vacia);
    revisar(await activa);
    assert.equal(produccion.mock.callCount(), 1);
    t.mock.timers.tick(2000);
    revisar(await espera, 504);
    segunda.resolver(vacia);
    revisar(await pedir('/movimientos'));
});

// 23-dic-2026 · Revisar la ficha real con dos datos seguidos y el permiso de dinero sobre las notas de la compra.
test('compras tapa las cuentas contiguas y solo muestra las notas con permiso', async (t) => {
    simularCompras(t);
    const observaciones = 'Depositar a CUENTA BANORTE 0123456789 0000001111. CLABE 012345678901234567 1205.00';
    const proyecto = 'Toldo de prueba, PLAZA DOS MIL';
    t.mock.method(OrdenCompra, 'findOne', async () => ({ ...orden, observaciones }));
    t.mock.method(SolicitudCompra, 'findAll', async () => [{ orden_compra_id: orden.id, pedidoOrigen: { proyecto } }]);
    for (const alcances of ['conector.leer', ambas]) {
        const pedir = puerta({ alcances });
        const dinero = alcances === ambas;
        const ficha = await pedir('/compras/7');
        assert.equal(ficha.estado, 200);
        assert.equal(ficha.json.orden.notas, dinero ? 'Depositar a CUENTA BANORTE •••• 6789 •••• 1111. CLABE •••• 4567 1205.00' : null);
        assert.equal(ficha.json.orden.proyecto, proyecto);
        const lista = revisar(await pedir('/compras/buscar', {}), 200, dinero);
        assert.equal(lista.ordenes[0].proyecto, proyecto);
    }
});
