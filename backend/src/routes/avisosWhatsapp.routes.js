/**
 * Cola de avisos de WhatsApp — la consume el bot contable.
 *
 * No usa el JWT de usuarios: quien llama es otro sistema, no una persona.
 * Se autentica con el token compartido WHATSAPP_PUENTE_TOKEN.
 */

import express from 'express';
import { Op } from 'sequelize';
import { proyectosAbiertos, resolverFechasInstalacion, leerCitasCercanas, leerCitasMesAnterior, resumenProduccion, tipoDeObra, extensivoDeCitaConTope } from '../services/fechaInstalacion.service.js';
// 6-nov-2026 (revisión, punto 9 b): el tipo de cita del vocabulario único viaja en campos nuevos (tipo_cita, es_extensivo).
import { tiposDeCitaDelDia, vocabularioUnico } from '../utils/vocabularioCalendario.js';
import { obtenerDistribucionEquipos } from '../services/googleSheets.service.js';
import { AvisoWhatsApp, OrdenCompra, Usuario, Proveedor, DetalleOrdenCompra, Articulo, ArticuloProveedor, ProduccionProyecto, SolicitudCompra, Movimiento, DetalleMovimiento, Equipo } from '../models/index.js';
import { urlSolicitudes } from '../services/barridoCompras.service.js';
import { crearNotificacion } from '../controllers/notificaciones.controller.js';
import { getNombresProyectosAbiertos, pedidoEsDeProyectoAbierto, mismosProyectos } from '../controllers/pedidos.controller.js';
import { enviarEmailEstadoOrden } from '../services/email.service.js';
import { verificarToken, verificarRol } from '../middleware/auth.middleware.js';
import { ventanaAvisos, dentroDeHorario } from '../utils/horarioAvisos.js';
import BitacoraAviso from '../models/BitacoraAviso.js';
import { ORIGENES_BITACORA } from './sistemas/bitacora.js';
import { anotarLatido } from './sistemas/latidos.js';
import { llegadaConDatos } from '../models/OrdenSeguimiento.js';
import { montarAlmacenWhatsapp } from './almacenWhatsapp.js';
import { puedeCambiarDecision, ROLES_CANCELAN } from '../utils/ordenesWhatsapp.js';
// 10-dic-2026 · El bot informa de la lectura operativa y conserva fechas históricas si falta una hoja.
import { taller2027SinDrive } from '../config/taller2027.js';
import { leerCitasDelCorte, recuperarFechasHistoricas } from '../services/fechaInstalacion.service.js';

// 11-dic-2026 · Guardar la evidencia del CFDI antes de responder qué costo se pudo aplicar.
import { conCorreccionTaller, dejarPropuesta, facturaEsPosterior, huellaCorreccion } from '../services/correccionesTaller.service.js';
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';

const router = express.Router();

/**
 * GET /api/avisos-whatsapp/produccion/avisos — B1 paso 1 · PLA-12: Planta › Producción › Avisos.
 * Esta SÍ es para personas (sesión de Planta), no para el bot: va antes del candado del puente.
 *
 * Lo que se mandó a Producción, para verlo junto en Planta (la pantalla es de Diseño 3G): la cola propia de Planta
 * (avisos_whatsapp, destino 'produccion') y, desde PLA-14, la bitácora de Carla y Julia (bitacora_avisos, la manda
 * Finanzas por la puerta /api/sistemas/v1/bitacora-avisos), en el mismo formato. Solo lectura. Query: dias (7; máx. 31),
 * dia=AAAA-MM-DD, origen=planta,carla,julia, destino=produccion,charly,susana,asesor (como la liga del Inicio:
 * ?destino=susana,asesor). Roles: los del tablero de producción.
 */
const DIA_MX = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' });
const HORA_MX = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit', hour12: false });
const listaDe = (valor) => String(valor || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
// Primer renglón del aviso sin emojis ni asteriscos: «📅 *Cambió una instalación*» → «Cambió una instalación»
const tituloDeAviso = (mensaje) => (String(mensaje || '').split('\n').find(l => l.trim()) || 'Aviso')
    .replace(/[*_~]/g, '').replace(/^[^\p{L}\p{N}]+/u, '').trim() || 'Aviso';

router.get('/produccion/avisos', verificarToken, verificarRol('administrador', 'diseñador', 'almacen'), async (req, res) => {
    try {
        const dias = Math.min(Math.max(parseInt(req.query.dias) || 7, 1), 31);
        const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dia || '')) ? req.query.dia : null;
        const origenes = listaDe(req.query.origen);
        const destinos = listaDe(req.query.destino);
        const desde = new Date(Date.now() - dias * 86400000);

        // La cola propia de Planta: lo que Planta deja para el grupo Producción (lo publica Julia)
        let filas = [];
        if ((!origenes.length || origenes.includes('planta')) && (!destinos.length || destinos.includes('produccion'))) {
            filas = await AvisoWhatsApp.findAll({
                where: { destino: 'produccion', created_at: { [Op.gte]: desde } },
                attributes: ['id', 'tipo', 'mensaje', 'estado', 'error', 'enviado_at', 'created_at'],
                order: [['created_at', 'DESC'], ['id', 'DESC']],
                limit: 300
            });
        }

        const avisos = filas.map(a => ({
            id: `planta-${a.id}`,
            origen: 'planta',
            destino: 'produccion',
            tipo: a.tipo,
            titulo: tituloDeAviso(a.mensaje),
            texto: a.mensaje,
            cuando: a.created_at,
            dia: DIA_MX.format(a.created_at),
            hora: HORA_MX.format(a.created_at),
            estado: a.estado, // pendiente | enviado | error
            enviadoEn: a.enviado_at,
            // Sin teléfonos: el error del bot puede traer uno
            error: a.estado === 'error' ? String(a.error || '').replace(/\d{7,}/g, '•••').slice(0, 160) : null
        }));

        // B1 · PLA-14: la bitácora de Carla y Julia (solo lo que sí salió). Si la tabla falla, la pantalla sigue con la
        // cola de Planta, como antes.
        const fuentes = [
            { origen: 'planta', conectada: true },
            { origen: 'carla', conectada: false },
            { origen: 'julia', conectada: false }
        ];
        const origenesBitacora = origenes.length ? origenes.filter(o => ORIGENES_BITACORA.includes(o)) : ORIGENES_BITACORA;
        try {
            // «Conectada» = ya llegó al menos un aviso de ese origen (aunque no sea de estos días)
            const ultimos = await BitacoraAviso.findAll({
                attributes: ['origen', [BitacoraAviso.sequelize.fn('MAX', BitacoraAviso.sequelize.col('created_at')), 'ultimo']],
                group: ['origen'],
                raw: true
            });
            for (const u of ultimos) {
                const f = fuentes.find(x => x.origen === u.origen);
                if (f) Object.assign(f, { conectada: true, ultimo: u.ultimo });
            }
            if (origenesBitacora.length) {
                const where = { origen: { [Op.in]: origenesBitacora }, enviado_en: { [Op.gte]: desde } };
                if (destinos.length) where.destino = { [Op.in]: destinos };
                const bitacora = await BitacoraAviso.findAll({
                    where,
                    attributes: ['id', 'origen', 'destino', 'texto', 'enviado_en', 'proyecto', 'obra_id'],
                    order: [['enviado_en', 'DESC'], ['id', 'DESC']],
                    limit: 300
                });
                for (const b of bitacora) {
                    avisos.push({
                        id: `bitacora-${b.id}`,
                        origen: b.origen,
                        destino: b.destino,
                        tipo: 'bitacora',
                        titulo: tituloDeAviso(b.texto),
                        texto: b.texto,
                        cuando: b.enviado_en,
                        dia: DIA_MX.format(b.enviado_en),
                        hora: HORA_MX.format(b.enviado_en),
                        estado: 'enviado', // Finanzas solo anota lo que sí salió
                        enviadoEn: b.enviado_en,
                        error: null,
                        proyecto: b.proyecto,
                        obra: b.obra_id
                    });
                }
                if (bitacora.length) avisos.sort((x, y) => new Date(y.cuando) - new Date(x.cuando));
            }
        } catch (e) {
            console.error('No se pudo leer la bitácora de avisos (se muestra solo la cola de Planta):', e.message);
        }

        res.json({
            success: true,
            data: {
                avisos: avisos.filter(a => !dia || a.dia === dia),
                dias,
                desde: desde.toISOString(),
                hoy: DIA_MX.format(new Date()),
                // Qué fuentes ya llegan a esta pantalla
                fuentes
            }
        });
    } catch (error) {
        console.error('Error al listar los avisos de Producción:', error);
        res.status(500).json({ success: false, message: 'Error al listar los avisos de Producción' });
    }
});

/** Solo pasa quien traiga el token compartido del puente. */
const verificarPuente = (req, res, next) => {
    const esperado = process.env.WHATSAPP_PUENTE_TOKEN;

    if (!esperado) {
        return res.status(503).json({ success: false, message: 'Puente de WhatsApp no configurado' });
    }

    const recibido = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (recibido !== esperado) {
        console.warn('⚠️ Acceso al puente de WhatsApp con token inválido');
        return res.status(401).json({ success: false, message: 'Token inválido' });
    }

    next();
};

router.use(verificarPuente);
// 23-dic-2026 · Lo que Charly escribe en el grupo de REQUISICIONES entra a Planta (requisiciones y llegadas).
montarAlmacenWhatsapp(router);

/**
 * GET /api/avisos-whatsapp/pendientes
 * Avisos que faltan por publicar, del más viejo al más nuevo.
 *
 * D7 · PLA-18 (HORARIO_AVISOS, apagada por omisión = como hoy): fuera de horario (D-11: lunes a sábado de 8:00 a
 * 21:00) solo se entregan los avisos `urgente`; los demás esperan en la cola y salen al abrir, en el mismo orden.
 * Un aviso de autorización que quedó reemplazado (A9) antes de salir se descarta: ya no se publica.
 * Lo que recibe Julia no cambia de forma.
 *
 * D1 · PLA-15: si la consulta trae las cabeceras X-3G-Latido-* (Julia con FIN-08), Planta guarda el latido de la línea
 * del contable para GET /api/sistemas/v1/latidos (ver routes/sistemas/latidos.js). No cambia ni retrasa la respuesta;
 * sin cabeceras (Julia de antes) todo sigue igual.
 */
const descartarReemplazados = async () => {
    const [n] = await AvisoWhatsApp.update(
        { estado: 'descartado', error: 'Reemplazado por un aviso más nuevo de la misma orden antes de salir (no se publica)' },
        { where: { estado: 'pendiente', reemplazado_por_id: { [Op.ne]: null } } }
    );
    if (n) console.log(`[horario-avisos] ${n} aviso(s) reemplazado(s) descartado(s) antes de salir`);
};

router.get('/pendientes', async (req, res) => {
    anotarLatido(req.headers); // D1 · PLA-15: nunca lanza ni espera
    try {
        const limite = Math.min(parseInt(req.query.limit) || 20, 50);

        const where = {
            estado: 'pendiente',
            intentos: { [Op.lt]: 5 } // tras 5 intentos fallidos deja de reintentarse
        };
        const ventana = ventanaAvisos();
        if (ventana) {
            await descartarReemplazados();
            where.reemplazado_por_id = null;
            if (!dentroDeHorario(new Date(), ventana)) where.urgente = true;
        }

        // C4 paso 3 · PLA-16 (LLEGADA_CON_DATOS): los avisos «Llegó material» (tipo 'llegada') llevan además `datos`
        // ({ orden, folioFactura, fotos }); los demás salen igual que siempre. Apagada, la consulta es la de hoy.
        const conDatos = llegadaConDatos();
        const avisos = await AvisoWhatsApp.findAll({
            where,
            order: [['id', 'ASC']], // el id autoincremental ya da el orden cronológico
            limit: limite,
            attributes: ['id', 'destino', 'mensaje', 'intentos', 'tipo', 'referencia_id', ...(conDatos ? ['datos'] : [])]
        });

        res.json({
            success: true,
            data: {
                avisos: conDatos
                    ? avisos.map(a => { const j = a.toJSON(); if (j.tipo !== 'llegada') delete j.datos; return j; })
                    : avisos
            }
        });
    } catch (error) {
        console.error('Error al listar avisos pendientes:', error);
        // El detalle sí se devuelve: esta ruta solo la ve el bot (va con token),
        // y sin él es imposible diagnosticar el puente desde el otro extremo.
        res.status(500).json({ success: false, message: 'Error al listar avisos', error: error.message });
    }
});

/**
 * POST /api/avisos-whatsapp/:id/resultado
 * El bot reporta si pudo publicarlo. Body: { ok: boolean, error?: string }
 */
/**
 * POST /api/avisos-whatsapp/reintentar
 * Devuelve a la cola los avisos que se dieron por perdidos (estado 'error').
 *
 * Un aviso se rinde a los 5 intentos para no reintentar por siempre un mensaje roto. Pero si
 * lo que falló fue WhatsApp —el 28-sep-2026 la sesión pasó 5 horas sin arrancar—, el mensaje
 * estaba bien y lo que se perdió fue el reporte de producción que alguien sí subió.
 *
 * Body opcional: { horas = 24, destino }.
 */
router.post('/reintentar', async (req, res) => {
    try {
        const horas = Math.min(Number(req.body?.horas) || 24, 24 * 7);
        const desde = new Date(Date.now() - horas * 60 * 60 * 1000);
        const where = { estado: 'error', created_at: { [Op.gte]: desde } };
        if (req.body?.destino) where.destino = req.body.destino;

        const avisos = await AvisoWhatsApp.findAll({ where, order: [['id', 'ASC']] });
        for (const a of avisos) await a.update({ estado: 'pendiente', intentos: 0, error: null });

        console.log(`🔁 ${avisos.length} aviso(s) devueltos a la cola`);
        res.json({
            success: true,
            data: {
                reencolados: avisos.length,
                avisos: avisos.map(a => ({ id: a.id, destino: a.destino, mensaje: a.mensaje.slice(0, 80) }))
            }
        });
    } catch (error) {
        console.error('Error al reencolar avisos:', error);
        res.status(500).json({ success: false, message: 'Error al reencolar', error: error.message });
    }
});

/**
 * 20-dic-2026 · Órdenes por mandar al proveedor desde el WhatsApp de Oficina (services/envioOrden.service.js).
 * POST /ordenes-proveedor/tomar { lista } → las que salen ya, con su PDF; sin la línea lista solo cierra las vencidas.
 * POST /ordenes-proveedor/:id/resultado { ok, incierto, error }
 */
router.post('/ordenes-proveedor/tomar', async (req, res) => {
    try {
        const { tomarEnvios } = await import('../services/envioOrden.service.js');
        const { archivoOrden } = await import('../archivoOrdenOficina.js');
        const ordenes = await tomarEnvios({ lista: req.body?.lista === true, pdf: (o) => archivoOrden({ ...o, modo: 'descarga', pagina: 1 }, {}) });
        res.json({ success: true, data: { ordenes } });
    } catch (error) {
        console.error('Error al tomar órdenes por mandar:', error);
        res.status(500).json({ success: false, message: 'Error al tomar las órdenes por mandar' });
    }
});
router.post('/ordenes-proveedor/:id/resultado', async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: 'Falta la orden' });
        const { resultadoEnvio } = await import('../services/envioOrden.service.js');
        res.json({ success: await resultadoEnvio({ ...req.body, id }) });
    } catch (error) {
        console.error('Error al anotar el envío de la orden:', error);
        res.status(500).json({ success: false, message: 'Error al anotar el envío' });
    }
});

router.post('/:id/resultado', async (req, res) => {
    try {
        const aviso = await AvisoWhatsApp.findByPk(req.params.id);
        if (!aviso) {
            return res.status(404).json({ success: false, message: 'Aviso no encontrado' });
        }

        if (req.body?.ok) {
            await aviso.update({ estado: 'enviado', enviado_at: new Date(), error: null });
        } else {
            const intentos = aviso.intentos + 1;
            await aviso.update({
                intentos,
                // Se rinde a los 5 intentos para no reintentar por siempre un mensaje roto
                estado: intentos >= 5 ? 'error' : 'pendiente',
                error: (req.body?.error || 'error desconocido').slice(0, 500)
            });
        }

        res.json({ success: true });
    } catch (error) {
        console.error('Error al marcar el aviso:', error);
        res.status(500).json({ success: false, message: 'Error al marcar el aviso' });
    }
});

/** Deja un teléfono en sus últimos 10 dígitos, para comparar sin importar el formato. */
const soloDigitos = (valor) => (valor || '').toString().replace(/\D/g, '').slice(-10);

/** Corrige la decisión de una orden ya autorizada o rechazada por WhatsApp (ver /:id/decision con `cambio`). */
const cambiarDecision = async ({ orden, aprobado, autorizador, motivo }) => {
    const recibido = (orden.detalles || []).reduce((s, d) => s + (parseFloat(d.cantidad_recibida) || 0), 0);
    const v = puedeCambiarDecision({ estado: orden.estado, aprobado, fechaAprobacion: orden.fecha_aprobacion, recibido });
    const palabra = orden.estado === 'enviada' ? 'autorizada' : orden.estado;
    if (!v.ok) {
        if (v.motivo === 'igual') return { body: { success: true, yaProcesada: true, message: `La orden ${orden.ticket_id} ya estaba ${palabra}` } };
        const porque = v.motivo === 'tarde' ? (Number.isFinite(v.minutos) ? `desde hace ${v.minutos} min` : 'desde antes')
            : v.motivo === 'recibida' ? 'y almacén ya recibió material' : `(${orden.estado})`;
        return { status: 409, body: { success: false, fueraDeTiempo: true, message: `La orden ${orden.ticket_id} ya estaba ${palabra} ${porque}; para cambiarla hágalo desde el panel.` } };
    }

    if (!aprobado) {
        await orden.update({
            estado: 'rechazada', aprobado_por_id: autorizador.id, fecha_aprobacion: new Date(),
            motivo_rechazo: motivo || `Corregida a rechazo por ${autorizador.nombre} desde WhatsApp`
        });
        await SolicitudCompra.update(
            { estado: 'pendiente', orden_compra_id: null,
              observaciones: `[Revertida automáticamente] La orden ${orden.ticket_id} fue rechazada desde WhatsApp. Solicitud vuelve a estado pendiente.` },
            { where: { orden_compra_id: orden.id, estado: { [Op.in]: ['cancelada', 'en_orden'] } } }
        ).catch(e => console.error('No se pudieron revertir las solicitudes:', e.message));
        // El «se pidió» que todavía no recoge Julia ya no va.
        await AvisoWhatsApp.update(
            { estado: 'descartado', error: 'La orden se corrigió a rechazada antes de salir' },
            { where: { referencia_id: orden.id, tipo: 'orden_aprobada', estado: 'pendiente' } }
        ).catch(() => {});
        console.log(`🛒 Orden ${orden.ticket_id} corregida a RECHAZADA por ${autorizador.nombre} desde WhatsApp`);
        return { body: { success: true, cambiada: true, aprobado: false, avisarEnGrupo: true,
            message: `Corregido: la orden ${orden.ticket_id} queda *rechazada* (${autorizador.nombre}).\nEl material vuelve a la lista para corregirlo:\n${urlSolicitudes()}` } };
    }

    // ❌ → ✅: las solicitudes que el rechazo devolvió a la lista regresan a esta orden (si nadie las tomó ya).
    await SolicitudCompra.update(
        { estado: 'en_orden', orden_compra_id: orden.id, observaciones: `La orden ${orden.ticket_id} se corrigió a autorizada desde WhatsApp.` },
        { where: { estado: 'pendiente', orden_compra_id: null, observaciones: { [Op.like]: `%La orden ${orden.ticket_id} fue rechazada%` } } }
    ).catch(e => console.error('No se pudieron religar las solicitudes:', e.message));
    await orden.update({
        estado: 'enviada', motivo_rechazo: null, aprobado_por_id: autorizador.id,
        fecha_aprobacion: new Date(), fecha_envio: new Date()
    });
    import('../services/whatsapp.service.js')
        .then(({ avisarRequisicionesOrdenAprobada }) => avisarRequisicionesOrdenAprobada(orden))
        .catch(e => console.error('Error al avisar a Requisiciones:', e.message));
    console.log(`🛒 Orden ${orden.ticket_id} corregida a AUTORIZADA por ${autorizador.nombre} desde WhatsApp`);
    // La línea «✅ X autorizada…» la da Julia al recibir el 'orden_aprobada' (igual que una autorización normal).
    return { body: { success: true, cambiada: true, aprobado: true, avisarEnGrupo: false,
        message: `Orden ${orden.ticket_id} corregida a autorizada por ${autorizador.nombre}.` } };
};

/** Resumen de una orden para Julia: proveedor, quién la pidió y qué lleva. */
const resumenOrden = (o, avisoId) => ({
    id: o.id,
    folio: o.ticket_id,
    estado: o.estado,
    creada: o.created_at,
    proveedor: o.proveedor?.nombre || null,
    pidio: o.creador ? { nombre: o.creador.nombre, telefono: soloDigitos(o.creador.telefono) || null } : null,
    articulos: (o.detalles || []).map(d => ({
        nombre: d.articulo?.nombre || 'Artículo',
        cantidad: parseFloat(d.cantidad_solicitada) || 0,
        unidad: d.articulo?.unidad || ''
    })),
    aviso_id: avisoId || null
});

/**
 * GET /api/avisos-whatsapp/ordenes/abiertas?dias=3
 * Órdenes por aprobar con al menos `dias` de vida, la más vieja primero. Julia las pregunta en Compras
 * (¿siguen o se cancelan?) para que no se queden meses abiertas (10-dic-2026: 9 órdenes desde octubre).
 * `aviso_id` es el aviso de autorización vigente (no reemplazado): con él se autoriza desde la lista.
 */
router.get('/ordenes/abiertas', async (req, res) => {
    try {
        const dias = Math.max(Number(req.query.dias ?? 3), 0);
        const hasta = new Date(Date.now() - dias * 86400000);
        const ordenes = await OrdenCompra.findAll({
            where: { estado: 'pendiente_aprobacion', created_at: { [Op.lte]: hasta } },
            include: [
                { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'telefono'], required: false },
                { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false },
                { model: DetalleOrdenCompra, as: 'detalles', include: [{ model: Articulo, as: 'articulo', attributes: ['id', 'nombre', 'unidad'] }] }
            ],
            order: [['created_at', 'ASC']]
        });
        const avisos = ordenes.length ? await AvisoWhatsApp.findAll({
            where: { tipo: 'aprobacion_orden', referencia_id: ordenes.map(o => o.id), reemplazado_por_id: null },
            attributes: ['id', 'referencia_id'], order: [['id', 'DESC']]
        }) : [];
        const avisoDe = new Map();
        for (const a of avisos) if (!avisoDe.has(a.referencia_id)) avisoDe.set(a.referencia_id, a.id);
        res.json({ success: true, data: ordenes.map(o => resumenOrden(o, avisoDe.get(o.id))) });
    } catch (error) {
        console.error('Error al listar órdenes abiertas:', error);
        res.status(500).json({ success: false, message: 'Error al listar órdenes abiertas', error: error.message });
    }
});

/**
 * POST /api/avisos-whatsapp/ordenes/:id/cancelar   Body: { telefono, motivo? }
 * Quien pidió la orden (o Compras, o un administrador) dice en el grupo que ya no hace falta: se CANCELA,
 * no se rechaza. Sus solicitudes se cancelan también: si volvieran a «pendiente» el aviso de Compras las
 * anunciaría otra vez como material por pedir. Solo órdenes que no se han autorizado (por aprobar o rechazadas).
 */
router.post('/ordenes/:id/cancelar', async (req, res) => {
    try {
        const digitos = soloDigitos(req.body?.telefono);
        if (!digitos) return res.status(400).json({ success: false, message: 'No se recibió el teléfono de quien pide cancelar' });

        const orden = await OrdenCompra.findByPk(req.params.id, {
            include: [{ model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false }]
        });
        if (!orden) return res.status(404).json({ success: false, message: 'La orden ya no existe' });

        const usuarios = await Usuario.findAll({ where: { activo: true }, attributes: ['id', 'nombre', 'rol', 'telefono'] });
        const quien = usuarios.find(u => soloDigitos(u.telefono) === digitos);
        if (!quien || !(quien.id === orden.usuario_creador_id || ROLES_CANCELAN.includes(quien.rol))) {
            return res.status(403).json({ success: false, message: `Solo quien pidió la orden ${orden.ticket_id}, Compras o un administrador pueden cancelarla.` });
        }

        if (orden.estado === 'cancelada') return res.json({ success: true, yaProcesada: true, message: `La orden ${orden.ticket_id} ya estaba cancelada` });
        if (!['pendiente_aprobacion', 'rechazada'].includes(orden.estado)) {
            return res.status(409).json({ success: false, message: `La orden ${orden.ticket_id} ya está ${orden.estado === 'enviada' ? 'autorizada' : orden.estado}; esa se cancela desde el panel.` });
        }

        const motivo = String(req.body?.motivo || '').trim() || `${quien.nombre} dijo en Compras que ya no hace falta`;
        await orden.update({
            estado: 'cancelada',
            observaciones: `${orden.observaciones ? orden.observaciones + '\n\n' : ''}[ANULADA] ${new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}: ${motivo} (WhatsApp)`
        });
        const [solicitudes] = await SolicitudCompra.update(
            { estado: 'cancelada', observaciones: `Cancelada: su orden ${orden.ticket_id} se canceló por WhatsApp (${quien.nombre}: ya no hace falta).` },
            { where: { orden_compra_id: orden.id, estado: 'en_orden' } }
        );
        console.log(`🛒 Orden ${orden.ticket_id} cancelada por ${quien.nombre} desde WhatsApp (${solicitudes} solicitud(es))`);
        res.json({ success: true, folio: orden.ticket_id, proveedor: orden.proveedor?.nombre || null, solicitudes,
            message: `Orden ${orden.ticket_id} cancelada por ${quien.nombre}.` });
    } catch (error) {
        console.error('Error al cancelar la orden:', error);
        res.status(500).json({ success: false, message: 'Error al cancelar la orden', error: error.message });
    }
});

/**
 * POST /api/avisos-whatsapp/:id/decision
 * El bot reporta que alguien reaccionó sobre un aviso de autorización.
 *
 * Body: { aprobado: boolean, telefono: string, motivo?: string }
 *
 * Solo autorizan los ADMINISTRADORES activos cuyo teléfono esté registrado en
 * Usuarios: la reacción de cualquier otro integrante del grupo no mueve nada.
 */
router.post('/:id/decision', async (req, res) => {
    try {
        const { aprobado, telefono, motivo } = req.body || {};

        const aviso = await AvisoWhatsApp.findByPk(req.params.id);
        if (!aviso) {
            return res.status(404).json({ success: false, message: 'Aviso no encontrado' });
        }
        if (aviso.tipo !== 'aprobacion_orden' || !aviso.referencia_id) {
            return res.status(400).json({ success: false, message: 'Ese aviso no espera autorización' });
        }

        // ¿Quién reaccionó? Debe ser un administrador activo con ese teléfono.
        const digitos = soloDigitos(telefono);
        if (!digitos) {
            return res.status(400).json({ success: false, message: 'No se recibió el teléfono de quien reaccionó' });
        }

        // Lista blanca opcional: si está puesta, solo esos números autorizan aunque
        // haya otros administradores con teléfono capturado.
        const listaBlanca = (process.env.ORDENES_APROBADORES || '')
            .split(',')
            .map(n => soloDigitos(n))
            .filter(Boolean);

        if (listaBlanca.length > 0 && !listaBlanca.includes(digitos)) {
            return res.status(403).json({
                success: false,
                message: 'Ese número no está autorizado para aprobar órdenes de compra'
            });
        }

        const administradores = await Usuario.findAll({
            where: { rol: 'administrador', activo: true },
            attributes: ['id', 'nombre', 'telefono']
        });
        const autorizador = administradores.find(u => soloDigitos(u.telefono) === digitos);

        if (!autorizador) {
            // Distinguir "no eres tú" de "nadie puede": si ningún administrador
            // tiene teléfono capturado, la autorización por WhatsApp no funciona
            // para nadie y conviene decirlo en vez de dejarlo en un "no autorizado".
            const conTelefono = administradores.filter(u => soloDigitos(u.telefono));
            const message = conTelefono.length === 0
                ? 'Ningún administrador tiene teléfono registrado en Usuarios, así que no se puede autorizar por WhatsApp. Captúralo en el sistema.'
                : `El número ${digitos} no corresponde a ningún administrador. Captúralo en el usuario que va a autorizar.`;

            return res.status(403).json({ success: false, message });
        }

        const orden = await OrdenCompra.findByPk(aviso.referencia_id, {
            include: [
                { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'], required: false },
                { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false },
                {
                    model: DetalleOrdenCompra,
                    as: 'detalles',
                    include: [{ model: Articulo, as: 'articulo', attributes: ['id', 'nombre', 'unidad'] }]
                }
            ]
        });

        if (!orden) {
            return res.status(404).json({ success: false, message: 'La orden ya no existe' });
        }

        // 10-dic-2026: el jefe palomeó por error y cambió la ✅ por ❌ en el mismo mensaje (FORMALASSER OC-101226-1517-03).
        // Julia manda `cambio: true` cuando la reacción nueva contradice la que ya se aplicó: dentro de la ventana se corrige.
        if (orden.estado !== 'pendiente_aprobacion' && req.body?.cambio && !aviso.reemplazado_por_id) {
            const r = await cambiarDecision({ orden, aprobado: !!aprobado, autorizador, motivo });
            return res.status(r.status || 200).json(r.body);
        }

        // Si ya se resolvió (por correo o desde el sistema), no se vuelve a mover.
        if (orden.estado !== 'pendiente_aprobacion') {
            return res.json({
                success: true,
                yaProcesada: true,
                message: `La orden ${orden.ticket_id} ya estaba ${orden.estado}`
            });
        }

        // A9 · PLA-06: la orden se editó y se volvió a pedir la autorización con un mensaje nuevo. Una reacción sobre
        // el mensaje viejo no mueve la orden; Julia publica este texto y da el mensaje por resuelto (Julia no cambia).
        if (aviso.reemplazado_por_id) {
            console.log(`🛒 Reacción sobre el aviso ${aviso.id}, reemplazado por el ${aviso.reemplazado_por_id}: la orden ${orden.ticket_id} no se mueve`);
            return res.json({
                success: true,
                yaProcesada: true,
                message: `La orden ${orden.ticket_id} cambió después de ese mensaje: autoriza el mensaje más reciente.`
            });
        }

        if (aprobado) {
            await orden.update({
                estado: 'enviada',
                motivo_rechazo: null,
                aprobado_por_id: autorizador.id,
                fecha_aprobacion: new Date(),
                fecha_envio: new Date()
            });
        } else {
            await orden.update({
                estado: 'rechazada',
                aprobado_por_id: autorizador.id,
                fecha_aprobacion: new Date(),
                motivo_rechazo: motivo || `Rechazada por ${autorizador.nombre} desde WhatsApp`
            });
            // Igual que al rechazar desde el sistema: el material vuelve a la lista de
            // solicitudes para corregirlo. La marca [Revertida automáticamente] es la que
            // evita que el aviso de Compras lo anuncie de nuevo como si fuera material nuevo.
            await SolicitudCompra.update(
                {
                    estado: 'pendiente',
                    orden_compra_id: null,
                    observaciones: `[Revertida automáticamente] La orden ${orden.ticket_id} fue rechazada desde WhatsApp. Solicitud vuelve a estado pendiente.`
                },
                { where: { orden_compra_id: orden.id, estado: { [Op.in]: ['cancelada', 'en_orden'] } } }
            ).catch(e => console.error('No se pudieron revertir las solicitudes:', e.message));
        }

        // Avisos al creador; que fallen no debe deshacer la autorización
        try {
            await crearNotificacion({
                usuario_id: orden.usuario_creador_id,
                tipo: 'orden_estado_cambiado',
                titulo: aprobado ? '✅ Orden de compra aprobada' : '❌ Orden de compra rechazada',
                mensaje: `Tu orden ${orden.ticket_id} fue ${aprobado ? 'aprobada' : 'rechazada'} por ${autorizador.nombre} desde WhatsApp.`,
                url: '/ordenes-compra'
            });
        } catch (e) { /* el aviso es secundario */ }

        enviarEmailEstadoOrden(orden, aprobado ? 'aprobada' : 'rechazada', motivo || null, `${autorizador.nombre} (por WhatsApp)`)
            .catch(e => console.error('Error al avisar por correo:', e.message));

        // Aprobada = ya se pidió: almacén tiene que saber qué va a llegar y cuándo.
        if (aprobado) {
            import('../services/whatsapp.service.js')
                .then(({ avisarRequisicionesOrdenAprobada }) => avisarRequisicionesOrdenAprobada(orden))
                .catch(e => console.error('Error al avisar a Requisiciones:', e.message));
        }

        console.log(`🛒 Orden ${orden.ticket_id} ${aprobado ? 'aprobada' : 'rechazada'} por ${autorizador.nombre} desde WhatsApp`);

        res.json({
            success: true,
            // 13-nov-2026 (Compras sin ruido): al AUTORIZAR, Julia ya dice en Compras «🛒 Autorizada *PROVEEDOR*
            // (OC-…)…» (requisiciones/pedidos.js, con el aviso 'orden_aprobada'); este «✅ Orden … autorizada por …»
            // era el segundo mensaje por orden. Con avisarEnGrupo:false Julia no lo publica (inventario/aprobaciones.js,
            // donde hoy hace sendText(`✅ ${data.message}`)); el texto se queda para su log. El rechazo sí se publica:
            // es el único aviso de que el material vuelve a Solicitudes.
            avisarEnGrupo: !aprobado,
            message: aprobado
                ? `Orden ${orden.ticket_id} autorizada por ${autorizador.nombre}. Ya puede enviarse al proveedor.`
                // Con el rechazo a secas nadie sabía qué seguía: la orden queda ahí y el
                // material se vuelve a listar solo. Se dice dónde corregirla.
                : `Orden ${orden.ticket_id} rechazada por ${autorizador.nombre}.\nEl material vuelve a la lista para corregirlo:\n${urlSolicitudes()}`
        });

    } catch (error) {
        console.error('Error al procesar la decisión:', error);
        res.status(500).json({ success: false, message: 'Error al procesar la decisión', error: error.message });
    }
});

/**
 * POST /api/avisos-whatsapp/costos
 * Precios de una factura de proveedor, que manda el bot contable al leer su CFDI.
 *
 * Las órdenes de compra nacen en $0 porque el catálogo de costos está vacío, y sin importe
 * nadie puede decidir qué orden pagó un depósito. El precio real ya viene en cada factura:
 * aquí se guarda, por proveedor y en el artículo, para que la siguiente orden nazca con su
 * importe.
 *
 * Reglas, en este orden:
 *  1. Se cruza por el CÓDIGO del proveedor (`sku_proveedor`), que es lo que almacén ya enseña
 *     al cruzar una factura en la recepción.
 *  2. Si no hay código, por nombre EXACTO del artículo (normalizado). Nada de parecidos: un
 *     precio en el artículo equivocado se arrastra a todas sus órdenes.
 *  3. Si la unidad de la factura no es la del artículo (cajas contra piezas), NO se escribe:
 *     el precio sería de otra cosa.
 * Lo que no cruza se ignora. Nunca se dan de alta artículos desde aquí.
 *
 * Body: { uuid, proveedor_rfc, proveedor_nombre, fecha, partidas: [{ descripcion, codigo, unidad, cantidad, valor_unitario }] }
 */
const normalizarTexto = (s) => String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9\s/."]/g, ' ').replace(/\s+/g, ' ').trim();

router.post('/costos', async (req, res) => {
    try {
        const { uuid, proveedor_rfc, proveedor_nombre, fecha, partidas } = req.body || {};
        if (!Array.isArray(partidas) || partidas.length === 0) {
            return res.status(400).json({ success: false, message: 'La factura no trae partidas con precio' });
        }

        // 11-dic-2026 · Conservar el comprobante recibido completo una sola vez, incluso si un costo queda pendiente.
        let facturaId;
        if (respetarEdicionesManuales()) {
            const factura = {
                uuid: uuid ?? null, fecha: fecha ?? null, proveedor_rfc: proveedor_rfc ?? null,
                proveedor_nombre: proveedor_nombre ?? null,
                partidas: partidas.map(partida => ({
                    descripcion: partida?.descripcion, codigo: partida?.codigo, unidad: partida?.unidad,
                    cantidad: partida?.cantidad, valor_unitario: partida?.valor_unitario
                }))
            };
            facturaId = huellaCorreccion(factura);
            await conCorreccionTaller('factura', facturaId, registro => {
                registro.factura ??= { ...factura, registrada: new Date().toISOString() };
            });
        }

        // El proveedor se busca por RFC (la prueba dura del CFDI) y si no, por nombre.
        let proveedor = null;
        if (proveedor_rfc) proveedor = await Proveedor.findOne({ where: { rfc: proveedor_rfc } });
        if (!proveedor && proveedor_nombre) {
            const todos = await Proveedor.findAll({ attributes: ['id', 'nombre'] });
            const buscado = normalizarTexto(proveedor_nombre);
            proveedor = todos.find(p => normalizarTexto(p.nombre) === buscado) || null;
        }

        const resultado = { uuid, proveedor: proveedor?.nombre || null, actualizados: 0, sin_cruce: 0, unidad_distinta: 0 };

        // 11-dic-2026 · Devolver los precios que quedaron pendientes de revisión.
        if (respetarEdicionesManuales()) resultado.diferencias = [];

        for (const partida of partidas) {
            const precio = parseFloat(partida.valor_unitario) || 0;
            if (precio <= 0) { resultado.sin_cruce += 1; continue; }

            let articulo = null;

            // 1) Por código del proveedor
            const codigo = String(partida.codigo || '').trim();
            if (proveedor && codigo) {
                const rel = await ArticuloProveedor.findOne({
                    where: { proveedor_id: proveedor.id, sku_proveedor: codigo }
                });
                if (rel) articulo = await Articulo.findByPk(rel.articulo_id);
            }

            // 2) Por nombre exacto del artículo
            if (!articulo) {
                const buscado = normalizarTexto(partida.descripcion);
                if (buscado.length >= 4) {
                    const candidatos = await Articulo.findAll({ where: { activo: true }, attributes: ['id', 'nombre', 'unidad', 'costo_unitario'] });
                    const iguales = candidatos.filter(a => normalizarTexto(a.nombre) === buscado);
                    if (iguales.length === 1) articulo = await Articulo.findByPk(iguales[0].id);
                }
            }

            if (!articulo) { resultado.sin_cruce += 1; continue; }

            // 3) La unidad tiene que ser la misma o el precio es de otra cosa.
            const uFactura = normalizarTexto(partida.unidad);
            const uArticulo = normalizarTexto(articulo.unidad);
            if (uFactura && uArticulo && uFactura !== uArticulo
                && !uFactura.startsWith(uArticulo.slice(0, 3)) && !uArticulo.startsWith(uFactura.slice(0, 3))) {
                resultado.unidad_distinta += 1;
                continue;
            }

            // 11-dic-2026 · Comparar con la corrección del artículo y con la de este proveedor.
            const cambio = await conCorreccionTaller('costo', articulo.id, async (registro, transaction) => {
                let huella, evidencia;
                if (registro) {
                    await articulo.reload({ transaction, lock: transaction.LOCK.UPDATE });
                    evidencia = {
                        origen: 'factura', facturaId, uuid: uuid ?? null, fechaFactura: fecha ?? null,
                        articuloId: articulo.id, proveedorId: proveedor?.id ?? null,
                        proveedor: { nombre: proveedor_nombre ?? null, rfc: proveedor_rfc ?? null },
                        partida: { descripcion: partida.descripcion, codigo, unidad: partida.unidad, cantidad: partida.cantidad, precio }
                    };
                    huella = huellaCorreccion(evidencia);
                    registro.facturas ??= {};
                    if (registro.facturas[huella]) return registro.facturas[huella];
                    const correcciones = [registro.manual, registro.proveedores?.[proveedor?.id]]
                        .filter(manual => manual && !facturaEsPosterior(fecha, manual));
                    if (correcciones.length) {
                        const propuesta = dejarPropuesta(registro, huella, {
                            ...evidencia, costoActual: articulo.costo_unitario, correcciones
                        });
                        return registro.facturas[huella] = { aplicada: false, propuesta };
                    }
                }
                // Precio del proveedor (se crea la relación si no existía) y costo del artículo,
                // que es el que la orden de compra usa para calcular su total.
                if (proveedor) {
                    const [rel] = await ArticuloProveedor.findOrCreate({
                        where: { articulo_id: articulo.id, proveedor_id: proveedor.id },
                        defaults: { articulo_id: articulo.id, proveedor_id: proveedor.id, costo_unitario: precio, sku_proveedor: codigo || null },
                        ...(transaction ? { transaction } : {})
                    });
                    await rel.update({ costo_unitario: precio, ...(codigo && !rel.sku_proveedor ? { sku_proveedor: codigo } : {}) }, transaction ? { transaction } : undefined);
                }
                await articulo.update({ costo_unitario: precio }, transaction ? { transaction } : undefined);
                if (registro) registro.facturas[huella] = { ...evidencia, aplicada: true, registrada: new Date().toISOString() };
                return { aplicada: true };
            });
            if (cambio.aplicada) resultado.actualizados += 1;
            else resultado.diferencias.push(cambio.propuesta);
        }

        console.log(`🏷️ Costos de ${resultado.proveedor || proveedor_nombre || 'proveedor'}: ${resultado.actualizados} actualizados, ${resultado.sin_cruce} sin cruce`);
        res.json({ success: true, data: resultado });

    } catch (error) {
        console.error('Error al guardar costos de factura:', error);
        res.status(500).json({ success: false, message: 'Error al guardar costos', error: error.message });
    }
});

/**
 * GET /api/avisos-whatsapp/produccion/agenda?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
 * Proyectos con fecha de INSTALACIÓN en ese rango y qué les falta de producción.
 *
 * La fecha del calendario (`fecha_limite`) es el día en que el proyecto SE VA a instalar, así
 * que producción tiene que haberlo entregado el día anterior. El bot contable usa esto para
 * los recordatorios del grupo de PRODUCCIÓN: de aquí saca qué falta, no lo adivina.
 *
 * Solo lectura: no cambia nada del proyecto.
 */
router.get('/produccion/agenda', async (req, res) => {
    try {
        const { desde, hasta, fresco } = req.query;
        if (!desde || !hasta) {
            return res.status(400).json({ success: false, message: 'Faltan las fechas desde/hasta' });
        }

        // El calendario se mueve durante el día: un proyecto que en la mañana se instalaba
        // mañana, a mediodía ya se recorrió. Antes de avisar al grupo se relee la hoja, para
        // no mandar un recordatorio de algo que ya cambió. La sincronización automática corre
        // cada 5 minutos; esto es la pasada de más que se hace justo antes de hablar.
        let sincronizado = false;
        let lecturas;
        if (fresco === '1' || fresco === 'true') {
            try {
                const { sincronizarSheetsAutomatico } = await import('../jobs/sincronizarSheets.job.js');
                const resultado = await sincronizarSheetsAutomatico();
                // 10-dic-2026 · El éxito operativo se informa aunque falte la lectura histórica.
                lecturas = resultado.lecturas;
                sincronizado = lecturas ? lecturas.pedidos === 'leido' && lecturas.libro === 'leido' && lecturas.agenda === 'leida' : true;
            } catch (e) {
                // Que la hoja falle no deja al grupo sin aviso: se responde con lo que hay en
                // la base y se dice que no se pudo releer.
                console.error('No se pudo releer el calendario antes de la agenda:', e.message);
            }
        }

        // La fecha que manda es la del CALENDARIO de instalaciones cuando va antes que la col D
        // (la misma regla del dashboard). Antes solo se miraba la col D y un proyecto adelantado
        // en el calendario (CLIENTE A, 21-sep) nunca entraba a los recordatorios.
        const proyectos = await proyectosAbiertos();
        let fechas = null;
        let calendarioLeido = false;
        try {
            // 10-dic-2026 · Durante el corte la hoja faltante no invalida las citas de Operación.
            if (taller2027SinDrive()) {
                // 11-dic-2026 · La misma lectura trae el mes completo para ver retiros de MTO.
                const lectura = await leerCitasDelCorte(undefined, undefined, { incluirMesAnterior: true });
                fechas = resolverFechasInstalacion(proyectos, lectura.citas, undefined, { citasAnteriores: lectura.citasAnteriores });
                if (lectura.falloHistorico) await recuperarFechasHistoricas(proyectos, fechas);
                calendarioLeido = lectura.agendaLeida || !lectura.falloHistorico;
            } else {
                // El mes anterior solo sirve para ver retiros; si no se puede leer, el MTO no se pregunta.
                const citasAnteriores = await leerCitasMesAnterior().catch(() => []);
                fechas = resolverFechasInstalacion(proyectos, await leerCitasCercanas(), undefined, { citasAnteriores });
                calendarioLeido = true;
            }
        } catch (e) {
            // Sin calendario se contesta con la col D, como antes: mejor un aviso con la fecha
            // del Índice que ninguno.
            console.error('No se pudo leer el calendario para la agenda:', e.message);
        }

        const agenda = proyectos
            .map(p => ({ p, fecha: fechas ? fechas.get(p.id)?.fecha : p.fecha_limite }))
            .filter(({ fecha }) => fecha && fecha >= desde && fecha <= hasta)
            .sort((x, y) => x.fecha.localeCompare(y.fecha) || x.p.nombre.localeCompare(y.p.nombre))
            .map(({ p, fecha }) => ({
                id: p.id,
                proyecto: p.nombre,
                fecha_instalacion: fecha,
                fecha_indice: p.fecha_limite,
                // (17-nov-2026) De dónde salió la fecha: 'calendario' = hay cita; 'indice' = no hay cita y quedó la col D
                // (fecha máxima, NO una instalación). null = no se pudo leer el calendario. CLIENTE L - TERRAZA
                // perdió su cita (el calendario dice ESTACIONAMIENTO) y cayó a la col D = hoy: Carla le preguntó a ENCARGADO A.
                fuente_fecha: fechas ? (fechas.get(p.id)?.fuente || null) : null,
                etapa_actual: p.etapa_actual,
                // MTO: a ENCARGADO A solo se le pregunta si ya hubo un retiro antes (ver huboRetiro).
                es_mto: String(p.tipo_proyecto || '').toUpperCase() === 'MTO' || /\bMTO\b/i.test(p.nombre || ''),
                retiro_previo: fechas?.get(p.id)?.retiroPrevio === true,
                // Campos nuevos (6-nov-2026): el tipo de la cita de ese día con el vocabulario único (RETIRO, CIMENTACION,
                // EXTENSIVO, MTO, GTIA o INSTALACION) y si la obra es EXTENSIVO en el Índice (columna J).
                tipo_cita: fechas?.get(p.id)?.tipoCita || tipoDeObra(p),
                es_extensivo: !!p.es_extensivo,
                // (10-nov-2026) Para la lista de pendientes de Diseño de Carla: lo pausado (congelado en el tablero) y el
                // tipo del Índice (GTIA/MTO no llevan diseño) no se le reportan al jefe.
                pausado: !!p.pausado,
                tipo_proyecto: p.tipo_proyecto || null,
                ...resumenProduccion(p),
                produccion_completado_en: p.produccion_completado_en
            }));

        res.json({ success: true, data: { agenda, sincronizado, calendarioLeido, ...(lecturas ? { lecturas } : {}) } });

    } catch (error) {
        console.error('Error al listar la agenda de producción:', error);
        res.status(500).json({ success: false, message: 'Error al listar la agenda', error: error.message });
    }
});

/**
 * GET /api/avisos-whatsapp/produccion/citas?fecha=YYYY-MM-DD
 * Las citas del calendario de ese día, tal como están escritas, con su horario.
 *
 * El bot contable lo usa para la confirmación del calendario: a PERSONA B se le pregunta por
 * TODAS las citas del día siguiente (instalaciones, MTO, garantías, retiros), no solo por lo
 * que pasa por producción, porque el calendario se confirma completo.
 *
 * Solo lectura: no cambia nada.
 */
router.get('/produccion/citas', async (req, res) => {
    try {
        const { fecha } = req.query;
        if (!fecha) return res.status(400).json({ success: false, message: 'Falta la fecha' });

        // Quién encabeza cada equipo, del apartado de DISTRIBUCIÓN DE EQUIPOS de la pestaña
        // del mes (ENCARGADO B, ENCARGADO C, ENCARGADO D…). El color de la celda de la hora dice de qué equipo
        // es la cita; aquí se le pone nombre y apellido a ese color.
        const MESES_TAB = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
            'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
        const responsables = new Map();
        const porColor = new Map();
        const claveColor = (c) => (c ? `${c.red},${c.green},${c.blue}` : '');
        const mesIdx = Number(String(fecha).slice(5, 7)) - 1;
        // Frente 03: el mes que sigue a DICIEMBRE es ENERO del año que viene (antes, el ENERO del mismo libro)
        const anioFecha = Number(String(fecha).slice(0, 4)) || new Date().getFullYear();
        for (const [mes, anioMes] of [[MESES_TAB[mesIdx], anioFecha], [MESES_TAB[(mesIdx + 1) % 12], mesIdx === 11 ? anioFecha + 1 : anioFecha]]) {
            try {
                const d = await obtenerDistribucionEquipos(mes, anioMes);
                for (const e of d?.data?.equipos || []) {
                    if (e.nombre && e.responsable && !responsables.has(e.nombre)) responsables.set(e.nombre, e.responsable);
                    // La tabla es la fuente: si un mes cambia el tono de un equipo, el color
                    // pintado ahí sigue siendo el mismo que el de sus citas.
                    const k = claveColor(e.color);
                    if (k && e.nombre && !porColor.has(k)) porColor.set(k, e.nombre);
                }
                if (responsables.size) break;
            } catch (e) {
                console.error(`No se pudo leer la distribución de equipos de ${mes}:`, e.message);
            }
        }

        const cercanas = await leerCitasCercanas();
        // ¿La obra de cada cita es EXTENSIVO en el Índice? Si la base da error o no contesta en 3 s, solo cuenta la palabra
        // de la celda (vuelta 1: Julia corta a los 20 s, y antes esta ruta no tocaba la base).
        const { esExtensivoDe, motivo: sinObras } = await extensivoDeCitaConTope(cercanas);
        if (sinObras) console.error('Citas del día: no se pudo cruzar con las obras (es_extensivo solo por la celda):', sinObras);
        const unico = vocabularioUnico();
        const citas = cercanas
            // Sin horario no es una cita: son las notas del calendario (ASUETO, "27 CUMPLE
            // PERSONA C", "CONTROL - C1"). Confirmar eso con el cliente no tiene sentido.
            .filter(c => c.fecha === fecha && c.nombre && c.hora)
            .map(c => {
                const nombre = String(c.nombre).trim();
                const cliente = (c.cliente || '').trim();
                // La celda del calendario trae el cliente en el segundo renglón, y ahí es donde
                // suele decir de qué es la cita: "CLIENTE N" + "MTO".
                const completo = cliente ? `${nombre} / ${cliente}` : nombre;
                const equipo = c.equipoHora || porColor.get(claveColor(c.colorHora)) || null;
                return {
                    nombre,
                    cliente: cliente || null,
                    etiqueta: completo,
                    hora: c.hora || null,
                    // El equipo sale del color de la hora; sin color asignado todavía no se
                    // sabe quién va, y entonces no hay a quién nombrar.
                    equipo: equipo || null,
                    responsable: (equipo && responsables.get(equipo)) || null,
                    // `tipo` SIEMPRE es RETIRO, GTIA, MTO o INSTALACION, con la bandera apagada o encendida, y sin el producto
                    // de la obra (tipoAnteriorDeCita). `tipo_cita` y `es_extensivo` son nuevos (6-nov-2026): el contrato «tipo
                    // de cita v1», con el producto de la obra. Julia reparte con `tipo_cita` si viene; si no, con `tipo`.
                    ...tiposDeCitaDelDia(c, { esExtensivo: esExtensivoDe(c), unico }),
                    falla: c.equipoHora === 'FALLA'
                };
            });

        // El mismo proyecto puede aparecer en varias celdas del día (equipos distintos).
        const vistas = new Set();
        const unicas = citas.filter(c => {
            const k = `${c.nombre}|${c.hora || ''}`;
            if (vistas.has(k)) return false;
            vistas.add(k);
            return true;
        });

        res.json({ success: true, data: { fecha, citas: unicas } });
    } catch (error) {
        console.error('Error al listar las citas del día:', error);
        res.status(500).json({ success: false, message: 'Error al listar las citas', error: error.message });
    }
});

/**
 * GET /api/avisos-whatsapp/produccion/tickets-abiertos?proyectos=A|B
 *
 * Los tickets que almacén (ENCARGADO A) no ha cerrado (pendiente/aprobado, de proyectos
 * abiertos). Con `proyectos` (separados por |) solo los de esos proyectos: el bot
 * contable pregunta a las 16:00 por los que se instalan mañana.
 *
 * Solo lectura: no cambia nada.
 */
router.get('/produccion/tickets-abiertos', async (req, res) => {
    try {
        const filtro = String(req.query.proyectos || '').split('|').map(x => x.trim()).filter(Boolean);

        const pedidos = await Movimiento.findAll({
            where: { tipo: 'pedido', estado: { [Op.in]: ['pendiente', 'aprobado'] } },
            attributes: ['id', 'ticket_id', 'proyecto', 'estado', 'fecha_hora'],
            include: [
                { model: Equipo, as: 'equipo', attributes: ['nombre'] },
                { model: DetalleMovimiento, as: 'detalles', attributes: ['dispersado'] }
            ],
            order: [['fecha_hora', 'ASC']]
        });

        const nombresAbiertos = await getNombresProyectosAbiertos();
        const tickets = pedidos
            .filter(p => pedidoEsDeProyectoAbierto(p.proyecto, nombresAbiertos))
            .map(p => {
                const total = p.detalles?.length || 0;
                const surtidos = (p.detalles || []).filter(d => d.dispersado).length;
                return {
                    ticket_id: p.ticket_id,
                    proyecto: p.proyecto || p.equipo?.nombre || 'Sin proyecto',
                    // El nombre del proyecto de la agenda con el que se cruzó (si se pidió filtro)
                    proyecto_agenda: filtro.find(f => p.proyecto && mismosProyectos(p.proyecto, f)) || null,
                    estado: p.estado,
                    fecha: new Date(p.fecha_hora).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }),
                    progreso: total ? Math.round((surtidos / total) * 100) : 0
                };
            })
            .filter(t => !filtro.length || t.proyecto_agenda);

        res.json({ success: true, data: { total: tickets.length, tickets } });
    } catch (error) {
        console.error('Error al listar tickets abiertos para el aviso:', error);
        res.status(500).json({ success: false, message: 'Error al listar los tickets abiertos', error: error.message });
    }
});

export default router;
