import test from 'node:test';
import assert from 'node:assert/strict';
import { impedimento, textoCancelada } from '../src/services/cancelarOficina.service.js';

const orden = (x = {}) => ({ ticket_id: 'OC-181226-1', estado: 'enviada', total_estimado: '1250.5', proveedor: { nombre: 'PROVEEDOR UNO' },
  detalles: [{ cantidad_solicitada: '50.00', cantidad_recibida: '0.00', articulo: { nombre: 'TAPA OREJA', unidad: 'piezas' } }], ...x });

test('Solo se cancela lo autorizado de lo que no ha llegado nada', () => {
  assert.equal(impedimento(orden()), null);
  assert.equal(impedimento(null).status, 404);
  for (const [estado, patron] of [['cancelada', /ya estaba cancelada/], ['parcial', /Ya llegó/], ['recibida', /Ya llegó/], ['pendiente_aprobacion', /no está autorizada/]]) {
    const r = impedimento(orden({ estado }));
    assert.equal(r.status, 409);
    assert.match(r.error, patron);
  }
  assert.match(impedimento(orden({ detalles: [{ cantidad_recibida: '2.00' }] })).error, /Ya llegó/);
});

test('El aviso para Sofía dice quién, a quién, qué y cuánto, con su folio', () => {
  assert.equal(textoCancelada(orden(), 'Susana'), 'Susana canceló desde Oficina la compra a PROVEEDOR UNO: 50 piezas TAPA OREJA, $1,250.50 estimados. Orden OC-181226-1.');
  const muchas = orden({ total_estimado: null, detalles: Array(6).fill(orden().detalles[0]) });
  assert.match(textoCancelada(muchas, 'Susana'), / y 2 más\. Orden OC-/);
});
