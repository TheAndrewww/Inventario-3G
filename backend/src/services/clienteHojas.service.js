// 2-ene-2027 · El Índice y el calendario leen siempre de la misma fuente.
import { google } from 'googleapis';
import { fileURLToPath } from 'node:url';
import { hojasPropias } from '../config/taller2027.js';

// 2-ene-2027 · Salud y las lecturas revisan la misma configuración sin mostrar valores.
export const faltanParaHojas = (env = process.env) => {
    const faltan = [];
    try {
        const url = new URL(env.OPERACION_URL);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) faltan.push('OPERACION_URL');
    } catch {
        faltan.push('OPERACION_URL');
    }
    if (!env.LLAVE_HACIA_OPERACION?.trim() || /[\r\n]/.test(env.LLAVE_HACIA_OPERACION)) faltan.push('LLAVE_HACIA_OPERACION');
    return faltan;
};

// 2-ene-2027 · Los lectores registran los errores completos. Nunca devolver cabeceras ni credenciales.
export class ErrorHojas extends Error {
    constructor(mensaje, code = 503, status = 'UNAVAILABLE') {
        super(mensaje);
        this.code = code;
        this.status = code;
        this.response = { status: code, data: { error: { code, message: mensaje, status } }, config: {} };
    }
}

// 2-ene-2027 · La última falla de cada libro, para que salud la enseñe sin hacer otra petición. Se olvida al volver a leerlo bien.
const fallas = new Map();
const lecturaDe = (opciones) => /\/(?:v4\/spreadsheets|comentarios)\/[^/?:]+/.exec(String(opciones?.url ?? ''))?.[0] ?? '';
const anotarFalla = (opciones, codigo) => {
    const lectura = lecturaDe(opciones);
    fallas.delete(lectura);
    fallas.set(lectura, { codigo, cuando: new Date(), comentarios: lectura.startsWith('/comentarios') });
};
export const ultimaFallaDeHojas = () => [...fallas.values()].at(-1) ?? null;
/** Solo para pruebas. */
export const _olvidarFallas = () => fallas.clear();

// 2-ene-2027 · Usar la puerta existente también para comentarios. Una escritura nunca se repite.
const puertaDeHojas = (env) => {
    const faltan = faltanParaHojas(env);
    if (faltan.length) throw new ErrorHojas(`Hojas de Operación sin configurar. Revisa ${faltan.join(', ')}.`);
    const rootUrl = `${env.OPERACION_URL.trim().replace(/\/+$/, '')}/api/sistemas/v1/hojas/`;
    const raiz = new URL(rootUrl);
    const llave = env.LLAVE_HACIA_OPERACION.trim();
    const auth = new google.auth.OAuth2();
    auth.setCredentials({ access_token: llave });

    // 2-ene-2027 · googleapis 166 resuelve /v4 contra el dominio y puede quitar el prefijo de la puerta.
    auth.transporter.interceptors.request.add({
        resolved: async opciones => {
            const url = opciones.url;
            if (url.origin !== raiz.origin) throw new ErrorHojas('Destino de hojas incorrecto.');
            if (url.pathname.startsWith('/v4/')) url.pathname = raiz.pathname + url.pathname.slice(1);
            if (!url.pathname.startsWith(raiz.pathname)) throw new ErrorHojas('Ruta de hojas incorrecta.');
            return opciones;
        }
    });
    // 2-ene-2027 · Conservar el código y la forma de Sheets aun si la puerta responde con texto o sin cuerpo.
    auth.transporter.interceptors.response.add({
        resolved: async respuesta => {
            if (!respuesta.data || typeof respuesta.data !== 'object' || Array.isArray(respuesta.data)) {
                anotarFalla(respuesta.config, 502);
                throw new ErrorHojas('La respuesta de las hojas de Operación no es válida.', 502);
            }
            fallas.delete(lecturaDe(respuesta.config));
            return respuesta;
        },
        rejected: error => {
            const detalle = error.response?.data?.error;
            const codigo = error.response?.status || 503;
            anotarFalla(error.config, codigo);
            const limpiar = texto => String(texto).replaceAll(llave, '[omitido]');
            throw new ErrorHojas(limpiar(detalle?.message || `No se pudieron leer las hojas de Operación (${codigo}).`),
                codigo, limpiar(detalle?.status || 'UNAVAILABLE'));
        }
    });
    return {
        auth, rootUrl, headers: { 'X-3G-Origen': 'planta' },
        retryConfig: { retry: 2, httpMethodsToRetry: ['GET'], retryDelay: 500 },
        // 2-ene-2027 · Cada intento tiene su propio límite y no se siguen redirecciones a otro servicio.
        fetchImplementation: (url, opciones) => fetch(url, { ...opciones, redirect: 'manual', signal: AbortSignal.timeout(10000) })
    };
};

// 2-ene-2027 · La puerta devuelve las notas directamente, sin exportar el libro de Drive.
export const leerComentariosPropios = async (libro) => {
    const { auth, rootUrl, ...opciones } = puertaDeHojas(process.env);
    const { data } = await auth.request({ ...opciones, method: 'GET', url: `${rootUrl}comentarios/${encodeURIComponent(libro)}` });
    return data.comentarios;
};

// 2-ene-2027 · Sin el cambio se usa la misma cuenta de servicio y el mismo permiso de lectura.
export const clienteHojas = async (env = process.env) => {
    if (hojasPropias(env)) return google.sheets({ version: 'v4', ...puertaDeHojas(env) });
    try {
        const scopes = ['https://www.googleapis.com/auth/spreadsheets.readonly'];
        const config = env.GOOGLE_CREDENTIALS_JSON
            ? { credentials: JSON.parse(env.GOOGLE_CREDENTIALS_JSON), scopes }
            : { keyFile: fileURLToPath(new URL('../../google-credentials.json', import.meta.url)), scopes };
        const auth = new google.auth.GoogleAuth(config);
        const client = /** @type {import('google-auth-library').JWT} */ (await auth.getClient());
        return google.sheets({ version: 'v4', auth: client });
    } catch (error) {
        console.error('Error al autenticar con Google Sheets:', error);
        throw new Error('No se pudo autenticar con Google Sheets API');
    }
};
