// Rediseño 2 · Producción › «Descargar producciones» (TALLER_DESCARGAR_PRODUCCION, 23-dic-2026): los PDF de manufactura y
// herrería de varias obras en un ZIP, para revisarlos fuera de Planta. Solo administración y solo con la bandera encendida.
// Se eligen fechas (de fábrica, el último año) y obras, también las cerradas, que el tablero ya no enseña. Si son más de las
// que caben en un ZIP, se descargan varios, uno tras otro.
import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Download, FolderOpen } from '../../iconos-3g';
import { Cajon, CajonCabecera, CajonDecision, CajonCuerpo } from '../fundacion/piezas/Cajon';
import { Busqueda } from '../fundacion/piezas/BarraFiltros';
import { Campo, Entrada, Casilla } from '../fundacion/piezas/Campos';
import { Lista } from '../fundacion/piezas/FilaLista';
import { Cargando, Vacio, ErrorCarga } from '../fundacion/piezas/Estados';
import { Boton } from '../fundacion/piezas/Boton';
import { Pila, Fila, Nota } from '../fundacion/piezas/Ayudas';
import { fechaCorta, plural } from '../fundacion/formato';
import { estadoDe } from '../fundacion/vocabulario';
import { obrasParaDescargar, pedirZip } from '../../services/descargarProduccion.service';
import { AREAS_DESCARGA, ultimoAnio, problemaDeFechas, buscarObras, enPartes, nombreDelZip, enMB } from './reglasDescarga';
import './produccion.css';

const guardar = (blob, nombre) => {
  const url = URL.createObjectURL(blob);
  const liga = document.createElement('a');
  liga.href = url;
  liga.download = nombre;
  document.body.appendChild(liga);
  liga.click();
  liga.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

const detalleDe = (o) => [
  fechaCorta(o.fecha),
  estadoDe('etapa', o.etapa)?.texto,
  o.conCarpeta ? (o.archivos?.length ? `${o.archivos.length} PDF` : 'sin PDF en la última lectura') : 'sin carpeta',
].filter(Boolean).join(' · ');

export function CajonDescargarProduccion({ abierto, alCerrar, maxObras = 50 }) {
  const [rango, setRango] = useState(ultimoAnio);
  const [vuelta, setVuelta] = useState(0);
  const [lectura, setLectura] = useState({ obras: null, error: null });
  const [busqueda, setBusqueda] = useState('');
  const [elegidas, setElegidas] = useState(() => new Set());
  const [areas, setAreas] = useState(() => AREAS_DESCARGA.map((a) => a.valor));
  const [avance, setAvance] = useState(null); // { parte, partes, bytes } mientras descarga
  const corte = useRef(null);

  const problema = problemaDeFechas(rango);
  useEffect(() => {
    if (!abierto || problema) return undefined;
    let vivo = true;
    setLectura({ obras: null, error: null });
    // Al escribir la fecha a mano cambia con cada número: se pregunta cuando se queda quieta
    const espera = setTimeout(() => obrasParaDescargar(rango)
      .then((obras) => {
        if (!vivo) return;
        const hay = new Set(obras.map((o) => o.id));
        setLectura({ obras, error: null });
        setElegidas((antes) => new Set([...antes].filter((id) => hay.has(id))));
      })
      .catch((e) => { if (vivo) setLectura({ obras: null, error: e?.response?.data?.message || e?.message || 'Sin respuesta' }); }), 300);
    return () => { vivo = false; clearTimeout(espera); };
  }, [abierto, problema, rango, vuelta]);
  useEffect(() => () => corte.current?.abort(), []);

  const obras = problema ? null : lectura.obras;
  const lista = useMemo(() => buscarObras(obras || [], busqueda), [obras, busqueda]);
  const aLaVista = lista.filter((o) => o.conCarpeta);
  const marcadas = aLaVista.filter((o) => elegidas.has(o.id)).length;
  const ids = (obras || []).filter((o) => elegidas.has(o.id)).map((o) => o.id);
  const partes = enPartes(ids, maxObras);

  const marcar = (cuales, si) => setElegidas((antes) => {
    const nuevas = new Set(antes);
    for (const o of cuales) { if (si) nuevas.add(o.id); else nuevas.delete(o.id); }
    return nuevas;
  });
  const marcarArea = (valor, si) => setAreas((antes) => AREAS_DESCARGA.map((a) => a.valor).filter((a) => (a === valor ? si : antes.includes(a))));

  const descargar = async () => {
    const control = new AbortController();
    corte.current = control;
    let listas = 0;
    try {
      for (const [i, grupo] of partes.entries()) {
        const parte = i + 1;
        setAvance({ parte, partes: partes.length, bytes: 0 });
        const zip = await pedirZip({ ids: grupo, areas, parte, partes: partes.length }, {
          senal: control.signal, alAvanzar: (bytes) => setAvance((a) => a && { ...a, bytes }),
        });
        guardar(zip, nombreDelZip(rango, parte, partes.length));
        listas = parte;
      }
      toast.success(partes.length > 1 ? `Listo: ${partes.length} archivos ZIP` : 'Listo: revisa tus descargas');
    } catch (e) {
      if (!control.signal.aborted) {
        const antes = listas ? `Se ${listas === 1 ? 'guardó 1' : `guardaron ${listas}`} de ${partes.length}. ` : '';
        toast.error(`${antes}No se pudo descargar: ${e?.message || 'sin respuesta'}`);
      }
    } finally {
      corte.current = null;
      setAvance(null);
    }
  };
  const cancelar = () => corte.current?.abort();

  let cuerpo;
  if (problema) cuerpo = null;
  else if (lectura.error) cuerpo = <ErrorCarga mensaje="No se pudieron leer las obras." motivo={lectura.error} alReintentar={() => setVuelta((v) => v + 1)} />;
  else if (!obras) cuerpo = <Cargando forma="lista" filas={6} etiqueta="Buscando obras…" />;
  else if (!obras.length) cuerpo = <Vacio icono={FolderOpen} titulo="No hay obras en esas fechas" texto="Cambia las fechas para ver otras." compacto />;
  else if (!lista.length) cuerpo = <Vacio sinResultados busqueda={busqueda} compacto />;
  else {
    cuerpo = (
      <Pila separacion={4}>
        <Casilla marcada={aLaVista.length > 0 && marcadas === aLaVista.length} mixta={marcadas > 0 && marcadas < aLaVista.length}
          deshabilitado={!!avance || !aLaVista.length} alCambiar={(si) => marcar(aLaVista, si)}
          texto={busqueda ? `Elegir las ${aLaVista.length} de la búsqueda` : `Elegir todas (${aLaVista.length})`} />
        <Lista etiqueta="Obras">
          {lista.map((o) => (
            <li key={o.id} className="r2-fila">
              <Casilla className="r2-prod-descarga-casilla" marcada={elegidas.has(o.id)} deshabilitado={!!avance || !o.conCarpeta}
                alCambiar={(si) => marcar([o], si)}
                texto={<><span className="r2-fila-principal">{o.nombre}</span><span className="r2-fila-secundario">{detalleDe(o)}</span></>} />
            </li>
          ))}
        </Lista>
      </Pila>
    );
  }

  const motivo = !ids.length ? 'Elige al menos una obra' : !areas.length ? 'Elige manufactura, herrería o las dos' : null;
  return (
    // Mientras descarga, ni Esc ni tocar afuera lo cierran (se perdería lo que lleva); la X cancela y cierra
    <Cajon abierto={abierto} alCerrar={() => { if (!avance) alCerrar(); }} etiqueta="Descargar producciones" ancho="ancho">
      <CajonCabecera titulo="Descargar producciones" dato="PDF de varias obras en un ZIP" alCerrar={() => { cancelar(); alCerrar(); }} />
      <CajonDecision>
        {avance
          ? <Boton nivel="contorno" alHacer={cancelar}>Cancelar descarga</Boton>
          : <Boton nivel="principal" icono={Download} alHacer={descargar} deshabilitado={!!motivo} motivo={motivo}>Descargar ZIP</Boton>}
        <span className="r2-cajon-pie-resumen" role="status">
          {avance
            ? `${avance.partes > 1 ? `ZIP ${avance.parte} de ${avance.partes}` : 'Preparando el ZIP'} · ${enMB(avance.bytes)}`
            : `${plural(ids.length, 'obra elegida', 'obras elegidas')}${partes.length > 1 ? ` · ${partes.length} ZIP` : ''}`}
        </span>
      </CajonDecision>
      <CajonCuerpo>
        <Pila separacion={16}>
          <div className="r2-prod-descarga-fechas">
            <Campo etiqueta="Desde">
              <Entrada type="date" value={rango.desde} disabled={!!avance} onChange={(e) => setRango((r) => ({ ...r, desde: e.target.value }))} />
            </Campo>
            <Campo etiqueta="Hasta">
              <Entrada type="date" value={rango.hasta} disabled={!!avance} onChange={(e) => setRango((r) => ({ ...r, hasta: e.target.value }))} />
            </Campo>
          </div>
          {problema && <Nota tono="mal">{problema}</Nota>}
          <Nota>Cuenta la fecha en que la obra entró a producción. También salen las cerradas. Si un PDF no se pudo leer, el ZIP lo dice en FALTARON.txt.</Nota>
          <Fila separacion={16} envolver>
            {AREAS_DESCARGA.map((a) => (
              <Casilla key={a.valor} texto={a.texto} marcada={areas.includes(a.valor)} deshabilitado={!!avance} alCambiar={(si) => marcarArea(a.valor, si)} />
            ))}
          </Fila>
          <Fila>
            <Busqueda valor={busqueda} alCambiar={setBusqueda} texto="Obra, cliente, folio o plano…" etiqueta="Buscar obra, cliente, folio o plano" />
          </Fila>
          {cuerpo}
        </Pila>
      </CajonCuerpo>
    </Cajon>
  );
}

export default CajonDescargarProduccion;
