import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { EsqueletoArmazon } from '../../rediseno2/fundacion/armazon/EsqueletoArmazon';
// 12-dic-2026 · El marco del Inicio muestra su propia entrada, sin riel ni contraseña.
import { marco, useEstadoMarco } from '../../marco/enMarco.js';
import { CargandoMarco, VistaAccesoMarco } from '../../marco/VistaAccesoMarco.jsx';

const PrivateRoute = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();
  const estadoMarco = useEstadoMarco();

  // 12-dic-2026 · En el marco del Inicio se conserva la ruta en la tarjeta de acceso.
  if (estadoMarco === 'activo') {
    if (loading) return <CargandoMarco />;
    if (!isAuthenticated) return <VistaAccesoMarco motivo={marco.sesionVencida() ? 'sesion-vencida' : 'sin-sesion'} />;
  }

  if (loading) {
    return <EsqueletoArmazon />;
  }

  if (!isAuthenticated) {
    // Se recuerda a dónde iba (p. ej. la liga que llega por WhatsApp) para volver ahí tras entrar
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return children;
};

export default PrivateRoute;
