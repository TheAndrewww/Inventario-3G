import { mesOperativoDe } from '../utils/aniosTaller.js';
import { Rechazo } from './rechazo.js';

// Planta agrupa por semanas operativas. El panel muestra todos los días del mes civil.
// Una fecha pertenece a una sola lectura. Se conservan dos citas iguales del mismo día.
export async function mesCivil(mes, anio, leer) {
  const fecha = (dia) => new Date(Date.UTC(anio, mes - 1, dia)).toISOString().slice(0, 10);
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const fechas = Array.from({ length: ultimo }, (_, i) => fecha(i + 1));
  const faltantes = new Set(fechas);
  const citas = [];
  function agregar(datos, desplazamiento) {
    if (!datos || datos.sinLibro || !Array.isArray(datos.proyectos)) return;
    const cubiertas = new Set();
    for (const semana of datos.semanas || []) {
      for (const dia of semana.dias || []) {
        const numero = Number(dia.numero);
        if (!numero || numero > ultimo) continue;
        // La agenda de Operación conserva el número del día, la hoja además da monthOffset.
        if (Number.isInteger(dia.monthOffset)) {
          if (dia.monthOffset + desplazamiento !== 0) continue;
        } else {
          const op = mesOperativoDe(fecha(numero));
          if (!op || (op.anio - anio) * 12 + op.mes - mes !== desplazamiento) continue;
        }
        cubiertas.add(fecha(numero));
      }
    }
    for (const p of datos.proyectos) {
      if (!faltantes.has(p.fecha)) continue;
      cubiertas.add(p.fecha);
      citas.push({
        fecha: p.fecha,
        nombre: p.nombre,
        hora: p.hora,
        equipo: p.equipoHora,
        tipo: /^ASUETO/i.test(p.nombre) ? 'Asueto' : p.tipoCita || p.tipoProyecto,
        nota: p.nota,
      });
    }
    for (const f of cubiertas) faltantes.delete(f);
  }
  const principal = await leer(mes, anio);
  if (!principal || principal.sinLibro || !Array.isArray(principal.proyectos))
    throw new Rechazo('El calendario de este mes no está disponible.', 409);
  agregar(principal, 0);
  const vecinos = [];
  if (faltantes.has(fecha(1))) vecinos.push(-1);
  if (faltantes.has(fecha(ultimo))) vecinos.push(1);
  await Promise.all(
    vecinos.map(async (delta) => {
      const d = new Date(Date.UTC(anio, mes - 1 + delta, 1));
      const vecino = await leer(d.getUTCMonth() + 1, d.getUTCFullYear()).catch(() => null);
      agregar(vecino, delta);
    }),
  );
  return { citas, sinDatos: [...faltantes] };
}
