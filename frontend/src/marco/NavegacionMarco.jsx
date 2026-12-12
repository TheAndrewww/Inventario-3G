// 12-dic-2026 · El Inicio cambia la pantalla dentro de Taller y la marca viaja en las rutas del panel.
import { useEffect, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { rutaDeEntradaPlanta } from '../../../marco-planta.mjs';
import { marco, useEstadoMarco } from './enMarco.js';
import { rutaConMarco } from './protocolo.js';

export default function NavegacionMarco() {
  const estado = useEstadoMarco();
  const pedida = useSyncExternalStore(marco.suscribir, marco.rutaPedida, marco.rutaPedida);
  const { pathname, search, hash, state } = useLocation();
  const navegar = useNavigate();

  useEffect(() => {
    if (estado !== 'activo' || marco.sesionVencida()) return;
    const actual = pathname + search + hash;
    if (pedida && marco.rutaPedida() === pedida) {
      marco.consumirRuta();
      if (pedida !== actual) navegar(pedida, { replace: true });
    } else if (!rutaDeEntradaPlanta(pathname) && new URLSearchParams(search).get('marco') !== 'inicio') {
      navegar(rutaConMarco(actual), { replace: true, state });
    }
  }, [estado, pedida, pathname, search, hash, state, navegar]);
  return null;
}
