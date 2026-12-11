// 10-dic-2026 · La bandera del menú y TAL-04 se prueban con cuentas inventadas, sin base ni servicios externos.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estadoMenuTaller, menuTallerLimpio, soloConMenuTallerLimpio, responderMenuTaller } from '../src/utils/menuTaller.js';

const CUENTA = { id: 900001, rol: 'administrador' };
const DESDE = Date.parse('2027-01-03T06:00:00Z');
const ENV = { TALLER_MENU_LIMPIO: '1', TALLER_MENU_LIMPIO_CUENTA_CALENDARIO: String(CUENTA.id) };

test('apagada por omisión: la liga no se atiende y no hay preferencia de menú', () => {
    assert.equal(menuTallerLimpio({}), false);
    assert.equal(estadoMenuTaller(CUENTA, { ...ENV, TALLER_MENU_LIMPIO: '0' }, DESDE), null);
    assert.equal(estadoMenuTaller(CUENTA, {}, DESDE), null);
});

test('TAL-04: quita el acceso al calendario de una sola cuenta desde el 3 de enero en Ciudad de México', () => {
    assert.deepEqual(estadoMenuTaller(CUENTA, ENV, DESDE - 1), { activo: true, ocultarCalendario: false });
    assert.deepEqual(estadoMenuTaller(CUENTA, ENV, DESDE), { activo: true, ocultarCalendario: true });
    assert.equal(estadoMenuTaller({ ...CUENTA, id: 900002 }, ENV, DESDE).ocultarCalendario, false);
    assert.equal(estadoMenuTaller({ ...CUENTA, rol: 'encargado' }, ENV, DESDE).ocultarCalendario, false);
    for (const seleccion of ['', 'administrador', `${CUENTA.id},900002`]) {
        assert.equal(estadoMenuTaller(CUENTA, { ...ENV, TALLER_MENU_LIMPIO_CUENTA_CALENDARIO: seleccion }, DESDE).ocultarCalendario, false);
    }
});

test('la consulta del menú cae al 404 normal si está apagada y responde sin datos de la cuenta si está encendida', (t) => {
    t.mock.method(Date, 'now', () => DESDE);
    const anterior = process.env.TALLER_MENU_LIMPIO;
    const seleccion = process.env.TALLER_MENU_LIMPIO_CUENTA_CALENDARIO;
    t.after(() => {
        if (anterior === undefined) delete process.env.TALLER_MENU_LIMPIO;
        else process.env.TALLER_MENU_LIMPIO = anterior;
        if (seleccion === undefined) delete process.env.TALLER_MENU_LIMPIO_CUENTA_CALENDARIO;
        else process.env.TALLER_MENU_LIMPIO_CUENTA_CALENDARIO = seleccion;
    });
    delete process.env.TALLER_MENU_LIMPIO;
    soloConMenuTallerLimpio({}, {}, (paso) => assert.equal(paso, 'route'));
    Object.assign(process.env, ENV);
    soloConMenuTallerLimpio({}, {}, (paso) => assert.equal(paso, undefined));
    responderMenuTaller({ usuario: CUENTA }, {
        set(nombre, valor) {
            assert.equal(nombre, 'Cache-Control');
            assert.equal(valor, 'no-store');
            return this;
        },
        json(cuerpo) {
            assert.deepEqual(cuerpo, { success: true, data: { activo: true, ocultarCalendario: true } });
        },
    });
});
