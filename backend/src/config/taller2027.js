// 10-dic-2026 · Interruptor opcional para el corte del Taller. Sin valor, sigue el flujo anterior.
export const BANDERA_TALLER_2027 = 'TALLER_2027_SIN_DRIVE';
export const taller2027SinDrive = (env = process.env) =>
    ['1', 'true', 'si', 'sí', 'on', 'encendida'].includes(String(env[BANDERA_TALLER_2027] ?? '').trim().toLowerCase());
