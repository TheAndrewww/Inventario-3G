// Rediseño 2 · Producción › «Subir producción» arriba del tablero (n.º 38 de la junta con Isa del 5-dic-2026, «un poquito
// enredoso»). Solo con TALLER_SUBIR_PRODUCCION_ARRIBA (y TALLER_SUBIR_PRODUCCION) encendidas y para administración y
// diseño; apagada, el tablero no pinta el botón ni este cajón.
// Antes: Tablero › obra › ventana de la obra › Subir producción › área › soltar el PDF. Ahora: el botón de arriba abre la
// lista de obras (con buscador); al elegir una sale lo MISMO que en la ventana de la obra (SubirProduccion: área, soltar los
// PDF y «reemplaza a…»), con la misma petición al servidor. El botón de la ventana de la obra sigue igual.
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, FolderOpen } from '../../iconos-3g';
// Piezas sueltas (no el índice de la fundación, que trae el armazón entero): así la prueba lo pinta sin navegador
import { Cajon, CajonCabecera, CajonCuerpo } from '../fundacion/piezas/Cajon';
import { Busqueda } from '../fundacion/piezas/BarraFiltros';
import { Lista, FilaLista } from '../fundacion/piezas/FilaLista';
import { Cargando, Vacio, ErrorCarga } from '../fundacion/piezas/Estados';
import { Boton } from '../fundacion/piezas/Boton';
import { Pila } from '../fundacion/piezas/Ayudas';
import { estadoDe } from '../fundacion/vocabulario';
import { obtenerCarpetaProduccion } from '../../services/produccion.service';
import { SubirProduccion } from './SubirProduccion';
import { obrasParaSubir, noPasaPorProduccion } from './reglasSubida';
import './produccion.css';

const SIN_CARPETA = { obraId: null, cargando: false, datos: null, error: null };

/** Lo que va debajo del nombre de la obra: su etapa y, si es otro, el cliente. */
const secundarioDe = (p) => [
  estadoDe('etapa', p.etapa_actual)?.texto || null,
  p.cliente && p.cliente.trim().toLowerCase() !== String(p.nombre ?? '').trim().toLowerCase() ? p.cliente : null,
].filter(Boolean).join(' · ') || null;

// TAL-07 (11-dic-2026) · Al elegir una obra, el cajón pasa las opciones de dibujo al formulario compartido.
export function CajonSubirProduccion({ abierto, alCerrar, obras = [], maxMB = 25, maxArchivos = 10, imagenes, dibujoApp, alSubir, elegidaInicial = null }) {
  const [busqueda, setBusqueda] = useState('');
  const [elegida, setElegida] = useState(elegidaInicial);
  const [carpeta, setCarpeta] = useState(SIN_CARPETA);
  const [resultado, setResultado] = useState(null);
  const [vuelta, setVuelta] = useState(0); // después de subir (o «Reintentar») se vuelve a leer la carpeta

  // Al cerrar se olvida todo: la siguiente vez empieza en la lista
  useEffect(() => {
    if (!abierto) { setBusqueda(''); setElegida(null); setResultado(null); }
  }, [abierto]);

  const lista = useMemo(() => obrasParaSubir(obras, busqueda), [obras, busqueda]);

  // La carpeta de la obra elegida (la misma petición que la ventana de la obra): para «reemplaza a…» y para saber si tiene dónde
  // Lo leído es de UNA obra (obraId): al cambiar de obra nunca se enseñan los archivos de la anterior; al volver a leer la
  // misma (después de subir) se queda lo que había mientras llega lo nuevo.
  useEffect(() => {
    if (!elegida) { setCarpeta(SIN_CARPETA); return undefined; }
    let vivo = true;
    const obraId = elegida.id;
    setCarpeta((c) => ({ obraId, cargando: true, datos: c.obraId === obraId ? c.datos : null, error: null }));
    obtenerCarpetaProduccion(obraId)
      .then((r) => { if (vivo) setCarpeta({ obraId, cargando: false, datos: r?.data || null, error: null }); })
      .catch((e) => { if (vivo) setCarpeta({ obraId, cargando: false, datos: null, error: e?.response?.data?.message || e?.message || 'Sin respuesta' }); });
    return () => { vivo = false; };
  }, [elegida, vuelta]);
  const deEsta = elegida && carpeta.obraId === elegida.id ? carpeta : SIN_CARPETA;

  const elegir = (p) => { setElegida(p); setResultado(null); };
  const otraObra = () => { setElegida(null); setResultado(null); };
  const subido = (data) => { setResultado(data); setVuelta((v) => v + 1); alSubir?.(data); };

  let cuerpo;
  if (!elegida) {
    cuerpo = (
      <Pila separacion={12}>
        <Busqueda valor={busqueda} alCambiar={setBusqueda} texto="Buscar obra o cliente…" etiqueta="Buscar obra" autoFoco />
        {lista.length === 0 ? (
          busqueda
            ? <Vacio sinResultados busqueda={busqueda} compacto />
            : <Vacio icono={FolderOpen} titulo="No hay obras para subir producción" texto="Aquí salen las obras del tablero que pasan por producción y no están cerradas." compacto />
        ) : (
          <Lista etiqueta="Obras">
            {lista.map((p) => (
              <FilaLista key={p.id} principal={p.nombre} secundario={secundarioDe(p)} alAbrir={() => elegir(p)}
                etiqueta={`Subir producción a ${p.nombre}`} />
            ))}
          </Lista>
        )}
      </Pila>
    );
  } else {
    cuerpo = (
      <Pila separacion={12}>
        <div>
          <Boton nivel="fantasma" tamano="chico" icono={ArrowLeft} alHacer={otraObra}>Elegir otra obra</Boton>
        </div>
        {deEsta.error ? (
          <ErrorCarga mensaje="No se pudo abrir la carpeta de la obra." motivo={deEsta.error} alReintentar={() => setVuelta((v) => v + 1)} />
        ) : !deEsta.datos ? (
          <Cargando forma="ficha" filas={3} etiqueta="Abriendo la carpeta de la obra…" />
        ) : (
          <SubirProduccion
            key={elegida.id}
            proyectoId={elegida.id}
            archivosCarpeta={deEsta.datos.archivos || []}
            sinCarpeta={!deEsta.datos.carpeta}
            sinProduccion={noPasaPorProduccion(deEsta.datos.proyecto || elegida)}
            maxMB={maxMB}
            maxArchivos={maxArchivos}
            imagenes={imagenes}
            dibujoApp={dibujoApp}
            resultado={resultado}
            alSubir={subido}
          />
        )}
      </Pila>
    );
  }

  return (
    <Cajon abierto={abierto} alCerrar={alCerrar} etiqueta="Subir producción" ancho="ancho">
      <CajonCabecera titulo="Subir producción" dato={elegida ? elegida.nombre : 'Elige la obra'} alCerrar={alCerrar} />
      <CajonCuerpo>{cuerpo}</CajonCuerpo>
    </Cajon>
  );
}

export default CajonSubirProduccion;
