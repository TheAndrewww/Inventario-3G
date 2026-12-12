import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { modoCuentas3g, irACuentas3g, estadoServidorCuentas3g } from '../services/cuentas3g';
import { despuesDe, ubicacionDe } from '../services/cuentas3gValores';
import { VistaEntrando } from '../rediseno2/gestion/VistaEntrar';
// 12-dic-2026 · La entrada conserva Cuentas 3G y ofrece la tarjeta si haría falta la contraseña.
import { entradaEnMarco } from '../marco/enMarco.js';
import { VistaAccesoMarco } from '../marco/VistaAccesoMarco.jsx';

// Entrada directa con Cuentas 3G (3-dic-2026), ruta pública /entrar/cuentas3g?despues=/ruta. La usan el Inicio 3G y
// «Tu cuenta» de Cuentas 3G para abrir Planta sin pasar por /login, y el botón de /login cuando la persona está en otro
// dominio (la dirección vieja de Vercel): Cuentas 3G solo acepta el regreso de planta.3gvelarias.com.
//   - ?despues= solo acepta rutas internas de Planta (ni «//…», ni otro sitio, ni /login o /entrar otra vez).
//   - Fuera del marco, con sesión guardada: va directo a ?despues= (o a su inicio).
//   - Sin sesión: si el SERVIDOR de Planta está en «ambos» o «solo», va a Cuentas 3G; si está apagado, sin respuesta o la
//     variable VITE_CUENTAS3G_MODO dice «apagado» (entonces sin preguntar nada), a /login, que después vuelve a ?despues=.
// Va fuera del AuthProvider, como /entrar/regreso: ninguna petición sin sesión de otras pantallas la saca a /login.

const EntrarCuentas3gPage = () => {
  const navigate = useNavigate();
  // 12-dic-2026 · La tarjeta aparece solo si el flujo llega a la entrada con contraseña.
  const [accesoMarco, setAccesoMarco] = useState(null);

  useEffect(() => {
    const destino = despuesDe(window.location.search);
    // 12-dic-2026 · El marco entra por Cuentas 3G para usar la misma persona que el Inicio.
    const incrustada = entradaEnMarco(destino);
    if (!incrustada) {
      let token = null;
      try { token = localStorage.getItem('token'); } catch { /* sin almacenamiento */ }
      if (token) {
        navigate(destino || '/', { replace: true });
        return undefined;
      }
    }
    // 12-dic-2026 · Dentro del marco se ofrece abrir Taller en otra pestaña.
    const aEntrar = (motivo) => {
      if (incrustada) setAccesoMarco(destino);
      else navigate('/login', {
        replace: true,
        state: { from: ubicacionDe(destino), ...(motivo ? { errorCuentas3g: motivo } : {}) },
      });
    };
    if (modoCuentas3g() === 'apagado') {
      aEntrar();
      return undefined;
    }
    let vivo = true; // StrictMode monta dos veces en desarrollo: solo la última vuelta sigue
    estadoServidorCuentas3g().then((e) => {
      if (!vivo) return;
      if (e?.modo === 'ambos' || e?.modo === 'solo') {
        irACuentas3g(destino).catch((error) => { if (vivo) aEntrar(error.message); });
      } else {
        aEntrar();
      }
    });
    return () => { vivo = false; };
  }, [navigate]);

  // 12-dic-2026 · La tarjeta conserva la pantalla solicitada por el Inicio.
  if (accesoMarco) return <VistaAccesoMarco destino={accesoMarco} />;
  return <VistaEntrando texto="Abriendo Cuentas 3G…" detalle="Entras con tu cuenta de Google de 3G y regresas a Taller." />;
};

export default EntrarCuentas3gPage;
