/**
 * «Descargar producciones» (23-dic-2026): los PDF de manufactura y herrería de varias obras en un ZIP, para revisarlos
 * fuera de Planta sin entrar a Drive. Bandera TALLER_DESCARGAR_PRODUCCION, apagada por omisión.
 *
 * La ventana de la obra sigue siendo solo para ver; esto es aparte y solo para administración. Solo LEE: no sincroniza, no
 * liga carpetas, no cambia la obra ni avisa a nadie. Usa los mismos lectores que la ventana (Drive o B2), con sus filtros:
 * nunca sale el pedido, nada con importes ni los formatos de cierre. Tampoco van los tickets, los reportes ni ANTERIORES.
 *
 * El tablero esconde las obras cerradas; aquí sí salen (la lista sale de la base, no del tablero).
 *
 *   Producciones 3G/
 *     2026-10-06 NOMBRE DE LA OBRA/Membrana Tensilada.pdf
 *     INDICE.csv         un renglón por PDF, y uno por cada obra que no trajo ninguno
 *     FALTARON.txt       solo si algo no se pudo leer o no cupo
 */
import { setTimeout as esperar } from 'node:timers/promises';
import { driveDelZip, listarArchivosProduccion, obtenerArchivoProduccion } from './driveProduccion.service.js';
import { clasificarNombrePDF } from './googleDrive.service.js';
// 2-ene-2027 · El ZIP y la ventana deben ofrecer los mismos planos.
import { driveNoEntra, avisosSinDrive } from '../config/taller2027.js';
import { abrirArchivoB2, leerIdB2, planosGuardados, listarCarpetaB2, produccionB2Encendida, vaAB2, CARPETA_ANTERIORES } from './produccionB2.service.js';
import { nombreLibre } from './subirProduccion.service.js';
import { esperaDeCopia } from './copiaDrive.service.js';

const SI = new Set(['1', 'true', 'si', 'sí', 'on']);
export const BANDERA_DESCARGAR_PRODUCCION = 'TALLER_DESCARGAR_PRODUCCION';
export const descargarProduccionEncendida = (env = process.env) =>
    SI.has(String(env[BANDERA_DESCARGAR_PRODUCCION] ?? '').trim().toLowerCase());

export const ROLES_DESCARGAN = ['administrador'];
export const AREAS = { manufactura: 'Manufactura', herreria: 'Herrería' };
/** Obras por ZIP. La pantalla parte una selección más grande en varios ZIP. */
export const MAX_OBRAS = 50;

const MB = 1024 * 1024;
// `lugar`: lo que un archivo espera su lugar en la copia (la ruta corta el ZIP a los 5 min sin mandar nada).
const TOPES = { archivo: 60 * MB, zip: 500 * MB, ms: 90 * 1000, espera: 60 * 1000, lugar: 4 * 60 * 1000, enParalelo: 3 };
const PASO_MS = 500; // cada cuánto revisa, mientras espera, si quien lo pidió ya se fue
const RAIZ = 'Producciones 3G';

export class ErrorDescarga extends Error {
    constructor(status, message) { super(message); this.name = 'ErrorDescarga'; this.status = status; }
}

// ---------- Lo que se pide ----------

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const esFecha = (t) => FECHA.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) && new Date(`${t}T00:00:00Z`).toISOString().startsWith(t);

export const validarRango = ({ desde, hasta } = {}) => {
    if (![desde, hasta].every((t) => typeof t === 'string' && esFecha(t))) throw new ErrorDescarga(400, 'Elige las dos fechas.');
    if (desde > hasta) throw new ErrorDescarga(400, 'La primera fecha debe ser anterior a la segunda.');
    return { desde, hasta };
};

const entero = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
/** { ids, areas, parte, partes } o ErrorDescarga 400. */
export const validarPedido = ({ ids, areas, parte = 1, partes = 1 } = {}) => {
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => entero(id, 0x7fffffff))) throw new ErrorDescarga(400, 'Elige al menos una obra.');
    const unicos = [...new Set(ids)];
    if (unicos.length > MAX_OBRAS) throw new ErrorDescarga(400, `Hasta ${MAX_OBRAS} obras por ZIP.`);
    if (!Array.isArray(areas) || !areas.length || !areas.every((a) => typeof a === 'string' && Object.hasOwn(AREAS, a))) {
        throw new ErrorDescarga(400, 'Elige manufactura, herrería o las dos.');
    }
    if (!entero(parte, 999) || !entero(partes, 999) || parte > partes) throw new ErrorDescarga(400, 'No se entiende qué parte se pide.');
    return { ids: unicos, areas: [...new Set(areas)], parte, partes };
};

// ---------- Las obras ----------

const enMexico = (f) => new Date(f).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
/** La fecha con que se busca una obra: cuándo entró a producción; si no la tiene, su fecha máxima; si no, cuándo se dio de alta. */
export const fechaDeObra = (p) => {
    const propia = [p.fecha_entrada, p.fecha_limite].map((f) => String(f ?? '').slice(0, 10)).find(esFecha);
    if (propia) return propia;
    const alta = p.createdAt ?? p.created_at;
    return alta && !Number.isNaN(new Date(alta).getTime()) ? enMexico(alta) : null;
};

const esCancelada = (p) => /^CANCELADO/i.test(String(p.tipo_proyecto ?? ''));
export const sePuedeDescargar = (p) => Boolean(p) && p.activo !== false && !esCancelada(p);

/** Obras del rango, la más nueva primero, con lo que la pantalla enseña. */
export const obrasDelRango = (proyectos, { desde, hasta }, obraIds = new Map(), env = process.env) => proyectos
    .filter(sePuedeDescargar)
    .map((p) => ({
        id: p.id,
        nombre: p.nombre,
        cliente: p.cliente || null,
        descripcion: String(p.descripcion ?? '').slice(0, 300) || null,
        obra_id: obraIds.get(p.id) || null,
        fecha: fechaDeObra(p),
        etapa: p.etapa_actual,
        // 2-ene-2027 · También se pueden descargar planos registrados sin carpeta.
        conCarpeta: Boolean(p.drive_folder_id) || vaAB2(p, env) || (driveNoEntra(env) && planosGuardados(p).length > 0),
        // Los nombres de sus planos en la última lectura de la carpeta: para buscar por ellos («malla»). El ZIP lee la carpeta.
        archivos: [p.archivos_manufactura, p.archivos_herreria].flatMap((l) => (Array.isArray(l) ? l : [])).map((a) => a?.nombre).filter(Boolean)
    }))
    .filter((o) => o.fecha && o.fecha >= desde && o.fecha <= hasta)
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || a.nombre.localeCompare(b.nombre, 'es'));

// ---------- Leer Drive y B2 ----------

const conTiempo = (promesa, ms) => {
    let reloj;
    const tarde = new Promise((_, no) => { reloj = setTimeout(() => no(new Error(`sin respuesta en ${Math.round(ms / 1000)} s`)), ms); });
    return Promise.race([promesa, tarde]).finally(() => clearTimeout(reloj));
};

// 24-dic-2026 · `drive` es el mismo para todo el ZIP (driveDelZip): si Drive no contesta, se le espera una vez y no por plano, y
// al minuto se le vuelve a preguntar.
/** La carpeta de la obra como la ve la ventana del tablero; null si no tiene ninguna ligada. */
const listarCarpeta = async (proyecto, drive) => {
    if (vaAB2(proyecto)) return listarCarpetaB2(proyecto, { listarDrive: (id) => listarArchivosProduccion(id, { drive }) });
    // 2-ene-2027 · Drive solo recibe las peticiones de los archivos elegidos para el ZIP.
    if (driveNoEntra()) return { archivos: planosGuardados(proyecto) };
    return proyecto.drive_folder_id ? listarArchivosProduccion(proyecto.drive_folder_id, { drive }) : null;
};

/** Revisa otra vez que el archivo cuelgue de PRODUCCION (o de la obra, en B2) y que no sea de los que se ocultan. */
const abrirArchivo = (id, drive) => (leerIdB2(id) && produccionB2Encendida() ? abrirArchivoB2(id) : obtenerArchivoProduccion(id, { drive }));

/** { datos, copiaDel }: el archivo completo y, si salió de la copia de Drive, de qué día es. */
const leerCompleto = async (id, abrir, topes, drive) => {
    const archivo = await conTiempo(Promise.resolve(abrir(id, drive)), topes.ms);
    if (!archivo) throw new Error('no disponible');
    const reloj = setTimeout(() => archivo.stream.destroy(new Error('tardó demasiado')), topes.ms);
    try {
        const partes = [];
        let bytes = 0;
        for await (const trozo of archivo.stream) {
            bytes += trozo.length;
            if (bytes > topes.archivo) throw new Error('pesa demasiado');
            partes.push(trozo);
        }
        return { datos: Buffer.concat(partes), copiaDel: archivo.copiaDel };
    } finally {
        clearTimeout(reloj);
    }
};

/**
 * Dos intentos. 24-dic-2026 · Si la copia de Drive pidió esperar o está en pausa (COPIA_DRIVE), se espera eso y se vuelve a
 * intentar, hasta `topes.espera` por archivo. Si `enParalelo` archivos se quedan así sin respuesta, los demás ya no esperan:
 * con la copia caída el ZIP termina y dice qué faltó. Si la copia no tiene lugar («ocupado»), tampoco es una falla: el archivo
 * se vuelve a formar, hasta `topes.lugar`.
 */
const crearDosVeces = (topes, cancelado) => {
    let sinRespuesta = 0;
    return async (hacer) => {
        const inicio = Date.now();
        let queda = topes.espera;
        let fallas = 0;
        for (;;) {
            try {
                return await hacer();
            } catch (error) {
                const sinLugar = error.motivo === 'ocupado';
                const falta = sinRespuesta < topes.enParalelo ? Math.max(esperaDeCopia(), sinLugar ? PASO_MS : 0) : 0;
                const resta = sinLugar ? inicio + topes.lugar - Date.now() : queda;
                if (falta && resta <= 0) sinRespuesta++;
                if (falta ? resta <= 0 : ++fallas > 1) throw error;
                for (let ms = Math.min(falta, resta); ms > 0; ms -= PASO_MS) {
                    if (cancelado()) throw error;
                    await esperar(Math.min(ms, PASO_MS));
                }
                if (!sinLugar) queda -= falta;
            }
        }
    };
};

/** Corre `hacer` sobre la lista con varias a la vez y entrega { x, valor } o { x, error } EN ORDEN. Nunca lanza. */
export async function* enOrden(lista, hacer, enParalelo) {
    const fila = [];
    let i = 0;
    const llenar = () => {
        while (i < lista.length && fila.length < enParalelo) {
            const x = lista[i++];
            fila.push(Promise.resolve().then(() => hacer(x)).then((valor) => ({ x, valor }), (error) => ({ x, error })));
        }
    };
    for (llenar(); fila.length; llenar()) yield await fila.shift();
}

// ---------- Lo que va en el ZIP ----------

/** Un nombre que se puede guardar en Windows y en Mac, sin carpetas adentro. «Herrería.:.pdf» → «Herrería.pdf» */
export const nombreSeguro = (texto, siVacio = 'Sin nombre') => String(texto ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- se quitan a propósito los caracteres de control del nombre
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s.]+(?=\.pdf$)/i, '')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 120)
    .trim() || siVacio;

const pdfSeguro = (nombre) => `${nombreSeguro(String(nombre ?? '').replace(/\.pdf$/i, ''), 'Producción')}.pdf`;

const anteriores = (a) => a.categoria === 'anterior' || String(a.subcarpeta ?? '').trim().toUpperCase() === CARPETA_ANTERIORES;
const esPDF = (a) => a.mimeType === 'application/pdf' || /\.pdf$/i.test(a.nombre || '');

/** Los PDF de producción vigentes de una carpeta, con su área según la regla de siempre. */
export const pdfDeProduccion = (archivos = [], areas = Object.keys(AREAS)) => archivos
    .filter((a) => esPDF(a) && !anteriores(a))
    .map((a) => ({ ...a, area: clasificarNombrePDF(a.nombre) }))
    .filter((a) => areas.includes(a.area));

// Un texto que empieza con = + - @ lo ejecutaría Excel como fórmula
const celda = (v) => {
    const t = String(v ?? '');
    return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
};
/** CSV con BOM para que Excel abra bien los acentos. */
export const armarCsv = (filas) => Buffer.from(`\ufeff${filas.map((f) => f.map(celda).join(',')).join('\r\n')}\r\n`, 'utf8');

/** 24-dic-2026 · Lo que salió de la copia de Drive lo dice en «Nota»: el taller podría cortar con un plano viejo. */
const notaDeCopia = (dia) => (dia
    ? `Copia del ${new Date(`${dia}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'UTC' })}: puede no ser la última versión`
    : '');

const ENCABEZADO = ['Fecha', 'Obra', 'ID 3G', 'Etapa', 'Área', 'Archivo', 'Carpeta', 'Subido', 'KB', 'Nota'];

/**
 * Las entradas del ZIP, una por una (para escribirZip). Un PDF o una carpeta que falla no detiene lo demás: queda en
 * INDICE.csv y en FALTARON.txt. `cuenta` se va llenando para el registro. `cancelado()` = quien lo pidió ya se fue.
 */
export async function* entradasDelZip({
    proyectos, areas, obraIds = new Map(), parte = 1, partes = 1, cuenta = {}, cancelado = () => false,
    listar = listarCarpeta, abrir = abrirArchivo, topes: ajustes = {}
}) {
    const topes = { ...TOPES, ...ajustes };
    const filas = [ENCABEZADO];
    const faltaron = [];
    const carpetas = [];
    let bytes = 0;
    Object.assign(cuenta, { obras: 0, pdf: 0, bytes: 0, faltaron: 0 });

    const dosVeces = crearDosVeces(topes, cancelado);
    const drive = driveDelZip();
    const leerCarpeta = async (p) => {
        const carpeta = await dosVeces(() => conTiempo(Promise.resolve(listar(p, drive)), topes.ms));
        drive?.anunciar(pdfDeProduccion(carpeta?.archivos, areas).filter((a) => !leerIdB2(a.id)).map((a) => a.id));
        return carpeta;
    };
    for await (const { x: p, valor: carpeta, error } of enOrden(proyectos, leerCarpeta, topes.enParalelo)) {
        if (cancelado()) return;
        const fecha = fechaDeObra(p) || 'Sin fecha';
        const deObra = [fecha, p.nombre, obraIds.get(p.id) || '', p.etapa_actual];
        const falta = (nota, a = null) => {
            faltaron.push(`${p.nombre}${a ? ` · ${a.nombre}` : ''}: ${nota}`);
            filas.push([...deObra, a ? AREAS[a.area] : '', a?.nombre, '', '', '', nota]);
        };
        // 2-ene-2027 · Al avisar de lecturas fallidas no se registran datos de la obra.
        const soloAnotados = avisosSinDrive() && driveNoEntra();
        if (error) {
            if (!soloAnotados) console.error(`❌ Descargar producciones: no se pudo leer la carpeta de la obra ${p.id}:`, error.message);
            falta('No se pudo leer su carpeta');
            continue;
        }
        if (!carpeta) { falta('No tiene carpeta ligada en Planta'); continue; }
        // 2-ene-2027 · El ZIP conoce lo registrado en Planta. Una lectura fallida no es una lista vacía.
        if (carpeta.aviso) falta(soloAnotados ? 'No se pudieron leer todos los planos' : carpeta.aviso);

        const pdfs = pdfDeProduccion(carpeta.archivos, areas);
        if (!pdfs.length) {
            if (soloAnotados && carpeta.aviso) continue;
            const nota = soloAnotados ? 'No hay planos anotados en Planta' : 'Sin PDF de producción en su carpeta';
            filas.push([...deObra, '', '', '', '', '', [nota, notaDeCopia(carpeta.copiaDel)].filter(Boolean).join('. ')]);
            continue;
        }
        cuenta.obras++;

        let nombreCarpeta = nombreSeguro(`${fecha} ${p.nombre}`);
        // Dos obras con el mismo nombre y fecha no se mezclan
        if (carpetas.includes(nombreCarpeta.toLowerCase())) nombreCarpeta += ` (${p.id})`;
        carpetas.push(nombreCarpeta.toLowerCase());
        const usados = [];

        const leer = (a) => {
            if (Number(a.tamaño) > topes.archivo) throw new Error('pesa demasiado');
            return dosVeces(() => leerCompleto(a.id, abrir, topes, drive));
        };
        for await (const { x: a, valor: leido, error: falla } of enOrden(pdfs, leer, topes.enParalelo)) {
            if (cancelado()) return;
            if (falla) {
                if (!soloAnotados) console.error(`❌ Descargar producciones: no se pudo leer un PDF de la obra ${p.id}:`, falla.message);
                falta('No se pudo leer el PDF', a);
                continue;
            }
            const { datos } = leido;
            if (bytes + datos.length > topes.zip) { falta('No cupo en este ZIP: descárgalo en otro con menos obras', a); continue; }
            bytes += datos.length;
            const nombre = nombreLibre(pdfSeguro(a.nombre), usados);
            usados.push(nombre);
            const subido = new Date(a.modificado || a.creado || NaN);
            const conFecha = !Number.isNaN(subido.getTime());
            // Lo de B2 no sale de la copia, aunque la lista de Drive de su obra sí
            const nota = notaDeCopia(leido.copiaDel || (leerIdB2(a.id) ? null : carpeta.copiaDel));
            filas.push([...deObra, AREAS[a.area], nombre, nombreCarpeta, conFecha ? enMexico(subido) : '', Math.ceil(datos.length / 1024), nota]);
            cuenta.pdf++;
            cuenta.bytes = bytes;
            yield { nombre: `${RAIZ}/${nombreCarpeta}/${nombre}`, datos, fecha: conFecha ? subido : undefined };
        }
    }
    cuenta.faltaron = faltaron.length;
    // Con varias partes, cada una lleva su índice con otro nombre: así se pueden juntar en la misma carpeta
    const sufijo = partes > 1 ? ` (parte ${parte} de ${partes})` : '';
    if (faltaron.length) {
        yield { nombre: `${RAIZ}/FALTARON${sufijo}.txt`, datos: Buffer.from(`\ufeffEsto no va en el ZIP:\r\n\r\n${faltaron.map((t) => `- ${t}`).join('\r\n')}\r\n`, 'utf8') };
    }
    yield { nombre: `${RAIZ}/INDICE${sufijo}.csv`, datos: armarCsv(filas) };
}
