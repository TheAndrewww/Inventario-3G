/**
 * 23-dic-2026 (el dueño) · El grupo de REQUISICIONES entra a Planta.
 *
 * «Pedidos que haga Charly al grupo de requisiciones van al grupo de compras, igual las llegadas aplica en sentido
 * contrario: si al grupo de requisiciones reportan que llega material X debe aparecerle en Recepciones a Charly.»
 *
 * Julia lee el mensaje (la IA saca artículos y cantidades) y usa estas rutas, detrás del token del puente de WhatsApp
 * (las mismas de /api/avisos-whatsapp). Nada aquí trae precios.
 *
 *   POST /api/avisos-whatsapp/almacen/candidatos     { textos: [string] }
 *        200 { data: [{ texto, candidatos: [{ id, nombre, unidad, sku, categoria, stock, minimo }] }] }
 *        Los artículos activos que más se parecen a cada renglón (máx. 6): Julia escoge con la IA, o ninguno.
 *
 *   POST /api/avisos-whatsapp/almacen/requisiciones  { telefono, quien, ref, mensaje, articulos: [{ articulo_id, cantidad, urgente? }] }
 *        200 { creadas: [{ folio, articulo_id, nombre, cantidad, unidad }], yaPedidas: [{ folio, articulo_id, nombre }], ya }
 *        Crea la requisición (SolicitudCompra) con el mismo controlador del panel, a nombre de quien escribió si su
 *        teléfono está en Planta (si no, del usuario de Almacén). Un artículo que ya tiene requisición pendiente no se
 *        repite. La misma `ref` (el mensaje) no crea dos veces. No avisa a Compras: Julia ya pasó el mensaje.
 *
 *   GET  /api/avisos-whatsapp/almacen/por-llegar
 *        200 { data: [{ folio, proveedor, llegada, creada, articulos: [{ detalleId, nombre, unidad, pedidas, pendientes }] }] }
 *        Órdenes autorizadas o recibidas en parte de los últimos 90 días, con lo que falta.
 *
 *   POST /api/avisos-whatsapp/almacen/ordenes/:folio/recibir   { articulos: [{ detalleId, cantidad }], quien, ref }
 *        La misma recepción que Carla registra por llamada (recepciones.js › recibirPorLlamada): movimiento, stock,
 *        estado de la orden y el aviso «Llegó material». La misma ref no recibe dos veces.
 *
 *   POST /api/avisos-whatsapp/almacen/ordenes/:folio/por-confirmar   { texto, quien, ref, sugeridas? }
 *        Avisaron que llegó pero no queda claro qué o cuánto: la orden sale marcada en Recepciones del panel de Charly
 *        («Avisaron por WhatsApp que llegó») hasta que se registre una llegada.
 */
import crypto from 'crypto';
import { Op } from 'sequelize';

const RE_REF = /^[\w-]{4,60}$/;
const RE_FOLIO = /^OC-[\w-]{4,40}$/i;
const DIA = 24 * 60 * 60 * 1000;
const MAX_TEXTOS = 20;
const num = (x) => Math.round((parseFloat(x) || 0) * 100) / 100;
const digitos10 = (s) => String(s ?? '').replace(/\D/g, '').slice(-10);
const texto = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

/** Minúsculas, sin acentos, sin signos (deja / y . de medidas como 3/16 o 1.5). Pura. */
export const normalizar = (s) =>
    String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9/.ñ]+/g, ' ').replace(/(^|\s)[./]+|[./]+(\s|$)/g, ' ').trim();
const palabras = (s) => normalizar(s).split(/\s+/).filter((p) => p.length > 1 || /\d/.test(p));
// Palabras que no distinguen un artículo de otro.
const VACIAS = new Set(['de', 'la', 'el', 'los', 'las', 'para', 'con', 'por', 'un', 'una', 'unos', 'del', 'al', 'y', 'en', 'pza', 'pzas', 'pieza', 'piezas', 'mts', 'metros', 'kg', 'lt', 'litros', 'rollo', 'rollos', 'caja', 'cajas']);

/** Qué tanto se parece un renglón al artículo (0 = nada). Pura. */
export function parecido(consulta, a) {
    const q = palabras(consulta).filter((p) => !VACIAS.has(p));
    if (!q.length) return 0;
    const codigo = normalizar(consulta).replace(/\s/g, '');
    if (codigo.length >= 3 && [a.sku, a.codigo_ean13].some((c) => c && normalizar(c).replace(/\s/g, '') === codigo)) return 100;
    const suyas = palabras(`${a.nombre} ${a.descripcion || ''} ${a.sku || ''}`);
    let puntos = 0;
    for (const p of q) {
        if (suyas.includes(p)) puntos += /\d/.test(p) ? 3 : 2;
        else if (p.length >= 4 && suyas.some((s) => s.startsWith(p.slice(0, 4)))) puntos += 1;
    }
    return puntos / (q.length * 2);
}

/** Los mejores `max` del catálogo para un renglón. Pura. */
export function candidatosDe(consulta, articulos, max = 6) {
    return articulos
        .map((a) => ({ a, p: parecido(consulta, a) }))
        .filter((x) => x.p >= 0.3)
        .sort((x, y) => y.p - x.p || x.a.nombre.localeCompare(y.a.nombre, 'es'))
        .slice(0, max)
        .map(({ a }) => ({
            id: a.id, nombre: a.nombre, unidad: a.unidad, sku: a.sku || null, categoria: a.categoria?.nombre || null,
            stock: num(a.stock_actual), minimo: num(a.stock_minimo)
        }));
}

/** Revisa el pedido de requisiciones. Pura. */
export function leerRequisiciones(b) {
    const ref = texto(b?.ref, 60);
    if (!RE_REF.test(ref)) return { error: 'Falta «ref» (el mensaje de WhatsApp).' };
    const quien = texto(b?.quien, 80) || 'Almacén';
    if (!Array.isArray(b?.articulos) || !b.articulos.length || b.articulos.length > MAX_TEXTOS) return { error: 'Faltan los artículos con su cantidad.' };
    const articulos = [];
    const vistos = new Set();
    for (const a of b.articulos) {
        const id = a?.articulo_id;
        const cantidad = a?.cantidad;
        if (!Number.isInteger(id) || id <= 0 || vistos.has(id)) return { error: 'Cada artículo lleva su «articulo_id», una sola vez.' };
        if (typeof cantidad !== 'number' || !Number.isFinite(cantidad) || cantidad <= 0 || cantidad > 1e6) return { error: 'La cantidad debe ser un número mayor a cero.' };
        vistos.add(id);
        articulos.push({ articulo_id: id, cantidad: num(cantidad) || cantidad, urgente: a?.urgente === true });
    }
    return { ref, quien, telefono: digitos10(b?.telefono), mensaje: texto(b?.mensaje, 300), para: texto(b?.para, 160), articulos };
}

/** Corre un controlador de Planta sin petición HTTP. */
async function comoElPanel(controlador, body, usuario) {
    let codigo = 200;
    let cuerpo = null;
    const res = { status(c) { codigo = c; return res; }, json(c) { cuerpo = c; return res; } };
    await controlador({ params: {}, query: {}, body, usuario }, res);
    return { codigo, cuerpo };
}

const ROLES_PIDEN = ['compras', 'almacen', 'administrador', 'diseñador'];

async function reales() {
    const { Articulo, SolicitudCompra, Usuario, OrdenCompra } = await import('../models/index.js');
    const { crearSolicitudCompraManual } = await import('../controllers/ordenesCompra.controller.js');
    const OrdenSeguimiento = (await import('../models/OrdenSeguimiento.js')).default;
    return {
        catalogo: () => Articulo.findAll({
            where: { activo: true },
            attributes: ['id', 'nombre', 'descripcion', 'sku', 'codigo_ean13', 'unidad', 'stock_actual', 'stock_minimo'],
            include: [{ association: 'categoria', attributes: ['nombre'], required: false }]
        }),
        articulos: (ids) => Articulo.findAll({ where: { id: ids, activo: true }, attributes: ['id', 'nombre', 'unidad'] }),
        previas: (ref) => SolicitudCompra.findAll({ where: { motivo: { [Op.like]: `%[wa ${ref}]%` } }, attributes: ['id', 'ticket_id', 'articulo_id'] }),
        pendientes: (ids) => SolicitudCompra.findAll({ where: { articulo_id: ids, estado: 'pendiente' }, attributes: ['ticket_id', 'articulo_id'] }),
        usuarios: () => Usuario.findAll({ where: { activo: true }, attributes: ['id', 'nombre', 'rol', 'telefono'], order: [['id', 'ASC']] }),
        crear: (body, usuario) => comoElPanel(crearSolicitudCompraManual, body, usuario),
        abiertas: (desde) => OrdenCompra.findAll({
            where: { estado: ['enviada', 'parcial'], created_at: { [Op.gte]: desde } },
            attributes: ['id', 'ticket_id', 'fecha_llegada_estimada', 'created_at'],
            include: [
                { association: 'proveedor', attributes: ['nombre'], required: false },
                { association: 'detalles', attributes: ['id', 'cantidad_solicitada', 'cantidad_recibida'], include: [{ association: 'articulo', attributes: ['nombre', 'unidad'] }] }
            ],
            order: [['id', 'DESC']],
            limit: 60
        }),
        orden: (folio) => OrdenCompra.findOne({ where: { ticket_id: folio }, attributes: ['id', 'ticket_id', 'estado'] }),
        anotar: async (fila) => {
            const previa = await OrdenSeguimiento.findOne({ where: { huella: fila.huella }, attributes: ['id'] });
            return previa ? { ya: true } : (await OrdenSeguimiento.create(fila), { ya: false });
        }
    };
}

let cache = { t: 0, articulos: null };
const CACHE_MS = 60 * 1000;

export async function leerCandidatos(b, m) {
    const textos = Array.isArray(b?.textos) ? b.textos.map((x) => texto(x, 160)).filter(Boolean) : [];
    if (!textos.length || textos.length > MAX_TEXTOS) return { codigo: 400, cuerpo: { error: 'Faltan los renglones a buscar (máx. 20).' } };
    const p = m ?? await reales();
    let articulos = !m && Date.now() - cache.t < CACHE_MS ? cache.articulos : null;
    if (!articulos) {
        articulos = await p.catalogo();
        if (!m) cache = { t: Date.now(), articulos };
    }
    return { codigo: 200, cuerpo: { data: textos.map((t) => ({ texto: t, candidatos: candidatosDe(t, articulos) })) } };
}

export async function crearRequisiciones(b, m) {
    const d = leerRequisiciones(b);
    if (d.error) return { codigo: 400, cuerpo: { error: d.error } };
    const p = m ?? await reales();
    const previas = await p.previas(d.ref);
    if (previas.length) return { codigo: 200, cuerpo: { ya: true, creadas: previas.map((s) => ({ folio: s.ticket_id, articulo_id: s.articulo_id })), yaPedidas: [] } };

    const ids = d.articulos.map((a) => a.articulo_id);
    const existen = new Map((await p.articulos(ids)).map((a) => [a.id, a]));
    const faltan = ids.filter((id) => !existen.has(id));
    if (faltan.length) return { codigo: 404, cuerpo: { error: `No existen o están dados de baja: ${faltan.join(', ')}.` } };

    const usuarios = await p.usuarios();
    const conPermiso = usuarios.filter((u) => ROLES_PIDEN.includes(u.rol));
    const usuario = (d.telefono && conPermiso.find((u) => digitos10(u.telefono) === d.telefono))
        || conPermiso.find((u) => u.rol === 'almacen');
    if (!usuario) return { codigo: 409, cuerpo: { error: 'No hay un usuario de Almacén activo a cuyo nombre registrar la requisición.' } };

    const yaPendiente = new Map((await p.pendientes(ids)).map((s) => [s.articulo_id, s.ticket_id]));
    const creadas = [];
    const yaPedidas = [];
    for (const a of d.articulos) {
        const art = existen.get(a.articulo_id);
        if (yaPendiente.has(a.articulo_id)) { yaPedidas.push({ folio: yaPendiente.get(a.articulo_id), articulo_id: a.articulo_id, nombre: art.nombre }); continue; }
        const motivo = `${d.para || `Pedido de ${d.quien} en el grupo de Requisiciones`}${d.mensaje ? ` · «${d.mensaje}»` : ''}`.slice(0, 440) + ` [wa ${d.ref}]`;
        const r = await p.crear({ articulo_id: a.articulo_id, cantidad_solicitada: a.cantidad, prioridad: a.urgente ? 'urgente' : 'media', motivo }, { id: usuario.id, rol: usuario.rol, nombre: usuario.nombre });
        if (r.codigo !== 201 && r.codigo !== 200) return { codigo: r.codigo >= 400 ? r.codigo : 500, cuerpo: { error: r.cuerpo?.message || 'No se pudo crear la requisición.', creadas } };
        creadas.push({ folio: r.cuerpo?.data?.ticket_id || null, articulo_id: a.articulo_id, nombre: art.nombre, cantidad: a.cantidad, unidad: art.unidad });
    }
    if (creadas.length) console.log(`[requisiciones] ${d.quien} por WhatsApp: ${creadas.map((c) => c.folio).join(', ')}`);
    return { codigo: 200, cuerpo: { ya: false, creadas, yaPedidas } };
}

export async function leerPorLlegar(m, ahora = new Date()) {
    const p = m ?? await reales();
    const ordenes = await p.abiertas(new Date(ahora.getTime() - 90 * DIA));
    const data = ordenes.map((o) => ({
        folio: o.ticket_id,
        proveedor: o.proveedor?.nombre || null,
        llegada: o.fecha_llegada_estimada ? new Date(o.fecha_llegada_estimada).toISOString().slice(0, 10) : null,
        creada: o.created_at ? new Date(o.created_at).toISOString().slice(0, 10) : null,
        articulos: (o.detalles || []).map((d) => ({
            detalleId: d.id,
            nombre: d.articulo?.nombre || 'artículo',
            unidad: d.articulo?.unidad || null,
            pedidas: num(d.cantidad_solicitada),
            pendientes: num(num(d.cantidad_solicitada) - num(d.cantidad_recibida))
        })).filter((a) => a.pendientes > 0)
    })).filter((o) => o.articulos.length);
    return { codigo: 200, cuerpo: { data } };
}

export async function marcarPorConfirmar(folio, b, m, ahora = new Date()) {
    const f = String(folio ?? '').trim().toUpperCase();
    if (!RE_FOLIO.test(f)) return { codigo: 400, cuerpo: { error: 'El folio debe ser el de la orden de compra (OC-…).' } };
    const ref = texto(b?.ref, 60);
    if (!RE_REF.test(ref)) return { codigo: 400, cuerpo: { error: 'Falta «ref» (el mensaje de WhatsApp).' } };
    const nota = texto(b?.texto, 500);
    if (!nota) return { codigo: 400, cuerpo: { error: 'Falta el texto del aviso.' } };
    const sugeridas = (Array.isArray(b?.sugeridas) ? b.sugeridas : []).slice(0, 60)
        .filter((s) => Number.isInteger(s?.detalleId) && typeof s?.cantidad === 'number' && s.cantidad > 0)
        .map((s) => ({ detalleId: s.detalleId, cantidad: num(s.cantidad) }));
    const p = m ?? await reales();
    const orden = await p.orden(f);
    if (!orden) return { codigo: 404, cuerpo: { error: `No hay una orden de compra ${f}.` } };
    if (!['enviada', 'parcial'].includes(orden.estado)) return { codigo: 409, cuerpo: { error: `La orden ${f} está «${orden.estado}»: ya no espera llegada.` } };
    const huella = crypto.createHash('sha256').update(`wa-llegada|${ref}`).digest('hex');
    const r = await p.anotar({
        orden_id: orden.id, folio: orden.ticket_id, origen: 'whatsapp', tipo: 'aviso_llegada', estado: 'por_confirmar',
        fecha: ahora, fecha_estimada: null, nota, datos: { quien: texto(b?.quien, 80) || 'Almacén', sugeridas }, huella
    });
    return { codigo: 200, cuerpo: { ok: true, ya: r.ya, folio: orden.ticket_id } };
}

/** Monta las rutas en el router del puente (ya protegido con su token). */
export function montarAlmacenWhatsapp(router) {
    const responder = (fn) => async (req, res) => {
        try {
            const { codigo, cuerpo } = await fn(req);
            res.status(codigo).json(cuerpo);
        } catch (e) {
            console.error('[almacen-whatsapp]', e.message);
            res.status(500).json({ error: 'No se pudo completar.' });
        }
    };
    router.post('/almacen/candidatos', responder((req) => leerCandidatos(req.body)));
    router.post('/almacen/requisiciones', responder((req) => crearRequisiciones(req.body)));
    router.get('/almacen/por-llegar', responder(() => leerPorLlegar()));
    router.post('/almacen/ordenes/:folio/recibir', responder(async (req) => {
        const { recibirPorLlamada } = await import('./sistemas/recepciones.js');
        const quien = texto(req.body?.quien, 80) || 'Almacén';
        return recibirPorLlamada(req.params.folio, { ...req.body, quien: `${quien} (avisó en el grupo de Requisiciones)` });
    }));
    router.post('/almacen/ordenes/:folio/por-confirmar', responder((req) => marcarPorConfirmar(req.params.folio, req.body)));
}
