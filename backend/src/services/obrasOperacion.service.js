/**
 * Obras de 2027 desde los pedidos de Operación (frente 03, noche del 3-dic-2026).
 *
 * En 2027 no habrá ÍNDICE: sin esto el Taller no recibe ninguna obra nueva el 1-ene (sin obra no hay TV, ni carpeta, ni
 * dónde subir producción). Como ya hace Finanzas (julia-admin/src/admin/proyectosOperacion.js), un trabajo lee lo que
 * cambió en los pedidos de Operación por la puerta que ya existe entre sistemas:
 *
 *   GET {OPERACION_URL}/api/sistemas/v1/pedidos/cambios?desde=&despues=&limite=50   (alcance pedidos.leer)
 *   Authorization: Bearer {LLAVE_HACIA_OPERACION} · X-3G-Origen: planta
 *
 * Son la URL y la llave que el Taller ya usa para los festivos (utils/calendarioLaboral.js). En Operación hay que sumar
 * «pedidos.leer» a los alcances de la llave del Taller (y PEDIDOS_CAMBIOS encendida, que ya usan Ventas y Finanzas).
 * Solo LEE de Operación. Bandera TALLER_OBRAS_DESDE_OPERACION (apagada por omisión = como hoy: no corre nada).
 *
 * Reglas:
 *  - entran los pedidos con fecha (del pedido, o de llegada) desde el 2027-01-03, el primer día del mes operativo
 *    ENERO 2027 (TALLER_OBRAS_DESDE la puede mover); lo de antes es de 2026 y sigue viniendo del ÍNDICE con «MES_fila»;
 *  - la llave de la obra es el id del pedido: «OPE_<id>» (en produccion_proyectos.spreadsheet_row_id, que ya es única).
 *    Un cambio de nombre en Operación renombra la obra, nunca crea otra;
 *  - su carpeta de PRODUCCIÓN es la que Operación creó para el pedido (`carpetas.produccionId`): ya no se busca por nombre
 *    (googleDrive.service › sincronizarProyecto);
 *  - el ID 3G (`obra`) se guarda como dato en obra_id (nunca pisa uno distinto, obraId.service);
 *  - no se crea la obra si otra obra activa ya tiene ese ID 3G (p. ej. la del renglón que Operación escribió en el ÍNDICE
 *    2026 antes de publicar su frente 01): se cuenta como «yaExiste» y se avisa. Solo protege si la otra ya trae su ID
 *    (EMPATE_POR_OBRA); el orden de encendido (primero Operación) es lo que de verdad evita la obra repetida;
 *  - un pedido detenido en Operación (homónimo, «¿reemplaza?» sin contestar, PDF pendiente) espera; uno que Operación
 *    marcó como «el mismo proyecto» de otro no crea obra nueva; uno cuyo renglón vive en un ÍNDICE que el Taller ya lee
 *    (TALLER_INDICE_POR_ANIO) tampoco, para no tener la obra dos veces;
 *  - de Operación se toman SOLO nombre, fechas, tipo y carpeta. Etapas, marcas de manufactura y herrería, archivos y el
 *    cierre de la obra los lleva el Taller como siempre;
 *  - la marca de hasta dónde se leyó se guarda en `configuracion` (taller_obras_operacion_marca): un reinicio sigue desde
 *    ahí y nada se duplica.
 * Lo que el pedido NO trae: el tipo A/B/C y si el MTO es EXTENSIVO o PREMIUM. Un MTO o GTIA de Operación queda como no
 * extensivo (pasa directo a Preparado, igual que en el ÍNDICE con la columna J vacía).
 */
import { ProduccionProyecto, Configuracion } from '../models/index.js';
import { sequelize } from '../config/database.js';
import { PREFIJO_OPERACION, idDelAnio } from '../utils/aniosTaller.js';
import { guardarObraIdProyecto, ES_ID3G } from './obraId.service.js';

export const BANDERA_OBRAS_OPERACION = 'TALLER_OBRAS_DESDE_OPERACION';
const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Primer día del mes operativo ENERO 2027 (el 1 y 2 de enero son de DICIEMBRE 2026 y van en el ÍNDICE 2026). */
export const DESDE_POR_OMISION = '2027-01-03';
/** Desde cuándo se lee la primera vez: un pedido de enero se puede registrar en diciembre. */
export const LEER_DESDE_POR_OMISION = '2026-12-01';
export const CLAVE_MARCA = 'taller_obras_operacion_marca';
const MINUTOS_ENTRE_VUELTAS = 10;

export const obrasDesdeOperacion = (env = process.env) => SI.has(String(env[BANDERA_OBRAS_OPERACION] ?? '').trim().toLowerCase());

export const configObrasOperacion = (env = process.env) => ({
    url: String(env.OPERACION_URL || '').trim().replace(/\/+$/, ''),
    llave: String(env.LLAVE_HACIA_OPERACION || '').trim(),
    desde: FECHA.test(String(env.TALLER_OBRAS_DESDE || '').trim()) ? String(env.TALLER_OBRAS_DESDE).trim() : DESDE_POR_OMISION
});

const texto = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
const plano = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const TIPO = { MANTENIMIENTO: 'MTO', GARANTIA: 'GTIA' };

/** La fecha del pedido (AAAA-MM-DD): la del documento o, si no trae, el día en que llegó. */
export const fechaDelPedido = (p) => {
    const f = texto(p?.fechas?.pedido) || texto(String(p?.fechas?.ingreso || '').slice(0, 10));
    return f && FECHA.test(f) ? f : null;
};

/**
 * La obra del Taller que corresponde a un pedido de Operación. Pura.
 * { obra } si entra; { obra: null, motivo } si no: 'sinId' | 'antes' | 'esperan' | 'mismoProyecto' | 'delIndice' | 'sinNombre'.
 */
export const obraDePedido = (p, { desde = DESDE_POR_OMISION, env = process.env } = {}) => {
    if (!p?.id || !/^[A-Za-z0-9_-]{1,46}$/.test(String(p.id))) return { obra: null, motivo: 'sinId' };
    const fecha = fechaDelPedido(p);
    if (!fecha || fecha < desde) return { obra: null, motivo: 'antes' };
    if (p.espera) return { obra: null, motivo: 'esperan' };
    if (p.pregunta?.estado === 'mismo_proyecto') return { obra: null, motivo: 'mismoProyecto' };
    if (p.renglon?.anio && idDelAnio('indice', p.renglon.anio, env)) return { obra: null, motivo: 'delIndice' };
    const nombre = texto(p.renglon?.nombre) || texto(p.carpetas?.nombre) || texto(p.nombre);
    if (!nombre) return { obra: null, motivo: 'sinNombre' };
    const entrega = texto(p.fechas?.entregaMaxima);
    const obraId = texto(p.obra);
    return {
        obra: {
            llave: `${PREFIJO_OPERACION}${p.id}`,
            pedidoId: String(p.id),
            nombre: nombre.slice(0, 200),
            fecha_entrada: fecha,
            fecha_limite: entrega && FECHA.test(entrega) ? entrega : null,
            tipo_proyecto: TIPO[plano(p.tipo)] || null,
            carpetaId: texto(p.carpetas?.produccionId),
            obraId: obraId && ES_ID3G.test(obraId) ? obraId : null
        }
    };
};

/**
 * Qué cambia en una obra que ya existe. Pura. Solo nombre, fechas, tipo y carpeta: nunca etapas, marcas, archivos ni
 * `activo`. Una fecha o carpeta que no viene no borra la que hay. Si la carpeta cambia, la siguiente revisión de Drive la
 * toma como nueva (sin avisar toda la carpeta otra vez).
 */
export const cambiosDeObra = (existente, obra) => {
    const cambios = {};
    if (existente.nombre !== obra.nombre) cambios.nombre = obra.nombre;
    if (obra.fecha_entrada && existente.fecha_entrada !== obra.fecha_entrada) cambios.fecha_entrada = obra.fecha_entrada;
    if (obra.fecha_limite && existente.fecha_limite !== obra.fecha_limite) cambios.fecha_limite = obra.fecha_limite;
    if ((existente.tipo_proyecto || null) !== obra.tipo_proyecto) cambios.tipo_proyecto = obra.tipo_proyecto;
    if (obra.carpetaId && existente.drive_folder_id !== obra.carpetaId) {
        cambios.drive_folder_id = obra.carpetaId;
        cambios.drive_sync_at = null;
    }
    return cambios;
};

/** Lo que se guarda en la base (se puede cambiar en las pruebas). */
export const repoObrasOperacion = {
    async leerMarca() {
        const fila = await Configuracion.findOne({ where: { clave: CLAVE_MARCA } });
        try { return fila?.valor ? JSON.parse(fila.valor) : null; } catch { return null; }
    },
    async guardarMarca(marca) {
        const valor = JSON.stringify(marca);
        const [fila, creada] = await Configuracion.findOrCreate({
            where: { clave: CLAVE_MARCA },
            defaults: { valor, descripcion: 'Hasta dónde leyó el Taller los pedidos de Operación (TALLER_OBRAS_DESDE_OPERACION)' }
        });
        if (!creada) await fila.update({ valor });
    },
    buscarObra: (llave) => ProduccionProyecto.findOne({ where: { spreadsheet_row_id: llave } }),
    /** Otra obra ACTIVA (con otra llave) que ya tiene ese ID 3G; null si no hay. obra_id va fuera del modelo (obraId.service). */
    async obraActivaConId(obraId, llave) {
        const [filas] = await sequelize.query(
            `SELECT id, nombre, spreadsheet_row_id FROM produccion_proyectos
              WHERE obra_id = :obraId AND activo = true AND (spreadsheet_row_id IS NULL OR spreadsheet_row_id <> :llave)
              LIMIT 1`,
            { replacements: { obraId, llave } }
        );
        return filas[0] || null;
    },
    crearObra: (datos) => ProduccionProyecto.create(datos),
    guardarObraId: (proyectoId, obraId) => guardarObraIdProyecto(proyectoId, obraId)
};

/** Crea o actualiza la obra de un pedido. 'nuevas' | 'actualizadas' | 'iguales' | 'yaExiste'. */
export const guardarObraDePedido = async (obra, repo = repoObrasOperacion) => {
    const existente = await repo.buscarObra(obra.llave);
    let resultado;
    let id;
    if (!existente && obra.obraId) {
        // Otra obra activa ya tiene este ID 3G: sería la misma obra dos veces (p. ej. su renglón en el ÍNDICE 2026)
        const otra = await repo.obraActivaConId(obra.obraId, obra.llave);
        if (otra) {
            console.warn(`⚠️ [Obras de Operación] "${obra.nombre}" (pedido ${obra.pedidoId}): no se crea, la obra «${otra.spreadsheet_row_id ?? otra.id}» ya tiene el ID 3G ${obra.obraId}`);
            return 'yaExiste';
        }
    }
    if (!existente) {
        const nueva = await repo.crearObra({
            nombre: obra.nombre,
            fecha_entrada: obra.fecha_entrada,
            fecha_limite: obra.fecha_limite,
            etapa_actual: 'diseno',
            spreadsheet_row_id: obra.llave,
            tipo_proyecto: obra.tipo_proyecto,
            es_extensivo: false,
            es_premium: false,
            prioridad: 3,
            activo: true,
            drive_folder_id: obra.carpetaId
        });
        id = nueva.id;
        resultado = 'nuevas';
        console.log(`✨ [Obras de Operación] Creada: "${obra.nombre}" (pedido ${obra.pedidoId})`);
    } else {
        id = existente.id;
        const cambios = cambiosDeObra(existente, obra);
        if (Object.keys(cambios).length) {
            await existente.update(cambios);
            resultado = 'actualizadas';
            console.log(`📝 [Obras de Operación] "${obra.nombre}" (pedido ${obra.pedidoId}): ${Object.keys(cambios).join(', ')}`);
        } else resultado = 'iguales';
    }
    if (obra.obraId && id) {
        const r = await repo.guardarObraId(id, obra.obraId).catch((e) => { console.error(`⚠️ [Obras de Operación] ID 3G de "${obra.nombre}":`, e.message); return null; });
        if (r === 'conflicto' || r === 'repetido') console.warn(`⚠️ [Obras de Operación] "${obra.nombre}": el ID 3G ${obra.obraId} no se guardó (${r})`);
    }
    return resultado;
};

/**
 * Lee lo que cambió en Operación desde la marca y lo pasa a obras. La marca se guarda después de cada página: si algo
 * falla a media página, la siguiente vuelta repite esa página (guardar una obra dos veces no duplica nada).
 * `paginas` = tope por vuelta.
 */
export const sincronizarObrasOperacion = async ({ env = process.env, fetchFn = fetch, repo = repoObrasOperacion, paginas = 20 } = {}) => {
    const cfg = configObrasOperacion(env);
    if (!cfg.url || !cfg.llave) throw new Error('Falta OPERACION_URL o LLAVE_HACIA_OPERACION');
    let marca = (await repo.leerMarca()) || { desde: LEER_DESDE_POR_OMISION, despues: null };
    const res = { paginas: 0, leidos: 0, nuevas: 0, actualizadas: 0, iguales: 0, yaExiste: 0, esperan: 0, antes: 0, mismoProyecto: 0, delIndice: 0, sinNombre: 0, sinId: 0 };
    for (let i = 0; i < paginas; i++) {
        const q = new URLSearchParams({ desde: marca.desde, limite: '50' });
        if (marca.despues) q.set('despues', marca.despues);
        const r = await fetchFn(`${cfg.url}/api/sistemas/v1/pedidos/cambios?${q}`, {
            headers: { Authorization: `Bearer ${cfg.llave}`, 'X-3G-Origen': 'planta', Accept: 'application/json' },
            signal: AbortSignal.timeout(15000)
        });
        if (!r.ok) {
            throw new Error(`Operación respondió ${r.status}${r.status === 403 ? ' (¿falta pedidos.leer en los alcances de la llave del Taller?)' : r.status === 503 ? ' (¿PEDIDOS_CAMBIOS apagada en Operación?)' : ''}`);
        }
        const pagina = await r.json();
        for (const p of pagina?.pedidos || []) {
            res.leidos++;
            const { obra, motivo } = obraDePedido(p, { desde: cfg.desde, env });
            if (!obra) { res[motivo] = (res[motivo] || 0) + 1; continue; }
            res[await guardarObraDePedido(obra, repo)]++;
        }
        if (pagina?.siguiente?.desde) marca = { desde: pagina.siguiente.desde, despues: pagina.siguiente.despues ?? null };
        await repo.guardarMarca(marca);
        res.paginas++;
        if (!pagina?.hayMas) break;
    }
    return res;
};

const estado = { ultimaVez: null, ultimoError: null, ultimo: null };

/** Para /salud: cómo le fue a la última vuelta (sin datos de nadie). null con la bandera apagada. */
export const piezaObrasOperacion = (env = process.env) => {
    if (!obrasDesdeOperacion(env)) return null;
    const pieza = { id: 'obras-operacion', nombre: 'Obras nuevas desde los pedidos de Operación' };
    const cfg = configObrasOperacion(env);
    if (!cfg.url || !cfg.llave) return { ...pieza, estado: 'aviso', mensaje: 'Falta OPERACION_URL o LLAVE_HACIA_OPERACION: no entran obras de 2027' };
    if (estado.ultimoError) return { ...pieza, estado: 'aviso', mensaje: estado.ultimoError };
    if (!estado.ultimaVez) return { ...pieza, estado: 'ok', mensaje: 'Todavía no corre la primera vuelta' };
    const u = estado.ultimo || {};
    return { ...pieza, estado: 'ok', mensaje: `Última vuelta: ${u.leidos || 0} pedidos leídos, ${u.nuevas || 0} obras nuevas, ${u.actualizadas || 0} actualizadas` };
};

/** Una vuelta, sin lanzar nunca. */
export const vueltaObrasOperacion = async (opciones = {}) => {
    try {
        const r = await sincronizarObrasOperacion(opciones);
        estado.ultimaVez = new Date();
        estado.ultimoError = null;
        estado.ultimo = r;
        if (r.nuevas || r.actualizadas) console.log(`🏗️ [Obras de Operación] ${r.nuevas} nuevas, ${r.actualizadas} actualizadas (${r.leidos} pedidos leídos)`);
        return r;
    } catch (error) {
        estado.ultimoError = String(error?.message || error).slice(0, 200);
        console.error('⚠️ [Obras de Operación] No se pudieron leer los pedidos:', estado.ultimoError);
        return null;
    }
};

/** Cada 10 minutos (y una vuelta 90 s después de arrancar). Con la bandera apagada no hace nada. */
export const iniciarObrasOperacion = () => {
    if (!obrasDesdeOperacion()) {
        console.log(`🏗️ ${BANDERA_OBRAS_OPERACION} apagada: las obras siguen saliendo solo del ÍNDICE`);
        return false;
    }
    let corriendo = false;
    const vuelta = async () => {
        if (corriendo) return;
        corriendo = true;
        try { await vueltaObrasOperacion(); } finally { corriendo = false; }
    };
    setTimeout(vuelta, 90 * 1000);
    setInterval(vuelta, MINUTOS_ENTRE_VUELTAS * 60000);
    console.log(`📅 Obras nuevas desde los pedidos de Operación (cada ${MINUTOS_ENTRE_VUELTAS} minutos)`);
    return true;
};

export default { obrasDesdeOperacion, obraDePedido, sincronizarObrasOperacion, iniciarObrasOperacion, piezaObrasOperacion };
