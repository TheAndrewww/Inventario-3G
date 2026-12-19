import test from 'node:test';
import assert from 'node:assert/strict';
import { urlMiniatura, miniaturasArticulos } from '../src/services/miniaturas.service.js';

test('Solo se achican imágenes de Cloudinary', () => {
    assert.equal(
        urlMiniatura('https://res.cloudinary.com/dd93jrilg/image/upload/v17/inventario/a.png?x=1'),
        'https://res.cloudinary.com/dd93jrilg/image/upload/c_fill,w_96,h_96,f_jpg,q_70/v17/inventario/a.png'
    );
    assert.equal(urlMiniatura('http://res.cloudinary.com/x/image/upload/a.png'), null);
    assert.equal(urlMiniatura('https://evil.example/image/upload/a.png'), null);
    assert.equal(urlMiniatura(null), null);
});

test('Manda data: de los que tienen foto y guarda en memoria', async () => {
    let bajadas = 0;
    const modelo = { findAll: async () => [
        { id: 1, imagen_url: 'https://res.cloudinary.com/d/image/upload/v1/uno.png' },
        { id: 2, imagen_url: null },
        { id: 3, imagen_url: 'https://res.cloudinary.com/d/image/upload/v1/roto.png' },
    ] };
    const traer = async (url) => {
        bajadas++;
        if (url.includes('roto')) return new Response('no', { status: 404 });
        return new Response(Buffer.from([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
    };
    const r = await miniaturasArticulos([1, 2, 3, 1], { modelo, traer });
    assert.deepEqual(Object.keys(r.miniaturas), ['1']);
    assert.equal(r.miniaturas[1], 'data:image/jpeg;base64,AQID');
    await miniaturasArticulos([1, 3], { modelo, traer });
    assert.equal(bajadas, 2); // la segunda vez sale de memoria
});
