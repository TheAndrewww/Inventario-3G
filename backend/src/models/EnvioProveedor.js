import { DataTypes } from 'sequelize';
import { sequelize } from '../config/database.js';

/**
 * 20-dic-2026 (el dueño) · Mandar las órdenes al proveedor desde el WhatsApp de Oficina.
 *   proveedores_envio: a quién se le mandan solas al autorizarse.
 *   ordenes_envio: un renglón por orden, para que la misma orden no salga dos veces.
 * Tablas con su propio sync() al arrancar (crea si no existe; nunca alter).
 */
export const ProveedorEnvio = sequelize.define('ProveedorEnvio', {
    proveedor_id: { type: DataTypes.INTEGER, primaryKey: true },
    automatico: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    actualizado_por_id: { type: DataTypes.INTEGER, allowNull: true }
}, { tableName: 'proveedores_envio', timestamps: true, underscored: true });

export const OrdenEnvio = sequelize.define('OrdenEnvio', {
    orden_id: { type: DataTypes.INTEGER, primaryKey: true },
    estado: {
        type: DataTypes.STRING(20), allowNull: false, defaultValue: 'pendiente',
        comment: 'pendiente | enviando | enviado | no_salio | por_confirmar (se cortó al mandarla: no se repite sola)'
    },
    automatico: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    salir_desde: { type: DataTypes.DATE, allowNull: false },
    tomado_en: { type: DataTypes.DATE, allowNull: true },
    enviado_en: { type: DataTypes.DATE, allowNull: true },
    telefono: { type: DataTypes.STRING(10), allowNull: true },
    contacto: { type: DataTypes.STRING(100), allowNull: true },
    quien: { type: DataTypes.STRING(100), allowNull: true },
    error: { type: DataTypes.STRING(300), allowNull: true }
}, { tableName: 'ordenes_envio', timestamps: true, underscored: true });
