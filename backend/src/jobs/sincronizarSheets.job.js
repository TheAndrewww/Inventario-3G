/**
 * Job de sincronización automática con Google Sheets
 * Mantiene la base de datos actualizada para que la vista TV
 * siempre muestre datos frescos, sin depender de que alguien
 * abra el dashboard principal.
 */

import produccionSheetsService from '../services/produccionSheets.service.js';
import { revisarAdelantos } from '../services/fechaInstalacion.service.js';
import { anotarCorrida } from '../utils/agendaPlanta.js';
// 10-dic-2026 · El Índice histórico y la agenda de Operación tienen resultados independientes.
import { taller2027SinDrive } from '../config/taller2027.js';
import { vueltaObrasOperacion } from '../services/obrasOperacion.service.js';

export const refrescarTaller2027 = async ({
    leerIndice = () => produccionSheetsService.sincronizarConDB(null, { soloHistorico: true }),
    leerObras = vueltaObrasOperacion,
    revisarFechas = revisarAdelantos
} = {}) => {
    const indice = async () => {
        try {
            const r = await leerIndice();
            return r ?? null;
        } catch {
            console.warn('⚠️ [Taller] No se pudo actualizar el Índice histórico.');
            return null;
        }
    };
    const operacion = async () => {
        const obras = await leerObras().catch(() => {
            console.warn('⚠️ [Taller] No se pudieron actualizar los pedidos de Operación.');
            return null;
        });
        // Primero los pedidos, para que la agenda ya encuentre las altas de esta vuelta.
        const agenda = await revisarFechas().catch(() => {
            console.warn('⚠️ [Taller] No se pudieron actualizar las fechas de la agenda.');
            return null;
        });
        return { obras, agenda };
    };
    const [historico, { obras, agenda }] = await Promise.all([indice(), operacion()]);
    return {
        lecturas: {
            indice: historico?.meses?.length ? 'leido' : historico ? 'sin_meses' : 'fallo',
            pedidos: obras ? 'leido' : 'fallo',
            libro: !obras || obras.libroFalta !== false ? 'fallo' : obras.sinBloque ? 'parcial' : 'leido',
            agenda: agenda?.agendaLeida ? 'leida' : agenda ? 'sin_meses' : 'fallo'
        },
        creados: obras?.nuevas ?? 0,
        actualizados: obras?.actualizadas ?? 0,
        // 11-dic-2026 · El corte también informa las diferencias del Índice histórico y del Libro.
        ...(historico?.diferencias || obras?.diferencias ? {
            diferenciasEtapa: (historico?.diferencias?.length ?? 0) + (obras?.diferencias ?? 0)
        } : {})
    };
};

let refrescoEnCurso = null;

/**
 * Sincronizar proyectos desde Google Sheets a la base de datos
 */
export const sincronizarSheetsAutomatico = async () => {
    // 10-dic-2026 · Las peticiones simultáneas esperan la misma vuelta completa.
    if (taller2027SinDrive()) {
        anotarCorrida('pla-calendario-5min');
        refrescoEnCurso ||= refrescarTaller2027().finally(() => { refrescoEnCurso = null; });
        return refrescoEnCurso;
    }
    console.log('📊 [Sheets Job] Sincronizando con Google Sheets...');
    anotarCorrida('pla-calendario-5min'); // D3 · PLA-13: la agenda dice cuándo corrió

    try {
        const resultado = await produccionSheetsService.sincronizarConDB();

        console.log(`✅ [Sheets Job] Sincronización completada: ${resultado.creados} nuevos, ${resultado.actualizados} actualizados (${resultado.meses?.length || 1} meses)`);

        // Con la base al día, ¿algún proyecto se adelantó en el calendario a hoy o mañana?
        // Que falle no tumba la sincronización.
        try {
            await revisarAdelantos();
        } catch (e) {
            console.error('⚠️ [Sheets Job] No se pudieron revisar los adelantos del calendario:', e.message);
        }

        return resultado;
    } catch (error) {
        console.error('❌ [Sheets Job] Error en sincronización:', error.message);
        throw error;
    }
};

/**
 * Iniciar job periódico de sincronización con Sheets
 * @param {number} intervaloMinutos - Intervalo en minutos (default: 5)
 */
export const iniciarJobSincronizacionSheets = (intervaloMinutos = 5) => {
    console.log(`📅 Sincronización de Sheets programada cada ${intervaloMinutos} minutos`);

    // Ejecutar una vez al iniciar (después de 30s para dar tiempo al arranque)
    setTimeout(() => {
        console.log('🚀 Ejecutando primera sincronización automática de Sheets...');
        sincronizarSheetsAutomatico()
            .catch(err => console.error('Error en sincronización inicial de Sheets:', err.message));
    }, 30000);

    // Programar ejecución periódica
    const intervaloMs = intervaloMinutos * 60 * 1000;
    setInterval(() => {
        sincronizarSheetsAutomatico()
            .catch(err => console.error('Error en sincronización programada de Sheets:', err.message));
    }, intervaloMs);
};

export default {
    sincronizarSheetsAutomatico,
    iniciarJobSincronizacionSheets
};
