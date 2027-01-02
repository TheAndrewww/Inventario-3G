// En Dirección se consulta primero el resumen. Las acciones y sus confirmaciones son las de Planta.
import { useId, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, FolderOpen } from '../../iconos-3g';
import { Boton } from '../fundacion/piezas/Boton';
import { Cajon, CajonCabecera, CajonCuerpo } from '../fundacion/piezas/Cajon';
import { TipoTrabajo } from '../fundacion/piezas/Estado';
import { fechaCorta, fechaExacta } from '../fundacion/formato';
import { atrasoDe, calcularPorcentaje, citaDe, etapaDe, fechaMaximaDe, pasosDe, problemaDe, textoDias } from './obras';
import { FechaMaxima, TextoTono } from './PiezasObra';
import './direccion.css';
import { ResumenTarjeta } from './TarjetaDireccion';

function Pasos({ pasos }) {
  return (
    <ol className="r2-dir-pasos" aria-label="Avance por etapa">
      {pasos.filter((paso) => paso.estado !== 'noaplica').map((paso) => {
        const hecha = paso.estado === 'hecha';
        const plazo = textoDias(paso.dias);
        const fecha = hecha ? paso.hechoEn : paso.fechaLimite;
        const estado = hecha ? 'Terminada' : paso.activo ? 'En curso' : paso.simple ? 'Directa' : 'Pendiente';
        return (
          <li key={paso.clave} data-etapa={paso.clave} data-estado={paso.estado}>
            <strong>{paso.nombre}</strong>
            <span title={fecha ? fechaExacta(fecha) : undefined}>{estado}{fecha && ` · ${fechaCorta(fecha)}`}</span>
            {paso.activo && <TextoTono tono={plazo.tono}>{plazo.texto}</TextoTono>}
          </li>
        );
      })}
    </ol>
  );
}

export function TarjetaDireccion(props) {
  return <FilaDireccion {...props} tarjeta />;
}

export function FilaDireccion({ proyecto: p, onAbrirCarpeta, aviso, pie, tarjeta = false }) {
  const [abierto, abrir] = useState(false);
  const id = useId();
  const atraso = atrasoDe(p);
  const pasos = pasosDe(p);
  const etapa = etapaDe(p);
  const problema = problemaDe(p, pasos, atraso);
  // La cifra del servidor incluye las áreas terminadas, igual que el tablero de Almacén.
  const porcentaje = Number.isFinite(p.porcentaje) ? p.porcentaje : calcularPorcentaje(p);
  const repetido = problema.texto === '—' || etapa.texto === `En ${problema.texto.toLowerCase()}`;
  const resumen = repetido ? '' : problema.texto;
  const cita = citaDe(p);
  const urgente = p.prioridad === 1 || (atraso.esUrgente && !p.pausado && p.etapa_actual !== 'completado');
  const control = (
    <Boton tamano="chico" iconoDerecha={tarjeta ? ChevronRight : abierto ? ChevronUp : ChevronDown}
      alHacer={() => abrir(!abierto)} aria-expanded={abierto} aria-controls={tarjeta ? undefined : id}
      aria-haspopup={tarjeta ? 'dialog' : undefined}>
      {tarjeta ? 'Etapas y acciones' : abierto ? 'Ocultar acciones' : 'Acciones'}
    </Boton>
  );
  return (
    <div className="r2-dir-obra">
      {tarjeta ? (
        <ResumenTarjeta proyecto={p} pasos={pasos} etapa={etapa} porcentaje={porcentaje} urgente={urgente}
          atraso={atraso} onAbrirCarpeta={onAbrirCarpeta} control={control} />
      ) : (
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
          {control}
        </div>
      )}
      {p.pronostico_whatsapp?.texto && <p className="r2-dir-pronostico">
        <TextoTono tono={p.pronostico_whatsapp.respuesta === 'si' ? 'ok' : 'aviso'}>{p.pronostico_whatsapp.texto}</TextoTono>
      </p>}
      {aviso}
      {tarjeta ? (
        <Cajon abierto={abierto} alCerrar={() => abrir(false)} ancho="ancho" etiqueta={`Etapas de ${p.nombre}`}>
          <CajonCabecera titulo={p.nombre} alCerrar={() => abrir(false)}
            dato={[p.obra_id, p.cliente, p.pausado ? 'Pausada' : etapa.texto, porcentaje >= 0 && `${porcentaje}%`].filter(Boolean).join(' · ')} />
          <CajonCuerpo className="r2-dir-detalle">
            <Pasos pasos={pasos} />
            {pie}
            <Boton icono={FolderOpen} alHacer={() => { abrir(false); onAbrirCarpeta(); }}>Abrir carpeta de producción</Boton>
          </CajonCuerpo>
        </Cajon>
      ) : (
        // 2-ene-2027 (el dueño) · Las etapas van siempre a la vista. Las acciones siguen en su botón: un toque ahí completa al instante.
        <>
          <Pasos pasos={pasos} />
          <div id={id} className="r2-dir-detalle" hidden={!abierto}>{pie}</div>
        </>
      )}
    </div>
  );
}
