// Rediseño 2 · Gestión · Calendario de instalaciones (/calendario), vista ENCENDIDA.
// Quién: encargados (es su inicio, desde el celular en obra): qué instalo hoy y mañana, a qué hora y con quién. Diseño,
// ventas, almacén y Dirección: qué sale esta semana y qué falló.
// Antes: la primera pantalla era la distribución de equipos y un reloj; hoy quedaba a 1.7 pantallas (4 en celular) y cada
// obra era una columna de 40 px partida letra por letra. Ahora: la semana de hoy a todo lo ancho (escritorio) o la agenda
// de hoy en adelante (celular), equipo con su NOMBRE, la falla con su motivo y la distribución en un cajón.
// 18-dic-2026 (reglas de vista del dueño, las del calendario de Ventas): 4 semanas corridas desde la de hoy, color por tipo de
// trabajo, 2 obras por día y «N más», los meses enmarcados y sin «Hoy» (tocar otra vez la vista regresa a hoy).
// Todo sale de CalendarioPage: los tres meses que ya carga, el cambio de mes (cambiarMes / setMesActual), el sondeo de 2 min,
// la escala guardada y la pantalla completa. Esta vista no pide nada.
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { rolPuedeVer } from '../../components/layout/Sidebar';
import { ChevronLeft, ChevronRight, Users, RefreshCw, Maximize2, ZoomIn, ZoomOut, CalendarDays, Rows3, ExternalLink } from '../../iconos-3g';
import {
  Pagina, EncabezadoPagina, Boton, BotonIcono, Segmentado, FiltroMenu, Tabla,
  Cargando, ErrorCarga, Vacio, TipoTrabajo, useAnchoR2, horaCorta, fechaExacta, plural, clases,
} from '../fundacion';
import ProyectoVentasModal from '../../components/calendario/ProyectoVentasModal';
import SemanaCalendario from './SemanaCalendario';
import VistaCalendarioTv from './VistaCalendarioTv';
import {
  MESES, SEMANAS_A_LA_VISTA, CABEN_POR_DIA, armarDias, diasDeRango, inicioSemana, sumarDias, textoRango, nombreMes, nombresDeMeses, diaLargo, relativoDia,
  minutosDelDia, mismoDia,
} from './calendario';
import { colorRgb, nombreEquipo, mismoTexto, leerPreferencia, guardarPreferencia, motivoError } from './comunes';
import { juntarTaller, esCampo, esTaller, colorTaller, tipoDeTrabajo } from './tallerCalendario';
import { useTallerCalendario } from './useTallerCalendario';
// Junta del 5-dic, n.º 3 · «Solo para ver» (TALLER_CALENDARIO_SOLO_VER, apagada = el encabezado de hoy)
import { useCalendarioSoloVer } from './useCalendarioSoloVer';
import { encabezadoSoloVer } from './soloVer';
import './gestion.css';

const CLAVE_EQUIPOS = 'r2-calendario-equipos';
const CLAVE_VISTA = 'r2-calendario-vista';
const CLAVE_GRUPO = 'r2-calendario-grupo';

export default function VistaCalendario(p) {
  const {
    mesActual, setMesActual, cambiarMes, calendario, calendarioSiguienteMes, calendarioMesAnterior, distribucionEquipos, loading,
    ultimaActualizacion, horaActual, escala, escalaNormal, aumentarEscala, reducirEscala, aumentarEscalaNormal, reducirEscalaNormal,
    mostrarControles, proyectoSeleccionado, setProyectoSeleccionado, modoPantallaCompleta, togglePantallaCompleta, cargarCalendario,
    errorCarga, mesDeHoy,
  } = p;
  // Junta del 5-dic, n.º 3: con TALLER_CALENDARIO_SOLO_VER el encabezado dice que aquí solo se ve (y a administración le da
  // el botón a la agenda de Operación, donde sí se mueve). Solo en los meses que salen de la agenda de Operación
  // (calendario.fuente === 'operacion'); los de la hoja se siguen moviendo en la hoja. Apagada: el encabezado de hoy.
  const soloVer = encabezadoSoloVer(useCalendarioSoloVer(), ExternalLink, calendario?.fuente);
  // Celular y tableta vertical (≤ 860 px): agenda; desde 861 px, la semana en 7 columnas
  const ancho = useAnchoR2();
  const celular = ancho === 'celular' || ancho === 'celular-ancho';
  // «Hoy» sigue al reloj de la página (la pantalla completa se queda prendida todo el día)
  const ahora = horaActual || new Date();
  // 10-dic-2026 · La semana de hoy usa el día de México y su pestaña operativa.
  const diaMexico = mesDeHoy ? new Date(`${mesDeHoy.hoy}T12:00:00`) : ahora;
  const claveHoy = `${diaMexico.getFullYear()}-${diaMexico.getMonth()}-${diaMexico.getDate()}`;
  const hoy = useMemo(() => { const [y, m, d] = claveHoy.split('-').map(Number); return new Date(y, m, d); }, [claveHoy]);
  const [semanas, setSemanas] = useState(0); // semanas desde la de hoy (0 = la de hoy)
  const [vista, setVista] = useState(() => { const v = leerPreferencia(CLAVE_VISTA, null); return v === 'mes' || v === 'semana' ? v : celular ? 'semana' : 'mes'; });
  // 18-dic-2026 · El servidor dice qué le toca a cada puesto: 'equipo' (encargado), 'calendario' (diseño) o 'nada'.
  const alcance = calendario?.alcance || null;
  const [equipoGuardado, setEquipo] = useState(() => {
    const v = leerPreferencia(CLAVE_EQUIPOS, []);
    return Array.isArray(v) && v[0] ? String(v[0]) : '';
  });
  const equipo = alcance ? '' : equipoGuardado;
  // Campo (equipos I–V: instalaciones, mantenimientos y garantías) o Taller (manufactura, herrería y almacén)
  const [grupo, setGrupo] = useState(() => (['campo', 'taller'].includes(leerPreferencia(CLAVE_GRUPO, 'todo')) ? leerPreferencia(CLAVE_GRUPO, 'todo') : 'todo'));
  const elegirGrupo = (v) => { setGrupo(v); guardarPreferencia(CLAVE_GRUPO, v); };
  const [verAnteriores, setVerAnteriores] = useState(false);

  // Los tres meses cargados, en un solo mapa de días (la semana que cruza de mes no se repite), más el taller:
  // entregas de manufactura, soldadura y pintura del panel de producción y los pedidos por llegar (tallerCalendario.js)
  // El mes a la vista puede ser del año que sigue (o del que pasó): en diciembre, ENERO es el de enero próximo.
  // Mientras carga otro mes, los datos que se ven siguen siendo del anterior: manda el mes que dice la respuesta.
  const mesDatos = MESES.includes(String(calendario?.mes || '').toUpperCase()) ? String(calendario.mes).toUpperCase() : mesActual;
  const iActual = MESES.indexOf(mesDatos);
  const anioVisto = hoy.getFullYear() + (hoy.getMonth() >= 9 && iActual <= 2 ? 1 : hoy.getMonth() <= 2 && iActual >= 9 ? -1 : 0);
  const mapaHoja = useMemo(() => armarDias({ actual: calendario, anterior: calendarioMesAnterior, siguiente: calendarioSiguienteMes, mesActual: mesDatos, anio: anioVisto }),
    [calendario, calendarioMesAnterior, calendarioSiguienteMes, mesDatos, anioVisto]);
  const todoElTaller = useTallerCalendario();
  const taller = useMemo(() => (alcance ? [] : todoElTaller), [alcance, todoElTaller]);
  // Un pedido de almacén abre su orden de compra; quien no ve Órdenes de Compra no tiene a dónde ir
  const { user } = useAuth();
  const irA = useNavigate();
  const verOrdenes = rolPuedeVer(user?.rol, '/ordenes-compra');
  const mapa = useMemo(() => juntarTaller(mapaHoja, verOrdenes ? taller
    : taller.map((t) => (t.proyecto.origen === 'compras' ? { ...t, proyecto: { ...t.proyecto, sinAbrir: true } } : t))),
  [mapaHoja, taller, verOrdenes]);

  // Colores de cada equipo (identidad, de la hoja) y lista para el filtro
  const equiposHoja = useMemo(() => distribucionEquipos?.equipos || [], [distribucionEquipos]);
  const colorPorEquipo = useMemo(() => {
    const m = new Map();
    equiposHoja.forEach((e) => { const c = colorRgb(e.color); if (c) { m.set(String(e.tipoEquipo || '').toUpperCase(), c); m.set(String(e.nombre || '').toUpperCase(), c); } });
    return m;
  }, [equiposHoja]);
  const colorDeEquipo = (nombre) => {
    const n = String(nombre || '').toUpperCase();
    // PINTURA viene en blanco en la hoja y SOLDADURA no existe: color fijo para que se vea la barra
    if (n === 'PINTURA' || n === 'SOLDADURA') return colorTaller(n);
    return colorPorEquipo.get(n) || colorTaller(n) || null;
  };
  // El encargado de cada equipo: el primero de su renglón en la distribución
  const encargadoDe = useMemo(() => {
    const m = new Map();
    equiposHoja.forEach((e) => { if (e.integrantes?.[0]) [e.tipoEquipo, e.nombre].filter(Boolean).forEach((n) => m.set(String(n).toUpperCase(), oracionNombre(e.integrantes[0]))); });
    return (nombre) => m.get(String(nombre || '').toUpperCase()) || null;
  }, [equiposHoja]);
  const opcionesEquipo = useMemo(() => {
    const nombres = new Set(equiposHoja.map((e) => String(e.tipoEquipo || e.nombre || '').toUpperCase()).filter(Boolean));
    mapa.forEach((d) => d.proyectos.forEach((x) => { if (x.equipoHora && x.equipoHora !== 'FALLA') nombres.add(String(x.equipoHora).toUpperCase()); }));
    return [...nombres];
  }, [equiposHoja, mapa]);
  // En celular no hay selector de trabajo: se ve todo
  const grupoVisto = celular || alcance ? 'todo' : grupo;
  const deGrupo = (x) => {
    if (grupoVisto === 'todo') return true;
    const e = String(x.equipoHora || '').toUpperCase();
    // La falla sin equipo es de campo (la visita que no se hizo)
    return grupoVisto === 'campo' ? (esCampo(e) || e === 'FALLA' || (!e && !x.virtual)) : esTaller(e);
  };
  const filtro = equipo || grupoVisto !== 'todo' ? (x) => (!equipo || String(x.equipoHora || '').toUpperCase() === equipo) && deGrupo(x) : null;
  const elegirEquipo = (v) => { setEquipo(v); guardarPreferencia(CLAVE_EQUIPOS, v ? [v] : []); };

  // Rango visible: escritorio = la semana (domingo a sábado); celular = de hoy a 6 días después (agenda de obra)
  // «4 semanas» = 28 días desde el domingo, en los dos.
  const baseDe = (v) => (celular && v !== 'mes' ? hoy : inicioSemana(hoy));
  const cuantos = vista === 'mes' ? 7 * SEMANAS_A_LA_VISTA : 7;
  const inicio = sumarDias(baseDe(vista), semanas * 7);
  const fin = sumarDias(inicio, cuantos - 1);
  const dias = diasDeRango(mapa, inicio, cuantos);
  const enHoy = semanas === 0;

  // Mover la semana usa el MISMO cambio de mes de la página cuando la semana es de otro mes (así se cargan sus datos)
  const mesDeRango = (desde) => sumarDias(desde, 3).getMonth();
  const seguirMes = (indice) => {
    const actual = MESES.indexOf(mesActual);
    if (indice === actual) return;
    if (indice === (actual + 1) % 12) cambiarMes(1);
    else if (indice === (actual + 11) % 12) cambiarMes(-1);
    else setMesActual(MESES[indice]);
  };
  const irSemana = (delta) => {
    const n = semanas + delta;
    setSemanas(n);
    setVerAnteriores(false);
    seguirMes(mesDeRango(sumarDias(baseDe(vista), n * 7)));
  };
  // 10-dic-2026 · Al volver a hoy, se retoma el mes automático.
  const irHoy = (v = vista) => {
    setSemanas(0);
    setVerAnteriores(false);
    if (mesDeHoy) setMesActual(null);
    else seguirMes(mesDeRango(baseDe(v)));
  };
  // Al cambiar de vista se conserva la semana que se estaba viendo; tocar otra vez la misma vista regresa a hoy.
  const cambiarVista = (v) => {
    if (v === vista) { irHoy(); return; }
    setVista(v);
    guardarPreferencia(CLAVE_VISTA, v);
    seguirMes(mesDeRango(sumarDias(baseDe(v), semanas * 7)));
  };

  // Del mes a la semana de ese día (al tocar el número del día o «N más»)
  const verSemanaDe = (fecha) => {
    setVista('semana');
    guardarPreferencia(CLAVE_VISTA, 'semana');
    setVerAnteriores(false);
    setSemanas(Math.round((inicioSemana(fecha) - inicioSemana(hoy)) / (7 * 86400000)));
    seguirMes(mesDeRango(inicioSemana(fecha)));
  };

  // Obra de la hoja o entrega de taller (manufactura, soldadura, pintura): ventas y producción del proyecto.
  // Pedido de almacén: su orden de compra.
  const abrir = (proyecto, dia) => {
    if (!proyecto || proyecto.sinAbrir) return;
    if (proyecto.origen === 'compras') { irA(`/ordenes-compra?orden=${encodeURIComponent(proyecto.folio)}`); return; }
    setProyectoSeleccionado({ proyecto, dia: dia.numero, mes: dia.mesTab || mesActual });
  };

  const totalSemana = dias.reduce((n, d) => n + d.proyectos.filter((x) => (filtro ? filtro(x) : true)).length, 0);
  const fallas = dias.reduce((n, d) => n + d.proyectos.filter((x) => x.equipoHora === 'FALLA').length, 0);
  const datoEncabezado = loading && calendario ? 'Actualizando…' : ultimaActualizacion ? `datos de las ${horaCorta(ultimaActualizacion)}` : undefined;

  const masAcciones = [
    celular && { texto: vista === 'mes' ? 'Ver por semana' : 'Ver 4 semanas', icono: vista === 'mes' ? CalendarDays : Rows3, alHacer: () => cambiarVista(vista === 'mes' ? 'semana' : 'mes') },
    !enHoy && celular && { texto: 'Regresar a hoy', icono: CalendarDays, alHacer: () => irHoy() },
    { texto: 'Actualizar', icono: RefreshCw, alHacer: () => cargarCalendario(true) },
    { texto: 'Pantalla completa', icono: Maximize2, alHacer: togglePantallaCompleta },
    '-',
    { texto: `Letra más grande (${escalaNormal}%)`, icono: ZoomIn, alHacer: aumentarEscalaNormal, deshabilitado: escalaNormal >= 150, motivo: 'Ya está en el máximo' },
    { texto: 'Letra más chica', icono: ZoomOut, alHacer: reducirEscalaNormal, deshabilitado: escalaNormal <= 50, motivo: 'Ya está en el mínimo' },
  ];

  const modal = (
    <ProyectoVentasModal
      isOpen={!!proyectoSeleccionado}
      onClose={() => setProyectoSeleccionado(null)}
      proyecto={proyectoSeleccionado?.proyecto}
      mes={proyectoSeleccionado?.mes}
      dia={proyectoSeleccionado?.dia}
    />
  );

  // ───── Pantalla completa: la variante «de lejos» ─────
  if (modoPantallaCompleta) {
    return (
      <>
        <VistaCalendarioTv mapa={mapa} hoy={hoy} horaActual={horaActual} mesActual={mesActual} calendario={calendario}
          equipos={equiposHoja} colorDeEquipo={colorDeEquipo} escala={escala} aumentarEscala={aumentarEscala} reducirEscala={reducirEscala}
          mostrarControles={mostrarControles} togglePantallaCompleta={togglePantallaCompleta} alAbrir={abrir} />
        {modal}
      </>
    );
  }

  // ───── Barra: los meses a la vista, enmarcados; las flechas mueven una semana ─────
  const barra = (
    <div className="r2g-cal-barra">
      <div className="r2g-cal-nav" role="group" aria-label="Cambiar de semana">
        <BotonIcono icono={ChevronLeft} etiqueta="Semana anterior" alHacer={() => irSemana(-1)} nivel="contorno" />
        <h2 className="r2g-cal-rango" aria-live="polite">
          <span className="r2g-cal-meses">{nombresDeMeses(inicio, fin)}</span>
          <span className="r2g-cal-fechas">del {textoRango(inicio, fin)}</span>
        </h2>
        <BotonIcono icono={ChevronRight} etiqueta="Semana siguiente" alHacer={() => irSemana(1)} nivel="contorno" />
      </div>
      {!celular && (
        <div className="r2g-cal-derecha">
          {!alcance && <FiltroMenu etiqueta="Equipo" valor={equipo} alCambiar={elegirEquipo}
            opciones={[{ valor: '', texto: 'Todos' }, ...opcionesEquipo.map((e) => ({ valor: e, texto: nombreEquipo(e) }))]} />}
          {!alcance && <Segmentado etiqueta="Trabajo" valor={grupo} alCambiar={elegirGrupo}
            opciones={[{ valor: 'todo', texto: 'Todo' }, { valor: 'campo', texto: 'Instalaciones' }, { valor: 'taller', texto: 'Taller' }]} />}
          <Segmentado etiqueta="Ver por" valor={vista} alCambiar={cambiarVista}
            opciones={[{ valor: 'mes', texto: '4 semanas' }, { valor: 'semana', texto: 'Semana' }]} />
        </div>
      )}
    </div>
  );

  const chips = celular && !alcance && opcionesEquipo.length > 0 && (
    <div className="r2g-chips" role="radiogroup" aria-label="Ver las obras de un equipo">
      {[{ valor: '', texto: 'Todos' }, ...opcionesEquipo.map((e) => ({ valor: e, texto: nombreEquipo(e) }))].map((o) => (
        <button key={o.valor || 'todos'} type="button" role="radio" aria-checked={equipo === o.valor}
          className={clases('r2-filtro r2-chip', equipo === o.valor && 'r2-filtro--puesto')} onClick={() => elegirEquipo(o.valor)}>
          {o.texto}
        </button>
      ))}
    </div>
  );

  // ───── Cuerpo ─────
  let cuerpo;
  if (!calendario && loading) {
    cuerpo = celular ? <Cargando forma="lista" filas={6} etiqueta="Cargando el calendario…" /> : <EsqueletoSemana />;
  } else if (!calendario && errorCarga) {
    cuerpo = <ErrorCarga mensaje="No se pudo cargar el calendario." motivo={motivoError(errorCarga)} alReintentar={() => cargarCalendario(false)} />;
  } else if (!calendario) {
    cuerpo = <Vacio icono={CalendarDays} titulo="El calendario de este mes no tiene semanas" texto="Cuando se capturen las obras del mes en la hoja del CALENDARIO aparecerán aquí." />;
  } else if (alcance === 'nada') {
    cuerpo = <Vacio icono={CalendarDays} titulo="No hay obras para mostrar" texto={calendario.aviso} />;
  } else if (vista === 'mes' && !celular) {
    cuerpo = (
      <div className="r2g-semana-marco" style={escalaNormal !== 100 ? { zoom: escalaNormal / 100 } : undefined}>
        <MesCalendario dias={dias} etiqueta={`Calendario del ${textoRango(inicio, fin)}`} hoy={hoy} filtro={filtro} abrir={abrir} encargadoDe={encargadoDe} alVerSemana={verSemanaDe} />
      </div>
    );
  } else if (vista === 'mes') {
    cuerpo = <AgendaMes dias={dias} rango={`del ${textoRango(inicio, fin)}`} hoy={hoy} filtro={filtro} abrir={abrir} encargadoDe={encargadoDe} equipo={equipo} quitarFiltro={() => elegirEquipo('')} />;
  } else if (celular) {
    // Agenda: de hoy en adelante arriba; los días ya pasados de la semana no aplican (el rango empieza hoy)
    const conObras = dias.filter((d) => d.proyectos.some((x) => (filtro ? filtro(x) : true)));
    cuerpo = (
      <>
        <SemanaCalendario variante="celular" dias={dias} hoy={hoy} alAbrir={abrir} encargadoDe={encargadoDe} filtro={filtro}
          textoVacio={equipo ? `Sin obras de ${nombreEquipo(equipo)}` : 'Sin obras'} etiqueta={`Obras del ${textoRango(inicio, fin)}`} />
        {equipo && conObras.length === 0 && (
          <Vacio sinResultados titulo={`${nombreEquipo(equipo)} no tiene obras del ${textoRango(inicio, fin)}`} alQuitar={() => elegirEquipo('')} compacto />
        )}
        {enHoy && (
          <div className="r2g-anteriores">
            {verAnteriores ? (
              <>
                <SemanaCalendario variante="celular" dias={diasDeRango(mapa, sumarDias(hoy, -7), 7)} hoy={hoy} alAbrir={abrir}
                  encargadoDe={encargadoDe} filtro={filtro} etiqueta="Obras de los 7 días anteriores" />
                <Boton nivel="fantasma" anchoCompleto alHacer={() => setVerAnteriores(false)}>Ocultar los días anteriores</Boton>
              </>
            ) : (
              <Boton nivel="fantasma" anchoCompleto alHacer={() => setVerAnteriores(true)}>Ver los 7 días anteriores</Boton>
            )}
          </div>
        )}
      </>
    );
  } else {
    cuerpo = (
      <div className="r2g-semana-marco" style={escalaNormal !== 100 ? { zoom: escalaNormal / 100 } : undefined}>
        <SemanaCalendario variante="oficina" dias={dias} hoy={hoy} alAbrir={abrir} encargadoDe={encargadoDe} filtro={filtro}
          textoVacio={equipo ? 'Sin obras de ese equipo' : 'Sin obras'} etiqueta={`Obras de la semana del ${textoRango(inicio, fin)}`} />
      </div>
    );
  }

  const resumen = calendario && vista === 'semana' ? (
    <p className="r2g-cal-resumen">
      {plural(totalSemana, 'obra', 'obras')}{equipo ? ` de ${nombreEquipo(equipo)}` : ''}{celular ? ' en estos 7 días' : ' esta semana'}
      {fallas > 0 && !equipo && <> · <span className="r2-tono--mal"><b>{plural(fallas, 'falla', 'fallas')}</b></span></>}
    </p>
  ) : null;

  return (
    <Pagina titulo="Calendario" densidad="comoda" className="r2g-pagina r2g-pagina-calendario">
      <EncabezadoPagina titulo="Calendario" dato={datoEncabezado} masAcciones={masAcciones} {...soloVer} />
      {ultimaActualizacion && <span className="r2-solo-lectores">Datos de {fechaExacta(ultimaActualizacion)}</span>}
      <DistribucionEquipos equipos={equiposHoja} mes={nombreMes(distribucionEquipos?.mes || mesActual)}
        equipoElegido={equipo} alElegir={alcance ? null : (e) => elegirEquipo(equipo === e ? '' : e)} titulo={alcance === 'equipo' ? 'Tu equipo' : undefined} />
      {barra}
      {chips}
      {resumen}
      {cuerpo}

      {modal}
    </Pagina>
  );
}

// Esqueleto con la forma real: 7 columnas con bloques de obra
function EsqueletoSemana() {
  return (
    <div className="r2g-semana r2g-semana--esqueleto" role="status" aria-busy="true">
      <span className="r2-solo-lectores">Cargando el calendario…</span>
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="r2g-dia">
          <div className="r2g-dia-cab"><span className="r2-hueso" style={{ width: '50%' }} /></div>
          {Array.from({ length: (i % 3) + 1 }, (_, j) => (
            <div key={j} className="r2g-esqueleto-obra">
              <span className="r2-hueso" style={{ width: '40%' }} />
              <span className="r2-hueso" style={{ width: '90%' }} />
              <span className="r2-hueso r2-hueso--tenue" style={{ width: '60%' }} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// 4 semanas en escritorio: cuadrícula de domingo a sábado, cada obra con su hora, su nombre y su encargado
const DIAS_SEMANA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

function MesCalendario({ dias, etiqueta, hoy, filtro, abrir, encargadoDe, alVerSemana }) {
  return (
    <div className="r2g-mes" role="grid" aria-label={etiqueta}>
      <div className="r2g-mes-cab" role="row">
        {DIAS_SEMANA.map((n) => <div key={n} role="columnheader" className="r2g-mes-cab-dia">{n}</div>)}
      </div>
      <div className="r2g-mes-cuerpo" style={{ gridTemplateRows: `repeat(${dias.length / 7}, minmax(132px, auto))` }}>
        {dias.map((d) => {
          const esHoy = mismoDia(d.fecha, hoy);
          const obras = d.proyectos.filter((x) => (filtro ? filtro(x) : true)).sort((a, b) => minutosDelDia(a.hora) - minutosDelDia(b.hora));
          const vistas = obras.slice(0, CABEN_POR_DIA);
          const sobran = obras.length - vistas.length;
          return (
            <div key={d.clave} role="gridcell" className={clases('r2g-mes-dia', esHoy && 'r2g-mes-dia--hoy', d.asueto && 'r2g-mes-dia--asueto', d.fecha.getDay() === 0 && 'r2g-mes-dia--finde')}
              aria-label={`${diaLargo(d.fecha)}${esHoy ? ', hoy' : ''}: ${plural(obras.length, 'obra', 'obras')}`}>
              <div className="r2g-mes-dia-cab">
                <button type="button" className="r2g-mes-num" onClick={() => alVerSemana(d.fecha)} title="Ver esta semana">{d.fecha.getDate() === 1 ? diaLargo(d.fecha).split(' ').slice(1).join(' ') : d.fecha.getDate()}</button>
                {d.asueto && <span className="r2g-asueto">Asueto</span>}
                {sobran > 0 && <button type="button" className="r2g-mes-mas" onClick={() => alVerSemana(d.fecha)} aria-label={`Ver ${sobran} más del ${diaLargo(d.fecha)}`}>{sobran} más</button>}
              </div>
              <ul className="r2g-mes-obras">
                {vistas.map((x, i) => {
                  const falla = x.equipoHora === 'FALLA';
                  const quien = falla ? '' : encargadoDe(x.equipoHora) || nombreEquipo(x.equipoHora);
                  const ComoEvento = x.sinAbrir ? 'div' : 'button';
                  return (
                    <li key={`${d.clave}-${i}`}>
                      <ComoEvento type={x.sinAbrir ? undefined : 'button'} className={clases('r2g-evento', `r2g-t--${tipoDeTrabajo(x)}`, falla && 'r2g-evento--falla', x.sinAbrir && 'r2g-evento--taller')}
                        onClick={x.sinAbrir ? undefined : () => abrir(x, d)} title={[x.hora, x.nombre, x.etiqueta, falla ? `Falla${x.nota ? `: ${x.nota}` : ''}` : nombreEquipo(x.equipoHora)].filter(Boolean).join(' · ')}>
                        <span className="r2g-evento-nombre">
                          {falla && <b className="r2g-evento-falla">Falla · </b>}
                          {x.hora && <b className="r2g-evento-hora">{x.hora} </b>}
                          {x.nombre}
                        </span>
                        {quien && <span className="r2g-evento-quien">{quien}</span>}
                      </ComoEvento>
                    </li>
                  );
                })}
              </ul>
              {d.sinDatos && <p className="r2g-mes-sin">Sin cargar</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// 4 semanas en celular: lista por día (solo los días con obras), una tabla con un grupo por día
function AgendaMes({ dias, rango, hoy, filtro, abrir, encargadoDe, equipo, quitarFiltro }) {
  const grupos = dias.map((d) => {
    const filas = d.proyectos.filter((x) => (filtro ? filtro(x) : true))
      .map((x, i) => ({ ...x, _clave: `${d.clave}-${i}`, _dia: d }))
      .sort((a, b) => minutosDelDia(a.hora) - minutosDelDia(b.hora));
    const rel = relativoDia(d.fecha, hoy);
    const titulo = `${rel ? `${rel} · ` : ''}${diaLargo(d.fecha).replace(/^./, (c) => c.toUpperCase())}${d.asueto ? ' · asueto' : ''}`;
    return { id: d.clave, titulo, filas };
  });
  const total = grupos.reduce((n, g) => n + g.filas.length, 0);
  const columnas = [
    { id: 'hora', titulo: 'Hora', ancho: '80px', celda: (x) => <span className="r2g-num-fuerte">{x.hora || '—'}</span> },
    {
      id: 'obra', titulo: 'Obra',
      celda: (x) => (
        <span className="r2g-celda-doble">
          <span className="r2g-fuerte">{x.nombre}</span>
          {x.cliente && !mismoTexto(x.cliente, x.nombre) && <span className="r2g-sec">{x.cliente}</span>}
        </span>
      ),
    },
    {
      id: 'equipo', titulo: 'Equipo', ancho: '170px',
      celda: (x) => (x.equipoHora === 'FALLA' ? <span className="r2-tono--mal r2g-fuerte">Falla</span> : (
        <span className="r2g-equipo">
          <span className={`r2g-punto r2g-t--${tipoDeTrabajo(x)}`} aria-hidden="true" />
          {[nombreEquipo(x.equipoHora), encargadoDe(x.equipoHora)].filter(Boolean).join(' · ')}
        </span>
      )),
    },
    { id: 'tipo', titulo: 'Tipo', ancho: '150px', ocultarEn: 'tableta', celda: (x) => (['MANTENIMIENTO', 'GARANTIA'].includes(String(x.tipoProyecto).toUpperCase()) ? <TipoTrabajo tipo={x.tipoProyecto} /> : <span className="r2g-sec">Instalación</span>) },
    { id: 'nota', titulo: 'Nota', ocultarEn: 'celular-ancho', celda: (x) => (x.nota ? <span className={clases('r2g-sec', x.equipoHora === 'FALLA' && 'r2-tono--mal')}>{x.nota}</span> : '') },
  ];
  return (
    <Tabla etiqueta={`Obras ${rango}`} clave="_clave" columnas={columnas} grupos={grupos} densidad="compacta"
      alAbrir={(x) => abrir(x, x._dia)} etiquetaAbrir={(x) => `${x.nombre}: ver la carpeta de ventas`}
      filaCelular={(x) => ({
        principal: x.nombre,
        secundario: [x.hora, x.equipoHora === 'FALLA' ? `Falla${x.nota ? `: ${x.nota}` : ''}` : nombreEquipo(x.equipoHora), x.cliente && !mismoTexto(x.cliente, x.nombre) ? x.cliente : null].filter(Boolean).join(' · '),
        derecha: mismoDia(x._dia.fecha, hoy) ? 'Hoy' : null,
      })}
      vacio={total === 0 && equipo
        ? { sinResultados: true, titulo: `${nombreEquipo(equipo)} no tiene obras ${rango}`, alQuitar: quitarFiltro }
        : { titulo: `No hay obras ${rango}`, texto: 'Cuando se capturen en la hoja del CALENDARIO aparecerán aquí.' }} />
  );
}

// Distribución de equipos del mes, siempre visible arriba (a pedido del usuario, 19-oct-2026). Tocar un equipo filtra sus obras.
function DistribucionEquipos({ equipos, mes, equipoElegido, alElegir, titulo = 'Distribución de equipos' }) {
  if (!equipos.length) return null;
  return (
    <section className="r2g-distribucion" aria-label={`${titulo} de ${mes.toLowerCase()}`}>
      <h2 className="r2g-distribucion-titulo"><Users size={16} aria-hidden="true" />{titulo} · {mes}</h2>
      <ul className="r2g-distribucion-lista">
        {equipos.map((e, i) => {
          const clave = String(e.tipoEquipo || e.nombre || '').toUpperCase();
          const [responsable, ...resto] = e.integrantes || [];
          const puesto = equipoElegido === clave;
          const Como = alElegir ? 'button' : 'div'; // el encargado solo tiene el suyo: no hay qué filtrar
          return (
            <li key={`${clave}-${i}`}>
              <Como type={alElegir ? 'button' : undefined} className={clases('r2g-distribucion-equipo', puesto && 'r2g-distribucion-equipo--puesto')}
                onClick={alElegir ? () => alElegir(clave) : undefined} aria-pressed={alElegir ? puesto : undefined} title={!alElegir ? undefined : puesto ? 'Ver todos los equipos' : 'Ver solo las obras de este equipo'}>
                <span className="r2g-distribucion-nombre">{nombreEquipo(e.nombre)}</span>
                {responsable && <span className="r2g-distribucion-resp">{oracionNombre(responsable)}</span>}
                {resto.length > 0 && <span className="r2g-distribucion-gente">{resto.map(oracionNombre).join(', ')}</span>}
              </Como>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Nombres de personas de la hoja («TADEO RIVAS» → «Tadeo Rivas»)
const oracionNombre = (t) => String(t || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
