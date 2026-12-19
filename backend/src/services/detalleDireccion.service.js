/**
 * Qué hay detrás de un pendiente de Dirección (19-dic-2026, el dueño: «al dar clic abre el detalle, ejemplo del tornillo
 * de qué se pidió»). Solo lectura: artículos con foto, cantidad, precio, existencia, quién lo pidió y para qué.
 */
import { Op } from 'sequelize';
import { Articulo, Categoria, DetalleOrdenCompra, OrdenCompra, Proveedor, SolicitudCambio, SolicitudCompra, Ubicacion, Usuario } from '../models/index.js';
import { miniaturasArticulos } from './miniaturas.service.js';
import { nombreDestinoSalida } from '../utils/salidaSinTicket.js';

const num = (v) => (Number.parseFloat(v) || 0).toLocaleString('es-MX', { maximumFractionDigits: 3 });
const pesos = (v) => `$${(Number.parseFloat(v) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dia = (v) => (v ? new Date(/^\d{4}-\d\d-\d\d$/.test(v) ? `${v}T12:00:00-06:00` : v).toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'long', year: 'numeric' }) : '');
const existencia = (a) => (a ? `Hay ${num(a.stock_actual)}${Number(a.stock_minimo) > 0 ? ` · mínimo ${num(a.stock_minimo)}` : ''}` : '');
const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const notas = (pares) => pares.filter(([, v]) => limpio(v)).map(([k, v]) => [k, limpio(v).slice(0, 500)]);

/** El motivo en palabras normales: lo que arma solo el sistema (barrido y stock mínimo) se resume con las obras. Pura. */
export function motivoClaro(t) {
    const m = limpio(t);
    const automatico = /^\[Barrido\]|^Stock bajo mínimo/i.test(m);
    if (!automatico) return { automatico, texto: m };
    const obras = [...new Set([...m.matchAll(/(?:después de pedido|\] Pedido) (.+?)(?=\. Stock actual| redujo el stock)/g)].map((x) => x[1].trim()))];
    return { automatico, texto: obras.length ? `Para reponer lo que se usó en: ${obras.slice(0, 4).join(' · ')}${obras.length > 4 ? ` y ${obras.length - 4} más` : ''}` : 'Para reponer: se está acabando' };
}

/** La orden de compra: sus artículos y de qué solicitud salió cada uno. Pura. */
export function armarOrden(o, solicitudes, fotos = {}) {
    const partidas = o.detalles.map((d) => {
        const suyas = solicitudes.filter((s) => s.articulo_id === d.articulo_id);
        const claros = suyas.map((s) => ({ ...motivoClaro(s.motivo), s }));
        const quienes = [...new Set(claros.filter((c) => !c.automatico).map((c) => c.s).map((s) => limpio(s.solicitante?.nombre)).filter(Boolean))].join(', ');
        const motivos = [...new Set(claros.map((c) => c.texto).filter(Boolean))].join(' · ');
        return {
            nombre: d.articulo?.nombre || 'Artículo', foto: fotos[d.articulo_id] || null,
            cantidad: `${num(d.cantidad_solicitada)} ${d.articulo?.unidad || ''}`.trim(),
            precio: Number(d.costo_unitario) > 0 ? `${pesos(d.costo_unitario)} c/u` : 'Sin precio capturado',
            importe: Number(d.subtotal) > 0 ? pesos(d.subtotal) : '',
            info: [existencia(d.articulo), quienes ? `lo pidió ${quienes}` : claros.length > 0 && 'lo pidió el sistema', suyas.some((s) => s.prioridad === 'urgente') && 'urgente'].filter(Boolean).join(' · '),
            motivo: motivos.slice(0, 400), nota: limpio(d.observaciones).replace(/^Desde solicitud\(es\):[\sA-Z0-9,-]*/, '').slice(0, 300)
        };
    });
    return {
        partidas, total: Number(o.total_estimado) > 0 ? pesos(o.total_estimado) : 'Sin precio capturado',
        notas: notas([['Orden', o.ticket_id], ['Proveedor', o.proveedor?.nombre || 'Sin proveedor'], ['La preparó', o.creador?.nombre],
            ['Fecha', dia(o.created_at)], ['Llegada estimada', dia(o.fecha_llegada_estimada)], ['Observaciones', o.observaciones]])
    };
}

const QUE = { cambio_ubicacion: 'Cambio de ubicación', entrada_stock: 'Entrada de material', salida_stock: 'Salida de material', crear_articulo: 'Artículo nuevo',
    desactivar_articulo: 'Desactivar un artículo', reactivar_articulo: 'Reactivar un artículo', cambio_codigo: 'Cambio de código' };

/** Un cambio de almacén: qué dice hoy y cómo quedaría. `nombres`: artículos, categorías y ubicaciones por id. Pura. */
export function armarCambio(c, { articulos = {}, ubicaciones = {}, categorias = {} } = {}, fotos = {}) {
    const p = c.payload || {}, a = c.articulo;
    const lista = Array.isArray(p.articulos) ? p.articulos.map((x) => ({ a: articulos[x.articulo_id], id: x.articulo_id, cantidad: x.cantidad })) : null;
    const cantidad = Number(p.cantidad) || 0;
    const unaPartida = { nombre: a?.nombre || p.nombre || 'Artículo', foto: fotos[c.articulo_id] || null,
        cantidad: cantidad ? `${num(cantidad)} ${a?.unidad || ''}`.trim() : '', precio: '', importe: '', info: existencia(a), motivo: '', nota: '' };
    const queda = a && cantidad ? Number(a.stock_actual) + (c.tipo === 'entrada_stock' ? cantidad : -cantidad) : null;
    return {
        partidas: lista
            ? lista.map((x) => ({ nombre: x.a?.nombre || `Artículo ${x.id}`, foto: fotos[x.id] || null, cantidad: `${num(x.cantidad)} ${x.a?.unidad || ''}`.trim(), precio: '', importe: '', info: existencia(x.a), motivo: '', nota: '' }))
            : [unaPartida],
        total: null,
        notas: notas([['Qué es', QUE[c.tipo]], ['Lo pidió', c.solicitante?.nombre], ['Fecha', dia(c.created_at)],
            ['Destino', p.destino_tipo ? c.snapshot?.destino || nombreDestinoSalida(p) : ''],
            ['Quedarían', queda === null ? '' : num(queda)],
            ...(c.tipo === 'cambio_ubicacion' ? [['Está en', ubicaciones[a?.ubicacion_id] || 'Sin ubicación'], ['Pasaría a', ubicaciones[p.ubicacion_id] || 'Sin ubicación']] : []),
            ...(c.tipo === 'cambio_codigo' ? [['Código de hoy', a?.codigo_ean13], ['Código nuevo', p.codigo_ean13]] : []),
            ...(c.tipo === 'crear_articulo' ? [['Categoría', categorias[p.categoria_id]], ['Ubicación', ubicaciones[p.ubicacion_id]], ['Existencia inicial', p.stock_actual && num(p.stock_actual)],
                ['Mínimo', p.stock_minimo && num(p.stock_minimo)], ['Costo', Number(p.costo_unitario) > 0 ? pesos(p.costo_unitario) : ''], ['Descripción', p.descripcion]] : []),
            ['Motivo', p.motivo], ['Observaciones', p.observaciones]])
    };
}

const porId = (xs, campo = null) => Object.fromEntries(xs.map((x) => [x.id, campo ? x[campo] : x]));
const fotosDe = async (ids) => (await miniaturasArticulos(ids.filter(Boolean)).catch(() => ({ miniaturas: {} }))).miniaturas;
const CAMPOS = ['id', 'nombre', 'unidad', 'stock_actual', 'stock_minimo', 'ubicacion_id', 'codigo_ean13'];

export async function detalleParaDireccion(id) {
    const orden = /^planta-oc-(.+)$/.exec(id);
    if (orden) {
        const o = await OrdenCompra.findOne({
            where: { estado: 'pendiente_aprobacion', ticket_id: { [Op.iLike]: `oc-${orden[1].replace(/[\\%_]/g, '\\$&')}` } },
            include: [
                { model: Proveedor, as: 'proveedor', attributes: ['nombre'], required: false },
                { model: Usuario, as: 'creador', attributes: ['nombre'], required: false },
                { model: DetalleOrdenCompra, as: 'detalles', include: [{ model: Articulo, as: 'articulo', attributes: CAMPOS }] }
            ]
        });
        if (!o) return null;
        const [solicitudes, fotos] = await Promise.all([
            SolicitudCompra.findAll({ where: { orden_compra_id: o.id }, attributes: ['articulo_id', 'motivo', 'prioridad'], include: [{ model: Usuario, as: 'solicitante', attributes: ['nombre'], required: false }] }),
            fotosDe(o.detalles.map((d) => d.articulo_id))
        ]);
        return armarOrden(o, solicitudes, fotos);
    }
    const c = await SolicitudCambio.findOne({
        where: { id: Number(/^planta-cambio-(\d+)$/.exec(id)?.[1]) || 0, estado: 'pendiente' },
        include: [{ model: Articulo, as: 'articulo', attributes: CAMPOS, required: false }, { model: Usuario, as: 'solicitante', attributes: ['nombre'], required: false }]
    });
    if (!c) return null;
    const p = c.payload || {};
    const ids = Array.isArray(p.articulos) ? p.articulos.map((x) => Number(x.articulo_id)).filter(Boolean) : [];
    const lugares = [p.ubicacion_id, c.articulo?.ubicacion_id].map(Number).filter(Boolean);
    const [articulos, ubicaciones, categorias, fotos] = await Promise.all([
        ids.length ? Articulo.findAll({ where: { id: { [Op.in]: ids } }, attributes: CAMPOS }) : [],
        lugares.length ? Ubicacion.findAll({ where: { id: { [Op.in]: lugares } } }) : [],
        Number(p.categoria_id) ? Categoria.findAll({ where: { id: Number(p.categoria_id) }, attributes: ['id', 'nombre'] }) : [],
        fotosDe([...ids, c.articulo_id])
    ]);
    return armarCambio(c, { articulos: porId(articulos), ubicaciones: Object.fromEntries(ubicaciones.map((u) => [u.id, u.codigo || u.almacen || `Ubicación ${u.id}`])), categorias: porId(categorias, 'nombre') }, fotos);
}
