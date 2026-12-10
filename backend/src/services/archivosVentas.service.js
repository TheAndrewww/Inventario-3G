/**
 * TAL-06 (10-dic-2026). El calendario y el tablero del Taller pueden ver los archivos de las obras de 2027
 * por la puerta VEN-30. Cuenta como «de 2027» si el mes del calendario es de 2027 o después, o si la obra
 * cumple `esObraDe2027`.
 *
 * La puerta se usa por HTTPS con `Authorization: Bearer {LLAVE_HACIA_VENTAS}` y `X-3G-Origen: planta`.
 * La llave debe tener el alcance `archivos.leer` para las dos rutas.
 * - `GET /api/sistemas/v1/archivos/obra` busca por `id3g` si la obra tiene ID 3G. Si no, busca por
 *   `proyecto` (nombre) y `anio`. Si no hay coincidencia, prueba el año anterior.
 * - `GET /api/sistemas/v1/archivos/:id/contenido` descarga el archivo.
 *
 * Se enseñan solo Fotos del espacio, Medidas y Diseño, dejando fuera los nombres que parezcan de dinero,
 * formatos de cierre o tickets.
 * Solo se puede bajar lo que el Taller enseñó. Cada proceso guarda su lista de permitidos por 2 horas.
 * Después de un reinicio hay que volver a abrir la ventana. La cola deja hasta 3 descargas a la vez.
 * La caché guarda las listas que salieron bien por 60 s y las demás respuestas por 15 s.
 *
 * TALLER_ARCHIVOS_VENTAS viene apagada. Así las ventanas siguen como hoy, sin consultar la puerta
 * ni buscar el ID 3G para Ventas. Variables: TALLER_ARCHIVOS_VENTAS, VENTAS_URL, LLAVE_HACIA_VENTAS.
 * La llave nunca se escribe en el registro.
 */
import { Readable } from 'node:stream';
import { setTimeout as esperar } from 'node:timers/promises';
import {
    crearFiltro, normalizar, tipoDeArchivo, PATRONES_DINERO, PATRONES_CIERRE, PATRONES_TICKET
} from './driveCarpetas.service.js';
import { esObraDe2027 } from './produccionB2.service.js';
// TAL-06 (10-dic-2026): las dos ventanas conservan la búsqueda por nombre si aún falta la columna.
import { obraIdDeProyecto } from './obraId.service.js';

// TAL-06 (10-dic): la puerta solo se usa con la bandera y una dirección HTTPS válida.
const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);
export const BANDERA_ARCHIVOS_VENTAS = 'TALLER_ARCHIVOS_VENTAS';
export const archivosVentasEncendida = (env = process.env) =>
    SI.has(String(env[BANDERA_ARCHIVOS_VENTAS] ?? '').trim().toLowerCase());

export const configArchivosVentas = (env = process.env) => {
    const url = String(env.VENTAS_URL ?? '').trim().replace(/\/+$/, '');
    const llave = String(env.LLAVE_HACIA_VENTAS ?? '').trim();
    let direccion;
    try { direccion = new URL(url); } catch { /* Una dirección inválida se trata como faltante. */ }
    const faltan = [];
    if (!url.startsWith('https://') || !direccion || /[\s?#\\]/.test(url) || direccion.username || direccion.password) {
        faltan.push('VENTAS_URL (https)');
    }
    if (!llave) faltan.push('LLAVE_HACIA_VENTAS');
    return { url, llave, faltan, completa: faltan.length === 0 };
};

// TAL-06 (10-dic): los ids, tipos y nombres pasan el filtro antes de llegar a la pantalla.
const ID3G = /^3G-\d{2}-\d{3,6}$/;
const ID_VENTAS = /^[a-z0-9]{20,40}$/;
export const PREFIJO_ID = 'ven.';
export const idEnPantalla = (id) => PREFIJO_ID + id;
export const leerIdVentas = (texto) => /^ven\.([a-z0-9]{20,40})$/.exec(texto)?.[1] ?? null;
export const TIPOS_VISIBLES = Object.freeze(['FOTO_ESPACIO', 'MEDIDAS', 'DISENO']);
const ETIQUETAS = { FOTO_ESPACIO: 'Fotos del espacio', MEDIDAS: 'Medidas', DISENO: 'Diseño' };
const esExcluido = crearFiltro([...PATRONES_DINERO, ...PATRONES_CIERRE, ...PATRONES_TICKET]);
const enteroValido = (n) => Number.isSafeInteger(n) && n >= 0 ? n : null;

export const archivoEnPantalla = (a) => ({
    id: idEnPantalla(a.id),
    nombre: a.nombre,
    tipo: tipoDeArchivo({ mimeType: a.mime }),
    mimeType: a.mime,
    subcarpeta: ETIQUETAS[a.tipo] + (a.de === 'CLIENTE' ? ' · del cliente' : ''),
    link: null,
    linkPreview: null,
    thumbnail: null,
    tamaño: enteroValido(a.bytes),
    creado: a.subido,
    modificado: a.subido,
    categoria: 'ventas',
    almacen: 'ventas'
});

// TAL-06 (10-dic): el calendario también puede saber el año por el mes que se abrió.
export const esObraDe2027Calendario = ({ anioConsulta, proyecto }) => anioConsulta >= 2027 || esObraDe2027(proyecto);

// TAL-06 (10-dic-2026): una columna que aún no existe equivale a una obra sin ID para Ventas.
export const obraIdParaVentas = async (proyectoId) => {
    try {
        return await obraIdDeProyecto(proyectoId);
    } catch (error) {
        if (error?.original?.code === '42703') return null;
        throw error;
    }
};

export const anioDeObra = (proyecto, ahora = new Date()) => {
    const entrada = proyecto?.fecha_entrada;
    if (!entrada) return ahora.getFullYear();
    const fecha = new Date(entrada);
    if (Number.isNaN(fecha.getTime())) return ahora.getFullYear();
    // fecha_entrada es DATEONLY. El año debe ser el de la fecha escrita incluso en enero.
    if (typeof entrada === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entrada) &&
        fecha.toISOString().slice(0, 10) !== entrada) return ahora.getFullYear();
    return fecha.getUTCFullYear();
};

// TAL-06 (10-dic): la lista y las minis comparten la cuota de Ventas.
const RUTA = '/api/sistemas/v1/archivos';
const cache = new Map();
const permitidos = new Map();
let ultimaFalla = null;

export const _olvidarCacheVentas = () => { cache.clear(); ultimaFalla = null; };
export const _olvidarPermitidos = () => permitidos.clear();

export const permitirArchivosVentas = (archivos) => {
    const hasta = Date.now() + 2 * 60 * 60 * 1000;
    for (const { id, nombre, mimeType, almacen } of archivos) {
        if (almacen !== 'ventas') continue;
        const idVentas = leerIdVentas(id);
        if (!idVentas) continue;
        permitidos.delete(idVentas);
        permitidos.set(idVentas, { nombre, mime: mimeType, hasta });
        if (permitidos.size > 5000) permitidos.delete(permitidos.keys().next().value);
    }
};

const resultado = (estado = 'ok', aviso = null) => ({ estado, obra: null, archivos: [], ocultos: 0, hayMas: false, aviso });
const AVISO_CONFIG = 'El Taller no tiene configurada la conexión con Ventas (VENTAS_URL y LLAVE_HACIA_VENTAS).';
const AVISO_VARIAS = 'Ventas tiene varias obras con ese nombre; hace falta el ID 3G de la obra para saber cuál.';
// TAL-06 (10-dic-2026): ambas ventanas muestran el mismo aviso cuando Ventas no responde.
const avisoDeFalla = (codigo) => `No se pudieron leer los archivos de Ventas (${codigo}). Intenta en un momento.`;
export const ventasSinRespuesta = () => resultado('error', avisoDeFalla('sin respuesta'));
const anotarRespuesta = (codigo) => {
    ultimaFalla = codigo === null ? null : { codigo, momento: Date.now() };
};

const pedirVentas = (pedir, config, ruta, signal, extra) => pedir(config.url + RUTA + ruta, {
    method: 'GET',
    redirect: 'manual',
    headers: { Authorization: `Bearer ${config.llave}`, 'X-3G-Origen': 'planta', ...extra },
    signal
});

// TAL-06 (10-dic): el tiempo de la lista incluye leer su JSON, y los errores externos no salen al Taller.
const pedirLista = async (pedir, config, consulta) => {
    const control = new AbortController();
    const tope = setTimeout(() => control.abort(), 8000);
    try {
        const res = await pedirVentas(pedir, config, `/obra?${consulta}`, control.signal, { Accept: 'application/json' });
        if (!res.ok) return { codigo: res.status };
        const cuerpo = await res.json();
        if (!cuerpo || !(cuerpo.obra === null || (cuerpo.obra && typeof cuerpo.obra === 'object')) ||
            !Array.isArray(cuerpo.archivos)) return { codigo: 502 };
        return { codigo: null, cuerpo };
    } catch {
        return { codigo: 'sin respuesta' };
    } finally {
        clearTimeout(tope);
        control.abort();
    }
};

// TAL-06 (10-dic): cuando falta el ID, la venta puede ser del año anterior a la instalación.
const buscarLista = async ({ campo, valor, anio, pedir, config }) => {
    const consulta = new URLSearchParams({ [campo]: valor });
    if (campo === 'proyecto') consulta.set('anio', anio);
    let lectura = await pedirLista(pedir, config, consulta);
    anotarRespuesta(lectura.codigo);
    if (campo === 'proyecto' && lectura.cuerpo?.obra === null && anio > 2018) {
        consulta.set('anio', anio - 1);
        lectura = await pedirLista(pedir, config, consulta);
        anotarRespuesta(lectura.codigo);
    }
    if (lectura.codigo === 409) return resultado('varias', AVISO_VARIAS);
    if (lectura.codigo !== null) {
        console.warn('[Archivos de Ventas]', lectura.codigo, campo);
        return resultado('error', avisoDeFalla(lectura.codigo));
    }

    const { obra, hayMas, archivos } = lectura.cuerpo;
    const salida = { ...resultado(), obra, hayMas: hayMas === true };
    if (salida.hayMas) salida.aviso = 'Se enseñan los 200 archivos más nuevos de Ventas.';
    if (!obra) return salida;
    for (const a of archivos) {
        if (typeof a?.id !== 'string' || !ID_VENTAS.test(a.id)) continue;
        if (!TIPOS_VISIBLES.includes(a.tipo) || esExcluido(String(a.nombre ?? ''))) {
            salida.ocultos++;
            continue;
        }
        salida.archivos.push(archivoEnPantalla({ ...a, nombre: String(a.nombre ?? 'Archivo'), mime: String(a.mime ?? '') }));
    }
    return salida;
};

// TAL-06 (10-dic): dos aperturas de la misma lista comparten también la petición en curso.
export const listarArchivosObraVentas = async ({ obraId, nombre, anio }, {
    env = process.env, pedir = globalThis.fetch, ahora = Date.now, anotar = true
} = {}) => {
    if (!archivosVentasEncendida(env)) return resultado();
    const config = configArchivosVentas(env);
    if (!config.completa) return resultado('sin-configurar', AVISO_CONFIG);

    const porId = ID3G.test(obraId);
    const campo = porId ? 'id3g' : 'proyecto';
    const valor = porId ? obraId : String(nombre ?? '').trim().slice(0, 200).trim();
    if (!porId && (valor.length < 3 || !Number.isInteger(Number(anio)) || anio < 2018 || anio > 2100)) return resultado();
    const clave = porId ? `id3g:${valor}` : `proyecto:${normalizar(valor)}:${anio}`;

    const momento = ahora();
    for (const [key, entrada] of cache) {
        if (entrada.hasta <= momento) cache.delete(key);
    }
    let entrada = cache.get(clave);
    if (!entrada) {
        // TAL-06 (10-dic-2026): compartir el aviso y quitar la entrada fallida permite reintentar de inmediato.
        entrada = {
            hasta: Infinity,
            promesa: buscarLista({ campo, valor, anio, pedir, config }).catch(() => {
                if (cache.get(clave) === entrada) cache.delete(clave);
                anotarRespuesta('sin respuesta');
                return ventasSinRespuesta();
            })
        };
        cache.set(clave, entrada);
    }
    const salida = await entrada.promesa;
    if (entrada.hasta === Infinity) entrada.hasta = ahora() + (salida.estado === 'ok' ? 60000 : 15000);
    if (anotar) permitirArchivosVentas(salida.archivos);
    return salida;
};

// TAL-06 (10-dic): Drive conserva su orden y sus archivos prevalecen si ya estaban.
export const juntarConDrive = (datosDrive, resultadoVentas) => {
    const clave = (a) => JSON.stringify([normalizar(a.nombre), a.tamaño]);
    const deDrive = new Set(datosDrive.archivos.filter((a) => a.tamaño != null).map(clave));
    const archivos = [...datosDrive.archivos, ...resultadoVentas.archivos.filter((a) => !deDrive.has(clave(a)))];
    const datos = { ...datosDrive, archivos, ocultos: datosDrive.ocultos + resultadoVentas.ocultos };
    if (resultadoVentas.aviso) datos.avisoVentas = resultadoVentas.aviso;
    if (!datos.carpeta && resultadoVentas.archivos.length) {
        const { obra, nombre } = resultadoVentas;
        datos.carpeta = {
            id: null,
            nombre: obra?.nombre || nombre,
            ruta: `Ventas · ${obra?.id3g || obra?.nombre || nombre}`,
            link: null,
            almacen: 'ventas'
        };
        delete datos.mensaje;
    }
    return datos;
};

// TAL-06 (10-dic): las minis esperan su turno para dejar un lugar libre en Ventas.
let descargas = 0;
const cola = new Set();
const liberarLugar = () => {
    const siguiente = cola.values().next().value;
    if (siguiente) siguiente();
    else descargas--;
};

const errorDescarga = (codigo, status = null) => Object.assign(new Error(
    codigo === 'ocupado' ? 'Ventas está ocupada' : 'Ventas no entregó el archivo'
), { codigo, status });

const tomarLugar = async (tope) => {
    if (descargas < 3) {
        descargas++;
        return;
    }
    await new Promise((resolver, rechazar) => {
        const darLugar = () => {
            clearTimeout(reloj);
            cola.delete(darLugar);
            resolver();
        };
        const reloj = setTimeout(() => {
            cola.delete(darLugar);
            rechazar(errorDescarga('ocupado'));
        }, tope);
        cola.add(darLugar);
    });
};

// TAL-06 (10-dic): solo se sirven los MIME que se pueden mostrar en línea.
const MIMES_SEGUROS = new Set([
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
    'application/pdf', 'video/mp4', 'video/quicktime', 'video/webm'
]);

const segundosDeEspera = (valor) => {
    if (valor && /^\d+$/.test(valor.trim())) return Number(valor);
    const fecha = Date.parse(valor);
    return Number.isNaN(fecha) ? 5 : Math.max(0, (fecha - Date.now()) / 1000);
};

// TAL-06 (10-dic): el abortador de cabeceras se conserva para cancelar también el cuerpo.
const pedirContenido = async (pedir, config, id, cabeceras) => {
    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), cabeceras);
    try {
        const res = await pedirVentas(pedir, config, `/${id}/contenido`, control.signal);
        return { res, control };
    } catch {
        control.abort();
        anotarRespuesta('sin respuesta');
        throw errorDescarga('ventas');
    } finally {
        clearTimeout(reloj);
    }
};

// TAL-06 (10-dic): el stream tiene el lugar hasta cerrar, aunque la pantalla deje de leer.
export const abrirArchivoVentas = async (idPantalla, {
    env = process.env, pedir = globalThis.fetch, tiempos = {}
} = {}) => {
    const id = leerIdVentas(idPantalla);
    if (!id || !archivosVentasEncendida(env)) return null;
    const permitido = permitidos.get(id);
    if (!permitido) return null;
    if (permitido.hasta <= Date.now()) {
        permitidos.delete(id);
        return null;
    }
    const config = configArchivosVentas(env);
    if (!config.completa) throw errorDescarga('ventas');
    const { cola: topeCola = 20000, cabeceras = 20000, sinDatos = 60000, reintento = 5000 } = tiempos;

    await tomarLugar(topeCola);
    let entrega;
    let stream;
    try {
        entrega = await pedirContenido(pedir, config, id, cabeceras);
        if (entrega.res.status === 429) {
            anotarRespuesta(429);
            const demora = segundosDeEspera(entrega.res.headers.get('Retry-After')) * 1000;
            entrega.control.abort();
            await esperar(Math.min(demora, reintento));
            entrega = await pedirContenido(pedir, config, id, cabeceras);
        }
        const { res, control } = entrega;
        // TAL-06 (10-dic-2026): un archivo borrado no cambia la salud de la conexión.
        if (res.status === 404) return null;
        anotarRespuesta(res.ok && res.body ? null : res.status);
        if (!res.ok || !res.body) throw errorDescarga('ventas', res.status);

        const tipo = res.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
        const mimeType = MIMES_SEGUROS.has(tipo) ? tipo : 'application/octet-stream';
        const largo = res.headers.get('Content-Length');
        const bytes = /^\d+$/.test(largo ?? '') ? enteroValido(Number(largo)) : null;
        stream = Readable.fromWeb(res.body);
        stream.pause();
        let reloj;
        const renovar = () => {
            clearTimeout(reloj);
            reloj = setTimeout(() => stream.destroy(errorDescarga('ventas')), sinDatos);
        };
        stream.on('data', renovar);
        stream.once('error', () => anotarRespuesta('sin respuesta'));
        stream.once('close', () => {
            clearTimeout(reloj);
            if (!stream.readableEnded) control.abort();
            liberarLugar();
        });
        renovar();
        return { nombre: permitido.nombre, mimeType, bytes, stream };
    } finally {
        if (!stream) {
            entrega?.control.abort();
            liberarLugar();
        }
    }
};

// TAL-06 (10-dic): la salud enseña solo nombres de variables o el código de la última falla.
export const piezaArchivosVentas = (env = process.env) => {
    if (!archivosVentasEncendida(env)) return null;
    const { faltan, completa } = configArchivosVentas(env);
    const pieza = { id: 'archivos-ventas', nombre: 'Archivos de Ventas (2027)' };
    if (!completa) return { ...pieza, estado: 'aviso', mensaje: `Falta ${faltan.join(', ')}` };
    if (ultimaFalla && Date.now() - ultimaFalla.momento < 10 * 60 * 1000) {
        return { ...pieza, estado: 'aviso', mensaje: `No se pudieron leer los archivos de Ventas (${ultimaFalla.codigo})` };
    }
    return { ...pieza, estado: 'ok', mensaje: 'Configurada' };
};
