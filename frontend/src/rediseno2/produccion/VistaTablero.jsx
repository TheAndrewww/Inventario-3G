// Rediseño 2 · Producción · Tablero de producción (/produccion), vista encendida.
// Encabezado con UNA acción («Nuevo proyecto»; lo raro en «Más acciones») y los filtros como tira de cifras. Debajo, desde el
// 19-oct-2026 (a pedido del usuario: «mantén la estructura anterior con el diseño nuevo»), la tarjeta de siempre por obra
// (botones de etapa ahí mismo, fecha máxima, cita del calendario) agrupada por lo que se decide y con color por urgencia.
// Todo lo que pinta sale de la página: mismos datos, mismos filtros, mismos manejadores.
import { useEffect, useMemo, useState } from 'react';
import { Plus, Monitor, Database, Cloud, FolderOpen, ArrowUpDown, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Pagina, EncabezadoPagina, BarraFiltros, Cargando, Vacio, ErrorCarga, Boton, Nota, Seccion, plural, numero, clases, useEsCelular,
} from '../fundacion';
import configuracionService from '../../services/configuracion.service';
import ProyectoCarpetaModal from '../../components/produccion/ProyectoCarpetaModal';
import ProyectoTimeline from '../../components/produccion/ProyectoTimeline';
import { atrasoDe, grupoDe, agrupar, GRUPOS_TABLERO, horaDe } from './obras';
import { TiraFiltrosObras } from './TiraFiltrosObras';
import { DialogoOrdenFiltros } from './DialogoOrdenFiltros';
import { CajonNuevoProyecto } from './CajonNuevoProyecto';
// N.º 38 (junta del 5-dic) · «Subir producción» arriba, con la lista de obras (TALLER_SUBIR_PRODUCCION_ARRIBA, apagada)
import { useSubirProduccion } from './useSubirProduccion';
import { CajonSubirProduccion } from './CajonSubirProduccion';
// 11-dic-2026 · El Tablero consulta el permiso de Almacén para crear proyectos.
import { usePermisosAlmacen } from '../gestion/usePermisosAlmacen';
import './produccion.css';

// Estructura de antes con el diseño nuevo (19-oct-2026, a pedido del usuario): una TARJETA por obra con sus botones de
// etapa ahí mismo, la fecha máxima y la cita del calendario (ProyectoTimeline, la misma de siempre), agrupadas por lo que se
// decide. Cada grupo tiene su color (escala de urgencia): Atrasadas rojo → Vencen esta semana ámbar → En tiempo verde →
// Listas para instalar azul → Pausadas y cerradas gris. La obra con prioridad «Urgente» lleva su marca.
const leerObra = (p) => ({ p, grupo: grupoDe(p, atrasoDe(p)) });

// Conteo por etapa que da el servidor: lo que hoy salía en las 4 tarjetas (En diseño, En compras, En producción,
// Completado). Es informativo (no filtra); la tira de arriba cuenta lo que deja ver cada filtro, por eso pueden no coincidir.
function ResumenEtapas({ estadisticas, className }) {
  if (!estadisticas || !Object.keys(estadisticas).length) return null;
  const n = (k) => Number(estadisticas[k]) || 0;
  const partes = [
    ['diseno', n('diseno'), 'en diseño'],
    ['compras', n('compras'), 'en compras'],
    ['produccion', n('produccion'), 'en producción'],
    ['instalacion', n('instalacion'), plural(n('instalacion'), 'lista para instalar', 'listas para instalar', true)],
  ];
  return (
    <p className={clases('r2-prod-resumen', className)}
      title="Conteo del servidor por la etapa en que va cada obra (lo de las tarjetas de antes). Las cifras de arriba cuentan lo que muestra cada filtro, por eso pueden no coincidir.">
      <span>Por etapa actual:</span>
      {partes.map(([k, valor, texto]) => (
        <span key={k}><span className="r2-num r2-prod-resumen-n">{numero(valor)}</span> {texto}</span>
      ))}
    </p>
  );
}

// 11-dic-2026 · Mostrar las peticiones pendientes y dónde resolverlas con los controles de siempre.
const NOMBRE_ETAPA = {
  diseno: 'Diseño', compras: 'Compras', manufactura: 'Manufactura', herreria: 'Herrería',
  herreria_armado: 'Soldadura', herreria_pintado: 'Pintura',
};
const nombreEtapa = clave => NOMBRE_ETAPA[clave] ?? clave.replaceAll('_', ' ');

function PropuestasTaller({ alBuscar }) {
  const [pagina, setPagina] = useState({ despues: 0 });
  const [resultado, setResultado] = useState(null);
  const datos = resultado?.pagina === pagina ? resultado.datos : null;
  const error = resultado?.pagina === pagina && resultado.error;
  useEffect(() => {
    let vigente = true;
    configuracionService.propuestasTaller(pagina.despues)
      .then(datos => { if (vigente) setResultado({ pagina, datos }); })
      .catch(() => { if (vigente) setResultado({ pagina, error: true }); });
    return () => { vigente = false; };
  }, [pagina]);

  return (
    <Seccion titulo="Propuestas pendientes" accion={<Boton nivel="contorno" tamano="chico" alHacer={() => setPagina({ despues: 0 })}>Actualizar propuestas</Boton>}>
      {error ? <Nota tono="mal">No se pudieron cargar las propuestas.</Nota>
        : !datos ? <Nota>Cargando propuestas…</Nota>
          : !datos.registros.length ? <Nota>No hay propuestas en esta página.</Nota>
            : <ul>
              {datos.registros.map(fila => {
                const [tipo, id] = fila.clave.split(':');
                const [anio, trimestre, area, semana] = id.split('-');
                const campana = tipo === 'campana';
                return (
                  <li key={fila.clave}>
                    <strong>{campana ? `Campaña · ${nombreEtapa(area)} · semana ${semana}, trimestre ${trimestre} de ${anio}`
                      : fila.nombre ?? `Obra ${id}`}</strong>
                    {' · '}{campana ? <Link to="/control-campana">Revisar campaña</Link>
                      : fila.nombre && <Boton nivel="fantasma" tamano="chico" alHacer={() => alBuscar(fila.nombre)}>Buscar obra</Boton>}
                    {fila.propuestas.map(p => (
                      <Nota key={p.clave}>
                        {campana ? 'Marcar mal' : p.etapa && p.entregado === undefined ? `Cerrar ${nombreEtapa(p.etapa)}`
                          : `${p.entregado ? 'Marcar' : 'Desmarcar'} Entregado en ${p.origen === 'indice' ? 'el Índice' : 'el Libro'}`}
                        {p.nota && ` · ${p.nota}`}
                      </Nota>
                    ))}
                  </li>
                );
              })}
            </ul>}
      {datos?.siguiente && <Boton nivel="contorno" tamano="chico" alHacer={() => setPagina({ despues: datos.siguiente })}>Más propuestas</Boton>}
    </Seccion>
  );
}

export default function VistaTablero({
  usuario, esAlmacen, proyectos, proyectosVisibles, proyectosFiltrados, estadisticas, loading, sincronizando, ultimaSync,
  cargarDatos, sincronizarSheets, sincronizarDrive, completarEtapa, completarSubEtapa, regresarEtapa, reabrirManufactura, crearProyecto, togglePausa, toggleEtapa,
  filtro, setFiltro, busqueda, setBusqueda, opciones, modalOpen, setModalOpen, proyectoCarpeta, setProyectoCarpeta,
  claveOrdenFiltros, ordenarOpciones,
  traerDesdeOperacion, correccionesTaller,
}) {
  const celular = useEsCelular();
  // 11-dic-2026 · Almacén ve el botón «Nuevo proyecto» con el permiso activo.
  const estadoAlmacen = usePermisosAlmacen(usuario);
  const puedeCrear = !esAlmacen || estadoAlmacen?.activo === true;
  const [ordenando, setOrdenando] = useState(false);
  // «Subir producción» de arriba: solo si el servidor lo enciende para quien sube (administración y diseño). Apagado, el
  // encabezado queda como hoy (sin botones secundarios) y el cajón no existe.
  const subida = useSubirProduccion();
  const conSubirArriba = !esAlmacen && subida.activo && subida.puedeSubir && subida.arriba;
  const [subiendoArriba, setSubiendoArriba] = useState(false);

  // Orden de los filtros por persona: la MISMA clave y la MISMA regla que las píldoras de hoy (FiltrosProyectos)
  const [orden, setOrden] = useState(() => {
    try {
      return ordenarOpciones(opciones, JSON.parse(localStorage.getItem(claveOrdenFiltros(usuario?.id)) || 'null'));
    } catch {
      return opciones;
    }
  });
  const guardarOrden = (nuevas) => {
    setOrden(nuevas);
    try { localStorage.setItem(claveOrdenFiltros(usuario?.id), JSON.stringify(nuevas.map((o) => o.value))); } catch { /* sin almacenamiento: solo esta sesión */ }
  };
  const ordenOriginal = () => { guardarOrden(opciones); try { localStorage.removeItem(claveOrdenFiltros(usuario?.id)); } catch { /* nada */ } };
  const personalizado = orden.some((o, i) => o.value !== opciones[i]?.value);

  const obras = useMemo(() => proyectosFiltrados.map(leerObra), [proyectosFiltrados]);
  const grupos = useMemo(() => agrupar(obras, (o) => o.grupo, GRUPOS_TABLERO), [obras]);

  // Error de la primera carga: la página solo avisa con un mensaje flotante; sin datos ni estadísticas, falló
  const sinDatos = !loading && proyectos.length === 0 && Object.keys(estadisticas || {}).length === 0;
  const filtrando = Boolean(busqueda) || filtro !== 'todos';
  const quitarFiltros = () => { setBusqueda(''); setFiltro('todos'); };

  const dato = sinDatos ? 'sin datos' : loading && proyectos.length === 0 ? 'Cargando obras…' : [
    plural(proyectosVisibles.length, 'obra', 'obras'),
    sincronizando ? 'actualizando…' : ultimaSync ? `datos de las ${horaDe(ultimaSync)}` : null,
  ].filter(Boolean).join(' · ');

  // 10-dic-2026 · Se conserva la acción de siempre mientras el corte esté apagado.
  const textoTraer = traerDesdeOperacion ? 'Traer obras' : 'Traer obras del Índice';
  const tituloTraer = traerDesdeOperacion ? 'Actualizar obras desde Operación' : 'Actualizar nuevos proyectos desde Google Sheets';
  const masAcciones = esAlmacen ? null : [
    { grupo: 'Pantallas de TV (abren aparte)' },
    { texto: 'TV Producción', icono: Monitor, href: '/produccion-tv?diseno=3g', nuevaPestana: true, titulo: 'Vista TV - Producción' },
    { texto: 'TV Preparados', icono: Monitor, href: '/preparados-tv?diseno=3g', nuevaPestana: true, titulo: 'Vista TV - Preparados' },
    { texto: 'TV Manufactura', icono: Monitor, href: '/manufactura-tv?diseno=3g', nuevaPestana: true, titulo: 'Vista TV - Manufactura' },
    { texto: 'TV Herrería', icono: Monitor, href: '/herreria-tv?diseno=3g', nuevaPestana: true, titulo: 'Vista TV - Herrería' },
    '-',
    { texto: sincronizando ? 'Actualizando…' : textoTraer, icono: Database, alHacer: sincronizarSheets, deshabilitado: sincronizando, titulo: tituloTraer },
    { texto: sincronizando ? 'Actualizando…' : 'Actualizar carpetas de Drive', icono: Cloud, alHacer: sincronizarDrive, deshabilitado: sincronizando, titulo: 'Actualizar carpetas y archivos desde Google Drive' },
    '-',
    { texto: 'Ordenar filtros…', icono: ArrowUpDown, alHacer: () => setOrdenando(true) },
  ];

  const vacio = filtrando
    ? { sinResultados: true, busqueda: busqueda || null, alQuitar: quitarFiltros }
    : {
      titulo: 'No hay obras en el tablero',
      texto: esAlmacen ? 'Cuando una obra entre a producción aparecerá aquí.' : traerDesdeOperacion
        ? 'Si falta una obra, actualiza desde Operación o crea un proyecto nuevo.'
        : 'Las obras llegan del Índice de producción. Si falta alguna, tráelas del Índice o crea un proyecto nuevo.',
      accion: esAlmacen ? null : { texto: textoTraer, icono: Database, alHacer: sincronizarSheets },
    };

  return (
    <Pagina titulo="Tablero de producción" densidad="comoda" className="r2-prod-tablero">
      <EncabezadoPagina titulo="Tablero de producción" dato={dato}
        ayuda={esAlmacen ? 'Vista de almacén: solo obras en producción. En el cajón de cada obra puedes marcar manufactura y herrería.' : null}
        masAcciones={masAcciones || []}
        // En celular las secundarias se van al menú «⋯»: ahí el botón va a la vista, corto, junto a «Nuevo»
        secundarias={conSubirArriba && !celular ? [{ texto: 'Subir producción', icono: Upload, alHacer: () => setSubiendoArriba(true) }] : []}
        extra={conSubirArriba && celular
          ? <Boton nivel="contorno" icono={Upload} alHacer={() => setSubiendoArriba(true)} aria-label="Subir producción">Subir</Boton>
          : undefined}
        principal={puedeCrear ? { texto: 'Nuevo proyecto', corto: 'Nuevo', icono: Plus, alHacer: () => setModalOpen(true) } : null} />

      {/* 11-dic-2026 · La consulta y la sección existen solo con la bandera del servidor. */}
      {correccionesTaller && <PropuestasTaller alBuscar={nombre => { setFiltro('todos'); setBusqueda(nombre); }} />}

      {!esAlmacen && proyectos.length > 0 && (
        <TiraFiltrosObras orden={orden} guardar={guardarOrden} personalizado={personalizado} alOrdenOriginal={ordenOriginal}
          filtro={filtro} setFiltro={setFiltro} proyectos={proyectosVisibles} />
      )}
      <BarraFiltros busqueda={{ valor: busqueda, alCambiar: setBusqueda, texto: celular ? 'Buscar obra…' : 'Buscar obra por nombre…', etiqueta: 'Buscar obra por nombre' }}
        activos={filtrando ? 1 : 0} alQuitar={quitarFiltros} resultados={proyectosFiltrados.length}
        vista={celular ? null : <ResumenEtapas estadisticas={estadisticas} />} />

      {loading && proyectos.length === 0 ? (
        <Cargando forma="lista" filas={6} etiqueta="Cargando obras…" />
      ) : sinDatos ? (
        <ErrorCarga mensaje="No se pudo cargar el tablero de producción." alReintentar={cargarDatos} />
      ) : obras.length === 0 ? (
        <Vacio {...vacio} />
      ) : (
        <div className="r2-prod-tarjetas">
          {grupos.filter((g) => g.filas.length > 0).map((g) => (
            <section key={g.id} className={`r2-prod-grupo r2-prod-grupo--${g.id}`} aria-label={g.titulo}>
              <h2 className="r2-prod-grupo-titulo">
                <span className="r2-prod-grupo-punto" aria-hidden="true" />
                {g.titulo}
                <span className="r2-prod-grupo-n">{g.filas.length}</span>
                {g.nota && <span className="r2-prod-grupo-nota">{g.nota}</span>}
              </h2>
              <div className="r2-prod-grupo-lista">
                {g.filas.map(({ p }) => (
                  <article key={p.id} className={clases('r2-prod-tarjeta', p.prioridad === 1 && 'r2-prod-tarjeta--urgente')}>
                    {p.prioridad === 1 && <span className="r2-prod-tarjeta-prioridad">Prioridad urgente</span>}
                    <ProyectoTimeline
                      proyecto={p}
                      onAbrirCarpeta={() => setProyectoCarpeta(p)}
                      onCompletar={esAlmacen ? undefined : completarEtapa}
                      onRegresar={esAlmacen ? undefined : regresarEtapa}
                      // Solo aparece si la instalación de la obra falló (hora en rojo en el calendario)
                      onReabrirManufactura={esAlmacen ? undefined : reabrirManufactura}
                      onCompletarSubEtapa={completarSubEtapa}
                      onTogglePausa={esAlmacen ? undefined : togglePausa}
                      onToggleEtapa={toggleEtapa}
                      // Calidad solo cierra producción: no mueve diseño ni compras
                      etapasPermitidas={esAlmacen ? ['manufactura', 'herreria'] : null}
                    />
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      {celular && !loading && <ResumenEtapas estadisticas={estadisticas} className="r2-prod-resumen--pie" />}

      <CajonNuevoProyecto abierto={modalOpen} alCerrar={() => setModalOpen(false)} onCrear={crearProyecto} />

      {/* TAL-07 (11-dic-2026) · El cajón de arriba recibe las mismas opciones de dibujo que la obra. */}
      {conSubirArriba && (
        <CajonSubirProduccion abierto={subiendoArriba} alCerrar={() => setSubiendoArriba(false)} obras={proyectosVisibles}
          imagenes={subida.imagenes} dibujoApp={subida.dibujoApp}
          maxMB={subida.maxMB} maxArchivos={subida.maxArchivos} alSubir={cargarDatos} />
      )}

      <DialogoOrdenFiltros abierto={ordenando} alCerrar={() => setOrdenando(false)} orden={orden} guardar={guardarOrden}
        personalizado={personalizado} alOrdenOriginal={ordenOriginal} />

      {/* Carpeta de producción de la obra (planos y tickets): la misma pieza y la misma petición de hoy al abrirla */}
      {/* 3-dic · con TALLER_SUBIR_PRODUCCION, al subir producción ahí se vuelve a leer el tablero (marcas de manufactura y herrería) */}
      <ProyectoCarpetaModal isOpen={!!proyectoCarpeta} onClose={() => setProyectoCarpeta(null)} proyecto={proyectoCarpeta}
        onSubido={cargarDatos} />
    </Pagina>
  );
}
