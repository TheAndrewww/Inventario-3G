import { leerTablero } from './produccion.js';
import { mesCivil } from './calendario.js';
import { Op, col, fn } from 'sequelize';
import { Articulo, Usuario, Movimiento, OrdenCompra, ConteoCiclico, Proveedor, DetalleOrdenCompra, Camioneta } from '../models/index.js';
import { crearMovimientoRapido } from '../controllers/movimientos.controller.js';
import { completarOrdenManualmente } from '../controllers/ordenesCompra.controller.js';
import { stockBajoOficina } from '../oficina.js';
import { miniaturasArticulos } from '../services/miniaturas.service.js';
import { MESES } from '../utils/aniosTaller.js';
import { listarPedidosPendientes } from '../controllers/pedidos.controller.js';
import { listarPedidosEncargados, responderPedidoEncargado } from '../controllers/pedidosEncargados.controller.js';
import { marcarPedidoEntregadoDirecto } from '../controllers/pedidos.controller.js';
import { recibirDesdeOficina } from '../services/recibirOficina.service.js';
import { getArticulosPendientes } from '../controllers/conteosCiclicos.controller.js';
import { obtenerCalendarioMes } from '../controllers/calendario.controller.js';
import { getAllData } from '../controllers/campanaControlController.js';
import { Rechazo } from './rechazo.js';
import { serviciosInventarioPlanta } from './inventarioPlanta.js';

// Adaptar las lecturas de Planta y compartir solo los campos usados en pantalla.
async function usar(controlador, { params = {}, body = {}, query = {}, usuario } = {}) {
  let resultado;
  const res = {
    locals: {},
    statusCode: 200,
    setHeader() {},
    status(n) {
      this.statusCode = n;
      return this;
    },
    json(r) {
      resultado = r;
    },
  };
  await controlador({ params, body, query, usuario }, res);
  if (res.statusCode >= 500 || !resultado) throw new Error('Sin respuesta de Planta');
  if (res.statusCode >= 400 || resultado.success === false || (resultado.error && resultado.success !== true))
    throw new Rechazo(
      resultado.message || resultado.error || 'No se pudo completar la solicitud.',
      res.statusCode >= 400 ? res.statusCode : 400,
    );
  return resultado.data;
}
const ubicacion = { association: 'ubicacion', attributes: ['codigo', 'almacen'] };
const seleccion = {
  attributes: [
    'id',
    'nombre',
    'descripcion',
    'sku',
    'codigo_ean13',
    'stock_actual',
    'stock_minimo',
    'stock_maximo',
    'unidad',
  ],
  include: [
    ubicacion,
    { association: 'categoria', attributes: ['nombre'] },
    { association: 'seccion', attributes: ['nombre'] },
  ],
};
const ficha = (a) => ({
  id: a.id,
  nombre: a.nombre,
  sku: a.sku,
  codigo: a.codigo_ean13,
  categoria: a.categoria?.nombre,
  seccion: a.seccion?.nombre,
  maximo: a.stock_maximo == null ? null : Number(a.stock_maximo),
  unidad: a.unidad,
  stock: Number(a.stock_actual),
  minimo: Number(a.stock_minimo),
  descripcion: a.descripcion || '',
  ubicacion: [a.ubicacion?.almacen, a.ubicacion?.codigo].filter(Boolean).join(' · '),
});
const detalle = { association: 'articulo', attributes: ['nombre', 'unidad'] };
const linea = (d) => ({
  id: d.id,
  articulo: d.articulo_id,
  nombre: d.articulo?.nombre || 'Artículo ' + d.articulo_id,
  unidad: d.articulo?.unidad || '',
  cantidad: Number(d.cantidad),
});
const fechaMx = (f) =>
  f && new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Mexico_City' }).format(new Date(f));
const porId = (a, b) => a.id - b.id;

export const serviciosPlanta = {
  ...serviciosInventarioPlanta,
  usuario: (id) =>
    Usuario.findOne({ where: { id, activo: true }, attributes: ['id', 'nombre', 'rol', 'activo', 'email'] }),
  async inventario(q, pagina, bajo) {
    const where = { activo: true };
    if (bajo) where.stock_actual = { [Op.lte]: col('stock_minimo') };
    const patron = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
    if (q) where[Op.or] = ['nombre', 'sku', 'codigo_ean13'].map((k) => ({ [k]: { [Op.iLike]: patron } }));
    const { rows, count } = await Articulo.findAndCountAll({
      ...seleccion,
      where,
      order: [
        ['nombre', 'ASC'],
        ['id', 'ASC'],
      ],
      limit: 60,
      offset: (pagina - 1) * 60,
    });
    return { items: rows.map(ficha), total: count, pagina };
  },
  // 21-dic-2026 · El inventario entero con el formato de Oficina (clase y proveedores), más la ubicación y los nombres
  // de los proveedores para filtrar. Sin precios ni datos de contacto del proveedor.
  async inventarioCompleto() {
    const r = await stockBajoOficina({ todos: true });
    const ids = r.articulos.map((a) => a.id);
    const [lugares, proveedores] = await Promise.all([
      ids.length ? Articulo.findAll({ where: { id: ids }, attributes: ['id'], include: [ubicacion] }) : [],
      Proveedor.findAll({ where: { activo: true }, attributes: ['id', 'nombre'], order: [['nombre', 'ASC'], ['id', 'ASC']], raw: true }),
    ]);
    const donde = new Map(lugares.map((a) => [a.id, [a.ubicacion?.almacen, a.ubicacion?.codigo].filter(Boolean).join(' · ')]));
    return { ...r, articulos: r.articulos.map((a) => ({ ...a, ubicacion: donde.get(a.id) || '' })), proveedores };
  },
  miniaturas: (ids) => miniaturasArticulos(ids),
  // 21-dic-2026 (el dueño: «que los pendientes de almacén salgan en una ventana donde podamos irlos cerrando») · Las
  // mismas acciones de los botones de Planta: «Completar ticket», la respuesta al encargado y la recepción de Oficina.
  async cerrarTicket(id, usuario) {
    await usar(marcarPedidoEntregadoDirecto, { params: { pedido_id: String(id) }, usuario });
    return { mensaje: 'Ticket entregado.' };
  },
  async responderPedido(id, estado, nota, usuario) {
    await usar(responderPedidoEncargado, { params: { id: String(id) }, body: { estado, nota }, usuario });
    return { mensaje: { surtida: 'Pedido surtido.', parcial: 'Pedido surtido en parte.', rechazada: 'Pedido marcado: no se puede.' }[estado] + ' El encargado recibe la respuesta.' };
  },
  async recibirOrden(b, usuario) {
    await usar(recibirDesdeOficina, { body: { id: b.id, fecha: b.fecha, articulos: b.articulos, nota: b.nota }, usuario: { ...usuario, nombre: usuario.nombre + ' (Almacén y Taller)' } });
    return { mensaje: 'Llegada registrada: ya se sumó al inventario.' };
  },
  // 21-dic-2026 (el dueño: «el proveedor envía órdenes incompletas: cerrar la orden como llegó y volver a pedir lo que no;
  // al hacerlo reporta a requisiciones que llegó incompleto y que es necesario volver a pedir»). Primero entra lo que sí
  // llegó (si algo llegó) y luego el cierre de Planta («Completar orden»): lo que faltó vuelve a Solicitudes con prioridad
  // alta y Compras y Dirección reciben el aviso «cerrada incompleta».
  // 21-dic-2026 (el dueño: «un contador como la caja chica: buscas el SKU, pones cantidad y Entrada o Salida») · La misma
  // entrada/salida rápida de Planta (Entradas y salidas): a un área o camioneta, descuenta o suma al momento.
  camionetas: () => Camioneta.findAll({ where: { activo: true }, attributes: ['id', 'nombre'], order: [['nombre', 'ASC']] })
    .then((xs) => xs.map((c) => ({ id: c.id, nombre: c.nombre }))),
  async registrarMovimiento(b, usuario) {
    const r = await usar(crearMovimientoRapido, {
      body: {
        operacion: b.operacion,
        destino_tipo: b.destino_tipo,
        ...(b.destino_tipo === 'camioneta' ? { camioneta_id: b.camioneta_id } : { destino_area: b.destino_area }),
        articulos: [{ articulo_id: b.articulo_id, cantidad: b.cantidad }],
        observaciones: `${b.operacion === 'salida' ? 'Salida' : 'Entrada'} desde Almacén y Taller`,
      },
      usuario,
    });
    return { movimiento: r?.movimiento?.id ?? null };
  },
  async cerrarIncompleta(b, usuario) {
    const quien = { ...usuario, nombre: usuario.nombre + ' (Almacén y Taller)' };
    const orden = await OrdenCompra.findByPk(b.id, { attributes: ['id', 'estado'], include: [{ model: DetalleOrdenCompra, as: 'detalles', attributes: ['id', 'cantidad_recibida'] }] });
    if (!orden || !['enviada', 'parcial'].includes(orden.estado)) throw new Rechazo('Esa orden ya no está esperando entrega. Actualiza.', 409);
    const vistas = new Map(b.articulos.map((a) => [a.detalle_id, a]));
    // Lo que la ventana enseñaba debe seguir igual: si alguien registró algo mientras tanto, no se cierra a ciegas.
    if (orden.detalles.some((d) => vistas.has(d.id) && Math.abs(Number(vistas.get(d.id).recibidas) - Number(d.cantidad_recibida || 0)) > 0.001))
      throw new Rechazo('Alguien ya registró una llegada de esta orden. Actualiza para ver qué falta.', 409);
    const llego = b.articulos.some((a) => a.cantidad > 0);
    if (llego) await usar(recibirDesdeOficina, { body: { id: b.id, fecha: b.fecha, articulos: b.articulos, nota: b.nota }, usuario: quien });
    const faltantes = Object.fromEntries(orden.detalles.map((d) => [d.id, 'incompleto']));
    try {
      const r = await usar(completarOrdenManualmente, { params: { id: String(b.id) }, body: { faltantes, comentario: b.nota }, usuario: quien });
      const n = r?.solicitudes_creadas?.length || 0;
      return { mensaje: (llego ? 'Entró lo que llegó y la orden quedó cerrada. ' : 'Orden cerrada sin llegada. ') +
        (n ? `Lo que faltó volvió a Solicitudes (${n}) para pedirlo otra vez.` : 'Lo que faltó ya estaba en Solicitudes.') };
    } catch (e) {
      if (llego && e instanceof Rechazo) throw new Rechazo('Lo que llegó sí entró al inventario, pero la orden no se cerró: ' + e.message, e.status);
      throw e;
    }
  },
  async tickets() {
    const { pedidos } = await usar(listarPedidosPendientes);
    return pedidos.map((t) => ({
      id: t.id,
      folio: t.ticket_id,
      proyecto: t.proyecto || t.equipo?.nombre || 'Equipo',
      quien: t.usuario?.nombre,
      fecha: fechaMx(t.fecha_hora),
      nota: t.observaciones,
      revision: !!t.revision_requerida,
      lineas: t.detalles.map((d) => ({ ...linea(d), listo: !!d.dispersado })).sort(porId),
    }));
  },
  async pedidos() {
    const { solicitudes } = await usar(listarPedidosEncargados, { query: { estado: 'pendiente' } });
    return solicitudes.map((p) => ({
      id: p.id,
      encargado: p.encargado,
      texto: p.texto,
      proyecto: p.proyecto,
      fecha: p.para_fecha,
      tipo: p.tipo,
    }));
  },
  async recepciones(id) {
    const ordenes = await OrdenCompra.findAll({
      where: { estado: ['enviada', 'parcial'], ...(id ? { id } : {}) },
      attributes: ['id', 'ticket_id', 'fecha_llegada_estimada', 'estado'],
      include: [
        { association: 'proveedor', attributes: ['nombre'] },
        {
          association: 'detalles',
          attributes: ['id', 'articulo_id', 'cantidad_solicitada', 'cantidad_recibida'],
          include: [detalle],
        },
      ],
      order: [
        ['fecha_llegada_estimada', 'ASC'],
        ['id', 'ASC'],
      ],
    });
    return ordenes
      .map((o) => ({
        id: o.id,
        folio: o.ticket_id,
        proveedor: o.proveedor?.nombre,
        fecha: o.fecha_llegada_estimada,
        parcial: o.estado === 'parcial',
        lineas: o.detalles
          .map((d) => ({
            id: d.id,
            articulo: d.articulo_id,
            nombre: d.articulo?.nombre || 'Artículo ' + d.articulo_id,
            unidad: d.articulo?.unidad || '',
            total: Number(d.cantidad_solicitada),
            // Lo ya recibido: la llegada se rechaza si alguien registró algo mientras tanto (igual que «Ya llegó» de Oficina).
            recibidas: Number(d.cantidad_recibida || 0),
            faltan: Number((Number(d.cantidad_solicitada) - Number(d.cantidad_recibida || 0)).toFixed(2)),
          }))
          .filter((l) => l.faltan > 0)
          .sort(porId),
      }))
      .filter((o) => o.lineas.length);
  },
  async movimientos() {
    const filas = await Movimiento.findAll({
      where: {
        [Op.or]: [
          { tipo: 'pedido', estado: 'entregado' },
          {
            tipo: ['retiro', 'devolucion', 'ajuste_entrada', 'ajuste_salida', 'entrada_orden_compra'],
            estado: 'completado',
          },
        ],
      },
      attributes: [
        'id',
        'ticket_id',
        'tipo',
        'fecha_hora',
        'fecha_recepcion',
        'proyecto',
        'destino_area',
        'observaciones',
      ],
      include: [
        { association: 'detalles', attributes: ['id', 'articulo_id', 'cantidad'], include: [detalle] },
        { association: 'camioneta', attributes: ['nombre'] },
      ],
      order: [
        [fn('COALESCE', col('Movimiento.fecha_recepcion'), col('Movimiento.fecha_hora')), 'DESC'],
        ['id', 'DESC'],
      ],
      limit: 100,
    });
    return filas.map((m) => ({
      id: m.id,
      folio: m.ticket_id,
      tipo: m.tipo,
      fecha: fechaMx(m.fecha_recepcion || m.fecha_hora),
      referencia: m.proyecto || m.camioneta?.nombre || m.destino_area || m.observaciones,
      nota: m.observaciones,
      lineas: m.detalles.map(linea),
    }));
  },
  async conteo() {
    // Igual que getConteoHoy, pero sin abrir jornadas ni cerrar las anteriores al consultar.
    const c = await ConteoCiclico.findOne({
      where: { fecha: new Date().toISOString().slice(0, 10) },
      order: [['secuencia', 'DESC']],
    });
    if (!c) return { id: null, total: 0, hechos: 0, items: [] };
    const restantes = Math.max(0, c.total_asignados - c.articulos_contados);
    const items =
      restantes && c.estado === 'pendiente'
        ? await usar(getArticulosPendientes, { params: { id: c.id } })
        : [];
    return {
      id: c.id,
      total: c.total_asignados,
      hechos: c.articulos_contados,
      items: items.slice(0, restantes).map((a) => ({
        id: a.id,
        nombre: a.nombre,
        unidad: a.unidad,
        stock: Number(a.stock_actual),
        ubicacion: a.ubicacion?.codigo,
        sku: a.codigo_ean13,
      })),
    };
  },
  produccion: leerTablero,
  calendario: (mes, anio) =>
    mesCivil(mes, anio, (m, a) =>
      usar(obtenerCalendarioMes, {
        params: { mes: MESES[m - 1] },
        query: { anio: String(a) },
      }),
    ),
  campana: (anio) => usar(getAllData, { query: { year: anio } }),
};
