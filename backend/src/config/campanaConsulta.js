/**
 * 20-dic-2026 · La campaña de control se muda al panel de Dirección (su lugar nuevo está en Operación, campanaCasa.ts).
 * CAMPANA_SOLO_CONSULTA=1 deja la de Planta solo para consultar: nadie la escribe (pantalla, panel de Dirección, Carla ni Sofía),
 * para que nunca haya dos campañas distintas. Apagada por omisión. Se lee en cada petición.
 */
export const MENSAJE_CAMPANA = 'La campaña de control se mudó al panel de Dirección. En Planta solo se puede consultar.';
export const campanaSoloConsulta = (env = process.env) =>
    ['1', 'true', 'si', 'sí', 'on', 'encendida'].includes(String(env.CAMPANA_SOLO_CONSULTA ?? '').trim().toLowerCase());
