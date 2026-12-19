/**
 * Miniaturas de artículos para el panel de Oficina (18-dic-2026, pedido del jefe).
 *
 * El panel solo admite imágenes propias o data:, así que Planta baja de
 * Cloudinary una versión de 96 px y la manda incrustada. Solo se piden las que
 * se ven en pantalla y se guardan en memoria.
 */
import { Op } from 'sequelize';
import { Articulo } from '../models/index.js';

const LADO = 96;
const MAX_CACHE = 1500;
const cache = new Map(); // url → data:… | null

/** Versión chica de una imagen de Cloudinary, o null si no es de Cloudinary. Pura. */
export const urlMiniatura = (url) => {
    try {
        const u = new URL(String(url || ''));
        if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com' || !u.pathname.includes('/image/upload/')) return null;
        u.pathname = u.pathname.replace('/image/upload/', `/image/upload/c_fill,w_${LADO},h_${LADO},f_jpg,q_70/`);
        u.search = '';
        return u.toString();
    } catch {
        return null;
    }
};

const bajar = async (url, traer) => {
    if (cache.has(url)) return cache.get(url);
    let dato = null;
    try {
        const r = await traer(url, { redirect: 'error', signal: AbortSignal.timeout(6000) });
        const tipo = r.headers.get('content-type') || '';
        if (r.ok && tipo.startsWith('image/')) {
            const buf = Buffer.from(await r.arrayBuffer());
            if (buf.length <= 40_000) dato = `data:${tipo.split(';')[0]};base64,${buf.toString('base64')}`;
        }
    } catch {
        dato = null;
    }
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(url, dato);
    return dato;
};

/** { miniaturas: { [articulo_id]: data: } } de los artículos que tienen foto. */
export const miniaturasArticulos = async (ids, { modelo = Articulo, traer = fetch } = {}) => {
    const lista = [...new Set(ids)].slice(0, 60);
    if (!lista.length) return { miniaturas: {} };
    const arts = await modelo.findAll({ where: { id: { [Op.in]: lista } }, attributes: ['id', 'imagen_url'], raw: true });
    const miniaturas = {};
    await Promise.all(arts.map(async (a) => {
        const url = urlMiniatura(a.imagen_url);
        const dato = url && (await bajar(url, traer));
        if (dato) miniaturas[a.id] = dato;
    }));
    return { miniaturas };
};
