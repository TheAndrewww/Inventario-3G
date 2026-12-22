// 22-dic-2026 · Inventario de Almacén y Taller como el de Planta: cada escritura pasa por el controlador de Planta con
// las reglas de su rol (Almacén pide entrada/salida a Dirección; sin «edición completa» solo nombre y descripción).
import test from 'node:test';
import assert from 'node:assert/strict';
import { serviciosInventarioPlanta as s, _prueba } from '../src/panelAlmacen/inventarioPlanta.js';
import { Articulo, Configuracion } from '../src/models/index.js';

test('La foto grande solo sale de Cloudinary, en tamaño limitado', () => {
  assert.equal(_prueba.fotoGrande('https://res.cloudinary.com/x/image/upload/v1/a.png?x=1'),
    'https://res.cloudinary.com/x/image/upload/c_limit,w_480,h_480,f_jpg,q_75/v1/a.png');
  assert.equal(_prueba.fotoGrande('/uploads/a.png'), null);
  assert.equal(_prueba.fotoGrande('https://otro.com/image/upload/a.png'), null);
});

test('Almacén sin edición completa no cambia más que nombre y descripción', async (t) => {
  t.mock.method(Configuracion, 'findOne', async () => ({ valor: 'false' }));
  const almacen = { id: 3, rol: 'almacen', nombre: 'ALMACEN' };
  for (const campos of [{ id: 5, stock_actual: 9 }, { id: 5, ubicacion_id: 2 }, { nombre: 'LONA', categoria_id: 1 }]) {
    await assert.rejects(s.guardarArticulo(campos, almacen), (e) => e.status === 403, JSON.stringify(campos));
  }
});

test('Dirección ajusta directo; Almacén manda la solicitud', async (t) => {
  t.mock.method(Articulo, 'findByPk', async () => null);
  await assert.rejects(s.ajustarStock({ operacion: 'entrada', articulo_id: 99, cantidad: 1 }, { id: 1, rol: 'administrador' }), (e) => e.status === 404);
  // Almacén: va a crearSolicitud, que busca el artículo (aquí no existe → 404 de Planta, no un ajuste directo).
  await assert.rejects(s.ajustarStock({ operacion: 'salida', articulo_id: 99, cantidad: 1 }, { id: 3, rol: 'almacen' }), (e) => e.status === 404 && /Artículo no encontrado/.test(e.message));
});
