import express from 'express';
import {
  obtenerConfiguracion,
  actualizarAjusteDirecto,
  actualizarEdicionAlmacen
} from '../controllers/configuracion.controller.js';
import { verificarToken, esAdministrador } from '../middleware/auth.middleware.js';

// 11-dic-2026 · La oficina puede revisar propuestas y evidencia con su acceso de administración habitual.
import { listarCorreccionesTaller } from '../services/correccionesTaller.service.js';
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';

const router = express.Router();

// Leer configuración — cualquier usuario autenticado
router.get('/', verificarToken, obtenerConfiguracion);

// 11-dic-2026 · Dar una consulta paginada de lo que quedó para revisión.
router.get('/correcciones-taller', (req, res, next) => respetarEdicionesManuales() ? next() : next('route'),
  verificarToken, esAdministrador, async (req, res) => {
    const { tipo, despues = '0', pendientes } = req.query;
    if ((tipo && !['etapa', 'cantidad', 'costo', 'campana', 'factura'].includes(tipo)) || !/^\d{1,10}$/.test(despues)
      || Number(despues) > 2147483647 || (pendientes !== undefined && (pendientes !== '1' || tipo))) {
      return res.status(400).json({ success: false, message: 'Revisa el tipo y la página de la consulta.' });
    }
    // 11-dic-2026 · El tablero pide solo las propuestas que se pueden revisar en Producción o Campaña.
    const data = await listarCorreccionesTaller({ tipo, despues: Number(despues), pendientes: pendientes === '1' });
    return res.json({ success: true, data });
  });

// Activar/desactivar ajuste directo de almacén — solo administrador
router.put('/ajuste-directo', verificarToken, esAdministrador, actualizarAjusteDirecto);

// Activar/desactivar edición completa de artículos para almacén — solo administrador
router.put('/edicion-almacen', verificarToken, esAdministrador, actualizarEdicionAlmacen);

export default router;
