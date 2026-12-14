// 12-dic-2026 · Probar la ruta real con camionetas inventadas, base y B2 en memoria.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { Duplex } from 'node:stream';
import { test, beforeEach } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { crearB2DeMentira, ENV_B2_DE_MENTIRA } from './_b2DeMentira.js';

process.env.NODE_ENV = 'production';
process.env.DATABASE_URL = 'postgres://base-de-prueba.invalid/taller';
process.env.JWT_SECRET = randomUUID();
process.env.CUENTAS3G_MODO = '';
const { sequelize } = await import('../src/config/database.js');
const { Camioneta, Usuario } = await import('../src/models/index.js');
const { default: rutas } = await import('../src/routes/camionetas.routes.js');
const { documentosCamionetasActivos } = await import('../src/config/documentosCamionetas.js');
const { estadoVencimientoDocumento, validarArchivoDocumento } = await import('../src/services/documentosCamionetas.service.js');

const CAMIONETA = { id: 11, nombre: 'Equipo de prueba' };
const BASE = '/api/camionetas';
const FICHA = `${BASE}/${CAMIONETA.id}/documentos`;
const PDF = Buffer.from('%PDF-1.4\n% Muestra ficticia\n%%EOF\n');
const USUARIOS = {
    21: { id: 21, nombre: 'Persona de prueba A', rol: 'administrador', activo: true },
    22: { id: 22, nombre: 'Persona de prueba B', rol: 'encargado', activo: true },
    23: { id: 23, nombre: 'Persona de prueba C', rol: 'supervisor', activo: true },
    24: { id: 24, rol: 'compras', activo: true },
    25: { id: 25, rol: 'compras', activo: true }
};
const app = express();
app.use(express.json());
app.use(BASE, rutas);

// 12-dic-2026 · Pasar HTTP y archivos por dos flujos locales, sin abrir un puerto.
class CanalPrueba extends Duplex {
    _read() {}
    _write(datos, codificacion, hecho) {
        this.par.push(Buffer.from(datos));
        hecho();
    }
    _final(hecho) {
        this.par.push(null);
        hecho();
    }
    setTimeout() { return this; }
}

const pedir = (metodo, path, { usuario, datos, cabeceras } = {}) => new Promise((resolve, reject) => {
    const canal = new CanalPrueba();
    const receptor = new CanalPrueba();
    canal.par = receptor;
    receptor.par = canal;
    const servidor = http.createServer(app);
    servidor.emit('connection', receptor);

    const cuerpo = Buffer.isBuffer(datos) ? datos : datos ? Buffer.from(JSON.stringify(datos)) : null;
    const headers = {
        ...(usuario ? { Authorization: `Bearer ${jwt.sign({ id: usuario }, process.env.JWT_SECRET)}` } : {}),
        ...(cuerpo ? { 'Content-Length': cuerpo.length, 'Content-Type': 'application/json' } : {}),
        ...cabeceras
    };
    const peticion = http.request({ method: metodo, path, headers, createConnection: () => canal }, (res) => {
        const partes = [];
        res.on('data', (parte) => partes.push(parte));
        res.on('error', reject);
        res.on('end', () => {
            receptor.destroy();
            canal.destroy();
            const buffer = Buffer.concat(partes);
            const json = res.headers['content-type']?.includes('application/json') ? JSON.parse(buffer.toString()) : null;
            resolve({ status: res.statusCode, headers: res.headers, buffer, data: json?.data, json });
        });
    });
    peticion.on('error', reject);
    peticion.end(cuerpo);
});

// 12-dic-2026 · Enviar el nombre del archivo como lo manda el navegador, en UTF-8.
const subir = (usuario, { bytes = PDF, ruta = FICHA, nombre = 'muestra.pdf', ...cambios } = {}) => {
    const limite = 'documento-de-prueba';
    const campos = { tipo: 'poliza', fecha_documento: '2026-12-01', ...cambios };
    const datos = Buffer.concat([
        ...Object.entries(campos).map(([campo, valor]) =>
            Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${campo}"\r\n\r\n${valor}\r\n`)),
        Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="archivo"; filename="${nombre}"\r\nContent-Type: application/pdf\r\n\r\n`),
        bytes, Buffer.from(`\r\n--${limite}--\r\n`)
    ]);
    return pedir('POST', ruta, { usuario, datos, cabeceras: { 'Content-Type': `multipart/form-data; boundary=${limite}` } });
};

beforeEach((t) => {
    delete process.env.TALLER_DOCS_CAMIONETAS;
    delete process.env.TALLER_DOCS_CAMIONETAS_CARGA_ID;
    for (const k of [...Object.keys(ENV_B2_DE_MENTIRA), 'TALLER_B2_PREFIJO']) delete process.env[k];
    t.mock.method(Usuario, 'findByPk', async (id) => USUARIOS[id] ?? null);
    t.mock.method(Camioneta, 'findAll', async () => [CAMIONETA]);
    t.mock.method(globalThis, 'fetch', async () => assert.fail('No debe haber llamadas de red.'));
});

// 12-dic-2026 · La respuesta histórica de la lista y su autenticación siguen iguales.
test('apagada por omisión o con 0: lista igual, rutas nuevas 404 y ninguna consulta nueva', async (t) => {
    const consultar = t.mock.method(sequelize, 'query', () => assert.fail('No se deben consultar documentos.'));
    for (const valor of [undefined, '', '0']) {
        if (valor === undefined) delete process.env.TALLER_DOCS_CAMIONETAS;
        else process.env.TALLER_DOCS_CAMIONETAS = valor;
        assert.equal(documentosCamionetasActivos(), false);
        const lista = await pedir('GET', BASE, { usuario: 21 });
        assert.equal(lista.status, 200);
        assert.deepEqual(lista.json, { success: true, data: { camionetas: [CAMIONETA] } });
        assert.equal((await pedir('GET', BASE)).status, 401);
        for (const [metodo, ruta] of [['GET', FICHA], ['POST', FICHA],
            ['GET', `${FICHA}/1/archivo`], ['PATCH', `${FICHA}/1`]]) {
            assert.equal((await pedir(metodo, ruta)).status, 404);
            assert.equal((await pedir(metodo, ruta, { usuario: 21 })).status, 404);
        }
    }
    assert.equal(consultar.mock.callCount(), 0);
});

// 12-dic-2026 · El límite incluye hoy y los siguientes 30 días del calendario.
test('calcula vencido, por vencer, al día y sin fecha', () => {
    const hoy = '2027-01-01';
    for (const [vence, estado] of [
        ['2026-12-31', 'vencido'], [hoy, 'por_vencer'], ['2027-01-31', 'por_vencer'],
        ['2027-02-01', 'al_dia'], [null, 'sin_vencimiento']
    ]) assert.equal(estadoVencimientoDocumento(vence, hoy), estado);
});

test('el tamaño y contenido real mandan sobre el nombre y el MIME del archivo', async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
    const falso = Buffer.from('<html>%PDF-1.7\n%%EOF');
    assert.deepEqual(await validarArchivoDocumento({ buffer: png, originalname: 'muestra.pdf' }),
        { nombre: 'muestra.png', tipo: 'image/png' });
    await assert.rejects(validarArchivoDocumento({ buffer: falso, originalname: 'muestra.pdf' }), { status: 415 });
    await assert.rejects(validarArchivoDocumento({ buffer: Buffer.alloc(25 * 1024 * 1024 + 1), originalname: 'muestra.pdf' }),
        { status: 413 });
});

// 12-dic-2026 · El almacén apagado permite consultar la ficha y bloquea la carga.
test('sin almacén se informa antes de leer el archivo', async (t) => {
    process.env.TALLER_DOCS_CAMIONETAS = '1';
    const consultar = t.mock.method(sequelize, 'query', async (sql) => sql.includes('FROM camionetas') ? [CAMIONETA] : []);
    assert.deepEqual((await pedir('GET', FICHA, { usuario: 21 })).data,
        { documentos: [], almacenConfigurado: false });
    assert.equal(consultar.mock.callCount(), 2);
    const carga = await subir(21);
    assert.equal(carga.status, 503);
    assert.match(carga.json.message, /almacén de archivos del Taller no está configurado/);
    assert.equal(consultar.mock.callCount(), 2);
});

// 12-dic-2026 · Imitar las filas y la transacción para probar el flujo sin base externa.
const guardarEnMemoria = (t) => {
    const filas = [];
    // 12-dic-2026 · Observar el historial y cuándo se pide la conexión de escritura.
    const movimientos = [];
    const transaccion = t.mock.method(sequelize, 'transaction', async (operacion) => {
        const inicio = filas.length;
        try {
            return await operacion({});
        } catch (error) {
            filas.length = inicio;
            throw error;
        }
    });
    t.mock.method(sequelize, 'query', async (sql, { bind }) => {
        const deCamioneta = filas.filter((d) => d.camioneta_id === Number(bind.camioneta)).reverse();
        const visible = deCamioneta.find((d) => !d.oculto && d.id === Number(bind.id ?? bind.reemplazo));
        if (sql.includes('FROM camionetas WHERE')) return Number(bind.camioneta) === CAMIONETA.id ? [CAMIONETA] : [];
        if (sql.includes('SELECT DISTINCT ON')) {
            const visibles = filas.filter((d) => !d.oculto && bind.ids.includes(d.camioneta_id));
            return [...new Map(visibles.map((d) => [d.serie, d])).values()];
        }
        if (sql.includes('LEFT JOIN usuarios')) {
            return deCamioneta.filter((d) => bind.puedeEditar || !d.oculto).map(({ archivo_clave, ...d }) => ({
                ...d, subido_por_nombre: USUARIOS[d.subido_por].nombre, ocultado_por_nombre: USUARIOS[d.ocultado_por]?.nombre,
            }));
        }
        if (sql.includes('SELECT serie')) return visible?.tipo === bind.tipo ? [visible] : [];
        if (sql.includes('SELECT archivo_clave')) return visible ? [visible] : [];
        if (sql.includes('INSERT INTO documentos_camionetas (')) {
            const { camioneta, serie, tipo, clave, nombre, formato, fecha, vencimiento, chofer, notas, usuario } = bind;
            const id = filas.length + 1;
            filas.push({
                id, camioneta_id: Number(camioneta), serie, tipo, archivo_clave: clave, archivo_nombre: nombre,
                archivo_tipo: formato, fecha_documento: fecha, fecha_vencimiento: vencimiento, chofer, notas,
                subido_por: usuario, subido_en: new Date(), oculto: false
            });
            return [{ id }];
        }
        if (sql.includes('UPDATE documentos_camionetas')) {
            const fila = deCamioneta.find((d) => d.id === Number(bind.id));
            if (!fila) return [];
            // 12-dic-2026 · Imitar el registro de movimientos solo si la consulta lo escribe.
            if (fila.oculto !== bind.oculto && sql.includes('INSERT INTO documentos_camionetas_movimientos')) {
                movimientos.push({ documento_id: fila.id, oculto: bind.oculto, usuario: bind.usuario, fecha: new Date() });
            }
            if (bind.oculto && !fila.oculto) {
                fila.ocultado_por = bind.usuario;
                fila.ocultado_en = new Date();
            }
            fila.oculto = bind.oculto;
            return [{ id: fila.id, oculto: fila.oculto }];
        }
        assert.fail('Consulta de documentos inesperada.');
    });
    return { movimientos, transaccion };
};

// 12-dic-2026 · Comprobar el nombre que queda guardado después de pasar por Multer.
test('conserva los acentos del nombre original en archivo_nombre', async (t) => {
    process.env.TALLER_DOCS_CAMIONETAS = '1';
    Object.assign(process.env, ENV_B2_DE_MENTIRA);
    guardarEnMemoria(t);
    globalThis.fetch = crearB2DeMentira().pedir;

    const nombre = 'Póliza circulación.pdf';
    const carga = await subir(21, { nombre });
    assert.equal(carga.status, 201);
    const lista = await pedir('GET', FICHA, { usuario: 21 });
    assert.equal(lista.data.documentos[0].archivo_nombre, nombre);
});

// 12-dic-2026 · La sesión sola permite ver las camionetas, pero no sus documentos ni avisos.
test('los roles sin permiso reciben 403 al listar y descargar y no reciben avisos', async (t) => {
    process.env.TALLER_DOCS_CAMIONETAS = '1';
    Object.assign(process.env, ENV_B2_DE_MENTIRA);
    guardarEnMemoria(t);
    const b2 = crearB2DeMentira();
    globalThis.fetch = b2.pedir;

    const carga = await subir(21, { tipo: 'licencia', chofer: 'Chofer de prueba' });
    assert.equal(carga.status, 201);
    const ficha = await pedir('GET', FICHA, { usuario: 23 });
    const archivo = await pedir('GET', `${FICHA}/${carga.data.id}/archivo`, { usuario: 23 });
    const lista = await pedir('GET', BASE, { usuario: 23 });
    assert.deepEqual([ficha.status, archivo.status, lista.status], [403, 403, 200]);
    assert.deepEqual(lista.json, { success: true, data: { camionetas: [CAMIONETA] } });
    assert.deepEqual(b2.llamadas.map(([metodo]) => metodo), ['PUT']);
});

// 12-dic-2026 · Cada cambio real conserva quién lo hizo y cuándo, incluso al volver a quitar.
test('registra todas las retiradas y recuperaciones sin duplicar los reintentos', async (t) => {
    process.env.TALLER_DOCS_CAMIONETAS = '1';
    Object.assign(process.env, ENV_B2_DE_MENTIRA);
    const { movimientos } = guardarEnMemoria(t);
    globalThis.fetch = crearB2DeMentira().pedir;
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-12T12:00:00Z') });

    const carga = await subir(21);
    assert.equal(carga.status, 201);
    const { id } = carga.data;
    const cambios = [
        [21, true, '2026-12-12T13:00:00Z'],
        [22, false, '2026-12-12T14:00:00Z'],
        [22, true, '2026-12-12T15:00:00Z']
    ];
    for (const [usuario, oculto, fecha] of cambios) {
        t.mock.timers.setTime(Date.parse(fecha));
        const resultado = await pedir('PATCH', `${FICHA}/${id}`, { usuario, datos: { oculto } });
        assert.deepEqual(resultado.data, { id, oculto });
    }
    t.mock.timers.setTime(Date.parse('2026-12-12T16:00:00Z'));
    const repetido = await pedir('PATCH', `${FICHA}/${id}`, { usuario: 21, datos: { oculto: true } });
    assert.deepEqual(repetido.data, { id, oculto: true });
    assert.deepEqual(movimientos, cambios.map(([usuario, oculto, fecha]) => ({
        documento_id: id, usuario, oculto, fecha: new Date(fecha)
    })));
});

// 12-dic-2026 · La subida a B2 termina antes de ocupar una conexión de escritura.
test('sube antes de abrir la transacción y no la abre si B2 falla', async (t) => {
    process.env.TALLER_DOCS_CAMIONETAS = '1';
    Object.assign(process.env, ENV_B2_DE_MENTIRA);
    const { transaccion } = guardarEnMemoria(t);
    let falla = true;
    const b2 = crearB2DeMentira({ falla: () => falla });
    const transaccionesAlSubir = [];
    globalThis.fetch = async (...args) => {
        transaccionesAlSubir.push(transaccion.mock.callCount());
        return b2.pedir(...args);
    };

    assert.equal((await subir(21)).status, 502);
    assert.equal(transaccion.mock.callCount(), 0);
    falla = false;
    assert.equal((await subir(21)).status, 201);
    assert.deepEqual(transaccionesAlSubir, [0, 0]);
    assert.equal(transaccion.mock.callCount(), 1);
});

test('sube, abre, renueva, lista, quita y recupera con los permisos de camionetas', async (t) => {
    process.env.TALLER_DOCS_CAMIONETAS = '1';
    Object.assign(process.env, ENV_B2_DE_MENTIRA, { TALLER_PRODUCCION_B2: '' });
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-01T18:00:00Z') });
    guardarEnMemoria(t);
    let fallaB2 = false;
    const b2 = crearB2DeMentira({ falla: () => fallaB2 });
    globalThis.fetch = b2.pedir;

    assert.equal((await pedir('GET', FICHA)).status, 401);
    assert.equal((await subir(23)).status, 403);
    assert.equal((await pedir('PATCH', `${FICHA}/1`, { usuario: 23, datos: { oculto: true } })).status, 403);
    assert.equal((await subir(21, { bytes: Buffer.from('Contenido de texto') })).status, 415);
    assert.equal((await subir(22, { tipo: 'licencia' })).status, 400);
    assert.equal((await subir(22, { fecha_vencimiento: '2026-02-30' })).status, 400);
    assert.deepEqual(b2.llamadas, []);

    const primera = await subir(21, { fecha_vencimiento: '2026-12-20', chofer: 'Dato que no aplica' });
    assert.equal(primera.status, 201);
    const antigua = primera.data.id;
    // 12-dic-2026 · Los avisos y la lectura se prueban con los mismos roles que editan.
    const resumen = async (rol = 21) => (await pedir('GET', BASE, { usuario: rol })).data.documentos_camionetas;
    assert.deepEqual(await resumen(), {
        activo: true, puedeEditar: true, almacenConfigurado: true, maxMB: 25,
        avisos: { [CAMIONETA.id]: { vencido: 1, por_vencer: 0 } }
    });
    assert.equal((await resumen(22)).puedeEditar, true);

    const suplente = await subir(22, { reemplaza_id: antigua, fecha_vencimiento: '2027-01-31' });
    assert.equal(suplente.status, 201);
    const nueva = suplente.data.id;
    const licencia = await subir(22, { tipo: 'licencia', chofer: 'Chofer de prueba', fecha_vencimiento: '2027-02-01' });
    assert.equal(licencia.status, 201);
    assert.equal(b2.objetos.size, 3);

    const listar = async (usuario) => (await pedir('GET', FICHA, { usuario })).data.documentos;
    const versiones = await listar(22);
    assert.deepEqual(versiones.map(({ id, vigente, vencimiento, chofer }) => [id, vigente, vencimiento, chofer]), [
        [licencia.data.id, true, 'al_dia', 'Chofer de prueba'], [nueva, true, 'por_vencer', null], [antigua, false, null, null]
    ]);
    assert.equal(versiones[2].subido_por, 21);
    assert.equal(versiones[2].archivo_clave, undefined);
    assert.deepEqual((await resumen()).avisos, { [CAMIONETA.id]: { vencido: 0, por_vencer: 1 } });

    const archivo = await pedir('GET', `${FICHA}/${antigua}/archivo`, { usuario: 22 });
    assert.equal(archivo.status, 200);
    assert.equal(archivo.headers['content-type'], 'application/pdf');
    assert.equal(archivo.headers['x-content-type-options'], 'nosniff');
    assert.deepEqual(archivo.buffer, PDF);
    assert.equal((await pedir('GET', `${BASE}/12/documentos/${antigua}/archivo`, { usuario: 22 })).status, 404);

    const cambiar = (usuario, oculto) => pedir('PATCH', `${FICHA}/${nueva}`, { usuario, datos: { oculto } });
    assert.equal((await cambiar(22, true)).status, 200);
    assert.equal((await cambiar(21, true)).status, 200);
    assert.deepEqual((await listar(22)).filter((d) => !d.oculto).map((d) => d.id), [licencia.data.id, antigua]);
    const quitada = (await listar(21)).find((d) => d.id === nueva);
    assert.equal(quitada.oculto, true);
    assert.equal(quitada.ocultado_por, 22);
    assert.ok(quitada.ocultado_en);
    assert.deepEqual((await resumen()).avisos, { [CAMIONETA.id]: { vencido: 1, por_vencer: 0 } });
    assert.equal((await pedir('GET', `${FICHA}/${nueva}/archivo`, { usuario: 22 })).status, 404);
    assert.equal((await cambiar(21, false)).status, 200);
    assert.equal((await listar(22)).find((d) => d.id === nueva).vigente, true);
    assert.equal(b2.objetos.size, 3);
    assert.ok(b2.llamadas.every(([metodo]) => metodo !== 'DELETE'));

    fallaB2 = true;
    assert.equal((await subir(21)).status, 502);
    assert.equal((await listar(21)).length, 3);
});

test('la cuenta de carga solo agrega documentos vigentes y no obtiene datos previos', async (t) => {
    Object.assign(process.env, ENV_B2_DE_MENTIRA);
    guardarEnMemoria(t);
    const b2 = crearB2DeMentira();
    globalThis.fetch = b2.pedir;
    process.env.TALLER_DOCS_CAMIONETAS_CARGA_ID = '24';
    assert.equal((await subir(24)).status, 404);
    assert.equal((await pedir('GET', BASE, { usuario: 24 })).data.documentos_camionetas, undefined);
    process.env.TALLER_DOCS_CAMIONETAS = '1';
    for (const valor of ['', '024', '24,25', '24x', '23']) {
        process.env.TALLER_DOCS_CAMIONETAS_CARGA_ID = valor;
        assert.equal((await subir(24)).status, 403);
        assert.equal((await subir(23)).status, 403);
    }
    process.env.TALLER_DOCS_CAMIONETAS_CARGA_ID = '24';
    assert.equal((await subir(25)).status, 403);
    assert.equal((await subir(24, { tipo: 'licencia', chofer: 'Prueba' })).status, 403);
    assert.equal((await subir(24, { reemplaza_id: '1' })).status, 403);
    assert.equal((await subir(24, { fecha_documento: '2001-01-01', fecha_vencimiento: '2001-02-01' })).status, 400);
    assert.equal(b2.llamadas.length, 0);
    const carga = await subir(24);
    assert.equal(carga.status, 201);
    const sesion = { usuario: 24 };
    const acceso = (await pedir('GET', BASE, sesion)).data.documentos_camionetas;
    assert.deepEqual(acceso, { activo: true, soloCarga: true, puedeEditar: false, almacenConfigurado: true, maxMB: 25, avisos: {} });
    assert.equal((await pedir('GET', FICHA, sesion)).status, 403);
    assert.equal((await pedir('GET', `${FICHA}/${carga.data.id}/archivo`, sesion)).status, 403);
    assert.equal((await pedir('PATCH', `${FICHA}/${carga.data.id}`, { ...sesion, datos: { oculto: true } })).status, 403);
    const lista = await pedir('GET', FICHA, { usuario: 21 });
    assert.equal(lista.data.documentos[0].subido_por, 24);
    delete process.env.TALLER_DOCS_CAMIONETAS_CARGA_ID;
    assert.equal((await subir(24)).status, 403);
    assert.equal((await pedir('GET', BASE, sesion)).data.documentos_camionetas, undefined);
});
