// 12-dic-2026 · Activar los documentos desde el servidor con los permisos de edición de camionetas.
export const documentosCamionetasActivos = (env = process.env) =>
    ['1', 'true', 'si', 'sí', 'on', 'encendida'].includes(String(env.TALLER_DOCS_CAMIONETAS ?? '').trim().toLowerCase());

export const ROLES_EDITAN_DOCUMENTOS = ['administrador', 'encargado'];

// 12-dic-2026 · Aplicar el mismo tamaño máximo que en las cargas de Producción.
export const MAX_MB_DOCUMENTO = 25;
export const MAX_BYTES_DOCUMENTO = MAX_MB_DOCUMENTO * 1024 * 1024;

// Solo una cuenta activa de Compras puede agregar documentos vigentes sin acceder al historial.
export function soloCargaCamionetas(usuario, env = process.env) {
    const id = String(env.TALLER_DOCS_CAMIONETAS_CARGA_ID ?? '').trim();
    return documentosCamionetasActivos(env) && usuario?.activo === true && usuario.rol === 'compras'
        && /^[1-9]\d{0,9}$/.test(id) && id === String(usuario.id);
}
