// 11-dic-2026 · Probar los flujos con un reloj, modelos y fuentes de mentira, sin conexiones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

process.env.NODE_ENV = 'production';
const {
    Articulo, ArticuloProveedor, AvisoWhatsApp, CampanaControl, Configuracion, DetalleMovimiento,
    DetalleOrdenCompra, Movimiento, ProduccionProyecto, Proveedor, SolicitudCompra, sequelize
} = await import('../src/models/index.js');
const { BANDERA_EDICIONES_MANUALES, BANDERA_HOMONIMOS_VENTAS } = await import('../src/config/correccionesTaller.js');
const { regresarEtapa, completarEtapa, completarSubEtapa, toggleEtapa, obtenerDashboard } = await import('../src/controllers/produccion.controller.js');
const { updateArticulo } = await import('../src/controllers/articulos.controller.js');
const { updateCell } = await import('../src/controllers/campanaControlController.js');
const { guardarCantidadSolicitud } = await import('../src/controllers/ordenesCompra.controller.js');
const { sincronizarConDB, _ponerSheetsParaPrueba } = await import('../src/services/produccionSheets.service.js');
const { guardarObraDePedido, obraDePedido } = await import('../src/services/obrasOperacion.service.js');
const { ejecutarBarridoCompras } = await import('../src/services/barridoCompras.service.js');
const { marcarCampana, cerrarEtapa } = await import('../src/routes/sistemas/juntaCierres.js');
const { cerrarEtapaSofia } = await import('../src/routes/sistemas/etapasSofia.js');
// 11-dic-2026 · Revisar el candado de Calidad y la consulta que usa el tablero.
const { conCandado, usarRepoCalidad } = await import('../src/services/calidad.service.js');
const { compararFuenteEtapa, listarCorreccionesTaller } = await import('../src/services/correccionesTaller.service.js');
const { default: routerConfiguracion } = await import('../src/routes/configuracion.routes.js');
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
    // 11-dic-2026 · Evitar que los avisos de los dobles se mezclen con el resultado de node:test.
    t.mock.method(console, 'log', () => {});
    t.mock.method(AvisoWhatsApp, 'create', async () => {});
    const anterior = process.env[BANDERA_EDICIONES_MANUALES];
    if (activada) process.env[BANDERA_EDICIONES_MANUALES] = '1';
    else delete process.env[BANDERA_EDICIONES_MANUALES];
    t.after(() => {
        if (anterior === undefined) delete process.env[BANDERA_EDICIONES_MANUALES];
        else process.env[BANDERA_EDICIONES_MANUALES] = anterior;
    });
    const filas = new Map();
    const transaction = new class {
        LOCK = { UPDATE: 'UPDATE' };
    }();
    // 11-dic-2026 · Distinguir el punto de guardado de la transacción que protege el renglón.
    t.mock.method(sequelize, 'transaction', async (fn, aplicar) => {
        assert.equal(activada, true);
        if (aplicar) {
            assert.equal(fn.transaction, transaction);
            return aplicar({ parent: transaction });
        }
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
    // 11-dic-2026 · La propuesta tiene un estado distinto al de una marca guardada.
    assert.equal(resultado.codigo, 409);
    assert.equal(resultado.cuerpo.ok, false);
    assert.equal(resultado.cuerpo.codigo, 'PROPUESTA');
    assert.equal((await llamar(updateCell, { quarter: 4, area: 'diseno', week: 50 }, {
        status: 'good', note: 'Verificado', year: 2026
    })).codigo, 200);
    assert.equal(registro('campana', '2026-4-diseno-50').propuestas, undefined);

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
    // 11-dic-2026 · Confirmar que el cierre parcial avisa una sola vez y ya está guardado al avisar.
    const avisos = [];
    const m = { ProduccionProyecto, avisar: async ({ etapa }) => {
        avisos.push({ etapa, guardado: registro('etapa', obra.id).cierres?.[etapa]?.origen });
    } };
    assert.equal((await llamar(toggleEtapa, { id: 23 }, { etapa: 'manufactura', completado: false })).codigo, 200);
    const pedirTodo = () => cerrarEtapa({ proyectoId: 23, etapa: 'todo', quien: 'Asistente de prueba' }, m, 'operacion');
    const parcial = await pedirTodo();
    assert.deepEqual(parcial.cuerpo.cerradas, ['herreria']);
    assert.equal(parcial.cuerpo.propuestas[0].etapa, 'manufactura');
    assert.equal(obra.manufactura_completado, false);
    assert.equal(registro('etapa', 23).cierres.herreria.origen, 'operacion');
    assert.equal(parcial.codigo, 200);
    assert.equal(parcial.cuerpo.ok, true);
    assert.equal(parcial.cuerpo.codigo, 'PROPUESTA_PARCIAL');
    assert.equal(obra.herreria_completado, true);

    // 11-dic-2026 · Al repetir la petición ya solo queda lo que requiere revisión.
    const r = await pedirTodo();
    assert.equal(r.codigo, 409);
    assert.equal(r.cuerpo.ok, false);
    assert.equal(r.cuerpo.codigo, 'PROPUESTA');
    assert.deepEqual(r.cuerpo.cerradas, []);
    assert.deepEqual(r.cuerpo.propuestas, parcial.cuerpo.propuestas);
    assert.deepEqual(avisos, [{ etapa: 'herreria', guardado: 'operacion' }]);

    obra.etapa_actual = 'compras';
    await obra.save();
    assert.equal((await llamar(regresarEtapa, { id: 23 })).codigo, 200);
    const sofia = await cerrarEtapaSofia({ proyecto: 23, etapa: 'diseno' }, 'Asistente de prueba', m, 'sofia');
    assert.equal(sofia.cuerpo.propuesta.origen, 'sofia');
    assert.equal(obra.etapa_actual, 'diseno');
    assert.equal(sofia.codigo, 409);
    assert.equal(sofia.cuerpo.ok, false);
    assert.equal(sofia.cuerpo.codigo, 'PROPUESTA');

    // 11-dic-2026 · Con la bandera apagada se cierra como antes, aunque haya una corrección guardada.
    process.env[BANDERA_EDICIONES_MANUALES] = '0';
    obra.etapa_actual = 'produccion';
    const sinBandera = await pedirTodo();
    assert.deepEqual(sinBandera, { codigo: 200, cuerpo: {
        ok: true, proyectoId: obra.id, proyecto: obra.nombre,
        cerradas: ['manufactura'], yaEstaban: ['herreria'], etapa: 'instalacion'
    } });
    assert.deepEqual(avisos.map(aviso => aviso.etapa), ['herreria', 'manufactura']);
});

// 11-dic-2026 · Cerrar en el tablero resuelve la propuesta y permite un nuevo cierre tras un defecto.
test('La corrección abierta se limpia al cerrar y la puerta registra su origen al cerrar de nuevo', async t => {
    const registro = preparar(t);
    const obra = fila(ProduccionProyecto, {
        id: 61, nombre: 'Obra ficticia que regresa a producción', etapa_actual: 'instalacion', activo: true,
        tipo_proyecto: 'A', tiene_manufactura: true, tiene_herreria: true,
        manufactura_completado: true, herreria_completado: true, compras_completado_en: new Date()
    });
    t.mock.method(ProduccionProyecto, 'findByPk', async () => obra);
    const avisos = [];
    const m = { ProduccionProyecto, avisar: async datos => { avisos.push(datos.etapa); } };
    const cierre = () => cerrarEtapa({ proyectoId: obra.id, etapa: 'manufactura', quien: 'Asistente de prueba' }, m, 'operacion');

    await llamar(regresarEtapa, { id: obra.id });
    assert.equal((await cierre()).codigo, 409);
    assert.deepEqual(avisos, []);
    await llamar(completarSubEtapa, { id: obra.id }, { subEtapa: 'manufactura' });
    assert.equal(registro('etapa', obra.id).etapas.manufactura, undefined);
    assert.deepEqual(registro('etapa', obra.id).propuestas, {});

    await llamar(toggleEtapa, { id: obra.id }, { etapa: 'herreria', completado: true });
    assert.equal(obra.etapa_actual, 'instalacion');
    await obra.reabrirManufactura();
    assert.equal((await cierre()).codigo, 200);
    assert.deepEqual(avisos, ['manufactura']);
    assert.equal(registro('etapa', obra.id).cierres.manufactura.origen, 'operacion');

    obra.etapa_actual = 'compras';
    const compras = () => cerrarEtapaSofia({ proyecto: obra.id, etapa: 'compras' }, 'Asistente de prueba', m, 'sofia');
    const encendida = await compras();
    assert.equal(encendida.codigo, 200);
    assert.deepEqual(encendida.cuerpo.cierre, { de: 'compras', a: 'produccion', origen: 'sofia' });
    assert.equal(registro('etapa', obra.id).cierres.compras.origen, 'sofia');

    process.env[BANDERA_EDICIONES_MANUALES] = '0';
    obra.etapa_actual = 'compras';
    const apagada = await compras();
    assert.equal(apagada.codigo, 200);
    assert.deepEqual(apagada.cuerpo.cierre, { de: 'compras', a: 'produccion' });
    await obra.marcarPreparado();
    await llamar(regresarEtapa, { id: obra.id });
    const puertaApagada = await cierre();
    assert.equal(puertaApagada.codigo, 200);
    assert.deepEqual(puertaApagada.cuerpo.cerradas, ['manufactura']);
    assert.equal(puertaApagada.cuerpo.origen, undefined);
});

// 11-dic-2026 · La E estable no crea filas y el filtro descarta las filas que solo traen lecturas.
test('El Índice guarda solo cambios y la revisión de etapa filtra antes de paginar', async t => {
    const registro = preparar(t);
    const obra = fila(ProduccionProyecto, {
        id: 62, nombre: 'Obra ficticia con marca estable', etapa_actual: 'diseno', activo: true
    });
    t.mock.method(ProduccionProyecto, 'findOne', async () => obra);
    t.mock.method(ProduccionProyecto, 'findAll', async () => []);
    let marca = 'FALSE';
    _ponerSheetsParaPrueba({ spreadsheets: { values: { get: async () => ({
        data: { values: [[obra.nombre, '', '', marca]] }
    }) } } });
    t.after(() => _ponerSheetsParaPrueba(null));
    const vuelta = () => sincronizarConDB('DICIEMBRE', { anio: 2026 });
    await vuelta();
    t.mock.timers.tick(CINCO_MINUTOS);
    await vuelta();
    assert.deepEqual(registro('etapa', obra.id), {});
    marca = 'TRUE';
    await vuelta();
    const anterior = registro('etapa', obra.id);
    assert.equal(anterior.indice.entregado, true);
    t.mock.timers.tick(CINCO_MINUTOS);
    await vuelta();
    assert.deepEqual(registro('etapa', obra.id), anterior);

    t.mock.method(Configuracion, 'findAll', async opciones => {
        const sql = sequelize.dialect.queryGenerator.selectQuery('configuracion', opciones);
        assert.match(sql, /valor.*propuestas.*OR.*manual.*ORDER BY.*LIMIT 101/);
        assert.match(sql, /taller-correcciones:etapa:/);
        return [{ id: 5, clave: 'taller-correcciones:etapa:62', valor: '{"manual":{"a":"diseno"}}' }];
    });
    const pagina = await listarCorreccionesTaller({ tipo: 'etapa', despues: 0 });
    assert.deepEqual(pagina, { registros: [{ clave: 'etapa:62', manual: { a: 'diseno' } }], siguiente: null });
});

// 11-dic-2026 · Los cierres sin corrección se ven en administración y no cuentan como propuestas.
test('Administración puede consultar una etapa que solo tiene el origen del cierre', async t => {
    preparar(t);
    const cierre = { cierres: { herreria: { origen: 'operacion' } } };
    const consultas = [];
    t.mock.method(Configuracion, 'findAll', async opciones => {
        const sql = sequelize.dialect.queryGenerator.selectQuery('configuracion', opciones);
        consultas.push(sql);
        return sql.includes("->'cierres' IS NOT NULL")
            ? [{ id: 8, clave: 'taller-correcciones:etapa:71', valor: JSON.stringify(cierre) }]
            : [];
    });
    const resultado = { registros: [{ clave: 'etapa:71', ...cierre }], siguiente: null };
    assert.deepEqual(await listarCorreccionesTaller({ tipo: 'etapa', despues: 0 }), resultado);
    assert.deepEqual(await listarCorreccionesTaller({ despues: 0 }), resultado);
    assert.deepEqual(await listarCorreccionesTaller({ pendientes: true, despues: 0 }), { registros: [], siguiente: null });
    const [porEtapa, todas, pendientes] = consultas;
    assert.match(porEtapa, /OR .*->'cierres' IS NOT NULL.*ORDER BY.*LIMIT 101/);
    assert.match(todas, /OR .*->'cierres' IS NOT NULL.*ORDER BY.*LIMIT 101/);
    assert.doesNotMatch(pendientes, /->'cierres'/);
});

// 11-dic-2026 · Una marca sin referencia jamás se toma como un cambio posterior a la corrección.
test('El Índice usa una E observada antes de la corrección y protege la etapa si la desconoce', () => {
    const obra = { etapa_actual: 'compras' };
    const manual = { fecha: new Date(AHORA).toISOString(), de: 'diseno', a: 'compras' };
    const leidoEn = AHORA + CINCO_MINUTOS;
    const sinLecturaAnterior = compararFuenteEtapa({ manual }, obra, 'indice', true, { leidoEn });
    assert.equal(sinLecturaAnterior.proteger, true);
    assert.equal(sinLecturaAnterior.propuesta.entregado, true);
    const observacion = { entregado: false, momento: AHORA - CINCO_MINUTOS };
    const cambioObservado = compararFuenteEtapa({ manual }, obra, 'indice', true, { leidoEn, observacion });
    assert.deepEqual(cambioObservado, { proteger: false, transicion: true, propuesta: undefined });
});

// 11-dic-2026 · El tablero privado anuncia la consulta y esta devuelve los datos que se pueden revisar.
test('El tablero muestra la opción de propuestas solo a administración con la bandera encendida', async t => {
    preparar(t);
    t.mock.method(ProduccionProyecto, 'obtenerResumenDashboard', async () => ({ proyectos: [], resumen: {}, estadisticas: {} }));
    t.mock.method(ProduccionProyecto, 'pronosticosVigentes', async () => new Map());
    const respuesta = await llamar(obtenerDashboard, {});
    assert.equal(respuesta.cuerpo.data.correccionesTaller, true);
    let datosPublicos;
    await obtenerDashboard({}, { json: datos => { datosPublicos = datos; } });
    assert.equal(datosPublicos.data.correccionesTaller, undefined);

    t.mock.method(Configuracion, 'findAll', async opciones => {
        const sql = sequelize.dialect.queryGenerator.selectQuery('configuracion', opciones);
        assert.match(sql, /taller-correcciones:etapa:.*OR.*taller-correcciones:campana:/);
        assert.match(sql, /propuestas.*ORDER BY.*LIMIT 101/);
        return [
            { id: 6, clave: 'taller-correcciones:etapa:63', valor: '{"propuestas":{"puerta":{"etapa":"compras","quien":"Usuario ficticio"}}}' },
            { id: 7, clave: 'taller-correcciones:campana:2026-4-diseno-50', valor: '{"propuestas":{"puerta":{"nota":"REVISAR MUESTRA"}}}' }
        ];
    });
    t.mock.method(ProduccionProyecto, 'findAll', async () => [{ id: 63, nombre: 'Obra ficticia para revisar' }]);
    const ruta = routerConfiguracion.stack.find(capa => capa.route?.path === '/correcciones-taller').route.stack;
    const comprobarBandera = () => new Promise(resolve => ruta[0].handle({}, {}, resolve));
    assert.equal(await comprobarBandera(), undefined);
    const listado = await listarCorreccionesTaller({ pendientes: true, despues: 0 });
    assert.equal(listado.registros[0].nombre, 'Obra ficticia para revisar');
    assert.equal(listado.registros[0].propuestas[0].quien, undefined);
    assert.equal(listado.registros[1].propuestas[0].nota, 'REVISAR MUESTRA');

    process.env[BANDERA_EDICIONES_MANUALES] = '0';
    assert.equal((await llamar(obtenerDashboard, {})).cuerpo.data.correccionesTaller, undefined);
    assert.equal(await comprobarBandera(), 'route');
});

// 11-dic-2026 · Usar el gancho del modelo con un error de SQL simulado en la limpieza.
for (const activada of [true, false]) {
    test(`Un fallo limpiando pedidos permite cerrar desde Índice y tablero (bandera ${activada})`, async t => {
        const registro = preparar(t, activada);
        const obra = fila(ProduccionProyecto, { id: 64, nombre: 'Obra ficticia con pedido', etapa_actual: 'instalacion', activo: true });
        const averiada = fila(ProduccionProyecto, { id: 65, nombre: 'Obra ficticia con error' });
        const siguiente = fila(ProduccionProyecto, { id: 66, nombre: 'Obra ficticia siguiente', etapa_actual: 'diseno', activo: true });
        const obras = new Map([obra, averiada, siguiente].map((p, i) => [`ENERO_${i + 6}`, p]));
        const llamadas = [];
        t.mock.method(Movimiento, 'findAll', async ({ transaction }) => {
            llamadas.push(transaction);
            throw new Error('Fallo simulado en pedidos');
        });
        t.mock.method(console, 'error', () => {});
        for (const p of [obra, siguiente]) {
            const guardar = p.save;
            p.save = async opciones => {
                if (p.changed('etapa_actual')) await ProduccionProyecto.runHooks('afterUpdate', p, opciones);
                return guardar();
            };
        }
        t.mock.method(averiada, 'update', async () => { throw new Error('Fallo simulado en el renglón'); });
        t.mock.method(ProduccionProyecto, 'findByPk', async () => obra);
        t.mock.method(ProduccionProyecto, 'findOne', async ({ where }) => obras.get(where.spreadsheet_row_id));
        t.mock.method(ProduccionProyecto, 'findAll', async () => []);
        _ponerSheetsParaPrueba({ spreadsheets: { values: { get: async ({ range }) => ({
            data: { values: range.startsWith('ENERO')
                ? [[obra.nombre, '', '', 'TRUE'], [averiada.nombre, '', '', 'TRUE'], [siguiente.nombre, '', '', 'TRUE']]
                : [] }
        }) } } });
        t.after(() => _ponerSheetsParaPrueba(null));
        const vuelta = () => sincronizarConDB(null, { ahora: new Date(2026, 1, 1) });
        if (activada) {
            const resultado = await vuelta();
            assert.deepEqual(resultado.meses, ['ENERO', 'FEBRERO']);
            assert.equal(resultado.actualizados, 2);
            assert.equal(siguiente.etapa_actual, 'completado');
            assert.equal(registro('etapa', obra.id).indice.entregado, true);
        } else {
            await assert.rejects(vuelta(), /Fallo simulado en el renglón/);
            assert.equal(siguiente.etapa_actual, 'diseno');
        }
        assert.equal(obra.etapa_actual, 'completado');
        obra.etapa_actual = 'instalacion';
        await obra.save();
        assert.equal((await llamar(completarEtapa, { id: obra.id })).codigo, 200);
        assert.equal(obra.etapa_actual, 'completado');
        assert.ok(llamadas.length >= 2);
        for (const tx of llamadas) {
            if (activada) assert.equal(tx.parent.LOCK.UPDATE, 'UPDATE');
            else assert.equal(tx, null);
        }
    });
}

// 11-dic-2026 · Dejar que Sequelize maneje el punto de guardado y simular el error de Postgres en cada lectura.
for (const [dato, consulta] of [
    ['de la obra', 'SELECT obra_id FROM produccion_proyectos'],
    ['del pedido', 'SELECT id, obra_id FROM movimientos']
]) {
    for (const activada of [true, false]) {
        test(`Un fallo al leer el ID ${dato} conserva el manejo de pedidos según la bandera (${activada})`, async t => {
            for (const [bandera, valor] of Object.entries({ [BANDERA_EDICIONES_MANUALES]: activada ? '1' : '0', EMPATE_POR_OBRA: '1' })) {
                const anterior = process.env[bandera];
                process.env[bandera] = valor;
                t.after(() => {
                    if (anterior === undefined) delete process.env[bandera];
                    else process.env[bandera] = anterior;
                });
            }
            const errores = t.mock.method(console, 'error', () => {});
            t.mock.method(sequelize.connectionManager, 'getConnection', async () => ({}));
            t.mock.method(sequelize.connectionManager, 'releaseConnection', () => {});
            t.mock.method(Movimiento, 'findAll', async () => [{ id: 1, proyecto: 'Otra obra ficticia' }]);
            const fallo = new Error('Fallo simulado al leer obra_id');
            const consultas = [];
            let abortada = false;
            t.mock.method(sequelize, 'query', async sql => {
                consultas.push(sql);
                if (sql.startsWith('ROLLBACK')) abortada = false;
                assert.equal(abortada, false, 'La transacción sigue abortada');
                if (sql.startsWith(consulta)) {
                    abortada = true;
                    throw fallo;
                }
                return [[]];
            });

            const obra = fila(ProduccionProyecto, { id: 1, nombre: 'Obra ficticia por cerrar', etapa_actual: 'instalacion' });
            obra.etapa_actual = 'completado';
            const transaction = await sequelize.transaction();
            try {
                await ProduccionProyecto.runHooks('afterUpdate', obra, { transaction });
                assert.equal(errores.mock.callCount(), 1);
                const [mensaje, detalle] = errores.mock.calls[0].arguments;
                if (activada) {
                    assert.match(mensaje, /Error al limpiar pedidos/);
                    assert.equal(detalle, fallo);
                    assert.ok(consultas.some(sql => sql.startsWith('ROLLBACK TO SAVEPOINT')));
                    await sequelize.query('SELECT 1;', { transaction });
                    await transaction.commit();
                } else {
                    assert.match(mensaje, /se anula por nombre como siempre/);
                    assert.equal(detalle, fallo.message);
                    assert.ok(consultas.every(sql => !sql.includes('SAVEPOINT')));
                }
            } finally {
                if (!transaction.finished) await transaction.rollback();
            }
        });
    }
}

// 11-dic-2026 · Poner al cierre detrás de un aval en curso y comprobar en qué orden pide los candados.
for (const activada of [true, false]) {
    test(`El tablero puede esperar a Calidad sin retener el renglón (bandera ${activada})`, { timeout: 3000 }, async t => {
        preparar(t, activada);
        process.env.PANEL_CALIDAD = process.env.CALIDAD_AVAL_CIERRA = '1';
        t.after(() => {
            delete process.env.PANEL_CALIDAD;
            delete process.env.CALIDAD_AVAL_CIERRA;
            usarRepoCalidad(null);
        });
        const obra = fila(ProduccionProyecto, {
            id: 67, nombre: 'Obra ficticia de Calidad', etapa_actual: 'produccion', activo: true,
            tiene_manufactura: true, tiene_herreria: true, herreria_completado: true
        });
        t.mock.method(ProduccionProyecto, 'findByPk', async () => obra);
        const leerRenglon = t.mock.method(obra, 'reload', async () => obra);
        const consultas = [];
        usarRepoCalidad({
            obraIdDe: async (_, transaction) => { consultas.push(transaction); return null; },
            hojasPorProyectoId: async () => [{ id: 1, proyecto_clave: 'obra ficticia de calidad' }],
            eventos: async () => [],
            anotarEvento: async () => {}
        });
        let liberar;
        const aval = conCandado(`obra:${obra.id}`, () => new Promise(resolve => { liberar = resolve; }));
        const cierre = llamar(toggleEtapa, { id: obra.id }, { etapa: 'manufactura', completado: true });
        try {
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(leerRenglon.mock.callCount(), 0);
            assert.equal(consultas.length, activada ? 0 : 1);
        } finally {
            liberar();
        }
        await aval;
        const respuesta = await cierre;
        assert.equal(respuesta.codigo, 200);
        assert.equal(leerRenglon.mock.callCount(), activada ? 1 : 0);
        assert.equal(obra.etapa_actual, 'produccion');
        assert.equal(obra.manufactura_completado, true);
        assert.equal(Boolean(consultas[0]?.parent), activada);
    });
}

// 11-dic-2026 · El ejemplo registra las dos variables vacías y salud muestra el estado efectivo.
test('El inventario de banderas conserva sus valores vacíos y salud las publica cuando se encienden', async t => {
    preparar(t);
    const anterior = process.env[BANDERA_HOMONIMOS_VENTAS];
    process.env[BANDERA_HOMONIMOS_VENTAS] = '1';
    t.after(() => {
        if (anterior === undefined) delete process.env[BANDERA_HOMONIMOS_VENTAS];
        else process.env[BANDERA_HOMONIMOS_VENTAS] = anterior;
    });
    const inventario = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
    const banderas = await banderasPlanta();
    for (const nombre of [BANDERA_EDICIONES_MANUALES, BANDERA_HOMONIMOS_VENTAS]) {
        assert.match(inventario, new RegExp(`^${nombre}=$`, 'm'));
        assert.deepEqual(banderas.find(b => b.nombre === nombre), { nombre, encendida: true });
    }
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
