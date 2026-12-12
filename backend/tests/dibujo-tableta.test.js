// TAL-07 (11-dic-2026) · Se prueban las fotos y las respuestas de las rutas sin red, base ni archivos reales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { dibujoTabletaEncendida, ligaAppDibujo } from '../src/utils/dibujoTableta.js';

// En modo producción no se cargan archivos de entorno. La prueba inyecta la obra y la subida.
process.env.NODE_ENV = 'production';
// TAL-07 (11-dic-2026) · Se silencian los mensajes con emojis que pueden tumbar el lector de pruebas de Node 22.
for (const m of ['log', 'info', 'debug']) console[m] = () => {};

// TAL-07 (11-dic-2026) · Se revisa sharp primero porque la subida existente también lo carga para los tickets.
let motivoSinSharp;
const sharp = await import('sharp').then((modulo) => modulo.default).catch((error) => {
    motivoSinSharp = `No se pudo cargar sharp (${error.code || error.name})`;
    return null;
});
const imagen = (width, height) => sharp({ create: { width, height, channels: 3, background: '#ffffff' } });

const { crearRutasSubirProduccion, convertirImagenes } = sharp ? await import('../src/routes/subirProduccion.routes.js') : {};
const { esPDF, nombreEnDrive } = sharp ? await import('../src/services/subirProduccion.service.js') : {};
const { avisarConfigAlArrancar } = await import('../src/utils/revisarConfig.js');

const LIGA_HTTPS = 'https://dibujo.example/abrir';
const LIGA_APP = 'dibujo-prueba.1://abrir';
const SUBIDA = { TALLER_SUBIR_PRODUCCION: '1' };
const FOTOS = { ...SUBIDA, TALLER_DIBUJO_TABLETA: '1' };
const ESTADO_DE_HOY = { activo: true, puedeSubir: true, maxMB: 25, maxArchivos: 10, areas: ['manufactura', 'herreria'] };
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
const TEXTO = Buffer.from('archivo de prueba');

// TAL-07 (11-dic-2026) · Se pasan las peticiones directo al router para probar el filtro real de multer.
const escenario = (env) => {
    const subidas = [];
    const router = crearRutasSubirProduccion({
        env,
        verificarSesion: (req, res, next) => { req.usuario = { rol: 'administrador' }; next(); },
        buscarProyecto: async (id) => ({ id, nombre: 'Obra de prueba' }),
        subir: async ({ archivos, area }) => {
            subidas.push(archivos);
            return { subidos: archivos.map((f) => ({ nombre: nombreEnDrive(area, f.originalname) })), movidos: [] };
        }
    });
    const pedir = (method, url, archivos = []) => new Promise((resolve, reject) => {
        const limite = 'limite-dibujo-prueba';
        const partes = [Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="area"\r\n\r\nmanufactura\r\n`)];
        for (const { nombre, tipo, contenido } of archivos) {
            partes.push(Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="archivos"; filename="${nombre}"\r\nContent-Type: ${tipo}\r\n\r\n`), contenido, Buffer.from('\r\n'));
        }
        partes.push(Buffer.from(`--${limite}--\r\n`));
        const cuerpo = Buffer.concat(partes);
        const headers = method === 'GET' ? {} : {
            'content-type': `multipart/form-data; boundary=${limite}`, 'content-length': cuerpo.length
        };
        const req = Object.assign(Readable.from(method === 'GET' ? [] : [cuerpo]), { method, url, headers });
        const res = {
            statusCode: 200,
            status(codigo) { this.statusCode = codigo; return this; },
            json(json) { resolve({ status: this.statusCode, json: JSON.parse(JSON.stringify(json)) }); }
        };
        router(req, res, (error) => reject(error || new Error('No se encontró la ruta de prueba')));
    });
    return { subidas, estado: () => pedir('GET', '/subir-produccion/estado'), subir: (...archivos) => pedir('POST', '/1/subir-produccion', archivos) };
};

// TAL-07 (11-dic-2026) · La app es opcional y las ligas inseguras o mal formadas se omiten.
test('dibujo apagado por omisión y liga HTTPS o de app', () => {
    assert.equal(dibujoTabletaEncendida({}), false);
    assert.equal(dibujoTabletaEncendida({ TALLER_DIBUJO_TABLETA: ' SÍ ' }), true);
    for (const liga of ['', 'javascript:alert(1)', 'JAVASCRIPT://abrir', 'data://abrir', 'http://dibujo.example', 'https://']) {
        assert.equal(ligaAppDibujo({ TALLER_DIBUJO_APP_URL: liga }), null);
    }
    assert.equal(ligaAppDibujo({ TALLER_DIBUJO_APP_URL: LIGA_HTTPS }), LIGA_HTTPS);
    assert.equal(ligaAppDibujo({ TALLER_DIBUJO_APP_URL: LIGA_APP }), LIGA_APP);
});

test('estado sin fotos, con fotos sin liga y con fotos y liga', { skip: motivoSinSharp }, async () => {
    assert.deepEqual(await escenario({ ...SUBIDA, TALLER_DIBUJO_APP_URL: LIGA_APP }).estado(), {
        status: 200, json: { success: true, data: ESTADO_DE_HOY }
    });
    assert.deepEqual(await escenario({ ...FOTOS, TALLER_DIBUJO_APP_URL: '' }).estado(), {
        status: 200, json: { success: true, data: { ...ESTADO_DE_HOY, imagenes: true } }
    });
    assert.deepEqual(await escenario({ ...FOTOS, TALLER_DIBUJO_APP_URL: LIGA_APP }).estado(), {
        status: 200, json: { success: true, data: { ...ESTADO_DE_HOY, imagenes: true, dibujoApp: LIGA_APP } }
    });
});

// TAL-07 (11-dic-2026) · El aviso de arranque solo sale si las fotos se ofrecen y falta una liga válida.
test('arranque: avisa de la liga sin mostrar su valor ni impedir la revisión', async (t) => {
    const avisos = [];
    const avisar = console.warn;
    console.warn = (texto) => { if (texto.includes('TALLER_DIBUJO')) avisos.push(texto); };
    const bandera = process.env.TALLER_DIBUJO_TABLETA;
    const liga = process.env.TALLER_DIBUJO_APP_URL;
    t.after(() => {
        console.warn = avisar;
        if (bandera === undefined) delete process.env.TALLER_DIBUJO_TABLETA;
        else process.env.TALLER_DIBUJO_TABLETA = bandera;
        if (liga === undefined) delete process.env.TALLER_DIBUJO_APP_URL;
        else process.env.TALLER_DIBUJO_APP_URL = liga;
    });
    process.env.TALLER_DIBUJO_APP_URL = 'http://dibujo.example/abrir';
    process.env.TALLER_DIBUJO_TABLETA = '0';
    assert.ok(await avisarConfigAlArrancar());
    assert.equal(avisos.length, 0);
    process.env.TALLER_DIBUJO_TABLETA = '1';
    assert.ok(await avisarConfigAlArrancar());
    assert.equal(avisos.length, 1);
    process.env.TALLER_DIBUJO_APP_URL = LIGA_APP;
    assert.ok(await avisarConfigAlArrancar());
    assert.deepEqual(avisos, [
        '[config] TALLER_DIBUJO_TABLETA está encendida sin una liga válida en TALLER_DIBUJO_APP_URL.'
    ]);
});

// TAL-07 (11-dic-2026) · Se comprueba qué archivos deja pasar el filtro en los dos estados de la bandera.
test('apagada rechaza PNG con el mensaje de hoy; encendida deja pasar JPG y PNG al revisar el contenido', { skip: motivoSinSharp }, async () => {
    const png = { nombre: 'foto.png', tipo: 'image/png', contenido: TEXTO };
    const apagada = escenario(SUBIDA);
    assert.deepEqual(await apagada.subir(png), { status: 400, json: { success: false, message: '«foto.png» no es un PDF.' } });
    assert.equal(apagada.subidas.length, 0);

    const encendida = escenario(FOTOS);
    for (const archivo of [png, { nombre: 'foto.jpg', tipo: 'application/octet-stream', contenido: TEXTO }]) {
        assert.deepEqual(await encendida.subir(archivo), {
            status: 400, json: { success: false, message: `«${archivo.nombre}» no es una imagen ni un PDF` }
        });
    }
    for (const [extension, tipo] of [['gif', 'image/gif'], ['heic', 'image/heic']]) {
        assert.deepEqual(await encendida.subir({ nombre: `foto.${extension}`, tipo, contenido: TEXTO }), {
            status: 400, json: { success: false, message: `«foto.${extension}» no es un PDF.` }
        });
    }
    assert.equal(encendida.subidas.length, 0);
    const respuesta = await encendida.subir({ nombre: 'plano.pdf', tipo: 'application/pdf', contenido: PDF });
    assert.equal(respuesta.status, 201);
    assert.deepEqual(encendida.subidas[0][0].buffer, PDF);
});

// TAL-07 (11-dic-2026) · Se verifica la hoja carta, el giro EXIF y la entrega de los PDF a la subida existente.
test('convertirImagenes: de PNG a un PDF de una página horizontal', { skip: motivoSinSharp }, async () => {
    const buffer = await imagen(30, 20).png().toBuffer();
    const [foto] = await convertirImagenes([{ originalname: 'foto.PNG', mimetype: 'image/png', buffer, size: buffer.length }]);
    assert.equal(foto.originalname, 'foto.pdf');
    assert.equal(foto.size, foto.buffer.length);
    assert.equal(esPDF(foto.buffer), true);
    const contenido = foto.buffer.toString('latin1');
    assert.match(contenido, /\/MediaBox \[0 0 792 612\]/);
    assert.equal(contenido.match(/\/Type \/Page\b/g)?.length, 1);
});

test('encendida: JPG y PNG llegan a la subida como PDF, con giro y tamaño ajustados', { skip: motivoSinSharp }, async () => {
    const jpg = await imagen(4200, 200).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const png = await imagen(20, 30).png().toBuffer();
    const encendida = escenario(FOTOS);
    const respuesta = await encendida.subir(
        { nombre: 'giro', tipo: 'image/jpeg', contenido: jpg },
        { nombre: 'foto.png', tipo: 'application/octet-stream', contenido: png }
    );
    assert.equal(respuesta.status, 201);
    assert.deepEqual(respuesta.json.data.subidos.map((f) => f.nombre), ['MANUFACTURA - giro.pdf', 'MANUFACTURA - foto.pdf']);
    assert.ok(encendida.subidas[0].every((f) => esPDF(f.buffer)));
    const contenido = encendida.subidas[0][0].buffer.toString('latin1');
    assert.match(contenido, /\/MediaBox \[0 0 612 792\]/);
    assert.match(contenido, /\/Height 4000\b/);
});
