// 10-dic-2026 · Interruptor opcional para el corte del Taller. Sin valor, sigue el flujo anterior.
export const BANDERA_TALLER_2027 = 'TALLER_2027_SIN_DRIVE';
export const taller2027SinDrive = (env = process.env) =>
    ['1', 'true', 'si', 'sí', 'on', 'encendida'].includes(String(env[BANDERA_TALLER_2027] ?? '').trim().toLowerCase());

// 2-ene-2027 · Cada cambio se enciende aparte y solo con el valor 1.
export const hojasPropias = (env = process.env) => env.HOJAS_PROPIAS === '1';
export const driveNoEntra = (env = process.env) => env.TALLER_DRIVE_NO_ENTRA === '1';

// 2-ene-2027 · Se pueden probar los avisos de Planta sin cambiar cómo se lee la copia.
export const avisosSinDrive = (env = process.env) => env.TALLER_AVISOS_SIN_DRIVE === '1';
