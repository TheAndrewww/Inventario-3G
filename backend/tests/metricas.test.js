// 29-dic-2026 · Las métricas de Planta para el panel de Sistemas del Inicio y lo que se anota de Gemini. Sin red ni base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import express from 'express';

process.env.NODE_ENV = 'production';
process.env.DATABASE_URL = 'postgres://base-de-prueba.invalid/taller';
const { crearPuertas } = await import('../src/routes/sistemas/index.js');
const { default: LlaveSistema } = await import('../src/models/LlaveSistema.js');
const { medidor, medirAxios } = await import('../src/utils/medicion.js');
const { crearMedidor } = await import('../src/utils/medidor.js');

const LLAVE = 'llave-de-prueba-del-inicio-0001';
const OTRA = 'llave-de-prueba-de-cuentas-0002';
const huella = (t) => createHash('sha256').update(t).digest('hex');
const env = {
    LLAVE_ENTRANTE_INICIO_SHA256: huella(LLAVE), ALCANCES_INICIO: 'inicio.leer',
    LLAVE_ENTRANTE_CUENTAS_SHA256: huella(OTRA), ALCANCES_CUENTAS: 'llaves.leer'
};

test('la puerta entrega las métricas de Planta, solo con inicio.leer', async (t) => {
    t.mock.method(LlaveSistema, 'findOne', async () => null);
    t.mock.method(LlaveSistema, 'create', async () => ({}));
    const srv = express().use(medidor.medir).use(crearPuertas({ env, anotar: () => {} })).listen(0);
    await new Promise((r) => srv.once('listening', r));
    t.after(() => { srv.closeAllConnections(); srv.close(); });
    const pedir = (origen, llave) => fetch(`http://127.0.0.1:${srv.address().port}/api/inicio3g/v1/metricas`, { headers: { Authorization: `Bearer ${llave}`, 'X-3G-Origen': origen } });
    assert.equal((await pedir('cuentas', OTRA)).status, 403);
    assert.equal((await pedir('inicio', LLAVE)).status, 200);
    const d = await (await pedir('inicio', LLAVE)).json();
    assert.equal(d.sistema, 'planta');
    const r = d.rutas.find((x) => x.ruta === 'GET /api/inicio3g/v1/metricas');
    assert.ok(r.peticiones >= 2 && r.rechazos === 1);
});

test('lo que se le pide a Gemini con axios se anota sin tocar la respuesta ni la falla', async () => {
    const m = crearMedidor({ sistema: 'prueba' });
    let bien; let mal;
    medirAxios({ interceptors: { response: { use: (a, b) => { bien = a; mal = b; } } } }, m);
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent?key=inventada';
    const r = { config: { url }, data: { modelVersion: 'gemini-x', usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 9 } } };
    assert.equal(bien(r), r);
    const falla = Object.assign(new Error('429'), { config: { url } });
    await assert.rejects(mal(falla), (e) => e === falla);
    bien({ config: { url: 'https://res.cloudinary.com/x.png' }, data: 'x' });
    await assert.rejects(mal(new Error('sin configuración')));
    const [dia] = m.reporte().ia.dias;
    assert.equal(dia.renglones.length, 1);
    assert.deepEqual([dia.renglones[0].peticiones, dia.renglones[0].fallas, dia.renglones[0].entrada, dia.renglones[0].salida], [2, 1, 40, 9]);
    assert.doesNotMatch(JSON.stringify(m.reporte()), /inventada/);
});
