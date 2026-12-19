// 18-dic-2026 · Las reglas de vista del dueño: de la semana de hoy en adelante, por tipo de trabajo y por hora.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { armarDias, diasDeRango, inicioSemana, minutosDelDia, nombresDeMeses, sumarDias, SEMANAS_A_LA_VISTA, CABEN_POR_DIA } from '../src/rediseno2/gestion/calendario.js';
import { tipoDeTrabajo } from '../src/rediseno2/gestion/tallerCalendario.js';

test('4 semanas desde el domingo de hoy, con los dos meses que tocan', () => {
  const inicio = inicioSemana(new Date(2026, 11, 18));
  assert.equal(SEMANAS_A_LA_VISTA, 4);
  assert.equal(CABEN_POR_DIA, 2);
  assert.equal(inicio.getDate(), 13);
  assert.equal(nombresDeMeses(inicio, sumarDias(inicio, 27)), 'Diciembre 2026 · Enero 2027');
  assert.equal(nombresDeMeses(inicio, sumarDias(inicio, 6)), 'Diciembre 2026');
});

test('enero visto desde diciembre cae en el año que sigue', () => {
  const enero = { semanas: [{ dias: [28, 29, 30, 31, 1, 2, 3].map((numero) => ({ numero, proyectos: [{ nombre: `DIA ${numero}` }] })) }] };
  const mapa = armarDias({ actual: enero, mesActual: 'ENERO', anio: 2027 });
  const dias = diasDeRango(mapa, new Date(2026, 11, 28), 7);
  assert.ok(dias.every((d) => !d.sinDatos));
  assert.equal(dias[4].proyectos[0].nombre, 'DIA 1');
});

test('de la más temprana a la más tarde: de 1 a 6 es de la tarde y sin hora va al final', () => {
  assert.deepEqual(['', '4:00', '8:00', '16:30', '12:00'].sort((a, b) => minutosDelDia(a) - minutosDelDia(b)), ['8:00', '12:00', '4:00', '16:30', '']);
});

test('el color sale del tipo de trabajo', () => {
  const tipo = (tipoProyecto, equipoHora = 'EQUIPO I', mas = {}) => tipoDeTrabajo({ tipoProyecto, equipoHora, ...mas });
  assert.deepEqual([tipo('NORMAL'), tipo('MANTENIMIENTO'), tipo('GARANTÍA'), tipo('NORMAL', 'FALLA'), tipo('NORMAL', 'PINTURA', { virtual: true })],
    ['instalacion', 'mantenimiento', 'garantia', 'garantia', 'taller']);
});
