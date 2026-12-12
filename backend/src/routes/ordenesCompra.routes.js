import express from 'express';
// 11-dic-2026 · La ruta nueva existe solo cuando Compras puede guardar el ajuste.
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';
import {
  crearOrdenCompra,
  listarOrdenesCompra,
  obtenerOrdenCompra,
  listarSolicitudesCompra,
  guardarCantidadSolicitud,
  enviarOrdenCompra,
  actualizarEstadoOrden,
  actualizarOrdenCompra,
  crearOrdenDesdeSolicitudes,
  obtenerEstadisticas,
  obtenerHistorialTrazabilidad,
  anularOrdenCompra,
  cancelarSolicitudCompra,
  crearSolicitudCompraManual,
  recibirMercancia,
  obtenerHistorialRecepciones,
  obtenerProgresoRecepcion,
  completarOrdenManualmente,
  generarSolicitudesStockBajo,
  aprobarOrden,
  rechazarOrden,
  aprobarPorEmail,
  confirmarAprobacionPorEmail,
  mostrarFormularioRechazo,
  rechazarPorEmail,
  eliminarOrden,
  reabrirOrden,
  obtenerArticulosPendientesPorProveedor
} from '../controllers/ordenesCompra.controller.js';
import {
  analizarFactura,
  aprenderCruceFactura,
  cerrarConteo,
  listarConteosAbiertos
} from '../controllers/recepcionFactura.controller.js';
import { verificarToken, verificarRol } from '../middleware/auth.middleware.js';
import { testEmail } from '../services/email.service.js';
import multer from 'multer';

const router = express.Router();

// Fotos de factura: se procesan en memoria y no se guardan en disco
const uploadFactura = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 }, // 12MB: fotos de celular sin comprimir
  fileFilter: (req, file, cb) => {
    const permitidos = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic'];
    if (permitidos.includes(file.mimetype)) cb(null, true);
    else cb(new Error('La factura debe ser una foto (JPG, PNG, WEBP)'), false);
  }
});

// Rutas públicas para aprobar/rechazar por email (usan token propio en query string/body)
// A9 · PLA-06: aprobar es de dos pasos, como rechazar: el GET muestra el resumen y el botón; el POST aprueba.
router.get('/ordenes-compra/aprobar-email', aprobarPorEmail);
router.post('/ordenes-compra/aprobar-email', confirmarAprobacionPorEmail);
router.get('/ordenes-compra/rechazar-email', mostrarFormularioRechazo);
router.post('/ordenes-compra/rechazar-email', rechazarPorEmail);

// Prueba del correo de órdenes (A16 · PLA-01): solo administración.
// GET solo dice si el correo está configurado (sí/no); POST manda el correo de prueba a Dirección.
router.get('/ordenes-compra/test-email', verificarToken, verificarRol('administrador'), testEmail);
router.post('/ordenes-compra/test-email', verificarToken, verificarRol('administrador'), testEmail);

// Todas las rutas a partir de aquí requieren autenticación
router.use(verificarToken);

// Rutas de órdenes de compra
router.get('/ordenes-compra/estadisticas', obtenerEstadisticas);
router.get('/ordenes-compra/articulos-pendientes/:proveedor_id', obtenerArticulosPendientesPorProveedor);
router.post('/ordenes-compra', crearOrdenCompra);
router.post('/ordenes-compra/desde-solicitudes', crearOrdenDesdeSolicitudes);
router.get('/ordenes-compra', listarOrdenesCompra);
router.get('/ordenes-compra/:id', obtenerOrdenCompra);
router.get('/ordenes-compra/:id/historial', obtenerHistorialTrazabilidad);
// C4 · PLA-16: la historia de la orden según Julia (franja «Pago y pedido (Julia)» del detalle, con Diseño 3G).
// Solo lectura; sin importes. Mismo acceso que el detalle.
router.get('/ordenes-compra/:id/seguimiento', async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Orden no válida' });
    const { seguimientoDeOrden } = await import('./sistemas/ordenes.js');
    res.json({ success: true, data: { orden_id: id, ...(await seguimientoDeOrden(id)) } });
  } catch (error) {
    console.error('Error al leer la historia de la orden:', error.message);
    res.status(500).json({ success: false, message: 'No se pudo leer la historia de la orden' });
  }
});
router.put(
  '/ordenes-compra/:id',
  verificarRol('compras', 'almacen', 'administrador'),
  actualizarOrdenCompra
);
router.put('/ordenes-compra/:id/enviar', enviarOrdenCompra);
router.put('/ordenes-compra/:id/estado', actualizarEstadoOrden);
router.put(
  '/ordenes-compra/:id/anular',
  verificarRol('compras', 'almacen', 'administrador'),
  anularOrdenCompra
);
router.put(
  '/ordenes-compra/:id/aprobar',
  verificarRol('administrador'),
  aprobarOrden
);
router.put(
  '/ordenes-compra/:id/rechazar',
  verificarRol('administrador'),
  rechazarOrden
);
router.put(
  '/ordenes-compra/:id/reabrir',
  verificarRol('compras', 'administrador'),
  reabrirOrden
);
router.delete(
  '/ordenes-compra/:id',
  verificarRol('compras', 'almacen', 'administrador'),
  eliminarOrden
);

// Rutas de recepción de mercancía
router.post(
  '/ordenes-compra/:id/recibir',
  verificarRol('compras', 'almacen', 'administrador'),
  recibirMercancia
);

// Recepción a partir de la foto de la factura del proveedor
router.post(
  '/ordenes-compra/:id/analizar-factura',
  verificarRol('compras', 'almacen', 'administrador'),
  uploadFactura.array('facturas', 5),
  analizarFactura
);
router.post(
  '/ordenes-compra/:id/aprender-cruce',
  verificarRol('compras', 'almacen', 'administrador'),
  aprenderCruceFactura
);

// Ventana de conteo (reclamo) de 7 días
router.get('/ordenes-compra-conteos-abiertos', listarConteosAbiertos);
router.post(
  '/ordenes-compra/:id/conteo',
  verificarRol('compras', 'almacen', 'administrador'),
  cerrarConteo
);
router.get('/ordenes-compra/:id/recepciones', obtenerHistorialRecepciones);
router.get('/ordenes-compra/:id/progreso', obtenerProgresoRecepcion);
router.put(
  '/ordenes-compra/:id/completar',
  verificarRol('compras', 'almacen', 'administrador'),
  completarOrdenManualmente
);

// Rutas de solicitudes de compra
router.get('/solicitudes-compra', listarSolicitudesCompra);
// 11-dic-2026 · Guardar la cantidad desde la misma pantalla que arma la orden.
router.patch(
  '/solicitudes-compra/:id/cantidad',
  (req, res, next) => respetarEdicionesManuales() ? next() : next('route'),
  verificarRol('compras', 'almacen', 'administrador', 'diseñador'),
  guardarCantidadSolicitud
);
router.post(
  '/solicitudes-compra',
  verificarRol('compras', 'almacen', 'administrador', 'diseñador'),
  crearSolicitudCompraManual
);
router.put(
  '/solicitudes-compra/:id/cancelar',
  verificarRol('compras', 'almacen', 'administrador', 'diseñador'),
  cancelarSolicitudCompra
);
router.post(
  '/solicitudes-compra/generar-stock-bajo',
  verificarRol('compras', 'almacen', 'administrador'),
  generarSolicitudesStockBajo
);

export default router;
