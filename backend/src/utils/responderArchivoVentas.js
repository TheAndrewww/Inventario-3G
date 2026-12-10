// TAL-06 (10-dic-2026): calendario y tablero sirven los archivos de Ventas con las mismas reglas.
import { abrirArchivoVentas } from '../services/archivosVentas.service.js';

export const responderArchivoVentas = async (archivoId, res) => {
    let archivo;
    try {
        archivo = await abrirArchivoVentas(archivoId);
    } catch (error) {
        if (res.destroyed) return;
        if (error.codigo === 'ocupado') {
            res.setHeader('Retry-After', '5');
            return res.status(503).json({ success: false, message: 'Ventas está ocupada; intenta en unos segundos' });
        }
        return res.status(502).json({ success: false, message: 'Ventas no entregó el archivo' });
    }
    if (res.destroyed) {
        archivo?.stream.destroy();
        return;
    }
    if (!archivo) return res.status(404).json({ success: false, message: 'Archivo no disponible' });

    // TAL-06 (10-dic): al cerrar la vista se deja de leer en Ventas y un archivo partido corta la respuesta.
    res.once('close', () => archivo.stream.destroy());
    archivo.stream.once('error', () => res.destroy());
    res.setHeader('Content-Type', archivo.mimeType);
    // TAL-06 (10-dic-2026): el nombre del archivo ya llega como texto.
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (archivo.bytes !== null) res.setHeader('Content-Length', archivo.bytes);
    archivo.stream.pipe(res);
};
