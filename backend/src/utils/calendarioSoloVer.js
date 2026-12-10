/**
 * Junta con Isa del 5-dic-2026, n.º 3 (parte del Taller): «el calendario lo muevo todos los días; por eso yo prohíbo que
 * lo mueva alguien más». El máster es la agenda de Operación; el calendario del Taller es solo para ver.
 *
 * En el Taller el calendario ya no escribe nada (todas sus rutas son de lectura), pero no lo dice: Isa lo ve en su panel y
 * no sabe cuál es «el suyo». Con la bandera TALLER_CALENDARIO_SOLO_VER (APAGADA), la pantalla lo dice («Solo para ver») y a
 * administración le da el botón a la agenda de Operación, donde sí se mueve. Apagada: GET /api/calendario/solo-ver
 * responde 404 y la pantalla queda como hoy.
 */
const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);

export const BANDERA_CALENDARIO_SOLO_VER = 'TALLER_CALENDARIO_SOLO_VER';

/** ¿Está encendida? Apagada por omisión. */
export const calendarioSoloVer = (env = process.env) =>
    SI.has(String(env[BANDERA_CALENDARIO_SOLO_VER] ?? '').trim().toLowerCase());

/** Dónde se mueven las fechas: la agenda de Operación (página /agenda, AGENDA_OBRAS en Operación). */
export const LIGA_AGENDA_OPERACION = 'https://operacion.3gvelarias.com/agenda';

/** Quién ve el botón a la agenda (los que la mueven allá). Los demás solo ven el aviso. */
export const ROLES_LIGA_AGENDA = ['administrador'];

/** Lo que responde GET /api/calendario/solo-ver para ese usuario (solo con la bandera encendida). Pura. */
export const estadoSoloVer = (usuario) => ({
    activo: true,
    liga: ROLES_LIGA_AGENDA.includes(usuario?.rol) ? LIGA_AGENDA_OPERACION : null
});

/** Antes de pedir sesión: apagada, 404 para todos (como si la ruta no existiera). */
export const soloConSoloVer = (env = process.env) => (req, res, next) =>
    (calendarioSoloVer(env) ? next() : res.status(404).json({ success: false, message: 'No existe' }));

/** GET /api/calendario/solo-ver (encendida y con sesión): { activo: true, liga }. */
export const responderSoloVer = (req, res) => res.json({ success: true, data: estadoSoloVer(req.usuario) });

export default { calendarioSoloVer, estadoSoloVer, soloConSoloVer, responderSoloVer, LIGA_AGENDA_OPERACION, ROLES_LIGA_AGENDA };
