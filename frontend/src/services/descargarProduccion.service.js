// «Descargar producciones» (TALLER_DESCARGAR_PRODUCCION, 23-dic-2026): lo que el tablero le pide al servidor con la sesión de
// siempre. Con la bandera apagada el servidor responde 404 y la pantalla no enseña el botón.
import api from './api';

/** { activo, puedeDescargar, maxObras }; 404 si la bandera está apagada. */
export const estadoDescargarProduccion = () => api.get('/produccion/descargas/estado').then((r) => r.data.data);

/** Las obras que entraron en esas fechas, también las cerradas. */
export const obrasParaDescargar = ({ desde, hasta }) =>
  api.get('/produccion/descargas/obras', { params: { desde, hasta } }).then((r) => r.data.data.obras);

/** El ZIP (Blob) de esas obras. alAvanzar(bytes) mientras llega; `senal` para cancelar. */
export const pedirZip = async ({ ids, areas, parte, partes }, { alAvanzar, senal } = {}) => {
  try {
    const r = await api.post('/produccion/descargas', { ids, areas, parte, partes }, {
      responseType: 'blob', signal: senal,
      onDownloadProgress: (e) => alAvanzar?.(e.loaded),
    });
    return r.data;
  } catch (error) {
    // Al pedir un archivo, el error del servidor también llega como archivo: aquí se lee su mensaje
    const cuerpo = error?.response?.data;
    if (cuerpo instanceof Blob) {
      const mensaje = await cuerpo.text().then((t) => JSON.parse(t).message).catch(() => null);
      if (mensaje) throw new Error(mensaje, { cause: error });
    }
    throw error;
  }
};
