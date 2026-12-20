/**
 * Corregir una orden rechazada desde Oficina. La regla pura corre siempre; lo demás, contra un Postgres LOCAL con
 * PRUEBA_PG_URL (ver calidad-pg.test.js). Crea sus propios datos y los borra.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
const URL_PG = process.env.PRUEBA_PG_URL || '';
const esLocal = (() => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(URL_PG).hostname); } catch { return false; } })();
const skip = esLocal ? false : 'sin PRUEBA_PG_URL local';
process.env.DATABASE_URL = esLocal ? URL_PG : 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';
delete process.env.RESEND_API_KEY;

const { renglones, editarOrdenDesdeOficina } = await import('../src/services/editarOrdenOficina.service.js');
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
