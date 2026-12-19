import test from 'node:test';
import assert from 'node:assert/strict';
import { armarOrden, armarCambio, motivoClaro } from '../src/services/detalleDireccion.service.js';

const tornillo = { id: 5, nombre: 'Tornillo 1/2', unidad: 'piezas', stock_actual: '3.00', stock_minimo: '20.00', ubicacion_id: 1, codigo_ean13: 'A1' };
test('La orden dice qué se pidió, cuánto cuesta, cuánto hay, quién lo pidió y para qué', () => {
  const d = armarOrden(
    { ticket_id: 'OC-1', total_estimado: '250', proveedor: { nombre: 'Tornillería' }, creador: { nombre: 'Compras' }, created_at: '2026-12-18T18:00:00Z', fecha_llegada_estimada: '2026-12-22', observaciones: '',
      detalles: [{ articulo_id: 5, articulo: tornillo, cantidad_solicitada: '100.00', costo_unitario: '2.5', subtotal: '250' }, { articulo_id: 6, articulo: null, cantidad_solicitada: 1, costo_unitario: 0, subtotal: 0 }] },
    [{ articulo_id: 5, motivo: 'Para obra Uno', prioridad: 'urgente', solicitante: { nombre: 'Ana' } }, { articulo_id: 5, motivo: 'Para obra Uno', solicitante: { nombre: 'Ana' } }], { 5: 'data:x' });
  assert.deepEqual(d.partidas[0], { nombre: 'Tornillo 1/2', foto: 'data:x', cantidad: '100 piezas', precio: '$2.50 c/u', importe: '$250.00', info: 'Hay 3 · mínimo 20 · lo pidió Ana · urgente', motivo: 'Para obra Uno', nota: '' });
  assert.deepEqual([d.partidas[1].precio, d.partidas[1].importe, d.partidas[1].info], ['Sin precio capturado', '', '']);
  assert.equal(d.total, '$250.00');
  assert.deepEqual(d.notas, [['Orden', 'OC-1'], ['Proveedor', 'Tornillería'], ['La preparó', 'Compras'], ['Fecha', '18 de diciembre de 2026'], ['Llegada estimada', '22 de diciembre de 2026']]);
});
test('Los cambios de almacén dicen cómo está y cómo quedaría', () => {
  const base = { articulo_id: 5, articulo: tornillo, solicitante: { nombre: 'Almacén' }, created_at: '2026-12-18T18:00:00Z' };
  const salida = armarCambio({ ...base, tipo: 'salida_stock', payload: { cantidad: 2, observaciones: 'Obra Dos' } });
  assert.equal(salida.partidas[0].cantidad, '2 piezas');
  assert.deepEqual(salida.notas.slice(3), [['Quedarían', '1'], ['Observaciones', 'Obra Dos']]);
  const lugar = armarCambio({ ...base, tipo: 'cambio_ubicacion', payload: { ubicacion_id: 2 } }, { ubicaciones: { 1: 'A-1', 2: 'B-2' } });
  assert.deepEqual(lugar.notas.slice(3), [['Está en', 'A-1'], ['Pasaría a', 'B-2']]);
  const varios = armarCambio({ ...base, articulo: null, articulo_id: null, tipo: 'salida_stock', snapshot: { destino: 'Camioneta 4' }, payload: { destino_tipo: 'camioneta', camioneta_id: 4, articulos: [{ articulo_id: 5, cantidad: 3 }, { articulo_id: 9, cantidad: 1 }] } }, { articulos: { 5: tornillo } });
  assert.deepEqual(varios.partidas.map((p) => [p.nombre, p.cantidad]), [['Tornillo 1/2', '3 piezas'], ['Artículo 9', '1']]);
  assert.deepEqual(varios.notas.at(-1), ['Destino', 'Camioneta 4']);
});
test('El motivo que arma el sistema se dice con las obras, sin texto técnico', () => {
  const t = 'Stock bajo mínimo después de pedido OBRA UNO / P. NORTE. Stock actual: 46 PIEZAS. Se solicita reposición. [Barrido] Stock 46 PIEZAS. [ACTUALIZACIÓN] Pedido OBRA DOS | ARQ. X redujo el stock a 43 PIEZAS.';
  assert.deepEqual(motivoClaro(t), { automatico: true, texto: 'Para reponer lo que se usó en: OBRA UNO / P. NORTE · OBRA DOS | ARQ. X' });
  assert.equal(motivoClaro('[Barrido] Stock -18 PIEZAS, mínimo 5').texto, 'Para reponer: se está acabando');
  assert.deepEqual(motivoClaro(' Para la  obra '), { automatico: false, texto: 'Para la obra' });
  const d = armarOrden({ ticket_id: 'OC-2', total_estimado: 0, created_at: '2026-12-18T18:00:00Z', detalles: [{ articulo_id: 5, articulo: tornillo, cantidad_solicitada: 1, observaciones: 'Desde solicitud(es): SC-111226-0359-04' }] },
    [{ articulo_id: 5, motivo: '[Barrido] Stock 3', solicitante: { nombre: 'Ana' } }]);
  assert.deepEqual([d.partidas[0].info, d.partidas[0].nota, d.total], ['Hay 3 · mínimo 20 · lo pidió el sistema', '', 'Sin precio capturado']);
});
