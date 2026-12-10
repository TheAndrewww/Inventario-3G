/**
 * Sofía cierra Diseño o Compras (10-dic, gemelo de la orden planta.cerrar_etapa). Sin base: obras en memoria.
 * Correr:  cd backend && npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const m of ['log', 'info', 'debug']) console[m] = () => {};
process.env.DATABASE_URL = 'postgres://prueba:prueba@127.0.0.1:9/prueba_sin_base';
process.env.WHATSAPP_PUENTE_TOKEN = '';

const { ProduccionProyecto } = await import('../src/models/index.js');
const { cerrarEtapaSofia, leerEtapas, esCierreDeSofia, impedimento } = await import('../src/routes/sistemas/etapasSofia.js');

const obra = (datos = {}) => {
    const p = ProduccionProyecto.build({ id: 69, nombre: 'CLIENTE EJEMPLO / IRAPUATO', tipo_proyecto: 'C', etapa_actual: 'diseno', activo: true, ...datos });
    p.save = async () => p;
    return p;
};
const dobles = (lista) => {
    const avisos = [];
    return {
        avisos,
        m: {
            ProduccionProyecto: { findByPk: async (id) => lista.find((p) => p.id === id) ?? null, findAll: async () => lista },
            avisar: async (a) => { avisos.push([a.etapa, a.etapaNueva, a.usuario]); }
        }
    };
};

test('cierra Diseño: pasa a Compras, sella diseño y avisa al grupo', async () => {
    const p = obra();
    const { m, avisos } = dobles([p]);
    const r = await cerrarEtapaSofia({ proyecto: 69, etapa: 'diseno' }, 'Sofía (por Isa)', m);
    assert.equal(r.codigo, 200);
    assert.equal(p.etapa_actual, 'compras');
    assert.ok(p.diseno_completado_en);
    assert.deepEqual(r.cuerpo.cierre, { de: 'diseno', a: 'compras' });
    assert.deepEqual(r.cuerpo.proyecto, { id: 69, nombre: 'CLIENTE EJEMPLO / IRAPUATO', etapa: 'compras' });
    assert.match(r.cuerpo.mensaje, /cerró Diseño y pasó a Compras/);
    assert.deepEqual(avisos, [['diseno', 'compras', 'Sofía (por Isa)']]);
});

test('cierra Compras: pasa a Producción', async () => {
    const p = obra({ etapa_actual: 'compras' });
    const { m } = dobles([p]);
    const r = await cerrarEtapaSofia({ proyecto: 69, etapa: 'compras' }, 'Sofía', m);
    assert.equal(r.codigo, 200);
    assert.equal(p.etapa_actual, 'produccion');
    assert.ok(p.compras_completado_en);
});

test('si ya no está en esa etapa, 409 sin tocar nada', async () => {
    const p = obra({ etapa_actual: 'compras' });
    const { m, avisos } = dobles([p]);
    const r = await cerrarEtapaSofia({ proyecto: 69, etapa: 'diseno' }, 'Sofía', m);
    assert.equal(r.codigo, 409);
    assert.equal(p.etapa_actual, 'compras');
    assert.equal(avisos.length, 0);
});

test('MTO sin EXTENSIVO no se cierra (saltaría a Preparado); sin obra 404; mal pedida 400', async () => {
    const p = obra({ tipo_proyecto: 'MTO', es_extensivo: false });
    const { m } = dobles([p]);
    assert.equal((await cerrarEtapaSofia({ proyecto: 69, etapa: 'diseno' }, 'Sofía', m)).codigo, 409);
    assert.equal(p.etapa_actual, 'diseno');
    assert.equal((await cerrarEtapaSofia({ proyecto: 5, etapa: 'diseno' }, 'Sofía', m)).codigo, 404);
    assert.equal((await cerrarEtapaSofia({ proyecto: 69, etapa: 'produccion' }, 'Sofía', m)).codigo, 400);
    assert.equal(impedimento(obra({ tipo_proyecto: 'MTO', es_extensivo: true })), null);
});

test('la forma de Carla no se confunde con la de Sofía', () => {
    assert.equal(esCierreDeSofia({ proyecto: 1, etapa: 'diseno' }), true);
    assert.equal(esCierreDeSofia({ proyectoId: 1, etapa: 'manufactura', quien: 'Carla' }), false);
    assert.equal(esCierreDeSofia({ proyecto: 1, etapa: 'manufactura' }), false);
    assert.equal(esCierreDeSofia(undefined), false);
});

test('la lectura encuentra la obra dictada sin acento y dice su etapa y si se puede cerrar', async () => {
    const lista = [
        obra(),
        obra({ id: 70, nombre: 'CLIENTE EJEMPLO - MEMBRANA / MTO', tipo_proyecto: 'MTO', etapa_actual: 'produccion' }),
        obra({ id: 71, nombre: 'OTRA OBRA', etapa_actual: 'compras' })
    ];
    const { m } = dobles(lista);
    const r = await leerEtapas({ query: { q: 'cliente ejemplo irapuato' } }, m);
    assert.equal(r.codigo, 200);
    assert.equal(r.cuerpo.obras.length, 1);
    const [o] = r.cuerpo.obras;
    assert.equal(o.id, 69);
    assert.equal(o.etapa, 'diseno');
    assert.equal(o.puedeCerrar, true);
    assert.equal(o.motivoNo, null);
    const r2 = await leerEtapas({ query: { q: 'cliente ejemplo' } }, m);
    assert.equal(r2.cuerpo.total, 2);
    const membrana = r2.cuerpo.obras.find((x) => x.id === 70);
    assert.equal(membrana.puedeCerrar, false);
    assert.match(membrana.motivoNo, /Producción/);
});
