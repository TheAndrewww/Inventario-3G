// 11-dic-2026 · R2-17: la salida con lista solo existe cuando el Taller enciende la bandera.
import express from 'express';
import { verificarToken } from '../middleware/auth.middleware.js';
// 12-dic-2026 · Una salida de Membranas usa el retiro directo también al llegar por esta ruta.
import { crearMovimientoRapido } from '../controllers/movimientos.controller.js';
import { clasificarMembranas, decidirSalida, MENSAJE_SALIDA_MEZCLADA, salidaSinTicketActiva } from '../utils/salidaSinTicket.js';
import { ErrorSalidaSinTicket, registrarSalidaSinTicket } from '../services/salidaSinTicket.service.js';

const router = express.Router();
router.use((_req, res, next) =>
    salidaSinTicketActiva() ? next() : res.status(404).json({ success: false, message: 'No existe' }));

router.get('/estado', verificarToken, (req, res) =>
    res.json({ activo: true, puedeAutorizar: decidirSalida(req.usuario) === 'aplicar' }));

router.post('/', verificarToken, async (req, res) => {
    try {
        // 12-dic-2026 · Los roles autorizados sacan Membranas a un destino sin crear una solicitud.
        if (decidirSalida(req.usuario) !== 'prohibido') {
            const { hayMembranas, soloMembranas } = await clasificarMembranas(req.body?.articulos);
            if (hayMembranas && !soloMembranas) {
                return res.status(409).json({ success: false, message: MENSAJE_SALIDA_MEZCLADA });
            }
            if (soloMembranas) {
                req.body.operacion = 'salida';
                res.locals.salidaMembranas = true;
                return await crearMovimientoRapido(req, res);
            }
        }
        const { aplicada, data } = await registrarSalidaSinTicket(req.body || {}, req.usuario);
        return res.status(201).json({
            success: true,
            aplicada,
            message: aplicada ? 'Salida registrada' : 'Enviada a Dirección para autorizar',
            data
        });
    } catch (error) {
        if (error instanceof ErrorSalidaSinTicket) {
            return res.status(error.estado).json({ success: false, message: error.message });
        }
        console.error('Error al registrar salida sin ticket:', error);
        return res.status(500).json({ success: false, message: 'No se pudo registrar la salida' });
    }
});

export default router;
