// Entrar a Planta con tu cuenta 3G · valores y reglas puras (sin navegador ni import.meta: se prueban en Node,
// test/cuentas3gEntrada.test.mjs). Quien las usa con las variables de Vite es cuentas3g.js.
//
// Valores por omisión (3-dic-2026, «todo junto» con la entrada única): este repositorio es PÚBLICO, así que aquí solo van
// valores que no son secretos y dominios oficiales *.3gvelarias.com. El secreto del cliente vive SOLO en el servidor
// (CUENTAS3G_CLIENTE_SECRETO en Railway). Cada valor se puede cambiar con su variable VITE_ al construir:
//   VITE_CUENTAS3G_MODO       ambos (por omisión) · solo · apagado (la pantalla de siempre, sin ninguna petición nueva)
//   VITE_CUENTAS3G_EMISOR     https://cuentas.3gvelarias.com
//   VITE_CUENTAS3G_CLIENTE_ID planta
//   VITE_CUENTAS3G_ORIGEN     https://planta.3gvelarias.com (la única dirección de regreso registrada en Cuentas 3G)
// «ambos» aquí NO enciende nada solo: el botón sale únicamente cuando el servidor de Planta dice «ambos» o «solo»
// (GET /api/auth/cuentas3g/estado). Con el servidor apagado, Planta se ve igual que hoy.

export const EMISOR_OMISION = 'https://cuentas.3gvelarias.com';
export const CLIENTE_OMISION = 'planta';
export const ORIGEN_OMISION = 'https://planta.3gvelarias.com';
export const MODO_OMISION = 'ambos';
export const RUTA_ENTRAR = '/entrar/cuentas3g';

const texto = (v) => String(v ?? '').trim();

const origenDe = (v) => {
  try {
    const u = new URL(texto(v));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
};

/** { modo, emisor, clienteId, origen } con las variables de Vite (o sus valores por omisión). */
export function configCuentas3g(env = {}) {
  const emisor = (texto(env.VITE_CUENTAS3G_EMISOR) || EMISOR_OMISION).replace(/\/+$/, '');
  const clienteId = texto(env.VITE_CUENTAS3G_CLIENTE_ID) || CLIENTE_OMISION;
  const origen = origenDe(env.VITE_CUENTAS3G_ORIGEN) || ORIGEN_OMISION;
  const pedido = (texto(env.VITE_CUENTAS3G_MODO) || MODO_OMISION).toLowerCase();
  const modo = (pedido === 'ambos' || pedido === 'solo') && emisor && clienteId ? pedido : 'apagado';
  return { modo, emisor, clienteId, origen };
}

// Base inventada solo para resolver rutas relativas; nunca se visita.
const BASE = 'https://planta.invalid';

const conControl = (s) => [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/**
 * A dónde volver después de entrar: solo rutas propias de Planta («/…»), nunca «//…», «/\…», con caracteres de control
 * (el navegador quita tabuladores y saltos: «/\t/otro.sitio» acabaría en «//otro.sitio») ni que salgan del sitio al
 * resolverse. Devuelve la ruta normalizada (ruta + consulta + #) o null.
 */
export function destinoInterno(d) {
  if (typeof d !== 'string' || !d.startsWith('/') || d.startsWith('//') || d.includes('\\') || conControl(d)) return null;
  try {
    const u = new URL(d, BASE);
    return u.origin === BASE ? `${u.pathname}${u.search}${u.hash}` : null;
  } catch {
    return null;
  }
}

/** ?despues= de /entrar/cuentas3g: una ruta interna que no sea otra vez Entrar (ni /login), o null. */
export function despuesDe(busqueda) {
  let d = null;
  try { d = new URLSearchParams(String(busqueda || '')).get('despues'); } catch { /* sin consulta */ }
  const r = destinoInterno(d);
  if (!r) return null;
  const ruta = r.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/';
  return ruta === '/login' || ruta === '/entrar' || ruta.startsWith('/entrar/') ? null : r;
}

/**
 * Desde otro origen (la dirección vieja de Vercel, una vista previa…), Cuentas 3G no aceptaría el regreso: solo está registrada
 * la dirección de planta.3gvelarias.com. Entonces la ida empieza allá, en /entrar/cuentas3g?despues=…
 * Devuelve esa dirección, o null si ya estamos en el origen de Planta.
 */
export function idaDesdeOtroOrigen(origenActual, origenPlanta, destino) {
  if (!origenPlanta || origenActual === origenPlanta) return null;
  const d = destinoInterno(destino);
  return `${origenPlanta}${RUTA_ENTRAR}${d && d !== '/' ? `?despues=${encodeURIComponent(d)}` : ''}`;
}

/** { pathname, search } para el state.from de /login (LoginPage vuelve ahí después de entrar con contraseña). */
export function ubicacionDe(destino) {
  const d = destinoInterno(destino);
  if (!d) return undefined;
  const u = new URL(d, BASE);
  return { pathname: u.pathname, search: u.search, hash: u.hash };
}
