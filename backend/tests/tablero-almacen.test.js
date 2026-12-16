import test from 'node:test';
import assert from 'node:assert/strict';
import { tarjetaObra } from '../src/panelAlmacen/produccion.js';

const proyecto = (extra) => ({
  id: 7,
  nombre: 'Obra de prueba',
  activo: true,
  tipo_proyecto: 'B',
  etapa_actual: 'produccion',
  getPorcentajeAvance: () => 70,
  getEstadoRetraso: () => ({ enRetraso: true, diasRetraso: 3, tiempoPermitido: 10 }),
  fecha_limite: '2026-12-23',
  tiene_manufactura: true,
  tiene_herreria: true,
  ...extra,
});
test('La cita reserva el hábil anterior y conserva la fecha del Índice aun si la excede', () => {
  const p = proyecto({ prioridad: 1, herreria_armado_completado: true, cliente: 'Ejemplo' });
  const obra = tarjetaObra(p, { fuente: 'calendario', fecha: '2026-12-26' });
  assert.equal(obra.entrega, '2026-12-24');
  assert.equal(obra.limite, '2026-12-23');
  assert.equal(obra.cita, '2026-12-26');
  assert.equal(obra.prioridad, 1);
  assert.equal(obra.cliente, 'Ejemplo');
  assert.equal(obra.areas.herreria_armado, true);
  assert.equal(obra.areas.herreria_pintado, false);
  assert.equal(tarjetaObra(p, { fuente: 'calendario', fecha: '2026-12-28' }).entrega, '2026-12-26');
});
test('Sin cita usa Índice, distingue la pausa y respeta las áreas que no aplican', () => {
  const obra = tarjetaObra(
    proyecto({
      tiene_manufactura: false,
      pausado: true,
      pausado_motivo: 'Espera',
      herreria_completado_en: new Date(),
    }),
  );
  assert.equal(obra.atraso, 3);
  assert.equal(obra.entrega, obra.limite);
  assert.equal(obra.motivo, 'Espera');
  assert.deepEqual(obra.areas, { herreria_armado: true, herreria_pintado: true });
  assert.equal(obra.version, undefined);
  assert.equal(tarjetaObra(proyecto({ fecha_limite: null })).dias, null);
});
test('Preparados y garantías directas no arrastran atrasos de taller', () => {
  assert.equal(tarjetaObra(proyecto({ etapa_actual: 'instalacion' })).atraso, 0);
  assert.equal(tarjetaObra(proyecto({ tipo_proyecto: 'GTIA' })).directa, true);
  assert.equal(tarjetaObra(proyecto({ tipo_proyecto: 'MTO', es_extensivo: true })).directa, false);
});
