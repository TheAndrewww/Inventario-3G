// TAL-07 (11-dic-2026) · Las fotos se habilitan aparte y la liga de la app se configura en el servidor.
const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);
export const BANDERA_DIBUJO_TABLETA = 'TALLER_DIBUJO_TABLETA';

export const dibujoTabletaEncendida = (env = process.env) =>
    SI.has(String(env[BANDERA_DIBUJO_TABLETA] ?? '').trim().toLowerCase());

// TAL-07 (11-dic-2026) · Solo se ofrecen ligas HTTPS o de una app que la tableta pueda abrir.
export const ligaAppDibujo = (env = process.env) => {
    const liga = String(env.TALLER_DIBUJO_APP_URL ?? '').trim();
    if (!/^[a-z][a-z0-9.-]*:\/\/[^\s\\]*$/i.test(liga) || /^(http|javascript|data):/i.test(liga)) return null;
    try {
        new URL(liga);
        return liga;
    } catch {
        return null;
    }
};
