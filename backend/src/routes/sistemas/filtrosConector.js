// 23-dic-2026 · El Conector conserva los nombres completos sin cambiar el filtro de las otras puertas.
import { fechaValida } from '../../utils/aniosTaller.js';

// 23-dic-2026 · Distinguir los RFC de empresa y persona y las CURP de un código de artículo con fecha imposible.
const IDENTIFICADOR = /(?<![\p{L}\d&])(?:[A-ZÑ&]{3,4}(\d{6})[A-Z\d]{3}|[A-ZÑ]{4}(\d{6})[HMX][A-ZÑ]{5}[A-Z\d]\d)(?![\p{L}\d])/giu;
function fechaDeId(fecha) {
    return fechaValida('20' + fecha.slice(0, 2) + '-' + fecha.slice(2, 4) + '-' + fecha.slice(4));
}

// 23-dic-2026 · Apartar los sellos de foto, fechas reales, folios de obra, horas y decimales antes de juntar cifras.
const HORA = '(?:[01]\\d|2[0-3])';
const LIBRE = new RegExp([
    '(?<![\\d])(?<a>20\\d{2})(?<s>[-._/]?)(?<m>\\d{2})\\k<s>(?<d>\\d{2})'
        + '(?:(?:[-_ T.]{0,3})' + HORA + '(?<h>[-.:_]?)[0-5]\\d(?:\\k<h>[0-5]\\d(?:[-_.]?\\d{3})?)?)?'
        + '(?:[-_ ]\\(?\\d{1,3}\\)?)?(?![\\d]|[-./]\\d)',
    '(?<![\\d]|\\d[-./])(?<d2>\\d{1,2})(?<s2>[-./])(?<m2>\\d{1,2})\\k<s2>(?<a2>20\\d{2}|\\d{2})(?!\\d|\\k<s2>\\d)',
    '3G-\\d{2}-\\d{4,5}(?!\\d)',
    '(?<!\\d)\\d{1,2}:\\d{2}(?::\\d{2})?(?!\\d)',
    '(?<![\\d.])\\d{1,4}\\.\\d{1,2}(?![\\d.])'
].join('|'), 'gi');

/** 23-dic-2026 · Validar el día del calendario también cuando el año tiene dos cifras.
 * @param {Record<string, string>} g
 */
function libre(g) {
    if (g.a) return fechaValida([g.a, g.m, g.d].join('-'));
    if (!g.d2) return true;
    return fechaValida([g.a2.length === 2 ? '20' + g.a2 : g.a2, g.m2.padStart(2, '0'), g.d2.padStart(2, '0')].join('-'));
}

// 23-dic-2026 · «Cuenta con» es un verbo. Las pistas de banco y teléfono solo valen cerca del número.
const BANCO = /^(?:cuentas?|cta|clabe|tarjeta|banco|bbva|scotiabank|banorte|santander|hsbc|banamex)$/i;
const TEL = /^(?:tels?|telefonos?|teléfonos?|cel|celular|whatsapp|wa|llamar)$/i;
function palabrasAntes(texto) {
    const palabras = texto.match(/\p{L}+/gu) ?? [];
    return palabras.filter((p, i) => !(/^cuentas?$/i.test(p) && /^con$/i.test(palabras[i + 1] ?? ''))).slice(-5);
}

// 23-dic-2026 · No unir renglones ni confundir las medidas de una obra con un teléfono.
const SERIE = /\+?\(?\d+(?:[ \t().\-_]{1,3}\d+)*/g;
const FORMAS = new Set(['10', '3-7', '2-8', '6-4', '3-3-4', '2-4-4', '3-4-3', '3-3-2-2', '2-4-2-2']);
const suma = (grupos) => grupos.reduce((n, x) => n + x.length, 0);
const forma = (grupos) => grupos.map((x) => x.length).join('-');

// 23-dic-2026 · Contar las diez cifras del teléfono después del prefijo y dejar libre el siguiente grupo.
function telefono(grupos, i, pista) {
    let inicio = i;
    if (/^(?:52|521|01|044|045)$/.test(grupos[i]) && i + 1 < grupos.length) {
        inicio++;
        if (grupos[i] === '52' && grupos[inicio] === '1') inicio++;
    }
    if (/^(?:52|521|01|044|045)\d{10}$/.test(grupos[i])) return i;
    for (let j = inicio; j < grupos.length; j++) {
        const tramo = grupos.slice(inicio, j + 1);
        const n = suma(tramo);
        if (n > 10) break;
        if (n === 10 && (pista || FORMAS.has(forma(tramo)))) return j;
    }
    return -1;
}

// 23-dic-2026 · Las tarjetas y CLABE admiten grupos desiguales cuando hay una pista bancaria.
function largo(grupos, i, banco) {
    if (grupos[i].length >= 16 && grupos[i].length <= 18) return i;
    let mejor = -1;
    for (let j = i + 1; j < grupos.length; j++) {
        const tramo = grupos.slice(i, j + 1);
        const n = suma(tramo);
        if (n > 18) break;
        if (n < 16) continue;
        const parejo = n / tramo.length >= 3.5 && tramo.every((x) => x.length <= 8);
        if (parejo || (banco && tramo[0].length < 8 && n / tramo.length >= 2)) {
            if (mejor < 0 || banco) mejor = j;
        }
    }
    return mejor;
}

// 23-dic-2026 · Una cuenta de ocho cifras o más se tapa sin absorber el número vecino.
function cuenta(grupos, i) {
    if (grupos[i].length >= 8) return grupos[i].length <= 15 ? i : -1;
    let mejor = -1;
    for (let j = i + 1; j < grupos.length && grupos[j].length < 8; j++) {
        const tramo = grupos.slice(i, j + 1);
        const n = suma(tramo);
        if (n > 15) break;
        if (n >= 8 && n / tramo.length >= 2) mejor = j;
    }
    return mejor;
}

// 23-dic-2026 · Resolver cada dato de izquierda a derecha y conservar los separadores entre datos distintos.
function taparSerie(serie, antes) {
    const partes = serie.split(/(\d+)/);
    const grupos = partes.filter((_, i) => i % 2);
    const separadores = partes.filter((_, i) => i % 2 === 0);
    const palabras = palabrasAntes(antes);
    const banco = palabras.some((p) => BANCO.test(p));
    const pista = palabras.slice(-3).some((p) => TEL.test(p));
    let resultado = '';
    for (let i = 0; i < grupos.length;) {
        let fin = -1;
        let marca = null;
        const ultimas = (j) => '•••• ' + grupos.slice(i, j + 1).join('').slice(-4);
        const tel = telefono(grupos, i, pista);
        if (banco) {
            fin = largo(grupos, i, true);
            if (fin < 0) fin = cuenta(grupos, i);
            if (fin >= 0) marca = ultimas(fin);
        }
        if (fin < 0 && (tel < 0 || (grupos.length - i <= 9 && largo(grupos, i, false) === grupos.length - 1))) {
            fin = largo(grupos, i, false);
            if (fin >= 0) marca = ultimas(fin);
        }
        if (fin < 0 && (grupos[i].length === 11 || forma(grupos.slice(i, i + 5)) === '2-2-2-4-1')) {
            fin = grupos[i].length === 11 ? i : i + 4;
            marca = '•••';
        }
        if (fin < 0 && tel >= 0) {
            fin = tel;
            marca = '•••';
        }
        if (fin < 0) fin = i;

        // 23-dic-2026 · Retirar el signo + y el paréntesis de apertura solo si son del dato que se tapa.
        const original = grupos.slice(i, fin + 1).map((x, k) => (k ? separadores[i + k] : '') + x).join('');
        const previo = separadores[i];
        resultado += marca === null ? previo + original
            : previo.replace(/\+?\(?$/, (x) => x.includes('(') && !original.includes(')') ? '(' : '') + marca;
        i = fin + 1;
    }
    return resultado + separadores.at(-1);
}

/** 23-dic-2026 · Un sello sin separadores tras una palabra bancaria puede ser una cuenta.
 * @param {string} texto
 */
export function taparNumeros(texto) {
    let resultado = '';
    let inicio = 0;
    const tramo = (a, b) => texto.slice(a, b).replace(SERIE, (serie, i) => taparSerie(serie, texto.slice(0, a + i)));
    for (const m of texto.matchAll(LIBRE)) {
        if (!libre(m.groups) || (/^\d{8,}$/.test(m[0]) && palabrasAntes(texto.slice(0, m.index)).some((p) => BANCO.test(p)))) continue;
        resultado += tramo(inicio, m.index) + m[0];
        inicio = m.index + m[0].length;
    }
    return resultado + tramo(inicio, texto.length);
}

// 23-dic-2026 · Solo el valor después de un separador es reservado. Una palabra suelta puede ser parte del nombre.
export function texto(valor) {
    if (valor == null) return null;
    const limpio = String(valor)
        .replace(/(?:https?:\/\/|www\.|\/(?:firma|rese[ñn]a)\/)[^\s;,]+/gi, '•••')
        .replace(/((?<!\p{L})(?:contrase[ñn]a|password|token|clave\s+de\s+acceso)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s;,]+)/giu, '$1•••')
        .replace(IDENTIFICADOR, (id, rfc, curp) => fechaDeId(rfc || curp) ? '•••' : id);
    return taparNumeros(limpio);
}

// 23-dic-2026 · Revisar el nombre original y también las palabras pegadas sin perder abreviaturas ni «WhatsApp».
const palabras = (v) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
    .replace(/(?<=[A-Z])(?=\d)|(?<=\d)(?=[A-Z])/g, ' ').replace(/[^A-Z0-9]+/g, ' ').trim();
const formas = (s) => [
    palabras(s),
    palabras(s.normalize('NFC').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2'))
];

// 23-dic-2026 · Reservar documentos en toda la ruta sin confundir manufactura, planos ni fotos de obra.
const DOCUMENTO = new RegExp([
    '(?<!MANU)FACTURA', 'COMPROBANTE', 'TRANSFERENCIA', 'IDENTIFICACION', 'CREDENCIAL', 'PASAPORTE', 'CONSTANCIA', 'CONTRATO', 'CONTRASENA',
    'CFDI', '\\bCOMPLEMENTOS?\\b', '\\bTRANSF(?:ER)?\\b', '\\bFICHAS? DE PAGO\\b', '\\bORDEN(?:ES)? DE PAGO\\b', '\\bRECIBOS?(?:DE)?PAGOS?\\b',
    '\\b(?:EDOS?|ESTADOS?) ?(?:DE ?)?(?:CUENTAS?|CTAS?)\\b', '\\b(?:DATOS|CUENTAS?) BANCARI[AO]S?\\b', '\\bLICENCIAS?\\b', '\\bCURP\\b', '\\bRFC\\b', '\\bCSF\\b',
    '\\bSITUACION ?FISCAL\\b', '\\bACTAS?\\b', '\\bPODER(?:ES)? NOTARIAL(?:ES)?\\b', '\\bNOMINAS?\\b', '\\bCLABE\\b', '\\bSUELDOS?\\b', '\\bNSS\\b',
    '\\b(?:LISTAS?|RECIBOS?) DE RAYA\\b',
    '\\b(?:INE|IFE)(?:FRENTE|REVERSO|ANVERSO|ATRAS|VUELTA)?\\b', '\\b(?:FRENTE|REVERSO|ANVERSO|ATRAS|VUELTA)(?:INE|IFE)\\b',
    '\\b(?:SCREENSHOT|CAPTURA|CHAT)\\b.*\\bWHATS ?APP\\b', '\\bWHATS ?APP ?CHAT\\b'
].join('|'));
const PAGO = /\b(?:PAGOS?|ANTICIPOS?|ABONOS?|RECIBOS?|DEPOSITOS?|SPEI|VOUCHERS?|BOUCHERS?|BAUCHERS?|VAUCHERS?|CHEQUES?)\b/;

// 23-dic-2026 · Solo los pagos se limitan al nombre y la carpeta inmediata, tanto en Drive como en el almacén.
function parteReservada(parte, inmediata) {
    return formas(parte).some((f) => DOCUMENTO.test(f) || (inmediata && PAGO.test(f)))
        || [...parte.matchAll(IDENTIFICADOR)].some(([, rfc, curp]) => fechaDeId(rfc || curp));
}

/** 23-dic-2026 · Cada origen puede dar la ruta de las carpetas en un campo distinto.
 * @param {{nombre: string, subcarpeta?: string, ruta?: string}} archivo
 */
export function reservado(archivo) {
    if (parteReservada(String(archivo.nombre ?? ''), true)) return true;
    return [archivo.subcarpeta, archivo.ruta].some((ruta) => {
        const partes = String(ruta ?? '').split(/[/\\]/).map((s) => s.trim()).filter(Boolean);
        return partes.some((parte, i) => parteReservada(parte, i === partes.length - 1));
    });
}

// 23-dic-2026 · El reemplazo y su versión anterior deben distinguirse aun cuando se llamen igual.
export const anterior = (a) => a.categoria === 'anterior' || palabras(a.subcarpeta) === 'ANTERIORES';
export function nombreArchivo(a) {
    const extension = a.nombre.match(/\.[a-z\d]+$/i)?.[0] || '';
    const titulo = a.nombre.slice(0, a.nombre.length - extension.length);
    return (anterior(a) ? 'ANTERIOR · ' : '') + (texto(titulo) || '') + extension;
}
