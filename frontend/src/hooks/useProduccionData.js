import { useState, useCallback, useEffect, useRef } from 'react';
import produccionService from '../services/produccion.service';
import { obtenerCalendarioActualPublico, obtenerCalendarioMesPublico } from '../services/calendario.service';
import { flattenProyectos, aplicarFechasCalendario, calcularDiasHabiles, getHoyStr, ponerFestivosNegocio } from '../utils/produccion';
import toast from 'react-hot-toast';
// 12-dic-2026 · Taller deja de sondear cuando el Inicio oculta su pestaña.
import { marco } from '../marco/enMarco.js';

/**
 * Hook para gestionar datos del dashboard de producción
 * Compartido entre DashboardProduccionPage y DashboardProduccionTVPage
 * 
 * @param {object} options
 * @param {boolean} options.autoSync - Sincronizar con Sheets al cargar (default: false)
 * @param {number} options.refreshInterval - Intervalo de refresh en ms (default: 60000)
 * @param {boolean} options.isPublic - Usar endpoint público (default: false)
 */
export const useProduccionData = ({
    autoSync = false,
    refreshInterval = 60000,
    isPublic = false
} = {}) => {
    const [proyectos, setProyectos] = useState([]);
    const [estadisticas, setEstadisticas] = useState({});
    const [loading, setLoading] = useState(true);
    const [sincronizando, setSincronizando] = useState(false);
    const [ultimaSync, setUltimaSync] = useState(null);
    // 10-dic-2026 · El texto de «Traer obras» sigue la bandera del servidor.
    const [traerDesdeOperacion, setTraerDesdeOperacion] = useState(false);
    // 2-ene-2027 · Solo el servidor sabe si aún se pueden actualizar las carpetas.
    const [driveNoEntra, setDriveNoEntra] = useState(false);
    // 11-dic-2026 · Solo el tablero autorizado recibe la opción de revisar propuestas.
    const [correccionesTaller, setCorreccionesTaller] = useState(false);

    const mountedRef = useRef(true);
    // 12-dic-2026 · Se recuerda la primera carga, incluso si devuelve una lista vacía.
    const cargaMarco = useRef('sin-iniciar');

    /**
     * Obtiene las citas del calendario y las aplica a una lista de proyectos.
     * Retorna los proyectos con fecha_limite actualizada según el calendario.
     */
    const aplicarCalendarioAProyectos = useCallback(async (proys) => {
        // 12-dic-2026 · La lectura puede quedar en pausa entre un mes y el siguiente.
        if (marco.pausado()) return proys;
        try {
            const calResponse = await obtenerCalendarioActualPublico();
            if (marco.pausado()) return proys;
            const operativo = calResponse?.mesOperativo;
            if (calResponse?.success && (operativo || calResponse?.data?.proyectos?.length)) {
                const now = new Date();
                const mexicoOffset = -6 * 60;
                const mexicoTime = new Date(now.getTime() + (now.getTimezoneOffset() + mexicoOffset) * 60 * 1000);
                // 10-dic-2026 · Las pestañas vecinas se calculan desde el mes de México que leyó /actual.
                const meses = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
                const mesIdx0 = operativo ? meses.indexOf(operativo.mes) : mexicoTime.getMonth();
                const anio = operativo?.anio ?? mexicoTime.getFullYear();
                const mes = mesIdx0 + 1;
                const leerVecino = delta => obtenerCalendarioMesPublico(meses[(mesIdx0 + delta + 12) % 12],
                    operativo ? { anio: anio + Math.floor((mesIdx0 + delta) / 12) } : undefined);

                // Citas del mes actual + la cola cruzada que el sheet coloca al
                // inicio de la pestaña del mes siguiente (ej. 29/30 de junio viven
                // en la pestaña JULIO). Sin esto, las citas de fin de mes no se
                // encuentran y producción muestra la fecha cruda de la hoja.
                let citas = [...(calResponse.data.proyectos || [])];
                // Citas de meses futuros: se aplican SOLO a proyectos cuyo Índice
                // no trae fecha máxima (col D = "-"), para que no queden con un
                // residuo viejo cuando su cita real vive en un mes posterior.
                let citasFuturas = [];
                try {
                    const nextResp = await leerVecino(1);
                    const proysNext = nextResp?.data?.proyectos || [];
                    // Cola que pertenece al mes actual (mesIndex resuelto por el backend)
                    const extra = proysNext.filter(cp => cp.mesIndex === mesIdx0);
                    if (extra.length) citas = citas.concat(extra);
                    // Citas que sí pertenecen al mes siguiente (no son cola cruzada)
                    citasFuturas = proysNext.filter(cp => cp.mesIndex !== mesIdx0);
                } catch (e) {
                    console.warn('⚠️ No se pudo cargar la cola del mes siguiente:', e.message);
                }

                // Citas del mes anterior: NO cambian fecha_limite, solo sirven para
                // detectar proyectos que ya se instalaron el mes pasado y siguen
                // colgados en Preparados sin cerrar (al cambiar de pestaña se
                // perderían de vista).
                let citasPasadas = [];
                // 12-dic-2026 · Si se ocultó mientras leíamos el mes siguiente, la próxima carga lee el resto.
                if (marco.pausado()) return proys;
                try {
                    const prevResp = await leerVecino(-1);
                    const proysPrev = prevResp?.data?.proyectos || [];
                    citasPasadas = proysPrev.filter(cp => cp.mesIndex !== mesIdx0);
                    // La semana que cruza de mes también puede vivir en la pestaña del mes
                    // ANTERIOR (27-sep → 3-oct está en SEPTIEMBRE): esas citas son del mes
                    // actual y cuentan como cualquier otra.
                    const colaPrevia = proysPrev.filter(cp => cp.mesIndex === mesIdx0);
                    if (colaPrevia.length) citas = citas.concat(colaPrevia);
                } catch (e) {
                    console.warn('⚠️ No se pudo cargar el calendario del mes anterior:', e.message);
                }

                // Guardar la fecha original (usar la que ya tenía si es re-aplicación)
                let result = proys.map(p => ({
                    ...p,
                    fecha_limite_original: p.fecha_limite_original || p.fecha_limite,
                    // Restaurar fecha_limite original antes de re-aplicar para evitar drift
                    fecha_limite: p.fecha_limite_original || p.fecha_limite,
                    _fechaCalendario: false
                }));

                result = aplicarFechasCalendario(result, citas, anio, mes, citasFuturas, citasPasadas);

                // Recalcular diasRestantes para proyectos con fecha del calendario
                const hoy = getHoyStr();
                result = result.map(p => {
                    if (p._fechaCalendario && p.fecha_limite) {
                        return { ...p, diasRestantes: calcularDiasHabiles(hoy, p.fecha_limite) };
                    }
                    return p;
                });

                console.log(`📅 Fechas del calendario aplicadas (${anio}-${String(mes).padStart(2, '0')})`);
                return result;
            } else {
                console.log('ℹ️ No hay proyectos en el calendario este mes');
            }
        } catch (calError) {
            console.warn('⚠️ No se pudo cargar calendario para fechas:', calError.message);
        }
        return proys;
    }, []);

    // Cargar datos del dashboard
    const cargarDatos = useCallback(async (sondeo = false) => {
        // 12-dic-2026 · No inicia otra lectura si el marco está oculto o la sesión venció.
        if (marco.pausado()) return;
        // 12-dic-2026 · Solo la primera lectura visible puede abrir un aviso de datos.
        const primeraCarga = sondeo !== true && cargaMarco.current === 'sin-iniciar';
        if (primeraCarga) cargaMarco.current = 'iniciada';
        try {
            setLoading(true);
            const response = isPublic
                ? await produccionService.obtenerDashboardPublico()
                : await produccionService.obtenerDashboard();

            if (response.success && mountedRef.current) {
                setTraerDesdeOperacion(response.data.taller2027SinDrive === true);
                setDriveNoEntra(response.data.driveNoEntra === true);
                setCorreccionesTaller(response.data.correccionesTaller === true);
                // C9 · PLA-07: festivos del negocio que manda el servidor (si no manda, solo los oficiales)
                ponerFestivosNegocio(response.data.calendarioLaboral?.festivosNegocio);
                let proys = flattenProyectos(response.data.resumen);

                // Integrar fechas del calendario (silencioso, no bloquea si falla)
                proys = await aplicarCalendarioAProyectos(proys);

                setProyectos(proys);
                setEstadisticas(response.data.estadisticas);
                // 12-dic-2026 · Cualquier lectura correcta puede recuperar la carga inicial.
                if (!isPublic && mountedRef.current) {
                    cargaMarco.current = 'con-datos';
                    marco.cargaRecuperada();
                }
            } else if (!isPublic && mountedRef.current && primeraCarga && cargaMarco.current !== 'con-datos') {
                marco.falloDeCarga('datos-produccion');
            }
        } catch (error) {
            console.error('Error al cargar dashboard:', error);
            if (!isPublic) {
                // 12-dic-2026 · El 401 tiene su aviso de sesión y el sondeo conserva los datos anteriores.
                if (mountedRef.current && primeraCarga && cargaMarco.current !== 'con-datos' && error.response?.status !== 401) {
                    marco.falloDeCarga('datos-produccion');
                }
                toast.error('Error al cargar el dashboard');
            }
        } finally {
            if (mountedRef.current) {
                setLoading(false);
            }
        }
    }, [isPublic, aplicarCalendarioAProyectos]);

    // Sincronizar con Google Sheets
    const sincronizarSheets = useCallback(async () => {
        // 12-dic-2026 · La sincronización espera a que se muestre Taller.
        if (marco.pausado()) return;
        try {
            setSincronizando(true);
            const response = await produccionService.sincronizarConSheets();
            // 10-dic-2026 · Un fallo del Libro se muestra aunque los pedidos sí se hayan importado.
            const lecturas = response.data?.lecturas;
            // 11-dic-2026 · Avisar al traer obras si quedó una diferencia para revisar.
            const diferencias = response.data?.diferenciasEtapa;
            if (diferencias > 0 && mountedRef.current) {
                toast(diferencias === 1 ? 'Hay una diferencia de etapa para revisar.' : `Hay ${diferencias} diferencias de etapa para revisar.`);
            }
            if (lecturas && mountedRef.current) {
                const estados = { fallo: 'sin leer', sin_meses: 'sin meses', parcial: 'lectura parcial' };
                const estado = (valor) => estados[valor] || 'leído';
                const historico = lecturas.indice === 'leido' ? ' · Índice histórico leído' : '';
                const mensaje = `Pedidos ${estado(lecturas.pedidos)} · Libro ${estado(lecturas.libro)} · Agenda ${estado(lecturas.agenda)}${historico}`;
                if (lecturas.pedidos === 'leido' && lecturas.libro === 'leido') {
                    toast.success(`${mensaje}. ${response.data.creados} nuevas, ${response.data.actualizados} actualizadas.`);
                    setUltimaSync(new Date());
                } else {
                    toast.error(mensaje);
                }
                await cargarDatos();
                return;
            }
            if (response.success && mountedRef.current) {
                const mesesInfo = response.data.meses?.length > 1 ? ` (${response.data.meses.length} meses)` : '';
                toast.success(
                    `Sincronizado${mesesInfo}: ${response.data.creados} nuevos, ${response.data.actualizados} actualizados`
                );
                setUltimaSync(new Date());
                await cargarDatos();
            }
        } catch (error) {
            console.error('Error al sincronizar:', error);
            toast.error('Error al sincronizar con Google Sheets');
        } finally {
            if (mountedRef.current) {
                setSincronizando(false);
            }
        }
    }, [cargarDatos]);

    // Sincronizar con Google Drive
    const sincronizarDrive = useCallback(async () => {
        // 12-dic-2026 · La lectura de Drive también espera a que se muestre Taller.
        if (marco.pausado()) return;
        try {
            setSincronizando(true);
            toast.loading('Sincronizando con Drive...', { id: 'sync-drive' });

            const response = await produccionService.sincronizarTodosDrive();

            if (response?.success && mountedRef.current) {
                toast.success(
                    `Drive actualizado: ${response.data.exitosos} proyectos procesados`,
                    { id: 'sync-drive' }
                );
                await cargarDatos();
            } else {
                toast.error('Error al sincronizar con Drive', { id: 'sync-drive' });
            }
        } catch (error) {
            console.error('Error al sincronizar Drive:', error);
            toast.error('Error de conexión con Drive', { id: 'sync-drive' });
        } finally {
            if (mountedRef.current) {
                setSincronizando(false);
            }
        }
    }, [cargarDatos]);

    // Completar etapa de un proyecto
    const completarEtapa = useCallback(async (proyectoId) => {
        try {
            const response = await produccionService.completarEtapa(proyectoId);
            if (response.success) {
                toast.success(response.message);
                await cargarDatos();
            }
        } catch (error) {
            console.error('Error al completar etapa:', error);
            toast.error('Error al completar etapa');
        }
    }, [cargarDatos]);

    // Regresar a etapa anterior
    const regresarEtapa = useCallback(async (proyectoId) => {
        try {
            const response = await produccionService.regresarEtapa(proyectoId);
            if (response.success) {
                toast.success(response.message);
                await cargarDatos();
            }
        } catch (error) {
            console.error('Error al regresar etapa:', error);
            toast.error(error.response?.data?.message || 'Error al regresar etapa');
        }
    }, [cargarDatos]);

    // Regresar a producción la Manufactura de una obra cuya instalación falló
    const reabrirManufactura = useCallback(async (proyectoId) => {
        try {
            const response = await produccionService.reabrirManufactura(proyectoId);
            if (response.success) {
                toast.success(response.message);
                await cargarDatos();
            }
        } catch (error) {
            console.error('Error al reabrir manufactura:', error);
            toast.error(error.response?.data?.message || 'Error al regresar la manufactura a producción');
        }
    }, [cargarDatos]);

    // Crear nuevo proyecto
    const crearProyecto = useCallback(async (data) => {
        try {
            const response = await produccionService.crearProyecto(data);
            if (response.success) {
                toast.success('Proyecto creado exitosamente');
                await cargarDatos();
                return true;
            }
        } catch (error) {
            console.error('Error al crear proyecto:', error);
            toast.error('Error al crear proyecto');
        }
        return false;
    }, [cargarDatos]);

    // Completar sub-etapa de producción (manufactura o herrería)
    const completarSubEtapa = useCallback(async (proyectoId, subEtapa) => {
        try {
            const response = await produccionService.completarSubEtapa(proyectoId, subEtapa);
            if (response.success) {
                toast.success(response.message);
                await cargarDatos();
            }
        } catch (error) {
            console.error('Error al completar sub-etapa:', error);
            toast.error(error.response?.data?.message || 'Error al completar sub-etapa');
        }
    }, [cargarDatos]);

    // Pausar/reanudar proyecto
    const togglePausa = useCallback(async (proyectoId, motivo = '') => {
        try {
            const response = await produccionService.togglePausa(proyectoId, motivo);
            if (response.success) {
                toast.success(response.message);
                await cargarDatos();
            }
        } catch (error) {
            console.error('Error al pausar/reanudar proyecto:', error);
            toast.error('Error al pausar/reanudar proyecto');
        }
    }, [cargarDatos]);

    // Toggle etapa específica
    const toggleEtapa = useCallback(async (proyectoId, etapa, completado) => {
        try {
            const response = await produccionService.toggleEtapa(proyectoId, etapa, completado);
            if (response.success) {
                await cargarDatos();
                return true;
            }
        } catch (error) {
            console.error('Error al toggle etapa:', error);
            toast.error('Error al actualizar etapa');
            return false;
        }
    }, [cargarDatos]);

    // Efecto inicial y cleanup
    useEffect(() => {
        mountedRef.current = true;

        const inicializar = async () => {
            // 12-dic-2026 · Una pantalla abierta en segundo plano no sincroniza.
            if (marco.pausado()) return;
            if (autoSync) {
                setSincronizando(true);
                try {
                    await produccionService.sincronizarConSheets();
                    setUltimaSync(new Date());
                } catch (error) {
                    console.error('Error en sincronización automática:', error);
                } finally {
                    setSincronizando(false);
                }
            }
            await cargarDatos();
        };

        inicializar();

        // Auto-refresh completo (datos + calendario)
        const interval = setInterval(() => {
            // 12-dic-2026 · El sondeo evita tanto la sincronización como la lectura de datos.
            if (marco.pausado()) return;
            if (autoSync) {
                produccionService.sincronizarConSheets()
                    .then(() => setUltimaSync(new Date()))
                    .catch(console.error);
            }
            cargarDatos(true);
        }, refreshInterval);

        // Auto-refresh de solo calendario (cada 2 min, ligero)
        const CAL_REFRESH_MS = 2 * 60 * 1000;
        const calInterval = setInterval(async () => {
            // 12-dic-2026 · El calendario ligero sigue la misma pausa que el tablero.
            if (!mountedRef.current || marco.pausado()) return;
            try {
                const proysActuales = await new Promise(resolve => {
                    setProyectos(prev => { resolve(prev); return prev; });
                });
                if (!proysActuales?.length) return;

                const proysActualizados = await aplicarCalendarioAProyectos(proysActuales);

                // Solo actualizar state si alguna fecha cambió
                const cambio = proysActualizados.some((p, i) =>
                    p.fecha_limite !== proysActuales[i]?.fecha_limite ||
                    p._fechaCalendario !== proysActuales[i]?._fechaCalendario
                );
                if (cambio && mountedRef.current) {
                    console.log('🔄 Citas del calendario actualizadas (refresh automático)');
                    setProyectos(proysActualizados);
                }
            } catch (err) {
                console.warn('⚠️ Error en refresh de calendario:', err.message);
            }
        }, CAL_REFRESH_MS);

        // 12-dic-2026 · Al volver al Tablero se recarga una vez, sin repetir la sincronización inicial.
        const dejarDeEscuchar = marco.escuchar((evento) => {
            if (evento === 'visible') cargarDatos();
        });
        return () => {
            mountedRef.current = false;
            clearInterval(interval);
            clearInterval(calInterval);
            dejarDeEscuchar();
        };
    }, [autoSync, refreshInterval, cargarDatos, aplicarCalendarioAProyectos]);

    return {
        proyectos,
        estadisticas,
        loading,
        sincronizando,
        ultimaSync,
        traerDesdeOperacion,
        correccionesTaller,
        cargarDatos,
        sincronizarSheets,
        // 2-ene-2027 · El menú solo recibe las acciones disponibles.
        sincronizarDrive: driveNoEntra ? null : sincronizarDrive,
        completarEtapa,
        regresarEtapa,
        reabrirManufactura,
        completarSubEtapa,
        crearProyecto,
        togglePausa,
        toggleEtapa
    };
};

export default useProduccionData;
