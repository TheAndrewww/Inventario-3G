// 23-dic-2026 · Consultas del Conector. Cada respuesta se arma solo con las columnas que puede leer.
import express from 'express';
import { Op, literal } from 'sequelize';
import { Articulo, Movimiento, OrdenCompra, ProduccionProyecto } from '../../models/index.js';
import { isoMexico } from '../../utils/revisarConfig.js';
import { fechaValida } from '../../utils/aniosTaller.js';
import { hoyMexico, sumarDias } from '../../services/fechaInstalacion.service.js';
import {
    MAX_LISTA, ETAPAS_CERRADAS, ETAPAS_EN_CURSO, SIN_CANCELADOS, sinDatos, leerProyectosDeOrdenes,
    leerTicketsAbiertos, leerObrasAbiertas, indiceDeObras, duenoDelTicket
} from './produccion.js';

const DINERO = 'conector.dinero';
const conImportes = (req) => req.puerta?.alcances.includes(DINERO);
const fecha = (v) => v ? isoMexico(new Date(v)) : null;
const numero = (v) => v == null ? null : Number(v);

// 23-dic-2026 · Incluir también los errores de autenticación sin cambiar el candado de las demás puertas.
export function prepararConector(req, res, next) {
    req.rutaConector = req.baseUrl;
    const enviar = res.json.bind(res);
    res.json = (datos) => enviar({
        sistema: 'planta', generado: isoMexico(), ...datos,
        ...(conImportes(req) ? {} : { sinImportes: true })
    });
    const origen = req.get('X-3G-Origen')?.trim().toLowerCase();
    if (origen && origen !== 'conector') return res.status(403).json({ error: 'Solo el Conector puede consultar esta puerta.' });
    next();
}

// 23-dic-2026 · Tapar cuentas antes del filtro de teléfonos para que se conserven solo las cuatro últimas cifras.
function texto(valor, limite = 400) {
    if (valor == null) return null;
    const limpio = String(valor)
        .replace(/(?:https?:\/\/|www\.|\/(?:firma|rese[ñn]a)\/)\S+/gi, '•••')
        .replace(/\b(?:contrase[ñn]a|password|clave|llave|token|bearer|curp|rfc|nss|n[oó]mina|sueldo|salario|whatsapp|domicilio|direcci[oó]n|tel[eé]fono|celular)\b[^;\n]*/gi, '•••')
        .replace(/\b[A-ZÑ&]{4}\d{6}[A-Z\d]{3}(?:[A-Z\d]{5})?\b/gi, '•••')
        .replace(/\d(?:[ \t-]*\d){15,}/g, (v) => '•••• ' + v.replace(/\D/g, '').slice(-4))
        .replace(/\b(?:cuenta|clabe|tarjeta)\s*(?:bancaria\s*)?[:#-]?\s*\d[\d -]*/gi, '•••')
        .replace(/\b(?:precio|total|importe|costo|abono|anticipo|saldo|pago|monto|pagar|iva)\b[^\d\n;]{0,20}\d[\d.,]*/gi, '•••');
    return sinDatos(limpio, limite);
}

// 23-dic-2026 · Los folios de compras, pedidos, movimientos y conteos no son teléfonos.
const folio = (v) => /^(?:(?:OC|MOV|PED|CC|CC-FIX)-)?\d{6}-\d{4}-\d{1,10}$/.test(v) ? v : texto(v);
const codigo = (v) => /^\d{12,14}$/.test(v) ? v : texto(v);

// 23-dic-2026 · Los identificadores ajenos y los inexistentes reciben exactamente el mismo error.
class ErrorConsulta extends Error {
    constructor(estado, mensaje) {
        super(mensaje);
        this.estado = estado;
    }
}
function exigir(condicion, mensaje) {
    if (!condicion) throw new ErrorConsulta(400, mensaje);
}
function permitido(fila) {
    if (!fila) throw new ErrorConsulta(404, 'No se encontró el registro solicitado.');
    return fila;
}
const esId = (v) => /^[1-9]\d{0,9}$/.test(v) && Number(v) <= 2147483647;

// 23-dic-2026 · Rechazar campos ajenos, repetidos y conversiones implícitas antes de consultar.
function campos(datos, permitidos) {
    exigir(datos && typeof datos === 'object' && !Array.isArray(datos)
        && Object.keys(datos).every((k) => permitidos.includes(k)), 'Revisa los campos de la consulta.');
}
function validarTexto(v) {
    exigir(typeof v === 'string' && v.length <= 100 && !/[\u0000-\u001f]/.test(v), 'Usa texto de hasta 100 caracteres.');
    return v.trim();
}
function paginaValida(pagina = 1) {
    exigir(Number.isInteger(pagina) && pagina >= 1 && pagina <= 1000000, 'La página debe ser un entero entre 1 y 1000000.');
    return pagina;
}
function busqueda(req, extras) {
    campos(req.query, []);
    exigir(req.is('application/json'), 'Envía la búsqueda como JSON.');
    const b = req.body;
    campos(b, ['q', 'pagina', ...extras]);
    return { ...b, q: validarTexto(b.q === undefined ? '' : b.q), pagina: paginaValida(b.pagina) };
}
const corte = (pagina) => ({ limit: MAX_LISTA, offset: MAX_LISTA * (pagina - 1) });
const conteo = (total, pagina) => ({ total, pagina, paginas: Math.ceil(total / MAX_LISTA) });

// 23-dic-2026 · Incluir el último día completo en México y contar días de calendario, incluso en el histórico.
function periodo({ desde, hasta }, movimientos = false) {
    for (const dia of [desde, hasta]) {
        if (dia !== undefined) exigir(typeof dia === 'string' && fechaValida(dia) === dia, 'Usa fechas válidas en formato AAAA-MM-DD.');
    }
    if (movimientos) {
        hasta ??= hoyMexico();
        desde ??= sumarDias(hasta, -29);
        exigir((Date.parse(hasta) - Date.parse(desde)) / 86400000 < 92, 'Consulta hasta 92 días por vez.');
    }
    exigir(!desde || !hasta || desde <= hasta, 'La fecha inicial debe ser anterior o igual a la final.');
    // 23-dic-2026 · Consultar el desfase de cada medianoche para las compras de años con horario de verano.
    const medianoche = (dia, dias = 0) => {
        const referencia = new Date(dia + 'T06:00:00Z');
        referencia.setUTCDate(referencia.getUTCDate() + dias);
        return new Date(referencia.toISOString().split('T')[0] + 'T00:00:00' + isoMexico(referencia).slice(-6));
    };
    return {
        ...(desde ? { [Op.gte]: medianoche(desde) } : {}),
        ...(hasta ? { [Op.lt]: medianoche(hasta, 1) } : {})
    };
}

// 23-dic-2026 · Aplicar los mínimos y la búsqueda de Oficina con la ubicación y la categoría de Almacén.
async function inventario(req) {
    const { q, pagina, stockBajo } = busqueda(req, ['stockBajo']);
    exigir(stockBajo === undefined || typeof stockBajo === 'boolean', 'stockBajo debe ser verdadero o falso.');
    const { inventarioOficina } = await import('../../oficina.js');
    const dinero = conImportes(req);
    const { articulos, total } = await inventarioOficina({ q, pagina, bajo: stockBajo }, Articulo, {
        limite: MAX_LISTA, buscarCodigo: true,
        seleccion: {
            attributes: ['id', 'nombre', 'codigo_ean13', 'unidad', 'stock_actual', 'stock_minimo', 'activo',
                ...(dinero ? ['costo_unitario'] : [])],
            include: [{ association: 'categoria', attributes: ['nombre'] }, { association: 'ubicacion', attributes: ['codigo'] }],
            nest: true
        }
    });
    return {
        articulos: articulos.map((a) => ({
            id: a.id, nombre: texto(a.nombre), codigo: codigo(a.codigo_ean13), categoria: texto(a.categoria?.nombre),
            unidad: texto(a.unidad), existencia: numero(a.stock_actual), minimo: numero(a.stock_minimo),
            ubicacion: texto(a.ubicacion?.codigo), activo: a.activo,
            ...(dinero ? { costo: numero(a.costo_unitario) } : {})
        })),
        ...conteo(total, pagina)
    };
}

// 23-dic-2026 · Buscar antes de paginar. Las subconsultas no multiplican las órdenes ni recortan sus renglones.
const ordenPorArticulo = literal(`(SELECT d.orden_compra_id FROM detalle_ordenes_compra d
    JOIN articulos a ON a.id = d.articulo_id WHERE a.nombre ILIKE $busqueda OR a.sku ILIKE $busqueda OR a.codigo_ean13 ILIKE $busqueda)`);
const ordenPorProyecto = literal(`(SELECT s.orden_compra_id FROM solicitudes_compra s
    JOIN movimientos m ON m.id = s.pedido_origen_id WHERE m.proyecto ILIKE $busqueda)`);
const seleccionOrden = (dinero, ficha = false) => ({
    attributes: ['id', 'ticket_id', 'estado', 'created_at', ...(ficha ? ['observaciones'] : []), ...(dinero ? ['total_estimado'] : [])],
    include: [{ association: 'proveedor', attributes: ['nombre'] }]
});
const cabecera = (o, proyectos, dinero) => ({
    id: o.id, folio: folio(o.ticket_id), proveedor: texto(o.proveedor?.nombre), estado: o.estado, fecha: fecha(o.created_at),
    proyecto: [...(proyectos.get(o.id) || [])].join(' · ') || null,
    ...(dinero ? { total: numero(o.total_estimado) } : {})
});

// 23-dic-2026 · Leer todas las fechas sin ejecutar la limpieza de órdenes del controlador de pantalla.
async function compras(req) {
    const b = busqueda(req, ['estado', 'desde', 'hasta']);
    const where = {};
    if (b.estado !== undefined) {
        exigir(OrdenCompra.rawAttributes.estado.values.includes(b.estado), 'El estado de la orden no es válido.');
        where.estado = b.estado;
    }
    if (b.desde !== undefined || b.hasta !== undefined) where.created_at = periodo(b);
    const { patronBusqueda, detallesDeCompras } = await import('../../oficina.js');
    const dinero = conImportes(req);
    // 23-dic-2026 · Pasar la búsqueda por separado incluso si contiene signos de moneda.
    const patron = literal('$busqueda');
    if (b.q) where[Op.or] = [
        { ticket_id: { [Op.iLike]: patron } }, { '$proveedor.nombre$': { [Op.iLike]: patron } },
        { id: { [Op.in]: ordenPorProyecto } }, { id: { [Op.in]: ordenPorArticulo } }
    ];
    const { rows, count } = await OrdenCompra.findAndCountAll({
        where, ...(b.q ? { bind: { busqueda: patronBusqueda(b.q) } } : {}), ...seleccionOrden(dinero),
        order: [['created_at', 'DESC'], ['id', 'DESC']], ...corte(b.pagina)
    });
    const [proyectos, detalles] = await Promise.all([
        leerProyectosDeOrdenes(rows, texto), rows.length ? detallesDeCompras(rows.map((o) => o.id)) : []
    ]);
    const piezas = new Map();
    for (const d of detalles) {
        const id = d.orden_compra_id;
        piezas.set(id, (piezas.get(id) || 0) + Math.round(Number(d.cantidad_solicitada) * 100));
    }
    return {
        ordenes: rows.map((o) => ({ ...cabecera(o, proyectos, dinero), piezas: (piezas.get(o.id) || 0) / 100 })),
        ...conteo(count, b.pagina)
    };
}

// 23-dic-2026 · Resolver el folio o id en la base sin aceptar filtros de la dirección.
function buscarOrden(req) {
    campos(req.query, []);
    const { id } = req.params;
    if (esId(id)) return { id: Number(id) };
    exigir(/^OC-[\w-]{1,47}$/i.test(id), 'Usa el id o el folio de la orden.');
    return { ticket_id: id.toUpperCase() };
}

// 23-dic-2026 · Recepciones y movimientos muestran solo las cantidades y el artículo, sin quién los registró.
const renglones = {
    association: 'detalles', attributes: ['cantidad'],
    include: [{ association: 'articulo', attributes: ['nombre', 'unidad'] }]
};
const articulo = (d, cantidad) => ({
    nombre: texto(d.articulo?.nombre), cantidad: numero(cantidad), unidad: texto(d.articulo?.unidad)
});

// 23-dic-2026 · El permiso de dinero se aplica a la cabecera y a cada renglón, desde la consulta.
async function fichaCompra(req) {
    const dinero = conImportes(req);
    const o = permitido(await OrdenCompra.findOne({ where: buscarOrden(req), ...seleccionOrden(dinero, true) }));
    const { detallesDeCompras } = await import('../../oficina.js');
    const { recepcionesDeOrden } = await import('../../controllers/ordenesCompra.controller.js');
    const { ESTADOS_PDF_ORDEN } = await import('../../archivoOrdenOficina.js');
    const [proyectos, detalles, entradas] = await Promise.all([
        leerProyectosDeOrdenes([o], texto),
        detallesDeCompras([o.id], { articulo: true, importes: dinero }),
        recepcionesDeOrden(o.id, { attributes: ['fecha_hora'], include: [renglones] })
    ]);
    return { orden: {
        ...cabecera(o, proyectos, dinero), notas: texto(o.observaciones),
        articulos: detalles.map((d) => ({
            ...articulo(d, d.cantidad_solicitada), recibido: numero(d.cantidad_recibida),
            ...(dinero ? { precio: numero(d.costo_unitario), importe: numero(d.subtotal) } : {})
        })),
        recepciones: entradas.flatMap((m) => m.detalles.map((d) => ({
            fecha: fecha(m.fecha_hora), articulo: texto(d.articulo?.nombre), cantidad: numero(d.cantidad)
        }))),
        tienePdf: ESTADOS_PDF_ORDEN.includes(o.estado) && detalles.length > 0
    } };
}

// 23-dic-2026 · Oficina vuelve a comprobar el estado y el folio al generar el PDF, sin la ventana de 90 días.
async function pdfCompra(req, res) {
    const o = permitido(await OrdenCompra.findOne({ where: buscarOrden(req), attributes: ['id', 'ticket_id'] }));
    const { archivoOrden } = await import('../../archivoOrdenOficina.js');
    const pdf = permitido(await archivoOrden({ id: o.id, folio: o.ticket_id, modo: 'descarga' }, {}));
    res.type('application/pdf').send(pdf.datos);
}

// 23-dic-2026 · Filtrar por artículo sin perder los demás renglones del movimiento ni contarlo dos veces.
async function movimientos(req) {
    const b = req.query;
    campos(b, ['pagina', 'articulo', 'proyecto', 'desde', 'hasta']);
    if (b.pagina !== undefined) exigir(typeof b.pagina === 'string' && esId(b.pagina), 'La página no es válida.');
    const pagina = paginaValida(b.pagina === undefined ? 1 : Number(b.pagina));
    const where = { fecha_hora: periodo(b, true) };
    const { patronBusqueda } = await import('../../oficina.js');
    const bind = {};
    if (b.proyecto !== undefined) {
        const nombre = validarTexto(b.proyecto);
        exigir(nombre, 'Escribe el proyecto que buscas.');
        bind.proyecto = patronBusqueda(nombre);
        where.proyecto = { [Op.iLike]: literal('$proyecto') };
    }
    if (b.articulo !== undefined) {
        const valor = validarTexto(b.articulo);
        exigir(valor, 'Escribe el artículo que buscas.');
        bind.busqueda = patronBusqueda(valor);
        bind.idArticulo = esId(valor) ? Number(valor) : null;
        where.id = { [Op.in]: literal(`(SELECT d.movimiento_id FROM detalle_movimientos d JOIN articulos a ON a.id = d.articulo_id
            WHERE a.id = $idArticulo OR a.nombre ILIKE $busqueda OR a.sku ILIKE $busqueda OR a.codigo_ean13 ILIKE $busqueda)`) };
    }
    const { rows, count } = await Movimiento.findAndCountAll({
        where, bind, attributes: ['id', 'ticket_id', 'fecha_hora', 'tipo', 'estado', 'proyecto'],
        include: [{ ...renglones, separate: true, order: [['id', 'ASC']] }],
        order: [['fecha_hora', 'DESC'], ['id', 'DESC']], ...corte(pagina)
    });
    return {
        movimientos: rows.map((m) => ({
            id: m.id, folio: folio(m.ticket_id), fecha: fecha(m.fecha_hora), tipo: m.tipo, estado: m.estado,
            proyecto: texto(m.proyecto), articulos: m.detalles.map((d) => articulo(d, d.cantidad))
        })),
        ...conteo(count, pagina)
    };
}

// 23-dic-2026 · Aplicar la misma visibilidad al buscar una obra y al consultar su carpeta.
const visibles = { activo: true, [Op.and]: [SIN_CANCELADOS] };
const proyecto = (p) => ({ id: p.id, id3g: texto(p.obra_id), nombre: texto(p.nombre) });

// 23-dic-2026 · Un pedido abierto indica material pendiente. Resolver su dueño entre todas las obras abiertas.
async function produccion(req) {
    const { q, estado = 'todas', pagina } = busqueda(req, ['estado']);
    exigir(['en-curso', 'cerrada', 'todas'].includes(estado), 'Elige en-curso, cerrada o todas.');
    const where = {
        ...visibles,
        ...(estado === 'todas' ? {} : { etapa_actual: { [Op.in]: estado === 'cerrada' ? ETAPAS_CERRADAS : ETAPAS_EN_CURSO } })
    };
    if (q) {
        const { patronBusqueda } = await import('../../oficina.js');
        const patron = patronBusqueda(q);
        where[Op.or] = ['nombre', 'obra_id', 'tipo_proyecto'].map((k) => ({ [k]: { [Op.iLike]: patron } }));
    }
    const { rows, count } = await ProduccionProyecto.findAndCountAll({
        where, attributes: ['id', 'obra_id', 'nombre', 'tipo_proyecto', 'etapa_actual', 'fecha_limite'],
        order: [['id', 'DESC']], ...corte(pagina), raw: true
    });
    const pendientes = new Set();
    if (rows.length) {
        const [obras, tickets] = await Promise.all([leerObrasAbiertas(), leerTicketsAbiertos({ soloReferencias: true })]);
        const indice = indiceDeObras(obras);
        for (const t of tickets) {
            const { obra } = duenoDelTicket(t, indice);
            if (obra) pendientes.add(obra.id);
        }
    }
    return {
        proyectos: rows.map((p) => ({
            ...proyecto(p), tipo: texto(p.tipo_proyecto), etapa: p.etapa_actual, cerrada: ETAPAS_CERRADAS.includes(p.etapa_actual),
            fechaLimite: p.fecha_limite ?? null, material: { pendiente: pendientes.has(p.id) }
        })),
        ...conteo(count, pagina)
    };
}

// 23-dic-2026 · Reconstruir la lista autorizada en cada lectura. Una referencia de Drive nunca se usa para bajar bytes.
async function carpeta(req, listarDrive) {
    const { CAMPOS_CARPETA, documentosDeProyecto } = await import('./documentosProduccion.js');
    const p = permitido(await ProduccionProyecto.findOne({
        where: { ...visibles, id: Number(req.params.id) }, attributes: [...CAMPOS_CARPETA, 'obra_id'], raw: true
    }));
    const { archivos } = await documentosDeProyecto(p, listarDrive);
    return {
        proyecto: proyecto(p),
        archivos: archivos.map((a) => ({
            id: a.id, nombre: texto(a.nombre), mime: a.mimeType ?? null, fecha: fecha(a.modificado || a.creado),
            ...(a.almacen === 'b2' ? { origen: 'almacen' } : { origen: 'drive', driveId: a.id })
        }))
    };
}

// 23-dic-2026 · El almacén vuelve a validar la obra, el nombre y la versión. Conservar el tope de documentos.
async function contenido(req, res, lista) {
    const a = permitido(lista.archivos.find((f) => f.id === req.query.archivo));
    if (a.origen === 'drive') return res.status(409).json({ error: 'Consulta este archivo en Drive.', driveId: a.driveId });
    const { abrirArchivoB2, leerIdB2 } = await import('../../services/produccionB2.service.js');
    const { MAX_BYTES } = await import('./documentosProduccion.js');
    permitido(leerIdB2(a.id)?.proyectoId === lista.proyecto.id);
    const { stream } = permitido(await abrirArchivoB2(a.id));
    res.set('Content-Type', a.mime || 'application/octet-stream');
    res.set('Content-Disposition', 'attachment');
    let bytes = 0;
    for await (const parte of stream) {
        bytes += parte.length;
        if (bytes > MAX_BYTES) throw new ErrorConsulta(502, 'El archivo supera el tamaño permitido.');
        res.write(parte);
    }
    res.end();
}

// 23-dic-2026 · Solo estas búsquedas son POST de lectura. Ninguna ruta de este prefijo llega a idempotencia.
export function rutasConector({ exigirAlcance, conTope, listarDrive }) {
    const router = express.Router();
    // 23-dic-2026 · Las fallas de lectura del cuerpo no deben revelar su contenido ni saltarse la autenticación.
    router.use((req, res, next) => {
        if (req.errorCuerpoConector) return res.status(req.errorCuerpoConector).json({ error: 'No se pudo leer el cuerpo de la consulta.' });
        next();
    });
    const leer = (consulta) => async (req, res) => {
        res.json(await conTope(consulta(req), 8000));
    };
    router.post('/inventario/buscar', leer(inventario));
    router.post('/compras/buscar', leer(compras));
    router.get('/compras/:id', leer(fichaCompra));
    router.get('/compras/:id/archivo', exigirAlcance(DINERO), pdfCompra);
    router.get('/movimientos', leer(movimientos));
    router.post('/produccion/buscar', leer(produccion));

    // 23-dic-2026 · La carpeta tiene el mismo tiempo de espera que la puerta de documentos.
    const documentos = (descargar) => async (req, res) => {
        exigir(esId(req.params.id), 'Usa el id numérico del proyecto.');
        campos(req.query, descargar ? ['archivo'] : []);
        if (descargar) exigir(typeof req.query.archivo === 'string' && /^[\w-]{10,100}$/.test(req.query.archivo), 'El id de archivo no es válido.');
        const lista = await conTope(carpeta(req, listarDrive), 20000);
        if (descargar) return contenido(req, res, lista);
        res.json(lista);
    };
    router.get('/produccion/:id/archivos', documentos(false));
    router.get('/produccion/:id/contenido', documentos(true));
    router.use((req, res) => res.status(404).json({ error: 'No existe esa puerta en Planta.' }));

    // 23-dic-2026 · No exponer consultas, parámetros ni mensajes internos de la base o del almacén.
    router.use((e, req, res, next) => {
        if (res.headersSent) return res.destroy();
        // 23-dic-2026 · Si la lectura falla antes del primer byte, responder con JSON, sin cabeceras de archivo.
        res.removeHeader('Content-Disposition');
        res.type('application/json');
        if (e instanceof ErrorConsulta) return res.status(e.estado).json({ error: e.message });
        if (e instanceof URIError) return res.status(400).json({ error: 'La dirección no es válida.' });
        res.status(e.message === 'tiempo' ? 504 : 500).json({ error: 'Planta no pudo completar la consulta.' });
    });
    return router;
}
