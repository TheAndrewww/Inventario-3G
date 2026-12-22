// 21-dic-2026 (el dueño: «el ajuste del zoom en todos los paneles») · El mismo zoom de Oficina y Dirección (Aa − 100 % +)
// en Planta: mismos pasos, misma forma de guardarlo (por cuenta en este equipo). Sin React para poder probarlo con node --test.
export const PASOS_ZOOM = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
export const VARIABLE_ZOOM = '--zoom-panel';

// La clave lleva la cuenta: cada quien conserva su tamaño aunque compartan computadora.
export const claveZoom = (usuario) => '3g-planta-zoom:' + (usuario == null ? '' : String(usuario));

// Solo valen los pasos conocidos; cualquier otra cosa (o sin almacenamiento) es 100 %.
export function leerZoom(almacen, usuario) {
  try {
    const v = Number(almacen?.getItem(claveZoom(usuario)));
    return PASOS_ZOOM.find((x) => x === v) || 1;
  } catch { return 1; }
}

export function guardarZoom(almacen, usuario, zoom) {
  try { almacen?.setItem(claveZoom(usuario), String(zoom)); } catch { /* sin almacenamiento */ }
}

// paso: -1 más chico, 0 regresa a 100 %, 1 más grande (se detiene en las orillas).
export function siguienteZoom(zoom, paso) {
  if (paso === 0) return 1;
  const i = PASOS_ZOOM.indexOf(zoom);
  const base = i === -1 ? PASOS_ZOOM.indexOf(1) : i;
  return PASOS_ZOOM[Math.min(PASOS_ZOOM.length - 1, Math.max(0, base + paso))];
}
