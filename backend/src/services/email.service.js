import { Resend } from 'resend';
import jwt from 'jsonwebtoken';
import { createHash } from 'crypto';
import { generarPDFOrdenCompra } from '../utils/ordenCompraPDF.js';
import { Usuario, OrdenCompra, Proveedor } from '../models/index.js';

// Inicializar Resend
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// Destinatarios de notificaciones de órdenes
const ADMIN_EMAILS = [
    'direccion@3gvelarias.com',
    '3gvelarias@gmail.com'
];

/**
 * Correo de órdenes en dos pasos (A9 · PLA-06).
 *
 * Las ligas del correo se firman con OC_CORREO_SECRETO; si falta, con JWT_SECRET como antes (y se avisa una vez).
 * Así el inicio de sesión unificado puede cambiar JWT_SECRET sin romper los correos que ya salieron.
 *
 * La liga de «Aprobar» lleva `typ: 'oc-aprobacion'`, la HUELLA de la orden (proveedor, artículos, cantidades, precios y
 * total en el momento de pedir la autorización) y `para` (el buzón al que se mandó). Abrirla ya no aprueba: muestra el
 * resumen y el botón «Aprobar» (POST). Si la orden cambió después del correo, la huella no coincide y no se aprueba.
 * Las ligas viejas (sin huella, firmadas con JWT_SECRET) valen mientras no expiren y solo si la orden no se editó
 * después de mandarlas. La liga de «Rechazar» no cambia (ya era de dos pasos).
 */
let avisoSecretoCorreo = false;
const secretoCorreo = () => {
    if (process.env.OC_CORREO_SECRETO) return process.env.OC_CORREO_SECRETO;
    if (!avisoSecretoCorreo) {
        avisoSecretoCorreo = true;
        console.warn('⚠️ OC_CORREO_SECRETO no está configurado: las ligas del correo de órdenes se firman con JWT_SECRET');
    }
    return process.env.JWT_SECRET;
};

/**
 * Huella de lo que se autoriza: proveedor, artículos, cantidades, precios y total. Cambia si alguien edita la orden.
 * La orden debe venir con `detalles`.
 */
export const huellaOrden = (orden) => {
    const n = (v, d) => (Number.parseFloat(v) || 0).toFixed(d);
    const detalles = (orden?.detalles || [])
        .map(d => [Number(d.articulo_id), n(d.cantidad_solicitada, 3), n(d.costo_unitario, 2)])
        .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]));
    const base = JSON.stringify({ proveedor: orden?.proveedor_id ?? null, detalles, total: n(orden?.total_estimado, 2) });
    return createHash('sha256').update(base).digest('hex').slice(0, 32);
};

/**
 * Generar token seguro para aprobar por email
 * @param {Object} [extra] - para «aprobar»: { huella, para }
 */
export const generarTokenAprobacion = (ordenId, accion, extra = null) => {
    const datos = accion === 'aprobar' && extra
        ? { orden_id: ordenId, accion, typ: 'oc-aprobacion', huella: extra.huella, para: extra.para }
        : { orden_id: ordenId, accion };
    return jwt.sign(
        datos,
        secretoCorreo(),
        { expiresIn: '72h' } // Token válido por 72 horas
    );
};

/**
 * Verificar token de aprobación por email.
 * Acepta las ligas firmadas con OC_CORREO_SECRETO y, mientras no expiren (72 h), las que salieron firmadas con
 * JWT_SECRET antes de configurarlo.
 */
export const verificarTokenAprobacion = (token) => {
    const secretos = [...new Set([secretoCorreo(), process.env.JWT_SECRET].filter(Boolean))];
    for (const secreto of secretos) {
        try {
            return jwt.verify(token, secreto);
        } catch (error) { /* se prueba el siguiente */ }
    }
    return null;
};

/**
 * Generar HTML del email para aprobación de orden
 */
const generarEmailAprobacion = (orden, tokenAprobar, frontendUrl) => {
    const detallesHTML = orden.detalles?.map(d => `
        <tr>
            <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; font-size: 14px; color: #374151;">
                ${d.articulo?.nombre || 'Sin nombre'}
            </td>
            <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; font-size: 14px; color: #374151; text-align: center;">
                ${parseFloat(d.cantidad_solicitada).toFixed(0)} ${d.articulo?.unidad || ''}
            </td>
            <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; font-size: 14px; color: #374151; text-align: right;">
                $${parseFloat(d.costo_unitario || 0).toFixed(2)}
            </td>
            <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; font-size: 14px; font-weight: 600; color: #374151; text-align: right;">
                $${parseFloat(d.subtotal || 0).toFixed(2)}
            </td>
        </tr>
    `).join('') || '';

    const backendUrl = process.env.BACKEND_URL || 'https://inventario-3g-production.up.railway.app';
    const tokenRechazar = generarTokenAprobacion(orden.id, 'rechazar');
    const aprobarUrl = `${backendUrl}/api/ordenes-compra/aprobar-email?token=${tokenAprobar}`;
    const rechazarUrl = `${backendUrl}/api/ordenes-compra/rechazar-email?token=${tokenRechazar}`;

    return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; padding: 20px;">

        <!-- Header -->
        <div style="background: linear-gradient(135deg, #991b1b 0%, #dc2626 100%); border-radius: 12px 12px 0 0; padding: 30px; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 22px; font-weight: 700;">
                🔔 Orden de Compra Pendiente
            </h1>
            <p style="color: #fecaca; margin: 8px 0 0; font-size: 14px;">
                Requiere tu aprobación
            </p>
        </div>

        <!-- Body -->
        <div style="background: white; padding: 30px; border-radius: 0 0 12px 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.07);">

            <!-- Info principal -->
            <div style="background: #fef3c7; border: 1px solid #fbbf24; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
                <p style="margin: 0; font-size: 14px; color: #92400e;">
                    <strong>${orden.creador?.nombre || 'Un usuario'}</strong> ha creado una nueva orden de compra y necesita tu aprobación.
                </p>
            </div>

            <!-- Datos de la orden -->
            <table style="width: 100%; margin-bottom: 24px;">
                <tr>
                    <td style="padding: 8px 0;">
                        <span style="font-size: 12px; color: #6b7280; text-transform: uppercase; font-weight: 600;">Ticket</span><br>
                        <span style="font-size: 16px; font-weight: 700; color: #111827;">${orden.ticket_id}</span>
                    </td>
                    <td style="padding: 8px 0;">
                        <span style="font-size: 12px; color: #6b7280; text-transform: uppercase; font-weight: 600;">Total Estimado</span><br>
                        <span style="font-size: 16px; font-weight: 700; color: #059669;">$${parseFloat(orden.total_estimado || 0).toFixed(2)}</span>
                    </td>
                </tr>
                <tr>
                    <td style="padding: 8px 0;">
                        <span style="font-size: 12px; color: #6b7280; text-transform: uppercase; font-weight: 600;">Proveedor</span><br>
                        <span style="font-size: 14px; color: #374151;">${orden.proveedor?.nombre || 'Sin proveedor'}</span>
                    </td>
                    <td style="padding: 8px 0;">
                        <span style="font-size: 12px; color: #6b7280; text-transform: uppercase; font-weight: 600;">Creado por</span><br>
                        <span style="font-size: 14px; color: #374151;">${orden.creador?.nombre || 'N/A'}</span>
                    </td>
                </tr>
                ${orden.observaciones ? `
                <tr>
                    <td colspan="2" style="padding: 8px 0;">
                        <span style="font-size: 12px; color: #6b7280; text-transform: uppercase; font-weight: 600;">Observaciones</span><br>
                        <span style="font-size: 14px; color: #374151;">${orden.observaciones}</span>
                    </td>
                </tr>
                ` : ''}
            </table>

            <!-- Tabla de artículos -->
            <h3 style="font-size: 14px; color: #374151; margin: 0 0 12px; font-weight: 600;">📦 Artículos (${orden.detalles?.length || 0})</h3>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px;">
                <thead>
                    <tr style="background: #f9fafb;">
                        <th style="padding: 10px 12px; text-align: left; font-size: 12px; color: #6b7280; font-weight: 600; border-bottom: 2px solid #e5e7eb;">Artículo</th>
                        <th style="padding: 10px 12px; text-align: center; font-size: 12px; color: #6b7280; font-weight: 600; border-bottom: 2px solid #e5e7eb;">Cantidad</th>
                        <th style="padding: 10px 12px; text-align: right; font-size: 12px; color: #6b7280; font-weight: 600; border-bottom: 2px solid #e5e7eb;">Costo Unit.</th>
                        <th style="padding: 10px 12px; text-align: right; font-size: 12px; color: #6b7280; font-weight: 600; border-bottom: 2px solid #e5e7eb;">Subtotal</th>
                    </tr>
                </thead>
                <tbody>
                    ${detallesHTML}
                </tbody>
                <tfoot>
                    <tr style="background: #f0fdf4;">
                        <td colspan="3" style="padding: 12px; font-size: 14px; font-weight: 700; color: #374151; text-align: right;">Total:</td>
                        <td style="padding: 12px; font-size: 16px; font-weight: 700; color: #059669; text-align: right;">$${parseFloat(orden.total_estimado || 0).toFixed(2)}</td>
                    </tr>
                </tfoot>
            </table>

            <!-- Botones de acción -->
            <div style="text-align: center; margin-top: 32px;">
                <p style="font-size: 13px; color: #6b7280; margin: 0 0 16px;">¿Qué deseas hacer con esta orden?</p>

                <table style="width: 100%; max-width: 400px; margin: 0 auto;">
                    <tr>
                        <td style="padding: 0 8px;">
                            <a href="${aprobarUrl}" style="display: block; background: #059669; color: white; text-decoration: none; padding: 14px 24px; border-radius: 8px; font-size: 16px; font-weight: 700; text-align: center;">
                                ✅ Aprobar Orden
                            </a>
                        </td>
                        <td style="padding: 0 8px;">
                            <a href="${rechazarUrl}" style="display: block; background: #dc2626; color: white; text-decoration: none; padding: 14px 24px; border-radius: 8px; font-size: 16px; font-weight: 700; text-align: center;">
                                ❌ Rechazar
                            </a>
                        </td>
                    </tr>
                </table>

                <p style="font-size: 11px; color: #9ca3af; margin: 16px 0 0;">
                    Los dos botones abren una página para confirmar: al aprobar verás el resumen y el botón «Aprobar»; al rechazar, un formulario para escribir el motivo.
                    <br>Si la orden cambia después de este correo, este enlace ya no la aprueba. Estos enlaces expiran en 72 horas.
                </p>
            </div>
        </div>

        <!-- Footer -->
        <div style="text-align: center; padding: 20px;">
            <p style="font-size: 12px; color: #9ca3af; margin: 0;">
                3G Arquitectura Textil — Sistema de Inventario
            </p>
        </div>
    </div>
</body>
</html>
    `;
};

/**
 * Correo de órdenes por autorizar (D6 · PLA-18, decisión N4). OC_CORREO_MODO:
 *   - `aprobar` (por omisión, = hoy con A9): un correo por orden con «Aprobar» y «Rechazar»;
 *   - `resumen` (recomendado): ya no sale un correo por orden; a las 8:00 de lunes a sábado sale UNO con la lista de
 *     órdenes por autorizar y la liga a cada una en Planta, sin botón (se autoriza en Planta o con la palomita);
 *   - `apagado`: ni uno ni otro.
 * Un valor que no se entiende se queda en `aprobar`. Las ligas de correos que ya salieron siguen valiendo.
 */
const MODOS_CORREO = new Set(['aprobar', 'resumen', 'apagado']);
let avisoModoCorreo = '';
export const modoCorreoOrdenes = () => {
    const v = String(process.env.OC_CORREO_MODO ?? '').trim().toLowerCase();
    if (!v) return 'aprobar';
    if (MODOS_CORREO.has(v)) return v;
    if (avisoModoCorreo !== v) { avisoModoCorreo = v; console.warn('⚠️ OC_CORREO_MODO no se entiende: se queda en «aprobar»'); }
    return 'aprobar';
};

/**
 * Enviar email de aprobación de orden usando Resend
 */
export const enviarEmailAprobacion = async (orden) => {
    try {
        // D6 · PLA-18: con OC_CORREO_MODO=resumen la orden va en el resumen de las 8:00; con «apagado», en ninguno.
        const modo = modoCorreoOrdenes();
        if (modo !== 'aprobar') {
            console.log(`📧 [correo-oc] OC_CORREO_MODO=${modo}: no sale el correo de la orden ${orden?.ticket_id}${modo === 'resumen' ? ' (va en el resumen de las 8:00)' : ''}`);
            return false;
        }
        console.log('📧 [RESEND] Iniciando envío de email de aprobación para orden:', orden?.ticket_id);
        // A15 · PLA-08: el registro solo dice si está configurada, nunca una parte de la llave.
        console.log('📧 [RESEND] RESEND_API_KEY:', process.env.RESEND_API_KEY ? 'configurado' : 'NO configurado');

        if (!resend) {
            console.log('⚠️ RESEND_API_KEY no configurado, no se puede enviar email');
            return false;
        }

        // A9 · PLA-06: un correo por buzón, para que la liga diga a quién se mandó («por correo a <buzón>»)
        const huella = huellaOrden(orden);
        let enviados = 0;
        for (const para of ADMIN_EMAILS) {
            const tokenAprobar = generarTokenAprobacion(orden.id, 'aprobar', { huella, para });
            const html = generarEmailAprobacion(orden, tokenAprobar);

            const { data, error } = await resend.emails.send({
                from: '3G Inventario <notificaciones@3gvelarias.com>',
                to: [para],
                subject: `🔔 Orden ${orden.ticket_id} pendiente de aprobación — $${parseFloat(orden.total_estimado || 0).toFixed(2)}`,
                html
            });

            if (error) {
                console.error('❌ [RESEND] Error al enviar email:', error);
                continue;
            }

            console.log(`📧 [RESEND] ✅ Email enviado exitosamente: ${data.id}`);
            enviados++;
        }
        return enviados > 0;
    } catch (error) {
        console.error('❌ [RESEND] Error al enviar email de aprobación:', error.message);
        console.error('❌ [RESEND] Stack:', error.stack);
        return false;
    }
};

const escH = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pesosMX = (v) => `$${(Number.parseFloat(v) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fechaCortaMX = (d) => new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'short' }).format(d);

/** HTML del resumen diario (sin botones: cada orden liga a su detalle en Planta). */
export const generarEmailResumen = (ordenes, { seCancelanHoy = [], fecha = new Date() } = {}) => {
    const planta = (process.env.FRONTEND_URL || 'https://inventario-3-g.vercel.app').replace(/\/$/, '');
    const cancelan = new Set(seCancelanHoy);
    const total = ordenes.reduce((s, o) => s + (Number.parseFloat(o.total_estimado) || 0), 0);
    const renglones = ordenes.map(o => `
                <tr>
                    <td style="padding:12px 8px 12px 0;border-bottom:1px solid #e5e7eb;vertical-align:top;">
                        <a href="${escH(planta)}/ordenes-compra?orden=${encodeURIComponent(o.ticket_id)}" style="color:#1d4ed8;font-weight:700;text-decoration:none;">${escH(o.ticket_id)}</a>
                        <div style="font-size:13px;color:#6b7280;margin-top:2px;">${escH(o.proveedor?.nombre || 'Sin proveedor')} · la pidió ${escH(o.creador?.nombre || '—')} · ${escH(fechaCortaMX(new Date(o.created_at)))}</div>
                        ${cancelan.has(o.ticket_id) ? '<div style="font-size:13px;color:#b91c1c;font-weight:600;margin-top:4px;">Se cancela hoy a las 8:15 si nadie la autoriza</div>' : ''}
                    </td>
                    <td style="padding:12px 0 12px 8px;border-bottom:1px solid #e5e7eb;text-align:right;white-space:nowrap;font-weight:600;color:#111827;vertical-align:top;">${pesosMX(o.total_estimado)}</td>
                </tr>`).join('');
    return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
    <div style="max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#ffffff;border-radius:16px;padding:28px 24px;box-shadow:0 4px 6px rgba(0,0,0,0.07);">
            <p style="margin:0 0 4px;font-size:13px;color:#6b7280;text-transform:uppercase;font-weight:600;">Planta · Compras · ${escH(new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', weekday: 'long', day: 'numeric', month: 'long' }).format(fecha))}</p>
            <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">Órdenes de compra por autorizar: ${ordenes.length}</h1>
            <p style="margin:0 0 20px;font-size:15px;color:#374151;line-height:1.5;">Se autorizan en Planta (Compras › Órdenes de compra) o con la palomita en el grupo Compras. Cada folio abre su orden.</p>
            <table style="width:100%;border-collapse:collapse;font-size:15px;">
                <tbody>${renglones}</tbody>
                <tfoot><tr><td style="padding:12px 8px 0 0;font-weight:700;color:#374151;">Total</td><td style="padding:12px 0 0 8px;text-align:right;font-weight:700;color:#111827;">${pesosMX(total)}</td></tr></tfoot>
            </table>
            <p style="margin:24px 0 0;font-size:12px;color:#6b7280;line-height:1.5;">Este resumen sale de lunes a sábado a las 8:00 y solo si hay órdenes por autorizar. Ya no sale un correo por cada orden.</p>
        </div>
        <p style="text-align:center;font-size:12px;color:#9ca3af;margin:16px 0 0;">3G Arquitectura Textil — Sistema de Inventario</p>
    </div>
</body>
</html>`;
};

/**
 * Resumen diario de órdenes por autorizar (OC_CORREO_MODO=resumen; lo llama la tarea de las 8:00 de cronJobs.js).
 * No sale si no hay órdenes. Un solo correo a Dirección (no lleva ligas firmadas).
 * @param {{ seCancelanHoy?: string[] }} opciones - folios que la tarea de las 8:15 cancelaría hoy
 */
export const enviarResumenOrdenesPorAutorizar = async ({ seCancelanHoy = [] } = {}) => {
    try {
        const ordenes = await OrdenCompra.findAll({
            where: { estado: 'pendiente_aprobacion' },
            include: [
                { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false },
                { model: Usuario, as: 'creador', attributes: ['id', 'nombre'], required: false }
            ],
            order: [['created_at', 'ASC'], ['id', 'ASC']]
        });
        if (!ordenes.length) {
            console.log('📧 [correo-oc] Resumen de las 8:00: no hay órdenes por autorizar, no sale correo');
            return { enviado: false, ordenes: 0 };
        }
        if (!resend) {
            console.log('⚠️ RESEND_API_KEY no configurado, no se puede enviar el resumen');
            return { enviado: false, ordenes: ordenes.length };
        }
        const { error } = await resend.emails.send({
            from: '3G Inventario <notificaciones@3gvelarias.com>',
            to: ADMIN_EMAILS,
            subject: `🔔 ${ordenes.length} ${ordenes.length === 1 ? 'orden' : 'órdenes'} de compra por autorizar`,
            html: generarEmailResumen(ordenes, { seCancelanHoy })
        });
        if (error) {
            console.error('❌ [correo-oc] Error al enviar el resumen:', error.message || error);
            return { enviado: false, ordenes: ordenes.length };
        }
        console.log(`📧 [correo-oc] Resumen de las 8:00 enviado: ${ordenes.length} orden(es) por autorizar`);
        return { enviado: true, ordenes: ordenes.length };
    } catch (error) {
        console.error('❌ [correo-oc] Error al armar el resumen:', error.message);
        return { enviado: false, ordenes: 0 };
    }
};

/**
 * Prueba del correo de órdenes (A16 · PLA-01), solo administración.
 * GET solo dice si cada dato está configurado (sí/no): nunca partes de la llave.
 * POST manda el correo de prueba a Dirección.
 */
export const testEmail = async (req, res) => {
    const config = {
        RESEND_API_KEY: process.env.RESEND_API_KEY ? 'sí' : 'no',
        BACKEND_URL: process.env.BACKEND_URL ? 'sí' : 'no'
    };

    try {
        console.log('🧪 [TEST EMAIL] Configurado:', config);

        if (req.method !== 'POST') {
            return res.json({ message: 'Para mandar el correo de prueba usa POST en esta misma ruta.', configurado: config });
        }

        if (!resend) {
            return res.json({ success: false, message: 'RESEND_API_KEY no configurado', configurado: config });
        }

        const { data, error } = await resend.emails.send({
            from: '3G Inventario <notificaciones@3gvelarias.com>',
            to: ADMIN_EMAILS,
            subject: '🧪 Email de prueba - Inventario 3G',
            html: '<h1>✅ Email de prueba exitoso</h1><p>Si ves este email, la configuración de Resend está correcta.</p>'
        });

        if (error) {
            console.error('❌ [TEST EMAIL] Error:', error);
            return res.json({ success: false, error: error.message, configurado: config });
        }

        return res.json({ success: true, messageId: data.id, configurado: config });
    } catch (error) {
        console.error('❌ [TEST EMAIL] Error:', error.message);
        return res.json({
            success: false,
            error: error.message,
            configurado: config
        });
    }
};

/**
 * Enviar email de notificación cuando se aprueba/rechaza una orden
 * - Si se aprueba: envía a usuarios con rol 'compras' con el PDF adjunto
 * - Si se rechaza: envía al creador con el motivo
 */
export const enviarEmailEstadoOrden = async (orden, estado, motivo = null, aprobadoPor = null, { registroPrivado = false } = {}) => {
    // 12-dic-2026 · El correo del Inicio sigue saliendo, sin registrar destinatarios ni errores con su contenido.
    const registro = registroPrivado ? { log: () => {}, error: () => {} } : console;
    try {
        registro.log(`📧 [enviarEmailEstadoOrden] Iniciando envío para orden ${orden?.ticket_id || 'sin ticket'}, estado: ${estado}`);

        if (!resend) {
            registro.error('❌ [enviarEmailEstadoOrden] Resend no está configurado (RESEND_API_KEY faltante)');
            return false;
        }

        const esAprobada = estado === 'aprobada';
        let destinatarios = [];

        if (esAprobada) {
            registro.log('📧 [enviarEmailEstadoOrden] Buscando usuarios con rol "compras" activos...');

            // Si la orden fue aprobada, enviar a usuarios con rol 'compras'
            const usuariosCompras = await Usuario.findAll({
                where: { rol: 'compras', activo: true },
                attributes: ['email', 'nombre', 'rol', 'activo']
            });

            registro.log(`📧 [enviarEmailEstadoOrden] Usuarios encontrados: ${usuariosCompras.length}`);
            usuariosCompras.forEach(u => {
                registro.log(`   - ${u.nombre} (${u.email || 'SIN EMAIL'}) - rol: ${u.rol}, activo: ${u.activo}`);
            });

            if (!usuariosCompras || usuariosCompras.length === 0) {
                registro.error('❌ [enviarEmailEstadoOrden] No hay usuarios con rol "compras" activos en la base de datos');
                return false;
            }

            destinatarios = usuariosCompras.map(u => u.email).filter(e => e && e.trim());

            if (destinatarios.length === 0) {
                registro.error('❌ [enviarEmailEstadoOrden] Usuarios de compras encontrados pero ninguno tiene email válido');
                return false;
            }

            registro.log(`📧 [enviarEmailEstadoOrden] Enviando email de aprobación a ${destinatarios.length} usuario(s) de compras: ${destinatarios.join(', ')}`);
        } else {
            // Si la orden fue rechazada, enviar al creador
            const creadorEmail = orden.creador?.email;

            registro.log(`📧 [enviarEmailEstadoOrden] Enviando email de rechazo al creador: ${creadorEmail || 'SIN EMAIL'}`);

            if (!creadorEmail) {
                registro.error('❌ [enviarEmailEstadoOrden] No se pudo enviar email: creador sin email');
                return false;
            }

            destinatarios = [creadorEmail];
        }

        const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin: 0; padding: 0; background-color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: ${esAprobada ? '#059669' : '#dc2626'}; border-radius: 12px 12px 0 0; padding: 30px; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 22px;">
                ${esAprobada ? '✅ Orden Aprobada' : '❌ Orden Rechazada'}
            </h1>
        </div>
        <div style="background: white; padding: 30px; border-radius: 0 0 12px 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.07);">
            <p style="font-size: 14px; color: #374151;">
                Tu orden <strong>${orden.ticket_id}</strong> ha sido
                <strong style="color: ${esAprobada ? '#059669' : '#dc2626'};">
                    ${esAprobada ? 'aprobada' : 'rechazada'}
                </strong>
                por <strong>${aprobadoPor || 'un administrador'}</strong>.
            </p>
            ${!esAprobada && motivo ? `
            <div style="background: #fef2f2; border: 1px solid #fca5a5; border-radius: 8px; padding: 16px; margin-top: 16px;">
                <p style="font-size: 12px; color: #991b1b; font-weight: 600; margin: 0 0 4px;">Motivo del rechazo:</p>
                <p style="font-size: 14px; color: #7f1d1d; margin: 0;">${motivo}</p>
            </div>
            ` : ''}
            ${esAprobada ? '<p style="font-size: 14px; color: #059669;">Ya puedes enviar la orden al proveedor desde el sistema. El PDF adjunto contiene los detalles completos.</p>' : ''}
        </div>
    </div>
</body>
</html>`;

        const emailData = {
            from: '3G Inventario <notificaciones@3gvelarias.com>',
            to: destinatarios,
            subject: `${esAprobada ? '✅' : '❌'} Orden ${orden.ticket_id} ${esAprobada ? 'aprobada' : 'rechazada'}`,
            html
        };

        // Si la orden fue aprobada, generar y adjuntar el PDF
        if (esAprobada) {
            try {
                registro.log(`📄 [enviarEmailEstadoOrden] Generando PDF para orden: ${orden.ticket_id}`);
                const pdfBuffer = await generarPDFOrdenCompra(orden);
                emailData.attachments = [{
                    filename: `Orden-Compra-${orden.ticket_id}.pdf`,
                    content: pdfBuffer
                }];
                registro.log(`✅ [enviarEmailEstadoOrden] PDF generado exitosamente (${pdfBuffer.length} bytes)`);
            } catch (pdfError) {
                registro.error(`❌ [enviarEmailEstadoOrden] Error al generar PDF:`, pdfError);
                registro.error(`   Stack:`, pdfError.stack);
                // Continuar enviando el email sin el PDF
            }
        }

        registro.log(`📧 [enviarEmailEstadoOrden] Enviando email a través de Resend...`);
        registro.log(`   From: ${emailData.from}`);
        registro.log(`   To: ${emailData.to.join(', ')}`);
        registro.log(`   Subject: ${emailData.subject}`);

        const { data, error } = await resend.emails.send(emailData);

        if (error) {
            // 12-dic-2026 · La decisión del Inicio registra el tipo del fallo de Resend.
            if (registroPrivado) throw error;
            registro.error(`❌ [enviarEmailEstadoOrden] Error al enviar email de estado:`, error);
            registro.error(`   Error details:`, JSON.stringify(error, null, 2));
            return false;
        }

        registro.log(`✅ [enviarEmailEstadoOrden] Email enviado exitosamente. ID: ${data?.id}`);
        registro.log(`   Destinatarios: ${destinatarios.join(', ')}`);
        return true;
    } catch (error) {
        // 12-dic-2026 · El Inicio recibe el fallo para poder registrarlo una sola vez.
        if (registroPrivado) throw error;
        registro.error(`❌ [enviarEmailEstadoOrden] Error inesperado:`, error);
        registro.error(`   Stack:`, error.stack);
        return false;
    }
};

/**
 * Enviar email de notificación cuando un no-administrador cancela una orden
 * @param {Object} orden - Orden de compra cancelada con sus relaciones
 * @param {string} motivo - Motivo de la cancelación
 * @param {string} canceladoPor - Nombre del usuario que canceló
 * @param {string} rolUsuario - Rol del usuario que canceló
 * @returns {Promise<boolean>} - true si se envió exitosamente
 */
export const enviarEmailOrdenCancelada = async (orden, motivo, canceladoPor, rolUsuario) => {
    try {
        console.log(`📧 [enviarEmailOrdenCancelada] Notificando cancelación de orden ${orden?.ticket_id || 'sin ticket'}`);
        console.log(`   Cancelado por: ${canceladoPor} (${rolUsuario})`);

        if (!resend) {
            console.error('❌ [enviarEmailOrdenCancelada] Resend no está configurado (RESEND_API_KEY faltante)');
            return false;
        }

        // Generar detalles de artículos
        const detallesHTML = orden.detalles?.map(d => `
            <tr>
                <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; font-size: 14px; color: #374151;">
                    ${d.articulo?.nombre || 'Sin nombre'}
                </td>
                <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; font-size: 14px; color: #374151; text-align: center;">
                    ${parseFloat(d.cantidad_solicitada).toFixed(0)} ${d.articulo?.unidad || ''}
                </td>
                <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; font-size: 14px; color: #374151; text-align: right;">
                    $${parseFloat(d.costo_unitario || 0).toFixed(2)}
                </td>
            </tr>
        `).join('') || '<tr><td colspan="3" style="padding: 12px; text-align: center; color: #9ca3af;">Sin artículos</td></tr>';

        const totalGeneral = orden.detalles?.reduce((sum, d) =>
            sum + (parseFloat(d.cantidad_solicitada) * parseFloat(d.costo_unitario || 0)), 0
        ) || 0;

        const html = `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Orden Cancelada</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f3f4f6;">
    <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background-color: white; border-radius: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.1); overflow: hidden;">
            <!-- Header con alerta roja -->
            <div style="background: linear-gradient(135deg, #dc2626 0%, #b91c1c 100%); padding: 32px 24px; text-align: center;">
                <div style="font-size: 48px; margin-bottom: 12px;">⚠️</div>
                <h1 style="margin: 0; color: white; font-size: 28px; font-weight: 700;">Orden de Compra Cancelada</h1>
            </div>

            <!-- Contenido -->
            <div style="padding: 32px 24px;">
                <div style="background-color: #fef2f2; border-left: 4px solid #dc2626; padding: 16px; margin-bottom: 24px; border-radius: 4px;">
                    <p style="margin: 0; color: #7f1d1d; font-size: 15px; line-height: 1.6;">
                        <strong>${canceladoPor}</strong> (${rolUsuario}) ha cancelado la orden de compra <strong>${orden.ticket_id}</strong>.
                    </p>
                </div>

                <!-- Información de la orden -->
                <div style="margin-bottom: 24px;">
                    <h2 style="margin: 0 0 16px 0; color: #111827; font-size: 18px; font-weight: 600;">Información de la Orden</h2>
                    <table style="width: 100%; border-collapse: collapse;">
                        <tr>
                            <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">Orden ID:</td>
                            <td style="padding: 8px 0; color: #111827; font-size: 14px; font-weight: 600; text-align: right;">${orden.ticket_id}</td>
                        </tr>
                        <tr>
                            <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">Proveedor:</td>
                            <td style="padding: 8px 0; color: #111827; font-size: 14px; font-weight: 600; text-align: right;">${orden.proveedor?.nombre || 'Sin proveedor'}</td>
                        </tr>
                        <tr>
                            <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">Estado anterior:</td>
                            <td style="padding: 8px 0; color: #111827; font-size: 14px; font-weight: 600; text-align: right;">${orden.estado}</td>
                        </tr>
                        <tr>
                            <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">Creado por:</td>
                            <td style="padding: 8px 0; color: #111827; font-size: 14px; font-weight: 600; text-align: right;">${orden.creador?.nombre || 'N/A'}</td>
                        </tr>
                    </table>
                </div>

                <!-- Motivo de cancelación -->
                <div style="margin-bottom: 24px;">
                    <h2 style="margin: 0 0 12px 0; color: #111827; font-size: 18px; font-weight: 600;">Motivo de Cancelación</h2>
                    <div style="background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; padding: 16px;">
                        <p style="margin: 0; color: #374151; font-size: 14px; line-height: 1.6; white-space: pre-wrap;">${motivo}</p>
                    </div>
                </div>

                <!-- Artículos de la orden -->
                <div style="margin-bottom: 24px;">
                    <h2 style="margin: 0 0 16px 0; color: #111827; font-size: 18px; font-weight: 600;">Artículos</h2>
                    <div style="border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
                        <table style="width: 100%; border-collapse: collapse;">
                            <thead>
                                <tr style="background-color: #f9fafb;">
                                    <th style="padding: 12px; text-align: left; font-size: 13px; font-weight: 600; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px;">Artículo</th>
                                    <th style="padding: 12px; text-align: center; font-size: 13px; font-weight: 600; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px;">Cantidad</th>
                                    <th style="padding: 12px; text-align: right; font-size: 13px; font-weight: 600; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px;">Costo Unit.</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${detallesHTML}
                            </tbody>
                            <tfoot>
                                <tr style="background-color: #f9fafb;">
                                    <td colspan="2" style="padding: 16px 12px; font-weight: 600; font-size: 15px; color: #111827;">Total</td>
                                    <td style="padding: 16px 12px; font-weight: 700; font-size: 16px; color: #111827; text-align: right;">$${totalGeneral.toFixed(2)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>

                <!-- Información adicional -->
                <div style="background-color: #fffbeb; border: 1px solid #fcd34d; border-radius: 6px; padding: 16px; margin-bottom: 24px;">
                    <p style="margin: 0; color: #78350f; font-size: 13px; line-height: 1.6;">
                        ℹ️ Esta es una notificación automática porque un usuario con rol <strong>${rolUsuario}</strong> canceló una orden.
                        Si tiene dudas, contacte a <strong>${canceladoPor}</strong>.
                    </p>
                </div>
            </div>

            <!-- Footer -->
            <div style="background-color: #f9fafb; padding: 20px 24px; text-align: center; border-top: 1px solid #e5e7eb;">
                <p style="margin: 0 0 8px 0; color: #6b7280; font-size: 13px;">Sistema de Inventario 3G Velarias</p>
                <p style="margin: 0; color: #9ca3af; font-size: 12px;">Este es un mensaje automático, por favor no responder a este correo</p>
            </div>
        </div>
    </div>
</body>
</html>`;

        const emailData = {
            from: '3G Inventario <notificaciones@3gvelarias.com>',
            to: ADMIN_EMAILS,
            subject: `⚠️ Orden ${orden.ticket_id} cancelada por ${canceladoPor}`,
            html
        };

        console.log(`📧 [enviarEmailOrdenCancelada] Enviando email a través de Resend...`);
        console.log(`   From: ${emailData.from}`);
        console.log(`   To: ${emailData.to.join(', ')}`);
        console.log(`   Subject: ${emailData.subject}`);

        const { data, error } = await resend.emails.send(emailData);

        if (error) {
            console.error(`❌ [enviarEmailOrdenCancelada] Error al enviar email:`, error);
            console.error(`   Error details:`, JSON.stringify(error, null, 2));
            return false;
        }

        console.log(`✅ [enviarEmailOrdenCancelada] Email enviado exitosamente. ID: ${data?.id}`);
        console.log(`   Destinatarios: ${ADMIN_EMAILS.join(', ')}`);
        return true;
    } catch (error) {
        console.error(`❌ [enviarEmailOrdenCancelada] Error inesperado:`, error);
        console.error(`   Stack:`, error.stack);
        return false;
    }
};

export default {
    enviarEmailAprobacion,
    enviarResumenOrdenesPorAutorizar,
    modoCorreoOrdenes,
    enviarEmailEstadoOrden,
    enviarEmailOrdenCancelada,
    generarTokenAprobacion,
    verificarTokenAprobacion,
    huellaOrden
};
