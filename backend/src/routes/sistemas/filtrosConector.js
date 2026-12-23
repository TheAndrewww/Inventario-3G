// 23-dic-2026 · El Conector conserva los nombres completos sin cambiar el filtro de las otras puertas.
import { fechaValida } from '../../utils/aniosTaller.js';

// 23-dic-2026 · Distinguir los RFC de empresa y persona y las CURP de un código de artículo con fecha imposible.
const IDENTIFICADOR = /(?<![\p{L}\d&])(?:[A-ZÑ&]{3,4}(\d{6})[A-Z\d]{3}|[A-ZÑ]{4}(\d{6})[HMX][A-ZÑ]{5}[A-Z\d]\d)(?![\p{L}\d])/giu;
function fechaDeId(fecha) {
    return fechaValida('20' + fecha.slice(0, 2) + '-' + fecha.slice(2, 4) + '-' + fecha.slice(4));
}

// 23-dic-2026 · Una cuenta corta solo se reconoce por las cinco palabras que la preceden.
const BANCO = /^(?:cuenta|cta|clabe|tarjeta|banco|bbva|scotiabank|banorte|santander|hsbc|banamex)$/i;
function taparNumero(serie, posicion, original) {
    const cifras = serie.replace(/\D/g, '');
    if (cifras.length < 8 || cifras.length > 18) return serie;
    if (cifras.length >= 16 || original.slice(0, posicion).match(/\p{L}+/gu)?.slice(-5).some((p) => BANCO.test(p))) {
        return '•••• ' + cifras.slice(-4);
    }
    // 23-dic-2026 · Tapar solo el NSS o el teléfono, sin llevarse el título ni la extensión.
    return /^(?:\d{11}|(?:521?)?\d{10})$/.test(cifras) ? '•••' : serie;
}

// 23-dic-2026 · Reconocer los sellos de cámara antes de buscar números, incluso junto a la palabra «cuenta».
const SERIE = /\d{8}_\d{4}(?:\d{2})?(?!\d)|\+?\(?\d(?:[ \t().-]*\d){7,}/g;
function selloDeFoto(serie) {
    const partes = /^(\d{4})(\d{2})(\d{2})[-_](?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?$/.exec(serie);
    return partes && fechaValida(partes.slice(1).join('-'));
}

// 23-dic-2026 · Solo el valor después de un separador es reservado. Una palabra suelta puede ser parte del nombre.
export function texto(valor) {
    if (valor == null) return null;
    return String(valor)
        .replace(/(?:https?:\/\/|www\.|\/(?:firma|rese[ñn]a)\/)[^\s;,]+/gi, '•••')
        .replace(/((?<!\p{L})(?:contrase[ñn]a|password|token|clave\s+de\s+acceso)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s;,]+)/giu, '$1•••')
        .replace(IDENTIFICADOR, (id, rfc, curp) => fechaDeId(rfc || curp) ? '•••' : id)
        .replace(SERIE, (serie, posicion, original) => selloDeFoto(serie) ? serie : taparNumero(serie, posicion, original)) || null;
}

// 23-dic-2026 · Comparar palabras completas aunque el archivo lleve acentos, guiones o un número pegado.
const palabras = (v) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
    .match(/[A-Z]+|\d+/g)?.join(' ') || '';
const RESERVADO = /\b(?:FACTURAS?|CFDI|COMPLEMENTOS?|COMPROBANTES?|TRANSFERENCIAS?|ESTADOS? DE CUENTA|IDENTIFICACION|CREDENCIAL|LICENCIA|PASAPORTE|CURP|RFC|CSF|CONSTANCIAS?|SITUACION FISCAL|ACTAS?|PODER NOTARIAL|NOMINAS?|CONTRATOS?|CLABE|CUENTA BANCARIA|SUELDOS?|NSS|CONTRASENAS?|WHATSAPP CHAT)\b/;
const CREDENCIAL = /\b(?:(?:INE|IFE)(?:FRENTE|REVERSO|ATRAS|VUELTA)?|(?:FRENTE|REVERSO|ATRAS|VUELTA)(?:INE|IFE))\b/;
const CHAT = /\b(?:SCREENSHOT|CAPTURA|CHAT).*WHATSAPP\b/;
const PAGO = /\b(?:PAGOS?|ANTICIPOS?|ABONOS?|RECIBOS?|DEPOSITOS?|SPEI|VOUCHER|CHEQUES?)\b/;

// 23-dic-2026 · Los pagos solo cuentan en el archivo y su carpeta inmediata. Las otras reservas cubren toda la ruta.
export function reservado(archivo) {
    if (PAGO.test(palabras(archivo.nombre))) return true;
    for (const ruta of [archivo.subcarpeta, archivo.ruta]) {
        const carpeta = String(ruta ?? '').trim().split(/[\\/]/).filter(Boolean).at(-1);
        if (PAGO.test(palabras(carpeta))) return true;
    }
    return [archivo.nombre, archivo.subcarpeta, archivo.ruta].some((parte) => {
        if (!parte) return false;
        const nombre = palabras(parte);
        return RESERVADO.test(nombre) || CREDENCIAL.test(nombre) || CHAT.test(nombre)
            || [...String(parte).matchAll(IDENTIFICADOR)].some(([, rfc, curp]) => fechaDeId(rfc || curp));
    });
}

// 23-dic-2026 · El reemplazo y su versión anterior deben distinguirse aun cuando se llamen igual.
export const anterior = (a) => a.categoria === 'anterior' || palabras(a.subcarpeta) === 'ANTERIORES';
export function nombreArchivo(a) {
    const extension = a.nombre.match(/\.[a-z\d]+$/i)?.[0] || '';
    const titulo = a.nombre.slice(0, a.nombre.length - extension.length);
    return (anterior(a) ? 'ANTERIOR · ' : '') + (texto(titulo) || '') + extension;
}
