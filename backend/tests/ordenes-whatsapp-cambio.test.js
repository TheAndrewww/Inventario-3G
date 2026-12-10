/**
 * Órdenes por WhatsApp (10-dic-2026): corregir ✅ → ❌ (o al revés) dentro de la ventana, y nada fuera de ella.
 * Sin base de datos: solo la regla.  Correr: cd backend && npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug']) console[m] = () => {};
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';

const { puedeCambiarDecision, ROLES_CANCELAN } = await import('../src/utils/ordenesWhatsapp.js');
const ahora = Date.parse('2026-12-10T17:20:00Z');
const hace = (min) => new Date(ahora - min * 60000);

test('✅ y a los 40 s ❌ (FORMALASSER 10-dic): se corrige', () => {
    assert.deepEqual(puedeCambiarDecision({ estado: 'enviada', aprobado: false, fechaAprobacion: hace(0.7), ahora }), { ok: true });
});

test('❌ y luego ✅ dentro de la ventana: se corrige', () => {
    assert.equal(puedeCambiarDecision({ estado: 'rechazada', aprobado: true, fechaAprobacion: hace(5), ahora }).ok, true);
});

test('la misma decisión otra vez no es cambio', () => {
    assert.equal(puedeCambiarDecision({ estado: 'enviada', aprobado: true, fechaAprobacion: hace(1), ahora }).motivo, 'igual');
});

test('pasados 15 min ya no se corrige por reacción', () => {
    const r = puedeCambiarDecision({ estado: 'enviada', aprobado: false, fechaAprobacion: hace(16), ahora });
    assert.equal(r.ok, false);
    assert.equal(r.motivo, 'tarde');
    assert.equal(r.minutos, 16);
});

test('con material ya recibido no se corrige', () => {
    assert.equal(puedeCambiarDecision({ estado: 'enviada', aprobado: false, fechaAprobacion: hace(1), recibido: 3, ahora }).motivo, 'recibida');
});

test('una orden recibida o cancelada no entra', () => {
    assert.equal(puedeCambiarDecision({ estado: 'recibida', aprobado: false, fechaAprobacion: hace(1), ahora }).motivo, 'estado');
    assert.equal(puedeCambiarDecision({ estado: 'cancelada', aprobado: true, fechaAprobacion: hace(1), ahora }).motivo, 'estado');
});

test('cancelan por WhatsApp: compras y administrador (además de quien la pidió)', () => {
    assert.deepEqual(ROLES_CANCELAN, ['administrador', 'compras']);
});
