/**
 * TAL-01 (10-dic-2026): prueba el destino, el aviso y la lectura de los tickets de 2027.
 * Todo es de mentira: la base y los almacenes no se llaman por red.
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Op } from 'sequelize';

// TAL-01 (10-dic-2026): el proceso de pruebas usa solo valores inventados y no carga .env.
for (const metodo of ['log', 'info', 'debug', 'warn', 'error']) console[metodo] = () => {};
process.env.NODE_ENV = 'production';
process.env.DATABASE_URL = 'postgres://prueba:prueba@base-taller.invalid:9/prueba';

const ENV = {
    TALLER_PRODUCCION_B2: '1',
    TALLER_TICKETS_B2: '1',
    TALLER_B2_KEY_ID: 'CLAVEFICTICIA',
    TALLER_B2_KEY: 'SECRETO-INVENTADO-PARA-PRUEBAS',
    TALLER_B2_BUCKET: 'almacen-de-prueba',
    TALLER_B2_ENDPOINT: 'https://s3.region-prueba.b2.invalid'
};
const DRIVE = {
    GOOGLE_OAUTH_CLIENT_ID: 'CLIENTE-OAUTH-DE-PRUEBA',
    GOOGLE_OAUTH_CLIENT_SECRET: 'SECRETO-OAUTH-DE-PRUEBA',
    GOOGLE_OAUTH_REFRESH_TOKEN: 'PERMISO-OAUTH-DE-PRUEBA'
};
const VARIABLES = [...Object.keys(ENV), ...Object.keys(DRIVE), 'TALLER_B2_PREFIJO', 'TALLER_CARPETA_ESTABLE',
    'TICKET_DRIVE_DESDE_SERVIDOR', 'WHATSAPP_PUENTE_TOKEN'];
const ponerEnv = (env) => {
    for (const nombre of VARIABLES) {
        if (env[nombre] === undefined) delete process.env[nombre];
        else process.env[nombre] = env[nombre];
    }
};
ponerEnv({});

// TAL-01 (10-dic-2026): se importan los servicios después de preparar el entorno de prueba.
const B = await import('../src/services/produccionB2.service.js');
const T = await import('../src/services/ticketDrive.service.js');
const { guardarClasificacion } = await import('../src/services/googleDrive.service.js');
const { uploadTicketToDrive } = await import('../src/controllers/pedidos.controller.js');
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');
const { AvisoWhatsApp, ProduccionProyecto } = await import('../src/models/index.js');
const { sequelize } = await import('../src/config/database.js');
const { default: TicketDrive } = await import('../src/models/TicketDrive.js');

// TAL-01 (10-dic-2026): cualquier llamada a la base o red fuera de las piezas falsas falla la prueba.
const fetchOriginal = globalThis.fetch;
const existeOriginal = fs.existsSync;
const sinLlamar = () => assert.fail('Esta pieza no se debe llamar');
let fetchInesperado;
let consultaInesperada;
beforeEach((t) => {
    ponerEnv({});
    t.mock.method(fs, 'existsSync', (ruta) =>
        String(ruta).endsWith('/google-oauth-token.json') ? false : existeOriginal(ruta));
    consultaInesperada = t.mock.method(sequelize, 'query', sinLlamar);
    fetchInesperado = t.mock.fn(sinLlamar);
    globalThis.fetch = fetchInesperado;
});
afterEach(() => {
    ponerEnv({});
    globalThis.fetch = fetchOriginal;
    assert.equal(fetchInesperado.mock.callCount(), 0);
    assert.equal(consultaInesperada.mock.callCount(), 0);
});

// TAL-01 (10-dic-2026): B2 de mentira, a partir de produccion-b2.test.js, con subir, listar y leer en memoria.
const escaparXml = (texto) => String(texto).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const crearB2DeMentira = ({ falla = () => false } = {}) => {
    const objetos = new Map();
    const llamadas = [];
    const pedir = async (url, { method, headers, body }) => {
        const u = new URL(url);
        assert.equal(u.origin, ENV.TALLER_B2_ENDPOINT);
        const [, bucket, ...partes] = u.pathname.split('/');
        assert.equal(bucket, ENV.TALLER_B2_BUCKET);
        assert.match(headers.Authorization, /^AWS4-HMAC-SHA256 Credential=CLAVEFICTICIA\/\d{8}\/region-prueba\/s3\/aws4_request, /);
        assert.ok(!JSON.stringify(headers).includes(ENV.TALLER_B2_KEY));
        const clave = partes.map(decodeURIComponent).join('/');
        llamadas.push([method, clave]);
        if (falla(method, clave)) return new Response('<Error><Code>FallaDePrueba</Code></Error>', { status: 503 });
        if (method === 'PUT') {
            objetos.set(clave, { pdf: Buffer.from(body), tipo: headers['content-type'], modificado: new Date().toISOString() });
            return new Response('', { status: 200 });
        }
        if (method === 'GET' && !clave) {
            const prefijo = u.searchParams.get('prefix');
            const lista = [...objetos].filter(([k]) => k.startsWith(prefijo)).map(([k, obj]) =>
                `<Contents><Key>${escaparXml(k)}</Key><LastModified>${obj.modificado}</LastModified><Size>${obj.pdf.length}</Size></Contents>`);
            return new Response(`<ListBucketResult>${lista.join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`);
        }
        if (method === 'GET') {
            const obj = objetos.get(clave);
            if (!obj) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
            return new Response(obj.pdf, { headers: { 'content-type': obj.tipo, 'content-length': String(obj.pdf.length) } });
        }
        return new Response('', { status: 400 });
    };
    return { objetos, llamadas, pedir };
};

// TAL-01 (10-dic-2026): una obra y un ticket inventados sirven para comparar ambos caminos.
const NOMBRE = 'OBRA DE PRUEBA 2027';
const PEDIDO = { id: 901, ticket_id: 'PED-050127-0913-00', proyecto: NOMBRE, estado: 'pendiente' };
const ARCHIVO = `Ticket-${PEDIDO.ticket_id}.pdf`;
const PDF = Buffer.from('%PDF-1.4\n% Ticket de prueba\n%%EOF\n');
const atributos = ['id', 'nombre', 'drive_folder_id', 'archivos_ticket', 'spreadsheet_row_id', 'fecha_entrada'];
const obraDePrueba = (extra = {}) => {
    const obra = {
        id: 701, nombre: NOMBRE, spreadsheet_row_id: 'OPE_prueba', fecha_entrada: '2027-01-05',
        drive_folder_id: null, archivos_ticket: [], archivos_manufactura: [], archivos_herreria: [], ...extra
    };
    obra.update = async (cambios) => Object.assign(obra, cambios);
    obra.reload = async () => obra;
    return obra;
};
const subirTicket = (piezas = {}) => T.subirTicketADrive(PEDIDO.id, {
    cargarPedido: async () => PEDIDO, generarPDF: async () => PDF,
    buscarCarpeta: sinLlamar, subir: sinLlamar, escrituraConfigurada: () => false, avisarYAnotar: sinLlamar,
    ...piezas
});

// TAL-01 (10-dic-2026): las dos banderas deciden si hay alguna búsqueda nueva.
test('la bandera viene apagada y acepta las mismas formas que la de producción', () => {
    assert.equal(T.BANDERA_TICKETS_B2, 'TALLER_TICKETS_B2');
    assert.equal(T.ticketsB2Encendida({}), false);
    assert.equal(T.ticketsB2Encendida({ TALLER_TICKETS_B2: '1' }), false);
    assert.equal(T.ticketsB2Encendida({ TALLER_PRODUCCION_B2: '1' }), false);
    for (const valor of ['1', 'true', 'si', 'sí', 'ON', ' encendida ']) {
        assert.equal(T.ticketsB2Encendida({ TALLER_TICKETS_B2: valor, TALLER_PRODUCCION_B2: '1' }), true);
    }
    assert.equal(T.ticketsB2Encendida({ TALLER_TICKETS_B2: '0', TALLER_PRODUCCION_B2: '1' }), false);
});

test('apagada o sin producción en B2: una obra de Operación sigue sin carpeta en Drive', async (t) => {
    const obra = obraDePrueba();
    const buscarCarpeta = t.mock.fn(async () => ({ carpetaId: null, proyectoObj: obra }));
    for (const env of [{ TALLER_PRODUCCION_B2: '1' }, { TALLER_TICKETS_B2: '1' }]) {
        ponerEnv(env);
        const resultado = await subirTicket({
            buscarCarpeta, obraLlave: obra.spreadsheet_row_id, escrituraConfigurada: () => true,
            buscarObra: sinLlamar, guardarEnB2: sinLlamar, generarPDF: sinLlamar
        });
        assert.deepEqual(resultado, { estado: 'sin_carpeta', motivo: `Carpeta del proyecto "${NOMBRE}" no encontrada en Drive` });
    }
    assert.deepEqual(buscarCarpeta.mock.calls.map((c) => c.arguments), Array(2).fill([NOMBRE, { obraLlave: 'OPE_prueba' }]));
});

test('los pedidos cancelados, sin proyecto o borrados se descartan antes de buscar obra', async () => {
    ponerEnv(ENV);
    for (const pedido of [null, { ...PEDIDO, proyecto: '' }, { ...PEDIDO, estado: 'cancelado' }]) {
        const resultado = await subirTicket({ cargarPedido: async () => pedido, buscarObra: sinLlamar, guardarEnB2: sinLlamar });
        assert.equal(resultado.estado, 'no_aplica');
    }
});

// TAL-01 (10-dic-2026): las llaves anotadas tienen prioridad solo si todavía señalan a la obra.
test('busca por llave aun si la obra está cerrada y comprueba el nombre para los renglones del índice', async (t) => {
    const operacion = obraDePrueba({ nombre: 'OBRA RENOMBRADA DE PRUEBA', activo: false });
    const indice = obraDePrueba({ nombre: `${NOMBRE} / AMPLIACIÓN`, spreadsheet_row_id: '2027-ENERO_7', activo: false });
    const porLlave = t.mock.method(ProduccionProyecto, 'findOne', async ({ where }) =>
        where.spreadsheet_row_id === operacion.spreadsheet_row_id ? operacion : indice);
    const activa = obraDePrueba();
    const porNombre = t.mock.method(ProduccionProyecto, 'findAll', async () => [activa]);
    assert.equal(await T.obraDelTicket(NOMBRE, { obraLlave: operacion.spreadsheet_row_id }), operacion);
    assert.equal(await T.obraDelTicket(NOMBRE, { obraLlave: indice.spreadsheet_row_id }), indice);
    assert.deepEqual(porLlave.mock.calls.map((c) => c.arguments[0]), [operacion, indice].map((p) => ({
        where: { spreadsheet_row_id: p.spreadsheet_row_id }, attributes: atributos
    })));
    assert.equal(porNombre.mock.callCount(), 0);
    for (const llave of ['2027-ENERO_7', 'DICIEMBRE_14']) {
        assert.equal(await T.obraDelTicket(NOMBRE, {
            obraLlave: llave,
            buscarPorLlave: async () => obraDePrueba({ nombre: 'OTRA OBRA DE PRUEBA', spreadsheet_row_id: llave })
        }), activa);
    }
    assert.deepEqual(porNombre.mock.calls[0].arguments, [{ where: { nombre: NOMBRE, activo: true }, attributes: atributos, limit: 2 }]);
});

// TAL-01 (10-dic-2026): las tres formas de obra de 2027 guardan el PDF sin permiso de Drive.
for (const [segmento, llave] of [['OPE_prueba', 'OPE_prueba'], ['2027-ENERO_7', '2027-ENERO_7'], ['obra-701', null]]) {
    test(`guarda en B2 y avisa una vez para ${segmento}`, async (t) => {
        ponerEnv(ENV);
        const b2 = crearB2DeMentira();
        globalThis.fetch = b2.pedir;
        const obra = obraDePrueba({ spreadsheet_row_id: llave });
        const aviso = t.mock.fn(async () => {});
        const buscarObra = t.mock.fn(async () => obra);
        const resultado = await subirTicket({ obraLlave: llave, buscarObra, avisarYAnotar: aviso });
        const clave = `taller/produccion/${segmento}/${ARCHIVO}`;
        assert.deepEqual(buscarObra.mock.calls[0].arguments, [NOMBRE, { obraLlave: llave }]);
        assert.deepEqual(b2.llamadas, [['PUT', clave], ['GET', '']]);
        assert.deepEqual(b2.objetos.get(clave).pdf, PDF);
        assert.equal(b2.objetos.get(clave).tipo, 'application/pdf');
        assert.match(resultado.archivo.id, /^b2_/);
        assert.deepEqual(resultado, { estado: 'subido', archivo: { id: resultado.archivo.id, name: ARCHIVO, almacen: 'b2' } });
        assert.deepEqual(aviso.mock.calls.map((c) => c.arguments), [[{ proyecto: NOMBRE, proyectoObj: obra, archivo: resultado.archivo, fileName: ARCHIVO }]]);
        const cambios = T.cambiosTrasIntento({ intentos: 0 }, resultado);
        assert.equal(cambios.archivo_id, resultado.archivo.id);
        assert.equal(cambios.archivo_url, null);
    });
}

// TAL-01 (10-dic-2026): si la obra es de 2026 o el nombre queda ambiguo, todavía se usa Drive.
test('una obra de 2026, un nombre repetido o un nombre sin obra conservan la subida a Drive', async (t) => {
    ponerEnv(ENV);
    let obras = [];
    t.mock.method(ProduccionProyecto, 'findAll', async () => obras);
    const archivo = { id: 'archivo-drive-de-prueba', name: ARCHIVO };
    const buscarCarpeta = t.mock.fn(async () => ({ carpetaId: 'carpeta-de-prueba', proyectoObj: null }));
    const subir = t.mock.fn(async () => archivo);
    for (obras of [[obraDePrueba({ spreadsheet_row_id: 'DICIEMBRE_14' })],
        [obraDePrueba({ spreadsheet_row_id: null, fecha_entrada: '2026-12-14' })],
        [obraDePrueba(), obraDePrueba({ id: 702 })], []]) {
        assert.deepEqual(await subirTicket({
            buscarCarpeta, subir, escrituraConfigurada: () => true, guardarEnB2: sinLlamar, avisarYAnotar: async () => {}
        }), { estado: 'subido', archivo });
    }
    assert.deepEqual(buscarCarpeta.mock.calls.map((c) => c.arguments), Array(4).fill([NOMBRE]));
    assert.deepEqual(subir.mock.calls.map((c) => c.arguments), Array(4).fill(['carpeta-de-prueba', PDF, ARCHIVO]));
});

// TAL-01 (10-dic-2026): la cola reintenta si falta configuración, con un motivo que solo dice nombres.
test('B2 incompleto lanza SIN_CONFIG y procesarTicketDrive anota el error y el siguiente intento', async (t) => {
    ponerEnv({ ...ENV, TALLER_B2_KEY: undefined, TALLER_B2_ENDPOINT: undefined });
    const intentar = () => subirTicket({ buscarObra: async () => obraDePrueba() });
    const motivo = 'El almacén de 2027 (B2) no está configurado (faltan TALLER_B2_KEY, TALLER_B2_ENDPOINT)';
    await assert.rejects(intentar, (error) => {
        assert.ok(error instanceof B.ErrorB2);
        assert.equal(error.codigo, 'SIN_CONFIG');
        assert.equal(error.message, motivo);
        for (const [nombre, valor] of Object.entries(ENV)) {
            if (nombre.startsWith('TALLER_B2_')) assert.ok(!error.message.includes(valor));
        }
        return true;
    });
    const registro = { estado: 'pendiente', intentos: 0, ticket_id: PEDIDO.ticket_id, proyecto: NOMBRE };
    registro.update = async (cambios) => Object.assign(registro, cambios);
    t.mock.method(TicketDrive, 'findOne', async () => registro);
    const antes = Date.now();
    assert.equal(await T.procesarTicketDrive(PEDIDO.id, { subirTicket: intentar }), registro);
    assert.equal(registro.estado, 'error');
    assert.equal(registro.ultimo_error, motivo);
    assert.equal(registro.intentos, 1);
    assert.ok(registro.siguiente_intento.getTime() >= antes + 600000);
    assert.ok(registro.siguiente_intento.getTime() <= Date.now() + 600000);
});

// TAL-01 (10-dic-2026): la revisión y la ventana leen el mismo ticket que se acaba de anotar.
test('la revisión no repite el aviso y la ventana lista y abre el PDF por su id', async (t) => {
    ponerEnv(ENV);
    const b2 = crearB2DeMentira();
    globalThis.fetch = b2.pedir;
    const obra = obraDePrueba({ archivos_ticket: null });
    const avisar = t.mock.fn(async () => {});
    const log = t.mock.method(console, 'log', () => {});
    const registro = { estado: 'pendiente', intentos: 0, ticket_id: PEDIDO.ticket_id, proyecto: NOMBRE };
    registro.update = async (cambios) => Object.assign(registro, cambios);
    t.mock.method(TicketDrive, 'findOne', async () => registro);
    const intentar = () => subirTicket({
        buscarObra: async () => obra, avisarYAnotar: (datos) => T.avisarYAnotarTicket({ ...datos, avisar })
    });
    await T.procesarTicketDrive(PEDIDO.id, { subirTicket: intentar });
    const id = registro.archivo_id;
    assert.match(id, /^b2_/);
    assert.equal(registro.archivo_url, null);
    assert.deepEqual(log.mock.calls.map((c) => c.arguments), [[
        `📄 Ticket ${PEDIDO.ticket_id} guardado en el almacén de 2027 (B2) de la obra "${NOMBRE}"`
    ]]);
    assert.equal(avisar.mock.callCount(), 1);
    assert.deepEqual(obra.archivos_ticket, [{ id, nombre: ARCHIVO }]);
    const cliente = B.crearClienteB2(B.configB2(ENV), { pedir: b2.pedir });
    const revision = await B.sincronizarObraB2(obra, { cliente, guardar: guardarClasificacion });
    assert.equal(revision.success, true);
    assert.deepEqual(revision.nuevos.tickets, []);
    assert.equal(obra.archivos_ticket[0].id, id);

    const { archivos } = await B.listarCarpetaB2(obra);
    assert.equal(archivos.length, 1);
    assert.equal(archivos[0].id, id);
    assert.equal(archivos[0].categoria, 'ticket');
    assert.equal(archivos[0].almacen, 'b2');
    assert.equal(archivos[0].link, null);
    const buscarProyecto = t.mock.fn(async () => obra);
    const abierto = await B.abrirArchivoB2(id, { buscarProyecto });
    assert.deepEqual(buscarProyecto.mock.calls[0].arguments, [obra.id]);
    assert.equal(abierto.nombre, ARCHIVO);
    assert.equal(abierto.mimeType, 'application/pdf');
    const partes = [];
    for await (const parte of abierto.stream) partes.push(Buffer.from(parte));
    assert.deepEqual(Buffer.concat(partes), PDF);
});

// TAL-01 (10-dic-2026): se valida el nombre antes de escribir y se conserva una subida que ya terminó.
test('guardarPDFEnObraB2 rechaza nombres que no son de un archivo suelto', async () => {
    ponerEnv(ENV);
    for (const nombre of ['', '   ', '.', '..', 'carpeta/ticket.pdf', 'carpeta\\ticket.pdf', 'a'.repeat(201)]) {
        await assert.rejects(B.guardarPDFEnObraB2(obraDePrueba(), nombre, PDF), /nombre de archivo simple/);
    }
});

test('si la lectura después de guardar falla, avisa sin detalles y devuelve id nulo', async (t) => {
    ponerEnv(ENV);
    const b2 = crearB2DeMentira({ falla: (metodo) => metodo === 'GET' });
    globalThis.fetch = b2.pedir;
    const aviso = t.mock.method(console, 'warn', () => {});
    const guardado = await B.default.guardarPDFEnObraB2(obraDePrueba(), ARCHIVO, PDF);
    assert.deepEqual(guardado, { id: null, nombre: ARCHIVO, relativo: ARCHIVO, almacen: 'b2' });
    assert.equal(b2.objetos.size, 1);
    assert.deepEqual(aviso.mock.calls.map((c) => c.arguments), [['⚠️ No se pudo leer la carpeta de B2 después de guardar el PDF']]);
});

// TAL-01 (10-dic-2026): el camino viejo respeta el destino y cede el ticket si el servidor ya lo tomó.
const llamarControlador = async () => {
    const req = { body: { ticket_id: PEDIDO.ticket_id, proyecto: NOMBRE, pdf_base64: PDF.toString('base64') } };
    const res = { codigo: 200, status(n) { this.codigo = n; return this; }, json(cuerpo) { this.cuerpo = cuerpo; return this; } };
    await uploadTicketToDrive(req, res);
    return [res.codigo, res.cuerpo];
};

test('el controlador apagado conserva el 404 previo para una obra sin carpeta', async (t) => {
    ponerEnv({ TICKET_DRIVE_DESDE_SERVIDOR: '0', TALLER_PRODUCCION_B2: '1' });
    const obra = obraDePrueba();
    const buscar = t.mock.method(ProduccionProyecto, 'findOne', async () => obra);
    const buscarParaB2 = t.mock.method(ProduccionProyecto, 'findAll', sinLlamar);
    assert.deepEqual(await llamarControlador(), [404, { success: false, message: `Carpeta del proyecto "${NOMBRE}" no encontrada en Drive` }]);
    assert.deepEqual(buscar.mock.calls[0].arguments[0].where, { nombre: NOMBRE, activo: true });
    assert.equal(buscarParaB2.mock.callCount(), 0);
});

test('el controlador encendido guarda el PDF del navegador y anota el aviso', async (t) => {
    ponerEnv({ ...ENV, TICKET_DRIVE_DESDE_SERVIDOR: '0', WHATSAPP_PUENTE_TOKEN: 'AVISO-DE-PRUEBA' });
    const b2 = crearB2DeMentira();
    globalThis.fetch = b2.pedir;
    const obra = obraDePrueba();
    t.mock.method(ProduccionProyecto, 'findAll', async () => [obra]);
    const aviso = t.mock.method(AvisoWhatsApp, 'create', async () => {});
    const [codigo, cuerpo] = await llamarControlador();
    const { id } = cuerpo.data.archivo;
    assert.match(id, /^b2_/);
    assert.deepEqual([codigo, cuerpo], [200, {
        success: true, message: `Ticket ${PEDIDO.ticket_id} guardado en el almacén de 2027 de la obra`,
        data: { archivo: { id, name: ARCHIVO, almacen: 'b2' } }
    }]);
    assert.deepEqual(b2.objetos.get(`taller/produccion/OPE_prueba/${ARCHIVO}`).pdf, PDF);
    assert.deepEqual(obra.archivos_ticket, [{ id, nombre: ARCHIVO }]);
    assert.equal(aviso.mock.callCount(), 1);
});

test('el controlador devuelve 500 si B2 falla y nunca intenta Drive', async (t) => {
    ponerEnv({ ...ENV, TICKET_DRIVE_DESDE_SERVIDOR: '0' });
    globalThis.fetch = crearB2DeMentira({ falla: () => true }).pedir;
    t.mock.method(ProduccionProyecto, 'findAll', async () => [obraDePrueba()]);
    const drive = t.mock.method(ProduccionProyecto, 'findOne', sinLlamar);
    assert.deepEqual(await llamarControlador(), [500, {
        success: false, message: 'Ticket no guardado en el almacén de 2027: B2 respondió 503 (FallaDePrueba)'
    }]);
    assert.equal(drive.mock.callCount(), 0);
});

test('una pantalla abierta recibe la respuesta de siempre si el servidor ya tomó el ticket', async (t) => {
    ponerEnv(ENV);
    t.mock.method(TicketDrive, 'count', async () => 1);
    const buscar = t.mock.method(ProduccionProyecto, 'findAll', sinLlamar);
    assert.deepEqual(await llamarControlador(), [200, {
        success: true, message: `Ticket ${PEDIDO.ticket_id}: lo sube el servidor a la carpeta del proyecto`, data: { archivo: null }
    }]);
    assert.equal(buscar.mock.callCount(), 0);
});

// TAL-01 (10-dic-2026): /salud conserva las consultas de la cola y dice qué variables faltan.
const AHORA = new Date('2027-01-06T15:00:00Z');
const LIMITE = new Date('2027-01-06T14:00:00Z');
const DESDE = new Date('2026-12-30T15:00:00Z');
const NOMBRE_DRIVE = 'Tickets de salida a la carpeta de Drive del proyecto';
const NOMBRE_B2 = 'Tickets de salida a la carpeta de su obra (Drive; las obras de 2027, B2)';
const FALTA_DRIVE = 'Falta GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET o GOOGLE_OAUTH_REFRESH_TOKEN';

test('/salud apagada conserva textos, orden de consultas y salida temprana si falta Drive', async (t) => {
    const llamadas = [];
    t.mock.method(TicketDrive, 'count', async (consulta) => llamadas.push(['count', consulta]));
    t.mock.method(TicketDrive, 'findOne', async (consulta) => {
        llamadas.push(['findOne', consulta]);
        return { ticket_id: PEDIDO.ticket_id, ultimo_error: 'Sin carpeta de prueba' };
    });
    assert.deepEqual(await T.piezaTicketsDrive({ ahora: AHORA }), {
        id: 'tickets-drive', nombre: NOMBRE_DRIVE, estado: 'aviso', mensaje: `${FALTA_DRIVE}: los tickets no se suben`
    });
    assert.deepEqual(llamadas, []);
    ponerEnv(DRIVE);
    assert.deepEqual(await T.piezaTicketsDrive({ ahora: AHORA }), {
        id: 'tickets-drive', nombre: NOMBRE_DRIVE, estado: 'aviso',
        mensaje: `1 sin llegar a Drive después de una hora (el último, ${PEDIDO.ticket_id}: Sin carpeta de prueba) · 2 reintentándose`
    });
    const atorados = { estado: { [Op.in]: ['pendiente', 'error', 'sin_carpeta'] }, created_at: { [Op.gte]: DESDE, [Op.lte]: LIMITE } };
    assert.deepEqual(llamadas, [
        ['count', { where: atorados }],
        ['count', { where: { estado: { [Op.in]: ['error', 'sin_carpeta'] }, created_at: { [Op.gt]: LIMITE } } }],
        ['findOne', { where: atorados, order: [['updated_at', 'DESC']], attributes: ['ticket_id', 'ultimo_error'] }]
    ]);
});

test('/salud encendida suma los faltantes de Drive y B2 con los tickets atorados', async (t) => {
    ponerEnv({ ...ENV, TALLER_B2_KEY: undefined, TALLER_B2_BUCKET: undefined });
    const contar = t.mock.method(TicketDrive, 'count', async () => 1);
    const ultimo = t.mock.method(TicketDrive, 'findOne', async () => null);
    assert.deepEqual(await T.piezaTicketsDrive({ ahora: AHORA }), {
        id: 'tickets-drive', nombre: NOMBRE_B2, estado: 'aviso',
        mensaje: `${FALTA_DRIVE}: los tickets de obras de 2026 no se suben · `
            + 'Falta TALLER_B2_KEY, TALLER_B2_BUCKET: los tickets de obras de 2027 no se guardan · '
            + '1 sin guardarse después de una hora · 1 reintentándose'
    });
    assert.equal(contar.mock.callCount(), 2);
    assert.equal(ultimo.mock.callCount(), 1);
});

test('/salud encendida y sin pendientes conserva el mensaje de éxito', async (t) => {
    ponerEnv({ ...ENV, ...DRIVE });
    t.mock.method(TicketDrive, 'count', async () => 0);
    const ultimo = t.mock.method(TicketDrive, 'findOne', sinLlamar);
    assert.deepEqual(await T.piezaTicketsDrive({ ahora: AHORA }), {
        id: 'tickets-drive', nombre: NOMBRE_B2, estado: 'ok', mensaje: 'Cada orden de salida se sube sola'
    });
    assert.equal(ultimo.mock.callCount(), 0);
});

test('banderasPlanta muestra si TALLER_TICKETS_B2 está activa de verdad', async () => {
    const bandera = async () => (await banderasPlanta()).find((b) => b.nombre === 'TALLER_TICKETS_B2');
    assert.deepEqual(await bandera(), { nombre: 'TALLER_TICKETS_B2', encendida: false });
    ponerEnv({ TALLER_TICKETS_B2: '1' });
    assert.deepEqual(await bandera(), { nombre: 'TALLER_TICKETS_B2', encendida: false });
    ponerEnv(ENV);
    assert.deepEqual(await bandera(), { nombre: 'TALLER_TICKETS_B2', encendida: true });
});
