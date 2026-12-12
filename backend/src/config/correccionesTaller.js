// 11-dic-2026 · Los dos cambios son independientes y vienen apagados.
export const BANDERA_EDICIONES_MANUALES = 'TALLER_RESPETAR_EDICIONES_MANUALES';
export const BANDERA_HOMONIMOS_VENTAS = 'TALLER_VENTAS_HOMONIMOS_REVISION';
/** @param {Record<string, string|undefined>} env @param {string} nombre */
const encendida = (env, nombre) =>
    ['1', 'true', 'si', 'sí', 'on', 'encendida'].includes(String(env[nombre] ?? '').trim().toLowerCase());

export const respetarEdicionesManuales = (env = process.env) => encendida(env, BANDERA_EDICIONES_MANUALES);
export const revisarHomonimosVentas = (env = process.env) => encendida(env, BANDERA_HOMONIMOS_VENTAS);
