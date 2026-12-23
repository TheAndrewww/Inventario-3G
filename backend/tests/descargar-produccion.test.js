/**
 * «Descargar producciones» en un ZIP (TALLER_DESCARGAR_PRODUCCION, 23-dic-2026).
 *
 * Apagada: 404 sin pedir sesión y sin tocar nada. Encendida: sin sesión 401, quien no es administración 403. La lista trae
 * también las obras cerradas y nunca las canceladas. El ZIP trae solo los PDF vigentes de manufactura y herrería, sigue
 * aunque un archivo falle (y lo dice), respeta sus topes y se corta sin dejar ocupado el servidor si quien lo pidió se va.
 *
 * Sin base, sin Drive y sin red. Correr:  cd backend && npm test
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';

const registro = [];
for (const m of ['info', 'debug', 'warn']) console[m] = () => {};
console.log = (...a) => registro.push(a.join(' '));
console.error = () => {};
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
delete process.env.TALLER_DESCARGAR_PRODUCCION;
delete process.env.TALLER_PRODUCCION_B2;

const express = (await import('express')).default;
const { escribirZip, crcConTabla, fechaDos } = await import('../src/utils/zip.js');
const D = await import('../src/services/descargarProduccion.service.js');
const { crearRutasDescargarProduccion } = await import('../src/routes/descargarProduccion.routes.js');

// ---------- Ayudas ----------

const juntar = async (partes) => { const l = []; for await (const p of partes) l.push(p); return Buffer.concat(l); };

/** Lee el ZIP por su directorio, como lo hace un descompresor: { nombre: Buffer }. Revisa CRC, tamaños y posiciones. */
const leerZip = (zip) => {
    const fin = zip.length - 22;
    assert.equal(zip.readUInt32LE(fin), 0x06054b50, 'termina con el directorio completo');
    const n = zip.readUInt16LE(fin + 10);
    let p = zip.readUInt32LE(fin + 16);
    assert.equal(p + zip.readUInt32LE(fin + 12), fin);
    const salida = {};
    for (let i = 0; i < n; i++) {
        assert.equal(zip.readUInt32LE(p), 0x02014b50);
        const largo = zip.readUInt16LE(p + 28);
        const nombre = zip.toString('utf8', p + 46, p + 46 + largo);
        const local = zip.readUInt32LE(p + 42);
        assert.equal(zip.readUInt32LE(local), 0x04034b50);
        assert.deepEqual(zip.subarray(local + 4, local + 30), zip.subarray(p + 6, p + 32), 'la cabecera local dice lo mismo');
        const datos = zip.subarray(local + 30 + largo, local + 30 + largo + zip.readUInt32LE(p + 24));
        assert.equal(crcConTabla(datos), zip.readUInt32LE(p + 16), `CRC de ${nombre}`);
        assert.ok(!(nombre in salida), `repetido: ${nombre}`);
        salida[nombre] = datos;
        p += 46 + largo;
    }
    return salida;
};

const obra = (id, mas = {}) => ({ id, nombre: `OBRA ${id}`, activo: true, etapa_actual: 'completado', tipo_proyecto: 'A', fecha_entrada: '2026-03-10', drive_folder_id: `carpeta${id}`, ...mas });
const pdf = (id, nombre, mas = {}) => ({ id, nombre, mimeType: 'application/pdf', tamaño: 10, modificado: '2026-03-12T18:00:00Z', categoria: 'manufactura', subcarpeta: null, ...mas });
const abrirDe = (contenidos) => async (id) => (id in contenidos ? { nombre: id, stream: Readable.from([Buffer.from(contenidos[id])]) } : null);
const armarZip = async (opciones) => {
    const cuenta = {};
    const zip = leerZip(await juntar(escribirZip(D.entradasDelZip({ areas: ['manufactura', 'herreria'], cuenta, ...opciones }))));
    return { zip, cuenta, nombres: Object.keys(zip), indice: zip[Object.keys(zip).find((k) => /INDICE/.test(k))].toString('utf8') };
};

// ---------- El ZIP ----------

test('escribirZip: nombres con acentos, archivo vacío y fecha; un ZIP sin nada también es válido', async () => {
    assert.equal(crcConTabla(Buffer.from('123456789')), 0xcbf43926, 'valor de referencia del CRC-32');
    const zip = await juntar(escribirZip([
        { nombre: 'Obra/Herrería.pdf', datos: Buffer.from('hola'), fecha: new Date('2026-03-12T18:30:10Z') },
        { nombre: 'vacio.txt', datos: Buffer.alloc(0) }
    ]));
    const leido = leerZip(zip);
    assert.equal(leido['Obra/Herrería.pdf'].toString(), 'hola');
    assert.equal(leido['vacio.txt'].length, 0);
    assert.deepEqual(leerZip(await juntar(escribirZip([]))), {});
    // 18:30:10 UTC = 12:30:10 en el centro de México
    assert.deepEqual(fechaDos(new Date('2026-03-12T18:30:10Z')), { hora: (12 << 11) | (30 << 5) | 5, dia: (46 << 9) | (3 << 5) | 12 });
});

// ---------- Reglas ----------

test('la bandera viene apagada y se enciende con 1, true, si, sí u on', () => {
    assert.equal(D.descargarProduccionEncendida({}), false);
    for (const v of ['', '0', 'no', 'off']) assert.equal(D.descargarProduccionEncendida({ TALLER_DESCARGAR_PRODUCCION: v }), false, v);
    for (const v of ['1', 'true', 'si', 'sí', ' ON ']) assert.equal(D.descargarProduccionEncendida({ TALLER_DESCARGAR_PRODUCCION: v }), true, v);
});

test('lo que se pide se revisa antes de leer nada', () => {
    const mal = (hacer) => assert.throws(hacer, (e) => e instanceof D.ErrorDescarga && e.status === 400);
    for (const r of [{}, { desde: '2026-01-01' }, { desde: '2026-02-31', hasta: '2026-03-01' }, { desde: '2026-05-01', hasta: '2026-01-01' }, { desde: ['2026-01-01'], hasta: '2026-02-01' }]) mal(() => D.validarRango(r));
    assert.deepEqual(D.validarRango({ desde: '2025-12-23', hasta: '2026-12-23' }), { desde: '2025-12-23', hasta: '2026-12-23' });
    const areas = ['manufactura'];
    for (const p of [undefined, {}, { ids: [], areas }, { ids: ['1'], areas }, { ids: [1.5], areas }, { ids: [1] }, { ids: [1], areas: ['ticket'] }, { ids: [1], areas: ['toString'] },
        { ids: [1], areas, parte: 3, partes: 2 }, { ids: Array.from({ length: D.MAX_OBRAS + 1 }, (_, i) => i + 1), areas }]) mal(() => D.validarPedido(p));
    assert.deepEqual(D.validarPedido({ ids: [3, 3, 1], areas }), { ids: [3, 1], areas, parte: 1, partes: 1 });
});

test('las obras del rango: también las cerradas, nunca canceladas ni borradas, la más nueva primero', () => {
    const lista = D.obrasDelRango([
        obra(1), obra(2, { fecha_entrada: '2026-05-01', etapa_actual: 'produccion', drive_folder_id: null }),
        obra(3, { tipo_proyecto: 'CANCELADO' }), obra(4, { activo: false }), obra(5, { fecha_entrada: '2025-01-01' }),
        obra(6, { fecha_entrada: null, fecha_limite: '2026-04-01', archivos_manufactura: [{ id: 'x', nombre: 'Malla sombra.pdf' }], archivos_herreria: null }),
        // Se dio de alta el 1 de junio a las 3:00 UTC = 31 de mayo en México
        obra(7, { fecha_entrada: null, createdAt: new Date('2026-06-01T03:00:00Z') })
    ], { desde: '2026-01-01', hasta: '2026-05-31' }, new Map([[1, 'GAB-0001']]), {});
    assert.deepEqual(lista.map((o) => [o.id, o.fecha]), [[7, '2026-05-31'], [2, '2026-05-01'], [6, '2026-04-01'], [1, '2026-03-10']]);
    assert.deepEqual(lista.map((o) => o.conCarpeta), [true, false, true, true]);
    assert.equal(lista[3].obra_id, 'GAB-0001');
    assert.deepEqual(lista[2].archivos, ['Malla sombra.pdf']);
});

test('solo PDF vigentes de manufactura y herrería: ni tickets, ni reportes, ni imágenes, ni ANTERIORES', () => {
    const archivos = [
        pdf('a', 'Membrana Tensilada.pdf'), pdf('b', 'HERRERÍA - Postes.pdf'), pdf('c', 'Ticket de salida.pdf'),
        pdf('d', 'REPORTE_DIARIO 3.pdf'), pdf('e', 'foto.jpg', { mimeType: 'image/jpeg' }),
        pdf('f', 'Viejo.pdf', { subcarpeta: 'Anteriores' }), pdf('g', 'Viejo B2.pdf', { categoria: 'anterior' }),
        pdf('h', 'CALIDAD - OBRA - 2026-03-10.pdf')
    ];
    assert.deepEqual(D.pdfDeProduccion(archivos).map((a) => a.id), ['a', 'b']);
    assert.deepEqual(D.pdfDeProduccion(archivos, ['herreria']).map((a) => a.id), ['b']);
});

test('los nombres se pueden guardar en Windows y no se salen de su carpeta', () => {
    assert.equal(D.nombreSeguro('../../etc/OBRA: "UNO"/dos?'), 'etc OBRA UNO dos');
    assert.equal(D.nombreSeguro('...'), 'Sin nombre');
    assert.ok(D.nombreSeguro('x'.repeat(400)).length <= 120);
});

// ---------- Lo que va adentro ----------

test('una carpeta por obra, INDICE.csv con todo, y nombres repetidos sin pisarse', async () => {
    const carpetas = {
        1: [pdf('a', 'Membrana.pdf'), pdf('b', 'Membrana.pdf', { subcarpeta: 'Otra' }), pdf('c', 'Herrería: postes.pdf')],
        2: [pdf('d', 'Membrana.pdf')], 3: []
    };
    const { zip, nombres, cuenta, indice } = await armarZip({
        proyectos: [obra(1, { nombre: '=OBRA "X"/MTO' }), obra(2, { nombre: '=OBRA "X"/MTO' }), obra(3)],
        obraIds: new Map([[1, 'GAB-0001']]),
        listar: async (p) => ({ archivos: carpetas[p.id] }), abrir: abrirDe({ a: 'AAA', b: 'BBB', c: 'CCC', d: 'DDD' })
    });
    const c1 = 'Producciones 3G/2026-03-10 =OBRA X MTO';
    assert.deepEqual(nombres, [`${c1}/Membrana.pdf`, `${c1}/Membrana (2).pdf`, `${c1}/Herrería postes.pdf`, `${c1} (2)/Membrana.pdf`, 'Producciones 3G/INDICE.csv']);
    assert.equal(zip[`${c1}/Membrana (2).pdf`].toString(), 'BBB');
    assert.deepEqual(cuenta, { obras: 2, pdf: 4, bytes: 12, faltaron: 0 });
    assert.ok(indice.startsWith('\ufeff"Fecha","Obra"'));
    assert.match(indice, /"2026-03-10","'=OBRA ""X""\/MTO","GAB-0001","completado","Herrería","Herrería postes\.pdf"/, 'Excel no la lee como fórmula');
    assert.match(indice, /"OBRA 3".*"Sin PDF de producción en su carpeta"/);
});

test('un PDF o una carpeta que falla no detiene lo demás: queda en FALTARON.txt; se intenta dos veces', async () => {
    const veces = {};
    const { nombres, zip, cuenta } = await armarZip({
        parte: 2, partes: 3,
        proyectos: [obra(1), obra(2), obra(3, { drive_folder_id: null }), obra(4)],
        listar: async (p) => {
            if (p.id === 2) throw new Error('Drive caído');
            return p.drive_folder_id ? { archivos: p.id === 1 ? [pdf('a', 'Uno.pdf'), pdf('z', 'Perdido.pdf'), pdf('g', 'Enorme.pdf', { tamaño: 999999 })] : [pdf('b', 'Dos.pdf')] } : null;
        },
        abrir: async (id) => {
            veces[id] = (veces[id] || 0) + 1;
            if (id === 'b' && veces[id] === 1) throw new Error('un tropiezo');
            return abrirDe({ a: 'A', b: 'B' })(id);
        },
        topes: { archivo: 1000 }
    });
    assert.deepEqual(nombres, ['Producciones 3G/2026-03-10 OBRA 1/Uno.pdf', 'Producciones 3G/2026-03-10 OBRA 4/Dos.pdf', 'Producciones 3G/FALTARON (parte 2 de 3).txt', 'Producciones 3G/INDICE (parte 2 de 3).csv']);
    const faltaron = zip['Producciones 3G/FALTARON (parte 2 de 3).txt'].toString();
    for (const t of ['OBRA 1 · Perdido.pdf', 'OBRA 1 · Enorme.pdf', 'OBRA 2: No se pudo leer su carpeta', 'OBRA 3: No tiene carpeta ligada']) assert.ok(faltaron.includes(t), t);
    assert.deepEqual([cuenta.pdf, cuenta.faltaron, veces.g], [2, 4, undefined], 'el enorme ni se baja');
});

test('topes: lo que no cabe se dice, y un Drive que no contesta no deja colgado el ZIP', async () => {
    const lleno = await armarZip({
        proyectos: [obra(1)], listar: async () => ({ archivos: [pdf('a', 'Uno.pdf'), pdf('b', 'Dos.pdf')] }),
        abrir: abrirDe({ a: '12345678', b: '12345678' }), topes: { zip: 10 }
    });
    assert.equal(lleno.cuenta.pdf, 1);
    assert.match(lleno.indice, /"Dos\.pdf".*No cupo en este ZIP/);
    const mudo = await armarZip({
        proyectos: [obra(1), obra(2)], topes: { ms: 20 },
        listar: (p) => (p.id === 1 ? new Promise(() => {}) : Promise.resolve({ archivos: [pdf('a', 'Uno.pdf')] })),
        abrir: async () => ({ stream: new Readable({ read() {} }) })
    });
    assert.equal(mudo.cuenta.pdf, 0);
    assert.equal(mudo.cuenta.faltaron, 2);
});

test('lee pocas a la vez y entrega en orden', async () => {
    let ahora = 0;
    let maximo = 0;
    const salida = [];
    for await (const r of D.enOrden([30, 5, 15, 1], async (ms) => {
        maximo = Math.max(maximo, ++ahora);
        await new Promise((s) => setTimeout(s, ms));
        ahora--;
        if (ms === 5) throw new Error('no');
        return ms * 2;
    }, 2)) salida.push(r.error ? 'error' : r.valor);
    assert.deepEqual(salida, [60, 'error', 30, 2]);
    assert.equal(maximo, 2);
});

// ---------- Las rutas ----------

const sesionDeMentira = (req, res, next) => {
    const rol = (/^Bearer sesion-(\S+)$/.exec(req.get('Authorization') || '') || [])[1];
    if (!rol) return res.status(401).json({ success: false });
    req.usuario = { id: 9, nombre: 'Quien pide', rol: decodeURIComponent(rol) };
    return next();
};
let servidor = null;
afterEach(async () => { if (servidor) { servidor.closeAllConnections(); await new Promise((r) => servidor.close(r)); } servidor = null; });

const montar = async (rutas) => {
    const app = express();
    app.use(express.json());
    app.use('/api/produccion', rutas);
    app.use((req, res) => res.status(418).end());
    servidor = http.createServer(app);
    await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${servidor.address().port}/api/produccion`;
    return (ruta, { rol, cuerpo, signal } = {}) => fetch(base + ruta, {
        method: cuerpo ? 'POST' : 'GET', signal, body: cuerpo && JSON.stringify(cuerpo),
        headers: { ...(rol ? { Authorization: `Bearer sesion-${encodeURIComponent(rol)}` } : {}), ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) }
    });
};
const ON = { TALLER_DESCARGAR_PRODUCCION: '1' };
const PEDIDO = { ids: [1, 2], areas: ['manufactura'] };
const rutasDePrueba = (mas = {}) => crearRutasDescargarProduccion({
    verificarSesion: sesionDeMentira, env: ON, idsDeObras: async () => new Map(),
    buscarObras: async ({ id } = {}) => [obra(1, { nombre: 'CLIENTE SECRETO' }), obra(2, { tipo_proyecto: 'CANCELADO' })].filter((p) => !id || id.includes(p.id)),
    entradas: (o) => D.entradasDelZip({ ...o, listar: async () => ({ archivos: [pdf('a', 'Uno.pdf')] }), abrir: abrirDe({ a: 'A' }) }),
    ...mas
});

test('apagada, en el produccion.routes.js de verdad: 404 a todos sin pedir sesión; lo demás sigue igual', async () => {
    const pedir = await montar((await import('../src/routes/produccion.routes.js')).default);
    for (const r of [await pedir('/descargas/estado'), await pedir('/descargas/obras?desde=2026-01-01&hasta=2026-02-01'), await pedir('/descargas', { cuerpo: PEDIDO })]) assert.equal(r.status, 404);
    assert.equal((await pedir('/5/carpeta')).status, 401);
});

test('encendida: sin sesión 401; almacén y diseño 403 y su estado dice que no pueden', async () => {
    const pedir = await montar(rutasDePrueba());
    const obras = '/descargas/obras?desde=2026-01-01&hasta=2026-12-31';
    for (const r of ['/descargas/estado', obras]) assert.equal((await pedir(r)).status, 401);
    for (const rol of ['almacen', 'diseñador', 'encargado']) {
        assert.equal((await (await pedir('/descargas/estado', { rol })).json()).data.puedeDescargar, false);
        assert.equal((await pedir(obras, { rol })).status, 403);
        assert.equal((await pedir('/descargas', { rol, cuerpo: PEDIDO })).status, 403);
    }
    assert.deepEqual((await (await pedir('/descargas/estado', { rol: 'administrador' })).json()).data, { activo: true, puedeDescargar: true, maxObras: D.MAX_OBRAS });
    assert.deepEqual((await (await pedir(obras, { rol: 'administrador' })).json()).data.obras.map((o) => o.id), [1]);
});

test('el ZIP llega completo, sin las canceladas; el registro no dice de qué cliente', async () => {
    const pedir = await montar(rutasDePrueba());
    const r = await pedir('/descargas', { rol: 'administrador', cuerpo: PEDIDO });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/zip');
    assert.deepEqual(Object.keys(leerZip(Buffer.from(await r.arrayBuffer()))), ['Producciones 3G/2026-03-10 CLIENTE SECRETO/Uno.pdf', 'Producciones 3G/INDICE.csv']);
    const linea = registro.find((l) => l.includes('Descargar producciones'));
    assert.match(linea, /1 PDF de 1 obras .* por Quien pide/);
    assert.ok(!linea.includes('SECRETO'));
    assert.equal((await pedir('/descargas', { rol: 'administrador', cuerpo: { ...PEDIDO, ids: [2] } })).status, 404);
    assert.equal((await pedir('/descargas', { rol: 'administrador', cuerpo: { ids: [] } })).status, 400);
});

test('una a la vez (409); si quien la pidió se va, queda libre; si se rompe a medio ZIP, la descarga falla', async () => {
    let modo = 'espera';
    let soltar;
    const pedir = await montar(rutasDePrueba({
        entradas: async function* () {
            yield { nombre: 'a.pdf', datos: Buffer.from('A') };
            if (modo === 'espera') await new Promise((r) => { soltar = r; });
            if (modo === 'rompe') throw new Error('se rompió');
        }
    }));
    const pide = (signal) => pedir('/descargas', { rol: 'administrador', cuerpo: PEDIDO, signal });
    const corte = new AbortController();
    assert.equal((await pide(corte.signal)).status, 200);
    assert.equal((await pide()).status, 409);
    corte.abort();
    modo = 'normal';
    let r;
    for (let i = 0; i < 100; i++) {
        r = await pide();
        if (r.status !== 409) break;
        await new Promise((s) => setTimeout(s, 20));
    }
    soltar();
    assert.equal(r.status, 200, 'quedó libre al irse');
    leerZip(Buffer.from(await r.arrayBuffer()));
    modo = 'rompe';
    await assert.rejects(async () => (await pide()).arrayBuffer(), 'nunca un ZIP incompleto que parezca bueno');
});
