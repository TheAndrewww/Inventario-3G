/**
 * Hojas y carpetas del Taller por año (frente 03, noche del 3-dic-2026).
 *
 * Hasta hoy el Taller tenía fijos los identificadores de 2026: el ÍNDICE (produccionSheets.service), el CALENDARIO 026
 * (googleSheets.service y calendarioComentarios.service), la carpeta PRODUCCION (googleDrive.service) y la carpeta VENTAS
 * (driveVentas.service). Y tomaba «el año actual» para leerlos: el 1-ene-2027 habría enseñado la pestaña ENERO de 2026 como
 * si fuera de 2027 en las TV, el tablero y el calendario.
 *
 * Ahora cada uno es un mapa año → identificador que sale del entorno:
 *
 *   TALLER_INDICE_POR_ANIO       el libro ÍNDICE de cada año (en 2027 no habrá: las obras llegan de Operación)
 *   TALLER_CALENDARIO_POR_ANIO   el libro CALENDARIO de cada año
 *   TALLER_PRODUCCION_POR_ANIO   la carpeta raíz PRODUCCION de cada año
 *   TALLER_VENTAS_POR_ANIO       la carpeta raíz VENTAS de cada año (VENTAS_FOLDER_ID sigue valiendo para 2026)
 *
 * Formato: «2026=<id>,2027=<id>» (también «2027:<id>», separados por coma, punto y coma o espacio) o un JSON
 * {"2027":"<id>"}. Lo que no se entiende se ignora y se avisa una vez (sin el valor).
 *
 * Sin variables, 2026 vale lo de siempre (los identificadores que ya estaban en el código): todo queda idéntico. Un año
 * sin configurar NUNCA lee la hoja de otro año: se enseña vacío y se avisa una vez en el registro.
 */

/** El año de los identificadores que ya estaban en el código. Sus obras conservan la llave «MES_fila», sin año. */
export const ANIO_BASE = 2026;

export const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
    'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

// Los de 2026 que ya estaban en el código (no son nuevos). Los de otros años solo llegan por el entorno.
const DE_2026 = {
    indice: '1-F2qIlbPdUUxu8Fb0ok1Y15eQk2R1yRYN70l8vBxugk',
    calendario: '1UhcwJ81cJ9yzteuK329HH3QnuZ3uPjCQ5ncdzn6urwY',
    produccion: '1CsvTpQCIYpgnYn9dJoj9HqGYO-nInsok',
    ventas: '11VDj3kRwcNufgamLMmV8zBlzmZsaBdDm'
};

export const VARIABLES = {
    indice: 'TALLER_INDICE_POR_ANIO',
    calendario: 'TALLER_CALENDARIO_POR_ANIO',
    produccion: 'TALLER_PRODUCCION_POR_ANIO',
    ventas: 'TALLER_VENTAS_POR_ANIO'
};

const NOMBRES = { indice: 'ÍNDICE', calendario: 'CALENDARIO', produccion: 'la carpeta PRODUCCION', ventas: 'la carpeta VENTAS' };

const ES_ANIO = /^\d{4}$/;
const ES_ID = /^[A-Za-z0-9_-]{10,200}$/;

/**
 * Lee el texto de una variable: { mapa: Map(año → id), malos: número de pedazos que no se entendieron }. Pura.
 * Nunca devuelve ni registra lo que no se entendió (podría ser cualquier cosa).
 */
export const parsearMapaPorAnio = (texto) => {
    const mapa = new Map();
    let malos = 0;
    const t = String(texto ?? '').trim();
    if (!t) return { mapa, malos };
    let pares = [];
    if (t.startsWith('{')) {
        try {
            const obj = JSON.parse(t);
            pares = obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.entries(obj) : [];
            if (!pares.length) malos++;
        } catch {
            return { mapa, malos: 1 };
        }
    } else {
        pares = t.split(/[,;\s]+/).filter(Boolean).map((pedazo) => {
            const m = /^(\d{4})\s*[=:]\s*(.+)$/.exec(pedazo);
            return m ? [m[1], m[2]] : [null, null];
        });
    }
    for (const [a, id] of pares) {
        const anio = Number(a);
        const valor = String(id ?? '').trim();
        if (!ES_ANIO.test(String(a ?? '')) || anio < 2000 || anio > 2100 || !ES_ID.test(valor)) { malos++; continue; }
        mapa.set(anio, valor);
    }
    return { mapa, malos };
};

const avisados = new Set();
const avisarUnaVez = (clave, texto) => {
    if (avisados.has(clave)) return;
    avisados.add(clave);
    console.warn(texto);
};

/** El mapa año → id de una pieza (indice | calendario | produccion | ventas), con 2026 por omisión. */
export const mapaPorAnio = (tipo, env = process.env) => {
    if (!VARIABLES[tipo]) throw new Error(`Pieza desconocida: ${tipo}`);
    const base = tipo === 'ventas' ? (String(env.VENTAS_FOLDER_ID || '').trim() || DE_2026.ventas) : DE_2026[tipo];
    const mapa = new Map([[ANIO_BASE, base]]);
    const { mapa: delEntorno, malos } = parsearMapaPorAnio(env[VARIABLES[tipo]]);
    if (malos) avisarUnaVez(`malos:${tipo}`, `⚠️ [Taller por año] ${VARIABLES[tipo]} trae ${malos} pedazo(s) que no se entienden (formato «2027=<id>,2028=<id>»); se ignoran.`);
    for (const [anio, id] of delEntorno) mapa.set(anio, id);
    return mapa;
};

/** El identificador de ese año, o null si el año no está configurado. */
export const idDelAnio = (tipo, anio, env = process.env) => mapaPorAnio(tipo, env).get(Number(anio)) || null;

/** Los años configurados, de menor a mayor. */
export const aniosConfigurados = (tipo, env = process.env) => [...mapaPorAnio(tipo, env).keys()].sort((a, b) => a - b);

/** Todos los identificadores configurados (2026 primero), sin repetir. Para el permiso de servir archivos. */
export const todosLosIds = (tipo, env = process.env) => {
    const mapa = mapaPorAnio(tipo, env);
    return [...new Set(aniosConfigurados(tipo, env).map((a) => mapa.get(a)))];
};

/** Avisa UNA vez por pieza y año que ese año no está configurado (y que no se lee la hoja de otro año). */
export const avisarSinConfigurar = (tipo, anio, extra = '') => {
    avisarUnaVez(`sin:${tipo}:${anio}`,
        `⚠️ [Taller por año] ${NOMBRES[tipo] || tipo} de ${anio} no está configurado (${VARIABLES[tipo]}): se enseña vacío; no se lee el de otro año.${extra ? ` ${extra}` : ''}`);
};

/** Solo para pruebas: olvida qué se avisó. */
export const _olvidarAvisos = () => avisados.clear();

export const indiceMes = (mes) => MESES.indexOf(String(mes ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim());

/** Cuántos meses hacia adelante cruza diciembre (en diciembre: ENERO y FEBRERO ya son del año que viene). */
export const MESES_ADELANTE = 2;
/** Cuántos meses hacia atrás cruza enero (en enero: AGOSTO a DICIEMBRE todavía son del año pasado). */
export const MESES_ATRAS = 5;

/**
 * El año de una pestaña de mes que se pide SIN año (las pantallas solo mandan «ENERO»). Es el año actual (lo de siempre),
 * salvo en los dos meses del cambio de año: en DICIEMBRE, ENERO y FEBRERO son del año que viene; en ENERO, AGOSTO a
 * DICIEMBRE son del año pasado. Ningún otro mes cruza de año (en mayo, DICIEMBRE es el de este año, como hoy). Con fecha
 * del servidor, igual que el mes que piden las pantallas (`new Date().getMonth()`).
 * En diciembre de 2026 solo cambia el año de ENERO y FEBRERO (que antes leían los de 2026); los demás meses quedan igual.
 */
export const anioProbableDelMes = (mes, ahora = new Date()) => {
    const anio = ahora.getFullYear();
    const hoy = ahora.getMonth();
    const i = indiceMes(mes);
    if (i < 0) return anio;
    if (hoy === 11 && i < MESES_ADELANTE) return anio + 1;
    if (hoy === 0 && i >= 12 - MESES_ATRAS) return anio - 1;
    return anio;
};

/** Un año pedido por alguien (consulta o cuerpo): número de 4 cifras entre 2000 y 2100, o null. */
export const anioValido = (v) => {
    const t = String(v ?? '').trim();
    if (!ES_ANIO.test(t)) return null;
    const n = Number(t);
    return n >= 2000 && n <= 2100 ? n : null;
};

/* ───────────── llave de la obra (produccion_proyectos.spreadsheet_row_id) ───────────── */

/** Prefijo de las obras que llegan de los pedidos de Operación (2027): «OPE_<id del pedido>». */
export const PREFIJO_OPERACION = 'OPE_';

/** La llave de un renglón del ÍNDICE: «MES_fila» en 2026 (la de siempre) y «AAAA-MES_fila» en los demás años. */
export const llaveDeRenglon = (mes, fila, anio = ANIO_BASE) =>
    (Number(anio) === ANIO_BASE ? `${mes}_${fila}` : `${anio}-${mes}_${fila}`);

/** El prefijo de las llaves de una pestaña (para «LIKE prefijo\_%»): «MES» en 2026 y «AAAA-MES» en los demás. */
export const prefijoDePestana = (mes, anio = ANIO_BASE) => (Number(anio) === ANIO_BASE ? `${mes}` : `${anio}-${mes}`);

/**
 * Qué dice la llave de una obra. Pura.
 *   «MES_fila»        → { origen: 'indice', anio: 2026, mes, fila }
 *   «AAAA-MES_fila»   → { origen: 'indice', anio, mes, fila }
 *   «OPE_<pedido>»    → { origen: 'operacion', pedidoId }
 *   otra cosa o vacío → null
 */
export const leerLlave = (llave) => {
    const t = String(llave ?? '');
    if (!t) return null;
    if (t.startsWith(PREFIJO_OPERACION)) {
        const pedidoId = t.slice(PREFIJO_OPERACION.length);
        return pedidoId ? { origen: 'operacion', pedidoId } : null;
    }
    const m = /^(?:(\d{4})-)?([A-ZÑ]+)_(\d+)$/.exec(t);
    if (!m || !MESES.includes(m[2])) return null;
    return { origen: 'indice', anio: m[1] ? Number(m[1]) : ANIO_BASE, mes: m[2], fila: Number(m[3]) };
};

/** Para /salud: qué años tiene cada pieza (solo años, nunca los identificadores). */
export const estadoAniosTaller = (env = process.env) => Object.fromEntries(
    Object.keys(VARIABLES).map((tipo) => [tipo, aniosConfigurados(tipo, env)])
);
