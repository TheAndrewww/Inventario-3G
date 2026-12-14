// 12-dic-2026 · Reunir archivos, vencimientos e historial en la ficha del equipo.
import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import camionetasService from '../../services/camionetas.service';
import { confirmarG3 } from '../../diseno-3g/dialogosG3';
import {
  Area, Boton, Cajon, CajonCabecera, CajonCuerpo, Campo, Entrada, ErrorCarga, Fila, Nota, Pila, SeccionCajon, Selector,
} from '../../rediseno2/fundacion';

const TIPOS = {
  circulacion: 'Tarjeta de circulación',
  poliza: 'Póliza de seguro',
  verificacion: 'Verificación',
  licencia: 'Licencia de chofer',
  servicio: 'Servicio de agencia',
  otro: 'Otro',
};

const OPCIONES_TIPO = Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto }));
const ESTADOS = {
  vencido: { texto: 'Vencido', tono: 'mal' },
  por_vencer: { texto: 'Por vencer', tono: 'aviso' },
  al_dia: { texto: 'Al día', tono: 'ok' },
};
const AVISO_ALMACEN = 'El almacén de archivos del Taller no está configurado. Por ahora no se pueden subir ni abrir documentos.';
const formatoFecha = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeZone: 'UTC' });
const formatoRegistro = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
});
const fecha = (dia) => formatoFecha.format(new Date(dia));
const usuario = (nombre, id) => nombre || `Usuario ${id}`;

// 12-dic-2026 · Abrir la vista previa con sesión y liberar el archivo al cerrarla.
function VistaPrevia({ camioneta, documento, alCerrar }) {
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(false);
  const vista = useRef(null);
  const { id, archivo_tipo: tipo, archivo_nombre: nombre } = documento;

  useEffect(() => {
    vista.current?.focus();
    const controlador = new AbortController();
    let temporal;
    camionetasService.archivoDocumento(camioneta, id, controlador.signal).then((blob) => {
      if (controlador.signal.aborted) return;
      temporal = URL.createObjectURL(blob);
      setUrl(temporal);
    }).catch(() => {
      if (!controlador.signal.aborted) setError(true);
    });
    return () => {
      controlador.abort();
      if (temporal) URL.revokeObjectURL(temporal);
    };
  }, [camioneta, id]);

  return (
    <Pila ref={vista} tabIndex={-1}>
      <Fila envolver>
        <strong>{nombre}</strong>
        <Boton nivel="fantasma" tamano="chico" alHacer={alCerrar}>Cerrar vista previa</Boton>
      </Fila>
      {error && <Nota tono="mal">No se pudo abrir el archivo.</Nota>}
      {!error && !url && <Nota>Cargando archivo…</Nota>}
      {url && (tipo === 'application/pdf'
        ? <iframe className="w-full h-96" title={nombre} src={url} />
        : <img className="max-w-full h-auto" alt={nombre} src={url} />)}
    </Pila>
  );
}

// 12-dic-2026 · Marcar los documentos actuales y dejar a mano las acciones de cada archivo.
function RegistroDocumento({ documento: d, almacen, puedeEditar, ocupado, alVer, alDescargar, alCambiar }) {
  const estado = d.oculto ? { texto: 'Oculto', tono: 'neutro' } : ESTADOS[d.vencimiento];
  return (
    <li>
      <Fila envolver>
        <strong>{TIPOS[d.tipo]}</strong>
        {estado && <span className={`g3-estado g3-estado--${estado.tono}`}>{estado.texto}</span>}
      </Fila>
      <div>{d.archivo_nombre}</div>
      <Nota>{fecha(d.fecha_documento)}{d.fecha_vencimiento && ` · Vence el ${fecha(d.fecha_vencimiento)}`}</Nota>
      {d.chofer && <Nota>Chofer · {d.chofer}</Nota>}
      {d.notas && <Nota>{d.notas}</Nota>}
      <Nota>Subió {usuario(d.subido_por_nombre, d.subido_por)} · {formatoRegistro.format(new Date(d.subido_en))}</Nota>
      {d.oculto && <Nota>Quitó {usuario(d.ocultado_por_nombre, d.ocultado_por)} · {formatoRegistro.format(new Date(d.ocultado_en))}</Nota>}
      <Fila envolver>
        {!d.oculto && (
          <>
            <Boton nivel="fantasma" tamano="chico" deshabilitado={!almacen} alHacer={() => alVer(d)}>Ver</Boton>
            <Boton nivel="fantasma" tamano="chico" deshabilitado={!almacen} alHacer={() => alDescargar(d)}>Descargar</Boton>
          </>
        )}
        {puedeEditar && (
          <Boton nivel="fantasma" tamano="chico" deshabilitado={ocupado} alHacer={() => alCambiar(d)}>
            {d.oculto ? 'Recuperar' : 'Quitar'}
          </Boton>
        )}
      </Fila>
    </li>
  );
}

// 12-dic-2026 · Elegir si se agrega un documento distinto o se renueva uno de los actuales.
function FormularioDocumento({ maxMB, vigentes, ocupado, alSubir, soloCarga = false }) {
  const [tipo, setTipo] = useState('');
  const opciones = vigentes.filter((d) => d.tipo === tipo).map((d) => ({
    valor: d.id,
    texto: [d.archivo_nombre, fecha(d.fecha_documento), d.chofer].filter(Boolean).join(' · '),
  }));
  const enviar = async (evento) => {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    const datos = new FormData(formulario);
    const archivo = datos.get('archivo');
    if (!(archivo instanceof File) || archivo.size === 0) {
      toast.error('Elige un archivo.');
      return;
    }
    if (archivo.size > maxMB * 1024 * 1024) {
      toast.error(`El archivo puede pesar hasta ${maxMB} MB.`);
      return;
    }
    if (await alSubir(datos)) {
      formulario.reset();
      setTipo('');
    }
  };
  return (
    <form onSubmit={enviar} className="r2g-form-cajon">
      <Pila>
        <Campo etiqueta="Tipo de documento" requerido>
          <Selector name="tipo" vacio="Elige un tipo" opciones={soloCarga ? OPCIONES_TIPO.filter((op) => op.valor !== 'licencia') : OPCIONES_TIPO} value={tipo} onChange={(e) => setTipo(e.target.value)} />
        </Campo>
        {opciones.length > 0 && <Campo etiqueta="Reemplaza" ayuda="El documento anterior queda en el historial.">
          <Selector key={tipo} name="reemplaza_id" vacio="Agregar como documento distinto" opciones={opciones} />
        </Campo>}
        <div className="r2g-campos-dos">
          <Campo etiqueta="Fecha del documento" requerido><Entrada name="fecha_documento" type="date" /></Campo>
          <Campo etiqueta="Fecha de vencimiento"><Entrada name="fecha_vencimiento" type="date" /></Campo>
        </div>
        {tipo === 'licencia' && <Campo etiqueta="Nombre del chofer" requerido><Entrada name="chofer" maxLength={150} /></Campo>}
        <Campo etiqueta="Notas"><Area name="notas" maxLength={2000} /></Campo>
        <Campo etiqueta="Archivo" ayuda={`PDF, JPG, PNG, WebP o GIF. Hasta ${maxMB} MB.`} requerido>
          <Entrada name="archivo" type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/gif" />
        </Campo>
        <Fila>
          <Boton tipo="submit" nivel="principal" cargando={ocupado} deshabilitado={ocupado}>Subir documento</Boton>
        </Fila>
      </Pila>
    </form>
  );
}

// 12-dic-2026 · Refrescar la ficha y los avisos después de subir, quitar o recuperar.
export default function DocumentosCamioneta({ camioneta, configuracion, alCerrar, alActualizar }) {
  const { id, nombre } = camioneta;
  const { puedeEditar, maxMB, soloCarga = false } = configuracion;
  const [ficha, setFicha] = useState(null);
  const [error, setError] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [previa, setPrevia] = useState(null);

  useEffect(() => {
    const controlador = new AbortController();
    if (soloCarga) return;
    camionetasService.documentos(id, controlador.signal).then((data) => {
      if (!controlador.signal.aborted) {
        setFicha(data);
        setError(false);
      }
    }).catch(() => {
      if (!controlador.signal.aborted) setError(true);
    });
    return () => controlador.abort();
  }, [id, recarga, soloCarga]);

  const reintentar = () => {
    setError(false);
    setRecarga((n) => n + 1);
  };

  const guardar = async (accion, mensaje) => {
    setOcupado(true);
    try {
      await accion();
      reintentar();
      alActualizar();
      toast.success(mensaje);
      return true;
    } catch (e) {
      toast.error(e.response?.data?.message || 'No se pudo guardar el cambio.');
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const cambiar = async (d) => {
    if (!d.oculto && !(await confirmarG3({
      titulo: '¿Quitar este documento?',
      datos: [['Documento', d.archivo_nombre]],
      pasa: ['Puedes recuperarlo desde el historial.'],
      confirmar: 'Quitar documento', cancelar: 'Cancelar', peligro: true,
    }))) return;
    const cambio = await guardar(() => camionetasService.visibilidadDocumento(id, d.id, !d.oculto),
      d.oculto ? 'Documento recuperado' : 'Documento quitado');
    if (cambio) setPrevia((actual) => actual?.id === d.id ? null : actual);
  };

  const descargar = async (d) => {
    try {
      const blob = await camionetasService.archivoDocumento(id, d.id);
      const url = URL.createObjectURL(blob);
      const liga = document.createElement('a');
      liga.href = url;
      liga.download = d.archivo_nombre;
      document.body.appendChild(liga);
      liga.click();
      liga.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error('No se pudo descargar el archivo.');
    }
  };

  const documentos = ficha?.documentos ?? [];
  const vigentes = documentos.filter((d) => d.vigente);
  const historial = documentos.filter((d) => !d.vigente);
  const almacen = ficha?.almacenConfigurado ?? configuracion.almacenConfigurado;
  const lista = (registros) => (
    <Pila como="ul" separacion={16}>
      {registros.map((d) => <RegistroDocumento key={d.id} documento={d} almacen={almacen} puedeEditar={puedeEditar}
        ocupado={ocupado} alVer={setPrevia} alDescargar={descargar} alCambiar={cambiar} />)}
    </Pila>
  );

  return (
    <Cajon abierto alCerrar={alCerrar} ancho="ancho" etiqueta={`Documentos de ${nombre}`}>
      <CajonCabecera titulo="Documentos" dato={nombre} alCerrar={alCerrar} />
      <CajonCuerpo>
        {!almacen && <div role="status" className="g3-caja g3-caja--aviso"><div className="g3-caja-cuerpo">{AVISO_ALMACEN}</div></div>}
        {soloCarga && almacen && <SeccionCajon titulo="Agregar documento vigente">
          <Nota>Solo puedes subir documentos nuevos. Las licencias se guardan en RH.</Nota>
          <FormularioDocumento soloCarga maxMB={maxMB} vigentes={[]} ocupado={ocupado}
            alSubir={(datos) => guardar(() => camionetasService.subirDocumento(id, datos), 'Documento subido')} />
        </SeccionCajon>}
        {!soloCarga && error && <ErrorCarga mensaje="No se pudieron cargar los documentos." alReintentar={reintentar} />}
        {!soloCarga && !ficha && !error && <Nota>Cargando documentos…</Nota>}
        {!soloCarga && ficha && (
          <>
            {previa && almacen && <SeccionCajon titulo="Vista previa">
              <VistaPrevia key={previa.id} camioneta={id} documento={previa} alCerrar={() => setPrevia(null)} />
            </SeccionCajon>}
            <SeccionCajon titulo="Documentos actuales">
              {vigentes.length ? lista(vigentes) : <Nota>No hay documentos actuales.</Nota>}
            </SeccionCajon>
            {historial.length > 0 && <SeccionCajon>
              <details>
                <summary>Historial ({historial.length})</summary>
                {lista(historial)}
              </details>
            </SeccionCajon>}
            {puedeEditar && almacen && <SeccionCajon titulo="Agregar documento">
              <FormularioDocumento maxMB={maxMB} vigentes={vigentes} ocupado={ocupado}
                alSubir={(datos) => guardar(() => camionetasService.subirDocumento(id, datos), 'Documento subido')} />
            </SeccionCajon>}
          </>
        )}
      </CajonCuerpo>
    </Cajon>
  );
}
