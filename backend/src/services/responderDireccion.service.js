/**
 * «Sí» / «No» de Dirección desde su panel del Inicio (18-dic-2026, el dueño: «si no lo apruebo quiero que sea rápido el
 * cierre, 2 botones»). Usa los MISMOS controladores que los botones de Planta: los mismos avisos y los mismos candados.
 *
 * `visto` es el renglón que leyó (proveedor e importe). Si ya no dice lo mismo, no se aplica: nadie aprueba otro importe.
 */
import { Op } from 'sequelize';
import { OrdenCompra } from '../models/index.js';
import { aprobarOrden, rechazarOrden } from '../controllers/ordenesCompra.controller.js';
import { aprobarSolicitud, rechazarSolicitud } from '../controllers/solicitudesCambio.controller.js';
import { pendientesPlanta } from '../routes/sistemas/index.js';

export const MOTIVO_NO = 'No la autorizó Dirección (desde su panel).';
const CAMBIO = { status: 409, error: 'Ese pendiente ya se resolvió o cambió. Actualiza la lista.' };

const buscarOrden = async (clave) => {
    const o = await OrdenCompra.findOne({
        where: { estado: 'pendiente_aprobacion', ticket_id: { [Op.iLike]: `oc-${clave.replace(/[\\%_]/g, '\\$&')}` } }, attributes: ['id']
    });
    return o?.id ?? null;
};

/** Corre un controlador de Express y devuelve lo que contestó. */
const correr = (fn, req) => new Promise((listo, falla) => {
    let status = 200;
    const res = { status(c) { status = c; return res; }, json(cuerpo) { listo({ status, cuerpo }); return res; } };
    Promise.resolve(fn(req, res)).catch(falla);
});

export async function responderDesdeDireccion({ id, respuesta, visto, usuario }, servicios = {}) {
    const s = { pendientes: pendientesPlanta, buscarOrden, aprobarOrden, rechazarOrden, aprobarSolicitud, rechazarSolicitud, ...servicios };
    const { pendientes } = await s.pendientes({ puesto: 'dir' });
    const p = pendientes.find((x) => x.id === id);
    if (!p?.responder?.[respuesta] || p.detalle.trim().slice(0, 300) !== visto) return CAMBIO;
    const si = respuesta === 'si';
    const orden = /^planta-oc-(.+)$/.exec(id);
    const cambio = /^planta-cambio-(\d+)$/.exec(id);
    const numero = orden ? await s.buscarOrden(orden[1]) : cambio?.[1];
    if (!numero) return CAMBIO;
    const fn = orden ? (si ? s.aprobarOrden : s.rechazarOrden) : (si ? s.aprobarSolicitud : s.rechazarSolicitud);
    const { status, cuerpo } = await correr(fn, { params: { id: String(numero) }, body: si ? {} : { motivo: MOTIVO_NO }, query: {}, usuario });
    if (status >= 400 || cuerpo?.success !== true) return { status: status >= 400 ? status : 502, error: cuerpo?.message || 'Planta no pudo aplicar la respuesta.' };
    return { ok: true, mensaje: cuerpo.message };
}
