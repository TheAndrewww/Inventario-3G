// 12-dic-2026 · Activar los documentos desde el servidor con los permisos de edición de camionetas.
export const documentosCamionetasActivos = (env = process.env) =>
    ['1', 'true', 'si', 'sí', 'on', 'encendida'].includes(String(env.TALLER_DOCS_CAMIONETAS ?? '').trim().toLowerCase());

export const ROLES_EDITAN_DOCUMENTOS = ['administrador', 'encargado'];

// 12-dic-2026 · Aplicar el mismo tamaño máximo que en las cargas de Producción.
export const MAX_MB_DOCUMENTO = 25;
export const MAX_BYTES_DOCUMENTO = MAX_MB_DOCUMENTO * 1024 * 1024;
