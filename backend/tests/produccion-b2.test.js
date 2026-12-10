/**
 * N.º 38 de la junta con Isa del 5-dic-2026 · la producción de las obras de 2027 en Backblaze B2 (TALLER_PRODUCCION_B2).
 *
 * Desde el 1-ene-2027 no hay carpetas 2027 en Drive: sin esto, «Subir producción» de una obra de 2027 falla con «sin
 * carpeta». Aquí se prueba, con un B2 de mentira en memoria (sin red, sin llaves de verdad, sin base):
 *   - APAGADA = como hoy: ninguna obra va a B2, la revisión de Drive no llama a B2 y las respuestas no cambian;
 *   - qué obra es de 2027 (OPE_, ÍNDICE de 2027, a mano desde el 2027-01-01) y que las de 2026 siguen en Drive;
 *   - subir (nombre con el área, sin pisar), «reemplaza a…» (copia a ANTERIORES y luego quita), errores en palabras;
 *   - la revisión de cada 10 minutos (listas, avisos de lo nuevo, primera vez solo lo reciente, B2 caído no borra nada,
 *     carpeta de Drive que Operación le ligó se suma);
 *   - quien lo lee: la terminal, la ventana de la obra y Carla, siempre por el servidor (solo archivos de la carpeta de
 *     ESA obra; la terminal, solo con su código propio y solo los de su lista).
 * Correr:  cd backend && npm test
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug', 'warn']) console[m] = () => {};
console.error = () => {};
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';

const B = await import('../src/services/produccionB2.service.js');
const S = await import('../src/services/subirProduccion.service.js');
const G = await import('../src/services/googleDrive.service.js');
const { ProduccionProyecto } = await import('../src/models/index.js');
const C = await import('../src/controllers/produccion.controller.js');
const D = await import('../src/routes/sistemas/documentosProduccion.js');
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');

const VARIABLES = ['TALLER_PRODUCCION_B2', 'TALLER_B2_KEY_ID', 'TALLER_B2_KEY', 'TALLER_B2_BUCKET', 'TALLER_B2_ENDPOINT', 'TALLER_B2_PREFIJO'];
// Llaves inventadas para la prueba (no son de nadie)
const ENV = {
    TALLER_PRODUCCION_B2: '1',
    TALLER_B2_KEY_ID: 'CLAVEPRUEBA0001',
    TALLER_B2_KEY: 'secretoDePruebaNoEsDeNadie',
    TALLER_B2_BUCKET: 'bucket-prueba',
    TALLER_B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com'
};
const guardadas = Object.fromEntries(VARIABLES.map((k) => [k, process.env[k]]));
const fetchOriginal = globalThis.fetch;
const findByPkOriginal = ProduccionProyecto.findByPk;
const sincronizarOriginal = G.default.sincronizarProyecto;
const ponerEnv = (env) => { for (const k of VARIABLES) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; } };
beforeEach(() => { ponerEnv({}); B._olvidarAvisos(); });
afterEach(() => {
    ponerEnv(guardadas);
    globalThis.fetch = fetchOriginal;
    ProduccionProyecto.findByPk = findByPkOriginal;
    G.default.sincronizarProyecto = sincronizarOriginal;
});

const PDF = (texto = 'plano') => Buffer.from(`%PDF-1.4\n% ${texto}\n%%EOF\n`);
const CARPETA = 'taller/produccion/OPE_ped41/';

// ---------- B2 de mentira (API de S3 en memoria) ----------

const escaparXml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const crearB2DeMentira = ({ porPagina = 1000 } = {}) => {
    const objetos = new Map();
    const llamadas = [];
    let falla = null;
    const pedir = async (url, { method, headers = {}, body } = {}) => {
        assert.match(headers.Authorization, /^AWS4-HMAC-SHA256 Credential=CLAVEPRUEBA0001\/\d{8}\/us-west-004\/s3\/aws4_request, /);
        assert.ok(!JSON.stringify(headers).includes(ENV.TALLER_B2_KEY), 'la llave secreta nunca viaja');
        const u = new URL(url);
        assert.equal(u.host, 's3.us-west-004.backblazeb2.com');
        const partes = u.pathname.split('/');
        assert.equal(decodeURIComponent(partes[1]), 'bucket-prueba');
        const clave = partes.slice(2).map(decodeURIComponent).join('/');
        llamadas.push({ metodo: method, clave, copia: headers['x-amz-copy-source'] || null });
        const f = falla?.(method, clave);
        if (f) return new Response(`<Error><Code>PruebaFalla</Code></Error>`, { status: f });
        if (method === 'GET' && !clave) {
            const prefijo = u.searchParams.get('prefix') || '';
            const desde = Number(u.searchParams.get('continuation-token') || 0);
            const todas = [...objetos.keys()].filter((k) => k.startsWith(prefijo)).sort();
            const pagina = todas.slice(desde, desde + porPagina);
            const mas = desde + porPagina < todas.length;
            const xml = `<?xml version="1.0"?><ListBucketResult>${pagina.map((k) => `<Contents><Key>${escaparXml(k)}</Key>`
                + `<LastModified>${objetos.get(k).modificado}</LastModified><Size>${objetos.get(k).cuerpo.length}</Size></Contents>`).join('')}`
                + `<IsTruncated>${mas}</IsTruncated>${mas ? `<NextContinuationToken>${desde + porPagina}</NextContinuationToken>` : ''}</ListBucketResult>`;
            return new Response(xml, { status: 200 });
        }
        if (method === 'PUT' && headers['x-amz-copy-source']) {
            const origen = decodeURIComponent(headers['x-amz-copy-source']).replace(/^\/bucket-prueba\//, '');
            if (!objetos.has(origen)) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
            objetos.set(clave, { ...objetos.get(origen), modificado: new Date().toISOString() });
            return new Response('<CopyObjectResult/>', { status: 200 });
        }
        if (method === 'PUT') {
            objetos.set(clave, { cuerpo: Buffer.from(body), tipo: headers['content-type'], modificado: new Date().toISOString(), meta: { ...headers } });
            return new Response('', { status: 200 });
        }
        if (method === 'DELETE') { objetos.delete(clave); return new Response(null, { status: 204 }); }
        if (method === 'GET') {
            const o = objetos.get(clave);
            if (!o) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
            return new Response(o.cuerpo, { status: 200, headers: { 'content-type': o.tipo, 'content-length': String(o.cuerpo.length) } });
        }
        return new Response('', { status: 400 });
    };
    const poner = (clave, cuerpo = PDF(clave), modificado = '2027-01-10T15:00:00.000Z') =>
        objetos.set(clave, { cuerpo, tipo: 'application/pdf', modificado });
    return { objetos, llamadas, pedir, poner, fallar: (fn) => { falla = fn; } };
};
const clienteDe = (b2, env = ENV) => B.crearClienteB2(B.configB2(env), { pedir: b2.pedir });

const obra = (extra = {}) => {
    const p = {
        id: 41, nombre: 'OBRA DE PRUEBA', spreadsheet_row_id: 'OPE_ped41', fecha_entrada: '2027-01-04', drive_folder_id: null,
        drive_sync_at: new Date('2027-01-05T10:00:00Z'), archivos_manufactura: [], archivos_herreria: [], archivos_ticket: [],
        tipo_proyecto: 'A', es_extensivo: false, es_premium: false, activo: true, tiene_manufactura: false, tiene_herreria: false,
        ...extra
    };
    p.cambios = [];
    p.update = async (d) => { Object.assign(p, d); p.cambios.push(d); return p; };
    p.reload = async () => p;
    return p;
};
// El id de B2 lleva la versión (LastModified) del objeto: MOD es la que `poner` le da si no se dice otra
const MOD = '2027-01-10T15:00:00.000Z';
const idDe = (relativo, modificado = MOD, proyectoId = 41) => B.idB2(proyectoId, relativo, modificado);
const leerTodo = async (stream) => { const t = []; for await (const c of stream) t.push(Buffer.from(c)); return Buffer.concat(t); };

// ---------- bandera y variables ----------

test('la bandera viene apagada; se enciende con 1, true, si, sí, on o encendida', () => {
    assert.equal(B.produccionB2Encendida({}), false);
    for (const v of ['', '0', 'no', 'off', 'apagada']) assert.equal(B.produccionB2Encendida({ TALLER_PRODUCCION_B2: v }), false, v);
    for (const v of ['1', 'true', 'si', 'sí', 'ON', ' encendida ']) assert.equal(B.produccionB2Encendida({ TALLER_PRODUCCION_B2: v }), true, v);
});

test('variables: qué falta (solo nombres), la región sale del endpoint y el prefijo tiene su valor por omisión', () => {
    const sin = B.configB2({});
    assert.equal(sin.completa, false);
    assert.deepEqual(sin.faltan, ['TALLER_B2_KEY_ID', 'TALLER_B2_KEY', 'TALLER_B2_BUCKET', 'TALLER_B2_ENDPOINT']);
    const con = B.configB2(ENV);
    assert.equal(con.completa, true);
    assert.equal(con.host, 's3.us-west-004.backblazeb2.com');
    assert.equal(con.protocolo, 'https');
    assert.equal(con.region, 'us-west-004');
    assert.equal(con.prefijo, 'taller/produccion');
    assert.equal(B.configB2({ ...ENV, TALLER_B2_ENDPOINT: 's3.eu-central-003.backblazeb2.com/' }).region, 'eu-central-003');
    assert.equal(B.configB2({ ...ENV, TALLER_B2_PREFIJO: '/3g/taller-2027/' }).prefijo, '3g/taller-2027');
    for (const malo of ['../fuera', 'a//b', 'con espacio', 'x/./y']) {
        assert.equal(B.configB2({ ...ENV, TALLER_B2_PREFIJO: malo }).prefijo, 'taller/produccion', malo);
    }
    const raro = B.configB2({ ...ENV, TALLER_B2_ENDPOINT: 'https://host raro/x', TALLER_B2_BUCKET: 'no valido!' });
    assert.equal(raro.completa, false);
    assert.deepEqual(raro.faltan.sort(), ['TALLER_B2_BUCKET', 'TALLER_B2_ENDPOINT']);
    assert.deepEqual(B.estadoConfigB2(ENV), { completa: true, faltan: [] });
    assert.ok(!JSON.stringify(B.estadoConfigB2(ENV)).includes('secreto'));
});

test('/salud: TALLER_PRODUCCION_B2 sale apagada por omisión (solo nombre y si está encendida)', async () => {
    const lista = await banderasPlanta();
    assert.deepEqual(lista.find((b) => b.nombre === 'TALLER_PRODUCCION_B2'), { nombre: 'TALLER_PRODUCCION_B2', encendida: false });
    process.env.TALLER_PRODUCCION_B2 = '1';
    assert.equal((await banderasPlanta()).find((b) => b.nombre === 'TALLER_PRODUCCION_B2').encendida, true);
});

// ---------- qué obra es de 2027 ----------

test('obra de 2027: la de Operación (OPE_), la de un ÍNDICE de 2027 y la creada a mano desde el 2027-01-01; las de 2026 no', () => {
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: 'OPE_ck123' }), true);
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: '2027-ENERO_12' }), true);
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: '2028-MARZO_3' }), true);
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: 'ENERO_12', fecha_entrada: '2027-01-20' }), false, '«MES_fila» es del ÍNDICE 2026');
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: 'DICIEMBRE_40' }), false);
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: 'algo-raro', fecha_entrada: '2027-02-01' }), false, 'llave rara: como hoy');
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: null, fecha_entrada: '2027-01-01' }), true);
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: '', fecha_entrada: new Date('2027-03-01T00:00:00Z') }), true);
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: null, fecha_entrada: '2026-12-31' }), false);
    assert.equal(B.esObraDe2027({ spreadsheet_row_id: null, fecha_entrada: null }), false);
    assert.equal(B.esObraDe2027(null), false);
    // Apagada, ninguna va a B2
    assert.equal(B.vaAB2({ spreadsheet_row_id: 'OPE_ck123' }, {}), false);
    assert.equal(B.vaAB2({ spreadsheet_row_id: 'OPE_ck123' }, ENV), true);
    assert.equal(B.vaAB2({ spreadsheet_row_id: 'ENERO_12' }, ENV), false);
});

test('la carpeta de la obra en B2 lleva su llave; sin llave, su id. Los ids de B2 no se confunden con los de Drive', () => {
    const cfg = B.configB2(ENV);
    assert.equal(B.carpetaB2({ id: 41, spreadsheet_row_id: 'OPE_ped41' }, cfg), CARPETA);
    assert.equal(B.carpetaB2({ id: 41, spreadsheet_row_id: '2027-ENERO_12' }, cfg), 'taller/produccion/2027-ENERO_12/');
    assert.equal(B.carpetaB2({ id: 77, spreadsheet_row_id: null }, cfg), 'taller/produccion/obra-77/');
    const id = B.idB2(41, 'HERRERÍA - Plano.pdf');
    assert.match(id, /^b2_41_[a-f0-9]{24}$/);
    assert.deepEqual(B.leerIdB2(id), { proyectoId: 41, huella: id.slice(6) });
    assert.equal(B.idB2(41, 'HERRERÍA - Plano.pdf'), id, 'el mismo lugar da el mismo id (así se sabe qué es nuevo)');
    assert.notEqual(B.idB2(41, 'HERRERÍA - Plano.pdf', MOD), B.idB2(41, 'HERRERÍA - Plano.pdf', '2027-01-11T09:00:00.000Z'),
        'otra versión del mismo nombre, otro id');
    assert.notEqual(B.idB2(41, 'ANTERIORES/HERRERÍA - Plano.pdf'), id);
    assert.equal(B.leerIdB2('1AbCdEfGhIjKlMnOp'), null, 'un id de Drive no es de B2');
    assert.equal(B.leerIdB2('b2_41_xyz'), null);
});

// ---------- el cliente ----------

test('cliente: sube con su tipo, lista por páginas (con & en el nombre), copia, borra y lee', async () => {
    const b2 = crearB2DeMentira({ porPagina: 2 });
    const c = clienteDe(b2);
    await c.subir(`${CARPETA}MANUFACTURA - Lona & tubo.pdf`, PDF('a'), { meta: { origen: 'taller-subir-produccion', area: 'manufactura', quien: 'Diseñó Ñandú' } });
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`);
    b2.poner(`${CARPETA}ANTERIORES/HERRERÍA - Viejo.pdf`);
    const guardado = b2.objetos.get(`${CARPETA}MANUFACTURA - Lona & tubo.pdf`);
    assert.equal(guardado.tipo, 'application/pdf');
    assert.equal(guardado.meta['x-amz-meta-quien'], 'Diseno Nandu', 'los metadatos van en ASCII');
    const lista = await c.listar(CARPETA);
    assert.deepEqual(lista.map((o) => o.clave).sort(), [
        `${CARPETA}ANTERIORES/HERRERÍA - Viejo.pdf`, `${CARPETA}HERRERÍA - Base.pdf`, `${CARPETA}MANUFACTURA - Lona & tubo.pdf`
    ].sort());
    assert.equal(b2.llamadas.filter((l) => l.metodo === 'GET' && !l.clave).length, 2, 'dos páginas');
    await c.copiar(`${CARPETA}HERRERÍA - Base.pdf`, `${CARPETA}ANTERIORES/HERRERÍA - Base.pdf`);
    await c.borrar(`${CARPETA}HERRERÍA - Base.pdf`);
    assert.ok(b2.objetos.has(`${CARPETA}ANTERIORES/HERRERÍA - Base.pdf`));
    assert.ok(!b2.objetos.has(`${CARPETA}HERRERÍA - Base.pdf`));
    const leido = await c.leer(`${CARPETA}MANUFACTURA - Lona & tubo.pdf`);
    assert.equal((await leerTodo(leido.stream)).toString(), PDF('a').toString());
    assert.equal(leido.tipo, 'application/pdf');
    assert.equal(c.ligaFirmada, undefined, 'no hay ligas firmadas: todo se lee por el servidor');
});

test('cliente: un error de B2 llega en palabras (código HTTP y de S3), nunca con la firma', async () => {
    const b2 = crearB2DeMentira();
    b2.fallar(() => 403);
    const c = clienteDe(b2);
    await assert.rejects(c.listar(CARPETA), (e) => e instanceof B.ErrorB2 && e.status === 403 && e.codigo === 'PruebaFalla'
        && e.message === 'B2 respondió 403 (PruebaFalla)');
    const caido = B.crearClienteB2(B.configB2(ENV), { pedir: async () => { throw new Error('ECONNRESET'); } });
    await assert.rejects(caido.borrar('x'), (e) => e.codigo === 'RED' && /ECONNRESET/.test(e.message));
});

test('listarObraB2: lo suelto cuenta; lo de ANTERIORES aparte; más abajo y lo de otra obra no', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`);
    b2.poner(`${CARPETA}ANTERIORES/HERRERÍA - Viejo.pdf`);
    b2.poner(`${CARPETA}ANTERIORES/más/abajo.pdf`);
    b2.poner(`${CARPETA}OTRA/cosa.pdf`);
    b2.poner('taller/produccion/OPE_ped4100/MANUFACTURA - De otra obra.pdf');
    const r = await B.listarObraB2(obra(), { cfg: B.configB2(ENV), cliente: clienteDe(b2) });
    assert.equal(r.carpeta, CARPETA);
    assert.deepEqual(r.sueltos.map((o) => o.nombre), ['HERRERÍA - Base.pdf']);
    assert.deepEqual(r.anteriores.map((o) => [o.nombre, o.relativo]), [['HERRERÍA - Viejo.pdf', 'ANTERIORES/HERRERÍA - Viejo.pdf']]);
});

// ---------- subir ----------

const archivo = (originalname, texto = originalname) => ({ originalname, buffer: PDF(texto), size: PDF(texto).length });
const espiaSinc = (resultado = { sincronizado: true, avisado: true, resultado: { success: true, nuevos: { manufactura: [], herreria: ['x'] } } }) => {
    const llamadas = [];
    const fn = async (p) => { llamadas.push(p.id); return resultado; };
    fn.llamadas = llamadas;
    return fn;
};

test('subir a B2: el nombre lleva el área, no pisa uno igual, y luego revisa la obra y avisa (como en Drive)', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`);
    const sinc = espiaSinc();
    let cache = 0;
    const r = await S.subirAB2({ proyecto: obra(), area: 'herreria', archivos: [archivo('Base.pdf'), archivo('Herrería - Ajuste.pdf')], quien: 'DISEÑO' },
        { env: ENV, cliente: clienteDe(b2), sincronizarAvisar: sinc, olvidarCache: () => { cache++; } });
    assert.deepEqual(r.subidos.map((s) => s.nombre), ['HERRERÍA - Base (2).pdf', 'HERRERÍA - Ajuste.pdf']);
    assert.deepEqual(r.subidos.map((s) => s.id), ['HERRERÍA - Base (2).pdf', 'HERRERÍA - Ajuste.pdf']
        .map((n) => idDe(n, b2.objetos.get(`${CARPETA}${n}`).modificado)), 'el id de lo subido lleva su versión');
    assert.equal(r.almacen, 'b2');
    assert.equal(r.carpetaId, null);
    assert.deepEqual([r.fallidos, r.movidos, r.sinMover, r.notas], [[], [], [], []]);
    assert.equal(r.sincronizado, true);
    assert.equal(r.avisado, true);
    assert.deepEqual(sinc.llamadas, [41]);
    assert.equal(cache, 1);
    assert.ok(b2.objetos.has(`${CARPETA}HERRERÍA - Base.pdf`), 'el que ya estaba no se toca');
    assert.equal(b2.objetos.get(`${CARPETA}HERRERÍA - Ajuste.pdf`).meta['x-amz-meta-area'], 'herreria');
    assert.equal(G.clasificarNombrePDF('HERRERÍA - Base (2).pdf'), 'herreria');
});

test('«reemplaza a…» en B2 con el mismo nombre: primero copia el anterior a ANTERIORES (sin pisar otro) y luego el nuevo va en su lugar', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`, PDF('vieja'));
    b2.poner(`${CARPETA}ANTERIORES/HERRERÍA - Base.pdf`, PDF('más vieja'));
    const id = idDe('HERRERÍA - Base.pdf');
    const r = await S.subirAB2({ proyecto: obra(), area: 'herreria', archivos: [archivo('Base.pdf', 'nueva')], reemplaza: [id, id] },
        { env: ENV, cliente: clienteDe(b2), sincronizarAvisar: espiaSinc(), olvidarCache: () => {} });
    assert.deepEqual(r.subidos.map((s) => s.nombre), ['HERRERÍA - Base.pdf'], 'el nombre del que se va queda libre');
    assert.deepEqual(r.movidos, [{ id, nombre: 'HERRERÍA - Base.pdf' }]);
    assert.equal(b2.objetos.get(`${CARPETA}HERRERÍA - Base.pdf`).cuerpo.toString(), PDF('nueva').toString());
    assert.equal(b2.objetos.get(`${CARPETA}ANTERIORES/HERRERÍA - Base (2).pdf`).cuerpo.toString(), PDF('vieja').toString());
    assert.equal(b2.objetos.get(`${CARPETA}ANTERIORES/HERRERÍA - Base.pdf`).cuerpo.toString(), PDF('más vieja').toString());
    const orden = b2.llamadas.filter((l) => l.metodo !== 'GET').map((l) => l.metodo + (l.copia ? '-copia' : ''));
    assert.deepEqual(orden, ['PUT-copia', 'PUT'], 'primero la copia del anterior y luego el nuevo en su lugar (nunca se borra el nuevo)');
});

test('«reemplaza a…» en B2 con otro nombre: primero lo nuevo, luego la copia a ANTERIORES y al final se quita', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}MANUFACTURA - Lona v1.pdf`, PDF('v1'));
    const id = idDe('MANUFACTURA - Lona v1.pdf');
    const r = await S.subirAB2({ proyecto: obra(), area: 'manufactura', archivos: [archivo('Lona v2.pdf', 'v2')], reemplaza: [id] },
        { env: ENV, cliente: clienteDe(b2), sincronizarAvisar: espiaSinc(), olvidarCache: () => {} });
    assert.deepEqual(r.subidos.map((s) => s.nombre), ['MANUFACTURA - Lona v2.pdf']);
    assert.deepEqual(r.movidos, [{ id, nombre: 'MANUFACTURA - Lona v1.pdf' }]);
    assert.deepEqual([...b2.objetos.keys()].sort(), [`${CARPETA}ANTERIORES/MANUFACTURA - Lona v1.pdf`, `${CARPETA}MANUFACTURA - Lona v2.pdf`]);
    const orden = b2.llamadas.filter((l) => l.metodo !== 'GET').map((l) => l.metodo + (l.copia ? '-copia' : ''));
    assert.deepEqual(orden, ['PUT', 'PUT-copia', 'DELETE']);
});

test('«reemplaza a…» en B2: si el nuevo no llega, el anterior se queda intacto y su copia sobrante se quita; si la copia falla, el nuevo va con otro nombre', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`, PDF('vieja'));
    const id = idDe('HERRERÍA - Base.pdf');
    b2.fallar((m, clave) => (m === 'PUT' && clave === `${CARPETA}HERRERÍA - Base.pdf` ? 500 : null));
    await assert.rejects(S.subirAB2({ proyecto: obra(), area: 'herreria', archivos: [archivo('Base.pdf', 'nueva')], reemplaza: [id] },
        { env: ENV, cliente: clienteDe(b2), sincronizarAvisar: espiaSinc(), olvidarCache: () => {} }), (e) => e.status === 502);
    assert.deepEqual([...b2.objetos.keys()], [`${CARPETA}HERRERÍA - Base.pdf`]);
    assert.equal(b2.objetos.get(`${CARPETA}HERRERÍA - Base.pdf`).cuerpo.toString(), PDF('vieja').toString());

    const sinCopia = crearB2DeMentira();
    sinCopia.poner(`${CARPETA}HERRERÍA - Base.pdf`, PDF('vieja'));
    sinCopia.fallar((m, clave) => (clave.includes('/ANTERIORES/') ? 500 : null));
    const r = await S.subirAB2({ proyecto: obra(), area: 'herreria', archivos: [archivo('Base.pdf', 'nueva')], reemplaza: [id] },
        { env: ENV, cliente: clienteDe(sinCopia), sincronizarAvisar: espiaSinc(), olvidarCache: () => {} });
    assert.deepEqual(r.subidos.map((s) => s.nombre), ['HERRERÍA - Base (2).pdf']);
    assert.equal(r.movidos.length, 0);
    assert.deepEqual(r.sinMover.map((x) => x.nombre), ['HERRERÍA - Base.pdf']);
    assert.equal(sinCopia.objetos.get(`${CARPETA}HERRERÍA - Base.pdf`).cuerpo.toString(), PDF('vieja').toString());
    assert.ok(r.notas.some((n) => /No se pudo pasar el anterior a ANTERIORES/.test(n)));
});

test('«reemplaza a…» en B2: de otra área, de ANTERIORES o que ya no está = 400 sin subir nada', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}MANUFACTURA - Lona.pdf`);
    b2.poner(`${CARPETA}ANTERIORES/HERRERÍA - Viejo.pdf`);
    const casos = [idDe('MANUFACTURA - Lona.pdf'), idDe('ANTERIORES/HERRERÍA - Viejo.pdf'), idDe('No está.pdf'), idDe('MANUFACTURA - Lona.pdf', MOD, 99),
        B.idB2(41, 'MANUFACTURA - Lona.pdf', '2026-12-01T00:00:00.000Z')];
    for (const id of casos) {
        await assert.rejects(S.subirAB2({ proyecto: obra(), area: 'herreria', archivos: [archivo('X.pdf')], reemplaza: [id] },
            { env: ENV, cliente: clienteDe(b2), sincronizarAvisar: espiaSinc(), olvidarCache: () => {} }),
        (e) => e instanceof S.ErrorSubida && e.status === 400 && e.codigo === 'REEMPLAZA');
    }
    assert.equal(b2.llamadas.filter((l) => l.metodo !== 'GET').length, 0);
});

test('subir a B2: sin variables 503, B2 caído 502 (nada se escribe), a medias dice cuál; si no se pudo pasar a ANTERIORES lo dice', async () => {
    const sinVariables = S.subirAB2({ proyecto: obra(), area: 'manufactura', archivos: [archivo('Lona.pdf')] },
        { env: { TALLER_PRODUCCION_B2: '1' }, sincronizarAvisar: espiaSinc() });
    await assert.rejects(sinVariables, (e) => e.status === 503 && e.codigo === 'SIN_B2' && !/TALLER_B2/.test(e.message));

    const caido = crearB2DeMentira();
    caido.fallar(() => 500);
    await assert.rejects(S.subirAB2({ proyecto: obra(), area: 'manufactura', archivos: [archivo('Lona.pdf')] },
        { env: ENV, cliente: clienteDe(caido), sincronizarAvisar: espiaSinc() }), (e) => e.status === 502 && e.codigo === 'B2');

    const medias = crearB2DeMentira();
    medias.poner(`${CARPETA}MANUFACTURA - Vieja.pdf`);
    medias.fallar((m, clave) => (m === 'PUT' && clave.endsWith('Mala.pdf') ? 500 : m === 'DELETE' ? 500 : null));
    const r = await S.subirAB2({
        proyecto: obra(), area: 'manufactura', archivos: [archivo('Buena.pdf'), archivo('Mala.pdf')], reemplaza: [idDe('MANUFACTURA - Vieja.pdf')]
    }, { env: ENV, cliente: clienteDe(medias), sincronizarAvisar: espiaSinc(), olvidarCache: () => {} });
    assert.deepEqual(r.subidos.map((s) => s.nombre), ['MANUFACTURA - Buena.pdf']);
    assert.deepEqual(r.fallidos, [{ nombre: 'Mala.pdf', motivo: 'B2 respondió 500 (PruebaFalla)' }]);
    assert.equal(r.movidos.length, 0);
    assert.match(r.sinMover[0].motivo, /ya hay copia en ANTERIORES/);
    assert.ok(medias.objetos.has(`${CARPETA}MANUFACTURA - Vieja.pdf`), 'si no se pudo quitar, sigue en la carpeta');
    assert.ok(r.notas.some((n) => /No se pudo pasar el anterior a ANTERIORES/.test(n)));
    assert.ok(r.notas.includes('No se subieron 1 archivo.'));

    const sinRevisar = await S.subirAB2({ proyecto: obra(), area: 'manufactura', archivos: [archivo('Otra.pdf')] },
        { env: ENV, cliente: clienteDe(crearB2DeMentira()), sincronizarAvisar: espiaSinc({ sincronizado: false, avisado: false, resultado: null }), olvidarCache: () => {} });
    assert.match(sinRevisar.notas[0], /siguiente revisión/);
});

test('subirProduccion: una obra de 2027 con la bandera va a B2 (con el candado de siempre); si no, a Drive como hoy', async () => {
    const llamadasB2 = [];
    const drive = [];
    const piezas = {
        esperarLaRevision: async () => {},
        subirB2: async (datos) => { llamadasB2.push(datos.proyecto.id); return { subidos: [{}], movidos: [] }; },
        escritura: async () => { drive.push('escritura'); throw new Error('sin Drive en la prueba'); },
        buscarCarpeta: async () => { drive.push('carpeta'); return null; }
    };
    const datos = { proyecto: obra(), area: 'manufactura', archivos: [archivo('Lona.pdf')] };
    // Apagada (process.env sin la bandera): Drive como siempre (409 sin carpeta), B2 nunca
    await assert.rejects(S.subirProduccion(datos, piezas), (e) => e.status === 409 && e.codigo === 'SIN_CARPETA');
    assert.deepEqual([llamadasB2, drive], [[], ['carpeta']]);
    // Encendida: la obra de 2027 va a B2 y no toca Drive
    process.env.TALLER_PRODUCCION_B2 = '1';
    await S.subirProduccion(datos, piezas);
    assert.deepEqual([llamadasB2, drive], [[41], ['carpeta']]);
    // Encendida, pero una obra de 2026: Drive
    await assert.rejects(S.subirProduccion({ ...datos, proyecto: obra({ id: 42, spreadsheet_row_id: 'ENERO_7' }) }, piezas), (e) => e.status === 409);
    assert.deepEqual([llamadasB2, drive], [[41], ['carpeta', 'carpeta']]);
    // El candado de siempre: mientras sube, otra subida a la misma obra espera (409)
    let soltar;
    const lenta = S.subirProduccion(datos, { ...piezas, subirB2: () => new Promise((r) => { soltar = r; }) });
    await assert.rejects(S.subirProduccion(datos, piezas), (e) => e.codigo === 'EN_CURSO');
    soltar({ subidos: [] });
    await lenta;
});

test('validarSubida acepta un id de B2 en «reemplaza a…»', () => {
    const id = B.idB2(41, 'HERRERÍA - Base.pdf');
    const r = S.validarSubida({ area: 'herreria', archivos: [archivo('X.pdf')], reemplaza: id });
    assert.deepEqual(r.reemplaza, [id]);
});

// ---------- la revisión de cada 10 minutos ----------

test('revisión de una obra de 2027: guarda sus listas con la regla de siempre y avisa solo lo nuevo', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}MANUFACTURA - Lona.pdf`);
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`);
    b2.poner(`${CARPETA}AVANCE DIA 1 - Obra.pdf`);
    b2.poner(`${CARPETA}CALIDAD - OBRA - 2027-01-09.pdf`);
    b2.poner(`${CARPETA}notas.txt`);
    b2.poner(`${CARPETA}ANTERIORES/HERRERÍA - Viejo.pdf`);
    const p = obra({ archivos_manufactura: [{ id: idDe('MANUFACTURA - Lona.pdf'), nombre: 'MANUFACTURA - Lona.pdf', almacen: 'b2' }] });
    const r = await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    assert.equal(r.success, true);
    assert.deepEqual(r.nuevos, { manufactura: [], herreria: ['HERRERÍA - Base.pdf'], tickets: [] });
    assert.equal(p.tiene_manufactura, true);
    assert.equal(p.tiene_herreria, true);
    assert.deepEqual(p.archivos_herreria, [{
        id: idDe('HERRERÍA - Base.pdf'), nombre: 'HERRERÍA - Base.pdf', link: null, linkDescarga: null,
        tamaño: PDF(`${CARPETA}HERRERÍA - Base.pdf`).length, creado: '2027-01-10T15:00:00.000Z', almacen: 'b2', clave: 'HERRERÍA - Base.pdf'
    }]);
    assert.deepEqual(p.archivos_manufactura.map((a) => a.nombre), ['MANUFACTURA - Lona.pdf'], 'el avance y el de calidad no son producción');
    assert.equal(p.drive_folder_id, null, 'la obra sigue sin carpeta de Drive');
    assert.ok(p.drive_sync_at instanceof Date);
    // La siguiente vuelta ya no avisa lo mismo
    const otra = await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    assert.deepEqual(otra.nuevos, { manufactura: [], herreria: [], tickets: [] });
});

test('revisión de una obra de 2027 sin carpeta de Drive: la primera vez solo avisa lo de las últimas 48 h, y no la repite', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}MANUFACTURA - Viejo.pdf`, PDF('v'), '2026-01-01T00:00:00.000Z');
    b2.poner(`${CARPETA}MANUFACTURA - Nuevo.pdf`, PDF('n'), new Date().toISOString());
    const p = obra({ drive_sync_at: null });
    const r1 = await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    assert.deepEqual(r1.nuevos.manufactura, ['MANUFACTURA - Nuevo.pdf']);
    const r2 = await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    assert.deepEqual(r2.nuevos.manufactura, [], 'sin carpeta de Drive no se queda «en primera vez» para siempre');
});

test('revisión: si B2 falla o faltan variables, NO se tocan sus listas (la terminal se queda con sus planos)', async () => {
    const b2 = crearB2DeMentira();
    b2.fallar(() => 503);
    const p = obra({ archivos_herreria: [{ id: 'b2_41_x', nombre: 'HERRERÍA - Base.pdf' }], tiene_herreria: true });
    const r = await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    assert.equal(r.success, false);
    assert.match(r.message, /No se pudo leer B2/);
    const sin = await B.sincronizarObraB2(p, { env: { TALLER_PRODUCCION_B2: '1' } });
    assert.equal(sin.success, false);
    assert.match(sin.message, /faltan TALLER_B2_KEY_ID/);
    assert.ok(p.cambios.every((c) => Object.keys(c).join() === 'drive_sync_at'), 'solo pasa al final de la fila de la revisión');
    assert.equal(p.tiene_herreria, true);
});

test('revisión: si Operación le ligó carpeta de Drive, lo de Drive se suma (primero) y nada de lo que se veía desaparece', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - De B2.pdf`);
    const deDrive = { tieneHerreria: false, tieneManufactura: true, archivos: { manufactura: [{ id: 'driveId000001', nombre: 'Lona.pdf' }], herreria: [], tickets: [], ignorados: [] } };
    const p = obra({ drive_folder_id: 'carpetaDrive0001' });
    const r = await B.sincronizarObraB2(p, {
        env: ENV, cliente: clienteDe(b2), revisarCarpeta: async (id) => ({ id, name: 'OBRA DE PRUEBA' }), clasificarDrive: async () => deDrive
    });
    assert.equal(r.success, true);
    assert.equal(r.carpeta, 'OBRA DE PRUEBA');
    assert.deepEqual(p.archivos_manufactura.map((a) => a.id), ['driveId000001']);
    assert.deepEqual(p.archivos_herreria.map((a) => a.nombre), ['HERRERÍA - De B2.pdf']);
    assert.equal(p.drive_folder_id, 'carpetaDrive0001');
    // Carpeta en la papelera: solo B2. Drive caído: no se toca nada.
    const q = obra({ drive_folder_id: 'carpetaDrive0001' });
    await B.sincronizarObraB2(q, { env: ENV, cliente: clienteDe(b2), revisarCarpeta: async () => null, clasificarDrive: async () => { throw new Error('no'); } });
    assert.deepEqual(q.archivos_manufactura, []);
    const w = obra({ drive_folder_id: 'carpetaDrive0001' });
    const caido = await B.sincronizarObraB2(w, { env: ENV, cliente: clienteDe(b2), revisarCarpeta: async () => { throw new Error('Drive caído'); } });
    assert.equal(caido.success, false);
    assert.ok(w.cambios.every((c) => Object.keys(c).join() === 'drive_sync_at'), 'sus listas no se tocan');
});

test('sincronizarProyecto: APAGADA, una obra de 2027 sin carpeta es lo de hoy y B2 nunca se llama; ENCENDIDA va a B2; 2026 sigue en Drive', async () => {
    let llamadasB2 = 0;
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}MANUFACTURA - Lona.pdf`);
    globalThis.fetch = async (...a) => { llamadasB2++; return b2.pedir(...a); };
    // Apagada: lo de hoy para una obra de Operación sin carpeta (sale de las TV), sin llamar a B2
    ponerEnv({ ...ENV, TALLER_PRODUCCION_B2: '' });
    const apagada = obra();
    const r0 = await G.sincronizarProyecto(apagada);
    assert.deepEqual(r0, { success: false, message: 'Carpeta no encontrada', proyecto: 'OBRA DE PRUEBA' });
    assert.equal(llamadasB2, 0);
    assert.deepEqual(apagada.archivos_manufactura, []);
    // «0» también es apagada
    ponerEnv({ ...ENV, TALLER_PRODUCCION_B2: '0' });
    assert.equal((await G.sincronizarProyecto(obra())).message, 'Carpeta no encontrada');
    assert.equal(llamadasB2, 0);
    // Encendida: la misma obra lee su carpeta de B2
    ponerEnv(ENV);
    const encendida = obra();
    const r1 = await G.sincronizarProyecto(encendida);
    assert.equal(r1.success, true);
    assert.ok(llamadasB2 > 0);
    assert.deepEqual(encendida.archivos_manufactura.map((a) => a.nombre), ['MANUFACTURA - Lona.pdf']);
    // Un MTO sin extensivo pasa directo, como siempre (sin B2)
    const antes = llamadasB2;
    const mto = obra({ tipo_proyecto: 'MTO' });
    assert.match((await G.sincronizarProyecto(mto)).message, /no requiere carpeta/);
    assert.equal(llamadasB2, antes);
    // Una obra de 2026 sigue en Drive: busca su carpeta (Drive de mentira sin carpetas) y nunca llama a B2
    G._ponerDriveParaPrueba({ files: { list: async () => ({ data: { files: [] } }), get: async () => { throw new Error('no existe'); } } });
    try {
        const r2026 = await G.sincronizarProyecto(obra({ id: 7, spreadsheet_row_id: 'ENERO_7' }));
        assert.equal(r2026.message, 'Carpeta no encontrada');
        assert.equal(llamadasB2, antes);
    } finally {
        G._ponerDriveParaPrueba(null);
    }
});

// ---------- quien lo lee ----------

test('ventana de la obra: lo de B2 con la forma de Drive (ANTERIORES aparte, lo de dinero oculto) y lo de Drive primero', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}MANUFACTURA - Lona.pdf`);
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`);
    b2.poner(`${CARPETA}ANTERIORES/HERRERÍA - Viejo.pdf`);
    b2.poner(`${CARPETA}PEDIDO - Cotización.pdf`);
    const sinDrive = await B.listarCarpetaB2(obra(), { env: ENV, cliente: clienteDe(b2), esExcluido: (n) => /PEDIDO/.test(n) });
    assert.deepEqual(sinDrive.archivos.map((a) => [a.nombre, a.categoria, a.subcarpeta, a.tipo]), [
        ['HERRERÍA - Base.pdf', 'herreria', null, 'pdf'],
        ['MANUFACTURA - Lona.pdf', 'manufactura', null, 'pdf'],
        ['HERRERÍA - Viejo.pdf', 'herreria', 'ANTERIORES', 'pdf']
    ]);
    assert.equal(sinDrive.ocultos, 1);
    assert.equal(sinDrive.archivos[0].id, idDe('HERRERÍA - Base.pdf'));
    assert.equal(sinDrive.archivos[0].almacen, 'b2');
    assert.equal(sinDrive.archivos[0].mimeType, 'application/pdf');
    const cache = { archivos: [{ id: 'driveId000001', nombre: 'Plano.pdf', categoria: 'manufactura' }], ocultos: 2 };
    const conDrive = await B.listarCarpetaB2(obra({ drive_folder_id: 'carpetaDrive0001' }), {
        env: ENV, cliente: clienteDe(b2), esExcluido: () => false, listarDrive: async () => cache
    });
    assert.equal(conDrive.archivos[0].id, 'driveId000001');
    assert.equal(conDrive.archivos.length, 5);
    assert.equal(conDrive.ocultos, 2);
    assert.equal(cache.archivos.length, 1, 'no se toca la caché de Drive');
    await assert.rejects(B.listarCarpetaB2(obra(), { env: { TALLER_PRODUCCION_B2: '1' } }), (e) => e.codigo === 'SIN_CONFIG');
});

test('abrir un PDF de B2 por su id: solo de la carpeta de ESA obra de 2027, nunca de dinero, y solo con la bandera', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`, PDF('base'));
    b2.poner(`${CARPETA}ANTERIORES/HERRERÍA - Viejo.pdf`, PDF('viejo'));
    b2.poner(`${CARPETA}PEDIDO - Cotización.pdf`, PDF('dinero'));
    const obras = { 41: obra(), 7: obra({ id: 7, spreadsheet_row_id: 'ENERO_7' }) };
    const piezas = { env: ENV, cliente: clienteDe(b2), buscarProyecto: async (id) => obras[id] || null, esExcluido: (n) => /PEDIDO/.test(n) };
    const base = await B.abrirArchivoB2(idDe('HERRERÍA - Base.pdf'), piezas);
    assert.equal(base.nombre, 'HERRERÍA - Base.pdf');
    assert.equal(base.mimeType, 'application/pdf');
    assert.equal((await leerTodo(base.stream)).toString(), PDF('base').toString());
    assert.ok(await B.abrirArchivoB2(idDe('ANTERIORES/HERRERÍA - Viejo.pdf'), piezas));
    assert.equal(await B.abrirArchivoB2(idDe('PEDIDO - Cotización.pdf'), piezas), null, 'de dinero: no');
    assert.equal(await B.abrirArchivoB2(idDe('No existe.pdf'), piezas), null);
    assert.equal(await B.abrirArchivoB2(B.idB2(41, 'HERRERÍA - Base.pdf', '2026-12-01T00:00:00.000Z'), piezas), null, 'otra versión: no');
    assert.equal(await B.abrirArchivoB2(idDe('HERRERÍA - Base.pdf', MOD, 7), piezas), null, 'obra de 2026: no');
    assert.equal(await B.abrirArchivoB2(idDe('HERRERÍA - Base.pdf', MOD, 99), piezas), null, 'obra que no existe');
    assert.equal(await B.abrirArchivoB2('driveId000001', piezas), null);
    assert.equal(await B.abrirArchivoB2(idDe('HERRERÍA - Base.pdf'), { ...piezas, env: {} }), null, 'apagada: no');
});

// ---------- las rutas de siempre (controladores) ----------

const respuesta = () => {
    const r = { status: 200, cuerpo: null, cabeceras: {} };
    r.res = {
        status(n) { r.status = n; return this; },
        json(c) { r.cuerpo = c; return this; },
        setHeader(k, v) { r.cabeceras[k] = v; },
        get headersSent() { return false; },
        end() {}
    };
    return r;
};

test('GET /:id/archivos: APAGADA es lo de hoy; ENCENDIDA, una obra de 2027 no se busca en Drive y sus PDF salen SIN liga', async () => {
    const llamadas = [];
    G.default.sincronizarProyecto = async (p) => { llamadas.push(p.id); return { success: false, message: 'Carpeta no encontrada' }; };
    const p = obra({
        tiene_herreria: true,
        archivos_herreria: [{ id: idDe('HERRERÍA - Base.pdf'), nombre: 'HERRERÍA - Base.pdf', link: null, almacen: 'b2', clave: 'HERRERÍA - Base.pdf' }]
    });
    ProduccionProyecto.findByPk = async () => p;
    // Apagada: como hoy (sin carpeta de Drive se busca, y sin encontrarla se dice así)
    let r = respuesta();
    await C.obtenerArchivosDrive({ params: { id: '41' } }, r.res);
    assert.deepEqual(llamadas, [41]);
    assert.deepEqual(r.cuerpo.data.archivos, { manufactura: [], herreria: [] });
    assert.equal(r.cuerpo.data.mensaje, 'No se encontró carpeta en Drive para este proyecto');
    assert.equal(r.cuerpo.data.almacen, undefined);
    // Encendida: no se busca en Drive; la lista va sin ligas (la terminal pide cada plano con su código)
    ponerEnv(ENV);
    r = respuesta();
    await C.obtenerArchivosDrive({ params: { id: '41' } }, r.res);
    assert.deepEqual(llamadas, [41]);
    assert.equal(r.cuerpo.success, true);
    assert.equal(r.cuerpo.data.almacen, 'b2');
    const [plano] = r.cuerpo.data.archivos.herreria;
    assert.equal(plano.link, null);
    assert.equal(plano.vence, undefined);
    // Una obra de 2026 con carpeta: la misma respuesta de siempre, con la bandera encendida
    const de2026 = obra({ id: 7, spreadsheet_row_id: 'ENERO_7', drive_folder_id: 'carpetaDrive0001', tiene_manufactura: true,
        archivos_manufactura: [{ id: 'driveId000001', nombre: 'Lona.pdf', link: 'https://drive.google.com/file/d/driveId000001/view' }] });
    ProduccionProyecto.findByPk = async () => de2026;
    r = respuesta();
    await C.obtenerArchivosDrive({ params: { id: '7' } }, r.res);
    assert.deepEqual(r.cuerpo.data.archivos, { manufactura: de2026.archivos_manufactura, herreria: [] });
    assert.equal(r.cuerpo.data.archivos.manufactura, de2026.archivos_manufactura, 'la misma lista, sin copiar');
    assert.ok(!('almacen' in r.cuerpo.data), '2026: la respuesta de siempre');
});

test('GET /:id/carpeta: ENCENDIDA, una obra de 2027 enseña su carpeta de B2 (no «sin carpeta»); APAGADA, lo de hoy', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`);
    globalThis.fetch = b2.pedir;
    const llamadas = [];
    G.default.sincronizarProyecto = async (p) => { llamadas.push(p.id); return { success: false }; };
    ProduccionProyecto.findByPk = async () => obra();
    let r = respuesta();
    await C.obtenerCarpetaProduccion({ params: { id: '41' } }, r.res);
    assert.equal(r.cuerpo.data.carpeta, null);
    assert.equal(r.cuerpo.data.mensaje, 'Este proyecto todavía no tiene carpeta en Drive');
    assert.deepEqual(llamadas, [41]);
    ponerEnv(ENV);
    r = respuesta();
    await C.obtenerCarpetaProduccion({ params: { id: '41' } }, r.res);
    assert.deepEqual(llamadas, [41], 'no se busca en Drive');
    assert.deepEqual(r.cuerpo.data.carpeta, { id: null, nombre: 'OBRA DE PRUEBA', link: null, almacen: 'b2' });
    assert.deepEqual(r.cuerpo.data.archivos.map((a) => a.nombre), ['HERRERÍA - Base.pdf']);
    assert.equal(r.cuerpo.data.proyecto.id, 41);
});

test('GET /carpeta/archivo/:id y la puerta de Carla: un id de B2 se sirve desde B2 solo con la bandera; apagada va a Drive como hoy', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`, PDF('base'));
    globalThis.fetch = b2.pedir;
    ProduccionProyecto.findByPk = async (id) => (Number(id) === 41 ? obra() : null);
    const id = idDe('HERRERÍA - Base.pdf');
    // Apagada: el id va a Drive (Drive de mentira que no lo conoce) → 404, sin llamar a B2
    G._ponerDriveParaPrueba({ files: { get: async () => { throw new Error('no existe en Drive'); } } });
    try {
        const r = respuesta();
        await C.obtenerArchivoCarpetaProduccion({ params: { archivoId: id } }, r.res);
        assert.equal(r.status, 404);
        assert.equal(b2.llamadas.length, 0);
    } finally {
        G._ponerDriveParaPrueba(null);
    }
    // Encendida: sale de B2 (la ventana y Carla)
    ponerEnv(ENV);
    const trozos = [];
    const cabeceras = {};
    const destino = new (await import('node:stream')).Writable({ write(c, e, cb) { trozos.push(Buffer.from(c)); cb(); } });
    const termino = new Promise((ok) => destino.on('finish', ok));
    destino.setHeader = (k, v) => { cabeceras[k] = v; };
    destino.status = () => { throw new Error('no debía fallar'); };
    await C.obtenerArchivoCarpetaProduccion({ params: { archivoId: id } }, destino);
    await termino;
    assert.equal(Buffer.concat(trozos).toString(), PDF('base').toString());
    assert.equal(cabeceras['Content-Type'], 'application/pdf');

    const lista = await D.leerDocumentos({ query: { proyecto: '41' } });
    assert.equal(lista.codigo, 200);
    assert.deepEqual(lista.cuerpo.archivos, [{ id, nombre: 'HERRERÍA - Base.pdf', categoria: 'herreria', mimeType: 'application/pdf', modificado: '2027-01-10T15:00:00.000Z' }]);
});

// ---------- correcciones de la revisión (10-dic) ----------


test('revisión 10-dic · «reemplaza a…» con el MISMO nombre: el id cambia con la versión y sí sale el aviso al grupo (subida y revisión reales)', async () => {
    const b2 = crearB2DeMentira();
    ponerEnv(ENV);
    globalThis.fetch = b2.pedir;
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`, PDF('vieja'));
    const p = obra();
    await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    const [viejo] = p.archivos_herreria;
    const avisos = [];
    const sinc = (proyecto) => S.sincronizarYAvisar(proyecto, { avisarNuevos: async (d) => { avisos.push(d); return true; }, avisarTicket: async () => {} });
    const r = await S.subirAB2({ proyecto: p, area: 'herreria', archivos: [archivo('Base.pdf', 'nueva')], reemplaza: [viejo.id] },
        { env: ENV, cliente: clienteDe(b2), sincronizarAvisar: sinc, olvidarCache: () => {} });
    assert.equal(r.avisado, true, 'el plano corregido se avisa al grupo de Producción');
    assert.deepEqual(avisos.map((a) => a.herreria), [['HERRERÍA - Base.pdf']]);
    assert.ok(!r.notas.some((n) => /Otra revisión lo vio primero/.test(n)), 'no dice que otra revisión avisó');
    assert.equal(p.archivos_herreria.length, 1);
    assert.notEqual(p.archivos_herreria[0].id, viejo.id, 'otra versión, otro id (la ventana no enseña el PDF viejo de su caché)');
    assert.equal(r.subidos[0].id, p.archivos_herreria[0].id);
    assert.deepEqual(r.movidos, [{ id: viejo.id, nombre: 'HERRERÍA - Base.pdf' }]);
    // La revisión de cada 10 minutos ya no lo vuelve a avisar
    const otra = await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    assert.deepEqual(otra.nuevos.herreria, []);
});

test('revisión 10-dic · apagar y volver a encender la bandera no repite los avisos de lo que ya estaba en B2', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}MANUFACTURA - Viejo.pdf`, PDF('v'), '2026-01-01T00:00:00.000Z');
    b2.poner(`${CARPETA}MANUFACTURA - Nuevo.pdf`, PDF('n'), new Date().toISOString());
    // Apagada, la revisión de Drive dejó las listas vacías pero sí puso drive_sync_at (sinCarpeta)
    const p = obra({ drive_sync_at: new Date('2027-01-05T10:00:00Z'), archivos_manufactura: [], archivos_herreria: [] });
    const r = await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    assert.deepEqual(r.nuevos.manufactura, ['MANUFACTURA - Nuevo.pdf'], 'solo lo de las últimas 48 h');
    // Con planos de Drive guardados (Operación le ligó carpeta) y nada de B2: lo de Drive se compara como siempre y lo de
    // B2 cuenta como primera vez
    const deDrive = { tieneHerreria: false, tieneManufactura: true, archivos: { manufactura: [
        { id: 'driveId000001', nombre: 'Lona.pdf', creado: '2026-01-01T00:00:00.000Z' },
        { id: 'driveId000002', nombre: 'Lona 2.pdf', creado: '2026-01-01T00:00:00.000Z' }
    ], herreria: [], tickets: [], ignorados: [] } };
    const q = obra({ drive_folder_id: 'carpetaDrive0001', archivos_manufactura: [{ id: 'driveId000001', nombre: 'Lona.pdf' }] });
    const r2 = await B.sincronizarObraB2(q, {
        env: ENV, cliente: clienteDe(b2), revisarCarpeta: async (id) => ({ id, name: 'OBRA' }), clasificarDrive: async () => deDrive
    });
    assert.deepEqual(r2.nuevos.manufactura, ['Lona 2.pdf', 'MANUFACTURA - Nuevo.pdf']);
});

test('revisión 10-dic · si B2 falla o faltan variables, la obra pasa al final de la fila (solo drive_sync_at) y sus listas no se tocan', async () => {
    const b2 = crearB2DeMentira();
    b2.fallar(() => 403);
    const antes = new Date(Date.now() - 60 * 60 * 1000);
    for (const [env, cliente] of [[ENV, clienteDe(b2)], [{ TALLER_PRODUCCION_B2: '1' }, null]]) {
        const p = obra({ drive_sync_at: antes, archivos_herreria: [{ id: 'b2_41_x', nombre: 'HERRERÍA - Base.pdf', almacen: 'b2' }], tiene_herreria: true });
        const r = await B.sincronizarObraB2(p, { env, cliente });
        assert.equal(r.success, false);
        assert.deepEqual(p.cambios.map((c) => Object.keys(c)), [['drive_sync_at']]);
        assert.ok(p.drive_sync_at > antes, 'ya no se queda al frente de la revisión de cada 10 minutos');
        assert.equal(p.archivos_herreria.length, 1);
        assert.equal(p.tiene_herreria, true);
    }
});

test('revisión 10-dic · /salud: con TALLER_PRODUCCION_B2 encendida dice si B2 está configurado y si la terminal tiene códigos propios; apagada no aparece', async () => {
    const { cuerpoSalud } = await import('../src/utils/revisarConfig.js');
    const codigos = process.env.TERMINAL_CODIGOS;
    try {
        delete process.env.TERMINAL_CODIGOS;
        assert.ok(!(await cuerpoSalud({ detalle: true })).piezas.some((p) => p.id === 'produccion-2027'), 'apagada: /salud como hoy');
        process.env.TALLER_PRODUCCION_B2 = '1';
        let pieza = (await cuerpoSalud({ detalle: true })).piezas.find((p) => p.id === 'produccion-2027');
        assert.equal(pieza.estado, 'aviso');
        assert.match(pieza.mensaje, /TALLER_B2_KEY_ID/);
        ponerEnv(ENV);
        pieza = (await cuerpoSalud({ detalle: true })).piezas.find((p) => p.id === 'produccion-2027');
        assert.equal(pieza.estado, 'aviso');
        assert.match(pieza.mensaje, /TERMINAL_CODIGOS/);
        process.env.TERMINAL_CODIGOS = 'herreria=HERRPRUEBA9,manufactura=MANUPRUEBA9';
        pieza = (await cuerpoSalud({ detalle: true })).piezas.find((p) => p.id === 'produccion-2027');
        assert.deepEqual([pieza.estado, pieza.mensaje], ['ok', 'Configurada']);
        assert.ok(!JSON.stringify(pieza).includes('secreto'));
    } finally {
        if (codigos === undefined) delete process.env.TERMINAL_CODIGOS; else process.env.TERMINAL_CODIGOS = codigos;
    }
});

test('revisión 10-dic · terminal: /terminal/:id/archivos ya no da ligas de B2; el plano sale por el servidor solo con el código PROPIO de su área', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`, PDF('base'));
    b2.poner(`${CARPETA}MANUFACTURA - Lona.pdf`, PDF('lona'));
    b2.poner(`${CARPETA}ANTERIORES/HERRERÍA - Viejo.pdf`, PDF('viejo'));
    ponerEnv(ENV);
    globalThis.fetch = b2.pedir;
    const p = obra();
    await B.sincronizarObraB2(p, { env: ENV, cliente: clienteDe(b2) });
    ProduccionProyecto.findByPk = async (id) => (Number(id) === 41 ? p : null);
    G.default.sincronizarProyecto = async () => { throw new Error('no debía buscar en Drive'); };

    // La lista de la terminal: sin ligas (nada que abra el PDF sin el código) y con `almacen: 'b2'`
    const r = respuesta();
    await C.obtenerArchivosDrive({ params: { id: '41' }, terminal: { tipo: 'de_fabrica', valido: true, area: 'herreria' } }, r.res);
    assert.equal(r.cuerpo.data.almacen, 'b2');
    assert.equal(r.cuerpo.data.archivos.herreria[0].link, null);
    assert.ok(!JSON.stringify(r.cuerpo).includes('X-Amz'), 'ninguna liga firmada');

    const pedirPlano = async (terminal, archivo, id = '41') => {
        const trozos = [];
        const cabeceras = {};
        const res = new (await import('node:stream')).Writable({ write(c, e, cb) { trozos.push(Buffer.from(c)); cb(); } });
        const termino = new Promise((ok) => res.on('finish', ok));
        let status = 200;
        let cuerpo = null;
        res.setHeader = (k, v) => { cabeceras[k] = v; };
        res.status = (n) => { status = n; return res; };
        res.json = (c) => { cuerpo = c; res.end(); return res; };
        await C.verPlanoTerminal({ params: { id }, query: { archivo }, terminal }, res);
        await termino;
        return { status, cuerpo, cabeceras, bytes: Buffer.concat(trozos).toString() };
    };
    const base = p.archivos_herreria[0].id;
    for (const terminal of [undefined, { tipo: 'sin_codigo', valido: false }, { tipo: 'de_fabrica', area: 'herreria', valido: true },
        { tipo: 'incorrecto', valido: false }, { tipo: 'propio', area: 'diseno', valido: true }]) {
        const x = await pedirPlano(terminal, base);
        assert.equal(x.status, 403, JSON.stringify(terminal));
        assert.equal(x.cuerpo.codigo, 'PLANO_SIN_CODIGO');
        assert.notEqual(x.cuerpo.codigo, 'CODIGO_TERMINAL', 'no saca a la pantalla al código');
    }
    const ok = await pedirPlano({ tipo: 'propio', area: 'herreria', valido: true }, base);
    assert.equal(ok.status, 200);
    assert.equal(ok.bytes, PDF('base').toString());
    assert.equal(ok.cabeceras['Content-Type'], 'application/pdf');
    // Solo lo que esa área ve en su lista: ni lo de la otra área, ni ANTERIORES, ni de otra obra
    assert.equal((await pedirPlano({ tipo: 'propio', area: 'manufactura', valido: true }, base)).status, 404);
    assert.equal((await pedirPlano({ tipo: 'propio', area: 'herreria', valido: true }, idDe('ANTERIORES/HERRERÍA - Viejo.pdf'))).status, 404);
    assert.equal((await pedirPlano({ tipo: 'propio', area: 'herreria', valido: true }, base, '42')).status, 404);
    assert.equal((await pedirPlano({ tipo: 'propio', area: 'herreria', valido: true }, 'driveId000001')).status, 404);
    // Apagada: la ruta no existe
    ponerEnv({});
    assert.equal((await pedirPlano({ tipo: 'propio', area: 'herreria', valido: true }, base)).status, 404);

    // La ruta va con las de la terminal: pasa por codigoDeTerminal y NO pide sesión
    const rutas = (await import('../src/routes/produccion.routes.js')).default.stack;
    const i = rutas.findIndex((l) => l.route?.path === '/terminal/:id/plano');
    assert.ok(i >= 0, 'existe GET /terminal/:id/plano');
    assert.ok(rutas[i].route.stack.some((l) => l.name === 'codigoDeTerminal'));
    const sesion = rutas.findIndex((l) => !l.route && l.name === 'verificarToken');
    assert.ok(sesion < 0 || i < sesion, 'antes de pedir sesión');
});

test('revisión 10-dic · obra de 2027 con carpeta de Drive ligada: lo de Drive se marca y no se ofrece para «reemplaza a…»; si B2 falla se ve lo de Drive', async () => {
    const b2 = crearB2DeMentira();
    b2.poner(`${CARPETA}HERRERÍA - Base.pdf`);
    const deDrive = { archivos: [{ id: 'driveId000001', nombre: 'HERRERÍA - De Drive.pdf', categoria: 'herreria', tipo: 'pdf' }], ocultos: 0 };
    const q = obra({ drive_folder_id: 'carpetaDrive0001' });
    const v = await B.listarCarpetaB2(q, { env: ENV, cliente: clienteDe(b2), esExcluido: () => false, listarDrive: async () => deDrive });
    assert.deepEqual(v.archivos.map((a) => [a.nombre, a.almacen]), [['HERRERÍA - De Drive.pdf', 'drive'], ['HERRERÍA - Base.pdf', 'b2']]);
    assert.equal(deDrive.archivos[0].almacen, undefined, 'no se toca la caché de Drive');
    // B2 caído (o sin variables) con carpeta de Drive: se ve lo de Drive, no un error
    b2.fallar(() => 503);
    const caido = await B.listarCarpetaB2(q, { env: ENV, cliente: clienteDe(b2), esExcluido: () => false, listarDrive: async () => deDrive });
    assert.deepEqual(caido.archivos.map((a) => a.nombre), ['HERRERÍA - De Drive.pdf']);
    assert.match(caido.aviso, /B2/);
    const sinVariables = await B.listarCarpetaB2(q, { env: { TALLER_PRODUCCION_B2: '1' }, esExcluido: () => false, listarDrive: async () => deDrive });
    assert.deepEqual(sinVariables.archivos.map((a) => a.nombre), ['HERRERÍA - De Drive.pdf']);
    // Sin carpeta de Drive no hay qué enseñar: el error de siempre
    await assert.rejects(B.listarCarpetaB2(obra(), { env: ENV, cliente: clienteDe(b2) }));
    // «Reemplaza a…» con uno de Drive: 400 que dice por qué (no «abre la carpeta otra vez»), sin escribir nada
    const limpio = crearB2DeMentira();
    limpio.poner(`${CARPETA}HERRERÍA - Base.pdf`);
    await assert.rejects(S.subirAB2({ proyecto: q, area: 'herreria', archivos: [archivo('X.pdf')], reemplaza: ['driveId000001'] },
        { env: ENV, cliente: clienteDe(limpio), sincronizarAvisar: espiaSinc(), olvidarCache: () => {} }),
    (e) => e.status === 400 && e.codigo === 'REEMPLAZA_DRIVE' && /Drive/.test(e.message) && !/otra vez/.test(e.message));
    assert.equal(limpio.llamadas.filter((l) => l.metodo !== 'GET').length, 0);
});
