import express from 'express';
import {
    getAllData,
    updateCell,
    getTotals,
    deleteCell
} from '../controllers/campanaControlController.js';
import { campanaSoloConsulta, MENSAJE_CAMPANA } from '../config/campanaConsulta.js';
import { verificarToken, verificarRol } from '../middleware/auth.middleware.js';

const router = express.Router();

// Aplicar autenticación a todas las rutas
router.use(verificarToken);

// GET /api/campana-control - Obtener todos los datos (lectura abierta a compras también)
router.get('/', getAllData);

// 20-dic-2026 · Mudada al panel de Dirección: aquí solo se lee.
const siSeEscribe = (req, res, next) => campanaSoloConsulta() ? res.status(409).json({ success: false, message: MENSAJE_CAMPANA }) : next();

// GET /api/campana-control/totals - Obtener totales
router.get('/totals', getTotals);

// PUT /api/campana-control/:quarter/:area/:week - Actualizar celda (compras NO puede escribir)
router.put('/:quarter/:area/:week', verificarRol('administrador', 'diseñador', 'encargado'), siSeEscribe, updateCell);

// DELETE /api/campana-control/:quarter/:area/:week - Eliminar celda (compras NO puede borrar)
router.delete('/:quarter/:area/:week', verificarRol('administrador', 'diseñador', 'encargado'), siSeEscribe, deleteCell);

export default router;
