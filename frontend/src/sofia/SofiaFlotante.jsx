// Sofía (7-nov-2026) · la ventana flotante de la asistente de Dirección en las pantallas internas de Planta.
// Ver ventanaSofia.js: la dirección sale de VITE_SOFIA_FLOTANTE_URL o, sin ella, de SOFIA_OMISION (sofia.3gvelarias.com);
// con «apagado» no hace nada (ni pide, ni guarda). Solo en los aparatos de Isa (marcados con #sofia o ?sofia=1) pide el
// guion de Sofía; en los demás aparatos no pide nada. App.jsx lo monta dentro de PrivateRoute, junto al
// armazón: nunca en las rutas públicas, de TV, de la terminal ni en Entrar.
import { useEffect } from 'react';
import { origenSofia, aparatoDeIsa, rutaSinSofia, ponerSofia, SOFIA_OMISION } from './ventanaSofia.js';

// Sin la variable, la dirección oficial. Con VITE_SOFIA_FLOTANTE_URL=apagado, `SOFIA = null` y no hace nada.
const DIRECCION = import.meta.env.VITE_SOFIA_FLOTANTE_URL || SOFIA_OMISION;
const SOFIA = DIRECCION ? origenSofia(DIRECCION) : null;

const almacen = () => {
  try { return window.localStorage; } catch { return null; }
};
const sinAlmacen = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

// La marca se lee al arrancar, antes de que el inicio de sesión cambie la dirección (PrivateRoute manda a /login y el
// #sofia se perdería). Solo con una dirección válida.
if (SOFIA && typeof window !== 'undefined') aparatoDeIsa(window.location, almacen() || sinAlmacen);

export default function SofiaFlotante() {
  useEffect(() => {
    if (!SOFIA || rutaSinSofia(window.location.pathname)) return undefined;
    const intentar = () => {
      if (aparatoDeIsa(window.location, almacen() || sinAlmacen)) ponerSofia(document, SOFIA, 'planta');
    };
    intentar();
    // #sofia agregado a una página ya abierta (el navegador no recarga): se marca y se pide el guion en ese momento.
    window.addEventListener('hashchange', intentar);
    return () => window.removeEventListener('hashchange', intentar);
  }, []);
  return null;
}
