import { Outlet } from 'react-router-dom';
import { useCalendario } from '../../context/CalendarioContext';
// 12-dic-2026 · El panel usa el contexto de Taller con un armazón sin barras.
import Armazon, { ArmazonMarco } from '../../rediseno2/fundacion/armazon/Armazon';
import { useEnMarco } from '../../marco/enMarco.js';

const DashboardLayout = () => {
  const { modoPantallaCompleta } = useCalendario();
  // 12-dic-2026 · El marco tiene prioridad para conservar el contexto de las páginas.
  const enMarco = useEnMarco();
  if (enMarco) return <ArmazonMarco />;

  // Si está en modo pantalla completa, solo mostrar el contenido
  if (modoPantallaCompleta) {
    return (
      <main className="h-screen overflow-auto bg-gradient-to-br from-blue-50 to-indigo-100">
        <Outlet />
      </main>
    );
  }

  return <Armazon />;
};

export default DashboardLayout;
