/**
 * Al corregir una orden rechazada (19-dic-2026). El rechazo suelta sus solicitudes a «pendiente»; si la orden se vuelve a
 * mandar y siguen sueltas, el mismo material se pide dos veces. Aquí quedan igual que su orden:
 *   · las pendientes de lo que sí va, dentro de la orden;
 *   · las de lo que se quitó, de regreso a «pendiente».
 */
import { Op } from 'sequelize';
import { SolicitudCompra } from '../models/index.js';

export async function religarSolicitudes({ orden, articulos, transaction }) {
  const ids = [...new Set(articulos.map(Number))];
  await SolicitudCompra.update(
    { estado: 'pendiente', orden_compra_id: null, observaciones: `Se quitó de la orden ${orden.ticket_id} al corregirla: vuelve a pendiente.` },
    { where: { orden_compra_id: orden.id, articulo_id: { [Op.notIn]: ids }, estado: { [Op.in]: ['en_orden', 'cancelada'] } }, transaction }
  );
  await SolicitudCompra.update(
    { estado: 'en_orden', orden_compra_id: orden.id },
    { where: { articulo_id: { [Op.in]: ids }, estado: 'pendiente' }, transaction }
  );
}
