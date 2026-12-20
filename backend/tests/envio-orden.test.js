import test from 'node:test';
import assert from 'node:assert/strict';
import { diezDigitos, envioVisible, salirDesde, textoOrden } from '../src/services/envioOrden.service.js';

test('Solas: de lunes a viernes de 8 a 21 h de México', () => {
  const d = (s) => salirDesde(new Date(s + '-06:00')).getTime();
  const t = (s) => new Date(s + '-06:00').getTime();
  assert.equal(d('2026-12-21T10:15:00'), t('2026-12-21T10:15:00'), 'lunes en horario');
  assert.equal(d('2026-12-21T06:00:00'), t('2026-12-21T08:00:00'), 'temprano');
  assert.equal(d('2026-12-21T21:00:00'), t('2026-12-22T08:00:00'), 'noche');
  assert.equal(d('2026-12-18T22:30:00'), t('2026-12-21T08:00:00'), 'viernes noche → lunes');
  assert.equal(d('2026-12-19T11:00:00'), t('2026-12-21T08:00:00'), 'sábado → lunes');
  assert.equal(d('2026-12-20T23:59:00'), t('2026-12-21T08:00:00'), 'domingo → lunes');
});

test('Teléfonos: 10 dígitos, con o sin 52', () => {
  for (const x of ['462 123 45 67', '+52 462 123 4567', '5214621234567']) assert.equal(diezDigitos(x), '4621234567');
  for (const x of ['', null, '462123', '4621234567890123', '14621234567']) assert.equal(diezDigitos(x), null);
});

test('Lo que esperó más de media hora se ve como «no salió» y lo cortado, por confirmar', () => {
  const ahora = Date.now(), hace = (m) => new Date(ahora - m * 60000);
  assert.equal(envioVisible(null), null);
  assert.equal(envioVisible({ estado: 'pendiente', salir_desde: hace(5) }, ahora).estado, 'pendiente');
  assert.match(envioVisible({ estado: 'pendiente', salir_desde: hace(31) }, ahora).error, /no estaba conectado/);
  assert.equal(envioVisible({ estado: 'pendiente', salir_desde: hace(-600) }, ahora).estado, 'pendiente', 'programada para el lunes');
  assert.equal(envioVisible({ estado: 'enviando', tomado_en: hace(6) }, ahora).estado, 'por_confirmar');
});

test('El mensaje saluda por su nombre, lista lo pedido y no lleva importes', () => {
  const orden = { ticket_id: 'OC-1', proveedor: { contacto: 'PACO RUIZ' }, total_estimado: 999,
    detalles: [{ cantidad_solicitada: '1500.00', articulo: { nombre: 'TAPA', unidad: 'piezas' } }] };
  const t = textoOrden(orden);
  assert.match(t, /^Buen día PACO\. .*OC-1 de 3G:/);
  assert.match(t, /• 1,500 piezas TAPA/);
  assert(!/\$|999/.test(t));
  assert.match(textoOrden({ ...orden, proveedor: {}, detalles: Array(30).fill(orden.detalles[0]) }), /^Buen día\. [\s\S]*y 5 más, en el PDF/);
});

test('Con base: sale una sola vez, solo a los marcados, y sin línea no sale', { skip: !process.env.PRUEBA_PG_URL }, async (t) => {
  process.env.DATABASE_URL = process.env.PRUEBA_PG_URL;
  const { sequelize } = await import('../src/config/database.js');
  assert.equal(sequelize.config.host, '127.0.0.1');
  const { Articulo, ArticuloProveedor, Categoria, DetalleOrdenCompra, OrdenCompra, Proveedor, Usuario } = await import('../src/models/index.js');
  const { OrdenEnvio, ProveedorEnvio } = await import('../src/models/EnvioProveedor.js');
  const s = await import('../src/services/envioOrden.service.js');
  sequelize.options.logging = false;
  t.after(() => sequelize.close());
  await OrdenEnvio.sync(); await ProveedorEnvio.sync();
  await OrdenEnvio.destroy({ where: {} });
  const x = String(Date.now());
  const u = await Usuario.findOne() || await Usuario.create({ nombre: 'P', email: x + '@x.mx', password: 'xxxxxxxx', rol: 'compras' });
  const cat = await Categoria.create({ nombre: 'C' + x });
  const p = await Proveedor.create({ nombre: 'PROV ' + x });
  const art = await Articulo.create({ nombre: 'TAPA', categoria_id: cat.id, codigo_ean13: x.slice(-13), stock_minimo: 1, unidad: 'piezas' });
  await ArticuloProveedor.create({ articulo_id: art.id, proveedor_id: p.id });
  let n = 0;
  const nueva = async (estado = 'enviada') => {
    const o = await OrdenCompra.create({ ticket_id: 'OC-' + x.slice(-8) + '-' + ++n, proveedor_id: p.id, usuario_creador_id: u.id, estado });
    await DetalleOrdenCompra.create({ orden_compra_id: o.id, articulo_id: art.id, cantidad_solicitada: 5, costo_unitario: 0, subtotal: 0 });
    return o;
  };
  const pdf = async () => ({ datos: Buffer.from('%PDF') });
  const usuario = { id: u.id, nombre: 'Susana' };
  const lunes = new Date('2026-12-21T16:00:00Z');
  const ver = async (o) => (await OrdenEnvio.findByPk(o.id))?.estado;

  assert.deepEqual((await s.articulosDeProveedor(p.id)).map((a) => a.id), [art.id], 'cuenta aunque no sea su proveedor principal');
  const o1 = await nueva();
  assert.equal(await s.encolarAutomatico(o1, lunes), false, 'sin marcar no sale');
  assert.equal((await s.pedirEnvio({ id: o1.id, usuario })).status, 422, 'sin teléfono');
  assert.equal((await s.guardarContacto({ id: p.id, contacto: 'Paco', telefono: '', automatico: true, usuario })).status, 422);
  assert.equal((await s.guardarContacto({ id: p.id, contacto: ' Paco  Ruiz ', telefono: '462 123 4567', automatico: true, usuario })).success, true);
  await p.reload();
  assert.deepEqual([p.contacto, p.telefono], ['Paco Ruiz', '4621234567']);

  // Automática: una sola entrega aunque la pidan dos a la vez.
  assert.equal(await s.encolarAutomatico(o1, lunes), true);
  assert.equal(await s.encolarAutomatico(await nueva('pendiente_aprobacion'), lunes), false);
  const a = new Date(lunes.getTime() + 60000);
  assert.deepEqual(await s.tomarEnvios({ lista: false, ahora: a, pdf }), [], 'sin línea no se entrega');
  assert.equal(await ver(o1), 'pendiente');
  const tomadas = (await Promise.all([s.tomarEnvios({ lista: true, ahora: a, pdf }), s.tomarEnvios({ lista: true, ahora: a, pdf })])).flat();
  assert.equal(tomadas.length, 1);
  assert.equal(tomadas[0].telefono, '4621234567');
  assert.match(tomadas[0].texto, /Buen día Paco/);
  assert.equal(await s.resultadoEnvio({ id: o1.id, ok: true }), true);
  assert.equal(await s.encolarAutomatico(o1, lunes), true);
  assert.equal(await ver(o1), 'enviado', 'lo ya mandado no vuelve a la fila');
  assert.equal((await s.pedirEnvio({ id: o1.id, usuario })).status, 409);
  assert.equal((await s.pedirEnvio({ id: o1.id, otraVez: true, usuario })).success, true);

  // Sin conectar más de media hora: no sale sola después.
  const o2 = await nueva();
  await s.encolarAutomatico(o2, lunes);
  assert(!(await s.tomarEnvios({ lista: true, ahora: new Date(lunes.getTime() + 31 * 60000), pdf })).some((y) => y.id === o2.id));
  assert.equal(await ver(o2), 'no_salio');

  // Cancelada antes de salir, y cortada al mandarla.
  const o3 = await nueva(); await s.encolarAutomatico(o3, lunes); await o3.update({ estado: 'cancelada' });
  assert(!(await s.tomarEnvios({ lista: true, ahora: a, pdf })).some((y) => y.id === o3.id));
  assert.equal(await ver(o3), 'no_salio');
  assert.equal((await s.pedirEnvio({ id: o3.id, usuario })).status, 409);
  const o4 = await nueva(); await s.encolarAutomatico(o4, lunes);
  assert((await s.tomarEnvios({ lista: true, ahora: a, pdf })).some((y) => y.id === o4.id));
  await s.resultadoEnvio({ id: o4.id, ok: false, incierto: true, error: 'Se cortó' });
  assert.equal(await ver(o4), 'por_confirmar');
  assert.equal((await s.pedirEnvio({ id: o4.id, usuario })).status, 409);
  const { automaticos, envios } = await s.enviosDeCompras([o1.id, o2.id, o4.id]);
  assert(automaticos.has(p.id));
  assert.equal(envios.get(o4.id).estado, 'por_confirmar');
});
