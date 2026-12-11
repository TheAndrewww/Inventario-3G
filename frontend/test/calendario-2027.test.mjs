// 10-dic-2026 · Calendario y TV cargan la tabla de la misma pestaña que resuelve el servidor.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cargarMesCalendario } from '../src/utils/cargarMesCalendario.js';
import { opcionesReemplazo } from '../src/rediseno2/produccion/reglasSubida.js';

const meses = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const registro = (mesOperativo) => {
    const consultas = [];
    return {
        consultas,
        leerMes: async (mes, params) => {
            consultas.push(['mes', mes, params]);
            return { data: { mes }, ...(params?.hoy && mesOperativo ? { mesOperativo } : {}) };
        },
        leerEquipos: async (mes, params) => {
            consultas.push(['equipos', mes, params]);
            return { data: { equipos: mes === 'ENERO' ? [] : [{ nombre: 'Equipo de prueba' }] } };
        }
    };
};

test('sin bandera, enero carga el mes civil y conserva el respaldo de equipos del mes anterior', async () => {
    const servicio = registro();
    const datos = await cargarMesCalendario({ ...servicio, meses, mes: 'ENERO', automatico: true });
    assert.equal(datos.operativo, undefined);
    assert.deepEqual(servicio.consultas, [
        ['mes', 'ENERO', { hoy: '1' }], ['mes', 'FEBRERO', undefined], ['mes', 'DICIEMBRE', undefined],
        ['equipos', 'ENERO', undefined], ['equipos', 'DICIEMBRE', undefined]
    ]);
    assert.equal(datos.distribucion.equipos.length, 1);
});

test('el 2 de enero, hoy muestra equipos de diciembre de 2026 y la navegación explícita conserva enero', async () => {
    const servicio = registro({ mes: 'DICIEMBRE', anio: 2026, hoy: '2027-01-02' });
    await cargarMesCalendario({ ...servicio, meses, mes: 'ENERO', automatico: true });
    assert.deepEqual(servicio.consultas, [
        ['mes', 'ENERO', { hoy: '1' }], ['mes', 'ENERO', { anio: 2027 }], ['mes', 'NOVIEMBRE', { anio: 2026 }],
        ['equipos', 'DICIEMBRE', { anio: 2026, hoy: '1' }]
    ]);
    servicio.consultas.length = 0;
    await cargarMesCalendario({ ...servicio, meses, mes: 'ENERO', automatico: false });
    assert.deepEqual(servicio.consultas[0], ['mes', 'ENERO', undefined]);
    assert.deepEqual(servicio.consultas[3], ['equipos', 'ENERO', undefined]);
});

test('el reemplazo histórico se ofrece cuando el backend lo permite', () => {
    const plano = { id: 'plano-ficticio', nombre: 'HERRERÍA - Prueba.pdf', almacen: 'drive', tipo: 'pdf', categoria: 'herreria' };
    assert.deepEqual(opcionesReemplazo([plano], 'herreria'), []);
    assert.deepEqual(opcionesReemplazo([{ ...plano, reemplazable: true }], 'herreria'), [{ valor: plano.id, texto: plano.nombre }]);
    assert.deepEqual(opcionesReemplazo([{ ...plano, reemplazable: true, subcarpeta: 'ANTERIORES' }], 'herreria'), []);
});

// 11-dic-2026 · El calendario empieza sus cuatro lecturas aunque la respuesta de hoy tarde.
test('con la bandera apagada las lecturas vuelven a salir juntas', async () => {
    const servicio = registro();
    let responderHoy;
    const hoy = new Promise(resolve => { responderHoy = resolve; });
    const datos = cargarMesCalendario({
        ...servicio, meses, mes: 'ENERO', automatico: true,
        leerMes: (mes, opciones) => opciones?.hoy ? hoy : servicio.leerMes(mes, opciones)
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(servicio.consultas, [
        ['mes', 'FEBRERO', undefined], ['mes', 'DICIEMBRE', undefined], ['equipos', 'ENERO', undefined]
    ]);
    responderHoy({ data: { mes: 'ENERO' } });
    assert.equal((await datos).distribucion.equipos.length, 1);
});

// 11-dic-2026 · Las lecturas que llegaron para el mes civil se sustituyen cuando hoy cae en el mes anterior.
test('una respuesta tardía de diciembre corrige las lecturas preliminares de enero', async () => {
    const servicio = registro();
    let responderHoy;
    const hoy = new Promise(resolve => { responderHoy = resolve; });
    const datos = cargarMesCalendario({
        ...servicio, meses, mes: 'ENERO', automatico: true,
        leerMes: (mes, opciones) => {
            if (opciones?.hoy) return hoy;
            if (mes === 'FEBRERO') return Promise.reject(new Error('Falla del mes preliminar'));
            return servicio.leerMes(mes, opciones);
        }
    });
    await new Promise(resolve => setImmediate(resolve));
    responderHoy({ data: { mes: 'DICIEMBRE' }, mesOperativo: { mes: 'DICIEMBRE', anio: 2026 } });
    const resultado = await datos;
    assert.equal(resultado.calendarioSiguiente.data.mes, 'ENERO');
    assert.equal(resultado.calendarioAnterior.data.mes, 'NOVIEMBRE');
    assert.deepEqual(servicio.consultas.slice(-3), [
        ['mes', 'ENERO', { anio: 2027 }], ['mes', 'NOVIEMBRE', { anio: 2026 }],
        ['equipos', 'DICIEMBRE', { anio: 2026, hoy: '1' }]
    ]);
});

// 11-dic-2026 · El cargador avisa a la pantalla antes de que una respuesta incompleta sustituya el calendario.
test('el aviso histórico conserva la última vista por el camino de error', async () => {
    const servicio = registro();
    await assert.rejects(cargarMesCalendario({
        ...servicio, meses, mes: 'DICIEMBRE', automatico: true,
        leerMes: async (mes, opciones) => opciones?.hoy
            ? { avisoHistorico: 'No se pudo leer diciembre de prueba', data: { semanas: [] } }
            : servicio.leerMes(mes, opciones)
    }), /No se pudo leer diciembre de prueba/);
});
