import { ProduccionProyecto } from '../models/index.js';
import {
  leerCitasDelCorte,
  resolverFechasInstalacion,
  hoyMexico,
} from '../services/fechaInstalacion.service.js';
import { leerCalendarioMes } from '../services/googleSheets.service.js';
import { esFestivoUTC } from '../utils/calendarioLaboral.js';
const tipo = (p) => p.tipo_proyecto?.trim().toUpperCase() || '';
const directa = (p) => ['MTO', 'GTIA'].includes(tipo(p)) && !p.es_extensivo;
function areasDe(p) {
  const herreria = !!(p.herreria_completado || p.herreria_completado_en);
  return {
    ...(p.tiene_manufactura
      ? { manufactura: !!(p.manufactura_completado || p.manufactura_completado_en) }
      : {}),
    ...(p.tiene_herreria
      ? {
          herreria_armado: herreria || !!p.herreria_armado_completado,
          herreria_pintado: herreria || !!p.herreria_pintado_completado,
        }
      : {}),
  };
}

// 19-dic-2026 · Etapas que Dirección puede completar desde su panel: la que está en curso y las áreas del taller sin
// terminar. Producción solo se cierra entera si la obra no lleva áreas; si las lleva, avanza sola al terminar la última.
export function completables(p) {
  const etapa = p.etapa_actual;
  if (p.pausado || p.activo === false || directa(p) || !['diseno', 'compras', 'produccion'].includes(etapa)) return [];
  const areas = areasDe(p);
  const taller = Object.keys(areas).filter((k) => !areas[k]);
  if (etapa !== 'produccion') return [etapa, ...taller];
  return Object.keys(areas).length ? taller : ['produccion'];
}

// Como en la tarjeta original, se reserva el hábil anterior a la cita para entregar.
// Se conserva aparte la fecha máxima pactada en el Índice.
function antes(fecha, n) {
  const d = new Date(fecha + 'T12:00:00Z');
  if (!Number.isFinite(d.getTime())) return null;
  while (n > 0) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (d.getUTCDay() && !esFestivoUTC(d)) n--;
  }
  return d.toISOString().slice(0, 10);
}
const restantes = (fecha_limite) => ProduccionProyecto.prototype.getDiasRestantes.call({ fecha_limite });
const plazos = { A: 25, B: 13, C: 6 };
export function tarjetaObra(p, agenda, incompleta = false) {
  const cita =
    agenda?.fuente === 'calendario' && antes(agenda.fecha, 0) === agenda.fecha ? agenda.fecha : null;
  const limite = p.fecha_limite || null;
  const entrega = cita ? antes(cita, 1) : agenda?.fuente === 'cimentacion' ? null : limite;
  const plazo = p.getEstadoRetraso();
  const lista = p.etapa_actual === 'instalacion' || directa(p);
  let atraso = !lista && plazo.enRetraso ? plazo.diasRetraso : 0;
  // El tablero descuenta el tiempo de las etapas siguientes cuando manda la cita.
  if (atraso && cita && plazo.tiempoPermitido && Object.hasOwn(plazos, tipo(p))) {
    atraso = Math.max(0, -restantes(antes(entrega, plazos[tipo(p)] - plazo.tiempoPermitido)));
  }
  const areas = areasDe(p);
  return {
    id: p.id,
    nombre: p.nombre,
    cliente: p.cliente || '',
    tipo: tipo(p),
    prioridad: p.prioridad,
    etapa: p.etapa_actual,
    directa: directa(p),
    pausa: !!p.pausado,
    motivo: p.pausado ? p.pausado_motivo : undefined,
    limite,
    cita,
    entrega,
    dias: restantes(entrega),
    atraso,
    calendarioParcial: incompleta,
    porcentaje: p.getPorcentajeAvance(),
    diseno: !!p.diseno_completado_en,
    compras: !!p.compras_completado_en,
    areas,
    completables: completables(p),
  };
}

export async function leerTablero(leer = leerCalendarioMes) {
  const { proyectos } = await ProduccionProyecto.obtenerResumenDashboard();
  let fechas = new Map();
  let incompleta = false;
  const hoy = hoyMexico();
  if (proyectos.length) {
    let timer;
    try {
      const corte = await Promise.race([
        leerCitasDelCorte(hoy, (mes, anio) => leer(mes, anio)),
        new Promise((_, fail) => {
          timer = setTimeout(() => fail(new Error('Agenda sin respuesta')), 5500);
        }),
      ]);
      fechas = resolverFechasInstalacion(proyectos, corte.citas, hoy);
      incompleta = corte.falloHistorico;
    } catch {
      // Una caída de Agenda no debe impedir consultar el trabajo del taller.
      incompleta = true;
    } finally {
      clearTimeout(timer);
    }
  }
  return proyectos.map((p) => tarjetaObra(p, fechas.get(p.id), incompleta));
}
