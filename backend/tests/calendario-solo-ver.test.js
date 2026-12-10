/**
 * Junta con Isa del 5-dic-2026, n.º 3 (parte del Taller) · el calendario del Taller es solo para ver; las fechas se mueven
 * en la agenda de Operación (TALLER_CALENDARIO_SOLO_VER, apagada).
 *   - apagada: GET /api/calendario/solo-ver responde 404 a todos, antes de pedir sesión (como si no existiera);
 *   - encendida: pide la sesión de siempre; administración recibe la liga a la agenda de Operación, los demás solo el aviso.
 * El calendario del Taller ya no tiene ninguna ruta que escriba: se revisa aquí también (que siga así).
 * Sin base y sin red. Correr:  cd backend && npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';

const express = (await import('express')).default;
const V = await import('../src/utils/calendarioSoloVer.js');
const rutas = (await import('../src/routes/calendario.routes.js')).default;
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');

const pedir = async (ruta, cabeceras = {}) => {
    const app = express();
    app.use('/api/calendario', rutas);
    const servidor = http.createServer(app);
    const socket = path.join(os.tmpdir(), `calendario-solo-ver-${process.pid}-${Math.random().toString(16).slice(2)}.sock`);
    await new Promise((r) => servidor.listen(socket, r));
    try {
        return await new Promise((resolve, reject) => {
            const req = http.request({ socketPath: socket, path: ruta, method: 'GET', headers: cabeceras }, (res) => {
                let texto = '';
                res.on('data', (c) => { texto += c; });
                res.on('end', () => resolve({ status: res.statusCode, texto }));
            });
            req.on('error', reject);
            req.end();
        });
    } finally {
        await new Promise((r) => servidor.close(r));
        fs.rmSync(socket, { force: true });
    }
};

const conBandera = async (valor, fn) => {
    const guardada = process.env.TALLER_CALENDARIO_SOLO_VER;
    if (valor === undefined) delete process.env.TALLER_CALENDARIO_SOLO_VER; else process.env.TALLER_CALENDARIO_SOLO_VER = valor;
    try { return await fn(); } finally {
        if (guardada === undefined) delete process.env.TALLER_CALENDARIO_SOLO_VER; else process.env.TALLER_CALENDARIO_SOLO_VER = guardada;
    }
};

test('la bandera viene apagada y se enciende con 1, true, si, sí, on o encendida', () => {
    assert.equal(V.calendarioSoloVer({}), false);
    for (const v of ['', '0', 'no']) assert.equal(V.calendarioSoloVer({ TALLER_CALENDARIO_SOLO_VER: v }), false);
    for (const v of ['1', 'true', 'sí', 'on', 'encendida']) assert.equal(V.calendarioSoloVer({ TALLER_CALENDARIO_SOLO_VER: v }), true);
});

test('apagada: 404 a todos, sin pedir sesión (en el calendario.routes.js de verdad); encendida: pide la sesión de siempre', async () => {
    await conBandera(undefined, async () => {
        const r = await pedir('/api/calendario/solo-ver');
        assert.equal(r.status, 404);
        assert.deepEqual(JSON.parse(r.texto), { success: false, message: 'No existe' });
    });
    await conBandera('1', async () => {
        const r = await pedir('/api/calendario/solo-ver');
        assert.equal(r.status, 401, 'sin sesión no se contesta');
    });
});

test('encendida: administración recibe la liga a la agenda de Operación; los demás, solo el aviso', () => {
    const respuesta = (usuario) => {
        let cuerpo = null;
        V.responderSoloVer({ usuario }, { json: (c) => { cuerpo = c; } });
        return cuerpo;
    };
    assert.deepEqual(respuesta({ rol: 'administrador' }), { success: true, data: { activo: true, liga: 'https://operacion.3gvelarias.com/agenda' } });
    for (const rol of ['diseñador', 'almacen', 'encargado', 'ventas', undefined]) {
        assert.deepEqual(respuesta({ rol }), { success: true, data: { activo: true, liga: null } }, String(rol));
    }
});

test('el calendario del Taller no tiene rutas que escriban (solo para ver ya en el servidor)', () => {
    const metodos = rutas.stack.filter((c) => c.route).flatMap((c) => Object.keys(c.route.methods));
    assert.ok(metodos.length > 0);
    assert.deepEqual([...new Set(metodos)], ['get']);
});

test('/salud: TALLER_CALENDARIO_SOLO_VER sale apagada por omisión', async () => {
    await conBandera(undefined, async () => {
        assert.deepEqual((await banderasPlanta()).find((b) => b.nombre === 'TALLER_CALENDARIO_SOLO_VER'),
            { nombre: 'TALLER_CALENDARIO_SOLO_VER', encendida: false });
    });
    await conBandera('1', async () => {
        assert.equal((await banderasPlanta()).find((b) => b.nombre === 'TALLER_CALENDARIO_SOLO_VER').encendida, true);
    });
});
