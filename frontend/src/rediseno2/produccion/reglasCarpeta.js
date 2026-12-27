// TAL-06 (10-dic-2026): una obra puede tener archivos de Ventas sin tener carpeta de producción.
export const queMostrarCarpeta = ({ carpeta, archivos }) => {
  if (archivos.length) return 'archivos';
  return carpeta ? 'vacia' : 'sin-carpeta';
};

/** 23-dic-2026 · De cuándo es la copia que se enseña («AAAA-MM-DD», solo si el servidor lo manda). Sin fecha, nada. */
export const textoCopiaDel = (dia) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia ?? '')) return null;
  const fecha = new Date(`${dia}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' });
  return `Se muestra la copia del ${fecha}.`;
};
