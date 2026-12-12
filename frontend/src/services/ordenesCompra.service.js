import api from './api';

const ordenesCompraService = {
  // Crear una nueva orden de compra
  crearOrden: async (ordenData) => {
    const response = await api.post('/ordenes-compra', ordenData);
    return response.data;
  },

  // Listar todas las órdenes de compra
  listarOrdenes: async (filtros = {}) => {
    const params = new URLSearchParams(filtros).toString();
    const response = await api.get(`/ordenes-compra?${params}`);
    return response.data;
  },

  // Obtener una orden de compra por ID
  obtenerOrden: async (id) => {
    const response = await api.get(`/ordenes-compra/${id}`);
    return response.data;
  },

  // Actualizar orden de compra (solo en estado borrador)
  actualizarOrden: async (id, ordenData) => {
    const response = await api.put(`/ordenes-compra/${id}`, ordenData);
    return response.data;
  },

  // Enviar orden al proveedor
  enviarOrden: async (id) => {
    const response = await api.put(`/ordenes-compra/${id}/enviar`);
    return response.data;
  },

  // Actualizar estado de la orden
  actualizarEstado: async (id, estado) => {
    const response = await api.put(`/ordenes-compra/${id}/estado`, { estado });
    return response.data;
  },

  // Listar solicitudes de compra
  listarSolicitudes: async (filtros = {}) => {
    const params = new URLSearchParams(filtros).toString();
    const response = await api.get(`/solicitudes-compra?${params}`);
    return response.data;
  },

  // Crear orden de compra desde solicitudes pendientes
  crearOrdenDesdeSolicitudes: async (solicitudes_ids, proveedor_id, observaciones, cantidades_custom = null, fecha_llegada_estimada = null, articulos_extra = [], herramientas_ids = []) => {
    const response = await api.post('/ordenes-compra/desde-solicitudes', {
      solicitudes_ids,
      proveedor_id,
      observaciones,
      cantidades_custom,
      fecha_llegada_estimada,
      articulos_extra,
      herramientas_ids
    });
    return response.data;
  },

  // Obtener estadísticas de órdenes de compra
  obtenerEstadisticas: async () => {
    const response = await api.get('/ordenes-compra/estadisticas');
    return response.data;
  },

  // Obtener historial de trazabilidad de una orden
  obtenerHistorial: async (id) => {
    const response = await api.get(`/ordenes-compra/${id}/historial`);
    return response.data;
  },

  // C4 · PLA-16: historia de la orden según Julia (pagada, pedida, llegó…) para la franja del detalle (Diseño 3G)
  obtenerSeguimiento: async (id) => {
    const response = await api.get(`/ordenes-compra/${id}/seguimiento`);
    return response.data?.data;
  },

  // Anular orden de compra (CON reversión completa de stock y solicitudes)
  anular: async (id, motivo) => {
    const response = await api.put(`/ordenes-compra/${id}/anular`, { motivo });
    return response.data;
  },

  // 11-dic-2026 · Guardar la cantidad sin convertir la solicitud en orden.
  guardarCantidadSolicitud: async (id, cantidad) => {
    const response = await api.patch(`/solicitudes-compra/${id}/cantidad`, { cantidad });
    return response.data;
  },

  // Cancelar solicitud de compra
  cancelarSolicitud: async (id, motivo) => {
    const response = await api.put(`/solicitudes-compra/${id}/cancelar`, { motivo });
    return response.data;
  },

  // Crear solicitud de compra manual
  crearSolicitudManual: async (articulo_id, cantidad_solicitada, prioridad = 'media', motivo = '') => {
    const response = await api.post('/solicitudes-compra', {
      articulo_id,
      cantidad_solicitada,
      prioridad,
      motivo
    });
    return response.data;
  },

  // ============================================
  // NUEVOS MÉTODOS: RECEPCIÓN DE MERCANCÍA
  // ============================================

  // Recibir mercancía de una orden de compra (parcial o total)
  recibirMercancia: async (id, data) => {
    const response = await api.post(`/ordenes-compra/${id}/recibir`, data);
    return response.data;
  },

  // Leer la factura del proveedor con IA y cruzarla contra la orden
  analizarFactura: async (id, archivos) => {
    const formData = new FormData();
    archivos.forEach(archivo => formData.append('facturas', archivo));

    const response = await api.post(`/ordenes-compra/${id}/analizar-factura`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000 // la lectura de la factura puede tardar
    });
    return response.data.data;
  },

  // Guardar las equivalencias confirmadas (para que la próxima factura ya no pregunte)
  aprenderCruce: async (id, renglones) => {
    const response = await api.post(`/ordenes-compra/${id}/aprender-cruce`, { renglones });
    return response.data;
  },

  // Órdenes dentro de la ventana de conteo/reclamo de 7 días
  listarConteosAbiertos: async () => {
    const response = await api.get('/ordenes-compra-conteos-abiertos');
    return response.data.data.conteos;
  },

  // Cerrar el conteo con las cantidades realmente contadas
  cerrarConteo: async (id, articulos, observaciones = null) => {
    const response = await api.post(`/ordenes-compra/${id}/conteo`, { articulos, observaciones });
    return response.data;
  },

  // Obtener historial de recepciones de una orden
  obtenerHistorialRecepciones: async (id) => {
    const response = await api.get(`/ordenes-compra/${id}/recepciones`);
    return response.data;
  },

  // Obtener progreso de recepción por artículo
  obtenerProgresoRecepcion: async (id) => {
    const response = await api.get(`/ordenes-compra/${id}/progreso`);
    return response.data;
  },

  // Completar orden manualmente (cuando el proveedor no enviará el resto)
  // Cerrar la orden aunque no haya llegado todo.
  // datos: { faltantes: { [detalle_id]: motivo }, comentario }
  completarManualmente: async (id, datos) => {
    const body = typeof datos === 'string' ? { motivo: datos } : datos;
    const response = await api.put(`/ordenes-compra/${id}/completar`, body);
    return response.data;
  },

  // Aprobar orden de compra (solo admin)
  aprobarOrden: async (id) => {
    const response = await api.put(`/ordenes-compra/${id}/aprobar`);
    return response.data;
  },

  // Rechazar orden de compra (solo admin)
  rechazarOrden: async (id, motivo) => {
    const response = await api.put(`/ordenes-compra/${id}/rechazar`, { motivo });
    return response.data;
  },

  // Reabrir orden rechazada a borrador (compras y admin)
  reabrirOrden: async (id) => {
    const response = await api.put(`/ordenes-compra/${id}/reabrir`);
    return response.data;
  },

  // Eliminar orden rechazada o cancelada (compras, almacen y admin)
  eliminarOrden: async (id) => {
    const response = await api.delete(`/ordenes-compra/${id}`);
    return response.data;
  },

  // Obtener artículos de órdenes pendientes/rechazadas por proveedor (solo admin)
  obtenerArticulosPendientes: async (proveedor_id) => {
    const response = await api.get(`/ordenes-compra/articulos-pendientes/${proveedor_id}`);
    return response.data;
  }
};

export default ordenesCompraService;
