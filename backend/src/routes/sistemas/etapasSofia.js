/**
 * Sofía cierra Diseño o Compras de una obra (pedido de PERSONA A, 9-dic-2026: «quiero que puedas cerrar etapas de diseño y
 * compras si te lo pido»). Es el cambio gemelo de la orden planta.cerrar_etapa de Sofía (sofia-v2 a85d007), que se
 * publicó sin esta parte: la lectura daba 404 y Sofía contestaba que no podía.
 *
 *   GET /api/sistemas/v1/produccion/etapas?q=<lo dictado>   alcance «produccion.leer» o «produccion.reabrir»
 *     Obras activas, sin cancelar y sin cerrar, que coinciden con lo dictado (mismas reglas que /produccion/preparados:
 *     acentos, romanos y una letra de error), de mejor a peor, 10 como máximo. Sin `q`: las que están en Diseño o Compras,
 *     30 como máximo.
 *     → { ok, obras: [{ id, nombre, etapa, tipo_proyecto, puedeCerrar, motivoNo, coincidencia }], total }
 *       etapa: pendiente | diseno | compras | produccion | instalacion (instalacion = «Preparado» en el tablero).
 *
 *   POST /api/sistemas/v1/produccion/cerrar-etapa  { proyecto, etapa: diseno | compras }
 *       alcance «produccion.cerrar» o «produccion.reabrir» (la llave de Sofía ya trae reabrir)
 *     Lo mismo que «✓ COMPLETADO» del tablero (completarEtapaActual + el aviso al grupo de Producción), solo si la obra
 *     SIGUE en esa etapa. La forma de Carla ({ proyectoId, etapa: manufactura|herreria…, quien }) no pasa por aquí: va a
 *     juntaCierres.js como siempre.
 *     11-dic-2026 · El cierre devuelve de, a y el origen si quedó anotado. Una propuesta responde 409 con código PROPUESTA.
 */
import { Op } from 'sequelize';
import { ProduccionProyecto } from '../../models/index.js';
import { leerQ, palabrasDeBusqueda, ordenarPorCoincidencia, tipoDeCoincidencia } from './preparados.js';
import { sinDatos } from './produccion.js';

// 11-dic-2026 · Los cierres de Diseño y Compras también pasan por la revisión de la puerta.
import { conCorreccionDeEtapa, correccionParaCierre, dejarPropuesta } from '../../services/correccionesTaller.service.js';

export const ETAPAS_SOFIA = ['diseno', 'compras'];
const NOMBRE_ETAPA = { pendiente: 'Pendiente', diseno: 'Diseño', compras: 'Compras', produccion: 'Producción', instalacion: 'Preparado', completado: 'Completado' };
export const MAX_SIN_Q = 30;
export const MAX_CON_Q = 10;
const MAX_LEIDAS = 2000;
const SIN_CANCELADOS = { [Op.or]: [{ tipo_proyecto: null }, { tipo_proyecto: { [Op.notILike]: 'CANCELADO%' } }] };
const CAMPOS = ['id', 'nombre', 'tipo_proyecto', 'es_extensivo', 'etapa_actual', 'activo'];

const nombreDe = (p) => sinDatos(p.nombre, 200) || '';

/** ¿La obra usa la línea corta (MTO/GTIA sin EXTENSIVO)? Ahí completar Diseño la manda directo a Preparado. Pura. */
const lineaCorta = (p) => {
    const t = String(p.tipo_proyecto ?? '').trim().toUpperCase();
    return (t === 'MTO' || t === 'GTIA') && !p.es_extensivo;
};

/** Por qué no se puede cerrar la etapa ACTUAL de la obra desde Sofía, o null si sí se puede. Pura. */
export const impedimento = (p) => {
    if (!p || p.activo === false) return 'la obra no está activa';
    if (/^CANCELADO/i.test(String(p.tipo_proyecto ?? '').trim())) return 'la obra está cancelada';
    if (!ETAPAS_SOFIA.includes(p.etapa_actual)) return `está en ${NOMBRE_ETAPA[p.etapa_actual] ?? p.etapa_actual}: desde aquí solo se cierran Diseño y Compras`;
    if (lineaCorta(p)) return `es ${String(p.tipo_proyecto).trim().toUpperCase()} sin EXTENSIVO: al cerrar pasaría directo a Preparado; ciérrala en el tablero`;
    return null;
};

export const armarObra = (p, q = '') => {
    const motivoNo = impedimento(p);
    return {
        id: p.id,
        nombre: nombreDe(p),
        etapa: p.etapa_actual,
        tipo_proyecto: p.tipo_proyecto ? String(p.tipo_proyecto).trim() || null : null,
        puedeCerrar: !motivoNo,
        motivoNo,
        coincidencia: q ? tipoDeCoincidencia(q, nombreDe(p)) : null
    };
};

/** GET /produccion/etapas → { codigo, cuerpo }. `m` permite cambiar el modelo en las pruebas. */
export const leerEtapas = async (req, m = { ProduccionProyecto }) => {
    const q = leerQ(req.query);
    if (q.error) return { codigo: 400, cuerpo: { error: `No se pudo leer: ${q.error}.` } };
    const conQ = palabrasDeBusqueda(q.valor).length > 0;
    const filas = await m.ProduccionProyecto.findAll({
        where: { activo: true, etapa_actual: conQ ? { [Op.ne]: 'completado' } : { [Op.in]: ETAPAS_SOFIA }, ...SIN_CANCELADOS },
        attributes: CAMPOS,
        order: [['id', 'DESC']],
        limit: MAX_LEIDAS
    });
    let elegidas;
    let total;
    if (conQ) {
        const coinciden = ordenarPorCoincidencia(q.valor, filas, nombreDe);
        total = coinciden.length;
        elegidas = coinciden.slice(0, MAX_CON_Q);
    } else {
        total = filas.length;
        elegidas = filas.slice(0, MAX_SIN_Q);
    }
    return { codigo: 200, cuerpo: { ok: true, obras: elegidas.map((p) => armarObra(p, conQ ? q.valor : '')), total } };
};

/** ¿Esta petición es la de Sofía (Diseño/Compras)? La de Carla trae proyectoId y otras etapas. Pura. */
export const esCierreDeSofia = (b) => b != null && typeof b === 'object' && b.proyectoId === undefined
    && ETAPAS_SOFIA.includes(String(b.etapa ?? '').trim().toLowerCase());

/** Revisa la petición. Pura. */
export const leerCierreSofia = (b) => {
    const id = Number(b?.proyecto);
    if (!Number.isInteger(id) || id <= 0) return { error: 'Falta «proyecto» (el id de la obra en Planta).' };
    const etapa = String(b?.etapa ?? '').trim().toLowerCase();
    if (!ETAPAS_SOFIA.includes(etapa)) return { error: '«etapa» debe ser diseno o compras.' };
    return { id, etapa };
};

async function avisarReal(datos) {
    const { avisarCambioDeEtapa } = await import('../../controllers/produccion.controller.js');
    return avisarCambioDeEtapa(datos);
}

/** POST /produccion/cerrar-etapa (forma de Sofía) → { codigo, cuerpo }. */
export async function cerrarEtapaSofia(cuerpo, quien = 'Sofía', m = { ProduccionProyecto, avisar: avisarReal }, origen = 'puerta') {
    const d = leerCierreSofia(cuerpo);
    if (d.error) return { codigo: 400, cuerpo: { error: d.error } };
    const cambio = await conCorreccionDeEtapa(d.id,
        opciones => m.ProduccionProyecto.findByPk(d.id, opciones), async (p, registro, transaction) => {
        if (!p || p.activo === false) return { codigo: 404, cuerpo: { error: `No hay una obra activa con el proyecto ${d.id}.` } };
        const nombre = nombreDe(p);
        if (p.etapa_actual !== d.etapa) {
            return { codigo: 409, cuerpo: { error: `«${nombre}» ya no está en ${NOMBRE_ETAPA[d.etapa]} (está en ${NOMBRE_ETAPA[p.etapa_actual] ?? p.etapa_actual}).`, proyecto: { id: p.id, nombre, etapa: p.etapa_actual } } };
        }
        const no = impedimento(p);
        if (no) return { codigo: 409, cuerpo: { error: `No se puede cerrar ${NOMBRE_ETAPA[d.etapa]} de «${nombre}»: ${no}.`, proyecto: { id: p.id, nombre, etapa: p.etapa_actual } } };

        // 11-dic-2026 · Si la persona dejó esta etapa abierta, guardar la petición de cierre como propuesta.
        const correccion = correccionParaCierre(registro, p, d.etapa);
        if (correccion) {
            const propuesta = dejarPropuesta(registro, `puerta:${d.etapa}:${correccion.fecha}:${origen}`, { etapa: d.etapa, origen, quien, correccion });
            return { codigo: 409, cuerpo: { ok: false, codigo: 'PROPUESTA', mensaje: 'El cierre quedó para revisión en el tablero.', propuesta } };
        }
        const de = p.etapa_actual;
        await p.completarEtapaActual(null, null, transaction ? { transaction } : undefined);
        const a = p.etapa_actual;
        if (registro) {
            if (registro.etapas) delete registro.etapas[de];
            registro.cierres ??= {};
            registro.cierres[de] = { origen, quien, fecha: new Date().toISOString() };
        }
        return { p, nombre, de, a, anotado: Boolean(registro) };
    });
    if (cambio.cuerpo) return cambio;
    const { p, nombre, de, a, anotado } = cambio;
    await m.avisar({ proyecto: p, etapa: de, etapaNueva: a, etapaPrevia: de, usuario: quien })
        .catch((err) => console.error('⚠️ No se pudo avisar el cierre de Sofía:', err.message));
    console.log(`[puerta] ${quien} cerró ${de} de "${p.nombre}" → ${a}`);
    return {
        codigo: 200,
        cuerpo: {
            ok: true,
            mensaje: `Listo: ${nombre} cerró ${NOMBRE_ETAPA[de]} y pasó a ${NOMBRE_ETAPA[a] ?? a}.`,
            proyecto: { id: p.id, nombre, etapa: a },
            // 11-dic-2026 · Mostrar el origen solo si quedó guardado con el cierre.
            cierre: { de, a, ...(anotado ? { origen } : {}) }
        }
    };
}
