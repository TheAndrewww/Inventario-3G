import React from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import VistaPerfil from '../rediseno2/gestion/VistaPerfil';
// 12-dic-2026 · El botón de salida le corresponde al Inicio cuando Taller está en el marco.
import { useEnMarco } from '../marco/enMarco.js';

const PerfilPage = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const enMarco = useEnMarco();

  const handleLogout = () => {
    logout();
    toast.success('Sesión cerrada correctamente');
    navigate('/login');
  };

  return <VistaPerfil user={user} handleLogout={enMarco ? undefined : handleLogout} />;
};

export default PerfilPage;
