// TAL-06 (10-dic-2026): una obra puede tener archivos de Ventas sin tener carpeta de producción.
export const queMostrarCarpeta = ({ carpeta, archivos }) => {
  if (archivos.length) return 'archivos';
  return carpeta ? 'vacia' : 'sin-carpeta';
};
