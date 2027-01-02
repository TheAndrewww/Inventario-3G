// En Dirección se consulta primero el resumen. Las acciones y sus confirmaciones son las de Planta.
import { useState } from 'react';
import { Check, ChevronRight, FolderOpen } from '../../iconos-3g';
import { Boton } from '../fundacion/piezas/Boton';
import { Cajon, CajonCabecera, CajonCuerpo } from '../fundacion/piezas/Cajon';
import { tipoTrabajo } from '../fundacion/vocabulario';
import { fechaCorta, fechaExacta } from '../fundacion/formato';
import { atrasoDe, calcularPorcentaje, citaDe, etapaDe, fechaMaximaDe, pasosDe, problemaDe, sePuedeMover, textoDias } from './obras';
import { TextoTono } from './PiezasObra';
import { BotonEtapa } from './EtapaDireccion';
import './direccion.css';
import { ResumenTarjeta } from './TarjetaDireccion';

// El cajón de la tarjeta: cada etapa con su estado y su fecha, para consultar.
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

// 2-ene-2027 (el dueño: «se ve muy desordenado») · La Lista es una tabla: un renglón por obra, el nombre de cada etapa una
// sola vez arriba y todas las marcas del mismo tamaño. En pantallas angostas el encabezado se quita y cada marca dice su nombre.
const COLUMNAS = [['diseno', 'Diseño'], ['compras', 'Compras'], ['manufactura', 'Manufactura'], ['herreria', 'Herrería'], ['instalacion', 'Lista']];
const sinAno = (fecha) => fechaCorta(fecha).replace(/ \d{4}$/, '');
const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);

export function EncabezadoDireccion() {
  return (
    <div className="r2-dir-fila r2-dir-encabezado" aria-hidden="true">
      <span>Obra</span>
      <div className="r2-dir-etapas">{COLUMNAS.map(([clave, nombre]) => <span key={clave}>{nombre}</span>)}</div>
      <span>Fecha máxima</span>
      <div className="r2-dir-acciones"><span>Regresar</span><span>Pausar</span></div>
    </div>
  );
}

function marcaDe(paso) {
  if (paso.estado === 'noaplica') return '—';
  if (paso.estado === 'hecha') return paso.hechoEn ? sinAno(paso.hechoEn) : 'Terminada';
  return paso.activo ? mayuscula(textoDias(paso.dias).texto || 'En curso') : 'Pendiente';
}

function Etapas({ pasos, proyecto: p, alMover, permitidas }) {
  if (pasos.some((paso) => paso.simple)) {
    return <div className="r2-dir-etapas"><span className="r2-dir-directa">{p.etapa_actual === 'completado' ? 'Obra cerrada' : 'Va directo a instalación'}</span></div>;
  }
  return (
    <ol className="r2-dir-etapas" aria-label="Avance por etapa">
      {COLUMNAS.map(([clave, nombre]) => {
        const paso = pasos.find((x) => x.clave === clave);
        const hecha = paso.estado === 'hecha';
        const fecha = hecha ? paso.hechoEn : paso.fechaLimite;
        const detalle = paso.estado === 'noaplica' ? `${paso.nombre}: no lleva`
          : `${paso.nombre}: ${hecha ? 'terminada' : paso.activo ? 'en curso' : 'pendiente'}${fecha ? ` · ${fechaExacta(fecha)}` : ''}`;
        const dentro = (
          <>
            <small>{nombre}</small>
            <span className="r2-dir-marca">{hecha && <Check size={14} aria-hidden="true" />}{marcaDe(paso)}</span>
          </>
        );
        return (
          <li key={clave} data-estado={paso.estado}>
            {alMover && sePuedeMover(p, paso, permitidas)
              ? <BotonEtapa proyecto={p} paso={paso} alMover={alMover} nombre={nombre} detalle={detalle}>{dentro}</BotonEtapa>
              : <span className="r2-dir-etapa" title={detalle}>{dentro}</span>}
          </li>
        );
      })}
    </ol>
  );
}

// Con cita, la segunda línea es la cita; si se pasa de la fecha máxima va en rojo y el motivo sale al pasar el cursor.
function Fechas({ proyecto: p }) {
  const info = fechaMaximaDe(p);
  const cita = citaDe(p);
  if (!info) return <div className="r2-dir-fechas"><small>Sin fecha</small></div>;
  return (
    <div className="r2-dir-fechas" title={[`Fecha máxima: ${fechaExacta(info.fecha)}`, info.texto, cita && `Cita: ${fechaExacta(cita)}`].filter(Boolean).join(' · ')}>
      <strong className="r2-num">{sinAno(info.fecha)}</strong>
      <TextoTono tono={info.tono}>{cita ? `Cita ${sinAno(cita)}` : info.texto}</TextoTono>
    </div>
  );
}

export function TarjetaDireccion(props) {
  return <FilaDireccion {...props} tarjeta />;
}

export function FilaDireccion({ proyecto: p, onAbrirCarpeta, aviso, pie, acciones, alMoverEtapa, etapasPermitidas = null, tarjeta = false }) {
  const [abierto, abrir] = useState(false);
  const atraso = atrasoDe(p);
  const pasos = pasosDe(p);
  const etapa = etapaDe(p);
  const problema = problemaDe(p, pasos, atraso);
  // La cifra del servidor incluye las áreas terminadas, igual que el tablero de Almacén.
  const porcentaje = Number.isFinite(p.porcentaje) ? p.porcentaje : calcularPorcentaje(p);
  const urgente = p.prioridad === 1 || (atraso.esUrgente && !p.pausado && p.etapa_actual !== 'completado');
  const control = tarjeta && (
    <Boton tamano="chico" iconoDerecha={ChevronRight} alHacer={() => abrir(!abierto)} aria-expanded={abierto} aria-haspopup="dialog">
      Etapas y acciones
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
            <button type="button" onClick={onAbrirCarpeta} title={`${p.nombre} · Abrir carpeta de producción`}
              aria-label={`Abrir carpeta de ${p.nombre}`}>{p.nombre}</button>
            <div className="r2-dir-datos">
              {urgente && <span className="r2-dir-urgente">Urgente</span>}
              <span>{p.pausado ? problema.texto
                : [tipoTrabajo(p.tipo_proyecto)?.texto, p.obra_id, p.cliente !== p.nombre && p.cliente, porcentaje >= 0 && `${porcentaje}%`].filter(Boolean).join(' · ')}</span>
            </div>
          </div>
          <Etapas pasos={pasos} proyecto={p} alMover={alMoverEtapa} permitidas={etapasPermitidas} />
          <Fechas proyecto={p} />
          <div className="r2-dir-acciones">{acciones}</div>
        </div>
      )}
      {p.pronostico_whatsapp?.texto && <p className="r2-dir-pronostico">
        <TextoTono tono={p.pronostico_whatsapp.respuesta === 'si' ? 'ok' : 'aviso'}>{p.pronostico_whatsapp.texto}</TextoTono>
      </p>}
      {aviso}
      {tarjeta && (
        <Cajon abierto={abierto} alCerrar={() => abrir(false)} ancho="ancho" etiqueta={`Etapas de ${p.nombre}`}>
          <CajonCabecera titulo={p.nombre} alCerrar={() => abrir(false)}
            dato={[p.obra_id, p.cliente, p.pausado ? 'Pausada' : etapa.texto, porcentaje >= 0 && `${porcentaje}%`].filter(Boolean).join(' · ')} />
          <CajonCuerpo className="r2-dir-detalle">
            <Pasos pasos={pasos} />
            {pie}
            <Boton icono={FolderOpen} alHacer={() => { abrir(false); onAbrirCarpeta(); }}>Abrir carpeta de producción</Boton>
          </CajonCuerpo>
        </Cajon>
      )}
    </div>
  );
}
