/** 18-dic-2026 · Cada puesto recibe del servidor solo lo suyo del calendario (utils/calendarioPorPuesto.js). Sin base ni red. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarioParaQuienPide, equipoDelEncargado } from '../src/utils/calendarioPorPuesto.js';

const equipos = [['EQUIPO 1', 'EQUIPO I', 'GERAS'], ['EQUIPO 3', 'EQUIPO III', 'MIGUEL'], ['EQUIPO 4', 'EQUIPO IV', 'MANE'], ['MANUFACTURA', 'MANUFACTURA', 'CHUY']]
  .map(([nombre, tipoEquipo, responsable]) => ({ nombre, tipoEquipo, responsable, integrantes: [responsable, 'AYUDANTE'] }));
const obras = ['EQUIPO I', 'EQUIPO III', 'EQUIPO IV', 'FALLA', null].map((equipoHora, i) => ({ nombre: `OBRA ${i}`, equipoHora, dia: 1 }))
  .concat({ nombre: 'ASUETO NAVIDAD', equipoHora: null, dia: 25 });
const mes = () => ({ success: true, data: { mes: 'DICIEMBRE', semanas: [{ dias: [{ nombre: 'LUNES', numero: 1, proyectos: obras }] }], proyectos: obras } });
const reparto = () => ({ success: true, data: { equipos, total: equipos.length } });
const opc = { mes: 'DICIEMBRE', anio: 2026, leerEquipos: async () => reparto() };
const como = (rol, mas = {}) => ({ usuario: { rol, ...mas } });
const geras = como('encargado', { nombre: 'GERARDO PRUEBA', email: 'geras@muestra.test' });

test('sin sesión (TV y otros sistemas), administración, almacén y compras reciben lo mismo de siempre', async () => {
  for (const req of [{}, como('administrador'), como('almacen'), como('compras')]) {
    assert.deepEqual(await calendarioParaQuienPide(req, mes(), opc), mes());
    assert.deepEqual(await calendarioParaQuienPide(req, reparto(), opc), reparto());
  }
});

test('el encargado solo recibe las citas de su equipo, los asuetos y su propio equipo', async () => {
  const { data } = await calendarioParaQuienPide(geras, mes(), opc);
  assert.deepEqual(data.proyectos.map((p) => p.nombre), ['OBRA 0', 'ASUETO NAVIDAD']);
  assert.deepEqual(data.semanas[0].dias[0].proyectos, data.proyectos);
  assert.equal(data.alcance, 'equipo');
  const r = (await calendarioParaQuienPide(geras, reparto(), opc)).data;
  assert.deepEqual([r.equipos.map((e) => e.tipoEquipo), r.total], [['EQUIPO I'], 1]);
});

test('se reconoce por su correo o por su nombre; si hay duda no se adivina', () => {
  const e = (nombre, email, lista = equipos) => equipoDelEncargado({ nombre, email }, lista)?.tipoEquipo ?? null;
  assert.equal(e('JUAN MANUEL PRUEBA', 'mane@muestra.test'), 'EQUIPO IV');
  assert.equal(e('Miguel Ángel Prueba', 'migue@muestra.test'), 'EQUIPO III');
  assert.equal(e('OTRA PERSONA', 'otra@muestra.test'), null);
  assert.equal(e('MIGUEL PRUEBA', 'x@muestra.test', [...equipos, equipos[1]]), null);
});

test('un mes sin distribución usa la del mes anterior, también de enero a diciembre', async () => {
  const pedidos = [];
  const leerEquipos = async (m, a) => { pedidos.push(`${m} ${a}`); return m === 'DICIEMBRE' ? reparto() : { data: { equipos: [], total: 0 } }; };
  const { data } = await calendarioParaQuienPide(geras, mes(), { mes: 'ENERO', anio: 2027, leerEquipos });
  assert.equal(data.equipo, 'EQUIPO I');
  assert.deepEqual(pedidos, ['ENERO 2027', 'DICIEMBRE 2026']);
});

test('sin equipo reconocido, ventas u otro puesto: nada y con su aviso', async () => {
  for (const req of [como('encargado', { nombre: 'NADIE', email: 'nadie@muestra.test' }), como('ventas'), como('operador')]) {
    const { data } = await calendarioParaQuienPide(req, mes(), opc);
    assert.deepEqual([data.proyectos, data.semanas[0].dias[0].proyectos, data.alcance], [[], [], 'nada']);
    assert.ok(data.aviso);
    assert.deepEqual((await calendarioParaQuienPide(req, reparto(), opc)).data.equipos, []);
  }
});

test('si no se puede leer la distribución, falla en vez de enseñar todo', async () => {
  await assert.rejects(calendarioParaQuienPide(geras, mes(), { ...opc, leerEquipos: async () => { throw new Error('sin red'); } }));
});

test('Diseño ve el calendario sin la distribución', async () => {
  const req = como('diseñador');
  assert.equal((await calendarioParaQuienPide(req, mes(), opc)).data.proyectos.length, obras.length);
  assert.deepEqual((await calendarioParaQuienPide(req, reparto(), opc)).data.equipos, []);
});
