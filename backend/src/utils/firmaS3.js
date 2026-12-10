/**
 * Firma de peticiones a un almacén compatible con S3 (Backblaze B2, número 38 de la junta del 5-dic-2026).
 *
 * Es la «Signature Version 4» de AWS, escrita aquí con `node:crypto` para no sumar dependencias (el Taller no trae el SDK
 * de AWS y en este frente no se instala nada). Solo lo que el Taller usa:
 *   - firmarCabeceras: la cabecera Authorization de una petición (listar, subir, copiar, borrar, leer);
 *   - urlFirmada: una liga de corta vida para ver un objeto sin sesión. Hoy NO la usa nadie (revisión del 10-dic): los PDF de
 *     2027 siempre se leen por el servidor, con sesión o con el código propio de la terminal. Se queda con su prueba.
 *
 * Pura: el reloj y las llaves llegan como argumentos. Las pruebas usan los ejemplos publicados en la documentación de
 * AWS (tests/firma-s3.test.js), así se sabe que la firma es la de verdad.
 */
import crypto from 'node:crypto';

const sha256hex = (datos) => crypto.createHash('sha256').update(datos).digest('hex');
const hmac = (llave, datos) => crypto.createHmac('sha256', llave).update(datos, 'utf8').digest();

/** El hash del cuerpo vacío (GET, DELETE, copia). */
export const HASH_VACIO = sha256hex('');

/** El hash SHA-256 en hexadecimal de un cuerpo (Buffer o texto). */
export const hashDe = (cuerpo) => sha256hex(cuerpo ?? '');

/**
 * Codifica como pide S3 (RFC 3986): todo menos A-Z a-z 0-9 - _ . ~ ; con `diagonal`, la «/» se deja (para la ruta).
 */
export const codificar = (texto, diagonal = false) => {
    const t = encodeURIComponent(String(texto ?? '')).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return diagonal ? t.replace(/%2F/g, '/') : t;
};

/** «20130524T000000Z» de un instante en milisegundos. */
export const fechaAmz = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

const llaveDeFirma = (secreto, dia, region, servicio) =>
    hmac(hmac(hmac(hmac(`AWS4${secreto}`, dia), region), servicio), 'aws4_request');

/** La consulta canónica: pares codificados y ordenados por nombre (y por valor). consulta: [[nombre, valor]] u objeto. */
export const consultaCanonica = (consulta = []) => {
    const pares = (Array.isArray(consulta) ? consulta : Object.entries(consulta))
        .map(([k, v]) => [codificar(k), codificar(v ?? '')]);
    pares.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    return pares.map(([k, v]) => `${k}=${v}`).join('&');
};

const cabecerasCanonicas = (cabeceras) => {
    const lista = Object.entries(cabeceras)
        .map(([k, v]) => [k.toLowerCase().trim(), String(v).trim().replace(/\s+/g, ' ')])
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return {
        texto: lista.map(([k, v]) => `${k}:${v}\n`).join(''),
        firmadas: lista.map(([k]) => k).join(';')
    };
};

const firma = ({ metodo, ruta, consulta, cabeceras, hashCuerpo, key, region, servicio, amz }) => {
    const dia = amz.slice(0, 8);
    const alcance = `${dia}/${region}/${servicio}/aws4_request`;
    const { texto, firmadas } = cabecerasCanonicas(cabeceras);
    const canonica = [metodo, ruta, consulta, texto, firmadas, hashCuerpo].join('\n');
    const aFirmar = ['AWS4-HMAC-SHA256', amz, alcance, sha256hex(canonica)].join('\n');
    return {
        alcance,
        firmadas,
        firma: crypto.createHmac('sha256', llaveDeFirma(key, dia, region, servicio)).update(aFirmar, 'utf8').digest('hex')
    };
};

/**
 * Las cabeceras firmadas de una petición. `ruta` ya va codificada (rutaDeObjeto); `consulta`: [[nombre, valor]].
 * `cabeceras`: las que se mandan y se firman (sin host: se agrega). Regresa las cabeceras a mandar, con Authorization,
 * x-amz-date y x-amz-content-sha256.
 */
export const firmarCabeceras = ({
    metodo = 'GET', host, ruta = '/', consulta = [], cabeceras = {}, hashCuerpo = HASH_VACIO,
    keyId, key, region = 'us-east-1', servicio = 's3', ahora = Date.now()
}) => {
    const amz = fechaAmz(typeof ahora === 'function' ? ahora() : ahora);
    const todas = { ...cabeceras, host, 'x-amz-content-sha256': hashCuerpo, 'x-amz-date': amz };
    const { alcance, firmadas, firma: f } = firma({
        metodo, ruta, consulta: consultaCanonica(consulta), cabeceras: todas, hashCuerpo, key, region, servicio, amz
    });
    const salida = { ...todas, Authorization: `AWS4-HMAC-SHA256 Credential=${keyId}/${alcance}, SignedHeaders=${firmadas}, Signature=${f}` };
    delete salida.host; // fetch pone el host él mismo (y es el mismo que se firmó)
    return salida;
};

/**
 * Una liga firmada que vale `segundos` (1 a 604800). Solo firma «host»: quien la abre no manda nada más.
 * → «https://<host><ruta>?X-Amz-…&X-Amz-Signature=…»
 */
export const urlFirmada = ({
    metodo = 'GET', protocolo = 'https', host, ruta = '/', consulta = [], keyId, key, region = 'us-east-1',
    servicio = 's3', segundos = 900, ahora = Date.now()
}) => {
    const amz = fechaAmz(typeof ahora === 'function' ? ahora() : ahora);
    const dia = amz.slice(0, 8);
    const vida = Math.max(1, Math.min(604800, Math.floor(Number(segundos) || 900)));
    const pares = [
        ...(Array.isArray(consulta) ? consulta : Object.entries(consulta)),
        ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
        ['X-Amz-Credential', `${keyId}/${dia}/${region}/${servicio}/aws4_request`],
        ['X-Amz-Date', amz],
        ['X-Amz-Expires', String(vida)],
        ['X-Amz-SignedHeaders', 'host']
    ];
    const textoConsulta = consultaCanonica(pares);
    const { firma: f } = firma({
        metodo, ruta, consulta: textoConsulta, cabeceras: { host }, hashCuerpo: 'UNSIGNED-PAYLOAD', key, region, servicio, amz
    });
    return `${protocolo}://${host}${ruta}?${textoConsulta}&X-Amz-Signature=${f}`;
};

/** La ruta de un objeto en estilo «ruta» (bucket en la ruta, como pide B2): «/<bucket>/<clave codificada>». */
export const rutaDeObjeto = (bucket, clave = '') => `/${codificar(bucket)}/${codificar(clave, true)}`;

export default { HASH_VACIO, hashDe, codificar, fechaAmz, consultaCanonica, firmarCabeceras, urlFirmada, rutaDeObjeto };
