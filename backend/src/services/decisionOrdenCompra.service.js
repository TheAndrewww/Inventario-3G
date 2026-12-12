// 12-dic-2026 · Planta y el Inicio comparten el cambio de estado y los mismos avisos de la orden.
import { Op } from 'sequelize';
import { sequelize } from '../config/database.js';
import { Articulo, Categoria, DetalleOrdenCompra, OrdenCompra, Proveedor, SolicitudCompra, Usuario } from '../models/index.js';
import { crearNotificacion } from '../controllers/notificaciones.controller.js';
import { enviarEmailEstadoOrden } from './email.service.js';

// 12-dic-2026 · Solo el Inicio toma un bloqueo al leer; los avisos salen una vez confirmada su transacción.
const bloquearOrden = (transaction) => ({ transaction, lock: { level: transaction.LOCK.UPDATE, of: OrdenCompra } });
const firmaDecision = (usuario, origen) => origen === 'inicio' ? `${usuario.nombre} (desde el Inicio 3G)` : usuario.nombre;

// 12-dic-2026 · Usa solo tipos conocidos porque un error puede traer datos del aviso.
const tiposFalloAviso = new Set([
  'Error', 'TypeError', 'RangeError', 'SequelizeDatabaseError', 'SequelizeConnectionError',
  'SequelizeValidationError', 'SequelizeTimeoutError', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
  'validation_error', 'rate_limit_exceeded', 'application_error', 'internal_server_error'
]);
const registrarFalloPrivado = (id, aviso, error) => {
  const tipo = [error?.code, error?.name].find(valor => tiposFalloAviso.has(valor)) ?? 'Error';
  console.error(`[inicio-decidir] orden ${id}: falló ${aviso} (${tipo})`);
};

// 12-dic-2026 · Correo y WhatsApp también pueden avisar de un fallo devolviendo false.
const vigilarAviso = (envio, id, aviso, registroPrivado, registrarErrorHabitual) => {
  if (!registroPrivado) return envio.catch(registrarErrorHabitual);
  return envio.then(enviado => {
    if (!enviado) registrarFalloPrivado(id, aviso);
  }, error => registrarFalloPrivado(id, aviso, error));
};

// 12-dic-2026 · La aprobación conserva los datos y avisos que usa el botón de Planta.
export const aprobarOrdenCompra = async ({ id, usuario, origen = undefined, transaction = undefined }) => {
  try {
    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'] },
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [{
            model: Articulo,
            as: 'articulo',
            include: [{ model: Categoria, as: 'categoria' }]
          }]
        }
      ],
      ...(transaction && bloquearOrden(transaction))
    });

    if (!orden) {
      return { codigo: 404, cuerpo: { success: false, message: 'Orden no encontrada' } };
    }

    if (orden.estado !== 'pendiente_aprobacion') {
      return { codigo: 400, estado: orden.estado, cuerpo: {
        success: false,
        message: `No se puede aprobar una orden con estado "${orden.estado}". Solo se pueden aprobar órdenes pendientes de aprobación.`
      } };
    }

    const cambios = {
      estado: 'enviada',
      motivo_rechazo: null,
      aprobado_por_id: usuario.id,
      fecha_aprobacion: new Date(),
      fecha_envio: new Date()
    };
    if (transaction) await orden.update(cambios, { transaction });
    else await orden.update(cambios);

    // 12-dic-2026 · La firma visible distingue al Inicio y el aviso sigue usando el mismo destinatario.
    const avisar = async () => {
      const firma = firmaDecision(usuario, origen);
      const registroPrivado = origen === 'inicio';
      try {
        await crearNotificacion({
          usuario_id: orden.usuario_creador_id,
          tipo: 'orden_estado_cambiado',
          titulo: '✅ Orden de compra aprobada',
          mensaje: `${firma} aprobó tu orden ${orden.ticket_id}. Ya está lista para enviar al proveedor.`,
          url: '/ordenes-compra',
          datos_adicionales: { orden_id: orden.id, ticket_id: orden.ticket_id, aprobado_por: firma }
        }, { registroPrivado });
      } catch (notifError) {
        // 12-dic-2026 · El Inicio registra el fallo de la notificación con el id interno.
        if (registroPrivado) registrarFalloPrivado(orden.id, 'la notificación', notifError);
        else console.error('Error al notificar aprobación:', notifError);
      }

      // 12-dic-2026 · El correo a Compras sigue en segundo plano y el Inicio registra los fallos.
      const correo = enviarEmailEstadoOrden(orden, 'aprobada', null, firma, { registroPrivado });
      vigilarAviso(correo, orden.id, 'el correo', registroPrivado, e => {
        console.error('❌ [aprobarOrden] Error al enviar email:', e.message);
        console.error('   Stack:', e.stack);
      });

      // 12-dic-2026 · El aviso a Almacén sigue en segundo plano y deja rastro si falla desde el Inicio.
      const whatsapp = import('./whatsapp.service.js')
        .then(({ avisarRequisicionesOrdenAprobada }) => avisarRequisicionesOrdenAprobada(orden, { registroPrivado }));
      vigilarAviso(whatsapp, orden.id, 'WhatsApp', registroPrivado, e => {
        console.error('Error al avisar a Requisiciones:', e.message);
      });
    };

    if (!transaction) await avisar();
    return { codigo: 200, avisar, cuerpo: {
      success: true,
      message: `Orden ${orden.ticket_id} aprobada exitosamente`,
      data: { orden }
    } };
  } catch (error) {
    if (transaction) throw error;
    console.error('Error al aprobar orden:', error);
    return { codigo: 500, cuerpo: {
      success: false,
      message: 'Error al aprobar la orden',
      error: error.message
    } };
  }
};

// 12-dic-2026 · Devolver también libera las solicitudes ligadas a la orden, igual que rechazar en Planta.
export const rechazarOrdenCompra = async (datos) => {
  const { id, usuario, origen, transaction: externa } = datos;
  const transaction = externa || await sequelize.transaction();

  try {
    const { motivo } = datos;
    if (!motivo || motivo.trim() === '') {
      if (!externa) await transaction.rollback();
      return { codigo: 400, cuerpo: { success: false, message: 'Se requiere un motivo de rechazo' } };
    }

    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'] },
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] }
      ],
      ...(externa ? bloquearOrden(transaction) : { transaction })
    });

    if (!orden) {
      if (!externa) await transaction.rollback();
      return { codigo: 404, cuerpo: { success: false, message: 'Orden no encontrada' } };
    }

    if (orden.estado !== 'pendiente_aprobacion') {
      if (!externa) await transaction.rollback();
      return { codigo: 400, estado: orden.estado, cuerpo: {
        success: false,
        message: `No se puede rechazar una orden con estado "${orden.estado}". Solo se pueden rechazar órdenes pendientes de aprobación.`
      } };
    }

    await orden.update({
      estado: 'rechazada',
      motivo_rechazo: motivo.trim(),
      aprobado_por_id: usuario.id,
      fecha_aprobacion: new Date()
    }, { transaction });

    // Revertir solicitudes asociadas a esta orden (canceladas o en_orden) a pendiente
    const solicitudesRevertidas = await SolicitudCompra.update(
      {
        estado: 'pendiente',
        orden_compra_id: null,
        observaciones: `[Revertida automáticamente] La orden ${orden.ticket_id} fue rechazada. Solicitud vuelve a estado pendiente.`
      },
      { where: { orden_compra_id: id, estado: { [Op.in]: ['cancelada', 'en_orden'] } }, transaction }
    );

    if (!externa && solicitudesRevertidas[0] > 0) {
      console.log(`✅ ${solicitudesRevertidas[0]} solicitud(es) revertidas a pendiente por rechazo de orden ${orden.ticket_id}`);
    }

    if (!externa) await transaction.commit();

    // 12-dic-2026 · La notificación y el correo de devolución usan la misma firma que la aprobación.
    const avisar = async () => {
      const firma = firmaDecision(usuario, origen);
      const registroPrivado = origen === 'inicio';
      try {
        await crearNotificacion({
          usuario_id: orden.usuario_creador_id,
          tipo: 'orden_estado_cambiado',
          titulo: '❌ Orden de compra rechazada',
          mensaje: `${firma} rechazó tu orden ${orden.ticket_id}. Motivo: ${motivo.trim()}`,
          url: '/ordenes-compra',
          datos_adicionales: { orden_id: orden.id, ticket_id: orden.ticket_id, rechazado_por: firma, motivo: motivo.trim() }
        }, { registroPrivado });
      } catch (notifError) {
        // 12-dic-2026 · El fallo de la notificación queda registrado sin el motivo de devolución.
        if (registroPrivado) registrarFalloPrivado(orden.id, 'la notificación', notifError);
        else console.error('Error al notificar rechazo:', notifError);
      }

      // 12-dic-2026 · El correo de devolución sigue en segundo plano y el Inicio registra los fallos.
      const correo = enviarEmailEstadoOrden(orden, 'rechazada', motivo.trim(), firma, { registroPrivado });
      vigilarAviso(correo, orden.id, 'el correo', registroPrivado, e => {
        console.error('❌ [rechazarOrden] Error al enviar email:', e.message);
        console.error('   Stack:', e.stack);
      });
    };

    if (!externa) await avisar();
    return { codigo: 200, avisar, cuerpo: {
      success: true,
      message: `Orden ${orden.ticket_id} rechazada`,
      data: { orden, solicitudes_revertidas: solicitudesRevertidas[0] }
    } };
  } catch (error) {
    if (externa) throw error;
    await transaction.rollback();
    console.error('Error al rechazar orden:', error);
    return { codigo: 500, cuerpo: {
      success: false,
      message: 'Error al rechazar la orden',
      error: error.message
    } };
  }
};
