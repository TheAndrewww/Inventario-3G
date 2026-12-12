import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { PedidoProvider } from './context/PedidoContext';
import { NotificacionesProvider } from './context/NotificacionesContext';
import { CalendarioProvider } from './context/CalendarioContext';
import PrivateRoute from './components/auth/PrivateRoute';
import DashboardLayout from './components/layout/DashboardLayout';
import LoginPage from './pages/LoginPage';
import InventarioPage from './pages/InventarioPage';
import RecepcionMercanciaPage from './pages/RecepcionMercanciaPage';
import PedidoPage from './pages/PedidoPage';
import PedidosPendientesPage from './pages/PedidosPendientesPage';
import PedidosEncargadosPage from './pages/PedidosEncargadosPage';

import CamionetasPage from './pages/CamionetasPage';
import UsuariosPage from './pages/UsuariosPage';
import SolicitudesCambioPage from './pages/SolicitudesCambioPage';
import HistorialPage from './pages/HistorialPage';
import PerfilPage from './pages/PerfilPage';
import ProveedoresPage from './pages/ProveedoresPage';
import OrdenesCompraPage from './pages/OrdenesCompraPage';
import CalendarioPage from './pages/CalendarioPage';
import CalendarioPublicoPage from './tv-clasico/CalendarioPublicoPage'; // TV clásica (fondo blanco, como antes del Diseño 3G)
import AnunciosPublicosPage from './pages/AnunciosPublicosPage';
import ProcesamientoMasivoPage from './pages/ProcesamientoMasivoPage';
import MiEquipoPage from './pages/MiEquipoPage';
import DashboardProduccionPage from './pages/DashboardProduccionPage';
import TerminalAreaPage from './pages/TerminalAreaPage';
import DashboardProduccionTVPage from './tv-clasico/DashboardProduccionTVPage'; // TV clásica (fondo blanco, como antes del Diseño 3G)
import DashboardPreparadosTVPage from './tv-clasico/DashboardPreparadosTVPage'; // TV clásica (fondo blanco, como antes del Diseño 3G)
import DashboardManufacturaTVPage from './tv-clasico/DashboardManufacturaTVPage'; // TV clásica (fondo blanco, como antes del Diseño 3G)
import DashboardHerreriaTVPage from './tv-clasico/DashboardHerreriaTVPage'; // TV clásica (fondo blanco, como antes del Diseño 3G)
import ControlCampanaPage from './pages/ControlCampanaPage';
import ConteoCiclicoPage from './pages/ConteoCiclicoPage';
import DescontarAlmacenPage from './pages/DescontarAlmacenPage';
import RollosMembranasPage from './pages/RollosMembranasPage';
import AvanceProduccionPage from './pages/AvanceProduccionPage';
import RentaHerramientasPage from './pages/RentaHerramientasPage';
import ReportesPage from './pages/ReportesPage';
import StockBajoPage from './pages/StockBajoPage';
import EntradasSalidasPage from './pages/EntradasSalidasPage';
// 11-dic-2026 · Las ligas anteriores llevan al modo que les corresponde cuando Dirección habilita la salida.
import SalidaSinTicketPage, { RutaAnteriorDeSalida } from './pages/SalidaSinTicketPage';
import AvisosProduccionPage from './pages/AvisosProduccionPage';
import EntrarRegresoPage from './pages/EntrarRegresoPage';
import EntrarCuentas3gPage from './pages/EntrarCuentas3gPage';
import { modoCuentas3g } from './services/cuentas3g';
import RutaDiseno3G from './diseno-3g/RutaDiseno3G';
import { useVersionCheck } from './hooks/useVersionCheck';
import { useAuth } from './context/AuthContext';
import { rolPuedeVer, rutaInicialPorRol } from './components/layout/Sidebar';
import { rolPuedeVerG3 } from './diseno-3g/menuPlanta';
import { AvisosFlotantes } from './rediseno2/fundacion/armazon/AvisosFlotantes';
import VistaTabletasCalidad from './rediseno2/calidad/VistaTabletasCalidad';
import { usePanelCalidad } from './rediseno2/calidad/usePanelCalidad';
// 28-nov · Vista única (Inicio por perfil): solo existe con PLANTA_VISTA_UNICA encendida en el servidor para el rol
import VistaInicio from './rediseno2/inicio/VistaInicio';
import { useVistaUnica } from './rediseno2/inicio/useVistaUnica';
import { rutaDeEntrada, almacenDelNavegador } from './rediseno2/inicio/vistaUnica';
// Sofía (7-nov-2026): su ventana flotante, solo en pantallas internas y solo con VITE_SOFIA_FLOTANTE_URL (ver src/sofia)
import SofiaDeTaller from './sofia/SofiaFlotante.jsx';
// 12-dic-2026 · El Inicio aporta su propia Sofía y el acceso del marco ocurre fuera de Taller.
import { entradaIncrustada, useEstadoMarco } from './marco/enMarco.js';
import { VistaAccesoMarco } from './marco/VistaAccesoMarco.jsx';
import NavegacionMarco from './marco/NavegacionMarco.jsx';

const SofiaFlotante = () => useEstadoMarco() === 'normal' ? <SofiaDeTaller /> : null;

// La entrada de siempre; Inicio solo si el servidor ya dijo que es la entrada de esta persona (PLANTA_VISTA_UNICA_ARRANQUE).
// Apagada, rutaDeEntrada da lo mismo que rutaInicialPorRol (no hay nada guardado en el navegador).
const IndexRedirect = () => {
  const { user } = useAuth();
  // 12-dic-2026 · La portada del marco abre el tablero si el rol lo ve.
  const estadoMarco = useEstadoMarco();
  if (estadoMarco === 'activo' && rolPuedeVer(user?.rol, '/produccion')) {
    return <Navigate to="/produccion?marco=inicio" replace />;
  }
  return <Navigate to={rutaDeEntrada({ rol: user?.rol, userId: user?.id, almacen: almacenDelNavegador(), rutaDeSiempre: rutaInicialPorRol })} replace />;
};

// Quien no tiene esa vista en su menú no entra aunque teclee la URL
const SoloConVista = ({ path, children }) => {
  const { user } = useAuth();
  if (!rolPuedeVer(user?.rol, path)) {
    return <Navigate to={rutaInicialPorRol(user?.rol)} replace />;
  }
  return children;
};

// Pantallas nuevas que solo existen con Diseño 3G (B1 · PLA-12): con el diseño de siempre, o sin el rol, a su inicio
const SoloConDiseno3G = ({ path, children }) => {
  const { user } = useAuth();
  if (!rolPuedeVerG3(user?.rol, path)) {
    return <Navigate to={rutaInicialPorRol(user?.rol)} replace />;
  }
  return children;
};

// 28-oct · Panel de calidad: «Tabletas de calidad» solo existe con PANEL_CALIDAD encendida y para administración
const SoloConCalidad = ({ children }) => {
  const { user } = useAuth();
  const panel = usePanelCalidad();
  if (user?.rol !== 'administrador') return <Navigate to={rutaInicialPorRol(user?.rol)} replace />;
  if (panel.cargando) return null;
  if (!panel.activo) return <Navigate to={rutaInicialPorRol(user?.rol)} replace />;
  return children;
};

// 28-nov · Inicio por perfil: solo con PLANTA_VISTA_UNICA encendida para el rol; si no, a la pantalla de siempre
const SoloConVistaUnica = ({ children }) => {
  const { user } = useAuth();
  const vista = useVistaUnica();
  if (vista.cargando) return null;
  if (!vista.activo) return <Navigate to={rutaInicialPorRol(user?.rol)} replace />;
  return children;
};

// Las ligas viejas (/ordenes-compra?vista=solicitudes, p. ej. del aviso de WhatsApp)
// llevan a la sub-pestaña Solicitudes Pendientes
const OrdenesCompraRuta = () => {
  const { search } = useLocation();
  if (new URLSearchParams(search).get('vista') === 'solicitudes') {
    return <Navigate to="/solicitudes-compra" replace />;
  }
  return <OrdenesCompraPage key="ordenes" vista="ordenes" />;
};

function App() {
  // Auto-reload cuando se detecta nueva versión en producción
  useVersionCheck();
  // 12-dic-2026 · Una pantalla del marco conserva su navegación y ofrece una tarjeta al pedir el acceso.
  const estadoMarco = useEstadoMarco();
  return (
    <Router>
      {estadoMarco !== 'normal' && <NavegacionMarco />}
      <RutaDiseno3G />
      <Routes>
        {/* Rutas 100% públicas - completamente fuera del AuthProvider */}
        <Route path="/anuncios" element={<AnunciosPublicosPage />} />
        <Route path="/calendario-publico" element={<CalendarioPublicoPage />} />
        <Route path="/produccion-tv" element={<DashboardProduccionTVPage />} />
        <Route path="/preparados-tv" element={<DashboardPreparadosTVPage />} />
        <Route path="/manufactura-tv" element={<DashboardManufacturaTVPage />} />
        <Route path="/herreria-tv" element={<DashboardHerreriaTVPage />} />
        <Route path="/terminal" element={<TerminalAreaPage />} />
        <Route path="/terminal/:area" element={<TerminalAreaPage />} />
        {/* Regreso de Cuentas 3G (E1 · PLA-24): pública y fuera del AuthProvider. Solo con VITE_CUENTAS3G_MODO en «ambos»
            (por omisión) o «solo»; con «apagado», la ruta no existe. */}
        {/* 12-dic-2026 · El regreso canjea la entrada de Cuentas 3G también en el marco. */}
        {modoCuentas3g() !== 'apagado' && <Route path="/entrar/regreso" element={<EntrarRegresoPage />} />}
        {/* Entrada directa con Cuentas 3G (3-dic-2026): /entrar/cuentas3g?despues=/ruta, pública y fuera del AuthProvider.
            Existe siempre: si Cuentas 3G está apagada, manda a /login con el mismo destino. */}
        <Route path="/entrar/cuentas3g" element={<EntrarCuentas3gPage />} />

        {/* Resto de la aplicación con autenticación */}
        <Route path="/*" element={
          <AuthProvider>
            <NotificacionesProvider>
              <CalendarioProvider>
                <PedidoProvider>
                  <AvisosFlotantes />

                  <Routes>
                    {/* Ruta de login */}
                    <Route path="/login" element={entradaIncrustada ? <VistaAccesoMarco /> : <LoginPage />} />

                    {/* Rutas privadas */}
                    <Route
                      path="/"
                      element={
                        <PrivateRoute>
                          <SofiaFlotante />
                          <DashboardLayout />
                        </PrivateRoute>
                      }
                    >
                      <Route index element={<IndexRedirect />} />
                      <Route path="inicio" element={<SoloConVistaUnica><VistaInicio /></SoloConVistaUnica>} />
                      <Route path="inventario" element={<SoloConVista path="/inventario"><InventarioPage /></SoloConVista>} />
                      <Route path="recepcion-mercancia" element={<RecepcionMercanciaPage />} />
                      <Route path="pedido" element={<PedidoPage />} />
                      <Route path="pedidos-pendientes" element={<PedidosPendientesPage />} />
                      <Route path="pedidos-encargados" element={<SoloConVista path="/pedidos-encargados"><PedidosEncargadosPage /></SoloConVista>} />

                      <Route path="camionetas" element={<CamionetasPage />} />
                      <Route path="usuarios" element={<UsuariosPage />} />
                      <Route path="solicitudes-cambio" element={<SolicitudesCambioPage />} />
                      <Route path="ordenes-compra" element={<OrdenesCompraRuta />} />
                      <Route path="solicitudes-compra" element={<OrdenesCompraPage key="solicitudes" vista="solicitudes" />} />
                      <Route path="historial" element={<HistorialPage />} />
                      <Route path="proveedores" element={<ProveedoresPage />} />
                      <Route path="calendario" element={<CalendarioPage />} />
                      <Route path="procesamiento-masivo" element={<ProcesamientoMasivoPage />} />
                      <Route path="mi-equipo" element={<MiEquipoPage />} />
                      <Route path="produccion" element={<DashboardProduccionPage />} />
                      <Route path="produccion/avisos" element={<SoloConDiseno3G path="/produccion/avisos"><AvisosProduccionPage /></SoloConDiseno3G>} />
                      <Route path="control-campana" element={<ControlCampanaPage />} />
                      <Route path="conteo-ciclico" element={<ConteoCiclicoPage />} />
                      {/* 11-dic-2026 · Conserva la liga guardada de descuento. */}
                      <Route path="descontar-almacen" element={<RutaAnteriorDeSalida modo="ubicacion"><DescontarAlmacenPage /></RutaAnteriorDeSalida>} />
                      <Route path="rollos-membrana" element={<RollosMembranasPage />} />
                      <Route path="avance-produccion" element={<AvanceProduccionPage />} />
                      <Route path="renta-herramientas" element={<RentaHerramientasPage />} />
                      <Route path="reportes" element={<ReportesPage />} />
                      <Route path="stock-bajo" element={<StockBajoPage />} />
                      {/* 11-dic-2026 · Conserva la liga guardada de entradas y salidas. */}
                      <Route path="entradas-salidas" element={<RutaAnteriorDeSalida modo="destino"><EntradasSalidasPage /></RutaAnteriorDeSalida>} />
                      <Route path="salida-sin-ticket" element={<SalidaSinTicketPage />} />
                      <Route path="perfil" element={<PerfilPage />} />
                      <Route path="calidad/tabletas" element={<SoloConCalidad><VistaTabletasCalidad /></SoloConCalidad>} />

                      {/* Ruta 404 para rutas privadas no encontradas */}
                      <Route path="*" element={<IndexRedirect />} />
                    </Route>
                  </Routes>
                </PedidoProvider>
              </CalendarioProvider>
            </NotificacionesProvider>
          </AuthProvider>
        } />
      </Routes>
    </Router>
  );
}

export default App;
