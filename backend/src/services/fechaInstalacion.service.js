/**
 * FECHA DE INSTALACIÓN REAL DE CADA PROYECTO — la del calendario, no solo la del Índice.
 *
 * La hoja de Producción (col D → `fecha_limite`) trae la fecha que se pactó al vender; el
 * calendario de instalaciones es donde se mueve el día a día. El dashboard ya cruzaba las dos
 * (frontend/src/utils/produccion.js · aplicarFechasCalendario), pero el backend —de donde el
 * bot saca los recordatorios del grupo de PRODUCCIÓN— solo veía la col D. Caso 21-sep-2026:
 * CLIENTE A se adelantó en el calendario al lunes 21 con la col D en 02-oct y el grupo
 * nunca se enteró.
 *
 * Aquí vive la MISMA regla que el dashboard, para que los dos digan lo mismo:
 *  · Cita del calendario en el MES EN CURSO → manda el calendario, siempre (regla del
 *    usuario del 23-sep-2026, la misma del dashboard). Antes una cita posterior a la col D
 *    se ignoraba: CLIENTE B (col D 21-sep, cita 2-oct) se quedó con el 21-sep y el
 *    aviso de las 16:00 del 1-oct no lo vio.
 *  · Cita de un mes posterior → solo si la col D va después o está vacía (o es MTO, que se
 *    rige solo por el calendario).
 *  · Varios días seguidos = una sola instalación: cuenta el primer día del último bloque.
 *  · Los RETIROS no son entrega. Dos nombres con distinto número (II, 2) no se cruzan.
 */
import { createHash } from 'node:crypto';
import { Op } from 'sequelize';
// 2-ene-2027 · Distinguir las lecturas que ya se reintentaron.
import { ErrorHojas } from './clienteHojas.service.js';
import { leerCalendarioMes } from './googleSheets.service.js';
import { ProduccionProyecto, AvisoWhatsApp, Configuracion } from '../models/index.js';
import { isWhatsAppEnabled } from './whatsapp.service.js';
// 6-nov-2026 (revisión, punto 9): retiro, cimentación y tipo de cita salen del vocabulario único del calendario.
import { esRetiro, esCimentacion, clasificarCita, TIPOS_CITA, celdasNoEntendidas, vocabularioUnico } from '../utils/vocabularioCalendario.js';
// Etapa T (4-dic-2026): la foto silenciosa al cambiar de fuente (hoja ↔ agenda de Operación), solo con la agenda no apagada.
import { modoAgendaOperacion, fuenteDelMes, resumenAgenda, inicioMesOperativo, mesOperativoDe, VARIABLES_AGENDA } from '../utils/aniosTaller.js';
// 10-dic-2026 · Las lecturas históricas pueden fallar sin detener las fechas de Operación.
import { BANDERA_TALLER_2027, taller2027SinDrive } from '../config/taller2027.js';
import { esObraDe2027 } from './produccionB2.service.js';

const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
    'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

/** Fecha de HOY en México (el servidor corre en UTC: a las 18:00 de aquí allá ya es mañana). */
export const hoyMexico = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());

export const sumarDias = (isoFecha, n) => {
    const [y, m, d] = isoFecha.split('-').map(Number);
    const f = new Date(Date.UTC(y, m - 1, d + n));
    return f.toISOString().slice(0, 10);
};

// ---------- Cruce de nombres (copia de frontend/src/utils/produccion.js) ----------
export const normalizarNombre = (str) => {
    if (!str) return '';
    return str
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
};

const levenshtein = (a, b) => {
    const matrix = [];
    for (let i = 0; i <= b.length; i++) matrix[i] = [i];
    for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
    for (let i = 1; i <= b.length; i++) {
        for (let j = 1; j <= a.length; j++) {
            const cost = b[i - 1] === a[j - 1] ? 0 : 1;
            matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost);
        }
    }
    return matrix[b.length][a.length];
};

const PALABRAS_DE_CITA = new Set(['mto', 'gtia', 'retiro', 'reinst', 'reinstalacion', 'instalacion', 'extensivo', 'falla']);
/**
 * Lo que el calendario le agrega a una cita para decir DÓNDE o DE QUÉ es el trabajo. No es
 * parte del nombre del cliente, así que no tiene por qué aparecer en el nombre del proyecto:
 * "CLIENTE F / COCINA" sigue siendo el proyecto de CLIENTE F.
 */
const PALABRAS_DE_OBRA = new Set([
    'garantia', 'almacen', 'bodega', 'cocina', 'jardin', 'terraza', 'patio', 'alberca',
    'oficina', 'oficinas', 'salon', 'local', 'sucursal', 'estacionamiento', 'techo', 'domo',
    'membrana', 'membranas', 'toldo', 'toldos', 'lona', 'lonas', 'velaria', 'velarias',
    'cubierta', 'cubiertas', 'porton', 'barandal', 'escalera', 'fachada', 'piezas', 'extra',
    'extras', 'seccion', 'etapa', 'frente', 'area', 'zona'
]);
const NUMERALES = new Set(['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
const numeralesDe = (n) => n.split(' ').filter(t => NUMERALES.has(t)).sort().join(' ');
const nombreBase = (n) => n.split(' ').filter(t => t && !PALABRAS_DE_CITA.has(t)).join(' ');

const matchNombre = (nombreA, nombreB) => {
    const a = normalizarNombre(nombreA);
    const b = normalizarNombre(nombreB);
    if (!a || !b) return false;
    if (a === b) return true;
    if (numeralesDe(a) !== numeralesDe(b)) return false;
    if (a.length >= 8 && b.length >= 8 && (a.includes(b) || b.includes(a))) return true;
    const maxLen = Math.max(a.length, b.length);
    return maxLen > 0 && 1 - levenshtein(a, b) / maxLen >= 0.8;
};

const inicioUltimoBloque = (fechasAsc) => {
    if (!fechasAsc.length) return null;
    const toUTC = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
    let inicio = fechasAsc[0];
    for (let i = 1; i < fechasAsc.length; i++) {
        if ((toUTC(fechasAsc[i]) - toUTC(fechasAsc[i - 1])) / 86400000 > 1) inicio = fechasAsc[i];
    }
    return inicio;
};

const citasPorNombre = (citas, unico = vocabularioUnico()) => {
    const mapa = {};
    for (const cp of citas || []) {
        const key = normalizarNombre(cp.nombre);
        // CIMENTACIÓN = trabajo de producción en la obra; la instalación va DESPUÉS, cuando
        // termina (CLIENTE C: cimentación mar-mié, instalación jueves). Casi siempre
        // va en el 2o renglón (`cliente`): mirando solo el nombre, el martes salía como instalación.
        if (!key || esCimentacion(cp, unico) || !cp.fecha) continue;
        const lista = (mapa[key] = mapa[key] || []);
        // El RETIRO casi siempre va en el segundo renglón de la celda ("CLIENTE D" + "MTO RETIRO"),
        // que llega como `cliente`. Mirando solo el nombre, el retiro contaba como instalación y
        // a ENCARGADO A se le preguntaba por una producción que ni ha llegado al taller (19-oct-2026).
        const retiro = esRetiro(cp, unico);
        // Tipo de la cita con el vocabulario único (solo se informa: tipo_cita de la agenda y tipoCita de la puerta).
        // Dos: sin y con producto EXTENSIVO, porque aquí todavía no se sabe de qué obra es (contrato «tipo de cita v1»).
        const tipo = clasificarCita(cp).tipo;
        const tipoExt = clasificarCita(cp, { esExtensivo: true }).tipo;
        // D8 · PLA-22: un día con hora (en cualquiera de sus renglones) es una cita agendada; sin hora es la fecha
        // límite que escribe Operación. Solo se anota: qué fecha manda no cambia.
        const previa = lista.find(c => c.fecha === cp.fecha);
        if (previa) { if (cp.hora) previa.conHora = true; if (!retiro) { previa.retiro = false; previa.tipos.add(tipo); previa.tiposExt.add(tipoExt); } }
        else lista.push({ fecha: cp.fecha, retiro, conHora: !!cp.hora, tipos: new Set(retiro ? [] : [tipo]), tiposExt: new Set(retiro ? [] : [tipoExt]) });
    }
    return mapa;
};

/**
 * Las citas de CIMENTACIÓN, aparte: no son la instalación, pero dicen que la instalación todavía
 * no llega. Si el proyecto tiene cimentación el mismo día o después de su fecha del Índice, esa
 * fecha ya no sirve: la instalación va cuando termine la cimentación y se pregunta cuando aparezca
 * en el calendario (regla del usuario, 5-nov-2026: CLIENTE E / GTIA / CIMENTACIÓN).
 */
const citasDeCimentacion = (citas, unico = vocabularioUnico()) => {
    const mapa = {};
    for (const cp of citas || []) {
        const key = normalizarNombre(cp.nombre);
        if (!key || !cp.fecha || !esCimentacion(cp, unico)) continue;
        (mapa[key] = mapa[key] || []).push({ fecha: cp.fecha, retiro: false });
    }
    return mapa;
};

const buscarFechaInstalacion = (nombreProyecto, mapa) => {
    const nombreProd = normalizarNombre(nombreProyecto);
    if (!nombreProd) return null;
    const nombresCalendario = Object.keys(mapa);
    const baseProd = nombreBase(nombreProd);
    let nombres = nombresCalendario.filter(n => nombreBase(n) === baseProd);
    if (nombres.length === 0) {
        nombres = nombresCalendario.filter(n => matchNombre(nombreProd, n));
        if (nombres.length > 1) {
            const similitud = (n) => {
                const a = nombreBase(n), b = baseProd;
                return 1 - levenshtein(a, b) / (Math.max(a.length, b.length) || 1);
            };
            const mejor = nombres.reduce((m, n) => (similitud(n) > similitud(m) ? n : m));
            nombres = nombres.filter(n => nombreBase(n) === nombreBase(mejor));
        }
    }
    if (nombres.length === 0) return null;
    return { nombres, fechas: fechasDe(nombres, mapa) };
};

/** Fechas de instalación de esas citas (los RETIROS no son entrega). */
const fechasDe = (nombres, mapa) => {
    const fechas = new Set();
    for (const n of nombres) for (const c of mapa[n] || []) if (!c.retiro) fechas.add(c.fecha);
    return fechas;
};

/**
 * Pedazos del nombre de una cita con los que se puede reconocer a un cliente. En el
 * calendario la celda es chica y el nombre completo no cabe, así que escriben un trozo:
 * "NOMBRE2 APELLIDO1" por "NOMBRE1 NOMBRE2 APELLIDO1 APELLIDO2", "CLIENTE F" por
 * "CLIENTE F | PERSONA A - PERSONA B / ALMACÉN". Se ignoran las palabras de la cita
 * y las cortas, que no distinguen a nadie ("LA", "DE", "MTO").
 */
const trozosDistintivos = (nombreCita) => normalizarNombre(nombreCita)
    .split(' ')
    .filter(t => t.length >= 4 && !PALABRAS_DE_CITA.has(t) && !PALABRAS_DE_OBRA.has(t) && !NUMERALES.has(t));

// ---------- API ----------

/**
 * Citas del calendario del mes anterior, el en curso y el siguiente. La semana que cruza de
 * mes puede vivir en cualquiera de las dos pestañas: 27-sep → 3-oct está en SEPTIEMBRE, así
 * que el 1-oct, leyendo solo OCTUBRE y NOVIEMBRE, la cita del 2-oct de CLIENTE B no
 * existía. Cada cita ya trae su fecha real resuelta por leerCalendarioMes.
 */
/**
 * Mes y año de la pestaña que está `delta` meses después del mes de `hoy` (AAAA-MM-DD). Frente 03: el mes que sigue a
 * DICIEMBRE es ENERO del año que viene (antes se leía ENERO del mismo libro: el de un año antes) y el anterior a ENERO
 * es DICIEMBRE del año pasado. Pura.
 */
export const pestanaRelativa = (hoy, delta) => {
    const total = Number(hoy.slice(0, 4)) * 12 + (Number(hoy.slice(5, 7)) - 1) + delta;
    return { mes: MESES[((total % 12) + 12) % 12], anio: Math.floor(total / 12) };
};

// 10-dic-2026 · Se distingue un mes de la hoja de un error de la agenda.
const leerMesDeCitas = async ({ mes, anio }, leer, hoy) => {
    const fuente = fuenteDelMes(anio, mes, process.env, hoy);
    try {
        const r = await leer(mes, anio, fuente);
        return { citas: r?.data?.proyectos || [], fuente, falloHistorico: false };
    } catch (error) {
        if (fuente !== 'hoja') throw error;
        console.warn(`⚠️ [Calendario] No se pudo leer el mes histórico ${mes} ${anio}.`);
        return { citas: [], fuente, falloHistorico: true };
    }
};

// 11-dic-2026 · Se reintentan todas las lecturas antes de permitir que falte un mes histórico en la pasada.
export const leerCitasDelCorte = async (hoy = hoyMexico(),
    leer = (mes, anio) => conReintento(() => leerCalendarioMes(mes, anio), mes),
    { incluirMesAnterior = false } = {}
) => {
    const mesIdx = Number(hoy.slice(5, 7)) - 1;
    const [actual, siguiente, anterior] = await Promise.all([0, 1, -1].map(delta => leerMesDeCitas(pestanaRelativa(hoy, delta), leer, hoy)));
    const citas = [...actual.citas, ...siguiente.citas, ...anterior.citas.filter(c => c.mesIndex === mesIdx)];
    const meses = [actual, siguiente, anterior];
    // 11-dic-2026 · La agenda usa el mes anterior completo para los retiros sin volver a pedirlo.
    return {
        citas,
        agendaLeida: meses.some(m => m.fuente === 'operacion'),
        falloHistorico: meses.some(m => m.falloHistorico),
        ...(incluirMesAnterior ? { citasAnteriores: anterior.citas } : {})
    };
};

export const leerCitasCercanas = async (hoy = hoyMexico()) => {
    // 11-dic-2026 · Los consumidores de esta lista necesitan saber si faltó algún mes.
    const mesIdx = Number(hoy.slice(5, 7)) - 1;
    const citas = [];
    for (const { mes, anio } of [pestanaRelativa(hoy, 0), pestanaRelativa(hoy, 1)]) {
        const r = await conReintento(() => leerCalendarioMes(mes, anio), mes);
        citas.push(...(r?.data?.proyectos || []));
    }
    // Del mes anterior solo la cola que ya es de este mes: sus citas viejas cambiarían la
    // fecha de proyectos que se quedaron abiertos y dispararían avisos de "cambió".
    const { mes: anterior, anio: anioAnterior } = pestanaRelativa(hoy, -1);
    const r = await conReintento(() => leerCalendarioMes(anterior, anioAnterior), anterior);
    citas.push(...(r?.data?.proyectos || []).filter(c => c.mesIndex === mesIdx));
    return citas;
};

/** El mes anterior COMPLETO, solo para saber si un MTO ya se retiró (no para fechas de instalación). */
export const leerCitasMesAnterior = async (hoy = hoyMexico()) => {
    const { mes: anterior, anio } = pestanaRelativa(hoy, -1);
    // 11-dic-2026 · Preparados debe distinguir una falla de lectura de un mes sin retiros.
    const r = await conReintento(() => leerCalendarioMes(anterior, anio), anterior);
    return r?.data?.proyectos || [];
};

/**
 * Sheets falla de vez en cuando por cuota, y ahí el calendario se cae entero: la agenda
 * contesta con la fecha del Índice y un proyecto que hoy se instala parece haberse recorrido.
 * El 29-sep-2026 eso cerró sola la pregunta de CLIENTE G ("cambió su fecha en el
 * calendario"). Un tropiezo no puede costar eso: se reintenta antes de rendirse.
 */
const conReintento = async (fn, etiqueta, intentos = 3) => {
    let ultimo;
    for (let i = 1; i <= intentos; i++) {
        try { return await fn(); } catch (e) {
            // 2-ene-2027 · Las hojas propias ya agotaron sus intentos en el cliente.
            if (e instanceof ErrorHojas) throw e;
            ultimo = e;
            if (i < intentos) {
                console.warn(`⏳ Calendario ${etiqueta}: ${e.message} — reintento ${i}/${intentos - 1}`);
                await new Promise((r) => setTimeout(r, i * 2000));
            }
        }
    }
    throw ultimo;
};

/**
 * El tipo de cita de una obra (vocabulario único, contrato «tipo de cita v1»): el de mayor prioridad entre las citas de
 * su día (en el orden de TIPOS_CITA). Si la obra es EXTENSIVO en el Índice, cada celda se lee con el producto EXTENSIVO
 * (`tiposSiEsExtensivo`): EXTENSIVO, salvo el retiro y la garantía. Sin cita (fecha del Índice): el tipo del Índice, y
 * EXTENSIVO si la obra lo es (salvo una GTIA). Solo informa: no cambia qué fecha manda.
 */
export const tipoDeObra = (p, tiposDelDia = [], tiposSiEsExtensivo = null) => {
    const tipoIndice = String(p?.tipo_proyecto || '').trim().toUpperCase();
    const tipos = p?.es_extensivo && tiposSiEsExtensivo ? tiposSiEsExtensivo : tiposDelDia;
    if (tipos.length) return TIPOS_CITA.find(t => tipos.includes(t));
    if (p?.es_extensivo) return tipoIndice === 'GTIA' ? 'GTIA' : 'EXTENSIVO';
    return tipoIndice === 'MTO' ? 'MTO' : tipoIndice === 'GTIA' ? 'GTIA' : 'INSTALACION';
};

/**
 * Fecha de instalación que manda para cada proyecto, con la regla del dashboard.
 * `unico` = con qué regla se leen retiro y cimentación (CALENDARIO_VOCABULARIO_UNICO por omisión). La pasada de 5 min
 * la usa para comparar contra la foto con la misma regla con que se tomó (vuelta 1 de la verificación integrada).
 * @returns {Map<number, {fecha: string|null, fuente: 'calendario'|'indice'}>}
 */
export const resolverFechasInstalacion = (proyectos, citas, hoy = hoyMexico(), { citasAnteriores = [], unico = vocabularioUnico() } = {}) => {
    const mesEnCurso = hoy.slice(0, 7);
    const mapa = citasPorNombre(citas, unico);

    // 1) Cruce normal, el mismo del dashboard.
    const fechasDeProyecto = new Map();   // id → Set(fechas)
    const nombresDeProyecto = new Map();  // id → nombres del calendario que le tocaron (D8 · PLA-22: para saber si su día tiene hora)
    const reclamados = new Set();
    for (const p of proyectos) {
        const r = buscarFechaInstalacion(p.nombre, mapa);
        if (r) { fechasDeProyecto.set(p.id, r.fechas); nombresDeProyecto.set(p.id, r.nombres); r.nombres.forEach(n => reclamados.add(n)); }
    }

    // 2) Respaldo por número. El cruce normal nunca liga "X / SECCIÓN 3" con "X" (el número
    //    separa CLIENTE H de CLIENTE H II), pero el calendario escribe corto:
    //    CLIENTE A / CONTACTO / SECCIÓN 3 aparece solo como "CLIENTE A". Se liga
    //    únicamente si la cita no trae número, ningún otro proyecto la reclamó y UN SOLO
    //    proyecto abierto cuadra con ella; con dos candidatos no se adivina.
    const libres = Object.keys(mapa).filter(n => !reclamados.has(n) && !numeralesDe(n));
    const candidatos = new Map();
    for (const p of proyectos) {
        if (fechasDeProyecto.has(p.id)) continue;
        const prod = normalizarNombre(p.nombre);
        if (!numeralesDe(prod)) continue;
        const prodSinNumero = prod.split(' ').filter(t => !NUMERALES.has(t)).join(' ');
        for (const n of libres) {
            if (!matchNombre(prodSinNumero, n)) continue;
            if (!candidatos.has(n)) candidatos.set(n, []);
            candidatos.get(n).push(p.id);
        }
    }
    for (const [n, ids] of candidatos) {
        if (ids.length !== 1 || fechasDeProyecto.has(ids[0])) continue;
        fechasDeProyecto.set(ids[0], fechasDe([n], mapa));
        nombresDeProyecto.set(ids[0], [n]);
        reclamados.add(n);
    }

    // 3) Respaldo por TROZO DEL NOMBRE, de la cita hacia los proyectos. En el calendario solo
    //    cabe un pedazo del nombre ("CLIENTE F / MTO" por "CLIENTE F | PERSONA A -
    //    PERSONA B / ALMACÉN / MTO"), y ese pedazo corto no se parece al nombre largo: la
    //    cita del 1-oct quedaba huérfana y el proyecto se quedaba con una cita de septiembre.
    //    Como en el calendario solo hay proyectos ABIERTOS, se busca al revés: si todos los
    //    trozos distintivos de la cita están en UN SOLO proyecto abierto, es de ese. Con dos
    //    candidatos no se adivina: mejor sin fecha que avisarle al proyecto equivocado.
    const nombresProyecto = proyectos.map(p => ({ id: p.id, norm: normalizarNombre(p.nombre) }));
    for (const n of Object.keys(mapa)) {
        if (reclamados.has(n)) continue;
        const trozos = trozosDistintivos(n);
        // TODOS los trozos tienen que estar en el proyecto, y alguno tiene que ser largo: con
        // uno solo y corto, "NOMBRE1 GARCÍA" se pegaba al proyecto de "NOMBRE2 APELLIDO GARCÍA" por
        // el apellido. Si la cita trae un nombre que el proyecto no tiene, no es ese proyecto.
        if (!trozos.length || !trozos.some(t => t.length >= 5)) continue;
        const dueños = nombresProyecto.filter(({ norm }) => trozos.every(t => norm.includes(t)));
        if (dueños.length !== 1) continue;
        const id = dueños[0].id;
        // Se SUMAN a las que ya tenía: así la cita nueva entra en el último bloque contiguo.
        const previas = fechasDeProyecto.get(id) || new Set();
        for (const f of fechasDe([n], mapa)) previas.add(f);
        fechasDeProyecto.set(id, previas);
        nombresDeProyecto.set(id, [...(nombresDeProyecto.get(id) || []), n]);
        reclamados.add(n);
    }

    const citaDe = new Map();
    for (const [id, fechas] of fechasDeProyecto) {
        const fecha = inicioUltimoBloque([...fechas].sort());
        if (fecha) citaDe.set(id, fecha);
    }

    // ¿Ya hubo un RETIRO antes de la cita? Un MTO primero se retira de la obra, llega al taller y
    // luego se reinstala: solo esa reinstalación le toca a producción (regla del usuario,
    // 19-oct-2026). Una cita MTO sin retiro antes ES el retiro, aunque no lo diga (CLIENTE D).
    // Se mira también el mes anterior completo, porque el retiro suele ir semanas antes.
    const retiros = Object.entries(citasPorNombre([...citasAnteriores, ...(citas || [])], unico))
        .flatMap(([n, l]) => l.filter(c => c.retiro).map(c => ({ base: nombreBase(n), fecha: c.fecha })));
    const huboRetiro = (id, cita) => {
        const bases = new Set((nombresDeProyecto.get(id) || []).map(nombreBase));
        return retiros.some(r => bases.has(r.base) && r.fecha < cita);
    };

    const cimentaciones = citasDeCimentacion(citas, unico);
    const ultimaCimentacion = (p) => {
        const r = buscarFechaInstalacion(p.nombre, cimentaciones);
        return r ? [...r.fechas].sort().pop() || null : null;
    };

    const res = new Map();
    for (const p of proyectos) {
        const indice = p.fecha_limite || null;
        const cita = citaDe.get(p.id) || null;
        const soloCalendario = String(p.tipo_proyecto || '').toUpperCase() === 'MTO';
        if (cita && (soloCalendario || !indice || cita <= indice || cita.slice(0, 7) <= mesEnCurso)) {
            // conHora (D8 · PLA-22): ese día tiene una cita con hora, no solo la fecha límite. Nadie más lo lee.
            const conHora = (nombresDeProyecto.get(p.id) || []).some(n => (mapa[n] || []).some(c => c.fecha === cita && !c.retiro && c.conHora));
            const delDia = (nombresDeProyecto.get(p.id) || []).flatMap(n => (mapa[n] || []).filter(c => c.fecha === cita && !c.retiro));
            const tipos = delDia.flatMap(c => [...c.tipos]);
            const tiposExt = delDia.flatMap(c => [...c.tiposExt]);
            res.set(p.id, { fecha: cita, fuente: 'calendario', conHora, retiroPrevio: huboRetiro(p.id, cita), tipoCita: tipoDeObra(p, tipos, tiposExt), nombres: nombresDeProyecto.get(p.id) || [] });
        } else {
            const cimentacion = indice ? ultimaCimentacion(p) : null;
            if (cimentacion && cimentacion >= indice) res.set(p.id, { fecha: null, fuente: 'cimentacion', cimentacion, tipoCita: 'CIMENTACION', nombres: nombresDeProyecto.get(p.id) || [] });
            else res.set(p.id, { fecha: indice, fuente: 'indice', tipoCita: tipoDeObra(p, []), nombres: nombresDeProyecto.get(p.id) || [] });
        }
    }
    return res;
};

/**
 * ¿La última instalación de esta obra quedó como FALLA en el calendario (la hora pintada en rojo oscuro)? Con el mismo
 * cruce de nombres de la agenda (resolverFechasInstalacion) y la misma regla del dashboard (frontend/src/utils/produccion.js
 * · buscarFechaInstalacion): solo cuenta el último bloque de días seguidos; si una instalación vieja falló y ya se
 * reprogramó, manda la cita nueva. Los retiros y las cimentaciones no son la instalación. `nota` = el comentario de la
 * celda (el motivo de la falla), o null. Para reabrir Manufactura de una obra en Preparado (11-nov-2026).
 * `proyectos` = las obras abiertas (incluida esta): los respaldos por número y por trozo del nombre las necesitan.
 * @returns {{ falla: boolean, fecha: string|null, nota: string|null }}
 */
export const fallaDeInstalacion = (proyecto, proyectos, citas, { hoy = hoyMexico(), unico = vocabularioUnico() } = {}) => {
    const sinFalla = { falla: false, fecha: null, nota: null };
    const nombres = new Set(resolverFechasInstalacion(proyectos, citas, hoy, { unico }).get(proyecto?.id)?.nombres || []);
    if (!nombres.size) return sinFalla;
    const suyas = (citas || []).filter(c => c?.fecha && nombres.has(normalizarNombre(c.nombre)) && !esRetiro(c, unico) && !esCimentacion(c, unico));
    const inicio = inicioUltimoBloque([...new Set(suyas.map(c => c.fecha))].sort());
    if (!inicio) return sinFalla;
    const bloque = suyas.filter(c => c.fecha >= inicio);
    const conFalla = bloque.filter(c => c.equipoHora === 'FALLA').sort((a, b) => b.fecha.localeCompare(a.fecha));
    if (!conFalla.length) return sinFalla;
    const nota = conFalla.find(c => c.nota)?.nota || bloque.find(c => c.nota)?.nota || null;
    return { falla: true, fecha: conFalla[0].fecha, nota: nota ? String(nota).trim() || null : null };
};

/**
 * ¿La obra de esta cita es EXTENSIVO en el Índice? Con el mismo cruce de nombres de la agenda (resolverFechasInstalacion):
 * la cita se liga a la obra que reclamó su nombre. Para el campo `es_extensivo` de GET /produccion/citas (6-nov-2026).
 * @returns {(cita) => boolean}
 */
export const extensivoDeCita = (proyectos, citas, hoy = hoyMexico()) => {
    const fechas = resolverFechasInstalacion(proyectos, citas, hoy);
    const nombres = new Set();
    for (const p of proyectos) if (p.es_extensivo) for (const n of fechas.get(p.id)?.nombres || []) nombres.add(n);
    return (cita) => nombres.has(normalizarNombre(cita?.nombre));
};

/**
 * extensivoDeCita sin esperar de más a la base (vuelta 1 de la verificación integrada). GET /produccion/citas antes no
 * tocaba la base y Julia la corta a los 20 s: con el pool lleno, leer las obras podía tardar hasta 30 s y tumbar la
 * confirmación del calendario. Si las obras no llegan en `ms` (3 s) o la base da error, ninguna cita cuenta como de una
 * obra EXTENSIVO (solo la palabra de la celda) y `motivo` dice por qué. Nunca lanza.
 * @returns {Promise<{ esExtensivoDe: (cita) => boolean, motivo: string|null }>}
 */
export const ESPERA_OBRAS_MS = 3000;
export const extensivoDeCitaConTope = async (citas, { leer = () => proyectosAbiertos(), ms = ESPERA_OBRAS_MS, hoy = hoyMexico() } = {}) => {
    let t;
    try {
        const tope = new Promise((_, mal) => { t = setTimeout(() => mal(new Error(`las obras no llegaron en ${ms / 1000} s`)), ms); });
        const proyectos = await Promise.race([Promise.resolve().then(leer), tope]);
        return { esExtensivoDe: extensivoDeCita(proyectos, citas, hoy), motivo: null };
    } catch (e) {
        return { esExtensivoDe: () => false, motivo: e?.message || String(e) };
    } finally {
        clearTimeout(t);
    }
};

/**
 * Qué le falta de producción a un proyecto. Un área solo cuenta si el proyecto la tiene
 * (hay planos suyos en Drive).
 */
export const resumenProduccion = (p) => {
    const pendientes = [];
    if (p.tiene_manufactura && !p.manufactura_completado) pendientes.push('manufactura');
    if (p.tiene_herreria && !p.herreria_completado) {
        if (p.herreria_armado_completado && !p.herreria_pintado_completado) pendientes.push('herreria_pintado');
        else if (!p.herreria_armado_completado && p.herreria_pintado_completado) pendientes.push('herreria_armado');
        else pendientes.push('herreria');
    }
    const listas = [];
    if (p.tiene_manufactura && p.manufactura_completado) listas.push('manufactura');
    if (p.tiene_herreria && p.herreria_completado) listas.push('herreria');

    // Sin planos en Drive no hay áreas que contar, y solo mirando `pendientes` saldría como
    // "listo" estando en Diseño. Lo que de verdad dice que producción cerró es la etapa.
    const sinPlanos = !p.tiene_manufactura && !p.tiene_herreria;
    const etapaPasoProduccion = ['instalacion', 'completado'].includes(p.etapa_actual);
    return {
        pendientes,
        listas,
        sin_planos: sinPlanos,
        // 13-nov-2026: un área que sigue pendiente manda sobre la etapa. Una obra ya en «Preparado» a la que se le sube
        // producción nueva (CLIENTE I: manufactura subida el 13, etapa 'instalacion') salía en el grupo
        // como «producción lista» y se quedaba fuera del aviso de entrega.
        produccion_cerrada: pendientes.length === 0 && (etapaPasoProduccion || !sinPlanos)
    };
};

/** Proyectos que todavía pueden instalarse: ni completados, ni cancelados, ni dados de baja. */
export const proyectosAbiertos = () => ProduccionProyecto.findAll({
    where: {
        etapa_actual: { [Op.ne]: 'completado' },
        activo: { [Op.ne]: false },
        [Op.or]: [{ tipo_proyecto: null }, { tipo_proyecto: { [Op.notILike]: 'CANCELADO%' } }]
    },
    order: [['nombre', 'ASC']]
});

// ---------- Aviso: un proyecto se ADELANTÓ a hoy o mañana ----------
const AREAS = { manufactura: 'Manufactura', herreria: 'Herrería', herreria_armado: 'Soldadura', herreria_pintado: 'Pintura' };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES_TXT = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaEnPalabras = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const f = new Date(Date.UTC(y, m - 1, d));
    return `${DIAS[f.getUTCDay()]} ${d} de ${MESES_TXT[m - 1]}`;
};

/**
 * ¿Este cambio de fecha hay que avisarlo, y de qué tipo es?
 *  · 'adelanto': se vino encima, a hoy o mañana.
 *  · 'cambio': se movió (o se quedó sin fecha) una instalación de la semana que viene, que es
 *    de lo que el grupo ya está pendiente. CLIENTE J pasó del 23 al 29 y el
 *    grupo se quedó con la fecha vieja; CLIENTE K pasó del viernes 25 al jueves 24
 *    horas después de avisarlo y tampoco se dijo.
 *
 * Un movimiento entre fechas lejanas no se avisa: el calendario se acomoda todo el tiempo y
 * eso no le cambia el trabajo a nadie todavía.
 *
 * @returns {'adelanto'|'cambio'|null}
 */
const DIAS_VENTANA = 7;
export const clasificarCambio = ({ anterior, nueva, hoy }) => {
    if (!anterior || nueva === anterior) return null;
    const manana = sumarDias(hoy, 1);
    if (nueva && nueva < anterior && nueva >= hoy && nueva <= manana) return 'adelanto';
    // Desde ayer (una instalación de ayer que se mueve sigue importando) hasta la semana.
    const cerca = (f) => !!f && f >= sumarDias(hoy, -1) && f <= sumarDias(hoy, DIAS_VENTANA);
    if (cerca(anterior)) return 'cambio';
    if (cerca(nueva) && nueva < anterior) return 'cambio';
    return null;
};

/**
 * D8 · PLA-22 — «Sin hora» quiere decir fecha límite. Bandera SIN_HORA_ES_LIMITE (apagada por omisión).
 *
 * Desde el 28-sep Operación escribe cada pedido nuevo en el calendario en su fecha máxima y SIN hora («hay que
 * agendarlo a más tardar este día»). Cuando Oficina agenda la cita de verdad (CON hora), la fecha de la obra se
 * mueve y el grupo recibía «Cambió una instalación», aunque solo era el primer agendado.
 *  · sin poner o «0»: como siempre; no guarda ni cuenta nada.
 *  · «medir»: avisa como siempre, pero guarda si la fecha de cada obra tenía hora y anota cada «Cambió una
 *    instalación» que con la bandera en «1» no habría salido (registro «[sin-hora]» y la clave
 *    produccion_sin_hora_reporte de configuracion). Es la semana del reporte que pide D8 antes de encenderla.
 *  · «1»: no avisa «Cambió una instalación» cuando la fecha anterior era del calendario SIN hora y la nueva es la
 *    PRIMERA cita con hora de esa obra. «Se adelantó una instalación» (a hoy o mañana) sale igual, y cualquier otro
 *    cambio (una cita con hora que se mueve, una fecha límite que se recorre, una cita que se quita) también.
 * Lo que no se sabe se avisa como hoy: la primera pasada después de encenderla no tiene con qué comparar.
 */
export const modoSinHoraEsLimite = () => {
    const valor = String(process.env.SIN_HORA_ES_LIMITE ?? '').trim().toLowerCase();
    if (valor === '1') return 'exigir';
    if (valor === 'medir') return 'medir';
    return 'apagado';
};

/**
 * ¿La fecha nueva es el primer agendado de una fecha límite?
 * @param {{h: boolean|null, a: boolean}|undefined} previo - lo guardado en la pasada anterior: h = la fecha tenía
 *   hora (true), era del calendario sin hora (false) o del Índice / sin fecha (null); a = la obra ya tuvo una cita con hora.
 */
export const esPrimerAgendado = ({ previo, nueva, nuevaConHora }) =>
    !!previo && previo.h === false && !previo.a && !!nueva && nuevaConHora === true;

const CLAVE_HORA = 'produccion_fechas_instalacion_hora';
const CLAVE_REPORTE_SIN_HORA = 'produccion_sin_hora_reporte';
const DIAS_REPORTE = 30;

const cargarDetalleHora = async () => {
    const detalle = new Map();
    try {
        const fila = await Configuracion.findOne({ where: { clave: CLAVE_HORA } });
        const obj = fila?.valor ? JSON.parse(fila.valor) : {};
        for (const [id, [h, a]] of Object.entries(obj)) detalle.set(Number(id), { h: h === null ? null : h === 1, a: a === 1 });
    } catch (e) {
        console.error('⚠️ No se pudo leer si las fechas de instalación tenían hora:', e.message);
    }
    return detalle;
};

const guardarClave = async (clave, valor, descripcion) => {
    const [fila, creada] = await Configuracion.findOrCreate({ where: { clave }, defaults: { valor, descripcion } });
    if (!creada && fila.valor !== valor) await fila.update({ valor });
};

const guardarDetalleHora = (detalle) => guardarClave(
    CLAVE_HORA,
    JSON.stringify(Object.fromEntries([...detalle].map(([id, { h, a }]) => [id, [h === null ? null : (h ? 1 : 0), a ? 1 : 0]]))),
    'D8 · PLA-22: si la fecha de instalación de cada obra tenía hora y si ya tuvo una cita con hora (SIN_HORA_ES_LIMITE)'
);

/** Suma al reporte los avisos que la regla calla (o callaría, en «medir»). Solo los últimos 30 días. */
const anotarSinHora = async (casos) => {
    try {
        const fila = await Configuracion.findOne({ where: { clave: CLAVE_REPORTE_SIN_HORA } });
        const previo = fila?.valor ? JSON.parse(fila.valor) : {};
        const limite = new Date(Date.now() - DIAS_REPORTE * 86400000).toISOString();
        const reporte = {
            desde: previo.desde || new Date().toISOString(),
            casos: [...(previo.casos || []), ...casos].filter(c => c.cuando >= limite).slice(-300)
        };
        await guardarClave(CLAVE_REPORTE_SIN_HORA, JSON.stringify(reporte),
            'D8 · PLA-22: «Cambió una instalación» que eran el primer agendado de una fecha sin hora (SIN_HORA_ES_LIMITE)');
    } catch (e) {
        console.error('⚠️ No se pudo anotar el reporte de fechas sin hora:', e.message);
    }
};

/**
 * El día en que producción tiene que entregar: el anterior a la instalación; si cae en
 * domingo, el sábado (que es cuando de verdad se puede entregar).
 */
const diaDeEntrega = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const f = new Date(Date.UTC(y, m - 1, d - 1));
    if (f.getUTCDay() === 0) f.setUTCDate(f.getUTCDate() - 1);
    return f.toISOString().slice(0, 10);
};

/**
 * Última fecha de instalación vista por proyecto, guardada en `configuracion` para que un
 * reinicio del servidor (cada deploy) no deje ciega la comparación: con la foto solo en
 * memoria, un adelanto hecho en esos minutos no se avisaba nunca.
 */
const CLAVE_FOTO = 'produccion_fechas_instalacion';
let ultimaFecha = null;

const cargarFoto = async () => {
    if (ultimaFecha) return ultimaFecha;
    ultimaFecha = new Map();
    try {
        const fila = await Configuracion.findOne({ where: { clave: CLAVE_FOTO } });
        const obj = fila?.valor ? JSON.parse(fila.valor) : {};
        for (const [id, fecha] of Object.entries(obj)) ultimaFecha.set(Number(id), fecha);
    } catch (e) {
        console.error('⚠️ No se pudo leer la foto de fechas de instalación:', e.message);
    }
    return ultimaFecha;
};

// 10-dic-2026 · Una cita nueva manda; la ausencia de una hoja no borra una fecha ya conocida.
export const conservarFechasHistoricas = (proyectos, fechas, foto) => {
    for (const p of proyectos) {
        const info = fechas.get(p.id);
        if (!esObraDe2027(p) && foto.has(p.id) && (!info?.fuente || info.fuente === 'indice')) {
            const fecha = foto.get(p.id);
            fechas.set(p.id, { ...info, fecha, fuente: fecha ? 'calendario' : info?.fuente });
        }
    }
};

// 10-dic-2026 · El bot y la revisión periódica conservan la misma fecha si falta una hoja.
export const recuperarFechasHistoricas = async (proyectos, fechas) =>
    conservarFechasHistoricas(proyectos, fechas, await cargarFoto());

/**
 * Con qué regla del vocabulario se tomó la foto (vuelta 1 de la verificación integrada): «anterior» o «unico»
 * (CALENDARIO_VOCABULARIO_UNICO). Al encender o apagar la bandera, la siguiente pasada vería otras fechas sin que nadie
 * moviera el calendario y avisaría «Cambió una instalación» al grupo de Producción. Con esto, esa pasada compara con la
 * regla de la foto, retoma la foto con la regla nueva y no avisa nada que solo cambió por la regla.
 * Sin la clave, la foto es de antes de la bandera: se tomó con la regla de antes.
 */
const CLAVE_REGLA_FOTO = 'produccion_fechas_instalacion_regla';
const CLAVE_CAMBIO_DE_REGLA = 'calendario_cambio_de_regla';
export const CLAVE_VISTA_PREVIA = 'calendario_vocabulario_vista_previa';
export const reglaDe = (unico) => (unico ? 'unico' : 'anterior');
let reglaDeFoto = null;

const cargarReglaFoto = async () => {
    if (reglaDeFoto) return reglaDeFoto;
    try {
        const fila = await Configuracion.findOne({ where: { clave: CLAVE_REGLA_FOTO } });
        reglaDeFoto = fila?.valor === 'unico' ? 'unico' : 'anterior';
        return reglaDeFoto;
    } catch (e) {
        // No se sabe: se compara con la regla de hoy, como antes de este arreglo.
        console.error('⚠️ No se pudo leer con qué regla se tomó la foto de fechas de instalación:', e.message);
        return null;
    }
};

/**
 * Las fechas de esta pasada y las que se comparan contra la foto. Pura. Si la foto se tomó con la otra regla
 * (`reglaFoto` ≠ la de `unico`), `deFoto` son las fechas con la regla de la foto; si no, las mismas `fechas`.
 */
export const fechasContraFoto = (proyectos, citas, { hoy = hoyMexico(), unico = vocabularioUnico(), reglaFoto = null } = {}) => {
    const fechas = resolverFechasInstalacion(proyectos, citas, hoy, { unico });
    const cambioDeRegla = !!reglaFoto && reglaFoto !== reglaDe(unico);
    const deFoto = cambioDeRegla ? resolverFechasInstalacion(proyectos, citas, hoy, { unico: reglaFoto === 'unico' }) : fechas;
    return { fechas, deFoto, cambioDeRegla };
};

/**
 * ¿La fecha de una obra cambió desde la foto? Pura.
 *  · 'igual'  no hay con qué comparar o no cambió.
 *  · 'regla'  solo cambió la regla del vocabulario: con la regla de la foto sigue igual. No se avisa.
 *  · 'cambio' alguien movió el calendario: se avisa con la fecha de hoy (la regla nueva), como siempre.
 */
export const cambioContraFoto = ({ anterior, nueva, nuevaConReglaDeFoto }) => {
    if (!anterior || nueva === anterior) return 'igual';
    if (nuevaConReglaDeFoto === anterior) return 'regla';
    return 'cambio';
};

/** Las obras cuya fecha es distinta entre dos cálculos (con una regla y con la otra). Pura. */
export const obrasQueCambianDeFecha = (proyectos, fechasA, fechasB) => proyectos
    .map(p => ({ id: p.id, proyecto: p.nombre, ahora: fechasA.get(p.id)?.fecha || null, conLaOtraRegla: fechasB.get(p.id)?.fecha || null }))
    .filter(o => o.ahora !== o.conLaOtraRegla);

const guardarFoto = async (mapa) => {
    const valor = JSON.stringify(Object.fromEntries(mapa));
    const [fila, creada] = await Configuracion.findOrCreate({
        where: { clave: CLAVE_FOTO },
        defaults: { valor, descripcion: 'Última fecha de instalación vista por proyecto (aviso de adelantos a PRODUCCIÓN)' }
    });
    if (!creada && fila.valor !== valor) await fila.update({ valor });
};

/**
 * Revisión del 6-nov-2026 (punto 9). En cada pasada de 5 minutos, ya con el calendario leído, se guarda en `configuracion`:
 *  · produccion_fechas_detalle: { id: [tipoCita, fechaDeCimentación|null] } de cada obra abierta. Es lo que la puerta de
 *    producción no puede saber sin leer Sheets (routes/sistemas/produccion.js): el tipo de cita y si la obra quedó sin
 *    fecha por una cimentación.
 *  · calendario_celdas_no_entendidas: { dia, celdas: [{ fecha, celda, motivos }] } de hoy en adelante (100 como máximo).
 *    La leen la puerta «pendientes de Planta» y el aviso diario (services/seguimientoPlanta.service.js).
 * Solo escribe si cambió. Nunca lanza: esto no puede tumbar los avisos de cambio de fecha.
 */
export const CLAVE_DETALLE_FECHAS = 'produccion_fechas_detalle';
export const CLAVE_CELDAS = 'calendario_celdas_no_entendidas';
const MAX_CELDAS = 100;
const guardarSeguimientoCalendario = async ({ proyectos, fechas, citas, hoy, unico = vocabularioUnico() }) => {
    try {
        const detalle = {};
        for (const p of proyectos) {
            const f = fechas.get(p.id);
            if (f) detalle[p.id] = [f.tipoCita || null, f.fuente === 'cimentacion' ? f.cimentacion || null : null];
        }
        await guardarClave(CLAVE_DETALLE_FECHAS, JSON.stringify(detalle),
            'Tipo de cita y cimentación de cada obra abierta (puerta de producción; revisión 6-nov-2026)');
        const celdas = celdasNoEntendidas((citas || []).filter(c => c.fecha && c.fecha >= hoy)).slice(0, MAX_CELDAS);
        await guardarClave(CLAVE_CELDAS, JSON.stringify({ dia: hoy, celdas }),
            'Celdas del calendario que Planta no entiende, de hoy en adelante (revisión 6-nov-2026)');
        // Vista previa (vuelta 1): qué obras cambiarían de fecha si se enciende (o apaga) CALENDARIO_VOCABULARIO_UNICO.
        // La puerta «pendientes de Planta» la enseña para revisarla ANTES de mover la bandera.
        const conLaOtra = resolverFechasInstalacion(proyectos, citas, hoy, { unico: !unico });
        const obras = obrasQueCambianDeFecha(proyectos, fechas, conLaOtra);
        await guardarClave(CLAVE_VISTA_PREVIA, JSON.stringify({ dia: hoy, encendida: unico, total: obras.length, obras: obras.slice(0, MAX_CELDAS) }),
            'Obras que cambiarían de fecha al mover CALENDARIO_VOCABULARIO_UNICO (vuelta 1 de la verificación integrada)');
    } catch (e) {
        console.error('⚠️ No se pudo guardar el detalle del calendario (tipo de cita y celdas no entendidas):', e.message);
    }
};

/**
 * Compara la fecha de instalación de cada proyecto contra la pasada anterior y avisa al grupo
 * de PRODUCCIÓN los dos cambios que le mueven el trabajo:
 *  · Se ADELANTÓ a hoy o a mañana. Los recordatorios de siempre (7:00, 14:00, 16:00) ya
 *    pasaron o miran otro día: sin esto, un adelanto a media tarde nadie lo sabía hasta que
 *    el camión se iba sin la pieza.
 *  · SE RECORRIÓ una fecha que ya se había avisado (CLIENTE J pasó del 23 al 29
 *    y el grupo se quedó con la fecha vieja), o se quedó sin fecha en el calendario.
 *
 * Los proyectos sin planos (MTO) no se avisan, igual que en los recordatorios del bot.
 * Una sola pasada a la vez: la sincronización de cada 5 min y la que pide el bot antes de
 * avisar pueden coincidir, y las dos verían el mismo cambio.
 */
let pasadaEnCurso = null;
export const revisarAdelantos = () => {
    pasadaEnCurso ||= revisarCambiosUnaVez().finally(() => { pasadaEnCurso = null; });
    return pasadaEnCurso;
};

const revisarCambiosUnaVez = async () => {
    const proyectos = await proyectosAbiertos();
    // 10-dic-2026 · Se informa si la agenda se leyó, aunque el histórico haya fallado.
    const lectura = taller2027SinDrive() ? await leerCitasDelCorte() : null;
    const citas = lectura ? lectura.citas : await leerCitasCercanas();
    const hoy = hoyMexico();
    const unico = vocabularioUnico();
    const foto = await cargarFoto();
    // Sin foto guardada (la primera vez que corre) no se sabe qué cambió: solo se toma.
    const primeraPasada = foto.size === 0;
    // Si la foto se tomó con la otra regla del vocabulario, se compara con esa regla (vuelta 1): encender la bandera no
    // es «Cambió una instalación».
    const reglaFoto = primeraPasada ? null : await cargarReglaFoto();
    const { fechas, deFoto, cambioDeRegla } = fechasContraFoto(proyectos, citas, { hoy, unico, reglaFoto });
    // 10-dic-2026 · Conserva la foto anterior de obras que podían depender de la hoja faltante.
    if (lectura?.falloHistorico) {
        conservarFechasHistoricas(proyectos, fechas, foto);
        conservarFechasHistoricas(proyectos, deFoto, foto);
    }
    const soloPorLaRegla = [];
    // Etapa T: ¿algún mes de esta pasada cambió de fuente (hoja ↔ agenda de Operación)? Solo con TALLER_AGENDA_OPERACION
    // no apagada; apagada, ni se calcula ni se lee ni se escribe la clave nueva (la pasada es la de siempre).
    const fuente = modoAgendaOperacion() === 'apagada' ? null : await fuenteDeLaPasada({ hoy, primeraPasada, foto });
    const cambioDeFuente = !!fuente?.cambios.length;
    const mesesQueCambiaron = new Set((fuente?.cambios || []).map((c) => c.mes));
    const soloPorLaFuente = [];
    const vistos = new Map();
    // D8 · PLA-22: con SIN_HORA_ES_LIMITE en «medir» o «1» se guarda, junto a la fecha, si tenía hora.
    const modoSinHora = modoSinHoraEsLimite();
    const detalleHora = modoSinHora === 'apagado' ? null : await cargarDetalleHora();
    const detalleNuevo = new Map();
    const sinHora = [];

    let avisados = 0;
    for (const p of proyectos) {
        const nueva = fechas.get(p.id)?.fecha || null;
        const anterior = foto.get(p.id);
        vistos.set(p.id, nueva);
        if (detalleHora) {
            const info = fechas.get(p.id);
            const h = info?.fecha && info.fuente === 'calendario' ? !!info.conHora : null;
            detalleNuevo.set(p.id, { h, a: !!detalleHora.get(p.id)?.a || h === true });
        }
        if (primeraPasada) continue;
        const queCambio = cambioContraFoto({ anterior, nueva, nuevaConReglaDeFoto: deFoto.get(p.id)?.fecha || null });
        if (queCambio === 'igual') continue;
        if (queCambio === 'regla') { soloPorLaRegla.push({ id: p.id, proyecto: p.nombre, antes: anterior, ahora: nueva }); continue; }
        // Etapa T: el calendario cambió de fuente. Las obras con fecha en un mes que cambió no se avisan una por una: todo
        // va en UN resumen. Las de un mes que no cambió (la hoja de DICIEMBRE el día del encendido) se avisan como siempre.
        if (cambioDeFuente && tocaMesQueCambio([anterior, nueva, fechas.get(p.id)?.cimentacion], mesesQueCambiaron)) {
            soloPorLaFuente.push({ id: p.id, proyecto: p.nombre, antes: anterior, ahora: nueva });
            continue;
        }

        const r = resumenProduccion(p);
        if (r.sin_planos || r.produccion_cerrada) continue;
        if (!isWhatsAppEnabled()) continue;

        let cambio = clasificarCambio({ anterior, nueva, hoy });
        if (!cambio) continue;
        // (17-nov-2026) Sin cita en el calendario la fecha es la col D del Índice (fecha máxima), no una instalación.
        // CLIENTE L - TERRAZA perdió su cita del 24 y cayó a la col D (hoy): salió «se instala HOY». Eso no
        // es un adelanto: es una obra que se quedó sin cita.
        const sinCita = fechas.get(p.id)?.fuente === 'indice';
        // EL CALENDARIO MANDA: la col D nunca se anuncia como fecha de instalación, ni adelantada ni cambiada.
        if (sinCita) cambio = 'sin-cita';
        const seAdelanta = cambio === 'adelanto';

        // Dos pasadas (la de cada 5 min y la que pide el bot antes de avisar) pueden ver el
        // mismo cambio: se avisa una vez por proyecto y fecha.
        const tipo = seAdelanta ? 'adelanto_instalacion' : 'cambio_instalacion';
        const marca = `Nueva fecha: ${cambio === 'sin-cita' ? 'sin fecha' : nueva || 'sin fecha'}`;
        const yaAvisado = await AvisoWhatsApp.findOne({
            where: { tipo, referencia_id: p.id, mensaje: { [Op.like]: `%${marca}%` } }
        });
        if (yaAvisado) continue;

        // D8 · PLA-22: la fecha límite sin hora recibió su primera cita con hora. No cambió nada: es el primer agendado.
        if (cambio === 'cambio' && detalleHora && esPrimerAgendado({ previo: detalleHora.get(p.id), nueva, nuevaConHora: detalleNuevo.get(p.id)?.h })) {
            const callar = modoSinHora === 'exigir';
            sinHora.push({ cuando: new Date().toISOString(), id: p.id, proyecto: p.nombre, anterior, nueva, modo: callar ? 'callado' : 'medir' });
            console.log(`[sin-hora] ${callar ? 'no se avisa' : 'medir · con la bandera en 1 no se avisaría'} «Cambió una instalación» de "${p.nombre}": ${anterior} (sin hora) → ${nueva} (primera cita con hora)`);
            if (callar) continue;
        }

        const falta = r.pendientes.length
            ? `falta ${r.pendientes.map(a => AREAS[a] || a).join(' y ')}`
            : `va en ${p.etapa_actual}`;

        let mensaje;
        if (seAdelanta) {
            const cuando = nueva === hoy ? '*HOY*' : '*MAÑANA*';
            mensaje =
                `📅 *Se adelantó una instalación*\n\n` +
                `*${p.nombre}* ahora se instala ${cuando} (${fechaEnPalabras(nueva)}); ` +
                `antes estaba para el ${fechaEnPalabras(anterior)}.\n\n` +
                `Producción: ${falta}.\n\n_${marca}_`;
        } else if (nueva && cambio !== 'sin-cita') {
            mensaje =
                `📅 *Cambió una instalación*\n\n` +
                `*${p.nombre}* ya no se instala el ${fechaEnPalabras(anterior)}: ahora es el ` +
                `${fechaEnPalabras(nueva)} (hay que entregarlo el ${fechaEnPalabras(diaDeEntrega(nueva))}).\n\n` +
                `Producción: ${falta}.\n\n_${marca}_`;
        } else {
            mensaje =
                `📅 *Cambió una instalación*\n\n` +
                `*${p.nombre}* ya no se instala el ${fechaEnPalabras(anterior)} y no tiene otra fecha ` +
                `en el calendario.\n\n` +
                `Producción: ${falta}.\n\n_${marca}_`;
        }

        await AvisoWhatsApp.create({ destino: 'produccion', tipo, referencia_id: p.id, mensaje });
        console.log(`📅 Cambio de instalación avisado (${tipo}): "${p.nombre}" ${anterior} → ${nueva || 'sin fecha'}`);
        avisados++;
    }
    await guardarSeguimientoCalendario({ proyectos, fechas, citas, hoy, unico });
    if (cambioDeRegla) await anotarCambioDeRegla({ de: reglaFoto, a: reglaDe(unico), obras: soloPorLaRegla });
    if (cambioDeFuente) await anotarCambioDeFuente({ meses: fuente.cambios, obras: soloPorLaFuente });
    // La foto se queda solo con los proyectos abiertos: los cerrados salen solos.
    ultimaFecha = vistos;
    reglaDeFoto = reglaDe(unico); // la foto en memoria ya es de la regla de hoy
    fotoConFuente = !!fuente; // ¿la foto en memoria la tomó una pasada que también guarda el mapa? (solo en memoria)
    try {
        await guardarFoto(vistos);
        // En la base, la regla va después de la foto: si la foto no se guardó, tras un reinicio se compara con la vieja.
        await guardarClave(CLAVE_REGLA_FOTO, reglaDe(unico), 'Con qué regla del vocabulario se tomó la foto de fechas de instalación (CALENDARIO_VOCABULARIO_UNICO)');
        // Etapa T: el mapa de fuentes también va después de la foto (solo con la agenda no apagada).
        if (fuente) {
            await guardarClave(CLAVE_FUENTE, JSON.stringify(fuente.ahora), 'Etapa T: de dónde salió cada mes de la última pasada (hoja, vacio, operacion o fuera; TALLER_AGENDA_OPERACION)');
            await guardarClave(CLAVE_FUENTE_HUELLA, huellaDeFoto(vistos), 'Etapa T: huella de la foto de fechas que se tomó junto con el mapa de fuentes (si no cuadra, la retomó una pasada apagada)');
        }
    } catch (e) { console.error('⚠️ No se pudo guardar la foto de fechas de instalación:', e.message); }
    const deLaFuente = {
        ...(fuente ? { cambioDeFuente, soloPorLaFuente: soloPorLaFuente.length } : {}),
        ...(lectura ? { agendaLeida: lectura.agendaLeida } : {})
    };
    if (detalleHora) {
        try { await guardarDetalleHora(detalleNuevo); } catch (e) { console.error('⚠️ No se pudo guardar si las fechas tenían hora:', e.message); }
        if (sinHora.length) await anotarSinHora(sinHora);
        return { avisados, primeraPasada, sinHora: sinHora.length, soloPorLaRegla: soloPorLaRegla.length, ...deLaFuente };
    }
    return { avisados, primeraPasada, soloPorLaRegla: soloPorLaRegla.length, ...deLaFuente };
};

/** Deja escrito (log y `configuracion`) qué obras cambiaron de fecha solo por mover la bandera, sin avisar. Nunca lanza. */
const anotarCambioDeRegla = async ({ de, a, obras }) => {
    console.log(`📅 CALENDARIO_VOCABULARIO_UNICO cambió (regla ${de} → ${a}): ${obras.length} obra(s) cambian de fecha solo por la regla y NO se avisan al grupo` +
        (obras.length ? `: ${obras.slice(0, 20).map(o => `"${o.proyecto}" ${o.antes} → ${o.ahora || 'sin fecha'}`).join('; ')}` : ''));
    try {
        await guardarClave(CLAVE_CAMBIO_DE_REGLA, JSON.stringify({ cuando: new Date().toISOString(), de, a, total: obras.length, obras: obras.slice(0, MAX_CELDAS) }),
            'Último cambio de CALENDARIO_VOCABULARIO_UNICO: obras que cambiaron de fecha solo por la regla (no se avisaron)');
    } catch (e) {
        console.error('⚠️ No se pudo anotar el cambio de regla del calendario:', e.message);
    }
};

/*
 * ---------- Etapa T (4-dic-2026): foto silenciosa al cambiar de fuente (hoja ↔ agenda de Operación) ----------
 *
 * Al encender la agenda (TALLER_AGENDA_OPERACION=1), las obras de enero pasan de «sin cita / fecha del Índice» a sus
 * citas de la agenda y la pasada siguiente le mandaría al grupo de PRODUCCIÓN una ráfaga de «Se adelantó» y «Cambió una
 * instalación». Se arregla igual que el cambio de regla del vocabulario:
 *  · cada pasada guarda de dónde salió cada mes que lee (el anterior, el en curso y el siguiente) en
 *    produccion_fechas_instalacion_fuente: { "2026-12": "hoja", "2027-01": "operacion" };
 *  · si un mes que está en los dos mapas cambió HACIA o DESDE `operacion`, esa pasada no avisa obra por obra: las
 *    anota en calendario_cambio_de_fuente y en el registro, y manda UN solo resumen al grupo (por la misma cola y con
 *    el mismo horario de avisos; TALLER_AGENDA_RESUMEN=0 lo calla). Un mes nuevo en el mapa no cuenta como cambio.
 * Solo con el modo NO apagado: con TALLER_AGENDA_OPERACION vacía no se calcula, no se lee ni se escribe nada de esto.
 * En ensayo ya se guarda el mapa «antes» (todo hoja o vacio) que necesita el encendido. Una pasada que falla (la puerta
 * no respondió) no llega aquí: no guarda ni la foto ni el mapa.
 *
 * Revisión 1 (4-dic-2026):
 *  · Esa pasada solo calla las obras con fecha (antes, ahora o su cimentación) en un mes que cambió de fuente; un cambio
 *    real en un mes que no cambió (la hoja de DICIEMBRE el día del encendido) se avisa como siempre.
 *  · Un mes que entra a la ventana (fuera → operacion) es como un mes nuevo: no cuenta. Pasa con TALLER_AGENDA_MESES_ADELANTE=1
 *    los días 1 a 3 de algunos meses.
 *  · Junto al mapa se guarda la huella de la foto (produccion_fechas_instalacion_fuente_huella). Si no hay mapa o la huella
 *    ya no es la de la foto, la foto la tomó (o la retomó) una pasada APAGADA: el «antes» es lo que dio esa pasada. Así
 *    encender con 1 sin pasar por ensayo, o volver a encender después de vaciar la variable, tampoco manda la ráfaga.
 *  · Lo que el código no puede evitar (apagada no lee ni escribe nada de esto): VACIAR la variable con la agenda encendida
 *    le dice a PRODUCCIÓN que las obras de la agenda «ya no se instalan». Para apagar: TALLER_AGENDA_OPERACION=ensayo, esperar
 *    UNA pasada de 5 min (el registro dice «cambió de fuente» y sale UN resumen) y después vaciarla (.env.example).
 */
export const CLAVE_FUENTE = 'produccion_fechas_instalacion_fuente';
export const CLAVE_CAMBIO_DE_FUENTE = 'calendario_cambio_de_fuente';
export const CLAVE_FUENTE_HUELLA = 'produccion_fechas_instalacion_fuente_huella';
export const TIPO_RESUMEN_FUENTE = 'cambio_de_fuente';
const MAX_EN_RESUMEN = 12;
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/** { 'AAAA-MM': fuente } de los meses que lee la pasada (pestanaRelativa -1, 0 y 1), cada uno con fuenteDelMes. Pura. */
export const fuentesDeLaPasada = (hoy, { env = process.env, ahora = new Date() } = {}) => Object.fromEntries(
    [-1, 0, 1].map((delta) => {
        const { mes, anio } = pestanaRelativa(hoy, delta);
        const numero = MESES.indexOf(mes) + 1;
        return [`${anio}-${String(numero).padStart(2, '0')}`, fuenteDelMes(anio, numero, env, ahora)];
    })
);

/**
 * Los meses que cambiaron de fuente HACIA o DESDE la agenda de Operación: solo los que están en los dos mapas (un mes
 * nuevo no cuenta) y solo si uno de los dos lados es `operacion` (vacio → hoja avisa como hoy). Un mes que entra a la
 * ventana (fuera → operacion) es como un mes nuevo: tampoco cuenta. Pura.
 * @returns {Array<{ mes: string, de: string, a: string }>}
 */
export const mesesQueCambianDeFuente = (antes, ahora) => {
    if (!antes || typeof antes !== 'object' || !ahora) return [];
    return Object.keys(ahora).sort()
        .filter((k) => Object.prototype.hasOwnProperty.call(antes, k) && antes[k] !== ahora[k] && (antes[k] === 'operacion' || ahora[k] === 'operacion'))
        .filter((k) => !(antes[k] === 'fuera' && ahora[k] === 'operacion'))
        .map((k) => ({ mes: k, de: antes[k], a: ahora[k] }));
};

/** ¿Alguna de estas fechas cae en un mes (operativo, la pestaña que la lee) de `meses` ('AAAA-MM')? Pura. */
export const tocaMesQueCambio = (fechas, meses) => fechas.some((f) => {
    const m = f ? mesOperativoDe(f) : null;
    return !!m && meses.has(`${m.anio}-${String(m.mes).padStart(2, '0')}`);
});

/** Huella corta de la foto { id → fecha }, sin importar el orden (la de la base y la de memoria dan la misma). Pura. */
export const huellaDeFoto = (foto) => createHash('sha256')
    .update(JSON.stringify([...foto].map(([id, f]) => [Number(id), f ?? null]).sort((a, b) => a[0] - b[0])))
    .digest('hex').slice(0, 16);

// ¿La foto en memoria la tomó una pasada con la agenda no apagada? Solo en memoria: al recrear `app` (que es como se
// cambia la variable) vuelve a false y la primera pasada revisa la huella.
let fotoConFuente = false;

/** El mapa guardado y la huella de su foto. `leido: false` si la base no contestó (entonces se compara como hoy). */
const cargarFuentesDeFoto = async () => {
    try {
        const fila = await Configuracion.findOne({ where: { clave: CLAVE_FUENTE } });
        const obj = fila?.valor ? JSON.parse(fila.valor) : null;
        const conHuella = await Configuracion.findOne({ where: { clave: CLAVE_FUENTE_HUELLA } });
        return { leido: true, mapa: obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null, huella: conHuella?.valor || null };
    } catch (e) {
        // No se sabe: no cuenta como cambio de fuente (se compara como hoy).
        console.error('⚠️ No se pudo leer de dónde salió cada mes en la pasada anterior:', e.message);
        return { leido: false, mapa: null, huella: null };
    }
};

/**
 * El mapa de esta pasada, el «antes» y los meses que cambiaron (sin foto todavía, no hay con qué comparar). Si no hay mapa
 * guardado, o su huella ya no es la de la foto (la retomó una pasada apagada), el «antes» es lo que dio la pasada apagada.
 */
const fuenteDeLaPasada = async ({ hoy, primeraPasada, foto }) => {
    const ahora = fuentesDeLaPasada(hoy);
    if (primeraPasada) return { ahora, antes: null, cambios: [] };
    const { leido, mapa, huella } = await cargarFuentesDeFoto();
    const fotoDeApagada = leido && !fotoConFuente && (!mapa || (!!huella && huella !== huellaDeFoto(foto)));
    // 10-dic-2026 · El primer cambio de fuente también reconoce una foto tomada antes del corte.
    const antes = fotoDeApagada ? fuentesDeLaPasada(hoy, { env: { ...process.env, [VARIABLES_AGENDA.modo]: '', [BANDERA_TALLER_2027]: '' } }) : mapa;
    return { ahora, antes, cambios: mesesQueCambianDeFuente(antes, ahora) };
};

const unirConY = (lista) => (lista.length > 1 ? `${lista.slice(0, -1).join(', ')} y ${lista[lista.length - 1]}` : lista[0] || '');
const diaCorto = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return `${DIAS_CORTOS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}`;
};

/**
 * El resumen para el grupo de PRODUCCIÓN cuando el calendario cambia de fuente. Pura. Por ejemplo:
 *   «Enero ya tiene sus fechas en la agenda de Operación · 2 obras cambiaron de fecha (1 se adelantó) · La primera
 *    semana: CLIENTE 1 (lun 4), CLIENTE 2 (mar 5) · Lo demás, en el calendario del Taller».
 * La primera semana es la del primer mes que cambió (de su domingo a su sábado, el mes operativo).
 */
export const resumenCambioDeFuente = ({ meses, obras }) => {
    const hacia = meses.filter((m) => m.a === 'operacion');
    const cuales = hacia.length ? hacia : meses;
    const nombres = unirConY(cuales.map((m) => MESES_TXT[Number(m.mes.slice(5, 7)) - 1]));
    const varios = cuales.length > 1;
    const titulo = `${nombres.charAt(0).toUpperCase()}${nombres.slice(1)} ${hacia.length
        ? `ya ${varios ? 'tienen' : 'tiene'} sus fechas en la agenda de Operación`
        : `ya no ${varios ? 'salen' : 'sale'} de la agenda de Operación`}`;
    const n = obras.length;
    const adelantadas = obras.filter((o) => o.antes && o.ahora && o.ahora < o.antes).length;
    const cuantas = `${n} ${n === 1 ? 'obra cambió' : 'obras cambiaron'} de fecha (${adelantadas} ${adelantadas === 1 ? 'se adelantó' : 'se adelantaron'})`;
    const [anio, mes] = cuales[0].mes.split('-').map(Number);
    const desde = inicioMesOperativo(anio, mes);
    const hasta = desde ? sumarDias(desde, 6) : null;
    const semana = desde
        ? obras.filter((o) => o.ahora && o.ahora >= desde && o.ahora <= hasta)
            .sort((a, b) => a.ahora.localeCompare(b.ahora) || String(a.proyecto).localeCompare(String(b.proyecto)))
        : [];
    const primeraSemana = semana.length
        ? `La primera semana: ${semana.slice(0, MAX_EN_RESUMEN).map((o) => `${o.proyecto} (${diaCorto(o.ahora)})`).join(', ')}${semana.length > MAX_EN_RESUMEN ? '…' : '.'}`
        : 'La primera semana no tiene obras que cambiaran de fecha.';
    return `📅 *${titulo}*\n\n${cuantas}.\n\n${primeraSemana}\n\nLo demás, en el calendario del Taller.`;
};

/**
 * Deja escrito (log y `configuracion`) qué obras cambiaron de fecha con el cambio de fuente, sin avisarlas una por una,
 * y encola UN solo resumen al grupo de PRODUCCIÓN (salvo TALLER_AGENDA_RESUMEN=0, sin obras o sin el puente de
 * WhatsApp). Nunca lanza.
 */
const anotarCambioDeFuente = async ({ meses, obras }) => {
    const deQue = meses.map((m) => `${m.mes} ${m.de} → ${m.a}`).join(', ');
    console.log(`📅 El calendario cambió de fuente (${deQue}): ${obras.length} obra(s) cambian de fecha y NO se avisan una por una` +
        (obras.length ? `: ${obras.slice(0, 20).map(o => `"${o.proyecto}" ${o.antes} → ${o.ahora || 'sin fecha'}`).join('; ')}` : ''));
    try {
        await guardarClave(CLAVE_CAMBIO_DE_FUENTE, JSON.stringify({ cuando: new Date().toISOString(), meses, total: obras.length, obras: obras.slice(0, MAX_CELDAS) }),
            'Etapa T: último cambio de fuente del calendario (hoja ↔ agenda de Operación): obras que cambiaron de fecha (no se avisaron una por una)');
    } catch (e) {
        console.error('⚠️ No se pudo anotar el cambio de fuente del calendario:', e.message);
    }
    if (!resumenAgenda() || !obras.length || !isWhatsAppEnabled()) return;
    try {
        await AvisoWhatsApp.create({ destino: 'produccion', tipo: TIPO_RESUMEN_FUENTE, mensaje: resumenCambioDeFuente({ meses, obras }) });
        console.log(`📅 Resumen del cambio de fuente encolado para PRODUCCIÓN (${obras.length} obra(s))`);
    } catch (e) {
        console.error('⚠️ No se pudo encolar el resumen del cambio de fuente:', e.message);
    }
};

/** Solo para pruebas: olvida la foto y su regla que la pasada guarda en memoria (así manda la base de mentira). */
export const _olvidarFotoParaPrueba = () => {
    ultimaFecha = null;
    reglaDeFoto = null;
    fotoConFuente = false;
};
