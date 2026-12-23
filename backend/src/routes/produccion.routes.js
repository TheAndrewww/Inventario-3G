import { Router } from 'express';
import {
    obtenerDashboard,
    obtenerPorArea,
    completarEtapa,
    completarSubEtapa,
    validarCodigoArea,
    crearProyecto,
    actualizarProyecto,
    togglePausa,
    regresarEtapa,
    reabrirManufactura,
    eliminarProyecto,
    obtenerEstadisticas,
    sincronizarConSheets,
    obtenerMesesDisponibles,
    previewProyectosSheets,
    obtenerArchivosDrive,
    sincronizarProyectoDrive,
    sincronizarTodosDrive,
    toggleEtapa,
    obtenerCarpetaProduccion,
    obtenerArchivoCarpetaProduccion,
    verPlanoTerminal
} from '../controllers/produccion.controller.js';
import { verificarToken, verificarRol } from '../middleware/auth.middleware.js';
// 11-dic-2026 · La bandera corrige el rol de Almacén para el alta de proyectos.
import { verificarRolAlmacen } from '../utils/permisosAlmacen.js';
import { codigoDeTerminal, limiteValidarCodigo, estadoCodigosTerminal } from '../middleware/codigoTerminal.middleware.js';
import { crearRutasSubirProduccion } from './subirProduccion.routes.js';
import { crearRutasDescargarProduccion } from './descargarProduccion.routes.js';

const router = Router();

// ========== RUTAS PÚBLICAS (para terminales) ==========

/**
 * POST /api/produccion/validar-codigo
 * Validar código de área para acceso de terminales
 * Acceso: Público. A4 · PLA-04: 403 si el código no vale; 10 equivocados cada 15 min por IP (429).
 */
router.post('/validar-codigo', limiteValidarCodigo, validarCodigoArea);

// A4 · PLA-04: las 4 rutas de la terminal pasan por codigoDeTerminal (cabecera X-Codigo-Area). En la fase A solo
// cuenta; con TERMINAL_EXIGIR_CODIGO=1 (PLA-10) responde 403 sin un código válido.

/**
 * GET /api/produccion/terminal/:area
 * Obtener proyectos para terminal de área específica
 * Acceso: Público (validado por código)
 */
router.get('/terminal/:area', codigoDeTerminal, obtenerPorArea);

/**
 * POST /api/produccion/terminal/:id/completar
 * Completar etapa desde terminal (sin auth)
 * Acceso: Público (validado por código)
 */
router.post('/terminal/:id/completar', codigoDeTerminal, completarEtapa);

/**
 * POST /api/produccion/terminal/:id/completar-subetapa
 * Completar sub-etapa de producción (manufactura o herrería) desde terminal
 * Acceso: Público (validado por código)
 */
router.post('/terminal/:id/completar-subetapa', codigoDeTerminal, completarSubEtapa);

/**
 * GET /api/produccion/terminal/:id/archivos
 * Obtener archivos de Drive para terminal
 * Acceso: Público
 */
router.get('/terminal/:id/archivos', codigoDeTerminal, obtenerArchivosDrive);

/**
 * GET /api/produccion/terminal/:id/plano?archivo=<id>
 * N.º 38 · un plano de 2027 guardado en B2, por el servidor (TALLER_PRODUCCION_B2; apagada 404)
 * Acceso: terminal con el código PROPIO de manufactura o herrería (ver verPlanoTerminal)
 */
router.get('/terminal/:id/plano', codigoDeTerminal, verPlanoTerminal);

/**
 * GET /api/produccion/dashboard-publico
 * Obtener dashboard para TV (sin auth)
 * Acceso: Público
 */
router.get('/dashboard-publico', obtenerDashboard);

// 3-dic · «Subir producción» desde la ventana de la obra (TALLER_SUBIR_PRODUCCION, apagada). Va antes de pedir sesión para
// que, apagada, sus dos rutas respondan 404 a todos; encendida, piden la sesión de siempre (ver subirProduccion.routes.js).
router.use(crearRutasSubirProduccion());
// 23-dic-2026 · «Descargar producciones» en un ZIP, solo administración (TALLER_DESCARGAR_PRODUCCION, apagada: 404 a todos).
router.use(crearRutasDescargarProduccion());

// ========== RUTAS PROTEGIDAS ==========

// Requiere autenticación para todas las siguientes rutas
router.use(verificarToken);

/**
 * GET /api/produccion/codigos-terminal
 * A4 · PLA-04: cómo va la terminal (fase, banderas y conteos por día de peticiones sin código, con código de
 * fábrica, equivocado o de otra área). Nunca los códigos. Es lo mismo que /salud reporta (PLA-08 / PLA-13).
 * Acceso: Administrador
 */
router.get('/codigos-terminal', verificarRol('administrador'), (req, res) => {
    res.json({ success: true, data: estadoCodigosTerminal() });
});

/**
 * GET /api/produccion/dashboard
 * Obtener dashboard completo
 * Acceso: Usuarios autenticados
 */
router.get('/dashboard', obtenerDashboard);

/**
 * GET /api/produccion/estadisticas
 * Obtener estadísticas generales
 * Acceso: Usuarios autenticados
 */
router.get('/estadisticas', obtenerEstadisticas);

/**
 * GET /api/produccion/meses-disponibles
 * Obtener lista de meses disponibles en el spreadsheet
 * Acceso: Usuarios autenticados
 */
router.get('/meses-disponibles', obtenerMesesDisponibles);

/**
 * GET /api/produccion/preview-sheets/:mes
 * Vista previa de proyectos del spreadsheet
 * Acceso: Usuarios autenticados
 */
router.get('/preview-sheets/:mes', previewProyectosSheets);

/**
 * POST /api/produccion/sincronizar
 * Sincronizar proyectos desde Google Sheets
 * Acceso: Administrador
 */
router.post('/sincronizar', verificarRol('administrador'), sincronizarConSheets);

/**
 * GET /api/produccion/area/:area
 * Obtener proyectos de un área (autenticado)
 * Acceso: Usuarios autenticados
 */
router.get('/area/:area', obtenerPorArea);

/**
 * POST /api/produccion/:id/completar-etapa
 * Completar etapa actual (con usuario registrado)
 * Acceso: Usuarios autenticados
 */
router.post('/:id/completar-etapa', completarEtapa);

/**
 * POST /api/produccion/:id/completar-subetapa
 * Completar sub-etapa de producción (manufactura o herrería)
 * Acceso: Usuarios autenticados
 */
router.post('/:id/completar-subetapa', completarSubEtapa);

/**
 * POST /api/produccion/:id/regresar-etapa
 * Regresar a la etapa anterior
 * Acceso: Usuarios autenticados
 */
router.post('/:id/regresar-etapa', regresarEtapa);

/**
 * POST /api/produccion/:id/reabrir-manufactura
 * Regresar a Producción la Manufactura de una obra en Preparado cuya instalación falló (FALLA en el calendario)
 * Acceso: Usuarios autenticados (almacén no)
 */
router.post('/:id/reabrir-manufactura', reabrirManufactura);

/**
 * POST /api/produccion
 * Crear nuevo proyecto
 * Acceso: Administrador, Almacenista
 */
// 11-dic-2026 · Con la bandera, Almacén también puede crear proyectos.
router.post('/', verificarRolAlmacen('administrador', 'almacenista'), crearProyecto);

/**
 * PUT /api/produccion/:id
 * Actualizar proyecto
 * Acceso: Administrador, Almacenista
 */
router.put('/:id', verificarRol('administrador', 'almacenista'), actualizarProyecto);

/**
 * POST /api/produccion/:id/toggle-pausa
 * Pausar o reanudar proyecto
 * Acceso: Administrador
 */
router.post('/:id/toggle-pausa', verificarRol('administrador'), togglePausa);

/**
 * POST /api/produccion/:id/toggle-etapa
 * Marcar/Desmarcar etapa específica
 * Acceso: Usuarios autenticados
 */
router.post('/:id/toggle-etapa', toggleEtapa);

/**
 * DELETE /api/produccion/:id
 * Eliminar proyecto (soft delete)
 * Acceso: Solo Administrador
 */
router.delete('/:id', verificarRol('administrador'), eliminarProyecto);

// ========== RUTAS DE GOOGLE DRIVE ==========

/**
 * GET /api/produccion/:id/archivos
 * Obtener archivos de Drive de un proyecto
 * Acceso: Usuarios autenticados
 */
router.get('/:id/archivos', obtenerArchivosDrive);

/**
 * POST /api/produccion/:id/sincronizar-drive
 * Forzar sincronización con Drive de un proyecto
 * Acceso: Administrador, Almacenista
 */
router.post('/:id/sincronizar-drive', verificarRol('administrador', 'almacenista'), sincronizarProyectoDrive);

/**
 * POST /api/produccion/sincronizar-drive
 * Sincronizar todos los proyectos activos con Drive
 * Acceso: Solo Administrador
 */
router.post('/sincronizar-drive', verificarRol('administrador'), sincronizarTodosDrive);

/**
 * GET /api/produccion/carpeta/archivo/:archivoId
 * Ver un archivo de la carpeta de producción (proxy: almacén no tiene acceso
 * directo a Drive). Solo visualización, no se sirve como descarga.
 * TAL-06 (10-dic): con la bandera, también abre ids de Ventas que mostró el Taller.
 * Acceso: los mismos roles que ven el dashboard.
 *
 * No choca con /:id/archivos ni con /:id/carpeta: son de dos segmentos y esta
 * de tres, así que "carpeta" nunca se lee como un id.
 */
router.get(
    '/carpeta/archivo/:archivoId',
    verificarRol('administrador', 'almacen', 'diseñador'),
    obtenerArchivoCarpetaProduccion
);

/**
 * GET /api/produccion/:id/carpeta
 * TAL-06 (10-dic): el tablero agrega ?ventas=1 para ver también los archivos de Ventas de la obra de 2027.
 * Contenido de la carpeta de PRODUCCION del proyecto (planos de manufactura y
 * herrería, tickets de almacén), sin el pedido, los importes ni los formatos
 * de cierre.
 * Acceso: los mismos roles que ven el dashboard.
 */
router.get(
    '/:id/carpeta',
    verificarRol('administrador', 'almacen', 'diseñador'),
    obtenerCarpetaProduccion
);

export default router;

