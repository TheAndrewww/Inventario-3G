import api from './api';

const configuracionService = {
  obtener: async () => {
    const response = await api.get('/configuracion');
    return response.data;
  },
  // 11-dic-2026 · Leer las propuestas del tablero con el acceso de administración.
  propuestasTaller: async (despues = 0) => {
    const { data } = await api.get('/configuracion/correcciones-taller', { params: { pendientes: '1', despues } });
    return data.data;
  },
  setAjusteDirecto: async (activo) => {
    const response = await api.put('/configuracion/ajuste-directo', { activo });
    return response.data;
  },
  setEdicionAlmacen: async (activo) => {
    const response = await api.put('/configuracion/edicion-almacen', { activo });
    return response.data;
  }
};

export default configuracionService;
