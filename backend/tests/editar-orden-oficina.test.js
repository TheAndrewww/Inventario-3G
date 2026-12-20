/**
 * Corregir una orden rechazada y cerrar una recibida en parte desde Oficina. La regla pura corre siempre; lo demás, contra un Postgres LOCAL con
 * PRUEBA_PG_URL (ver calidad-pg.test.js). Crea sus propios datos y los borra.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
const URL_PG = process.env.PRUEBA_PG_URL || '';
const esLocal = (() => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(URL_PG).hostname); } catch { return false; } })();
const skip = esLocal ? false : 'sin PRUEBA_PG_URL local';
process.env.DATABASE_URL = esLocal ? URL_PG : 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';
delete process.env.RESEND_API_KEY;

const { renglones, editarOrdenDesdeOficina } = await import('../src/services/editarOrdenOficina.service.js');
const { cerrarDesdeOficina, impedimentoCierre, textoCierre } = await import('../src/services/cerrarOrdenOficina.service.js');
const { recibirDesdeOficina } = await import('../src/services/recibirOficina.service.js');
const { celdaDeCampana } = await import('../src/routes/sistemas/juntaCierres.js');
const { actualizarOrdenCompra, rechazarOrden } = await import('../src/controllers/ordenesCompra.controller.js');
const { sequelize } = await import('../src/config/database.js');
const M = await import('../src/models/index.js');

test('renglones: limpia lo bueno y explica lo malo', () => {
  assert.deepEqual(renglones([{ articulo_id: '3', cantidad: '2.505' }]), { lista: [{ id: 3, cantidad: 2.51 }] });
  assert.match(renglones([]).error, /al menos uno/);
  assert.match(renglones(null).error, /al menos uno/);
  for (const cantidad of [0, -1, '', 'x', null, 1e9]) assert.match(renglones([{ articulo_id: 1, cantidad }]).error, /mayor que 0/);
  assert.match(renglones([{ articulo_id: 1, cantidad: 1 }, { articulo_id: 1, cantidad: 2 }]).error, /repetido/);
  assert.match(renglones([{ articulo_id: 'x', cantidad: 1 }]).error, /Revisa/);
});

const X = 'PRUEBA-EDO-' + process.pid;
let u, prov, arts, n = 0;
const ordenes = [];
before(async () => {
  if (!esLocal) return;
  u = await M.Usuario.create({ nombre: X, email: X.toLowerCase() + '@prueba.local', password: 'x'.repeat(12), rol: 'compras' });
  prov = await M.Proveedor.create({ nombre: X });
  const cat = await M.Categoria.create({ nombre: X });
  const ubi = await M.Ubicacion.create({ codigo: X.slice(-18), almacen: 'A', pasillo: 'A', estante: 'A', nivel: 'A' }).catch(() => null);
  arts = [];
  for (const [i, costo] of [10, 20, 30].entries())
    arts.push(await M.Articulo.create({ nombre: X + '-' + i, sku: X + '-' + i, codigo_ean13: String(process.pid).padStart(11, '7') + i + '0', unidad: 'piezas', costo_unitario: costo,
      categoria_id: cat.id, ubicacion_id: ubi?.id, stock_actual: 0, stock_minimo: 1, stock_maximo: 5 }));
});
after(async () => {
  if (esLocal) {
    await M.SolicitudCompra.destroy({ where: { usuario_solicitante_id: u.id } });
    await M.AvisoWhatsApp.destroy({ where: { referencia_id: ordenes, tipo: 'compra_cancelada' } });
    const movs = (await M.Movimiento.findAll({ where: { orden_compra_id: ordenes }, attributes: ['id'] })).map((x) => x.id);
    await M.DetalleMovimiento.destroy({ where: { movimiento_id: movs } });
    await M.Movimiento.destroy({ where: { id: movs } });
    await M.DetalleOrdenCompra.destroy({ where: { orden_compra_id: ordenes } });
    await M.OrdenCompra.destroy({ where: { id: ordenes } });
    for (const a of arts) await sequelize.query('DELETE FROM articulos WHERE id = ' + a.id);
    await sequelize.query('DELETE FROM notificaciones WHERE usuario_id = ' + u.id);
    await M.Categoria.destroy({ where: { nombre: X } });
    await M.Ubicacion.destroy({ where: { codigo: X.slice(-18) } });
    await M.Proveedor.destroy({ where: { id: prov.id } });
    await M.Usuario.destroy({ where: { id: u.id } });
  }
  await sequelize.close();
});
// Una orden de 2 artículos con sus solicitudes, rechazada por el mismo camino que usa Dirección.
async function rechazada() {
  const o = await M.OrdenCompra.create({ ticket_id: X + '-' + ++n, proveedor_id: prov.id, usuario_creador_id: u.id, estado: 'pendiente_aprobacion', total_estimado: 130 });
  ordenes.push(o.id);
  await M.DetalleOrdenCompra.bulkCreate([
    { orden_compra_id: o.id, articulo_id: arts[0].id, cantidad_solicitada: 5, costo_unitario: 12, subtotal: 60 },
    { orden_compra_id: o.id, articulo_id: arts[1].id, cantidad_solicitada: 2, costo_unitario: 35, subtotal: 70 },
  ]);
  const s = [];
  for (const i of [0, 1, 2])
    s.push(await M.SolicitudCompra.create({ ticket_id: `${X}-${n}-S${i}`, articulo_id: arts[i].id, cantidad_solicitada: 1, usuario_solicitante_id: u.id,
      ...(i < 2 ? { estado: 'en_orden', orden_compra_id: o.id } : {}) }));
  const res = { status(c) { this.c = c; return this; }, json(x) { this.x = x; return this; } };
  await rechazarOrden({ params: { id: o.id }, body: { motivo: 'Es mucho' }, usuario: { id: u.id, nombre: X, rol: 'administrador' } }, res);
  assert.equal(res.x?.success, true);
  await o.reload();
  assert.equal(o.estado, 'rechazada');
  return { o, s };
}
const estados = async (s) => { for (const x of s) await x.reload(); return s.map((x) => [x.estado, x.orden_compra_id]); };

test('cambia cantidad, quita uno y agrega otro: misma orden, por autorizar y sin pedir doble', { skip }, async () => {
  const { o, s } = await rechazada();
  assert.deepEqual(await estados(s), [['pendiente', null], ['pendiente', null], ['pendiente', null]]);
  let avisado = 0;
  const r = await editarOrdenDesdeOficina({ id: o.id, fecha: '2026-12-28', observaciones: ' menos ', usuario: { nombre: X },
    articulos: [{ articulo_id: arts[0].id, cantidad: 3 }, { articulo_id: arts[2].id, cantidad: 2 }] }, { avisos: async (id) => { avisado = id; } });
  assert.deepEqual(r, { success: true, folio: o.ticket_id });
  assert.equal(avisado, o.id);
  await o.reload();
  assert.deepEqual([o.estado, Number(o.total_estimado), o.motivo_rechazo, o.aprobado_por_id, o.observaciones], ['pendiente_aprobacion', 96, null, null, 'menos']);
  const d = await M.DetalleOrdenCompra.findAll({ where: { orden_compra_id: o.id }, order: [['articulo_id', 'ASC']] });
  assert.deepEqual(d.map((x) => [x.articulo_id, Number(x.cantidad_solicitada), Number(x.costo_unitario)]), [[arts[0].id, 3, 12], [arts[2].id, 2, 30]]);
  assert.deepEqual(await estados(s), [['en_orden', o.id], ['pendiente', null], ['en_orden', o.id]]);
  // Otra ventana abierta con la misma orden ya no la puede cambiar.
  const otra = await editarOrdenDesdeOficina({ id: o.id, fecha: '2026-12-28', articulos: [{ articulo_id: arts[0].id, cantidad: 9 }] }, { avisos: async () => assert.fail('no avisa') });
  assert.equal(otra.status, 409);
});

test('dos correcciones a la vez: solo entra una', { skip }, async () => {
  const { o } = await rechazada();
  const una = (cantidad) => editarOrdenDesdeOficina({ id: o.id, fecha: '2026-12-28', articulos: [{ articulo_id: arts[0].id, cantidad }] }, { avisos: async () => {} });
  const r = await Promise.all([una(1), una(2)]);
  assert.deepEqual(r.map((x) => x.status || 200).sort(), [200, 409]);
  assert.equal(await M.DetalleOrdenCompra.count({ where: { orden_compra_id: o.id } }), 1);
});

test('un artículo que no existe no deja la orden a medias, y si falla el aviso la corrección queda', { skip }, async () => {
  const { o } = await rechazada();
  assert.equal((await editarOrdenDesdeOficina({ id: o.id, fecha: '2026-12-28', articulos: [{ articulo_id: 2147483000, cantidad: 1 }] })).status, 400);
  assert.equal((await editarOrdenDesdeOficina({ id: o.id, fecha: '2026-02-31', articulos: [{ articulo_id: arts[0].id, cantidad: 1 }] })).status, 400);
  await o.reload();
  assert.equal(o.estado, 'rechazada');
  assert.equal(await M.DetalleOrdenCompra.count({ where: { orden_compra_id: o.id } }), 2);
  const error = console.error; console.error = () => {};
  const r = await editarOrdenDesdeOficina({ id: o.id, fecha: '2026-12-28', articulos: [{ articulo_id: arts[0].id, cantidad: 1 }] }, { avisos: async () => { throw Error('sin red'); } });
  console.error = error;
  assert.equal(r.success, true);
});

test('corregirla en Planta tampoco deja sus solicitudes sueltas', { skip }, async () => {
  const { o, s } = await rechazada();
  const res = { status(c) { this.c = c; return this; }, json(x) { this.x = x; return this; } };
  await actualizarOrdenCompra({ params: { id: o.id }, usuario: { id: u.id, nombre: X, rol: 'compras' }, body: { articulos: [{ articulo_id: arts[0].id, cantidad: 4 }] } }, res);
  assert.equal(res.c, 200);
  assert.deepEqual(await estados(s), [['en_orden', o.id], ['pendiente', null], ['pendiente', null]]);
});

// Una orden autorizada de 2 artículos (5 y 2) de la que llegaron 3 del primero.
async function parcial() {
  const o = await M.OrdenCompra.create({ ticket_id: X + '-' + ++n, proveedor_id: prov.id, usuario_creador_id: u.id, estado: 'parcial', total_estimado: 130, created_at: new Date(Date.now() - 9 * 864e5) });
  ordenes.push(o.id);
  const d = await M.DetalleOrdenCompra.bulkCreate([
    { orden_compra_id: o.id, articulo_id: arts[0].id, cantidad_solicitada: 5, cantidad_recibida: 3 },
    { orden_compra_id: o.id, articulo_id: arts[1].id, cantidad_solicitada: 2 },
  ], { returning: true });
  const s = await M.SolicitudCompra.create({ ticket_id: `${X}-${n}-S`, articulo_id: arts[1].id, cantidad_solicitada: 2, usuario_solicitante_id: u.id, estado: 'en_orden', orden_compra_id: o.id });
  return { o, d, s };
}

test('cerrar: solo una recibida en parte que no ha cambiado', () => {
  const orden = { estado: 'parcial', detalles: [{ id: 1, cantidad_recibida: '3.00' }] };
  assert.equal(impedimentoCierre(orden, { 1: 3 }), null);
  assert.equal(impedimentoCierre(null).status, 404);
  for (const r of [undefined, {}, { 1: 4 }]) assert.match(impedimentoCierre(orden, r).error, /otra llegada/);
  for (const estado of ['recibida', 'enviada', 'cancelada']) assert.equal(impedimentoCierre({ ...orden, estado }, { 1: 3 }).status, 409);
  assert.equal(textoCierre({ ticket_id: 'OC-1', proveedor: { nombre: 'UNO' } }, [{ faltante: 2, unidad: 'piezas', nombre: 'TAPA' }], 'Susana', ''),
    'Susana cerró desde Oficina la orden de UNO y anuló lo que faltaba: 2 piezas TAPA. Orden OC-1.');
});

test('cerrar: anula lo que falta, no toca existencias ni vuelve a pedirlo, y avisa a Sofía', { skip }, async () => {
  const { o, d, s } = await parcial();
  const antes = (await arts[0].reload()).stock_actual;
  const recibidas = { [d[0].id]: 3, [d[1].id]: 0 };
  const r = await Promise.all([1, 2].map(() => cerrarDesdeOficina({ id: o.id, recibidas, nota: 'ya no lo fabrican', usuario: { id: u.id, nombre: X } })));
  assert.deepEqual(r.map((x) => x.status || 200).sort(), [200, 409]);
  await o.reload(); await s.reload();
  assert.equal(o.estado, 'recibida');
  assert.deepEqual(o.cierre_incompleto.faltantes.map((f) => f.faltante), [2, 2]);
  assert.equal(s.estado, 'completada');
  assert.equal((await arts[0].reload()).stock_actual, antes);
  assert.equal(await M.SolicitudCompra.count({ where: { usuario_solicitante_id: u.id, estado: 'pendiente', articulo_id: arts[1].id, motivo: { [Op.like]: '%Faltante%' } } }), 0);
  const avisos = await M.AvisoWhatsApp.findAll({ where: { referencia_id: o.id, tipo: 'compra_cancelada' } });
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].mensaje, /cerró desde Oficina.*ya no lo fabrican/);
});

test('«sí había llegado»: completa la orden, suma la existencia y deja el tache de Almacén', { skip }, async () => {
  const { o, d } = await parcial();
  const antes = Number((await arts[0].reload()).stock_actual);
  const fecha = new Date(Date.now() - 2 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
  const donde = { area: 'almacen', ...celdaDeCampana(fecha) };
  const previa = (await M.CampanaControl.findOne({ where: donde }))?.get({ plain: true });
  const r = { c: 200 };
  const res = { status(c) { r.c = c; return res; }, json(x) { r.x = x; return res; } };
  await recibirDesdeOficina({ usuario: { id: u.id, nombre: X, rol: 'compras' }, body: { id: o.id, fecha, errorAlmacen: true,
    articulos: [{ detalle_id: d[0].id, cantidad: 2, recibidas: 3 }, { detalle_id: d[1].id, cantidad: 2, recibidas: 0 }] } }, res);
  assert.deepEqual([r.c, r.x.success, r.x.tache], [200, true, true]);
  await o.reload();
  assert.equal(o.estado, 'recibida');
  assert.equal(Number((await arts[0].reload()).stock_actual), antes + 2);
  const celda = await M.CampanaControl.findOne({ where: donde });
  assert.equal(celda.status, 'bad');
  assert.ok(celda.note.includes(o.ticket_id) && celda.note.includes('NO REGISTRÓ'));
  if (previa) await celda.update({ status: previa.status, note: previa.note }); else await celda.destroy();
});
