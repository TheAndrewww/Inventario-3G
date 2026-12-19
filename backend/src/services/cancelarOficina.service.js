/**
 * «Cancelar compra» desde el panel Oficina (18-dic-2026, jefe: «sale ventana preguntando si estás seguro de cancelar; sin
 * reporte ni más, solo repórtalo a Sofía para que me lo pase en el reporte diario»).
 *
 * No manda correo, campana ni WhatsApp: solo deja en la cola un aviso `compra_cancelada`, que Julia guarda para el cierre de
 * Sofía. Como en la cancelación por WhatsApp, sus solicitudes también se cancelan (ya no hace falta): no vuelven a «Por
 * comprar». Solo órdenes autorizadas de las que no ha llegado nada: si ya entró material, el stock es real y no se toca.
 *
 * Todo va en una transacción con la orden bloqueada: no se cruza con una recepción ni se cancela sin dejar el aviso.
 */
import { sequelize } from '../config/database.js';
import { AvisoWhatsApp, Articulo, DetalleOrdenCompra, OrdenCompra, Proveedor, SolicitudCompra } from '../models/index.js';

/** ¿Por qué no se puede cancelar? null si sí se puede. Pura. */
export function impedimento(orden) {
  if (!orden) return { status: 404, error: 'No encontré esa orden. Actualiza Compras.' };
  if (orden.estado === 'cancelada') return { status: 409, error: 'Esa compra ya estaba cancelada. Actualiza Compras.' };
  if (orden.detalles.some((d) => Number(d.cantidad_recibida) > 0) || ['parcial', 'recibida'].includes(orden.estado))
    return { status: 409, error: 'Ya llegó material de esta compra: no se puede cancelar desde aquí.' };
  if (orden.estado !== 'enviada') return { status: 409, error: 'Esa orden todavía no está autorizada. Actualiza Compras.' };
  return null;
}

/** Lo que Sofía le cuenta al jefe. Pura. */
export function textoCancelada(orden, quien) {
  const cosas = orden.detalles.map((d) => [Number(d.cantidad_solicitada), d.articulo?.unidad, d.articulo?.nombre].filter(Boolean).join(' '));
  const lista = cosas.slice(0, 4).join(', ') + (cosas.length > 4 ? ` y ${cosas.length - 4} más` : '');
  const total = Number(orden.total_estimado) || 0;
  const dinero = total > 0 ? `, $${total.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} estimados` : '';
  return `${quien} canceló desde Oficina la compra a ${orden.proveedor?.nombre || 'un proveedor'}: ${lista || 'sin artículos'}${dinero}. Orden ${orden.ticket_id}.`;
}

export async function cancelarDesdeOficina({ id, usuario }) {
  return sequelize.transaction(async (transaction) => {
    await OrdenCompra.findByPk(id, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false },
        { model: DetalleOrdenCompra, as: 'detalles', include: [{ model: Articulo, as: 'articulo', attributes: ['id', 'nombre', 'unidad'] }] },
      ],
      transaction,
    });
    const no = impedimento(orden);
    if (no) return no;
    const quien = usuario?.nombre || 'Oficina';
    const cuando = new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
    await orden.update({
      estado: 'cancelada',
      observaciones: `${orden.observaciones ? orden.observaciones + '\n\n' : ''}[ANULADA] ${cuando}: la canceló ${quien} desde el panel Oficina`,
    }, { transaction });
    await SolicitudCompra.update(
      { estado: 'cancelada', observaciones: `Cancelada: su orden ${orden.ticket_id} se canceló desde el panel Oficina (${quien}).` },
      { where: { orden_compra_id: orden.id, estado: 'en_orden' }, transaction }
    );
    // El «se pidió» que todavía no recoge Julia ya no va.
    await AvisoWhatsApp.update(
      { estado: 'descartado', error: 'La compra se canceló antes de salir' },
      { where: { referencia_id: orden.id, tipo: 'orden_aprobada', estado: 'pendiente' }, transaction }
    );
    await AvisoWhatsApp.create(
      { destino: 'contable', tipo: 'compra_cancelada', referencia_id: orden.id, mensaje: textoCancelada(orden, quien) },
      { transaction }
    );
    return { success: true, folio: orden.ticket_id };
  });
}
