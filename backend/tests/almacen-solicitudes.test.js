/**
 * Pedidos de los encargados a Almacén (23-oct-2026): lo que llega por la puerta entre sistemas
 * (POST /api/sistemas/v1/almacen/solicitudes) y lo que contesta Almacén.
 *
 * Sin base de datos: el modelo se cambia por uno en memoria.
 * Correr:  cd backend && npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug']) console[m] = () => {};

process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';

const { leerSolicitudAlmacen, registrarSolicitudAlmacen, listarSolicitudesAlmacen } = await import('../src/routes/sistemas/almacen.js');
const { leerRespuesta } = await import('../src/controllers/pedidosEncargados.controller.js');

const BUENO = { encargado: 'encargado b', tipo: 'reposicion', texto: ' 2 cajas de pijas 1/4 y silicón ', paraFecha: '2026-10-24', referencia: 'ope-alm-17' };

const modeloEnMemoria = () => {
    const filas = [];
    return {
        filas,
        findOne: async ({ where }) => filas.find((f) => f.referencia === where.referencia) || null,
        create: async (datos) => { const f = { id: filas.length + 1, estado: 'pendiente', created_at: new Date(), ...datos }; filas.push(f); return f; },
        findAll: async ({ where }) => filas.filter((f) => !where.encargado || f.encargado === where.encargado).reverse()
    };
};

test('un pedido bueno se normaliza (mayúsculas, sin espacios de más)', () => {
    const { errores, datos } = leerSolicitudAlmacen(BUENO);
    assert.deepEqual(errores, []);
    assert.equal(datos.encargado, 'ENCARGADO B');
    assert.equal(datos.tipo, 'REPOSICION');
    assert.equal(datos.texto, '2 cajas de pijas 1/4 y silicón');
    assert.equal(datos.para_fecha, '2026-10-24');
    assert.equal(datos.obra_id, null);
});

test('lo que falta o sobra se rechaza con su motivo', () => {
    assert.match(leerSolicitudAlmacen({ ...BUENO, tipo: 'COMPRA' }).errores.join(), /tipo/);
    assert.match(leerSolicitudAlmacen({ ...BUENO, texto: '   ' }).errores.join(), /texto/);
    assert.match(leerSolicitudAlmacen({ ...BUENO, referencia: '' }).errores.join(), /referencia/);
    assert.match(leerSolicitudAlmacen({ ...BUENO, paraFecha: '2026-02-30' }).errores.join(), /paraFecha/);
    assert.match(leerSolicitudAlmacen({ ...BUENO, obra: 'OBRA-1' }).errores.join(), /obra/);
    assert.match(leerSolicitudAlmacen({ ...BUENO, encargado: '' }).errores.join(), /encargado/);
    assert.deepEqual(leerSolicitudAlmacen({ ...BUENO, tipo: 'HERRAMIENTA_ESPECIAL', obra: '3G-26-0412' }).errores, []);
});

test('la misma referencia no se anota dos veces y solo avisa la primera', async () => {
    const modelo = modeloEnMemoria();
    let avisos = 0;
    const avisar = async () => { avisos++; };
    const a = await registrarSolicitudAlmacen(BUENO, { modelo, avisar });
    assert.equal(a.codigo, 201);
    assert.equal(a.cuerpo.id, 'almacen-1');
    assert.equal(a.cuerpo.duplicado, false);
    const b = await registrarSolicitudAlmacen({ ...BUENO, texto: 'otro texto' }, { modelo, avisar });
    assert.equal(b.codigo, 200);
    assert.equal(b.cuerpo.duplicado, true);
    assert.equal(b.cuerpo.id, 'almacen-1');
    assert.equal(modelo.filas.length, 1);
    assert.equal(avisos, 1);
    const c = await registrarSolicitudAlmacen({ ...BUENO, tipo: 'nada' }, { modelo, avisar });
    assert.equal(c.codigo, 400);
});

test('la tableta ve sus pedidos con su estado', async () => {
    const modelo = modeloEnMemoria();
    const avisar = async () => {};
    await registrarSolicitudAlmacen(BUENO, { modelo, avisar });
    await registrarSolicitudAlmacen({ ...BUENO, encargado: 'ENCARGADO D', referencia: 'ope-alm-18' }, { modelo, avisar });
    const { solicitudes } = await listarSolicitudesAlmacen({ query: { encargado: 'Encargado B' } }, { modelo });
    assert.equal(solicitudes.length, 1);
    assert.equal(solicitudes[0].referencia, 'ope-alm-17');
    assert.equal(solicitudes[0].estado, 'pendiente');
    assert.equal(solicitudes[0].paraFecha, '2026-10-24');
});

test('Almacén: parcial o no se puede llevan nota; surtido no', () => {
    assert.deepEqual(leerRespuesta({ estado: 'surtida' }), { estado: 'surtida', nota: null });
    assert.match(leerRespuesta({ estado: 'parcial' }).error, /faltó/);
    assert.deepEqual(leerRespuesta({ estado: 'rechazada', nota: 'No hay taladro de banco' }), { estado: 'rechazada', nota: 'No hay taladro de banco' });
    assert.match(leerRespuesta({ estado: 'pendiente' }).error, /estado/);
});

test('26-oct: la requisición del encargado va al grupo Requisiciones con un texto sin importes', async () => {
    const { textoRequisicion } = await import('../src/routes/sistemas/almacen.js');
    const t = textoRequisicion({ encargado: 'ENCARGADO B', tipo: 'REPOSICION', texto: '2 cajas de tornillo 1/4', para_fecha: '2026-10-27', proyecto: null });
    assert.equal(t, '📋 *Requisición de Encargado B* · Reposición de stock\n2 cajas de tornillo 1/4\nPara el 27 oct\nSe atiende en Inventario › Pedidos de encargados.');
});

// 6-nov-2026 (verificación de la revisión, punto 9 c.3): la app nativa solo conoce surtida, parcial y rechazada, y todo lo
// demás lo pinta «Esperando a Encargado A». La puerta nunca manda otro estado; un cancelado sale como «No se puede» con su nota.
test('la puerta nunca le manda a la tableta un estado que no conoce; un cancelado sale «rechazada» con su nota', async () => {
    const { formaSolicitud, estadoParaTableta } = await import('../src/routes/sistemas/almacen.js');
    const QUE_CONOCE = ['pendiente', 'surtida', 'parcial', 'rechazada'];
    for (const estado of ['pendiente', 'surtida', 'parcial', 'rechazada', 'cancelada', 'otro', '', null, undefined]) {
        const f = formaSolicitud({ id: 1, referencia: 'operacion:x', tipo: 'MATERIAL', texto: 'tornillos de prueba', estado, nota_almacen: 'nota de prueba', created_at: new Date('2026-11-05T15:00:00Z') });
        assert.ok(QUE_CONOCE.includes(f.estado), `«${estado}» sale como «${f.estado}»`);
        assert.equal(f.cancelada, estado === 'cancelada');
    }
    const cancelado = formaSolicitud({ id: 2, referencia: 'operacion:y', tipo: 'MATERIAL', texto: 'tornillos de prueba', estado: 'cancelada', nota_almacen: null });
    assert.deepEqual([cancelado.estado, cancelado.nota, cancelado.cancelada], ['rechazada', 'Lo quitó el administrador en Planta', true]);
    const atendido = formaSolicitud({ id: 3, referencia: 'operacion:z', tipo: 'MATERIAL', texto: 'tornillos de prueba', estado: 'parcial', nota_almacen: 'Solo había la mitad' });
    assert.deepEqual([atendido.estado, atendido.nota, atendido.cancelada], ['parcial', 'Solo había la mitad', false], 'lo demás sale igual que antes');
    assert.deepEqual(estadoParaTableta('cancelada'), { estado: 'rechazada', cancelada: true });

    // El «ya estaba» del POST tampoco regresa «cancelada» (Operación guarda ese estado tal cual)
    const modelo = modeloEnMemoria();
    await registrarSolicitudAlmacen({ ...BUENO, encargado: 'PRUEBA', referencia: 'ope-alm-90' }, { modelo, avisar: async () => {} });
    modelo.filas[0].estado = 'cancelada';
    const otra = await registrarSolicitudAlmacen({ ...BUENO, encargado: 'PRUEBA', referencia: 'ope-alm-90' }, { modelo, avisar: async () => {} });
    assert.equal(otra.cuerpo.duplicado, true);
    assert.equal(otra.cuerpo.estado, 'rechazada');
});
