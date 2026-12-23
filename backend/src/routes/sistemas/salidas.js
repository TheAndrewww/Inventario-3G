/**
 * 23-dic-2026 (el dueño: «la orden de salida también debe de proponerla») · Operación arma con la IA la propuesta de la
 * Orden de salida de una obra. Para eso lee aquí, sin cambiar nada:
 *
 *   GET /api/sistemas/v1/salidas/contexto?obras=NOMBRE|NOMBRE…   (origen «operacion», alcance «produccion.leer»)
 *     · obras: la obra misma (la primera) y las obras parecidas que usó la propuesta de diseño, separadas con «|»
 *       (8 como máximo, 200 letras cada una). Sin ninguna: 400.
 *     → { sistema, generado,
 *         catalogo: [{ id, sku, nombre, unidad, categoria, stock, veces }]   artículos activos que no son herramienta;
 *                    veces = en cuántas órdenes de salida de obra salió en los últimos 18 meses,
 *         propias:  [TICKET]  lo que ya salió para ESTA obra (la primera de la lista),
 *         parecidas:[TICKET]  las órdenes de salida de las otras obras de la lista (15 como máximo, las más recientes) }
 *     TICKET = { folio, proyecto, fecha (AAAA-MM-DD), articulos: [{ id, nombre, unidad, cantidad }] }
 *
 * Lo propio: el mismo nombre de obra. Las parecidas (nombres de Operación, que no siempre se escriben igual): por
 * palabras pesadas por qué tan raras son (esDeLaObra).
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database.js';

const VACIAS = new Set(['DEL', 'LAS', 'LOS', 'UNA', 'CON', 'PARA', 'POR', 'QUE', 'MTO', 'GTIA', 'OBRA', 'PROYECTO', 'ARQ', 'ING', 'LIC', 'SRA', 'DRA', 'CASA']);
export const palabrasObra = (t) => new Set(String(t ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^A-Z0-9]+/).filter((w) => w.length > 2 && !VACIAS.has(w)));
const clave = (t) => [...palabrasObra(t)].sort().join(' ');

/**
 * ¿La orden de salida es de esa obra? 23-dic-2026: comparar palabras sueltas juntaba obras distintas del mismo arquitecto
 * («MICHELIN | ARQ. LUIS ARMANDO RODRIGUEZ» con «ARQ. JUAN LUIS MARTIN PADILLA»). Ahora cada palabra pesa según qué tan
 * rara es entre todas las órdenes (un nombre como LUIS pesa poco; MICHELIN, mucho) y deben coincidir al menos la mitad
 * del peso del nombre más corto. `peso(palabra)` viene de las órdenes; sin él, todas pesan 1. Exportada para las pruebas.
 */
export function esDeLaObra(nombreTicket, obra, peso = () => 1) {
    const a = palabrasObra(nombreTicket), b = palabrasObra(obra);
    if (!a.size || !b.size) return false;
    const [chico, grande] = a.size <= b.size ? [a, b] : [b, a];
    let total = 0, comun = 0;
    for (const w of chico) { const p = peso(w); total += p; if (grande.has(w)) comun += p; }
    return comun > 0 && comun >= total * 0.5;
}
/** Peso de cada palabra: log(N / en cuántas órdenes sale). */
export function pesosDe(nombres) {
    const cuenta = new Map();
    for (const n of nombres) for (const w of palabrasObra(n)) cuenta.set(w, (cuenta.get(w) || 0) + 1);
    const N = Math.max(nombres.length, 2);
    return (w) => Math.log((N + 1) / ((cuenta.get(w) || 0) + 0.5));
}

export function leerObras(q) {
    const obras = String(q ?? '').split('|').map((x) => x.trim().slice(0, 200)).filter(Boolean).slice(0, 8);
    return obras.length ? obras : null;
}

const dia = (f) => (f instanceof Date ? f : new Date(f)).toISOString().slice(0, 10);

/** `db` permite cambiar la base en las pruebas: db.query(sql, { replacements, type }). */
export async function leerContextoSalidas(req, db = sequelize) {
    const obras = leerObras(req.query?.obras);
    if (!obras) return { codigo: 400, cuerpo: { error: 'Falta «obras»: la obra y sus parecidas, separadas con «|».' } };
    const q = (sql, replacements = {}) => db.query(sql, { replacements, type: QueryTypes.SELECT });
    const [catalogo, usos, tickets] = await Promise.all([
        q(`SELECT a.id, a.sku, a.nombre, a.unidad, a.stock_actual AS stock, c.nombre AS categoria
             FROM articulos a LEFT JOIN categorias c ON c.id = a.categoria_id
            WHERE a.activo = true AND COALESCE(a.es_herramienta, false) = false
            ORDER BY a.nombre LIMIT 5000`),
        q(`SELECT d.articulo_id AS id, COUNT(DISTINCT m.id)::int AS veces
             FROM detalle_movimientos d JOIN movimientos m ON m.id = d.movimiento_id
            WHERE m.tipo = 'pedido' AND m.tipo_pedido = 'proyecto' AND m.estado NOT IN ('cancelado', 'rechazado')
              AND m.created_at > NOW() - INTERVAL '18 months'
            GROUP BY d.articulo_id`),
        q(`SELECT m.id, m.ticket_id AS folio, m.proyecto, m.created_at AS fecha
             FROM movimientos m
            WHERE m.tipo = 'pedido' AND m.tipo_pedido = 'proyecto' AND m.estado NOT IN ('cancelado', 'rechazado')
              AND m.proyecto IS NOT NULL AND m.created_at > NOW() - INTERVAL '30 months'
            ORDER BY m.created_at DESC LIMIT 5000`),
    ]);
    const veces = new Map(usos.map((u) => [Number(u.id), Number(u.veces)]));
    const [propia, ...otras] = obras;
    // Lo propio: el mismo nombre (en Planta se elige de la lista de obras) o uno que trae todas sus palabras.
    const suyo = palabrasObra(propia);
    const propios = tickets.filter((t) => clave(t.proyecto) === clave(propia) || (suyo.size >= 2 && [...suyo].every((w) => palabrasObra(t.proyecto).has(w)))).slice(0, 15);
    const yaPropios = new Set(propios.map((t) => t.id));
    const peso = pesosDe(tickets.map((t) => t.proyecto));
    const parecidos = tickets.filter((t) => !yaPropios.has(t.id) && otras.some((o) => esDeLaObra(t.proyecto, o, peso))).slice(0, 15);
    const ids = [...propios, ...parecidos].map((t) => t.id);
    const renglones = ids.length ? await q(`SELECT d.movimiento_id, d.articulo_id AS id, a.nombre, a.unidad, SUM(d.cantidad)::float AS cantidad
             FROM detalle_movimientos d JOIN articulos a ON a.id = d.articulo_id
            WHERE d.movimiento_id IN (:ids)
            GROUP BY d.movimiento_id, d.articulo_id, a.nombre, a.unidad`, { ids }) : [];
    const ticket = (t) => ({ folio: t.folio, proyecto: t.proyecto, fecha: dia(t.fecha),
        articulos: renglones.filter((r) => r.movimiento_id === t.id).map(({ id, nombre, unidad, cantidad }) => ({ id: Number(id), nombre, unidad, cantidad: Number(cantidad) })) });
    return { codigo: 200, cuerpo: {
        sistema: 'planta', generado: new Date().toISOString(),
        catalogo: catalogo.map((a) => ({ id: Number(a.id), sku: a.sku ?? null, nombre: a.nombre, unidad: a.unidad ?? null, categoria: a.categoria ?? null,
            stock: a.stock == null ? null : Number(a.stock), veces: veces.get(Number(a.id)) ?? 0 })),
        propias: propios.map(ticket), parecidas: parecidos.map(ticket),
    } };
}
