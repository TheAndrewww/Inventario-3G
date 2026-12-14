// 11-dic-2026 · R2-17: validar la lista completa antes de registrar una salida de material.
import { randomUUID } from 'node:crypto';
import { Articulo, Camioneta, DetalleMovimiento, Movimiento, Notificacion, SolicitudCambio, Usuario, sequelize } from '../models/index.js';
import { idAutorizadorSalidas, ORIGEN_SALIDA_SIN_TICKET, decidirSalida, nombreDestinoSalida } from '../utils/salidaSinTicket.js';

export class ErrorSalidaSinTicket extends Error {
    constructor(message, estado = 400) {
        super(message);
        this.estado = estado;
    }
}

// 11-dic-2026 · El stock y las cantidades se guardan con dos decimales.
const MAX_CENTESIMAS = 9_999_999_999;
const idValido = (id) => (typeof id === 'string' || typeof id === 'number')
    && Number.isInteger(Number(id)) && Number(id) > 0 && Number(id) <= 2_147_483_647;

async function prepararSalida(datos, transaction) {
    const { modo, destino_tipo, camioneta_id, destino_area, articulos, observaciones } = datos;
    if (!['destino', 'ubicacion'].includes(modo)) {
        throw new ErrorSalidaSinTicket('Elige una forma de registrar la salida');
    }

    const tieneDestino = modo === 'destino' || Boolean(destino_tipo || camioneta_id || destino_area);
    const area = typeof destino_area === 'string' ? destino_area.trim() : '';
    if (tieneDestino && !['camioneta', 'area'].includes(destino_tipo)) {
        throw new ErrorSalidaSinTicket('El destino debe ser camioneta o área');
    }
    if (destino_tipo === 'camioneta' && !idValido(camioneta_id)) {
        throw new ErrorSalidaSinTicket('Falta indicar la camioneta');
    }
    if (destino_tipo === 'area' && !area) {
        throw new ErrorSalidaSinTicket('Falta indicar el área');
    }
    if (destino_tipo === 'area' && area.length > 50) {
        throw new ErrorSalidaSinTicket('El nombre del área puede tener hasta 50 caracteres');
    }
    if (observaciones != null && typeof observaciones !== 'string') {
        throw new ErrorSalidaSinTicket('Las observaciones deben ser texto');
    }
    if (!Array.isArray(articulos) || !articulos.length) {
        throw new ErrorSalidaSinTicket('Agrega al menos un artículo');
    }

    // 11-dic-2026 · Un artículo repetido cuenta una sola vez por la suma de sus cantidades.
    const porArticulo = new Map();
    for (const fila of articulos) {
        const cantidad = Number(fila?.cantidad);
        if (!idValido(fila?.articulo_id) || !['number', 'string'].includes(typeof fila.cantidad)
            || !Number.isFinite(cantidad) || cantidad <= 0 || Number(cantidad.toFixed(2)) !== cantidad) {
            throw new ErrorSalidaSinTicket('Cada artículo necesita una cantidad mayor a 0 con hasta dos decimales');
        }
        const id = Number(fila.articulo_id);
        const total = (porArticulo.get(id) || 0) + Math.round(cantidad * 100);
        if (total > MAX_CENTESIMAS) throw new ErrorSalidaSinTicket('La cantidad de un artículo es demasiado grande');
        porArticulo.set(id, total);
    }
    const totalPiezas = Math.round([...porArticulo.values()].reduce((suma, cantidad) => suma + cantidad, 0) / 100);
    if (totalPiezas > 2_147_483_647) throw new ErrorSalidaSinTicket('La cantidad total es demasiado grande');

    const destino = {
        destino_tipo: destino_tipo || null,
        camioneta_id: destino_tipo === 'camioneta' ? Number(camioneta_id) : null,
        destino_area: destino_tipo === 'area' ? area : null
    };
    let camioneta;
    if (destino.camioneta_id) {
        camioneta = await Camioneta.findByPk(destino.camioneta_id, { transaction });
        if (!camioneta) throw new ErrorSalidaSinTicket('La camioneta no existe', 404);
    }

    // 11-dic-2026 · Al aplicar, se revisa el stock bajo bloqueo en el mismo orden para todas las salidas.
    const opciones = transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
    const filas = [];
    for (const id of [...porArticulo.keys()].sort((a, b) => a - b)) {
        const articulo = await Articulo.findByPk(id, opciones);
        if (!articulo) throw new ErrorSalidaSinTicket(`Artículo ${id} no encontrado`, 404);
        if (!articulo.activo) throw new ErrorSalidaSinTicket(`El artículo ${articulo.nombre} está inactivo`);
        const centesimas = porArticulo.get(id);
        const disponible = Math.round(Number(articulo.stock_actual) * 100);
        if (!Number.isFinite(disponible) || disponible < centesimas) {
            throw new ErrorSalidaSinTicket(`Stock insuficiente de ${articulo.nombre}. Disponible: ${articulo.stock_actual} ${articulo.unidad}`);
        }
        filas.push({ articulo, cantidad: centesimas / 100, nuevoStock: (disponible - centesimas) / 100 });
    }

    return {
        payload: {
            origen: ORIGEN_SALIDA_SIN_TICKET,
            modo,
            ...destino,
            articulos: filas.map(({ articulo, cantidad }) => ({ articulo_id: articulo.id, cantidad })),
            observaciones: observaciones?.trim() || null
        },
        nombreDestino: nombreDestinoSalida(destino, camioneta?.nombre),
        filas,
        totalPiezas
    };
}

// 11-dic-2026 · Dirección usa la misma escritura al registrar y al aprobar una solicitud.
export async function aplicarSalidaSinTicket(datos, usuario_id, supervisor_id, transaction) {
    const { payload, filas, nombreDestino, totalPiezas } = await prepararSalida(datos, transaction);
    const { destino_tipo, camioneta_id, destino_area, observaciones } = payload;
    const movimiento = await Movimiento.create({
        ticket_id: `ST-${randomUUID()}`,
        tipo: 'retiro',
        fecha_hora: new Date(),
        usuario_id,
        supervisor_id,
        estado: 'completado',
        destino_tipo,
        camioneta_id,
        destino_area,
        observaciones: observaciones || `Salida sin ticket · ${nombreDestino}`,
        total_piezas: totalPiezas
    }, { transaction });

    for (const { articulo, cantidad, nuevoStock } of filas) {
        await DetalleMovimiento.create({
            movimiento_id: movimiento.id,
            articulo_id: articulo.id,
            cantidad,
            costo_unitario: articulo.costo_unitario,
            observaciones
        }, { transaction });
        await articulo.update({ stock_actual: nuevoStock }, { transaction });
    }
    return { movimiento_id: movimiento.id };
}

// 11-dic-2026 · Almacén deja una sola solicitud y avisa a Dirección aunque el ajuste directo esté activo.
async function pedirAutorizacion(datos, usuario) {
    const { payload, filas, nombreDestino } = await prepararSalida(datos);
    const solicitud = await SolicitudCambio.create({
        tipo: 'salida_stock',
        articulo_id: null,
        solicitante_id: usuario.id,
        estado: 'pendiente',
        payload,
        snapshot: {
            destino: nombreDestino,
            articulos: filas.map(({ articulo }) => ({
                articulo_id: articulo.id,
                nombre: articulo.nombre,
                stock_actual: articulo.stock_actual,
                unidad: articulo.unidad
            }))
        },
        observaciones: payload.observaciones
    });

    try {
        const admins = await Usuario.findAll({ where: { rol: ['administrador'], activo: true }, attributes: ['id'] });
        const id = idAutorizadorSalidas();
        if (id && id !== usuario.id) {
            const adicional = await Usuario.findOne({ where: { id, rol: 'almacen', activo: true }, attributes: ['id'] });
            if (adicional) admins.push(adicional);
        }
        for (const admin of admins) {
            await Notificacion.create({
                usuario_id: admin.id,
                tipo: 'solicitud_creada',
                titulo: 'Nueva solicitud de cambio',
                mensaje: `${usuario.nombre} solicitó: salida sin ticket`,
                url: '/solicitudes-cambio',
                datos_adicionales: { solicitud_id: solicitud.id, tipo: solicitud.tipo }
            }).catch(() => {});
        }
    } catch (error) {
        console.error('Error notificando admins (no crítico):', error.message);
    }
    return { solicitud };
}

// 11-dic-2026 · Solo el registro de Dirección abre una transacción para descontar aquí.
export async function registrarSalidaSinTicket(datos, usuario) {
    const decision = decidirSalida(usuario);
    if (decision === 'prohibido') {
        throw new ErrorSalidaSinTicket('Solo Dirección y Almacén pueden registrar esta salida', 403);
    }
    if (decision === 'pedir_autorizacion') {
        return { aplicada: false, data: await pedirAutorizacion(datos, usuario) };
    }
    const data = await sequelize.transaction((transaction) => aplicarSalidaSinTicket(datos, usuario.id, usuario.id, transaction));
    return { aplicada: true, data };
}
