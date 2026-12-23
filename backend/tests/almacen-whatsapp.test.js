import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizar, parecido, candidatosDe, leerRequisiciones, leerCandidatos, crearRequisiciones, leerPorLlegar, marcarPorConfirmar } from '../src/routes/almacenWhatsapp.js';

const catalogo = [
    { id: 1, nombre: 'CABLE ACERO 3/16', sku: 'CA-316', unidad: 'm', stock_actual: '0', stock_minimo: '50', categoria: { nombre: 'Cables' } },
    { id: 2, nombre: 'CABLE ACERO 1/4', sku: 'CA-14', unidad: 'm', stock_actual: '20', stock_minimo: '50' },
    { id: 3, nombre: 'BROCA 1/2', sku: 'HT-1', unidad: 'pza', stock_actual: '1', stock_minimo: '3' },
    { id: 4, nombre: 'LONA PVC BLANCA', descripcion: 'lona para velaria', sku: 'LP-01', unidad: 'm2', stock_actual: '30', stock_minimo: '40', costo_unitario: 99 }
];

test('El catálogo se busca sin acentos, por medida y por código; sin precios', () => {
    assert.equal(normalizar('Lóna  PVC, blanca.'), 'lona pvc blanca');
    assert.equal(normalizar('cable 3/16"'), 'cable 3/16');
    assert.ok(parecido('cable de acero 3/16', catalogo[0]) > parecido('cable de acero 3/16', catalogo[1]));
    assert.equal(parecido('CA-316', catalogo[0]), 100);
    assert.equal(parecido('de la', catalogo[0]), 0);
    const [primero] = candidatosDe('20 m de cable acero 3/16', catalogo);
    assert.deepEqual(primero, { id: 1, nombre: 'CABLE ACERO 3/16', unidad: 'm', sku: 'CA-316', categoria: 'Cables', stock: 0, minimo: 50 });
    assert.deepEqual(candidatosDe('lona blanca', catalogo).map((c) => c.id), [4]);
    assert.deepEqual(candidatosDe('pintura roja', catalogo), []);
    assert.doesNotMatch(JSON.stringify(candidatosDe('lona', catalogo)), /99|costo/);
});

test('Candidatos: valida los renglones', async () => {
    const m = { catalogo: async () => catalogo };
    assert.equal((await leerCandidatos({ textos: [] }, m)).codigo, 400);
    assert.equal((await leerCandidatos({ textos: Array(21).fill('x') }, m)).codigo, 400);
    const r = await leerCandidatos({ textos: ['broca 1/2', 'pintura'] }, m);
    assert.deepEqual(r.cuerpo.data.map((d) => [d.texto, d.candidatos.map((c) => c.id)]), [['broca 1/2', [3]], ['pintura', []]]);
});

test('Requisiciones: valida, crea a nombre de quien escribió, no repite lo pendiente ni el mismo mensaje', async () => {
    assert.match(leerRequisiciones({ articulos: [{ articulo_id: 1, cantidad: 1 }] }).error, /ref/);
    assert.match(leerRequisiciones({ ref: 'abcd', articulos: [{ articulo_id: 1, cantidad: 0 }] }).error, /cantidad/);
    assert.match(leerRequisiciones({ ref: 'abcd', articulos: [{ articulo_id: 1, cantidad: 1 }, { articulo_id: 1, cantidad: 2 }] }).error, /una sola vez/);
    assert.match(leerRequisiciones({ ref: 'a b', articulos: [{ articulo_id: 1, cantidad: 1 }] }).error, /ref/);

    const creadas = [];
    const m = {
        previas: async () => [],
        articulos: async (ids) => catalogo.filter((a) => ids.includes(a.id)),
        usuarios: async () => [{ id: 1, nombre: 'Admin', rol: 'administrador', telefono: '4620000000' }, { id: 7, nombre: 'Charly', rol: 'almacen', telefono: '+52 1 462 111 2233' }, { id: 9, nombre: 'Otro', rol: 'trabajador', telefono: '4629999999' }],
        pendientes: async () => [{ ticket_id: 'SC-9', articulo_id: 3 }],
        crear: async (body, u) => { creadas.push({ body, u }); return { codigo: 201, cuerpo: { success: true, data: { ticket_id: `SC-${body.articulo_id}` } } }; }
    };
    const b = { ref: 'msg-123', telefono: '5214621112233', quien: 'Charly', mensaje: 'ocupo 20 m de cable 3/16 urgente y 2 brocas', para: 'obra Michelin',
        articulos: [{ articulo_id: 1, cantidad: 20, urgente: true }, { articulo_id: 3, cantidad: 2 }] };
    const r = await crearRequisiciones(b, m);
    assert.equal(r.codigo, 200);
    assert.deepEqual(r.cuerpo.creadas, [{ folio: 'SC-1', articulo_id: 1, nombre: 'CABLE ACERO 3/16', cantidad: 20, unidad: 'm' }]);
    assert.deepEqual(r.cuerpo.yaPedidas, [{ folio: 'SC-9', articulo_id: 3, nombre: 'BROCA 1/2' }]);
    assert.deepEqual(creadas[0].u, { id: 7, rol: 'almacen', nombre: 'Charly' });
    assert.equal(creadas[0].body.prioridad, 'urgente');
    assert.match(creadas[0].body.motivo, /^obra Michelin · «ocupo 20 m.*» \[wa msg-123\]$/);

    // Teléfono que no es de Planta (o de alguien sin permiso): a nombre de Almacén.
    creadas.length = 0;
    await crearRequisiciones({ ...b, telefono: '4629999999', articulos: [{ articulo_id: 1, cantidad: 1 }] }, m);
    assert.equal(creadas[0].u.id, 7);
    assert.match(creadas[0].body.motivo, /^obra Michelin/);
    assert.equal(creadas[0].body.prioridad, 'media');

    // El mismo mensaje otra vez: no crea nada.
    creadas.length = 0;
    const otra = await crearRequisiciones(b, { ...m, previas: async () => [{ ticket_id: 'SC-1', articulo_id: 1 }] });
    assert.deepEqual([otra.cuerpo.ya, creadas.length], [true, 0]);
    // Artículo dado de baja: 404 sin crear.
    assert.equal((await crearRequisiciones({ ...b, articulos: [{ articulo_id: 99, cantidad: 1 }] }, m)).codigo, 404);
    // Sin usuario de Almacén: 409.
    assert.equal((await crearRequisiciones({ ...b, telefono: '', articulos: [{ articulo_id: 1, cantidad: 1 }] }, { ...m, usuarios: async () => [] })).codigo, 409);
    // Rechazo del controlador: se dice.
    const mal = await crearRequisiciones({ ...b, articulos: [{ articulo_id: 1, cantidad: 1 }] }, { ...m, crear: async () => ({ codigo: 403, cuerpo: { message: 'No tiene permisos' } }) });
    assert.deepEqual([mal.codigo, mal.cuerpo.error], [403, 'No tiene permisos']);
});

test('Por llegar: lo que falta de las órdenes abiertas, sin precios', async () => {
    let desde;
    const r = await leerPorLlegar({
        abiertas: async (d) => {
            desde = d;
            return [
                { ticket_id: 'OC-10', fecha_llegada_estimada: '2026-12-22', created_at: '2026-12-12T15:00:00Z', proveedor: { nombre: 'ACEROS' }, total_estimado: 500,
                    detalles: [{ id: 5, cantidad_solicitada: '40', cantidad_recibida: '10', articulo: { nombre: 'CABLE', unidad: 'm' } }, { id: 6, cantidad_solicitada: '4', cantidad_recibida: '4', articulo: { nombre: 'BROCA' } }] },
                { ticket_id: 'OC-11', detalles: [{ id: 7, cantidad_solicitada: '1', cantidad_recibida: '1' }] }
            ];
        }
    }, new Date('2026-12-23T12:00:00Z'));
    assert.equal(desde.toISOString().slice(0, 10), '2026-09-24');
    assert.deepEqual(r.cuerpo.data, [{ folio: 'OC-10', proveedor: 'ACEROS', llegada: '2026-12-22', creada: '2026-12-12',
        articulos: [{ detalleId: 5, nombre: 'CABLE', unidad: 'm', pedidas: 40, pendientes: 30 }] }]);
    assert.doesNotMatch(JSON.stringify(r), /500/);
});

test('Por confirmar: marca la orden abierta una sola vez por mensaje', async () => {
    const anotadas = [];
    const m = {
        orden: async (f) => (f === 'OC-221226-01' ? { id: 10, ticket_id: 'OC-221226-01', estado: 'parcial' } : f === 'OC-221226-02' ? { id: 12, ticket_id: 'OC-221226-02', estado: 'recibida' } : null),
        anotar: async (fila) => { const ya = anotadas.some((a) => a.huella === fila.huella); if (!ya) anotadas.push(fila); return { ya }; }
    };
    const b = { ref: 'msg-9', texto: 'ya llegó lo de aceros', quien: 'Charly', sugeridas: [{ detalleId: 5, cantidad: 30 }, { detalleId: 'x', cantidad: 1 }] };
    const r = await marcarPorConfirmar('oc-221226-01', b, m, new Date('2026-12-23T12:00:00Z'));
    assert.deepEqual(r, { codigo: 200, cuerpo: { ok: true, ya: false, folio: 'OC-221226-01' } });
    assert.deepEqual([anotadas[0].origen, anotadas[0].tipo, anotadas[0].estado, anotadas[0].nota, anotadas[0].datos],
        ['whatsapp', 'aviso_llegada', 'por_confirmar', 'ya llegó lo de aceros', { quien: 'Charly', sugeridas: [{ detalleId: 5, cantidad: 30 }] }]);
    assert.equal((await marcarPorConfirmar('OC-221226-01', b, m)).cuerpo.ya, true);
    assert.equal(anotadas.length, 1);
    assert.equal((await marcarPorConfirmar('OC-221226-02', b, m)).codigo, 409);
    assert.equal((await marcarPorConfirmar('OC-221226-99', b, m)).codigo, 404);
    assert.equal((await marcarPorConfirmar('X-1', b, m)).codigo, 400);
    assert.equal((await marcarPorConfirmar('OC-221226-01', { ...b, texto: '' }, m)).codigo, 400);
});
