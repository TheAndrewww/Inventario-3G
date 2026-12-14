// 11-dic-2026 · R2-17: Dirección decide si la salida se registra o queda por autorizar.
// 12-dic-2026 · El almacén del artículo se comprueba en el inventario.
import { Articulo, Ubicacion } from '../models/index.js';

export const BANDERA_SALIDA_SIN_TICKET = 'TALLER_SALIDA_SIN_TICKET';
export const ORIGEN_SALIDA_SIN_TICKET = 'salida_sin_ticket';

const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);
export const salidaSinTicketActiva = (env = process.env) =>
    SI.has(String(env[BANDERA_SALIDA_SIN_TICKET] ?? '').trim().toLowerCase());

export function decidirSalida({ rol }) {
    if (rol === 'administrador') return 'aplicar';
    if (rol === 'almacen') return 'pedir_autorizacion';
    return 'prohibido';
}

// 11-dic-2026 · Distingue las solicitudes con lista de las salidas de un solo artículo.
export const esSolicitudSalidaSinTicket = (solicitud) =>
    solicitud?.tipo === 'salida_stock' && solicitud.articulo_id == null
    && solicitud.payload?.origen === ORIGEN_SALIDA_SIN_TICKET;

// Una sola cuenta activa puede resolver listas de otras personas. Sigue pidiendo sus propias salidas.
export function idAutorizadorSalidas(env = process.env) {
    const id = String(env.TALLER_SALIDA_AUTORIZADOR_ID ?? '').trim();
    return salidaSinTicketActiva(env) && /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2147483647 ? Number(id) : null;
}

export const esAutorizadorSalidas = (usuario) =>
    usuario?.rol === 'almacen' && usuario.activo === true && Number.isInteger(usuario.id)
    && usuario.id === idAutorizadorSalidas();

export const puedeResolverSalida = (usuario, s) =>
    esAutorizadorSalidas(usuario) && esSolicitudSalidaSinTicket(s) && s.estado === 'pendiente'
    && Number.isInteger(s.solicitante_id) && s.solicitante_id > 0 && s.solicitante_id !== usuario.id
    && Array.isArray(s.snapshot?.articulos) && s.snapshot.articulos.length > 0;

// 12-dic-2026 · La indicación es la misma para todas las salidas con una lista mezclada.
export const MENSAJE_SALIDA_MEZCLADA = 'Registra las membranas en una salida separada de los demás artículos';
export const MENSAJE_SALIDA_CERRADA = 'Las salidas sin ticket ahora pasan por “Salida sin ticket” y las autoriza Dirección';

// 12-dic-2026 · Rollos de membrana usa el almacén escrito en la ubicación.
export async function clasificarMembranas(articulos, transaction) {
    if (!Array.isArray(articulos) || !articulos.length) return { hayMembranas: false, soloMembranas: false };
    const ids = new Set(articulos.map((fila) => {
        const id = fila?.articulo_id;
        if (!['string', 'number'].includes(typeof id)) return null;
        const numero = Number(id);
        return Number.isInteger(numero) && numero > 0 && numero <= 2_147_483_647 ? numero : null;
    }));
    const validos = [...ids].filter((id) => id !== null);
    if (!validos.length) return { hayMembranas: false, soloMembranas: false };

    const encontrados = await Articulo.findAll({
        where: { id: validos },
        attributes: ['id'],
        include: [{ model: Ubicacion, as: 'ubicacion', attributes: ['almacen'] }],
        // 12-dic-2026 · El artículo no puede cambiar de ubicación entre la revisión y el retiro.
        ...(transaction && { transaction, lock: { level: transaction.LOCK.UPDATE, of: Articulo }, order: [['id', 'ASC']] })
    });
    const membranas = encontrados.filter(({ ubicacion }) => ubicacion?.almacen === 'Membranas');
    return { hayMembranas: membranas.length > 0, soloMembranas: membranas.length === ids.size };
}

// 12-dic-2026 · Se conserva el 409 antes de abrir una transacción si no hay lista que revisar.
export function cerrarSalidaRapida(req, res, next) {
    if (salidaSinTicketActiva() && req.body?.operacion === 'salida' && req.usuario.rol !== 'administrador'
        && (!Array.isArray(req.body.articulos) || !req.body.articulos.length)) {
        return res.status(409).json({ success: false, message: MENSAJE_SALIDA_CERRADA });
    }
    return next();
}

export function cerrarDescuentoAlmacen(req, res, next) {
    if (salidaSinTicketActiva() && req.usuario.rol !== 'administrador') {
        return res.status(403).json({ success: false, message: 'Solo Dirección puede descontar desde esta pantalla' });
    }
    return next();
}

// 11-dic-2026 · Los pendientes conservan el nombre del destino que se eligió al pedirlos.
const AREAS = new Map([['manufactura', 'Manufactura'], ['herreria', 'Herrería'], ['pintura', 'Pintura']]);
export function nombreDestinoSalida({ destino_tipo, camioneta_id, destino_area }, nombreCamioneta) {
    if (destino_tipo === 'camioneta') return nombreCamioneta || `Camioneta ${camioneta_id}`;
    if (destino_tipo === 'area') return AREAS.get(destino_area) || destino_area;
    return 'Sin destino';
}
