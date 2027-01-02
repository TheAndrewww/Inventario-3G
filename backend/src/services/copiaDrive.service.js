/**
 * Copia de Drive (23-dic-2026). Las pantallas pueden abrir los archivos viejos de Drive desde la copia que se hace cada
 * noche. Operación la entrega por su puerta entre sistemas; aquí no se conoce el almacén ni su llave.
 *
 * COPIA_DRIVE (se lee en cada petición):
 *   - vacía (también 0, no, off, apagada): todo como siempre, ni una consulta de más;
 *   - `respaldo`: Drive como siempre; la copia solo entra si Drive FALLA. Lo que Drive contesta (vacío, 404) se respeta;
 *   - `solo`: las pantallas ya no le preguntan a Drive, solo a la copia;
 *   - otro valor: apagada, con aviso en /salud.
 *
 * Un error nunca se vuelve lista vacía ni «no existe», y no se recuerda. Lo que salió de la copia (deCopia, indice) se
 * recuerda 30 s como mucho. Esto solo lee: las escrituras y la revisión de cada 10 minutos usan el Drive de siempre.
 * Usa OPERACION_URL y LLAVE_HACIA_OPERACION. Al registro solo van el código, el motivo y cuánto tardó.
 */
import { Readable } from 'node:stream';
import { setTimeout as esperar } from 'node:timers/promises';
// 2-ene-2027 · La comprobación de la lista se enciende aparte.
import { avisosSinDrive } from '../config/taller2027.js';

export const BANDERA_COPIA_DRIVE = 'COPIA_DRIVE';
const APAGADA = new Set(['', '0', 'no', 'off', 'apagada']);
const MODOS = new Set(['respaldo', 'solo']);
const valorDe = (env) => String(env[BANDERA_COPIA_DRIVE] ?? '').trim().toLowerCase();

/** '' (apagada), 'respaldo' o 'solo'. */
export const modoCopiaDrive = (env = process.env) => (MODOS.has(valorDe(env)) ? valorDe(env) : '');
export const copiaDriveMalEscrita = (env = process.env) => !APAGADA.has(valorDe(env)) && !MODOS.has(valorDe(env));

/** Lo más que se recuerda algo que salió de la copia. */
export const MS_MEMORIA_COPIA = 30 * 1000;
const PAUSA_DRIVE_MS = 30 * 1000;
const PAUSA_COPIA_MS = 15 * 1000;
// `otraVez`: cuánto se espera para insistirle a Drive; `pasoZip`: cada cuánto sale una petición del ZIP; `zipSinDrive`: cuánto
// sigue el ZIP con la copia después de esperar a un Drive que no contestó (24-dic-2026).
const TIEMPOS = { drive: 8000, otraVez: 500, lista: 4000, cabeceras: 20000, sinDatos: 60000, cola: 20000, reintento: 5000, pasoZip: 200, zipSinDrive: 60000, estado: 1500 };
let tiempos = TIEMPOS;

const memoriaCarpetas = new Map(); // id → { hasta, indice, hijos } (solo búsquedas de carpetas)
let pausaDrive = null; // { hasta, error }
// 24-dic-2026 · Dos pausas: que no se puedan abrir archivos no detiene las listas. `libre`: cuándo se le puede volver a
// preguntar, según ella (sin el tope de la pausa).
const pausaCopia = { hasta: 0, libre: 0, motivo: '' };
const pausaArchivos = { hasta: 0, libre: 0, motivo: '' };
const pausaDe = (operacion) => [pausaCopia, ...(operacion === 'archivo' ? [pausaArchivos] : [])].find((p) => p.hasta > Date.now());

/** Solo para pruebas: olvida pausas y memoria; `ajustes` acorta las esperas. */
export const _reiniciarCopiaDrive = (ajustes = {}) => {
    memoriaCarpetas.clear();
    estadoGuardado = null;
    pausaDrive = null;
    for (const p of [pausaCopia, pausaArchivos]) p.hasta = p.libre = 0;
    turnoDelZip = 0;
    tiempos = { ...TIEMPOS, ...ajustes };
};

// ---------- La puerta de Operación ----------

/**
 * 24-dic-2026 · Cuántos ms faltan para que la copia vuelva a contestar: lo que pidió la puerta o lo que falta de la pausa;
 * 0 si no hay que esperar o COPIA_DRIVE está vacía. Es para un trabajo largo (el ZIP): las pantallas no esperan esto.
 */
export const esperaDeCopia = () => (modoCopiaDrive() ? Math.max(0, pausaCopia.libre - Date.now(), pausaArchivos.libre - Date.now()) : 0);

/**
 * 24-dic-2026 · El ZIP va a su paso: 300 peticiones por minuto, la mitad de las que la puerta le da a todo Planta. Lo demás
 * queda para las pantallas. En pausa no sale nada, así que no hay a qué esperar.
 */
let turnoDelZip = 0;
const pasoDelZip = async (operacion) => {
    if (pausaDe(operacion)) return;
    const turno = Math.max(Date.now(), turnoDelZip);
    turnoDelZip = turno + tiempos.pasoZip;
    if (turno > Date.now()) await esperar(turno - Date.now());
};

const RUTA = '/api/sistemas/v1/copia-drive';
const ES_ID = /^[A-Za-z0-9_-]{10,120}$/;
const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** La copia contestó que no lo tiene: el mismo 404 que daría Drive, para que quien lee siga su camino. */
const noEsta = () => Object.assign(new Error('No está en la copia de Drive'), { code: 404, status: 404 });
/** La copia no se pudo leer: es pasajero, no quiere decir que no exista. `estado` es lo que contestó la puerta. */
const noContesta = (estado = null, motivo = null) => Object.assign(
    new Error('La copia de Drive no está disponible por ahora'),
    { code: 503, status: 503, temporal: true, estado, motivo }
);

// Se carga hasta que hace falta: obrasOperacion trae los modelos y este archivo lo usan los lectores de Drive.
const conexion = async (env = process.env) => {
    const { configObrasOperacion } = await import('./obrasOperacion.service.js');
    const { url, llave } = configObrasOperacion(env);
    return { url, llave, faltan: [...(url ? [] : ['OPERACION_URL']), ...(llave ? [] : ['LLAVE_HACIA_OPERACION'])] };
};

/**
 * Una petición a la puerta, con un solo reintento si pide esperar 5 s o menos. `leer` recibe la respuesta buena; el
 * reloj corre hasta que termina. → lo que regresa `leer`, o lanza noEsta / noContesta.
 */
const pedir = async (ruta, { cuerpo, cabeceras = {}, tope, leer }) => {
    const operacion = ruta.split('?')[0].slice(1);
    const enPausa = pausaDe(operacion);
    if (enPausa) throw noContesta(null, enPausa.motivo === 'ocupado' ? 'ocupado' : 'en pausa');
    const { url, llave, faltan } = await conexion();
    if (faltan.length) throw noContesta(null, 'sin configurar');

    for (let intento = 1; ; intento++) {
        const inicio = Date.now();
        const control = new AbortController();
        const reloj = setTimeout(() => control.abort(), tope);
        let estado = null;
        let motivo = 'sin respuesta';
        let demora = null;
        try {
            const res = await globalThis.fetch(`${url}${RUTA}${ruta}`, {
                method: cuerpo ? 'POST' : 'GET',
                redirect: 'error',
                headers: {
                    Authorization: `Bearer ${llave}`, 'X-3G-Origen': 'planta',
                    ...(cuerpo ? { 'Content-Type': 'application/json' } : {}), ...cabeceras
                },
                body: cuerpo ? JSON.stringify(cuerpo) : undefined,
                signal: control.signal
            });
            estado = res.status;
            if (res.ok) {
                motivo = 'respuesta inválida';
                const leido = await leer(res, control);
                if (leido) return leido;
                control.abort();
            } else {
                const espera = res.headers.get('Retry-After') ?? '';
                if (/^\d+$/.test(espera)) demora = Number(espera) * 1000;
                const dicho = (await res.json().catch(() => null))?.motivo;
                motivo = typeof dicho === 'string' ? dicho.replace(/[^a-z0-9-]/gi, '').slice(0, 30) : '';
            }
        } catch {
            control.abort();
        } finally {
            clearTimeout(reloj);
        }
        if ((estado === 404 && motivo === 'no-esta') || (estado === 409 && motivo === 'sin-copia')) throw noEsta();
        if (intento === 1 && [429, 503].includes(estado) && demora !== null && demora <= tiempos.reintento) {
            await esperar(demora);
            continue;
        }
        // 2-ene-2027 · El motivo que llega de fuera puede contener datos del archivo.
        const detalle = avisosSinDrive() ? '' : ` ${motivo}`;
        console.warn(`[Copia de Drive] ${operacion}: ${estado ?? ''}${detalle} (${Date.now() - inicio} ms)`);
        // Sin red, 429 o 5xx: 15 s sin preguntarle, o menos si la puerta dijo cuánto (24-dic-2026). Una respuesta de otro
        // tipo (permiso, tamaño) no la pausa. Si lo que falla es el almacén o no hay lugar, solo descansan los archivos.
        if (estado === null || estado === 200 || estado === 429 || estado >= 500) {
            const pausa = operacion === 'archivo' && ['almacen', 'ocupado'].includes(motivo) ? pausaArchivos : pausaCopia;
            pausa.libre = Date.now() + (demora ?? PAUSA_COPIA_MS);
            pausa.hasta = Math.min(pausa.libre, Date.now() + PAUSA_COPIA_MS);
            pausa.motivo = motivo;
        }
        throw noContesta(estado, motivo);
    }
};

const pedirLista = (ruta, cuerpo, clave) => pedir(ruta, {
    cuerpo,
    tope: tiempos.lista,
    leer: async (res, control) => {
        // 24-dic-2026 · El puro `abort` de Node se pierde a veces a medio cuerpo: la espera también termina con el reloj.
        const datos = await Promise.race([res.json(), new Promise((_, no) => {
            control.signal.addEventListener('abort', () => no(control.signal.reason), { once: true });
        })]);
        return ES_FECHA.test(datos?.indice) && datos[clave] && typeof datos[clave] === 'object' ? datos : null;
    }
});

/** Lo que hay en una o varias carpetas (hasta 40): { indice, carpetas: { id: { estado, hijos } } }. */
export const hijosDeCopia = async (carpetas, { niveles = 1, soloCarpetas = false } = {}) => {
    try {
        return await pedirLista('/hijos', { carpetas, niveles, soloCarpetas }, 'carpetas');
    } catch (error) {
        // Demasiados elementos: se pide otra vez con un solo nivel.
        if (error.estado !== 413 || niveles === 1) throw error;
        return pedirLista('/hijos', { carpetas, niveles: 1, soloCarpetas }, 'carpetas');
    }
};

const MAX_METADATOS = 100;
/** Los datos de hasta 100 archivos o carpetas: { indice, archivos: { id: archivo } }. Los que no están no vienen. */
export const metadatosDeCopia = (ids) => pedirLista('/metadatos', { ids }, 'archivos');

// Hasta 6 archivos a la vez (la puerta permite 8 entre todos los sistemas); el lugar se suelta cuando el archivo termina o se
// cierra. 24-dic-2026 · El ZIP ocupa 3 como mucho: siempre quedan lugares para las pantallas.
const EN_PARALELO = 6;
const LUGARES_DEL_ZIP = 3;
let abiertos = 0;
let abiertosDelZip = 0;
const fila = new Set(); // { delZip, pasar }
const hayLugar = (delZip) => abiertos < EN_PARALELO && (!delZip || abiertosDelZip < LUGARES_DEL_ZIP);
const ocuparLugar = (delZip) => { abiertos++; if (delZip) abiertosDelZip++; };
const soltarLugar = (delZip) => {
    abiertos--;
    if (delZip) abiertosDelZip--;
    [...fila].find((x) => hayLugar(x.delZip))?.pasar();
};
const tomarLugar = async (delZip) => {
    if (hayLugar(delZip)) return ocuparLugar(delZip);
    return new Promise((resolver, rechazar) => {
        const turno = { delZip, pasar: () => { clearTimeout(reloj); fila.delete(turno); ocuparLugar(delZip); resolver(); } };
        const reloj = setTimeout(() => { fila.delete(turno); rechazar(noContesta(null, 'ocupado')); }, tiempos.cola);
        fila.add(turno);
    });
};

/** Abre un archivo de la copia: { stream, status, headers, mimeType }. `como`: original, vista o miniatura. */
export const abrirDeCopia = async (id, { como = 'original', rango = null, delZip = false } = {}) => {
    if (!ES_ID.test(id)) throw noEsta();
    const { sinDatos } = tiempos;
    await tomarLugar(delZip);
    let stream = null;
    try {
        return await pedir(`/archivo?${new URLSearchParams({ id, como })}`, {
            cabeceras: rango ? { Range: rango } : {},
            tope: tiempos.cabeceras,
            leer: async (res, control) => {
                if (!res.body) return null;
                stream = Readable.fromWeb(res.body);
                stream.pause();
                let reloj;
                const renovar = () => {
                    clearTimeout(reloj);
                    reloj = setTimeout(() => stream.destroy(noContesta(null, 'sin datos')), sinDatos);
                };
                stream.on('data', renovar);
                stream.on('error', () => { /* Lo atiende quien lo sirve; aquí solo se evita que tire el proceso. */ });
                stream.once('close', () => {
                    clearTimeout(reloj);
                    if (!stream.readableEnded) control.abort();
                    soltarLugar(delZip);
                });
                renovar();
                const mimeType = res.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() || null;
                return { stream, status: res.status, headers: res.headers, mimeType };
            }
        });
    } finally {
        if (!stream) soltarLugar(delZip);
    }
};

// ---------- La forma de Drive ----------

const CARPETA = 'application/vnd.google-apps.folder';
// Lo que el navegador podría ejecutar (SVG, HTML, XML) nunca se entrega con su tipo.
const tipoDeCopia = (a) => (!a.mimeCopia || /(\+xml|\/xml|html|javascript)$/i.test(a.mimeCopia) ? 'application/octet-stream' : a.mimeCopia);
const nombreDeCopia = (a) => {
    const final = a.extension ? `.${a.extension}` : '';
    return a.nombre.toLowerCase().endsWith(final.toLowerCase()) ? a.nombre : a.nombre + final;
};

/** Un archivo de la copia como lo daría Drive. Un documento de Google sale con el tipo y la extensión de su copia. */
const comoDrive = (a) => ({
    id: a.id,
    name: a.esCarpeta ? a.nombre : nombreDeCopia(a),
    mimeType: a.esCarpeta ? CARPETA : tipoDeCopia(a),
    size: a.bytes == null ? undefined : String(a.bytes),
    createdTime: a.creado ?? undefined,
    modifiedTime: a.modificado ?? undefined,
    parents: a.padreId ? [a.padreId] : undefined,
    trashed: false,
    thumbnailLink: null,
    capabilities: { canDownload: a.disponible === true, canListChildren: a.esCarpeta === true }
});

// El orden de listarHijos: carpetas primero y por nombre.
const porCarpetaYNombre = (a, b) => (b.esCarpeta === true) - (a.esCarpeta === true)
    || a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id);

/** { indice, hijos } de una carpeta. La búsqueda de carpetas pide tres niveles de una vez y los recuerda 30 s. */
const carpetaDeCopia = async (id, soloCarpetas) => {
    if (!ES_ID.test(id)) throw noEsta();
    const ahora = Date.now();
    const guardada = soloCarpetas ? memoriaCarpetas.get(id) : null;
    if (guardada?.hasta > ahora) return guardada;

    const { indice, carpetas } = await hijosDeCopia([id], soloCarpetas ? { niveles: 3, soloCarpetas } : {});
    const leer = (c) => (['ok', 'parcial'].includes(c?.estado) && Array.isArray(c.hijos) ? { indice, hijos: c.hijos } : null);
    if (soloCarpetas) {
        for (const [clave, { hasta }] of memoriaCarpetas) if (hasta <= ahora) memoriaCarpetas.delete(clave);
        for (const [clave, c] of Object.entries(carpetas)) {
            const leida = leer(c);
            if (leida) memoriaCarpetas.set(clave, { ...leida, hasta: ahora + MS_MEMORIA_COPIA });
        }
    }
    if (carpetas[id]?.estado === 'no-esta') return { indice, hijos: null };
    const pedida = leer(carpetas[id]);
    if (!pedida) throw noContesta(200, 'respuesta inválida');
    return pedida;
};

// ---------- Drive para las pantallas ----------

/** El código HTTP de un error de Drive o de la copia, o null si no traía (sin red, sin credenciales, sin respuesta). */
export const codigoDeError = (error) => {
    const n = Number(error?.response?.status ?? error?.status ?? error?.code);
    return Number.isInteger(n) && n >= 100 && n < 600 ? n : null;
};

const causas = (error) => [error, error?.cause, error?.cause?.cause].filter(Boolean);
const permisoRevocado = (error) => error?.response?.data?.error === 'invalid_grant' || /invalid_grant/.test(error?.message ?? '');
// En flujo, Google no arma `errors`: el motivo solo viene dentro del mensaje.
const descargaProhibida = (error) => /"reason":\s*"cannotDownloadFile"/.test(error?.message ?? '')
    || [error?.errors, error?.response?.data?.error?.errors]
        .some((lista) => Array.isArray(lista) && lista.some((e) => e?.reason === 'cannotDownloadFile'));

/** ¿Drive falló? Un 404, otro 400 y una descarga prohibida son respuestas de Drive y se respetan. */
export const esFallaDeDrive = (error) => {
    if (permisoRevocado(error)) return true;
    if (descargaProhibida(error)) return false;
    const codigo = codigoDeError(error);
    return codigo === null || [401, 403, 408, 429].includes(codigo) || codigo >= 500;
};

/** 24-dic-2026 · Una falla de un instante (429 o 5xx): al listar se intenta otra vez antes de ir a la copia. */
const esPasajera = (error) => codigoDeError(error) === 429 || codigoDeError(error) >= 500;

const SIN_RED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH']);
// Una espera agotada no pausa a los demás: puede ser solo esa carpeta.
const pausaATodos = (error) => permisoRevocado(error) || codigoDeError(error) === 401
    || causas(error).some((e) => SIN_RED.has(e.code));

const CONSULTA_HIJOS = /^'([^'\\]+)' in parents and trashed = false\s*(and mimeType = 'application\/vnd\.google-apps\.folder')?\s*$/;
const CAMPOS = new Set(['id', 'name', 'mimeType', 'parents', 'trashed', 'size', 'createdTime', 'modifiedTime', 'capabilities']);
// Lo que pide obtenerArchivo al subir por los padres; del nombre de la carpeta no usa nada.
const CAMPOS_DEL_PADRE = 'id, name, parents';
const pideMetadatos = ({ alt, fields }) => !alt && String(fields ?? '').replace(/\([^)]*\)/g, '').split(',')
    .every((campo) => CAMPOS.has(campo.trim()));

/**
 * El cliente de Drive para una pantalla. `obtener` es la función de siempre que da el cliente. Con COPIA_DRIVE vacía es
 * `obtener()` tal cual. Encendida, `files.list` y `files.get` siguen el modo (ver arriba) y el objeto dice además:
 *   copiaDel      la fecha de la copia si algo salió de ella ('AAAA-MM-DD'); si no, null
 *   errorDeDrive  el error de Drive que la copia suplió; si no, null
 * heicEnVista: una foto HEIC de la copia se pide ya convertida a JPEG.
 * delZip (24-dic-2026): un solo cliente para todo el ZIP, que va a su paso y ocupa menos lugares. Recuerda un minuto que Drive
 * no contestó y luego le vuelve a preguntar; `anunciar(ids)` le dice qué archivos va a abrir para pedir sus datos juntos si hay
 * que ir a la copia.
 */
export const driveParaMostrar = (obtener, { heicEnVista = false, delZip = false } = {}) => {
    const modo = modoCopiaDrive();
    if (!modo) return obtener();

    let copiaDel = null;
    let errorDeDrive = null;
    let cliente = null;
    let copiaPrimero = 0; // hasta cuándo se empieza por la copia

    const conseguir = () => {
        if (!cliente) {
            const intento = Promise.resolve().then(obtener);
            cliente = intento;
            intento.catch(() => { if (cliente === intento) cliente = null; });
        }
        return cliente;
    };

    // El reloj cubre también conseguir el cliente y se quita en cuanto Drive contesta: no corta un archivo que ya baja.
    const preguntarADrive = async (hacer, insistir) => {
        const control = new AbortController();
        let reloj;
        const tope = new Promise((_, rechazar) => {
            reloj = setTimeout(() => {
                rechazar(Object.assign(new Error('Drive no contestó a tiempo'), { agotada: true }));
                control.abort();
                cliente = null;
            }, tiempos.drive);
        });
        const respuesta = conseguir().then(async (drive) => {
            const pedirle = () => (control.signal.aborted ? null : hacer(drive, { signal: control.signal, retry: false }));
            try {
                return await pedirle();
            } catch (error) {
                if (!insistir || !esPasajera(error)) throw error;
                await esperar(tiempos.otraVez);
                return pedirle();
            }
        });
        // Si contesta tarde, nadie va a leer ese archivo.
        respuesta.then((r) => { if (control.signal.aborted) r?.data?.destroy?.(); }, () => {});
        try {
            return await Promise.race([respuesta, tope]);
        } finally {
            clearTimeout(reloj);
        }
    };

    const suplir = async (leerCopia, error) => {
        const r = await leerCopia();
        if (!errorDeDrive) console.warn(`[Copia de Drive] Drive falló (${codigoDeError(error) ?? error?.code ?? 'sin respuesta'}): se usa la copia`);
        errorDeDrive = error;
        return r;
    };

    const responder = async (hacer, leerCopia, { insistir = false } = {}) => {
        if (modo === 'solo') return leerCopia();
        const conocido = pausaDrive?.hasta > Date.now() ? pausaDrive.error : copiaPrimero > Date.now() && errorDeDrive;
        if (conocido) {
            try {
                return await suplir(leerCopia, conocido);
            } catch (falla) {
                if (delZip && falla.motivo === 'ocupado') throw falla; // el ZIP espera su lugar
                // No la tiene: se le pregunta a Drive, salvo que en esta misma lectura ya se le haya esperado.
                if (conocido.agotada && !delZip) throw conocido;
            }
        }
        try {
            return await preguntarADrive(hacer, insistir);
        } catch (error) {
            if (!esFallaDeDrive(error)) throw error;
            if (pausaATodos(error)) pausaDrive = { hasta: Date.now() + PAUSA_DRIVE_MS, error };
            if (conocido) throw error;
            let r;
            try { r = await suplir(leerCopia, error); } catch (falla) { throw delZip && falla.motivo === 'ocupado' ? falla : error; }
            // Sin cliente, con Drive lento o si ya se le insistió, lo que falta de esta misma lectura empieza por la copia (no
            // 8 s por carpeta). El ZIP es largo: por una falla que se quita, no deja a Drive, y por una espera, solo un minuto.
            if (!cliente || error.agotada || (insistir && esPasajera(error) && !delZip)) {
                copiaPrimero = delZip ? Date.now() + tiempos.zipSinDrive : Infinity;
            }
            return r;
        }
    };

    // Otra consulta (hoy ninguna pantalla la hace) va a Drive tal cual; en `solo` no se le pregunta nada.
    const directo = async (hacer) => {
        if (modo === 'solo') throw noContesta(null, 'consulta sin copia');
        return hacer(await conseguir());
    };

    const vistos = new Map(); // id → archivo de la copia, o null si no está
    // 24-dic-2026 · De quién cuelga una carpeta ya vino con el archivo (sus ancestros, del padre a la raíz de su área): no se
    // pide otra vez. De la última no se sabe, y ésa sí se pide.
    const padres = new Map(); // carpeta → la que la contiene
    const porAbrir = new Set(); // los que anunció el ZIP y todavía no se piden
    let pidiendo = null;
    const pedirMetadatos = async (id) => {
        if (delZip) await pasoDelZip('metadatos');
        const lote = [id, ...[...porAbrir].filter((x) => x !== id)].slice(0, MAX_METADATOS);
        const { indice, archivos } = await metadatosDeCopia(lote);
        copiaDel = indice;
        for (const x of lote) {
            const archivo = archivos[x] ?? null;
            vistos.set(x, archivo);
            porAbrir.delete(x);
            archivo?.ancestros?.forEach((carpeta, i, lista) => { if (lista[i + 1]) padres.set(carpeta, lista[i + 1]); });
        }
    };
    const metadatos = async (id) => {
        if (!ES_ID.test(id)) throw noEsta();
        while (!vistos.has(id)) await (pidiendo ??= pedirMetadatos(id).finally(() => { pidiendo = null; }));
        const archivo = vistos.get(id);
        if (!archivo) throw noEsta();
        return archivo;
    };

    const abrir = async (id) => {
        const archivo = await metadatos(id);
        const comun = { deCopia: true, indice: copiaDel };
        if (heicEnVista && /^image\/hei[cf]$/i.test(archivo.mimeCopia ?? '')) {
            try {
                const { stream, status, headers, mimeType } = await abrirDeCopia(id, { como: 'vista' });
                return { data: stream, status, headers, ...comun, nombre: `${archivo.nombre}.jpg`, mimeType: mimeType || 'image/jpeg' };
            } catch (error) {
                if (error.estado !== 415) throw error; // sin vista: se manda el original
            }
        }
        if (delZip) await pasoDelZip('archivo');
        const { stream, status, headers } = await abrirDeCopia(id, { delZip });
        return { data: stream, status, headers, ...comun, nombre: nombreDeCopia(archivo), mimeType: tipoDeCopia(archivo) };
    };

    return {
        get copiaDel() { return copiaDel; },
        get errorDeDrive() { return errorDeDrive; },
        anunciar: (ids) => { for (const id of ids) if (ES_ID.test(id) && !vistos.has(id)) porAbrir.add(id); },
        files: {
            list: (params, opciones) => {
                const hacer = (drive, extra) => drive.files.list(params, extra ? { ...opciones, ...extra } : opciones);
                const consulta = params.pageToken ? null : CONSULTA_HIJOS.exec(params.q ?? '');
                if (!consulta) return directo(hacer);
                return responder(hacer, async () => {
                    if (delZip) await pasoDelZip('hijos');
                    const { indice, hijos } = await carpetaDeCopia(consulta[1], Boolean(consulta[2]));
                    copiaDel = indice;
                    if (!hijos) throw noEsta();
                    const files = [...hijos].sort(porCarpetaYNombre).map(comoDrive);
                    return { status: 200, data: { files, deCopia: true, indice } };
                }, { insistir: true });
            },
            get: (params, opciones) => {
                const hacer = (drive, extra) => drive.files.get(params, extra ? { ...opciones, ...extra } : opciones);
                if (params.alt === 'media') return responder(hacer, () => abrir(params.fileId));
                if (!pideMetadatos(params)) return directo(hacer);
                return responder(hacer, async () => {
                    const padre = params.fields === CAMPOS_DEL_PADRE && padres.get(params.fileId);
                    if (padre) return { status: 200, data: { id: params.fileId, parents: [padre], deCopia: true, indice: copiaDel } };
                    const archivo = await metadatos(params.fileId);
                    return { status: 200, data: { ...comoDrive(archivo), deCopia: true, indice: copiaDel } };
                });
            }
        }
    };
};

/**
 * 24-dic-2026 · Lo que le habla a Drive sin pasar por driveParaMostrar, con el mismo límite: si no termina, `alVencer`.
 * Vacía, la promesa tal cual.
 */
export const conLimiteDeDrive = (promesa, alVencer) => {
    if (!modoCopiaDrive()) return promesa;
    let reloj;
    const tope = new Promise((resolver) => { reloj = setTimeout(() => resolver(alVencer), tiempos.drive); });
    return Promise.race([promesa, tope]).finally(() => clearTimeout(reloj));
};

/**
 * 24-dic-2026 · Un archivo que se cortó cuando ya iba a la mitad: con COPIA_DRIVE se corta también la respuesta, para que el
 * navegador vea la falla y no guarde medio archivo como bueno. Vacía, se cierra como siempre.
 */
export const cerrarAMedias = (res) => (modoCopiaDrive() ? res.destroy() : res.end());

/** Al servir un archivo de la copia: no se adivina su tipo, no se guarda más de 30 s y se suelta si cierran la ventana. */
export const cuidarRespuestaDeCopia = (res, archivo) => {
    if (!archivo.deCopia) return;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', `private, max-age=${MS_MEMORIA_COPIA / 1000}`);
    res.once('close', () => archivo.stream.destroy());
};

// 2-ene-2027 · Salud tiene su propio reloj y no debe pausar las lecturas ni repetir una petición fallida.
let estadoGuardado = null;
const consultarEstado = async ({ url, llave }) => {
    const control = new AbortController();
    const leer = async () => {
        const res = await globalThis.fetch(`${url}${RUTA}/estado`, {
            method: 'GET', redirect: 'error', signal: control.signal,
            headers: { Authorization: `Bearer ${llave}`, 'X-3G-Origen': 'planta' }
        });
        if (!res.ok) return null;
        const { listo, indice } = await res.json();
        if (listo === false) return { listo, indice: null };
        return listo === true && typeof indice === 'string' && ES_FECHA.test(indice) ? { listo, indice } : null;
    };
    let reloj;
    try {
        const tope = new Promise((resolver) => { reloj = setTimeout(() => resolver(null), tiempos.estado); });
        return await Promise.race([leer(), tope]);
    } catch {
        return null;
    } finally {
        clearTimeout(reloj);
        control.abort();
    }
};

/** Para /salud: solo nombres de variables, nunca su valor. */
export const estadoCopiaDrive = async (env = process.env) => {
    if (!valorDe(env)) return null;
    const datos = await conexion(env);
    const modo = modoCopiaDrive(env) || 'apagada';
    const base = { modo, malEscrita: copiaDriveMalEscrita(env), faltan: datos.faltan };
    if (!avisosSinDrive(env) || modo === 'apagada') return base;
    // 2-ene-2027 · Las consultas simultáneas y los dos usos de salud comparten el mismo intento por minuto.
    if (datos.faltan.length) return { ...base, listo: false, indice: null };
    if (!estadoGuardado || estadoGuardado.hasta <= Date.now()) {
        estadoGuardado = { hasta: Date.now() + 60000, lectura: consultarEstado(datos) };
    }
    const estado = await estadoGuardado.lectura;
    return { ...base, ...(estado || { listo: false, indice: null, sinRespuesta: true }) };
};

/** La pieza de /salud, si está encendida o mal escrita. */
export const piezaCopiaDrive = ({ modo, malEscrita, faltan, listo, indice, sinRespuesta }) => {
    if (modo === 'apagada' && !malEscrita) return null;
    // 2-ene-2027 · En solo, la falta de una lista impide abrir los planos anteriores.
    if (listo !== undefined) {
        const mensaje = listo ? `Lista del ${indice}` : faltan.length ? 'Falta configurar la copia'
            : sinRespuesta ? 'No se pudo consultar la copia' : 'La copia todavía no está lista';
        return { id: 'copia-drive', nombre: 'Copia de Drive', estado: listo ? 'ok' : modo === 'solo' ? 'mal' : 'aviso', mensaje };
    }
    const mensaje = malEscrita ? 'COPIA_DRIVE solo puede ser «respaldo» o «solo»: sigue apagada'
        : faltan.length ? `Falta ${faltan.join(', ')}: no se puede leer la copia`
            : 'Configurada';
    return { id: 'copia-drive', nombre: 'Copia de Drive', estado: mensaje === 'Configurada' ? 'ok' : 'aviso', mensaje };
};
