// 12-dic-2026 · El Inicio decide órdenes con un administrador de Planta y guarda la respuesta por 24 horas.
import { createHash } from 'node:crypto';
import { Op, col, fn, where } from 'sequelize';
import { sequelize } from '../../config/database.js';
import Idempotencia from '../../models/Idempotencia.js';
import { OrdenCompra, Usuario } from '../../models/index.js';
import { aprobarOrdenCompra, rechazarOrdenCompra } from '../../services/decisionOrdenCompra.service.js';

// 12-dic-2026 · La liga y la decisión comparten el identificador que ya anuncia /pendientes.
export const RUTA_DECIDIR_INICIO = '/api/inicio3g/v1/decidir';
export const inicioDecideEncendido = (env = process.env) => String(env.TALLER_INICIO_DECIDE ?? '').trim() === '1';
export const idPendienteOrden = (orden) => `planta-oc-${String(orden.ticket_id || orden.id).toLowerCase().replace(/^oc-/, '')}`;
const patronId = /^planta-oc-([a-z0-9-]{1,50})$/;
const patronClave = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const DIA_MS = 24 * 60 * 60 * 1000;
const SIN_PERMISO = 'Entra una vez a Planta con tu cuenta 3G (o pide que te den Dirección en Planta)';

// 12-dic-2026 · El lector de JSON corre antes de las puertas; esta ruta devuelve 400 si el texto está mal formado.
export const jsonInvalidoDecidirInicio = (error, req, res, next) => {
    if (error.type === 'entity.parse.failed' && req.method === 'POST' && req.path.toLowerCase().replace(/\/$/, '') === RUTA_DECIDIR_INICIO) {
        return res.status(400).json({ error: 'Envía la decisión como JSON válido.' });
    }
    return next(error);
};

// 12-dic-2026 · Solo vale la última entrada con Cuentas 3G, aunque un usuario anterior aún tenga permiso.
const usuarioDeInicio = async (persona) => {
    if (!/^p_[a-zA-Z0-9_-]{1,62}$/.test(persona)) return null;
    const { modoCuentas3g } = await import('../../services/cuentas3g.service.js');
    if (modoCuentas3g() === 'apagado') return null;
    const { Cuentas3gEntrada } = await import('../../models/Cuentas3g.js');
    try {
        const entrada = await Cuentas3gEntrada.findOne({
            where: { via: 'cuentas3g', c3g_sub: persona },
            order: [['created_at', 'DESC'], ['id', 'DESC']],
            attributes: ['usuario_id']
        });
        if (!entrada) return null;
        const usuario = await Usuario.findByPk(entrada.usuario_id, { attributes: ['id', 'nombre', 'activo', 'rol'] });
        return usuario?.activo && usuario.rol === 'administrador' ? usuario : null;
    } catch (e) {
        if (e.original?.code === '42P01') return null;
        throw e;
    }
};

// 12-dic-2026 · Busca el folio sin distinguir mayúsculas y admite el id numérico si falta el folio.
const buscarOrden = async (id, transaction) => {
    const resto = patronId.exec(id)?.[1];
    if (!resto) return null;
    const folios = resto.startsWith('oc-') ? [`oc-${resto}`] : [`oc-${resto}`, resto];
    const porFolio = where(fn('lower', col('ticket_id')), { [Op.in]: folios });
    const porId = /^[1-9]\d{0,9}$/.test(resto) && Number(resto) <= 2147483647 ? { ticket_id: '', id: Number(resto) } : null;
    const ordenes = await OrdenCompra.findAll({
        where: { [Op.or]: porId ? [porFolio, porId] : [porFolio] }, attributes: ['id', 'ticket_id'], limit: 2, transaction
    });
    return ordenes.length === 1 && idPendienteOrden(ordenes[0]) === id ? ordenes[0] : null;
};

// 12-dic-2026 · El Inicio recibe el estado de la orden, sin el detalle interno que devuelve el botón de Planta.
const resolverDecision = async ({ id, decision, motivo, usuario, transaction }) => {
    const orden = await buscarOrden(id, transaction);
    if (!orden) return { codigo: 404, cuerpo: { error: 'Orden no encontrada' } };

    const datos = { id: orden.id, usuario, origen: 'inicio', transaction };
    const resultado = decision === 'aprobar' ? await aprobarOrdenCompra(datos) : await rechazarOrdenCompra({ ...datos, motivo });
    const mensaje = resultado.cuerpo.message;
    if (resultado.estado) return { codigo: 409, cuerpo: { error: mensaje, estado: resultado.estado } };
    if (resultado.codigo !== 200) return { codigo: resultado.codigo, cuerpo: { error: mensaje } };

    const { estado, ticket_id: folio } = resultado.cuerpo.data.orden;
    return { codigo: 200, cuerpo: { ok: true, id, decision, estado, folio, mensaje }, avisar: resultado.avisar };
};

// 12-dic-2026 · Guarda la decisión y su respuesta juntas. La clave única espera si ya se está atendiendo.
const decidirUnaVez = async ({ clave, persona, usuario, id, decision, motivo }) => sequelize.transaction(async (transaction) => {
    const ahora = Date.now();
    const vence = new Date(ahora + DIA_MS);
    const huella = createHash('sha256').update(JSON.stringify({ persona, id, decision, motivo })).digest('hex');
    const [registro, nuevo] = await Idempotencia.findOrCreate({
        where: { origen: 'inicio', clave, ruta: `POST ${RUTA_DECIDIR_INICIO}` },
        defaults: { huella_cuerpo: huella, vence },
        transaction,
        lock: transaction.LOCK.UPDATE
    });
    if (!nuevo && new Date(registro.vence).getTime() > ahora) {
        if (registro.huella_cuerpo !== huella) {
            return { codigo: 409, cuerpo: { error: 'Esa Idempotency-Key ya se usó con otro contenido.' } };
        }
        return { codigo: registro.estado_http, cuerpo: registro.respuesta, repetida: true };
    }

    const resultado = await resolverDecision({ id, decision, motivo, usuario, transaction });
    await registro.update({ huella_cuerpo: huella, vence, estado_http: resultado.codigo, respuesta: resultado.cuerpo }, { transaction });
    return resultado;
});

// 12-dic-2026 · Valida antes de escribir y deja en la bitácora solo el identificador y la decisión válidos.
export const recibirDecisionInicio = (limpiarIdempotencia) => async (req, res) => {
    if (req.puerta.origen !== 'inicio') return res.status(403).json({ error: 'Solo el Inicio 3G puede usar esta puerta.' });
    const clave = String(req.get('Idempotency-Key') || '').trim().toLowerCase();
    if (!patronClave.test(clave)) return res.status(400).json({ error: 'La cabecera Idempotency-Key es obligatoria y debe ser un UUID.' });

    const { id, decision, motivo: texto } = req.body || {};
    if (!req.is('application/json') || typeof id !== 'string' || !id.trim() || id.length > 60 || !['aprobar', 'devolver'].includes(decision)) {
        return res.status(400).json({ error: 'Indica el id de la orden y si quieres aprobar o devolver.' });
    }
    res.locals.decisionInicio = { id: patronId.test(id) ? id : null, decision };
    const motivo = typeof texto === 'string' ? texto.trim() : '';
    if ((texto !== undefined && typeof texto !== 'string') || motivo.length > 500 || (decision === 'devolver' && motivo.length < 3)) {
        return res.status(400).json({ error: 'El motivo para devolver debe tener de 3 a 500 caracteres.' });
    }

    try {
        const persona = String(req.get('X-3G-Persona') || '').trim();
        const usuario = await usuarioDeInicio(persona);
        if (!usuario) return res.status(403).json({ error: SIN_PERMISO });
        await limpiarIdempotencia(new Date());
        const { codigo, cuerpo, avisar, repetida } = await decidirUnaVez({ clave, persona, usuario, id, decision, motivo });
        if (avisar) await avisar();
        if (repetida) res.set('Idempotent-Replayed', 'true');
        return res.status(codigo).json(cuerpo);
    } catch {
        return res.status(500).json({ error: 'Planta no pudo guardar la decisión. Intenta de nuevo.' });
    }
};
