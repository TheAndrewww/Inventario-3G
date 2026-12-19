/**
 * «Ya llegó» desde el panel Oficina (18-dic-2026, jefe: «en entregas atrasadas, que se pueda marcar que ya llegó el material,
 * marcando la fecha de llegada»). La entrada es la MISMA del botón «Recibir» de Almacén (recibirMercancia): movimiento,
 * stock, estado de la orden, solicitudes y el aviso «Llegó material». Aquí solo se revisa lo que mandó la pantalla.
 *
 * Cada artículo trae `recibidas`: lo que la pantalla creía ya recibido. Si no coincide con la orden (Almacén, Carla o un
 * envío repetido ya registraron algo), no se suma otra vez al stock: se pide actualizar.
 */
const num = (x) => Math.round((parseFloat(x) || 0) * 100) / 100;
/** AAAA-MM-DD en México de un instante. */
const diaMx = (f) => new Date(f).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });

/** El instante que se guarda: hoy, la hora real; otro día, el mediodía de México (así nadie lo lee como el día de junto). */
export const instanteLlegada = (fecha, ahora = new Date()) =>
  (fecha === diaMx(ahora) && ahora.toISOString().slice(0, 10) === fecha ? ahora : new Date(`${fecha}T18:00:00Z`)).toISOString();

/** Revisa lo que mandó la pantalla contra la orden. Devuelve { error, status } o { body } para recibirMercancia. Pura. */
export function revisarLlegada(orden, { fecha, articulos, nota } = {}, quien = 'Oficina', ahora = new Date()) {
  const no = (error, status = 400) => ({ error, status });
  if (!orden) return no('No encontré esa orden. Actualiza Compras.', 404);
  if (orden.estado === 'recibida') return no('Esa orden ya está recibida. Actualiza Compras.', 409);
  if (!['enviada', 'parcial'].includes(orden.estado)) return no('Esa orden no está esperando entrega. Actualiza Compras.', 409);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '') || Number.isNaN(Date.parse(fecha)) || new Date(fecha).toISOString().slice(0, 10) !== fecha)
    return no('Pon el día en que llegó.');
  if (fecha > diaMx(ahora)) return no('El día de llegada no puede ser futuro.');
  const creada = orden.created_at ?? orden.createdAt;
  if (creada && fecha < diaMx(creada)) return no(`La orden se hizo el ${diaMx(creada).split('-').reverse().join('/')}: no pudo llegar antes.`);
  if (!Array.isArray(articulos) || !articulos.length || articulos.length > 200) return no('Di cuánto llegó.');
  const detalles = new Map(orden.detalles.map((d) => [d.id, d]));
  const llegaron = [];
  for (const a of articulos) {
    const d = detalles.get(Number(a?.detalle_id));
    if (!d) return no('La orden cambió. Actualiza Compras y vuelve a marcarla.', 409);
    detalles.delete(d.id);      // cada renglón una sola vez
    if (num(a.recibidas) !== num(d.cantidad_recibida))
      return no('Alguien ya registró una llegada de esta orden. Actualiza Compras para ver qué falta.', 409);
    const cantidad = Number(a.cantidad);
    if (a.cantidad === '' || a.cantidad == null || !Number.isFinite(cantidad) || cantidad < 0) return no('Cada cantidad debe ser un número (0 si no llegó).');
    const falta = num(num(d.cantidad_solicitada) - num(d.cantidad_recibida));
    if (num(cantidad) > falta) return no(`De ${d.articulo?.nombre || 'un artículo'} solo faltan ${falta}. Si llegó de más, avisa a Almacén.`);
    if (num(cantidad) > 0) llegaron.push({ detalle_id: d.id, cantidad_recibida: num(cantidad) });
  }
  if (!llegaron.length) return no('Todas las cantidades están en 0: no hay nada que registrar.');
  const texto = String(nota || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return { body: {
    articulos: llegaron,
    fecha_recepcion: instanteLlegada(fecha, ahora),
    observaciones_generales: `Recepción de la orden ${orden.ticket_id}: la marcó ${quien} en el panel Oficina${texto ? ' · ' + texto : ''}`,
    origen: 'oficina',
  } };
}

async function buscarOrden(id) {
  const { OrdenCompra, DetalleOrdenCompra, Articulo } = await import('../models/index.js');
  return OrdenCompra.findByPk(id, {
    include: [{ model: DetalleOrdenCompra, as: 'detalles', include: [{ model: Articulo, as: 'articulo', attributes: ['id', 'nombre'] }] }],
  });
}

export async function recibirDesdeOficina(req, res, piezas = {}) {
  const { id, ...datos } = req.body;
  const orden = await (piezas.orden || buscarOrden)(id);
  const r = revisarLlegada(orden, datos, req.usuario.nombre || 'Oficina');
  if (r.error) return res.status(r.status).json({ error: r.error });
  const recibir = piezas.recibir || (await import('../controllers/ordenesCompra.controller.js')).recibirMercancia;
  req.params = { id: String(id) };
  req.body = r.body;
  return recibir(req, res);
}
