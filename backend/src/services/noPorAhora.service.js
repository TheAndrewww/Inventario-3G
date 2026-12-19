/**
 * «Ahorita no» (18-dic-2026, pedido del jefe).
 *
 * Susana revisa diario «Por comprar». Si el jefe dice que algo hace falta pero
 * no se compra ahora (Placa brazos «V»: falta 1, el proyecto ya cerró), ella
 * cierra la solicitud. El artículo sigue en stock bajo, pero el barrido no
 * vuelve a ponerlo en «Por comprar» mientras la existencia no baje más de lo
 * que había cuando se decidió. Si baja más, sí regresa: la situación empeoró.
 */
import { SolicitudCompra, Articulo } from '../models/index.js';

export const MARCA_NO_POR_AHORA = '[No por ahora]';

const fmt = (n) => {
    const v = parseFloat(n) || 0;
    return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
};

/** Texto que se guarda en observaciones. Puro. */
export const marcaNoPorAhora = (stock, motivo, quien = '') =>
    `${MARCA_NO_POR_AHORA} existencia ${fmt(stock)}${quien ? ` · ${quien}` : ''}: ${String(motivo || '').trim()}`;

/** Existencia que había al decidir «ahorita no», o null si no es una marca. Puro. */
export const existenciaAlDecidir = (observaciones) => {
    const m = /^\[No por ahora\] existencia (-?\d+(?:\.\d+)?)/.exec(String(observaciones || ''));
    return m ? Number(m[1]) : null;
};

/** ¿Sigue valiendo el «ahorita no»? Solo mientras no haya bajado la existencia. Puro. */
export const sigueEnNoPorAhora = (existenciaActual, alDecidir) =>
    alDecidir !== null && alDecidir !== undefined && (parseFloat(existenciaActual) || 0) >= alDecidir;

/** Map articulo_id → existencia al decidir, del «ahorita no» más reciente de cada artículo. */
export const noPorAhoraPorArticulo = async (modelo = SolicitudCompra) => {
    const filas = await modelo.findAll({
        where: { estado: 'cancelada' },
        attributes: ['articulo_id', 'observaciones', 'updated_at'],
        order: [['updated_at', 'DESC']],
        raw: true,
    });
    const mapa = new Map();
    for (const f of filas) {
        if (mapa.has(f.articulo_id)) continue;
        const n = existenciaAlDecidir(f.observaciones);
        if (n !== null) mapa.set(f.articulo_id, n);
        else if (String(f.observaciones || '').startsWith(MARCA_NO_POR_AHORA)) mapa.set(f.articulo_id, null);
        // Una cancelación de otro tipo más reciente no tapa un «ahorita no» anterior: se sigue buscando.
    }
    for (const [k, v] of mapa) if (v === null) mapa.delete(k);
    return mapa;
};

/**
 * Cierra una solicitud pendiente con «ahorita no».
 * Devuelve { ok, articulo } o { error, status }.
 */
export const posponerSolicitud = async ({ id, motivo, usuario }, modelos = { SolicitudCompra, Articulo }) => {
    const s = await modelos.SolicitudCompra.findByPk(id, {
        include: [{ model: modelos.Articulo, as: 'articulo', attributes: ['id', 'nombre', 'stock_actual'] }],
    });
    if (!s) return { status: 404, error: 'Esa solicitud ya no existe. Actualiza Compras.' };
    if (s.estado !== 'pendiente') return { status: 409, error: 'Esa solicitud ya no está pendiente. Actualiza Compras.' };
    const existencia = parseFloat(s.articulo?.stock_actual) || 0;
    const quien = usuario?.nombre || '';
    await s.update({
        estado: 'cancelada',
        observaciones: marcaNoPorAhora(existencia, motivo, quien),
        motivo: `${s.motivo || ''}\n\n[CANCELADA] ${new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}: ahorita no${quien ? ` (${quien})` : ''} · ${String(motivo).trim()}`.trim(),
    });
    return { ok: true, articulo: s.articulo?.nombre || null };
};
