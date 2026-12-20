/**
 * Campaña de control desde el panel de Dirección (19-dic-2026, pedido del dueño): ver y calificar sin entrar a Planta.
 * Escribe la MISMA celda que la pantalla de Planta, bajo el mismo candado y con la misma marca de edición manual.
 * Si la celda cambió mientras estaba abierta (Planta, Carla o Sofía), no la pisa: lo dice y manda lo que hay.
 */
import { CampanaControl } from '../models/index.js';
import { conCorreccionTaller, claveCampana } from './correccionesTaller.service.js';
import { campanaSoloConsulta, MENSAJE_CAMPANA } from '../config/campanaConsulta.js';
import { anotarCeldaManual } from '../controllers/campanaControlController.js';
import { AREAS_CAMPANA, celdaDeCampana } from '../routes/sistemas/juntaCierres.js';

const MAXIMO = 4000;
const hoyMexico = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
const limpia = (t) => String(t ?? '').replace(/\r\n?/g, '\n').trim();
const celda = (x) => ({ estado: x?.status ?? null, nota: limpia(x?.note) });

const base = { modelo: CampanaControl, candado: conCorreccionTaller, hoy: hoyMexico };

/** Todas las celdas del año y la semana de hoy. */
export async function leerCampana({ anio } = {}, servicios = {}) {
    const s = { ...base, ...servicios };
    const actual = celdaDeCampana(s.hoy());
    const year = anio ?? actual.year;
    const filas = await s.modelo.findAll({ where: { year }, attributes: ['area', 'week', 'status', 'note'], order: [['week', 'ASC'], ['area', 'ASC']], raw: true });
    return { anio: year, actual: { anio: actual.year, semana: actual.week },
        celdas: filas.filter((x) => x.status || limpia(x.note)).map((x) => ({ area: x.area, semana: x.week, ...celda(x) })) };
}

/** Pone, cambia o quita una calificación. `antes` es lo que la persona tenía a la vista. */
export async function calificarCampana({ anio, semana, area, estado, nota, antes, usuario }, servicios = {}) {
    if (campanaSoloConsulta()) return { status: 409, error: MENSAJE_CAMPANA };
    const s = { ...base, ...servicios };
    if (!AREAS_CAMPANA.includes(area) || !Number.isInteger(semana) || semana < 1 || semana > 52 ||
        ![null, 'good', 'bad'].includes(estado)) return { status: 400, error: 'Revisa el área, la semana y la calificación.' };
    const actual = celdaDeCampana(s.hoy());
    if (anio > actual.year || (anio === actual.year && semana > actual.week)) return { status: 400, error: 'Esa semana todavía no llega.' };
    // El control de campaña se escribe en MAYÚSCULAS (24-nov, jefe).
    const note = limpia(nota).toLocaleUpperCase('es-MX');
    if (note.length > MAXIMO) return { status: 400, error: `La nota es muy larga (máximo ${MAXIMO} letras).` };
    const donde = { year: anio, quarter: Math.min(Math.ceil(semana / 13), 4), area, week: semana };
    return s.candado('campana', claveCampana(donde), async (registro, transaction) => {
        const op = transaction ? { transaction } : {};
        const hay = celda(await s.modelo.findOne({ where: donde, raw: true, ...op, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) }));
        if (hay.estado !== (antes?.estado ?? null) || hay.nota !== limpia(antes?.nota))
            return { status: 409, error: 'Esta calificación cambió mientras la tenías abierta. Ya te muestro la más reciente; revísala y vuelve a guardar.' };
        anotarCeldaManual(registro, usuario?.id, estado);
        if (!estado && !note) await s.modelo.destroy({ where: donde, ...op });
        else await s.modelo.upsert({ ...donde, status: estado, note: note || null }, op);
        return { ok: true, celda: { area, semana, estado, nota: note } };
    });
}
