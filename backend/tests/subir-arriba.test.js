/**
 * N.º 38 de la junta con Isa del 5-dic-2026 · el botón «Subir producción» arriba del tablero, con la lista de obras
 * (TALLER_SUBIR_PRODUCCION_ARRIBA, apagada). La pantalla lo sabe por GET /api/produccion/subir-produccion/estado:
 *   - con TALLER_SUBIR_PRODUCCION apagada: 404, como hoy, aunque ARRIBA esté encendida;
 *   - con ARRIBA apagada: la respuesta es EXACTAMENTE la de hoy (sin la llave `arriba`);
 *   - con las dos: `arriba: true`.
 * Sin base y sin red: una sesión de mentira y peticiones por un socket local.
 * Correr:  cd backend && npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';

const express = (await import('express')).default;
const { crearRutasSubirProduccion } = await import('../src/routes/subirProduccion.routes.js');
const { subirProduccionArriba } = await import('../src/services/subirProduccion.service.js');
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');

const sesion = (req, res, next) => {
    const rol = /^Bearer sesion-(.+)$/.exec(req.headers.authorization || '')?.[1];
    if (!rol) return res.status(401).json({ success: false });
    req.usuario = { id: 1, rol, nombre: 'PRUEBA' };
    return next();
};

let numero = 0;
const estado = async (env, rol = 'administrador') => {
    const app = express();
    app.use('/api/produccion', crearRutasSubirProduccion({ verificarSesion: sesion, env, buscarProyecto: async () => null }));
    const servidor = http.createServer(app);
    const socket = path.join(os.tmpdir(), `subir-arriba-${process.pid}-${++numero}.sock`);
    fs.rmSync(socket, { force: true });
    await new Promise((r) => servidor.listen(socket, r));
    try {
        return await new Promise((resolve, reject) => {
            const req = http.request({ socketPath: socket, path: '/api/produccion/subir-produccion/estado', method: 'GET',
                headers: rol ? { Authorization: `Bearer sesion-${rol}` } : {} }, (res) => {
                let texto = '';
                res.on('data', (c) => { texto += c; });
                res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(texto || 'null') }));
            });
            req.on('error', reject);
            req.end();
        });
    } finally {
        await new Promise((r) => servidor.close(r));
        fs.rmSync(socket, { force: true });
    }
};

const DE_HOY = { activo: true, puedeSubir: true, maxMB: 25, maxArchivos: 10, areas: ['manufactura', 'herreria'] };

test('la bandera viene apagada y solo cuenta con TALLER_SUBIR_PRODUCCION encendida', () => {
    assert.equal(subirProduccionArriba({}), false);
    assert.equal(subirProduccionArriba({ TALLER_SUBIR_PRODUCCION_ARRIBA: '1' }), false);
    assert.equal(subirProduccionArriba({ TALLER_SUBIR_PRODUCCION: '1' }), false);
    assert.equal(subirProduccionArriba({ TALLER_SUBIR_PRODUCCION: '1', TALLER_SUBIR_PRODUCCION_ARRIBA: 'sí' }), true);
    assert.equal(subirProduccionArriba({ TALLER_SUBIR_PRODUCCION: '1', TALLER_SUBIR_PRODUCCION_ARRIBA: '0' }), false);
});

test('estado: sin «Subir producción» 404 (aunque ARRIBA esté encendida); con ARRIBA apagada, la respuesta de hoy tal cual', async () => {
    assert.equal((await estado({ TALLER_SUBIR_PRODUCCION_ARRIBA: '1' })).status, 404);
    const hoy = await estado({ TALLER_SUBIR_PRODUCCION: '1' });
    assert.equal(hoy.status, 200);
    assert.deepEqual(hoy.json, { success: true, data: DE_HOY });
    assert.ok(!('arriba' in hoy.json.data));
});

test('estado: con las dos encendidas dice `arriba: true` (almacén también lo recibe, pero no sube)', async () => {
    const env = { TALLER_SUBIR_PRODUCCION: '1', TALLER_SUBIR_PRODUCCION_ARRIBA: '1' };
    assert.deepEqual((await estado(env)).json, { success: true, data: { ...DE_HOY, arriba: true } });
    const almacen = await estado(env, 'almacen');
    assert.equal(almacen.json.data.puedeSubir, false);
    assert.equal((await estado(env, null)).status, 401);
});

test('/salud: TALLER_SUBIR_PRODUCCION_ARRIBA sale apagada por omisión', async () => {
    const guardada = [process.env.TALLER_SUBIR_PRODUCCION, process.env.TALLER_SUBIR_PRODUCCION_ARRIBA];
    try {
        delete process.env.TALLER_SUBIR_PRODUCCION;
        delete process.env.TALLER_SUBIR_PRODUCCION_ARRIBA;
        const b = async () => (await banderasPlanta()).find((x) => x.nombre === 'TALLER_SUBIR_PRODUCCION_ARRIBA');
        assert.deepEqual(await b(), { nombre: 'TALLER_SUBIR_PRODUCCION_ARRIBA', encendida: false });
        process.env.TALLER_SUBIR_PRODUCCION_ARRIBA = '1';
        assert.equal((await b()).encendida, false, 'sin TALLER_SUBIR_PRODUCCION no hay botón');
        process.env.TALLER_SUBIR_PRODUCCION = '1';
        assert.equal((await b()).encendida, true);
    } finally {
        if (guardada[0] === undefined) delete process.env.TALLER_SUBIR_PRODUCCION; else process.env.TALLER_SUBIR_PRODUCCION = guardada[0];
        if (guardada[1] === undefined) delete process.env.TALLER_SUBIR_PRODUCCION_ARRIBA; else process.env.TALLER_SUBIR_PRODUCCION_ARRIBA = guardada[1];
    }
});
