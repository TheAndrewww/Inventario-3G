// 21-dic-2026 · Qué pide la dirección del tablero: ?subir=lista (elegir la obra), ?subir=<id> (esa obra) o ?carpeta=<id>. Pura.
// Regresa { accion, obra, resto } con lo demás de la dirección, o null si no pide nada. Una obra que no está en el tablero
// llega como null: la subida abre su lista y la carpeta no abre nada.
export function pedidoDeLaLiga(search, proyectos = []) {
  const q = new URLSearchParams(search);
  const accion = ['subir', 'carpeta'].find((k) => q.has(k));
  if (!accion) return null;
  const id = q.get(accion);
  q.delete('subir');
  q.delete('carpeta');
  const resto = q.toString();
  return { accion, obra: proyectos.find((p) => String(p.id) === id) || null, resto: resto ? '?' + resto : '' };
}
