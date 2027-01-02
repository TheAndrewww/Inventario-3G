/**
 * Producción de las obras de 2027 en Backblaze B2 (número 38 de la junta con Isa del 5-dic-2026).
 *
 * Desde el 1-ene-2027 ya no hay carpetas 2027 en Drive (decisión de Isa). Sin esto, «Subir producción» de una obra de 2027
 * fallaría con «todavía no tiene carpeta» y la obra nunca tendría planos en la terminal. Con la bandera encendida, los PDF
 * de producción de esas obras se guardan en B2 (API compatible con S3), cada obra en su propia «carpeta» (prefijo):
 *
 *   <TALLER_B2_PREFIJO>/<llave de la obra>/HERRERÍA - Plano.pdf
 *   <TALLER_B2_PREFIJO>/<llave de la obra>/ANTERIORES/HERRERÍA - Plano viejo.pdf     (lo que «reemplaza a…» quitó)
 *
 * La llave es la de siempre («OPE_<pedido>» o «AAAA-MES_fila»); una obra sin llave (creada a mano) usa «obra-<id>».
 *
 * ¿Qué obra es «de 2027»? (esObraDe2027)
 *   - la que llegó de un pedido de Operación («OPE_…», solo existen desde el 3-ene-2027);
 *   - la de un renglón de un ÍNDICE de 2027 o después («AAAA-MES_fila»);
 *   - la creada a mano (sin llave) con fecha de entrada desde el 2027-01-01.
 * Las de 2026 («MES_fila») siguen en su carpeta de Drive como hoy, con la bandera encendida o apagada.
 *
 * Lo demás es lo de siempre: la regla de nombres (clasificarNombrePDF) cuenta cada PDF en Manufactura o Herrería, la
 * revisión de cada 10 minutos guarda las listas de la obra (archivos_manufactura / archivos_herreria, con `almacen: 'b2'`)
 * y avisa lo nuevo al grupo de PRODUCCIÓN. Si Operación le había ligado una carpeta de Drive a la obra, se lee también:
 * nada de lo que ya se veía desaparece.
 *
 * Quien lee un PDF de B2 (siempre por el servidor; nunca una liga que abra el PDF sin permiso):
 *   - la terminal (planos de cada obra): GET /api/produccion/terminal/:id/archivos da la lista SIN ligas; cada plano se
 *     pide a GET /api/produccion/terminal/:id/plano?archivo=<id> con el código PROPIO de manufactura o herrería
 *     (TERMINAL_CODIGOS; los de fábrica están en el repo público y no cuentan), y solo los de la lista de su área;
 *   - la ventana de la obra (tablero) y Carla (puerta /produccion/documentos): por el servidor, como los de Drive, con un
 *     id «b2_<obra>_<huella>» que solo abre archivos de la carpeta de ESA obra (nunca una clave cualquiera).
 * La huella sale del lugar del PDF en la carpeta y de su versión (LastModified): un PDF que se vuelve a subir con el
 * mismo nombre es otro id, así la revisión lo cuenta como nuevo y avisa (en Drive el archivo nuevo también es otro id).
 *
 * Bandera TALLER_PRODUCCION_B2, APAGADA: apagada nada de esto corre ni se carga desde la revisión de Drive, y todo queda
 * como hoy. Variables (solo nombres en .env.example): TALLER_B2_KEY_ID, TALLER_B2_KEY, TALLER_B2_BUCKET,
 * TALLER_B2_ENDPOINT (p. ej. https://s3.<región>.backblazeb2.com) y TALLER_B2_PREFIJO (opcional; vacía = taller/produccion).
 * Las llaves nunca se escriben en el registro.
 */
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { firmarCabeceras, rutaDeObjeto, hashDe, HASH_VACIO, codificar, consultaCanonica } from '../utils/firmaS3.js';
import { leerLlave, ANIO_BASE } from '../utils/aniosTaller.js';
// 11-dic-2026 · La revisión mixta recupera la carpeta histórica usando la búsqueda de siempre.
import {
    authenticate, clasificarArchivosPDF, clasificarNombrePDF, guardarClasificacion, anioYMesDeLaObra, buscarCarpetaProyecto,
    carpetaSePuedeListar, sePudoBuscar
} from './googleDrive.service.js';
// 2-ene-2027 · La ventana y las descargas comparten los archivos ya registrados.
import { mapearArchivo } from './driveCarpetas.service.js';
import { esExcluido as esExcluidoProduccion, categorizar, listarArchivosProduccion } from './driveProduccion.service.js';
// 10-dic-2026 · Los documentos nuevos de cualquier obra usan B2 desde el corte.
import { taller2027SinDrive, driveNoEntra, avisosSinDrive } from '../config/taller2027.js';
// 23-dic-2026 · COPIA_DRIVE vacía = como siempre.
import { modoCopiaDrive, codigoDeError } from './copiaDrive.service.js';

const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);

export const BANDERA_PRODUCCION_B2 = 'TALLER_PRODUCCION_B2';
/** ¿Está encendida? Apagada por omisión; se lee en cada llamada, como las demás banderas del Taller. */
export const produccionB2Encendida = (env = process.env) =>
    taller2027SinDrive(env) || SI.has(String(env[BANDERA_PRODUCCION_B2] ?? '').trim().toLowerCase());

export const VARIABLES_B2 = {
    keyId: 'TALLER_B2_KEY_ID',
    key: 'TALLER_B2_KEY',
    bucket: 'TALLER_B2_BUCKET',
    endpoint: 'TALLER_B2_ENDPOINT',
    prefijo: 'TALLER_B2_PREFIJO'
};
export const PREFIJO_POR_OMISION = 'taller/produccion';
/** Desde cuándo una obra creada a mano (sin llave) es de 2027. */
export const DESDE_B2 = '2027-01-01';
export const CARPETA_ANTERIORES = 'ANTERIORES';
// 10-dic-2026 · Una marca en B2 pasa el plano histórico a Anteriores sin modificar Drive.
export const CARPETA_REEMPLAZOS_DRIVE = 'REEMPLAZOS-DRIVE';

const avisados = new Set();
const avisarUnaVez = (clave, texto) => {
    if (avisados.has(clave)) return;
    avisados.add(clave);
    console.warn(texto);
};
/** Solo para pruebas. */
export const _olvidarAvisos = () => avisados.clear();

/**
 * Lo que dicen las variables: { completa, faltan: [nombres], keyId, key, bucket, prefijo, protocolo, host, region }.
 * Pura. La región sale del endpoint («s3.us-west-004.backblazeb2.com» → us-west-004). Nunca regresa ni registra un valor
 * que no se entendió.
 */
export const configB2 = (env = process.env) => {
    const t = (k) => String(env[VARIABLES_B2[k]] ?? '').trim();
    const faltan = ['keyId', 'key', 'bucket', 'endpoint'].filter((k) => !t(k)).map((k) => VARIABLES_B2[k]);
    let protocolo = 'https';
    let host = null;
    let region = 'us-east-1';
    if (t('endpoint')) {
        const m = /^(?:(https?):\/\/)?([A-Za-z0-9.-]+(?::\d{1,5})?)\/*$/.exec(t('endpoint'));
        if (m) {
            protocolo = m[1] || 'https';
            host = m[2].toLowerCase();
            region = /^s3[.-]([a-z0-9-]+)\./.exec(host)?.[1] || region;
        } else {
            faltan.push(VARIABLES_B2.endpoint);
        }
    }
    const bucket = t('bucket');
    if (bucket && !/^[A-Za-z0-9][A-Za-z0-9.-]{1,61}[A-Za-z0-9]$/.test(bucket)) faltan.push(VARIABLES_B2.bucket);
    let prefijo = t('prefijo').replace(/^\/+|\/+$/g, '');
    const prefijoBueno = /^[A-Za-z0-9._/-]{1,200}$/.test(prefijo) && !prefijo.split('/').some((s) => !s || s === '.' || s === '..');
    if (prefijo && !prefijoBueno) {
        avisarUnaVez('prefijo', `⚠️ [Producción 2027 en B2] ${VARIABLES_B2.prefijo} no se entiende (letras, números, «-», «_», «.» y «/»): se usa «${PREFIJO_POR_OMISION}».`);
    }
    if (!prefijo || !prefijoBueno) prefijo = PREFIJO_POR_OMISION;
    return {
        completa: faltan.length === 0,
        faltan: [...new Set(faltan)],
        keyId: t('keyId'),
        key: t('key'),
        bucket,
        prefijo,
        protocolo,
        host,
        region
    };
};

/** Para /salud: solo si está completa y qué nombres faltan (nunca valores). */
export const estadoConfigB2 = (env = process.env) => {
    const c = configB2(env);
    return { completa: c.completa, faltan: c.faltan };
};

/**
 * La pieza de /salud (solo con la bandera encendida; apagada: null y /salud queda como hoy). «aviso» si faltan variables
 * de B2 (las obras de 2027 no se revisan ni se suben) o si la terminal no tiene códigos propios (TERMINAL_CODIGOS: sin
 * ellos la terminal no abre los planos de 2027). Solo nombres, nunca valores.
 */
export const piezaProduccionB2 = (env = process.env, { terminalConCodigosPropios = false } = {}) => {
    if (!produccionB2Encendida(env)) return null;
    const { completa, faltan } = estadoConfigB2(env);
    const avisos = [];
    if (!completa) avisos.push(`Falta ${faltan.join(', ')}: las obras de 2027 no se revisan ni se suben`);
    if (!terminalConCodigosPropios) avisos.push('Falta TERMINAL_CODIGOS: la terminal no abre los planos de 2027 (los códigos de fábrica no cuentan)');
    return {
        id: 'produccion-2027',
        nombre: 'Producción de 2027 (B2)',
        estado: avisos.length ? 'aviso' : 'ok',
        mensaje: avisos.length ? avisos.join(' · ') : 'Configurada'
    };
};

const fechaTexto = (v) => {
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
    const t = String(v ?? '').trim();
    return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
};

/** ¿La obra es de 2027 o después? Pura (ver arriba). Una llave que no se entiende se queda como hoy (Drive). */
export const esObraDe2027 = (proyecto) => {
    if (!proyecto) return false;
    const crudo = String(proyecto.spreadsheet_row_id ?? '').trim();
    if (crudo) {
        const llave = leerLlave(crudo);
        if (llave?.origen === 'operacion') return true;
        if (llave?.origen === 'indice') return llave.anio > ANIO_BASE;
        return false;
    }
    const f = fechaTexto(proyecto.fecha_entrada);
    return Boolean(f) && f >= DESDE_B2;
};

// 10-dic-2026 · Se conserva la llave original para guardar y volver a abrir los PDF de una obra histórica.
export const vaAB2 = (proyecto, env = process.env) =>
    Boolean(proyecto) && (taller2027SinDrive(env) || (produccionB2Encendida(env) && esObraDe2027(proyecto)));

/** La «carpeta» (prefijo) de la obra en B2, con «/» al final. */
export const carpetaB2 = (proyecto, cfg) => {
    const llave = String(proyecto?.spreadsheet_row_id ?? '').trim();
    const segmento = llave
        ? llave.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)
        : `obra-${Number.parseInt(proyecto?.id, 10) || 0}`;
    return `${cfg.prefijo}/${segmento}/`;
};

/**
 * El id de un archivo de B2 en las pantallas: «b2_<id de la obra>_<huella de su lugar en la carpeta y de su versión>».
 * `version` es su LastModified: si se vuelve a subir con el mismo nombre («reemplaza a…»), es otro id (como en Drive).
 */
export const idB2 = (proyectoId, relativo, version = null) =>
    `b2_${Number.parseInt(proyectoId, 10) || 0}_${crypto.createHash('sha256').update(`${relativo}|${version ?? ''}`).digest('hex').slice(0, 24)}`;

/** El id de un objeto listado de la carpeta de la obra (con su versión). */
export const idDeObjeto = (proyectoId, o) => idB2(proyectoId, o.relativo, o.modificado);

/** { proyectoId, huella } de un id «b2_…», o null si no es de B2. */
export const leerIdB2 = (id) => {
    const m = /^b2_(\d{1,10})_([a-f0-9]{24})$/.exec(String(id ?? ''));
    return m ? { proyectoId: Number(m[1]), huella: m[2] } : null;
};

/** Error de B2 con el código HTTP y el código de S3 (sin llaves ni firmas). */
export class ErrorB2 extends Error {
    constructor(message, { status = null, codigo = null } = {}) {
        super(message);
        this.status = status;
        this.codigo = codigo;
    }
}

const deXml = (t) => (t == null ? null : String(t)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&'));

/**
 * El cliente de B2: listar, subir, copiar, borrar, leer y la liga firmada. `pedir` es fetch (se cambia en las pruebas).
 */
export const crearClienteB2 = (cfg, { pedir = globalThis.fetch, ahora = () => Date.now() } = {}) => {
    const llamar = async (metodo, clave, { consulta = [], cabeceras = {}, cuerpo = null } = {}) => {
        const ruta = clave == null ? `/${codificar(cfg.bucket)}` : rutaDeObjeto(cfg.bucket, clave);
        const firmadas = firmarCabeceras({
            metodo, host: cfg.host, ruta, consulta, cabeceras,
            hashCuerpo: cuerpo ? hashDe(cuerpo) : HASH_VACIO,
            keyId: cfg.keyId, key: cfg.key, region: cfg.region, ahora: ahora()
        });
        const url = `${cfg.protocolo}://${cfg.host}${ruta}${consulta.length ? `?${consultaCanonica(consulta)}` : ''}`;
        let res;
        try {
            res = await pedir(url, { method: metodo, headers: firmadas, body: cuerpo ?? undefined });
        } catch (error) {
            throw new ErrorB2(`B2 no respondió (${error.message})`, { codigo: 'RED' });
        }
        if (!res.ok) {
            const texto = await res.text().catch(() => '');
            const codigo = /<Code>([^<]{1,80})<\/Code>/.exec(texto)?.[1] || null;
            throw new ErrorB2(`B2 respondió ${res.status}${codigo ? ` (${codigo})` : ''}`, { status: res.status, codigo });
        }
        return res;
    };

    return {
        /** Todos los objetos bajo un prefijo: [{ clave, tamaño, modificado }]. */
        listar: async (prefijo) => {
            const objetos = [];
            let token = null;
            for (let vuelta = 0; vuelta < 50; vuelta++) {
                const consulta = [['list-type', '2'], ['prefix', prefijo], ['max-keys', '1000']];
                if (token) consulta.push(['continuation-token', token]);
                const xml = await (await llamar('GET', null, { consulta })).text();
                for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
                    const clave = deXml(/<Key>([\s\S]*?)<\/Key>/.exec(m[1])?.[1]);
                    if (!clave) continue;
                    const tam = /<Size>(\d+)<\/Size>/.exec(m[1])?.[1];
                    objetos.push({
                        clave,
                        tamaño: tam != null ? Number(tam) : null,
                        modificado: /<LastModified>([^<]+)<\/LastModified>/.exec(m[1])?.[1] || null
                    });
                }
                if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
                token = deXml(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1]);
                if (!token) break;
            }
            return objetos;
        },
        /** Guarda un objeto (el PDF tal cual; sin Content-Disposition el navegador lo enseña, no lo descarga). */
        subir: async (clave, cuerpo, { tipo = 'application/pdf', meta = {} } = {}) => {
            const cabeceras = { 'content-type': tipo };
            for (const [k, v] of Object.entries(meta)) {
                const valor = String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '');
                if (/^[a-z0-9-]{1,40}$/.test(k) && valor) cabeceras[`x-amz-meta-${k}`] = valor.slice(0, 200);
            }
            await llamar('PUT', clave, { cabeceras, cuerpo });
        },
        /** Copia un objeto del mismo bucket a otra clave. */
        copiar: async (desde, hacia) => {
            await llamar('PUT', hacia, { cabeceras: { 'x-amz-copy-source': `/${codificar(cfg.bucket)}/${codificar(desde, true)}` } });
        },
        borrar: async (clave) => { await llamar('DELETE', clave); },
        /** { stream, tipo, tamaño } del objeto. */
        leer: async (clave) => {
            const res = await llamar('GET', clave);
            const largo = Number(res.headers?.get?.('content-length'));
            return {
                stream: res.body && typeof res.body.getReader === 'function' ? Readable.fromWeb(res.body) : Readable.from(res.body || []),
                tipo: res.headers?.get?.('content-type') || null,
                tamaño: Number.isFinite(largo) ? largo : null
            };
        },
    };
};

/**
 * Lo que tiene la obra en B2: { carpeta, sueltos, anteriores }. Cada objeto: { clave, relativo, nombre, tamaño,
 * modificado }. «sueltos» = lo que cuelga directo de su carpeta (lo que cuenta como producción); «anteriores» = lo de su
 * subcarpeta ANTERIORES. Más abajo no se mira.
 */
export const listarObraB2 = async (proyecto, { cfg, cliente, conHistorico = false }) => {
    const carpeta = carpetaB2(proyecto, cfg);
    const sueltos = [];
    const anteriores = [];
    const reemplazosDrive = new Set();
    for (const o of await cliente.listar(carpeta)) {
        if (!o.clave.startsWith(carpeta)) continue;
        const relativo = o.clave.slice(carpeta.length);
        if (!relativo || relativo.endsWith('/')) continue;
        const partes = relativo.split('/');
        if (partes.length === 1) sueltos.push({ ...o, relativo, nombre: relativo });
        else if (partes.length === 2 && partes[0] === CARPETA_ANTERIORES && partes[1]) anteriores.push({ ...o, relativo, nombre: partes[1] });
        // 10-dic-2026 · Se reconoce tanto el acceso directo como el PDF al que apunta.
        else if (conHistorico && partes.length === 2 && partes[0] === CARPETA_REEMPLAZOS_DRIVE) {
            for (const id of partes[1].split('~')) reemplazosDrive.add(id);
        }
    }
    return { carpeta, sueltos, anteriores, ...(conHistorico ? { reemplazosDrive } : {}) };
};

// TAL-01 (10-dic-2026): guarda un PDF suelto con el mismo id que verá la revisión de la obra.
export const guardarPDFEnObraB2 = async (proyecto, nombre, pdf, { env = process.env, cliente = null } = {}) => {
    if (typeof nombre !== 'string' || !nombre.trim() || nombre.length > 200 || nombre === '.' || nombre === '..' || /[/\\]/.test(nombre)) {
        throw new ErrorB2('El nombre del PDF debe ser un nombre de archivo simple');
    }
    const cfg = configB2(env);
    if (!cfg.completa) {
        throw new ErrorB2(`El almacén de 2027 (B2) no está configurado (faltan ${cfg.faltan.join(', ')})`, { codigo: 'SIN_CONFIG' });
    }
    const c = cliente || crearClienteB2(cfg);
    await c.subir(`${carpetaB2(proyecto, cfg)}${nombre}`, pdf, { tipo: 'application/pdf' });

    let id = null;
    try {
        const { sueltos } = await listarObraB2(proyecto, { cfg, cliente: c });
        const objeto = sueltos.find((o) => o.relativo === nombre);
        if (objeto) id = idDeObjeto(proyecto.id, objeto);
    } catch {
        console.warn('⚠️ No se pudo leer la carpeta de B2 después de guardar el PDF');
    }
    return { id, nombre, relativo: nombre, almacen: 'b2' };
};

const esPDFPorNombre = (nombre) => /\.pdf$/i.test(String(nombre ?? ''));

/** Un PDF de B2 en las listas de la obra (archivos_manufactura / archivos_herreria). `clave` es su lugar en la carpeta. */
export const entradaB2 = (proyecto, o) => ({
    id: idDeObjeto(proyecto.id, o),
    nombre: o.nombre,
    link: null,
    linkDescarga: null,
    tamaño: o.tamaño,
    creado: o.modificado,
    almacen: 'b2',
    clave: o.relativo
});

/** Los sueltos de B2 con la regla de siempre: la misma forma que clasificarArchivosPDF de Drive. Pura. */
export const clasificarObjetosB2 = (proyecto, sueltos = []) => {
    const archivos = { herreria: [], manufactura: [], tickets: [], ignorados: [] };
    for (const o of sueltos) {
        if (!esPDFPorNombre(o.nombre)) { archivos.ignorados.push(o.nombre); continue; }
        const clase = clasificarNombrePDF(o.nombre);
        if (clase === 'herreria') archivos.herreria.push(entradaB2(proyecto, o));
        else if (clase === 'ticket') archivos.tickets.push({ id: idDeObjeto(proyecto.id, o), nombre: o.nombre, creado: o.modificado });
        else if (clase === 'ignorado') archivos.ignorados.push(o.nombre);
        else archivos.manufactura.push(entradaB2(proyecto, o));
    }
    return { tieneHerreria: archivos.herreria.length > 0, tieneManufactura: archivos.manufactura.length > 0, archivos };
};

/** Junta lo de Drive (primero) con lo de B2. Pura. */
export const juntarClasificaciones = (drive, b2) => ({
    tieneHerreria: Boolean(drive.tieneHerreria || b2.tieneHerreria),
    tieneManufactura: Boolean(drive.tieneManufactura || b2.tieneManufactura),
    archivos: Object.fromEntries(['herreria', 'manufactura', 'tickets', 'ignorados']
        .map((k) => [k, [...(drive.archivos?.[k] || []), ...(b2.archivos?.[k] || [])]]))
});

/** La carpeta de Drive (la que Operación le ligó) si sigue viva: { id, name } o null. Lanza si Drive falla. */
// 11-dic-2026 · Un 404 de la liga histórica permite buscar otra vez por nombre durante el corte.
export const carpetaDriveViva = async (carpetaId, { aceptar404 = false, signal } = {}) => {
    const drive = await authenticate();
    try {
        const { data } = await drive.files.get(
            { fileId: carpetaId, fields: 'id, name, trashed', supportsAllDrives: true },
            signal ? { signal } : undefined
        );
        return data && !data.trashed ? { id: data.id, name: data.name } : null;
    } catch (error) {
        if (aceptar404 && Number(error?.response?.status ?? error?.code) === 404) return null;
        throw error;
    }
};

/**
 * La revisión de una obra de 2027 con B2 (la llama googleDrive.service › sincronizarProyecto). Lee su carpeta de B2 (y la
 * de Drive, si Operación le ligó una), y guarda sus listas con la regla de siempre (guardarClasificacion). Si B2 o Drive
 * fallan, o faltan variables, sus listas NO se tocan (la obra se queda con lo que ya tenía en las TV y la terminal); solo
 * pasa al final de la fila de la revisión (drive_sync_at), para que una B2 mal configurada no deje sin revisar a las demás.
 * Primera vez (solo se avisa lo de las últimas 48 h, para no repetir avisos de lo que ya estaba):
 *   - toda la obra, si nunca se ha revisado o sus listas están vacías (p. ej. la bandera se apagó un tiempo y la revisión
 *     de Drive las vació);
 *   - solo lo de B2, si sus listas tienen lo de Drive pero nada de B2.
 */
export const sincronizarObraB2 = async (proyecto, {
    env = process.env, cliente = null, clasificarDrive = clasificarArchivosPDF, revisarCarpeta = carpetaDriveViva,
    guardar = guardarClasificacion, sePuedeListar = carpetaSePuedeListar
} = {}) => {
    // 2-ene-2027 · La revisión mixta tampoco debe reescribir una obra desde sus carpetas.
    if (driveNoEntra(env)) return { success: false, message: 'La revisión de carpetas está apagada.' };
    const alFinalDeLaFila = async (respuesta) => {
        try { await proyecto.update({ drive_sync_at: new Date() }); } catch { /* la siguiente vuelta lo intenta otra vez */ }
        return respuesta;
    };
    const cfg = configB2(env);
    if (!cfg.completa) {
        avisarUnaVez('sin-config', `⚠️ [Producción 2027 en B2] faltan variables (${cfg.faltan.join(', ')}): las obras de 2027 no se revisan hasta que estén.`);
        return alFinalDeLaFila({ success: false, message: `B2 sin configurar (faltan ${cfg.faltan.join(', ')})`, proyecto: proyecto.nombre });
    }
    let clasificacion;
    let reemplazosDrive;
    try {
        // 10-dic-2026 · El tablero ignora los planos históricos ya sustituidos.
        const obra = await listarObraB2(proyecto, { cfg, cliente: cliente || crearClienteB2(cfg), conHistorico: taller2027SinDrive(env) });
        const { sueltos } = obra;
        reemplazosDrive = obra.reemplazosDrive;
        clasificacion = clasificarObjetosB2(proyecto, sueltos);
    } catch (error) {
        console.warn(`⚠️ "${proyecto.nombre}": no se pudo leer su carpeta de B2 (${error.message}); se deja como estaba`);
        return alFinalDeLaFila({ success: false, message: `No se pudo leer B2 (${error.message})`, proyecto: proyecto.nombre });
    }
    let nombre = 'B2';
    // 10-dic-2026 · Se aplica la misma marca al listado fresco y a la copia guardada.
    const vigente = a => a.almacen !== 'b2' && !reemplazosDrive?.has(a.id);
    const yaRegistradoDeDrive = () => {
        const manufactura = (proyecto.archivos_manufactura || []).filter(vigente);
        const herreria = (proyecto.archivos_herreria || []).filter(vigente);
        const tickets = (proyecto.archivos_ticket || []).filter(a => !leerIdB2(a.id));
        return {
            tieneManufactura: manufactura.length > 0, tieneHerreria: herreria.length > 0,
            archivos: { manufactura, herreria, tickets }
        };
    };
    // 23-dic-2026 · COPIA_DRIVE: sin comprobar que la carpeta de Drive está viva, sus ligas se quedan. En `solo` ni se revisa.
    const copia = modoCopiaDrive(env);
    // 11-dic-2026 · Si la liga histórica falta, está en papelera o da 404, se busca en su año y mes antes de guardar.
    const buscarHistorico = taller2027SinDrive(env) && !esObraDe2027(proyecto);
    let carpetaId = proyecto.drive_folder_id || null;
    // 24-dic-2026 · Con COPIA_DRIVE: su carpeta de Drive no se pudo buscar o leer, y la ventana de la obra lo dice.
    let sinRevisar = false;
    if (copia === 'solo') {
        clasificacion = juntarClasificaciones(yaRegistradoDeDrive(), clasificacion);
    } else if (carpetaId || buscarHistorico) {
        try {
            let viva = carpetaId ? await revisarCarpeta(carpetaId, { aceptar404: buscarHistorico }) : null;
            let carpetaLeida = carpetaId;
            if (buscarHistorico && !viva) {
                const { anio, mes } = anioYMesDeLaObra(proyecto);
                const vacias = [];
                viva = await buscarCarpetaProyecto(proyecto.nombre, mes, { anio, vacias });
                carpetaLeida = viva?.id || null;
                if (copia && !viva && Object.values(yaRegistradoDeDrive().archivos).some((l) => l.length)) {
                    sinRevisar = !await sePudoBuscar(anio, vacias, sePuedeListar);
                }
            }
            if (viva) {
                let historico = await clasificarDrive(carpetaLeida);
                const previo = yaRegistradoDeDrive();
                if (copia && Object.values(historico.archivos).every((l) => !l.length) && Object.values(previo.archivos).some((l) => l.length)
                    && !await sePuedeListar(carpetaLeida)) {
                    historico = previo;
                    carpetaLeida = carpetaId;
                    sinRevisar = true;
                } else if (reemplazosDrive?.size) {
                    historico.archivos.manufactura = historico.archivos.manufactura.filter(vigente);
                    historico.archivos.herreria = historico.archivos.herreria.filter(vigente);
                    historico.tieneManufactura = historico.archivos.manufactura.length > 0;
                    historico.tieneHerreria = historico.archivos.herreria.length > 0;
                }
                clasificacion = juntarClasificaciones(historico, clasificacion);
                nombre = viva.name;
            } else if (copia) {
                clasificacion = juntarClasificaciones(yaRegistradoDeDrive(), clasificacion);
                carpetaLeida = carpetaId;
            }
            // 11-dic-2026 · La liga y sus archivos se actualizan juntos si la lectura pudo terminar.
            carpetaId = carpetaLeida;
        } catch (error) {
            if (!taller2027SinDrive(env)) {
                console.warn(`⚠️ "${proyecto.nombre}": no se pudo revisar su carpeta de Drive (${error.message}); se deja como estaba`);
                return alFinalDeLaFila({ success: false, message: `No se pudo revisar su carpeta de Drive (${error.message})`, proyecto: proyecto.nombre });
            }
            // 10-dic-2026 · Se actualiza B2 sin perder los planos históricos ya registrados.
            console.warn('⚠️ [Producción B2] No se pudo revisar la carpeta histórica de Drive.');
            clasificacion = juntarClasificaciones(yaRegistradoDeDrive(), clasificacion);
            sinRevisar = Boolean(copia);
        }
    }
    const guardadas = [...(proyecto.archivos_manufactura || []), ...(proyecto.archivos_herreria || [])];
    const sinB2Guardado = !guardadas.some((a) => a?.almacen === 'b2');
    const resultado = await guardar(proyecto, clasificacion, {
        carpeta: { id: carpetaId, name: nombre, mes: null },
        primeraVez: !proyecto.drive_sync_at || guardadas.length === 0,
        primeraVezDe: sinB2Guardado ? (a) => a?.almacen === 'b2' : null
    });
    return sinRevisar ? { ...resultado, sinRevisar } : resultado;
};

// 2-ene-2027 · Usar las ligas de la obra aunque ya no tenga carpeta. Los reemplazos conservan sus anteriores.
export const planosGuardados = (proyecto, sinLigas = false) => [proyecto.archivos_manufactura, proyecto.archivos_herreria, proyecto.archivos_ticket]
    .flatMap(lista => lista || [])
    .flatMap(a => [a, ...(a.anteriores || []).map(anterior => ({ ...anterior, anterior: true }))])
    .filter(a => a.almacen !== 'b2' && !leerIdB2(a.id) && !esExcluidoProduccion(a.nombre))
    .map(a => ({
        ...mapearArchivo({ id: a.id, name: a.nombre, mimeType: 'application/pdf', webViewLink: a.link, size: a.tamaño, createdTime: a.creado },
            a.anterior ? CARPETA_ANTERIORES : null, sinLigas),
        categoria: a.anterior ? 'anterior' : categorizar(a.nombre)
    }));

// 2-ene-2027 · Algunas obras nunca anotaron sus planos. Solo la ventana completa la lista, sin cambiar lo registrado.
export const planosDeVentana = async (proyecto, { ventana = false, env = process.env, listarDrive = listarArchivosProduccion } = {}) => {
    if (!driveNoEntra(env)) return { avisoDrive: null, ...await listarDrive(proyecto.drive_folder_id) };
    const sinLigas = avisosSinDrive(env) && modoCopiaDrive(env) === 'solo';
    const archivos = planosGuardados(proyecto, sinLigas);
    const base = { archivos, ocultos: 0, copiaDel: null, avisoDrive: null };
    if (!ventana || !sinLigas || !proyecto.drive_folder_id) return base;
    try {
        const copia = await listarDrive(proyecto.drive_folder_id);
        const vistos = new Set(archivos.map(a => a.id));
        for (const a of copia.archivos) {
            if (vistos.has(a.id)) continue;
            archivos.push(a);
            vistos.add(a.id);
        }
        return { ...base, ocultos: copia.ocultos, copiaDel: copia.copiaDel };
    } catch {
        return { ...base, avisoDrive: 'No se pudo leer la copia de los planos. Intenta de nuevo.' };
    }
};

const TIPO_POR_EXTENSION = [
    [/\.pdf$/i, 'pdf', 'application/pdf'],
    [/\.(jpe?g)$/i, 'imagen', 'image/jpeg'],
    [/\.png$/i, 'imagen', 'image/png']
];

/** Un archivo de B2 con la forma de la ventana de la obra (driveCarpetas.service › mapearArchivo). */
const archivoDeVentana = (proyecto, o, subcarpeta) => {
    const [, tipo = 'otro', mimeType = 'application/octet-stream'] = TIPO_POR_EXTENSION.find(([re]) => re.test(o.nombre)) || [];
    return {
        id: idDeObjeto(proyecto.id, o),
        nombre: o.nombre,
        tipo,
        mimeType,
        subcarpeta,
        link: null,
        linkPreview: null,
        thumbnail: null,
        tamaño: o.tamaño,
        creado: o.modificado,
        modificado: o.modificado,
        categoria: categorizar(o.nombre),
        almacen: 'b2'
    };
};

/**
 * La ventana de la obra (GET /api/produccion/:id/carpeta) y Carla (puerta /produccion/documentos) de una obra de 2027 con
 * B2: { archivos, ocultos[, aviso] } con la MISMA forma que la de Drive. Si Operación le ligó carpeta de Drive, lo de Drive
 * va primero (con su orden de siempre y `almacen: 'drive'`, para que «reemplaza a…» no lo ofrezca) y después lo de B2. Lo
 * de dinero y de cierre se oculta igual que en Drive. Si faltan variables o B2 falla: con carpeta de Drive se enseña lo de
 * Drive (con `aviso`), nada de lo que ya se veía desaparece; sin ella, lanza ErrorB2.
 */
export const listarCarpetaB2 = async (proyecto, {
    env = process.env, cliente = null, listarDrive = listarArchivosProduccion, esExcluido = esExcluidoProduccion, ventana = false
} = {}) => {
    // 2-ene-2027 · El listado de B2 se combina en memoria con la base, incluso sin liga de Drive.
    const soloGuardados = driveNoEntra(env);
    // 2-ene-2027 · El ZIP y las consultas de otros sistemas siguen usando solo lo anotado.
    const conCopia = ventana && soloGuardados && avisosSinDrive(env) && modoCopiaDrive(env) === 'solo';
    const cfg = configB2(env);
    let deB2 = null;
    let fallaB2 = null;
    try {
        if (!cfg.completa) throw new ErrorB2('El lugar de los PDF de 2027 (B2) no está configurado.', { codigo: 'SIN_CONFIG' });
        deB2 = await listarObraB2(proyecto, { cfg, cliente: cliente || crearClienteB2(cfg), conHistorico: taller2027SinDrive(env) });
    } catch (error) {
        if (!soloGuardados && !proyecto.drive_folder_id) throw error;
        fallaB2 = error;
        // 2-ene-2027 · Si se trabaja con la base, el aviso también debe reflejarlo.
        if (soloGuardados) console.warn('No se pudo leer B2. Se muestra lo guardado en la obra.');
        else console.warn(`⚠️ "${proyecto.nombre}": no se pudo leer su carpeta de B2 (${error.message}); se enseña solo lo de Drive`);
    }
    const { sueltos = [], anteriores = [] } = deB2 || {};
    let archivos = [];
    let ocultos = 0;
    let copiaDel = null;
    let avisoDrive = null;
    if (soloGuardados || proyecto.drive_folder_id) {
        try {
            // 2-ene-2027 · La fecha y el aviso acompañan a los planos anteriores aunque haya otros más recientes.
            const deDrive = await planosDeVentana(proyecto, { ventana, env, listarDrive });
            if (deDrive?.avisoDrive) avisoDrive = deDrive.avisoDrive;
            archivos = (deDrive?.archivos || []).map((a) => ({ ...a, almacen: 'drive' }));
            // 10-dic-2026 · Los originales históricos se siguen viendo en Anteriores.
            if (deB2?.reemplazosDrive) {
                archivos = archivos.map(a => deB2.reemplazosDrive.has(a.id)
                    ? { ...a, subcarpeta: CARPETA_ANTERIORES, categoria: 'anterior' }
                    : { ...a, reemplazable: !esObraDe2027(proyecto) && !a.subcarpeta });
            }
            ocultos = Number(deDrive?.ocultos) || 0;
            copiaDel = deDrive?.copiaDel;
        } catch (error) {
            // 10-dic-2026 · Si B2 respondió, el fallo histórico solo se avisa en el registro.
            if (!taller2027SinDrive(env)) throw error;
            console.warn('⚠️ [Producción B2] No se pudo listar la carpeta histórica de Drive.');
            if (fallaB2) throw fallaB2;
            // 23-dic-2026 · Con COPIA_DRIVE, una falla pasajera no se enseña como carpeta vacía; si hay algo de B2, se avisa.
            if (modoCopiaDrive(env) && codigoDeError(error) !== 404) {
                if (!sueltos.length && !anteriores.length) throw error;
                avisoDrive = 'No se pudieron leer los archivos anteriores de esta obra. Intenta en un momento.';
            }
        }
    }
    const porNombre = (a, b) => a.nombre.localeCompare(b.nombre, 'es');
    for (const [lista, subcarpeta] of [[[...sueltos].sort(porNombre), null], [[...anteriores].sort(porNombre), CARPETA_ANTERIORES]]) {
        for (const o of lista) {
            if (esExcluido(o.nombre)) { ocultos++; continue; }
            archivos.push(archivoDeVentana(proyecto, o, subcarpeta));
        }
    }
    // 2-ene-2027 · Una lectura incompleta de B2 tampoco oculta los archivos ya registrados.
    if (soloGuardados) {
        const visibles = new Set(archivos.map(a => a.id));
        for (const a of [proyecto.archivos_manufactura, proyecto.archivos_herreria, proyecto.archivos_ticket].flatMap(l => l || [])) {
            if (!leerIdB2(a.id) || visibles.has(a.id) || esExcluido(a.nombre)) continue;
            const archivo = archivoDeVentana(proyecto, { nombre: a.nombre, relativo: a.clave, tamaño: a.tamaño, modificado: a.creado }, null);
            archivos.push({ ...archivo, id: a.id });
            visibles.add(a.id);
        }
        // 2-ene-2027 · Si falla una parte se conserva la otra, con su fecha y un aviso visible.
        if (fallaB2 && conCopia) {
            avisoDrive = avisoDrive ? 'No se pudieron leer todos los planos. Intenta de nuevo.'
                : 'No se pudieron leer los planos nuevos. Intenta de nuevo.';
        } else if (fallaB2) return { archivos, ocultos, aviso: 'No se pudo leer B2. Se muestra lo guardado en la obra.' };
    }
    const aviso = fallaB2 && !conCopia ? 'No se pudo leer lo guardado de 2027 (B2): por ahora solo se ve lo de la carpeta de Drive.' : avisoDrive;
    // `avisoDrive` va aparte porque la ventana de la obra sí lo enseña.
    return { archivos, ocultos, ...(aviso ? { aviso } : {}), ...(avisoDrive ? { avisoDrive } : {}), ...(copiaDel ? { copiaDel } : {}) };
};

const buscarObra = async (id) => {
    const { ProduccionProyecto } = await import('../models/index.js');
    return ProduccionProyecto.findByPk(id);
};

/**
 * Abre un PDF de B2 por su id «b2_<obra>_<huella>» para servirlo desde el servidor (ventana de la obra, Carla y terminal).
 * Solo con la bandera encendida, solo de la carpeta de ESA obra (sueltos o ANTERIORES) y nunca uno de dinero o de cierre.
 * → { nombre, mimeType, stream } o null (no es de B2, no existe o no se puede enseñar).
 */
export const abrirArchivoB2 = async (archivoId, {
    env = process.env, cliente = null, buscarProyecto = buscarObra, esExcluido = esExcluidoProduccion
} = {}) => {
    if (!produccionB2Encendida(env)) return null;
    const id = leerIdB2(archivoId);
    if (!id) return null;
    const cfg = configB2(env);
    if (!cfg.completa) return null;
    const proyecto = await buscarProyecto(id.proyectoId);
    // 10-dic-2026 · Los planos nuevos de obras antiguas pasan por el mismo control de acceso.
    if (!vaAB2(proyecto, env) || Number(proyecto.id) !== id.proyectoId) return null;
    const c = cliente || crearClienteB2(cfg);
    const { sueltos, anteriores } = await listarObraB2(proyecto, { cfg, cliente: c });
    const objeto = [...sueltos, ...anteriores].find((o) => idDeObjeto(proyecto.id, o) === archivoId);
    if (!objeto || esExcluido(objeto.nombre)) return null;
    const leido = await c.leer(objeto.clave);
    return {
        nombre: objeto.nombre,
        mimeType: (esPDFPorNombre(objeto.nombre) ? 'application/pdf' : leido.tipo) || 'application/octet-stream',
        stream: leido.stream
    };
};

export default {
    produccionB2Encendida,
    configB2,
    esObraDe2027,
    vaAB2,
    sincronizarObraB2,
    guardarPDFEnObraB2,
    listarCarpetaB2,
    abrirArchivoB2
};
