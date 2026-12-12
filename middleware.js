// 12-dic-2026 · Vercel sigue con la reescritura SPA y solo agrega la política de marco que corresponda.
import { cabeceraMarco } from './marco-planta.mjs';

const seguir = (cabeceras = {}) => new Response(null, {
  headers: { 'x-middleware-next': '1', ...cabeceras },
});

export default function middleware(peticion) {
  try {
    const cabeceras = cabeceraMarco(peticion.url, process.env.PLANTA_MARCO_INICIO, process.env.NODE_ENV);
    if (cabeceras === null) console.warn('PLANTA_MARCO_INICIO tiene un origen inválido.');
    return seguir(cabeceras ?? {});
  } catch {
    return seguir();
  }
}

// 12-dic-2026 · Los archivos estáticos conservan sus cabeceras.
export const config = {
  matcher: ['/((?!assets(?:/|$)|iconos(?:/|$)|.*\\.[^/]+/?$).*)'],
};
