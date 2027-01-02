/**
 * Revisión de configuración de Planta (A15 · PLA-08).
 *
 * Al arrancar se revisan las llaves sin las que Planta no trabaja completo. Solo se manejan NOMBRES: nunca se lee
 * ni se devuelve un valor (ni en el registro, ni en /salud).
 *
 *   Pieza      Llave                   Qué protege
 *   sesion     JWT_SECRET              Entrar a Planta y todo lo que pide sesión (verificarToken)
 *   puente     WHATSAPP_PUENTE_TOKEN   El puente con la línea del contable (/api/avisos-whatsapp); sin ella ya responde 503
 *   terminal   TERMINAL_CODIGOS        Las 4 rutas de la terminal y validar-codigo (sin ella valen los códigos de fábrica)
 *   correo     OC_CORREO_SECRETO       Las ligas del correo de órdenes (aprobar-email y rechazar-email)
 *
 * Bandera FALLA_CERRADA (apagada por omisión = como hoy):
 *   - apagada: si falta una llave, todo sigue como siempre y se avisa al arrancar y en /salud («aviso»);
 *   - `1` (también true, sí, on): lo que protege la llave que falta responde 503 «configuración incompleta» y /salud
 *     queda en «mal». Cada llave cierra SOLO lo suyo (las TV de tablero, el calendario público y lo demás siguen).
 *     El proceso NUNCA se apaga (decisión D-A15: sin ciclos de reinicio y sin callar a los bots).
 *
 * Banderas de mejoras: /salud dice el nombre de cada una y si está encendida («encendida» = su cambio está activo),
 * nunca su valor. Las tareas nuevas se suman en BANDERAS.
 */

// TAL-07 (11-dic-2026) · El arranque y /salud leen la misma bandera que la subida de fotos.
import { BANDERA_DIBUJO_TABLETA, dibujoTabletaEncendida, ligaAppDibujo } from './dibujoTableta.js';

const SI = new Set(['1', 'true', 'si', 'sí', 'on']);
const valor = (nombre) => String(process.env[nombre] ?? '').trim();
const encendidaSiNo = (nombre) => SI.has(valor(nombre).toLowerCase());

export const fallaCerradaEncendida = () => encendidaSiNo('FALLA_CERRADA');

// 23-dic-2026 · Solo el 1 abre la consulta entre sistemas y así se informa en salud.
export const puertaConector = (env = process.env) => env.PUERTA_CONECTOR === '1';

/** TERMINAL_CODIGOS cuenta como presente solo si trae al menos un código que sirva (si no, valen los de fábrica). */
const terminalConCodigos = async () => {
    const { configTerminal } = await import('../middleware/codigoTerminal.middleware.js');
    return configTerminal().codigos.size > 0;
};

export const PIEZAS = [
    {
        id: 'sesion',
        nombre: 'Entrada y sesiones de Planta',
        llaves: ['JWT_SECRET'],
        protege: 'la entrada y todo lo que pide sesión'
    },
    {
        id: 'puente',
        nombre: 'Puente con la línea del contable (avisos de WhatsApp)',
        llaves: ['WHATSAPP_PUENTE_TOKEN'],
        protege: 'la cola de avisos que recoge Julia',
        // Sin la llave el puente ya responde 503 y los avisos no se encolan: siempre «cerrado», con o sin la bandera.
        cerradaSinLlave: true
    },
    {
        id: 'terminal',
        nombre: 'Terminal de producción',
        llaves: ['TERMINAL_CODIGOS'],
        protege: 'las tabletas y pantallas de terminal (las TV de tablero no)'
    },
    {
        id: 'correo',
        nombre: 'Ligas del correo de órdenes de compra',
        llaves: ['OC_CORREO_SECRETO'],
        protege: 'aprobar o rechazar desde el correo'
    }
];

const presentes = async () => {
    const terminal = await terminalConCodigos();
    return (nombre) => (nombre === 'TERMINAL_CODIGOS' ? terminal : valor(nombre) !== '');
};

/** { completa, faltan: [nombres], fallaCerrada, piezas: [{ id, nombre, llaves, faltan, cerrada }] } */
export const revisarConfig = async () => {
    const esta = await presentes();
    const falla = fallaCerradaEncendida();
    const piezas = PIEZAS.map((p) => {
        const faltan = p.llaves.filter((n) => !esta(n));
        return { id: p.id, nombre: p.nombre, llaves: p.llaves, protege: p.protege, faltan, cerrada: faltan.length > 0 && (falla || !!p.cerradaSinLlave) };
    });
    const faltan = piezas.flatMap((p) => p.faltan);
    return { completa: faltan.length === 0, faltan, fallaCerrada: falla, piezas };
};

// Lo que cierra FALLA_CERRADA se decide por pieza en cada petición (barato: solo mira variables).
const piezaFalta = (id) => {
    const p = PIEZAS.find((x) => x.id === id);
    if (!p) return false;
    return p.llaves.some((n) => valor(n) === '');
};

/**
 * ¿Esta pieza responde 503? Solo con FALLA_CERRADA y su llave faltando. La terminal además cuenta como faltante si
 * TERMINAL_CODIGOS no trae ningún código que sirva (se revisa con su propio lector).
 */
export const piezaCerrada = async (id) => {
    if (!fallaCerradaEncendida()) return false;
    if (id === 'terminal') return !(await terminalConCodigos());
    return piezaFalta(id);
};

export const TEXTO_INCOMPLETA = 'Configuración incompleta: falta una llave del servidor. Avisa a Dirección.';

/**
 * Intermediario: 503 si FALLA_CERRADA está encendida y falta la llave de esta pieza. Con `html` responde una página
 * corta (para las ligas del correo, que se abren en el navegador).
 */
export const cerrarSiFalta = (id, { html = false } = {}) => async (req, res, next) => {
    try {
        if (!(await piezaCerrada(id))) return next();
    } catch (e) {
        return next(); // si la revisión falla, se queda como hoy
    }
    if (html) {
        return res.status(503).type('html').send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Configuración incompleta</title></head>
<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f3f4f6;color:#111827;">
<div style="max-width:520px;margin:40px auto;padding:24px;background:#fff;border-radius:16px;">
<h1 style="font-size:20px;margin:0 0 12px;">Configuración incompleta</h1>
<p style="font-size:15px;line-height:1.5;margin:0;">Esta liga del correo no se puede usar ahora: al servidor de Planta le falta una llave. La orden se puede aprobar o rechazar desde Planta, en Compras › Órdenes de compra. Avisa a Dirección.</p>
</div></body></html>`);
    }
    return res.status(503).json({ success: false, codigo: 'CONFIGURACION_INCOMPLETA', message: TEXTO_INCOMPLETA });
};

/** Para la terminal: solo sus rutas (montado en /api/produccion). */
export const cerrarTerminalSiFalta = async (req, res, next) => {
    if (!/^\/(terminal\/|validar-codigo\/?$)/.test(req.path)) return next();
    return cerrarSiFalta('terminal')(req, res, next);
};

/**
 * Banderas de mejoras de Planta: [{ nombre, encendida }]. «encendida» = su cambio está activo (p. ej. LOGIN_LIMITE solo
 * con 1: «medir» no cambia nada para nadie). Se lee con la misma función que usa cada tarea, para no desfasarse.
 */
export const banderasPlanta = async () => {
    const { modoLimiteLogin } = await import('../middleware/limiteLogin.middleware.js');
    const { configTerminal } = await import('../middleware/codigoTerminal.middleware.js');
    const { cierreRespetaEntregado } = await import('../services/pedidosCleanup.service.js');
    const { modoSinHoraEsLimite } = await import('../services/fechaInstalacion.service.js');
    const { ventanaAvisos, avisosUrgentes } = await import('./horarioAvisos.js');
    const { modoCorreoOrdenes } = await import('../services/email.service.js');
    const { cancelacionProgramadaEncendida } = await import('../controllers/ordenesCompra.controller.js');
    const { vencidasUsaJulia, llegadaConDatos } = await import('../models/OrdenSeguimiento.js');
    const { empatePorObra } = await import('../services/obraId.service.js');
    const { modoCuentas3g, emergenciaCuentas3g } = await import('../services/cuentas3g.service.js');
    // TAL-01 (10-dic-2026): muestra el estado efectivo de la bandera de tickets en B2.
    const { ticketDriveDesdeServidor, ticketsB2Encendida } = await import('../services/ticketDrive.service.js');
    const { panelCalidad, calidadAvalCierra, calidadDefectoReabre, calidad2027 } = await import('./banderasCalidad.js');
    const { subirProduccionEncendida, subirProduccionArriba } = await import('../services/subirProduccion.service.js');
    const { BANDERA_DESCARGAR_PRODUCCION, descargarProduccionEncendida } = await import('../services/descargarProduccion.service.js');
    const { produccionB2Encendida } = await import('../services/produccionB2.service.js');
    // 11-dic-2026 · Muestra en salud si Dirección autoriza las salidas sin ticket.
    const { BANDERA_SALIDA_SIN_TICKET, salidaSinTicketActiva } = await import('./salidaSinTicket.js');
    const { calendarioSoloVer } = await import('./calendarioSoloVer.js');
    // 10-dic-2026 · Usa la misma bandera que la consulta del menú.
    const { menuTallerLimpio } = await import('./menuTaller.js');
    // 11-dic-2026 · Salud usa la misma bandera que el servidor de renta y producción.
    const { BANDERA_PERMISOS_ALMACEN, permisosAlmacenEncendida } = await import('./permisosAlmacen.js');
    const { vistaUnicaEncendida, arranqueEncendido } = await import('../services/vistaUnica.service.js');
    const { obrasDesdeOperacion, libroObras } = await import('../services/obrasOperacion.service.js');
    const { carpetaEstable } = await import('../services/googleDrive.service.js');
    const { modoAgendaOperacion } = await import('./aniosTaller.js');
    // 11-dic-2026 · Salud muestra si el corte se encendió en este proceso.
    const { BANDERA_TALLER_2027, taller2027SinDrive, hojasPropias, driveNoEntra } = await import('../config/taller2027.js');
    // TAL-06 (10-dic): se lee la misma bandera que usan el calendario y el tablero.
    const { BANDERA_ARCHIVOS_VENTAS, archivosVentasEncendida } = await import('../services/archivosVentas.service.js');
    // 11-dic-2026 · Mostrar las dos banderas nuevas con su estado efectivo.
    const { BANDERA_EDICIONES_MANUALES, BANDERA_HOMONIMOS_VENTAS, respetarEdicionesManuales, revisarHomonimosVentas } =
        await import('../config/correccionesTaller.js');
    // 23-dic-2026 · COPIA_DRIVE solo aparece si tiene algo escrito.
    const { estadoCopiaDrive } = await import('../services/copiaDrive.service.js');
    const copia = await estadoCopiaDrive();
    const terminal = Object.fromEntries(configTerminal().banderas.map((b) => [b.nombre, b.encendida]));
    return [
        // 23-dic-2026 · Mostrar la bandera sin exponer la configuración del origen.
        { nombre: 'PUERTA_CONECTOR', encendida: puertaConector() },
        ...(copia ? [{ nombre: 'COPIA_DRIVE', encendida: copia.modo !== 'apagada' }] : []),
        { nombre: 'FALLA_CERRADA', encendida: fallaCerradaEncendida() },
        { nombre: 'LOGIN_LIMITE', encendida: modoLimiteLogin() === 'exigir' },
        { nombre: 'TERMINAL_EXIGIR_CODIGO', encendida: !!terminal.TERMINAL_EXIGIR_CODIGO },
        { nombre: 'TERMINAL_ACEPTAR_CODIGOS_DE_FABRICA', encendida: !!terminal.TERMINAL_ACEPTAR_CODIGOS_DE_FABRICA },
        { nombre: 'TERMINAL_CODIGO_DEL_AREA', encendida: !!terminal.TERMINAL_CODIGO_DEL_AREA },
        { nombre: 'CIERRE_OBRA_RESPETA_ENTREGADO', encendida: cierreRespetaEntregado() },
        { nombre: 'OC_CORREO_PIDE_SESION', encendida: valor('OC_CORREO_PIDE_SESION') === '1' },
        { nombre: 'OC_OCULTA_IMPORTES', encendida: valor('OC_OCULTA_IMPORTES') === '1' },
        { nombre: 'SIN_HORA_ES_LIMITE', encendida: modoSinHoraEsLimite() === 'exigir' },
        // PLA-18 (D6, D7). OC_CORREO_MODO: «encendida» = ya no es «aprobar» (resumen o apagado).
        { nombre: 'HORARIO_AVISOS', encendida: !!ventanaAvisos() },
        { nombre: 'AVISOS_URGENTES', encendida: avisosUrgentes().length > 0 },
        { nombre: 'OC_CORREO_MODO', encendida: modoCorreoOrdenes() !== 'aprobar' },
        { nombre: 'CANCELACION_PROGRAMADA', encendida: cancelacionProgramadaEncendida() },
        // PLA-16 (C4 pasos 2 y 3)
        { nombre: 'VENCIDAS_USA_JULIA', encendida: vencidasUsaJulia() },
        { nombre: 'LLEGADA_CON_DATOS', encendida: llegadaConDatos() },
        // PLA-19 (C1)
        { nombre: 'EMPATE_POR_OBRA', encendida: empatePorObra() },
        // PLA-23 y PLA-24 (E1). CUENTAS3G_MODO: «encendida» = el modo que de verdad aplica no es «apagado» (con la
        // configuración incompleta se queda apagado). CUENTAS3G_EMERGENCIA: la llave está puesta (solo cuenta en «solo»).
        { nombre: 'CUENTAS3G_MODO', encendida: modoCuentas3g() !== 'apagado' },
        { nombre: 'CUENTAS3G_EMERGENCIA', encendida: emergenciaCuentas3g() },
        // 27-oct: viene encendida (lo pidió el dueño); 0 regresa la subida del ticket a Drive a la pantalla
        { nombre: 'TICKET_DRIVE_DESDE_SERVIDOR', encendida: ticketDriveDesdeServidor() },
        // 28-oct: panel de calidad de ENCARGADO A (3G Calidad). Las dos últimas solo cuentan con PANEL_CALIDAD encendida.
        { nombre: 'PANEL_CALIDAD', encendida: panelCalidad() },
        { nombre: 'CALIDAD_AVAL_CIERRA', encendida: calidadAvalCierra() },
        { nombre: 'CALIDAD_DEFECTO_REABRE', encendida: calidadDefectoReabre() },
        // TAL-16 (10-dic-2026): enseña si la liga fija de calidad para Operación está activa.
        { nombre: 'TALLER_CALIDAD_2027', encendida: calidad2027() },
        // 3-dic: «Subir producción» desde la ventana de la obra del tablero (apagada: las rutas responden 404)
        { nombre: 'TALLER_SUBIR_PRODUCCION', encendida: subirProduccionEncendida() },
        // 23-dic-2026: «Descargar producciones» del tablero, en un ZIP y solo para administración
        { nombre: BANDERA_DESCARGAR_PRODUCCION, encendida: descargarProduccionEncendida() },
        // 28-nov: vista única (Inicio por perfil). La de arranque solo cuenta con PLANTA_VISTA_UNICA encendida para alguien.
        { nombre: 'PLANTA_VISTA_UNICA', encendida: vistaUnicaEncendida() },
        { nombre: 'PLANTA_VISTA_UNICA_ARRANQUE', encendida: arranqueEncendido() },
        // Junta con Isa del 5-dic, n.º 38: producción de las obras de 2027 en B2 y el botón «Subir producción» de arriba
        // (este solo cuenta con TALLER_SUBIR_PRODUCCION encendida)
        { nombre: 'TALLER_PRODUCCION_B2', encendida: produccionB2Encendida() },
        // 11-dic-2026 · Se muestra el estado del corte junto al de B2.
        { nombre: BANDERA_TALLER_2027, encendida: taller2027SinDrive() },
        // 2-ene-2027 · El origen de las hojas y la entrada de archivos se eligen por separado.
        { nombre: 'HOJAS_PROPIAS', encendida: hojasPropias() },
        { nombre: 'TALLER_DRIVE_NO_ENTRA', encendida: driveNoEntra() },
        // Junta de faltantes (10-dic-2026), TAL-01: solo cuenta con TALLER_PRODUCCION_B2 encendida.
        { nombre: 'TALLER_TICKETS_B2', encendida: ticketsB2Encendida() },
        { nombre: 'TALLER_SUBIR_PRODUCCION_ARRIBA', encendida: subirProduccionArriba() },
        // TAL-07 (11-dic-2026) · Muestra si está encendida la bandera de fotos del taller.
        { nombre: BANDERA_DIBUJO_TABLETA, encendida: dibujoTabletaEncendida() },
        // Junta con Isa del 5-dic, n.º 3: el calendario del Taller dice que es solo para ver (se mueve en la agenda de Operación)
        { nombre: 'TALLER_CALENDARIO_SOLO_VER', encendida: calendarioSoloVer() },
        // 11-dic-2026 · R2-17: muestra el estado de la salida con autorización.
        { nombre: BANDERA_SALIDA_SIN_TICKET, encendida: salidaSinTicketActiva() },
        // 10-dic-2026 · Etapa 1: muestra el estado de la bandera del menú en /salud.
        { nombre: 'TALLER_MENU_LIMPIO', encendida: menuTallerLimpio() },
        // 11-dic-2026 · Muestra si el permiso de Almacén está activo.
        { nombre: BANDERA_PERMISOS_ALMACEN, encendida: permisosAlmacenEncendida() },
        // TAL-06 (10-dic): archivos de Ventas de las obras de 2027 por la puerta de Ventas
        { nombre: BANDERA_ARCHIVOS_VENTAS, encendida: archivosVentasEncendida() },
        // 11-dic-2026 · Correcciones humanas y revisión de ID en la lista de banderas de /salud.
        { nombre: BANDERA_EDICIONES_MANUALES, encendida: respetarEdicionesManuales() },
        { nombre: BANDERA_HOMONIMOS_VENTAS, encendida: revisarHomonimosVentas() },
        // Frente 03 (3-dic): obras de 2027 desde los pedidos de Operación
        { nombre: 'TALLER_OBRAS_DESDE_OPERACION', encendida: obrasDesdeOperacion() },
        { nombre: 'TALLER_CARPETA_ESTABLE', encendida: carpetaEstable() },
        // Etapa T (4-dic): el calendario lee la agenda de instalaciones de Operación. «encendida» = 1 (el ensayo no cambia
        // ninguna respuesta)
        { nombre: 'TALLER_AGENDA_OPERACION', encendida: modoAgendaOperacion() === 'encendida' },
        // Frente 09 (5-dic): letra, EXTENSIVO, entregado y cancelado de las obras de 2027 desde el libro de obras
        { nombre: 'TALLER_LIBRO_OBRAS', encendida: libroObras() }
    ];
};

/** Una línea al arrancar, solo con nombres. */
export const avisarConfigAlArrancar = async () => {
    try {
        // TAL-07 (11-dic-2026) · Si falta la liga solo se avisa; las fotos se pueden subir igual.
        if (dibujoTabletaEncendida() && !ligaAppDibujo()) {
            console.warn('[config] TALLER_DIBUJO_TABLETA está encendida sin una liga válida en TALLER_DIBUJO_APP_URL.');
        }
        const c = await revisarConfig();
        if (c.completa) {
            console.log(`[config] completa (FALLA_CERRADA ${c.fallaCerrada ? 'encendida' : 'apagada'})`);
            return c;
        }
        const detalle = c.piezas.filter((p) => p.faltan.length)
            .map((p) => `${p.faltan.join(', ')} → ${p.cerrada ? 'responde 503' : 'queda como siempre'} (${p.protege})`).join('; ');
        console.warn(`[config] configuración incompleta · faltan: ${c.faltan.join(', ')} · FALLA_CERRADA ${c.fallaCerrada ? 'encendida' : 'apagada'} · ${detalle}`);
        return c;
    } catch (e) {
        console.error('[config] no se pudo revisar la configuración:', e.message);
        return null;
    }
};

// ---------- /salud (contrato del Inicio v2 §2.1 y plan §7.3) ----------

/** Fecha ISO con la zona de México (p. ej. 2026-10-15T10:00:00-06:00). */
export const isoMexico = (fecha = new Date()) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Mexico_City', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(fecha).map((x) => [x.type, x.value]));
    const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    const minutos = Math.round((local - Math.floor(fecha.getTime() / 1000) * 1000) / 60000);
    const abs = Math.abs(minutos);
    const zona = `${minutos < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${zona}`;
};

export const versionPlanta = () => (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7) || 'desconocida';

const PEOR = { ok: 0, aviso: 1, mal: 2 };

/**
 * Cuerpo de /salud. Sin `detalle`: solo sistema, versión, estado, mensaje y hora (lo que basta para un vigilante).
 * Con `detalle` (sesión de administración, o la llave del Inicio en /api/inicio3g/v1/salud): además config, banderas,
 * piezas y los conteos de la terminal (A4), nunca un valor ni un código.
 * `piezasExtra` suma piezas que piden la base (la base y la cola de avisos, en /api/inicio3g/v1/salud de PLA-13).
 */
export const cuerpoSalud = async ({ detalle = false, piezasExtra = [] } = {}) => {
    const config = await revisarConfig();
    const piezas = config.piezas.map((p) => {
        if (!p.faltan.length) return { id: p.id, nombre: p.nombre, estado: 'ok', mensaje: 'Configurada' };
        return {
            id: p.id,
            nombre: p.nombre,
            estado: p.cerrada ? 'mal' : 'aviso',
            mensaje: p.id === 'puente'
                ? `Falta ${p.faltan.join(', ')}: los avisos a WhatsApp no salen`
                : p.cerrada
                    ? `Falta ${p.faltan.join(', ')}: responde 503 (${p.protege})`
                    : `Falta ${p.faltan.join(', ')}: sigue como siempre`
        };
    });
    const { estadoCodigosTerminal } = await import('../middleware/codigoTerminal.middleware.js');
    const terminal = estadoCodigosTerminal();
    // Exigir el código sin códigos nuevos no exige: se avisa (§3.2).
    if (terminal.avisos.some((a) => a.startsWith('TERMINAL_EXIGIR_CODIGO=1 sin'))) {
        const t = piezas.find((p) => p.id === 'terminal');
        const texto = 'TERMINAL_EXIGIR_CODIGO=1 sin TERMINAL_CODIGOS: no se exige';
        if (t && t.estado === 'ok') { t.estado = 'aviso'; t.mensaje = texto; } else if (t) t.mensaje += ` · ${texto}`;
    }
    // 2-ene-2027 · La falta de acceso se avisa sin detener el arranque ni enseñar valores.
    const { hojasPropias, taller2027SinDrive } = await import('../config/taller2027.js');
    const { faltanParaHojas, ultimaFallaDeHojas } = await import('../services/clienteHojas.service.js');
    const faltan = hojasPropias() ? faltanParaHojas() : [];
    // 2-ene-2027 · También se avisa si la última lectura de un libro falló (por ejemplo, si Operación no lo permite).
    const falla = hojasPropias() ? ultimaFallaDeHojas() : null;
    const textoFalla = falla && `Operación no entregó ${falla.comentarios ? 'los comentarios' : 'las hojas'} en la última lectura (${falla.codigo}, ${isoMexico(falla.cuando).slice(0, 16).replace('T', ' ')}).${falla.codigo === 403 ? ' Revisa HOJAS_LIBROS_PLANTA en Operación.' : ''}`;
    piezas.push({
        id: 'hojas', nombre: 'Hojas del Taller', estado: faltan.length || falla ? 'aviso' : 'ok',
        mensaje: faltan.length ? `Operación sin configurar. Revisa ${faltan.join(', ')}.` : textoFalla || (hojasPropias() ? 'Operación' : 'Google')
    });
    // E1 · PLA-23: la entrada con Cuentas 3G, solo si CUENTAS3G_MODO pide encenderla (apagado: no aparece).
    const { piezaCuentas3g } = await import('../services/cuentas3g.service.js');
    const c3g = piezaCuentas3g();
    if (c3g) piezas.push(c3g);
    // N.º 38 (junta del 5-dic): producción de 2027 en B2, solo con TALLER_PRODUCCION_B2 encendida (apagada: no aparece)
    const { piezaProduccionB2 } = await import('../services/produccionB2.service.js');
    const pb2 = piezaProduccionB2(process.env, {
        terminalConCodigosPropios: !['manufactura', 'herreria'].some((a) => (terminal.areasSinCodigoPropio || []).includes(a))
    });
    if (pb2) piezas.push(pb2);
    // TAL-06 (10-dic): el estado de la conexión con Ventas solo se agrega con la bandera encendida.
    const { piezaArchivosVentas } = await import('../services/archivosVentas.service.js');
    const av = piezaArchivosVentas();
    if (av) piezas.push(av);
    // 23-dic-2026 · Archivos de Drive desde la copia: con COPIA_DRIVE vacía no aparece nada.
    const { estadoCopiaDrive, piezaCopiaDrive } = await import('../services/copiaDrive.service.js');
    const copiaDrive = await estadoCopiaDrive();
    const cd = copiaDrive && piezaCopiaDrive(copiaDrive);
    if (cd) piezas.push(cd);
    // 11-dic-2026 · El corte necesita una agenda activa para mostrar las citas de 2027.
    if (taller2027SinDrive()) {
        const { modoAgendaOperacion } = await import('./aniosTaller.js');
        if (modoAgendaOperacion() !== 'encendida') {
            piezas.push({
                id: 'corte-taller', nombre: 'Taller 2027 sin Drive', estado: 'aviso',
                mensaje: 'Pon TALLER_AGENDA_OPERACION=1 para que las pantallas muestren las citas de 2027.'
            });
        }
    }
    piezas.push(...piezasExtra);
    const estado = piezas.reduce((e, p) => (PEOR[p.estado] > PEOR[e] ? p.estado : e), 'ok');
    const primera = piezas.find((p) => p.estado === estado && estado !== 'ok');
    const base = {
        sistema: 'planta',
        version: versionPlanta(),
        estado,
        mensaje: primera ? `${primera.nombre}: ${primera.mensaje}` : 'Todo en orden',
        revisado: isoMexico()
    };
    if (!detalle) {
        // Sin sesión no se dice qué falta (ni el nombre de la variable): solo si hay algo que revisar.
        base.mensaje = estado === 'ok' ? 'Todo en orden'
            : `${estado === 'mal' ? 'Algo no funciona' : 'Hay algo que revisar'}: el detalle se ve con la sesión de administración`;
        return base;
    }
    return {
        ...base,
        config: { completa: config.completa, faltan: config.faltan },
        banderas: await banderasPlanta(),
        piezas,
        terminal,
        ...(copiaDrive ? { copiaDrive } : {})
    };
};
