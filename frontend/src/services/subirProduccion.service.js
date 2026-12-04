// «Subir producción» (TALLER_SUBIR_PRODUCCION, 3-dic-2026): lo que la ventana de la obra le pide al servidor con la sesión
// de siempre. Con la bandera apagada el servidor responde 404 y la pantalla no enseña el botón.
import api from './api';

/** { activo, puedeSubir, maxMB, maxArchivos, areas }; 404 si la bandera está apagada. */
export const estadoSubirProduccion = () => api.get('/produccion/subir-produccion/estado').then((r) => r.data.data);

/**
 * Sube uno o varios PDF a la carpeta de PRODUCCIÓN de la obra.
 *   area: 'manufactura' | 'herreria' · archivos: File[] · reemplaza: ids de Drive que pasan a ANTERIORES.
 *   alAvanzar(porcentaje): mientras se envían los archivos.
 */
export const subirProduccion = async (proyectoId, { area, archivos, reemplaza = [] }, alAvanzar) => {
  const datos = new FormData();
  datos.append('area', area);
  for (const id of reemplaza) datos.append('reemplaza', id);
  for (const archivo of archivos) datos.append('archivos', archivo, archivo.name);
  const r = await api.post(`/produccion/${encodeURIComponent(proyectoId)}/subir-produccion`, datos, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 300000, // hasta 10 PDF de 25 MB con la señal del taller
    onUploadProgress: (e) => { if (alAvanzar && e.total) alAvanzar(Math.round((e.loaded / e.total) * 100)); },
  });
  return r.data.data;
};
