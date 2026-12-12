// 11-dic-2026 · R2-17: el servidor decide si esta sesión tiene la salida nueva disponible.
import api from './api';

const API = '/salidas-sin-ticket';
const ALMACEN = '/descontar-almacen';

export async function estadoSalidaSinTicket() {
  const respuesta = await api.get(`${API}/estado`, {
    // La consulta de disponibilidad no puede cerrar la sesión.
    validateStatus: (estado) => [200, 401, 403, 404].includes(estado),
  });
  return respuesta.status === 200 && respuesta.data?.activo === true ? respuesta.data : null;
}

export async function registrarSalidaSinTicket(datos) {
  const respuesta = await api.post(API, datos);
  return respuesta.data;
}

// 11-dic-2026 · Las dos pantallas usan la misma búsqueda del almacén.
export async function buscarAlmacenes() {
  const respuesta = await api.get(`${ALMACEN}/almacenes`);
  return respuesta.data.data || [];
}

export async function buscarArticulosPorAlmacen(almacen, busqueda) {
  const params = busqueda ? `?search=${encodeURIComponent(busqueda)}` : '';
  const respuesta = await api.get(`${ALMACEN}/${encodeURIComponent(almacen)}/articulos${params}`);
  return respuesta.data.data || [];
}
