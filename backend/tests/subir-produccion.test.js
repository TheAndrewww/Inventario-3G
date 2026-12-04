/**
 * «Subir producción» desde la ventana de la obra (TALLER_SUBIR_PRODUCCION, 3-dic-2026).
 *
 * Apagada: las dos rutas responden 404 sin pedir sesión y sin tocar nada (también montadas en el produccion.routes.js de
 * verdad). Encendida: sin sesión 401, almacén 403, PDF falso 400, de más de 25 MB 413, el nombre lleva el área para que
 * la regla de siempre lo cuente igual, «reemplaza a» mueve el anterior a ANTERIORES (nunca borra), y enseguida corre la
 * sincronización de la obra con su aviso al grupo.
 *
 * Sin base, sin Drive y sin red: un Drive de mentira en memoria, una sesión de mentira («Bearer sesion-<rol>») y
 * peticiones multipart por un socket local.
 * Correr:  cd backend && npm test
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
console.error = () => {};
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';

const express = (await import('express')).default;
const S = await import('../src/services/subirProduccion.service.js');
const { crearRutasSubirProduccion } = await import('../src/routes/subirProduccion.routes.js');
const { clasificarNombrePDF } = await import('../src/services/googleDrive.service.js');

const guardada = process.env.TALLER_SUBIR_PRODUCCION;
const bandera = (v) => { if (v === undefined) delete process.env.TALLER_SUBIR_PRODUCCION; else process.env.TALLER_SUBIR_PRODUCCION = v; };
beforeEach(() => bandera('1'));
afterEach(() => bandera(guardada));

const PDF = (texto = 'plano') => Buffer.from(`%PDF-1.4\n% ${texto}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);
const CARPETA = 'carpetaDeLaObra0001';

// ---------- Servidor de prueba con multipart ----------

let numero = 0;
const servir = async (app) => {
    const servidor = http.createServer(app);
    const socket = path.join(os.tmpdir(), `subir-prod-${process.pid}-${++numero}.sock`);
    fs.rmSync(socket, { force: true });
    await new Promise((r) => servidor.listen(socket, r));
    /** campos: [[nombre, valor]]; archivos: [{ campo, nombre, tipo, contenido }] */
    const pedir = (metodo, ruta, { headers = {}, campos = [], archivos = [] } = {}) => new Promise((resolve, reject) => {
        let cuerpo = null;
        const h = { ...headers };
        if (campos.length || archivos.length) {
            const limite = `----prueba${Date.now()}${Math.random().toString(16).slice(2)}`;
            const partes = [];
            for (const [n, v] of campos) {
                partes.push(Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`));
            }
            for (const a of archivos) {
                partes.push(Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${a.campo || 'archivos'}"; filename="${a.nombre}"\r\nContent-Type: ${a.tipo || 'application/pdf'}\r\n\r\n`, 'utf8'));
                partes.push(a.contenido);
                partes.push(Buffer.from('\r\n'));
            }
            partes.push(Buffer.from(`--${limite}--\r\n`));
            cuerpo = Buffer.concat(partes);
            h['Content-Type'] = `multipart/form-data; boundary=${limite}`;
            h['Content-Length'] = cuerpo.length;
        }
        const req = http.request({ socketPath: socket, path: ruta, method: metodo, headers: h }, (res) => {
            const trozos = [];
            res.on('data', (c) => trozos.push(c));
            res.on('end', () => {
                const texto = Buffer.concat(trozos).toString('utf8');
                let json = null;
                try { json = JSON.parse(texto); } catch { json = null; }
                resolve({ status: res.statusCode, texto, json });
            });
        });
        req.on('error', reject);
        if (cuerpo) req.write(cuerpo);
        req.end();
    });
    const cerrar = () => new Promise((r) => servidor.close(() => { fs.rmSync(socket, { force: true }); r(); }));
    return { pedir, cerrar };
};

const sesionDeMentira = (req, res, next) => {
    const t = (/^Bearer\s+sesion-(\S+)$/.exec(req.get('Authorization') || '') || [])[1];
    if (!t) return res.status(401).json({ success: false, message: 'No se proporcionó token de autenticación' });
    req.usuario = { id: 9, nombre: t === 'administrador' ? 'Isa' : 'Otra persona', rol: decodeURIComponent(t), activo: true };
    return next();
};
const sesion = (rol) => ({ Authorization: `Bearer sesion-${encodeURIComponent(rol)}` });

let s = null;
afterEach(async () => { if (s) await s.cerrar(); s = null; });

/** Monta las rutas como en produccion.routes.js; después, lo que hay en /api/produccion responde 418 para notarlo. */
const armar = async ({ proyectos = { 5: { id: 5, nombre: 'OBRA DE PRUEBA', activo: true } }, subir } = {}) => {
    const llamadas = [];
    const app = express();
    app.use('/api/produccion', crearRutasSubirProduccion({
        verificarSesion: sesionDeMentira,
        buscarProyecto: async (id) => { llamadas.push(['buscar', id]); return proyectos[id] || null; },
        subir: subir || (async (d) => {
            llamadas.push(['subir', d]);
            return { carpetaId: CARPETA, subidos: d.archivos.map((f, i) => ({ id: `nuevo${i}`, nombre: S.nombreEnDrive(d.area, f.originalname) })), fallidos: [], movidos: [], sinMover: [], sincronizado: true, avisado: true, notas: [] };
        })
    }));
    app.use('/api/produccion', (req, res) => res.status(418).json({ error: 'llegó a otra ruta' }));
    s = await servir(app);
    return { s, llamadas };
};

// ---------- Bandera ----------

test('la bandera viene apagada y se enciende con 1, true, si, sí u on', () => {
    assert.equal(S.subirProduccionEncendida({}), false);
    for (const v of ['', '0', 'no', 'off', 'false', 'encendida']) assert.equal(S.subirProduccionEncendida({ TALLER_SUBIR_PRODUCCION: v }), false, v);
    for (const v of ['1', 'true', 'si', 'sí', 'on', ' ON ']) assert.equal(S.subirProduccionEncendida({ TALLER_SUBIR_PRODUCCION: v }), true, v);
});

test('apagada: las dos rutas responden 404 sin pedir sesión, sin leer el cuerpo y sin buscar la obra', async () => {
    bandera(undefined);
    const { s, llamadas } = await armar();
    const estado = await s.pedir('GET', '/api/produccion/subir-produccion/estado');
    assert.equal(estado.status, 404);
    const conSesion = await s.pedir('GET', '/api/produccion/subir-produccion/estado', { headers: sesion('administrador') });
    assert.equal(conSesion.status, 404);
    const post = await s.pedir('POST', '/api/produccion/5/subir-produccion', {
        headers: sesion('administrador'), campos: [['area', 'herreria']], archivos: [{ nombre: 'Herrería.pdf', contenido: PDF() }]
    });
    assert.equal(post.status, 404);
    assert.deepEqual(llamadas, [], 'no buscó la obra ni subió nada');
    // Lo demás de /api/produccion sigue su camino como hoy
    const otra = await s.pedir('GET', '/api/produccion/5/carpeta', { headers: sesion('administrador') });
    assert.equal(otra.status, 418);
});

test('apagada en el produccion.routes.js de verdad: 404 sin sesión; lo demás pide la sesión de siempre', async () => {
    bandera(undefined);
    const rutas = (await import('../src/routes/produccion.routes.js')).default;
    const app = express();
    app.use(express.json());
    app.use('/api/produccion', rutas);
    s = await servir(app);
    assert.equal((await s.pedir('GET', '/api/produccion/subir-produccion/estado')).status, 404);
    assert.equal((await s.pedir('POST', '/api/produccion/5/subir-produccion', { archivos: [{ nombre: 'x.pdf', contenido: PDF() }] })).status, 404);
    // Una ruta de siempre sin token: el 401 de verificarToken, igual que antes
    const carpeta = await s.pedir('GET', '/api/produccion/5/carpeta');
    assert.equal(carpeta.status, 401);
    // Encendida, la ruta nueva también pide la sesión de siempre
    bandera('1');
    assert.equal((await s.pedir('GET', '/api/produccion/subir-produccion/estado')).status, 401);
    assert.equal((await s.pedir('POST', '/api/produccion/5/subir-produccion', { archivos: [{ nombre: 'x.pdf', contenido: PDF() }] })).status, 401);
});

test('la bandera sale en /salud (banderasPlanta), apagada por omisión', async () => {
    bandera(undefined);
    const { banderasPlanta } = await import('../src/utils/revisarConfig.js');
    assert.deepEqual((await banderasPlanta()).find((b) => b.nombre === 'TALLER_SUBIR_PRODUCCION'), { nombre: 'TALLER_SUBIR_PRODUCCION', encendida: false });
    bandera('1');
    assert.equal((await banderasPlanta()).find((b) => b.nombre === 'TALLER_SUBIR_PRODUCCION').encendida, true);
});

// ---------- Quién puede ----------

test('encendida: estado dice quién sube (administración y diseño sí; almacén no)', async () => {
    const { s } = await armar();
    assert.equal((await s.pedir('GET', '/api/produccion/subir-produccion/estado')).status, 401);
    const admin = await s.pedir('GET', '/api/produccion/subir-produccion/estado', { headers: sesion('administrador') });
    assert.equal(admin.status, 200);
    assert.deepEqual(admin.json.data, { activo: true, puedeSubir: true, maxMB: 25, maxArchivos: 10, areas: ['manufactura', 'herreria'] });
    const diseno = await s.pedir('GET', '/api/produccion/subir-produccion/estado', { headers: sesion('diseñador') });
    assert.equal(diseno.json.data.puedeSubir, true);
    const almacen = await s.pedir('GET', '/api/produccion/subir-produccion/estado', { headers: sesion('almacen') });
    assert.equal(almacen.json.data.puedeSubir, false);
});

test('sin sesión 401; almacén, compras o ventas 403 sin leer los archivos ni buscar la obra', async () => {
    const { s, llamadas } = await armar();
    const sin = await s.pedir('POST', '/api/produccion/5/subir-produccion', { campos: [['area', 'herreria']], archivos: [{ nombre: 'a.pdf', contenido: PDF() }] });
    assert.equal(sin.status, 401);
    for (const rol of ['almacen', 'compras', 'ventas', 'encargado', 'operador']) {
        const r = await s.pedir('POST', '/api/produccion/5/subir-produccion', {
            headers: sesion(rol), campos: [['area', 'herreria']], archivos: [{ nombre: 'a.pdf', contenido: PDF() }]
        });
        assert.equal(r.status, 403, rol);
        assert.match(r.json.message, /administración y diseño/);
    }
    assert.deepEqual(llamadas, []);
});

test('diseño sube: el servicio recibe el área, los PDF con su nombre en utf8 y a quién reemplaza', async () => {
    const { s, llamadas } = await armar();
    const r = await s.pedir('POST', '/api/produccion/5/subir-produccion', {
        headers: sesion('diseñador'),
        campos: [['area', 'Herrería'], ['reemplaza', 'idAnteriorDeHerreria01']],
        archivos: [{ nombre: 'Herrería - ajuste.pdf', contenido: PDF('a') }, { nombre: 'Estructura.PDF', contenido: PDF('b') }]
    });
    assert.equal(r.status, 201, r.texto);
    const subida = llamadas.find((l) => l[0] === 'subir')[1];
    assert.equal(subida.area, 'herreria');
    assert.deepEqual(subida.archivos.map((f) => f.originalname), ['Herrería - ajuste.pdf', 'Estructura.PDF']);
    assert.deepEqual(subida.reemplaza, ['idAnteriorDeHerreria01']);
    assert.equal(subida.proyecto.id, 5);
    assert.deepEqual(r.json.data.subidos.map((x) => x.nombre), ['HERRERÍA - ajuste.pdf', 'HERRERÍA - Estructura.pdf']);
});

// ---------- Lo que se rechaza antes de tocar Drive ----------

test('PDF falso (otro contenido con .pdf), otro tipo de archivo, sin área o sin archivos: 400 sin subir nada', async () => {
    const { s, llamadas } = await armar();
    const pedir = (campos, archivos) => s.pedir('POST', '/api/produccion/5/subir-produccion', { headers: sesion('administrador'), campos, archivos });

    const falso = await pedir([['area', 'manufactura']], [{ nombre: 'plano.pdf', contenido: Buffer.from('MZ esto es un programa, no un PDF') }]);
    assert.equal(falso.status, 400);
    assert.match(falso.json.message, /no es un PDF/);

    const imagen = await pedir([['area', 'manufactura']], [{ nombre: 'foto.jpg', tipo: 'image/jpeg', contenido: Buffer.from([0xff, 0xd8, 0xff]) }]);
    assert.equal(imagen.status, 400);
    assert.match(imagen.json.message, /no es un PDF/);

    const sinArea = await pedir([], [{ nombre: 'a.pdf', contenido: PDF() }]);
    assert.equal(sinArea.status, 400);
    assert.match(sinArea.json.message, /Manufactura o Herrería/);

    const otraArea = await pedir([['area', 'pintura']], [{ nombre: 'a.pdf', contenido: PDF() }]);
    assert.equal(otraArea.status, 400);

    const sinArchivos = await pedir([['area', 'herreria']], []);
    assert.equal(sinArchivos.status, 400);

    const otroCampo = await pedir([['area', 'herreria']], [{ campo: 'archivo', nombre: 'a.pdf', contenido: PDF() }]);
    assert.equal(otroCampo.status, 400);

    assert.equal(llamadas.filter((l) => l[0] === 'subir').length, 0);
});

test('de más de 25 MB: 413; más de 10 PDF: 400', async () => {
    const { s, llamadas } = await armar();
    const grande = Buffer.concat([PDF(), Buffer.alloc(S.MAX_BYTES + 10, 0x20)]);
    const r = await s.pedir('POST', '/api/produccion/5/subir-produccion', {
        headers: sesion('administrador'), campos: [['area', 'manufactura']], archivos: [{ nombre: 'enorme.pdf', contenido: grande }]
    });
    assert.equal(r.status, 413);
    assert.match(r.json.message, /25 MB/);
    const once = Array.from({ length: 11 }, (_, i) => ({ nombre: `p${i}.pdf`, contenido: PDF() }));
    const muchos = await s.pedir('POST', '/api/produccion/5/subir-produccion', { headers: sesion('administrador'), campos: [['area', 'manufactura']], archivos: once });
    assert.equal(muchos.status, 400);
    assert.match(muchos.json.message, /Hasta 10/);
    assert.equal(llamadas.filter((l) => l[0] === 'subir').length, 0);
});

test('Manufactura con «herrería» en el nombre: 400 (la regla lo contaría como herrería); obra que no existe o borrada: 404', async () => {
    const { s } = await armar({ proyectos: { 5: { id: 5, nombre: 'OBRA', activo: true }, 6: { id: 6, nombre: 'BORRADA', activo: false } } });
    const r = await s.pedir('POST', '/api/produccion/5/subir-produccion', {
        headers: sesion('administrador'), campos: [['area', 'manufactura']], archivos: [{ nombre: 'Herreria . ajuste.pdf', contenido: PDF() }]
    });
    assert.equal(r.status, 400);
    assert.match(r.json.message, /Súbelo como Herrería/);
    for (const id of ['99', '6', 'abc', '5x']) {
        const n = await s.pedir('POST', `/api/produccion/${id}/subir-produccion`, {
            headers: sesion('administrador'), campos: [['area', 'herreria']], archivos: [{ nombre: 'a.pdf', contenido: PDF() }]
        });
        assert.equal(n.status, 404, id);
    }
});

// ---------- Nombres ----------

test('el nombre lleva el área y la regla de siempre (clasificarNombrePDF) lo cuenta en esa área', () => {
    const casos = [
        ['herreria', 'Herrería.pdf', 'HERRERÍA - Herrería.pdf'],
        ['herreria', 'Herrería - base.pdf', 'HERRERÍA - base.pdf'],
        ['herreria', 'Estructura.pdf', 'HERRERÍA - Estructura.pdf'],
        ['herreria', 'Ticket viejo.pdf', 'HERRERÍA - Ticket viejo.pdf'],
        ['manufactura', 'Membrana Tensilada.pdf', 'MANUFACTURA - Membrana Tensilada.pdf'],
        ['manufactura', 'Mantenimientos..pdf', 'MANUFACTURA - Mantenimientos.pdf'],
        ['manufactura', 'Ticket 3.pdf', 'MANUFACTURA - Ticket 3.pdf'],
        ['manufactura', 'CHECK DE INSTALACION - X.pdf', 'MANUFACTURA - CHECK DE INSTALACION - X.pdf'],
        ['manufactura', 'manufactura: lona.pdf', 'MANUFACTURA - lona.pdf'],
        ['manufactura', 'C:\\Users\\isa\\Toldos.pdf', 'MANUFACTURA - Toldos.pdf'],
        ['manufactura', '.pdf', 'MANUFACTURA - Producción.pdf'],
    ];
    for (const [area, original, esperado] of casos) {
        const nombre = S.nombreEnDrive(area, original);
        assert.equal(nombre, esperado, original);
        assert.equal(clasificarNombrePDF(nombre), area, `«${nombre}» debe contar como ${area}`);
        assert.equal(S.problemaDeNombre(area, original), null, original);
    }
});

test('los acentos que manda la Mac (separados) quedan juntos y el área no se repite', () => {
    const nfd = 'Herreri\u0301a - ajuste.pdf';
    assert.equal(S.nombreEnDrive('herreria', nfd), 'HERRERÍA - ajuste.pdf');
    assert.equal(S.nombreEnDrive('manufactura', 'Lona te\u0301rmica.pdf'), 'MANUFACTURA - Lona térmica.pdf');
    assert.equal(S.limpiarNombreOriginal('  Plano\u0000  final  .pdf'), 'Plano final');
    assert.ok(S.limpiarNombreOriginal('x'.repeat(400) + '.pdf').length <= 150);
});

test('Manufactura con «herrería» o «reporte diario» en el nombre: se dice por qué (no se renombra a escondidas)', () => {
    assert.match(S.problemaDeNombre('manufactura', 'Herrería.pdf'), /Súbelo como Herrería/);
    assert.match(S.problemaDeNombre('manufactura', 'Estructura herreria y lona.pdf'), /Súbelo como Herrería/);
    assert.match(S.problemaDeNombre('manufactura', 'REPORTE DIARIO 3.pdf'), /no lo contaría como Manufactura/);
    assert.equal(S.problemaDeNombre('herreria', 'REPORTE DIARIO 3.pdf'), null, 'herrería manda antes que el reporte diario');
});

test('nombre libre: no pisa uno que ya está en la carpeta («X (2).pdf»), sin importar mayúsculas', () => {
    assert.equal(S.nombreLibre('HERRERÍA - A.pdf', new Set(['otro.pdf'])), 'HERRERÍA - A.pdf');
    assert.equal(S.nombreLibre('HERRERÍA - A.pdf', new Set(['herrería - a.pdf'])), 'HERRERÍA - A (2).pdf');
    assert.equal(S.nombreLibre('HERRERÍA - A.pdf', new Set(['HERRERÍA - A.pdf', 'HERRERÍA - A (2).pdf'])), 'HERRERÍA - A (3).pdf');
});

test('esPDF: la marca %PDF- al principio (o dentro del primer kilobyte); lo demás no', () => {
    assert.equal(S.esPDF(PDF()), true);
    assert.equal(S.esPDF(Buffer.concat([Buffer.from('\ufeff  \n'), PDF()])), true);
    assert.equal(S.esPDF(Buffer.from('MZ\x90\x00 no')), false);
    assert.equal(S.esPDF(Buffer.concat([Buffer.alloc(2000, 0x20), PDF()])), false);
    assert.equal(S.esPDF(null), false);
    assert.equal(S.esPDF(Buffer.from('%PDF')), false);
});

test('validarSubida: área sin acentos, reemplaza como texto o lista (sin repetidos) y solo con forma de id de Drive', () => {
    const archivos = [{ originalname: 'a.pdf', buffer: PDF(), size: 50 }];
    assert.deepEqual(S.validarSubida({ area: 'HERRERÍA', archivos, reemplaza: 'idAnteriorDeHerreria01' }).reemplaza, ['idAnteriorDeHerreria01']);
    assert.deepEqual(S.validarSubida({ area: 'herreria', archivos, reemplaza: ['idA0000000001', 'idA0000000001', ''] }).reemplaza, ['idA0000000001']);
    assert.deepEqual(S.validarSubida({ area: 'manufactura', archivos }).reemplaza, []);
    assert.throws(() => S.validarSubida({ area: 'herreria', archivos, reemplaza: "x' or name contains '" }), (e) => e.status === 400);
});

// ---------- La subida (Drive de mentira) ----------

const CARPETA_DRIVE = 'application/vnd.google-apps.folder';

/** Un Drive en memoria con lo que usa el servicio: list, create y update (mover). */
const driveDeMentira = ({ hijos = [], fallaCrear = null, fallaMover = false } = {}) => {
    let sec = 0;
    const archivos = hijos.map((h) => ({ parents: [CARPETA], ...h }));
    const llamadas = [];
    return {
        archivos, llamadas,
        files: {
            list: async ({ q }) => {
                llamadas.push(['list', q]);
                const padre = /'([^']+)' in parents/.exec(q)[1];
                return { data: { files: archivos.filter((a) => a.parents.includes(padre)).map(({ id, name, mimeType, shortcutDetails }) => ({ id, name, mimeType, ...(shortcutDetails ? { shortcutDetails } : {}) })) } };
            },
            create: async ({ requestBody, media }) => {
                if (fallaCrear && requestBody.mimeType !== CARPETA_DRIVE && fallaCrear(requestBody.name)) throw new Error('Drive no contestó');
                const nuevo = { id: `drive${++sec}`, name: requestBody.name, mimeType: requestBody.mimeType, parents: requestBody.parents, description: requestBody.description, appProperties: requestBody.appProperties };
                if (media) {
                    const trozos = [];
                    for await (const c of media.body) trozos.push(c);
                    nuevo.contenido = Buffer.concat(trozos);
                }
                archivos.push(nuevo);
                llamadas.push(['create', requestBody.name]);
                return { data: { id: nuevo.id, name: nuevo.name, webViewLink: `https://drive/${nuevo.id}` } };
            },
            update: async ({ fileId, addParents, removeParents }) => {
                if (fallaMover) throw new Error('no se pudo mover');
                const a = archivos.find((x) => x.id === fileId);
                a.parents = a.parents.filter((p) => p !== removeParents).concat(addParents);
                llamadas.push(['mover', a.name, addParents]);
                return { data: { id: a.id, name: a.name } };
            },
            delete: async () => { throw new Error('nunca se borra'); }
        }
    };
};

const piezas = (drive, extra = {}) => {
    const hechos = { sincronizadas: 0, cache: 0 };
    return {
        hechos,
        piezas: {
            escritura: async () => drive,
            buscarCarpeta: async () => CARPETA,
            sincronizarAvisar: async (p) => { hechos.sincronizadas++; return { sincronizado: true, avisado: true, resultado: { success: true, nuevos: { manufactura: [], herreria: [p.nombre] } } }; },
            olvidarCache: () => { hechos.cache++; },
            ...extra
        }
    };
};
const archivo = (nombre, texto) => ({ originalname: nombre, buffer: PDF(texto), size: 60 });
const obra = () => ({ id: 41, nombre: 'OBRA DE PRUEBA', drive_folder_id: CARPETA });

test('sube a la carpeta de la obra con el área en el nombre, sin pisar uno igual, y luego sincroniza y avisa', async () => {
    const drive = driveDeMentira({ hijos: [{ id: 'viejo00000001', name: 'HERRERÍA - Plano.pdf', mimeType: 'application/pdf' }] });
    const { hechos, piezas: p } = piezas(drive);
    const r = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('Plano.pdf', 'nuevo'), archivo('Base.pdf', 'base')], quien: 'Isa' }, p);
    assert.deepEqual(r.subidos.map((x) => x.nombre), ['HERRERÍA - Plano (2).pdf', 'HERRERÍA - Base.pdf']);
    assert.deepEqual(r.movidos, []);
    assert.equal(r.sincronizado, true);
    assert.equal(r.avisado, true);
    assert.deepEqual(r.notas, []);
    assert.equal(hechos.sincronizadas, 1);
    assert.equal(hechos.cache, 1);
    const subido = drive.archivos.find((a) => a.name === 'HERRERÍA - Plano (2).pdf');
    assert.deepEqual(subido.parents, [CARPETA]);
    assert.ok(subido.contenido.toString().includes('nuevo'));
    assert.equal(subido.appProperties.origen, 'taller-subir-produccion');
    assert.match(subido.description, /por Isa/);
    assert.ok(drive.archivos.find((a) => a.id === 'viejo00000001'), 'el de antes sigue ahí');
});

test('«reemplaza a» mueve el anterior a ANTERIORES (la crea si no está) después de subir el nuevo; nunca borra', async () => {
    const drive = driveDeMentira({ hijos: [{ id: 'viejo00000001', name: 'HERRERÍA - Plano.pdf', mimeType: 'application/pdf' }] });
    const { piezas: p } = piezas(drive);
    const r = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('Plano.pdf')], reemplaza: ['viejo00000001'] }, p);
    assert.deepEqual(r.subidos.map((x) => x.nombre), ['HERRERÍA - Plano.pdf'], 'el nombre del que se va queda libre');
    assert.deepEqual(r.movidos, [{ id: 'viejo00000001', nombre: 'HERRERÍA - Plano.pdf' }]);
    const anteriores = drive.archivos.find((a) => a.name === 'ANTERIORES');
    assert.equal(anteriores.mimeType, CARPETA_DRIVE);
    assert.deepEqual(anteriores.parents, [CARPETA]);
    assert.deepEqual(drive.archivos.find((a) => a.id === 'viejo00000001').parents, [anteriores.id]);
    // Orden: primero el nuevo, luego la carpeta y el movimiento
    const orden = drive.llamadas.filter((l) => l[0] !== 'list').map((l) => l[0] === 'create' ? l[1] : 'mover');
    assert.deepEqual(orden, ['HERRERÍA - Plano.pdf', 'ANTERIORES', 'mover']);
});

test('«reemplaza a» usa la carpeta ANTERIORES que ya existe', async () => {
    const drive = driveDeMentira({
        hijos: [
            { id: 'carpetaAnteriores1', name: 'Anteriores', mimeType: CARPETA_DRIVE },
            { id: 'viejo00000002', name: 'MANUFACTURA - Lona.pdf', mimeType: 'application/pdf' }
        ]
    });
    const { piezas: p } = piezas(drive);
    const r = await S.subirProduccion({ proyecto: obra(), area: 'manufactura', archivos: [archivo('Lona v2.pdf')], reemplaza: ['viejo00000002'] }, p);
    assert.equal(r.movidos.length, 1);
    assert.equal(drive.archivos.filter((a) => a.mimeType === CARPETA_DRIVE).length, 1, 'no creó otra');
    assert.deepEqual(drive.archivos.find((a) => a.id === 'viejo00000002').parents, ['carpetaAnteriores1']);
});

test('«reemplaza a» de un archivo que no está en la carpeta (u otra carpeta): 400 y no sube ni mueve nada', async () => {
    const drive = driveDeMentira({ hijos: [{ id: 'carpetaAnteriores1', name: 'ANTERIORES', mimeType: CARPETA_DRIVE }] });
    const { hechos, piezas: p } = piezas(drive);
    for (const id of ['deOtraCarpeta001', 'carpetaAnteriores1']) {
        await assert.rejects(
            S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')], reemplaza: [id] }, p),
            (e) => e instanceof S.ErrorSubida && e.status === 400 && e.codigo === 'REEMPLAZA'
        );
    }
    assert.equal(drive.llamadas.filter((l) => l[0] !== 'list').length, 0);
    assert.equal(hechos.sincronizadas, 0);
});

test('si Drive no guarda ninguno: 502 y el anterior NO se mueve (la obra no se queda sin plano)', async () => {
    const drive = driveDeMentira({ hijos: [{ id: 'viejo00000001', name: 'HERRERÍA - Plano.pdf', mimeType: 'application/pdf' }], fallaCrear: () => true });
    const { hechos, piezas: p } = piezas(drive);
    await assert.rejects(
        S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('Plano.pdf')], reemplaza: ['viejo00000001'] }, p),
        (e) => e.status === 502 && /Drive no contestó/.test(e.message)
    );
    assert.deepEqual(drive.archivos.find((a) => a.id === 'viejo00000001').parents, [CARPETA]);
    assert.equal(hechos.sincronizadas, 0);
});

test('a medias: dice cuál no subió; si no se pudo mover el anterior, lo dice y sigue en la carpeta', async () => {
    const drive = driveDeMentira({
        hijos: [{ id: 'viejo00000001', name: 'HERRERÍA - Plano.pdf', mimeType: 'application/pdf' }],
        fallaCrear: (n) => n.includes('Malo'), fallaMover: true
    });
    const { piezas: p } = piezas(drive);
    const r = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('Bueno.pdf'), archivo('Malo.pdf')], reemplaza: ['viejo00000001'] }, p);
    assert.deepEqual(r.subidos.map((x) => x.nombre), ['HERRERÍA - Bueno.pdf']);
    assert.deepEqual(r.fallidos.map((x) => x.nombre), ['Malo.pdf']);
    assert.equal(r.sinMover.length, 1);
    assert.ok(r.notas.some((n) => /ANTERIORES/.test(n)));
    assert.ok(r.notas.some((n) => /No se subieron 1 archivo/.test(n)));
    assert.deepEqual(drive.archivos.find((a) => a.id === 'viejo00000001').parents, [CARPETA]);
});

test('sin carpeta 409; sin permiso de Drive 503 con el motivo en palabras; nada se escribe', async () => {
    const drive = driveDeMentira();
    await assert.rejects(
        S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')] }, piezas(drive, { buscarCarpeta: async () => null }).piezas),
        (e) => e.status === 409 && e.codigo === 'SIN_CARPETA'
    );
    const sinPermiso = async () => { throw new Error('Drive no está autorizado para subir archivos'); };
    await assert.rejects(
        S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')] }, piezas(drive, { escritura: sinPermiso }).piezas),
        (e) => e.status === 503 && /cuenta dueña/.test(e.message)
    );
    assert.equal(drive.llamadas.length, 0);
});

test('dos subidas a la misma obra a la vez: la segunda espera (409); la siguiente ya pasa', async () => {
    const drive = driveDeMentira();
    let soltar;
    const freno = new Promise((r) => { soltar = r; });
    const { piezas: p } = piezas(drive, { buscarCarpeta: async () => { await freno; return CARPETA; } });
    const primera = S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')] }, p);
    await assert.rejects(
        S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')] }, p),
        (e) => e.status === 409 && e.codigo === 'EN_CURSO'
    );
    soltar();
    await primera;
    const otra = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('B.pdf')] }, p);
    assert.equal(otra.subidos.length, 1);
});

test('notas: obra que no pasa por producción, sincronización que falla, aviso que no sale', async () => {
    const drive = driveDeMentira();
    const con = (sinc) => piezas(drive, { sincronizarAvisar: async () => sinc }).piezas;
    const directo = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')] },
        con({ sincronizado: true, avisado: false, resultado: { success: true, message: 'Proyecto MTO (no EXTENSIVO)' } }));
    assert.match(directo.notas[0], /no pasa por producción/);
    const falla = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('B.pdf')] },
        con({ sincronizado: false, avisado: false, resultado: null }));
    assert.match(falla.notas[0], /siguiente revisión/);
    const sinAviso = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('C.pdf')] },
        con({ sincronizado: true, avisado: false, resultado: { success: true, nuevos: { manufactura: [], herreria: ['x'] } } }));
    assert.match(sinAviso.notas[0], /aviso/);
});

test('sin carpeta guardada, la busca como siempre: por nombre dentro del mes de su renglón del Índice', async () => {
    const buscadas = [];
    const id = await S.carpetaDeLaObra({ nombre: 'OBRA', drive_folder_id: null, spreadsheet_row_id: 'NOVIEMBRE_12' },
        { buscar: async (n, mes) => { buscadas.push([n, mes]); return { id: 'encontrada0001' }; } });
    assert.equal(id, 'encontrada0001');
    assert.deepEqual(buscadas, [['OBRA', 'NOVIEMBRE']]);
    assert.equal(await S.carpetaDeLaObra({ nombre: 'OBRA', drive_folder_id: 'guardada000001' }, { buscar: async () => { throw new Error('no debía buscar'); } }), 'guardada000001');
});

// ---------- Sincronizar y avisar (como «Actualizar carpeta») ----------

test('sincronizarYAvisar: avisa lo nuevo de manufactura y herrería, y los tickets que alguien arrastró', async () => {
    const avisos = [];
    const tickets = [];
    const r = await S.sincronizarYAvisar({ nombre: 'OBRA' }, {
        sincronizar: async () => ({ success: true, nuevos: { manufactura: ['MANUFACTURA - Lona.pdf'], herreria: [], tickets: ['Ticket-1.pdf'] } }),
        avisarNuevos: async (d) => { avisos.push(d); return true; },
        avisarTicket: async (d) => { tickets.push(d); return true; }
    });
    assert.deepEqual(r.sincronizado, true);
    assert.deepEqual(r.avisado, true);
    assert.deepEqual(avisos, [{ proyecto: 'OBRA', manufactura: ['MANUFACTURA - Lona.pdf'], herreria: [] }]);
    assert.deepEqual(tickets, [{ proyecto: 'OBRA' }]);
});

test('sincronizarYAvisar nunca lanza: si Drive falla o el aviso no sale, lo dice', async () => {
    const falla = await S.sincronizarYAvisar({ nombre: 'OBRA' }, { sincronizar: async () => { throw new Error('caído'); } });
    assert.deepEqual(falla, { sincronizado: false, avisado: false, resultado: null });
    const sinCarpeta = await S.sincronizarYAvisar({ nombre: 'OBRA' }, { sincronizar: async () => ({ success: false, message: 'Carpeta no encontrada' }) });
    assert.equal(sinCarpeta.sincronizado, false);
    const avisoFalla = await S.sincronizarYAvisar({ nombre: 'OBRA' }, {
        sincronizar: async () => ({ success: true, nuevos: { manufactura: [], herreria: ['H.pdf'], tickets: [] } }),
        avisarNuevos: async () => { throw new Error('sin WhatsApp'); }
    });
    assert.equal(avisoFalla.sincronizado, true);
    assert.equal(avisoFalla.avisado, false);
    const nada = await S.sincronizarYAvisar({ nombre: 'OBRA' }, {
        sincronizar: async () => ({ success: true, nuevos: { manufactura: [], herreria: [], tickets: [] } }),
        avisarNuevos: async () => { throw new Error('no debía avisar'); }
    });
    assert.equal(nada.avisado, false);
});

// ---------- Sin avisos repetidos con la revisión de cada 10 minutos ----------

test('sincronizarYAvisar relee la obra antes de revisar Drive (compara contra su lista de hoy)', async () => {
    const orden = [];
    const proyecto = { nombre: 'OBRA', reload: async () => { orden.push('reload'); } };
    await S.sincronizarYAvisar(proyecto, { sincronizar: async () => { orden.push('sincronizar'); return { success: true, nuevos: { manufactura: [], herreria: [], tickets: [] } }; } });
    assert.deepEqual(orden, ['reload', 'sincronizar']);
});

test('la revisión de cada 10 minutos: encendida se salta la obra que se está subiendo y relee las demás; apagada, como siempre', async () => {
    const { ProduccionProyecto } = await import('../src/models/index.js');
    const googleDrive = (await import('../src/services/googleDrive.service.js')).default;
    const { sincronizarProyectosConDrive } = await import('../src/jobs/sincronizarDrive.job.js');
    const findAll = ProduccionProyecto.findAll;
    const sincronizar = googleDrive.sincronizarProyecto;
    const relecturas = [];
    const revisadas = [];
    const obraDe = (id) => ({ id, nombre: `OBRA ${id}`, reload: async () => { relecturas.push(id); } });
    ProduccionProyecto.findAll = async () => [obraDe(41), obraDe(42)];
    googleDrive.sincronizarProyecto = async (p) => { revisadas.push(p.id); return { success: true, nuevos: { manufactura: [], herreria: [], tickets: [] } }; };
    let soltar;
    const freno = new Promise((r) => { soltar = r; });
    try {
        // La obra 41 se está subiendo en este momento
        const subida = S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')] },
            piezas(driveDeMentira(), { buscarCarpeta: async () => { await freno; return CARPETA; } }).piezas);
        assert.equal(S.subidaEnCurso(41), true);

        bandera('1');
        await sincronizarProyectosConDrive({ limite: 50 });
        assert.deepEqual(revisadas, [42], 'se saltó la 41');
        assert.deepEqual(relecturas, [42]);

        revisadas.length = 0;
        relecturas.length = 0;
        bandera(undefined);
        await sincronizarProyectosConDrive({ limite: 50 });
        assert.deepEqual(revisadas, [41, 42], 'apagada revisa todas, como hoy');
        assert.deepEqual(relecturas, [], 'apagada no relee nada');

        soltar();
        await subida;
        assert.equal(S.subidaEnCurso(41), false);
    } finally {
        soltar();
        ProduccionProyecto.findAll = findAll;
        googleDrive.sincronizarProyecto = sincronizar;
    }
});

// ---------- Revisión de cada 10 minutos y subida: nunca las dos con la misma obra (hallazgo de la revisión del 3-dic) ----------

const unTurno = () => new Promise((r) => setImmediate(r));

test('si la revisión ya iba con la obra, la subida espera a que la suelte ANTES de escribir en Drive', async () => {
    const drive = driveDeMentira();
    const { hechos, piezas: p } = piezas(drive);
    const soltar = S.empezarRevision(41);
    assert.equal(S.revisionEnCurso(41), true);
    const subida = S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')] }, p);
    for (let i = 0; i < 5; i++) await unTurno();
    assert.equal(drive.llamadas.length, 0, 'no tocó Drive mientras la revisión seguía');
    assert.equal(hechos.sincronizadas, 0);
    assert.equal(S.subidaEnCurso(41), true, 'la revisión siguiente se la salta');
    soltar();
    soltar(); // dos veces no hace daño
    const r = await subida;
    assert.equal(S.revisionEnCurso(41), false);
    assert.deepEqual(r.subidos.map((x) => x.nombre), ['HERRERÍA - A.pdf']);
    assert.equal(hechos.sincronizadas, 1);
});

test('esperarRevision: sin revisión no espera; con una que no suelta, a lo más maxMs', async () => {
    const t0 = Date.now();
    await S.esperarRevision(77, 5000);
    assert.ok(Date.now() - t0 < 100);
    const soltar = S.empezarRevision(77);
    const t1 = Date.now();
    await S.esperarRevision(77, 50);
    assert.ok(Date.now() - t1 >= 45, 'esperó');
    assert.ok(Date.now() - t1 < 2000, 'pero no se quedó colgada');
    soltar();
});

test('la revisión de cada 10 minutos marca la obra mientras la revisa (encendida) y la suelta al terminar, aunque falle; apagada no marca nada', async () => {
    const { ProduccionProyecto } = await import('../src/models/index.js');
    const googleDrive = (await import('../src/services/googleDrive.service.js')).default;
    const { sincronizarProyectosConDrive } = await import('../src/jobs/sincronizarDrive.job.js');
    const findAll = ProduccionProyecto.findAll;
    const sincronizar = googleDrive.sincronizarProyecto;
    const marcadaDurante = [];
    const orden = [];
    ProduccionProyecto.findAll = async () => [
        { id: 41, nombre: 'OBRA 41', reload: async () => {} },
        { id: 43, nombre: 'OBRA 43', reload: async () => {} }
    ];
    let soltarDrive;
    const drivePausado = new Promise((r) => { soltarDrive = r; });
    googleDrive.sincronizarProyecto = async (p) => {
        marcadaDurante.push([p.id, S.revisionEnCurso(p.id)]);
        if (p.id === 41) { await drivePausado; orden.push('revisión terminó 41'); }
        if (p.id === 43) throw new Error('Drive caído');
        return { success: true, nuevos: { manufactura: [], herreria: [], tickets: [] } };
    };
    const drive = driveDeMentira();
    const original = drive.files.create;
    drive.files.create = async (args) => { orden.push('subida escribió en Drive'); return original(args); };
    try {
        bandera('1');
        const revision = sincronizarProyectosConDrive({ limite: 50 });
        for (let i = 0; i < 5; i++) await unTurno();
        assert.equal(S.revisionEnCurso(41), true);
        // Isa sube a la 41 justo cuando la revisión va con ella: espera
        const subida = S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('A.pdf')] }, piezas(drive).piezas);
        for (let i = 0; i < 5; i++) await unTurno();
        assert.equal(drive.llamadas.length, 0);
        soltarDrive();
        await subida;
        await revision;
        assert.deepEqual(orden, ['revisión terminó 41', 'subida escribió en Drive']);
        assert.deepEqual(marcadaDurante, [[41, true], [43, true]]);
        assert.equal(S.revisionEnCurso(41), false);
        assert.equal(S.revisionEnCurso(43), false, 'la soltó aunque Drive falló');

        marcadaDurante.length = 0;
        bandera(undefined);
        await sincronizarProyectosConDrive({ limite: 50 });
        assert.deepEqual(marcadaDurante, [[41, false], [43, false]], 'apagada no marca nada, como hoy');
    } finally {
        soltarDrive();
        ProduccionProyecto.findAll = findAll;
        googleDrive.sincronizarProyecto = sincronizar;
    }
});

test('nota: si otra revisión ya vio el PDF (nada nuevo y ya está en la lista), no dice que el aviso falló', async () => {
    const drive = driveDeMentira();
    const proyecto = obra();
    const { piezas: p } = piezas(drive, {
        // Como «Actualizar carpeta» a la vez: la lista de la obra ya trae el PDF subido y no queda nada nuevo que avisar
        sincronizarAvisar: async (pr) => {
            pr.archivos_herreria = drive.archivos.filter((a) => a.name.startsWith('HERRERÍA')).map((a) => ({ id: a.id, nombre: a.name }));
            return { sincronizado: true, avisado: false, resultado: { success: true, nuevos: { manufactura: [], herreria: [], tickets: [] } } };
        }
    });
    const r = await S.subirProduccion({ proyecto, area: 'herreria', archivos: [archivo('A.pdf')] }, p);
    assert.equal(r.notas.length, 1);
    assert.match(r.notas[0], /Otra revisión de Drive lo vio primero/);
    assert.doesNotMatch(r.notas[0], /No salió/);

    // Si no está en la lista, sí se dice que no salió el aviso
    const otra = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('B.pdf')] },
        piezas(drive, { sincronizarAvisar: async () => ({ sincronizado: true, avisado: false, resultado: { success: true, nuevos: { manufactura: [], herreria: [], tickets: [] } } }) }).piezas);
    assert.match(otra.notas[0], /No salió el aviso/);
});

test('«reemplaza a» solo mueve producción del área elegida: nunca el avance o el check de la tableta, el reporte diario, un ticket u otra área', async () => {
    const hijos = [
        { id: 'avance0000001', name: 'AVANCE DIA 2 - OBRA DE PRUEBA.pdf', mimeType: 'application/pdf' },
        { id: 'check00000001', name: 'CHECK DE INSTALACION - OBRA DE PRUEBA.pdf', mimeType: 'application/pdf' },
        { id: 'reporte000001', name: 'REPORTE DIARIO 3.pdf', mimeType: 'application/pdf' },
        { id: 'ticket0000001', name: 'Ticket-12.pdf', mimeType: 'application/pdf' },
        { id: 'calidad000001', name: 'CALIDAD - OBRA DE PRUEBA - 2026-12-01.pdf', mimeType: 'application/pdf' },
        { id: 'herreria00001', name: 'HERRERÍA - Base.pdf', mimeType: 'application/pdf' }
    ];
    const drive = driveDeMentira({ hijos });
    const { hechos, piezas: p } = piezas(drive);
    for (const h of hijos) {
        await assert.rejects(
            S.subirProduccion({ proyecto: obra(), area: 'manufactura', archivos: [archivo('Lona.pdf')], reemplaza: [h.id] }, p),
            (e) => e.status === 400 && e.codigo === 'REEMPLAZA' && e.message.includes(h.name),
            h.name
        );
    }
    assert.equal(drive.llamadas.filter((l) => l[0] !== 'list').length, 0, 'no subió ni movió nada');
    assert.equal(hechos.sincronizadas, 0);
    assert.ok(hijos.every((h) => drive.archivos.find((a) => a.id === h.id).parents[0] === CARPETA));
});

test('«reemplaza a» de un acceso directo: llega con el id del archivo al que apunta y se mueve el acceso directo (no el original)', async () => {
    const ATAJO = 'application/vnd.google-apps.shortcut';
    const drive = driveDeMentira({
        hijos: [
            { id: 'atajo00000001', name: 'HERRERÍA - Plano.pdf', mimeType: ATAJO, shortcutDetails: { targetId: 'original00001', targetMimeType: 'application/pdf' } },
            { id: 'atajoCarpeta1', name: 'HERRERÍA - Planos', mimeType: ATAJO, shortcutDetails: { targetId: 'carpetaAjena1', targetMimeType: CARPETA_DRIVE } }
        ]
    });
    const { piezas: p } = piezas(drive);
    // Como lo manda la ventana (id del original) y repetido con el id del atajo: se mueve una sola vez
    const r = await S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('Plano.pdf')], reemplaza: ['original00001', 'atajo00000001'] }, p);
    assert.deepEqual(r.movidos, [{ id: 'atajo00000001', nombre: 'HERRERÍA - Plano.pdf' }]);
    assert.deepEqual(r.subidos.map((x) => x.nombre), ['HERRERÍA - Plano.pdf'], 'el nombre del atajo que se va queda libre');
    const anteriores = drive.archivos.find((a) => a.name === 'ANTERIORES');
    assert.deepEqual(drive.archivos.find((a) => a.id === 'atajo00000001').parents, [anteriores.id]);
    assert.equal(drive.llamadas.filter((l) => l[0] === 'mover').length, 1);
    // Un acceso directo a una carpeta nunca se reemplaza
    await assert.rejects(
        S.subirProduccion({ proyecto: obra(), area: 'herreria', archivos: [archivo('Otro.pdf')], reemplaza: ['carpetaAjena1'] }, p),
        (e) => e.status === 400 && e.codigo === 'REEMPLAZA'
    );
});

test('hijosDeCarpeta pide también shortcutDetails a Drive', async () => {
    let pedido = null;
    await S.hijosDeCarpeta({ files: { list: async (args) => { pedido = args; return { data: { files: [] } }; } } }, CARPETA);
    assert.match(pedido.fields, /shortcutDetails/);
});
