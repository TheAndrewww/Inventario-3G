import express from 'express';
import {
    obtenerTipos,
    obtenerTipoPorId,
    crearTipo,
    obtenerUnidadesPorTipo,
    obtenerUnidadesPorArticulo,
    obtenerTodasLasUnidades,
    obtenerHistorialUnidad,
    // 11-dic-2026 · Lista breve de usuarios para el cajón de asignación.
    obtenerDestinatarios,
    asignarHerramienta,
    devolverHerramienta,
    cambiarEstadoUnidad,
    obtenerHerramientasPorUsuario,
    obtenerHerramientasPorEquipo,
    generarCodigoEAN13Unidad,
    generarCodigosMasivos,
    obtenerCodigoBarras,
    obtenerCodigoBarrasSVG,
    ejecutarMigracionManual,
    sincronizarTodasLasUnidades,
    diagnosticarProblemas
} from '../controllers/herramientasRenta.controller.js';
import { verificarToken, verificarRol } from '../middleware/auth.middleware.js';
// 11-dic-2026 · La bandera corrige el rol en las acciones acordadas y abre la lista de destinatarios.
import { soloConPermisosAlmacen, verificarRolAlmacen } from '../utils/permisosAlmacen.js';

const router = express.Router();

// 11-dic-2026 · Apagada sigue la autenticación general; encendida pide también un rol de asignación.
router.get('/destinatarios', soloConPermisosAlmacen, verificarToken,
    verificarRol('administrador', 'almacen', 'encargado'), obtenerDestinatarios);

/**
 * Todas las rutas requieren autenticación
 */
router.use(verificarToken);

// ========== RUTAS DE TIPOS DE HERRAMIENTA ==========

/**
 * GET /api/herramientas-renta/tipos
 * Obtener todos los tipos de herramienta de renta
 * Acceso: Todos los usuarios autenticados
 */
router.get('/tipos', obtenerTipos);

/**
 * GET /api/herramientas-renta/tipos/:id
 * Obtener un tipo por ID con sus unidades
 * Acceso: Todos los usuarios autenticados
 */
router.get('/tipos/:id', obtenerTipoPorId);

/**
 * POST /api/herramientas-renta/tipos
 * Crear un nuevo tipo de herramienta + N unidades automáticamente
 * Acceso: Solo administrador y almacenista
 *
 * Body: {
 *   nombre: string,
 *   descripcion?: string,
 *   categoria_id: number,
 *   ubicacion_id: number,
 *   proveedor_id?: number,
 *   precio_unitario: number,
 *   cantidad_unidades: number,
 *   imagen_url?: string,
 *   prefijo_codigo?: string (opcional, se genera automáticamente)
 * }
 */
// 11-dic-2026 · Con la bandera, Almacén también da de alta tipos de herramienta.
router.post('/tipos', verificarRolAlmacen('administrador', 'almacenista'), crearTipo);

// ========== RUTAS DE UNIDADES ==========

/**
 * GET /api/herramientas-renta/unidades-todas
 * Obtener todas las unidades de herramientas (para pruebas y etiquetado)
 * Query params: activo=true/false/all, limit=100
 * Acceso: Todos los usuarios autenticados
 */
router.get('/unidades-todas', obtenerTodasLasUnidades);

/**
 * GET /api/herramientas-renta/unidades/:tipoId
 * Obtener todas las unidades de un tipo específico
 * Acceso: Todos los usuarios autenticados
 */
router.get('/unidades/:tipoId', obtenerUnidadesPorTipo);

/**
 * GET /api/herramientas-renta/unidades-por-articulo/:articuloId
 * Obtener todas las unidades de un artículo específico (para inventario)
 * Acceso: Todos los usuarios autenticados
 */
router.get('/unidades-por-articulo/:articuloId', obtenerUnidadesPorArticulo);

/**
 * GET /api/herramientas-renta/historial/:unidadId
 * Obtener historial completo de asignaciones de una unidad
 * Acceso: Todos los usuarios autenticados
 */
router.get('/historial/:unidadId', obtenerHistorialUnidad);

// ========== RUTAS DE ASIGNACIÓN ==========

/**
 * POST /api/herramientas-renta/asignar
 * Asignar una herramienta a un usuario o equipo
 * Acceso: Administrador, almacenista, encargado
 *
 * Body: {
 *   unidad_id: number,
 *   usuario_id?: number,
 *   equipo_id?: number,
 *   observaciones?: string
 * }
 */
// 11-dic-2026 · Con la bandera, Almacén puede prestar herramienta.
router.post('/asignar', verificarRolAlmacen('administrador', 'almacenista', 'encargado'), asignarHerramienta);

/**
 * POST /api/herramientas-renta/devolver/:unidadId
 * Devolver una herramienta (marcarla como disponible)
 * Acceso: Administrador, almacenista, encargado
 *
 * Body: {
 *   observaciones?: string
 * }
 */
// 11-dic-2026 · Con la bandera, Almacén puede registrar devoluciones.
router.post('/devolver/:unidadId', verificarRolAlmacen('administrador', 'almacenista', 'encargado'), devolverHerramienta);

/**
 * PUT /api/herramientas-renta/unidades/:id/cambiar-estado
 * Cambiar el estado de una unidad de herramienta
 * Acceso: Administrador, almacenista, encargado
 *
 * Body: {
 *   estado: string ('disponible' | 'asignada' | 'en_reparacion' | 'perdida' | 'baja' | 'en_transito' | 'pendiente_devolucion'),
 *   motivo?: string
 * }
 */
// 11-dic-2026 · Con la bandera, Almacén puede cambiar el estado de una herramienta.
router.put('/unidades/:id/cambiar-estado', verificarRolAlmacen('administrador', 'almacenista', 'encargado'), cambiarEstadoUnidad);

// ========== RUTAS DE CONSULTA ==========

/**
 * GET /api/herramientas-renta/por-usuario/:usuarioId
 * Obtener todas las herramientas asignadas a un usuario
 * Acceso: Todos los usuarios autenticados
 */
router.get('/por-usuario/:usuarioId', obtenerHerramientasPorUsuario);

/**
 * GET /api/herramientas-renta/por-equipo/:equipoId
 * Obtener todas las herramientas asignadas a un equipo
 * Acceso: Todos los usuarios autenticados
 */
router.get('/por-equipo/:equipoId', obtenerHerramientasPorEquipo);

// ========== RUTAS DE CÓDIGOS DE BARRAS ==========

/**
 * POST /api/herramientas-renta/unidades/:unidadId/generar-ean13
 * Generar código EAN-13 para una unidad específica
 * Acceso: Administrador, almacenista
 */
// 11-dic-2026 · Con la bandera, Almacén puede generar el código de una unidad.
router.post('/unidades/:unidadId/generar-ean13', verificarRolAlmacen('administrador', 'almacenista'), generarCodigoEAN13Unidad);

/**
 * POST /api/herramientas-renta/tipos/:tipoId/generar-codigos-masivo
 * Generar códigos EAN-13 para todas las unidades de un tipo
 * Acceso: Administrador, almacenista
 */
// 11-dic-2026 · Con la bandera, Almacén puede generar los códigos de un tipo.
router.post('/tipos/:tipoId/generar-codigos-masivo', verificarRolAlmacen('administrador', 'almacenista'), generarCodigosMasivos);

/**
 * GET /api/herramientas-renta/unidades/:unidadId/barcode
 * Obtener imagen PNG del código de barras de una unidad
 * Acceso: Todos los usuarios autenticados
 */
router.get('/unidades/:unidadId/barcode', obtenerCodigoBarras);

/**
 * GET /api/herramientas-renta/unidades/:unidadId/barcode-svg
 * Obtener imagen SVG del código de barras de una unidad
 * Acceso: Todos los usuarios autenticados
 */
router.get('/unidades/:unidadId/barcode-svg', obtenerCodigoBarrasSVG);

// ========== RUTAS DE MIGRACIÓN ==========

/**
 * POST /api/herramientas-renta/migrar-pendientes
 * Ejecutar migración manual de artículos pendientes
 * Crea tipos de herramienta y unidades para artículos con es_herramienta=true
 * Acceso: Solo administrador
 */
router.post('/migrar-pendientes', verificarRol('administrador'), ejecutarMigracionManual);

/**
 * POST /api/herramientas-renta/sincronizar-todas
 * Sincronizar TODAS las unidades con el stock_actual de sus artículos
 * Corrige discrepancias: crea unidades faltantes o desactiva sobrantes
 * Acceso: Solo administrador
 */
router.post('/sincronizar-todas', verificarRol('administrador'), sincronizarTodasLasUnidades);

/**
 * GET /api/herramientas-renta/diagnostico
 * Endpoint temporal para diagnosticar problemas de producción
 * Acceso: Solo administrador
 */
router.get('/diagnostico', verificarRol('administrador'), diagnosticarProblemas);

export default router;
