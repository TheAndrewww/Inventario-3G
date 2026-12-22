// Rediseño 2 · armazón encendido (DISENO-v2 §3.1 y §5.0). Lo monta DashboardLayout solo con el diseño encendido
// (apagado sigue el de siempre). Mismas rutas y mismos permisos (todo sale de ALL_MENU_ITEMS por medio de menuR2).
//
// - Riel por áreas (264 px; 72 px de 861 a 1200 px; cajón «Más» en celular), Compras y Tickets como una sola entrada.
// - Barra superior con el área y las secciones (72 px) o el nombre de la pantalla en celular (56 px).
// - Barra inferior por rol en celular.
// - Las pantallas que ya son vista nueva empiezan con <Pagina> y avisan aquí: su zona de contenido va limpia. Las que todavía
//   no se rediseñan se ven como hoy encendido (zona heredada g3-zona) y, si son de Tickets o Compras, el armazón les pinta
//   sus pestañas de sección para que no se pierda la navegación.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
// 14-dic-2026 · La barra recibe también las pestañas de las vistas heredadas.
import { createPortal } from 'react-dom';
import { observarPestanaActiva } from '../acomodarActiva';
import { useAnchoR2 } from '../useDiseno3G';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../../../context/AuthContext';
import { ContextoArmazon } from '../contexto';
import { Riel } from './Riel';
import { BarraSuperior } from './BarraSuperior';
import { BarraInferior } from './BarraInferior';
import {
  rielR2, areaDeRuta, tituloDeRutaR2, inferiorR2, inicioDeRol, pestanasDeRuta, rutaDeMenuR2,
  claveOcultosG3, claveOrdenG3, guardarSubOrdenG3, EVENTO_SUBORDEN_G3, heredarAjustesDelMenu, EVENTO_PANEL_CALIDAD,
} from './menuR2';
import { ROLES_CALIDAD, usePanelCalidad } from '../../calidad/usePanelCalidad';
// 10-dic-2026 · La barra del celular distingue Calidad cuando abre el Tablero desde esa liga.
import { RUTA_CALIDAD_OBRA } from '../../../diseno-3g/menuPlanta';
// 28-nov · Vista única: con PLANTA_VISTA_UNICA encendida para el rol, «Inicio» va primero en el riel y el logo lleva ahí.
// Apagada (o mientras se pregunta), el riel y el logo son los de siempre.
import { House } from '../../../iconos-3g';
import { useVistaUnica } from '../../inicio/useVistaUnica';
import { grupoInicioRiel, RUTA_INICIO } from '../../inicio/vistaUnica';
import { MENU_GRUPOS } from '../../../components/layout/Sidebar';
import { clases } from '../formato';
// 11-dic-2026 · El riel consulta el permiso de Almacén desde la sesión.
import { usePermisosAlmacen } from '../../gestion/usePermisosAlmacen';
// 12-dic-2026 · En el marco el Inicio lleva las barras y recibe el título y la sesión.
import { pestanasDeSeccion } from '../../../diseno-3g/menuPlanta';
import { marco } from '../../../marco/enMarco.js';
import { personaDeSesion, rutaConMarco, tokenVencido } from '../../../marco/protocolo.js';
// 12-dic-2026 · El marco pide al servidor que confirme la sesión antes de avisar listo.
import authService from '../../../services/auth.service';
import { vencerSesionMarco } from '../../../services/api.js';

const leerJSON = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? def; } catch { return def; } };
const guardarJSON = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

export default function Armazon() {
  const { pathname, search } = useLocation();
  const navegar = useNavigate();
  const { user, logout, menuTaller, salidaSinTicket } = useAuth();
  const [abierto, setAbierto] = useState(false);
  const [editando, setEditando] = useState(false);
  // 14-dic-2026 · Comparte el nodo de la barra con cada encabezado de sección.
  const [ranuraBarra, setRanuraBarra] = useState(null);
  const refPestanas = useRef(null);
  const ancho = useAnchoR2();
  // La primera vez se heredan los paneles ocultos y el orden del menú de siempre (una vez por usuario y navegador)
  const [ocultos, setOcultos] = useState(() => { heredarAjustesDelMenu(user?.id); return new Set(leerJSON(claveOcultosG3(user?.id), [])); });
  const [orden, setOrden] = useState(() => leerJSON(claveOrdenG3(user?.id), []));
  const [versionSub, setVersionSub] = useState(0);
  // 12-dic-2026 · Los dos armazones reciben el título y el menú de la misma manera.
  const { paginas, registrarPagina } = useRegistroPagina();
  const arrastre = useRef(null);

  useEffect(() => { heredarAjustesDelMenu(user?.id); setOcultos(new Set(leerJSON(claveOcultosG3(user?.id), []))); setOrden(leerJSON(claveOrdenG3(user?.id), [])); }, [user?.id]);
  useEffect(() => {
    const alCambiar = () => setVersionSub((v) => v + 1);
    window.addEventListener(EVENTO_SUBORDEN_G3, alCambiar);
    // 28-oct · el panel de calidad se enciende o apaga: «Tabletas de calidad» entra o sale del riel
    window.addEventListener(EVENTO_PANEL_CALIDAD, alCambiar);
    return () => {
      window.removeEventListener(EVENTO_SUBORDEN_G3, alCambiar);
      window.removeEventListener(EVENTO_PANEL_CALIDAD, alCambiar);
    };
  }, []);
  // Pregunta una vez si el panel de calidad está encendido (solo administración y almacén; apagado no cambia nada)
  const panelCalidad = usePanelCalidad();
  const vistaUnica = useVistaUnica();
  // 11-dic-2026 · Comparte la consulta con Renta y el Tablero de producción.
  const estadoAlmacen = usePermisosAlmacen(user);
  useEffect(() => { setAbierto(false); }, [pathname]);

  // 10-dic-2026 · Encabezados, Inicio y riel pintan el mismo menú y respetan el panel de Calidad.
  const calidad = !!panelCalidad.activo && ROLES_CALIDAD.includes(user?.rol);
  // 12-dic-2026 · El permiso de Almacén llega a Inicio y a las pestañas, y la salida se muestra aunque el menú limpio esté apagado.
  const menu = useMenuArmazon(menuTaller, calidad, estadoAlmacen, salidaSinTicket);
  const rutaMenu = rutaDeMenuR2(pathname, search, menu);
  // 14-dic-2026 · Expone la misma ranura a las páginas que pintan sus propias pestañas.
  const contexto = useMemo(() => ({ usuario: user, registrarPagina, menu, ranuraBarra }), [user, registrarPagina, menu, ranuraBarra]);

  const grupos = useMemo(() => {
    const riel = rielR2(user?.rol, user?.id, ocultos, menu).map((g) => {
      const pos = (it) => { const i = orden.indexOf(it.clave); return i === -1 ? 999 : i; };
      return { ...g, items: [...g.items].sort((a, b) => pos(a) - pos(b) || g.items.indexOf(a) - g.items.indexOf(b)) };
    });
    return vistaUnica.activo ? [grupoInicioRiel(House, ocultos), ...riel] : riel;
  }, [user?.rol, user?.id, ocultos, orden, versionSub, vistaUnica.activo, menu]); // eslint-disable-line react-hooks/exhaustive-deps

  const inicio = vistaUnica.activo ? RUTA_INICIO : inicioDeRol(user?.rol);
  const area = areaDeRuta(grupos, rutaMenu);
  const tituloPagina = paginas.length ? paginas[paginas.length - 1].titulo : null;
  // 10-dic-2026 · El celular muestra los mismos nombres que las pestañas nuevas.
  const tituloMenu = rutaMenu === RUTA_CALIDAD_OBRA ? 'Calidad de la obra' : menu?.activo && pathname === '/reportes' ? 'Consumo' : null;
  const titulo = tituloMenu || tituloPagina || tituloDeRutaR2(pathname);
  const destinos = inferiorR2(user?.rol, grupos, menu);
  const heredada = paginas.length === 0;
  const seccion = heredada ? pestanasDeRuta(rutaMenu, user?.rol, user?.id, menu) : null;
  // 14-dic-2026 · En escritorio la pestaña heredada activa se mantiene a la vista dentro de la barra.
  const enBarra = (ancho === 'tableta' || ancho === 'escritorio') && ranuraBarra;
  const conPestanas = seccion?.pestanas.length > 1;
  useEffect(() => {
    if (enBarra && conPestanas) return observarPestanaActiva(refPestanas.current);
  }, [enBarra, conPestanas, rutaMenu]);

  const alternarOculto = (clave) => setOcultos((prev) => {
    const n = new Set(prev);
    // Compras y Tickets son una sola entrada, pero también se ven ocultas cuando lo están todas las pestañas que el rol ve
    // (así las deja la herencia del menú de siempre: Compras guarda las cinco y Tickets, si el rol solo ve una o dos, esas
    // rutas). «Mostrar» la destapa completa; si no, el ojo no la podría regresar.
    // 10-dic-2026 · Mostrar una sección nueva también destapa sus pestañas.
    const seccionDeSiempre = (clave === 'compras' || clave === 'tickets') && grupos.flatMap((g) => g.items).find((it) => it.clave === clave);
    const seccion = seccionDeSiempre || (menu?.activo && grupos.flatMap((g) => g.items).find((it) => it.seccion === clave));
    if (seccion && seccion.oculto) { n.delete(clave); seccion.rutas.forEach((r) => n.delete(r)); }
    else if (n.has(clave)) n.delete(clave); else n.add(clave);
    guardarJSON(claveOcultosG3(user?.id), [...n]);
    return n;
  });
  const mostrarTodos = () => { guardarJSON(claveOcultosG3(user?.id), null); setOcultos(new Set()); };
  const ordenOriginal = () => { guardarJSON(claveOrdenG3(user?.id), null); setOrden([]); guardarSubOrdenG3(user?.id, 'compras', null); };
  const alArrastrar = (e, grupo, clave) => {
    arrastre.current = { grupo, clave };
    try { e.dataTransfer.setData('text/plain', clave); } catch { /* nada */ }
  };
  const alSoltar = (grupo, destino) => {
    const origen = arrastre.current;
    arrastre.current = null;
    if (!origen || origen.grupo !== grupo.id || origen.clave === destino) return;
    const claves = grupo.items.map((i) => i.clave);
    const [movida] = claves.splice(claves.indexOf(origen.clave), 1);
    claves.splice(claves.indexOf(destino), 0, movida);
    if (grupo.id === 'compras:sub') {
      // Orden de las pestañas de Compras, en la clave propia del diseño nuevo (la misma de hoy encendido)
      guardarSubOrdenG3(user?.id, 'compras', [...claves, ...MENU_GRUPOS.compras.orden.filter((p) => !claves.includes(p))]);
      return;
    }
    const nuevo = [...orden.filter((c) => !claves.includes(c)), ...claves];
    guardarJSON(claveOrdenG3(user?.id), nuevo);
    setOrden(nuevo);
  };
  // Cerrar sesión desde el cajón «Más» (lo mismo que hace Mi perfil)
  const cerrarSesion = () => {
    logout();
    toast.success('Sesión cerrada correctamente');
    navegar('/login');
  };

  // 14-dic-2026 · Las dos ubicaciones conservan los enlaces y la etiqueta de la sección.
  const pestanas = conPestanas && (
    <nav ref={refPestanas} className={clases('r2-pestanas', enBarra ? 'r2-pestanas--barra' : 'r2-pestanas--heredadas')}
      aria-label={`Pantallas de ${seccion.titulo.toLowerCase()}`}>
      {seccion.pestanas.map((p) => (
        <Link key={p.ruta} to={p.ruta} className="r2-pestana" aria-current={p.activa ? 'page' : undefined}>{p.texto}</Link>
      ))}
    </nav>
  );
  return (
    <ContextoArmazon.Provider value={contexto}>
      {/* 14-dic-2026 · Los dos planos comparten una sola capa detrás de la oficina. */}
      <div className="r2-marco g3-fondo-planos">
        <a href="#r2-contenido" className="r2-saltar">Saltar al contenido</a>
        <Riel grupos={grupos} rutaActual={rutaMenu} usuario={user} inicio={inicio}
          abierto={abierto} alAbrir={() => setAbierto(true)} alCerrar={() => { setAbierto(false); setEditando(false); }}
          editando={editando} alEditar={() => setEditando(true)} alTerminarEdicion={() => setEditando(false)}
          alternarOculto={alternarOculto} mostrarTodos={mostrarTodos} ordenOriginal={ordenOriginal} hayOcultos={ocultos.size > 0}
          alArrastrar={alArrastrar} alSoltar={alSoltar} alCerrarSesion={cerrarSesion} />
        <div className="r2-columna">
          {/* 14-dic-2026 · En celular la navegación heredada sigue debajo de la barra. */}
          <BarraSuperior area={area} titulo={titulo} usuario={user} inicio={inicio} alMontarRanura={setRanuraBarra} />
          {pestanas && (enBarra ? createPortal(pestanas, ranuraBarra) : pestanas)}
          <main id="r2-contenido" tabIndex={-1} className={clases('r2-contenido', heredada && 'g3-zona r2-contenido--heredado')}>
            <Outlet />
          </main>
        </div>
        <BarraInferior destinos={destinos} rutaActual={rutaMenu} masAbierto={abierto} alMas={() => setAbierto(true)} />
      </div>
    </ContextoArmazon.Provider>
  );
}

// 12-dic-2026 · Las páginas se registran con cualquiera de los dos armazones.
function useRegistroPagina() {
  const [paginas, setPaginas] = useState([]);
  const registrarPagina = useCallback((titulo) => {
    const marca = { titulo };
    setPaginas((p) => [...p, marca]);
    return () => setPaginas((p) => p.filter((x) => x !== marca));
  }, []);
  return { paginas, registrarPagina };
}

// 12-dic-2026 · El menú conserva sus permisos y preferencias en el marco.
function useMenuArmazon(menuTaller, calidad, estadoAlmacen, salidaSinTicket) {
  return useMemo(() => {
    const menuDeSiempre = menuTaller?.activo ? { ...menuTaller, calidad } : undefined;
    const conAlmacen = estadoAlmacen?.activo ? { ...menuDeSiempre, estadoAlmacen } : menuDeSiempre;
    return salidaSinTicket?.activo ? { ...conAlmacen, salidaSinTicket: true } : conAlmacen;
  }, [menuTaller, calidad, estadoAlmacen, salidaSinTicket]);
}

// 12-dic-2026 · En el panel, Taller aporta las pestañas de producción y el contenido.
export function ArmazonMarco() {
  const { user, menuTaller, salidaSinTicket } = useAuth();
  const { pathname } = useLocation();
  const { paginas, registrarPagina } = useRegistroPagina();
  const panelCalidad = usePanelCalidad();
  const estadoAlmacen = usePermisosAlmacen(user);
  const calidad = !!panelCalidad.activo && ROLES_CALIDAD.includes(user?.rol);
  const menu = useMenuArmazon(menuTaller, calidad, estadoAlmacen, salidaSinTicket);
  const contexto = useMemo(() => ({ usuario: user, registrarPagina, menu, enMarco: true }), [user, registrarPagina, menu]);
  // 22-dic-2026 (el dueño: «en mi panel veo Avance por área y Proyectos activos») · En Dirección las pantallas de
  // producción son las pestañas del panel (Tablero, Proyectos activos…): aquí no se repiten las de Planta.
  const direccion = useSyncExternalStore(marco.suscribir, marco.enDireccion, marco.enDireccion);
  const pestanas = direccion ? [] : pestanasDeSeccion('tablero', user?.rol, user?.id, { activo: true });
  const titulo = paginas.at(-1)?.titulo || tituloDeRutaR2(pathname);
  // 14-dic-2026 · Las píldoras del marco pueden desplazarse sin mover el documento.
  const refPestanas = useRef(null);
  const cantidadPestanas = pestanas.length;
  useEffect(() => observarPestanaActiva(refPestanas.current), [pathname, cantidadPestanas]);

  // 12-dic-2026 · Confirmar la sesión por separado permite avisar listo aunque fallen los datos de la pantalla.
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!user || !token) return undefined;
    if (tokenVencido(token)) {
      vencerSesionMarco();
      return undefined;
    }
    let vigente = true;
    const sigueVigente = () => vigente && token === localStorage.getItem('token') && !marco.sesionVencida();
    const avisarFallo = () => {
      if (sigueVigente()) marco.avisar('error', { motivo: 'verificar-sesion' });
    };
    authService.verifyToken().then(async (respuesta) => {
      if (!respuesta?.success) return avisarFallo();
      if (!sigueVigente()) return;
      const persona = await personaDeSesion(token);
      if (sigueVigente()) marco.listo(persona);
    }).catch(avisarFallo);
    return () => { vigente = false; };
  }, [user]);

  // 12-dic-2026 · El último título se guarda para repetirlo después de listo.
  useEffect(() => {
    marco.titulo(titulo);
  }, [titulo]);

  return (
    <ContextoArmazon.Provider value={contexto}>
      <div className="r2-columna r2-columna--marco">
        {pestanas.length > 0 && (
          <nav ref={refPestanas} className="r2-pestanas r2-pestanas--heredadas" aria-label="Pantallas de producción">
            {pestanas.map((p) => (
              <Link key={p.path} to={rutaConMarco(p.path)} className="r2-pestana"
                aria-current={p.path === pathname ? 'page' : undefined}>{p.etiqueta}</Link>
            ))}
          </nav>
        )}
        <main id="r2-contenido" tabIndex={-1} className={clases('r2-contenido', !paginas.length && 'g3-zona r2-contenido--heredado')}>
          <Outlet />
        </main>
      </div>
    </ContextoArmazon.Provider>
  );
}
