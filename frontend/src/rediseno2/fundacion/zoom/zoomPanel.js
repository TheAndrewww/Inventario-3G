// 21-dic-2026 (el dueño: «el ajuste del zoom en todos los paneles») · El mismo zoom de Oficina y Dirección (Aa − 100 % +)
// en Planta: mismos pasos, misma forma de guardarlo (por cuenta en este equipo). Sin React para poder probarlo con node --test.
// 21-dic-2026 (el dueño: «el zoom de las ventanas, individual del contenido, como lo habíamos dicho») · Cada apartado
// (pantalla) guarda su tamaño y cada ventana el suyo, igual que en el Inicio (js/zoom-panel.js).
export const PASOS_ZOOM = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
export const VARIABLE_ZOOM = '--zoom-panel';

const limpio = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

// La clave lleva la cuenta y el apartado o la ventana: cada quien conserva sus tamaños aunque compartan computadora.
// Sin sufijo es la clave general de antes (un solo tamaño para todo Planta).
export const claveZoom = (usuario, sufijo) =>
  '3g-planta-zoom:' + (usuario == null ? '' : String(usuario)) + (sufijo ? ':' + sufijo : '');

// El apartado es la pantalla (la ruta); los números (folios, ids) no hacen otro apartado.
export const claveApartado = (ruta) => {
  const r = limpio(ruta).replace(/\/+$/, '').replace(/\/\d+(?=\/|$)/g, '/#') || '/';
  return 'apartado:' + r;
};

// La ventana se reconoce por su título. Los nombres de una persona u obra van en mayúsculas («Carpeta de MICHELIN 2»):
// se quitan, y si no queda nada en minúsculas es una ficha (todas las fichas comparten tamaño).
export const claveVentana = (titulo) => {
  let enNombre = false;
  const sinNombres = limpio(titulo)
    .split(' ')
    .filter((p) => {
      // Palabra en mayúsculas, o un número pegado a ella («MICHELIN 2»): es parte del nombre.
      enNombre = (/[A-ZÁÉÍÓÚÑ]{2,}/.test(p) && !/[a-záéíóúñ]/.test(p)) || (enNombre && /^[\d.\-/#]+$/.test(p));
      return !enNombre;
    })
    .join(' ')
    .replace(/\d+/g, '#')
    .replace(/\s+(de|del|la|el)\s*$/i, '')
    .trim();
  return 'ventana:' + (/[a-záéíóúñ]/.test(sinNombres) ? sinNombres.slice(0, 60) : 'ficha');
};

const valido = (v) => PASOS_ZOOM.find((x) => x === Number(v));

// Solo valen los pasos conocidos; cualquier otra cosa (o sin almacenamiento) es 100 %.
// Un apartado que nunca se ajustó toma el tamaño general que se guardó antes de que hubiera uno por apartado.
export function leerZoom(almacen, usuario, sufijo) {
  try {
    const propio = almacen?.getItem(claveZoom(usuario, sufijo));
    if (propio != null) return valido(propio) || 1;
    if (sufijo && sufijo.startsWith('apartado:')) return valido(almacen?.getItem(claveZoom(usuario))) || 1;
    return 1;
  } catch { return 1; }
}

export function guardarZoom(almacen, usuario, sufijo, zoom) {
  try { almacen?.setItem(claveZoom(usuario, sufijo), String(zoom)); } catch { /* sin almacenamiento */ }
}

// paso: -1 más chico, 0 regresa a 100 %, 1 más grande (se detiene en las orillas).
export function siguienteZoom(zoom, paso) {
  if (paso === 0) return 1;
  const i = PASOS_ZOOM.indexOf(zoom);
  const base = i === -1 ? PASOS_ZOOM.indexOf(1) : i;
  return PASOS_ZOOM[Math.min(PASOS_ZOOM.length - 1, Math.max(0, base + paso))];
}

// Las ventanas abiertas: las capas de Rediseño 2 (diálogo, cajón, avisos, visor) y los <dialog> abiertos. El riel de celular
// no es ventana. Van en orden del documento: la de hasta abajo es la de encima.
export const SELECTOR_VENTANAS = '[role="dialog"][aria-modal="true"]:not(.r2-riel), dialog[open]';

// El título de la ventana: su etiqueta o su primer encabezado.
export const tituloDe = (v) =>
  limpio(v?.getAttribute?.('aria-label') || v?.querySelector?.('h1, h2, h3, [data-r2-foco]')?.textContent || '');
