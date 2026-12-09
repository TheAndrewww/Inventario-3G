import { sequelize } from '../config/database.js';
import { Usuario } from '../models/index.js';

/** El correo como se compara: sin espacios a los lados y en minúsculas. */
export const normalizarCorreo = (correo) => String(correo ?? '').trim().toLowerCase();

/**
 * Busca al usuario por correo. Primero el correo exacto; si no, sin importar espacios a los lados ni mayúsculas
 * (Planta guarda el correo como se tecleó, y un espacio de más dejaba fuera a quien sí tiene usuario).
 * Si así salen dos o más usuarios, no se elige a ninguno: devuelve null.
 */
export async function buscarUsuarioPorCorreo(correo, opciones = {}) {
    const c = normalizarCorreo(correo);
    if (!c || c.length > 100) return null;
    const exacto = await Usuario.findOne({ ...opciones, where: { email: String(correo).trim() } });
    if (exacto) return exacto;
    const varios = await Usuario.findAll({
        ...opciones,
        where: sequelize.where(sequelize.fn('lower', sequelize.fn('trim', sequelize.col('email'))), c),
        limit: 2
    });
    return varios.length === 1 ? varios[0] : null;
}
