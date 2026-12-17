// La presentación de Almacén usa las mismas marcas de taller. Dirección también necesita
// las obras directas, las listas para instalar, las pausadas y las cerradas.
import {
  Check, CheckCircle2, ChevronRight, Clock, Flag, Hammer, PaintRoller, Pause, Pencil,
  Scissors, ShoppingCart, TriangleAlert, Truck,
} from '../../iconos-3g';
import { fechaCorta, fechaExacta } from '../fundacion/formato';
import { tipoTrabajo } from '../fundacion/vocabulario';
import { textoDias, marcasDeDireccion } from './obras';
import './tarjetasDireccion.css';

const ESTADO = { hecha: 'Terminada', activa: 'En curso', pendiente: 'Pendiente' };
const ETAPAS = {
  diseno: [Pencil, 'Diseño'], compras: [ShoppingCart, 'Compras'],
  manufactura: [Scissors, 'Manufactura'], herreria_armado: [Hammer, 'Soldadura'],
  herreria_pintado: [PaintRoller, 'Pintura'], instalacion: [Truck, 'Lista'], completado: [CheckCircle2, 'Cierre'],
};

function Recorrido({ pasos, proyecto: p }) {
  return (
    <ol className="r2-isa-recorrido" aria-label="Avance por área">
      {marcasDeDireccion(p, pasos).map(({ clave, estado }) => {
        const [Icono, texto] = ETAPAS[clave];
        const titulo = `${texto} · ${ESTADO[estado]}`;
        return (
          <li key={clave} title={titulo} data-area={clave} data-estado={estado}>
            <span role="img" aria-label={titulo}>
              <Icono size={17} aria-hidden="true" />
              {estado === 'hecha' && <Check size={14} aria-hidden="true" />}
            </span>
            <span aria-hidden="true">{texto}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Fecha({ titulo, valor, tono }) {
  return (
    <div>
      <dt>{titulo}</dt>
      <dd className={tono} title={valor ? fechaExacta(valor) : undefined}>{valor ? fechaCorta(valor) : '—'}</dd>
    </div>
  );
}

function avisoPlazo(p, atraso) {
  if (p.etapa_actual === 'completado') return [CheckCircle2, 'Obra cerrada'];
  if (p.pausado) return [Pause, p.pausado_motivo || 'Trabajo en pausa'];
  if (atraso.enRetraso && atraso.dias > 0) {
    const area = { diseno: 'diseño', compras: 'compras', produccion: 'producción' }[p.etapa_actual];
    const tiempo = `${atraso.dias} día${atraso.dias === 1 ? '' : 's'} de atraso`;
    return [TriangleAlert, area ? `${tiempo} en ${area}` : tiempo];
  }
  if (p.diasRestantes == null) return [Clock, 'Sin entrega en taller'];
  const texto = textoDias(p.diasRestantes).texto;
  return [p.diasRestantes < 0 ? TriangleAlert : Clock, texto[0].toUpperCase() + texto.slice(1)];
}

export function ResumenTarjeta({ proyecto: p, pasos, etapa, atraso, porcentaje, urgente, onAbrirCarpeta, control }) {
  const [Icono, aviso] = avisoPlazo(p, atraso);
  const tipo = tipoTrabajo(p.tipo_proyecto);
  // Con cita, Planta sustituye fecha_limite por la entrega de taller y separa la máxima del Índice.
  const maxima = p._fechaIndice || p.fecha_limite_original || (p._fechaCalendario ? null : p.fecha_limite);
  const cita = p._fechaCalendario ? p._fechaInstalacion : null;
  const dia = cita && String(cita).slice(0, 10);
  const limite = maxima && String(maxima).slice(0, 10);
  const tonoCita = dia && limite && dia >= limite ? (dia === limite ? 'r2-tono--aviso' : 'r2-tono--mal') : undefined;
  return (
    <div className="r2-isa-tarjeta">
      <div className="r2-isa-distintivos">
        {tipo && <span>{tipo.texto}</span>}
        {urgente && <span className="r2-isa-urgente"><Flag size={13} aria-hidden="true" />Urgente</span>}
        {p.prioridad && <span title={`Prioridad ${p.prioridad} de 5`}>P{p.prioridad}</span>}
        <strong>{p.pausado ? 'En pausa' : etapa.texto}</strong>
      </div>
      <button type="button" className="r2-isa-nombre" onClick={onAbrirCarpeta}
        aria-label={`Abrir carpeta de ${p.nombre}`} title="Abrir carpeta de producción">
        <span>
          <b>{p.nombre}</b>
          <small>{[p.cliente !== p.nombre && p.cliente, p.obra_id].filter(Boolean).join(' · ')}</small>
        </span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      <div className="r2-isa-plazo">
        <span><Icono size={15} aria-hidden="true" />{aviso}</span>
        {control}
      </div>
      {porcentaje >= 0 && <div className="r2-isa-avance">
        <progress value={porcentaje} max="100" aria-label={`Avance de ${p.nombre}`} />
        <strong>{porcentaje}%</strong>
      </div>}
      <Recorrido pasos={pasos} proyecto={p} />
      <dl className="r2-isa-fechas">
        <Fecha titulo="Fecha máxima" valor={maxima} />
        <Fecha titulo="Entrega en taller" valor={p.fecha_limite} />
        <Fecha titulo="Cita" valor={cita} tono={tonoCita} />
      </dl>
    </div>
  );
}
