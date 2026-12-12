// 11-dic-2026 · Comprueba las rutas reales con peticiones falsas, sin abrir puertos ni usar una base.
import assert from 'node:assert/strict';
import { test } from 'node:test';

// 11-dic-2026 · Los modelos se pueden importar sin cargar la configuración local.
process.env.NODE_ENV = 'production';
const { default: herramientas } = await import('../src/routes/herramientasRenta.routes.js');
const { default: produccion } = await import('../src/routes/produccion.routes.js');
const { default: auth } = await import('../src/routes/auth.routes.js');
const { Usuario } = await import('../src/models/index.js');
const { verificarToken } = await import('../src/middleware/auth.middleware.js');
const { BANDERA_PERMISOS_ALMACEN, permisosAlmacenEncendida, rolesConAlmacen } = await import('../src/utils/permisosAlmacen.js');

// 11-dic-2026 · Las listas esperadas describen el contrato anterior de cada ruta.
const rolesDireccion = ['administrador', 'almacenista'];
const rolesAsignacion = [...rolesDireccion, 'encargado'];
const acciones = [
    [herramientas, 'post', '/tipos', rolesDireccion],
    [herramientas, 'post', '/asignar', rolesAsignacion],
    [herramientas, 'post', '/devolver/:unidadId', rolesAsignacion],
    [herramientas, 'put', '/unidades/:id/cambiar-estado', rolesAsignacion],
    [herramientas, 'post', '/unidades/:unidadId/generar-ean13', rolesDireccion],
    [herramientas, 'post', '/tipos/:tipoId/generar-codigos-masivo', rolesDireccion],
    [produccion, 'post', '/', rolesDireccion],
];

// 11-dic-2026 · Revisa los manejadores registrados y permite cambiar la bandera entre peticiones.
function rutaDe(router, metodo, path) {
    const ruta = router.stack.find(({ route }) => route?.path === path && route.methods[metodo])?.route;
    assert.ok(ruta, `${metodo.toUpperCase()} ${path}`);
    return ruta;
}

function respuestaFalsa() {
    return {
        codigo: 200,
        cabeceras: {},
        set(nombre, valor) { this.cabeceras[nombre] = valor; return this; },
        status(codigo) { this.codigo = codigo; return this; },
        json(cuerpo) { this.cuerpo = cuerpo; return this; },
    };
}

function revisarRol(t, middleware, rol, rolesPermitidos, contexto) {
    const res = respuestaFalsa();
    const siguiente = t.mock.fn();
    middleware({ usuario: { rol } }, res, siguiente);
    if (rolesPermitidos.includes(rol)) {
        assert.equal(siguiente.mock.callCount(), 1, contexto);
        assert.equal(res.cuerpo, undefined, contexto);
    } else {
        assert.equal(siguiente.mock.callCount(), 0, contexto);
        assert.equal(res.codigo, 403, contexto);
        assert.deepEqual(res.cuerpo, {
            success: false,
            message: `Acceso denegado. Se requiere uno de los siguientes roles: ${rolesPermitidos.join(', ')}`,
        }, contexto);
    }
}

function cuidarBandera(t) {
    const valorAnterior = process.env[BANDERA_PERMISOS_ALMACEN];
    t.after(() => {
        if (valorAnterior === undefined) delete process.env[BANDERA_PERMISOS_ALMACEN];
        else process.env[BANDERA_PERMISOS_ALMACEN] = valorAnterior;
    });
}

// 11-dic-2026 · Cubre el valor por omisión y evita duplicar el rol real.
test('conserva la lista apagada y usa el rol de Almacén encendida', () => {
    assert.equal(permisosAlmacenEncendida({}), false);
    assert.equal(rolesConAlmacen(rolesAsignacion, {}), rolesAsignacion);
    assert.deepEqual(rolesConAlmacen(rolesAsignacion, {}), ['administrador', 'almacenista', 'encargado']);
    const encendida = { [BANDERA_PERMISOS_ALMACEN]: ' Sí ' };
    assert.equal(permisosAlmacenEncendida(encendida), true);
    assert.deepEqual(rolesConAlmacen(rolesAsignacion, encendida), ['administrador', 'almacen', 'encargado']);
    assert.deepEqual(rolesConAlmacen([...rolesAsignacion, 'almacen'], encendida), ['administrador', 'almacen', 'encargado']);
});

// 11-dic-2026 · Las siete acciones leen la bandera en cada petición; edición y Drive conservan sus roles.
test('los permisos registrados en las rutas respetan ambos estados y los 403 anteriores', (t) => {
    cuidarBandera(t);
    const rutas = [
        ...acciones.map((accion) => [...accion, true]),
        [produccion, 'put', '/:id', rolesDireccion, false],
        [produccion, 'post', '/:id/sincronizar-drive', rolesDireccion, false],
    ];
    for (const [router, metodo, path, roles, cambia] of rutas) {
        const middleware = rutaDe(router, metodo, path).stack[0].handle;
        const rolesActivos = roles.map((rol) => rol === 'almacenista' ? 'almacen' : rol);
        for (const estado of ['0', '1', '0']) {
            process.env[BANDERA_PERMISOS_ALMACEN] = estado;
            const permitidos = cambia && estado === '1' ? rolesActivos : roles;
            for (const rol of ['administrador', 'almacenista', 'almacen', 'encargado', 'ventas', 'diseñador', 'compras', 'operador']) {
                revisarRol(t, middleware, rol, permitidos, `${metodo} ${path}, bandera ${estado}, ${rol}`);
            }
        }
    }
});

// 11-dic-2026 · Las dos consultas se saltan con la bandera apagada.
test('destinatarios y auth/permisos-almacen saltan la ruta con la bandera apagada', (t) => {
    cuidarBandera(t);
    delete process.env[BANDERA_PERMISOS_ALMACEN];
    for (const [router, url] of [[herramientas, '/destinatarios'], [auth, '/permisos-almacen']]) {
        const res = respuestaFalsa();
        const siguiente = t.mock.fn();
        const middleware = rutaDe(router, 'get', url).stack[0].handle;
        middleware({}, res, siguiente);
        assert.equal(siguiente.mock.callCount(), 1, url);
        assert.deepEqual(siguiente.mock.calls[0].arguments, ['route'], url);
        assert.equal(res.codigo, 200, url);
        assert.equal(res.cuerpo, undefined, url);
    }
});

// 11-dic-2026 · Sin la bandera, Herramientas pide sesión y Auth sigue buscando una ruta.
test('las consultas apagadas conservan el recorrido anterior sin sesión', async (t) => {
    cuidarBandera(t);
    delete process.env[BANDERA_PERMISOS_ALMACEN];

    const resHerramientas = respuestaFalsa();
    await new Promise((resolver) => {
        resHerramientas.json = (cuerpo) => {
            resHerramientas.cuerpo = cuerpo;
            resolver();
        };
        herramientas.handle({ url: '/destinatarios', method: 'GET', headers: {} }, resHerramientas, resolver);
    });
    assert.equal(resHerramientas.codigo, 401);
    assert.deepEqual(resHerramientas.cuerpo, {
        success: false,
        message: 'No se proporcionó token de autenticación',
    });

    const resAuth = respuestaFalsa();
    const salidaAuth = await new Promise((resolver) => {
        resAuth.json = (cuerpo) => {
            resAuth.cuerpo = cuerpo;
            resolver();
        };
        auth.handle({ url: '/permisos-almacen', method: 'GET', headers: {} }, resAuth, resolver);
    });
    assert.equal(salidaAuth, undefined);
    assert.equal(resAuth.codigo, 200);
    assert.equal(resAuth.cuerpo, undefined);
});

// 11-dic-2026 · El listado exige sesión y rol antes de devolver solo los campos necesarios.
test('destinatarios limita los roles y los datos de los usuarios activos', async (t) => {
    cuidarBandera(t);
    process.env[BANDERA_PERMISOS_ALMACEN] = '1';
    const ruta = rutaDe(herramientas, 'get', '/destinatarios');
    const [bandera, sesion, permiso, responder] = ruta.stack.map((capa) => capa.handle);
    const siguiente = t.mock.fn();
    bandera({}, respuestaFalsa(), siguiente);
    assert.equal(siguiente.mock.callCount(), 1);
    assert.equal(sesion, verificarToken);
    const roles = ['administrador', 'almacen', 'encargado'];
    for (const rol of [...roles, 'ventas', 'diseñador', 'almacenista']) {
        revisarRol(t, permiso, rol, roles, rol);
    }

    const activo = { id: 900001, nombre: 'Persona de prueba', puesto: null, rol: 'operador', activo: true };
    const buscar = t.mock.method(Usuario, 'findAll', async () => [
        { ...activo, email: 'correo de prueba', telefono: 'teléfono de prueba', password: 'dato de prueba' },
        { ...activo, id: 900002, activo: false },
    ]);
    const res = respuestaFalsa();
    await responder({}, res);
    assert.equal(res.codigo, 200);
    assert.deepEqual(res.cuerpo, { success: true, data: { usuarios: [activo] } });
    assert.equal(buscar.mock.callCount(), 1);
    assert.deepEqual(buscar.mock.calls[0].arguments[0].where, { activo: true });
    assert.deepEqual(buscar.mock.calls[0].arguments[0].attributes, ['id', 'nombre', 'puesto', 'rol', 'activo']);
});

// 11-dic-2026 · Con sesión, la consulta de la bandera solo informa si está activa.
test('auth/permisos-almacen devuelve el estado activo sin guardarlo en caché', (t) => {
    cuidarBandera(t);
    process.env[BANDERA_PERMISOS_ALMACEN] = '1';
    const [bandera, sesion, responder] = rutaDe(auth, 'get', '/permisos-almacen').stack.map((capa) => capa.handle);
    const siguiente = t.mock.fn();
    bandera({}, respuestaFalsa(), siguiente);
    assert.equal(siguiente.mock.callCount(), 1);
    assert.equal(sesion, verificarToken);
    const res = respuestaFalsa();
    responder({}, res);
    assert.deepEqual(res.cuerpo, { success: true, data: { activo: true } });
    assert.equal(res.cabeceras['Cache-Control'], 'no-store');
});
