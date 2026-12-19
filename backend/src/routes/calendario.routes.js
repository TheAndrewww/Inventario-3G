import express from 'express';
import {
  obtenerCalendarioMes,
  obtenerProyectosDelDia,
  obtenerDistribucionEquiposMes,
  obtenerCalendarioActual,
  obtenerCarpetaVentasProyecto,
  obtenerArchivoCarpetaVentas
} from '../controllers/calendario.controller.js';
import { verificarToken, verificarRol } from '../middleware/auth.middleware.js';
import { soloConSoloVer, responderSoloVer } from '../utils/calendarioSoloVer.js';

const router = express.Router();

/**
 * GET /api/calendario/solo-ver
 * Junta con Isa del 5-dic, n.º 3 (TALLER_CALENDARIO_SOLO_VER, apagada): la pantalla dice que este calendario es solo para
 * ver y a administración le da la liga a la agenda de Operación. Apagada: 404 para todos, antes de pedir sesión.
 */
router.get('/solo-ver', soloConSoloVer(), verificarToken, responderSoloVer);

// ============================================
// RUTAS PÚBLICAS (sin autenticación)
// ============================================

/**
 * GET /api/calendario/publico/actual
 * Obtener calendario del mes actual (público)
 * Acceso: Público (sin autenticación)
 */
router.get('/publico/actual', obtenerCalendarioActual);

/**
 * GET /api/calendario/publico/mes/:mes
 * Obtener calendario completo de un mes específico (público)
 * Acceso: Público (sin autenticación)
 *
 * Ejemplo: /api/calendario/publico/mes/NOVIEMBRE
 */
router.get('/publico/mes/:mes', obtenerCalendarioMes);

/**
 * GET /api/calendario/publico/mes/:mes/equipos
 * Obtener distribución de equipos del mes (público)
 * Acceso: Público (sin autenticación)
 *
 * Ejemplo: /api/calendario/publico/mes/NOVIEMBRE/equipos
 */
router.get('/publico/mes/:mes/equipos', obtenerDistribucionEquiposMes);

// ============================================
// RUTAS PRIVADAS (requieren autenticación)
// ============================================

/**
 * Middleware: Todas las rutas debajo requieren autenticación
 */
router.use(verificarToken);

/**
 * GET /api/calendario/actual
 * Obtener calendario del mes actual
 * Acceso: con sesión; cada puesto recibe lo suyo (utils/calendarioPorPuesto.js)
 */
router.get('/actual', obtenerCalendarioActual);

/**
 * GET /api/calendario/mes/:mes
 * Obtener calendario completo de un mes específico
 * Acceso: con sesión; cada puesto recibe lo suyo (utils/calendarioPorPuesto.js)
 *
 * Ejemplo: /api/calendario/mes/NOVIEMBRE
 */
router.get('/mes/:mes', obtenerCalendarioMes);

/**
 * GET /api/calendario/mes/:mes/dia/:dia
 * Obtener proyectos de un día específico
 * Acceso: con sesión; cada puesto recibe lo suyo (utils/calendarioPorPuesto.js)
 *
 * Ejemplo: /api/calendario/mes/NOVIEMBRE/dia/15
 */
router.get('/mes/:mes/dia/:dia', obtenerProyectosDelDia);

/**
 * GET /api/calendario/mes/:mes/equipos
 * Obtener distribución de equipos del mes
 * Acceso: con sesión; cada puesto recibe lo suyo (utils/calendarioPorPuesto.js)
 *
 * Ejemplo: /api/calendario/mes/NOVIEMBRE/equipos
 */
router.get('/mes/:mes/equipos', obtenerDistribucionEquiposMes);

/**
 * GET /api/calendario/proyecto/ventas?nombre=...&mes=...
 * Información de la carpeta de VENTAS del proyecto (archivos + datos), sin el
 * pedido, los documentos con importes ni los formatos de cierre.
 * Acceso: los mismos roles que ven el calendario.
 *
 * Ejemplo: /api/calendario/proyecto/ventas?nombre=ARQ.%20CLIENTE%20O&mes=AGOSTO
 */
router.get(
  '/proyecto/ventas',
  verificarRol('administrador', 'almacen', 'encargado', 'diseñador', 'ventas'),
  obtenerCarpetaVentasProyecto
);

/**
 * GET /api/calendario/proyecto/ventas/archivo/:archivoId
 * Ver un archivo de la carpeta de ventas (proxy: almacén no tiene acceso
 * directo a Drive). Solo visualización, no se sirve como descarga.
 * Acceso: los mismos roles que ven el calendario.
 */
router.get(
  '/proyecto/ventas/archivo/:archivoId',
  verificarRol('administrador', 'almacen', 'encargado', 'diseñador', 'ventas'),
  obtenerArchivoCarpetaVentas
);

export default router;
