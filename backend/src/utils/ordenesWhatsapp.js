/**
 * Reglas de las órdenes de compra que se deciden por WhatsApp (10-dic-2026). Sin dependencias: se prueban sin base.
 */

/** Minutos en los que una reacción nueva todavía corrige la anterior (✅ → ❌ o ❌ → ✅). */
export const MINUTOS_PARA_CORREGIR = () => Number(process.env.ORDENES_MINUTOS_CORREGIR || 15);

/**
 * ¿Se puede cambiar la decisión ya aplicada? Pura, para probarla sin base.
 * Devuelve { ok, motivo, minutos }.
 */
export const puedeCambiarDecision = ({ estado, aprobado, fechaAprobacion, recibido = 0, ahora = Date.now() }) => {
    const actual = estado === 'enviada' ? true : estado === 'rechazada' ? false : null;
    if (actual === null) return { ok: false, motivo: 'estado' };
    if (actual === aprobado) return { ok: false, motivo: 'igual' };
    if (recibido > 0) return { ok: false, motivo: 'recibida' };
    const minutos = fechaAprobacion ? (ahora - new Date(fechaAprobacion).getTime()) / 60000 : Infinity;
    if (minutos > MINUTOS_PARA_CORREGIR()) return { ok: false, motivo: 'tarde', minutos: Math.round(minutos) };
    return { ok: true };
};

/** Además de quien pidió la orden, pueden cancelarla por WhatsApp estos roles. */
export const ROLES_CANCELAN = ['administrador', 'compras'];
