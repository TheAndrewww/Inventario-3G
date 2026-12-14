// Rediseño 2 · barra superior de vidrio, pegada arriba (72 px en escritorio y 56 px en celular).
// Escritorio: a la izquierda el ÁREA (Almacén, Compras, Producción…) que orienta al desplazar; a la derecha campana, tema,
// selector de apps (sin el interruptor) y sesión. Las pestañas de sección van junto al área.
// Celular (≤ 860 px): logo chico + NOMBRE DE LA PANTALLA (17 px) + campana + avatar; tema y apps pasan al cajón «Más».
import { Link } from 'react-router-dom';
import NotificacionesDropdown from '../../../components/common/NotificacionesDropdown';
import { BotonTema, SelectorApps } from './Riel';
import { iniciales } from '../formato';

// 14-dic-2026 · Las páginas de oficina comparten la ranura de esta barra.
export function BarraSuperior({ area, titulo, usuario, inicio, alMontarRanura }) {
  const nombreCorto = (usuario?.nombre || 'Mi perfil').replace(/\s*\(.*$/, '').split(/\s+/)[0];
  return (
    <header className="r2-barra">
      <Link to={inicio} className="g3-logo r2-barra-logo r2-solo-movil" aria-label="Taller, inicio">
        <span className="g3-logo-marca" aria-hidden="true">3G</span>
      </Link>
      <p className="r2-barra-area r2-solo-ancho" title={area}>{area}</p>
      {/* 14-dic-2026 · La navegación que llega a la ranura trae su propia etiqueta. */}
      <nav ref={alMontarRanura} className="r2-barra-lugares r2-solo-ancho" role="presentation" />
      <p className="r2-barra-titulo r2-solo-movil">{titulo}</p>
      <div className="r2-barra-acciones">
        <NotificacionesDropdown />
        <span className="r2-solo-ancho r2-barra-grupo">
          <BotonTema />
          <SelectorApps />
        </span>
        <Link to="/perfil" className="g3-sesion r2-sesion" aria-label={`Mi perfil: ${usuario?.nombre || ''}`} title="Mi perfil">
          <span className="g3-avatar" aria-hidden="true">{iniciales(usuario?.nombre)}</span>
          <span className="g3-sesion-nombre r2-solo-ancho">{nombreCorto}</span>
        </Link>
      </div>
    </header>
  );
}
