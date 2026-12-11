// TAL-16 (10-dic-2026): los tickets y los reportes usan el mismo B2 en memoria.
import assert from 'node:assert/strict';

export const ENV_B2_DE_MENTIRA = {
    TALLER_PRODUCCION_B2: '1',
    TALLER_B2_KEY_ID: 'CLAVEFICTICIA',
    TALLER_B2_KEY: 'SECRETO-INVENTADO-PARA-PRUEBAS',
    TALLER_B2_BUCKET: 'almacen-de-prueba',
    TALLER_B2_ENDPOINT: 'https://s3.region-prueba.b2.invalid'
};

// TAL-01 (10-dic-2026): B2 de mentira, a partir de produccion-b2.test.js, con subir, listar y leer en memoria.
const escaparXml = (texto) => String(texto).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const crearB2DeMentira = ({ falla = () => false } = {}) => {
    const objetos = new Map();
    const llamadas = [];
    const pedir = async (url, { method, headers, body }) => {
        const u = new URL(url);
        assert.equal(u.origin, ENV_B2_DE_MENTIRA.TALLER_B2_ENDPOINT);
        const [, bucket, ...partes] = u.pathname.split('/');
        assert.equal(bucket, ENV_B2_DE_MENTIRA.TALLER_B2_BUCKET);
        assert.match(headers.Authorization, /^AWS4-HMAC-SHA256 Credential=CLAVEFICTICIA\/\d{8}\/region-prueba\/s3\/aws4_request, /);
        assert.ok(!JSON.stringify(headers).includes(ENV_B2_DE_MENTIRA.TALLER_B2_KEY));
        const clave = partes.map(decodeURIComponent).join('/');
        llamadas.push([method, clave]);
        if (falla(method, clave)) return new Response('<Error><Code>FallaDePrueba</Code></Error>', { status: 503 });
        if (method === 'PUT') {
            objetos.set(clave, { pdf: Buffer.from(body), tipo: headers['content-type'], modificado: new Date().toISOString() });
            return new Response('', { status: 200 });
        }
        if (method === 'GET' && !clave) {
            const prefijo = u.searchParams.get('prefix');
            const lista = [...objetos].filter(([k]) => k.startsWith(prefijo)).map(([k, obj]) =>
                `<Contents><Key>${escaparXml(k)}</Key><LastModified>${obj.modificado}</LastModified><Size>${obj.pdf.length}</Size></Contents>`);
            return new Response(`<ListBucketResult>${lista.join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`);
        }
        if (method === 'GET') {
            const obj = objetos.get(clave);
            if (!obj) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
            return new Response(obj.pdf, { headers: { 'content-type': obj.tipo, 'content-length': String(obj.pdf.length) } });
        }
        return new Response('', { status: 400 });
    };
    return { objetos, llamadas, pedir };
};
