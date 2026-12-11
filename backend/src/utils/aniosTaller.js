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

// 10-dic-2026 · La agenda operativa es la fuente del Taller cuando se activa el corte.
import { taller2027SinDrive } from '../config/taller2027.js';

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

/* ───────────── agenda de instalaciones de Operación (etapa T, 4-dic-2026) ───────────── */

/*
 * Desde el corte no habrá hoja CALENDARIO 027: la agenda de instalaciones vive en la base de Operación y el Taller la lee
 * por la puerta entre sistemas (services/agendaOperacion.service.js). Aquí van solo sus variables y las reglas de fechas,
 * puras. Todo nace APAGADO: con TALLER_AGENDA_OPERACION vacía, fuenteDelMes da lo mismo que el PR #28 ('hoja' o
 * 'vacio') y nadie llama a Operación ni guarda nada nuevo.
 *
 *   TALLER_AGENDA_OPERACION       vacía (apagada) · `ensayo` (lee y registra, no cambia ninguna respuesta) · `1` (encendida)
 *   TALLER_AGENDA_DESDE           AAAA-MM-DD; por omisión 2027-01-03 (el mismo corte de AGENDA_DESDE en Operación; el domingo
 *                                 de inicio de un mes operativo, o ese mes no sale de la agenda: avisoCorteAMedioMes)
 *   TALLER_AGENDA_SIN_EQUIPO      `pintura` (por omisión: una hora sin equipo sale como hoy, PINTURA en blanco) · `null`
 *   TALLER_AGENDA_RESPALDO_MS     cuánto sirve la última lectura buena si Operación no responde (600 000 = 10 min)
 *   TALLER_AGENDA_MESES_ADELANTE  1-6 (3): la puerta solo se llama para los meses del corte a hoy + 3 meses operativos
 *   TALLER_AGENDA_RESUMEN         vacía (un resumen al grupo de PRODUCCIÓN al cambiar de fuente) · `0` (lo calla)
 *   OPERACION_URL, LLAVE_HACIA_OPERACION   las de siempre (festivos y obras de Operación)
 *
 * No se usa TALLER_CALENDARIO_POR_ANIO: su validador no acepta texto. Lo que no se entiende se ignora y se avisa una vez,
 * sin repetir el valor.
 *
 * Mes operativo = las semanas de domingo a sábado cuyo MIÉRCOLES cae en ese mes (lo mismo que Operación,
 * diasHabiles.ts): ENERO 2027 va del domingo 3 al sábado 30 y FEBRERO empieza el domingo 31-ene.
 */

export const VARIABLES_AGENDA = {
    modo: 'TALLER_AGENDA_OPERACION',
    desde: 'TALLER_AGENDA_DESDE',
    sinEquipo: 'TALLER_AGENDA_SIN_EQUIPO',
    respaldoMs: 'TALLER_AGENDA_RESPALDO_MS',
    mesesAdelante: 'TALLER_AGENDA_MESES_ADELANTE',
    resumen: 'TALLER_AGENDA_RESUMEN'
};

/** El corte por omisión: el domingo 3-ene-2027, primer día del ENERO operativo (= DESDE_POR_OMISION de las obras de Operación). */
export const AGENDA_DESDE_POR_OMISION = '2027-01-03';
/** Nunca antes de aquí (el piso fijo de Operación, corte alterno del 27-dic): antes, todo es de la hoja 026. */
export const AGENDA_DESDE_PISO = '2026-12-27';
export const AGENDA_RESPALDO_MS_POR_OMISION = 10 * 60 * 1000;
export const AGENDA_MESES_ADELANTE_POR_OMISION = 3;
const RESPALDO_MS_TOPE = 24 * 60 * 60 * 1000;

const ZONA_MEXICO = 'America/Mexico_City';
const ES_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const ENCENDIDA = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida', 'encendido']);
const APAGADA = new Set(['', '0', 'false', 'no', 'off', 'apagada', 'apagado']);
const DIA_MS = 24 * 60 * 60 * 1000;

const textoDe = (v) => String(v ?? '').trim();

/** «AAAA-MM-DD» de un día real (no 2027-02-30), o null. */
export const fechaValida = (v) => {
    const t = textoDe(v);
    const m = ES_FECHA.exec(t);
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? t : null;
};

const isoUTC = (d) => d.toISOString().slice(0, 10);

/**
 * Lectura tolerante de «ahora»: un Date, milisegundos, una fecha en texto o una función que devuelva cualquiera de esas
 * (como Date.now). Lo que no se entiende es el reloj de verdad. Devuelve milisegundos.
 */
export const instanteDe = (ahora) => {
    const v = typeof ahora === 'function' ? ahora() : ahora;
    if (v == null || v === '') return Date.now();
    const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(String(v));
    return Number.isFinite(ms) ? ms : Date.now();
};

/** El día de HOY en México («AAAA-MM-DD»; el servidor corre en UTC). Un «AAAA-MM-DD» que llega ya es el día. */
export const hoyMexicoDe = (ahora) => {
    const v = typeof ahora === 'function' ? ahora() : ahora;
    if (typeof v === 'string' && fechaValida(v)) return v.trim();
    return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_MEXICO }).format(new Date(instanteDe(v)));
};

// 11-dic-2026 · La agenda conserva su propia bandera al activar o revertir el corte de archivos.
/** 'apagada' | 'ensayo' | 'encendida'. Lo que no se entiende queda apagado (y se avisa una vez, sin el valor). */
export const modoAgendaOperacion = (env = process.env) => {
    const t = textoDe(env[VARIABLES_AGENDA.modo]).toLowerCase();
    if (t === 'ensayo') return 'ensayo';
    if (ENCENDIDA.has(t)) return 'encendida';
    if (!APAGADA.has(t)) avisarUnaVez('agenda:modo', `⚠️ [Agenda de Operación] ${VARIABLES_AGENDA.modo} no se entiende (vacía, «ensayo» o «1»): queda apagada.`);
    return 'apagada';
};

/**
 * El corte del Taller: TALLER_AGENDA_DESDE si es un día real y no es anterior al piso; si no, el 2027-01-03. Si no es el
 * domingo de inicio de un mes operativo, lo avisa una vez (revisión 2): ese mes no sale de la agenda (avisoCorteAMedioMes).
 */
export const agendaDesdeTaller = (env = process.env) => {
    const crudo = textoDe(env[VARIABLES_AGENDA.desde]);
    if (!crudo) return AGENDA_DESDE_POR_OMISION;
    const f = fechaValida(crudo);
    if (f && f >= AGENDA_DESDE_PISO) {
        const partido = mesPartidoPorElCorte(f);
        if (partido) avisarUnaVez('agenda:desde-mes', `⚠️ [Agenda de Operación] ${textoCorteAMedioMes(partido, env)}.`);
        return f;
    }
    avisarUnaVez('agenda:desde', `⚠️ [Agenda de Operación] ${VARIABLES_AGENDA.desde} no es un día AAAA-MM-DD desde el ${AGENDA_DESDE_PISO}: se usa el ${AGENDA_DESDE_POR_OMISION}.`);
    return AGENDA_DESDE_POR_OMISION;
};

/** Una hora sin equipo: 'pintura' (como hoy, D18) o 'null'. */
export const sinEquipoAgenda = (env = process.env) =>
    (textoDe(env[VARIABLES_AGENDA.sinEquipo]).toLowerCase() === 'null' ? 'null' : 'pintura');

/** Cuánto vale la última lectura buena si Operación no responde (0 = nada de respaldo). */
export const respaldoAgendaMs = (env = process.env) => {
    const t = textoDe(env[VARIABLES_AGENDA.respaldoMs]);
    const n = Number(t);
    return t && /^\d+$/.test(t) && n <= RESPALDO_MS_TOPE ? n : AGENDA_RESPALDO_MS_POR_OMISION;
};

/** Cuántos meses operativos adelante de hoy se le piden a la puerta (1-6; por omisión 3). */
export const mesesAdelante = (env = process.env) => {
    const t = textoDe(env[VARIABLES_AGENDA.mesesAdelante]);
    const n = Number(t);
    return /^\d$/.test(t) && n >= 1 && n <= 6 ? n : AGENDA_MESES_ADELANTE_POR_OMISION;
};

/** ¿Se manda el resumen al cambiar de fuente? Solo `0` (o no/false/off) lo calla. */
export const resumenAgenda = (env = process.env) => !['0', 'no', 'false', 'off'].includes(textoDe(env[VARIABLES_AGENDA.resumen]).toLowerCase());

/** El mes como número 1-12: acepta 1-12 (número o texto) o el nombre («ENERO», «Febrero»). null si no es mes. */
const numeroDeMes = (mes) => {
    const t = textoDe(mes);
    if (/^\d{1,2}$/.test(t)) { const n = Number(t); return n >= 1 && n <= 12 ? n : null; }
    const i = indiceMes(t);
    return i >= 0 ? i + 1 : null;
};

/**
 * Primer día (domingo) del mes operativo: la semana cuyo MIÉRCOLES cae en ese mes. ENERO 2027 → '2027-01-03';
 * FEBRERO 2027 → '2027-01-31'; ABRIL 2027 → '2027-04-04' (el jueves 1-abr cae en la semana del miércoles 31-mar, de MARZO).
 * null si el año o el mes no sirven.
 */
export const inicioMesOperativo = (anio, mes) => {
    const a = Number(anio);
    const m = numeroDeMes(mes);
    if (!Number.isInteger(a) || a < 1900 || a > 2200 || !m) return null;
    const diaSemana = new Date(Date.UTC(a, m - 1, 1)).getUTCDay();
    const primerMiercoles = 1 + ((3 - diaSemana + 7) % 7);
    return isoUTC(new Date(Date.UTC(a, m - 1, primerMiercoles - 3)));
};

/** Último día (sábado) del mes operativo: el día antes de que empiece el siguiente. */
export const finMesOperativo = (anio, mes) => {
    const m = numeroDeMes(mes);
    if (!m) return null;
    const siguiente = inicioMesOperativo(m === 12 ? Number(anio) + 1 : Number(anio), m === 12 ? 1 : m + 1);
    return siguiente ? isoUTC(new Date(Date.parse(`${siguiente}T00:00:00Z`) - DIA_MS)) : null;
};

/** El mes operativo de un día: { anio, mes } del miércoles de su semana (domingo a sábado). */
export const mesOperativoDe = (fecha) => {
    const f = fechaValida(fecha);
    if (!f) return null;
    const d = new Date(`${f}T00:00:00Z`);
    const miercoles = new Date(d.getTime() + (3 - d.getUTCDay()) * DIA_MS);
    return { anio: miercoles.getUTCFullYear(), mes: miercoles.getUTCMonth() + 1 };
};

/*
 * Revisión 2: el Taller decide por MES (fuenteDelMes) y no tiene mes «mixto» (§9.5, fuera del plan). Si el corte no es el
 * domingo de inicio de un mes operativo (2027-01-04, 2027-01-10 o el alterno 2026-12-27), la puerta sí sirve ese mes desde
 * el corte (cubreDesde), pero el Taller lo deja en la hoja de su año o vacío. No se arregla aquí: solo se hace visible en
 * el registro (agendaDesdeTaller) y en /salud (piezaAgendaOperacion). Sin el valor de la variable, solo el mes.
 */
const mesPartidoPorElCorte = (desde) => {
    const m = mesOperativoDe(desde);
    return m && inicioMesOperativo(m.anio, m.mes) !== desde ? m : null;
};

const textoCorteAMedioMes = ({ anio, mes }, env) =>
    `${VARIABLES_AGENDA.desde} no es el domingo de inicio de un mes operativo: ${MESES[mes - 1]} ${anio} no sale de la agenda sino `
    + `${idDelAnio('calendario', anio, env) ? 'de la hoja CALENDARIO' : 'vacío'} (el mes «mixto» no está construido); `
    + `el corte del plan es el ${AGENDA_DESDE_POR_OMISION}`;

/** El aviso de un corte a medio mes operativo (para /salud), o null si el corte es el domingo de inicio de su mes. */
export const avisoCorteAMedioMes = (env = process.env) => {
    const partido = mesPartidoPorElCorte(agendaDesdeTaller(env));
    return partido ? textoCorteAMedioMes(partido, env) : null;
};

/** El primer día del mes operativo que va `n` meses adelante del de hoy (hora de México). */
export const inicioDelMesOperativoMas = (ahora, n = 0) => {
    const { anio, mes } = mesOperativoDe(hoyMexicoDe(ahora));
    const total = anio * 12 + (mes - 1) + Number(n || 0);
    return inicioMesOperativo(Math.floor(total / 12), (total % 12) + 1);
};

/**
 * La ventana de la puerta: del corte al primer día del mes operativo de hoy + TALLER_AGENDA_MESES_ADELANTE. Un mes se
 * le pide a Operación solo si su primer día cae en [desde, hasta]. Así, aunque las rutas públicas acepten cualquier año y
 * mes, las llamadas posibles son pocas (4 en enero de 2027, 15 a fin de año) y no se gasta la cuota de la puerta.
 */
export const ventanaAgenda = (env = process.env, ahora = new Date()) => ({
    desde: agendaDesdeTaller(env),
    hasta: inicioDelMesOperativoMas(ahora, mesesAdelante(env))
});

/** ¿Es un mes de la agenda (desde el corte) dentro de la ventana? No mira el modo (el ensayo también lo usa). */
export const mesEnVentanaAgenda = (anio, mes, env = process.env, ahora = new Date()) => {
    const inicio = inicioMesOperativo(anio, mes);
    if (!inicio) return false;
    const { desde, hasta } = ventanaAgenda(env, ahora);
    return inicio >= desde && inicio <= hasta;
};

/**
 * De dónde sale un mes del calendario: 'operacion' | 'fuera' | 'hoja' | 'vacio'.
 *   'operacion' = agenda encendida, mes desde el corte y dentro de la ventana (del mes del corte hasta
 *                 TALLER_AGENDA_MESES_ADELANTE meses operativos adelante del mes operativo de hoy, hora de México);
 *   'fuera'     = agenda encendida y mes desde el corte, pero fuera de la ventana: la forma vacía del PR #28, sin llamar
 *                 a nadie;
 *   'hoja'      = lo de siempre (hay libro CALENDARIO de ese año);
 *   'vacio'     = sin libro de ese año y sin agenda: lo de hoy del PR #28.
 * Con TALLER_AGENDA_OPERACION vacía o en ensayo, los meses de 2027 quedan 'fuera' si está activo el corte sin Drive.
 */
export const fuenteDelMes = (anio, mes, env = process.env, ahora = new Date()) => {
    const inicio = inicioMesOperativo(anio, mes);
    if (inicio && modoAgendaOperacion(env) === 'encendida' && inicio >= agendaDesdeTaller(env)) {
        return mesEnVentanaAgenda(anio, mes, env, ahora) ? 'operacion' : 'fuera';
    }
    // 10-dic-2026 · Un corte mal alineado no devuelve un mes de 2027 a Google.
    if (inicio && taller2027SinDrive(env) && anio > ANIO_BASE) return 'fuera';
    return idDelAnio('calendario', anio, env) ? 'hoja' : 'vacio';
};
