// 22-dic-2026 · La Orden de diseño del panel de Dirección manda, junto con la ruta de la subida, los PDF o fotos que soltó
// el dueño: hasta 10 archivos de verdad (Blob con nombre) de hasta 25 MB. Lo demás se ignora.
export function archivosValidos(xs) {
  if (!Array.isArray(xs) || xs.length > 10 || typeof Blob === 'undefined') return [];
  return xs.filter((x) => x instanceof Blob && typeof x.name === 'string' && x.size > 0 && x.size <= 25 * 1024 * 1024);
}

// 12-dic-2026 · Las rutas del panel son internas y no cambian el origen del marco.
import { ORIGEN_INICIO, rutaDeEntradaPlanta } from '../../../marco-planta.mjs';

export function rutaValida(ruta) {
  return typeof ruta === 'string' && ruta.length <= 300 && /^\/(?![/\\])[^\s\\]*$/.test(ruta);
}

export function rutaConMarco(ruta) {
  const url = new URL(ruta, ORIGEN_INICIO);
  url.searchParams.set('marco', 'inicio');
  return url.pathname + url.search + url.hash;
}

// 12-dic-2026 · Sin un padre confirmado por el navegador se usa la página normal.
export function marcoDelInicio(ventana, bandera) {
  return bandera === '1' && Boolean(ventana && ventana.self !== ventana.top &&
    ventana.location.ancestorOrigins?.[0] === ORIGEN_INICIO);
}

export function comprobarMarco(ventana, bandera, busqueda = ventana?.location.search) {
  return marcoDelInicio(ventana, bandera) && new URLSearchParams(busqueda).get('marco') === 'inicio'
    ? 'activo' : 'normal';
}

// 12-dic-2026 · La pantalla y las entradas usan el mismo formato y origen de destino.
export function enviarAlInicio(ventana, evento, extra) {
  ventana.parent.postMessage({ sistema: 'planta', ...extra, tipo: '3g-panel', v: 1, evento }, ORIGEN_INICIO);
}

// 12-dic-2026 · Solo el padre verificado puede navegar, pausar Taller o pedir salida.
export function crearMarco(ventana, bandera) {
  const estado = comprobarMarco(ventana, bandera);
  let oculto = false;
  let direccion = false;
  let listo = false;
  // 12-dic-2026 · El título y la persona se guardan para el aviso inicial y el de recuperación.
  let personaActual = null;
  let tituloActual = null;
  let errorDeCarga = null;
  let vencida = false;
  let cerrada = false;
  let rutaPedida = null;
  let archivosPedidos = [];
  const cambios = new Set();
  const eventos = new Set();

  const avisar = (evento, extra = {}) => {
    if (estado !== 'activo') return;
    if (evento === 'abrir' && !rutaValida(extra.ruta)) return;
    enviarAlInicio(ventana, evento, extra);
  };

  // 12-dic-2026 · El Inicio recibe el último título justo después de cada listo.
  const avisarListo = () => {
    avisar('listo', { persona: personaActual });
    if (tituloActual !== null) avisar('titulo', { titulo: tituloActual });
  };

  if (estado === 'activo') ventana.addEventListener('message', (mensaje) => {
    if (mensaje.origin !== ORIGEN_INICIO || mensaje.source !== ventana.parent) return;
    const datos = mensaje.data;
    if (datos?.tipo !== '3g-panel' || datos.v !== 1) return;
    const { evento, ruta } = datos;
    let destino;
    if (evento === 'ir') {
      if (!rutaValida(ruta)) return;
      try {
        const camino = decodeURIComponent(new URL(ruta, ORIGEN_INICIO).pathname);
        if (!rutaValida(camino) || rutaDeEntradaPlanta(camino)) return;
        destino = rutaConMarco(ruta);
      } catch { return; }
    }
    if (!['ir', 'visible', 'oculto', 'salir'].includes(evento)) return;

    const estabaOculto = oculto;
    if (evento === 'oculto') oculto = true;
    if (evento === 'visible') {
      oculto = false;
      // Solo presentación. Se conserva al cambiar de pestaña dentro del mismo marco.
      direccion = datos.presentacion === 'direccion';
    }
    if (evento === 'ir' && !vencida) { rutaPedida = destino; archivosPedidos = archivosValidos(datos.archivos); }
    if (evento === 'salir') {
      listo = false;
      // 12-dic-2026 · Una sesión cerrada deja de tener persona y error de carga.
      personaActual = null;
      errorDeCarga = null;
      vencida = false;
      cerrada = true;
      direccion = false;
      rutaPedida = null;
      archivosPedidos = [];
    }
    cambios.forEach((cambio) => cambio());
    if (evento === 'salir' || (evento === 'visible' && estabaOculto)) {
      eventos.forEach((escuchar) => escuchar(evento));
    }
  });

  return {
    estado: () => estado,
    enDireccion: () => direccion,
    rutaPedida: () => rutaPedida,
    // Los archivos de la última ruta pedida se entregan una sola vez (a la subida que se abre).
    tomarArchivos: () => { const xs = archivosPedidos; archivosPedidos = []; return xs; },
    consumirRuta: () => {
      rutaPedida = null;
      cambios.forEach((cambio) => cambio());
    },
    pausado: () => oculto || vencida || cerrada,
    sesionVencida: () => vencida,
    suscribir: (cambio) => {
      cambios.add(cambio);
      return () => { cambios.delete(cambio); };
    },
    escuchar: (escucha) => {
      eventos.add(escucha);
      return () => { eventos.delete(escucha); };
    },
    avisar,
    // 12-dic-2026 · Se publica el título al cambiar de pantalla y se conserva para listo.
    titulo: (titulo) => {
      tituloActual = titulo.slice(0, 80);
      avisar('titulo', { titulo: tituloActual });
    },
    listo: (persona) => {
      if (listo || vencida || cerrada || estado !== 'activo') return;
      listo = true;
      personaActual = persona;
      avisarListo();
      if (errorDeCarga) avisar('error', { motivo: errorDeCarga });
    },
    // 12-dic-2026 · Si los datos fallan antes de conocer la persona, el error espera a listo.
    falloDeCarga: (motivo) => {
      if (estado !== 'activo' || vencida || cerrada || errorDeCarga) return;
      errorDeCarga = motivo;
      if (listo) avisar('error', { motivo });
    },
    // 12-dic-2026 · El primer éxito tras un error quita el aviso con la misma persona.
    cargaRecuperada: () => {
      if (!errorDeCarga) return;
      errorDeCarga = null;
      if (listo && !vencida && !cerrada) avisarListo();
    },
    vencerSesion: () => {
      const yaVencida = vencida;
      vencida = true;
      rutaPedida = null;
      archivosPedidos = [];
      if (listo && !yaVencida) {
        avisar('necesita-entrar', { motivo: 'sesion-vencida' });
      }
      return listo;
    },
  };
}

// 12-dic-2026 · La carga local permite detectar un vencimiento antes de preguntar al servidor.
function cargaDeSesion(token) {
  try {
    const carga = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(carga), (caracter) => caracter.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

// 12-dic-2026 · El servidor decide si vale una sesión cuya fecha de vencimiento no se puede leer.
export function tokenVencido(token) {
  const exp = cargaDeSesion(token)?.exp;
  return Number.isFinite(exp) && exp <= Date.now() / 1000;
}

// 12-dic-2026 · El JWT de Taller trae c3g_sub solo para Cuentas 3G. Al Inicio se le manda la huella, sin el sub.
export async function personaDeSesion(token) {
  try {
    const sub = cargaDeSesion(token)?.c3g_sub;
    if (typeof sub !== 'string' || !sub) return null;
    const huella = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`inicio3g-yo:${sub}`));
    return btoa(String.fromCharCode(...new Uint8Array(huella)))
      .replace(/\+/g, '-').replace(/\//g, '_').slice(0, 16);
  } catch {
    return null;
  }
}
