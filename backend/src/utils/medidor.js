/**
 * 29-dic-2026 · El medidor de este servidor, para el panel de Sistemas del Inicio 3G.
 *
 * Cuenta, sin tocar la base ni la configuración:
 *   · las peticiones que atiende la API: cuántas, cuántas fallaron (5xx), cuántas se rechazaron (4xx) y cuánto tardaron;
 *   · los últimos errores, ya limpios (sin correos, teléfonos, ligas completas, llaves ni textos entre comillas);
 *   · lo que se le pide a la inteligencia artificial: peticiones, fallas y tokens por modelo y por día.
 * El Inicio lo lee por GET /api/inicio3g/v1/metricas (alcance inicio.leer). El costo lo calcula el Inicio, con su tabla de precios.
 *
 * Guarda 24 horas de peticiones, 40 errores y 35 días de uso de la IA. Con `guardarEn` queda en un archivo y sobrevive a un
 * reinicio; sin él, `desde` dice desde cuándo cuenta. Medir nunca puede tumbar ni retrasar lo que mide: todo va en try.
 * El mismo archivo vive en operaciones-3g, whatsapp-monitor, Inventario-3G, auxiliar-contable-3g, sofia-3g y raul-3g.
 */
import fs from 'node:fs';
import path from 'node:path';

const HORA_MS = 3_600_000;
const HORAS = 24;
const DIAS_IA = 35;
const MAX_RUTAS = 200;
const MAX_ERRORES = 40;
const RUTAS_EN_REPORTE = 25;
// Tope de cada escalón de tiempo, en ms. El último no tiene tope.
const ESCALONES = [5, 10, 20, 35, 50, 75, 100, 150, 250, 400, 600, 1000, 1500, 2500, 4000, 6000, 10000, 20000, 40000];
const ARCHIVO = /\.(css|js|mjs|map|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|json|webmanifest|html|txt|pdf|mp4)$/i;
const SIN_CONTAR = /^\/(health|healthz|salud|favicon\.ico)?$/i;

const cuenta = () => ({ peticiones: 0, fallas: 0, rechazos: 0, cortadas: 0, tiempos: new Array(ESCALONES.length + 1).fill(0), codigo: 0 });

/** Quita de un texto lo que puede ser de una persona, una liga o una llave. Pura. */
export function limpiarTexto(valor, max = 180) {
  return String(valor ?? '')
    .slice(0, 4000)
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/\bBearer\s+\S+/gi, 'Bearer […]')
    .replace(/\b([\w-]*(?:key|token|secret|password|llave|clave|contrasena)[\w-]*)\s*[=:]\s*\S+/gi, '$1=[…]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[correo]')
    .replace(/\b(https?:\/\/[^\s/?#"'<>)]+)[^\s"'<>)]*/gi, '$1/…')
    .replace(/=\([^)]*\)/g, '=(…)')
    .replace(/"([^"]{1,200})"|“([^”]{1,200})”|«([^»]{1,200})»|'([^']{3,200})'/g, (todo, a, b, c, d) => (/^[a-z0-9]+(?:[_.][a-z0-9]+)+$/.test(a ?? b ?? c ?? d ?? '') ? todo : '«…»'))
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{24,}\b/gi, '[…]')
    .replace(/\+?\d(?:[\s().-]?\d){6,}/g, '[número]')
    .trim()
    .slice(0, max);
}

/** El nombre de la ruta como está escrita en el código («GET /api/pedidos/:id»), nunca la dirección que pidieron. Pura. */
export function nombreDeRuta(metodo, direccion, patron) {
  const partes = String(direccion ?? '').split('?')[0].split('/').filter(Boolean);
  const limpia = (p) => (/^[a-z][a-z0-9_-]{0,30}$/i.test(p) && !/\d{3,}/.test(p) ? p : ':dato');
  // Una ruta escrita con varias direcciones: la que tiene los mismos tramos que lo que pidieron.
  const escrita = Array.isArray(patron) ? patron.find((p) => typeof p === 'string' && p.split('/').filter(Boolean).length === partes.length) ?? patron[0] : patron;
  if (typeof escrita !== 'string') return `${metodo} (sin ruta)`;
  const fijas = escrita.replace(/\([^)]*\)/g, '').split('/').filter(Boolean);
  const antes = escrita.includes('*') ? [] : partes.slice(0, Math.max(0, partes.length - fijas.length)).map(limpia);
  return `${metodo} /${[...antes, ...fijas].join('/')}`.slice(0, 120);
}

/** El tiempo que no rebasa esa parte de las peticiones (0.5 o 0.95), aproximado por escalones. Pura. */
export function percentil(tiempos, parte) {
  const total = tiempos.reduce((s, n) => s + n, 0);
  if (!total) return null;
  let faltan = total * parte;
  for (let i = 0; i < tiempos.length; i++) {
    if (tiempos[i] >= faltan && tiempos[i] > 0) {
      const desde = i ? ESCALONES[i - 1] : 0;
      const hasta = ESCALONES[i] ?? desde * 2;
      return Math.round(desde + (hasta - desde) * (faltan / tiempos[i]));
    }
    faltan -= tiempos[i];
  }
  return ESCALONES[ESCALONES.length - 1];
}

const entero = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** De la respuesta de una IA, qué modelo contestó y cuántos tokens usó. null si no se reconoce. Pura. */
export function leerUsoIA(proveedor, texto, { modelo = null } = {}) {
  let cuerpo = null;
  try { cuerpo = typeof texto === 'string' ? JSON.parse(texto) : texto; } catch {
    // Respuesta por partes (SSE): el uso llega al empezar y se corrige al terminar.
    for (const renglon of String(texto).split('\n')) {
      if (!renglon.startsWith('data:')) continue;
      let d;
      try { d = JSON.parse(renglon.slice(5)); } catch { continue; }
      const nuevo = d?.message ?? d?.response ?? d;
      if (!nuevo || typeof nuevo !== 'object') continue;
      const uso = Object.fromEntries(Object.entries(nuevo.usage ?? nuevo.usageMetadata ?? {}).filter(([, v]) => v != null));
      if (!cuerpo) cuerpo = { model: nuevo.model ?? nuevo.modelVersion, usage: {}, usageMetadata: {} };
      cuerpo.model ??= nuevo.model ?? nuevo.modelVersion;
      Object.assign(nuevo.usageMetadata ? cuerpo.usageMetadata : cuerpo.usage, uso);
    }
  }
  if (!cuerpo || typeof cuerpo !== 'object') return null;
  const nombre = String(cuerpo.model ?? cuerpo.modelVersion ?? modelo ?? '').replace(/^models\//, '').replace(/-20\d{6}$/, '');
  if (!/^[a-z0-9][\w.-]{1,60}$/i.test(nombre)) return null;
  const r = { modelo: nombre, entrada: 0, salida: 0, cacheLectura: 0, cacheEscritura: 0, cacheEscritura1h: 0, segundos: 0 };
  if (proveedor === 'google') {
    const u = cuerpo.usageMetadata ?? {};
    r.cacheLectura = entero(u.cachedContentTokenCount);
    r.entrada = Math.max(0, entero(u.promptTokenCount) - r.cacheLectura);
    r.salida = entero(u.candidatesTokenCount) + entero(u.thoughtsTokenCount);
  } else if (proveedor === 'openai') {
    const u = cuerpo.usage ?? {};
    r.cacheLectura = entero(u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens);
    r.entrada = Math.max(0, entero(u.prompt_tokens ?? u.input_tokens) - r.cacheLectura);
    r.salida = entero(u.completion_tokens ?? u.output_tokens);
    r.segundos = entero(u.seconds ?? cuerpo.duration);
  } else {
    const u = cuerpo.usage ?? {};
    r.entrada = entero(u.input_tokens);
    r.salida = entero(u.output_tokens);
    r.cacheLectura = entero(u.cache_read_input_tokens);
    r.cacheEscritura1h = entero(u.cache_creation?.ephemeral_1h_input_tokens);
    r.cacheEscritura = Math.max(0, entero(u.cache_creation_input_tokens) - r.cacheEscritura1h);
  }
  return r;
}

const PROVEEDORES = { 'api.anthropic.com': 'anthropic', 'api.openai.com': 'openai', 'generativelanguage.googleapis.com': 'google' };
// Solo lo que genera (y cobra): contar tokens o listar modelos no entra.
const GENERA = /\/(messages|chat\/completions|responses|audio\/transcriptions|audio\/speech|images\/\w+|embeddings)$|:(stream)?generateContent$/i;

/** Si una dirección es de una IA que cobra, de quién y qué modelo pide. Pura. */
export function esDeIA(direccion) {
  let u;
  try { u = new URL(String(direccion)); } catch { return null; }
  const proveedor = PROVEEDORES[u.hostname];
  if (!proveedor || !GENERA.test(u.pathname)) return null;
  return { proveedor, modelo: /\/models\/([\w.-]+):/.exec(u.pathname)?.[1] ?? null };
}

const modeloPedido = (cuerpo) => {
  try {
    if (typeof cuerpo === 'string') return /"model"\s*:\s*"([\w.-]{2,60})"/.exec(cuerpo)?.[1] ?? null;
    const m = typeof cuerpo?.get === 'function' ? cuerpo.get('model') : null;
    return typeof m === 'string' ? m : null;
  } catch { return null; }
};

export function crearMedidor({ sistema, reloj = () => Date.now(), zona = 'America/Mexico_City' }) {
  const arranque = reloj();
  let desde = arranque;
  let sinGuardar = false;
  let horas = new Map();    // comienzo de la hora (ms) → { total, rutas: Map }
  let errores = [];         // { donde, que, primera, ultima, veces }
  let ia = new Map();       // 'AAAA-MM-DD' → Map(modelo → renglón)
  const formatoDia = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' });
  const iso = (ms) => new Date(ms).toISOString();
  const seguro = (f) => { try { f(); sinGuardar = true; } catch { /* medir nunca estorba */ } };

  const horaActual = () => {
    const h = Math.floor(reloj() / HORA_MS) * HORA_MS;
    if (!horas.has(h)) {
      horas.set(h, { total: cuenta(), rutas: new Map() });
      for (const k of horas.keys()) if (k <= h - HORAS * HORA_MS) horas.delete(k);
    }
    return horas.get(h);
  };
  const sumar = (c, codigo, ms) => {
    c.peticiones += 1;
    if (!codigo) { c.cortadas += 1; return; }
    if (codigo >= 500) { c.fallas += 1; c.codigo = codigo; } else if (codigo >= 400) c.rechazos += 1;
    const i = ESCALONES.findIndex((tope) => ms <= tope);
    c.tiempos[i < 0 ? ESCALONES.length : i] += 1;
  };

  /** Una petición atendida. `codigo` 0 = quien preguntó se fue antes de la respuesta. */
  const anotarPeticion = (ruta, codigo, ms) => seguro(() => {
    const h = horaActual();
    sumar(h.total, codigo, ms);
    const nombre = h.rutas.has(ruta) || h.rutas.size < MAX_RUTAS ? ruta : '(otras rutas)';
    if (!h.rutas.has(nombre)) h.rutas.set(nombre, cuenta());
    sumar(h.rutas.get(nombre), codigo, ms);
  });

  const anotarError = (donde, error) => seguro(() => {
    const lugar = limpiarTexto(donde, 120) || 'Servidor';
    const tipo = [error?.name !== 'Error' && error?.name, error?.code, error?.status].filter((x) => typeof x === 'string' || typeof x === 'number').join(' ');
    const mensaje = limpiarTexto(error?.message ?? (typeof error === 'string' ? error : ''), 180);
    const que = [limpiarTexto(tipo, 40), mensaje].filter(Boolean).join(': ') || 'Sin detalle';
    const ahora = reloj();
    const igual = errores.findIndex((e) => e.donde === lugar && e.que === que);
    const e = igual >= 0 ? errores.splice(igual, 1)[0] : { donde: lugar, que, primera: ahora, ultima: ahora, veces: 0 };
    e.ultima = ahora;
    e.veces += 1;
    errores.unshift(e);
    errores.length = Math.min(errores.length, MAX_ERRORES);
  });

  /** Lo que se escribe en el registro como error: `(datos, texto)` de pino o `(texto, error)` de la consola. */
  const anotarRegistro = (args) => {
    try {
      const [uno, ...resto] = args;
      const error = args.find((a) => a instanceof Error) ?? uno?.err ?? uno?.error ?? resto.find((a) => typeof a === 'string' && typeof uno === 'string');
      const texto = typeof uno === 'string' ? uno : resto.find((a) => typeof a === 'string');
      if (texto && error === undefined) anotarError('Registro', texto.split('\n')[0]);
      else anotarError((texto ?? 'Registro').split('\n')[0].replace(/[:\s]+$/, ''), error);
    } catch { /* medir nunca estorba */ }
  };
  /** Los sistemas que escriben sus errores con console.error: se anotan y se escriben igual que siempre. */
  const escucharConsola = (consola = console) => {
    const escribir = consola.error;
    consola.error = (...args) => { anotarRegistro(args); escribir.apply(consola, args); };
  };

  /** Una petición a la IA. `uso` sale de leerUsoIA; sin él cuenta como falla o como petición sin datos. */
  const anotarIA = ({ modelo, uso = null, falla = false }) => seguro(() => {
    const dia = formatoDia.format(new Date(reloj()));
    if (!ia.has(dia)) {
      ia.set(dia, new Map());
      for (const d of [...ia.keys()].sort().slice(0, -DIAS_IA)) ia.delete(d);
    }
    // Haiku 5.5 cobra más cuando la petición pasa de 100 mil tokens: va en su propio renglón.
    const leidos = uso ? uso.entrada + uso.cacheLectura + uso.cacheEscritura + uso.cacheEscritura1h : 0;
    const base = uso?.modelo ?? String(modelo ?? 'sin dato').replace(/-20\d{6}$/, '');
    const nombre = /^claude-haiku-5-5$/.test(base) && leidos > 100_000 ? `${base}+100k` : base;
    const delDia = ia.get(dia);
    if (!delDia.has(nombre)) {
      if (delDia.size >= 30) return;
      delDia.set(nombre, { modelo: nombre, peticiones: 0, fallas: 0, entrada: 0, salida: 0, cacheLectura: 0, cacheEscritura: 0, cacheEscritura1h: 0, segundos: 0, sinDato: 0 });
    }
    const r = delDia.get(nombre);
    r.peticiones += 1;
    if (falla) r.fallas += 1;
    else if (!uso) r.sinDato += 1;
    if (uso) for (const k of ['entrada', 'salida', 'cacheLectura', 'cacheEscritura', 'cacheEscritura1h', 'segundos']) r[k] += entero(uso[k]);
  });

  /** Express: mide cada respuesta de la API. Los archivos de la página y las revisiones de vida no cuentan. */
  const medir = (req, res, next) => {
    try {
      const direccion = String(req.originalUrl ?? req.url ?? '').split('?')[0];
      if (!['OPTIONS', 'HEAD'].includes(req.method) && !ARCHIVO.test(direccion) && !SIN_CONTAR.test(direccion)) {
        const inicio = performance.now();
        res.once('close', () => {
          try {
            if (/event-stream/.test(String(res.getHeader('content-type') ?? ''))) return;
            const patron = req.route?.path;
            // Una página o un archivo que no es de la API y salió bien (GET sin ruta propia) no dice nada de la API.
            if (patron === undefined && req.method === 'GET' && res.statusCode < 400) return;
            const ms = performance.now() - inicio;
            const ruta = nombreDeRuta(req.method, direccion, patron);
            anotarPeticion(ruta, res.writableFinished ? res.statusCode : 0, ms);
            if (res.writableFinished && res.statusCode >= 500) anotarError(ruta, `Respondió ${res.statusCode}`);
          } catch { /* medir nunca estorba */ }
        });
      }
    } catch { /* medir nunca estorba */ }
    next();
  };

  /** Un fetch igual al que recibe, que además anota lo que se le pide a la IA. La respuesta que regresa no se toca. */
  const conIA = (pedir) => async (entrada, opciones) => {
    const de = esDeIA(entrada?.url ?? entrada);
    if (!de) return pedir(entrada, opciones);
    const modelo = de.modelo ?? modeloPedido(opciones?.body);
    let r;
    try { r = await pedir(entrada, opciones); } catch (e) {
      anotarIA({ modelo, falla: true });
      throw e;
    }
    try {
      if (!r.ok) anotarIA({ modelo, falla: true });
      // Lo que no es texto (un audio, una imagen) no trae el uso: se cuenta la petición y no se lee.
      else if (!/json|event-stream/.test(r.headers.get('content-type') ?? '')) anotarIA({ modelo });
      else r.clone().text().then((t) => anotarIA({ modelo, uso: leerUsoIA(de.proveedor, t, { modelo }) }), () => anotarIA({ modelo }));
    } catch { /* medir nunca estorba */ }
    return r;
  };

  const fila = (c) => ({ peticiones: c.peticiones, fallas: c.fallas, rechazos: c.rechazos, cortadas: c.cortadas, ms50: percentil(c.tiempos, 0.5), ms95: percentil(c.tiempos, 0.95), ...(c.codigo ? { codigo: c.codigo } : {}) });
  const juntar = (a, b) => {
    for (const k of ['peticiones', 'fallas', 'rechazos', 'cortadas']) a[k] += b[k];
    b.tiempos.forEach((n, i) => { a.tiempos[i] += n; });
    a.codigo = b.codigo || a.codigo;
    return a;
  };

  /** Lo que lee el Inicio. */
  const reporte = () => {
    const actual = Math.floor(reloj() / HORA_MS) * HORA_MS;
    const vivas = [...horas].filter(([h]) => h > actual - HORAS * HORA_MS).sort((a, b) => a[0] - b[0]);
    const total = cuenta();
    const rutas = new Map();
    for (const [, h] of vivas) {
      juntar(total, h.total);
      for (const [nombre, c] of h.rutas) rutas.set(nombre, juntar(rutas.get(nombre) ?? cuenta(), c));
    }
    const ordenadas = [...rutas].sort((a, b) => b[1].fallas - a[1].fallas || b[1].peticiones - a[1].peticiones);
    return {
      sistema, generado: iso(reloj()), desde: iso(desde), arranque: iso(arranque),
      total: fila(total),
      horas: vivas.map(([h, c]) => ({ hora: iso(h), ...fila(c.total) })),
      rutas: ordenadas.slice(0, RUTAS_EN_REPORTE).map(([ruta, c]) => ({ ruta, ...fila(c) })), rutasTotal: rutas.size,
      errores: errores.map((e) => ({ ...e, primera: iso(e.primera), ultima: iso(e.ultima) })),
      ia: { desde: iso(desde), dias: [...ia].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([dia, m]) => ({ dia, renglones: [...m.values()] })) },
    };
  };

  const exportar = () => ({ v: 1, desde, errores, horas: [...horas].map(([h, c]) => [h, c.total, [...c.rutas]]), ia: [...ia].map(([d, m]) => [d, [...m.values()]]) });
  const importar = (d) => {
    if (d?.v !== 1 || !Number.isFinite(d.desde)) return false;
    const valida = (c) => Array.isArray(c?.tiempos) && c.tiempos.length === ESCALONES.length + 1;
    const antes = new Map();
    for (const [h, total, rutas] of d.horas) if (Number.isFinite(h) && valida(total)) antes.set(h, { total, rutas: new Map(rutas.filter(([, c]) => valida(c))) });
    horas = antes;
    errores = d.errores.slice(0, MAX_ERRORES);
    ia = new Map(d.ia.map(([dia, filas]) => [dia, new Map(filas.map((f) => [f.modelo, f]))]));
    desde = Math.min(d.desde, arranque);
    return true;
  };

  /** Lee lo guardado y lo vuelve a escribir cada minuto si cambió. Un archivo ilegible o sin permiso no detiene nada. */
  const guardarEn = (archivo, { cadaMs = 60_000 } = {}) => {
    try { importar(JSON.parse(fs.readFileSync(archivo, 'utf8'))); } catch { /* primera vez */ }
    const escribir = () => {
      if (!sinGuardar) return;
      sinGuardar = false;
      try {
        fs.mkdirSync(path.dirname(archivo), { recursive: true });
        fs.writeFileSync(`${archivo}.tmp`, JSON.stringify(exportar()));
        fs.renameSync(`${archivo}.tmp`, archivo);
      } catch { /* se queda en memoria */ }
    };
    const reloj2 = setInterval(escribir, cadaMs);
    reloj2.unref?.();
    return { escribir, parar: () => clearInterval(reloj2) };
  };

  return { medir, conIA, anotarPeticion, anotarError, anotarRegistro, escucharConsola, anotarIA, reporte, exportar, importar, guardarEn };
}
