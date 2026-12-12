/**
 * Carla recibe material por teléfono (12-dic-2026, jefe: «que en las llamadas le pregunte por esas llegadas, le pida la
 * cantidad recibida y se ofrezca a marcar el ingreso; solo necesita confirmarle la cantidad»). Las órdenes de compra
 * llegaban al taller y nadie registraba la entrada: el stock se quedaba en cero con el material en el anaquel.
 *
 *   GET  /api/sistemas/v1/almacen/por-recibir        (origen «operacion», alcance «almacen.recibir», «almacen.tickets» o «almacen.solicitar»)
 *        200 { hoy, ordenes: [{ folio, proveedor, pedida, llegada, gemelas: [folio],
 *                               articulos: [{ detalleId, nombre, unidad, pedidas, recibidas, pendientes, sinEntrada }] }] }
 *        Solo lo que YA debió llegar: órdenes enviadas o parciales con la llegada estimada vencida (o, sin fecha, con dos
 *        días de enviadas) y de los últimos 30 días. `sinEntrada`: el stock está en negativo (ya se usó sin registrarlo).
 *        Dos órdenes iguales del mismo proveedor (mismos artículos y cantidades, a menos de 10 días) son UNA llegada: sale la
 *        más vieja con la otra en `gemelas`; y si una ya se recibió, la otra no se pregunta (se metería dos veces al stock).
 *
 *   POST /api/sistemas/v1/almacen/ordenes/:folio/recibir     (mismos alcances, Idempotency-Key)
 *        Cuerpo: { articulos: [{ detalleId, cantidad }], quien, ref }   ref = la llamada; la misma ref no recibe dos veces.
 *        200 { ok: true, ya, folio, proveedor, estado, movimiento, recibidos: [{ detalleId, nombre, cantidad, unidad, pendientes }], gemelas }
 *        400 cantidades que no se pueden (cero, de más, renglón ajeno) · 404 sin esa orden · 409 la orden ya no se puede recibir.
 *
 * La recepción es la MISMA del botón «Recibir» (recibirMercancia): movimiento, stock, estado de la orden, solicitudes y el
 * aviso «Llegó material». Queda a nombre del usuario de Almacén, con la nota de que lo confirmó en la llamada.
 */
import { Op } from 'sequelize';

export const ALCANCE_RECIBIR = 'almacen.recibir';
const RE_FOLIO = /^OC-[\w-]{4,40}$/i;
const DIA = 24 * 60 * 60 * 1000;
export const DIAS_ATRAS = 30;
const DIAS_GEMELA = 10;
const DIAS_SIN_FECHA = 2;

const num = (x) => Math.round((parseFloat(x) || 0) * 100) / 100;
/** AAAA-MM-DD en México de un instante. */
const diaMx = (f) => new Date(f).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
/** La llegada estimada es un día sin hora: se guarda a medianoche UTC (se lee su día tal cual); con hora, el de México. */
export const diaLlegada = (f) => {
    if (!f) return null;
    const iso = new Date(f).toISOString();
    return iso.slice(11, 19) === '00:00:00' ? iso.slice(0, 10) : diaMx(f);
};
const huella = (o) => `${o.proveedor_id ?? o.proveedor?.nombre ?? ''}|${(o.detalles || []).map((d) => `${d.articulo_id}:${num(d.cantidad_solicitada)}`).sort().join(',')}`;
const creada = (o) => new Date(o.created_at ?? o.createdAt).getTime();
const gemelasDe = (o, todas) => todas.filter((x) => x.id !== o.id && huella(x) === huella(o) && Math.abs(creada(x) - creada(o)) <= DIAS_GEMELA * DIA);
const abierta = (o) => ['enviada', 'parcial'].includes(o.estado);
const algoRecibido = (o) => (o.detalles || []).some((d) => num(d.cantidad_recibida) > 0);

/** Las llegadas por las que se pregunta. `ordenes`: abiertas y recibidas recientes, con proveedor y detalles. Pura. */
export function porRecibir(ordenes, ahora = new Date()) {
    const hoy = diaMx(ahora);
    return ordenes.filter((o) => {
        if (!abierta(o)) return false;
        if (ahora.getTime() - creada(o) > DIAS_ATRAS * DIA) return false;
        const llega = diaLlegada(o.fecha_llegada_estimada);
        if (llega ? llega > hoy : ahora.getTime() - new Date(o.fecha_envio ?? creada(o)).getTime() < DIAS_SIN_FECHA * DIA - 12 * 60 * 60 * 1000) return false;
        // Su gemela ya se recibió (o es más vieja y por ella se pregunta): esta no.
        return !gemelasDe(o, ordenes).some((g) => (algoRecibido(g) && !algoRecibido(o)) || (abierta(g) && algoRecibido(g) === algoRecibido(o) && (creada(g) - creada(o) || g.id - o.id) < 0));
    }).map((o) => ({
        folio: o.ticket_id,
        proveedor: o.proveedor?.nombre ?? null,
        pedida: diaMx(creada(o)),
        llegada: diaLlegada(o.fecha_llegada_estimada),
        gemelas: gemelasDe(o, ordenes).filter(abierta).map((g) => g.ticket_id),
        articulos: (o.detalles || []).map((d) => ({
            detalleId: d.id,
            nombre: d.articulo?.nombre ?? 'artículo',
            unidad: d.articulo?.unidad ?? null,
            pedidas: num(d.cantidad_solicitada),
            recibidas: num(d.cantidad_recibida),
            pendientes: num(num(d.cantidad_solicitada) - num(d.cantidad_recibida)),
            sinEntrada: num(d.articulo?.stock_actual) < 0
        })).filter((a) => a.pendientes > 0)
    })).filter((o) => o.articulos.length)
        .sort((a, b) => Number(b.articulos.some((x) => x.sinEntrada)) - Number(a.articulos.some((x) => x.sinEntrada)) || b.pedida.localeCompare(a.pedida));
}

async function ordenesRecientes(ahora) {
    const { OrdenCompra, Proveedor, DetalleOrdenCompra, Articulo } = await import('../../models/index.js');
    return OrdenCompra.findAll({
        where: { estado: ['enviada', 'parcial', 'recibida'], created_at: { [Op.gte]: new Date(ahora.getTime() - (DIAS_ATRAS + DIAS_GEMELA) * DIA) } },
        include: [
            { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false },
            { model: DetalleOrdenCompra, as: 'detalles', include: [{ model: Articulo, as: 'articulo', attributes: ['id', 'nombre', 'unidad', 'stock_actual'] }] }
        ],
        order: [['id', 'ASC']]
    });
}

export async function leerPorRecibir(op = {}) {
    const ahora = op.ahora ?? new Date();
    return { codigo: 200, cuerpo: { hoy: diaMx(ahora), ordenes: porRecibir(await (op.ordenes ?? ordenesRecientes)(ahora), ahora) } };
}

/** Revisa la petición. Pura. */
export function leerRecepcion(folio, b) {
    const f = String(folio ?? '').trim().toUpperCase();
    if (!RE_FOLIO.test(f)) return { error: 'El folio debe ser el de la orden de compra (OC-…).' };
    const quien = typeof b?.quien === 'string' ? b.quien.trim().slice(0, 120) : '';
    if (!quien) return { error: 'Falta «quien».' };
    const ref = typeof b?.ref === 'string' ? b.ref.trim() : '';
    if (!/^[\w-]{4,60}$/.test(ref)) return { error: 'Falta «ref» (la llamada que lo confirmó).' };
    if (!Array.isArray(b?.articulos) || !b.articulos.length || b.articulos.length > 60) return { error: 'Faltan los artículos con su cantidad.' };
    const articulos = [];
    const vistos = new Set();
    for (const a of b.articulos) {
        const detalleId = a?.detalleId;
        const cantidad = a?.cantidad;
        if (!Number.isInteger(detalleId) || vistos.has(detalleId)) return { error: 'Cada artículo lleva su «detalleId», una sola vez.' };
        if (typeof cantidad !== 'number' || !Number.isFinite(cantidad) || cantidad <= 0) return { error: 'La cantidad debe ser un número mayor a cero.' };
        vistos.add(detalleId);
        articulos.push({ detalleId, cantidad: num(cantidad) });
    }
    return { folio: f, quien, ref, articulos };
}

/** Corre recibirMercancia (la del botón) sin petición HTTP y devuelve { codigo, cuerpo }. */
async function recibirComoElBoton(ordenId, usuarioId, body) {
    const { recibirMercancia } = await import('../../controllers/ordenesCompra.controller.js');
    let codigo = 200;
    let cuerpo = null;
    const res = { status(c) { codigo = c; return res; }, json(c) { cuerpo = c; return res; } };
    await recibirMercancia({ params: { id: ordenId }, usuario: { id: usuarioId }, body }, res);
    return { codigo, cuerpo };
}

async function reales() {
    const { OrdenCompra, Proveedor, Movimiento, Usuario } = await import('../../models/index.js');
    return {
        orden: (folio) => OrdenCompra.findOne({ where: { ticket_id: folio }, include: [{ model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false }] }),
        previo: (ordenId, marca) => Movimiento.findOne({ where: { orden_compra_id: ordenId, tipo: 'entrada_orden_compra', observaciones: { [Op.like]: `%${marca}%` } } }),
        almacen: () => Usuario.findOne({ where: { rol: 'almacen', activo: true }, order: [['id', 'ASC']] }),
        recibir: recibirComoElBoton,
        gemelas: async (ordenId) => {
            const todas = await ordenesRecientes(new Date());
            const o = todas.find((x) => x.id === ordenId);
            return o ? gemelasDe(o, todas).filter((g) => abierta(g) && !algoRecibido(g)).map((g) => g.ticket_id) : [];
        }
    };
}

/** Registra la entrada de lo que se confirmó. `m` cambia las piezas en las pruebas. */
export async function recibirPorLlamada(folio, cuerpo, m) {
    const d = leerRecepcion(folio, cuerpo);
    if (d.error) return { codigo: 400, cuerpo: { error: d.error } };
    const p = m ?? await reales();
    const orden = await p.orden(d.folio);
    if (!orden) return { codigo: 404, cuerpo: { error: `No hay una orden de compra ${d.folio}.` } };
    const base = { ok: true, folio: d.folio, proveedor: orden.proveedor?.nombre ?? null };
    // La misma llamada, repetida (la respuesta se perdió): ya está recibido, no se suma otra vez.
    const marca = `[ref ${d.ref}]`;
    const previo = await p.previo(orden.id, marca);
    if (previo) return { codigo: 200, cuerpo: { ...base, ya: true, estado: orden.estado, movimiento: previo.ticket_id, recibidos: [], gemelas: [] } };
    if (!abierta(orden)) return { codigo: 409, cuerpo: { error: `La orden ${d.folio} está «${orden.estado}»: ya no se puede recibir.`, estado: orden.estado } };
    const usuario = await p.almacen();
    if (!usuario) return { codigo: 409, cuerpo: { error: 'No hay un usuario de Almacén activo a cuyo nombre registrar la entrada.' } };
    const r = await p.recibir(orden.id, usuario.id, {
        articulos: d.articulos.map((a) => ({ detalle_id: a.detalleId, cantidad_recibida: a.cantidad })),
        observaciones_generales: `Recepción de la orden ${d.folio}: ${d.quien} ${marca}`,
        origen: 'llamada'
    });
    if (r.codigo !== 200) {
        const motivo = [r.cuerpo?.message, ...(r.cuerpo?.errores || [])].filter(Boolean).join(' · ').slice(0, 400) || 'No se pudo recibir.';
        return { codigo: r.codigo, cuerpo: { error: motivo } };
    }
    const data = r.cuerpo.data;
    console.log(`[puerta] orden ${d.folio} recibida por llamada (${d.quien}): ${data.movimiento.ticket_id}`);
    const gemelas = await p.gemelas(orden.id).catch(() => []);
    return {
        codigo: 200,
        cuerpo: {
            ...base, ya: false, estado: data.estado_nuevo, movimiento: data.movimiento.ticket_id, gemelas,
            recibidos: data.articulos_recibidos.map((a) => ({ nombre: a.nombre, cantidad: a.cantidad_recibida, stock: a.stock_despues, pendientes: num(a.cantidad_solicitada - a.cantidad_total_recibida) }))
        }
    };
}
