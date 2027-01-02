// 11-dic-2026 · Los cambios humanos de etapa se guardan con su origen.
import { conCorreccionDeEtapa, anotarEtapaManual } from '../services/correccionesTaller.service.js';
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';
import { ProduccionProyecto, Usuario, sequelize } from '../models/index.js';
import { Op } from 'sequelize';
import produccionSheetsService from '../services/produccionSheets.service.js';
import { festivosNegocio } from '../utils/calendarioLaboral.js';
import { pronosticoParaTablero } from '../routes/sistemas/pronostico.js';
// TAL-06 (10-dic): el tablero puede identificar una obra de 2027 en Ventas por su ID 3G.
import { obraIdsDeProyectos } from '../services/obraId.service.js';
import { clasificarCodigo, contarTerminal, revisarAreaDeEtapa } from '../middleware/codigoTerminal.middleware.js';
import { calidadDetieneCierre, proyectoCerradoPorElAval, anotarPreparadoManual, correccionesParaArea } from '../services/calidad.service.js';
import { panelCalidad } from '../utils/banderasCalidad.js';
import { reabrirManufacturaPorFalla, ErrorReapertura } from '../services/reaperturaManufactura.service.js';
import { anioValido, ANIO_BASE } from '../utils/aniosTaller.js';
// 10-dic-2026 · El tablero usa el mismo interruptor y refresco que la agenda.
import { taller2027SinDrive, driveNoEntra, avisosSinDrive } from '../config/taller2027.js';
import { sincronizarSheetsAutomatico } from '../jobs/sincronizarSheets.job.js';
import {
    avisarArchivosNuevos,
    avisarTicketSubido,
    avisarEtapaCompletada,
    avisarProyectoCompletado
} from '../services/avisosProduccion.service.js';

// Colores por área (del sistema de calendario existente)
const COLORES_AREAS = {
    diseno: { nombre: 'Diseño', color: '#8E99EB', bgClass: 'bg-indigo-500' },
    compras: { nombre: 'Compras', color: '#10B981', bgClass: 'bg-emerald-500' },
    manufactura: { nombre: 'Manufactura', color: '#F59E0B', bgClass: 'bg-amber-500' },
    herreria: { nombre: 'Herrería', color: '#EF4444', bgClass: 'bg-red-500' },
    instalacion: { nombre: 'Instalación', color: '#3B82F6', bgClass: 'bg-blue-500' }
};

// Códigos de acceso por área (para terminales): A4 · PLA-04, ahora en middleware/codigoTerminal.middleware.js
// (los de fábrica, más los nuevos de TERMINAL_CODIGOS).

/**
 * Avisa al grupo de PRODUCCIÓN lo que acaba de pasar con un proyecto: la etapa
 * que se cerró y, si con eso el proyecto cayó en Completados, el cierre.
 *
 * En el dashboard "Completado" es la etapa interna 'instalacion' (la etapa
 * 'completado' está reservada para los proyectos cerrados desde el Índice), por
 * eso el corte se mira contra 'instalacion'.
 *
 * Nunca lanza: un aviso que no salió no debe tumbar el avance del proyecto.
 */
export const avisarCambioDeEtapa = async ({ proyecto, etapa, etapaNueva, etapaPrevia, usuario }) => {
    try {
        if (etapa) {
            await avisarEtapaCompletada({ proyecto: proyecto.nombre, etapa, usuario });
        }

        const llegoACompletados = etapaNueva === 'instalacion' && etapaPrevia !== 'instalacion';
        if (llegoACompletados) {
            await avisarProyectoCompletado({ proyecto: proyecto.nombre });
        }
    } catch (error) {
        console.error('⚠️ No se pudo avisar al grupo de producción:', error.message);
    }
};

/**
 * GET /api/produccion/dashboard
 * Obtener todos los proyectos agrupados por etapa para el dashboard
 */
export const obtenerDashboard = async (req, res) => {
    try {
        const resultado = await ProduccionProyecto.obtenerResumenDashboard();

        // C7 · PLA-17: el sí o el no de Producción por WhatsApp (de los últimos días). Solo los proyectos que lo tienen
        // suman `pronostico_whatsapp`; sin respuestas, la respuesta queda igual que antes.
        const pronosticos = await ProduccionProyecto.pronosticosVigentes(resultado.proyectos.map(p => p.id));
        const ahora = new Date();
        // C1 · PLA-19: el ID 3G de la obra, solo en los proyectos que ya lo tienen (sin ID, la respuesta de siempre)
        const obras = await obraIdsDeProyectos(resultado.proyectos.map(p => p.id));

        // Agregar información de colores y sub-etapas
        const resumenConColores = {};
        Object.keys(resultado.resumen).forEach(etapa => {
            resumenConColores[etapa] = {
                proyectos: resultado.resumen[etapa].map(p => ({
                    ...p.toJSON(),
                    diasRestantes: p.getDiasRestantes(),
                    porcentaje: p.getPorcentajeAvance(),
                    estadoSubEtapas: p.getEstadoSubEtapas(),
                    estadoRetraso: p.getEstadoRetraso(),
                    ...(pronosticos.has(p.id) ? { pronostico_whatsapp: pronosticoParaTablero(pronosticos.get(p.id), ahora) } : {}),
                    ...(obras.has(p.id) ? { obra_id: obras.get(p.id) } : {})
                })),
                info: COLORES_AREAS[etapa] || { nombre: etapa, color: '#6B7280' }
            };
        });

        // C9 · PLA-07: los festivos del negocio (de Operación) para que la pantalla cuente los mismos días que el
        // servidor. Solo cuando hay: sin ellos la respuesta queda igual que antes.
        const negocio = festivosNegocio();

        res.json({
            success: true,
            data: {
                resumen: resumenConColores,
                estadisticas: resultado.estadisticas,
                coloresAreas: COLORES_AREAS,
                ...(negocio.length ? { calendarioLaboral: { festivosNegocio: negocio } } : {}),
                ...(taller2027SinDrive() ? { taller2027SinDrive: true } : {}),
                // 2-ene-2027 · La revisión manual puede estar apagada aunque todavía se use el Índice.
                ...(avisosSinDrive() && driveNoEntra() ? { driveNoEntra: true } : {}),
                // 11-dic-2026 · Solo administración ve la revisión y la pide cuando está encendida.
                ...(respetarEdicionesManuales() && req.usuario?.rol === 'administrador' ? { correccionesTaller: true } : {})
            }
        });
    } catch (error) {
        console.error('Error al obtener dashboard:', error);
        res.status(500).json({
            success: false,
            message: 'Error al obtener dashboard de producción',
            error: error.message
        });
    }
};

/**
 * GET /api/produccion/area/:area
 * Obtener proyectos de un área específica (para terminales)
 */
export const obtenerPorArea = async (req, res) => {
    try {
        const { area } = req.params;

        // Áreas válidas (incluyendo sub-áreas de producción)
        const areasValidas = ['diseno', 'compras', 'manufactura', 'herreria', 'instalacion'];

        if (!areasValidas.includes(area)) {
            return res.status(400).json({
                success: false,
                message: `Área inválida. Use: ${areasValidas.join(', ')}`
            });
        }

        let proyectos;

        // Manufactura y Herrería son sub-áreas de Producción
        // ETAPAS PARALELAS: Mostrar proyectos que:
        // 1. Están en etapa 'produccion' y no tienen la sub-etapa completada, O
        // 2. Tienen archivos de manufactura/herreria en Drive (independientemente de la etapa actual)
        if (area === 'manufactura') {
            // Obtener proyectos que tienen manufactura pendiente o tienen archivos de manufactura
            proyectos = await ProduccionProyecto.findAll({
                where: {
                    activo: true,
                    manufactura_completado: false,
                    [Op.or]: [
                        { etapa_actual: 'produccion' },
                        { tiene_manufactura: true } // Tiene archivos de manufactura en Drive
                    ]
                },
                order: [
                    ['prioridad', 'ASC'],
                    ['fecha_limite', 'ASC']
                ]
            });
        } else if (area === 'herreria') {
            // Obtener proyectos que tienen herrería pendiente o tienen archivos de herrería
            proyectos = await ProduccionProyecto.findAll({
                where: {
                    activo: true,
                    herreria_completado: false,
                    [Op.or]: [
                        { etapa_actual: 'produccion' },
                        { tiene_herreria: true } // Tiene archivos de herrería en Drive
                    ]
                },
                order: [
                    ['prioridad', 'ASC'],
                    ['fecha_limite', 'ASC']
                ]
            });
        } else {
            // Áreas normales (diseño, compras, instalación)
            proyectos = await ProduccionProyecto.obtenerPorEtapa(area);
        }

        // 28-oct · PANEL_CALIDAD: en Manufactura y Herrería, «Calidad pide corregir» (los defectos de SU hoja que no
        // salen así). Solo las obras que tienen; apagada no se pide nada y la respuesta queda igual que hoy.
        let correcciones = new Map();
        if (panelCalidad() && (area === 'manufactura' || area === 'herreria') && proyectos.length) {
            correcciones = await correccionesParaArea(proyectos, area).catch((e) => {
                console.error('[calidad] no se pudieron leer las correcciones para la terminal:', e.message);
                return new Map();
            });
        }

        res.json({
            success: true,
            data: {
                area,
                info: COLORES_AREAS[area],
                proyectos: proyectos.map(p => ({
                    ...p.toJSON(),
                    ...planosPorServidor(p, req.terminal),
                    diasRestantes: p.getDiasRestantes(),
                    porcentaje: p.getPorcentajeAvance(),
                    estadoSubEtapas: p.getEstadoSubEtapas(),
                    ...(correcciones.has(p.id) ? { calidadCorregir: correcciones.get(p.id) } : {})
                })),
                total: proyectos.length
            }
        });
    } catch (error) {
        console.error('Error al obtener área:', error);
        res.status(500).json({
            success: false,
            message: 'Error al obtener proyectos del área',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/:id/completar-etapa
 * Marcar la etapa actual como completada y avanzar
 */
// 11-dic-2026 · Guardar la etapa y su corrección juntas. Si cambió durante la espera, se pide volver a leer.
const cambiarEtapaManual = (proyecto, req, guardar, regresa = false) => {
    const previa = proyecto.etapa_actual;
    return conCorreccionDeEtapa(proyecto.id,
        opciones => opciones ? proyecto.reload(opciones) : proyecto, async (_, registro, transaction) => {
        if (!registro) {
            await guardar();
            return true;
        }
        if (previa !== proyecto.etapa_actual) return false;
        const quien = req.usuario?.id ?? (req.terminal?.area ? `Terminal de ${req.terminal.area}` : 'Terminal');
        await guardar({ transaction }, () => {
            const etapa = regresa ? proyecto.etapa_actual : (previa === 'pendiente' ? 'diseno' : previa);
            anotarEtapaManual(registro, proyecto, previa, quien, etapa, !regresa);
        });
        return true;
    });
};

export const completarEtapa = async (req, res) => {
    try {
        const { id } = req.params;
        // La terminal manda este POST sin cuerpo y Express 5 deja req.body en undefined.
        const { observaciones, codigo_area } = req.body || {};

        // Si hay código de área, validarlo
        let usuarioId = null;
        if (req.usuario) {
            usuarioId = req.usuario.id;
        }

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        // Terminal de Instalación (sin sesión): la obra no se cierra desde aquí. «completado» es solo para las
        // obras cerradas en el Índice (casilla Entregado): la sincronización con el Excel la regresaría a Diseño
        // y, al cerrarla, el gancho de ProduccionProyecto anula sus tickets abiertos.
        if (!req.usuario && proyecto.etapa_actual === 'instalacion') {
            return res.status(409).json({
                success: false,
                message: 'La obra se cierra en el Índice (casilla «Entregado»), no desde la terminal.'
            });
        }

        if (proyecto.etapa_actual === 'completado') {
            return res.status(400).json({
                success: false,
                message: 'El proyecto ya está completado'
            });
        }

        // Desde la terminal (A4 · PLA-04, decisión 4): con TERMINAL_CODIGO_DEL_AREA apagada solo se cuenta.
        const otraArea = revisarAreaDeEtapa(req, proyecto.etapa_actual);
        if (otraArea) return res.status(403).json(otraArea);

        // 28-oct · CALIDAD_AVAL_CIERRA: sin sesión (terminal) la producción no se cierra por aquí si la obra espera el aval
        // de Calidad. Con sesión es el cierre manual de la oficina: sigue funcionando y queda en la bitácora de calidad.
        // Apagada, calidadDetieneCierre contesta false sin tocar la base: como hoy.
        if (!req.usuario && proyecto.etapa_actual === 'produccion' && await calidadDetieneCierre(proyecto)) {
            return res.status(409).json({
                success: false,
                codigo: 'ESPERA_CALIDAD',
                message: 'La obra espera el aval de Calidad para pasar a Preparado.'
            });
        }
        // 29-oct · El aval la pasó a Preparado mientras esta petición esperaba: no se avanza otra etapa ni se avisa otra vez.
        // Apagada, proyectoCerradoPorElAval contesta null sin tocar la base.
        if (proyecto.etapa_actual === 'produccion' && await proyectoCerradoPorElAval(proyecto)) {
            return res.status(409).json({
                success: false,
                codigo: 'YA_PREPARADO',
                message: 'La obra ya pasó a Preparado con el aval de Calidad.'
            });
        }

        const etapaAnterior = proyecto.etapa_actual;
        // 11-dic-2026 · La terminal y el tablero son acciones de una persona.
        const guardada = await cambiarEtapaManual(proyecto, req, (opciones, anotar) => opciones
            ? proyecto.completarEtapaActual(usuarioId, observaciones, opciones, anotar)
            : proyecto.completarEtapaActual(usuarioId, observaciones));
        if (!guardada) return res.status(409).json({ success: false, message: 'La etapa cambió. Vuelve a abrir la obra.' });
        if (req.usuario && etapaAnterior === 'produccion' && proyecto.etapa_actual === 'instalacion') {
            await anotarPreparadoManual(proyecto, { quien: req.usuario.nombre || null });
        }

        console.log(`✅ Proyecto "${proyecto.nombre}" avanzó de ${etapaAnterior} a ${proyecto.etapa_actual}`);

        await avisarCambioDeEtapa({
            proyecto,
            etapa: etapaAnterior,
            etapaNueva: proyecto.etapa_actual,
            etapaPrevia: etapaAnterior,
            usuario: req.usuario?.nombre
        });

        res.json({
            success: true,
            message: `Etapa "${etapaAnterior}" completada`,
            data: {
                proyecto: {
                    ...proyecto.toJSON(),
                    diasRestantes: proyecto.getDiasRestantes(),
                    porcentaje: proyecto.getPorcentajeAvance()
                },
                etapaAnterior,
                etapaNueva: proyecto.etapa_actual
            }
        });
    } catch (error) {
        console.error('Error al completar etapa:', error);
        res.status(500).json({
            success: false,
            message: 'Error al completar etapa',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/:id/regresar-etapa
 * Regresar a la etapa anterior
 */
export const regresarEtapa = async (req, res) => {
    try {
        const { id } = req.params;

        let usuarioId = null;
        if (req.usuario) {
            usuarioId = req.usuario.id;
        }

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        const etapaAnterior = proyecto.etapa_actual;
        // 11-dic-2026 · Registrar también las reaperturas y los sellos que se quitaron.
        const guardada = await cambiarEtapaManual(proyecto, req, (opciones, anotar) => opciones
            ? proyecto.regresarEtapa(usuarioId, opciones, anotar)
            : proyecto.regresarEtapa(usuarioId), true);
        if (!guardada) return res.status(409).json({ success: false, message: 'La etapa cambió. Vuelve a abrir la obra.' });

        console.log(`⏪ Proyecto "${proyecto.nombre}" regresó de ${etapaAnterior} a ${proyecto.etapa_actual}`);

        res.json({
            success: true,
            message: `Regresó a etapa "${proyecto.etapa_actual}"`,
            data: {
                proyecto: {
                    ...proyecto.toJSON(),
                    diasRestantes: proyecto.getDiasRestantes(),
                    porcentaje: proyecto.getPorcentajeAvance(),
                    estadoRetraso: proyecto.getEstadoRetraso()
                },
                etapaAnterior,
                etapaNueva: proyecto.etapa_actual
            }
        });
    } catch (error) {
        console.error('Error al regresar etapa:', error);
        res.status(500).json({
            success: false,
            message: error.message || 'Error al regresar etapa',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/:id/reabrir-manufactura
 * Regresa a Producción la Manufactura de una obra en Preparado cuya instalación falló (hora en rojo en el calendario).
 * Sin cuerpo: el motivo es el comentario de la falla en el calendario y queda en el historial de reaperturas.
 */
export const reabrirManufactura = async (req, res) => {
    try {
        // Calidad (rol almacén) solo cierra producción: no mueve la obra entre etapas
        if (req.usuario?.rol === 'almacen') {
            return res.status(403).json({ success: false, message: 'Desde almacén no se reabren obras' });
        }
        const { proyecto, reapertura } = await reabrirManufacturaPorFalla(req.params.id, {
            usuarioId: req.usuario?.id || null,
            quien: req.usuario?.nombre || null,
            origen: 'web'
        });
        res.json({
            success: true,
            message: 'Manufactura regresó a producción',
            data: {
                proyecto: {
                    ...proyecto.toJSON(),
                    diasRestantes: proyecto.getDiasRestantes(),
                    porcentaje: proyecto.getPorcentajeAvance(),
                    estadoSubEtapas: proyecto.getEstadoSubEtapas()
                },
                reapertura
            }
        });
    } catch (error) {
        if (error instanceof ErrorReapertura) {
            return res.status(error.codigo).json({ success: false, message: error.message });
        }
        console.error('Error al reabrir manufactura:', error);
        res.status(500).json({ success: false, message: 'Error al reabrir manufactura', error: error.message });
    }
};

/**
 * POST /api/produccion/:id/completar-subetapa
 * Completar una sub-etapa de producción (manufactura o herrería)
 */
export const completarSubEtapa = async (req, res) => {
    try {
        const { id } = req.params;
        const { subEtapa } = req.body; // 'manufactura' | 'herreria' | 'herreria_armado' | 'herreria_pintado'

        if (!subEtapa || !['manufactura', 'herreria', 'herreria_armado', 'herreria_pintado'].includes(subEtapa)) {
            return res.status(400).json({
                success: false,
                message: 'Sub-etapa inválida. Use "manufactura", "herreria", "herreria_armado" o "herreria_pintado"'
            });
        }

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        // ETAPAS PARALELAS: Permitir completar sub-etapas incluso si el proyecto 
        // no está formalmente en 'produccion' (ej: archivos subidos antes de terminar diseño)
        // Ya no validamos etapa_actual === 'produccion'

        // Desde la terminal (A4 · PLA-04, decisión 4): con TERMINAL_CODIGO_DEL_AREA apagada solo se cuenta.
        const otraArea = revisarAreaDeEtapa(req, subEtapa);
        if (otraArea) return res.status(403).json(otraArea);

        let usuarioId = null;
        if (req.usuario) {
            usuarioId = req.usuario.id;
        }

        // 11-dic-2026 · Un cierre desde la terminal también resuelve la reapertura de esa etapa.
        const resultado = await conCorreccionDeEtapa(proyecto.id, opciones => opciones ? proyecto.reload(opciones) : proyecto,
            (obra, registro, transaction) => transaction
                ? obra.completarSubEtapaProduccion(subEtapa, usuarioId, { transaction })
                : obra.completarSubEtapaProduccion(subEtapa, usuarioId));

        const nombresSubEtapa = {
            manufactura: 'Manufactura',
            herreria: 'Herrería',
            herreria_armado: 'Herrería - Soldadura',
            herreria_pintado: 'Herrería - Pintura'
        };
        const nombreSubEtapa = nombresSubEtapa[subEtapa] || subEtapa;

        console.log(`✅ ${nombreSubEtapa} completada para "${proyecto.nombre}"`);

        await avisarCambioDeEtapa({
            proyecto,
            etapa: subEtapa,
            etapaNueva: resultado.proyecto.etapa_actual,
            // autoAvanzado indica que esta sub-etapa fue la que cerró producción
            etapaPrevia: resultado.autoAvanzado ? 'produccion' : resultado.proyecto.etapa_actual,
            usuario: req.usuario?.nombre
        });

        res.json({
            success: true,
            message: `${nombreSubEtapa} completada`,
            data: {
                proyecto: {
                    ...resultado.proyecto.toJSON(),
                    diasRestantes: resultado.proyecto.getDiasRestantes(),
                    porcentaje: resultado.proyecto.getPorcentajeAvance()
                },
                subEtapaCompletada: subEtapa,
                puedeAvanzarAInstalacion: resultado.puedeAvanzarAInstalacion,
                estadoSubEtapas: resultado.estadoSubEtapas,
                // 28-oct · CALIDAD_AVAL_CIERRA: terminó producción pero espera el aval (solo aparece en ese caso)
                ...(resultado.esperaCalidad ? { esperaCalidad: true } : {})
            }
        });
    } catch (error) {
        console.error('Error al completar sub-etapa:', error);
        res.status(500).json({
            success: false,
            message: error.message || 'Error al completar sub-etapa'
        });
    }
};

/**
 * POST /api/produccion/validar-codigo
 * Validar código de área para terminales
 */
export const validarCodigoArea = async (req, res) => {
    try {
        // A4 · PLA-04: 403 con texto (un 401 hacía que la tableta cerrara la sesión y se fuera a /login, error 30).
        // Los equivocados cuentan para el límite de 10 cada 15 min por IP (limiteValidarCodigo, en la ruta).
        const c = clasificarCodigo(req.body?.codigo);
        contarTerminal(c.valido ? `validar_${c.tipo}` : 'validar_incorrecto');

        if (!c.valido) {
            return res.status(403).json({
                success: false,
                codigo: 'CODIGO_INCORRECTO',
                message: c.tipo === 'de_fabrica'
                    ? 'Ese código ya no se usa. Pide a Dirección el código nuevo de tu área.'
                    : 'Ese código no es de ninguna área. Revísalo y vuelve a escribirlo.'
            });
        }
        const area = c.area;

        res.json({
            success: true,
            data: {
                area,
                info: COLORES_AREAS[area]
            }
        });
    } catch (error) {
        console.error('Error al validar código:', error);
        res.status(500).json({
            success: false,
            message: 'Error al validar código',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/crear
 * Crear nuevo proyecto de producción
 */
export const crearProyecto = async (req, res) => {
    try {
        const { nombre, cliente, descripcion, prioridad, fecha_entrada, fecha_limite } = req.body;

        if (!nombre) {
            return res.status(400).json({
                success: false,
                message: 'El nombre del proyecto es requerido'
            });
        }

        const proyecto = await ProduccionProyecto.create({
            nombre: nombre.trim(),
            cliente: cliente?.trim() || null,
            descripcion: descripcion?.trim() || null,
            prioridad: prioridad || 3,
            fecha_entrada: fecha_entrada || new Date(),
            fecha_limite: fecha_limite || null,
            etapa_actual: 'diseno'
        });

        console.log(`📦 Nuevo proyecto creado: "${proyecto.nombre}"`);

        res.status(201).json({
            success: true,
            message: 'Proyecto creado exitosamente',
            data: { proyecto }
        });
    } catch (error) {
        console.error('Error al crear proyecto:', error);
        res.status(500).json({
            success: false,
            message: 'Error al crear proyecto',
            error: error.message
        });
    }
};

/**
 * PUT /api/produccion/:id
 * Actualizar proyecto
 */
export const actualizarProyecto = async (req, res) => {
    try {
        const { id } = req.params;
        const datos = req.body;

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        await proyecto.update(datos);

        res.json({
            success: true,
            message: 'Proyecto actualizado',
            data: { proyecto }
        });
    } catch (error) {
        console.error('Error al actualizar proyecto:', error);
        res.status(500).json({
            success: false,
            message: 'Error al actualizar proyecto',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/:id/toggle-pausa
 * Pausar o reanudar un proyecto (estado congelado)
 */
/**
 * POST /api/produccion/:id/toggle-pausa
 * Pausar o reanudar un proyecto (estado congelado)
 */
export const togglePausa = async (req, res) => {
    try {
        const { id } = req.params;
        const { motivo } = req.body;

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        const nuevoPausado = !proyecto.pausado;

        await proyecto.update({
            pausado: nuevoPausado,
            pausado_en: nuevoPausado ? new Date() : null,
            pausado_motivo: nuevoPausado ? (motivo || 'Sin motivo especificado') : null
        });

        const accion = nuevoPausado ? 'pausado' : 'reanudado';
        console.log(`⏸️ Proyecto "${proyecto.nombre}" ${accion}`);

        res.json({
            success: true,
            message: `Proyecto ${accion} exitosamente`,
            data: {
                proyecto: {
                    ...proyecto.toJSON(),
                    diasRestantes: proyecto.getDiasRestantes(),
                    porcentaje: proyecto.getPorcentajeAvance()
                },
                pausado: nuevoPausado
            }
        });
    } catch (error) {
        console.error('Error al pausar/reanudar proyecto:', error);
        res.status(500).json({
            success: false,
            message: 'Error al pausar/reanudar proyecto',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/:id/toggle-etapa
 * Marcar/Desmarcar una etapa específica como completada
 */
export const toggleEtapa = async (req, res) => {
    try {
        const { id } = req.params;
        const { etapa, completado } = req.body; // 'diseno', 'compras', 'manufactura', 'herreria', 'instalacion'

        const proyecto = await ProduccionProyecto.findByPk(id);
        if (!proyecto) {
            return res.status(404).json({ success: false, message: 'Proyecto no encontrado' });
        }

        let usuarioId = req.usuario ? req.usuario.id : null;
        const ahora = new Date();
        const setNull = null;

        // Mapeo de campos
        const campos = {
            'diseno': { campo: 'diseno_completado_en', por: 'diseno_completado_por' },
            'compras': { campo: 'compras_completado_en', por: 'compras_completado_por' },
            'manufactura': { campo: 'manufactura_completado_en', por: 'manufactura_completado_por', bool: 'manufactura_completado' },
            'herreria': { campo: 'herreria_completado_en', por: 'herreria_completado_por', bool: 'herreria_completado' },
            'instalacion': { campo: 'instalacion_completado_en', por: 'instalacion_completado_por' }
        };

        const config = campos[etapa];
        if (!config) {
            return res.status(400).json({ success: false, message: 'Etapa inválida' });
        }

        // Calidad (rol almacén) solo cierra producción. Diseño, compras y el
        // cierre del proyecto no le tocan; a Completados el proyecto llega solo
        // cuando manufactura y herrería quedan listas.
        if (req.usuario?.rol === 'almacen' && !['manufactura', 'herreria'].includes(etapa)) {
            return res.status(403).json({
                success: false,
                message: 'Desde almacén solo se pueden marcar manufactura y herrería'
            });
        }

        // 11-dic-2026 · La marca del tablero y sus sellos se guardan en la misma transacción.
        const { etapaPrevia, nuevaEtapa, esperaCalidad, cerroElAval } = await conCorreccionDeEtapa(
            proyecto.id, opciones => opciones ? proyecto.reload(opciones) : proyecto, async (_, registro, transaction) => {
                const etapaPrevia = proyecto.etapa_actual;

                // Actualizar timestamps/flags
                if (completado) {
                    proyecto[config.campo] = ahora;
                    proyecto[config.por] = usuarioId;
                    if (config.bool) proyecto[config.bool] = true;
                } else {
                    proyecto[config.campo] = null;
                    proyecto[config.por] = null;
                    if (config.bool) proyecto[config.bool] = false;
                }

                // Mantener consistencia entre herreria y sus sub-sub-etapas armado/pintado
                if (etapa === 'herreria') {
                    proyecto.herreria_armado_completado = !!completado;
                    proyecto.herreria_pintado_completado = !!completado;
                }

                // Al marcar/desmarcar "Preparado" (instalacion), propagar a las sub-etapas
                // paralelas para que los dashboards de manufactura/herrería queden consistentes.
                if (etapa === 'instalacion') {
                    if (completado) {
                        if (!proyecto.manufactura_completado) {
                            proyecto.manufactura_completado = true;
                            proyecto.manufactura_completado_en = ahora;
                            proyecto.manufactura_completado_por = usuarioId;
                        }
                        if (!proyecto.herreria_completado) {
                            proyecto.herreria_completado = true;
                            proyecto.herreria_completado_en = ahora;
                            proyecto.herreria_completado_por = usuarioId;
                        }
                        proyecto.herreria_armado_completado = true;
                        proyecto.herreria_pintado_completado = true;
                    } else {
                        proyecto.manufactura_completado = false;
                        proyecto.manufactura_completado_en = null;
                        proyecto.manufactura_completado_por = null;
                        proyecto.herreria_completado = false;
                        proyecto.herreria_completado_en = null;
                        proyecto.herreria_completado_por = null;
                        proyecto.herreria_armado_completado = false;
                        proyecto.herreria_pintado_completado = false;
                    }
                }

                // Recalcular etapa_actual basada en la etapa más avanzada marcada
                // Permite marcar etapas de forma independiente sin seguir orden estricto
                let nuevaEtapa = 'diseno';

                const manDone = proyecto.manufactura_completado || !!proyecto.manufactura_completado_en;
                const herDone = proyecto.herreria_completado || !!proyecto.herreria_completado_en;

                // Si ambas sub-etapas de producción están completas O marca "Preparado"
                // → 'instalacion' (= "Completado" en UI, pantalla de Completados).
                // NO usamos 'completado' aquí: ese estado está reservado para los
                // proyectos cerrados desde el índice (casilla E del Excel).
                let esperaCalidad = false;
                let cerroElAval = false;
                if ((manDone && herDone) || proyecto.instalacion_completado_en) {
                    nuevaEtapa = 'instalacion';
                    // 28-oct · CALIDAD_AVAL_CIERRA: si llegó ahí sola (sin «Preparado» marcado), espera el aval de Calidad en
                    // producción. Apagada, calidadDetieneCierre contesta false sin tocar la base: como hoy.
                    if (!proyecto.instalacion_completado_en && await calidadDetieneCierre(proyecto, { transaction })) {
                        nuevaEtapa = 'produccion';
                        esperaCalidad = true;
                    } else if (!proyecto.instalacion_completado_en) {
                        // 29-oct · El aval la pasó a Preparado mientras tanto: se queda con su sello y «Proyecto completado» no
                        // sale otra vez (apagada, proyectoCerradoPorElAval contesta null sin tocar la base)
                        const enBase = await proyectoCerradoPorElAval(proyecto, { transaction });
                        if (enBase) {
                            proyecto.instalacion_completado_en = enBase.instalacion_completado_en;
                            proyecto.instalacion_completado_por = enBase.instalacion_completado_por;
                            cerroElAval = true;
                        }
                    }
                }
                // Si alguna sub-etapa está marcada → Producción
                else if (manDone || herDone || proyecto.compras_completado_en) {
                    nuevaEtapa = 'produccion';
                }
                // Si diseño está marcado → Compras
                else if (proyecto.diseno_completado_en) {
                    nuevaEtapa = 'compras';
                }

                proyecto.etapa_actual = nuevaEtapa;

                // Al pasar a 'instalacion' por auto-avance (ambas sub-etapas), asegurar
                // que instalacion_completado_en quede sellado.
                if (nuevaEtapa === 'instalacion' && !proyecto.instalacion_completado_en) {
                    proyecto.instalacion_completado_en = ahora;
                    proyecto.instalacion_completado_por = usuarioId;
                }
                // fecha_completado sólo aplica para etapa='completado' (cierre desde Excel)
                if (nuevaEtapa !== 'completado') {
                    proyecto.fecha_completado = null;
                }

                anotarEtapaManual(registro, proyecto, etapaPrevia, usuarioId, etapa);
                await proyecto.save(transaction ? { transaction } : undefined);
                return { etapaPrevia, nuevaEtapa, esperaCalidad, cerroElAval };
            }
        );

        console.log(`✅ Etapa "${etapa}" ${completado ? 'marcada' : 'desmarcada'} para "${proyecto.nombre}". Nueva etapa actual: ${nuevaEtapa}`);

        // Solo se avisa al marcar. Desmarcar es una corrección, y avisarla en el
        // grupo confundiría más de lo que aclara. La etapa que se anuncia es la
        // que se tocó: marcar "Preparado" arrastra manufactura y herrería, y no
        // tiene caso mandar tres mensajes por un solo clic.
        if (completado) {
            await avisarCambioDeEtapa({
                proyecto,
                etapa: etapa === 'instalacion' ? null : etapa,
                etapaNueva: nuevaEtapa,
                // Si ya la cerró el aval, «Proyecto completado» ya salió: solo se avisa la etapa que se marcó
                etapaPrevia: cerroElAval ? 'instalacion' : etapaPrevia,
                usuario: req.usuario?.nombre
            });
            // Con CALIDAD_AVAL_CIERRA el «Preparado» manual sigue funcionando y queda en la bitácora de calidad
            // (apagada no hace nada).
            if (etapa === 'instalacion' && etapaPrevia !== 'instalacion' && nuevaEtapa === 'instalacion') {
                await anotarPreparadoManual(proyecto, { quien: req.usuario?.nombre || null });
            }
        }

        res.json({
            success: true,
            data: {
                proyecto: {
                    ...proyecto.toJSON(),
                    diasRestantes: proyecto.getDiasRestantes(),
                    porcentaje: proyecto.getPorcentajeAvance(),
                    estadoSubEtapas: proyecto.getEstadoSubEtapas()
                },
                ...(esperaCalidad ? { esperaCalidad: true } : {})
            }
        });

    } catch (error) {
        console.error('Error al toggle etapa:', error);
        res.status(500).json({ success: false, message: 'Error al actualizar etapa', error: error.message });
    }
};

/**
 * DELETE /api/produccion/:id
 * Eliminar proyecto (soft delete)
 */
export const eliminarProyecto = async (req, res) => {
    try {
        const { id } = req.params;

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        await proyecto.update({ activo: false });

        res.json({
            success: true,
            message: 'Proyecto eliminado'
        });
    } catch (error) {
        console.error('Error al eliminar proyecto:', error);
        res.status(500).json({
            success: false,
            message: 'Error al eliminar proyecto',
            error: error.message
        });
    }
};

/**
 * GET /api/produccion/estadisticas
 * Obtener estadísticas generales
 */
export const obtenerEstadisticas = async (req, res) => {
    try {
        const totales = await ProduccionProyecto.findAll({
            where: { activo: true },
            attributes: [
                'etapa_actual',
                [sequelize.fn('COUNT', sequelize.col('id')), 'total']
            ],
            group: ['etapa_actual'],
            raw: true
        });

        // Convertir a objeto
        const porEtapa = {};
        totales.forEach(t => {
            porEtapa[t.etapa_actual] = parseInt(t.total);
        });

        // Proyectos urgentes (prioridad 1 o fecha límite próxima)
        const hoy = new Date();
        const en3Dias = new Date();
        en3Dias.setDate(en3Dias.getDate() + 3);

        const urgentes = await ProduccionProyecto.count({
            where: {
                activo: true,
                etapa_actual: { [Op.notIn]: ['completado', 'pendiente'] },
                [Op.or]: [
                    { prioridad: 1 },
                    { fecha_limite: { [Op.lte]: en3Dias } }  // Incluye vencidos + próximos 3 días
                ]
            }
        });

        res.json({
            success: true,
            data: {
                porEtapa,
                urgentes,
                total: Object.values(porEtapa).reduce((a, b) => a + b, 0)
            }
        });
    } catch (error) {
        console.error('Error al obtener estadísticas:', error);
        res.status(500).json({
            success: false,
            message: 'Error al obtener estadísticas',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/sincronizar
 * Sincronizar proyectos desde Google Sheets
 */
export const sincronizarConSheets = async (req, res) => {
    try {
        const { mes } = req.body; // Opcional; sin valor sincroniza todos los meses hasta el actual
        const anio = anioValido(req.body?.anio);
        // 10-dic-2026 · «Traer obras» lee pedidos y Libro. Una petición histórica explícita conserva su pestaña.
        if (taller2027SinDrive() && (!mes || !anio || anio > ANIO_BASE)) {
            const data = await sincronizarSheetsAutomatico();
            return res.json({
                success: data.lecturas.pedidos === 'leido',
                message: 'Refresco de obras de Operación',
                data
            });
        }

        console.log(`🔄 Iniciando sincronización con Google Sheets ${mes ? `(mes: ${mes})` : '(todos los meses hasta el actual)'}...`);

        // Frente 03: `anio` (opcional) dice de qué libro es el mes; sin él, el del año actual, como siempre
        const resultado = await produccionSheetsService.sincronizarConDB(mes, { anio });

        res.json({
            success: true,
            message: resultado.message,
            data: {
                meses: resultado.meses,
                creados: resultado.creados,
                actualizados: resultado.actualizados,
                total: resultado.total,
                // 11-dic-2026 · Mostrar cuántas etapas quedaron para revisión al traer obras.
                ...(resultado.diferencias ? { diferenciasEtapa: resultado.diferencias.length } : {})
            }
        });
    } catch (error) {
        console.error('Error al sincronizar con Sheets:', error);
        res.status(500).json({
            success: false,
            message: 'Error al sincronizar con Google Sheets',
            error: error.message
        });
    }
};

/**
 * GET /api/produccion/meses-disponibles
 * Obtener lista de meses disponibles en el spreadsheet
 */
export const obtenerMesesDisponibles = async (req, res) => {
    try {
        const resultado = await produccionSheetsService.obtenerMesesDisponibles(anioValido(req.query?.anio) ?? undefined);

        res.json({
            success: true,
            data: resultado.data,
            todasLasHojas: resultado.todasLasHojas
        });
    } catch (error) {
        console.error('Error al obtener meses:', error);
        res.status(500).json({
            success: false,
            message: 'Error al obtener meses disponibles',
            error: error.message
        });
    }
};

/**
 * GET /api/produccion/preview-sheets/:mes
 * Vista previa de proyectos en el spreadsheet (sin guardar)
 */
export const previewProyectosSheets = async (req, res) => {
    try {
        const { mes } = req.params;

        const anio = anioValido(req.query?.anio);
        const resultado = await produccionSheetsService.leerProyectosProduccion(mes, anio ? { anio } : {});

        res.json({
            success: true,
            data: resultado.data,
            mes: resultado.mes,
            total: resultado.total
        });
    } catch (error) {
        console.error('Error al obtener preview:', error);
        res.status(500).json({
            success: false,
            message: 'Error al obtener vista previa',
            error: error.message
        });
    }
};

// ===== ENDPOINTS DE GOOGLE DRIVE =====

import googleDriveService, { seReviso } from '../services/googleDrive.service.js';
import {
    obtenerArchivoProduccion,
    esExcluido as esExcluidoProduccion
} from '../services/driveProduccion.service.js';
// N.º 38 (junta del 5-dic) · la producción de las obras de 2027 en B2 (TALLER_PRODUCCION_B2, apagada = como hoy)
// 11-dic-2026 · Las dos rutas pueden comprobar la liga de Drive en obras históricas que usan B2.
import {
    vaAB2, planosGuardados, planosDeVentana, listarCarpetaB2, abrirArchivoB2, leerIdB2, produccionB2Encendida, esObraDe2027, carpetaDriveViva
} from '../services/produccionB2.service.js';
// TAL-06 (10-dic): se comparte la lectura de Ventas con el calendario.
import {
    archivosVentasEncendida, anioDeObra, listarArchivosObraVentas, leerIdVentas, obraIdParaVentas, ventasSinRespuesta,
    permitirArchivosVentas
} from '../services/archivosVentas.service.js';
import { responderArchivoVentas } from '../utils/responderArchivoVentas.js';
// 23-dic-2026 · Archivos viejos de Drive desde la copia (COPIA_DRIVE, vacía = como siempre).
import { modoCopiaDrive, cuidarRespuestaDeCopia, cerrarAMedias, conLimiteDeDrive } from '../services/copiaDrive.service.js';

// N.º 38 · La terminal que entró con el código propio (TERMINAL_CODIGOS) de un área que ve planos.
const veSusPlanos = (t) => Boolean(t?.valido && t.tipo === 'propio' && AREAS_VEN_PLANOS.includes(t.area));

/**
 * 23-dic-2026 · Con COPIA_DRIVE, esa terminal pide al servidor los planos de Drive de SU área: van con `porServidor: true`,
 * solo en la respuesta. → { archivos_<área>: lista } o {}. Conservan su liga de siempre los que el servidor no puede servir:
 * los accesos directos (sin liga de descarga) y los que se ocultan por su nombre.
 */
const planosPorServidor = (proyecto, terminal) => {
    // 2-ene-2027 · En solo, ni los accesos directos ni una pantalla sin código propio deben abrir Google.
    if (avisosSinDrive()) {
        const modo = modoCopiaDrive();
        const listas = {};
        for (const area of AREAS_VEN_PLANOS) {
            const campo = `archivos_${area}`;
            if (!proyecto[campo]) continue;
            const propio = veSusPlanos(terminal) && terminal.area === area;
            listas[campo] = proyecto[campo].map(a => {
                if (a.almacen === 'b2') return { ...a, reintentar: true };
                const plano = modo === 'solo' ? { ...a, link: null, linkDescarga: null } : a;
                if (modo && propio && a.linkDescarga && !esExcluidoProduccion(a.nombre)) {
                    return { ...plano, porServidor: true, reintentar: true };
                }
                return modo === 'solo' ? { ...plano, sinLiga: propio ? 'acceso' : 'codigo' } : a;
            });
        }
        return listas;
    }
    if (!modoCopiaDrive() || !veSusPlanos(terminal)) return {};
    const campo = `archivos_${terminal.area}`;
    if (!proyecto[campo]) return {};
    return {
        [campo]: proyecto[campo].map((a) => (a.almacen !== 'b2' && a.linkDescarga && !esExcluidoProduccion(a.nombre)
            ? { ...a, porServidor: true } : a))
    };
};

/**
 * 24-dic-2026 · Busca en Drive la carpeta de una obra que no la tiene ligada. Con COPIA_DRIVE la espera 8 s como mucho, y si
 * no se pudo revisar (`sinRevisar`) la obra enseña los planos que ya tenía guardados en lugar de «no tiene carpeta». Una obra
 * que pasa por B2 puede traer las dos: se guardó lo de B2, pero su carpeta de Drive no se pudo buscar.
 */
const buscarSuCarpeta = async (proyecto, enB2) => {
    // 2-ene-2027 · Ambas ventanas evitan hasta comprobar la liga si se trabaja con lo registrado.
    if (driveNoEntra()) return null;
    const recuperarHistorico = taller2027SinDrive() && !esObraDe2027(proyecto) && modoCopiaDrive() !== 'solo';
    if ((proyecto.drive_folder_id || enB2) && !(recuperarHistorico && await faltaCarpetaHistorica(proyecto))) return null;
    const resultado = await conLimiteDeDrive(
        googleDriveService.sincronizarProyecto(proyecto),
        { success: false, message: 'Drive no contestó a tiempo' }
    );
    return { encontrada: resultado.success, sinRevisar: Boolean(modoCopiaDrive()) && (!seReviso(resultado) || resultado.sinRevisar === true) };
};

const SOLO_LO_GUARDADO = 'No se pudo revisar su carpeta en Drive: se muestran los planos que ya estaban registrados.';
// 11-dic-2026 · Las ventanas dan un segundo a la comprobación extra de la liga histórica.
const faltaCarpetaHistorica = async (proyecto) => {
    if (!proyecto.drive_folder_id) return true;
    const control = new AbortController();
    let espera;
    const tope = new Promise((_, rechazar) => {
        espera = setTimeout(() => {
            control.abort();
            rechazar(new Error('La comprobación de la liga histórica tardó demasiado.'));
        }, 1000);
    });
    try {
        return !(await Promise.race([
            carpetaDriveViva(proyecto.drive_folder_id, { aceptar404: true, signal: control.signal }), tope
        ]));
    } catch {
        console.warn('⚠️ [Producción B2] No se pudo revisar la liga histórica de Drive.');
        return false;
    } finally {
        clearTimeout(espera);
    }
};

/**
 * GET /api/produccion/:id/archivos
 * Obtener archivos de Drive de un proyecto
 */
export const obtenerArchivosDrive = async (req, res) => {
    try {
        const { id } = req.params;

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        // Si no tiene carpeta de Drive, intentar buscarla. N.º 38: una obra de 2027 con TALLER_PRODUCCION_B2 no se busca en
        // Drive; sus listas las guarda la revisión de cada 10 minutos (y la subida, en el momento).
        // 11-dic-2026 · Los PDF guardados siguen visibles mientras se intenta recuperar la liga histórica.
        const enB2 = vaAB2(proyecto);
        // 2-ene-2027 · Cuando no hay revisión, se conservan las listas de la obra.
        const revision = await buscarSuCarpeta(proyecto, enB2);
        if (revision) {
            const { encontrada, sinRevisar } = revision;
            const conGuardados = sinRevisar && [proyecto.archivos_manufactura, proyecto.archivos_herreria].some((l) => l?.length);
            if (!encontrada && !enB2 && !conGuardados) {
                return res.json({
                    success: true,
                    data: {
                        tieneManufactura: false,
                        tieneHerreria: false,
                        archivos: { manufactura: [], herreria: [] },
                        mensaje: 'No se encontró carpeta en Drive para este proyecto'
                    }
                });
            }
            if (encontrada) await proyecto.reload();
        }

        const marcados = planosPorServidor(proyecto, req.terminal);
        res.json({
            success: true,
            data: {
                tieneManufactura: proyecto.tiene_manufactura,
                tieneHerreria: proyecto.tiene_herreria,
                // N.º 38: los PDF de B2 van sin liga (esta ruta es pública): la terminal los pide a /terminal/:id/plano
                // con su código propio. Los de Drive, tal cual.
                archivos: {
                    manufactura: marcados.archivos_manufactura || proyecto.archivos_manufactura || [],
                    herreria: marcados.archivos_herreria || proyecto.archivos_herreria || []
                },
                ultimaSincronizacion: proyecto.drive_sync_at,
                carpetaId: proyecto.drive_folder_id,
                // Solo con TALLER_PRODUCCION_B2 y una obra de 2027 (apagada, la respuesta de siempre)
                ...(vaAB2(proyecto) ? { almacen: 'b2' } : {})
            }
        });
    } catch (error) {
        console.error('Error al obtener archivos de Drive:', error);
        res.status(500).json({
            success: false,
            message: 'Error al obtener archivos de Drive',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/:id/sincronizar-drive
 * Forzar sincronización con Drive de un proyecto
 */
export const sincronizarProyectoDrive = async (req, res) => {
    // 2-ene-2027 · Tampoco hay revisión de carpetas a petición de la pantalla.
    if (driveNoEntra()) return res.json({ success: false, message: 'La revisión de Drive está apagada.' });
    try {
        const { id } = req.params;

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        const resultado = await googleDriveService.sincronizarProyecto(proyecto);

        if (resultado.success) {
            await proyecto.reload();

            // El "Sync Drive" a mano también avisa lo que apareció en la carpeta:
            // si no, el aviso dependería de cuándo corra el job.
            const nuevos = resultado.nuevos;
            if (nuevos && (nuevos.manufactura.length > 0 || nuevos.herreria.length > 0)) {
                await avisarArchivosNuevos({
                    proyecto: proyecto.nombre,
                    manufactura: nuevos.manufactura,
                    herreria: nuevos.herreria
                }).catch(err => console.error('⚠️ No se pudo avisar al grupo:', err.message));
            }

            // Un ticket que entró a la carpeta a mano (porque falló la subida desde
            // el sistema) también se avisa: si no, la salida de almacén pasa callada.
            for (const ticket of (nuevos?.tickets || [])) {
                await avisarTicketSubido({ proyecto: proyecto.nombre })
                    .catch(err => console.error(`⚠️ No se pudo avisar el ticket ${ticket}:`, err.message));
            }
        }

        res.json({
            success: resultado.success,
            data: resultado,
            proyecto: {
                id: proyecto.id,
                nombre: proyecto.nombre,
                tieneManufactura: proyecto.tiene_manufactura,
                tieneHerreria: proyecto.tiene_herreria,
                archivos: {
                    manufactura: proyecto.archivos_manufactura || [],
                    herreria: proyecto.archivos_herreria || []
                }
            }
        });
    } catch (error) {
        console.error('Error al sincronizar con Drive:', error);
        res.status(500).json({
            success: false,
            message: 'Error al sincronizar con Drive',
            error: error.message
        });
    }
};

/**
 * POST /api/produccion/sincronizar-drive
 * Sincronizar todos los proyectos activos con Drive
 */
export const sincronizarTodosDrive = async (req, res) => {
    // 2-ene-2027 · Tampoco hay revisión de carpetas a petición de la pantalla.
    if (driveNoEntra()) return res.json({ success: false, message: 'La revisión de Drive está apagada.' });
    try {
        console.log('🔄 Iniciando sincronización masiva con Drive...');

        const proyectos = await ProduccionProyecto.findAll({
            where: {
                activo: true,
                etapa_actual: { [Op.notIn]: ['completado', 'pendiente'] }
            }
        });

        console.log(`📊 Proyectos a sincronizar: ${proyectos.length}`);

        const resultados = {
            total: proyectos.length,
            exitosos: 0,
            fallidos: 0,
            detalles: []
        };

        for (const proyecto of proyectos) {
            const resultado = await googleDriveService.sincronizarProyecto(proyecto);

            if (resultado.success) {
                resultados.exitosos++;
            } else {
                resultados.fallidos++;
            }

            resultados.detalles.push({
                proyecto: proyecto.nombre,
                ...resultado
            });
        }

        console.log(`✅ Sincronización completada: ${resultados.exitosos} exitosos, ${resultados.fallidos} fallidos`);

        res.json({
            success: true,
            data: resultados
        });
    } catch (error) {
        console.error('Error en sincronización masiva:', error);
        res.status(500).json({
            success: false,
            message: 'Error en sincronización masiva',
            error: error.message
        });
    }
};

// TAL-06 (10-dic-2026): se pide Ventas mientras se lee producción y se permite abrir sus archivos al juntarlos.
const pedirVentasDelTablero = async (proyecto) => {
    const nombre = proyecto.nombre;
    const anio = anioDeObra(proyecto);
    const obraId = await obraIdParaVentas(proyecto.id);
    return listarArchivosObraVentas({ obraId, nombre, anio }, { anotar: false });
};

const conVentasDelTablero = async (data, promesaVentas) => {
    if (!promesaVentas) return data;
    try {
        const ventas = await promesaVentas;
        const unida = {
            ...data,
            archivos: [...data.archivos, ...ventas.archivos],
            ocultos: data.ocultos + ventas.ocultos,
            ...(ventas.aviso ? { avisoVentas: ventas.aviso } : {})
        };
        permitirArchivosVentas(ventas.archivos);
        return unida;
    } catch {
        return { ...data, avisoVentas: ventasSinRespuesta().aviso };
    }
};

/**
 * GET /api/produccion/:id/carpeta
 * Contenido de la carpeta de PRODUCCION del proyecto: planos de manufactura y
 * herrería, tickets de almacén y lo demás que haya, agrupado por categoría.
 *
 * Es lo que ve almacén/calidad al dar click a un proyecto en el dashboard.
 * Quedan fuera el pedido, lo que trae importes y los formatos de cierre.
 */
export const obtenerCarpetaProduccion = async (req, res) => {
    try {
        const { id } = req.params;

        const proyecto = await ProduccionProyecto.findByPk(id);

        if (!proyecto) {
            return res.status(404).json({
                success: false,
                message: 'Proyecto no encontrado'
            });
        }

        // TAL-06 (10-dic-2026): atender la falla de Ventas aunque producción salga antes de juntar las listas.
        const promesaVentas = archivosVentasEncendida() && req.query?.ventas === '1' && esObraDe2027(proyecto)
            ? pedirVentasDelTablero(proyecto).catch(ventasSinRespuesta)
            : null;

        // N.º 38 · obra de 2027 con TALLER_PRODUCCION_B2: su carpeta es la de B2 (no se busca en Drive)
        const enB2 = vaAB2(proyecto);

        // Si todavía no se le conoce carpeta, se intenta ubicar en Drive.
        // 11-dic-2026 · Una obra antigua puede mostrar Drive y B2 aunque su liga se haya perdido.
        let guardados = [];
        // 2-ene-2027 · Cuando no hay revisión, se conservan las listas de la obra.
        const revision = await buscarSuCarpeta(proyecto, enB2);
        if (revision) {
            const { encontrada, sinRevisar } = revision;
            if (encontrada) await proyecto.reload();
            // En B2, si llegó hasta aquí con una liga, es que ya no sirve (faltaCarpetaHistorica).
            if (sinRevisar && (enB2 || !proyecto.drive_folder_id)) guardados = planosGuardados(proyecto);
        } else if (!driveNoEntra() && enB2 && !proyecto.drive_folder_id && modoCopiaDrive() === 'solo') {
            guardados = planosGuardados(proyecto); // ya no se busca en Drive
        }

        const datosProyecto = {
            id: proyecto.id,
            nombre: proyecto.nombre,
            cliente: proyecto.cliente,
            descripcion: proyecto.descripcion,
            tipo_proyecto: proyecto.tipo_proyecto,
            etapa_actual: proyecto.etapa_actual,
            fecha_limite: proyecto.fecha_limite,
            fecha_entrada: proyecto.fecha_entrada,
            pausado: proyecto.pausado,
            pausado_motivo: proyecto.pausado_motivo,
            es_premium: proyecto.es_premium,
            es_extensivo: proyecto.es_extensivo,
            tiene_manufactura: proyecto.tiene_manufactura,
            tiene_herreria: proyecto.tiene_herreria,
            manufactura_completado: proyecto.manufactura_completado,
            herreria_completado: proyecto.herreria_completado,
            drive_sync_at: proyecto.drive_sync_at
        };

        // 2-ene-2027 · Solo la ventana de la obra pide Ventas. No se consulta la copia al cargar el tablero.
        const ventana = req.query?.ventas === '1';
        const sinLigas = avisosSinDrive() && modoCopiaDrive() === 'solo';
        const conCopia = ventana && sinLigas && driveNoEntra();
        if (enB2) {
            // Lo de B2 con la misma forma que lo de Drive (y lo de Drive primero, si Operación le ligó carpeta)
            const { archivos, ocultos, aviso, avisoDrive, copiaDel } = await listarCarpetaB2(proyecto, { ventana });
            guardados = guardados.filter((g) => !archivos.some((a) => a.id === g.id));
            return res.json({
                success: true,
                data: await conVentasDelTablero({
                    proyecto: datosProyecto,
                    carpeta: {
                        id: proyecto.drive_folder_id || null,
                        nombre: proyecto.nombre,
                        link: !sinLigas && proyecto.drive_folder_id ? `https://drive.google.com/drive/folders/${proyecto.drive_folder_id}` : null,
                        almacen: 'b2'
                    },
                    archivos: [...guardados.map((a) => ({ ...a, almacen: 'drive' })), ...archivos],
                    ocultos,
                    ...(aviso ? { aviso } : {}),
                    ...(guardados.length ? { avisoDrive: SOLO_LO_GUARDADO } : avisoDrive ? { avisoDrive } : {}),
                    ...(conCopia && avisoDrive ? { lecturaIncompleta: true } : {}),
                    ...(copiaDel ? { copiaDel } : {})
                }, promesaVentas)
            });
        }

        // 2-ene-2027 · Los PDF registrados se ven con o sin liga. Abrirlos conserva sus permisos de siempre.
        if (driveNoEntra() && !proyecto.drive_folder_id) guardados = planosGuardados(proyecto, sinLigas);
        if (!proyecto.drive_folder_id) {
            return res.json({
                success: true,
                data: await conVentasDelTablero({
                    proyecto: datosProyecto,
                    carpeta: null,
                    archivos: guardados,
                    ocultos: 0,
                    // `avisoDrive` lo enseñan la ventana de la obra y la del calendario; `mensaje`, solo la primera.
                    ...(guardados.length ? (driveNoEntra() ? {} : { avisoDrive: SOLO_LO_GUARDADO }) : { mensaje: 'Este proyecto todavía no tiene carpeta en Drive' })
                }, promesaVentas)
            });
        }

        // 2-ene-2027 · También las obras antiguas sin carpeta nueva pueden tener planos en la copia.
        const { archivos, ocultos, copiaDel, avisoDrive } = await planosDeVentana(proyecto, { ventana });

        res.json({
            success: true,
            data: await conVentasDelTablero({
                proyecto: datosProyecto,
                carpeta: {
                    id: proyecto.drive_folder_id,
                    nombre: proyecto.nombre,
                    link: sinLigas ? null : `https://drive.google.com/drive/folders/${proyecto.drive_folder_id}`
                },
                archivos,
                ocultos,
                ...(avisoDrive ? { avisoDrive, lecturaIncompleta: true } : {}),
                ...(copiaDel ? { copiaDel } : {})
            }, promesaVentas)
        });
    } catch (error) {
        console.error('Error al obtener la carpeta de producción:', error);
        res.status(500).json({
            success: false,
            message: 'Error al obtener la carpeta del proyecto',
            error: error.message
        });
    }
};

/**
 * GET /api/produccion/terminal/:id/plano?archivo=<id de B2>
 * N.º 38 (junta del 5-dic) · Un plano de una obra de 2027 guardado en B2, para la terminal. La ruta es de la terminal (sin
 * sesión): pasa por codigoDeTerminal y aquí se exige un código PROPIO (TERMINAL_CODIGOS) de manufactura o herrería; los de
 * fábrica están en el repo público y no cuentan, aunque la fase A los deje pasar. Solo abre un plano que está en la lista
 * de ESA área de ESA obra (lo mismo que la terminal enseña). Se sirve desde el servidor: nunca sale una liga que abra el
 * PDF sin el código. Apagada (TALLER_PRODUCCION_B2): 404.
 * 23-dic-2026 · Con COPIA_DRIVE también abre los planos de Drive de esa misma lista (los de `porServidor`).
 */
export const AREAS_VEN_PLANOS = ['manufactura', 'herreria'];
const esIdDeObra = (texto) => /^\d{1,10}$/.test(texto) && Number(texto) >= 1 && Number(texto) <= 0x7fffffff;
export const verPlanoTerminal = async (req, res) => {
    const noEsta = () => res.status(404).json({ success: false, message: 'Plano no disponible' });
    try {
        if (!produccionB2Encendida() && !modoCopiaDrive()) return res.status(404).json({ success: false, message: 'No existe' });
        const t = req.terminal;
        const archivoId = String(req.query?.archivo ?? '');
        const id = leerIdB2(archivoId);
        const deDrive = !id && Boolean(modoCopiaDrive());
        if (!veSusPlanos(t)) {
            return res.status(403).json({
                success: false,
                codigo: 'PLANO_SIN_CODIGO',
                message: `Para abrir los planos${deDrive ? '' : ' de 2027'}, esta pantalla necesita el código nuevo de su área. Avisa a administración.`
            });
        }
        if ((modoCopiaDrive() || driveNoEntra()) && !esIdDeObra(req.params.id)) return noEsta();
        // 2-ene-2027 · Si el renglón se recorrió, su plano de B2 sigue en la carpeta de antes. Manda la lista de la obra (abajo).
        const deOtroRenglon = !deDrive && driveNoEntra() && id && id.proyectoId !== Number(req.params.id);
        if (!deDrive && (!id || !produccionB2Encendida() || (id.proyectoId !== Number(req.params.id) && !deOtroRenglon))) return noEsta();
        const proyecto = await ProduccionProyecto.findByPk(deDrive || deOtroRenglon ? req.params.id : id.proyectoId);
        const lista = t.area === 'herreria' ? proyecto?.archivos_herreria : proyecto?.archivos_manufactura;
        if (!proyecto || !(lista || []).some((a) => a?.id === archivoId && (a.almacen === 'b2') !== deDrive)) return noEsta();
        const archivo = deDrive
            ? await obtenerArchivoProduccion(archivoId, { heicEnVista: true })
            : await abrirArchivoB2(archivoId, deOtroRenglon ? {} : { buscarProyecto: async () => proyecto });
        if (!archivo) return noEsta();

        // Algunos PDF están en Drive sin su tipo (los del escáner): la pantalla los abre por su nombre.
        const esPdf = deDrive && /\.pdf$/i.test(archivo.nombre);
        res.setHeader('Content-Type', esPdf ? 'application/pdf' : archivo.mimeType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`);
        res.setHeader('Cache-Control', 'private, max-age=300');
        if (deDrive) res.setHeader('X-Content-Type-Options', 'nosniff');
        cuidarRespuestaDeCopia(res, archivo);
        archivo.stream.on('error', (error) => {
            console.error(`Error al transmitir un plano de ${deDrive ? 'Drive' : 'B2'} a la terminal:`, error.message);
            if (!res.headersSent) res.status(500).end();
            else cerrarAMedias(res);
        });
        archivo.stream.pipe(res);
    } catch (error) {
        // 2-ene-2027 · La terminal puede volver a pedir el plano si la copia está ocupada o se cortó la red.
        if (avisosSinDrive()) {
            const estado = error.temporal ? error.estado : error.status;
            const pasajero = error.codigo === 'RED' || error.motivo === 'ocupado' || [408, 429, 502, 503, 504].includes(estado)
                || (error.temporal && estado == null && error.motivo !== 'sin configurar');
            if (!res.headersSent) res.status(pasajero ? 503 : 500).json({ success: false, message: 'No se pudo abrir el plano' });
            return;
        }
        console.error('Error en verPlanoTerminal:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'No se pudo abrir el plano' });
    }
};

/**
 * GET /api/produccion/carpeta/archivo/:archivoId
 * Servir un archivo de la carpeta de producción, solo para verlo (nunca como
 * descarga). El servicio valida que cuelgue de PRODUCCION y que no sea excluido.
 */
export const obtenerArchivoCarpetaProduccion = async (req, res) => {
    try {
        const { archivoId } = req.params;

        // TAL-06 (10-dic): esta ruta también abre los archivos de Ventas que mostró el tablero.
        if (archivosVentasEncendida() && leerIdVentas(archivoId)) return responderArchivoVentas(archivoId, res);

        // N.º 38 · un id «b2_…» con TALLER_PRODUCCION_B2 es un PDF de B2 de una obra de 2027; lo demás, Drive como siempre
        const archivo = leerIdB2(archivoId) && produccionB2Encendida()
            ? await abrirArchivoB2(archivoId)
            : await obtenerArchivoProduccion(archivoId);

        if (!archivo) {
            return res.status(404).json({
                success: false,
                message: 'Archivo no disponible'
            });
        }

        res.setHeader('Content-Type', archivo.mimeType || 'application/octet-stream');
        res.setHeader(
            'Content-Disposition',
            `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`
        );
        res.setHeader('Cache-Control', 'private, max-age=300');
        cuidarRespuestaDeCopia(res, archivo);

        archivo.stream.on('error', (error) => {
            console.error('Error al transmitir archivo de producción:', error);
            if (!res.headersSent) res.status(500).end();
            else cerrarAMedias(res);
        });

        archivo.stream.pipe(res);
    } catch (error) {
        console.error('Error en obtenerArchivoCarpetaProduccion:', error);
        if (!res.headersSent) {
            res.status(500).json({
                success: false,
                message: 'Error al obtener el archivo',
                error: error.message
            });
        }
    }
};
