import { DataTypes } from 'sequelize';
import { sequelize } from '../config/database.js';

/**
 * 23-dic-2026 (el dueño: «el chiste sería de los que no están dentro del conteo cíclico, para irlo agrandando») ·
 * Artículos que Almacén agregó al conteo cíclico desde su panel. La rotación = los de Principal / Stock + estos.
 * Un renglón por artículo; quitarlo lo saca de la rotación (su historial de conteos se queda).
 * Tabla con su propio sync() al arrancar (crea si no existe; nunca alter).
 */
const ConteoCicloExtra = sequelize.define('ConteoCicloExtra', {
    articulo_id: {
        type: DataTypes.INTEGER,
        primaryKey: true
    },
    agregado_por: {
        type: DataTypes.INTEGER,
        allowNull: true,
        comment: 'Usuario de Planta que lo agregó'
    }
}, {
    tableName: 'conteo_ciclo_extras',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
});

export default ConteoCicloExtra;
