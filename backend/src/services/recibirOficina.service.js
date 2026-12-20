/**
 * «Ya llegó» desde el panel Oficina (18-dic-2026, jefe: «en entregas atrasadas, que se pueda marcar que ya llegó el material,
 * marcando la fecha de llegada»). La entrada es la MISMA del botón «Recibir» de Almacén (recibirMercancia): movimiento,
 * stock, estado de la orden, solicitudes y el aviso «Llegó material». Aquí solo se revisa lo que mandó la pantalla.
 *
 * Cada artículo trae `recibidas`: lo que la pantalla creía ya recibido. Si no coincide con la orden (Almacén, Carla o un
 * envío repetido ya registraron algo), no se suma otra vez al stock: se pide actualizar.
 */
import { campanaSoloConsulta } from '../config/campanaConsulta.js';
import { tacheEnOperacion } from './campanaOperacion.service.js';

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
  const { OrdenCompra, DetalleOrdenCompra, Articulo, Proveedor } = await import('../models/index.js');
  return OrdenCompra.findByPk(id, {
    include: [{ model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false }, { model: DetalleOrdenCompra, as: 'detalles', include: [{ model: Articulo, as: 'articulo', attributes: ['id', 'nombre'] }] }],
  });
}

/**
 * 20-dic-2026 (el dueño): «marcar que sí llegó, marcando un error a Almacén por registro; se marca en campaña con tache».
 * El renglón del control, en la semana en que llegó el material. Pura.
 */
export function notaErrorRegistro(orden, llegaron, quien) {
  const cosas = llegaron.map((a) => {
    const d = orden.detalles.find((x) => x.id === a.detalle_id);
    return `${a.cantidad_recibida} de ${d?.articulo?.nombre || 'un artículo'}`;
  });
  const lista = cosas.slice(0, 3).join(', ').slice(0, 280) + (cosas.length > 3 ? ` y ${cosas.length - 3} más` : '');
  return `No registró material que sí llegó de ${orden.proveedor?.nombre || 'un proveedor'}: ${lista}. Orden ${orden.ticket_id}. Lo marcó ${quien}.`.slice(0, 500);
}

const contesta = (fn, req) => new Promise((listo, falla) => {
  let status = 200;
  const res = { status(c) { status = c; return res; }, json(cuerpo) { listo({ status, cuerpo }); return res; } };
  Promise.resolve(fn(req, res)).catch(falla);
});

export async function recibirDesdeOficina(req, res, piezas = {}) {
  const { id, errorAlmacen, ...datos } = req.body;
  const quien = req.usuario.nombre || 'Oficina';
  const orden = await (piezas.orden || buscarOrden)(id);
  if (errorAlmacen) datos.nota = ['Ya había llegado y Almacén no lo registró', String(datos.nota || '').trim()].filter(Boolean).join(' · ');
  const r = revisarLlegada(orden, datos, quien);
  if (r.error) return res.status(r.status).json({ error: r.error });
  if (errorAlmacen && orden.estado !== 'parcial') return res.status(409).json({ error: 'El error de registro solo se marca en órdenes recibidas en parte. Actualiza Compras.' });
  const recibir = piezas.recibir || (await import('../controllers/ordenesCompra.controller.js')).recibirMercancia;
  req.params = { id: String(id) };
  req.body = r.body;
  if (!errorAlmacen) return recibir(req, res);
  // El tache solo si la entrada sí quedó. Si el tache falla, la entrada es real: se contesta bien y se dice que falta.
  const { status, cuerpo } = await contesta(recibir, req);
  if (status >= 400 || !cuerpo?.success) return res.status(status >= 400 ? status : 502).json(cuerpo);
  let tache = false;
  try {
    // 20-dic-2026 · Mudada la campaña al panel de Dirección, el tache se anota allá (Operación), no en Planta.
    const marcar = piezas.marcar || (campanaSoloConsulta() ? tacheEnOperacion : (await import('../routes/sistemas/juntaCierres.js')).marcarCampana);
    const m = await marcar({ area: 'almacen', fecha: datos.fecha, quien, autorizado: true, nota: notaErrorRegistro(orden, r.body.articulos, quien) }, undefined, 'oficina');
    tache = m.codigo === 200;
  } catch (e) {
    console.error('No se pudo marcar el error de registro de Almacén en campaña:', e.message);
  }
  return res.status(status).json({ ...cuerpo, tache });
}
