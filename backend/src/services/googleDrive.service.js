import { google } from 'googleapis';
import { Readable } from 'stream';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { idDelAnio, avisarSinConfigurar, leerLlave, ANIO_BASE } from '../utils/aniosTaller.js';
// 10-dic-2026 · La revisión de documentos también incluye B2 en obras antiguas.
import { taller2027SinDrive, driveNoEntra } from '../config/taller2027.js';
// 23-dic-2026 · Con COPIA_DRIVE, una falla de Drive no borra las ligas guardadas. Vacía = como siempre.
import { modoCopiaDrive, codigoDeError } from './copiaDrive.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ID de la carpeta raíz PRODUCCION 2026 en Google Drive. Frente 03 (3-dic-2026): la de cada año sale de
// TALLER_PRODUCCION_POR_ANIO (utils/aniosTaller.js); 2026 es la de siempre.
export const PRODUCCION_FOLDER_ID = idDelAnio('produccion', ANIO_BASE);

/**
 * Año y mes de una obra por su llave (frente 03): «MES_fila» es de 2026 (la de siempre), «AAAA-MES_fila» del año que
 * dice. Para una llave que no se entiende, lo de antes: lo que va antes del primer «_» como mes, en 2026. Pura.
 */
export const anioYMesDeLaObra = (proyecto) => {
    const llave = leerLlave(proyecto?.spreadsheet_row_id);
    if (llave?.origen === 'indice') return { anio: llave.anio, mes: llave.mes };
    return { anio: ANIO_BASE, mes: proyecto?.spreadsheet_row_id?.split('_')[0] || null };
};

/**
 * Frente 03 · TALLER_CARPETA_ESTABLE (apagada por omisión = como hoy). Encendida, una obra que ya tiene su carpeta guardada
 * y viva se queda con ella aunque cambie su nombre (Operación renombra, no recrea), mientras la carpeta se siga pareciendo
 * a la obra («MES_fila» es el renglón y un renglón movido cambia de cliente: carpetaQueSeQueda); solo la cambia por otra
 * que se llame EXACTAMENTE como la obra. Y los tickets de salida van a la carpeta de su obra por su llave (ticketDrive.service).
 */
export const BANDERA_CARPETA_ESTABLE = 'TALLER_CARPETA_ESTABLE';
export const carpetaEstable = (env = process.env) =>
    ['1', 'true', 'si', 'sí', 'on', 'encendida'].includes(String(env[BANDERA_CARPETA_ESTABLE] ?? '').trim().toLowerCase());

// Solo para pruebas: un cliente de Drive de mentira (sin red ni llaves).
let driveDePrueba = null;
export const _ponerDriveParaPrueba = (cliente) => { driveDePrueba = cliente; };

// Token OAuth para ESCRITURA (subir tickets).
// Ver más abajo (authenticateEscritura) por qué la cuenta de servicio no sirve.
const OAUTH_TOKEN_PATH = path.join(__dirname, '../../google-oauth-token.json');

/**
 * Autenticar con Google Drive API usando Service Account
 */
export const authenticate = async () => {
    if (driveDePrueba) return driveDePrueba;
    try {
        let authConfig;

        // En producción, usar variable de entorno
        if (process.env.GOOGLE_CREDENTIALS_JSON) {
            const credentials = JSON.parse(process.env.GOOGLE_CREDENTIALS_JSON);
            authConfig = {
                credentials,
                scopes: [
                    'https://www.googleapis.com/auth/drive.readonly',
                    'https://www.googleapis.com/auth/drive.metadata.readonly',
                    'https://www.googleapis.com/auth/drive.file'
                ],
            };
        }
        // En desarrollo, usar archivo local
        else {
            authConfig = {
                keyFile: path.join(__dirname, '../../google-credentials.json'),
                scopes: [
                    'https://www.googleapis.com/auth/drive.readonly',
                    'https://www.googleapis.com/auth/drive.metadata.readonly',
                    'https://www.googleapis.com/auth/drive.file'
                ],
            };
        }

        const auth = new google.auth.GoogleAuth(authConfig);
        const client = await auth.getClient();
        const drive = google.drive({ version: 'v3', auth: client });

        return drive;
    } catch (error) {
        console.error('❌ Error al autenticar con Google Drive:', error);
        throw new Error('No se pudo autenticar con Google Drive API');
    }
};

/**
 * Leer las credenciales OAuth de usuario (client_id/secret/refresh_token).
 * Prioridad: variables de entorno (producción) > archivo local (desarrollo).
 * @returns {Object|null}
 */
const leerCredencialesOAuth = () => {
    let clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    let clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    let refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;

    if (!clientId || !clientSecret || !refreshToken) {
        try {
            if (fs.existsSync(OAUTH_TOKEN_PATH)) {
                const data = JSON.parse(fs.readFileSync(OAUTH_TOKEN_PATH, 'utf8'));
                clientId = clientId || data.client_id;
                clientSecret = clientSecret || data.client_secret;
                refreshToken = refreshToken || data.refresh_token;
            }
        } catch (error) {
            console.error('⚠️ No se pudo leer google-oauth-token.json:', error.message);
        }
    }

    if (!clientId || !clientSecret || !refreshToken) return null;
    return { clientId, clientSecret, refreshToken };
};

/** ¿Está puesto el permiso para subir (las 3 GOOGLE_OAUTH_*)? Solo dice sí o no; para /salud. */
export const driveEscrituraConfigurada = () => !!leerCredencialesOAuth();

/**
 * Autenticar para ESCRIBIR en Drive (subir tickets).
 *
 * IMPORTANTE: la carpeta PRODUCCION vive en "Mi unidad" de una cuenta Gmail
 * personal, y las cuentas de servicio NO tienen cuota de almacenamiento
 * ("Service Accounts do not have storage quota", 403 storageQuotaExceeded).
 * Por eso la cuenta de servicio sirve para LEER pero no puede crear archivos.
 * Para subir se usa OAuth de la cuenta dueña de la carpeta, de modo que el
 * archivo queda a nombre de esa cuenta y consume su cuota.
 *
 * @returns {Promise<Object>} - Cliente de Drive autenticado con OAuth de usuario
 */
export const authenticateEscritura = async () => {
    const creds = leerCredencialesOAuth();

    if (!creds) {
        throw new Error(
            'Drive no está autorizado para subir archivos. Ejecuta ' +
            '"node scripts/autorizar-drive.mjs" en el backend y configura ' +
            'GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET y ' +
            'GOOGLE_OAUTH_REFRESH_TOKEN.'
        );
    }

    const oauth2Client = new google.auth.OAuth2(creds.clientId, creds.clientSecret);
    oauth2Client.setCredentials({ refresh_token: creds.refreshToken });

    return google.drive({ version: 'v3', auth: oauth2Client });
};

/**
 * Listar subcarpetas dentro de una carpeta
 * @param {string} parentId - ID de la carpeta padre
 * @returns {Promise<Array>} - Lista de carpetas
 */
const listarSubcarpetas = async (parentId) => {
    try {
        const drive = await authenticate();

        const response = await drive.files.list({
            q: `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
            fields: 'files(id, name)',
            pageSize: 1000,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true
        });

        return response.data.files || [];
    } catch (error) {
        console.error('❌ Error al listar subcarpetas:', error);
        throw error;
    }
};

/**
 * Buscar carpeta de proyecto por nombre dentro de PRODUCCION.
 *
 * Si se provee `mesHint` (p.ej. "MARZO"), la búsqueda se restringe primero
 * a las carpetas de mes cuyo nombre empieza con ese prefijo ("MARZO 01-28").
 * Si no se encuentra match dentro del mes hinted, cae a búsqueda global
 * como salvaguarda. Esto evita que proyectos con nombres parecidos pero
 * en distintos meses (p.ej. CLIENTE Q) se crucen.
 *
 * @param {string} nombreProyecto - Nombre del proyecto a buscar
 * @param {string|null} mesHint - Mes del Sheet (opcional, e.g. "MARZO")
 * @param {{ anio?: number }} [opciones] - Año de la obra (frente 03): se busca SOLO en la PRODUCCION de ese año. Sin
 *   decirlo, 2026 (la de siempre). Un año sin configurar no busca en otro: null y un aviso. En `vacias` se anotan las
 *   carpetas del mes que llegaron sin nada (24-dic-2026, para sincronizarProyecto).
 * @returns {Promise<Object|null>} - Carpeta encontrada o null
 */
export const buscarCarpetaProyecto = async (nombreProyecto, mesHint = null, { anio = ANIO_BASE, vacias = [] } = {}) => {
    try {
        const raiz = idDelAnio('produccion', anio);
        if (!raiz) {
            avisarSinConfigurar('produccion', anio);
            return null;
        }
        const drive = await authenticate();

        // Primero obtener las carpetas de meses
        const carpetasMeses = await listarSubcarpetas(raiz);

        // Generar variantes del nombre para búsqueda más flexible
        const normalizarNombre = (nombre) =>
            nombre
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toUpperCase()
                .replace(/\s+/g, ' ') // Colapsar múltiples espacios en uno
                .trim();

        const nombreNormalizado = normalizarNombre(nombreProyecto);

        // Crear variantes sin sufijos tipo /MTO, /GTIA, etc.
        const variantes = [nombreNormalizado];
        // Quitar "/ MTO", "/MTO", "/ GTIA", "/GTIA", "/ MTO ESTRUCTURA", etc.
        const sinSufijo = nombreNormalizado
            .replace(/\s*\/\s*(MTO|GTIA)(\s+\w+)*\s*$/i, '')
            .trim();
        if (sinSufijo && sinSufijo !== nombreNormalizado) {
            variantes.push(sinSufijo);
        }

        console.log(`🔍 Buscando carpeta Drive para: "${nombreProyecto}"${mesHint ? ` [mes hint: ${mesHint}]` : ''}`);
        console.log(`   Variantes normalizadas: [${variantes.map(v => `"${v}"`).join(', ')}]`);
        console.log(`   Carpetas de meses encontradas: ${carpetasMeses.map(c => c.name).join(', ')}`);

        // Helper para recolectar candidatos de una lista de meses.
        // Devuelve todos los items: { carpeta, carpetaMes, subcarpetaName }.
        const recolectarCarpetas = async (mesesAUsar) => {
            const items = [];
            for (const carpetaMes of mesesAUsar) {
                const response = await drive.files.list({
                    q: `'${carpetaMes.id}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
                    fields: 'files(id, name)',
                    pageSize: 500,
                    supportsAllDrives: true,
                    includeItemsFromAllDrives: true
                });
                const carpetasProyectos = response.data.files || [];
                if (!carpetasProyectos.length) vacias.push(carpetaMes.id);

                // Carpetas directamente dentro del mes
                for (const carpeta of carpetasProyectos) {
                    items.push({ carpeta, carpetaMes, subcarpetaName: null });
                }

                // Subcarpetas especiales tipo MANTENIMIENTO, GARANTIA
                const subcarpetasEspeciales = carpetasProyectos.filter(c => {
                    const norm = normalizarNombre(c.name);
                    return norm.includes('MANTENIMIENTO') || norm.includes('MTO') ||
                           norm.includes('GARANTIA') || norm.includes('GTIA');
                });

                for (const subcarpeta of subcarpetasEspeciales) {
                    const subResponse = await drive.files.list({
                        q: `'${subcarpeta.id}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
                        fields: 'files(id, name)',
                        pageSize: 500,
                        supportsAllDrives: true,
                        includeItemsFromAllDrives: true
                    });
                    if (!subResponse.data.files?.length) vacias.push(subcarpeta.id);
                    for (const carpeta of (subResponse.data.files || [])) {
                        items.push({ carpeta, carpetaMes, subcarpetaName: subcarpeta.name });
                    }
                }
            }
            return items;
        };

        const ubicacionDe = (c) => c.subcarpetaName ? `${c.carpetaMes.name}/${c.subcarpetaName}` : c.carpetaMes.name;

        // Match exacto > substring, buscando sobre una lista de candidatos.
        const buscarEn = (items) => {
            // Pasada 1: match exacto
            for (const item of items) {
                const norm = normalizarNombre(item.carpeta.name);
                if (variantes.some(v => norm === v)) {
                    console.log(`✅ Carpeta encontrada (exacto): "${item.carpeta.name}" en ${ubicacionDe(item)}`);
                    return { id: item.carpeta.id, name: item.carpeta.name, mes: item.carpetaMes.name, tipo: 'exacto' };
                }
            }

            // Pasada 1b: el mismo nombre con otros signos. Un ajuste pequeño en el índice ("CLIENTE R - TUBO" →
            // "CLIENTE R / TUBO", "CLIENTE S |PERSONA" → "| PERSONA") dejaba al proyecto sin carpeta y fuera de
            // los tableros mientras la carpeta se renombraba (21-oct).
            const sinSignos = (x) => x.replace(/[^A-Z0-9Ñ]+/g, ' ').trim();
            const exactasSinSignos = items.filter(item => variantes.some(v => sinSignos(normalizarNombre(item.carpeta.name)) === sinSignos(v)));
            if (exactasSinSignos.length === 1) {
                const item = exactasSinSignos[0];
                console.log(`✅ Carpeta encontrada (mismo nombre, otros signos): "${item.carpeta.name}" en ${ubicacionDe(item)}`);
                return { id: item.carpeta.id, name: item.carpeta.name, mes: item.carpetaMes.name, tipo: 'signos' };
            }

            // Pasada 2: mejor substring
            let mejor = null;
            for (const item of items) {
                const norm = normalizarNombre(item.carpeta.name);
                for (const variante of variantes) {
                    let score = 0;
                    if (norm.includes(variante)) {
                        score = 500 - (norm.length - variante.length);
                    } else if (variante.includes(norm) && norm.length >= 6) {
                        score = 100 + norm.length;
                    }
                    if (score > 0 && (!mejor || score > mejor.score)) {
                        mejor = { ...item, variante, score };
                    }
                }
            }

            if (mejor) {
                console.log(`✅ Carpeta encontrada (substring, score=${mejor.score}): "${mejor.carpeta.name}" en ${ubicacionDe(mejor)} (variante: "${mejor.variante}")`);
                return { id: mejor.carpeta.id, name: mejor.carpeta.name, mes: mejor.carpetaMes.name, tipo: 'substring' };
            }
            return null;
        };

        // ESTRATEGIA:
        //   1) Si hay mesHint: buscar EXCLUSIVAMENTE en ese mes (y sus subcarpetas
        //      MTO/GTIA). Si no hay match, retornar null — el proyecto simplemente
        //      no tiene carpeta todavía. NO se hace fallback a otros meses para
        //      evitar que clientes del mismo nombre de meses anteriores contaminen
        //      el match (p.ej. CLIENTE Q de ABRIL cayendo en FEBRERO).
        //   2) Si no hay mesHint (caso raro), buscar globalmente como antes.
        if (mesHint) {
            const mesHintNorm = normalizarNombre(mesHint);
            const mesesDelHint = carpetasMeses.filter(m =>
                normalizarNombre(m.name).startsWith(mesHintNorm)
            );

            if (mesesDelHint.length === 0) {
                console.log(`⚠️ No existe carpeta de mes en Drive que empiece con "${mesHint}" para "${nombreProyecto}"`);
                return null;
            }

            console.log(`   🎯 Búsqueda restringida al mes del Sheet: ${mesesDelHint.map(m => m.name).join(', ')}`);
            const itemsMes = await recolectarCarpetas(mesesDelHint);
            const resultado = buscarEn(itemsMes);
            if (resultado) return resultado;

            console.log(`⚠️ No se encontró carpeta en mes "${mesHint}" para: "${nombreProyecto}"`);
            return null;
        }

        // Sin mesHint (legacy): buscar globalmente.
        const todasLasCarpetas = await recolectarCarpetas(carpetasMeses);
        const resultado = buscarEn(todasLasCarpetas);
        if (resultado) return resultado;

        console.log(`⚠️ No se encontró carpeta en Drive para: "${nombreProyecto}"`);
        return null;
    } catch (error) {
        console.error('❌ Error al buscar carpeta de proyecto:', error);
        throw error;
    }
};

/**
 * El reporte diario que se sube a la carpeta del proyecto no es producción:
 * no es un plano que alguien tenga que fabricar. Se ignora igual que el ticket,
 * para que no cuente como manufactura ni se le avise al grupo de PRODUCCIÓN.
 */
const ES_REPORTE_DIARIO = /REPORTE[ _-]?DIARIO/;

/**
 * Lo que la tablet de los supervisores (Carla, Operaciones) guarda en la carpeta
 * de PRODUCCIÓN desde el 23-oct: «CHECK DE INSTALACION/SERVICIO/GARANTIA - X.pdf»
 * y «AVANCE DIA N - X.pdf». Tampoco es producción: el jefe pidió (28-oct) que no
 * se avise al grupo como «Se subió producción de MANUFACTURA».
 */
const ES_DE_LA_TABLET = /^(CHECK DE |AVANCE( DIA \d+)? - )/;

/** ¿El nombre (ya normalizado) es de un archivo que no es producción? */
export const esArchivoNoProduccion = (nombreNormalizado) =>
    ES_REPORTE_DIARIO.test(nombreNormalizado) || ES_DE_LA_TABLET.test(nombreNormalizado);

/**
 * 28-oct · El reporte de calidad de salida («CALIDAD - <ID 3G o proyecto> - <AAAA-MM-DD>.pdf», lo sube el servidor al
 * avalar) tampoco es producción ni ticket: no cuenta como manufactura o herrería ni se avisa como archivo nuevo. Se mira
 * antes que HERRERIA porque el nombre del proyecto puede traer esa palabra. Solo ese formato exacto.
 */
export const ES_REPORTE_CALIDAD = /^CALIDAD - .+ - \d{4}-\d{2}-\d{2}\.PDF$/;

/**
 * Cómo cuenta un PDF de la carpeta según su nombre: 'herreria' | 'ticket' | 'ignorado' | 'manufactura'. Pura (la usa
 * clasificarArchivosPDF; misma regla de siempre más el reporte de calidad).
 */
export const clasificarNombrePDF = (nombre = '') => {
    const nombreNormalizado = String(nombre)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
    if (ES_REPORTE_CALIDAD.test(nombreNormalizado.trim())) return 'ignorado';
    if (nombreNormalizado.includes('HERRERIA')) return 'herreria';
    if (nombreNormalizado.startsWith('TICKET')) return 'ticket';
    if (esArchivoNoProduccion(nombreNormalizado)) return 'ignorado';
    return 'manufactura';
};

/**
 * Clasificar archivos PDF de una carpeta según la lógica de negocio
 * - HERRERIA*.pdf → Herrería
 * - Ticket*.pdf → Ticket de salida (no es producción, pero se avisa al grupo)
 * - REPORTE_DIARIO*.pdf → Ignorar
 * - Cualquier otro .pdf → Manufactura
 * @param {string} carpetaId - ID de la carpeta del proyecto
 * @returns {Promise<Object>} - Archivos clasificados
 */
export const clasificarArchivosPDF = async (carpetaId) => {
    try {
        const drive = await authenticate();

        // Listar TODOS los archivos no-carpeta. El filtrado por "es PDF" se
        // hace después en JS para cubrir mimeTypes raros y shortcuts.
        const response = await drive.files.list({
            q: `'${carpetaId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`,
            fields: 'files(id, name, mimeType, webViewLink, webContentLink, size, createdTime, shortcutDetails)',
            pageSize: 500,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true
        });

        const archivos = response.data.files || [];

        // Aceptamos como PDF relevante:
        //  - mimeType application/pdf (caso normal)
        //  - shortcut cuyo target es application/pdf
        //  - cualquier archivo cuyo nombre termine en .pdf (cubre octet-stream
        //    y otros casos de uploads desde escáner / móvil)
        const esPDFRelevante = (f) => {
            if (f.mimeType === 'application/pdf') return true;
            if (f.mimeType === 'application/vnd.google-apps.shortcut' &&
                f.shortcutDetails?.targetMimeType === 'application/pdf') return true;
            if (f.name?.toLowerCase().endsWith('.pdf')) return true;
            return false;
        };

        const resultado = {
            herreria: [],
            manufactura: [],
            tickets: [],
            ignorados: []
        };

        for (const archivo of archivos) {
            if (!esPDFRelevante(archivo)) {
                resultado.ignorados.push(`${archivo.name} [${archivo.mimeType}]`);
                continue;
            }

            // Por el nombre (sin acentos y en mayúsculas): clasificarNombrePDF
            const clase = clasificarNombrePDF(archivo.name);

            if (clase === 'herreria') {
                resultado.herreria.push({
                    id: archivo.id,
                    nombre: archivo.name,
                    link: archivo.webViewLink,
                    linkDescarga: archivo.webContentLink,
                    tamaño: archivo.size,
                    creado: archivo.createdTime
                });

            } else if (clase === 'ticket') {
                // El ticket no es producción —no entra a las TV de manufactura ni
                // herrería—, pero sí se avisa al grupo cuando aparece uno nuevo:
                // puede llegar por el endpoint o subido a mano si aquel falló.
                resultado.tickets.push({
                    id: archivo.id,
                    nombre: archivo.name,
                    creado: archivo.createdTime
                });

            } else if (clase === 'ignorado') {
                // REPORTE_DIARIO, lo de la tablet de los supervisores y el reporte de calidad (28-oct)
                resultado.ignorados.push(archivo.name);

            } else {
                resultado.manufactura.push({
                    id: archivo.id,
                    nombre: archivo.name,
                    link: archivo.webViewLink,
                    linkDescarga: archivo.webContentLink,
                    tamaño: archivo.size,
                    creado: archivo.createdTime
                });

            }
        }

        return {
            tieneHerreria: resultado.herreria.length > 0,
            tieneManufactura: resultado.manufactura.length > 0,
            archivos: resultado
        };
    } catch (error) {
        console.error('❌ Error al clasificar archivos PDF:', error);
        throw error;
    }
};

/**
 * Obtener link de visualización/descarga de un archivo
 * @param {string} archivoId - ID del archivo en Drive
 * @returns {Promise<Object>} - Links de visualización y descarga
 */
export const obtenerLinksArchivo = async (archivoId) => {
    try {
        const drive = await authenticate();

        const response = await drive.files.get({
            fileId: archivoId,
            fields: 'id, name, webViewLink, webContentLink, mimeType'
        });

        return {
            id: response.data.id,
            nombre: response.data.name,
            linkVisualizacion: response.data.webViewLink,
            linkDescarga: response.data.webContentLink,
            // Link para embed en iframe (requiere que el archivo sea público o compartido)
            linkEmbed: `https://drive.google.com/file/d/${archivoId}/preview`
        };
    } catch (error) {
        console.error('❌ Error al obtener links de archivo:', error);
        throw error;
    }
};

/**
 * 23-dic-2026 · ¿La carpeta está viva y esta cuenta la puede listar? Cuando la cuenta pierde el permiso, Drive no da error:
 * da una lista vacía. Si no se pudo comprobar, false. Siempre en Drive, nunca en la copia.
 */
export const carpetaSePuedeListar = async (carpetaId) => {
    try {
        const drive = await authenticate();
        const { data } = await drive.files.get({ fileId: carpetaId, fields: 'trashed,capabilities(canListChildren)', supportsAllDrives: true });
        return Boolean(data) && !data.trashed && data.capabilities?.canListChildren === true;
    } catch {
        return false;
    }
};

/**
 * 24-dic-2026 · No encontrar una carpeta solo quiere decir que no está si de verdad se pudo buscar: sin permiso, Drive no da
 * error, da listas vacías. `vacias`: las que anotó buscarCarpetaProyecto.
 */
export const sePudoBuscar = async (anio, vacias, sePuedeListar = carpetaSePuedeListar) => {
    for (const id of [idDelAnio('produccion', anio), ...vacias]) if (!id || !await sePuedeListar(id)) return false;
    return true;
};

const tienePlanos = (proyecto) => [proyecto.archivos_manufactura, proyecto.archivos_herreria, proyecto.archivos_ticket].some((l) => l?.length);

const noSeReviso = (proyecto, motivo) => ({ success: false, message: `No se pudo revisar su carpeta (${motivo})`, proyecto: proyecto.nombre });

/** ¿Se revisó? No haber encontrado su carpeta también es una respuesta. */
export const seReviso = (resultado) => resultado.success || resultado.message === 'Carpeta no encontrada';

/**
 * 24-dic-2026 · Con COPIA_DRIVE, la obra que no se pudo revisar pasa al final de la fila de la revisión programada, para que
 * las demás tengan su turno; sus ligas no se tocan. A la que tiene carpeta y nunca se ha revisado no se le pone fecha
 * (quedaría como «ya revisada» y después se avisaría de todos sus planos como nuevos): de ésa se anota aquí cuándo se
 * intentó (id → ms) y la revisión la forma con eso.
 */
export const intentosSinRevisar = new Map();
const pasarAlFinal = async (proyecto) => {
    if (proyecto.drive_folder_id && !proyecto.drive_sync_at) {
        intentosSinRevisar.set(proyecto.id, Date.now());
        return;
    }
    try { await proyecto.update({ drive_sync_at: new Date() }); } catch { /* la siguiente vuelta lo intenta otra vez */ }
};

/**
 * Lee la carpeta de la obra, compara con lo guardado y guarda lo nuevo (lo de siempre de sincronizarProyecto, aparte para
 * que lo usen también las obras de Operación, frente 03).
 */
const guardarArchivosDeLaCarpeta = async (proyecto, carpeta) => {
    // Clasificar archivos PDF
    const clasificacion = await clasificarArchivosPDF(carpeta.id);
    // 23-dic-2026 · Con COPIA_DRIVE, una lista vacía solo reemplaza lo guardado si la carpeta de verdad se puede leer.
    if (modoCopiaDrive() && tienePlanos(proyecto) && Object.values(clasificacion.archivos).every((l) => !l.length)
        && !await carpetaSePuedeListar(carpeta.id)) return noSeReviso(proyecto, 'la lista llegó vacía');
    return guardarClasificacion(proyecto, clasificacion, { carpeta });
};

/**
 * Guarda en la obra lo que se clasificó y dice qué es nuevo (lo de siempre de guardarArchivosDeLaCarpeta, aparte para que
 * lo use también la producción de 2027 en B2, n.º 38: services/produccionB2.service.js).
 *   carpeta: { id, name, mes } (id = la carpeta de Drive que se guarda en drive_folder_id; en B2, la que ya tenía o null)
 *   primeraVez: si se da, manda; si no, la regla de siempre (sin revisión anterior o sin carpeta guardada).
 *   primeraVezDe: (archivo) => true para los planos que cuentan como primera vez aunque la obra no lo sea (solo lo usa B2:
 *     sus listas no tienen nada de B2 todavía). Sin ella, la regla de siempre.
 */
export const guardarClasificacion = async (proyecto, clasificacion, { carpeta, primeraVez = null, primeraVezDe = null } = {}) => {
    // Qué apareció desde la última pasada. Normalmente es lo que no estaba
    // en la lista guardada.
    //
    // El caso especial es la PRIMERA vez que se mira un proyecto —recién dado
    // de alta, o su carpeta apareció apenas—: ahí no hay lista contra qué
    // comparar y "nuevo" sería la carpeta entera, que puede traer meses de
    // archivos. Pero tampoco puede callarse todo: cuando se da de alta un
    // proyecto, el diseñador acaba de subir sus planos minutos antes, y ese es
    // justamente el aviso que el grupo necesita. Así que en la primera pasada
    // se avisa solo lo subido hace poco y el resto solo se anota.
    // 2-ene-2027 · Una clasificación de carpeta no puede sustituir los archivos registrados en el Taller.
    if (driveNoEntra()) return noSeReviso(proyecto, 'la revisión de Drive está apagada');
    const esPrimerSync = primeraVez ?? (!proyecto.drive_sync_at || !proyecto.drive_folder_id);
    // Los tickets llevan su propia lista, más nueva que las otras dos: null
    // significa que este proyecto todavía no la tiene registrada.
    const esPrimerRegistroDeTickets = proyecto.archivos_ticket == null;

    const VENTANA_PRIMER_AVISO_MS = 48 * 60 * 60 * 1000;
    const esReciente = (a) => a.creado &&
        (Date.now() - new Date(a.creado).getTime()) < VENTANA_PRIMER_AVISO_MS;
    const idsPrevios = (lista) => new Set((lista || []).map(a => a.id));
    const nuevosDe = (archivos, previos, primeraVez, primeraDe = null) => archivos
        .filter(a => (primeraVez || primeraDe?.(a)) ? esReciente(a) : !idsPrevios(previos).has(a.id))
        .map(a => a.nombre);

    const nuevos = {
        manufactura: nuevosDe(clasificacion.archivos.manufactura, proyecto.archivos_manufactura, esPrimerSync, primeraVezDe),
        herreria: nuevosDe(clasificacion.archivos.herreria, proyecto.archivos_herreria, esPrimerSync, primeraVezDe),
        tickets: nuevosDe(clasificacion.archivos.tickets, proyecto.archivos_ticket, esPrimerRegistroDeTickets)
    };

    // Preparar datos para actualizar
    const datosActualizacion = {
        drive_folder_id: carpeta.id,
        tiene_manufactura: clasificacion.tieneManufactura,
        tiene_herreria: clasificacion.tieneHerreria,
        archivos_manufactura: clasificacion.archivos.manufactura,
        archivos_herreria: clasificacion.archivos.herreria,
        archivos_ticket: clasificacion.archivos.tickets,
        drive_sync_at: new Date()
    };

    // Actualizar el proyecto
    await proyecto.update(datosActualizacion);



    return {
        success: true,
        carpeta: carpeta.name,
        mes: carpeta.mes,
        tieneManufactura: clasificacion.tieneManufactura,
        tieneHerreria: clasificacion.tieneHerreria,
        totalArchivosManufactura: clasificacion.archivos.manufactura.length,
        totalArchivosHerreria: clasificacion.archivos.herreria.length,
        nuevos
    };
};

/**
 * Frente 03 · La obra de un pedido de Operación: su carpeta es la que Operación creó (drive_folder_id). Si todavía no
 * llega, o la mandaron a la papelera, la obra se queda sin planos (sale de las TV) pero conserva el id: no se busca por
 * nombre. Si Drive falla, no se toca nada (no hay de dónde volver a sacar la carpeta).
 */
const sincronizarObraDeOperacion = async (proyecto) => {
    const sinCarpeta = async () => {
        await proyecto.update({
            tiene_manufactura: false,
            tiene_herreria: false,
            archivos_manufactura: [],
            archivos_herreria: [],
            drive_sync_at: new Date()
        });
        return { success: false, message: 'Carpeta no encontrada', proyecto: proyecto.nombre };
    };
    if (!proyecto.drive_folder_id) return sinCarpeta();
    let data;
    try {
        const drive = await authenticate();
        ({ data } = await drive.files.get({ fileId: proyecto.drive_folder_id, fields: 'id, name, trashed', supportsAllDrives: true }));
    } catch (e) {
        console.warn(`⚠️ "${proyecto.nombre}": no se pudo revisar su carpeta de Operación (${e.message}); se deja como estaba`);
        return { success: false, message: `No se pudo revisar su carpeta (${e.message})`, proyecto: proyecto.nombre };
    }
    if (!data || data.trashed) return modoCopiaDrive() ? noSeReviso(proyecto, 'está en la papelera') : sinCarpeta();
    return guardarArchivosDeLaCarpeta(proyecto, { id: data.id, name: data.name, mes: null });
};

/** Las palabras de 4 letras o más de un nombre, sin acentos (la misma regla que «seParece» en sincronizarProyecto). */
const palabrasDelNombre = (x) => new Set(String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .split(/[^A-Z0-9Ñ]+/).filter(w => w.length >= 4));

/**
 * Frente 03 · ¿La carpeta guardada sigue siendo de la obra? Pura.
 * La llave «MES_fila» es el número de renglón del ÍNDICE: si alguien mete o borra un renglón, la sincronización le pone a
 * la obra el nombre del cliente que ahora ocupa ese renglón, y su carpeta guardada es la del cliente anterior. Por eso la
 * llave sola no basta: la guardada se queda solo si comparte con el nombre de la obra alguna palabra (4 letras o más) y,
 * si la búsqueda encontró otra carpeta parecida, alguna de esas palabras NO está en la encontrada (una palabra de producto
 * como TOLDO, que también trae la encontrada, no cuenta). Sin carpeta encontrada es la misma regla que «seParece».
 */
export const guardadaSigueSiendoDeLaObra = (nombreObra, nombreGuardada, encontrada = null) => {
    const deLaObra = palabrasDelNombre(nombreObra);
    const comunes = [...palabrasDelNombre(nombreGuardada)].filter(w => deLaObra.has(w));
    if (!encontrada) return comunes.length > 0;
    const deLaEncontrada = palabrasDelNombre(encontrada.name);
    return comunes.some(w => !deLaEncontrada.has(w));
};

/**
 * Frente 03 · TALLER_CARPETA_ESTABLE. Con qué carpeta se queda una obra que ya tenía una guardada (`drive_folder_id`):
 *  - la que encontró la búsqueda por nombre si es la misma, o si se llama EXACTAMENTE como la obra (corrige un mal match
 *    viejo por parecido);
 *  - si no (no encontró nada o solo una parecida), la guardada mientras siga viva Y siga pareciéndose a la obra más que
 *    la encontrada (guardadaSigueSiendoDeLaObra): un cambio de nombre que conserva al cliente ya no saca la obra de las TV,
 *    y un renglón que se movió no le deja a la obra la carpeta de otro cliente;
 *  - si la guardada ya no existe, está en la papelera o ya no se parece, lo que haya encontrado la búsqueda (o nada, como hoy);
 *  - si Drive falla al revisar la guardada, no se toca nada en esta vuelta ({ noTocar }).
 * Las obras de Operación («OPE_») no pasan por aquí: su carpeta es la que Operación les liga (sincronizarObraDeOperacion).
 */
export const carpetaQueSeQueda = async (proyecto, encontrada, mesHint = null) => {
    if (encontrada && (encontrada.id === proyecto.drive_folder_id || encontrada.tipo !== 'substring')) return { carpeta: encontrada };
    let data;
    try {
        const drive = await authenticate();
        ({ data } = await drive.files.get({ fileId: proyecto.drive_folder_id, fields: 'id, name, trashed', supportsAllDrives: true }));
    } catch (e) {
        console.warn(`⚠️ "${proyecto.nombre}": no se pudo revisar su carpeta guardada (${e.message}); se deja como estaba`);
        return { noTocar: true, mensaje: `No se pudo revisar su carpeta (${e.message})` };
    }
    if (data && !data.trashed && guardadaSigueSiendoDeLaObra(proyecto.nombre, data.name, encontrada)) {
        if (data.name !== proyecto.nombre) console.log(`📌 "${proyecto.nombre}": se queda con su carpeta "${data.name}" (TALLER_CARPETA_ESTABLE)`);
        return { carpeta: { id: data.id, name: data.name, mes: mesHint } };
    }
    if (data && !data.trashed) console.log(`↪️ "${proyecto.nombre}": su carpeta guardada "${data.name}" ya no se parece a la obra (¿renglón movido?); no se conserva`);
    return { carpeta: encontrada || null };
};

/**
 * Sincronizar información de Drive para un proyecto específico
 * @param {Object} proyecto - Instancia del modelo ProduccionProyecto
 * @returns {Promise<Object>} - Resultado de la sincronización
 */
export const sincronizarProyecto = async (proyecto) => {
    // 2-ene-2027 · Ni una revisión manual puede cambiar la liga, las listas o la fecha de la obra.
    if (driveNoEntra()) return noSeReviso(proyecto, 'la revisión de Drive está apagada');
    const antes = proyecto.drive_sync_at;
    const resultado = await revisarProyecto(proyecto);
    if (seReviso(resultado)) intentosSinRevisar.delete(proyecto.id);
    else if (modoCopiaDrive() && proyecto.drive_sync_at === antes) await pasarAlFinal(proyecto);
    return resultado;
};

const revisarProyecto = async (proyecto) => {
    try {


        // Regla: un proyecto pasa directo a Preparado (sin producción) si es
        // (MTO o GTIA) y NO es EXTENSIVO. También los MTO PREMIUM. En ese caso
        // no se busca carpeta en Drive.
        const tipoProyecto = proyecto.tipo_proyecto?.toUpperCase();
        const esMTOoGTIA = tipoProyecto === 'MTO' || tipoProyecto === 'GTIA';
        const pasaDirecto = (esMTOoGTIA && !proyecto.es_extensivo) || proyecto.es_premium;

        if (pasaDirecto) {
            await proyecto.update({
                tiene_manufactura: false,
                tiene_herreria: false,
                drive_sync_at: new Date()
            });

            return {
                success: true,
                message: proyecto.es_premium
                    ? 'Proyecto MTO PREMIUM - no requiere carpeta en Drive'
                    : `Proyecto ${tipoProyecto} (no EXTENSIVO) - no requiere carpeta en Drive`,
                proyecto: proyecto.nombre,
                tieneManufactura: false,
                tieneHerreria: false
            };
        }

        // N.º 38 (junta del 5-dic) · TALLER_PRODUCCION_B2: desde 2027 no hay carpetas en Drive; la producción de las obras
        // de 2027 vive en B2 (services/produccionB2.service.js). Apagada (vacía), no se llama nada de B2: como siempre.
        // 10-dic-2026 · La revisión debe encontrar los PDF nuevos también en obras históricas.
        if (String(process.env.TALLER_PRODUCCION_B2 ?? '').trim() || taller2027SinDrive()) {
            const b2 = await import('./produccionB2.service.js');
            if (b2.vaAB2(proyecto)) return await b2.sincronizarObraB2(proyecto);
        }

        // 23-dic-2026 · COPIA_DRIVE=solo: Drive ya no manda; las ligas se quedan como están.
        if (modoCopiaDrive() === 'solo') return noSeReviso(proyecto, 'ya no se consulta Drive');

        // Buscar la carpeta del proyecto (A, B, C y todos los MTO).
        // Usamos el mes del spreadsheet_row_id como hint para restringir la
        // búsqueda al mes correspondiente del Drive y evitar ambigüedad cuando
        // hay clientes con el mismo nombre en distintos meses del año.
        // Frente 03 · Una obra que llegó de un pedido de Operación (llave «OPE_<pedido>», TALLER_OBRAS_DESDE_OPERACION)
        // trae su carpeta de PRODUCCIÓN por id: nunca se busca por nombre ni se le quita. Las demás, como siempre.
        if (leerLlave(proyecto.spreadsheet_row_id)?.origen === 'operacion') {
            return await sincronizarObraDeOperacion(proyecto);
        }

        // Frente 03: el año sale de la llave («MES_fila» = 2026, como siempre; «AAAA-MES_fila» = ese año).
        const { anio: anioObra, mes: mesHint } = anioYMesDeLaObra(proyecto);
        const vacias = [];
        let carpeta = await buscarCarpetaProyecto(proyecto.nombre, mesHint, { anio: anioObra, vacias });

        // Frente 03 · TALLER_CARPETA_ESTABLE: la carpeta guardada manda mientras siga viva (ver carpetaQueSeQueda).
        if (carpetaEstable() && proyecto.drive_folder_id) {
            const r = await carpetaQueSeQueda(proyecto, carpeta, mesHint);
            if (r.noTocar) return { success: false, message: r.mensaje, proyecto: proyecto.nombre };
            carpeta = r.carpeta;
        }
        // Si ya tenía su carpeta y sigue viva, se queda con ella aunque el nombre ya no cuadre: el renglón es el
        // mismo (spreadsheet_row_id) y solo cambió cómo se escribe. Antes se borraban sus archivos y salía de las
        // TV de Herrería/Manufactura hasta que alguien igualara el nombre de la carpeta (21-oct).
        else if (!carpeta && proyecto.drive_folder_id) {
            try {
                const drive = await authenticate();
                const { data } = await drive.files.get({ fileId: proyecto.drive_folder_id, fields: 'id, name, trashed', supportsAllDrives: true });
                // Solo si se parece (comparte alguna palabra): una carpeta que no tiene nada que ver era un mal match viejo.
                const palabras = (x) => new Set(String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().split(/[^A-Z0-9Ñ]+/).filter(w => w.length >= 4));
                const delProyecto = palabras(proyecto.nombre);
                const seParece = [...palabras(data?.name || '')].some(w => delProyecto.has(w));
                if (data && !data.trashed && seParece) {
                    console.log(`📌 "${proyecto.nombre}": su carpeta ya no se llama igual ("${data.name}"), se conserva`);
                    carpeta = { id: data.id, name: data.name, mes: mesHint };
                }
            } catch (e) {
                console.warn(`⚠️ "${proyecto.nombre}": no se pudo revisar su carpeta anterior (${e.message})`);
                // 23-dic-2026 · Con COPIA_DRIVE, sin comprobarla no se le quita su carpeta. Un 404 sí es respuesta: se borró.
                if (modoCopiaDrive() && codigoDeError(e) !== 404) return noSeReviso(proyecto, e.message);
            }
        }

        if (!carpeta) {
            // 24-dic-2026 · Con COPIA_DRIVE, no encontrarla (o que esté borrada) solo le quita su liga y sus planos si de verdad
            // se pudo buscar.
            if (modoCopiaDrive() && (proyecto.drive_folder_id || tienePlanos(proyecto)) && !await sePudoBuscar(anioObra, vacias)) {
                return noSeReviso(proyecto, 'no se pudo buscar en PRODUCCION');
            }
            // Limpiar cualquier carpeta y banderas que hayan quedado de un
            // sync anterior que hubiera matcheado mal. Así el proyecto sale
            // de las TV de manufactura/herrería hasta que exista su carpeta.
            await proyecto.update({
                drive_folder_id: null,
                tiene_manufactura: false,
                tiene_herreria: false,
                archivos_manufactura: [],
                archivos_herreria: [],
                archivos_ticket: [],
                drive_sync_at: new Date()
            });
            return {
                success: false,
                message: 'Carpeta no encontrada',
                proyecto: proyecto.nombre
            };
        }

        return await guardarArchivosDeLaCarpeta(proyecto, carpeta);
    } catch (error) {
        console.error(`❌ Error al sincronizar proyecto "${proyecto.nombre}":`, error);
        return {
            success: false,
            message: error.message,
            proyecto: proyecto.nombre
        };
    }
};

/**
 * Subir un archivo PDF a una carpeta de Drive
 * @param {string} carpetaId - ID de la carpeta destino
 * @param {Buffer} pdfBuffer - Buffer del PDF
 * @param {string} fileName - Nombre del archivo
 * @returns {Promise<Object>} - Datos del archivo creado en Drive
 */
export const uploadTicket = async (carpetaId, pdfBuffer, fileName) => {
    try {
        // Escritura vía OAuth de usuario: la cuenta de servicio no tiene cuota
        const drive = await authenticateEscritura();

        // Si el ticket ya existe en la carpeta, se reemplaza su contenido en
        // vez de dejar "Ticket-X.pdf", "Ticket-X.pdf (1)", etc.
        const nombreEscapado = fileName.replace(/'/g, "\\'");
        const existentes = await drive.files.list({
            q: `'${carpetaId}' in parents and name = '${nombreEscapado}' and trashed = false`,
            fields: 'files(id, name)',
            pageSize: 1,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true
        });
        const existente = existentes.data.files?.[0];

        const media = {
            mimeType: 'application/pdf',
            body: Readable.from(pdfBuffer)
        };

        let response;
        if (existente) {
            response = await drive.files.update({
                fileId: existente.id,
                media,
                fields: 'id, name, webViewLink',
                supportsAllDrives: true
            });
            console.log(`✅ Ticket "${fileName}" actualizado en Drive (carpeta ${carpetaId})`);
        } else {
            response = await drive.files.create({
                requestBody: {
                    name: fileName,
                    mimeType: 'application/pdf',
                    parents: [carpetaId]
                },
                media,
                fields: 'id, name, webViewLink',
                // Soporte para Shared Drives y carpetas compartidas
                supportsAllDrives: true
            });
            console.log(`✅ Ticket "${fileName}" subido a Drive (carpeta ${carpetaId})`);
        }

        return response.data;
    } catch (error) {
        console.error('❌ Error al subir ticket a Drive:', error.message);

        // invalid_grant = el refresh token caducó o fue revocado.
        // Hay que volver a correr scripts/autorizar-drive.mjs.
        if (error.message?.includes('invalid_grant')) {
            const err = new Error(
                'El permiso de Google Drive caducó. Vuelve a autorizar con ' +
                '"node scripts/autorizar-drive.mjs" y actualiza GOOGLE_OAUTH_REFRESH_TOKEN.'
            );
            err.code = 'DRIVE_OAUTH_EXPIRADO';
            throw err;
        }

        throw error;
    }
};

export default {
    authenticate,
    authenticateEscritura,
    buscarCarpetaProyecto,
    clasificarArchivosPDF,
    obtenerLinksArchivo,
    sincronizarProyecto,
    uploadTicket,
    PRODUCCION_FOLDER_ID
};
