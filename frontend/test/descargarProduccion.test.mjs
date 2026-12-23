// «Descargar producciones» del tablero (TALLER_DESCARGAR_PRODUCCION, 23-dic-2026): las reglas de la pantalla.
// Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ultimoAnio, problemaDeFechas, buscarObras, enPartes, nombreDelZip } from '../src/rediseno2/produccion/reglasDescarga.js';

describe('las fechas', () => {
  it('de fábrica, el último año hasta hoy, también desde un 29 de febrero', () => {
    assert.deepEqual(ultimoAnio(new Date(2026, 11, 23, 23, 50)), { desde: '2025-12-23', hasta: '2026-12-23' });
    assert.deepEqual(ultimoAnio(new Date(2028, 1, 29)), { desde: '2027-03-01', hasta: '2028-02-29' });
  });
  it('sin una de las dos, o al revés, no se pregunta nada', () => {
    assert.match(problemaDeFechas({ desde: '', hasta: '2026-01-01' }), /las dos fechas/);
    assert.match(problemaDeFechas({ desde: '2026-02-01', hasta: '2026-01-01' }), /anterior/);
    assert.equal(problemaDeFechas({ desde: '2026-01-01', hasta: '2026-01-01' }), null);
  });
});

describe('buscar obras', () => {
  const OBRAS = [
    { id: 1, nombre: 'Obra Álamo', cliente: 'Escuela', obra_id: 'GAB-0001', archivos: ['Malla sombra vela 1.pdf'] },
    { id: 2, nombre: 'Obra Zeta', descripcion: 'Membrana de MALLA', archivos: null },
    { id: 3, nombre: 'Obra Tres' },
  ];
  const ids = (t) => buscarObras(OBRAS, t).map((o) => o.id);
  it('sin acentos ni mayúsculas, en el nombre, cliente, descripción, folio y planos', () => {
    assert.deepEqual(ids(''), [1, 2, 3]);
    assert.deepEqual(ids('malla'), [1, 2]);
    assert.deepEqual(ids('ÁLAMO malla'), [1]);
    assert.deepEqual(ids('gab-0001'), [1]);
    assert.deepEqual(ids('no existe'), []);
  });
});

describe('varios ZIP', () => {
  it('parte la selección sin perder ni repetir', () => {
    const todos = Array.from({ length: 120 }, (_, i) => i);
    assert.deepEqual(enPartes(todos, 50).map((p) => p.length), [50, 50, 20]);
    assert.deepEqual(enPartes(todos, 50).flat(), todos);
    assert.deepEqual(enPartes([], 50), []);
  });
  it('el nombre dice las fechas y, si hay varios, cuál es', () => {
    const r = { desde: '2025-12-23', hasta: '2026-12-23' };
    assert.equal(nombreDelZip(r), 'Producciones 3G 2025-12-23 a 2026-12-23.zip');
    assert.equal(nombreDelZip(r, 2, 3), 'Producciones 3G 2025-12-23 a 2026-12-23 (parte 2 de 3).zip');
  });
});
