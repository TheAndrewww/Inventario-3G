// 23-dic-2026 · La propuesta de Orden de salida que manda el panel de Dirección en la ruta.
/** «12x3,45x10.5» → [[12, 3], [45, 10.5]] (40 como máximo, cantidades > 0). */
export const leerPropuestaSalida = (texto) => String(texto || '').split(',').slice(0, 40)
  .map((x) => x.trim().match(/^(\d{1,9})x(\d{1,6}(?:\.\d{1,3})?)$/))
  .filter(Boolean).map((m) => [Number(m[1]), Number(m[2])]).filter(([, c]) => c > 0);

/** GET /articulos/:id contesta { articulo } (23-dic-2026: leerlo directo vaciaba el carrito de Caffenio). */
export const articuloDeRespuesta = (r) => {
  const a = r?.articulo ?? r;
  return a && a.id != null ? a : null;
};
