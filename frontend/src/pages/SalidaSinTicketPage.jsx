// 11-dic-2026 · R2-17: una pantalla reúne las dos formas de salida y el regreso de material.
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { rutaInicialPorRol } from '../components/layout/Sidebar';
import { ROLES_SALIDA_SIN_TICKET, RUTA_SALIDA_SIN_TICKET } from '../diseno-3g/menuSalidaSinTicket';
import { Segmentado } from '../rediseno2/fundacion';
import EntradasSalidasPage from './EntradasSalidasPage';

export function RutaAnteriorDeSalida({ modo, children }) {
  const { salidaSinTicket } = useAuth();
  return salidaSinTicket?.activo ? <Navigate to={`${RUTA_SALIDA_SIN_TICKET}?modo=${modo}`} replace /> : children;
}

const MODOS = [
  { valor: 'destino', texto: 'A camioneta o área' },
  { valor: 'ubicacion', texto: 'Por almacén o ubicación' },
  { valor: 'regreso', texto: 'Regresar material al almacén' },
];

export default function SalidaSinTicketPage() {
  const { user, salidaSinTicket, consultandoSalidaSinTicket } = useAuth();
  const [parametros, setParametros] = useSearchParams();
  // 11-dic-2026 · Las ligas guardadas también respetan los permisos de la pantalla.
  const puedeEntrar = ROLES_SALIDA_SIN_TICKET.includes(user?.rol);
  if (puedeEntrar && consultandoSalidaSinTicket) return null;
  if (!puedeEntrar || !salidaSinTicket?.activo) return <Navigate to={rutaInicialPorRol(user?.rol)} replace />;

  const modo = MODOS.find((opcion) => opcion.valor === parametros.get('modo'))?.valor || 'destino';
  return (
    <EntradasSalidasPage key={modo} modo={modo} salidaSinTicket={salidaSinTicket}
      selectorModo={<Segmentado className="r2-tk-modos-salida" etiqueta="Forma de mover el material" valor={modo} opciones={MODOS}
        alCambiar={(valor) => setParametros({ modo: valor }, { replace: true })} />} />
  );
}
