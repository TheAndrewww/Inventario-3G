import { verificarRol } from '../middleware/auth.middleware.js';

// 11-dic-2026 · R2-16: la bandera adopta el rol real de Almacén en las acciones acordadas.
const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);
export const BANDERA_PERMISOS_ALMACEN = 'TALLER_ROL_ALMACEN_PERMISOS';

export const permisosAlmacenEncendida = (env = process.env) =>
    SI.has(String(env[BANDERA_PERMISOS_ALMACEN] ?? '').trim().toLowerCase());

export const rolesConAlmacen = (roles, env) => permisosAlmacenEncendida(env)
    ? [...new Set(roles.map((rol) => rol === 'almacenista' ? 'almacen' : rol))]
    : roles;

// 11-dic-2026 · Lee la bandera en cada petición y conserva el texto del 403 de siempre cuando está apagada.
export const verificarRolAlmacen = (...roles) => (req, res, next) =>
    verificarRol(...rolesConAlmacen(roles))(req, res, next);

// 11-dic-2026 · Con la bandera apagada, Express sigue el recorrido de siempre.
export const soloConPermisosAlmacen = (_req, _res, next) =>
    permisosAlmacenEncendida() ? next() : next('route');

// 11-dic-2026 · La pantalla consulta el estado del servidor con su sesión.
export const responderPermisosAlmacen = (_req, res) =>
    res.set('Cache-Control', 'no-store').json({ success: true, data: { activo: true } });
