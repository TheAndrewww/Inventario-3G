// 23-dic-2026 · Contexto para que Operación proponga la Orden de salida: catálogo con usos y salidas de la obra y sus parecidas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esDeLaObra, pesosDe, leerObras, leerContextoSalidas } from '../src/routes/sistemas/salidas.js';

test('los nombres se comparan por palabras, sin acentos', () => {
    assert.equal(esDeLaObra('RAÚL GONZÁLEZ / P. BELLA VISTA', 'RAUL GONZALEZ / BELLA VISTA'), true);
    assert.equal(esDeLaObra('RAUL MARTINEZ / TERRAZA', 'RAUL GONZALEZ / BELLA VISTA'), false);
    assert.equal(esDeLaObra('MICHELIN NAVE 3', 'MICHELIN'), true);
    // Mismo arquitecto o nombre común no basta cuando las palabras comunes son frecuentes.
    const peso = pesosDe(['ARQ. JUAN LUIS MARTIN PADILLA', 'LUIS PEREZ / PATIO', 'LUIS GOMEZ', 'MICHELIN NAVE', 'JUAN LUIS RAMOS', 'ANA RODRIGUEZ']);
    assert.equal(esDeLaObra('ARQ. JUAN LUIS MARTIN PADILLA', 'MICHELIN | ARQ. LUIS ARMANDO RODRIGUEZ', peso), false);
    assert.equal(esDeLaObra('MICHELIN NAVE', 'MICHELIN | ARQ. LUIS ARMANDO RODRIGUEZ', peso), true);
    assert.equal(leerObras(''), null);
    assert.deepEqual(leerObras('A| |B'), ['A', 'B']);
});

test('arma catálogo, lo propio y lo de las parecidas', async () => {
    const llamadas = [];
    const db = { query: async (sql, { replacements }) => {
        llamadas.push(sql);
        if (/FROM articulos a LEFT JOIN/.test(sql)) return [{ id: 1, sku: 'A1', nombre: 'CABLE 1/4', unidad: 'm', stock: '120', categoria: 'CABLES' }, { id: 2, sku: null, nombre: 'GRILLETE 3/8', unidad: 'pza', stock: null, categoria: null }];
        if (/GROUP BY d.articulo_id$/.test(sql.trim())) return [{ id: 1, veces: 7 }];
        if (/FROM movimientos m\s+WHERE/.test(sql)) return [
            { id: 9, folio: 'PED-0', proyecto: 'ARQ. SOL MARTINEZ', fecha: new Date('2026-12-21T10:00:00Z') },
            { id: 10, folio: 'PED-1', proyecto: 'KÍNDER SOL <B> / PATIO', fecha: new Date('2026-12-20T10:00:00Z') },
            { id: 11, folio: 'PED-2', proyecto: 'RAUL GONZALEZ / P. BELLA VISTA', fecha: new Date('2026-11-02T10:00:00Z') },
            { id: 12, folio: 'PED-3', proyecto: 'OTRA COSA', fecha: new Date('2026-10-02T10:00:00Z') }];
        assert.deepEqual(replacements.ids, [10, 11]);
        return [{ movimiento_id: 10, id: 2, nombre: 'GRILLETE 3/8', unidad: 'pza', cantidad: 4 }, { movimiento_id: 11, id: 1, nombre: 'CABLE 1/4', unidad: 'm', cantidad: 13.9 }];
    } };
    const r = await leerContextoSalidas({ query: { obras: 'KÍNDER SOL <B> / PATIO|RAUL GONZALEZ / BELLA VISTA' } }, db);
    assert.equal(r.codigo, 200);
    assert.deepEqual(r.cuerpo.catalogo[0], { id: 1, sku: 'A1', nombre: 'CABLE 1/4', unidad: 'm', categoria: 'CABLES', stock: 120, veces: 7 });
    assert.equal(r.cuerpo.catalogo[1].veces, 0);
    assert.deepEqual(r.cuerpo.propias, [{ folio: 'PED-1', proyecto: 'KÍNDER SOL <B> / PATIO', fecha: '2026-12-20', articulos: [{ id: 2, nombre: 'GRILLETE 3/8', unidad: 'pza', cantidad: 4 }] }]);
    assert.deepEqual(r.cuerpo.parecidas.map((t) => t.folio), ['PED-2']);
    assert.equal((await leerContextoSalidas({ query: {} }, db)).codigo, 400);
});
