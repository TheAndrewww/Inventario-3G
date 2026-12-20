// 11-dic-2026 · La puerta conserva lo que corrigió una persona y deja el origen de su petición.
import { campanaSoloConsulta, MENSAJE_CAMPANA } from '../../config/campanaConsulta.js';
import { conCorreccionDeEtapa, conCorreccionTaller, correccionParaCierre, dejarPropuesta, huellaCorreccion, claveCampana } from '../../services/correccionesTaller.service.js';
import { ProduccionProyecto, CampanaControl } from '../../models/index.js';

/**
 * Lo que Carla (Operación) cierra al colgar la junta (23-nov, regla del jefe: «si Carla queda en cerrar, debe cerrar»).
 * Hasta hoy el análisis de la llamada apuntaba los cierres y las marcas de campaña y nadie los hacía.
 *
 *   POST /api/sistemas/v1/produccion/cerrar-etapa
 *       { proyectoId, etapa: manufactura | herreria | herreria_armado | herreria_pintado | todo, quien, motivo? }
 *       → { ok, proyectoId, proyecto, cerradas: [etapa], yaEstaban: [etapa], etapa (la del proyecto), esperaCalidad? }
 *     Lo mismo que el botón de la terminal (completarSubEtapaProduccion + el aviso al grupo de Producción). «todo» cierra
 *     las áreas que la obra lleva y faltan. Lo que ya estaba cerrado no es error (`yaEstaban`).
 *
 *   POST /api/sistemas/v1/campana/marcar
 *       { area, nota, fecha: AAAA-MM-DD, quien }
 *       → { ok, year, quarter, week, area, status: 'bad', nota, ya }
 *     Una «✗» en la semana ISO de esa fecha, con la nota (si la celda ya tenía nota, se suma). La misma nota dos veces: `ya`.
 *
 *   POST /api/sistemas/v1/campana/corregir   (11-dic, jefe: «ese error no era de manufactura, era de ventas»)
 *       { area, nota, nueva?, fecha, quien, autorizado: true }
 *       → { ok, year, quarter, week, area, status, nota, ya }
 *     Quita de la celda ESE renglón (o lo cambia por «nueva»). Lo demás de la celda no se toca; si era lo único, queda vacía.
 *     Sin «autorizado» (el jefe ya dijo que sí) no hace nada. `ya`: ese renglón no estaba.
 *
 *   Con `autorizado: true`, /campana/marcar también escribe donde una persona había puesto ✓: es el jefe quien lo decidió.
 *
 * Alcances: produccion.cerrar / campana.marcar, o las de los tickets de la junta (almacen.tickets o almacen.solicitar), las que
 * Operación ya tiene para cerrar lo que ENCARGADO A confirma en la llamada.
 */

export const ALCANCE_CIERRE = 'produccion.cerrar';
export const ALCANCE_CAMPANA = 'campana.marcar';
export const ETAPAS_CIERRE = ['manufactura', 'herreria', 'herreria_armado', 'herreria_pintado', 'todo'];
export const AREAS_CAMPANA = ['ventas', 'ventas_dlba', 'ventas_vrj', 'diseno', 'manufactura', 'herreria', 'equipo1', 'equipo2', 'equipo3', 'equipo4', 'operacion', 'logistica', 'almacen', 'calidad'];

const texto = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

/** Revisa la petición de cierre. Pura. */
export const leerCierreEtapa = (b) => {
    const id = Number(b?.proyectoId);
    if (!Number.isInteger(id) || id <= 0) return { error: 'Falta «proyectoId» (el de en-curso).' };
    const etapa = texto(b?.etapa, 30).toLowerCase();
    if (!ETAPAS_CIERRE.includes(etapa)) return { error: `«etapa» debe ser ${ETAPAS_CIERRE.join(', ')}.` };
    const quien = texto(b?.quien, 80);
    if (!quien) return { error: 'Falta «quien».' };
    return { proyectoId: id, etapa, quien, motivo: texto(b?.motivo, 300) || null };
};

const hecha = (p, s) => (s === 'manufactura' ? p.manufactura_completado
    : s === 'herreria' ? p.herreria_completado
        : s === 'herreria_armado' ? p.herreria_armado_completado || p.herreria_completado
            : p.herreria_pintado_completado || p.herreria_completado);
const lleva = (p, s) => (s === 'manufactura' ? p.tiene_manufactura : p.tiene_herreria);

/** Qué sub-etapas hay que cerrar y cuáles ya estaban. Pura. */
export function planDeCierre(p, etapa) {
    const pedidas = etapa === 'todo' ? ['manufactura', 'herreria'].filter((s) => lleva(p, s)) : [etapa];
    const noLleva = pedidas.filter((s) => !lleva(p, s));
    const aplican = pedidas.filter((s) => lleva(p, s));
    return { cerrar: aplican.filter((s) => !hecha(p, s)), yaEstaban: aplican.filter((s) => hecha(p, s)), noLleva };
}

async function avisarReal(datos) {
    const { avisarCambioDeEtapa } = await import('../../controllers/produccion.controller.js');
    return avisarCambioDeEtapa(datos);
}

/** Cierra. `m` permite cambiar el modelo y el aviso en las pruebas. Devuelve { codigo, cuerpo }. */
export async function cerrarEtapa(cuerpo, m = { ProduccionProyecto, avisar: avisarReal }, origen = 'puerta') {
    const d = leerCierreEtapa(cuerpo);
    if (d.error) return { codigo: 400, cuerpo: { error: d.error } };
    const avisos = [];
    const avisar = (datos) => m.avisar(datos)
        .catch((err) => console.error('⚠️ No se pudo avisar el cierre de la junta:', err.message));
    const respuesta = await conCorreccionDeEtapa(d.proyectoId,
        opciones => m.ProduccionProyecto.findByPk(d.proyectoId, opciones), async (p, registro, transaction) => {
        if (!p || p.activo === false) return { codigo: 404, cuerpo: { error: `No hay una obra activa con el proyectoId ${d.proyectoId}.` } };
        const plan = planDeCierre(p, d.etapa);
        if (plan.noLleva.length && d.etapa !== 'todo') {
            return { codigo: 409, cuerpo: { error: `«${p.nombre}» no lleva ${plan.noLleva.join(' ni ')}.`, proyecto: p.nombre } };
        }
        if (d.etapa === 'todo' && !plan.cerrar.length && !plan.yaEstaban.length) {
            return { codigo: 409, cuerpo: { error: `«${p.nombre}» no lleva manufactura ni herrería.`, proyecto: p.nombre } };
        }
        const cerradas = [];
        const propuestas = [];
        let esperaCalidad = false;
        for (const s of plan.cerrar) {
            const previa = p.etapa_actual;
            // 11-dic-2026 · Pedir el cierre de una etapa que una persona dejó abierta solo genera una propuesta.
            const correccion = correccionParaCierre(registro, p, s);
            if (correccion) {
                propuestas.push(dejarPropuesta(registro, `puerta:${s}:${correccion.fecha}:${origen}`, {
                    etapa: s, origen, quien: d.quien, motivo: d.motivo, correccion
                }));
                continue;
            }
            const r = await p.completarSubEtapaProduccion(s, null, transaction ? { transaction } : undefined);
            if (registro) {
                registro.cierres ??= {};
                registro.cierres[s] = { origen, quien: d.quien, fecha: new Date().toISOString() };
            }
            cerradas.push(s);
            if (r.esperaCalidad) esperaCalidad = true;
            const aviso = { proyecto: p, etapa: s, etapaNueva: r.proyecto.etapa_actual, etapaPrevia: r.autoAvanzado ? 'produccion' : previa, usuario: d.quien };
            if (transaction) avisos.push(aviso);
            else await avisar(aviso);
        }
        // 11-dic-2026 · Devolver 409 solo cuando todos los cierres pendientes quedaron en propuesta.
        if (propuestas.length && !cerradas.length) return { codigo: 409, cuerpo: {
            ok: false, codigo: 'PROPUESTA', mensaje: 'El cierre de las etapas pendientes quedó para revisión en el tablero.',
            cerradas, propuestas
        } };
        console.log(`[puerta] ${d.quien} cerró ${cerradas.join(', ') || 'nada (ya estaba)'} de "${p.nombre}"${d.motivo ? ` (${d.motivo})` : ''}`);
        // 11-dic-2026 · Confirmar lo que sí se guardó y mostrar lo que aún requiere revisión.
        return { codigo: 200, cuerpo: {
            ok: true, proyectoId: p.id, proyecto: p.nombre, cerradas, yaEstaban: plan.yaEstaban, etapa: p.etapa_actual,
            ...(registro ? { origen } : {}), ...(esperaCalidad ? { esperaCalidad: true } : {}),
            ...(propuestas.length ? { codigo: 'PROPUESTA_PARCIAL', propuestas } : {})
        } };
    });
    for (const aviso of avisos) await avisar(aviso);
    return respuesta;
}

/** Semana ISO (lunes a domingo) y su año, como la pantalla del control de campaña. Pura. */
export function semanaIso(fecha) {
    const [y, mo, da] = fecha.split('-').map(Number);
    const t = new Date(Date.UTC(y, mo - 1, da));
    const dia = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - dia);
    const inicio = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return { year: t.getUTCFullYear(), week: Math.ceil(((t - inicio) / 86400000 + 1) / 7) };
}
/** La celda del control: la semana 53 cae en la 52 (la pantalla tiene 52) y el trimestre va de 13 en 13. Pura. */
export function celdaDeCampana(fecha) {
    const { year, week } = semanaIso(fecha);
    const w = Math.min(Math.max(week, 1), 52);
    return { year, week: w, quarter: Math.min(Math.ceil(w / 13), 4) };
}

/** Revisa la petición de la marca. Pura. */
export const leerMarcaCampana = (b) => {
    const area = texto(b?.area, 30).toLowerCase();
    if (!AREAS_CAMPANA.includes(area)) return { error: `«area» debe ser una de: ${AREAS_CAMPANA.join(', ')}.` };
    const nota = texto(b?.nota, 500);
    if (!nota) return { error: 'Falta «nota».' };
    const fecha = texto(b?.fecha, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(`${fecha}T12:00:00Z`))) return { error: '«fecha» debe ser AAAA-MM-DD.' };
    const quien = texto(b?.quien, 80);
    if (!quien) return { error: 'Falta «quien».' };
    return { area, nota, fecha, quien, autorizado: b?.autorizado === true };
};

/** Marca ✗. `m` permite cambiar el modelo en las pruebas. Devuelve { codigo, cuerpo }. */
export async function marcarCampana(cuerpo, m = { CampanaControl }, origen = 'puerta') {
    if (campanaSoloConsulta()) return { codigo: 409, cuerpo: { error: MENSAJE_CAMPANA } };
    const d = leerMarcaCampana(cuerpo);
    if (d.error) return { codigo: 400, cuerpo: { error: d.error } };
    const c = celdaDeCampana(d.fecha);
    const donde = { year: c.year, quarter: c.quarter, area: d.area, week: c.week };
    // 11-dic-2026 · Identificar la celda también cuando todavía no tiene una fila.
    return conCorreccionTaller('campana', claveCampana(donde), async (registro, transaction) => {
        const previa = await m.CampanaControl.findOne({ where: donde, ...(transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {}) });
        // 11-dic-2026 · Una celda en bien solo cambia desde la pantalla. La puerta deja su nota aparte.
        if (registro && previa?.status === 'good' && !d.autorizado) {
            const propuesta = dejarPropuesta(registro, huellaCorreccion([origen, d.nota.toLocaleUpperCase('es-MX')]), {
                origen, quien: d.quien, status: 'bad', nota: d.nota.toLocaleUpperCase('es-MX')
            });
            return { codigo: 409, cuerpo: { ok: false, codigo: 'PROPUESTA', mensaje: 'La marca quedó para revisión en el tablero.', propuesta } };
        }
        const notaPrevia = String(previa?.note ?? '').trim();
        // 24-nov (jefe): en el control de campaña se escribe en MAYÚSCULAS. Si la misma nota ya estaba en minúsculas, se
        // reescribe en mayúsculas en su lugar (no se repite).
        const nueva = d.nota.toLocaleUpperCase('es-MX');
        const i = notaPrevia.toLocaleUpperCase('es-MX').indexOf(nueva);
        const ya = previa?.status === 'bad' && i >= 0 && notaPrevia.slice(i, i + nueva.length) === nueva;
        const nota = ya ? notaPrevia
            : i >= 0 ? `${notaPrevia.slice(0, i)}${nueva}${notaPrevia.slice(i + nueva.length)}`
                : (notaPrevia ? `${notaPrevia}\n• ${nueva}` : nueva).slice(0, 4000);
        if (!ya) await m.CampanaControl.upsert({ ...donde, status: 'bad', note: nota }, transaction ? { transaction } : undefined);
        console.log(`[puerta] ${d.quien} marcó ✗ ${d.area} semana ${c.week}${ya ? ' (ya estaba)' : ''}`);
        return { codigo: 200, cuerpo: { ok: true, ...c, area: d.area, status: 'bad', nota, ya } };
    });
}

const enMayusculas = (t) => String(t ?? '').toLocaleUpperCase('es-MX').replace(/\s+/g, ' ').trim();

/** La nota sin ese renglón (o con «nueva» en su lugar); null si el renglón no está. Los renglones se separan con «• ». Pura. */
export function notaCorregida(nota, quitar, nueva = null) {
    const renglones = String(nota ?? '').split(/\n(?=\s*•)/).map((r) => r.replace(/^\s*•\s*/, '').trim()).filter(Boolean);
    const i = renglones.findIndex((r) => enMayusculas(r) === enMayusculas(quitar));
    if (i < 0) return null;
    const puesta = nueva ? enMayusculas(nueva) : null;
    const repetida = puesta && renglones.some((r, j) => j !== i && enMayusculas(r) === puesta);
    renglones.splice(i, 1, ...(puesta && !repetida ? [puesta] : []));
    return renglones.map((r, j) => (j ? `• ${r}` : r)).join('\n');
}

/** Corrige un renglón de la celda porque el jefe lo dijo. Devuelve { codigo, cuerpo }. */
export async function corregirCampana(cuerpo, m = { CampanaControl }) {
    if (campanaSoloConsulta()) return { codigo: 409, cuerpo: { error: MENSAJE_CAMPANA } };
    const d = leerMarcaCampana(cuerpo);
    if (d.error) return { codigo: 400, cuerpo: { error: d.error } };
    if (!d.autorizado) return { codigo: 403, cuerpo: { error: 'Corregir el control de campaña necesita la autorización del jefe («autorizado»).' } };
    const nueva = texto(cuerpo?.nueva, 500) || null;
    const c = celdaDeCampana(d.fecha);
    const donde = { year: c.year, quarter: c.quarter, area: d.area, week: c.week };
    return conCorreccionTaller('campana', claveCampana(donde), async (registro, transaction) => {
        const op = transaction ? { transaction } : {};
        const previa = await m.CampanaControl.findOne({ where: donde, ...(transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {}) });
        const nota = notaCorregida(previa?.note, d.nota, nueva);
        if (nota === null) return { codigo: 200, cuerpo: { ok: true, ...c, area: d.area, status: previa?.status ?? null, nota: previa?.note ?? null, ya: true } };
        if (nota) await m.CampanaControl.upsert({ ...donde, status: previa.status, note: nota }, op);
        else await m.CampanaControl.destroy({ where: donde, ...op });
        console.log(`[puerta] ${d.quien} corrigió ${d.area} semana ${c.week}: «${d.nota}» → ${nueva ? `«${nueva}»` : 'fuera'}`);
        return { codigo: 200, cuerpo: { ok: true, ...c, area: d.area, status: nota ? previa.status : null, nota: nota || null, ya: false } };
    });
}
