// En Dirección se consulta primero el resumen. Las acciones y sus confirmaciones son las de Planta.
import { useId, useState } from 'react';
import { ChevronDown, ChevronUp, FolderOpen } from 'lucide-react';
import { Boton } from '../fundacion/piezas/Boton';
import { TipoTrabajo } from '../fundacion/piezas/Estado';
import { fechaCorta, fechaExacta } from '../fundacion/formato';
import { atrasoDe, calcularPorcentaje, citaDe, etapaDe, fechaMaximaDe, pasosDe, problemaDe, textoDias } from './obras';
import { FechaMaxima, TextoTono } from './PiezasObra';
import './direccion.css';

function Pasos({ pasos }) {
  return (
    <ol className="r2-dir-pasos" aria-label="Avance por etapa">
      {pasos.filter((paso) => paso.estado !== 'noaplica').map((paso) => {
        const hecha = paso.estado === 'hecha';
        const plazo = textoDias(paso.dias);
        const fecha = hecha ? paso.hechoEn : paso.fechaLimite;
        const estado = hecha ? 'Terminada' : paso.activo ? 'En curso' : paso.simple ? 'Directa' : 'Pendiente';
        return (
          <li key={paso.clave} data-estado={paso.estado}>
            <strong>{paso.nombre}</strong>
            <span title={fecha ? fechaExacta(fecha) : undefined}>{estado}{fecha && ` · ${fechaCorta(fecha)}`}</span>
            {paso.activo && <TextoTono tono={plazo.tono}>{plazo.texto}</TextoTono>}
          </li>
        );
      })}
    </ol>
  );
}

export function FilaDireccion({ proyecto: p, onAbrirCarpeta, aviso, pie }) {
  const [abierto, abrir] = useState(false);
  const id = useId();
  const atraso = atrasoDe(p);
  const pasos = pasosDe(p);
  const etapa = etapaDe(p);
  const problema = problemaDe(p, pasos, atraso);
  // El avance es el de la etapa en Planta, no un conteo de botones marcados.
  const porcentaje = calcularPorcentaje(p);
  const repetido = problema.texto === '—' || etapa.texto === `En ${problema.texto.toLowerCase()}`;
  const resumen = repetido ? '' : problema.texto;
  const cita = citaDe(p);
  const urgente = p.prioridad === 1 || (atraso.esUrgente && !p.pausado && p.etapa_actual !== 'completado');
  return (
    <div className="r2-dir-obra">
      <div className="r2-dir-fila">
        <div className="r2-dir-identidad">
          <button type="button" onClick={onAbrirCarpeta} title="Abrir carpeta de producción"
            aria-label={`Abrir carpeta de ${p.nombre}`}>
            <FolderOpen size={17} aria-hidden="true" />
            <span>{p.nombre}</span>
          </button>
          <div className="r2-dir-datos">
            <TipoTrabajo tipo={p.tipo_proyecto} />
            {urgente && <span className="r2-dir-urgente">Urgente</span>}
            {p.obra_id && <span>{p.obra_id}</span>}
            {p.cliente && <span>{p.cliente}</span>}
          </div>
        </div>
        <div className="r2-dir-avance">
          <div><strong>{p.pausado ? 'Pausada' : etapa.texto}</strong>
            {porcentaje >= 0 && <strong className="r2-num" title="Avance por etapa">{porcentaje}%</strong>}</div>
          {porcentaje >= 0 && <progress value={porcentaje} max="100" aria-label={`Avance de ${p.nombre}`} />}
          <TextoTono tono={problema.tono}>{resumen}</TextoTono>
        </div>
        <div className="r2-dir-fechas">
          <div><span>Fecha máxima</span><FechaMaxima info={fechaMaximaDe(p)} /></div>
          {cita && <div><span>Cita</span><strong title={fechaExacta(cita)}>{fechaCorta(cita)}</strong></div>}
        </div>
        <Boton tamano="chico" iconoDerecha={abierto ? ChevronUp : ChevronDown} alHacer={() => abrir(!abierto)}
          aria-expanded={abierto} aria-controls={id}>
          {abierto ? 'Ocultar detalle' : 'Etapas y acciones'}
        </Boton>
      </div>
      {p.pronostico_whatsapp?.texto && <p className="r2-dir-pronostico">
        <TextoTono tono={p.pronostico_whatsapp.respuesta === 'si' ? 'ok' : 'aviso'}>{p.pronostico_whatsapp.texto}</TextoTono>
      </p>}
      {aviso}
      <div id={id} className="r2-dir-detalle" hidden={!abierto}>
        {abierto && <Pasos pasos={pasos} />}
        {pie}
      </div>
    </div>
  );
}
