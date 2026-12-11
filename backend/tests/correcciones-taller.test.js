// 11-dic-2026 · Probar los flujos con un reloj, modelos y fuentes de mentira, sin conexiones.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'production';
const {
    Articulo, ArticuloProveedor, AvisoWhatsApp, CampanaControl, Configuracion, DetalleMovimiento,
    DetalleOrdenCompra, ProduccionProyecto, Proveedor, SolicitudCompra, sequelize
} = await import('../src/models/index.js');
const { BANDERA_EDICIONES_MANUALES, BANDERA_HOMONIMOS_VENTAS } = await import('../src/config/correccionesTaller.js');
const { regresarEtapa, completarEtapa, toggleEtapa } = await import('../src/controllers/produccion.controller.js');
const { updateArticulo } = await import('../src/controllers/articulos.controller.js');
const { updateCell } = await import('../src/controllers/campanaControlController.js');
const { guardarCantidadSolicitud } = await import('../src/controllers/ordenesCompra.controller.js');
const { sincronizarConDB, _ponerSheetsParaPrueba } = await import('../src/services/produccionSheets.service.js');
const { guardarObraDePedido, obraDePedido } = await import('../src/services/obrasOperacion.service.js');
const { ejecutarBarridoCompras } = await import('../src/services/barridoCompras.service.js');
const { marcarCampana, cerrarEtapa } = await import('../src/routes/sistemas/juntaCierres.js');
const { cerrarEtapaSofia } = await import('../src/routes/sistemas/etapasSofia.js');
const { banderasPlanta } = await import('../src/utils/revisarConfig.js');
const { default: routerFacturas } = await import('../src/routes/avisosWhatsapp.routes.js');
const { listarArchivosObraVentas, _olvidarCacheVentas } = await import('../src/services/archivosVentas.service.js');

const AHORA = Date.parse('2026-12-11T15:00:00Z');
const CINCO_MINUTOS = 5 * 60 * 1000;
const USUARIO = { id: 41, rol: 'administrador' };

// 11-dic-2026 · Reusar los métodos de producción y guardar sus cambios en memoria.
const fila = (Modelo, campos) => {
    const registro = Modelo.build(campos, { isNewRecord: false, raw: true });
    registro.reload = async () => registro;
    registro.save = async () => {
        for (const campo of registro.changed() || []) registro.changed(campo, false);
        return registro;
    };
    return registro;
};
const llamar = async (funcion, params, body) => {
    const res = {
        codigo: 200,
        status(codigo) { this.codigo = codigo; return this; },
        json(cuerpo) { this.cuerpo = cuerpo; return this; }
    };
    await funcion({ params, body, usuario: USUARIO }, res);
    return res;
};

// 11-dic-2026 · Exigir que las lecturas y escrituras del registro usen la misma transacción.
const preparar = (t, activada = true) => {
    t.mock.timers.enable({ apis: ['Date'], now: AHORA });
    t.mock.method(AvisoWhatsApp, 'create', async () => {});
    const anterior = process.env[BANDERA_EDICIONES_MANUALES];
    if (activada) process.env[BANDERA_EDICIONES_MANUALES] = '1';
    else delete process.env[BANDERA_EDICIONES_MANUALES];
    t.after(() => {
        if (anterior === undefined) delete process.env[BANDERA_EDICIONES_MANUALES];
        else process.env[BANDERA_EDICIONES_MANUALES] = anterior;
    });
    const filas = new Map();
    const transaction = { LOCK: { UPDATE: 'UPDATE' } };
    t.mock.method(sequelize, 'transaction', async (fn) => {
        assert.equal(activada, true);
        return fn(transaction);
    });
    t.mock.method(sequelize, 'query', async (sql, opciones) => {
        assert.match(sql, /pg_advisory_xact_lock/);
        assert.equal(opciones.transaction, transaction);
    });
    t.mock.method(Configuracion, 'findOne', async ({ where, transaction: tx }) => {
        assert.equal(tx, transaction);
        return filas.get(where.clave);
    });
    t.mock.method(Configuracion, 'create', async ({ clave, valor }, { transaction: tx }) => {
        assert.equal(tx, transaction);
        filas.set(clave, {
            valor,
            async update(datos, opts) {
                assert.equal(opts.transaction, transaction);
                Object.assign(this, datos);
            }
        });
    });
    return (tipo, id) => JSON.parse(filas.get(`taller-correcciones:${tipo}:${id}`)?.valor ?? '{}');
};

test('11-dic-2026 · Índice: reabrir a mano, dos vueltas de cinco minutos y una E que sí cambia', async t => {
    const registro = preparar(t);
    const obra = fila(ProduccionProyecto, {
        id: 17, nombre: 'Obra ficticia de índice', etapa_actual: 'completado', activo: true,
        fecha_entrada: '2026-12-03', fecha_limite: null, es_extensivo: false, es_premium: false
    });
    t.mock.method(ProduccionProyecto, 'findByPk', async () => obra);
    t.mock.method(ProduccionProyecto, 'findOne', async () => obra);
    t.mock.method(ProduccionProyecto, 'findAll', async () => []);
    let marca = 'TRUE';
    _ponerSheetsParaPrueba({ spreadsheets: { values: { get: async () => ({
        data: { values: [[obra.nombre, obra.fecha_entrada, '', marca]] }
    }) } } });
    t.after(() => _ponerSheetsParaPrueba(null));
    const vuelta = () => sincronizarConDB('DICIEMBRE', { anio: 2026 });

    await vuelta();
    t.mock.timers.tick(1000);
    assert.equal((await llamar(regresarEtapa, { id: obra.id })).codigo, 200);
    assert.equal(obra.etapa_actual, 'instalacion');
    assert.equal(registro('etapa', obra.id).manual.quien, USUARIO.id);
    assert.equal(registro('etapa', obra.id).manual.fecha, new Date().toISOString());

    t.mock.timers.tick(CINCO_MINUTOS);
    const primera = await vuelta();
    t.mock.timers.tick(CINCO_MINUTOS);
    const segunda = await vuelta();
    assert.equal(obra.etapa_actual, 'instalacion');
    assert.equal(primera.diferencias.length, 1);
    assert.deepEqual(segunda.diferencias, primera.diferencias);
    assert.equal(registro('etapa', obra.id).propuestas.indice.entregado, true);

    marca = 'FALSE';
    t.mock.timers.tick(CINCO_MINUTOS);
    assert.deepEqual((await vuelta()).diferencias, []);
    assert.equal(obra.etapa_actual, 'instalacion');
    assert.equal(registro('etapa', obra.id).indice.cambioDespues, true);
    assert.equal(registro('etapa', obra.id).propuestas.indice, undefined);

    marca = 'TRUE';
    t.mock.timers.tick(CINCO_MINUTOS);
    // La prueba registra el cambio de la E sin disparar la limpieza de pedidos.
    obra.update = async (datos) => { obra.set(datos); return obra; };
    assert.deepEqual((await vuelta()).diferencias, []);
    assert.equal(obra.etapa_actual, 'completado');
});

test('11-dic-2026 · Libro: una actualización sin cambio en Entregado conserva la etapa; desmarcar después abre', async t => {
    const registro = preparar(t);
    const obra = fila(ProduccionProyecto, {
        id: 18, nombre: 'Obra ficticia de libro', fecha_entrada: '2027-01-06',
        etapa_actual: 'instalacion', fecha_limite: null, activo: true, es_extensivo: false, es_premium: false
    });
    obra.update = async (datos) => { obra.set(datos); return obra; };
    const repo = {
        buscarObra: async () => obra,
        leerMarcasLibro: async () => ({ completo: false, desactivo: false }),
        guardarMarcasLibro: async () => {}
    };
    t.mock.method(ProduccionProyecto, 'findByPk', async () => obra);
    const guardar = (entregado, actualizado, cuenta) => guardarObraDePedido(obraDePedido({
        id: 'pedido_ficticio', nombre: obra.nombre, fechas: { pedido: obra.fecha_entrada },
        libro: { entregado, actualizado }
    }, { env: { TALLER_LIBRO_OBRAS: '1', [BANDERA_EDICIONES_MANUALES]: '1' } }).obra, repo, cuenta);

    await guardar(false, '2026-12-11T14:59:59Z');
    // Completar desde el tablero sella la corrección humana, sin invocar la limpieza de pedidos del modelo real.
    assert.equal((await llamar(completarEtapa, { id: obra.id }, {})).codigo, 200);
    t.mock.timers.tick(1000);
    const cuenta = {};
    await guardar(false, new Date().toISOString(), cuenta);
    assert.equal(obra.etapa_actual, 'completado');
    assert.equal(cuenta.diferencias, 1);
    assert.equal(registro('etapa', obra.id).propuestas.libro.entregado, false);
    t.mock.timers.tick(1000);
    await guardar(true, new Date().toISOString(), cuenta);
    t.mock.timers.tick(1000);
    await guardar(false, new Date().toISOString(), cuenta);
    assert.equal(obra.etapa_actual, 'diseno');
    assert.equal(registro('etapa', obra.id).propuestas.libro, undefined);
});

test('11-dic-2026 · Compras: bajar y guardar la cantidad deja el resto como propuesta, sin duplicarla', async t => {
    const registro = preparar(t);
    const solicitud = fila(SolicitudCompra, { id: 19, articulo_id: 20, estado: 'pendiente', cantidad_solicitada: 12 });
    t.mock.method(SolicitudCompra, 'findByPk', async () => solicitud);
    t.mock.method(SolicitudCompra, 'findAll', async () => [solicitud]);
    t.mock.method(Articulo, 'findAll', async () => [{ id: 20, nombre: 'Material de prueba', unidad: 'pieza', stock_minimo: 5, stock_maximo: 12, stock_actual: 0 }]);
    t.mock.method(DetalleMovimiento, 'findAll', async () => []);
    t.mock.method(DetalleOrdenCompra, 'findAll', async () => []);

    assert.equal((await llamar(guardarCantidadSolicitud, { id: 19 }, { cantidad: 3 })).codigo, 200);
    const barrido = () => ejecutarBarridoCompras({ usuarioId: USUARIO.id });
    const primera = await barrido();
    t.mock.timers.tick(CINCO_MINUTOS);
    const segunda = await barrido();
    assert.equal(solicitud.cantidad_solicitada, 3);
    assert.deepEqual(primera.actualizadas, []);
    assert.deepEqual(segunda.propuestas, primera.propuestas);
    assert.equal(registro('cantidad', 19).propuestas.barrido.adicional, 9);

    process.env[BANDERA_EDICIONES_MANUALES] = '0';
    assert.deepEqual(Object.keys(await barrido()), ['nuevas', 'actualizadas']);
    assert.equal(solicitud.cantidad_solicitada, 12);
});

test('11-dic-2026 · Costos: corregir, conservar el CFDI anterior y anotar el posterior aplicado', async t => {
    const registro = preparar(t);
    const material = fila(Articulo, { id: 21, nombre: 'Material ficticio', unidad: 'pieza', costo_unitario: 20 });
    const relacion = fila(ArticuloProveedor, { articulo_id: 21, proveedor_id: 22, costo_unitario: 20, sku_proveedor: 'CODIGO-FICTICIO' });
    t.mock.method(Proveedor, 'findAll', async () => [{ id: 22, nombre: 'Proveedor ficticio' }]);
    t.mock.method(ArticuloProveedor, 'findOne', async () => relacion);
    t.mock.method(ArticuloProveedor, 'findOrCreate', async () => [relacion, false]);
    t.mock.method(Articulo, 'findByPk', async () => material);
    const rutaCostos = routerFacturas.stack.find(capa => capa.route?.path === '/costos').route.stack[0].handle;
    const factura = (uuid, fecha, precio) => llamar(rutaCostos, {}, {
        uuid, fecha, proveedor_nombre: 'Proveedor ficticio',
        partidas: [{ descripcion: material.nombre, codigo: relacion.sku_proveedor, unidad: 'pieza', cantidad: 4, valor_unitario: precio }]
    });

    assert.equal((await llamar(updateArticulo, { id: 21 }, { costo_unitario: 25 })).codigo, 200);
    const antigua = await factura('factura-ficticia-anterior', '2026-12-10', 18);
    assert.equal(antigua.cuerpo.data.actualizados, 0);
    const diferencia = antigua.cuerpo.data.diferencias[0];
    assert.equal(diferencia.partida.precio, 18);
    const evidencia = registro('factura', diferencia.facturaId).factura;
    assert.equal(evidencia.uuid, 'factura-ficticia-anterior');
    assert.equal(evidencia.partidas[0].valor_unitario, 18);
    assert.equal(material.costo_unitario, 25);
    assert.equal(relacion.costo_unitario, 20);

    const nueva = await factura('factura-ficticia-posterior', '2026-12-11T15:01:00Z', 30);
    assert.equal(nueva.cuerpo.data.actualizados, 1);
    assert.equal(material.costo_unitario, 30);
    assert.equal(relacion.costo_unitario, 30);
    assert.deepEqual(Object.values(registro('costo', 21).facturas).map(f => f.aplicada), [false, true]);
    assert.deepEqual((await factura('factura-ficticia-anterior', '2026-12-10', 18)).cuerpo, antigua.cuerpo);
    assert.equal(material.costo_unitario, 30);

    process.env[BANDERA_EDICIONES_MANUALES] = '0';
    const anteriorSinProteccion = await factura('factura-ficticia-apagada', '2026-12-10', 18);
    assert.equal(anteriorSinProteccion.cuerpo.data.diferencias, undefined);
    assert.equal(material.costo_unitario, 18);
});

test('11-dic-2026 · Campaña: la marca de la puerta conserva el bien de la pantalla y deja la nota', async t => {
    const registro = preparar(t);
    let celda;
    t.mock.method(CampanaControl, 'findOne', async () => celda);
    t.mock.method(CampanaControl, 'upsert', async datos => { celda = datos; return [celda, true]; });
    const marca = { area: 'diseno', quien: 'Asistente de prueba', nota: 'Revisar muestra', fecha: '2026-12-11' };
    assert.equal((await llamar(updateCell, { quarter: 4, area: 'diseno', week: 50 }, {
        status: 'good', note: 'Verificado', year: 2026
    })).codigo, 200);
    const resultado = await marcarCampana(marca, undefined, 'operacion');
    assert.equal(celda.status, 'good');
    assert.equal(celda.note, 'Verificado');
    assert.equal(resultado.cuerpo.propuesta.nota, 'REVISAR MUESTRA');
    assert.equal(Object.values(registro('campana', '2026-4-diseno-50').propuestas)[0].origen, 'operacion');

    process.env[BANDERA_EDICIONES_MANUALES] = '0';
    assert.equal((await marcarCampana(marca)).cuerpo.status, 'bad');
    assert.equal(celda.status, 'bad');
});

test('11-dic-2026 · Los dos cierres por puerta consultan la corrección y anotan el origen de lo que sí cierran', async t => {
    const registro = preparar(t);
    const obra = fila(ProduccionProyecto, {
        id: 23, nombre: 'Obra ficticia de puerta', etapa_actual: 'produccion', activo: true,
        tiene_manufactura: true, tiene_herreria: true, manufactura_completado: true, herreria_completado: false
    });
    t.mock.method(ProduccionProyecto, 'findByPk', async () => obra);
    const m = { ProduccionProyecto, avisar: async () => {} };
    assert.equal((await llamar(toggleEtapa, { id: 23 }, { etapa: 'manufactura', completado: false })).codigo, 200);
    const r = await cerrarEtapa({ proyectoId: 23, etapa: 'todo', quien: 'Asistente de prueba' }, m, 'operacion');
    assert.deepEqual(r.cuerpo.cerradas, ['herreria']);
    assert.equal(r.cuerpo.propuestas[0].etapa, 'manufactura');
    assert.equal(obra.manufactura_completado, false);
    assert.equal(registro('etapa', 23).cierres.herreria.origen, 'operacion');

    obra.etapa_actual = 'compras';
    await obra.save();
    assert.equal((await llamar(regresarEtapa, { id: 23 })).codigo, 200);
    const sofia = await cerrarEtapaSofia({ proyecto: 23, etapa: 'diseno' }, 'Asistente de prueba', m, 'sofia');
    assert.equal(sofia.cuerpo.propuesta.origen, 'sofia');
    assert.equal(obra.etapa_actual, 'diseno');
});

test('11-dic-2026 · Sin las banderas nuevas, salud las da apagadas y el Índice sigue cerrando', async t => {
    preparar(t, false);
    const banderas = await banderasPlanta();
    for (const nombre of [BANDERA_EDICIONES_MANUALES, BANDERA_HOMONIMOS_VENTAS]) {
        assert.deepEqual(banderas.find(b => b.nombre === nombre), { nombre, encendida: false });
    }
    const obra = fila(ProduccionProyecto, { id: 24, nombre: 'Obra ficticia sin bandera', etapa_actual: 'instalacion', activo: true });
    t.mock.method(ProduccionProyecto, 'findOne', async () => obra);
    t.mock.method(ProduccionProyecto, 'findAll', async () => []);
    _ponerSheetsParaPrueba({ spreadsheets: { values: { get: async () => ({ data: { values: [[obra.nombre, '', '', 'TRUE']] } }) } } });
    t.after(() => _ponerSheetsParaPrueba(null));
    const vuelta = await sincronizarConDB('DICIEMBRE', { anio: 2026 });
    assert.equal(obra.etapa_actual, 'completado');
    assert.equal(vuelta.diferencias, undefined);
});

test('11-dic-2026 · Ventas: el homónimo sin ID del año pasado solo se acepta con la bandera apagada', async () => {
    _olvidarCacheVentas();
    const obra = { obraId: '3G-27-999999', nombre: 'Obra ficticia de ventas', anio: 2027 };
    const archivo = { id: 'archivoficticio00000000', tipo: 'DISENO', nombre: 'Plano ficticio', bytes: 19 };
    const consultas = [];
    const pedir = async url => {
        const parametros = new URL(url).searchParams;
        consultas.push(Object.fromEntries(parametros));
        return { ok: true, json: async () => parametros.get('anio') === '2026'
            ? { obra: { id3g: null }, archivos: [archivo] }
            : { obra: null, archivos: [] } };
    };
    const env = { TALLER_ARCHIVOS_VENTAS: '1', VENTAS_URL: 'https://ventas.ejemplo.invalid', LLAVE_HACIA_VENTAS: 'muestra-local' };
    const anterior = await listarArchivosObraVentas(obra, { env, pedir, anotar: false });
    assert.equal(anterior.archivos.length, 1);
    assert.deepEqual(consultas.map(c => c.anio), [undefined, '2027', '2026']);
    consultas.length = 0;

    const revision = await listarArchivosObraVentas(obra, { env: { ...env, [BANDERA_HOMONIMOS_VENTAS]: '1' }, pedir });
    assert.deepEqual(consultas, [{ id3g: obra.obraId }]);
    assert.deepEqual(revision.archivos, []);
    assert.match(revision.aviso, /oficina.*teléfono.*ID 3G/);

    _olvidarCacheVentas();
    const exacta = await listarArchivosObraVentas(obra, {
        env: { ...env, [BANDERA_HOMONIMOS_VENTAS]: '1' },
        pedir: async () => ({ ok: true, json: async () => ({ obra: { id3g: obra.obraId }, archivos: [archivo] }) }),
        anotar: false
    });
    assert.equal(exacta.archivos.length, 1);
    const apagada = await listarArchivosObraVentas(obra, {
        env: { ...env, TALLER_ARCHIVOS_VENTAS: '0', [BANDERA_HOMONIMOS_VENTAS]: '1' },
        pedir: () => assert.fail('Ventas sigue apagada')
    });
    assert.deepEqual(apagada.archivos, []);
    assert.equal(apagada.aviso, null);
});
