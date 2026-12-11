import api from './api';
import publicApi from './publicApi';

/**
 * Obtener calendario del mes actual (requiere autenticación)
 */
export const obtenerCalendarioActual = async () => {
  try {
    const response = await api.get('/calendario/actual');
    return response.data;
  } catch (error) {
    console.error('Error al obtener calendario actual:', error);
    throw error;
  }
};

/**
 * Obtener calendario de un mes específico (requiere autenticación)
 * @param {string} mes - Nombre del mes en mayúsculas (ej: "NOVIEMBRE")
 */
// 10-dic-2026 · «Hoy» y los meses vecinos pueden indicar su año al servidor.
export const obtenerCalendarioMes = async (mes, params) => {
  try {
    const response = await api.get(`/calendario/mes/${mes}`, params ? { params } : undefined);
    return response.data;
  } catch (error) {
    console.error(`Error al obtener calendario del mes ${mes}:`, error);
    throw error;
  }
};

/**
 * Obtener proyectos de un día específico (requiere autenticación)
 * @param {string} mes - Nombre del mes en mayúsculas
 * @param {number} dia - Número del día
 */
export const obtenerProyectosDia = async (mes, dia) => {
  try {
    const response = await api.get(`/calendario/mes/${mes}/dia/${dia}`);
    return response.data;
  } catch (error) {
    console.error(`Error al obtener proyectos del día ${dia}:`, error);
    throw error;
  }
};

/**
 * Obtener distribución de equipos del mes (requiere autenticación)
 * @param {string} mes - Nombre del mes en mayúsculas
 */
// 10-dic-2026 · La tabla de equipos usa el mismo mes y año cuando el servidor los resuelve.
export const obtenerDistribucionEquipos = async (mes, params) => {
  try {
    const response = await api.get(`/calendario/mes/${mes}/equipos`, params ? { params } : undefined);
    return response.data;
  } catch (error) {
    console.error('Error al obtener distribución de equipos:', error);
    throw error;
  }
};

/**
 * Obtener la carpeta de VENTAS de un proyecto del calendario: datos del
 * proyecto + archivos de Drive, sin el pedido, los documentos con importes ni
 * los formatos de cierre (garantía, control de calidad, check).
 * @param {string} nombre - Nombre del proyecto tal como aparece en el calendario
 * @param {string} mes - Mes del calendario en mayúsculas (ej: "AGOSTO")
 */
export const obtenerCarpetaVentas = async (nombre, mes) => {
  try {
    const response = await api.get('/calendario/proyecto/ventas', {
      params: { nombre, mes }
    });
    return response.data;
  } catch (error) {
    console.error(`Error al obtener carpeta de ventas de "${nombre}":`, error);
    throw error;
  }
};

// ============================================
// VERSIONES PÚBLICAS (sin autenticación)
// ============================================

/**
 * Obtener calendario del mes actual (público, sin autenticación)
 */
export const obtenerCalendarioActualPublico = async () => {
  try {
    const response = await publicApi.get('/calendario/publico/actual');
    return response.data;
  } catch (error) {
    console.error('Error al obtener calendario actual público:', error);
    throw error;
  }
};

/**
 * Obtener calendario de un mes específico (público, sin autenticación)
 * @param {string} mes - Nombre del mes en mayúsculas (ej: "NOVIEMBRE")
 */
// 10-dic-2026 · Las TV mandan la misma consulta que el calendario privado.
export const obtenerCalendarioMesPublico = async (mes, params) => {
  try {
    const response = await publicApi.get(`/calendario/publico/mes/${mes}`, params ? { params } : undefined);
    return response.data;
  } catch (error) {
    console.error(`Error al obtener calendario público del mes ${mes}:`, error);
    throw error;
  }
};

/**
 * Obtener distribución de equipos del mes (público, sin autenticación)
 * @param {string} mes - Nombre del mes en mayúsculas
 */
// 10-dic-2026 · La TV usa la tabla del año elegido por el calendario de hoy.
export const obtenerDistribucionEquiposPublico = async (mes, params) => {
  try {
    const response = await publicApi.get(`/calendario/publico/mes/${mes}/equipos`, params ? { params } : undefined);
    return response.data;
  } catch (error) {
    console.error('Error al obtener distribución pública de equipos:', error);
    throw error;
  }
};

export default {
  // Funciones privadas (requieren autenticación)
  obtenerCalendarioActual,
  obtenerCalendarioMes,
  obtenerProyectosDia,
  obtenerDistribucionEquipos,
  obtenerCarpetaVentas,

  // Funciones públicas (sin autenticación)
  obtenerCalendarioActualPublico,
  obtenerCalendarioMesPublico,
  obtenerDistribucionEquiposPublico,
};
