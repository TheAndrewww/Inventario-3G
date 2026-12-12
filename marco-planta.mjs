// 12-dic-2026 · El Inicio tiene un solo origen permitido. La excepción local solo sirve en pruebas.
export const ORIGEN_INICIO = 'https://app.3gvelarias.com';

export function origenPermitido(origen, entorno) {
  if (origen === ORIGEN_INICIO) return true;
  if (entorno !== 'test' || typeof origen !== 'string') return false;
  if (!/^http:\/\/(?:localhost|127\x2e0\x2e0\x2e1):[1-9]\d{0,4}$/.test(origen)) return false;
  return Number(origen.split(':').at(-1)) <= 65535;
}

// 12-dic-2026 · Las pantallas del panel y las de entrada tienen políticas distintas.
const PANTALLAS_PANEL = new Set(['/', '/produccion', '/avance-produccion', '/produccion/avisos', '/proveedores']);
// 12-dic-2026 · Estas entradas solo redirigen y el Inicio las necesita para abrir Taller.
const ENTRADAS_PANEL = new Set(['/entrar/cuentas3g', '/entrar/regreso']);

export function rutaDeEntradaPlanta(ruta) {
  return /^\/(?:login|entrar)(?:\/|$)/i.test(ruta);
}

export function esPantallaPanel(ruta) {
  return PANTALLAS_PANEL.has(ruta.toLowerCase().replace(/\/+$/, '') || '/');
}

export function cabeceraMarco(url, origen, entorno) {
  if (!origen) return {};
  if (!origenPermitido(origen, entorno)) return null;
  const ruta = decodeURIComponent(new URL(url).pathname).replace(/\/{2,}/g, '/');
  // 12-dic-2026 · El permiso de entrada solo cubre las dos rutas de Cuentas 3G.
  if (ENTRADAS_PANEL.has(ruta.toLowerCase().replace(/\/+$/, '')) || esPantallaPanel(ruta)) {
    return { 'Content-Security-Policy': `frame-ancestors 'self' ${origen}` };
  }
  if (rutaDeEntradaPlanta(ruta)) return { 'Content-Security-Policy': "frame-ancestors 'none'" };
  return {};
}
