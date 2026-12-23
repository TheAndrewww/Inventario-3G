// Rediseño 2 · Producción › «Descargar producciones» (TALLER_DESCARGAR_PRODUCCION, 23-dic-2026). Lógica PURA (sin React ni
// peticiones): la usan CajonDescargarProduccion.jsx y las pruebas (test/descargarProduccion.test.mjs).

export const AREAS_DESCARGA = [
  { valor: 'manufactura', texto: 'Manufactura' },
  { valor: 'herreria', texto: 'Herrería' },
];

const dos = (n) => String(n).padStart(2, '0');
const textoDe = (f) => `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}`;

/** El último año hasta hoy: { desde, hasta } como AAAA-MM-DD. */
export const ultimoAnio = (hoy = new Date()) => ({
  desde: textoDe(new Date(hoy.getFullYear() - 1, hoy.getMonth(), hoy.getDate())),
  hasta: textoDe(hoy),
});

/** Qué tienen de malo las fechas, o null. */
export const problemaDeFechas = ({ desde, hasta }) => {
  if (!desde || !hasta) return 'Elige las dos fechas.';
  return desde > hasta ? 'La primera fecha debe ser anterior a la segunda.' : null;
};

const normalizar = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Todas las palabras de la búsqueda deben estar en la obra, el cliente, la descripción, el ID 3G o el nombre de un PDF. */
export const buscarObras = (obras = [], busqueda = '') => {
  const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
  if (!palabras.length) return obras;
  return obras.filter((o) => {
    const texto = normalizar([o.nombre, o.cliente, o.descripcion, o.obra_id, ...(o.archivos || [])].join(' '));
    return palabras.every((p) => texto.includes(p));
  });
};

/** Parte la lista en grupos de hasta `max` obras: un ZIP por grupo. */
export const enPartes = (ids, max) => Array.from({ length: Math.ceil(ids.length / max) }, (_, i) => ids.slice(i * max, (i + 1) * max));

export const nombreDelZip = ({ desde, hasta }, parte = 1, partes = 1) =>
  `Producciones 3G ${desde} a ${hasta}${partes > 1 ? ` (parte ${parte} de ${partes})` : ''}.zip`;

export const enMB = (bytes) => `${(bytes / 1048576).toLocaleString('es-MX', { maximumFractionDigits: 1 })} MB`;
