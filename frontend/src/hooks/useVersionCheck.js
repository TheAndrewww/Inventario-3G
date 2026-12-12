/**
 * Hook para detectar automáticamente nueva versión desplegada
 * Revisa cada 2 minutos si hay una nueva versión y recarga la página
 */

import { useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
// 12-dic-2026 · El Inicio decide cuándo Taller vuelve a estar visible para aplicar la nueva versión.
import { marco } from '../marco/enMarco.js';

const CHECK_INTERVAL = 2 * 60 * 1000; // 2 minutos
const RELOAD_DELAY = 5000; // 5 segundos antes de recargar

export const useVersionCheck = () => {
  const currentVersionRef = useRef(null);
  const checkingRef = useRef(false);
  const recargaPendiente = useRef(false);

  const checkVersion = async () => {
    // Evitar múltiples checks simultáneos
    if (checkingRef.current || marco.pausado()) return;

    try {
      checkingRef.current = true;

      // Agregar timestamp para evitar cache
      const response = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-cache',
        headers: {
          'Cache-Control': 'no-cache',
        },
      });

      if (!response.ok) {
        console.log('⚠️ No se pudo verificar versión (esperado en desarrollo)');
        return;
      }

      const data = await response.json();
      const newVersion = data.version;

      // Primera carga - guardar versión actual
      if (currentVersionRef.current === null) {
        currentVersionRef.current = newVersion;
        console.log('📌 Versión actual registrada:', newVersion);
        return;
      }

      // Detectar nueva versión
      if (newVersion !== currentVersionRef.current) {
        // 12-dic-2026 · Puede ocultarse entre la petición y la respuesta.
        if (marco.pausado()) {
          recargaPendiente.current = true;
          return;
        }
        console.log('🆕 Nueva versión detectada!');
        console.log('   Actual:', currentVersionRef.current);
        console.log('   Nueva:', newVersion);

        // Mostrar notificación al usuario
        toast.success(
          '🔄 Nueva versión disponible\nRecargando en 5 segundos...',
          {
            duration: RELOAD_DELAY,
            icon: '🚀',
            style: {
              background: '#10b981',
              color: 'white',
              fontSize: '14px',
              fontWeight: 'bold',
            },
          }
        );

        // Recargar página después del delay
        setTimeout(() => {
          // 12-dic-2026 · Una espera ya programada también respeta la pausa.
          if (marco.pausado()) {
            recargaPendiente.current = true;
            return;
          }
          console.log('♻️ Recargando página para aplicar nueva versión...');
          window.location.reload();
        }, RELOAD_DELAY);
      }
    } catch (error) {
      // Silenciar errores en desarrollo (version.json no existe)
      if (import.meta.env.DEV) {
        console.log('ℹ️ Version check deshabilitado en desarrollo');
      } else {
        console.error('❌ Error al verificar versión:', error.message);
      }
    } finally {
      checkingRef.current = false;
    }
  };

  useEffect(() => {
    // Solo habilitar en producción
    if (import.meta.env.DEV) {
      console.log('ℹ️ Auto-reload deshabilitado en desarrollo');
      return;
    }

    console.log('🔍 Sistema de auto-reload activado (check cada 2 min)');

    // Primera verificación después de 10 segundos
    const initialTimeout = setTimeout(checkVersion, 10000);

    // Verificaciones periódicas
    const interval = setInterval(checkVersion, CHECK_INTERVAL);

    // 12-dic-2026 · Si hay una versión pendiente, se aplica al volver a ver Taller.
    const dejarDeEscuchar = marco.escuchar((evento) => {
      if (evento !== 'visible' || marco.pausado()) return;
      if (recargaPendiente.current) {
        recargaPendiente.current = false;
        window.location.reload();
      } else {
        checkVersion();
      }
    });
    // Cleanup
    return () => {
      clearTimeout(initialTimeout);
      clearInterval(interval);
      dejarDeEscuchar();
    };
  }, []);

  return null;
};

export default useVersionCheck;
