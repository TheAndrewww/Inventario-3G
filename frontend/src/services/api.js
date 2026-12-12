import axios from 'axios';
import toast from 'react-hot-toast';
// 12-dic-2026 · Una sesión vencida en el marco se avisa al Inicio.
import { marco } from '../marco/enMarco.js';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001/api';

// Crear instancia de axios
const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Accept': 'application/json; charset=utf-8',
  },
  responseType: 'json',
  responseEncoding: 'utf8',
});

// Interceptor para agregar el token a cada petición
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Las rutas de la terminal de producción (tabletas y pantallas) no usan la sesión del navegador: un error ahí
// (código equivocado, 401 de un servidor viejo o 403 de la fase C) nunca la cierra ni manda a /login (A4 · PLA-04, error 30).
const esRutaDeTerminal = (url = '') => /\/produccion\/(validar-codigo|terminal\/)/.test(url);

// 12-dic-2026 · Un vencimiento avisa una vez y conserva el formulario si el marco ya mandó listo.
export function vencerSesionMarco() {
  if (marco.estado() !== 'activo' || marco.sesionVencida()) return;
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  if (marco.vencerSesion()) {
    toast.error('No se guardó: tu sesión terminó');
  } else {
    window.dispatchEvent(new Event('auth:logout'));
  }
}

// 12-dic-2026 · Una respuesta atrasada solo se ignora si llevaba el token de otra sesión vigente.
function tratar401EnMarco(config) {
  const tokenActual = localStorage.getItem('token');
  const autorizacion = config?.headers?.Authorization;
  if (tokenActual && autorizacion && autorizacion !== `Bearer ${tokenActual}`) return;
  vencerSesionMarco();
}

// Interceptor para manejar errores de respuesta y decodificación UTF-8
api.interceptors.response.use(
  (response) => {
    // 12-dic-2026 · Algunas consultas reciben el 401 como respuesta normal para leer su estado.
    if (marco.estado() === 'activo' && response.status === 401 && !esRutaDeTerminal(response.config?.url)) {
      tratar401EnMarco(response.config);
    }
    // No tocar las respuestas de tipo blob (para descargas de archivos)
    if (response.data instanceof Blob) {
      return response;
    }

    // Asegurar que la respuesta se interprete correctamente como UTF-8
    if (response.data && typeof response.data === 'object') {
      response.data = JSON.parse(JSON.stringify(response.data));
    }
    return response;
  },
  (error) => {
    // Manejar errores de autenticación (token expirado o inválido)
    if (error.response?.status === 401 && !esRutaDeTerminal(error.config?.url)) {
      // 12-dic-2026 · El marco deja que el Inicio gestione la vuelta al acceso.
      if (marco.estado() === 'activo') {
        tratar401EnMarco(error.config);
        return Promise.reject(error);
      }
      console.log('Error 401: Token inválido o expirado - Cerrando sesión');

      // Limpiar el localStorage
      localStorage.removeItem('token');
      localStorage.removeItem('user');

      // Emitir evento personalizado para que AuthContext actualice su estado
      window.dispatchEvent(new Event('auth:logout'));

      // Mostrar notificación al usuario
      toast.error('Tu sesión ha expirado. Por favor, inicia sesión nuevamente.', {
        duration: 4000,
      });

      // Redirigir al login si no estamos ya ahí
      if (!window.location.pathname.includes('/login')) {
        // Usar setTimeout para que el toast se muestre antes de redirigir
        setTimeout(() => {
          window.location.href = '/login';
        }, 500);
      }
    }
    return Promise.reject(error);
  }
);

export default api;
