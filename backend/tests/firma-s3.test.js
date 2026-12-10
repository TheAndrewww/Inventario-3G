/**
 * Firma de peticiones a B2 (API de S3, «Signature Version 4»), n.º 38 de la junta del 5-dic-2026.
 *
 * Se compara contra los ejemplos publicados en la documentación de AWS (llaves de ejemplo de la documentación, no son de
 * nadie): si estas cinco firmas salen igual, la firma es la de verdad y B2 la acepta.
 * Correr:  cd backend && npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    firmarCabeceras, urlFirmada, rutaDeObjeto, codificar, consultaCanonica, hashDe, HASH_VACIO, fechaAmz
} from '../src/utils/firmaS3.js';

const EJEMPLO = {
    keyId: 'AKIAIOSFODNN7EXAMPLE',
    key: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    host: 'examplebucket.s3.amazonaws.com',
    ahora: Date.UTC(2013, 4, 24, 0, 0, 0)
};
const firmaDe = (auth) => /Signature=([a-f0-9]{64})$/.exec(auth)?.[1];

test('liga firmada (ejemplo de AWS: GET /test.txt por 24 h)', () => {
    const url = urlFirmada({ ...EJEMPLO, ruta: '/test.txt', segundos: 86400 });
    assert.equal(url, 'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256'
        + '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z'
        + '&X-Amz-Expires=86400&X-Amz-SignedHeaders=host'
        + '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
});

test('cabeceras firmadas: los cuatro ejemplos de AWS (GET con Range, listar, ?lifecycle y PUT con cuerpo)', () => {
    const conRange = firmarCabeceras({ ...EJEMPLO, ruta: '/test.txt', cabeceras: { Range: 'bytes=0-9' } });
    assert.equal(firmaDe(conRange.Authorization), 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    assert.match(conRange.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/us-east-1\/s3\/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, /);
    assert.equal(conRange['x-amz-date'], '20130524T000000Z');
    assert.equal(conRange['x-amz-content-sha256'], HASH_VACIO);
    assert.equal(conRange.host, undefined, 'el host lo pone fetch (es el mismo que se firmó)');

    const listar = firmarCabeceras({ ...EJEMPLO, ruta: '/', consulta: [['max-keys', '2'], ['prefix', 'J']] });
    assert.equal(firmaDe(listar.Authorization), '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');

    const ciclo = firmarCabeceras({ ...EJEMPLO, ruta: '/', consulta: [['lifecycle', '']] });
    assert.equal(firmaDe(ciclo.Authorization), 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543');

    const cuerpo = 'Welcome to Amazon S3.';
    const put = firmarCabeceras({
        ...EJEMPLO, metodo: 'PUT', ruta: `/${codificar('test$file.text')}`, hashCuerpo: hashDe(cuerpo),
        cabeceras: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }
    });
    assert.equal(firmaDe(put.Authorization), '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
});

test('rutas y consultas: acentos, espacios y «/» como pide S3; el orden de la consulta no importa', () => {
    assert.equal(rutaDeObjeto('mi-bucket', 'taller/produccion/OPE_1/HERRERÍA - Plano (2).pdf'),
        '/mi-bucket/taller/produccion/OPE_1/HERRER%C3%8DA%20-%20Plano%20%282%29.pdf');
    assert.equal(codificar("a b!'()*~"), 'a%20b%21%27%28%29%2A~');
    assert.equal(codificar('x/y'), 'x%2Fy');
    assert.equal(codificar('x/y', true), 'x/y');
    assert.equal(consultaCanonica([['prefix', 'a/b'], ['list-type', '2']]), 'list-type=2&prefix=a%2Fb');
    assert.equal(consultaCanonica({ b: '1', a: '' }), 'a=&b=1');
    assert.equal(fechaAmz(Date.UTC(2027, 0, 3, 18, 5, 9)), '20270103T180509Z');
});

test('la liga firmada vale de 1 s a 7 días (lo de fuera se ajusta) y nunca lleva la llave secreta', () => {
    const corta = urlFirmada({ ...EJEMPLO, ruta: '/x.pdf', segundos: 0 });
    assert.match(corta, /X-Amz-Expires=900/, '0 o basura = 15 minutos');
    assert.match(urlFirmada({ ...EJEMPLO, ruta: '/x.pdf', segundos: 10 ** 9 }), /X-Amz-Expires=604800/);
    assert.ok(!corta.includes(EJEMPLO.key) && !corta.includes(encodeURIComponent(EJEMPLO.key)));
});
