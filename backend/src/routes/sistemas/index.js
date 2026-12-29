/**
 * Puertas entre sistemas de Planta (D2, D3, B8 · PLA-13; plan final §7 y CONTRATO-V2 del Inicio).
 *
 *   GET /api/inicio3g/v1/salud        alcance «inicio.leer»  config, banderas, piezas y conteos de la terminal (A4)
 *   GET /api/inicio3g/v1/pendientes   alcance «inicio.leer»  órdenes por autorizar y solicitudes de cambio (D2)
 *   GET /api/inicio3g/v1/resumen      alcance «inicio.leer»  números para «El negocio»
 *   GET /api/inicio3g/v1/agenda       alcance «inicio.leer»  los avisos que Planta manda solo (D3, utils/agendaPlanta.js)
 *   GET /api/inicio3g/v1/metricas     alcance «inicio.leer»  peticiones, tiempos, fallas, errores y uso de la IA (29-dic-2026)
 *   GET /api/sistemas/v1/llaves       alcance «llaves.leer»  llaves y enlaces vivos, solo metadatos (B8; lo lee Cuentas 3G)
 *   GET /api/inicio3g/v1/llaves       el mismo de arriba (el contrato acepta los dos prefijos)
 *   POST /api/sistemas/v1/bitacora-avisos  alcance «bitacora.escribir»  avisos de Carla y Julia a Producción (B1 · PLA-14)
 *   GET /api/sistemas/v1/latidos      alcance «latidos.leer» (llave nueva de Ventas)  latido de la línea del contable (D1 · PLA-15)
 *   POST /api/sistemas/v1/ordenes/:folio/seguimiento  alcance «ordenes.seguimiento»  estados de la orden según Julia (C4 · PLA-16)
 *   POST /api/sistemas/v1/produccion/pronostico  alcance «produccion.pronostico»  el sí o el no de Producción (C7 · PLA-17)
 *   POST /api/sistemas/v1/proveedores/credito  alcance «proveedores.credito»  crédito y plazo de CTAS CRÉDITO (B3 · PLA-20)
 *   GET /api/sistemas/v1/proveedores  alcance «proveedores.credito»  la ficha maestra de proveedores para Julia (B3 · PLA-20)
 *   POST /api/sistemas/v1/almacen/solicitudes  alcance «almacen.solicitar»  pedidos de los encargados a Almacén (23-oct; origen «operacion»)
 *   POST /api/sistemas/v1/almacen/tickets/:folio/cerrar  alcance «almacen.tickets» o «almacen.solicitar»  Carla cierra el ticket que ENCARGADO A ya surtió (13-nov; tickets.js)
 *   GET  /api/sistemas/v1/almacen/por-recibir · POST /almacen/ordenes/:folio/recibir  alcance «almacen.recibir» (o los de arriba)
 *       Carla pregunta por lo que ya debió llegar y registra la entrada con la cantidad confirmada (12-dic; recepciones.js)
 *   GET /api/sistemas/v1/almacen/solicitudes   alcance «almacen.solicitar»  ?encargado= · el estado de esos pedidos para la tableta
 *   GET /api/sistemas/v1/produccion/cerradas   alcance «produccion.leer»  ?desde=&despuesDe= · obras que cerraron producción (Carla 3G, flujo C)
 *   GET /api/sistemas/v1/produccion/estado     alcance «produccion.leer»  ?obras=3G-AA-NNNN,… · ¿sigue cerrada? justo antes de llamar
 *   GET /api/sistemas/v1/salidas/contexto      alcance «produccion.leer»  ?obras=A|B · catálogo y salidas de la obra y sus parecidas (salidas.js)
 *   GET /api/sistemas/v1/produccion/en-curso   alcance «produccion.leer»  ?despuesDe= · el taller y su material para la llamada a Calidad (flujo A)
 *       (las tres: origen «operacion», la pareja Operación → Planta; formas de respuesta en produccion.js)
 *   GET /api/sistemas/v1/pendientes-planta  alcance «produccion.leer» o «inicio.leer»  pedidos de encargados sin atender,
 *       tickets de salida sin llegar a Drive y celdas del calendario que Planta no entiende, para el resumen diario de
 *       Operación (6-nov-2026, revisión punto 9 e; services/seguimientoPlanta.service.js › pendientesDePlanta)
 *   POST /api/sistemas/v1/produccion/reabrir-manufactura  alcance «produccion.reabrir»  { proyecto, motivo? } · regresa a
 *       producción la Manufactura de una obra en Preparado, solo si su instalación es FALLA en el calendario (11-nov-2026;
 *       la acción de Sofía, services/reaperturaManufactura.service.js)
 *   GET /api/sistemas/v1/produccion/preparados  alcance «produccion.leer» o «produccion.reabrir»  ?q= · las obras en
 *       Preparado, buscadas por el nombre que dicta PERSONA A (tolera acentos, romanos y una letra de error), con su falla del
 *       calendario y si se pueden reabrir con las reglas de arriba (12-nov-2026; Sofía la lee antes de proponer la orden;
 *       forma de la respuesta en preparados.js)
 *   POST /api/sistemas/v1/calidad/sugerencias  alcance «calidad.sugerir»  lo que dijo la llamada de las 16:00 a Calidad
 *       (28-oct; origen «operacion»). Solo con PANEL_CALIDAD: apagada responde 404 como cualquier puerta que no existe.
 *   23-dic-2026 · Consultas de Planta con PUERTA_CONECTOR=1, origen «conector» y alcance «conector.leer».
 *   Bajo /api/sistemas/v1/conector, los POST solo buscan y no piden Idempotency-Key.
 *     POST /inventario/buscar · /compras/buscar · /produccion/buscar
 *     GET /compras/:id · /compras/:id/archivo · /movimientos · /produccion/:id/archivos · /produccion/:id/contenido
 *     «conector.dinero» permite ver importes y descargar el PDF de compra. Las listas traen 50 por página.
 *
 * Cómo se entra (igual en los cinco sistemas):
 *   - «Authorization: Bearer <llave>» y «X-3G-Origen: <sistema>» (inicio, cuentas, finanzas, ventas…).
 *   - Planta guarda solo la HUELLA SHA-256 de cada llave y sus alcances, en variables de Railway:
 *       LLAVE_ENTRANTE_<ORIGEN>_SHA256=<64 hex>      ALCANCES_<ORIGEN>=inicio.leer,llaves.leer
 *   - Comparación en tiempo constante. Sin llaves, o sin la de ese origen: 503 «puerta sin configurar» (rutas nuevas:
 *     cerradas desde el primer día no tumban nada). Llave u origen que no corresponden: 401. Sin el alcance: 403.
 *   - 60 peticiones por minuto por origen (429 con Retry-After). Registro de hora, origen, ruta, código y duración;
 *     sin IP, sin llaves y sin contenido.
 *   - Por /api/inicio3g/v1 nadie escribe: cualquier método que no sea GET responde 405.
 *   - Las escrituras de /api/sistemas/v1 (PLA-14; llegan también en PLA-16, PLA-17 y PLA-20) exigen Idempotency-Key, que se
 *     recuerda 7 días (tabla idempotencia_sistemas): la misma llave con el mismo cuerpo devuelve la misma respuesta sin
 *     volver a escribir; con otro cuerpo, 409.
 *   - Errores { "error": "texto" }; fechas ISO con la zona de México; dinero { monto, moneda: "MXN" }; listas de 50
 *     como máximo. Ninguna respuesta trae una llave, un código, una contraseña ni una huella.
 *   - Va montado en server.js ANTES de las rutas con sesión (ninguna de estas pasa por verificarToken).
 */
import crypto from 'crypto';
import express from 'express';
import { Op } from 'sequelize';
import { sequelize } from '../../config/database.js';
import LlaveSistema from '../../models/LlaveSistema.js';
import Idempotencia from '../../models/Idempotencia.js';
import { cuerpoSalud, isoMexico, puertaConector } from '../../utils/revisarConfig.js';
// 23-dic-2026 · El Conector comparte la autenticación y el cupo de las demás puertas.
import { prepararConector, rutasConector } from './conector.js';
// 11-dic-2026 · Dirección ve la lista y el destino de la salida que espera autorización.
import { esSolicitudSalidaSinTicket, nombreDestinoSalida, salidaSinTicketActiva } from '../../utils/salidaSinTicket.js';
import { registrarBitacora } from './bitacora.js';
import { leerLatidos } from './latidos.js';
import { registrarSeguimiento } from './ordenes.js';
import { registrarPronostico } from './pronostico.js';
import { ALCANCE_PROVEEDORES, recibirCredito, leerProveedores } from './proveedores.js';
import { ALCANCE_ALMACEN, registrarSolicitudAlmacen, listarSolicitudesAlmacen, TEXTO_TIPO } from './almacen.js';
import { ALCANCE_TICKETS, cerrarTicket } from './tickets.js';
import { ALCANCE_RECIBIR, leerPorRecibir, recibirPorLlamada } from './recepciones.js';
import { ALCANCE_CIERRE, ALCANCE_CAMPANA, cerrarEtapa, marcarCampana, corregirCampana } from './juntaCierres.js';
import { ALCANCE_PRODUCCION, leerCerradas, leerEstado, leerEnCurso } from './produccion.js';
import { leerPreparados } from './preparados.js';
import { leerContextoSalidas } from './salidas.js';
import { leerEtapas, esCierreDeSofia, cerrarEtapaSofia } from './etapasSofia.js';
import { panelCalidad } from '../../utils/banderasCalidad.js';
import { recibirSugerencias } from '../../services/calidad.service.js';
import { medidor } from '../../utils/medicion.js';

export const ALCANCE_CALIDAD = 'calidad.sugerir';
export const ALCANCE_REABRIR = 'produccion.reabrir';

export const PREFIJO_INICIO = '/api/inicio3g/v1';
export const PREFIJO_SISTEMAS = '/api/sistemas/v1';
// 23-dic-2026 · Identificar también las búsquedas que Express no pudo interpretar.
export const PREFIJO_CONECTOR = `${PREFIJO_SISTEMAS}/conector`;
export function errorCuerpoConector(err, req, res, next) {
    if (!err.type || err.status < 400 || err.status >= 500) return next(err);
    req.errorCuerpoConector = err.status;
    next();
}

const LIMITE_POR_MINUTO = 60;
const ESPERA_BASE_MS = 2000; // la respuesta completa debe tardar menos de 3 s
const MAX_LISTA = 50;
const DIA_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCIA_MS = 7 * DIA_MS;

const sha256 = (texto) => crypto.createHash('sha256').update(String(texto), 'utf8').digest();
const frontend = () => (process.env.FRONTEND_URL || 'https://inventario-3-g.vercel.app').replace(/\/+$/, '');
const dinero = (v) => ({ monto: Math.round((Number.parseFloat(v) || 0) * 100) / 100, moneda: 'MXN' });
const pesos = (v) => `$${(Number.parseFloat(v) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Llaves entrantes (solo huellas) y sus alcances, de las variables de entorno. */
export const leerRegistro = (env = process.env) => {
    const registro = new Map();
    for (const [nombre, valor] of Object.entries(env)) {
        const m = /^LLAVE_ENTRANTE_([A-Z0-9_]+)_SHA256$/.exec(nombre);
        if (!m) continue;
        const origen = m[1].toLowerCase().replace(/_/g, '-');
        const huella = String(valor || '').trim().toLowerCase();
        const alcances = String(env[`ALCANCES_${m[1]}`] || '').split(/[\s,]+/).map((a) => a.trim()).filter(Boolean);
        // 23-dic-2026 · Las variables vacías no deben dar de alta al Conector.
        if (origen === 'conector' && (!huella || !alcances.length)) continue;
        registro.set(origen, { origen, huella: /^[0-9a-f]{64}$/.test(huella) ? Buffer.from(huella, 'hex') : null, alcances });
    }
    return registro;
};

const error = (res, codigo, texto, extra = {}) => res.status(codigo).set(extra).json({ error: texto });

// ---------- Uso de cada llave (para /llaves: creada y último uso), sin la llave ni su huella ----------
const usoEnMemoria = new Map();
const anotarUso = (entrada) => {
    const ahora = new Date();
    usoEnMemoria.set(entrada.origen, ahora);
    const marca = crypto.createHash('sha256').update(entrada.huella).digest('hex').slice(0, 12);
    const alcances = entrada.alcances.join(',');
    (async () => {
        const fila = await LlaveSistema.findOne({ where: { origen: entrada.origen } });
        if (!fila) await LlaveSistema.create({ origen: entrada.origen, marca, alcances, creada: ahora, ultimo_uso: ahora, usos: 1 });
        else if (fila.marca !== marca) await fila.update({ marca, alcances, creada: ahora, ultimo_uso: ahora, usos: 1 });
        else await fila.update({ alcances, ultimo_uso: ahora, usos: fila.usos + 1 });
    })().catch(() => { /* el registro de uso nunca tumba la puerta */ });
};

/**
 * Intermediario de la llave por origen. Deja en req.puerta = { origen, alcances }.
 * `registro` se lee una vez al crear las puertas (las variables cambian al reiniciar, como en Railway).
 */
export const autenticarPuerta = (registro, { ventanas = new Map() } = {}) => (req, res, next) => {
    const origen = String(req.get('X-3G-Origen') || '').trim().toLowerCase();
    req.puertaOrigen = origen;
    const llave = (/^Bearer\s+(.+)$/i.exec(req.get('Authorization') || '') || [])[1];
    if (!registro.size) return error(res, 503, 'Puerta sin configurar: Planta todavía no tiene llaves de otros sistemas.');
    if (!origen || !llave) return error(res, 401, 'Falta la llave o el origen (Authorization y X-3G-Origen).');
    if (!/^[a-z0-9-]{2,30}$/.test(origen)) return error(res, 401, 'Origen no válido.');
    const entrada = registro.get(origen);
    if (!entrada || !entrada.huella || !entrada.alcances.length) return error(res, 503, `Puerta sin configurar para «${origen}».`);
    if (!crypto.timingSafeEqual(sha256(String(llave).trim()), entrada.huella)) return error(res, 401, 'Llave no válida.');
    // 60 por minuto por origen (ventana fija de un minuto)
    const ahora = Date.now();
    const v = ventanas.get(origen);
    if (!v || ahora - v.desde >= 60000) ventanas.set(origen, { desde: ahora, cuenta: 1 });
    else if (++v.cuenta > LIMITE_POR_MINUTO) {
        return error(res, 429, 'Demasiadas peticiones de este sistema; intenta de nuevo en un minuto.', { 'Retry-After': String(Math.ceil((60000 - (ahora - v.desde)) / 1000)) });
    }
    anotarUso(entrada);
    req.puerta = { origen, alcances: entrada.alcances };
    return next();
};

export const exigirAlcance = (alcance) => (req, res, next) => (req.puerta?.alcances.includes(alcance)
    ? next()
    : error(res, 403, `Esta llave no tiene el alcance «${alcance}».`));
/** Basta con uno de esos alcances (la puerta de pendientes la leen Operación y el Inicio con las llaves que ya tienen). */
export const exigirAlgunAlcance = (alcances) => (req, res, next) => (alcances.some((a) => req.puerta?.alcances.includes(a))
    ? next()
    : error(res, 403, `Esta llave no tiene el alcance «${alcances.join('» ni «')}».`));

/**
 * Escrituras entre sistemas: Idempotency-Key obligatoria y recordada 7 días por origen y ruta.
 * Las tareas que agreguen escrituras (PLA-14, PLA-16, PLA-17, PLA-20) las montan detrás de esto.
 */
let ultimaLimpieza = 0;
export const idempotente = async (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const clave = String(req.get('Idempotency-Key') || '').trim();
    if (!clave || clave.length > 200) return error(res, 400, 'Falta la cabecera Idempotency-Key: las escrituras entre sistemas la exigen.');
    const origen = req.puerta?.origen || '—';
    const ruta = `${req.method} ${req.originalUrl.split('?')[0]}`.slice(0, 200);
    const huella = sha256(JSON.stringify(req.body ?? null)).toString('hex');
    const ahora = new Date();
    try {
        if (Date.now() - ultimaLimpieza > 60 * 60 * 1000) {
            ultimaLimpieza = Date.now();
            await Idempotencia.destroy({ where: { vence: { [Op.lte]: ahora } } });
        }
        const previa = await Idempotencia.findOne({ where: { origen, clave, ruta } });
        if (previa && new Date(previa.vence) > ahora) {
            if (previa.huella_cuerpo !== huella) return error(res, 409, 'Esa Idempotency-Key ya se usó con otro contenido.');
            if (previa.estado_http == null) return error(res, 409, 'Esa escritura todavía se está procesando; intenta de nuevo en unos segundos.');
            res.set('Idempotent-Replayed', 'true');
            return res.status(previa.estado_http).json(previa.respuesta);
        }
        if (previa) await previa.destroy(); // vencida: se puede volver a usar
        const registro = await Idempotencia.create({ origen, clave, ruta, huella_cuerpo: huella, vence: new Date(ahora.getTime() + IDEMPOTENCIA_MS) });
        const json = res.json.bind(res);
        res.json = (cuerpo) => {
            const estado = res.statusCode;
            // Un error del servidor no se recuerda: el otro sistema puede reintentar con la misma llave.
            (estado >= 500 ? registro.destroy() : registro.update({ estado_http: estado, respuesta: cuerpo ?? null })).catch(() => {});
            return json(cuerpo);
        };
        return next();
    } catch (e) {
        if (e?.name === 'SequelizeUniqueConstraintError') return error(res, 409, 'Esa escritura todavía se está procesando; intenta de nuevo en unos segundos.');
        console.error('[puerta] idempotencia:', e.message);
        return error(res, 503, 'No se pudo registrar la escritura; intenta de nuevo.');
    }
};

// ---------- Piezas extra de /salud (las que piden la base) ----------
const conTope = (promesa, ms) => {
    let t;
    return Promise.race([promesa, new Promise((_, mal) => { t = setTimeout(() => mal(new Error('tiempo')), ms); })]).finally(() => clearTimeout(t));
};
let baseMalDesde = null;
const piezasConBase = async () => {
    const piezas = [];
    const t0 = Date.now();
    try {
        await conTope(sequelize.query('SELECT 1'), ESPERA_BASE_MS);
        baseMalDesde = null;
        piezas.push({ id: 'base', nombre: 'Base de datos de Planta', estado: 'ok', mensaje: `Responde (${Date.now() - t0} ms)` });
    } catch (e) {
        if (!baseMalDesde) baseMalDesde = new Date();
        piezas.push({ id: 'base', nombre: 'Base de datos de Planta', estado: 'mal', mensaje: e?.message === 'tiempo' ? `No respondió en ${ESPERA_BASE_MS / 1000} s` : 'No responde', desde: isoMexico(baseMalDesde) });
        return piezas; // sin base no tiene caso preguntar por la cola
    }
    // La cola de avisos que recoge Julia (la línea del contable): si hay avisos que esperan de más, Julia no los está recogiendo.
    try {
        const { ventanaAvisos, dentroDeHorario } = await import('../../utils/horarioAvisos.js');
        const ventana = ventanaAvisos();
        const [[c]] = await conTope(sequelize.query(
            `SELECT COUNT(*)::int AS pendientes, MIN(created_at) AS mas_viejo,
                    COUNT(*) FILTER (WHERE estado = 'error' AND updated_at > NOW() - INTERVAL '24 hours')::int AS errores
               FROM avisos_whatsapp WHERE estado IN ('pendiente', 'error') AND (estado = 'error' OR intentos < 5)`
        ), ESPERA_BASE_MS);
        const espera = c.mas_viejo ? Date.now() - new Date(c.mas_viejo).getTime() : 0;
        const enHorario = dentroDeHorario(new Date(), ventana);
        let pieza = { id: 'cola-avisos', nombre: 'Avisos de Planta a WhatsApp (la cola que recoge Julia)', estado: 'ok', mensaje: c.pendientes ? `${c.pendientes} por salir` : 'Al día' };
        if (c.pendientes && !enHorario) pieza.mensaje = `${c.pendientes} esperan al horario (HORARIO_AVISOS)`;
        else if (c.pendientes && espera > 10 * 60000) {
            pieza = { ...pieza, estado: 'aviso', mensaje: `${c.pendientes} sin recoger; el más viejo espera desde hace ${Math.round(espera / 60000)} min`, desde: isoMexico(new Date(c.mas_viejo)) };
        }
        if (c.errores) pieza = { ...pieza, estado: pieza.estado === 'ok' ? 'aviso' : pieza.estado, mensaje: `${pieza.mensaje} · ${c.errores} no salieron en 24 h` };
        piezas.push(pieza);
    } catch (e) {
        piezas.push({ id: 'cola-avisos', nombre: 'Avisos de Planta a WhatsApp (la cola que recoge Julia)', estado: 'aviso', mensaje: 'No se pudo revisar la cola' });
    }
    // 27-oct: los tickets de salida que el servidor sube solos a la carpeta de Drive del proyecto
    try {
        const { piezaTicketsDrive } = await import('../../services/ticketDrive.service.js');
        const pieza = await piezaTicketsDrive({ tope: (p) => conTope(p, ESPERA_BASE_MS) });
        if (pieza) piezas.push(pieza);
    } catch { /* sin pieza */ }
    // De dónde salen los festivos (PLA-07)
    try {
        const { estadoCalendarioLaboral } = await import('../../utils/calendarioLaboral.js');
        const cal = estadoCalendarioLaboral();
        piezas.push(!cal.operacionConfigurada
            ? { id: 'festivos', nombre: 'Días festivos', estado: 'ok', mensaje: 'Solo los oficiales (Operación sin conectar)' }
            : cal.leidoEn
                ? { id: 'festivos', nombre: 'Días festivos', estado: 'ok', mensaje: `Oficiales y ${cal.festivosNegocio} del negocio (Operación)` }
                : { id: 'festivos', nombre: 'Días festivos', estado: 'aviso', mensaje: 'No se ha podido leer el calendario de Operación: solo los oficiales' });
    } catch { /* sin pieza */ }
    // Frente 03: las obras de 2027 desde los pedidos de Operación (solo con TALLER_OBRAS_DESDE_OPERACION). Frente 09: con
    // TALLER_LIBRO_OBRAS dice también lo que hizo el libro, o avisa si Operación no manda el bloque «libro».
    try {
        const { piezaObrasOperacion } = await import('../../services/obrasOperacion.service.js');
        const pieza = piezaObrasOperacion();
        if (pieza) piezas.push(pieza);
    } catch { /* sin pieza */ }
    // Etapa T (4-dic-2026): la agenda de instalaciones de Operación (solo con TALLER_AGENDA_OPERACION no apagada): la
    // última lectura, el ensayo, si el corte de la puerta es el de TALLER_AGENDA_DESDE y si llegó la tabla de equipos.
    try {
        const { piezaAgendaOperacion } = await import('../../services/agendaOperacion.service.js');
        const pieza = piezaAgendaOperacion();
        if (pieza) piezas.push(pieza);
    } catch { /* sin pieza */ }
    // Frente 03: el CALENDARIO y la carpeta PRODUCCION del año en curso (solo aparece si falta alguno; el ÍNDICE no, en 2027
    // no habrá). Solo los nombres de las variables, nunca los identificadores. Etapa T: con la agenda de Operación
    // encendida para ENERO de ese año, el CALENDARIO no falta (no habrá hoja de ese año).
    try {
        const { idDelAnio, VARIABLES, fuenteDelMes } = await import('../../utils/aniosTaller.js');
        const anio = new Date().getFullYear();
        const deLaAgenda = (t) => t === 'calendario' && fuenteDelMes(anio, 1) === 'operacion';
        const faltan = ['calendario', 'produccion'].filter((t) => !idDelAnio(t, anio) && !deLaAgenda(t)).map((t) => VARIABLES[t]);
        if (faltan.length) piezas.push({ id: 'anio-taller', nombre: `Hojas y carpetas de ${anio}`, estado: 'aviso', mensaje: `Falta ${anio} en ${faltan.join(' y ')}: se enseña vacío` });
    } catch { /* sin pieza */ }
    return piezas;
};

// ---------- /pendientes (D2) ----------
const TITULO_CAMBIO = {
    cambio_ubicacion: 'Autorizar un cambio de ubicación',
    entrada_stock: 'Autorizar una entrada de material',
    salida_stock: 'Autorizar una salida de material',
    crear_articulo: 'Autorizar un artículo nuevo',
    desactivar_articulo: 'Autorizar que se desactive un artículo',
    reactivar_articulo: 'Autorizar que se reactive un artículo',
    cambio_codigo: 'Autorizar un cambio de código'
};
const PUESTOS = ['dir', 'oficina', 'asesor', 'supervisor', 'conta', 'almacen', 'compras', 'diseno'];

export const pendientesPlanta = async ({ puesto = null } = {}) => {
    const { OrdenCompra, Proveedor, SolicitudCambio, Articulo, Usuario } = await import('../../models/index.js');
    const { cancelacionProgramadaEncendida } = await import('../../controllers/ordenesCompra.controller.js');
    const ahora = Date.now();
    const lista = [];
    if (!puesto || ['dir', 'compras'].includes(puesto)) {
        const ordenes = await OrdenCompra.findAll({
            where: { estado: 'pendiente_aprobacion' },
            attributes: ['id', 'ticket_id', 'total_estimado', 'created_at'],
            include: [{ model: Proveedor, as: 'proveedor', attributes: ['nombre'], required: false }],
            order: [['created_at', 'ASC'], ['id', 'ASC']],
            limit: MAX_LISTA
        });
        for (const o of ordenes) {
            const dias = (ahora - new Date(o.created_at).getTime()) / DIA_MS;
            lista.push({
                id: `planta-oc-${String(o.ticket_id || o.id).toLowerCase().replace(/^oc-/, '')}`,
                titulo: `Aprobar la orden de compra ${o.ticket_id}`,
                detalle: `${o.proveedor?.nombre || 'Sin proveedor'} · ${pesos(o.total_estimado)}`,
                monto: dinero(o.total_estimado),
                urgencia: dias >= 2 ? 'alta' : 'media',
                hora: null,
                // La regla de los 3 días solo es un plazo real con la cancelación programada (D6 · PLA-18).
                vence: cancelacionProgramadaEncendida() ? isoMexico(new Date(new Date(o.created_at).getTime() + 3 * DIA_MS)) : null,
                desde: isoMexico(new Date(o.created_at)),
                etapa: 'material',
                area: 'Compras',
                fuente: 'planta',
                tipo: 'orden',
                obra: null,
                persona: null,
                accion: 'Aprobar',
                responder: { si: 'Sí', no: 'No' },
                url: `${frontend()}/ordenes-compra?orden=${encodeURIComponent(o.ticket_id)}`,
                puestos: ['dir', 'compras']
            });
        }
    }
    if (!puesto || puesto === 'dir') {
        const cambios = await SolicitudCambio.findAll({
            where: { estado: 'pendiente' },
            // 11-dic-2026 · El detalle de la salida usa el nombre guardado y distingue las solicitudes sin artículo único.
            attributes: ['id', 'tipo', 'payload', 'created_at', 'snapshot', 'articulo_id'],
            include: [
                { model: Articulo, as: 'articulo', attributes: ['nombre'], required: false },
                { model: Usuario, as: 'solicitante', attributes: ['nombre'], required: false }
            ],
            order: [['created_at', 'ASC'], ['id', 'ASC']],
            limit: MAX_LISTA
        });
        for (const c of cambios) {
            // 11-dic-2026 · El detalle de varios artículos solo se muestra con la salida sin ticket habilitada.
            const salidaSinTicket = salidaSinTicketActiva() && esSolicitudSalidaSinTicket(c);
            const n = salidaSinTicket && Array.isArray(c.payload.articulos) ? c.payload.articulos.length : 0;
            const detalle = salidaSinTicket
                ? `Salida sin ticket · ${n} ${n === 1 ? 'artículo' : 'artículos'} · ${c.snapshot?.destino || nombreDestinoSalida(c.payload)}`
                : c.articulo?.nombre || c.payload?.nombre || 'Artículo';
            lista.push({
                id: `planta-cambio-${c.id}`,
                titulo: TITULO_CAMBIO[c.tipo] || 'Autorizar un cambio en el inventario',
                detalle: `${detalle}${c.solicitante?.nombre ? ` · lo pidió ${c.solicitante.nombre}` : ''}`,
                urgencia: 'media',
                hora: null,
                vence: null,
                desde: isoMexico(new Date(c.created_at)),
                etapa: null,
                area: 'Almacén',
                fuente: 'planta',
                tipo: 'decision',
                obra: null,
                persona: null,
                accion: 'Autorizar',
                responder: { si: 'Sí', no: 'No' },
                url: `${frontend()}/solicitudes-cambio`,
                puestos: ['dir']
            });
        }
    }
    // 23-oct: los pedidos de los encargados que Almacén aún no atiende
    if (!puesto || ['dir', 'almacen'].includes(puesto)) {
        try {
            const { default: SolicitudAlmacen } = await import('../../models/SolicitudAlmacen.js');
            const pedidos = await SolicitudAlmacen.findAll({ where: { estado: 'pendiente' }, order: [['created_at', 'ASC'], ['id', 'ASC']], limit: MAX_LISTA });
            for (const s of pedidos) {
                const urgente = s.para_fecha && s.para_fecha <= new Date(ahora + DIA_MS).toISOString().slice(0, 10);
                lista.push({
                    id: `planta-almacen-${s.id}`,
                    titulo: `${TEXTO_TIPO[s.tipo] || 'Pedido'} para ${s.encargado}`,
                    detalle: s.texto.length > 120 ? `${s.texto.slice(0, 117)}…` : s.texto,
                    urgencia: urgente ? 'alta' : 'media',
                    hora: null,
                    vence: s.para_fecha ? `${s.para_fecha}T09:00:00-06:00` : null,
                    desde: isoMexico(new Date(s.created_at)),
                    etapa: null,
                    area: 'Almacén',
                    fuente: 'planta',
                    tipo: 'tarea',
                    obra: s.obra_id || null,
                    persona: s.encargado,
                    accion: 'Surtir',
                    url: `${frontend()}/pedidos-encargados`,
                    puestos: ['dir', 'almacen']
                });
            }
        } catch { /* sin tabla todavía */ }
    }
    const peso = { alta: 0, media: 1, baja: 2 };
    lista.sort((a, b) => peso[a.urgencia] - peso[b.urgencia] || a.desde.localeCompare(b.desde));
    return { sistema: 'planta', generado: isoMexico(), pendientes: lista.slice(0, MAX_LISTA) };
};

// ---------- /resumen («El negocio») ----------
export const resumenPlanta = async ({ puesto = null } = {}) => {
    const { ProduccionProyecto, OrdenCompra, Movimiento, SolicitudCambio, SolicitudCompra } = await import('../../models/index.js');
    const F = frontend();
    const [enMaterial, enProduccion, porAutorizar, ticketsPorSurtir, cambios, solicitudes] = await Promise.all([
        ProduccionProyecto.count({ where: { etapa_actual: { [Op.in]: ['diseno', 'compras'] } } }),
        ProduccionProyecto.count({ where: { etapa_actual: 'produccion' } }),
        OrdenCompra.count({ where: { estado: 'pendiente_aprobacion' } }),
        Movimiento.count({ where: { tipo: 'pedido', estado: { [Op.in]: ['pendiente', 'aprobado'] } } }),
        SolicitudCambio.count({ where: { estado: 'pendiente' } }),
        SolicitudCompra.count({ where: { estado: 'pendiente' } })
    ]);
    const numero = {
        ordenes: { id: 'ordenes-por-autorizar', valor: porAutorizar, texto: porAutorizar === 1 ? 'orden de compra por autorizar' : 'órdenes de compra por autorizar', estado: porAutorizar ? 'aviso' : 'ok', url: `${F}/ordenes-compra` },
        tickets: { id: 'tickets-por-surtir', valor: ticketsPorSurtir, texto: ticketsPorSurtir === 1 ? 'ticket por surtir' : 'tickets por surtir', estado: 'ok', url: `${F}/pedidos-pendientes` },
        cambios: { id: 'cambios-por-autorizar', valor: cambios, texto: cambios === 1 ? 'cambio de inventario por autorizar' : 'cambios de inventario por autorizar', estado: cambios ? 'aviso' : 'ok', url: `${F}/solicitudes-cambio` },
        solicitudes: { id: 'solicitudes-de-compra', valor: solicitudes, texto: solicitudes === 1 ? 'solicitud de compra sin orden' : 'solicitudes de compra sin orden', estado: 'ok', url: `${F}/solicitudes-compra` }
    };
    const porPuesto = {
        dir: ['ordenes', 'tickets', 'cambios'],
        compras: ['ordenes', 'solicitudes'],
        almacen: ['tickets', 'cambios'],
        diseno: ['solicitudes']
    };
    const ids = puesto ? (porPuesto[puesto] || []) : porPuesto.dir;
    return {
        sistema: 'planta',
        generado: isoMexico(),
        etapas: [
            { etapa: 'material', cuenta: enMaterial, texto: enMaterial === 1 ? 'proyecto en diseño y compras' : 'proyectos en diseño y compras', detalle: `${porAutorizar} ${porAutorizar === 1 ? 'orden' : 'órdenes'} por autorizar`, estado: 'ok', url: `${F}/produccion` },
            { etapa: 'produccion', cuenta: enProduccion, texto: enProduccion === 1 ? 'proyecto en producción' : 'proyectos en producción', detalle: null, estado: 'ok', url: `${F}/produccion` }
        ],
        numeros: ids.slice(0, 3).map((k) => numero[k])
    };
};

// ---------- /llaves (B8) ----------
const NOMBRE_AREA = { diseno: 'Diseño', compras: 'Compras', manufactura: 'Manufactura', herreria: 'Herrería', instalacion: 'Instalación' };
export const llavesPlanta = async (registro) => {
    const llaves = [];
    if (String(process.env.WHATSAPP_PUENTE_TOKEN || '').trim()) {
        llaves.push({ id: 'planta-puente-whatsapp', tipo: 'llave-entre-sistemas', paraQuien: 'Finanzas (Julia, la línea del contable)', alcance: 'La cola de avisos de Planta, las decisiones de las órdenes por WhatsApp y los costos de las facturas', creada: null, ultimoUso: null, vence: null, revocarEn: null });
    }
    llaves.push({
        id: 'planta-correo-ordenes', tipo: 'firma-de-ligas', paraQuien: 'Dirección (correo de órdenes de compra)',
        alcance: `Aprobar o rechazar una orden desde el correo, 72 h por liga${String(process.env.OC_CORREO_SECRETO || '').trim() ? '' : ' (firma con la llave de sesiones: falta OC_CORREO_SECRETO)'}`,
        creada: null, ultimoUso: null, vence: null, revocarEn: null
    });
    try {
        const { configTerminal, AREAS_TERMINAL } = await import('../../middleware/codigoTerminal.middleware.js');
        const cfg = configTerminal();
        const conPropio = new Set(cfg.codigos.values());
        for (const area of AREAS_TERMINAL) {
            llaves.push({
                id: `planta-terminal-${area}`, tipo: 'codigo-de-area', paraQuien: `Tabletas y pantallas de la terminal de ${NOMBRE_AREA[area]}`,
                alcance: `Ver y cerrar las etapas de ${NOMBRE_AREA[area]}${conPropio.has(area) ? '' : ' (código de fábrica)'}`,
                creada: null, ultimoUso: null, vence: null, revocarEn: null
            });
        }
    } catch { /* sin terminal */ }
    let filas = [];
    try { filas = await LlaveSistema.findAll({ attributes: ['origen', 'creada', 'ultimo_uso'] }); } catch { /* sin tabla */ }
    const porOrigen = new Map(filas.map((f) => [f.origen, f]));
    for (const e of [...registro.values()].filter((x) => x.huella).sort((a, b) => a.origen.localeCompare(b.origen))) {
        const f = porOrigen.get(e.origen);
        const uso = usoEnMemoria.get(e.origen) || f?.ultimo_uso;
        llaves.push({
            id: `planta-puerta-${e.origen}`, tipo: 'llave-entre-sistemas', paraQuien: e.origen, alcance: e.alcances.join(', '),
            creada: f?.creada ? isoMexico(new Date(f.creada)) : null, ultimoUso: uso ? isoMexico(new Date(uso)) : null, vence: null, revocarEn: null
        });
    }
    if (String(process.env.LLAVE_HACIA_OPERACION || '').trim()) {
        llaves.push({ id: 'planta-hacia-operacion', tipo: 'llave-hacia-otro-sistema', paraQuien: 'Operación (Planta la usa para leer el calendario laboral)', alcance: 'calendario.leer', creada: null, ultimoUso: null, vence: null, revocarEn: null });
    }
    return { sistema: 'planta', generado: isoMexico(), llaves: llaves.slice(0, MAX_LISTA) };
};

/**
 * @param {object} [opciones]
 * @param {object} [opciones.env]     variables de entorno (process.env)
 * @param {Function} [opciones.anotar] (fila) => void, registro sin datos personales
 * @param {Function} [opciones.leerFallas] (obras) => Map id → falla del calendario, para /produccion/preparados
 *        (por omisión leerFallasDelCalendario; las pruebas pasan uno en memoria)
 * @param {Function} [opciones.listarDrive] listado en memoria para las pruebas del Conector (23-dic-2026)
 */
export const crearPuertas = ({ env = process.env, anotar, leerFallas, listarDrive } = {}) => {
    const router = express.Router();
    const registro = leerRegistro(env);
    const escribir = anotar || ((fila) => console.log('[puerta] ' + JSON.stringify(fila)));

    // Registro de cada petición (hora, origen, ruta, código y duración; sin IP ni contenido)
    router.use([PREFIJO_INICIO, PREFIJO_SISTEMAS], (req, res, next) => {
        const inicio = Date.now();
        const ruta = req.originalUrl.split('?')[0];
        res.set('Cache-Control', 'no-store');
        res.on('finish', () => {
            escribir({
                hora: isoMexico(),
                origen: req.puerta ? req.puerta.origen : (/^[a-z0-9-]{2,30}$/.test(req.puertaOrigen || '') ? req.puertaOrigen : '—'),
                // 23-dic-2026 · En la consulta nueva solo se registra el patrón, sin el id ni el folio.
                ruta: req.rutaConector ? req.rutaConector + (req.route?.path || '') : ruta,
                codigo: res.statusCode,
                ms: Date.now() - inicio
            });
        });
        next();
    });
    // 23-dic-2026 · Dar el mismo formato a los errores del candado y a las consultas, solo si se abrió la puerta.
    if (puertaConector(env)) router.use(PREFIJO_CONECTOR, prepararConector);
    router.use([PREFIJO_INICIO, PREFIJO_SISTEMAS], autenticarPuerta(registro));
    // 23-dic-2026 · Las búsquedas son lecturas. No deben crear registros de idempotencia ni aceptar escrituras.
    if (puertaConector(env)) router.use(PREFIJO_CONECTOR, exigirAlcance('conector.leer'), rutasConector({ exigirAlcance, conTope, listarDrive }));
    // Por inicio3g solo se lee
    router.use(PREFIJO_INICIO, (req, res, next) => (['GET', 'HEAD'].includes(req.method)
        ? next()
        : error(res, 405, 'Solo lectura: por /api/inicio3g nadie escribe.', { Allow: 'GET' })));
    // Las escrituras entre sistemas exigen Idempotency-Key (bitácora de PLA-14; después PLA-16, PLA-17 y PLA-20)
    router.use(PREFIJO_SISTEMAS, idempotente);

    const leer = (alcance, fn) => [exigirAlcance(alcance), async (req, res) => {
        try {
            res.json(await conTope(fn(req), 2800));
        } catch (e) {
            console.error(`[puerta] ${req.originalUrl.split('?')[0]}:`, e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo armar la respuesta; intenta de nuevo.');
        }
    }];
    // Escrituras entre sistemas (ya pasaron por la llave y por `idempotente`): fn(req) devuelve { codigo, cuerpo }.
    const escribirCon = (alcance, fn) => [exigirAlcance(alcance), async (req, res) => {
        try {
            const { codigo, cuerpo } = await conTope(fn(req), 2800);
            res.status(codigo).json(cuerpo);
        } catch (e) {
            console.error(`[puerta] ${req.originalUrl.split('?')[0]}:`, e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo guardar el dato; intenta de nuevo.');
        }
    }];
    // Lecturas que pueden contestar 400 (parámetros mal escritos): fn(req) devuelve { codigo, cuerpo }.
    const leerConCodigo = (alcance, fn) => [exigirAlcance(alcance), async (req, res) => {
        try {
            const { codigo, cuerpo } = await conTope(fn(req), 2800);
            res.status(codigo).json(cuerpo);
        } catch (e) {
            console.error(`[puerta] ${req.originalUrl.split('?')[0]}:`, e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo armar la respuesta; intenta de nuevo.');
        }
    }];
    const puestoDe = (req) => {
        const p = String(req.query.puesto || '').trim().toLowerCase();
        return PUESTOS.includes(p) ? p : (p ? '__otro__' : null);
    };

    router.get(`${PREFIJO_INICIO}/salud`, ...leer('inicio.leer', async () => cuerpoSalud({ detalle: true, piezasExtra: await piezasConBase() })));
    router.get(`${PREFIJO_INICIO}/pendientes`, ...leer('inicio.leer', async (req) => {
        const puesto = puestoDe(req);
        return puesto === '__otro__' ? { sistema: 'planta', generado: isoMexico(), pendientes: [] } : pendientesPlanta({ puesto });
    }));
    router.get(`${PREFIJO_INICIO}/resumen`, ...leer('inicio.leer', async (req) => {
        const puesto = puestoDe(req);
        return resumenPlanta({ puesto: puesto === '__otro__' ? '__otro__' : puesto });
    }));
    router.get(`${PREFIJO_INICIO}/agenda`, ...leer('inicio.leer', async () => {
        const { agendaPlanta } = await import('../../utils/agendaPlanta.js');
        return agendaPlanta();
    }));
    // 29-dic-2026 · Peticiones, tiempos, fallas, errores y uso de la IA para el panel de Sistemas (utils/medicion.js).
    router.get(`${PREFIJO_INICIO}/metricas`, ...leer('inicio.leer', async () => medidor.reporte()));
    router.get(`${PREFIJO_SISTEMAS}/llaves`, ...leer('llaves.leer', async () => llavesPlanta(registro)));
    router.get(`${PREFIJO_INICIO}/llaves`, ...leer('llaves.leer', async () => llavesPlanta(registro)));

    // B1 · PLA-14: la bitácora de los avisos de Carla y Julia a Producción (la escribe Finanzas, FIN-09)
    router.post(`${PREFIJO_SISTEMAS}/bitacora-avisos`, ...escribirCon('bitacora.escribir', (req) => registrarBitacora(req.body)));
    // D1 · PLA-15: el latido de Julia (lo guarda la cola de avisos) para la vigilancia de Ventas (VEN-11)
    router.get(`${PREFIJO_SISTEMAS}/latidos`, ...leer('latidos.leer', async () => leerLatidos()));
    // C4 · PLA-16: la historia de la orden según Julia (pagada, pedida, llegó…); solo agrega renglones (FIN-10)
    router.post(`${PREFIJO_SISTEMAS}/ordenes/:folio/seguimiento`, ...escribirCon('ordenes.seguimiento', (req) => registrarSeguimiento(req.params.folio, req.body, req.puerta.origen)));
    // C7 · PLA-17: el sí o el no de Producción a «¿se completa hoy?» (FIN-11); solo se muestra, no cierra nada
    router.post(`${PREFIJO_SISTEMAS}/produccion/pronostico`, ...escribirCon('produccion.pronostico', (req) => registrarPronostico(req.body)));
    // B3 · PLA-20: crédito y plazo de CTAS CRÉDITO (los manda Julia) y la ficha maestra que lee Julia (FIN-23)
    router.post(`${PREFIJO_SISTEMAS}/proveedores/credito`, ...escribirCon(ALCANCE_PROVEEDORES, recibirCredito));
    router.get(`${PREFIJO_SISTEMAS}/proveedores`, ...leer(ALCANCE_PROVEEDORES, leerProveedores));
    // 23-oct: los encargados le piden a Almacén desde su tableta (Operación los reenvía) y ven si ya se surtió
    router.post(`${PREFIJO_SISTEMAS}/almacen/solicitudes`, ...escribirCon(ALCANCE_ALMACEN, (req) => registrarSolicitudAlmacen(req.body)));
    router.get(`${PREFIJO_SISTEMAS}/almacen/solicitudes`, ...leer(ALCANCE_ALMACEN, (req) => listarSolicitudesAlmacen(req)));
    // 13-nov: Carla cierra el ticket que ENCARGADO A le dijo en la junta que ya surtió (lo mismo que «Terminar» del almacén)
    router.post(`${PREFIJO_SISTEMAS}/almacen/tickets/:folio/cerrar`, exigirAlgunAlcance([ALCANCE_TICKETS, ALCANCE_ALMACEN]), async (req, res) => {
        try {
            const { codigo, cuerpo } = await conTope(cerrarTicket(req.params.folio, req.body), 2800);
            res.status(codigo).json(cuerpo);
        } catch (e) {
            console.error('[puerta] /almacen/tickets/cerrar:', e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo cerrar el ticket; intenta de nuevo.');
        }
    });
    // 12-dic: Carla pregunta en la llamada por lo que ya debió llegar y registra la entrada con la cantidad confirmada (recepciones.js)
    const recepcion = (metodo, ruta, tope, fn) => router[metodo](`${PREFIJO_SISTEMAS}${ruta}`, exigirAlgunAlcance([ALCANCE_RECIBIR, ALCANCE_TICKETS, ALCANCE_ALMACEN]), async (req, res) => {
        try {
            const { codigo, cuerpo } = await conTope(fn(req), tope);
            res.status(codigo).json(cuerpo);
        } catch (e) {
            console.error(`[puerta] ${ruta}:`, e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo con la recepción; revisa la orden antes de repetirla.');
        }
    });
    recepcion('get', '/almacen/por-recibir', 8000, () => leerPorRecibir());
    recepcion('post', '/almacen/ordenes/:folio/recibir', 20000, (req) => recibirPorLlamada(req.params.folio, req.body));
    // 23-nov (jefe: «si Carla queda en cerrar, debe cerrar»): lo que Carla dijo en la junta que cerraba (una etapa de
    // producción) y las fallas de un área que marca ✗ en el control de campaña. Ver juntaCierres.js.
    const juntaEscribe = (alcance, ruta, fn) => router.post(`${PREFIJO_SISTEMAS}${ruta}`, exigirAlgunAlcance([alcance, ALCANCE_TICKETS, ALCANCE_ALMACEN]), async (req, res) => {
        try {
            // 11-dic-2026 · El origen de la petición viene de la puerta autenticada.
            const { codigo, cuerpo } = await conTope(fn(req.body, undefined, req.puerta?.origen || 'puerta'), 8000);
            res.status(codigo).json(cuerpo);
        } catch (e) {
            console.error(`[puerta] ${ruta}:`, e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo guardar el cambio; intenta de nuevo.');
        }
    });
    // 10-dic (pedido de Isa del 9-dic, la orden planta.cerrar_etapa de Sofía): { proyecto, etapa: diseno|compras } cierra
    // Diseño o Compras como «✓ COMPLETADO» del tablero. La forma de Carla ({ proyectoId, … }) sigue de largo. Ver etapasSofia.js.
    router.post(`${PREFIJO_SISTEMAS}/produccion/cerrar-etapa`, (req, res, next) => (esCierreDeSofia(req.body) ? next() : next('route')),
        exigirAlgunAlcance([ALCANCE_CIERRE, ALCANCE_REABRIR]), async (req, res) => {
            try {
                const { codigo, cuerpo } = await conTope(cerrarEtapaSofia(req.body, req.puerta?.origen === 'sofia' ? 'Sofía (por Isa)' : req.puerta?.origen || 'puerta', undefined, req.puerta?.origen || 'puerta'), 8000);
                res.status(codigo).json(cuerpo);
            } catch (e) {
                console.error('[puerta] /produccion/cerrar-etapa (Sofía):', e.message);
                error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo cerrar la etapa; intenta de nuevo.');
            }
        });
    router.get(`${PREFIJO_SISTEMAS}/produccion/etapas`, ...leerConCodigo(ALCANCE_PRODUCCION, (req) => leerEtapas(req)));
    juntaEscribe(ALCANCE_CIERRE, '/produccion/cerrar-etapa', cerrarEtapa);
    juntaEscribe(ALCANCE_CAMPANA, '/campana/marcar', marcarCampana);
    // 11-dic · el jefe corrige de quién fue un error ya anotado (se lo dice a Sofía)
    juntaEscribe(ALCANCE_CAMPANA, '/campana/corregir', corregirCampana);
    // Carla 3G (v2 · pareja #20): Operación lee producción sin escribir nada; nunca Sheets, teléfonos ni importes
    router.get(`${PREFIJO_SISTEMAS}/produccion/cerradas`, ...leerConCodigo(ALCANCE_PRODUCCION, (req) => leerCerradas(req)));
    router.get(`${PREFIJO_SISTEMAS}/produccion/estado`, ...leerConCodigo(ALCANCE_PRODUCCION, (req) => leerEstado(req)));
    router.get(`${PREFIJO_SISTEMAS}/produccion/en-curso`, ...leerConCodigo(ALCANCE_PRODUCCION, (req) => leerEnCurso(req)));
    // 23-dic-2026 · Lo que necesita Operación para proponer la Orden de salida de una obra (salidas.js).
    router.get(`${PREFIJO_SISTEMAS}/salidas/contexto`, ...leerConCodigo(ALCANCE_PRODUCCION, (req) => leerContextoSalidas(req)));
    // 11-nov · Carla (junta de cierre): las órdenes de producción de una obra (lista y PDF). Solo lee. Listar Drive y bajar
    // un PDF tardan más que el tope de 2.8 s: la lista tiene 20 s y el archivo va directo (sin tope).
    router.get(`${PREFIJO_SISTEMAS}/produccion/documentos`, exigirAlcance(ALCANCE_PRODUCCION), async (req, res) => {
        try {
            const { leerDocumentos } = await import('./documentosProduccion.js');
            const { codigo, cuerpo } = await conTope(leerDocumentos(req), 20000);
            res.status(codigo).json(cuerpo);
        } catch (e) {
            console.error('[puerta] /produccion/documentos:', e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo listar los documentos; intenta de nuevo.');
        }
    });
    router.get(`${PREFIJO_SISTEMAS}/produccion/documentos/archivo/:archivoId`, exigirAlcance(ALCANCE_PRODUCCION), async (req, res) => {
        const { mandarDocumento } = await import('./documentosProduccion.js');
        return mandarDocumento(req, res);
    });
    // 11-nov-2026 (pedido de PERSONA A): Sofía puede ordenar que la Manufactura de una obra en Preparado regrese a producción,
    // con la MISMA regla del botón del tablero (solo si su última instalación es FALLA en el calendario). Cuerpo
    // { proyecto: <id de producción>, motivo?: texto }; sin motivo, el comentario de la falla. Leer el calendario tarda
    // más que el tope de 2.8 s: 20 s, como los documentos.
    router.post(`${PREFIJO_SISTEMAS}/produccion/reabrir-manufactura`, exigirAlcance(ALCANCE_REABRIR), async (req, res) => {
        try {
            const { reabrirManufacturaPorFalla, ErrorReapertura } = await import('../../services/reaperturaManufactura.service.js');
            const r = await conTope(reabrirManufacturaPorFalla(req.body?.proyecto, {
                origen: req.puerta.origen, quien: req.puerta.origen, motivo: req.body?.motivo
            }).catch((e) => (e instanceof ErrorReapertura ? { fallo: e } : Promise.reject(e))), 20000);
            if (r.fallo) return error(res, r.fallo.codigo, r.fallo.message);
            const { usuarioId, ...reapertura } = r.reapertura;
            res.json({ ok: true, proyecto: { id: r.proyecto.id, nombre: r.proyecto.nombre, etapa: r.proyecto.etapa_actual }, reapertura });
        } catch (e) {
            console.error('[puerta] /produccion/reabrir-manufactura:', e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo reabrir la Manufactura; intenta de nuevo.');
        }
    });
    // 12-nov-2026 (pedido de PERSONA A): Sofía busca aquí la obra que PERSONA A dicta y sabe si se puede reabrir ANTES de proponer
    // la orden de arriba. Solo lee. Leer el calendario tarda más que el tope de 2.8 s: 20 s, como reabrir-manufactura.
    router.get(`${PREFIJO_SISTEMAS}/produccion/preparados`, exigirAlgunAlcance([ALCANCE_PRODUCCION, ALCANCE_REABRIR]), async (req, res) => {
        try {
            const { codigo, cuerpo } = await conTope(leerPreparados(req, leerFallas ? { leerFallas } : {}), 20000);
            res.status(codigo).json(cuerpo);
        } catch (e) {
            console.error('[puerta] /produccion/preparados:', e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo armar la lista de Preparados; intenta de nuevo.');
        }
    });
    // 6-nov-2026 (revisión, punto 9 e): pendientes de Planta para el resumen diario de Operación. Solo lee; sin bandera.
    router.get(`${PREFIJO_SISTEMAS}/pendientes-planta`, exigirAlgunAlcance([ALCANCE_PRODUCCION, 'inicio.leer']), async (req, res) => {
        try {
            const { pendientesDePlanta } = await import('../../services/seguimientoPlanta.service.js');
            res.json(await conTope(pendientesDePlanta(), 2800));
        } catch (e) {
            console.error('[puerta] /pendientes-planta:', e.message);
            error(res, e?.message === 'tiempo' ? 504 : 500, 'Planta no pudo armar la respuesta; intenta de nuevo.');
        }
    });
    // 28-oct · PANEL_CALIDAD: las sugerencias de la llamada de las 16:00 a Calidad (Operación, flujo A). Apagada: 404 como
    // cualquier puerta que no existe (next('route') salta al «No existe esa puerta»).
    router.post(`${PREFIJO_SISTEMAS}/calidad/sugerencias`, (req, res, next) => (panelCalidad() ? next() : next('route')),
        ...escribirCon(ALCANCE_CALIDAD, (req) => recibirSugerencias(req.body, { origen: req.puerta.origen })));

    // Cualquier otra ruta de las puertas
    router.use([PREFIJO_INICIO, PREFIJO_SISTEMAS], (req, res) => error(res, 404, 'No existe esa puerta en Planta.'));
    return router;
};

export default crearPuertas;
