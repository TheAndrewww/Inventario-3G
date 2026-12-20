/**
 * «Cerrar orden» desde el panel Oficina (20-dic-2026, el dueño: «en recibidas en parte, la opción de cerrar la orden,
 * anulando lo pendiente»). Lo que llegó se queda en el inventario; lo que falta ya no se espera ni vuelve a Solicitudes
 * (si la existencia baja del mínimo, el barrido lo pide como siempre).
 *
 * Igual que «Cancelar compra»: sin correo, campana ni WhatsApp al equipo; Sofía se lo cuenta al dueño en el cierre del día.
 */
import { sequelize } from '../config/database.js';
import { AvisoWhatsApp, Articulo, DetalleOrdenCompra, OrdenCompra, Proveedor, SolicitudCompra } from '../models/index.js';

const num = (x) => Math.round((Number(x) || 0) * 100) / 100;
const MOTIVO = 'Anulado: ya no se espera';

/** Lo que falta por llegar de cada renglón, con la forma que ya enseña Planta. Pura. */
export const faltantesDe = (detalles) => detalles
  .map((d) => ({ articulo_id: d.articulo_id, nombre: d.articulo?.nombre, unidad: d.articulo?.unidad, solicitado: num(d.cantidad_solicitada),
    recibido: num(d.cantidad_recibida), faltante: num(num(d.cantidad_solicitada) - num(d.cantidad_recibida)), motivo: 'otro', motivo_texto: MOTIVO }))
  .filter((f) => f.faltante > 0);

/** `recibidas`: lo que la pantalla enseñaba como recibido ({ detalle_id: cantidad }). Si ya cambió, no se cierra. Pura. */
export function impedimentoCierre(orden, recibidas) {
  if (!orden) return { status: 404, error: 'No encontré esa orden. Actualiza Compras.' };
  if (orden.estado === 'recibida') return { status: 409, error: 'Esa orden ya está cerrada. Actualiza Compras.' };
  if (orden.estado !== 'parcial') return { status: 409, error: 'Solo se cierra una orden recibida en parte. Actualiza Compras.' };
  if (!recibidas || typeof recibidas !== 'object' || orden.detalles.some((d) => num(recibidas[d.id]) !== num(d.cantidad_recibida)))
    return { status: 409, error: 'Alguien registró otra llegada de esta orden. Actualiza Compras para ver qué falta.' };
  return null;
}

export function textoCierre(orden, faltantes, quien, nota) {
  const cosas = faltantes.map((f) => [f.faltante, f.unidad, f.nombre].filter(Boolean).join(' '));
  return `${quien} cerró desde Oficina la orden de ${orden.proveedor?.nombre || 'un proveedor'} y anuló lo que faltaba: ` +
    `${cosas.slice(0, 4).join(', ')}${cosas.length > 4 ? ` y ${cosas.length - 4} más` : ''}.${nota ? ` Nota: ${nota}.` : ''} Orden ${orden.ticket_id}.`;
}

export async function cerrarDesdeOficina({ id, recibidas, nota, usuario }) {
  const texto = String(nota || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const quien = usuario?.nombre || 'Oficina';
  return sequelize.transaction(async (transaction) => {
    await OrdenCompra.findByPk(id, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false },
        { model: DetalleOrdenCompra, as: 'detalles', include: [{ model: Articulo, as: 'articulo', attributes: ['id', 'nombre', 'unidad'] }] },
      ],
      transaction,
    });
    const no = impedimentoCierre(orden, recibidas);
    if (no) return no;
    const faltantes = faltantesDe(orden.detalles);
    const ahora = new Date();
    await orden.update({
      estado: 'recibida',
      fecha_recepcion: ahora,
      cierre_incompleto: { fecha: ahora.toISOString(), cerrado_por: quien, cerrado_por_id: usuario?.id ?? null, comentario: texto || null, faltantes },
      observaciones: `${orden.observaciones ? orden.observaciones + '\n\n' : ''}[CERRADA INCOMPLETA] ${ahora.toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}: ` +
        `la cerró ${quien} desde el panel Oficina y anuló lo pendiente${texto ? `. ${texto}` : ''}`,
    }, { transaction });
    await SolicitudCompra.update({ estado: 'completada' }, { where: { orden_compra_id: orden.id, estado: 'en_orden' }, transaction });
    await AvisoWhatsApp.create(
      { destino: 'contable', tipo: 'compra_cancelada', referencia_id: orden.id, mensaje: textoCierre(orden, faltantes, quien, texto) },
      { transaction }
    );
    return { success: true, folio: orden.ticket_id };
  });
}
