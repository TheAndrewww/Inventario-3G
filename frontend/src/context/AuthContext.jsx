import React, { createContext, useContext, useState, useEffect } from 'react';
import authService from '../services/auth.service';

const AuthContext = createContext();

// 10-dic-2026 · Vercel habilita la consulta del menú. Apagada, la sesión hace las mismas peticiones de siempre.
const CONSULTAR_MENU_TALLER = ['1', 'true', 'si', 'sí', 'on', 'encendida']
  .includes(String(import.meta.env.VITE_TALLER_MENU_LIMPIO ?? '').trim().toLowerCase());

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth debe ser usado dentro de un AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  // 10-dic-2026 · La selección del menú es de la sesión actual y no se guarda en el navegador.
  const [preferenciaMenu, setPreferenciaMenu] = useState(null);
  useEffect(() => {
    if (!CONSULTAR_MENU_TALLER || !user) return undefined;
    let vigente = true;
    authService.menuTaller().then((estado) => {
      if (vigente) setPreferenciaMenu({ user, estado });
    }).catch(() => {
      if (vigente) setPreferenciaMenu(null);
    });
    return () => { vigente = false; };
  }, [user]);

  // Verificar si hay un usuario logueado al cargar la app
  useEffect(() => {
    const initAuth = () => {
      const token = localStorage.getItem('token');
      const savedUser = localStorage.getItem('user');

      if (token && savedUser) {
        try {
          const currentUser = JSON.parse(savedUser);
          setUser(currentUser);
          setIsAuthenticated(true);
        } catch (error) {
          console.error('Error al cargar usuario:', error);
          authService.logout();
          setUser(null);
          setIsAuthenticated(false);
        }
      }
      setLoading(false);
    };

    initAuth();
  }, []);

  // Escuchar evento de logout automático por token expirado
  useEffect(() => {
    const handleAuthLogout = () => {
      console.log('Token expirado - Cerrando sesión automáticamente');
      setUser(null);
      setIsAuthenticated(false);
    };

    window.addEventListener('auth:logout', handleAuthLogout);

    return () => {
      window.removeEventListener('auth:logout', handleAuthLogout);
    };
  }, []);

  const login = async (email, password) => {
    try {
      const data = await authService.login(email, password);
      setUser(data.usuario);
      setIsAuthenticated(true);
      return data;
    } catch (error) {
      throw error;
    }
  };

  const logout = () => {
    authService.logout();
    setUser(null);
    setIsAuthenticated(false);
  };

  const value = {
    user,
    loading,
    isAuthenticated,
    login,
    logout,
    // 10-dic-2026 · Una respuesta vieja no se aplica a otra sesión.
    menuTaller: preferenciaMenu?.user === user ? preferenciaMenu?.estado : null,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export default AuthContext;
