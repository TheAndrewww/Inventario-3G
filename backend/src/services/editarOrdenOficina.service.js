/**
 * «Corregir orden» desde el panel Oficina (19-dic-2026, el dueño: «muchas veces se rechazan por las cantidades; para no
 * volver a armar otra, de ahí mismo se modifican cantidades, agregan o quitan SKUs»).
 *
 * Solo órdenes rechazadas. Conserva su folio, su proveedor y los costos que ya tenía; vuelve a «por autorizar» y pide la
 * autorización igual que una orden nueva. Todo va en una transacción con la orden bloqueada: no se corrige dos veces.
 */
import { sequelize } from '../config/database.js';
import { Articulo, Categoria, DetalleOrdenCompra, OrdenCompra, Proveedor, Ubicacion, Usuario } from '../models/index.js';
import { costoDePartida, marcarAvisosReemplazados, reactivarArticulosDeOrden } from '../controllers/ordenesCompra.controller.js';
import { enviarEmailAprobacion } from './email.service.js';
import { pedirAutorizacionOrden } from './whatsapp.service.js';
import { religarSolicitudes } from './solicitudesDeOrden.service.js';

const MAX_RENGLONES = 200;
const centavos = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Los renglones que llegaron del panel, limpios; o { error }. Pura. */
export function renglones(articulos) {
  if (!Array.isArray(articulos) || !articulos.length) return { error: 'La orden se quedó sin artículos. Deja al menos uno.' };
  if (articulos.length > MAX_RENGLONES) return { error: `Son demasiados artículos para una orden (máximo ${MAX_RENGLONES}).` };
  const vistos = new Set();
  const lista = [];
  for (const a of articulos) {
    const id = Number(a?.articulo_id), cantidad = centavos(Number(a?.cantidad));
    if (!Number.isSafeInteger(id) || id < 1) return { error: 'Revisa los artículos de la orden.' };
    if (!(cantidad > 0) || cantidad > 1_000_000) return { error: 'Cada artículo necesita una cantidad mayor que 0. Si no lo quieres, quítalo.' };
    if (vistos.has(id)) return { error: 'Hay un artículo repetido. Deja un solo renglón con la cantidad total.' };
    vistos.add(id);
    lista.push({ id, cantidad });
  }
  return { lista };
}

const fechaValida = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(f)) && new Date(f).toISOString().slice(0, 10) === f;

/** Pide otra vez la autorización: correo, grupo de Compras y el aviso viejo deja de valer. No detiene la corrección. */
async function avisar(id) {
  const orden = await OrdenCompra.findByPk(id, {
    include: [
      { model: DetalleOrdenCompra, as: 'detalles', include: [{ model: Articulo, as: 'articulo', include: [{ model: Categoria, as: 'categoria' }, { model: Ubicacion, as: 'ubicacion' }] }] },
      { model: Proveedor, as: 'proveedor' },
      { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'] },
    ],
  });
  await enviarEmailAprobacion(orden);
  if (await pedirAutorizacionOrden(orden)) await marcarAvisosReemplazados(id);
}

export async function editarOrdenDesdeOficina({ id, articulos, fecha, observaciones, usuario }, { avisos = avisar } = {}) {
  const { lista, error } = renglones(articulos);
  if (error) return { status: 400, error };
  if (!fechaValida(String(fecha || ''))) return { status: 400, error: 'Elige la fecha de entrega.' };

  const r = await sequelize.transaction(async (transaction) => {
    const orden = await OrdenCompra.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!orden) return { status: 404, error: 'No encontré esa orden. Actualiza Compras.' };
    if (orden.estado !== 'rechazada') return { status: 409, error: 'Esa orden ya no está rechazada. Actualiza Compras.' };

    const ids = lista.map((x) => x.id);
    const catalogo = new Map((await Articulo.findAll({ where: { id: ids }, transaction })).map((a) => [a.id, a]));
    if (catalogo.size !== ids.length) return { status: 400, error: 'Un artículo ya no existe en Planta. Quítalo y búscalo otra vez.' };
    await reactivarArticulosDeOrden(ids, transaction);

    const antes = new Map((await DetalleOrdenCompra.findAll({ where: { orden_compra_id: orden.id }, transaction })).map((d) => [d.articulo_id, d]));
    const nuevos = [];
    for (const { id: articulo_id, cantidad } of lista) {
      const previo = antes.get(articulo_id);
      const costo = Number(previo?.costo_unitario) || (await costoDePartida(catalogo.get(articulo_id), orden.proveedor_id, transaction));
      nuevos.push({ orden_compra_id: orden.id, articulo_id, cantidad_solicitada: cantidad, cantidad_recibida: 0,
        costo_unitario: costo, subtotal: centavos(cantidad * costo), observaciones: previo?.observaciones ?? null });
    }
    await DetalleOrdenCompra.destroy({ where: { orden_compra_id: orden.id }, transaction });
    await DetalleOrdenCompra.bulkCreate(nuevos, { transaction });
    await religarSolicitudes({ orden, articulos: ids, transaction });
    await orden.update({
      estado: 'pendiente_aprobacion',
      total_estimado: centavos(nuevos.reduce((t, d) => t + d.subtotal, 0)),
      fecha_llegada_estimada: fecha,
      observaciones: String(observaciones || '').trim().slice(0, 500) || null,
      motivo_rechazo: null,
      aprobado_por_id: null,
      fecha_aprobacion: null,
    }, { transaction });
    return { success: true, folio: orden.ticket_id };
  });
  if (r.error) return r;
  console.log(`✏️ Orden ${r.folio} corregida desde Oficina por ${usuario?.nombre || 'Oficina'}: vuelve a autorización`);
  try {
    await avisos(id);
  } catch (e) {
    console.error('Error al pedir otra vez la autorización:', e.message);
  }
  return r;
}
