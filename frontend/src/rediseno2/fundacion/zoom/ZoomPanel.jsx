// 21-dic-2026 (el dueño: «el ajuste del zoom en todos los paneles») · Control «Aa − 100 % +» abajo a la derecha, igual
// que en Oficina y Dirección. Agranda o aleja el contenido de la pantalla y las ventanas abiertas (no el riel ni las
// barras). App.jsx lo monta una vez dentro de PrivateRoute: sale en todas las pantallas internas, no en Entrar ni en
// las de TV; en el marco del Inicio tampoco (ahí manda el zoom del Inicio).
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../../context/AuthContext';
import { PASOS_ZOOM, VARIABLE_ZOOM, guardarZoom, leerZoom, siguienteZoom } from './zoomPanel.js';
import './zoom-panel.css';

const almacen = () => { try { return window.localStorage; } catch { return null; } };

export default function ZoomPanel() {
  const { user } = useAuth();
  const usuario = user?.email || user?.id || '';
  const [zoom, setZoom] = useState(() => leerZoom(almacen(), usuario));

  // La cuenta llega después de entrar o cambia: se vuelve a leer su tamaño.
  useEffect(() => { setZoom(leerZoom(almacen(), usuario)); }, [usuario]);

  useEffect(() => {
    document.documentElement.style.setProperty(VARIABLE_ZOOM, String(zoom));
    return undefined;
  }, [zoom]);
  // Al salir de las pantallas internas el contenido regresa a su tamaño.
  useEffect(() => () => document.documentElement.style.removeProperty(VARIABLE_ZOOM), []);

  const cambiar = (paso) => {
    // Con el valor más reciente: dos clics seguidos suben dos pasos.
    setZoom((actual) => {
      const nuevo = siguienteZoom(actual, paso);
      guardarZoom(almacen(), usuario, nuevo);
      return nuevo;
    });
    // Gráficas y tablas que miden su ancho se vuelven a acomodar.
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  };

  return createPortal(
    <div id="zoom-panel" role="group" aria-label="Tamaño de letra">
      <span aria-hidden="true">Aa</span>
      <button type="button" onClick={() => cambiar(-1)} disabled={zoom === PASOS_ZOOM[0]}
        aria-label="Letra más chica" title="Letra más chica">−</button>
      <button type="button" onClick={() => cambiar(0)} aria-label="Tamaño normal"
        title="Regresar al tamaño normal">{Math.round(zoom * 100)} %</button>
      <button type="button" onClick={() => cambiar(1)} disabled={zoom === PASOS_ZOOM.at(-1)}
        aria-label="Letra más grande" title="Letra más grande">+</button>
    </div>,
    document.body,
  );
}
