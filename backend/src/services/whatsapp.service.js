/**
 * Avisos a WhatsApp.
 *
 * El Inventario no tiene sesión de WhatsApp propia: deja el aviso en una cola
 * y el bot contable —que sí la tiene— la consulta cada minuto y lo publica.
 *
 * Va en ese sentido (el bot jala) porque el VPS del bot no expone puertos a
 * internet y su panel no tiene contraseña; el inventario, en cambio, ya está
 * publicado con HTTPS. De paso, si el bot está caído los avisos se acumulan
 * en lugar de perderse.
 */

import { AvisoWhatsApp } from '../models/index.js';
import { llegadaConDatos } from '../models/OrdenSeguimiento.js';
import { articuloCorto, unidadCorta, numeroCorto, nombreDePila } from '../utils/textoCorto.js';

// 'requisiciones' = grupo de ALMACÉN/CALIDAD. Ahí no puede salir ni un precio: está
// separado de Compras justo para que quien recibe el material no vea cotizaciones ni
// transferencias. Todo lo que se manda a este destino va sin importes.
const DESTINOS_VALIDOS = ['compras', 'contable', 'produccion', 'requisiciones'];

export const isWhatsAppEnabled = () => !!process.env.WHATSAPP_PUENTE_TOKEN;

/**
 * Encola un mensaje de WhatsApp. Nunca lanza excepción: un aviso que no salió
 * no debe tumbar una recepción de mercancía.
 *
 * El destino por defecto es REQUISICIONES: de todo lo que manda el inventario, en
 * Compras solo se quiere la orden por autorizar (esa lo pide explícito). Los avisos
 * son de almacén y van a su grupo; mandarlos a los dos era leer lo mismo dos veces.
 *
 * @param {string} mensaje - Texto a enviar
 * @param {string} destino - Destino lógico: requisiciones | compras | contable | produccion
 * @returns {Promise<boolean>} - true si quedó encolado
 */
export const enviarWhatsApp = async (mensaje, destino = 'requisiciones') => {
    if (!isWhatsAppEnabled()) {
        console.log('ℹ️ Puente de WhatsApp no configurado, se omite el aviso');
        return false;
    }

    if (!DESTINOS_VALIDOS.includes(destino)) {
        console.error(`⚠️ Destino de WhatsApp no permitido: ${destino}`);
        return false;
    }

    try {
        await AvisoWhatsApp.create({ destino, mensaje: String(mensaje).slice(0, 4000) });
        console.log(`📨 Aviso de WhatsApp encolado (${destino})`);
        return true;
    } catch (error) {
        console.error('⚠️ No se pudo encolar el aviso de WhatsApp:', error.message);
        return false;
    }
};

// Cuántos artículos se nombran en la orden por autorizar antes de decir «y N más».
const MAX_ARTICULOS_AUTORIZAR = 8;

/**
 * Texto de la orden por autorizar, en corto (13-nov-2026): dos renglones como los escribiría
 * una persona, en vez de 10 con «Folio: / Proveedor: / La pidió: / • …: 150 PIEZAS».
 *
 *   🛒 *EL TORNILLO* (pidió Persona): tuerca seguridad 3/8" ×150, tuerca 3/16" ×50.
 *   Orden de compra por autorizar ✅ / ❌ · Folio: OC-111126-2219-01
 *
 * OJO, lo lee Julia (auxiliar-contable-3g): «Folio: OC-…» (server.js, regex /Folio:\s*([\w-]+)/,
 * para ligar la ✅ por folio) y la frase «Orden de compra por autorizar» (inventario/aprobaciones.js,
 * ENCABEZADO: reconoce el mensaje si el id no empata). No quitarlos sin cambiar allá primero.
 * Va sin importes: al grupo solo le interesa qué se pide y cuánto. Pura.
 */
export const construirMensajeAutorizacion = (orden) => {
    const detalles = orden?.detalles || [];
    const partes = detalles.slice(0, MAX_ARTICULOS_AUTORIZAR).map(d => {
        const unidad = unidadCorta(d.articulo?.unidad);
        return `${articuloCorto(d.articulo?.nombre)} ×${numeroCorto(d.cantidad_solicitada)}${unidad ? ` ${unidad}` : ''}`;
    });
    const resto = detalles.length - partes.length;
    if (resto > 0) partes.push(`y ${resto} más`);

    const proveedor = orden?.proveedor?.nombre || 'Sin proveedor';
    const quien = orden?.creador?.nombre ? ` (pidió ${nombreDePila(orden.creador.nombre)})` : '';
    const lista = partes.length ? `: ${partes.join(', ')}.` : '.';
    return [
        `🛒 *${proveedor}*${quien}${lista}`,
        `Orden de compra por autorizar ✅ / ❌ · Folio: ${orden?.ticket_id || 's/folio'}`
    ].join('\n');
};

/**
 * Publica una orden de compra en el grupo para que la autoricen ahí mismo. Cada orden es SU
 * propio mensaje: la ✅/❌ se reacciona sobre él.
 */
export const pedirAutorizacionOrden = async (orden) => {
    if (!isWhatsAppEnabled()) return false;

    const mensaje = construirMensajeAutorizacion(orden);

    try {
        await AvisoWhatsApp.create({
            destino: 'compras',
            tipo: 'aprobacion_orden',
            referencia_id: orden.id,
            mensaje: mensaje.slice(0, 4000)
        });
        console.log(`📨 Orden ${orden.ticket_id} encolada para autorizar por WhatsApp`);
        return true;
    } catch (error) {
        console.error('⚠️ No se pudo encolar la autorización:', error.message);
        return false;
    }
};

// Cuántos artículos se enumeran antes de resumir el resto: el grupo necesita
// saber qué llegó, no leer una orden de 40 renglones en el celular.
const MAX_ARTICULOS_EN_AVISO = 8;

export const construirAvisoLlegoMaterial = ({
    proveedor, ticketOrden, folioFactura, articulos, sinIdentificar, detalle = [], ventanaConteo = false
}) => {
    const mostrados = detalle.slice(0, MAX_ARTICULOS_EN_AVISO).map(a => {
        const cantidad = parseFloat(a.cantidad) || 0;
        const unidad = a.unidad ? ` ${a.unidad}` : '';
        return `• ${a.nombre}: ${cantidad}${unidad}`;
    });
    const restantes = detalle.length - mostrados.length;

    const lineas = [
        `📦 *Llegó material* — ${proveedor || 'proveedor sin identificar'}`,
        `Orden: ${ticketOrden}`,
        folioFactura ? `Factura: ${folioFactura}` : null,
        '',
        ...(mostrados.length > 0 ? mostrados : [`Artículos registrados: ${articulos}`]),
        restantes > 0 ? `…y ${restantes} artículo(s) más (${detalle.length} en total)` : null,
        sinIdentificar > 0 ? `⚠️ ${sinIdentificar} renglón(es) quedaron sin identificar` : null,
        ventanaConteo ? '' : null,
        ventanaConteo
            ? 'El conteo individual se hace durante los próximos 7 días; al cerrar se avisan los faltantes.'
            : null
    ].filter(l => l !== null); // ojo: filter(Boolean) borraría también los renglones en blanco

    return lineas.join('\n');
};

/**
 * SOLO a REQUISICIONES (almacén/calidad). Antes salía también en Compras y era el mismo
 * texto en los dos grupos: el jefe lo lee dos veces y el aviso pierde fuerza. La recepción
 * la captura y la revisa almacén, así que el aviso vive donde se trabaja; Compras ya se
 * entera de lo suyo por su propia vía (el cierre del conteo y la persecución de la factura).
 */
export const avisarLlegoMaterial = async (datos) => {
    const mensaje = construirAvisoLlegoMaterial(datos);
    // C4 paso 3 · PLA-16 (LLEGADA_CON_DATOS, apagada = como hoy): el MISMO texto, pero el aviso viaja como tipo
    // 'llegada', con la orden en referencia_id y sus datos (folio de la factura y foto) para que Julia no tenga que
    // leerlos del texto. Una Julia que no conoce el tipo lo publica igual que siempre.
    if (llegadaConDatos() && datos?.ordenId) {
        if (!isWhatsAppEnabled()) {
            console.log('ℹ️ Puente de WhatsApp no configurado, se omite el aviso');
            return false;
        }
        try {
            await AvisoWhatsApp.create({
                destino: 'requisiciones',
                tipo: 'llegada',
                referencia_id: datos.ordenId,
                datos: { orden: datos.ticketOrden || null, folioFactura: datos.folioFactura || null, fotos: Array.isArray(datos.fotos) ? datos.fotos.slice(0, 5) : [] },
                mensaje: String(mensaje).slice(0, 4000)
            });
            console.log('📨 Aviso de WhatsApp encolado (requisiciones, llegada)');
            return true;
        } catch (error) {
            console.error('⚠️ No se pudo encolar el aviso de WhatsApp:', error.message);
            return false;
        }
    }
    return enviarWhatsApp(mensaje, 'requisiciones');
};

/**
 * Corte semanal de los conteos cíclicos: qué días de lunes a viernes se
 * cumplieron. Sábado y domingo no cuentan, no se conta en fin de semana.
 *
 * @param {{periodo: string, dias: Array<{nombre: string, cumplio: boolean, contados: number, asignados: number, abierto: boolean}>}}
 */
export const construirReporteConteosCiclicos = ({ periodo, dias }) => {
    const faltaron = dias.filter(d => !d.cumplio);

    const lineas = [`🗓️ *Conteos cíclicos* — semana del ${periodo}`, ''];

    if (faltaron.length === 0) {
        lineas.push('✅ Conteos cíclicos completos');
    } else {
        const nombres = faltaron.map(d => d.nombre);
        const listado = nombres.length === 1
            ? nombres[0]
            : `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`;

        lineas.push(`⚠️ Faltó el conteo cíclico del ${listado}`);
        lineas.push('');
        faltaron.forEach(d => {
            lineas.push(d.abierto
                ? `• ${d.nombre}: ${d.contados} de ${d.asignados} artículo(s)`
                : `• ${d.nombre}: no se abrió el conteo`);
        });
    }

    return lineas.join('\n');
};

// El conteo cíclico lo hace ALMACÉN: el corte es suyo y solo va a su grupo. En Compras era
// una copia idéntica que nadie ahí puede atender.
export const avisarConteosCiclicosSemana = async (datos) => {
    const mensaje = construirReporteConteosCiclicos(datos);
    return enviarWhatsApp(mensaje, 'requisiciones');
};

/**
 * Resultado del conteo contra la factura. SOLO a Requisiciones: es el cierre de lo que
 * contó almacén. Antes salía igual en Compras y era la misma copia.
 */
export const avisarResultadoConteo = async ({ proveedor, ticketOrden, faltantes, sobrantes }) => {
    const lineas = [
        `🔎 *Conteo terminado* — ${proveedor || 'proveedor'}`,
        `Orden: ${ticketOrden}`,
        ''
    ];

    if (faltantes.length === 0 && sobrantes.length === 0) {
        lineas.push('✅ Todo cuadró con lo facturado.');
    } else {
        if (faltantes.length > 0) {
            lineas.push('*Faltantes:*');
            faltantes.forEach(f => lineas.push(`• ${f.nombre}: faltaron ${f.diferencia} ${f.unidad}`));
        }
        if (sobrantes.length > 0) {
            lineas.push('*Sobrantes:*');
            sobrantes.forEach(s => lineas.push(`• ${s.nombre}: llegaron ${s.diferencia} ${s.unidad} de más`));
        }
        lineas.push('', 'Falta decidir si se le reclama al proveedor o se cierra la compra.');
    }

    return enviarWhatsApp(lineas.join('\n'), 'requisiciones');
};

/**
 * Avisa a ALMACÉN que una orden ya se autorizó: qué se pidió y cuándo se espera.
 * Va sin importes ni proveedor de más: es para que sepan qué va a llegar y lo esperen.
 */
// 12-dic-2026 · Al aprobar desde el Inicio se encola el mismo aviso sin registrar errores con su contenido.
export const avisarRequisicionesOrdenAprobada = async (orden, { registroPrivado = false } = {}) => {
    if (!isWhatsAppEnabled() || !orden) return false;

    const articulos = (orden.detalles || []).map(d => {
        const nombre = d.articulo?.nombre || 'Artículo';
        const cantidad = parseFloat(d.cantidad_solicitada) || 0;
        const unidad = d.articulo?.unidad || '';
        return `• ${nombre}: ${cantidad} ${unidad}`.trimEnd();
    });

    const llegada = orden.fecha_llegada_estimada
        ? new Date(orden.fecha_llegada_estimada).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })
        : null;

    const lineas = [
        '🛒 *Se pidió* — ' + (orden.proveedor?.nombre || 'proveedor por asignar'),
        `Orden: ${orden.ticket_id}`,
        '',
        ...articulos,
        '',
        llegada ? `📅 Llegada estimada: ${llegada}` : '📅 Sin fecha de llegada capturada'
    ].filter(l => l !== null);

    // Va marcado como 'orden_aprobada': el bot contable lo INTERCEPTA en vez de publicarlo
    // tal cual, porque autorizar no es pedir. Con un proveedor que no es de crédito, el
    // material no sale hasta que se le paga, así que el bot retiene el aviso hasta cruzar el
    // pago; y la fecha de llegada la completa él (tiempos conocidos, o le pregunta a compras).
    // Aquí solo se aporta el dato: quién, qué y el folio.
    try {
        await AvisoWhatsApp.create({
            destino: 'requisiciones',
            tipo: 'orden_aprobada',
            referencia_id: orden.id,
            mensaje: lineas.join('\n').slice(0, 4000)
        });
        return true;
    } catch (error) {
        // 12-dic-2026 · El Inicio recibe el fallo para registrar solo su tipo.
        if (registroPrivado) throw error;
        console.error('⚠️ No se pudo encolar el aviso de orden aprobada:', error.message);
        return false;
    }
};

export default {
    isWhatsAppEnabled,
    enviarWhatsApp,
    avisarLlegoMaterial,
    avisarResultadoConteo,
    avisarConteosCiclicosSemana,
    avisarRequisicionesOrdenAprobada
};
