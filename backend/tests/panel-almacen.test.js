import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHmac, randomBytes } from 'node:crypto';
import express from 'express';
import { canalOficina } from '../src/canalOficina.js';
import { panelAlmacen } from '../src/panelAlmacen/panel.js';

test('Firma específica, perfil de Dirección activo y solo consulta', async (t) => {
  const env = {
    PANEL_OFICINA: '1',
    PANEL_ALMACEN_CONSULTA: '1',
    OFICINA_SUB: 'titular',
    OFICINA_DIRECCION_SUB: 'prueba,otra',
    OFICINA_DIRECCION_USUARIOS: JSON.stringify({ prueba: { id: 7, correo: 'test@example.invalid' } }),
    OFICINA_CLAVE: randomBytes(32).toString('hex'),
  };
  const perfil = { id: 7, activo: true, email: 'test@example.invalid', rol: 'administrador' };
  const app = express();
  app.post(
    '/',
    ...panelAlmacen(env, {
      usuario: () => perfil,
      inventario: async (q, pagina, bajo) => ({ q, pagina, bajo }),
      inventarioCompleto: async () => ({ completo: true }),
      miniaturas: async (ids) => ({ miniaturas: { [ids[0]]: 'data:image/jpeg;base64,AA==' } }),
      cerrarTicket: async (id, u) => ({ ticket: id, quien: u.id }),
      responderPedido: async (id, estado, nota, u) => ({ id, estado, nota, quien: u.id }),
      recibirOrden: async (b, u) => ({ ...b, quien: u.id }),
      cerrarIncompleta: async (b, u) => ({ ...b, cerrada: true, quien: u.id }),
      camionetas: async () => [{ id: 2, nombre: 'NP300' }],
      registrarMovimiento: async (b, u) => ({ ...b, quien: u.id }),
      inventarioPlanta: async (u) => ({ rol: u.rol }),
      articuloPlanta: async (id) => ({ id }),
      ajustarStock: async (b, u) => ({ ...b, quien: u.id }),
      guardarArticulo: async (b, u) => ({ ...b, quien: u.id }),
      etiquetas: async (ids) => ({ ids }),
      iniciarConteo: async () => ({ id: 3 }),
      contarConteo: async (b, u) => ({ ...b, quien: u.id }),
      carpetaObra: async ({ id }) => ({ archivos: [{ id: 'b2_1', nombre: 'MANUF.pdf', categoria: 'manufactura' }], id }),
      paginaObra: async ({ archivo, pagina }) => (archivo === 'b2_1' ? { datos: Buffer.from('JPEG' + pagina), paginas: 3 } : null),
      ticketsObra: async (d) => ({ tickets: [], ...d }),
      paginaTicket: async ({ id }) => (id === 5 ? { datos: Buffer.from('TICKET'), paginas: 1 } : null),
      contarExtra: async (b, u) => ({ ...b, extra: true, quien: u.id }),
      conteoHistorial: async () => ({ total: 2 }),
      agregarAlCiclo: async (b, u) => ({ ...b, agregado: true, quien: u.id }),
      quitarDelCiclo: async (b) => ({ ...b, quitado: true }),
      recibidasAlmacen: async () => [{ id: 1 }],
      requisiciones: async () => [{ id: 2 }],
      pedirCompra: async (b, u) => ({ ...b, quien: u.id }),
    }),
  );
  app.post('/oficina', ...canalOficina('PLANTA', env), (req, res) => res.sendStatus(200));
  const srv = app.listen(0, 'localhost');
  t.after(() => srv.close());
  await once(srv, 'listening');
  const enviar = (extra = {}, ruta = '') => {
    const body = JSON.stringify({
      destino: 'PLANTA_ALMACEN_CONSULTA',
      sub: 'prueba',
      ts: Date.now(),
      nonce: randomBytes(16).toString('hex'),
      accion: 'inventario',
      datos: { pagina: 1, q: 'test', bajo: true },
      ...extra,
    });
    return fetch('http://localhost:' + srv.address().port + ruta, {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Oficina-Firma': createHmac('sha256', env.OFICINA_CLAVE).update(body).digest('hex'),
      },
    });
  };
  const nonce = randomBytes(16).toString('hex');
  const r = await enviar({ nonce });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).data, { q: 'test', pagina: 1, bajo: true });
  // 21-dic-2026 · Inventario completo y miniaturas, como en Oficina; nada más se cuela con ellos.
  assert.deepEqual((await (await enviar({ datos: { completo: true } })).json()).data, { completo: true });
  assert.equal((await enviar({ datos: { completo: true, q: 'x' } })).status, 400);
  const mini = await enviar({ accion: 'miniaturas', datos: { ids: [5] } });
  assert.equal(mini.status, 200);
  assert.deepEqual((await mini.json()).data, { miniaturas: { 5: 'data:image/jpeg;base64,AA==' } });
  for (const ids of [[], [0], ['5'], Array.from({ length: 61 }, (_, i) => i + 1)])
    assert.equal((await enviar({ accion: 'miniaturas', datos: { ids } })).status, 400);
  assert.equal((await enviar({ accion: 'miniaturas', datos: { ids: [5], extra: 1 } })).status, 400);
  // 21-dic-2026 · Cerrar pendientes: solo estas tres, con sus datos revisados y el usuario real de Planta.
  const dato = async (accion, datos) => { const x = await enviar({ accion, datos }); return [x.status, (await x.json()).data]; };
  assert.deepEqual(await dato('cerrarTicket', { id: 9 }), [200, { ticket: 9, quien: 7 }]);
  assert.deepEqual(await dato('responderPedido', { id: 4, estado: 'surtida', nota: '' }), [200, { id: 4, estado: 'surtida', nota: '', quien: 7 }]);
  assert.deepEqual(await dato('responderPedido', { id: 4, estado: 'parcial', nota: '  faltó lona ' }), [200, { id: 4, estado: 'parcial', nota: 'faltó lona', quien: 7 }]);
  const llegada = { id: 3, fecha: '2026-12-21', nota: '', articulos: [{ detalle_id: 8, cantidad: '2', recibidas: 0 }] };
  assert.deepEqual(await dato('recibirOrden', llegada), [200, { ...llegada, articulos: [{ detalle_id: 8, cantidad: 2, recibidas: 0 }], quien: 7 }]);
  const corta = { ...llegada, articulos: [{ detalle_id: 8, cantidad: 0, recibidas: 0 }] };
  assert.deepEqual(await dato('cerrarIncompleta', corta), [200, { ...corta, cerrada: true, quien: 7 }]);
  assert.equal((await enviar({ accion: 'cerrarIncompleta', datos: { ...corta, articulos: [] } })).status, 400);
  // 21-dic-2026 · Contador de entradas y salidas: a un área o camioneta, con cantidad positiva.
  assert.deepEqual(await dato('camionetas', {}), [200, [{ id: 2, nombre: 'NP300' }]]);
  const sale = { operacion: 'salida', articulo_id: 11, cantidad: 2.5, destino_tipo: 'area', destino_area: 'herreria' };
  assert.deepEqual(await dato('registrarMovimiento', sale), [200, { ...sale, quien: 7 }]);
  const entra = { operacion: 'entrada', articulo_id: 11, cantidad: '3', destino_tipo: 'camioneta', camioneta_id: 2 };
  assert.deepEqual(await dato('registrarMovimiento', entra), [200, { ...entra, cantidad: 3, quien: 7 }]);
  for (const malo of [{ ...sale, cantidad: 0 }, { ...sale, cantidad: -1 }, { ...sale, cantidad: 1.234 }, { ...sale, operacion: 'ajuste' },
    { ...sale, destino_area: 'oficina' }, { ...sale, destino_tipo: 'camioneta' }, { ...entra, destino_area: 'pintura' }, { ...sale, extra: 1 }])
    assert.equal((await enviar({ accion: 'registrarMovimiento', datos: malo })).status, 400, JSON.stringify(malo));
  assert.equal((await enviar({ accion: 'camionetas', datos: { x: 1 } })).status, 400);
  // 22-dic-2026 · Conteo cíclico desde el panel: abrir el del día y contar con cantidad física (0 vale).
  assert.deepEqual(await dato('iniciarConteo', {}), [200, { id: 3 }]);
  assert.deepEqual(await dato('contarConteo', { articulo_id: 5, cantidad: '0', nota: ' rota ' }), [200, { articulo_id: 5, cantidad: 0, nota: 'rota', quien: 7 }]);
  assert.deepEqual(await dato('contarConteo', { articulo_id: 5, cantidad: 12.5 }), [200, { articulo_id: 5, cantidad: 12.5, nota: null, quien: 7 }]);
  // 23-dic-2026 · Historial del conteo y contar un artículo fuera de la rotación (mismas reglas de captura).
  assert.deepEqual(await dato('conteoHistorial', {}), [200, { total: 2 }]);
  // 23-dic-2026 · Recepciones (recibidas 90 días), Requisiciones y pedir compra desde el panel.
  assert.deepEqual(await dato('recibidasAlmacen', {}), [200, [{ id: 1 }]]);
  assert.deepEqual(await dato('requisiciones', {}), [200, [{ id: 2 }]]);
  assert.deepEqual(await dato('pedirCompra', { articulo_id: 4, cantidad: 2.5, prioridad: 'alta', motivo: ' obra norte ' }), [200, { articulo_id: 4, cantidad: 2.5, prioridad: 'alta', motivo: 'obra norte', quien: 7 }]);
  for (const malo of [{ articulo_id: 4, cantidad: 0, prioridad: 'alta', motivo: 'obra' }, { articulo_id: 4, cantidad: 1, prioridad: 'ya', motivo: 'obra' },
    { articulo_id: 4, cantidad: 1, prioridad: 'alta', motivo: 'x' }, { articulo_id: 4, cantidad: 1, prioridad: 'alta', motivo: 'obra', precio: 5 }])
    assert.equal((await enviar({ accion: 'pedirCompra', datos: malo })).status, 400, JSON.stringify(malo));
  assert.equal((await enviar({ accion: 'conteoHistorial', datos: { x: 1 } })).status, 400);
  // 23-dic-2026 · Hacer crecer el conteo cíclico: agregar o quitar un artículo de la rotación.
  assert.deepEqual(await dato('agregarAlCiclo', { articulo_id: 9 }), [200, { articulo_id: 9, agregado: true, quien: 7 }]);
  assert.deepEqual(await dato('quitarDelCiclo', { articulo_id: 9 }), [200, { articulo_id: 9, quitado: true }]);
  for (const malo of [{ articulo_id: 0 }, { articulo_id: '9' }, { articulo_id: 9, cantidad: 1 }, {}])
    for (const accion of ['agregarAlCiclo', 'quitarDelCiclo']) assert.equal((await enviar({ accion, datos: malo })).status, 400, accion + JSON.stringify(malo));
  assert.deepEqual(await dato('contarExtra', { articulo_id: 9, cantidad: 3 }), [200, { articulo_id: 9, cantidad: 3, nota: null, extra: true, quien: 7 }]);
  for (const malo of [{ articulo_id: 9, cantidad: -1 }, { articulo_id: 0, cantidad: 1 }, { articulo_id: 9, cantidad: 1, otro: 1 }])
    assert.equal((await enviar({ accion: 'contarExtra', datos: malo })).status, 400, JSON.stringify(malo));
  for (const malo of [{ articulo_id: 5, cantidad: -1 }, { articulo_id: 5, cantidad: '' }, { articulo_id: 5, cantidad: 1.234 }, { articulo_id: 0, cantidad: 1 }, { articulo_id: 5, cantidad: 1, extra: 1 }])
    assert.equal((await enviar({ accion: 'contarConteo', datos: malo })).status, 400, JSON.stringify(malo));
  // 23-dic-2026 · Charly ve la carpeta de producción y los tickets de la obra; las páginas salen como JPEG.
  assert.deepEqual(await dato('carpetaObra', { id: 4 }), [200, { archivos: [{ id: 'b2_1', nombre: 'MANUF.pdf', categoria: 'manufactura' }], id: 4 }]);
  assert.deepEqual(await dato('ticketsObra', { proyecto: ' TOLDO ' }), [200, { tickets: [], proyecto: 'TOLDO', limite: 40 }]);
  const pag = await enviar({ accion: 'paginaObra', datos: { id: 4, archivo: 'b2_1', modo: 'vista', pagina: 2 } });
  assert.deepEqual([pag.status, pag.headers.get('content-type'), pag.headers.get('x-oficina-paginas'), await pag.text()], [200, 'image/jpeg', '3', 'JPEG2']);
  assert.equal((await enviar({ accion: 'paginaObra', datos: { id: 4, archivo: 'otro', modo: 'vista', pagina: 1 } })).status, 404);
  const tk = await enviar({ accion: 'paginaTicket', datos: { id: 5, modo: 'miniatura' } });
  assert.deepEqual([tk.status, tk.headers.get('content-type'), await tk.text()], [200, 'image/jpeg', 'TICKET']);
  for (const [accion, datos] of [['carpetaObra', { id: 0 }], ['paginaObra', { id: 4, archivo: '../x', modo: 'vista', pagina: 1 }], ['paginaObra', { id: 4, archivo: 'b2_1', modo: 'miniatura', pagina: 2 }],
    ['ticketsObra', { proyecto: '' }], ['paginaTicket', { id: 5, modo: 'descarga' }]])
    assert.equal((await enviar({ accion, datos })).status, 400, accion + ' ' + JSON.stringify(datos));
  // 22-dic-2026 · Inventario como el de Planta: lectura, detalle, entrada/salida, alta/cambio de SKU y etiquetas.
  assert.deepEqual(await dato('inventarioPlanta', {}), [200, { rol: 'administrador' }]);
  assert.deepEqual(await dato('articuloPlanta', { id: 5 }), [200, { id: 5 }]);
  assert.deepEqual(await dato('ajustarStock', { operacion: 'entrada', articulo_id: 5, cantidad: '2', observaciones: ' llegó ' }),
    [200, { operacion: 'entrada', articulo_id: 5, cantidad: 2, observaciones: 'llegó', quien: 7 }]);
  assert.deepEqual(await dato('guardarArticulo', { nombre: '  LONA AZUL ', stock_minimo: 3 }), [200, { nombre: 'LONA AZUL', stock_minimo: 3, quien: 7 }]);
  assert.deepEqual(await dato('guardarArticulo', { id: 5, ubicacion_id: 2 }), [200, { id: 5, ubicacion_id: 2, quien: 7 }]);
  assert.deepEqual(await dato('etiquetas', { ids: [5, 5, 6] }), [200, { ids: [5, 6] }]);
  for (const [accion, datos] of [
    ['inventarioPlanta', { x: 1 }], ['articuloPlanta', { id: 0 }],
    ['ajustarStock', { operacion: 'ajuste', articulo_id: 5, cantidad: 1 }], ['ajustarStock', { operacion: 'salida', articulo_id: 5, cantidad: 0 }],
    ['ajustarStock', { operacion: 'salida', articulo_id: 5, cantidad: 1.234 }], ['ajustarStock', { operacion: 'salida', articulo_id: 5, cantidad: 1, x: 1 }],
    ['guardarArticulo', { nombre: 'x' }], ['guardarArticulo', {}], ['guardarArticulo', { nombre: 'LONA', costo_unitario: 5 }],
    ['guardarArticulo', { nombre: 'LONA', activo: false }], ['guardarArticulo', { nombre: 'LONA', stock_actual: -1 }],
    ['guardarArticulo', { nombre: 'LONA', categoria_id: 'a' }], ['guardarArticulo', { id: 5, pendiente_revision: false }],
    ['etiquetas', { ids: [] }], ['etiquetas', { ids: Array.from({ length: 61 }, (_, i) => i + 1) }],
  ]) assert.equal((await enviar({ accion, datos })).status, 400, accion + ' ' + JSON.stringify(datos));
  for (const [accion, datos] of [
    ['cerrarTicket', {}], ['cerrarTicket', { id: 0 }], ['cerrarTicket', { id: 9, estado: 'x' }],
    ['responderPedido', { id: 4, estado: 'parcial', nota: '' }], ['responderPedido', { id: 4, estado: 'pendiente', nota: '' }],
    ['responderPedido', { id: 4, estado: 'cancelada', nota: 'xxx' }], ['responderPedido', { id: 4, estado: 'surtida' }],
    ['recibirOrden', { ...llegada, articulos: [] }], ['recibirOrden', { ...llegada, articulos: [{ detalle_id: 'a', cantidad: 1, recibidas: 0 }] }],
    ['recibirOrden', { ...llegada, extra: 1 }],
  ])
    assert.equal((await enviar({ accion, datos })).status, 400, accion + ' ' + JSON.stringify(datos));
  for (const datos of [{ nonce }, { sub: 'titular' }, { sub: 'otra' }, { destino: 'PLANTA' }, { ts: 1 }])
    assert.equal((await enviar(datos)).status, 403);
  for (const accion of [
    'editar',
    'contar',
    'avanzar',
    'entrada',
    'salida',
    'recibir',
    'entregar',
    'autorizar',
    'responder',
    'pagar',
    'constructor',
  ])
    assert.equal((await enviar({ accion, datos: {} })).status, 400);
  perfil.activo = false;
  assert.equal((await enviar()).status, 403);
  perfil.activo = true;
  perfil.rol = 'compras';
  assert.equal((await enviar()).status, 403);
  perfil.rol = 'administrador';
  const trabajador = { sub: 'almacen-1' };
  const enlace = { ...trabajador, id: 23, correo: 'almacen@example.invalid' };
  const original = { ...perfil };
  Object.assign(perfil, { id: 23, rol: 'almacen', email: 'ALMACEN@example.invalid' });
  for (const valor of [undefined, '{', '{}', JSON.stringify({ ...enlace, id: 0 })]) {
    env.ALMACEN_TITULAR = valor;
    assert.equal((await enviar(trabajador)).status, 403);
  }
  env.ALMACEN_TITULAR = JSON.stringify(enlace);
  const consulta = { ...trabajador, nonce: randomBytes(16).toString('hex') };
  assert.equal((await enviar(consulta)).status, 200);
  assert.equal((await enviar(consulta)).status, 403);
  assert.equal((await enviar({ ...trabajador, destino: 'PLANTA' }, '/oficina')).status, 403);
  assert.equal((await enviar({ sub: 'almacen-2' })).status, 403);
  assert.equal((await enviar({ ...trabajador, accion: 'recibir' })).status, 400);
  assert.equal((await enviar({ ...trabajador, datos: { sub: 'prueba', q: '', pagina: 1 } })).status, 400);
  for (const cambio of [{ id: 7 }, { activo: false }, { rol: 'administrador' }, { email: 'otro@example.invalid' }]) {
    const anterior = { ...perfil };
    Object.assign(perfil, cambio);
    assert.equal((await enviar(trabajador)).status, 403);
    Object.assign(perfil, anterior);
  }
  Object.assign(perfil, original);
  env.PANEL_ALMACEN_CONSULTA = '0';
  assert.equal((await enviar(trabajador)).status, 403);
  assert.equal((await enviar()).status, 403);
});

test('Lecturas de Planta con modelos simulados, sin abrir jornadas ni exponer datos del proveedor', async (t) => {
  const { serviciosPlanta: s } = await import('../src/panelAlmacen/planta.js');
  const ConteoCicloExtra = (await import('../src/models/ConteoCicloExtra.js')).default;
  let extras = [];
  t.mock.method(ConteoCicloExtra, 'findAll', async () => extras.map((articulo_id) => ({ articulo_id })));
  const { OrdenCompra, Movimiento, ProduccionProyecto, ConteoCiclico, ConteoArticulo, Articulo, Almacen, Ubicacion, Seccion } =
    await import('../src/models/index.js');
  const articulo = {
    id: 42,
    nombre: 'Artículo',
    sku: 'SKU-42',
    unidad: 'm',
    stock_actual: '15.50',
    stock_minimo: '8.00',
    costo_unitario: 50,
    ubicacion: { codigo: 'A1', almacen: 'Principal' },
  };
  const detalle = { id: 11, articulo, cantidad_recibida: '0.10', cantidad_solicitada: '0.30' };
  t.mock.method(OrdenCompra, 'findAll', async ({ where }) => {
    assert.deepEqual(where.estado, ['enviada', 'parcial']);
    return [
      {
        id: 31,
        ticket_id: 'OC-31',
        proveedor: { nombre: 'Proveedor', email: 'oculto' },
        detalles: [detalle],
        estado: 'parcial',
      },
    ];
  });
  // 23-dic-2026 · Aviso de WhatsApp «llegó» sin registrar: sale en la orden; uno anterior a la última entrada no.
  const OrdenSeguimiento = (await import('../src/models/OrdenSeguimiento.js')).default;
  t.mock.method(OrdenSeguimiento, 'findAll', async ({ where }) => {
    assert.deepEqual([where.origen, where.estado], ['whatsapp', 'por_confirmar']);
    return [{ orden_id: 31, fecha: '2026-12-22T18:00:00Z', nota: 'ya llegó la lona', datos: { quien: 'Charly' } }, { orden_id: 31, fecha: '2026-12-20T18:00:00Z', nota: 'viejo' }];
  });
  t.mock.method(Movimiento, 'findAll', async () => [{ orden_compra_id: 31, fecha_hora: '2026-12-21T10:00:00Z' }]);
  const [orden] = await s.recepciones();
  assert.deepEqual(orden.avisoWhatsapp, { texto: 'ya llegó la lona', quien: 'Charly', fecha: '2026-12-22T18:00:00Z', sugeridas: [] });
  t.mock.method(Movimiento, 'findAll', async () => [{ orden_compra_id: 31, fecha_hora: '2026-12-23T10:00:00Z' }]);
  assert.equal((await s.recepciones())[0].avisoWhatsapp, undefined);
  assert.equal(orden.lineas[0].faltan, 0.2);
  assert.equal(orden.proveedor, 'Proveedor');
  assert.doesNotMatch(JSON.stringify(orden), /oculto|costo_unitario/);
  detalle.cantidad_recibida = '0.20';
  t.mock.method(Articulo, 'findAndCountAll', async () => ({ count: 1, rows: [articulo] }));
  t.mock.method(Articulo, 'findOne', async () => articulo);
  const inventario = await s.inventario('SKU', 1, false);
  assert.equal(inventario.items[0].stock, 15.5);
  t.mock.method(Almacen, 'findOne', async () => ({ id: 1 }));
  t.mock.method(Seccion, 'findOne', async () => ({ id: 1 }));
  t.mock.method(Ubicacion, 'findAll', async () => [{ id: 1 }]);
  t.mock.method(Articulo, 'findAll', async () => []);
  t.mock.method(ConteoCiclico, 'findOne', async () => null);
  assert.equal((await s.conteo()).id, null);
  // 22-dic-2026 · Con conteo: pendientes por ubicación y lo ya contado con su diferencia.
  t.mock.method(ConteoCiclico, 'findOne', async () => ({ id: 4, total_asignados: 3, articulos_contados: 1, estado: 'pendiente' }));
  t.mock.method(ConteoCiclico, 'findAll', async () => [{ id: 4 }]);
  t.mock.method(ConteoCiclico, 'findByPk', async () => ({ id: 4, total_asignados: 3 }));
  t.mock.method(Almacen, 'findOne', async () => ({ id: 1 }));
  t.mock.method(Seccion, 'findOne', async () => ({ id: 1 }));
  t.mock.method(Ubicacion, 'findAll', async () => [{ id: 1 }]);
  t.mock.method(ConteoArticulo, 'findAll', async () => [
    { articulo_id: 9, get: () => '2026-12-22T15:00Z', articulo: { nombre: 'Lona', unidad: 'm' }, cantidad_sistema: '10.00', cantidad_fisica: '8.00', diferencia: '-2.00', observaciones: null, contado_at: '2026-12-22T15:00Z' },
  ]);
  t.mock.method(Articulo, 'findAll', async () => [
    { id: 2, nombre: 'Tornillo', unidad: 'pza', stock_actual: '5', ubicacion: { codigo: 'B-2' }, codigo_ean13: 'X2' },
    { id: 3, nombre: 'Cable', unidad: 'm', stock_actual: '7', ubicacion: { codigo: 'A-10' }, codigo_ean13: 'X3' },
  ]);
  const conteo = await s.conteo();
  assert.deepEqual(conteo.items.map((a) => a.id), [3, 2]);
  // 23-dic-2026 · El panel sabe qué está en el ciclo (Principal / Stock + lo agregado por Almacén).
  assert.deepEqual(conteo.ciclo, { ids: [2, 3], agregados: [] });
  assert.deepEqual(conteo.contados, [{ id: 9, nombre: 'Lona', unidad: 'm', sistema: 10, fisico: 8, diferencia: -2, nota: '', hora: '2026-12-22T15:00Z' }]);
  await assert.rejects(s.contarConteo({ articulo_id: 9, cantidad: 1 }, { id: 7 }), /ya se contó/);
  // 23-dic-2026 · Contar otro artículo: lo ya contado no se repite; si Planta lo rechaza, los asignados vuelven a como estaban.
  await assert.rejects(s.contarExtra({ articulo_id: 9, cantidad: 1 }, { id: 7 }), /ya se contó hoy/);
  const sesion = { id: 4, total_asignados: 3, articulos_contados: 1, sube: 0, baja: 0, increment() { this.sube++; }, decrement() { this.baja++; } };
  t.mock.method(ConteoCiclico, 'findByPk', async () => sesion);
  t.mock.method(ConteoArticulo, 'findOne', async () => ({ id: 1 }));
  await assert.rejects(s.contarExtra({ articulo_id: 50, cantidad: 2 }, { id: 7 }), /ya fue contado/);
  assert.deepEqual([sesion.sube, sesion.baja], [1, 1]);
  t.mock.method(Articulo, 'findOne', async () => null);
  await assert.rejects(s.contarExtra({ articulo_id: 51, cantidad: 2 }, { id: 7 }), /no existe/);
  t.mock.method(Articulo, 'findOne', async () => articulo);
  // 23-dic-2026 (el dueño: «para irlo agrandando») · Agregar al ciclo: lo que ya está se rechaza; lo nuevo se guarda una vez
  // y entra a la rotación; quitar solo saca lo agregado desde el panel.
  await assert.rejects(s.agregarAlCiclo({ articulo_id: 3 }, { id: 7 }), /ya está en el conteo cíclico/);
  const guardados = [];
  t.mock.method(ConteoCicloExtra, 'findOrCreate', async ({ where, defaults }) => { guardados.push({ where, defaults }); extras.push(where.articulo_id); return [{}, true]; });
  t.mock.method(Articulo, 'findOne', async () => ({ id: 40 }));
  t.mock.method(Articulo, 'findAll', async ({ where }) =>
    where.id?.[Object.getOwnPropertySymbols(where.id)[0]] ? extras.map((id) => ({ id })) : [{ id: 2, nombre: 'Tornillo', unidad: 'pza', stock_actual: '5', ubicacion: { codigo: 'B-2' }, codigo_ean13: 'X2' }, { id: 3, nombre: 'Cable', unidad: 'm', stock_actual: '7', ubicacion: { codigo: 'A-10' }, codigo_ean13: 'X3' }]);
  const tras = await s.agregarAlCiclo({ articulo_id: 40 }, { id: 7 });
  assert.deepEqual(guardados, [{ where: { articulo_id: 40 }, defaults: { articulo_id: 40, agregado_por: 7 } }]);
  assert.deepEqual(tras.ciclo.agregados, [40]);
  assert(tras.ciclo.ids.includes(40) && tras.ciclo.ids.includes(2), 'la rotación crece: ' + JSON.stringify(tras.ciclo.ids));
  t.mock.method(Articulo, 'findOne', async () => null);
  await assert.rejects(s.agregarAlCiclo({ articulo_id: 41 }, { id: 7 }), /no existe/);
  t.mock.method(ConteoCicloExtra, 'destroy', async ({ where }) => { const antes = extras.length; extras = extras.filter((x) => x !== where.articulo_id); return antes - extras.length; });
  await assert.rejects(s.quitarDelCiclo({ articulo_id: 2 }), /no se agregó desde el panel/);
  assert.deepEqual((await s.quitarDelCiclo({ articulo_id: 40 })).ciclo.agregados, []);
  t.mock.method(Articulo, 'findOne', async () => articulo);
  // 23-dic-2026 · Requisiciones y lo recibido: sin precios; pedir compra de un artículo dado de baja se rechaza.
  const { SolicitudCompra } = await import('../src/models/index.js');
  t.mock.method(SolicitudCompra, 'findAll', async () => [{ id: 5, ticket_id: 'SC-5', articulo_id: 42, cantidad_solicitada: '3.00', prioridad: 'alta', motivo: 'obra', created_at: '2026-12-20',
    articulo: { ...articulo }, solicitante: { nombre: 'Charly', rol: 'almacen' }, proveedor: { nombre: 'Prov' } }]);
  const [req] = await s.requisiciones();
  assert.deepEqual(req, { id: 5, folio: 'SC-5', articulo: 42, nombre: 'Artículo', unidad: 'm', stock: 15.5, minimo: 8, cantidad: 3, prioridad: 'alta', motivo: 'obra', quien: 'Charly', proveedor: 'Prov', fecha: '2026-12-20' });
  t.mock.method(OrdenCompra, 'findAll', async ({ where }) => {
    assert.equal(where.estado, 'recibida');
    return [{ id: 2, ticket_id: 'OC-2', fecha_recepcion: '2026-12-02', fecha_llegada_estimada: '2026-12-01', created_at: '2026-11-28', proveedor: { nombre: 'Prov' },
      total_estimado: 999, detalles: [{ id: 9, articulo_id: 42, cantidad_solicitada: '4', cantidad_recibida: '4', articulo }] }];
  });
  const [rec] = await s.recibidasAlmacen();
  assert.deepEqual([rec.folio, rec.recibida, rec.lineas[0].total], ['OC-2', '2026-12-02', 4]);
  assert.doesNotMatch(JSON.stringify([req, rec]), /999|costo/);
  t.mock.method(Articulo, 'findOne', async () => null);
  await assert.rejects(s.pedirCompra({ articulo_id: 1, cantidad: 1, prioridad: 'media', motivo: 'obra' }, { id: 7, nombre: 'Charly' }), /no existe/);
  t.mock.method(Articulo, 'findOne', async () => articulo);
  // 23-dic-2026 · Historial: exactitud, semanas (desde domingo), días, vueltas a la rotación (artículos 2 y 3) y lo que falla.
  const hoyUtc = new Date().toISOString().slice(0, 10);
  const fila = (id, dif, fecha) => ({ articulo_id: id, diferencia: dif, contado_at: fecha + 'T15:00:00Z', conteo: { fecha }, articulo: { nombre: 'Art ' + id, unidad: 'pza' } });
  t.mock.method(ConteoArticulo, 'findAll', async () => [fila(2, '0.00', '2020-01-05'), fila(2, '-1.00', hoyUtc), fila(3, '0', hoyUtc)]);
  t.mock.method(Articulo, 'findAll', async () => [{ id: 2 }, { id: 3 }]);
  const h = await s.conteoHistorial();
  assert.deepEqual([h.total, h.exactos], [3, 2]);
  assert.deepEqual(h.vueltas, { articulos: 2, completas: 1, avance: 50, nunca: 0, porDia: 10 });
  assert.equal(h.semanas.length, 8);
  assert.equal(new Date(h.semanas.at(-1).inicio + 'T12:00:00Z').getUTCDay(), 0, 'la semana empieza en domingo');
  assert.deepEqual(h.semanas.at(-1), { inicio: h.semanas.at(-1).inicio, contados: 2, exactos: 1 });
  assert.deepEqual(h.dias, [{ fecha: hoyUtc, contados: 2, exactos: 1, faltan: 1, sobran: 0 }, { fecha: '2020-01-05', contados: 1, exactos: 1, faltan: 0, sobran: 0 }]);
  assert.deepEqual(h.fallas, [{ id: 2, nombre: 'Art 2', unidad: 'pza', conteos: 2, fallas: 1, ultima: -1 }]);
  t.mock.method(ProduccionProyecto, 'findAll', async () => [{ nombre: 'Proyecto A' }]);
  t.mock.method(Movimiento, 'findAll', async () => [
    {
      proyecto: 'Proyecto A',
      toJSON: () => ({
        id: 10,
        ticket_id: 'T10',
        fecha_hora: '2026-12-16T04:10Z',
        proyecto: 'Proyecto A',
        usuario: { nombre: 'Ficticio', email: 'oculto' },
        detalles: [{ ...detalle, cantidad: '5', dispersado: true }],
      }),
    },
  ]);
  const [ticket] = await s.tickets();
  // 23-dic-2026 · Entradas y salidas con hora (México) y quién lo registró.
  t.mock.method(Movimiento, 'findAll', async () => [
    { id: 70, ticket_id: 'SC-1', tipo: 'ajuste_salida', fecha_hora: '2026-12-22T20:59:00Z', observaciones: 'Aplicado desde solicitud #1495', usuario: { nombre: 'CHARLY' }, detalles: [] },
  ]);
  const [mov] = await s.movimientos();
  assert.deepEqual([mov.fecha, mov.hora, mov.quien], ['2026-12-22', '14:59', 'CHARLY']);
  assert.equal(ticket.fecha, '2026-12-15');
  assert.equal(ticket.lineas[0].listo, true);
  assert.doesNotMatch(JSON.stringify(ticket), /oculto|costo_unitario/);
  t.mock.method(ProduccionProyecto, 'obtenerResumenDashboard', async () => ({
    proyectos: [
      {
        id: 9,
        nombre: 'Obra',
        etapa_actual: 'produccion',
        tiene_herreria: true,
        herreria_armado_completado: true,
        getPorcentajeAvance: () => 60,
        getEstadoRetraso: () => ({ enRetraso: false }),
      },
    ],
  }));
  assert.deepEqual((await s.produccion(async () => ({ data: { proyectos: [] } })))[0].areas, {
    herreria_armado: true,
    herreria_pintado: false,
  });
});

test('Mes civil con semanas en diciembre y febrero, sin duplicar ni perder visitas simultáneas', async () => {
  const { mesCivil } = await import('../src/panelAlmacen/calendario.js');
  const rango = (ini, fin) => Array.from({ length: fin - ini + 1 }, (_, i) => ({ numero: ini + i }));
  const central = {
    semanas: [{ dias: rango(3, 30) }],
    proyectos: [{ fecha: '2027-01-03', nombre: 'Centro' }],
  };
  const visitas = [
    { fecha: '2027-01-01', nombre: 'Obra A' },
    { fecha: '2027-01-01', nombre: 'Obra B' },
  ];
  const peticiones = [];
  const leer = async (m, a) => {
    peticiones.push([m, a]);
    if (m === 12)
      return {
        semanas: [{ dias: [...rango(1, 2), ...rango(27, 31)] }],
        proyectos: [...visitas, ...central.proyectos],
      };
    if (m === 2)
      return { semanas: [{ dias: rango(1, 31) }], proyectos: [{ fecha: '2027-01-31', nombre: 'Cierre' }] };
    return central;
  };
  const r = await mesCivil(1, 2027, leer);
  assert.deepEqual(peticiones, [
    [1, 2027],
    [12, 2026],
    [2, 2027],
  ]);
  assert.deepEqual(r.sinDatos, []);
  assert.deepEqual(r.citas.map((x) => x.nombre).sort(), ['Centro', 'Cierre', 'Obra A', 'Obra B']);
  const parcial = await mesCivil(1, 2027, async (m, a) => {
    if (m === 12) throw Error('Sin respuesta');
    return leer(m, a);
  });
  assert.deepEqual(parcial.sinDatos, ['2027-01-01', '2027-01-02']);
  await assert.rejects(mesCivil(1, 2027, async () => ({ sinLibro: true })));
});
