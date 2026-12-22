// Rediseño 2 · Producción › ventana de la obra (la carpeta que abre el tablero) › «Subir producción».
// Solo con TALLER_SUBIR_PRODUCCION encendida y para administración y diseño; apagada (o para almacén) no pinta nada y la
// ventana queda como hoy. Isa elige el área, suelta uno o varios PDF y, si es un ajuste, marca a cuál reemplaza. El
// servidor los guarda en la carpeta de PRODUCCIÓN de la obra, mueve el anterior a ANTERIORES (nunca lo borra), revisa la
// obra y avisa al grupo de Producción en ese momento. La lógica sin pantalla está en reglasSubida.js.
import { useId, useMemo, useRef, useState } from 'react';
import { FileText, Upload, X } from '../../iconos-3g';
// Piezas sueltas (no el índice de la fundación, que trae el armazón entero): así la prueba la pinta sin navegador
import { SeccionCajon } from '../fundacion/piezas/Cajon';
import { Segmentado } from '../fundacion/piezas/Pestanas';
import { Casilla } from '../fundacion/piezas/Campos';
import { Boton, BotonIcono } from '../fundacion/piezas/Boton';
import { Nota, Pila } from '../fundacion/piezas/Ayudas';
import { Estado } from '../fundacion/piezas/Estado';
import { clases, plural } from '../fundacion/formato';
import { subirProduccion } from '../../services/subirProduccion.service';
import {
  AREAS_SUBIDA, revisarArchivos, puedeSubir, opcionesReemplazo, resumenSubida, areaSugerida,
} from './reglasSubida';
// 22-dic-2026 · Lo que soltó el dueño en la Orden de diseño del panel de Dirección llega ya puesto (una sola vez).
import { marco } from '../../marco/enMarco.js';
import './produccion.css';

// TAL-07 (11-dic-2026) · Las dos entradas a la subida pueden ofrecer fotos y el acceso a dibujo.
export function SubirProduccion({
  proyectoId, archivosCarpeta = [], sinCarpeta = false, sinProduccion = false, maxMB = 25, maxArchivos = 10, resultado = null,
  imagenes = false, dibujoApp, alSubir,
}) {
  const idArea = useId();
  const entrada = useRef(null);
  const [traidos] = useState(() => marco.tomarArchivos?.() || []);
  const [area, setArea] = useState(() => areaSugerida(traidos));
  const [archivos, setArchivos] = useState(traidos);
  const [reemplaza, setReemplaza] = useState(() => new Set());
  const [subiendo, setSubiendo] = useState(false);
  const [progreso, setProgreso] = useState(0);
  const [error, setError] = useState(null);
  const [encima, setEncima] = useState(false);

  // TAL-07 (11-dic-2026) · La revisión y los textos siguen el tipo de archivo que permite el servidor.
  const tipoArchivo = imagenes ? 'archivos' : 'PDF';
  const aceptar = imagenes ? 'application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png' : 'application/pdf,.pdf';
  const revisados = useMemo(() => revisarArchivos(area, archivos, { maxMB, imagenes }), [area, archivos, maxMB, imagenes]);
  const opciones = useMemo(() => opcionesReemplazo(archivosCarpeta, area), [archivosCarpeta, area]);
  const { listo, motivo } = puedeSubir({ area, revisados, maxArchivos, subiendo, sinCarpeta, imagenes });

  const elegirArea = (valor) => { setArea(valor); setReemplaza(new Set()); setError(null); };
  const sumar = (lista) => {
    const nuevos = [...(lista || [])];
    if (!nuevos.length) return;
    setError(null);
    // El mismo archivo (nombre y tamaño) no se suma dos veces
    setArchivos((antes) => [...antes, ...nuevos.filter((n) => !antes.some((a) => a.name === n.name && a.size === n.size))]);
  };
  const quitar = (i) => setArchivos((antes) => antes.filter((_, j) => j !== i));
  const marcar = (id, si) => setReemplaza((antes) => {
    const otro = new Set(antes);
    if (si) otro.add(id); else otro.delete(id);
    return otro;
  });

  const subir = async () => {
    if (!listo) return;
    setSubiendo(true);
    setProgreso(0);
    setError(null);
    try {
      const data = await subirProduccion(proyectoId, { area, archivos, reemplaza: [...reemplaza] }, setProgreso);
      setArchivos([]);
      setReemplaza(new Set());
      if (entrada.current) entrada.current.value = '';
      alSubir?.(data);
    } catch (e) {
      setError(e?.response?.data?.message || (e?.code === 'ECONNABORTED'
        ? 'Tardó demasiado en subir. Revisa la señal y vuelve a intentar.'
        : 'No se pudo subir. Revisa la señal y vuelve a intentar.'));
    } finally {
      setSubiendo(false);
    }
  };

  const resumen = resultado ? resumenSubida(resultado) : null;

  return (
    <SeccionCajon titulo="Subir producción" className="r2-prod-subir">
      <Pila separacion={12}>
        {resumen && (
          <div className="r2-prod-subir-resultado" role="status">
            <Estado tono={resumen.tono} texto={resumen.titulo} />
            {resumen.detalles.length > 0 && (
              <ul className="r2-prod-subir-detalles">
                {resumen.detalles.map((d) => <li key={d}>{d}</li>)}
              </ul>
            )}
          </div>
        )}

        {/* TAL-07 (11-dic-2026) · El enlace directo permite abrir también esquemas de app de la tableta. */}
        {imagenes && dibujoApp && (
          <div>
            <a className="r2-boton r2-boton--contorno r2-boton--normal" href={dibujoApp} target="_blank" rel="noopener noreferrer">
              <span className="r2-boton-texto">Dibujar a mano</span>
            </a>
          </div>
        )}

        {sinCarpeta && sinProduccion ? (
          <Nota>Esta obra no pasa por producción (mantenimiento o garantía sin extensivo, o MTO PREMIUM): el taller no le busca carpeta en Drive, así que aquí no se le sube producción.</Nota>
        ) : sinCarpeta ? (
          <Nota>Esta obra todavía no tiene carpeta de PRODUCCIÓN en Drive. Cuando exista, aquí podrás subir sus PDF.</Nota>
        ) : (
          <>
            <div className="r2-campo">
              <span className="r2-campo-etiqueta" id={idArea}>Área</span>
              <Segmentado etiqueta="Área de la producción" opciones={AREAS_SUBIDA} valor={area} alCambiar={elegirArea}
                deshabilitado={subiendo} />
            </div>

            {/* TAL-07 (11-dic-2026) · El selector ofrece los formatos que se pueden soltar o elegir. */}
            <label
              className={clases('r2-prod-subir-zona', encima && 'r2-prod-subir-zona--encima', subiendo && 'r2-prod-subir-zona--apagada')}
              onDragOver={(e) => { e.preventDefault(); if (!subiendo) setEncima(true); }}
              onDragLeave={() => setEncima(false)}
              onDrop={(e) => { e.preventDefault(); setEncima(false); if (!subiendo) sumar(e.dataTransfer?.files); }}
            >
              <input ref={entrada} type="file" accept={aceptar} multiple className="r2-prod-subir-input"
                disabled={subiendo} onChange={(e) => { sumar(e.target.files); e.target.value = ''; }} />
              <Upload size={24} aria-hidden="true" />
              <span className="r2-prod-subir-zona-texto">{imagenes
                ? 'PDF o foto del dibujo (JPG o PNG). Suelta el archivo aquí o toca para elegirlo'
                : 'Suelta aquí los PDF o toca para elegirlos'}</span>
              <span className="r2-prod-subir-zona-ayuda">{`Hasta ${maxArchivos} ${tipoArchivo} de ${maxMB} MB cada uno`}</span>
            </label>

            {revisados.length > 0 && (
              <ul className="r2-prod-subir-lista" aria-label={`${tipoArchivo} por subir`}>
                {revisados.map((r, i) => (
                  <li key={`${r.nombre}-${r.archivo?.size}-${i}`} className={clases('r2-prod-subir-fila', r.problema && 'r2-prod-subir-fila--mal')}>
                    <FileText size={18} aria-hidden="true" />
                    <span className="r2-prod-subir-fila-textos">
                      <span className="r2-prod-subir-fila-nombre">{r.nombre}</span>
                      <span className="r2-prod-subir-fila-ayuda">
                        {r.problema || (r.nombreEnCarpeta ? `Se guarda como «${r.nombreEnCarpeta}»` : 'Elige el área')}
                      </span>
                    </span>
                    <BotonIcono icono={X} tamano="chico" etiqueta={`Quitar ${r.nombre}`} alHacer={() => quitar(i)} deshabilitado={subiendo} />
                  </li>
                ))}
              </ul>
            )}

            {area && opciones.length > 0 && (
              <fieldset className="r2-prod-subir-reemplaza" disabled={subiendo}>
                <legend className="r2-campo-etiqueta">Reemplaza a… (opcional)</legend>
                <Nota>Si es un ajuste, marca el que ya no vale: pasa a la subcarpeta ANTERIORES de la obra, no se borra y el taller deja de contarlo.</Nota>
                {opciones.map((o) => (
                  <Casilla key={o.valor} marcada={reemplaza.has(o.valor)} alCambiar={(si) => marcar(o.valor, si)} texto={o.texto}
                    deshabilitado={subiendo} />
                ))}
              </fieldset>
            )}

            {error && <Nota tono="mal">{error}</Nota>}

            <div>
              <Boton nivel="principal" icono={Upload} cargando={subiendo} deshabilitado={!listo} motivo={motivo} alHacer={subir}>
                {subiendo
                  ? `Subiendo… ${progreso} %`
                  : `Subir ${revisados.length ? plural(revisados.length, imagenes ? 'archivo' : 'PDF', tipoArchivo) : 'producción'}`}
              </Boton>
            </div>
          </>
        )}
      </Pila>
    </SeccionCajon>
  );
}

export default SubirProduccion;
