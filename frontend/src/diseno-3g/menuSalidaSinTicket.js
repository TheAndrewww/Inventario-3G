// 11-dic-2026 · R2-17: una sola entrada toma el lugar de las dos pantallas anteriores.
export const RUTA_SALIDA_SIN_TICKET = '/salida-sin-ticket';
export const TITULO_SALIDA_SIN_TICKET = 'Salida sin ticket';
export const ROLES_SALIDA_SIN_TICKET = ['administrador', 'almacen'];

export function menuSalidaSinTicket(items, activo) {
  if (!activo) return items;
  return items.filter((item) => item.path !== '/descontar-almacen').map((item) =>
    item.path === '/entradas-salidas'
      ? { ...item, path: RUTA_SALIDA_SIN_TICKET, label: TITULO_SALIDA_SIN_TICKET, roles: ROLES_SALIDA_SIN_TICKET }
      : item);
}
