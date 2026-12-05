/**
 * Agenda de instalaciones de Operación → las respuestas de siempre del calendario del Taller (etapa T, 4-dic-2026).
 *
 * Desde el corte (TALLER_AGENDA_DESDE, el domingo 3-ene-2027) no habrá hoja CALENDARIO 027: la agenda vive en la base de
 * Operación y el Taller la lee por la puerta entre sistemas, UNA llamada por mes operativo:
 *
 *   GET {OPERACION_URL}/api/sistemas/v1/agenda/mes?anio=AAAA&mes=M   (alcance agenda.leer)
 *   Authorization: Bearer {LLAVE_HACIA_OPERACION} · X-3G-Origen: planta
 *
 * Son la URL y la llave que el Taller ya usa para los festivos (utils/calendarioLaboral.js) y las obras de Operación.
 * Con esa respuesta, tres funciones PURAS arman EXACTAMENTE las formas que hoy devuelve googleSheets.service
 * (leerCalendarioMes, obtenerDistribucionEquipos y leerAnunciosCalendario), así las rutas /api/calendario/publico/*, el
 * vocabulario, la TV, Ventas y Julia no cambian:
 *   - colores canónicos (los mismos de Operación): el tipo pinta el nombre y el equipo pinta la hora; FALLA en rojo;
 *   - una hora sin equipo sale como hoy, «PINTURA» en blanco (TALLER_AGENDA_SIN_EQUIPO=null la deja en null);
 *   - los días especiales entran como «citas sin hora», como hoy en la hoja; ASUETO y VACACIONES siempre empiezan con
 *     «ASUETO» (la TV solo reconoce así el día libre);
 *   - la nota pública es solo el motivo de la falla (las notas internas de la agenda no salen);
 *   - sin tabla de equipos: la respuesta de hoy cuando no se encuentra la tabla, con su aviso (nunca un error).
 * Error ≠ vacío: si la puerta falla se usa la última lectura buena (TALLER_AGENDA_RESPALDO_MS) y si no hay, se LANZA el
 * error de siempre; nunca se devuelve un mes vacío porque Operación no respondió.
 *
 * Solo lee y no guarda nada en la base. Con TALLER_AGENDA_OPERACION vacía nadie llama aquí (fuenteDelMes,
 * utils/aniosTaller.js). Repo público: solo nombres de variables, colores y reglas.
 */
import { getEquipoFromColor } from './googleSheets.service.js';
import {
    MESES, indiceMes, modoAgendaOperacion, agendaDesdeTaller, respaldoAgendaMs, sinEquipoAgenda, mesEnVentanaAgenda,
    fechaValida, instanteDe, avisoCorteAMedioMes
} from '../utils/aniosTaller.js';

export const RUTA_AGENDA_MES = '/api/sistemas/v1/agenda/mes';
/** La puerta corta a los 2.8 s; aquí se espera un poco más. */
export const ESPERA_MS = 4000;
/** Lo mismo que la caché del calendario de la hoja (CALENDARIO_CACHE_MS). */
const CACHE_MS_POR_OMISION = 60 * 1000;
/** Una llamada que falló se repite a lo más cada 15 s por mes (cuida la cuota de 60 por minuto de la puerta). */
export const FALLA_CACHE_MS = 15 * 1000;
const ENSAYO_CADA_MS = 10 * 60 * 1000;
const RECIENTE_MS = 10 * 60 * 1000;

export const AVISO_SIN_TABLA = 'No se encontró la tabla de distribución de equipos en el rango especificado';

/* ───────────── colores canónicos (los mismos en Operación, en la puerta y en el Taller) ───────────── */

const rgb = (red, green, blue) => Object.freeze({ red, green, blue });

/** Fondo del nombre según el tipo de la visita. */
const TIPOS = {
    MANTENIMIENTO: { tipoProyecto: 'MANTENIMIENTO', color: rgb(255, 242, 204) },
    GARANTIA: { tipoProyecto: 'GARANTIA', color: rgb(244, 204, 204) },
    NUEVO: { tipoProyecto: 'NORMAL', color: rgb(255, 255, 255) },
    OTRO: { tipoProyecto: 'NORMAL', color: rgb(217, 217, 217) }
};

/** Fondo de la hora según el equipo (todos caen en los rangos de getEquipoFromColor: dan el mismo equipoHora). */
export const COLOR_HORA = Object.freeze({
    'EQUIPO I': rgb(207, 226, 243),
    'EQUIPO II': rgb(217, 234, 211),
    'EQUIPO III': rgb(204, 204, 204),
    'EQUIPO IV': rgb(246, 178, 107),
    'EQUIPO V': rgb(142, 124, 195),
    MANUFACTURA: rgb(255, 229, 153),
    HERRERIA: rgb(234, 153, 153),
    PINTURA: rgb(255, 255, 255),
    ALMACEN: rgb(183, 183, 183)
});
const COLOR_FALLA = rgb(204, 0, 0);
const COLOR_ASUETO = rgb(255, 255, 0);
const COLOR_BLANCO = rgb(255, 255, 255);
const COLOR_GRIS = rgb(217, 217, 217);

export const COLORES = Object.freeze({
    tipo: Object.freeze(Object.fromEntries(Object.entries(TIPOS).map(([k, v]) => [k, v.color]))),
    hora: COLOR_HORA,
    falla: COLOR_FALLA,
    asueto: COLOR_ASUETO,
    nota: COLOR_BLANCO,
    actividadSinEquipo: COLOR_GRIS
});

/** Cada cita lleva su propio objeto de color, como hoy (nadie comparte el mismo). */
const copia = (c) => (c ? { red: c.red, green: c.green, blue: c.blue } : null);

/** '#RRGGBB' → { red, green, blue } en 0-255, o null. */
export const rgbDeHex = (hex) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex ?? '').trim());
    return m ? { red: parseInt(m[1], 16), green: parseInt(m[2], 16), blue: parseInt(m[3], 16) } : null;
};

/** Al formato de Sheets (0-1), el que entiende getEquipoFromColor. */
const aUno = (c) => (c ? { red: c.red / 255, green: c.green / 255, blue: c.blue / 255 } : null);

const textoDe = (v) => (v == null ? '' : String(v).trim());
const plano = (v) => textoDe(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ');

const ROMANOS = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V' };
/** El nombre canónico del equipo de la hora (EQUIPO I…V, MANUFACTURA, HERRERIA, PINTURA, ALMACEN), o null. */
export const equipoCanonico = (equipo) => {
    let t = plano(equipo);
    const n = /^EQUIPO ([1-5])$/.exec(t);
    if (n) t = `EQUIPO ${ROMANOS[n[1]]}`;
    return Object.prototype.hasOwnProperty.call(COLOR_HORA, t) ? t : null;
};

/* ───────────── fechas ───────────── */

const NOMBRES_DIA = ['DOMINGO', 'LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO'];

/** Los campos de fecha de una cita de hoy: fecha, mesIndex (0-11, el real), anio, dia y nombreDia. */
const camposDeFecha = (f) => {
    const d = new Date(`${f}T00:00:00Z`);
    return { fecha: f, mesIndex: d.getUTCMonth(), anio: d.getUTCFullYear(), dia: d.getUTCDate(), nombreDia: NOMBRES_DIA[d.getUTCDay()] };
};

/* ───────────── traducción a la forma de hoy (PURAS) ───────────── */

const esFalla = (v) => v?.estado === 'FALLA' || (v?.falla != null && typeof v.falla === 'object');

/** equipoHora y colorHora de una visita (con falla, con equipo o sin equipo, D18). */
const horaDeVisita = (v, conPintura) => {
    if (esFalla(v)) return { equipoHora: 'FALLA', colorHora: copia(COLOR_FALLA) };
    const canon = equipoCanonico(v.equipo);
    if (canon) return { equipoHora: canon, colorHora: copia(COLOR_HORA[canon]) };
    // Un equipo que no es de los de siempre: como lo leería la hoja con ese color.
    const color = textoDe(v.equipo) ? rgbDeHex(v.colorHora) : null;
    if (color) return { equipoHora: getEquipoFromColor(aUno(color)), colorHora: color };
    return conPintura ? { equipoHora: 'PINTURA', colorHora: copia(COLOR_BLANCO) } : { equipoHora: null, colorHora: null };
};

/** Una visita de la agenda → una cita de la hoja (los mismos campos de googleSheets.service › leerCalendarioMes). */
const citaDeVisita = (v, f, conPintura) => {
    // El mismo corte de la hoja: lo que va después de la primera diagonal se queda en `cliente`.
    const partes = textoDe(v.texto).split('/').map((p) => p.trim());
    const nombre = partes[0];
    const cliente = partes.length > 1 ? partes.slice(1).filter(Boolean).join(' / ') || null : null;
    const tipo = TIPOS[plano(v.tipo)] || TIPOS.OTRO;
    const { equipoHora, colorHora } = horaDeVisita(v, conPintura);
    const falla = v.falla != null && typeof v.falla === 'object' ? v.falla : null;
    const { fecha, mesIndex, anio, dia, nombreDia } = camposDeFecha(f);
    return {
        nombre,
        cliente,
        hora: textoDe(v.hora) || null,
        tipoProyecto: tipo.tipoProyecto,
        equipoHora,
        fecha,
        mesIndex,
        anio,
        color: copia(tipo.color),
        colorHora,
        dia,
        nombreDia,
        // La nota pública es solo el motivo de la falla (D18); las notas internas de la agenda no salen.
        nota: textoDe(falla?.motivo) || null,
        notaResuelta: falla?.resuelta === true
    };
};

/** El color de un día especial: ASUETO y VACACIONES amarillo; ACTIVIDAD el de la hora de su equipo o gris; NOTA blanco. */
const colorDeEspecial = (e, tipo, colorDeTabla) => {
    if (tipo === 'ASUETO' || tipo === 'VACACIONES') return COLOR_ASUETO;
    if (tipo === 'ACTIVIDAD') {
        const canon = equipoCanonico(e.equipo);
        return canon ? COLOR_HORA[canon] : colorDeTabla(e.equipo) || COLOR_GRIS;
    }
    return COLOR_BLANCO;
};

/**
 * El nombre de un día especial. ASUETO y VACACIONES siempre empiezan con «ASUETO» (la TV solo reconoce el día libre si
 * el nombre lo contiene: frontend rediseno2/gestion/calendario.js › esAsueto): «ASUETO», «ASUETO · VACACIONES»,
 * «ASUETO · DÍA DE LA CONSTITUCIÓN».
 */
export const nombreDeEspecial = (e) => {
    const tipo = plano(e?.tipo);
    const texto = textoDe(e?.texto);
    if (tipo === 'ASUETO' || tipo === 'VACACIONES') {
        const base = texto || (tipo === 'VACACIONES' ? 'VACACIONES' : '');
        if (!base) return 'ASUETO';
        return plano(base).startsWith('ASUETO') ? base : `ASUETO · ${base}`;
    }
    return texto || tipo || 'NOTA';
};

/** Un día especial en una fecha → una «cita sin hora», como hoy entran ASUETO, los controles y los cumpleaños. */
const citaDeEspecial = (e, f, colorDeTabla) => {
    const tipo = plano(e.tipo);
    const { fecha, mesIndex, anio, dia, nombreDia } = camposDeFecha(f);
    return {
        nombre: nombreDeEspecial(e),
        cliente: null,
        hora: null,
        tipoProyecto: 'NORMAL',
        equipoHora: null,
        fecha,
        mesIndex,
        anio,
        color: copia(colorDeEspecial(e, tipo, colorDeTabla)),
        colorHora: null,
        dia,
        nombreDia,
        nota: null,
        notaResuelta: false
    };
};

const numeroDeVisita = (v) => {
    if (Number.isFinite(v?.numero)) return v.numero;
    const n = Number(/(\d+)\s*$/.exec(textoDe(v?.id))?.[1]);
    return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
};

/** Por hora de inicio (las que no tienen hora al final) y, en empate, por número. */
const porHoraYNumero = (a, b) => {
    const ia = Number.isFinite(a?.inicioMin) ? a.inicioMin : Number.POSITIVE_INFINITY;
    const ib = Number.isFinite(b?.inicioMin) ? b.inicioMin : Number.POSITIVE_INFINITY;
    if (ia !== ib) return ia < ib ? -1 : 1;
    const na = numeroDeVisita(a);
    const nb = numeroDeVisita(b);
    return na === nb ? 0 : na < nb ? -1 : 1;
};

const cubreElDia = (e, f) => {
    const desde = fechaValida(e?.desde);
    const hasta = fechaValida(e?.hasta) || desde;
    return !!desde && desde <= f && f <= hasta;
};

/**
 * El mes de la puerta → la respuesta de leerCalendarioMes:
 *   { success: true, data: { mes, semanas: [{ dias: [{ nombre, numero, proyectos }] }], proyectos, anio, fuente }, ultimaActualizacion }
 * Una semana por cada semana de la puerta (siempre 7 días, de domingo a sábado; la primera de FEBRERO empieza con 31,
 * igual que la hoja). En cada día van primero los días especiales y luego las visitas por hora (sin hora al final) y en
 * empate por número. `data.proyectos` es la misma lista, plana y en el mismo orden. Solo se suman `anio` y
 * `fuente: 'operacion'` al mes; a las citas no se les agrega nada (ni id, ni pedido, ni obra). Pura.
 */
export const mesComoHoja = (datos, mesTexto, { sinEquipo = 'pintura' } = {}) => {
    const conPintura = sinEquipo != null && String(sinEquipo).trim().toLowerCase() !== 'null';
    const porDia = new Map();
    for (const v of Array.isArray(datos?.visitas) ? datos.visitas : []) {
        const f = fechaValida(v?.fecha);
        if (!f) continue;
        if (!porDia.has(f)) porDia.set(f, []);
        porDia.get(f).push(v);
    }
    for (const lista of porDia.values()) lista.sort(porHoraYNumero);
    const especiales = (Array.isArray(datos?.dias) ? datos.dias : []).filter((e) => e && plano(e.tipo) !== 'ANUNCIO');
    const filas = Array.isArray(datos?.equipos?.filas) ? datos.equipos.filas : [];
    const colorDeTabla = (equipo) => {
        const p = plano(equipo);
        if (!p) return null;
        const fila = filas.find((x) => plano(x?.equipo) === p || plano(x?.etiqueta) === p);
        return rgbDeHex(fila?.colorHora);
    };

    const semanas = [];
    const proyectos = [];
    for (const s of Array.isArray(datos?.semanas) ? datos.semanas : []) {
        const dias = [];
        for (const crudo of Array.isArray(s?.dias) ? s.dias : []) {
            const f = fechaValida(crudo);
            if (!f) continue;
            const citas = [
                ...especiales.filter((e) => cubreElDia(e, f)).map((e) => citaDeEspecial(e, f, colorDeTabla)),
                ...(porDia.get(f) || []).map((v) => citaDeVisita(v, f, conPintura))
            ];
            const { dia, nombreDia } = camposDeFecha(f);
            dias.push({ nombre: nombreDia, numero: dia, proyectos: citas });
            proyectos.push(...citas);
        }
        semanas.push({ dias });
    }
    const generado = Date.parse(textoDe(datos?.generado));
    return {
        success: true,
        data: { mes: mesTexto, semanas, proyectos, anio: Number(datos?.anio), fuente: 'operacion' },
        ultimaActualizacion: new Date(Number.isFinite(generado) ? generado : Date.now()).toISOString()
    };
};

/** Nombres sin vacíos ni repetidos (sin importar mayúsculas ni acentos), en su orden. */
const sinRepetir = (lista) => {
    const vistos = new Set();
    const salida = [];
    for (const x of lista) {
        const t = textoDe(x);
        const clave = plano(t);
        if (!t || vistos.has(clave)) continue;
        vistos.add(clave);
        salida.push(t);
    }
    return salida;
};

/**
 * La tabla de equipos del mes → la respuesta de obtenerDistribucionEquipos:
 *   { success: true, data: { equipos: [{ nombre, responsable, integrantes, totalIntegrantes, color, tipoEquipo }], total, filaEncontrada: null } }
 * Cada fila en su orden, sin FALTAS y sin las que no tienen a nadie: nombre = la etiqueta de la hoja («EQUIPO 1»),
 * integrantes = [responsable, ...integrantes] sin vacíos ni repetidos, responsable = el primero (como lee hoy el Taller),
 * color = el de la tabla y tipoEquipo = getEquipoFromColor de ese color (la MISMA función de la hoja).
 * Sin tabla (la puerta respondió `filas: []`): la respuesta de hoy cuando no se encuentra la tabla, con su aviso. Pura.
 */
export const equiposComoHoja = (datos) => {
    const filas = (Array.isArray(datos?.equipos?.filas) ? datos.equipos.filas : []).filter((f) => f && typeof f === 'object');
    if (!filas.length) return { success: true, data: { equipos: [], total: 0 }, warning: AVISO_SIN_TABLA };
    const enOrden = filas
        .map((f, i) => ({ f, i, orden: Number.isFinite(f.orden) ? f.orden : i }))
        .sort((a, b) => a.orden - b.orden || a.i - b.i)
        .map((x) => x.f);
    const equipos = [];
    for (const f of enOrden) {
        if (plano(f.area) === 'FALTAS') continue;
        const nombre = textoDe(f.etiqueta) || textoDe(f.equipo);
        const integrantes = sinRepetir([f.responsable, ...(Array.isArray(f.integrantes) ? f.integrantes : [])]);
        if (!nombre || !integrantes.length) continue;
        const color = rgbDeHex(f.color);
        equipos.push({
            nombre,
            responsable: integrantes[0] || null,
            integrantes,
            totalIntegrantes: integrantes.length,
            color,
            tipoEquipo: getEquipoFromColor(aUno(color))
        });
    }
    return { success: true, data: { equipos, total: equipos.length, filaEncontrada: null } };
};

/**
 * Los anuncios del mes → la respuesta de leerAnunciosCalendario (10 como máximo, en el orden de la puerta).
 * Sin anuncios: { success: true, data: { anuncios: [], total: 0 } }, como hoy. Pura.
 */
export const anunciosComoHoja = (datos) => {
    const lista = (Array.isArray(datos?.anuncios) ? datos.anuncios : []).filter((a) => textoDe(a?.texto)).slice(0, 10);
    if (!lista.length) return { success: true, data: { anuncios: [], total: 0 } };
    const aTexto = (v) => (v == null ? '' : String(v));
    const anuncios = lista.map((a, i) => ({
        numero: i + 1,
        textoAnuncio: textoDe(a.texto),
        proyecto: aTexto(a.proyecto),
        equipo: aTexto(a.equipo),
        categoria: aTexto(a.categoria)
    }));
    return { success: true, data: { anuncios, total: anuncios.length, filaEncontrada: null } };
};

/* ───────────── la llamada a la puerta ───────────── */

/** Un error de la agenda con su código (sin URL, sin llave, sin datos). */
export class ErrorAgenda extends Error {
    constructor(mensaje, { codigo = 'otro', status = null } = {}) {
        super(mensaje);
        this.name = 'ErrorAgenda';
        this.codigo = codigo;
        this.status = status;
    }
}

/** OPERACION_URL y LLAVE_HACIA_OPERACION (las de los festivos y las obras), o null si falta alguna. */
export const conexionOperacion = (env = process.env) => {
    const url = textoDe(env.OPERACION_URL).replace(/\/+$/, '');
    const llave = textoDe(env.LLAVE_HACIA_OPERACION);
    return url && llave ? { url, llave } : null;
};

const cacheMs = (env) => {
    const n = Number(env.CALENDARIO_CACHE_MS || CACHE_MS_POR_OMISION);
    return Number.isFinite(n) && n >= 0 ? n : CACHE_MS_POR_OMISION;
};

/** Qué tiene de malo una respuesta de la puerta (null si sirve). Solo revisa la forma, nunca la reescribe. */
const problemaDeLaRespuesta = (d, anio, mes) => {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return 'no es un objeto';
    if (d.sistema !== 'operacion' || Number(d.version) !== 1) return 'no es la versión 1 de la puerta';
    if (Number(d.anio) !== anio || Number(d.mes) !== mes) return 'trae otro mes';
    if (!Array.isArray(d.semanas) || !d.semanas.length) return 'sin semanas';
    if (d.semanas.some((s) => !Array.isArray(s?.dias) || s.dias.length !== 7 || s.dias.some((f) => !fechaValida(f)))) return 'una semana no trae sus 7 días';
    if (!Array.isArray(d.visitas)) return 'sin lista de visitas';
    if (d.dias != null && !Array.isArray(d.dias)) return 'los días especiales no son una lista';
    if (d.anuncios != null && !Array.isArray(d.anuncios)) return 'los anuncios no son una lista';
    return null;
};

/** Lo que /salud necesita saber, sin datos: la última lectura buena, el último error y si el corte cuadra. */
const estado = { ultimaBuena: null, ultimoError: null, corteDistinto: false, ultimoEnsayo: null };
const promesas = new Map();  // 'anio|mes' → { t, promesa, fallo }
const respaldos = new Map(); // 'anio|mes' → { t, datos } (la última respuesta buena)
const ensayos = new Map();   // 'anio|mes' → cuándo se ensayó

const avisoDeTabla = (d) => {
    const eq = d?.equipos;
    if (!eq || !Array.isArray(eq.filas) || !eq.filas.length) return 'sin tabla de equipos';
    if (eq.respaldo === true) return 'la tabla de equipos es la de respaldo (la de la hoja)';
    return null;
};

const pedirMes = async (anio, mes, { env, fetchFn }) => {
    const c = conexionOperacion(env);
    if (!c) throw new ErrorAgenda('Falta OPERACION_URL o LLAVE_HACIA_OPERACION', { codigo: 'sin-configurar' });
    let r;
    try {
        r = await fetchFn(`${c.url}${RUTA_AGENDA_MES}?anio=${anio}&mes=${mes}`, {
            headers: { Authorization: `Bearer ${c.llave}`, 'X-3G-Origen': 'planta', Accept: 'application/json' },
            signal: AbortSignal.timeout(ESPERA_MS)
        });
    } catch (e) {
        // Sin el texto del error: puede traer la dirección del servidor.
        throw new ErrorAgenda(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `Operación no respondió en ${ESPERA_MS / 1000} s` : 'Operación no respondió', { codigo: 'red' });
    }
    if (r.status === 409) throw new ErrorAgenda('Operación dice que ese mes vive en la hoja (409): TALLER_AGENDA_DESDE y AGENDA_DESDE no cuadran', { codigo: 'mes-de-la-hoja', status: 409 });
    if (r.status === 429) throw new ErrorAgenda('La puerta de Operación respondió 429 (se acabó la cuota del minuto)', { codigo: 'cuota', status: 429 });
    if (!r.ok) throw new ErrorAgenda(`Operación respondió ${r.status}`, { codigo: 'http', status: r.status });
    let datos;
    try { datos = await r.json(); } catch { throw new ErrorAgenda('La respuesta de Operación no es JSON', { codigo: 'respuesta' }); }
    const problema = problemaDeLaRespuesta(datos, anio, mes);
    if (problema) throw new ErrorAgenda(`La respuesta de Operación no sirve: ${problema}`, { codigo: 'respuesta' });
    if (datos.corte !== agendaDesdeTaller(env)) {
        estado.corteDistinto = true;
        throw new ErrorAgenda('El corte de la agenda de Operación no es el de TALLER_AGENDA_DESDE', { codigo: 'corte-distinto' });
    }
    estado.corteDistinto = false;
    return datos;
};

/**
 * Lee un mes de la puerta (mes = 1-12). Guarda la PROMESA por año y mes durante CALENDARIO_CACHE_MS (60 s), así dos
 * pantallas a la vez hacen una sola llamada y las tres formas (mes, equipos y anuncios) salen de la misma respuesta; una
 * que falló se guarda 15 s. Cada respuesta buena queda como respaldo. Lanza ErrorAgenda si algo falla (sin configurar,
 * red, 409, 429, otro estado, forma rara o corte distinto).
 */
export const leerMesDeOperacion = (anio, mes, { env = process.env, fetchFn = (...a) => globalThis.fetch(...a), ahora = Date.now } = {}) => {
    const a = Number(anio);
    const m = Number(mes);
    const clave = `${a}|${m}`;
    const t = instanteDe(ahora);
    const guardada = promesas.get(clave);
    if (guardada && t - guardada.t < (guardada.fallo ? FALLA_CACHE_MS : cacheMs(env))) return guardada.promesa;
    const entrada = { t, fallo: false, promesa: null };
    entrada.promesa = pedirMes(a, m, { env, fetchFn }).then(
        (datos) => {
            const tFin = instanteDe(ahora);
            respaldos.set(clave, { t: tFin, datos });
            estado.ultimaBuena = { anio: a, mes: m, t: tFin, visitas: datos.visitas.length, aviso: avisoDeTabla(datos) };
            return datos;
        },
        (e) => {
            entrada.fallo = true;
            const err = e instanceof ErrorAgenda ? e : new ErrorAgenda('No se pudo leer la agenda de Operación');
            estado.ultimoError = { anio: a, mes: m, t: instanteDe(ahora), mensaje: err.message.slice(0, 200), codigo: err.codigo, status: err.status };
            throw err;
        }
    );
    promesas.set(clave, entrada);
    return entrada.promesa;
};

/** Fallas que no se tapan con el respaldo: dicen que los cortes del Taller y de Operación no cuadran. */
const SIN_RESPALDO = new Set(['mes-de-la-hoja', 'corte-distinto']);

/**
 * Lo que usa el calendario del Taller para un mes de la agenda (mesTexto = «ENERO»…):
 *   - la puerta respondió bien y su corte es el de TALLER_AGENDA_DESDE → los datos;
 *   - falló y hay respaldo de hace ≤ TALLER_AGENDA_RESPALDO_MS → el respaldo, con un WARN;
 *   - si no (o fue un 409 o un corte distinto) → LANZA «Error al leer calendario del mes …: Operación no respondió
 *     (agenda)». Error ≠ vacío: el controlador responde el 500 de siempre y la pasada de 5 min se cancela sin avisar
 *     «ya no se instala». Nunca un mes vacío porque Operación falló.
 */
export const mesDeOperacionOError = async (mesTexto, anio, { env = process.env, fetchFn, ahora = Date.now } = {}) => {
    const mes = indiceMes(mesTexto) + 1;
    const etiqueta = `${textoDe(mesTexto).toUpperCase()} ${anio}`;
    const falla = (causa) => new Error(`Error al leer calendario del mes ${mesTexto}: Operación no respondió (agenda)`, { cause: causa });
    if (!mes) throw falla(new ErrorAgenda('Mes desconocido', { codigo: 'mes' }));
    try {
        return await leerMesDeOperacion(anio, mes, { env, ahora, ...(fetchFn ? { fetchFn } : {}) });
    } catch (e) {
        const r = SIN_RESPALDO.has(e?.codigo) ? null : respaldos.get(`${Number(anio)}|${mes}`);
        const edad = r ? instanteDe(ahora) - r.t : Number.POSITIVE_INFINITY;
        if (r && edad <= respaldoAgendaMs(env)) {
            console.warn(`⚠️ [Agenda de Operación] ${etiqueta}: ${e?.message}; se usa la última lectura buena (hace ${Math.max(0, Math.round(edad / 60000))} min)`);
            return r.datos;
        }
        console.warn(`⚠️ [Agenda de Operación] ${etiqueta}: ${e?.message}`);
        throw falla(e);
    }
};

/**
 * Con TALLER_AGENDA_OPERACION=ensayo: lee de la puerta un mes de la agenda (dentro de la ventana), arma la forma de hoy y
 * lo deja en el registro y en /salud, una vez cada 10 min por mes. NUNCA cambia la respuesta ni lanza (quien llama no lo
 * espera). En cualquier otro modo, o fuera de la ventana, no hace nada.
 */
export const ensayarMes = async (anio, mes, { env = process.env, fetchFn, ahora = Date.now } = {}) => {
    const a = Number(anio);
    const m = Number(mes);
    let t = null;
    try {
        if (modoAgendaOperacion(env) !== 'ensayo' || !mesEnVentanaAgenda(a, m, env, ahora)) return null;
        const clave = `${a}|${m}`;
        t = instanteDe(ahora);
        const previo = ensayos.get(clave);
        if (previo != null && t - previo < ENSAYO_CADA_MS) return null;
        ensayos.set(clave, t);
        const datos = await leerMesDeOperacion(a, m, { env, ahora, ...(fetchFn ? { fetchFn } : {}) });
        const mesHoja = mesComoHoja(datos, MESES[m - 1], { sinEquipo: sinEquipoAgenda(env) });
        const equipos = equiposComoHoja(datos);
        const resumen = {
            anio: a, mes: m,
            visitas: datos.visitas.length,
            dias: (datos.dias || []).length,
            equipos: equipos.data.total,
            citas: mesHoja.data.proyectos.length
        };
        console.log(`🗓️ agenda de Operación (ensayo): ${MESES[m - 1]} ${a} · ${resumen.visitas} visitas, ${resumen.dias} días, ${resumen.equipos} equipos`);
        estado.ultimoEnsayo = { ...resumen, t, error: null };
        return resumen;
    } catch (e) {
        const mensaje = String(e?.message || e).slice(0, 200);
        console.warn(`⚠️ agenda de Operación (ensayo): ${MESES[m - 1] || m} ${a} · ${mensaje}`);
        estado.ultimoEnsayo = { anio: a, mes: m, t, error: mensaje };
        return null;
    }
};

const horaMexico = (ms) => new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));

/**
 * Pieza `agenda-operacion` de /salud (solo con el modo NO apagado; si no, null). Solo nombres de variables, nunca valores.
 *   mal:   falta OPERACION_URL o LLAVE_HACIA_OPERACION, o la última lectura falló hace menos de 10 min (también un 429);
 *   aviso: en ensayo, el corte de la puerta no es el de TALLER_AGENDA_DESDE, la puerta respondió con la tabla de
 *          respaldo o sin tabla de equipos, o TALLER_AGENDA_DESDE no es el domingo de inicio de un mes operativo (ese mes
 *          no sale de la agenda: revisión 2, §9.5);
 *   ok:    «ENERO 2027 leído a las 09:15 (N visitas)».
 */
export const piezaAgendaOperacion = ({ env = process.env, ahora = Date.now } = {}) => {
    const modo = modoAgendaOperacion(env);
    if (modo === 'apagada') return null;
    const pieza = { id: 'agenda-operacion', nombre: 'Agenda de instalaciones (Operación)' };
    if (!conexionOperacion(env)) return { ...pieza, estado: 'mal', mensaje: 'Falta OPERACION_URL o LLAVE_HACIA_OPERACION: el Taller no puede leer la agenda' };
    const t = instanteDe(ahora);
    const { ultimaBuena: b, ultimoError: e } = estado;
    if (e && (!b || e.t >= b.t) && t - e.t < RECIENTE_MS) {
        const cual = `${MESES[e.mes - 1] || e.mes} ${e.anio}`;
        return { ...pieza, estado: 'mal', mensaje: e.codigo === 'cuota' ? `La puerta respondió 429 al leer ${cual}` : `No se pudo leer ${cual}: ${e.mensaje}` };
    }
    const avisos = [];
    if (modo === 'ensayo') avisos.push('En ensayo (TALLER_AGENDA_OPERACION=ensayo): las pantallas siguen como antes');
    if (estado.corteDistinto) avisos.push('el corte de la puerta no es el de TALLER_AGENDA_DESDE');
    if (b?.aviso) avisos.push(`${MESES[b.mes - 1]} ${b.anio}: ${b.aviso}`);
    const aMedioMes = avisoCorteAMedioMes(env);
    if (aMedioMes) avisos.push(aMedioMes);
    const leido = b ? `${MESES[b.mes - 1]} ${b.anio} leído a las ${horaMexico(b.t)} (${b.visitas} visitas)` : 'Todavía no se ha leído ningún mes';
    return { ...pieza, estado: avisos.length ? 'aviso' : 'ok', mensaje: [leido, ...avisos].join(' · ') };
};

/** Solo para pruebas: olvida la caché, los respaldos, los ensayos y el estado. */
export const _olvidarAgendaOperacion = () => {
    promesas.clear();
    respaldos.clear();
    ensayos.clear();
    estado.ultimaBuena = null;
    estado.ultimoError = null;
    estado.corteDistinto = false;
    estado.ultimoEnsayo = null;
};

export default {
    leerMesDeOperacion, mesDeOperacionOError, mesComoHoja, equiposComoHoja, anunciosComoHoja, ensayarMes, piezaAgendaOperacion
};
