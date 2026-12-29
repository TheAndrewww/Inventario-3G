import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { crearMedidor, esDeIA, leerUsoIA, limpiarTexto, nombreDeRuta, percentil } from '../src/utils/medidor.js';

// 29-dic-2026 · El medidor del panel de Sistemas. Sin red ni base; los datos son inventados.
const T0 = Date.parse('2026-12-29T16:20:00Z');
const conReloj = (t = T0) => {
  const r = { t };
  return [r, crearMedidor({ sistema: 'prueba', reloj: () => r.t })];
};

test('cuenta peticiones, fallas, rechazos y tiempos de las últimas 24 horas', () => {
  const [r, m] = conReloj();
  for (let i = 0; i < 90; i++) m.anotarPeticion('GET /api/obras', 200, 30);
  for (let i = 0; i < 8; i++) m.anotarPeticion('GET /api/obras', 404, 12);
  m.anotarPeticion('POST /api/obras/:id', 500, 3000);
  m.anotarPeticion('POST /api/obras/:id', 503, 9000);
  m.anotarPeticion('POST /api/obras/:id', 0, 9000);
  const d = m.reporte();
  assert.deepEqual([d.total.peticiones, d.total.fallas, d.total.rechazos, d.total.cortadas], [101, 2, 8, 1]);
  const mitad = d.total.ms50 ?? 0;
  assert.ok(mitad >= 20 && mitad <= 35, `ms50 ${mitad}`);
  assert.equal(d.rutas[0].ruta, 'POST /api/obras/:id', 'primero lo que falla');
  assert.equal(d.rutas[0].codigo, 503);
  assert.equal(d.horas.length, 1);
  r.t += 23 * 3_600_000;
  m.anotarPeticion('GET /api/obras', 200, 30);
  assert.equal(m.reporte().total.peticiones, 102);
  r.t += 3_600_000;
  assert.equal(m.reporte().total.peticiones, 1, 'lo de hace más de 24 horas ya no cuenta');
  assert.equal(m.reporte().desde, new Date(T0).toISOString());
});

test('sin peticiones no inventa tiempos', () => {
  const [, m] = conReloj();
  const d = m.reporte();
  assert.deepEqual([d.total.peticiones, d.total.ms50, d.total.ms95, d.horas.length, d.errores.length, d.ia.dias.length], [0, null, null, 0, 0, 0]);
  assert.equal(percentil([0, 0], 0.5), null);
});

test('el nombre de la ruta es el del código, nunca lo que pidieron', () => {
  assert.equal(nombreDeRuta('GET', '/api/clientes/4621234567?nombre=Ana', '/:telefono'), 'GET /api/clientes/:telefono');
  assert.equal(nombreDeRuta('GET', '/api/inicio3g/v1/salud', '/api/inicio3g/v1/salud'), 'GET /api/inicio3g/v1/salud');
  assert.equal(nombreDeRuta('POST', '/api/obras/3G-26-00123/notas', '/notas'), 'POST /api/obras/:dato/notas');
  assert.equal(nombreDeRuta('GET', '/api/agenda', ['/agenda', '/api/agenda']), 'GET /api/agenda');
  assert.equal(nombreDeRuta('GET', '/api/videos/12/3', '/videos/:id(\\d{1,9})/:version(\\d{1,6})'), 'GET /api/videos/:id/:version');
  assert.equal(nombreDeRuta('GET', '/lo/que/sea', undefined), 'GET (sin ruta)');
});

test('los errores salen limpios y los repetidos se juntan', () => {
  const [r, m] = conReloj();
  m.anotarError('Ingesta falló', new Error('no existe el cliente «Ana Inventada» 462 123 4567, ana@correo.mx'));
  r.t += 60_000;
  m.anotarError('Ingesta falló', new Error('no existe el cliente «Beto Inventado» 462 765 4321, beto@correo.mx'));
  m.anotarError('GET /api/x', Object.assign(new Error('duplicate key value violates unique constraint "obras_id_key"'), { code: '23505' }));
  const e = m.reporte().errores;
  assert.equal(e.length, 2);
  assert.equal(e[1].veces, 2);
  assert.equal(e[1].que, 'no existe el cliente «…» [número], [correo]');
  assert.equal(e[0].que, '23505: duplicate key value violates unique constraint "obras_id_key"');
  assert.doesNotMatch(JSON.stringify(e), /Ana|Beto|4621|correo\.mx/);
  for (let i = 0; i < 100; i++) m.anotarError(`lugar ${String.fromCharCode(97 + (i % 26))}${i % 10}`, 'x');
  assert.equal(m.reporte().errores.length, 40);
});

test('limpia llaves, ligas y números largos', () => {
  assert.equal(limpiarTexto('Bearer abc.def y api_key=sk-ant-123'), 'Bearer […] y api_key=[…]');
  assert.equal(limpiarTexto('GET https://waha.ejemplo.mx/api/sesion?token=abc falló'), 'GET https://waha.ejemplo.mx/… falló');
  assert.equal(limpiarTexto('Key (telefono)=(4621234567) already exists.'), 'Key (telefono)=(…) already exists.');
  assert.equal(limpiarTexto('id 9f8e7d6c5b4a39281706f5e4d3c2b1a0'), 'id […]');
  assert.equal(limpiarTexto('esperaba 200 y llegó 502 en 3000 ms'), 'esperaba 200 y llegó 502 en 3000 ms');
  assert.equal(limpiarTexto('a'.repeat(9000)).length, 180);
});

test('reconoce qué es de una IA que cobra', () => {
  assert.deepEqual(esDeIA('https://api.anthropic.com/v1/messages'), { proveedor: 'anthropic', modelo: null });
  assert.equal(esDeIA('https://api.anthropic.com/v1/messages/count_tokens'), null);
  assert.deepEqual(esDeIA('https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent'), { proveedor: 'google', modelo: 'gemini-x' });
  assert.equal(esDeIA('https://waha.ejemplo.mx/v1/messages'), null);
  assert.equal(esDeIA('/v1/messages'), null);
});

test('lee el uso de cada proveedor, también cuando llega por partes', () => {
  assert.deepEqual(leerUsoIA('anthropic', JSON.stringify({ model: 'claude-haiku-4-5-20251001', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 40, cache_creation: { ephemeral_1h_input_tokens: 30 } } })),
    { modelo: 'claude-haiku-4-5', entrada: 10, salida: 5, cacheLectura: 100, cacheEscritura: 10, cacheEscritura1h: 30, segundos: 0 });
  const partes = [
    'event: message_start', `data: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 25, output_tokens: 1 } } })}`, '',
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hola"}}', '',
    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":15}}', '',
  ].join('\n');
  const u = leerUsoIA('anthropic', partes);
  assert.deepEqual([u.modelo, u.entrada, u.salida], ['claude-sonnet-5-5', 25, 15]);
  const g = leerUsoIA('google', JSON.stringify({ modelVersion: 'gemini-x', usageMetadata: { promptTokenCount: 50, cachedContentTokenCount: 20, candidatesTokenCount: 7, thoughtsTokenCount: 3 } }));
  assert.deepEqual([g.entrada, g.cacheLectura, g.salida], [30, 20, 10]);
  const o = leerUsoIA('openai', JSON.stringify({ usage: { prompt_tokens: 12, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 2 } } }), { modelo: 'gpt-x' });
  assert.deepEqual([o.modelo, o.entrada, o.cacheLectura, o.salida], ['gpt-x', 10, 2, 4]);
  assert.equal(leerUsoIA('openai', JSON.stringify({ text: 'hola', duration: 61.4 }), { modelo: 'whisper-1' }).segundos, 61);
  assert.equal(leerUsoIA('anthropic', '<html>'), null);
});

test('el fetch con medidor regresa la misma respuesta y anota tokens, fallas y caídas', async () => {
  const [, m] = conReloj();
  const buena = new Response(JSON.stringify({ model: 'claude-haiku-5-5', content: [], usage: { input_tokens: 120_000, output_tokens: 9 } }), { headers: { 'content-type': 'application/json' } });
  const respuestas = [buena, new Response('no', { status: 529 }), new TypeError('sin red'), new Response('otra')];
  const pedir = m.conIA(async () => { const r = respuestas.shift(); if (r instanceof Error) throw r; return r; });
  const cuerpo = { method: 'POST', body: JSON.stringify({ model: 'claude-haiku-5-5', messages: [] }) };
  const r = await pedir('https://api.anthropic.com/v1/messages', cuerpo);
  assert.equal(r, buena, 'es el mismo objeto');
  assert.equal((await r.json()).usage.output_tokens, 9);
  assert.equal((await pedir(new URL('https://api.anthropic.com/v1/messages'), cuerpo)).status, 529);
  await assert.rejects(() => pedir('https://api.anthropic.com/v1/messages', cuerpo), /sin red/);
  assert.equal(await (await pedir('https://otro.ejemplo.mx/x')).text(), 'otra');
  await new Promise((s) => setTimeout(s, 20));
  const [dia] = m.reporte().ia.dias;
  assert.equal(dia.dia, '2026-12-29');
  const por = Object.fromEntries(dia.renglones.map((x) => [x.modelo, x]));
  assert.deepEqual([por['claude-haiku-5-5+100k'].peticiones, por['claude-haiku-5-5+100k'].entrada, por['claude-haiku-5-5+100k'].fallas], [1, 120_000, 0]);
  assert.deepEqual([por['claude-haiku-5-5'].peticiones, por['claude-haiku-5-5'].fallas], [2, 2]);
  // Un audio no trae el uso: cuenta la petición y dice que no hay dato, no que costó cero.
  const audio = m.conIA(async () => new Response('bytes', { headers: { 'content-type': 'audio/mpeg' } }));
  await (await audio('https://api.openai.com/v1/audio/speech', { body: '{"model":"voz-x"}' })).text();
  const voz = m.reporte().ia.dias[0].renglones.find((x) => x.modelo === 'voz-x');
  assert.deepEqual([voz.peticiones, voz.sinDato, voz.salida], [1, 1, 0]);
});

test('lee lo que cada sistema escribe en su registro de errores', () => {
  const [, m] = conReloj();
  const escrito = [];
  const consola = { error(...a) { escrito.push(a); } };
  m.escucharConsola(consola);
  const falla = new TypeError('fetch failed');
  consola.error('❌ Error al leer la hoja:', falla);
  consola.error('Error al leer la hoja:', 'sin permiso');
  consola.error('Una sola línea\n    at algo.js');
  m.anotarRegistro([{ err: falla }, 'Ingesta falló']);
  m.anotarRegistro([falla]);
  m.anotarRegistro([]);
  assert.equal(escrito.length, 3);
  assert.equal(escrito[0][1], falla);
  assert.deepEqual(m.reporte().errores.map((e) => `${e.donde} | ${e.que}`).reverse(), [
    'Error al leer la hoja | TypeError: fetch failed', 'Error al leer la hoja | sin permiso', 'Registro | Una sola línea',
    'Ingesta falló | TypeError: fetch failed', 'Registro | TypeError: fetch failed', 'Registro | Sin detalle']);
});

test('guarda en su archivo y sigue la cuenta después de un reinicio', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medidor-'));
  const archivo = path.join(dir, 'sub', 'medidor.json');
  const [r, a] = conReloj();
  const g = a.guardarEn(archivo);
  a.anotarPeticion('GET /api/obras', 200, 30);
  a.anotarError('algo', 'x');
  a.anotarIA({ modelo: 'claude-sonnet-5-5', uso: { modelo: 'claude-sonnet-5-5', entrada: 10, salida: 1, cacheLectura: 0, cacheEscritura: 0, cacheEscritura1h: 0, segundos: 0 } });
  g.escribir(); g.parar();
  r.t += 60_000;
  const b = crearMedidor({ sistema: 'prueba', reloj: () => r.t });
  b.guardarEn(archivo).parar();
  b.anotarPeticion('GET /api/obras', 200, 30);
  const d = b.reporte();
  assert.deepEqual([d.total.peticiones, d.errores.length, d.ia.dias[0].renglones[0].entrada], [2, 1, 10]);
  assert.equal(d.desde, new Date(T0).toISOString());
  assert.equal(d.arranque, new Date(T0 + 60_000).toISOString());
  fs.writeFileSync(archivo, '{"v":1,"desde":1,"horas":7}');
  const c = crearMedidor({ sistema: 'prueba', reloj: () => r.t });
  c.guardarEn(archivo).parar();
  c.anotarPeticion('GET /api/obras', 200, 30);
  assert.equal(c.reporte().total.peticiones, 1, 'un archivo ilegible empieza de cero');
});

test('mide un servidor de verdad sin contar archivos ni revisiones de vida', async (t) => {
  const m = crearMedidor({ sistema: 'prueba' });
  const srv = http.createServer((req, res) => {
    req.originalUrl = req.url;
    m.medir(req, res, () => {
      const p = req.url.split('?')[0];
      if (p.startsWith('/api/obras/')) { req.route = { path: '/api/obras/:id' }; res.statusCode = p.endsWith('9') ? 500 : 200; }
      else if (p === '/api/nada') res.statusCode = 404;
      else if (p === '/api/vivo') { req.route = { path: '/api/vivo' }; res.setHeader('Content-Type', 'text/event-stream'); }
      res.end('x');
    });
  });
  await new Promise((s) => srv.listen(0, '127.0.0.1', s));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  for (const p of ['/api/obras/1?nombre=Ana', '/api/obras/2', '/api/obras/9', '/api/nada', '/api/vivo', '/salud', '/health', '/estilo.css', '/']) await (await fetch(base + p)).text();
  await new Promise((s) => setTimeout(s, 30));
  const d = m.reporte();
  assert.deepEqual([d.total.peticiones, d.total.fallas, d.total.rechazos], [4, 1, 1]);
  assert.deepEqual(d.rutas.map((x) => x.ruta), ['GET /api/obras/:id', 'GET (sin ruta)']);
  assert.deepEqual(d.errores.map((e) => [e.donde, e.que]), [['GET /api/obras/:id', 'Respondió 500']]);
  assert.doesNotMatch(JSON.stringify(d), /Ana/);
});

test('un medidor roto nunca tumba la petición', () => {
  const m = crearMedidor({ sistema: 'prueba' });
  let paso = 0;
  m.medir({ get originalUrl() { throw new Error('x'); } }, {}, () => { paso += 1; });
  m.medir({ method: 'GET', originalUrl: '/api/x' }, {}, () => { paso += 1; });
  assert.equal(paso, 2);
  assert.doesNotThrow(() => m.anotarError(null, null));
});
