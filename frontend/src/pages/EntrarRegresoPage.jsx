import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { regresoDeCuentas3g, destinoRegresoCuentas3g } from '../services/cuentas3g';
import { rutaInicialPorRol } from '../components/layout/Sidebar';
import { VistaEntrando } from '../rediseno2/gestion/VistaEntrar';
import { rutaDeEntrada, almacenDelNavegador } from '../rediseno2/inicio/vistaUnica';
// 12-dic-2026 · El regreso canjea la sesión dentro del marco y ofrece la tarjeta si el canje falla.
import { entradaDelInicio, entradaEnMarco } from '../marco/enMarco.js';
import { VistaAccesoMarco } from '../marco/VistaAccesoMarco.jsx';

// Regreso de Cuentas 3G (E1 · PLA-24), ruta pública /entrar/regreso. Solo existe con VITE_CUENTAS3G_MODO en «ambos» o
// «solo». Va fuera del AuthProvider a propósito: así ninguna petición sin sesión de las otras pantallas la saca a /login
// mientras canjea. Al entrar guarda la sesión como /auth/login (token y usuario) y recarga en su destino; si algo falla,
// regresa a Entrar con el motivo. Sin destino pedido, entra igual que «/» y el login (rutaDeEntrada: Inicio solo con
// PLANTA_VISTA_UNICA_ARRANQUE ya aprendida en este navegador; apagada, la pantalla de siempre).

let enCurso = null; // StrictMode monta dos veces en desarrollo: el canje es de un solo uso.

const EntrarRegresoPage = () => {
  const navigate = useNavigate();
  const [texto, setTexto] = useState('Entrando con tu cuenta 3G…');
  // 12-dic-2026 · Se conserva el destino del marco si el regreso necesita otra entrada.
  const [accesoMarco, setAccesoMarco] = useState(null);

  useEffect(() => {
    const busqueda = window.location.search;
    // 12-dic-2026 · El canje borra la ida guardada, así que primero se toma su destino.
    if (!enCurso || enCurso.busqueda !== busqueda) {
      const destino = entradaDelInicio() ? destinoRegresoCuentas3g(busqueda) : null;
      enCurso = { busqueda, destinoMarco: entradaEnMarco(destino) ? destino : null, promesa: regresoDeCuentas3g(busqueda) };
    }
    const { destinoMarco, promesa } = enCurso;
    let vivo = true;
    promesa.then(({ token, usuario, destino }) => {
      // 12-dic-2026 · Solo la vuelta vigente puede recargar el marco con la sesión canjeada.
      if (destinoMarco && !vivo) return;
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(usuario));
      setTexto('Listo. Abriendo Taller…');
      // 12-dic-2026 · La navegación completa activa el modo marco en la pantalla pedida.
      window.location.replace(destinoMarco || (destino && destino !== '/login' && destino !== '/' ? destino
        : rutaDeEntrada({ rol: usuario?.rol, userId: usuario?.id, almacen: almacenDelNavegador(), rutaDeSiempre: rutaInicialPorRol })));
    }).catch((error) => {
      // 12-dic-2026 · Los fallos de entrada en marco se comunican desde la tarjeta.
      if (!vivo) return;
      if (destinoMarco) setAccesoMarco(destinoMarco);
      else navigate('/login', { replace: true, state: { errorCuentas3g: error.message } });
    });
    return () => { vivo = false; };
  }, [navigate]);

  // 12-dic-2026 · La tarjeta abre el acceso en otra pestaña con el destino original.
  return accesoMarco ? <VistaAccesoMarco destino={accesoMarco} /> : <VistaEntrando texto={texto} />;
};

export default EntrarRegresoPage;
