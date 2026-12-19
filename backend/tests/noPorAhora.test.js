import test from 'node:test';
import assert from 'node:assert/strict';
import {
    marcaNoPorAhora, existenciaAlDecidir, sigueEnNoPorAhora, noPorAhoraPorArticulo, posponerSolicitud,
} from '../src/services/noPorAhora.service.js';

test('«Ahorita no» guarda la existencia y solo vale mientras no baje', () => {
    const m = marcaNoPorAhora(-1, 'Virgilio dijo que ahorita no', 'Susana');
    assert.equal(existenciaAlDecidir(m), -1);
    assert.equal(existenciaAlDecidir(marcaNoPorAhora(9.5, 'x')), 9.5);
    assert.equal(existenciaAlDecidir('[CANCELADA] otra cosa'), null);
    assert.equal(sigueEnNoPorAhora(-1, -1), true);   // igual: no regresa
    assert.equal(sigueEnNoPorAhora(3, -1), true);    // subió: no regresa
    assert.equal(sigueEnNoPorAhora(-2, -1), false);  // bajó más: sí regresa
    assert.equal(sigueEnNoPorAhora(0, null), false); // sin marca: el barrido sigue igual
});

test('Se toma el «ahorita no» más reciente de cada artículo', async () => {
    const filas = [
        { articulo_id: 20, observaciones: marcaNoPorAhora(5, 'no'), updated_at: 3 },
        { articulo_id: 20, observaciones: marcaNoPorAhora(9, 'antes'), updated_at: 2 },
        { articulo_id: 21, observaciones: 'Cancelada: ya está en la orden', updated_at: 3 },
        { articulo_id: 21, observaciones: marcaNoPorAhora(1, 'no'), updated_at: 1 },
        { articulo_id: 22, observaciones: null, updated_at: 1 },
    ];
    const mapa = await noPorAhoraPorArticulo({ findAll: async () => filas });
    assert.deepEqual([...mapa], [[20, 5], [21, 1]]);
});

test('Solo cierra solicitudes pendientes y guarda quién y por qué', async () => {
    let guardado = null;
    const sol = (estado) => ({
        estado, motivo: '[Barrido] Stock 9', articulo: { nombre: 'SOPORTE MEDIO MURO', stock_actual: '9' },
        update: async (x) => { guardado = x; },
    });
    const modelos = (s) => ({ SolicitudCompra: { findByPk: async () => s }, Articulo: {} });
    const r = await posponerSolicitud({ id: 5, motivo: 'Lo pidió Virgilio', usuario: { nombre: 'Susana' } }, modelos(sol('pendiente')));
    assert.deepEqual(r, { ok: true, articulo: 'SOPORTE MEDIO MURO' });
    assert.equal(guardado.estado, 'cancelada');
    assert.equal(existenciaAlDecidir(guardado.observaciones), 9);
    assert.match(guardado.motivo, /ahorita no \(Susana\) · Lo pidió Virgilio$/);
    assert.equal((await posponerSolicitud({ id: 5, motivo: 'x', usuario: {} }, modelos(sol('en_orden')))).status, 409);
    assert.equal((await posponerSolicitud({ id: 5, motivo: 'x', usuario: {} }, modelos(null))).status, 404);
});
