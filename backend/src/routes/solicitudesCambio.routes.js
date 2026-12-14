import express from 'express';
import {
  crearSolicitud,
  listarSolicitudes,
  contarPendientes,
  aprobarSolicitud,
  rechazarSolicitud
} from '../controllers/solicitudesCambio.controller.js';
import { verificarToken, verificarRol } from '../middleware/auth.middleware.js';

import { esAutorizadorSalidas } from '../utils/salidaSinTicket.js';

const router = express.Router();
const resolverHabitual = verificarRol('administrador', 'compras');
// La solicitud concreta se comprueba en el controlador antes de hacer cambios.
const verificarAutorizador = (req, res, next) =>
  esAutorizadorSalidas(req.usuario) ? next() : resolverHabitual(req, res, next);

// Crear solicitud — almacen, encargado o admin
router.post(
  '/',
  verificarToken,
  verificarRol('almacen', 'encargado', 'administrador'),
  crearSolicitud
);

// Listar — admin ve todas, compras las de reactivación, Almacén las suyas y las que pueda resolver
router.get(
  '/',
  verificarToken,
  verificarRol('almacen', 'encargado', 'administrador', 'compras'),
  listarSolicitudes
);

// Contador para badge
router.get(
  '/contador',
  verificarToken,
  verificarRol('almacen', 'encargado', 'administrador', 'compras'),
  contarPendientes
);

// Aprobar
router.patch(
  '/:id/aprobar',
  verificarToken,
  verificarAutorizador,
  aprobarSolicitud
);

// Rechazar
router.patch(
  '/:id/rechazar',
  verificarToken,
  verificarAutorizador,
  rechazarSolicitud
);

export default router;
