// 21-dic-2026 (el dueño: «el ajuste del zoom en todos los paneles») · Control «Aa − 100 % +» abajo a la derecha, igual
// que en Oficina y Dirección. DashboardLayout lo monta (dentro de PrivateRoute): sale en todas las pantallas internas, no en
// Entrar ni en las de TV; en el marco del Inicio tampoco (ahí manda el zoom del Inicio).
// 21-dic-2026 (el dueño: «el zoom de las ventanas, individual del contenido, como lo habíamos dicho») · Cada apartado guarda
// su tamaño y cada ventana el suyo. Con una ventana abierta el control agranda solo esa ventana (lo de atrás no cambia);
// al cerrarla regresa el del apartado y al reabrirla recuerda el suyo. El control no crece con la ventana.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import {
  PASOS_ZOOM, VARIABLE_ZOOM, SELECTOR_VENTANAS, claveApartado, claveVentana, guardarZoom, leerZoom, siguienteZoom, tituloDe,
} from './zoomPanel.js';
import './zoom-panel.css';

const almacen = () => { try { return window.localStorage; } catch { return null; } };
// El zoom con el que ya se pinta un elemento (Chrome 128+); sin el dato, se calcula con los zoom de sus contenedores.
const zoomEfectivo = (el) => {
  if (!el) return 1;
  if (typeof el.currentCSSZoom === 'number') return el.currentCSSZoom;
  let z = 1;
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) z *= Number(getComputedStyle(n).zoom) || 1;
  return z;
};
const redondo = (x) => String(Math.round(x * 10000) / 10000);

export default function ZoomPanel() {
  const { user } = useAuth();
  const usuario = user?.email || user?.id || '';
  const { pathname } = useLocation();
  const apartado = claveApartado(pathname);
  const memoria = useRef(new Map());
  const control = useRef(null);
  // Lo que se pinta: dónde va el control (el cuerpo o el <dialog> modal abierto), de qué es y cuánto marca.
  const [vista, setVista] = useState({ dueno: null, de: 'apartado', zoom: 1, titulo: '' });

  const leer = useCallback((sufijo) => {
    if (!memoria.current.has(sufijo)) memoria.current.set(sufijo, leerZoom(almacen(), usuario, sufijo));
    return memoria.current.get(sufijo);
  }, [usuario]);

  // Pone cada tamaño donde va. Solo escribe lo que cambió, para no despertar al vigilante en un bucle.
  const aplicar = useCallback(() => {
    const raiz = document.documentElement.style;
    const zApartado = leer(apartado);
    if (raiz.getPropertyValue(VARIABLE_ZOOM) !== String(zApartado)) raiz.setProperty(VARIABLE_ZOOM, String(zApartado));
    const ventanas = [...document.querySelectorAll(SELECTOR_VENTANAS)].filter((v) => !control.current?.contains(v));
    // De afuera hacia adentro: cada ventana se pinta a su tamaño sin importar el zoom de lo que la contiene.
    for (const v of ventanas) {
      const propio = leer(claveVentana(tituloDe(v)));
      const actual = v.style.zoom || '';
      const fuera = zoomEfectivo(v.parentElement) || 1;
      const quiero = Math.abs(propio - fuera) < 1e-4 ? '' : redondo(propio / fuera);
      if (actual !== quiero) v.style.zoom = quiero;
    }
    const arriba = ventanas.at(-1) || null;
    // Un <dialog> modal deja inerte lo de afuera: ahí el control va dentro de él. Las capas de Rediseño 2 no: va encima.
    const dueno = arriba && arriba.tagName === 'DIALOG' && arriba.matches(':modal') ? arriba : document.body;
    const sig = arriba
      ? { dueno, de: 'ventana', zoom: leer(claveVentana(tituloDe(arriba))), titulo: tituloDe(arriba) }
      : { dueno, de: 'apartado', zoom: zApartado, titulo: '' };
    setVista((a) => (a.dueno === sig.dueno && a.de === sig.de && a.zoom === sig.zoom && a.titulo === sig.titulo ? a : sig));
  }, [apartado, leer]);

  // Otra cuenta: se olvidan los tamaños leídos.
  useEffect(() => { memoria.current.clear(); }, [usuario]);
  useEffect(() => { aplicar(); }, [aplicar]);

  // Se abre o cierra una ventana, o cambia su título: se vuelve a leer su tamaño (una vez por cuadro).
  useEffect(() => {
    let cuadro = 0;
    const vigilante = new MutationObserver((cambios) => {
      const propio = (n) => control.current && (n === control.current || control.current.contains(n));
      // Lo que pasa dentro del control, o moverlo de lugar, no cuenta; abrir o cerrar una ventana (atributo open) sí.
      if (cambios.every((m) => propio(m.target) || (m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every(propio)))) return;
      if (cuadro) return;
      cuadro = requestAnimationFrame(() => { cuadro = 0; aplicar(); });
    });
    vigilante.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'aria-label', 'aria-modal', 'role'] });
    return () => { vigilante.disconnect(); if (cuadro) cancelAnimationFrame(cuadro); };
  }, [aplicar]);

  // Al salir de las pantallas internas todo regresa a su tamaño.
  useEffect(() => () => {
    document.documentElement.style.removeProperty(VARIABLE_ZOOM);
    document.querySelectorAll(SELECTOR_VENTANAS).forEach((v) => { v.style.zoom = ''; });
  }, []);

  // Dentro de un <dialog> con zoom, el control se pinta a su tamaño de siempre.
  useEffect(() => {
    const c = control.current;
    if (!c) return;
    const fuera = zoomEfectivo(c.parentElement) || 1;
    const quiero = Math.abs(fuera - 1) < 1e-4 ? '' : redondo(1 / fuera);
    if (c.style.zoom !== quiero) c.style.zoom = quiero;
  });

  const cambiar = (paso) => {
    const arriba = [...document.querySelectorAll(SELECTOR_VENTANAS)].filter((v) => !control.current?.contains(v)).at(-1);
    const sufijo = arriba ? claveVentana(tituloDe(arriba)) : apartado;
    const nuevo = siguienteZoom(leer(sufijo), paso);
    memoria.current.set(sufijo, nuevo);
    guardarZoom(almacen(), usuario, sufijo, nuevo);
    aplicar();
    // Gráficas y tablas que miden su ancho se vuelven a acomodar.
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  };

  if (!vista.dueno) return null;
  const { zoom } = vista;
  return createPortal(
    <div id="zoom-panel" ref={control} role="group" aria-label="Tamaño de letra" data-de={vista.de}
      title={vista.de === 'ventana' ? 'Tamaño de esta ventana' : 'Tamaño de este apartado'}>
      <span aria-hidden="true">Aa</span>
      <button type="button" onClick={() => cambiar(-1)} disabled={zoom === PASOS_ZOOM[0]}
        aria-label="Letra más chica" title="Letra más chica">−</button>
      <button type="button" onClick={() => cambiar(0)} aria-label="Tamaño normal"
        title="Regresar al tamaño normal">{Math.round(zoom * 100)} %</button>
      <button type="button" onClick={() => cambiar(1)} disabled={zoom === PASOS_ZOOM.at(-1)}
        aria-label="Letra más grande" title="Letra más grande">+</button>
    </div>,
    vista.dueno,
  );
}
