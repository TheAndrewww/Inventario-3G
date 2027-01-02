// 23-dic-2026 · Consultas del Conector. Cada respuesta se arma solo con las columnas que puede leer.
import express from 'express';
import { Op, literal } from 'sequelize';
import { Articulo, Movimiento, OrdenCompra, ProduccionProyecto } from '../../models/index.js';
import { isoMexico } from '../../utils/revisarConfig.js';
import { fechaValida } from '../../utils/aniosTaller.js';
import { hoyMexico, sumarDias } from '../../services/fechaInstalacion.service.js';
import {
    MAX_LISTA, ETAPAS_CERRADAS, ETAPAS_EN_CURSO, SIN_CANCELADOS, leerProyectosDeOrdenes,
    leerTicketsAbiertos, leerObrasAbiertas, indiceDeObras, duenoDelTicket
} from './produccion.js';
import { texto, reservado, anterior, nombreArchivo } from './filtrosConector.js';
import { driveNoEntra } from '../../config/taller2027.js';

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

// 23-dic-2026 · Los folios conocidos, incluidas las solicitudes y salidas sin ticket, no son teléfonos.
const FOLIO = /^(?:(?:(?:OC|MOV|PED|CC|CC-FIX)-)?\d{6}-\d{4}-\d{1,10}|SC-\d{6}-\d{4}|ST-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;
const folio = (v) => FOLIO.test(v) ? v : texto(v);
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

// 23-dic-2026 · Comparar los dos lados sin acentos. Solo los nombres de columna fijos se escriben en el SQL.
const sinAcentos = (campo) => `translate(lower(${campo}), 'áéíóúüñàèìòùâêîôûäëïö', 'aeiouunaeiouaeiouaeio')`;
const coincide = (campos, patron) => campos.map((c) => `${sinAcentos(c)} LIKE ${sinAcentos(patron)}`).join(' OR ');
const porArticulo = (patron, tabla = 'a') => coincide(['nombre', 'sku', 'codigo_ean13'].map((c) => tabla + '.' + c), patron);

// 23-dic-2026 · Cada palabra debe aparecer, en cualquier orden. Mantener los valores fuera del SQL.
async function porPalabras(q, bind, prefijo, condicion) {
    const { patronBusqueda } = await import('../../oficina.js');
    return q.split(/\s+/).map((palabra, i) => {
        const clave = prefijo + (i || '');
        bind[clave] = patronBusqueda(palabra.normalize('NFC'));
        const patron = '$' + clave;
        return '(' + condicion(patron, palabra) + ')';
    }).join(' AND ');
}

// 23-dic-2026 · Un pedido puede tener el ID de obra aunque su nombre no lo incluya.
function porProyecto(tabla, patron, palabra, bind) {
    const nombre = coincide([tabla + '.proyecto'], patron);
    if (!/^3G-\d{2}-\d{4}$/i.test(palabra)) return nombre;
    bind[patron.slice(1) + 'Id'] = palabra.toUpperCase();
    return `${nombre} OR ${tabla}.obra_id = ${patron}Id`;
}

// 23-dic-2026 · Aplicar los mínimos y la búsqueda de Oficina con la ubicación y la categoría de Almacén.
async function inventario(req) {
    const { q, pagina, stockBajo } = busqueda(req, ['stockBajo']);
    exigir(stockBajo === undefined || typeof stockBajo === 'boolean', 'stockBajo debe ser verdadero o falso.');
    const { inventarioOficina } = await import('../../oficina.js');
    const dinero = conImportes(req);
    // 23-dic-2026 · Un código sin letras ni espacios ya se compara literalmente en Oficina.
    const bind = {};
    const filtroBusqueda = /[\p{L}\s]/u.test(q)
        ? literal(await porPalabras(q, bind, 'busqueda', (patron) => porArticulo(patron, '"Articulo"'))) : null;
    const { articulos, total } = await inventarioOficina({ q, pagina, bajo: stockBajo }, Articulo, {
        limite: MAX_LISTA, buscarCodigo: true, soloMateriales: true, filtroBusqueda,
        seleccion: {
            ...(filtroBusqueda ? { bind } : {}),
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

// 23-dic-2026 · Cada palabra puede estar en la cabecera, un proyecto o un artículo, sin duplicar órdenes.
function porOrden(patron, palabra, bind) {
    return `${coincide(['"OrdenCompra"."ticket_id"', '"proveedor"."nombre"'], patron)}
        OR "OrdenCompra".id IN (SELECT s.orden_compra_id FROM solicitudes_compra s
            JOIN movimientos m ON m.id = s.pedido_origen_id WHERE ${porProyecto('m', patron, palabra, bind)})
        OR "OrdenCompra".id IN (SELECT d.orden_compra_id FROM detalle_ordenes_compra d
            JOIN articulos a ON a.id = d.articulo_id WHERE ${porArticulo(patron)})`;
}

// 23-dic-2026 · Ni las observaciones ni el total se consultan sin permiso de dinero.
const seleccionOrden = (dinero, ficha = false) => ({
    attributes: ['id', 'ticket_id', 'estado', 'created_at', ...(ficha && dinero ? ['observaciones'] : []), ...(dinero ? ['total_estimado'] : [])],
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
    const { detallesDeCompras } = await import('../../oficina.js');
    const dinero = conImportes(req);
    // 23-dic-2026 · Filtrar antes de contar y paginar, incluso en el histórico.
    const bind = {};
    if (b.q) where[Op.and] = literal(await porPalabras(b.q, bind, 'busqueda', (p, palabra) => porOrden(p, palabra, bind)));
    const { rows, count } = await OrdenCompra.findAndCountAll({
        where, bind, ...seleccionOrden(dinero),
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
        // 23-dic-2026 · Las notas libres pueden contener importes escritos a mano.
        ...cabecera(o, proyectos, dinero), notas: dinero ? texto(o.observaciones) : null,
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
    const bind = {};
    if (b.proyecto !== undefined) {
        const nombre = validarTexto(b.proyecto);
        exigir(nombre, 'Escribe el proyecto que buscas.');
        // 23-dic-2026 · Buscar también por la referencia estable de la obra.
        where[Op.and] = literal(await porPalabras(nombre, bind, 'proyecto',
            (p, palabra) => porProyecto('"Movimiento"', p, palabra, bind)));
    }
    if (b.articulo !== undefined) {
        const valor = validarTexto(b.articulo);
        exigir(valor, 'Escribe el artículo que buscas.');
        // 23-dic-2026 · Los códigos numéricos son exactos. Conservar los ceros y evitar desbordar el id entero.
        let filtro;
        if (/^\d+$/.test(valor)) {
            bind.busqueda = valor;
            bind.idArticulo = esId(valor) ? Number(valor) : null;
            filtro = 'a.id = $idArticulo OR a.sku = $busqueda OR a.codigo_ean13 = $busqueda';
        } else {
            filtro = await porPalabras(valor, bind, 'busqueda', (patron) => porArticulo(patron));
        }
        where.id = { [Op.in]: literal(`(SELECT d.movimiento_id FROM detalle_movimientos d JOIN articulos a ON a.id = d.articulo_id
            WHERE ${filtro})`) };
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
    // 23-dic-2026 · Buscar por cliente sin agregar columnas a la respuesta ni perder el filtro de canceladas.
    const bind = {};
    const filtro = q && await porPalabras(q, bind, 'busqueda', (p) => coincide(['nombre', 'obra_id', 'tipo_proyecto', 'cliente'], p));
    const where = {
        ...visibles,
        ...(filtro ? { [Op.and]: [SIN_CANCELADOS, literal(filtro)] } : {}),
        ...(estado === 'todas' ? {} : { etapa_actual: { [Op.in]: estado === 'cerrada' ? ETAPAS_CERRADAS : ETAPAS_EN_CURSO } })
    };
    const { rows, count } = await ProduccionProyecto.findAndCountAll({
        where, bind, attributes: ['id', 'obra_id', 'nombre', 'tipo_proyecto', 'etapa_actual', 'fecha_limite'],
        order: [['id', 'DESC']], ...corte(pagina), raw: true
    });
    // 23-dic-2026 · Un empate deja la duda solo donde no hay otro pedido confirmado.
    const pendientes = new Set();
    const dudosas = new Set();
    if (rows.length) {
        const [obras, tickets] = await Promise.all([leerObrasAbiertas(), leerTicketsAbiertos({ soloReferencias: true })]);
        const indice = indiceDeObras(obras);
        for (const t of tickets) {
            const { obra, empates } = duenoDelTicket(t, indice);
            if (obra) pendientes.add(obra.id);
            for (const candidata of empates || []) dudosas.add(candidata.id);
        }
    }
    return {
        proyectos: rows.map((p) => ({
            ...proyecto(p), tipo: texto(p.tipo_proyecto), etapa: p.etapa_actual, cerrada: ETAPAS_CERRADAS.includes(p.etapa_actual),
            fechaLimite: p.fecha_limite ?? null,
            material: { pendiente: pendientes.has(p.id) ? true : dudosas.has(p.id) ? null : false }
        })),
        ...conteo(count, pagina)
    };
}

// 23-dic-2026 · Reconstruir la lista autorizada en cada lectura. Una referencia de Drive nunca se usa para bajar bytes.
async function carpeta(req, listarDrive) {
    const { CAMPOS_CARPETA, documentosDeProyecto } = await import('./documentosProduccion.js');
    const p = permitido(await ProduccionProyecto.findOne({
        where: { ...visibles, id: Number(req.params.id) }, attributes: [...CAMPOS_CARPETA, 'obra_id',
            // 2-ene-2027 · Sin Drive, los planos salen de lo que ya guardó la ficha.
            ...(driveNoEntra() ? ['archivos_manufactura', 'archivos_herreria'] : [])], raw: true
    }));
    // 23-dic-2026 · Partir del listado de las pantallas y aplicar las mismas reservas al listar y descargar.
    const { archivos, aviso } = await documentosDeProyecto(p, listarDrive);
    const permitidos = archivos.filter((a) => !reservado(a));
    permitidos.sort((a, b) => Number(anterior(a)) - Number(anterior(b)));
    return {
        proyecto: proyecto(p),
        ...(aviso ? { aviso } : {}),
        archivos: permitidos.map((a) => ({
            id: a.id, nombre: nombreArchivo(a), mime: a.mimeType ?? null, fecha: fecha(a.modificado || a.creado),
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
    // 2-ene-2027 · Sin Drive, un plano puede venir de otro renglón de la misma obra: la lista ya lo autorizó.
    permitido(driveNoEntra() ? leerIdB2(a.id) : leerIdB2(a.id)?.proyectoId === lista.proyecto.id);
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

    // 23-dic-2026 · De las cuatro peticiones simultáneas del Conector, solo una puede usar la base a la vez.
    const TOPE_MS = 8000;
    const MAX_EN_ESPERA = 3;
    const fila = new Set();
    let ocupada = false;
    function tomarTurno() {
        if (!ocupada) {
            ocupada = true;
            return true;
        }
        if (fila.size >= MAX_EN_ESPERA) return false;
        return new Promise((resolver) => {
            const salir = (entra) => {
                clearTimeout(reloj);
                fila.delete(salir);
                resolver(entra);
            };
            const reloj = setTimeout(() => salir(false), TOPE_MS);
            fila.add(salir);
        });
    }

    // 23-dic-2026 · Pasar el turno en orden de llegada, sin volver a ejecutar peticiones vencidas.
    function liberarTurno() {
        const siguiente = fila.values().next().value;
        if (siguiente) siguiente(true);
        else ocupada = false;
    }

    // 23-dic-2026 · La espera consume parte de los ocho segundos. Un 504 no detiene la consulta en la base.
    const leer = (consulta) => async (req, res) => {
        const limite = Date.now() + TOPE_MS;
        const turno = await tomarTurno();
        const restante = limite - Date.now();
        if (!turno || restante <= 0) {
            if (turno) liberarTurno();
            return res.set('Retry-After', '1').status(503).json({ error: 'Planta está ocupada. Intenta de nuevo.' });
        }
        const lectura = consulta(req).finally(liberarTurno);
        res.json(await conTope(lectura, restante));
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
