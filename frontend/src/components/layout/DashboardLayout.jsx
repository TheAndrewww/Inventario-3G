import { Outlet } from 'react-router-dom';
import { useCalendario } from '../../context/CalendarioContext';
// 12-dic-2026 · El panel usa el contexto de Taller con un armazón sin barras.
import Armazon, { ArmazonMarco } from '../../rediseno2/fundacion/armazon/Armazon';
import { useEnMarco } from '../../marco/enMarco.js';
// 21-dic-2026 (el dueño) · El zoom «Aa − 100 % +» de Oficina y Dirección en todas las pantallas internas de Planta.
// Solo aquí (dentro de PrivateRoute): no sale en Entrar ni en las de TV; en el marco manda el zoom del Inicio.
import ZoomPanel from '../../rediseno2/fundacion/zoom/ZoomPanel.jsx';

const DashboardLayout = () => {
  const { modoPantallaCompleta } = useCalendario();
  // 12-dic-2026 · El marco tiene prioridad para conservar el contexto de las páginas.
  const enMarco = useEnMarco();
  if (enMarco) return <ArmazonMarco />;

  // Si está en modo pantalla completa, solo mostrar el contenido
  if (modoPantallaCompleta) {
    // 21-dic-2026 (el dueño) · g3-zoom-panel: el zoom «Aa − 100 % +» también en pantalla completa.
    return (
      <>
        <ZoomPanel />
        <main className="g3-zoom-panel h-screen overflow-auto bg-gradient-to-br from-blue-50 to-indigo-100">
          <Outlet />
        </main>
      </>
    );
  }

  return <><ZoomPanel /><Armazon /></>;
};

export default DashboardLayout;
