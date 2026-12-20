import test from 'node:test';
import assert from 'node:assert/strict';
import { instanteLlegada, recibirDesdeOficina, revisarLlegada } from '../src/services/recibirOficina.service.js';

const ahora = new Date('2026-12-18T20:00:00Z');
const orden = (x = {}) => ({ id: 5, ticket_id: 'OC-5', estado: 'enviada', created_at: '2026-12-10T16:00:00Z', detalles: [
  { id: 1, cantidad_solicitada: '50.00', cantidad_recibida: '0.00', articulo: { nombre: 'TAPA' } },
  { id: 2, cantidad_solicitada: '10.00', cantidad_recibida: '4.00', articulo: { nombre: 'BARRA' } }], ...x });
const datos = (x = {}) => ({ fecha: '2026-12-17', articulos: [{ detalle_id: 1, cantidad: '50', recibidas: '0.00' }, { detalle_id: 2, cantidad: 6, recibidas: 4 }], ...x });
const error = (o, d, patron, status) => { const r = revisarLlegada(o, d, 'Susana', ahora); assert.match(r.error || '', patron); assert.equal(r.status, status); };

test('Arma la recepción con la fecha elegida, quién la marcó y solo lo que llegó', () => {
  assert.deepEqual(revisarLlegada(orden(), datos({ nota: ' lo dejó  el chofer ' }), 'Susana', ahora).body, {
    articulos: [{ detalle_id: 1, cantidad_recibida: 50 }, { detalle_id: 2, cantidad_recibida: 6 }],
    fecha_recepcion: '2026-12-17T18:00:00.000Z',
    observaciones_generales: 'Recepción de la orden OC-5: la marcó Susana en el panel Oficina · lo dejó el chofer',
    origen: 'oficina',
  });
  const parcial = datos(); parcial.articulos[1].cantidad = 0;
  assert.deepEqual(revisarLlegada(orden(), parcial, 'Susana', ahora).body.articulos, [{ detalle_id: 1, cantidad_recibida: 50 }]);
});

test('La fecha se lee igual en México y en UTC, también de noche', () => {
  assert.equal(instanteLlegada('2026-12-18', ahora), ahora.toISOString());
  assert.equal(instanteLlegada('2026-12-18', new Date('2026-12-19T02:00:00Z')), '2026-12-18T18:00:00.000Z');
});

test('No registra fechas imposibles ni cantidades que no cuadran', () => {
  error(orden(), datos({ fecha: '2026-12-19' }), /futuro/, 400);
  error(orden(), datos({ fecha: '2026-12-09' }), /no pudo llegar antes/, 400);
  for (const fecha of ['', undefined, '2026-02-31', '17/12/2026']) error(orden(), datos({ fecha }), /día en que llegó/, 400);
  const con = (cantidad) => datos({ articulos: [{ detalle_id: 1, cantidad, recibidas: 0 }] });
  error(orden(), con(51), /TAPA solo faltan 50/, 400);
  for (const c of ['', 'x', -1, null]) error(orden(), con(c), /debe ser un número/, 400);
  error(orden(), con(0), /nada que registrar/, 400);
  error(orden(), datos({ articulos: [] }), /cuánto llegó/, 400);
});

test('Lo que ya registró Almacén, Carla o un envío repetido no se suma otra vez', () => {
  error(orden({ estado: 'recibida' }), datos(), /ya está recibida/, 409);
  error(orden({ estado: 'pendiente_aprobacion' }), datos(), /no está esperando/, 409);
  const otra = orden(); otra.detalles[0].cantidad_recibida = '20.00';
  error(otra, datos(), /ya registró una llegada/, 409);
  error(orden(), datos({ articulos: [...datos().articulos, datos().articulos[0]] }), /cambió/, 409);
  error(null, datos(), /No encontré/, 404);
});

test('Pasa a la recepción de siempre con la orden y el usuario', async () => {
  let visto = null;
  const req = { body: { id: 5, ...datos({ fecha: new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }) }) }, usuario: { id: 7, nombre: 'Susana' } };
  await recibirDesdeOficina(req, {}, { orden: async () => orden({ created_at: '2020-01-01T00:00:00Z' }), recibir: async (r) => { visto = r; } });
  assert.equal(visto.params.id, '5');
  assert.equal(visto.usuario.id, 7);
  assert.equal(visto.body.articulos.length, 2);
});

test('«Sí había llegado»: registra la entrada y pone el tache a Almacén en la semana en que llegó', async () => {
  const fecha = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
  const correr = async (piezas, estado = 'parcial') => {
    const r = { codigo: 200 };
    const res = { status(c) { r.codigo = c; return res; }, json(x) { r.cuerpo = x; return res; } };
    await recibirDesdeOficina({ body: { id: 5, errorAlmacen: true, ...datos({ fecha }) }, usuario: { id: 7, nombre: 'Susana' } }, res, {
      orden: async () => orden({ estado, created_at: '2020-01-01T00:00:00Z', proveedor: { nombre: 'PROVEEDOR UNO' } }), ...piezas });
    return r;
  };
  let entrada = null, marca = null;
  const recibir = async (req, res) => { entrada = req.body; res.status(200).json({ success: true }); };
  const marcar = async (m) => { marca = m; return { codigo: 200 }; };
  assert.deepEqual(await correr({ recibir, marcar }), { codigo: 200, cuerpo: { success: true, tache: true } });
  assert.match(entrada.observaciones_generales, /Ya había llegado y Almacén no lo registró/);
  assert.deepEqual([marca.area, marca.fecha, marca.autorizado], ['almacen', fecha, true]);
  assert.equal(marca.nota, 'No registró material que sí llegó de PROVEEDOR UNO: 50 de TAPA, 6 de BARRA. Orden OC-5. Lo marcó Susana.');
  // Sin entrada no hay tache; y si el tache falla, la entrada queda y se dice.
  marca = null;
  assert.equal((await correr({ marcar, recibir: async (_q, res) => res.status(400).json({ success: false, message: 'no' }) })).codigo, 400);
  assert.equal((await correr({ recibir, marcar }, 'enviada')).codigo, 409);
  assert.equal(marca, null);
  const error = console.error; console.error = () => {};
  assert.equal((await correr({ recibir, marcar: async () => { throw Error('x'); } })).cuerpo.tache, false);
  console.error = error;
});
