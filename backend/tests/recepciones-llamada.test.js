/**
 * Carla recibe material por teléfono (12-dic-2026): por qué llegadas pregunta y cómo se registra la entrada.
 * Lo último corre contra un Postgres LOCAL de prueba con las tablas de Planta (PRUEBA_PG_URL), con la recepción de verdad;
 * sin él se salta. Deja en esa base sus renglones «PRUEBA».
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug']) console[m] = () => {};
const URL_PG = process.env.PRUEBA_PG_URL || '';
const esLocal = (() => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(URL_PG).hostname); } catch { return false; } })();
process.env.DATABASE_URL = esLocal ? URL_PG : 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';

const { porRecibir, leerRecepcion, recibirPorLlamada, leerPorRecibir, diaLlegada } = await import('../src/routes/sistemas/recepciones.js');

const AHORA = new Date('2026-12-12T11:40:00-06:00');
let n = 0;
const art = (id, nombre, pedidas, recibidas = 0, stock = 0) => ({ id: ++n, articulo_id: id, cantidad_solicitada: `${pedidas}.00`, cantidad_recibida: `${recibidas}.00`, articulo: { nombre, unidad: 'PIEZAS', stock_actual: stock } });
const orden = (id, ticket_id, o) => ({ id, ticket_id, estado: 'enviada', proveedor_id: 1, proveedor: { nombre: 'PROVEEDOR A' }, fecha_envio: o.created_at, ...o });

test('pregunta por lo que ya debió llegar; lo que se espera después, lo viejo y lo recibido, no', () => {
    const r = porRecibir([
        orden(1, 'OC-TAPA', { created_at: '2026-12-11T17:54:00Z', fecha_llegada_estimada: '2026-12-11T00:00:00Z', detalles: [art(236, 'TAPA OREJA 3"', 50)] }),
        orden(2, 'OC-PLACAS', { created_at: '2026-12-11T17:45:00Z', fecha_llegada_estimada: '2026-12-18T00:00:00Z', detalles: [art(5, 'PLACA CHICA', 50)] }),
        orden(3, 'OC-VIEJA', { created_at: '2026-09-24T12:00:00Z', fecha_llegada_estimada: '2026-09-27T00:00:00Z', detalles: [art(6, 'TOPE', 1000)] }),
        orden(4, 'OC-YA', { estado: 'recibida', created_at: '2026-12-02T12:00:00Z', detalles: [art(7, 'CABLE', 10, 10)] }),
        orden(5, 'OC-PARCIAL', { estado: 'parcial', created_at: '2026-11-25T12:00:00Z', fecha_llegada_estimada: '2026-11-27T00:00:00Z', detalles: [art(8, 'TENSOR', 2), art(9, 'POLIURETANO', 30, 30)] }),
        orden(6, 'OC-SINFECHA', { created_at: '2026-12-11T20:00:00Z', detalles: [art(10, 'LIJA', 100)] })
    ], AHORA);
    assert.deepEqual(r.map((o) => o.folio), ['OC-TAPA', 'OC-PARCIAL']);
    assert.deepEqual(r[1].articulos.map((a) => [a.nombre, a.pendientes]), [['TENSOR', 2]], 'solo lo que falta');
    assert.equal(diaLlegada('2026-12-11T00:00:00Z'), '2026-12-11', 'el día tal cual, no el de antes');
});

test('dos órdenes iguales son una sola llegada; recibida una, la otra ya no se pregunta', () => {
    const par = (r1 = 0) => [
        orden(170, 'OC-011226', { estado: r1 ? 'recibida' : 'enviada', created_at: '2026-12-01T03:50:00Z', fecha_llegada_estimada: '2026-12-02T00:00:00Z', detalles: [art(629, 'BARRA RIGIDA', 300, r1, -20), art(270, 'SOPORTE', 10, r1 ? 10 : 0, -1)] }),
        orden(175, 'OC-041226', { created_at: '2026-12-04T00:43:00Z', fecha_llegada_estimada: '2026-12-07T00:00:00Z', detalles: [art(270, 'SOPORTE', 10, 0, -1), art(629, 'BARRA RIGIDA', 300, 0, -20)] })
    ];
    const r = porRecibir(par(), AHORA);
    assert.deepEqual(r.map((o) => [o.folio, o.gemelas]), [['OC-011226', ['OC-041226']]]);
    assert.equal(r[0].articulos[0].sinEntrada, true);
    assert.deepEqual(porRecibir(par(300), AHORA), []);
});

test('la petición: cantidad en número y mayor a cero, sin repetir renglón, con su llamada', () => {
    const b = { quien: 'Carla', ref: 'llamada-1', articulos: [{ detalleId: 1, cantidad: 50 }] };
    assert.equal(leerRecepcion('oc-111226-1754-02', b).folio, 'OC-111226-1754-02');
    for (const malo of [{ ...b, ref: '' }, { ...b, quien: '' }, { ...b, articulos: [] }, { ...b, articulos: [{ detalleId: 1, cantidad: '50' }] },
        { ...b, articulos: [{ detalleId: 1, cantidad: 0 }] }, { ...b, articulos: [{ detalleId: 1, cantidad: 2 }, { detalleId: 1, cantidad: 3 }] }]) assert.ok(leerRecepcion('OC-111226-1754-02', malo).error);
    assert.ok(leerRecepcion('PED-111226-1754-02', b).error);
});

test('Postgres: recibe, suma al stock, no repite la misma llamada ni se pasa de lo pedido', { skip: esLocal ? false : 'sin PRUEBA_PG_URL local' }, async () => {
    const M = await import('../src/models/index.js');
    const { sequelize } = M;
    after(() => sequelize.close());
    const u = `${process.pid}`.slice(-6).padStart(6, '0');
    const al = await M.Almacen.create({ nombre: `PRUEBA ${u}`, codigo: `P${u}` });
    const cat = await M.Categoria.create({ nombre: `PRUEBA ${u}`, almacen_id: al.id });
    const ubi = await M.Ubicacion.create({ codigo: `P${u}`, almacen: 'A', almacen_id: al.id });
    await M.Usuario.create({ nombre: 'ADMIN', email: `a${u}@x.mx`, password: 'secreto1', rol: 'administrador', activo: true });
    const alm = await M.Usuario.create({ nombre: 'ALMACEN', email: `b${u}@x.mx`, password: 'secreto1', rol: 'almacen', activo: true });
    const prov = await M.Proveedor.create({ nombre: `PROVEEDOR ${u}` });
    const a = await M.Articulo.create({ nombre: 'TAPA', codigo_ean13: `7500000${u}`, categoria_id: cat.id, ubicacion_id: ubi.id, unidad: 'PIEZAS', stock_actual: 0 });
    const crear = async (folio) => {
        const o = await M.OrdenCompra.create({ ticket_id: folio, proveedor_id: prov.id, usuario_creador_id: alm.id, estado: 'enviada', fecha_envio: new Date(), fecha_llegada_estimada: new Date(Date.now() - 2 * 864e5) });
        const d = await M.DetalleOrdenCompra.create({ orden_compra_id: o.id, articulo_id: a.id, cantidad_solicitada: 50 });
        return { o, d };
    };
    const { o, d } = await crear(`OC-${u}-0001-01`);
    await crear(`OC-${u}-0002-01`);
    const stock = async () => Number((await M.Articulo.findByPk(a.id)).stock_actual);
    const lista = (await leerPorRecibir()).cuerpo.ordenes.filter((x) => x.folio.includes(u));
    assert.deepEqual(lista.map((x) => [x.folio, x.gemelas, x.articulos[0].pendientes]), [[`OC-${u}-0001-01`, [`OC-${u}-0002-01`], 50]]);

    const pide = (ref, cantidad) => recibirPorLlamada(o.ticket_id, { quien: 'lo confirmó Encargado A en la llamada con Carla', ref, articulos: [{ detalleId: d.id, cantidad }] });
    const demas = await pide('llamada-0', 60);
    assert.equal(demas.codigo, 400);
    assert.match(demas.cuerpo.error, /solo quedan 50/);
    assert.equal(await stock(), 0);

    const r = await pide('llamada-1', 30);
    assert.deepEqual([r.codigo, r.cuerpo.estado, r.cuerpo.recibidos[0].cantidad, r.cuerpo.recibidos[0].pendientes, r.cuerpo.gemelas], [200, 'parcial', 30, 20, [`OC-${u}-0002-01`]]);
    assert.equal(await stock(), 30);
    const otra = await pide('llamada-1', 30);
    assert.equal(otra.cuerpo.ya, true);
    assert.equal(await stock(), 30, 'la misma llamada no suma dos veces');
    const mov = await M.Movimiento.findOne({ where: { orden_compra_id: o.id } });
    assert.equal((await M.Usuario.findByPk(mov.usuario_id)).rol, 'almacen');
    assert.match(mov.observaciones, /Encargado A en la llamada con Carla/);

    // Dos a la vez por lo que falta (el botón y la llamada): solo entra una.
    const dos = await Promise.all([pide('llamada-2', 20), pide('llamada-3', 20)]);
    assert.deepEqual(dos.map((x) => x.codigo).sort(), [200, 400]);
    assert.equal(await stock(), 50);
    assert.equal((await M.OrdenCompra.findByPk(o.id)).estado, 'recibida');
    assert.equal((await pide('llamada-4', 1)).codigo, 409);
    assert.deepEqual((await leerPorRecibir()).cuerpo.ordenes.filter((x) => x.folio.includes(u)), [], 'la orden gemela ya no se pregunta');
});
