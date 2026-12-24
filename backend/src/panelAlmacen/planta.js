import { leerTablero } from './produccion.js';
import { mesCivil } from './calendario.js';
import { Op, col, fn } from 'sequelize';
import ConteoCicloExtra from '../models/ConteoCicloExtra.js';
import { Articulo, Usuario, Movimiento, OrdenCompra, ConteoCiclico, ConteoArticulo, Proveedor, DetalleOrdenCompra, Camioneta, SolicitudCompra, AvisoWhatsApp } from '../models/index.js';
import { crearMovimientoRapido } from '../controllers/movimientos.controller.js';
import { completarOrdenManualmente, crearSolicitudCompraManual } from '../controllers/ordenesCompra.controller.js';
import { nombreDePila } from '../utils/textoCorto.js';
import { stockBajoOficina } from '../oficina.js';
import { miniaturasArticulos } from '../services/miniaturas.service.js';
import { MESES } from '../utils/aniosTaller.js';
import { listarPedidosPendientes } from '../controllers/pedidos.controller.js';
import { listarPedidosEncargados, responderPedidoEncargado } from '../controllers/pedidosEncargados.controller.js';
import { marcarPedidoEntregadoDirecto } from '../controllers/pedidos.controller.js';
import { recibirDesdeOficina } from '../services/recibirOficina.service.js';
import { getArticulosPendientes, getConteoHoy, registrarConteo, idsEnRotacion, idsAgregadosAlCiclo, ARTICULOS_CONTEO_DIA } from '../controllers/conteosCiclicos.controller.js';
import { obtenerCalendarioMes } from '../controllers/calendario.controller.js';
import { getAllData } from '../controllers/campanaControlController.js';
import { Rechazo } from './rechazo.js';
import OrdenSeguimiento from '../models/OrdenSeguimiento.js';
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
// 23-dic-2026 · La hora del movimiento (24 h, hora de México), para el historial de Entradas y salidas.
const horaMx = (f) =>
  f ? new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(f)) : '';
const porId = (a, b) => a.id - b.id;
const numero = (n) => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 2 });

/**
 * 23-dic-2026 · El último «llegó» que avisaron en el grupo de Requisiciones (Julia lo anota cuando no queda claro qué o
 * cuánto llegó), por orden, si después no se registró ninguna llegada. Map(orden_id → { texto, quien, fecha, sugeridas }).
 */
async function avisosDeLlegada(ids) {
  const mapa = new Map();
  if (!ids.length) return mapa;
  const filas = await OrdenSeguimiento.findAll({
    where: { orden_id: ids, origen: 'whatsapp', estado: 'por_confirmar' },
    attributes: ['orden_id', 'fecha', 'nota', 'datos'],
    order: [['fecha', 'DESC'], ['id', 'DESC']],
  });
  if (!filas.length) return mapa;
  const entradas = await Movimiento.findAll({
    where: { orden_compra_id: [...new Set(filas.map((f) => f.orden_id))], tipo: 'entrada_orden_compra' },
    attributes: ['orden_compra_id', 'fecha_hora'],
  });
  const ultimaEntrada = new Map();
  for (const m of entradas) {
    const t = new Date(m.fecha_hora).getTime();
    if (!(ultimaEntrada.get(m.orden_compra_id) > t)) ultimaEntrada.set(m.orden_compra_id, t);
  }
  for (const f of filas) {
    if (mapa.has(f.orden_id) || new Date(f.fecha).getTime() <= (ultimaEntrada.get(f.orden_id) ?? -Infinity)) continue;
    mapa.set(f.orden_id, { texto: f.nota || '', quien: f.datos?.quien || '', fecha: f.fecha, sugeridas: f.datos?.sugeridas || [] });
  }
  return mapa;
}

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
      attributes: ['id', 'ticket_id', 'fecha_llegada_estimada', 'estado', 'created_at'],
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
    const avisos = await avisosDeLlegada(ordenes.map((o) => o.id));
    return ordenes
      .map((o) => ({
        id: o.id,
        folio: o.ticket_id,
        proveedor: o.proveedor?.nombre,
        fecha: o.fecha_llegada_estimada,
        parcial: o.estado === 'parcial',
        // 23-dic-2026 · Avisaron en el grupo de Requisiciones que llegó y falta registrarlo.
        ...(avisos.has(o.id) ? { avisoWhatsapp: avisos.get(o.id) } : {}),
        // 23-dic-2026 · Para la tabla como Órdenes de Susana: estado y cuándo se creó.
        estado: o.estado,
        creada: o.created_at,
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
        // 23-dic-2026 (el dueño: «que tenga la fecha de modificación») · Quién lo registró.
        { association: 'usuario', attributes: ['nombre'] },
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
      hora: horaMx(m.fecha_recepcion || m.fecha_hora),
      quien: m.usuario?.nombre || '',
      referencia: m.proyecto || m.camioneta?.nombre || m.destino_area || m.observaciones,
      nota: m.observaciones,
      lineas: m.detalles.map(linea),
    }));
  },
  async conteo() {
    // Igual que getConteoHoy, pero sin abrir jornadas ni cerrar las anteriores al consultar.
    const fecha = new Date().toISOString().slice(0, 10);
    const c = await ConteoCiclico.findOne({ where: { fecha }, order: [['secuencia', 'DESC']] });
    // 23-dic-2026 · Qué artículos están en el ciclo y cuáles agregó Almacén (para proponer los que faltan).
    const [rotacion, agregados] = await Promise.all([idsEnRotacion(), idsAgregadosAlCiclo()]);
    const ciclo = { ids: rotacion, agregados };
    if (!c) return { id: null, total: 0, hechos: 0, items: [], contados: [], ciclo };
    const restantes = Math.max(0, c.total_asignados - c.articulos_contados);
    const items =
      restantes && c.estado === 'pendiente'
        ? await usar(getArticulosPendientes, { params: { id: c.id } })
        : [];
    // 22-dic-2026 (el dueño: «mejorémoslo») · Lo ya contado hoy, con lo que decía el sistema y la diferencia.
    const sesiones = await ConteoCiclico.findAll({ where: { fecha }, attributes: ['id'] });
    const hechos = await ConteoArticulo.findAll({
      where: { conteo_ciclico_id: { [Op.in]: sesiones.map((x) => x.id) } },
      include: [{ association: 'articulo', attributes: ['nombre', 'unidad'] }],
      order: [['contado_at', 'DESC']],
    });
    const lugar = (a) => a.ubicacion?.codigo || '\uffff';
    return {
      ciclo,
      id: c.id,
      total: c.total_asignados,
      hechos: c.articulos_contados,
      // Ordenados por ubicación, como se recorre el almacén (igual que en Planta).
      items: items
        .slice(0, restantes)
        .sort((a, b) => lugar(a).localeCompare(lugar(b), 'es', { numeric: true }) || a.nombre.localeCompare(b.nombre, 'es'))
        .map((a) => ({
          id: a.id,
          nombre: a.nombre,
          unidad: a.unidad,
          stock: Number(a.stock_actual),
          ubicacion: a.ubicacion?.codigo,
          sku: a.codigo_ean13,
        })),
      contados: hechos.map((h) => ({
        id: h.articulo_id,
        nombre: h.articulo?.nombre || 'Artículo ' + h.articulo_id,
        unidad: h.articulo?.unidad || '',
        sistema: Number(h.cantidad_sistema),
        fisico: Number(h.cantidad_fisica),
        diferencia: Number(h.diferencia),
        nota: h.observaciones || '',
        hora: h.contado_at,
      })),
    };
  },
  // 22-dic-2026 · Abrir el conteo del día desde el panel (lo mismo que hace Planta al entrar a Conteo cíclico).
  async iniciarConteo() {
    await usar(getConteoHoy);
    return serviciosPlanta.conteo();
  },
  // 22-dic-2026 · Contar desde el panel: Planta guarda el conteo y, si no cuadra, ajusta el stock con su movimiento.
  async contarConteo({ articulo_id, cantidad, nota }, usuario) {
    const c = await serviciosPlanta.conteo();
    if (!c.id) throw new Rechazo('El conteo de hoy aún no se ha iniciado.');
    if (!c.items.some((a) => a.id === articulo_id)) throw new Rechazo('Ese artículo ya se contó o no está en el conteo de hoy.');
    await usar(registrarConteo, {
      params: { id: String(c.id) },
      body: { articulo_id, cantidad_fisica: cantidad, observaciones: nota || null },
      usuario,
    });
    return serviciosPlanta.conteo();
  },
  // 23-dic-2026 (el dueño: «tablas o gráficas de exactitud, de cuántas vueltas le hemos dado») · Historial de todos
  // los conteos: exactitud por semana (empieza en domingo), los últimos días, las vueltas a la rotación y lo que más falla.
  async conteoHistorial() {
    const filas = await ConteoArticulo.findAll({
      attributes: ['articulo_id', 'diferencia', 'contado_at'],
      include: [
        { association: 'conteo', attributes: ['fecha'] },
        { association: 'articulo', attributes: ['nombre', 'unidad'] },
      ],
      order: [['contado_at', 'ASC']],
    });
    const hoy = new Date().toISOString().slice(0, 10);
    const dia = (h) => String(h.conteo?.fecha || new Date(h.contado_at).toISOString()).slice(0, 10);
    const domingo = (f) => {
      const d = new Date(f + 'T12:00:00Z');
      d.setUTCDate(d.getUTCDate() - d.getUTCDay());
      return d.toISOString().slice(0, 10);
    };
    const exacto = (h) => Number(h.diferencia) === 0;
    // Semanas: las 8 últimas, aunque alguna no tenga conteos.
    const semanas = [];
    for (let i = 7, base = new Date(domingo(hoy) + 'T12:00:00Z'); i >= 0; i--) {
      const d = new Date(base);
      d.setUTCDate(d.getUTCDate() - 7 * i);
      semanas.push({ inicio: d.toISOString().slice(0, 10), contados: 0, exactos: 0 });
    }
    const porSemana = new Map(semanas.map((x) => [x.inicio, x]));
    const porDia = new Map();
    const veces = new Map();
    const fallas = new Map();
    for (const h of filas) {
      const f = dia(h);
      const s = porSemana.get(domingo(f));
      if (s) {
        s.contados++;
        if (exacto(h)) s.exactos++;
      }
      const d = porDia.get(f) || { fecha: f, contados: 0, exactos: 0, faltan: 0, sobran: 0 };
      d.contados++;
      if (exacto(h)) d.exactos++;
      else if (Number(h.diferencia) < 0) d.faltan++;
      else d.sobran++;
      porDia.set(f, d);
      veces.set(h.articulo_id, (veces.get(h.articulo_id) || 0) + 1);
      const a = fallas.get(h.articulo_id) || { id: h.articulo_id, nombre: h.articulo?.nombre || 'Artículo ' + h.articulo_id, unidad: h.articulo?.unidad || '', conteos: 0, fallas: 0, ultima: null };
      a.conteos++;
      if (!exacto(h)) {
        a.fallas++;
        a.ultima = Number(h.diferencia);
      }
      fallas.set(h.articulo_id, a);
    }
    // Vueltas: cuántas veces, en promedio, se ha contado cada artículo de la rotación.
    const rotacion = await idsEnRotacion();
    const contadosRot = rotacion.reduce((n, id) => n + (veces.get(id) || 0), 0);
    const total = rotacion.length;
    const exactos = filas.filter(exacto).length;
    return {
      total: filas.length,
      exactos,
      semanas,
      dias: [...porDia.values()].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 15),
      vueltas: {
        articulos: total,
        completas: total ? Math.floor(contadosRot / total) : 0,
        avance: total ? Math.round((100 * (contadosRot % total)) / total) : 0,
        nunca: rotacion.filter((id) => !veces.has(id)).length,
        porDia: ARTICULOS_CONTEO_DIA,
      },
      fallas: [...fallas.values()]
        .filter((a) => a.fallas)
        .sort((a, b) => b.fallas - a.fallas || b.conteos - a.conteos)
        .slice(0, 8)
        .map((a) => ({ ...a, ultima: Math.round(a.ultima * 100) / 100 })),
    };
  },
  // 23-dic-2026 (el dueño: «agregar SKUs que no aparecen normalmente en los conteos») · Contar cualquier artículo activo
  // dentro del conteo de hoy: se suma a los asignados para no cerrar el día antes de tiempo.
  async contarExtra({ articulo_id, cantidad, nota }, usuario) {
    let c = await serviciosPlanta.conteo();
    if (!c.id) {
      await usar(getConteoHoy);
      c = await serviciosPlanta.conteo();
    }
    if (c.items.some((a) => a.id === articulo_id)) return serviciosPlanta.contarConteo({ articulo_id, cantidad, nota }, usuario);
    if (c.contados.some((x) => x.id === articulo_id)) throw new Rechazo('Ese artículo ya se contó hoy.');
    const articulo = await Articulo.findOne({ where: { id: articulo_id, activo: true }, attributes: ['id'] });
    if (!articulo) throw new Rechazo('Ese artículo no existe o está dado de baja.');
    const sesion = await ConteoCiclico.findByPk(c.id);
    await sesion.increment('total_asignados');
    try {
      await usar(registrarConteo, {
        params: { id: String(c.id) },
        body: { articulo_id, cantidad_fisica: cantidad, observaciones: nota || null },
        usuario,
      });
    } catch (e) {
      await sesion.decrement('total_asignados');
      throw e;
    }
    return serviciosPlanta.conteo();
  },
  // 23-dic-2026 (el dueño: «el chiste sería de los que no están dentro del conteo cíclico, para irlo agrandando») ·
  // Agregar un artículo al ciclo: desde hoy entra en la rotación diaria. Quitar solo saca los que se agregaron aquí.
  async agregarAlCiclo({ articulo_id }, usuario) {
    const articulo = await Articulo.findOne({ where: { id: articulo_id, activo: true }, attributes: ['id'] });
    if (!articulo) throw new Rechazo('Ese artículo no existe o está dado de baja.');
    if ((await idsEnRotacion()).includes(articulo_id)) throw new Rechazo('Ese artículo ya está en el conteo cíclico.');
    await ConteoCicloExtra.findOrCreate({ where: { articulo_id }, defaults: { articulo_id, agregado_por: usuario?.id ?? null } });
    return serviciosPlanta.conteo();
  },
  async quitarDelCiclo({ articulo_id }) {
    const borrados = await ConteoCicloExtra.destroy({ where: { articulo_id } });
    if (!borrados) throw new Rechazo('Ese artículo no se agregó desde el panel; no se puede quitar aquí.');
    return serviciosPlanta.conteo();
  },
  // 23-dic-2026 (el dueño: «Recepciones, mismo formato que Susana») · Lo recibido de los últimos 90 días, sin precios.
  async recibidasAlmacen() {
    const ordenes = await OrdenCompra.findAll({
      where: { estado: 'recibida', fecha_recepcion: { [Op.gte]: new Date(Date.now() - 90 * 86400000) } },
      attributes: ['id', 'ticket_id', 'fecha_recepcion', 'fecha_llegada_estimada', 'created_at'],
      include: [
        { association: 'proveedor', attributes: ['nombre'] },
        { association: 'detalles', attributes: ['id', 'articulo_id', 'cantidad_solicitada', 'cantidad_recibida'], include: [detalle] },
      ],
      order: [['fecha_recepcion', 'DESC'], ['id', 'DESC']],
      limit: 200,
    });
    return ordenes.map((o) => ({
      id: o.id,
      folio: o.ticket_id,
      proveedor: o.proveedor?.nombre,
      fecha: o.fecha_llegada_estimada,
      recibida: o.fecha_recepcion,
      creada: o.created_at,
      estado: 'recibida',
      lineas: o.detalles
        .map((d) => ({ id: d.id, articulo: d.articulo_id, nombre: d.articulo?.nombre || 'Artículo ' + d.articulo_id, unidad: d.articulo?.unidad || '',
          total: Number(d.cantidad_solicitada), recibidas: Number(d.cantidad_recibida || 0), faltan: 0 }))
        .sort(porId),
    }));
  },
  // 23-dic-2026 (el dueño: «en lugar de Solicitudes son Requisiciones») · Lo pedido que sigue por comprar, sin precios.
  async requisiciones() {
    const xs = await SolicitudCompra.findAll({
      where: { estado: 'pendiente' },
      attributes: ['id', 'ticket_id', 'articulo_id', 'cantidad_solicitada', 'prioridad', 'motivo', 'created_at'],
      include: [
        { association: 'articulo', attributes: ['id', 'nombre', 'unidad', 'stock_actual', 'stock_minimo'], required: false },
        { association: 'solicitante', attributes: ['nombre', 'rol'], required: false },
        { association: 'proveedor', attributes: ['nombre'], required: false },
      ],
      order: [['id', 'ASC']],
    });
    return xs.map((x) => ({
      id: x.id,
      folio: x.ticket_id,
      articulo: x.articulo_id,
      nombre: x.articulo?.nombre || 'Artículo ' + x.articulo_id,
      unidad: x.articulo?.unidad || '',
      stock: Number(x.articulo?.stock_actual ?? 0),
      minimo: Number(x.articulo?.stock_minimo ?? 0),
      cantidad: Number(x.cantidad_solicitada),
      prioridad: x.prioridad || 'media',
      motivo: x.motivo || '',
      quien: x.solicitante?.nombre || '',
      proveedor: x.proveedor?.nombre || '',
      fecha: x.created_at,
    }));
  },
  // 23-dic-2026 (el dueño: «los pedidos que haga Charly aquí directo van al grupo de Compras») · Requisición desde el
  // panel: Planta la crea con el usuario real y la avisa en el grupo de COMPRAS al momento, como su mensaje de WhatsApp.
  async pedirCompra({ articulo_id, cantidad, prioridad, motivo }, usuario) {
    const articulo = await Articulo.findOne({ where: { id: articulo_id, activo: true }, attributes: ['id', 'nombre', 'unidad'] });
    if (!articulo) throw new Rechazo('Ese artículo no existe o está dado de baja.');
    const r = await usar(crearSolicitudCompraManual, { body: { articulo_id, cantidad_solicitada: cantidad, prioridad, motivo }, usuario });
    const urgencia = { urgente: ' · URGENTE', alta: ' · prioridad alta' }[prioridad] || '';
    const mensaje = [
      `📥 *Requisición de ${nombreDePila(usuario.nombre || 'Almacén')}* (desde su panel)`,
      `${articulo.nombre}: ${numero(cantidad)} ${articulo.unidad || ''}`.trim() + urgencia,
      motivo ? 'Para: ' + motivo : '',
    ].filter(Boolean).join('\n');
    try {
      await AvisoWhatsApp.create({ destino: 'compras', tipo: 'requisicion_almacen', referencia_id: r?.data?.id ?? null, mensaje: mensaje.slice(0, 4000) });
    } catch (e) {
      console.error('⚠️ La requisición quedó en Planta pero no se pudo avisar en Compras:', e.message);
    }
    return { mensaje: 'Listo: quedó en Requisiciones y se avisó en el grupo de Compras.' };
  },
  produccion: leerTablero,
  // 23-dic-2026 · La carpeta de producción y los tickets de la obra (los mismos servicios que usa Dirección).
  carpetaObra: async (d) => (await import('../services/carpetaObraOficina.service.js')).carpetaDeObra(d),
  paginaObra: async (d) => (await import('../services/carpetaObraOficina.service.js')).paginaDeArchivo(d),
  ticketsObra: async (d) => (await import('../services/ticketsOficina.service.js')).ticketsRecientes(d),
  paginaTicket: async (d) => (await import('../services/ticketsOficina.service.js')).paginaTicket(d),
  calendario: (mes, anio) =>
    mesCivil(mes, anio, (m, a) =>
      usar(obtenerCalendarioMes, {
        params: { mes: MESES[m - 1] },
        query: { anio: String(a) },
      }),
    ),
  campana: (anio) => usar(getAllData, { query: { year: anio } }),
};
