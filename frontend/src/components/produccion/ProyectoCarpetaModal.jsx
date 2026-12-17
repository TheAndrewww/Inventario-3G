import React, { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Calendar, User, FileText, AlertCircle, Factory, Hammer } from '../../iconos-3g';
import CarpetaProyectoModal, { Dato } from '../carpetas/CarpetaProyectoModal';
import { obtenerCarpetaProduccion } from '../../services/produccion.service';
import { estadoDe, tipoTrabajo } from '../../rediseno2/fundacion/vocabulario';
import { fechaExacta } from '../../rediseno2/fundacion/formato';
import { SeccionCalidadObra } from '../../rediseno2/calidad/SeccionCalidadObra';
// 3-dic · «Subir producción» (TALLER_SUBIR_PRODUCCION): apagada, nada de esto cambia la ventana
import { SubirProduccion } from '../../rediseno2/produccion/SubirProduccion';
import { useSubirProduccion } from '../../rediseno2/produccion/useSubirProduccion';
// TAL-06 (10-dic): los archivos de Ventas no se ofrecen para reemplazar en producción.
import { marcarAnteriores, GRUPO_ANTERIORES, noPasaPorProduccion, sinArchivosDeVentas } from '../../rediseno2/produccion/reglasSubida';

const rutaArchivo = (id) => `/produccion/carpeta/archivo/${id}`;

// El backend etiqueta cada archivo con su categoría; aquí solo se les pone
// nombre y orden: primero lo que se fabrica, al final los tickets.
const GRUPOS = [
  { clave: 'manufactura', titulo: 'Manufactura' },
  { clave: 'herreria', titulo: 'Herrería' },
  { clave: 'ticket', titulo: 'Tickets de almacén' },
  // TAL-06 (10-dic): esta sección solo aparece cuando la obra recibe archivos de Ventas.
  { clave: 'ventas', titulo: 'Ventas (diseño, medidas y fotos)' }
];
// TAL-06 (10-dic): la ventana conserva los grupos de siempre hasta recibir archivos de Ventas.
const GRUPOS_PRODUCCION = GRUPOS.slice(0, -1);
// Con «Subir producción» encendida, lo reemplazado (subcarpeta ANTERIORES) se ve aparte, al final
const GRUPOS_CON_ANTERIORES = [...GRUPOS_PRODUCCION, GRUPO_ANTERIORES];

/**
 * Ventana que abre almacén/calidad al dar click a un proyecto del dashboard de
 * producción: los datos del proyecto y lo que hay en su carpeta de Drive
 * (planos de manufactura, herrería y tickets de almacén).
 */
const ProyectoCarpetaModal = ({ isOpen, onClose, proyecto, onSubido }) => {
  const proyectoId = proyecto?.id;
  // «Subir producción»: apagada (404) → activo false y la ventana es la de siempre (misma carga, grupos y sección extra)
  const subida = useSubirProduccion();
  const conSubida = subida.activo;
  const [vuelta, setVuelta] = useState(0); // después de subir se vuelve a leer la carpeta
  const [datosCarpeta, setDatosCarpeta] = useState(null);
  const [resultado, setResultado] = useState(null);
  useEffect(() => { setResultado(null); setDatosCarpeta(null); }, [proyectoId, isOpen]);

  const cargar = useCallback(async () => {
    // TAL-06 (10-dic): se pide Ventas solo desde esta ventana del tablero.
    const respuesta = await obtenerCarpetaProduccion(proyectoId, { conVentas: true });
    return conSubida ? marcarAnteriores(respuesta.data) : respuesta.data;
    // `vuelta` solo sirve para pedir otra lectura después de subir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proyectoId, conSubida, vuelta]);

  const alSubir = (data) => {
    setResultado(data);
    setVuelta((v) => v + 1);
    onSubido?.(data);
  };

  const datosProyecto = (datos) => {
    const info = datos?.proyecto || proyecto || {};
    const etapa = estadoDe('etapa', info.etapa_actual).texto;
    const fechaEntrega = (proyecto?._fechaInstalacion || info.fecha_limite ? fechaExacta(String(proyecto?._fechaInstalacion || info.fecha_limite).slice(0, 10)) || null : null);
    const tipo = (tipoTrabajo(info.tipo_proyecto)?.texto || null);

    return (
      <>
        <Dato icono={<User size={14} />} etiqueta="Cliente" valor={info.cliente} />
        <Dato icono={<FolderOpen size={14} />} etiqueta="Tipo" valor={tipo} />
        <Dato icono={<FolderOpen size={14} />} etiqueta="Etapa" valor={etapa} />
        <Dato icono={<Calendar size={14} />} etiqueta="Entrega" valor={fechaEntrega} />
        <Dato
          icono={<Factory size={14} />}
          etiqueta="Manufactura"
          valor={info.tiene_manufactura ? (info.manufactura_completado ? 'Terminada' : 'Pendiente') : null}
        />
        <Dato
          icono={<Hammer size={14} />}
          etiqueta="Herrería"
          valor={info.tiene_herreria ? (info.herreria_completado ? 'Terminada' : 'Pendiente') : null}
        />
        {info.pausado && (
          <Dato icono={<AlertCircle size={14} />} etiqueta={'Pausada'} valor={info.pausado_motivo || 'Sí'} />
        )}
        <Dato icono={<FileText size={14} />} etiqueta="Notas" valor={info.descripcion} />
      </>
    );
  };

  return (
    <CarpetaProyectoModal
      isOpen={isOpen}
      onClose={onClose}
      titulo={proyecto?.nombre || ''}
      subtitulo="Producción"
      textoCargando="Abriendo carpeta de producción…"
      cargar={cargar}
      rutaArchivo={rutaArchivo}
      datosProyecto={datosProyecto}
      grupos={conSubida ? GRUPOS_CON_ANTERIORES : GRUPOS_PRODUCCION}
      grupoVentas={GRUPOS[GRUPOS.length - 1]}
      onDatos={conSubida ? setDatosCarpeta : null}
      // 28-oct · la hoja de calidad de la obra, de solo lectura (solo con PANEL_CALIDAD y para administración y almacén)
      // 3-dic · con TALLER_SUBIR_PRODUCCION, arriba de ella «Subir producción» (solo administración y diseño)
      extra={!proyectoId ? null : !conSubida ? <SeccionCalidadObra proyectoId={proyectoId} /> : (
        <>
          {subida.puedeSubir && (
            <SubirProduccion
              proyectoId={proyectoId}
              archivosCarpeta={sinArchivosDeVentas(datosCarpeta?.archivos)}
              sinCarpeta={Boolean(datosCarpeta) && !datosCarpeta.carpeta}
              sinProduccion={noPasaPorProduccion(datosCarpeta?.proyecto || proyecto)}
              maxMB={subida.maxMB}
              maxArchivos={subida.maxArchivos}
              // TAL-07 (11-dic-2026) · La ventana de la obra ofrece fotos si el servidor lo permite.
              imagenes={subida.imagenes}
              dibujoApp={subida.dibujoApp}
              resultado={resultado}
              alSubir={alSubir}
            />
          )}
          <SeccionCalidadObra proyectoId={proyectoId} />
        </>
      )}
    />
  );
};

export default ProyectoCarpetaModal;
