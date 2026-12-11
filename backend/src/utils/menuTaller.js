// 10-dic-2026 · Etapa 1: Railway decide si se muestra el menú limpio y si se oculta el acceso al calendario.
const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);
const DESDE_CALENDARIO = Date.parse('2027-01-03T00:00:00-06:00');

export const menuTallerLimpio = (env = process.env) =>
    SI.has(String(env.TALLER_MENU_LIMPIO ?? '').trim().toLowerCase());

// 10-dic-2026 · TAL-04: se configura el ID local de una sola cuenta en Railway. La respuesta solo lleva un sí o un no.
export function estadoMenuTaller(usuario, env = process.env, ahora = Date.now()) {
    if (!menuTallerLimpio(env)) return null;
    const cuenta = String(env.TALLER_MENU_LIMPIO_CUENTA_CALENDARIO ?? '').trim();
    return {
        activo: true,
        ocultarCalendario: ahora >= DESDE_CALENDARIO && usuario?.rol === 'administrador' &&
            /^[1-9]\d*$/.test(cuenta) && String(usuario.id) === cuenta,
    };
}

// 10-dic-2026 · Apagada, la liga nueva cae en el mismo 404 que cualquier liga desconocida.
export const soloConMenuTallerLimpio = (_req, _res, next) =>
    menuTallerLimpio() ? next() : next('route');

export const responderMenuTaller = (req, res) =>
    res.set('Cache-Control', 'no-store').json({ success: true, data: estadoMenuTaller(req.usuario) });
