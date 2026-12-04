// Vista única del Taller (Inicio por perfil, 28-nov-2026). Solo lectura. Con PLANTA_VISTA_UNICA apagada en el servidor
// las dos responden 404 (ver backend/src/routes/vistaUnica.routes.js).
import api from './api';

/** ¿Existe Inicio para mí? { activo, arranque, perfil } (404 = no existe). */
export const yoVistaUnica = async () => (await api.get('/vista-unica/yo')).data?.data;

/** Números clave de mi perfil: { perfil, arranque, cifras, avisos, incompleto, generado }. */
export const resumenVistaUnica = async () => (await api.get('/vista-unica/resumen')).data?.data;
